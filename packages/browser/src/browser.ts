import * as v from "valibot";
import type {
  BrowserArtifact,
  BrowserEngine,
  BrowserEngineLauncher,
  BrowserFrame,
  BrowserInput,
  BrowserLimits,
  BrowserSession,
  BrowserSessionOptions,
  BrowserTarget,
  CssPoint,
  EnginePage,
} from "./types";

const MAX_SELECTOR_LENGTH = 1024;
const MAX_QUOTE_LENGTH = 80;
const MAX_RAW_QUOTE_LENGTH = 100_000;

const FiniteSchema = v.pipe(v.number(), v.finite());
const ExtentSchema = v.pipe(v.number(), v.finite(), v.minValue(0));
// Page script controls the DOM bridge's answer, so only a well-formed target crosses into cueloop.
const TargetSchema = v.object({
  selector: v.pipe(v.string(), v.minLength(1), v.maxLength(MAX_SELECTOR_LENGTH)),
  quote: v.pipe(
    v.string(),
    v.maxLength(MAX_RAW_QUOTE_LENGTH),
    v.transform((quote) => quote.replace(/\s+/g, " ").trim().slice(0, MAX_QUOTE_LENGTH).trim()),
  ),
  rect: v.object({ x: FiniteSchema, y: FiniteSchema, width: ExtentSchema, height: ExtentSchema }),
});

export const DEFAULT_BROWSER_LIMITS: BrowserLimits = {
  maxArtifactBytes: 8 * 1024 * 1024,
  maxViewportPixels: 4096 * 4096,
  maxSessionMs: 2 * 60 * 60 * 1000,
  maxTextInputLength: 4096,
};

/** A request exceeded one of the session's resource limits. */
export class BrowserLimitError extends Error {
  override readonly name = "BrowserLimitError";
}

function checkOpenLimits(
  artifact: BrowserArtifact,
  options: BrowserSessionOptions,
  limits: BrowserLimits,
): void {
  if (artifact.html.byteLength > limits.maxArtifactBytes) {
    throw new BrowserLimitError(
      `HTML artifact is ${artifact.html.byteLength} bytes; the limit is ${limits.maxArtifactBytes}`,
    );
  }

  const { width, height, deviceScaleFactor } = options.viewport;
  const devicePixels =
    Math.round(width * deviceScaleFactor) * Math.round(height * deviceScaleFactor);

  if (!(devicePixels > 0) || devicePixels > limits.maxViewportPixels) {
    throw new BrowserLimitError(
      `viewport is ${devicePixels} device pixels; the limit is ${limits.maxViewportPixels}`,
    );
  }
}

/** The session was closed, by its owner, its browser, or its duration limit. */
export class BrowserSessionClosedError extends Error {
  override readonly name = "BrowserSessionClosedError";

  constructor() {
    super("browser session is closed");
  }
}

export interface BrowserOptions {
  limits?: Partial<BrowserLimits>;
}

export interface Browser {
  open(artifact: BrowserArtifact, options: BrowserSessionOptions): Promise<BrowserSession>;
  close(): Promise<void>;
}

export function createBrowser(
  launchEngine: BrowserEngineLauncher,
  options: BrowserOptions = {},
): Browser {
  const limits = { ...DEFAULT_BROWSER_LIMITS, ...options.limits };
  const sessions = new Set<PageSession>();
  let engine: Promise<BrowserEngine> | null = null;
  let closing: Promise<void> | null = null;

  const assertOpen = (): void => {
    if (closing) throw new Error("browser is closed");
  };
  // One engine serves every session; a launch that failed or an engine that
  // has since disconnected is replaced on the next open instead of reused.
  const connectedEngine = async (): Promise<BrowserEngine> => {
    const current = engine ? await engine.catch(() => null) : null;

    if (current?.connected) return current;

    const launching = launchEngine();

    engine = launching;

    return launching.catch((error) => {
      if (engine === launching) engine = null;

      throw error;
    });
  };

  return {
    async open(artifact, sessionOptions) {
      assertOpen();
      checkOpenLimits(artifact, sessionOptions, limits);
      const page = await (await connectedEngine()).openPage({ ...sessionOptions, artifact });
      const session = new PageSession(page, sessionOptions, limits, () => sessions.delete(session));

      sessions.add(session);

      // the browser may have closed while the engine was opening this page
      if (closing) {
        await session.close();
        assertOpen();
      }

      try {
        await session.snapshot();
      } catch (error) {
        await session.close();
        throw error;
      }

      return session;
    },
    close() {
      closing ??= (async () => {
        await Promise.all([...sessions].map((session) => session.close()));
        const launched = await engine?.catch(() => null);

        await launched?.close();
      })();

      return closing;
    },
  };
}

class PageSession implements BrowserSession {
  readonly viewport;
  private latest: BrowserFrame | null = null;
  private sequence = 0;
  private readonly waiters = new Set<() => void>();
  private capturing = false;
  private captureRequested = false;
  private closing: Promise<void> | null = null;
  private failure: unknown = null;
  private readonly expiry: ReturnType<typeof setTimeout>;

  constructor(
    private readonly page: EnginePage,
    options: BrowserSessionOptions,
    private readonly limits: BrowserLimits,
    private readonly onClose: () => void,
  ) {
    this.viewport = options.viewport;
    this.expiry = setTimeout(() => void this.close(), limits.maxSessionMs);
    // the duration limit must never be what keeps the host process alive
    this.expiry.unref?.();
  }

  private get closed(): boolean {
    return this.closing !== null;
  }

  private assertOpen(): void {
    if (this.closed) throw new BrowserSessionClosedError();
  }

  private wakeFrameReaders(): void {
    for (const wake of this.waiters) wake();

    this.waiters.clear();
  }

  async snapshot(): Promise<BrowserFrame> {
    this.assertOpen();
    const png = await this.page.capture();

    this.assertOpen();
    this.sequence += 1;
    this.latest = { png, viewport: this.viewport, sequence: this.sequence };
    this.wakeFrameReaders();

    return this.latest;
  }

  async *frames(): AsyncIterable<BrowserFrame> {
    let seen = 0;

    while (!this.closed) {
      if (this.failure) throw this.failure;

      const latest = this.latest;

      if (latest && latest.sequence > seen) {
        seen = latest.sequence;
        yield latest;
      } else {
        await new Promise<void>((resolve) => this.waiters.add(resolve));
      }
    }
  }

  async dispatch(input: BrowserInput): Promise<void> {
    this.assertOpen();

    if (input.type === "text" && input.text.length > this.limits.maxTextInputLength) {
      throw new BrowserLimitError(
        `text input is ${input.text.length} characters; the limit is ${this.limits.maxTextInputLength}`,
      );
    }

    await this.page.dispatch(input);
    this.requestCapture();
  }

  /** At most one capture runs; input arriving meanwhile folds into a single follow-up capture. */
  private requestCapture(): void {
    this.captureRequested = true;

    if (this.capturing) return;

    this.capturing = true;
    void (async () => {
      try {
        while (this.captureRequested) {
          this.captureRequested = false;
          await this.snapshot();
        }
      } catch (error) {
        // a capture racing close has nobody left to show its frame to
        if (!this.closed) {
          this.failure = error;
          this.wakeFrameReaders();
        }
      } finally {
        this.capturing = false;
      }
    })();
  }

  async targetAt(point: CssPoint): Promise<BrowserTarget | null> {
    this.assertOpen();
    const parsed = v.safeParse(TargetSchema, await this.page.targetAt(point));

    return parsed.success ? parsed.output : null;
  }

  close(): Promise<void> {
    this.closing ??= (async () => {
      clearTimeout(this.expiry);
      this.onClose();
      this.wakeFrameReaders();
      await this.page.close().catch(() => undefined);
    })();

    return this.closing;
  }
}
