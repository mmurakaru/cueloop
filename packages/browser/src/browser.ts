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
  private failure: Error | null = null;
  private inputQueue: Promise<void> = Promise.resolve();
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

    for (;;) {
      if (this.failure) throw this.failure;

      if (this.closed) return;

      const latest = this.latest;

      if (latest && latest.sequence > seen) {
        seen = latest.sequence;
        yield latest;
      } else {
        // eslint-disable-next-line no-await-in-loop -- a reader waits for the next capture, one at a time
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

    // inputs reach the page one at a time in call order, so a key-up can never
    // overtake its key-down even when the caller does not wait between them
    const delivered = this.inputQueue.then(() => this.page.dispatch(input));

    this.inputQueue = delivered.catch(() => undefined);
    await delivered;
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
          // eslint-disable-next-line no-await-in-loop -- captures are serial by design: one in flight
          await this.snapshot();
        }
      } catch (error) {
        // a capture racing close has nobody left to show its frame to
        // and a failed capture ends the session, so its page is not left open
        if (!this.closed) {
          this.failure = error instanceof Error ? error : new Error(String(error));
          void this.close();
        }
      } finally {
        this.capturing = false;
      }
    })();
  }

  async targetAt(point: CssPoint): Promise<BrowserTarget | null> {
    this.assertOpen();

    return this.page.targetAt(point);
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
