import { afterEach, describe, expect, test } from "bun:test";
import { createBrowser, type Browser } from "./browser";
import type {
  BrowserEngine,
  BrowserFrame,
  BrowserInput,
  EnginePage,
  EnginePageOptions,
} from "./types";

const VIEWPORT = { width: 800, height: 600, deviceScaleFactor: 1 };
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** What a fake page paints: its HTML and every input it has received, in order. */
interface FakePaint {
  html: string;
  inputs: string[];
}

function paintOf(frame: BrowserFrame): FakePaint {
  return JSON.parse(decoder.decode(frame.png));
}

function describeInput(input: BrowserInput): string {
  if (input.type === "text") return `text:${input.text}`;

  if (input.type === "key-down" || input.type === "key-up") return `${input.type}:${input.key}`;

  if (input.type === "focus") return `focus:${input.focused}`;

  return `${input.type}:${input.point.x},${input.point.y}`;
}

/** A browserless engine: each page "renders" its HTML and received input as JSON bytes. */
class FakeEngine implements BrowserEngine {
  connected = true;
  launches = 0;
  closed = 0;
  pages: FakePage[] = [];
  targetData: unknown = null;
  firstCaptureFailure: Error | null = null;

  async openPage(options: EnginePageOptions): Promise<EnginePage> {
    const page = new FakePage(this, options);

    page.captureFailure = this.firstCaptureFailure;
    this.pages.push(page);

    return page;
  }

  async close(): Promise<void> {
    this.closed += 1;
    this.connected = false;
  }
}

class FakePage implements EnginePage {
  inputs: string[] = [];
  captures = 0;
  closed = false;
  readonly html: string;
  captureGate: Promise<void> | null = null;
  captureFailure: Error | null = null;

  constructor(
    private readonly engine: FakeEngine,
    readonly options: EnginePageOptions,
  ) {
    this.html = decoder.decode(options.artifact.html);
  }

  async capture(): Promise<Uint8Array> {
    const painted: FakePaint = { html: this.html, inputs: [...this.inputs] };

    await this.captureGate;

    if (this.captureFailure) throw this.captureFailure;

    this.captures += 1;

    return encoder.encode(JSON.stringify(painted));
  }

  async dispatch(input: BrowserInput): Promise<void> {
    this.inputs.push(describeInput(input));
  }

  async targetAt(): Promise<unknown> {
    return this.engine.targetData;
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

let engine: FakeEngine;
let browser: Browser;

function openBrowser(options: Parameters<typeof createBrowser>[1] = {}): Browser {
  engine = new FakeEngine();
  browser = createBrowser(async () => {
    engine.launches += 1;
    engine.connected = true;

    return engine;
  }, options);

  return browser;
}

function artifact(html: string) {
  return { html: encoder.encode(html) };
}

async function nextFrame(frames: AsyncIterator<BrowserFrame>): Promise<BrowserFrame> {
  const result = await frames.next();

  if (result.done) throw new Error("frame stream ended");

  return result.value;
}

afterEach(async () => {
  await browser?.close();
});

describe("browser session", () => {
  test("the first frame renders the artifact bytes", async () => {
    // Arrange
    openBrowser();

    // Act
    const session = await browser.open(artifact("<h1>Pricing</h1>"), { viewport: VIEWPORT });
    const frame = await nextFrame(session.frames()[Symbol.asyncIterator]());

    // Assert
    expect(paintOf(frame)).toEqual({ html: "<h1>Pricing</h1>", inputs: [] });
    expect(frame.viewport).toEqual(VIEWPORT);
  });

  test("dispatched input reaches the page and the next frame shows its effect", async () => {
    // Arrange
    openBrowser();
    const session = await browser.open(artifact("<button>Buy</button>"), { viewport: VIEWPORT });
    const frames = session.frames()[Symbol.asyncIterator]();

    await nextFrame(frames);

    // Act
    await session.dispatch({ type: "pointer-down", point: { x: 10, y: 20 }, button: "left" });

    // Assert
    expect(paintOf(await nextFrame(frames)).inputs).toEqual(["pointer-down:10,20"]);
  });

  test("a burst of input during a slow capture coalesces into one frame of the latest state", async () => {
    // Arrange - hold the page's next capture open while input keeps arriving
    openBrowser();
    const session = await browser.open(artifact("<input>"), { viewport: VIEWPORT });
    const frames = session.frames()[Symbol.asyncIterator]();
    const page = engine.pages[0]!;
    let releaseCapture = (): void => undefined;

    await nextFrame(frames);
    page.captureGate = new Promise((resolve) => (releaseCapture = resolve));

    // Act
    await session.dispatch({ type: "text", text: "a" });
    await session.dispatch({ type: "text", text: "b" });
    await session.dispatch({ type: "text", text: "c" });
    page.captureGate = null;
    releaseCapture();
    let frame = await nextFrame(frames);

    while (paintOf(frame).inputs.length < 3) frame = await nextFrame(frames);

    // Assert - the stale "a"-only capture is replaced, and the burst cost one
    // follow-up capture rather than one per keystroke
    expect(paintOf(frame).inputs).toEqual(["text:a", "text:b", "text:c"]);
    expect(page.captures).toBe(3);
  });

  test("targetAt returns the element the page reports under a point", async () => {
    // Arrange
    openBrowser();
    const session = await browser.open(artifact("<div class='card'>Pro</div>"), {
      viewport: VIEWPORT,
    });

    engine.targetData = {
      selector: "main > div.card",
      quote: "Pro",
      rect: { x: 40, y: 80, width: 320, height: 200 },
    };

    // Act
    const target = await session.targetAt({ x: 50, y: 90 });

    // Assert
    expect(target).toEqual({
      selector: "main > div.card",
      quote: "Pro",
      rect: { x: 40, y: 80, width: 320, height: 200 },
    });
  });

  test("targetAt rejects page data that is not a well-formed target", async () => {
    // Arrange - the page's script controls what comes back, so treat it as hostile
    openBrowser();
    const session = await browser.open(artifact("<p>x</p>"), { viewport: VIEWPORT });
    const malformed: unknown[] = [
      "main > p",
      { selector: "", quote: "x", rect: { x: 0, y: 0, width: 1, height: 1 } },
      { selector: "p", quote: 42, rect: { x: 0, y: 0, width: 1, height: 1 } },
      { selector: "p", quote: "x", rect: { x: Number.NaN, y: 0, width: 1, height: 1 } },
      { selector: "p", quote: "x", rect: { x: 0, y: 0, width: -5, height: 1 } },
      { selector: "p".repeat(5000), quote: "x", rect: { x: 0, y: 0, width: 1, height: 1 } },
    ];
    const results: unknown[] = [];

    // Act
    for (const data of malformed) {
      engine.targetData = data;
      results.push(await session.targetAt({ x: 1, y: 1 }));
    }

    // Assert
    expect(results).toEqual([null, null, null, null, null, null]);
  });

  test("targetAt trims a long quote and drops fields the page added", async () => {
    // Arrange
    openBrowser();
    const session = await browser.open(artifact("<p>x</p>"), { viewport: VIEWPORT });

    engine.targetData = {
      selector: "main > p",
      quote: "word ".repeat(100),
      rect: { x: 1, y: 2, width: 3, height: 4, extra: "ignored" },
      onclick: "steal()",
    };

    // Act
    const target = await session.targetAt({ x: 1, y: 1 });

    // Assert
    expect(target).toEqual({
      selector: "main > p",
      quote: "word word word word word word word word word word word word word word word word",
      rect: { x: 1, y: 2, width: 3, height: 4 },
    });
  });

  test("an artifact over the byte limit is refused before the engine opens a page", async () => {
    // Arrange
    openBrowser({ limits: { maxArtifactBytes: 16 } });

    // Act
    const opening = browser.open(artifact("<p>" + "x".repeat(64) + "</p>"), { viewport: VIEWPORT });

    // Assert
    await expect(opening).rejects.toThrow("HTML artifact is 71 bytes; the limit is 16");
    expect(engine.pages).toHaveLength(0);
  });

  test("a viewport over the pixel limit is refused", async () => {
    // Arrange
    openBrowser({ limits: { maxViewportPixels: 1000 * 1000 } });

    // Act
    const opening = browser.open(artifact("<p>x</p>"), {
      viewport: { width: 800, height: 700, deviceScaleFactor: 2 },
    });

    // Assert - 1600 x 1400 device pixels
    await expect(opening).rejects.toThrow(
      "viewport is 2240000 device pixels; the limit is 1000000",
    );
  });

  test("text input over the length limit is refused and never reaches the page", async () => {
    // Arrange
    openBrowser({ limits: { maxTextInputLength: 4 } });
    const session = await browser.open(artifact("<input>"), { viewport: VIEWPORT });

    // Act
    const typing = session.dispatch({ type: "text", text: "hello" });

    // Assert
    await expect(typing).rejects.toThrow("text input is 5 characters; the limit is 4");
    expect(engine.pages[0]!.inputs).toEqual([]);
  });

  test("closing a session closes its page once, ends its frame stream, and refuses more input", async () => {
    // Arrange
    openBrowser();
    const session = await browser.open(artifact("<p>x</p>"), { viewport: VIEWPORT });
    const frames = session.frames()[Symbol.asyncIterator]();

    await nextFrame(frames);
    const waiting = frames.next();

    // Act
    await session.close();
    await session.close();

    // Assert
    expect(await waiting).toEqual({ done: true, value: undefined });
    expect(engine.pages[0]!.closed).toBe(true);
    await expect(session.dispatch({ type: "text", text: "x" })).rejects.toThrow(
      "browser session is closed",
    );
    expect(engine.pages[0]!.inputs).toEqual([]);
  });

  test("a capture that fails after input ends the frame stream with the engine's error", async () => {
    // Arrange
    openBrowser();
    const session = await browser.open(artifact("<p>x</p>"), { viewport: VIEWPORT });
    const frames = session.frames()[Symbol.asyncIterator]();

    await nextFrame(frames);
    engine.pages[0]!.captureFailure = new Error("Target crashed");

    // Act
    await session.dispatch({ type: "pointer-move", point: { x: 1, y: 1 } });

    // Assert
    await expect(frames.next()).rejects.toThrow("Target crashed");
  });

  test("closing the browser closes every open session and the engine, once", async () => {
    // Arrange
    openBrowser();
    const first = await browser.open(artifact("<p>1</p>"), { viewport: VIEWPORT });
    const second = await browser.open(artifact("<p>2</p>"), { viewport: VIEWPORT });

    // Act
    await Promise.all([browser.close(), browser.close()]);

    // Assert
    expect(engine.pages.map((page) => page.closed)).toEqual([true, true]);
    expect(engine.closed).toBe(1);
    await expect(first.snapshot()).rejects.toThrow("browser session is closed");
    await expect(second.dispatch({ type: "focus", focused: true })).rejects.toThrow(
      "browser session is closed",
    );
    await expect(browser.open(artifact("<p>3</p>"), { viewport: VIEWPORT })).rejects.toThrow(
      "browser is closed",
    );
  });

  test("a disconnected engine is relaunched on the next open", async () => {
    // Arrange - the engine process died after serving one session
    openBrowser();
    await browser.open(artifact("<p>1</p>"), { viewport: VIEWPORT });
    engine.connected = false;

    // Act
    const session = await browser.open(artifact("<p>2</p>"), { viewport: VIEWPORT });

    // Assert
    expect(engine.launches).toBe(2);
    expect(paintOf(await session.snapshot()).html).toBe("<p>2</p>");
  });

  test("a failed engine launch surfaces its error and the next open tries again", async () => {
    // Arrange
    let attempts = 0;

    engine = new FakeEngine();
    browser = createBrowser(async () => {
      attempts += 1;

      if (attempts === 1) throw new Error("no usable sandbox");

      return engine;
    });

    // Act
    const failed = browser.open(artifact("<p>x</p>"), { viewport: VIEWPORT });

    await expect(failed).rejects.toThrow("no usable sandbox");
    const session = await browser.open(artifact("<p>x</p>"), { viewport: VIEWPORT });

    // Assert
    expect(attempts).toBe(2);
    expect(paintOf(await session.snapshot()).html).toBe("<p>x</p>");
  });

  test("a session that outlives its duration limit closes itself", async () => {
    // Arrange
    openBrowser({ limits: { maxSessionMs: 20 } });
    const session = await browser.open(artifact("<p>x</p>"), { viewport: VIEWPORT });
    const frames = session.frames()[Symbol.asyncIterator]();

    await nextFrame(frames);

    // Act - the stream ends on its own once the limit passes
    const end = await frames.next();

    // Assert
    expect(end.done).toBe(true);
    expect(engine.pages[0]!.closed).toBe(true);
  });

  test("a page whose first capture fails is closed and open rejects with the engine's error", async () => {
    // Arrange
    openBrowser();
    engine.firstCaptureFailure = new Error("Page crashed during load");

    // Act
    const opening = browser.open(artifact("<p>x</p>"), { viewport: VIEWPORT });

    // Assert
    await expect(opening).rejects.toThrow("Page crashed during load");
    expect(engine.pages[0]!.closed).toBe(true);
  });
});
