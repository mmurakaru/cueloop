/** A browserless engine for prototype tests: pages record their input and "capture" tiny PNG stand-ins. */

import type {
  BrowserEngine,
  BrowserEngineLauncher,
  BrowserInput,
  BrowserTarget,
  EnginePage,
  EnginePageOptions,
} from "@cueloop/browser";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

export class TestBrowserPage implements EnginePage {
  readonly html: string;
  readonly inputs: BrowserInput[] = [];
  captures = 0;
  closed = false;

  lastCapture: Uint8Array | null = null;
  /** When set, every later capture rejects with it, as a crashed page would. */
  captureFailure: Error | null = null;

  constructor(
    private readonly engine: TestBrowserEngine,
    readonly options: EnginePageOptions,
  ) {
    this.html = new TextDecoder().decode(options.artifact.html);
  }

  async capture(): Promise<Uint8Array> {
    this.captures += 1;

    if (this.captureFailure) throw this.captureFailure;

    this.lastCapture = new Uint8Array([...PNG_SIGNATURE, this.captures]);

    return this.lastCapture;
  }

  async dispatch(input: BrowserInput): Promise<void> {
    this.inputs.push(input);
  }

  async targetAt(): Promise<BrowserTarget | null> {
    return this.engine.target;
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

export class TestBrowserEngine implements BrowserEngine {
  connected = true;
  closed = 0;
  target: BrowserTarget | null = null;
  readonly pages: TestBrowserPage[] = [];

  readonly launch: BrowserEngineLauncher = async () => {
    this.connected = true;

    return this;
  };

  get page(): TestBrowserPage | undefined {
    return this.pages.at(-1);
  }

  async openPage(options: EnginePageOptions): Promise<EnginePage> {
    const page = new TestBrowserPage(this, options);

    this.pages.push(page);

    return page;
  }

  async close(): Promise<void> {
    this.closed += 1;
    this.connected = false;
  }
}
