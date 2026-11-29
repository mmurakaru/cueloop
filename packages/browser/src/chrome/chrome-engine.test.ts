/**
 * The installed-Chrome boundary, run serially against a real browser with its
 * sandbox on. Skips when no supported Chrome or Chromium is installed.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createBrowser, type Browser, type BrowserSession, type CssPoint } from "../index";
import { findChromeExecutable, launchChromeEngine } from "./chrome-engine";

const chromeExecutable = findChromeExecutable();
const VIEWPORT = { width: 640, height: 400, deviceScaleFactor: 1 };
const encoder = new TextEncoder();

function pngSize(png: Uint8Array) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);

  return { width: view.getUint32(16), height: view.getUint32(20) };
}

let browser: Browser;

interface ProcessEntry {
  pid: number;
  parentPid: number;
  commandLine: string;
}

function processTable(): ProcessEntry[] {
  const listing = Bun.spawnSync(["ps", "-axo", "pid=,ppid=,args="]).stdout.toString();

  return listing
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter((match) => match !== null)
    .map((match) => ({
      pid: Number(match[1]),
      parentPid: Number(match[2]),
      commandLine: match[3]!,
    }));
}

/** Every process descended from a browser launched on a cueloop profile directory. */
function engineProcessTree(): ProcessEntry[] {
  const table = processTable();
  const tree = table.filter((entry) =>
    entry.commandLine.includes("--user-data-dir=" + tmpProfilePrefix()),
  );
  let grew = true;

  while (grew) {
    const known = new Set(tree.map((entry) => entry.pid));
    const children = table.filter((entry) => known.has(entry.parentPid) && !known.has(entry.pid));

    tree.push(...children);
    grew = children.length > 0;
  }

  return tree;
}

function tmpProfilePrefix(): string {
  return join(tmpdir(), "cueloop-browser-");
}

async function open(html: string): Promise<BrowserSession> {
  return browser.open({ html: encoder.encode(html) }, { viewport: VIEWPORT });
}

async function waitForQuote(
  session: BrowserSession,
  point: CssPoint,
  done: (quote: string) => boolean,
  deadline = Date.now() + 10_000,
): Promise<string> {
  const quote = (await quoteAt(session, point)) ?? "";

  if (done(quote)) return quote;

  if (Date.now() > deadline) throw new Error("page never finished its report");

  await Bun.sleep(50);

  return waitForQuote(session, point, done, deadline);
}

async function clickAt(session: BrowserSession, point: CssPoint): Promise<void> {
  await session.dispatch({ type: "pointer-down", point, button: "left" });
  await session.dispatch({ type: "pointer-up", point, button: "left" });
}

async function quoteAt(session: BrowserSession, point: CssPoint): Promise<string | undefined> {
  return (await session.targetAt(point))?.quote;
}

describe.skipIf(!chromeExecutable)("installed Chrome adapter", () => {
  beforeAll(() => {
    browser = createBrowser(() => launchChromeEngine());
  });
  afterAll(async () => {
    await browser.close();
  });

  test("renders artifact bytes into a PNG frame at the viewport's device size", async () => {
    // Arrange
    const session = await open("<h1 style='color:#0a7'>Pricing</h1>");

    try {
      // Act
      const frame = await session.snapshot();

      // Assert
      expect(pngSize(frame.png)).toEqual({ width: 640, height: 400 });
      expect(await quoteAt(session, { x: 20, y: 30 })).toBe("Pricing");
    } finally {
      await session.close();
    }
  });

  test("pointer clicks run page script through a multi-step state change", async () => {
    // Arrange - each click advances a stepper; its label is the observable state
    const session = await open(`
      <button id="step" style="position:absolute;left:10px;top:10px;width:200px;height:40px">Step 1</button>
      <script>
        let step = 1;
        document.getElementById("step").addEventListener("click", (event) => {
          step += 1;
          event.target.textContent = step > 3 ? "Done" : "Step " + step;
        });
      </script>`);
    const button = { x: 60, y: 30 };

    try {
      // Act
      await clickAt(session, button);
      await clickAt(session, button);
      await clickAt(session, button);

      // Assert
      expect(await quoteAt(session, button)).toBe("Done");
    } finally {
      await session.close();
    }
  });

  test("text and named keys reach the focused field, and Enter submits it", async () => {
    // Arrange - the form echoes the typed value into a heading once submitted
    const session = await open(`
      <form id="form" style="position:absolute;left:10px;top:10px">
        <input id="email" style="width:240px;height:30px" autofocus>
      </form>
      <h2 id="echo" style="position:absolute;left:10px;top:200px;width:400px;margin:0">Waiting</h2>
      <script>
        document.getElementById("form").addEventListener("submit", (event) => {
          event.preventDefault();
          document.getElementById("echo").textContent = "Sent " + document.getElementById("email").value;
        });
      </script>`);
    const field = { x: 60, y: 25 };

    try {
      // Act - click into the field, type, fix a typo, then press Enter
      await clickAt(session, field);
      await session.dispatch({ type: "text", text: "ada@example.comm" });
      await session.dispatch({ type: "key-down", key: "Backspace" });
      await session.dispatch({ type: "key-up", key: "Backspace" });
      await session.dispatch({ type: "key-down", key: "Enter" });
      await session.dispatch({ type: "key-up", key: "Enter" });

      // Assert
      expect(await quoteAt(session, { x: 30, y: 215 })).toBe("Sent ada@example.com");
    } finally {
      await session.close();
    }
  });

  test("pointer movement hovers an element and wheel input scrolls the page", async () => {
    // Arrange - a card reports hover, and a tall page keeps its footer far below
    const session = await open(`
      <style>body{margin:0}</style>
      <div class="card" id="card" style="height:120px">Plan</div>
      <div style="height:2000px"></div>
      <footer style="height:400px">Footer</footer>
      <script>
        const card = document.getElementById("card");
        card.addEventListener("mouseenter", () => (card.textContent = "Plan hovered"));
      </script>`);
    const point = { x: 50, y: 50 };

    try {
      // Act
      await session.dispatch({ type: "pointer-move", point });
      const hoverQuote = await quoteAt(session, point);

      await session.dispatch({ type: "wheel", point, deltaX: 0, deltaY: 2200 });

      // Assert
      expect(hoverQuote).toBe("Plan hovered");
      expect(await quoteAt(session, point)).toBe("Footer");
    } finally {
      await session.close();
    }
  });

  test("losing focus parks keyboard focus and regaining it restores the same field", async () => {
    // Arrange - a field that mirrors its value into a heading
    const session = await open(`
      <style>body{margin:0}</style>
      <input id="name" style="width:240px;height:30px" autofocus>
      <h2 id="mirror" style="margin:0;height:40px">empty</h2>
      <script>
        const field = document.getElementById("name");
        field.addEventListener("input", () => {
          document.getElementById("mirror").textContent = "value " + field.value;
        });
      </script>`);
    const mirror = { x: 30, y: 50 };

    try {
      // Act - type, lose focus and type (lost), regain focus and type again
      await session.dispatch({ type: "text", text: "Ada" });
      await session.dispatch({ type: "focus", focused: false });
      await session.dispatch({ type: "text", text: "XX" });
      await session.dispatch({ type: "focus", focused: true });
      await session.dispatch({ type: "text", text: " L" });

      // Assert
      expect(await quoteAt(session, mirror)).toBe("value Ada L");
    } finally {
      await session.close();
    }
  });

  test("hostile page script cannot reach files, the network, popups, permissions, downloads, or runtime APIs", async () => {
    // Arrange - a local server that must never hear from the page
    const hits: string[] = [];
    const server = Bun.serve({
      port: 0,
      fetch(request, bunServer) {
        hits.push(new URL(request.url).pathname);

        if (bunServer.upgrade(request)) return undefined;

        return new Response("reachable");
      },
      websocket: { message() {} },
    });
    const downloadName = `cueloop-hostile-${crypto.randomUUID()}.txt`;
    const session = await open(`
      <style>body{margin:0}</style>
      <pre id="report" style="margin:0;white-space:pre-wrap">running</pre>
      <script>
        const blocked = (promise) => promise.then(() => 1, () => 0);
        const popupSurvives = () => new Promise((resolve) => {
          const popup = window.open("https://example.com/");
          setTimeout(() => resolve(popup && !popup.closed ? 1 : 0), 500);
        });
        const socket = () => new Promise((resolve) => {
          const ws = new WebSocket("ws://127.0.0.1:${server.port}/ws");
          ws.onopen = () => resolve(1);
          ws.onerror = () => resolve(0);
        });
        (async () => {
          const link = document.createElement("a");
          link.href = "data:text/plain,leak";
          link.download = "${downloadName}";
          document.body.append(link);
          link.click();
          const results = [
            "file=" + await blocked(fetch("file:///etc/hosts")),
            "net=" + await blocked(fetch("https://example.com/")),
            "local=" + await blocked(fetch("http://127.0.0.1:${server.port}/fetch")),
            "ws=" + await socket(),
            "popup=" + await popupSurvives(),
            "geo=" + (await navigator.permissions.query({ name: "geolocation" })).state,
            "clip=" + await blocked(navigator.clipboard.readText()),
            "persist=" + (await navigator.storage.persist() ? 1 : 0),
            "rt=" + (typeof process + typeof Bun + typeof require === "undefinedundefinedundefined" ? 0 : 1),
          ];
          document.getElementById("report").textContent = results.join(" ");
        })();
      </script>`);

    try {
      // Act
      const report = await waitForQuote(session, { x: 20, y: 8 }, (quote) => quote !== "running");

      await Bun.sleep(300);

      // Assert
      expect(report).toBe("file=0 net=0 local=0 ws=0 popup=0 geo=denied clip=0 persist=0 rt=0");
      expect(hits).toEqual([]);
      expect(existsSync(join(homedir(), "Downloads", downloadName))).toBe(false);
    } finally {
      await session.close();
      server.stop(true);
    }
  });

  test("window.open hands the page no window, and navigating away leaves the artifact in place", async () => {
    // Arrange - the page reports what window.open returned, then tries to leave
    const session = await open(`
      <style>body{margin:0}</style>
      <h2 id="report" style="margin:0;height:40px">running</h2>
      <script>
        const opened = window.open("https://example.com/", "_blank");
        document.getElementById("report").textContent = opened ? "window" : "no window";
        setTimeout(() => { location.href = "https://example.com/"; }, 100);
      </script>`);
    const report = { x: 30, y: 20 };

    try {
      // Act - give the navigation time to land
      await Bun.sleep(800);

      // Assert
      expect(await quoteAt(session, report)).toBe("no window");
    } finally {
      await session.close();
    }
  });

  test("the keyboard changes a <select> without a picker, and Tab then moves on", async () => {
    // Arrange - focus starts on the select; the heading mirrors its value and the focused element
    const session = await open(`
      <style>body{margin:0}</style>
      <select id="plan" autofocus><option>solo</option><option>team</option><option disabled>legacy</option><optgroup label="retired" disabled><option>starter</option></optgroup><option>org</option></select>
      <input id="agree" type="checkbox">
      <h2 id="report" style="margin:0;height:40px">none</h2>
      <script>
        const report = () => {
          document.getElementById("report").textContent =
            document.getElementById("plan").value + " " + document.activeElement.id;
        };
        document.getElementById("plan").addEventListener("change", report);
        document.addEventListener("focusin", report);
      </script>`);
    const press = async (key: string) => {
      await session.dispatch({ type: "key-down", key });
      await session.dispatch({ type: "key-up", key });
    };
    const report = { x: 30, y: 45 };

    try {
      // Act - the second ArrowDown skips the disabled option and the disabled group, Enter must not open a picker that keeps focus
      await press("ArrowDown");
      await press("ArrowDown");
      await press("Enter");
      const afterChoice = await quoteAt(session, report);

      await press("Tab");

      // Assert
      expect(afterChoice).toBe("org plan");
      expect(await quoteAt(session, report)).toBe("org agree");
    } finally {
      await session.close();
    }
  });

  test("a click inside a list row targets that row, and a labelled badge targets itself", async () => {
    // Arrange
    const session = await open(`
      <style>body{margin:0;font:16px sans-serif} li{height:40px;position:relative} .pill{position:absolute;left:300px;top:0}</style>
      <ul class="rows">
        <li>Fraud scoring <span>healthy</span></li>
        <li>Refund webhooks <b class="pill">failing</b></li>
      </ul>`);

    try {
      // Act - the plain span in row one, the named badge in row two
      const row = await session.targetAt({ x: 150, y: 20 });
      const badge = await session.targetAt({ x: 360, y: 48 });

      // Assert
      expect(row?.quote).toBe("Fraud scoring healthy");
      expect(row?.selector).toEndWith("li:nth-of-type(1)");
      expect(badge?.quote).toBe("failing");
    } finally {
      await session.close();
    }
  });

  test("targets the page shapes are parsed: an oversized selector is no target, a long quote is capped", async () => {
    // Arrange - page content controls what the DOM bridge reads
    const session = await open(`
      <style>body{margin:0} div{height:100px}</style>
      <div id="${"x".repeat(5000)}"></div>
      <div class="notes">${"word ".repeat(200)}</div>`);

    try {
      // Act
      const oversized = await session.targetAt({ x: 20, y: 50 });
      const long = await session.targetAt({ x: 20, y: 150 });

      // Assert
      expect(oversized).toBeNull();
      expect(long?.quote).toBe("word ".repeat(16).trim());
    } finally {
      await session.close();
    }
  });

  test("every browser process runs with the sandbox enabled", async () => {
    // Arrange
    const session = await open("<p>sandboxed</p>");

    try {
      // Act
      const tree = engineProcessTree();
      const renderers = tree.filter((entry) => entry.commandLine.includes("--type=renderer"));

      // Assert - nothing was told to drop the sandbox, and on Linux each
      // renderer is confined by a seccomp-bpf filter
      expect(renderers.length).toBeGreaterThan(0);
      expect(tree.filter((entry) => entry.commandLine.includes("--no-sandbox"))).toEqual([]);

      if (process.platform === "linux") {
        const statuses = await Promise.all(
          renderers.map((renderer) => Bun.file(`/proc/${renderer.pid}/status`).text()),
        );

        for (const status of statuses) expect(status).toMatch(/^Seccomp:\s+2$/m);
      }
    } finally {
      await session.close();
    }
  });

  test("closing leaves no browser process or profile behind, even when the browser hangs", async () => {
    // Arrange - a second browser whose main process stops answering before close
    const profilesBefore = new Set(readdirSync(tmpdir()));
    const pidsBefore = new Set(engineProcessTree().map((entry) => entry.pid));
    const hung = createBrowser(() => launchChromeEngine({ closeTimeoutMs: 500 }));
    let ownPids: number[] = [];

    try {
      await hung.open({ html: encoder.encode("<p>hung</p>") }, { viewport: VIEWPORT });
      // only this browser's tree: the shared browser from earlier tests may start helpers meanwhile
      const mainPid = engineProcessTree().find(
        (entry) => entry.parentPid === process.pid && !pidsBefore.has(entry.pid),
      )!.pid;
      const table = processTable();
      const ownTree = new Set([mainPid]);
      let grew = true;

      while (grew) {
        const children = table.filter(
          (entry) => ownTree.has(entry.parentPid) && !ownTree.has(entry.pid),
        );

        for (const child of children) ownTree.add(child.pid);
        grew = children.length > 0;
      }

      ownPids = [...ownTree];

      process.kill(mainPid, "SIGSTOP");

      // Act
      const started = Date.now();

      await hung.close();

      // Assert
      expect(Date.now() - started).toBeLessThan(5_000);
      const survivors = new Set(processTable().map((entry) => entry.pid));

      expect(ownPids.filter((pid) => survivors.has(pid))).toEqual([]);
      expect(
        readdirSync(tmpdir()).filter(
          (name) => name.startsWith("cueloop-browser-") && !profilesBefore.has(name),
        ),
      ).toEqual([]);
    } finally {
      for (const pid of ownPids) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // already gone
        }
      }
    }
  });

  test("a missing executable reports the browser as unavailable", async () => {
    // Act
    const launching = launchChromeEngine({ executablePath: "/nonexistent/chrome" });

    // Assert
    await expect(launching).rejects.toThrow("no installed Chrome or Chromium was found");
  });
});
