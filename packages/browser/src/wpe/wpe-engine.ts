/**
 * The WPE WebKit adapter (Linux only, experimental): drives
 * `cueloop-wpe-helper`, a small native process built on the WPEPlatform API,
 * inside a WPE runtime root through bubblewrap. The helper's capture view keeps
 * every buffer WebKit renders and copies only its damaged rows, so a capture
 * encodes a retained frame instead of asking the web process for a screenshot.
 *
 * Isolation is layered: the runtime root is mounted read-only in its own user,
 * PID, IPC and network namespaces (the engine has no network at all, only
 * loopback, and the artifact arrives over a pipe), WebKit's own bubblewrap
 * sandbox stays on around its web process, and inside the page every request
 * other than the artifact is blocked by a content filter and a dead proxy.
 */

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  nextPaintScript,
  settleAnimationsScript,
  targetAtScript,
  transparentRootScript,
} from "../chrome/dom-bridge";
import { BrowserTargetSchema } from "../target";
import type {
  BrowserEngine,
  BrowserInput,
  BrowserTarget,
  CssPoint,
  EnginePage,
  EnginePageOptions,
} from "../types";

const SETTLE_LIMIT_MS = 300;
const DEFAULT_CLOSE_TIMEOUT_MS = 3_000;
const READY_TIMEOUT_MS = 15_000;
const KILL_CONFIRM_TIMEOUT_MS = 2_000;

/** A deadline that never keeps the host process alive on its own. */
function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds).unref());
}

/** No usable WPE runtime (Linux, bubblewrap, runtime root and helper) was found. */
export class WpeUnavailableError extends Error {
  override readonly name = "WpeUnavailableError";
}

export interface WpeRuntime {
  /** Directory holding `rootfs/` (a Linux root with WPE WebKit 2.54) and `bin/cueloop-wpe-helper`. */
  root: string;
  bubblewrapPath: string;
}

export interface WpeEngineOptions {
  runtime?: WpeRuntime;
  closeTimeoutMs?: number;
  /** Host font directories mounted read-only over the runtime's, so both engines resolve the same fonts. */
  hostFontDirectories?: string[];
  /** Receives every unsolicited frame event: sequence, damage rectangles and damaged pixel count. */
  onFrameEvent?: (event: WpeFrameEvent) => void;
}

export interface WpeFrameEvent {
  page: number;
  sequence: number;
  width: number;
  height: number;
  damagedPixels: number;
  damage: [number, number, number, number][];
}

function findOnPath(executable: string): string | null {
  for (const directory of (process.env.PATH ?? "").split(":")) {
    const candidate = join(directory, executable);

    if (directory && existsSync(candidate)) return candidate;
  }

  return null;
}

/** The WPE runtime from `CUELOOP_WPE_RUNTIME` or `~/.local/cueloop-wpe-runtime`, or null. */
export function findWpeRuntime(): WpeRuntime | null {
  if (process.platform !== "linux") return null;

  const root = process.env.CUELOOP_WPE_RUNTIME ?? join(homedir(), ".local", "cueloop-wpe-runtime");
  const bubblewrapPath = findOnPath("bwrap");

  if (!bubblewrapPath) return null;

  if (!existsSync(join(root, "rootfs", "usr")) || !existsSync(join(root, "bin", "cueloop-wpe-helper"))) {
    return null;
  }

  return { root, bubblewrapPath };
}

/** The bubblewrap command line that starts the helper inside the runtime root. */
export function wpeHelperCommand(
  runtime: WpeRuntime,
  hostFontDirectories: string[],
): string[] {
  const fontMounts = hostFontDirectories.flatMap((directory) =>
    existsSync(directory) ? ["--ro-bind", directory, directory] : [],
  );
  // a font cache built by the runtime's own fontconfig for those fonts (setup-runtime.sh);
  // without it every new web process rescans every font before its first layout
  const fontCache = join(runtime.root, "fontconfig-cache");
  const fontCacheMount = existsSync(fontCache) ? ["--ro-bind", fontCache, "/var/cache/fontconfig"] : [];

  return [
    runtime.bubblewrapPath,
    "--ro-bind", join(runtime.root, "rootfs"), "/",
    "--ro-bind", join(runtime.root, "bin"), "/opt",
    ...fontMounts,
    ...fontCacheMount,
    // WebKit's own sandbox mounts parts of /sys for its web process
    "--ro-bind", "/sys", "/sys",
    "--dev", "/dev",
    "--proc", "/proc",
    "--tmpfs", "/tmp",
    "--tmpfs", "/run",
    "--dir", "/tmp/home",
    "--dir", "/run/user",
    "--unshare-user",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--unshare-net",
    "--unshare-cgroup",
    "--die-with-parent",
    "--clearenv",
    "--setenv", "HOME", "/tmp/home",
    "--setenv", "XDG_RUNTIME_DIR", "/tmp/home",
    "--setenv", "XDG_CACHE_HOME", "/tmp/home/cache",
    "--setenv", "XDG_DATA_HOME", "/tmp/home/data",
    "--setenv", "LANG", "C.UTF-8",
    "--setenv", "PATH", "/usr/bin:/bin",
    // no accessibility bus exists inside the namespace
    "--setenv", "NO_AT_BRIDGE", "1",
    // Skia rasterizes on the CPU into the SHM buffers the capture view reads;
    // the GL path through Mesa's software rasterizer is slower and larger
    "--setenv", "WEBKIT_SKIA_ENABLE_CPU_RENDERING", "1",
    // the compositor still draws through Mesa's software rasterizer; one
    // rasterizer thread costs less CPU per frame than a pool for UI frames
    "--setenv", "LP_NUM_THREADS", "1",
    ...(process.env.CUELOOP_WPE_EXTRA_ENV ?? "")
      .split(",")
      .filter(Boolean)
      .flatMap((pair) => ["--setenv", pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]),
    "/opt/cueloop-wpe-helper",
  ];
}

const HOST_FONT_DIRECTORIES = ["/usr/share/fonts", "/etc/fonts"];

const DamageRectangleSchema = v.tuple([v.number(), v.number(), v.number(), v.number()]);

/** Every field a helper reply or event can carry; each message sets a few. */
const HelperHeaderSchema = v.object({
  id: v.optional(v.number()),
  ok: v.optional(v.boolean()),
  error: v.optional(v.string()),
  event: v.optional(v.string()),
  bytes: v.optional(v.number()),
  page: v.optional(v.number()),
  pid: v.optional(v.number()),
  webkitVersion: v.optional(v.string()),
  result: v.optional(v.string()),
  discreteInputsQueued: v.optional(v.number()),
  format: v.optional(v.string()),
  encodeMicroseconds: v.optional(v.number()),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  stride: v.optional(v.number()),
  sequence: v.optional(v.number()),
  damagedPixels: v.optional(v.number()),
  damage: v.optional(v.array(DamageRectangleSchema)),
});

type HelperHeader = v.InferOutput<typeof HelperHeaderSchema>;
type HelperFieldValue = number | string | boolean | BrowserInput;

interface HelperReply {
  header: HelperHeader;
  payload: Uint8Array | null;
}

function frameEventOf(header: HelperHeader): WpeFrameEvent | null {
  const { page, sequence, width, height, damagedPixels, damage } = header;

  if (page === undefined || sequence === undefined || width === undefined || height === undefined) return null;

  return { page, sequence, width, height, damagedPixels: damagedPixels ?? 0, damage: damage ?? [] };
}

/** Line-delimited JSON with optional raw payloads, in both directions. */
class HelperConnection {
  private nextRequestId = 1;
  private readonly waiting = new Map<number, { resolve: (reply: HelperReply) => void; reject: (error: Error) => void }>();
  private buffered = new Uint8Array(0);
  private pendingHeader: HelperHeader | null = null;
  private failure: Error | null = null;
  readonly ready: Promise<HelperHeader>;
  private markReady!: (header: HelperHeader) => void;

  constructor(
    private readonly child: Bun.Subprocess<"pipe", "pipe", "pipe">,
    private readonly onEvent: (event: HelperHeader) => void,
  ) {
    this.ready = new Promise((resolve) => (this.markReady = resolve));
    void this.readLoop();
  }

  get failed(): boolean {
    return this.failure !== null;
  }

  private async readLoop(): Promise<void> {
    const reader = this.child.stdout.getReader();

    try {
      for (;;) {
        // eslint-disable-next-line no-await-in-loop -- one stream, read in order
        const { value, done } = await reader.read();

        if (done) break;

        this.append(value);
      }
    } catch {
      // the pipe broke: treated like an exit below
    }

    this.fail(new Error("the WPE helper exited"));
  }

  private append(chunk: Uint8Array): void {
    const joined = new Uint8Array(this.buffered.length + chunk.length);

    joined.set(this.buffered);
    joined.set(chunk, this.buffered.length);
    this.buffered = joined;

    for (;;) {
      if (this.pendingHeader) {
        const length = this.pendingHeader.bytes ?? 0;

        if (this.buffered.length < length) return;

        const payload = this.buffered.slice(0, length);

        this.buffered = this.buffered.subarray(length);
        const header = this.pendingHeader;

        this.pendingHeader = null;
        this.deliver(header, payload);
        continue;
      }

      const newline = this.buffered.indexOf(10);

      if (newline < 0) return;

      const parsed = v.safeParse(HelperHeaderSchema, JSON.parse(new TextDecoder().decode(this.buffered.subarray(0, newline))));

      this.buffered = this.buffered.subarray(newline + 1);

      if (!parsed.success) {
        this.fail(new Error(`the WPE helper sent a malformed message: ${v.summarize(parsed.issues)}`));

        return;
      }

      const header = parsed.output;

      if (header.bytes !== undefined && header.bytes > 0) {
        this.pendingHeader = header;
        continue;
      }

      this.deliver(header, null);
    }
  }

  private deliver(header: HelperHeader, payload: Uint8Array | null): void {
    if (header.event === "ready") {
      this.markReady(header);

      return;
    }

    if (header.event !== undefined) {
      this.onEvent(header);

      return;
    }

    const id = Number(header.id);
    const waiter = this.waiting.get(id);

    if (!waiter) return;

    this.waiting.delete(id);

    if (header.ok) waiter.resolve({ header, payload });
    else waiter.reject(new Error(`WPE helper: ${header.error ?? "request failed"}`));
  }

  fail(error: Error): void {
    if (this.failure) return;

    this.failure = error;

    for (const waiter of this.waiting.values()) waiter.reject(error);

    this.waiting.clear();
  }

  request(operation: string, fields: Record<string, HelperFieldValue> = {}, payload?: Uint8Array): Promise<HelperReply> {
    if (this.failure) return Promise.reject(this.failure);

    const id = this.nextRequestId++;
    const header = new Map<string, HelperFieldValue>([["id", id], ["op", operation], ...Object.entries(fields)]);

    if (payload) header.set("bytes", payload.byteLength);

    const reply = new Promise<HelperReply>((resolve, reject) => this.waiting.set(id, { resolve, reject }));

    this.child.stdin.write(JSON.stringify(Object.fromEntries(header)) + "\n");

    if (payload) this.child.stdin.write(payload);

    void this.child.stdin.flush();

    return reply;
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

function descendantPids(rootPid: number): number[] {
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

export async function launchWpeEngine(options: WpeEngineOptions = {}): Promise<WpeBrowserEngine> {
  const runtime = options.runtime ?? findWpeRuntime();

  if (!runtime) {
    throw new WpeUnavailableError(
      "no WPE runtime was found; build one with packages/browser/native/wpe/setup-runtime.sh (Linux only)",
    );
  }

  const command = wpeHelperCommand(
    runtime,
    options.hostFontDirectories ?? HOST_FONT_DIRECTORIES,
  );
  const child = Bun.spawn(command, { stdin: "pipe", stdout: "pipe", stderr: "pipe", detached: true });
  const stderrLines: string[] = [];

  void (async () => {
    for await (const chunk of child.stderr) {
      stderrLines.push(new TextDecoder().decode(chunk));

      if (stderrLines.length > 50) stderrLines.shift();
    }
  })();

  const pageListeners = new Map<number, (event: WpeFrameEvent) => void>();
  const connection = new HelperConnection(child, (event) => {
    const frameEvent = event.event === "frame" ? frameEventOf(event) : null;

    if (!frameEvent) return;

    options.onFrameEvent?.(frameEvent);
    pageListeners.get(frameEvent.page)?.(frameEvent);
  });

  void child.exited.then((exitCode) =>
    connection.fail(
      new Error(`the WPE helper exited with ${exitCode}: ${stderrLines.join("").slice(-1500)}`),
    ),
  );

  const ready = await Promise.race([
    connection.ready,
    child.exited.then(() => null),
    delay(READY_TIMEOUT_MS).then(() => null),
  ]);

  if (!ready) {
    child.kill("SIGKILL");
    throw new WpeUnavailableError(`the WPE helper did not start: ${stderrLines.join("").slice(-2000)}`);
  }

  return new WpeEngine(child, connection, pageListeners, ready.webkitVersion ?? "unknown", options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS, stderrLines);
}

/** A retained frame as raw premultiplied ARGB32 rows. */
export interface WpeRawFrame {
  pixels: Uint8Array;
  width: number;
  height: number;
  stride: number;
}

export interface WpeEnginePage extends EnginePage {
  captureRaw(): Promise<WpeRawFrame>;
}

export interface WpeBrowserEngine extends BrowserEngine {
  readonly processId: number;
  readonly webkitVersion: string;
  readonly diagnostics: string[];
  openPage(options: EnginePageOptions): Promise<WpeEnginePage>;
}

class WpeEngine implements WpeBrowserEngine {
  private closing: Promise<void> | null = null;

  constructor(
    private readonly child: Bun.Subprocess<"pipe", "pipe", "pipe">,
    private readonly connection: HelperConnection,
    private readonly pageListeners: Map<number, (event: WpeFrameEvent) => void>,
    readonly webkitVersion: string,
    private readonly closeTimeoutMs: number,
    readonly diagnostics: string[],
  ) {}

  get processId(): number {
    return this.child.pid;
  }

  get connected(): boolean {
    return this.closing === null && !this.connection.failed && this.child.exitCode === null;
  }

  async openPage(options: EnginePageOptions): Promise<WpeEnginePage> {
    const { viewport } = options;
    const { header } = await this.connection.request(
      "open",
      {
        width: Math.round(viewport.width),
        height: Math.round(viewport.height),
        scale: viewport.deviceScaleFactor,
        colorScheme: options.colorScheme ?? "light",
      },
      options.artifact.html,
    );

    if (header.page === undefined) throw new Error("the WPE helper opened a page without an id");

    const page = new WpePage(this.connection, header.page, this.pageListeners);

    try {
      await page.runInBridge(transparentRootScript);
    } catch (error) {
      await page.close();
      throw error;
    }

    return page;
  }

  close(): Promise<void> {
    this.closing ??= (async () => {
      const groupId = this.child.pid;
      const helperPids = descendantPids(groupId);

      await Promise.race([
        this.connection.request("quit").catch(() => undefined),
        delay(this.closeTimeoutMs),
      ]);
      this.child.stdin.end();
      await Promise.race([this.child.exited, delay(this.closeTimeoutMs)]);

      const survivors = [groupId, ...helperPids].filter(processAlive);

      if (survivors.length > 0) {
        for (const target of [-groupId, ...survivors]) {
          try {
            process.kill(target, "SIGKILL");
          } catch {
            // already gone
          }
        }

        const deadline = Date.now() + KILL_CONFIRM_TIMEOUT_MS;

        while (survivors.some(processAlive) && Date.now() < deadline) {
          // eslint-disable-next-line no-await-in-loop -- polling until the kernel reaps them
          await Bun.sleep(20);
        }
      }
      // the helper's profile and filter store live on a tmpfs that ends with its namespace
    })();

    return this.closing;
  }
}

type BridgeArgument = number | string;
type BridgeAnswer = null | boolean | number | string | BridgeAnswer[] | { [key: string]: BridgeAnswer };
type BridgeScript = { toString(): string };

/** Focus parking keeps the element in the isolated world, which the helper's user script keeps alive with the page. */
function parkFocusInWorld(): void {
  const focused = document.activeElement;

  if (!(focused instanceof HTMLElement) || focused === document.body) return;

  focused.blur();
  document.getSelection()?.removeAllRanges();
  // SAFETY: the isolated world's global holds only what this adapter puts on it
  (globalThis as { cueloopParkedFocus?: HTMLElement }).cueloopParkedFocus = focused;
}

function restoreFocusInWorld(): void {
  // SAFETY: the isolated world's global holds only what this adapter puts on it
  const holder = globalThis as { cueloopParkedFocus?: HTMLElement };
  const parked = holder.cueloopParkedFocus;

  holder.cueloopParkedFocus = undefined;

  if (parked?.isConnected) parked.focus();
}

/** Runs the helper's AUTHOR_STYLED_SELECT_SCRIPT again for selects the page added or restyled since load. */
function matchAuthorStyledSelectsInWorld(): void {
  // SAFETY: the isolated world's global holds only what the helper's user script and this adapter put on it
  (globalThis as { cueloopMatchAuthorStyledSelects?: () => void }).cueloopMatchAuthorStyledSelects?.();
}

const DISCRETE_INPUT_WAIT_MS = 150;

/**
 * WebKit queues button and key events in the UI process and hands them to the
 * page one at a time, so a dispatch returns before the page has seen it. The
 * helper's user script counts them in the isolated world from document start,
 * and a dispatch waits until the count reaches what the helper has queued.
 */
function deliveredDiscreteInputInWorld(): number {
  // SAFETY: the isolated world's global holds only what the helper's user script and this adapter put on it
  return (globalThis as { cueloopDiscreteInputsDelivered?: number }).cueloopDiscreteInputsDelivered ?? 0;
}

function waitForDiscreteInputInWorld(expected: number, timeoutMilliseconds: number): Promise<boolean> {
  // SAFETY: the isolated world's global holds only what this adapter puts on it
  const holder = globalThis as { cueloopDiscreteInputsDelivered?: number };
  const started = performance.now();

  return new Promise((resolve) => {
    const poll = () => {
      if ((holder.cueloopDiscreteInputsDelivered ?? 0) >= expected) resolve(true);
      else if (performance.now() - started > timeoutMilliseconds) resolve(false);
      else setTimeout(poll, 1);
    };

    poll();
  });
}

class WpePage implements WpeEnginePage {
  private focusParked = false;
  /** queued events the page never received, such as keys an open <select> menu took */
  private discreteInputOffset = 0;
  latestFrameEvent: WpeFrameEvent | null = null;

  constructor(
    private readonly connection: HelperConnection,
    readonly pageId: number,
    private readonly pageListeners: Map<number, (event: WpeFrameEvent) => void>,
  ) {
    pageListeners.set(pageId, (event) => (this.latestFrameEvent = event));
  }

  async capture(): Promise<Uint8Array> {
    await this.runInBridge(matchAuthorStyledSelectsInWorld);
    await this.runInBridge(settleAnimationsScript, SETTLE_LIMIT_MS);
    await this.runInBridge(nextPaintScript);
    const { payload } = await this.connection.request("capture", { page: this.pageId, waitForFrame: true });

    if (!payload) throw new Error("WPE helper returned an empty frame");

    return payload;
  }

  /** The retained frame as raw premultiplied ARGB32 rows, without PNG encoding. */
  async captureRaw(): Promise<WpeRawFrame> {
    const { header, payload } = await this.connection.request("capture", { page: this.pageId, waitForFrame: false, format: "raw" });

    return { pixels: payload ?? new Uint8Array(0), width: header.width ?? 0, height: header.height ?? 0, stride: header.stride ?? 0 };
  }

  async dispatch(input: BrowserInput): Promise<void> {
    if (input.type === "focus") {
      if (!input.focused && !this.focusParked) {
        this.focusParked = true;
        await this.runInBridge(parkFocusInWorld);
      } else if (input.focused && this.focusParked) {
        this.focusParked = false;
        await this.runInBridge(restoreFocusInWorld);
      }

      return;
    }

    const isDiscrete = input.type === "pointer-down" || input.type === "pointer-up" || input.type === "key-down" || input.type === "key-up";
    const { header } = await this.connection.request("input", { page: this.pageId, input });
    const queued = header.discreteInputsQueued ?? 0;

    // events the helper handles itself (an open <select> menu) never reach the page; the wait times out
    if (isDiscrete) {
      const delivered = await this.callBridge(waitForDiscreteInputInWorld, [queued - this.discreteInputOffset, DISCRETE_INPUT_WAIT_MS]);

      // an event the page never received would stall every later wait; count from here instead
      if (delivered === false) this.discreteInputOffset = queued - Number(await this.callBridge(deliveredDiscreteInputInWorld, []));
    }

    if (input.type === "wheel") await this.runInBridge(nextPaintScript);
  }

  async targetAt(point: CssPoint): Promise<BrowserTarget | null> {
    const answer = await this.callBridge(targetAtScript, [point.x, point.y]);
    const parsed = v.safeParse(BrowserTargetSchema, answer);

    return parsed.success ? parsed.output : null;
  }

  async runInBridge(script: BridgeScript, ...scriptArguments: BridgeArgument[]): Promise<void> {
    await this.callBridge(script, scriptArguments);
  }

  /** Run a serialized function in the page's isolated world and return its JSON-parsed answer. */
  async callBridge(script: BridgeScript, scriptArguments: BridgeArgument[]): Promise<BridgeAnswer> {
    const body = `return (${script.toString()})(...${JSON.stringify(scriptArguments)});`;
    const { header } = await this.connection.request("call", { page: this.pageId, body });
    const answer: BridgeAnswer = JSON.parse(header.result ?? "null");

    return answer;
  }

  async close(): Promise<void> {
    this.pageListeners.delete(this.pageId);
    await this.connection.request("close", { page: this.pageId }).catch(() => undefined);
  }
}
