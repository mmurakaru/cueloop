/**
 * The installed-Chrome adapter: drives a discovered Chrome or Chromium through
 * puppeteer-core over CDP with the browser sandbox on. puppeteer-core is
 * imported lazily, so importing this module never loads it.
 */

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { BrowserTargetSchema } from "../target";
import type {
  BrowserEngine,
  BrowserInput,
  BrowserTarget,
  CssPoint,
  EnginePage,
  EnginePageOptions,
  KeyModifiers,
} from "../types";
import {
  nextPaintScript,
  parkFocusScript,
  restoreFocusScript,
  SELECT_KEYS,
  selectKeyScript,
  settleAnimationsScript,
  targetAtScript,
  transparentRootScript,
} from "./dom-bridge";

type PuppeteerModule = typeof import("puppeteer-core");
type PuppeteerBrowser = Awaited<ReturnType<PuppeteerModule["default"]["launch"]>>;
type PuppeteerPage = Awaited<ReturnType<PuppeteerBrowser["newPage"]>>;
type DevToolsSession = Awaited<ReturnType<PuppeteerPage["createCDPSession"]>>;
type KeyInput = Parameters<PuppeteerPage["keyboard"]["down"]>[0];
type BridgeArgument = number | string;
/** A self-contained function serialized into the page's isolated world. */
type BridgeScript = { toString(): string };

/** The isolated origin artifacts are served from; it never resolves on any network. */
const ARTIFACT_ORIGIN = "https://artifact.cueloop.invalid";
const ARTIFACT_URL = `${ARTIFACT_ORIGIN}/`;
const DOM_BRIDGE_WORLD = "cueloop-dom-bridge";
const LOAD_TIMEOUT_MS = 15_000;
const SETTLE_LIMIT_MS = 300;

const MODIFIER_KEYS: [keyof KeyModifiers, KeyInput][] = [
  ["alt", "Alt"],
  ["control", "Control"],
  ["meta", "Meta"],
  ["shift", "Shift"],
];

function heldModifierKeys(modifiers: KeyModifiers | undefined): KeyInput[] {
  return MODIFIER_KEYS.filter(([flag]) => modifiers?.[flag]).map(([, key]) => key);
}

/**
 * Launch switches. The sandbox stays on: there is deliberately no --no-sandbox,
 * so Chrome fails to start rather than run agent-written HTML unsandboxed.
 * Network denial is layered under request interception: every connection is
 * pointed at a dead local proxy (loopback included) and every hostname fails
 * to resolve, so traffic interception does not see, such as WebSockets, has
 * nowhere to go either.
 */
const CHROME_COMMAND_LINE_FLAGS = [
  "--hide-scrollbars",
  "--force-color-profile=srgb",
  "--block-new-web-contents",
  "--deny-permission-prompts",
  "--proxy-server=http://127.0.0.1:9",
  "--proxy-bypass-list=<-loopback>",
  "--host-resolver-rules=MAP * ~NOTFOUND",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--js-flags=--max-old-space-size=512",
];

/** Powerful features page script may ask for; each is denied for the artifact origin. */
const DENIED_PERMISSIONS = [
  "geolocation",
  "notifications",
  "camera",
  "microphone",
  "display-capture",
  "captured-surface-control",
  "speaker-selection",
  "clipboard-read",
  "clipboard-write",
  "midi",
  "accelerometer",
  "gyroscope",
  "magnetometer",
  "ambient-light-sensor",
  "idle-detection",
  "persistent-storage",
  "storage-access",
  "top-level-storage-access",
  "local-fonts",
  "local-network-access",
  "window-management",
  "background-sync",
  "periodic-background-sync",
  "background-fetch",
  "payment-handler",
  "screen-wake-lock",
  "system-wake-lock",
  "nfc",
  "keyboard-lock",
  "pointer-lock",
  "web-app-installation",
] as const;

/** No supported Chrome or Chromium executable is installed. */
export class BrowserUnavailableError extends Error {
  override readonly name = "BrowserUnavailableError";
}

const CHROME_EXECUTABLES: Partial<Record<NodeJS.Platform, string[]>> = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ],
  linux: [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ],
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ],
};

/** The first installed Chrome or Chromium at a standard location, or null; puppeteer-core ships no browser. */
export function findChromeExecutable(platform: NodeJS.Platform = process.platform): string | null {
  return (CHROME_EXECUTABLES[platform] ?? []).find((path) => existsSync(path)) ?? null;
}

export interface ChromeEngineOptions {
  executablePath?: string;
  closeTimeoutMs?: number;
}

const DEFAULT_CLOSE_TIMEOUT_MS = 3_000;
const KILL_CONFIRM_TIMEOUT_MS = 2_000;

/** Wait for a graceful step, but never past its deadline; failures count as done. */
async function withinDeadline(step: Promise<unknown>, deadlineMs: number): Promise<void> {
  await Promise.race([step.catch(() => undefined), Bun.sleep(deadlineMs)]);
}

function processGroupAlive(groupId: number): boolean {
  try {
    process.kill(-groupId, 0);

    return true;
  } catch {
    return false;
  }
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

/**
 * Every process below the browser's main process. Some platforms start helper
 * processes outside the main process group, and once the main process is gone
 * they no longer point back to it, so the tree is read before close begins.
 */
function descendantPids(rootPid: number): number[] {
  if (process.platform === "win32") return [];

  const listing = Bun.spawnSync(["ps", "-axo", "pid=,ppid="]).stdout.toString();
  const childrenByParent = new Map<number, number[]>();

  for (const line of listing.split("\n")) {
    const [pid, parentPid] = line.trim().split(/\s+/).map(Number);

    if (!pid || parentPid === undefined) continue;

    childrenByParent.set(parentPid, [...(childrenByParent.get(parentPid) ?? []), pid]);
  }

  const found: number[] = [];
  const pending = [rootPid];

  while (pending.length > 0) {
    const children = childrenByParent.get(pending.pop()!) ?? [];

    found.push(...children);
    pending.push(...children);
  }

  return found;
}

/** SIGKILL the browser's process group and every recorded helper, and wait for them to go. */
async function killBrowserProcesses(groupId: number, helperPids: number[]): Promise<void> {
  for (const target of [-groupId, ...helperPids]) {
    try {
      process.kill(target, "SIGKILL");
    } catch {
      // already gone
    }
  }

  const anyAlive = (): boolean => processGroupAlive(groupId) || helperPids.some(processAlive);
  const deadline = Date.now() + KILL_CONFIRM_TIMEOUT_MS;

  while (anyAlive() && Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop -- polling until the kernel reaps the processes
    await Bun.sleep(20);
  }
}

export async function launchChromeEngine(
  options: ChromeEngineOptions = {},
): Promise<BrowserEngine> {
  const executablePath = options.executablePath ?? findChromeExecutable();

  if (!executablePath || !existsSync(executablePath)) {
    throw new BrowserUnavailableError(
      "no installed Chrome or Chromium was found; install one to render HTML prototypes",
    );
  }

  const puppeteer = (await import("puppeteer-core")).default;
  const profileDirectory = mkdtempSync(join(tmpdir(), "cueloop-browser-"));
  const browser = await puppeteer
    .launch({
      executablePath,
      headless: true,
      userDataDir: profileDirectory,
      args: CHROME_COMMAND_LINE_FLAGS,
      // the owner's shutdown path closes the engine; puppeteer's own signal
      // handlers would race it with a second, unbounded close
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    })
    .catch((error) => {
      rmSync(profileDirectory, { recursive: true, force: true });
      throw error;
    });

  return new ChromeEngine(
    browser,
    profileDirectory,
    options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS,
  );
}

/** Runs before any page script, in every frame of the artifact. */
const BLOCK_WINDOW_OPEN_SCRIPT = `Object.defineProperty(window, "open", { value: () => null, writable: false, configurable: false });`;

class ChromeEngine implements BrowserEngine {
  private closing: Promise<void> | null = null;
  private browserDevToolsSession: Promise<DevToolsSession> | null = null;

  constructor(
    private readonly browser: PuppeteerBrowser,
    private readonly profileDirectory: string,
    private readonly closeTimeoutMs: number,
  ) {}

  get connected(): boolean {
    return this.closing === null && this.browser.connected;
  }

  async openPage(options: EnginePageOptions): Promise<EnginePage> {
    // a fresh off-the-record context per page: no state outlives the session,
    // and two viewers of one artifact never share a page
    const context = await this.browser.createBrowserContext();

    try {
      await this.lockDownContext(context.id);
      const page = await context.newPage();

      // any other page in this context is a popup: close it on sight (it also
      // has no artifact and no network to load from)
      context.on("targetcreated", (target) => {
        if (target.type() === "page" && target !== page.target()) {
          void target.page().then((popup) => popup?.close());
        }
      });
      const devToolsSession = await page.createCDPSession();

      await page.setRequestInterception(true);
      page.on("request", (request) => {
        if (request.url() === ARTIFACT_URL) {
          void request.respond({
            status: 200,
            contentType: "text/html; charset=utf-8",
            body: Buffer.from(options.artifact.html),
          });
        } else if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
          // a 204 answer leaves the current document in place; an abort would
          // replace the artifact with Chrome's error page
          void request.respond({ status: 204, body: "" });
        } else {
          void request.abort("blockedbyclient");
        }
      });
      // --block-new-web-contents still hands window.open a window in headless
      // Chrome; the page gets null, as with a blocked popup, and any popup
      // opened another way is closed on sight above
      await page.evaluateOnNewDocument(BLOCK_WINDOW_OPEN_SCRIPT);
      await page.setViewport(options.viewport);
      await page.emulateMediaFeatures([
        { name: "prefers-color-scheme", value: options.colorScheme ?? "light" },
      ]);
      await page.goto(ARTIFACT_URL, { waitUntil: "load", timeout: LOAD_TIMEOUT_MS });
      const chromePage = new ChromePage(page, devToolsSession, () =>
        withinDeadline(context.close(), this.closeTimeoutMs),
      );

      await chromePage.runInBridge(transparentRootScript);

      return chromePage;
    } catch (error) {
      await context.close().catch(() => undefined);
      throw error;
    }
  }

  private async lockDownContext(browserContextId: string | undefined): Promise<void> {
    // permission and download overrides last only as long as the session that
    // set them, so one browser-level session stays attached for the engine's life
    this.browserDevToolsSession ??= this.browser.target().createCDPSession();
    const devToolsSession = await this.browserDevToolsSession;

    await devToolsSession.send("Browser.setDownloadBehavior", {
      behavior: "deny",
      browserContextId,
    });
    await Promise.all(
      DENIED_PERMISSIONS.map(async (name) => {
        try {
          await devToolsSession.send("Browser.setPermission", {
            permission: { name },
            setting: "denied",
            origin: ARTIFACT_ORIGIN,
            browserContextId,
          });
        } catch (error) {
          // an older Chrome that does not know a permission cannot grant it either
          if (!String(error).includes("Invalid PermissionDescriptor name")) throw error;
        }
      }),
    );
  }

  close(): Promise<void> {
    // Graceful close is bounded: past the deadline the exact process group and
    // the helpers recorded before close are killed and confirmed gone, so no
    // quit or failure path leaves Chrome behind.
    this.closing ??= (async () => {
      const groupId = this.browser.process()?.pid;
      const helperPids = groupId === undefined ? [] : descendantPids(groupId);

      await withinDeadline(this.browser.close(), this.closeTimeoutMs);

      if (groupId !== undefined) {
        const survivors = helperPids.filter(processAlive);

        if (processGroupAlive(groupId) || survivors.length > 0) {
          await killBrowserProcesses(groupId, survivors);
        }
      }

      rmSync(this.profileDirectory, { recursive: true, force: true });
    })();

    return this.closing;
  }
}

class ChromePage implements EnginePage {
  private parkedFocus: string | null = null;
  /** Keys whose key-down a focused `<select>` took, so their key-up goes there too. */
  private readonly selectHeldKeys = new Set<string>();

  constructor(
    private readonly page: PuppeteerPage,
    private readonly devToolsSession: DevToolsSession,
    private readonly closeContext: () => Promise<void>,
  ) {}

  async capture(): Promise<Uint8Array> {
    await this.runInBridge(settleAnimationsScript, SETTLE_LIMIT_MS);
    const png = await this.page.screenshot({ type: "png", omitBackground: true });

    return new Uint8Array(png);
  }

  async dispatch(input: BrowserInput): Promise<void> {
    const { mouse, keyboard } = this.page;

    switch (input.type) {
      case "pointer-move":
        return mouse.move(input.point.x, input.point.y);
      case "pointer-down":
        await mouse.move(input.point.x, input.point.y);

        return mouse.down({ button: input.button });
      case "pointer-up":
        await mouse.move(input.point.x, input.point.y);

        return mouse.up({ button: input.button });
      case "wheel":
        await mouse.move(input.point.x, input.point.y);
        await mouse.wheel({ deltaX: input.deltaX, deltaY: input.deltaY });
        // wheel scrolling lands on the compositor asynchronously; wait for it to paint
        await this.runInBridge(nextPaintScript);

        return;
      case "key-down":
        if (
          SELECT_KEYS.has(input.key) &&
          (await this.callBridge(selectKeyScript, [input.key, "down"], true)).value === true
        ) {
          this.selectHeldKeys.add(input.key);

          return;
        }

        for (const modifier of heldModifierKeys(input.modifiers)) {
          // eslint-disable-next-line no-await-in-loop -- modifiers go down in order, before the key
          await keyboard.down(modifier);
        }

        // SAFETY: an unknown DOM key value is rejected by puppeteer's key table with a thrown error
        return keyboard.down(input.key as KeyInput);
      case "key-up":
        if (this.selectHeldKeys.delete(input.key)) {
          await this.runInBridge(selectKeyScript, input.key, "up");

          return;
        }

        // SAFETY: an unknown DOM key value is rejected by puppeteer's key table with a thrown error
        await keyboard.up(input.key as KeyInput);

        for (const modifier of heldModifierKeys(input.modifiers)) {
          // eslint-disable-next-line no-await-in-loop -- modifiers come up in order, after the key
          await keyboard.up(modifier);
        }

        return;
      case "text":
        return keyboard.sendCharacter(input.text);
      case "focus":
        return this.setFocused(input.focused);
    }
  }

  async targetAt(point: CssPoint): Promise<BrowserTarget | null> {
    const answer = await this.callBridge(targetAtScript, [point.x, point.y], true);
    const parsed = v.safeParse(BrowserTargetSchema, answer.value);

    return parsed.success ? parsed.output : null;
  }

  /** Run a serialized bridge function for its effect on the page. */
  async runInBridge(script: BridgeScript, ...scriptArguments: BridgeArgument[]): Promise<void> {
    await this.callBridge(script, scriptArguments, true);
  }

  /** Call a serialized bridge function in a fresh isolated world of the main frame. */
  private async callBridge(
    script: BridgeScript,
    scriptArguments: BridgeArgument[],
    returnByValue: boolean,
  ) {
    const { frameTree } = await this.devToolsSession.send("Page.getFrameTree");
    const { executionContextId } = await this.devToolsSession.send("Page.createIsolatedWorld", {
      frameId: frameTree.frame.id,
      worldName: DOM_BRIDGE_WORLD,
    });
    const { result, exceptionDetails } = await this.devToolsSession.send("Runtime.callFunctionOn", {
      functionDeclaration: script.toString(),
      executionContextId,
      arguments: scriptArguments.map((value) => ({ value })),
      returnByValue,
      awaitPromise: true,
    });

    if (exceptionDetails) throw new Error(`DOM bridge failed: ${exceptionDetails.text}`);

    return result;
  }

  /** Losing focus parks the focused element; regaining focus returns keyboard focus to it. */
  private async setFocused(focused: boolean): Promise<void> {
    const parked = this.parkedFocus;

    if (!focused) {
      if (parked) return;

      this.parkedFocus = (await this.callBridge(parkFocusScript, [], false)).objectId ?? null;

      return;
    }

    if (!parked) return;

    this.parkedFocus = null;
    await this.devToolsSession
      .send("Runtime.callFunctionOn", {
        objectId: parked,
        functionDeclaration: restoreFocusScript.toString(),
        arguments: [{ objectId: parked }],
      })
      .catch(() => undefined);
    await this.devToolsSession
      .send("Runtime.releaseObject", { objectId: parked })
      .catch(() => undefined);
  }

  async close(): Promise<void> {
    await this.closeContext();
  }
}
