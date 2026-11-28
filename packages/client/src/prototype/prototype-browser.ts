/**
 * The client's side of HTML prototype review: one lazily created
 * `@cueloop/browser` instance per process, backed by installed Chrome, plus the
 * terminal-cell to CSS-pixel mapping the client owns. Both browser modules are
 * imported on first open, so plan, diff, reply and Markdown prototype review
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
 * Where the comment card opens for a selected element, relative to the region:
 * directly below it, else directly above it, so the card never covers the
 * element being annotated; only an element taller than the space on both sides
 * gets the card over its top edge. Always inside the region.
 */
export function composerPlacement(
  element: RegionCellBox,
  region: { columns: number; rows: number },
  composer: { columns: number; rows: number },
) {
  const below = element.row + element.rows;
  const above = element.row - composer.rows;
  const lastTop = Math.max(0, region.rows - composer.rows);
  const top =
    below <= lastTop ? below : above >= 0 ? above : Math.min(Math.max(0, element.row), lastTop);
  const left = Math.min(
    Math.max(0, element.column),
    Math.max(0, region.columns - composer.columns),
  );

  return { left, top };
}

export type PrototypeElement = BrowserTarget;

let engineOverride: BrowserEngineLauncher | null = null;
let sharedBrowser: Browser | null = null;

async function launchInstalledChrome() {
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

  sharedBrowser ??= createBrowser(engineOverride ?? launchInstalledChrome);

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
