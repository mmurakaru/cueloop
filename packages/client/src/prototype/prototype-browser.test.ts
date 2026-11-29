import { afterEach, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { TestBrowserEngine } from "../testing/test-browser-engine";
import {
  closePrototypeBrowser,
  type ComposerPlacement,
  composerPlacement,
  cssBoxToCell,
  imageCellToCss,
  openPrototypeSession,
  prototypeBrowserEngineChoice,
  setPrototypeBrowserEngineForTest,
} from "./prototype-browser";

const IMAGE = { x: 1, y: 1, width: 80, height: 40 };
const VIEWPORT = { width: 1280, height: 720 };

describe("composerPlacement", () => {
  const REGION = { columns: 100, rows: 40 };
  const COMPOSER = { columns: 46, rows: 4 };

  // the rows the card covers at its opening height
  const overlaps = (
    element: { column: number; row: number; columns: number; rows: number },
    placed: ComposerPlacement,
  ): boolean => {
    const top = "top" in placed ? placed.top : REGION.rows - placed.bottom - COMPOSER.rows;

    return (
      top < element.row + element.rows &&
      element.row < top + COMPOSER.rows &&
      placed.left < element.column + element.columns &&
      element.column < placed.left + COMPOSER.columns
    );
  };

  test("opens just below the element, aligned to its left edge", () => {
    // Arrange
    const element = { column: 10, row: 8, columns: 30, rows: 5 };

    // Act
    const placed = composerPlacement(element, REGION, COMPOSER);

    // Assert
    expect(placed).toEqual({ left: 10, top: 13 });
    expect(overlaps(element, placed)).toBe(false);
  });

  test("opens above an element near the bottom, standing on its top edge so it grows upward", () => {
    // Arrange
    const element = { column: 60, row: 33, columns: 30, rows: 5 };

    // Act
    const placed = composerPlacement(element, REGION, COMPOSER);

    // Assert - above, its bottom on the element's top row, pulled left to stay inside the region
    expect(placed).toEqual({ left: 54, bottom: 7 });
    expect(overlaps(element, placed)).toBe(false);
  });

  test("an element taller than the space on both sides gets the composer over its top edge", () => {
    // Arrange
    const element = { column: 0, row: 2, columns: 100, rows: 36 };

    // Act
    const placed = composerPlacement(element, REGION, COMPOSER);

    // Assert - hangs from the element's top row, inside the region
    expect(placed).toEqual({ left: 0, top: 2 });
  });
});

describe("imageCellToCss", () => {
  test("maps a cell inside the image to the center of its viewport pixel band", () => {
    // Act - the image's top-left cell (1,1)
    const css = imageCellToCss({ x: 1, y: 1 }, IMAGE, VIEWPORT)!;

    // Assert - half a cell into the first band
    expect(css.x).toBeCloseTo((0.5 / 80) * 1280, 5);
    expect(css.y).toBeCloseTo((0.5 / 40) * 720, 5);
  });

  test("a click below the image's origin lands deeper in the page", () => {
    // Act
    const top = imageCellToCss({ x: 40, y: 2 }, IMAGE, VIEWPORT)!;
    const bottom = imageCellToCss({ x: 40, y: 38 }, IMAGE, VIEWPORT)!;

    // Assert
    expect(bottom.y).toBeGreaterThan(top.y);
  });

  test("a cell outside the image returns null", () => {
    // Assert - the gutter left of and the row above the image
    expect(imageCellToCss({ x: 0, y: 10 }, IMAGE, VIEWPORT)).toBeNull();
    expect(imageCellToCss({ x: 10, y: 0 }, IMAGE, VIEWPORT)).toBeNull();
    expect(imageCellToCss({ x: 200, y: 10 }, IMAGE, VIEWPORT)).toBeNull();
  });
});

describe("cssBoxToCell", () => {
  test("a rect that ends partway into a cell still covers that cell", () => {
    // Arrange - rows are 18 CSS px tall here; this rect spans y 10..50
    const box = { x: 0, y: 10, width: 100, height: 40 };

    // Act
    const cell = cssBoxToCell(box, IMAGE, VIEWPORT);

    // Assert - it touches rows 0, 1 and 2 of the image (cell rows 1..3)
    expect(cell.row).toBe(1);
    expect(cell.rows).toBe(3);
  });

  test("maps a viewport rect back to the image cells covering it", () => {
    // Arrange - a rect covering the right half, lower half of the page
    const box = { x: 640, y: 360, width: 320, height: 180 };

    // Act
    const cell = cssBoxToCell(box, IMAGE, VIEWPORT);

    // Assert - x at half width -> 40 cells in from the image origin (1)
    expect(cell.column).toBe(1 + Math.floor((640 / 1280) * 80));
    expect(cell.row).toBe(1 + Math.floor((360 / 720) * 40));
    expect(cell.columns).toBe(Math.round((320 / 1280) * 80));
    expect(cell.rows).toBe(Math.round((180 / 720) * 40));
  });

  test("a zero-size rect still reserves at least one cell", () => {
    // Assert
    const cell = cssBoxToCell({ x: 0, y: 0, width: 0, height: 0 }, IMAGE, VIEWPORT);

    expect(cell.columns).toBe(1);
    expect(cell.rows).toBe(1);
  });
});

describe("prototypeBrowserEngineChoice", () => {
  test("Linux prefers WPE and falls back to Chrome, other platforms use Chrome", () => {
    expect(prototypeBrowserEngineChoice("linux", undefined)).toBe("wpe-with-chrome-fallback");
    expect(prototypeBrowserEngineChoice("darwin", undefined)).toBe("chrome");
  });

  test("CUELOOP_BROWSER_ENGINE picks one engine on any platform, and an unknown value is ignored", () => {
    expect(prototypeBrowserEngineChoice("linux", "chrome")).toBe("chrome");
    expect(prototypeBrowserEngineChoice("darwin", "wpe")).toBe("wpe");
    expect(prototypeBrowserEngineChoice("darwin", "firefox")).toBe("chrome");
  });
});

describe("closePrototypeBrowser", () => {
  afterEach(() => setPrototypeBrowserEngineForTest(null));

  test("is a safe no-op when no prototype browser was ever launched", async () => {
    // the shutdown path calls this on every quit; with no warm browser it must not throw or launch one
    await expect(closePrototypeBrowser()).resolves.toBeUndefined();
    await expect(closePrototypeBrowser()).resolves.toBeUndefined();
  });

  test("closes the warm browser's page and engine once", async () => {
    // Arrange
    const engine = new TestBrowserEngine();

    await setPrototypeBrowserEngineForTest(engine.launch);
    await openPrototypeSession("<p>x</p>", {
      viewport: { width: 640, height: 400, deviceScaleFactor: 1 },
    });

    // Act
    await closePrototypeBrowser();
    await closePrototypeBrowser();

    // Assert
    expect(engine.page!.closed).toBe(true);
    expect(engine.closed).toBe(1);
  });
});

describe("startup cost", () => {
  test("loading the TUI entry does not load the browser package until a pixel prototype opens", () => {
    // Arrange - a fresh process loads the real-terminal entry, then opens the browser module
    const entry = fileURLToPath(new URL("../app/run.ts", import.meta.url));
    const probe = `
      const browserModules = () =>
        Object.keys(require.cache).filter((path) => /packages[\\/]browser[\\/]|puppeteer-core/.test(path));
      await import(${JSON.stringify(entry)});
      const atStartup = browserModules().length;
      await import("@cueloop/browser");
      console.log(JSON.stringify({ atStartup, afterOpen: browserModules().length }));
    `;

    // Act
    const result = Bun.spawnSync([process.execPath, "-e", probe], { cwd: import.meta.dir });
    const counts = JSON.parse(result.stdout.toString().trim().split("\n").at(-1)!);

    // Assert - none at startup, and the probe does see the package once it loads
    expect(counts.atStartup).toBe(0);
    expect(counts.afterOpen).toBeGreaterThan(0);
  });
});
