/**
 * The client's side of HTML prototype review: one lazily created
 * `@cueloop/browser` instance per process, backed by WPE WebKit on Linux or
 * installed Chrome (see prototypeBrowserEngineChoice), plus the terminal-cell
 * to CSS-pixel mapping the client owns. The browser modules are imported on
 * first open, so plan, diff, reply and Markdown prototype review
 * never load them.
 */

import type {
  Browser,
  BrowserEngineLauncher,
  BrowserSession,
  BrowserSessionOptions,
  BrowserTarget,
  CssPoint,
  CssRect,
} from "@cueloop/browser";

export interface PrototypeViewport {
  width: number;
  height: number;
}

interface ImageCells {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Cell click -> CSS pixel inside the letterboxed image, or null when outside it. */
export function imageCellToCss(
  event: { x: number; y: number },
  image: ImageCells,
  viewport: PrototypeViewport,
): CssPoint | null {
  const columnInImage = event.x - image.x;
  const rowInImage = event.y - image.y;

  if (
    columnInImage < 0 ||
    rowInImage < 0 ||
    columnInImage >= image.width ||
    rowInImage >= image.height
  ) {
    return null;
  }

  return {
    x: ((columnInImage + 0.5) / image.width) * viewport.width,
    y: ((rowInImage + 0.5) / image.height) * viewport.height,
  };
}

/** CSS pixel rect -> the image cell it maps to, for anchoring overlays. */
export function cssBoxToCell(box: CssRect, image: ImageCells, viewport: PrototypeViewport) {
  const scaleColumn = image.width / viewport.width;
  const scaleRow = image.height / viewport.height;

  return {
    column: image.x + Math.floor(box.x * scaleColumn),
    row: image.y + Math.floor(box.y * scaleRow),
    // the cells the box touches, so a card placed after it never overlaps its last row
    columns: Math.max(
      1,
      Math.ceil((box.x + box.width) * scaleColumn) - Math.floor(box.x * scaleColumn),
    ),
    rows: Math.max(1, Math.ceil((box.y + box.height) * scaleRow) - Math.floor(box.y * scaleRow)),
  };
}

/** Cells relative to the image region's top-left corner. */
interface RegionCellBox {
  column: number;
  row: number;
  columns: number;
  rows: number;
}

/**
 * Where the comment card sits in the region: `top` when it hangs from a row and
 * grows down, `bottom` when it stands on a row and grows up, so a card opened
 * above an element keeps clear of it as its text wraps onto more rows.
 */
export type ComposerPlacement = { left: number; top: number } | { left: number; bottom: number };

/**
 * Where the comment card opens for a selected element, relative to the region:
 * below it when the card has room to grow there, else above it, standing on
 * the element's top row so it grows upward; either way the card never covers
 * the element being annotated. `composer.rows` is the room the card needs as a
 * comment wraps. Only an element with too little room on both sides gets the
 * card over its top edge. Always starts inside the region.
 */
export function composerPlacement(
  element: RegionCellBox,
  region: { columns: number; rows: number },
  composer: { columns: number; rows: number },
): ComposerPlacement {
  const below = element.row + element.rows;
  const left = Math.min(
    Math.max(0, element.column),
    Math.max(0, region.columns - composer.columns),
  );

  if (region.rows - below >= composer.rows) return { left, top: below };

  if (element.row >= composer.rows) return { left, bottom: region.rows - element.row };

  return {
    left,
    top: Math.min(Math.max(0, element.row), Math.max(0, region.rows - composer.rows)),
  };
}

export type PrototypeElement = BrowserTarget;

let engineOverride: BrowserEngineLauncher | null = null;
let sharedBrowser: Browser | null = null;

export type PrototypeBrowserEngineChoice = "chrome" | "wpe" | "wpe-with-chrome-fallback";

/**
 * `CUELOOP_BROWSER_ENGINE=chrome|wpe` picks the engine. Otherwise Linux
 * prefers WPE WebKit and falls back to installed Chrome when no WPE runtime
 * starts; every other platform uses Chrome.
 */
export function prototypeBrowserEngineChoice(
  platform: NodeJS.Platform,
  requestedEngine: string | undefined,
): PrototypeBrowserEngineChoice {
  if (requestedEngine === "chrome" || requestedEngine === "wpe") return requestedEngine;

  return platform === "linux" ? "wpe-with-chrome-fallback" : "chrome";
}

async function launchInstalledEngine() {
  const choice = prototypeBrowserEngineChoice(process.platform, process.env.CUELOOP_BROWSER_ENGINE);

  if (choice === "chrome") return launchChrome();

  const { launchWpeEngine } = await import("@cueloop/browser/wpe");

  try {
    return await launchWpeEngine();
  } catch (wpeError) {
    if (choice === "wpe") throw wpeError;

    try {
      return await launchChrome();
    } catch (chromeError) {
      // name both engines, or a Linux user missing both only hears about Chrome
      throw new Error(
        `${chromeError instanceof Error ? chromeError.message : String(chromeError)}; WPE WebKit did not start either: ${wpeError instanceof Error ? wpeError.message : String(wpeError)}`,
        {
          cause: chromeError,
        },
      );
    }
  }
}

async function launchChrome() {
  const { launchChromeEngine } = await import("@cueloop/browser/chrome");

  return launchChromeEngine();
}

/** Swap the browser engine (a fake in tests) and close whatever the previous one started. */
export async function setPrototypeBrowserEngineForTest(
  launcher: BrowserEngineLauncher | null,
): Promise<void> {
  // swap synchronously, so an open that starts before the close settles already sees the new engine
  engineOverride = launcher;
  await closePrototypeBrowser();
}

/**
 * Open a viewer-owned browser session on the Thread's HTML. The engine stays
 * warm across opens, since its launch dominates load time.
 */
export async function openPrototypeSession(
  html: string,
  options: BrowserSessionOptions,
): Promise<BrowserSession> {
  const { createBrowser } = await import("@cueloop/browser");

  sharedBrowser ??= createBrowser(engineOverride ?? launchInstalledEngine);

  return sharedBrowser.open({ html: new TextEncoder().encode(html) }, options);
}

/**
 * Close the warm browser so it never orphans when cueloop exits. Called from
 * the shutdown path on quit, SIGHUP and SIGTERM. Idempotent.
 */
export async function closePrototypeBrowser(): Promise<void> {
  const browser = sharedBrowser;

  sharedBrowser = null;
  await browser?.close();
}
