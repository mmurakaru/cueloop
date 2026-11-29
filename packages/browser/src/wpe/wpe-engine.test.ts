/**
 * The WPE WebKit boundary, run serially against the real helper with WebKit's
 * sandbox on. Skips when no WPE runtime is installed (see native/wpe/README.md).
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { EnginePage } from "../types";
import { findWpeRuntime, launchWpeEngine, WpeUnavailableError } from "./wpe-engine";
import { wpeHelperCommand } from "./wpe-runtime";

const runtime = findWpeRuntime();
const VIEWPORT = { width: 640, height: 400, deviceScaleFactor: 1 };
const encoder = new TextEncoder();

function pngSize(png: Uint8Array) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);

  return { width: view.getUint32(16), height: view.getUint32(20) };
}

const STATUS_PAGE = `<!doctype html><meta charset="utf-8">
<style>body{margin:0;font:14px sans-serif}#status{position:fixed;left:400px;top:10px;width:220px;height:30px}.tall{height:2000px}</style>
<div id="status">status:</div>
<button id="count" style="position:absolute;left:20px;top:20px;width:100px;height:40px">Count</button>
<input id="name" style="position:absolute;left:20px;top:80px;width:200px;height:30px">
<div class="tall"></div>
<script>
const status = (text) => { document.getElementById("status").textContent = "status:" + text; };
let clicks = 0;
document.getElementById("count").addEventListener("click", () => status("clicks " + ++clicks));
document.getElementById("name").addEventListener("input", (event) => status("name " + event.target.value));
document.addEventListener("keydown", (event) => { if (event.key !== "Unidentified") status("key " + event.key + (event.shiftKey ? "+shift" : "")); });
addEventListener("scroll", () => status("scroll " + Math.round(scrollY)));
</script>`;

async function statusOf(page: EnginePage): Promise<string> {
  await page.capture();

  return (await page.targetAt({ x: 450, y: 25 }))?.quote.replace(/^status:/, "") ?? "(none)";
}

async function click(page: EnginePage, x: number, y: number) {
  const point = { x, y };

  await page.dispatch({ type: "pointer-move", point });
  await page.dispatch({ type: "pointer-down", point, button: "left" });
  await page.dispatch({ type: "pointer-up", point, button: "left" });
}

describe.skipIf(runtime === null)("WPE engine", () => {
  let engine: Awaited<ReturnType<typeof launchWpeEngine>>;

  beforeAll(async () => {
    engine = await launchWpeEngine();
  });

  afterAll(async () => {
    await engine.close();
  });

  test("renders artifact bytes into a PNG frame at the viewport's size", async () => {
    const page = await engine.openPage({
      artifact: { html: encoder.encode("<h1>Hello</h1>") },
      viewport: VIEWPORT,
    });
    const frame = await page.capture();

    expect([...frame.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
    expect(pngSize(frame)).toEqual({ width: 640, height: 400 });
    await page.close();
  });

  test("clicks in quick succession all reach the page before the next read", async () => {
    const page = await engine.openPage({
      artifact: { html: encoder.encode(STATUS_PAGE) },
      viewport: VIEWPORT,
    });

    for (let index = 0; index < 3; index++) {
      // eslint-disable-next-line no-await-in-loop -- clicks are sequential by design
      await click(page, 70, 40);
    }

    expect(await page.targetAt({ x: 450, y: 25 }).then((target) => target?.quote)).toBe(
      "status:clicks 3",
    );
    await page.close();
  });

  test("text with emoji, named keys and Shift+Tab reach the page with their DOM key names", async () => {
    const page = await engine.openPage({
      artifact: { html: encoder.encode(STATUS_PAGE) },
      viewport: VIEWPORT,
    });

    await click(page, 120, 95);
    await page.dispatch({ type: "text", text: "Grüße 🎉" });
    expect(await statusOf(page)).toBe("name Grüße 🎉");
    await page.dispatch({ type: "key-down", key: "Tab", modifiers: { shift: true } });
    await page.dispatch({ type: "key-up", key: "Tab", modifiers: { shift: true } });
    expect(await statusOf(page)).toBe("key Tab+shift");
    await page.close();
  });

  test("losing focus parks keyboard focus and regaining it restores the same field", async () => {
    const page = await engine.openPage({
      artifact: { html: encoder.encode(STATUS_PAGE) },
      viewport: VIEWPORT,
    });

    await click(page, 120, 95);
    await page.dispatch({ type: "text", text: "a" });
    await page.dispatch({ type: "focus", focused: false });
    await page.dispatch({ type: "text", text: "lost" });
    await page.dispatch({ type: "focus", focused: true });
    await page.dispatch({ type: "text", text: "b" });
    expect(await statusOf(page)).toBe("name ab");
    await page.close();
  });

  test("a select the page styles shows the page's background, not the theme's button", async () => {
    const html = `<select style="position:absolute;left:20px;top:20px;width:200px;height:40px;background:#123456;color:#fff;border:1px solid #123456"><option>Team</option></select>`;
    const page = await engine.openPage({
      artifact: { html: encoder.encode(html) },
      viewport: VIEWPORT,
      colorScheme: "dark",
    });

    await page.capture();
    const { pixels, stride } = await page.captureRaw();
    // inside the border, above the label
    const offset = 24 * stride + 120 * 4;

    // ARGB32 little-endian rows: blue, green, red, alpha
    expect([pixels[offset + 2], pixels[offset + 1], pixels[offset]]).toEqual([0x12, 0x34, 0x56]);
    await page.close();
  });

  test("a wheel delta scrolls the page by the same number of CSS pixels", async () => {
    const page = await engine.openPage({
      artifact: { html: encoder.encode(STATUS_PAGE) },
      viewport: VIEWPORT,
    });

    await page.dispatch({ type: "wheel", point: { x: 200, y: 200 }, deltaX: 0, deltaY: 300 });
    expect(await statusOf(page)).toBe("scroll 300");
    await page.close();
  });

  test("a page opened after another starts with empty storage, its own viewport and its own color scheme", async () => {
    const html = `<div id="status" style="position:fixed;left:400px;top:10px;width:220px">status:</div><script>
      document.getElementById("status").textContent = "status:" + (localStorage.getItem("visited") ?? "fresh") + " "
        + innerWidth + " " + (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
      localStorage.setItem("visited", "seen");
    </script>`;
    const first = await engine.openPage({
      artifact: { html: encoder.encode(html) },
      viewport: VIEWPORT,
    });

    expect(await statusOf(first)).toBe("fresh 640 light");
    await first.close();
    // long enough for the helper to have a started web process ready for the next page
    await Bun.sleep(400);
    const second = await engine.openPage({
      artifact: { html: encoder.encode(html) },
      viewport: { ...VIEWPORT, width: 700 },
      colorScheme: "dark",
    });

    expect(await statusOf(second)).toBe("fresh 700 dark");
    expect(pngSize(await second.capture())).toEqual({ width: 700, height: 400 });
    await second.close();
  });

  test("page script cannot reach the network or open a window", async () => {
    const hostile = `<div id="status" style="position:fixed;left:400px;top:10px">status:pending</div><script>
      const opened = window.open("https://example.com/") ? "opened" : "no window";
      fetch("https://example.com/").then(() => "fetched", () => "fetch blocked")
        .then((outcome) => { document.getElementById("status").textContent = "status:" + outcome + ", " + opened; });
    </script>`;
    const page = await engine.openPage({
      artifact: { html: encoder.encode(hostile) },
      viewport: VIEWPORT,
    });

    await Bun.sleep(500);
    expect(await statusOf(page)).toBe("fetch blocked, no window");
    await page.close();
  });
});

function childrenOf(parent: number): (number | undefined)[] {
  return Bun.spawnSync(["ps", "-axo", "pid=,ppid="])
    .stdout.toString()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter(([, parentPid]) => parentPid === parent)
    .map(([pid]) => pid);
}

describe.skipIf(runtime === null)("WPE engine lifecycle", () => {
  test("closing leaves no helper or web process behind", async () => {
    const engine = await launchWpeEngine();
    const page = await engine.openPage({
      artifact: { html: encoder.encode("<p>bye</p>") },
      viewport: VIEWPORT,
    });

    await page.capture();
    const helperPid = engine.processId;

    expect(childrenOf(helperPid).length).toBeGreaterThan(0);
    await engine.close();
    expect(childrenOf(helperPid)).toEqual([]);
  });
});

test("a missing runtime reports the engine as unavailable", async () => {
  const missing = {
    kind: "root" as const,
    root: "/nonexistent/cueloop-wpe-runtime",
    bubblewrapPath: "/usr/bin/true",
  };

  await expect(launchWpeEngine({ runtime: missing, closeTimeoutMs: 200 })).rejects.toBeInstanceOf(
    WpeUnavailableError,
  );
});

test("helper settings such as CUELOOP_WPE_PREWARM pass through the cleared environment", () => {
  const previous = process.env.CUELOOP_WPE_PREWARM;

  process.env.CUELOOP_WPE_PREWARM = "0";

  try {
    const command = wpeHelperCommand({
      kind: "root",
      root: "/nonexistent/cueloop-wpe-runtime",
      bubblewrapPath: "/usr/bin/bwrap",
    }).join(" ");

    expect(command).toContain("--clearenv");
    expect(command).toContain("--setenv CUELOOP_WPE_PREWARM 0");
  } finally {
    if (previous === undefined) delete process.env.CUELOOP_WPE_PREWARM;
    else process.env.CUELOOP_WPE_PREWARM = previous;
  }
});
