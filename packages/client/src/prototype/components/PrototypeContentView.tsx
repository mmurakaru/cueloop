/**
 * Prototype review surface: shows the page's latest frame in the content region
 * through OpenTUI's image renderable, and turns a click into a DOM-element
 * selection that opens the shared compose card - the same edit primitive plan
 * and diff use - so a note anchors to an element rather than a text span. In
 * interact mode (`i`) the pointer, wheel and keyboard go to the page instead.
 */

import React, { useEffect, useRef, useState } from "react";
import type { BoxRenderable } from "@opentui/core";
import { useKeyboard, usePaste, useRenderer } from "@opentui/react";
import type { Theme } from "../../appearance/theme";
import { useComponentTheme } from "../../appearance/components/theme-context";
import { Composer, DiscussionCard } from "../../annotations/components/AnnotationCards";
import { annotationPaletteFor } from "../../annotations/annotation-palette";
import type { BrowserSession } from "@cueloop/browser";
import {
  type ComposerPlacement,
  composerPlacement,
  cssBoxToCell,
  imageCellToCss,
  openPrototypeSession,
  type PrototypeElement,
  type PrototypeViewport,
} from "../prototype-browser";
import { pointerButtonOf, terminalKeyToBrowserInput } from "../prototype-input";

export interface PrototypeContentViewProps {
  prototypeHtml: string;
  canComment: boolean;
  onCommentElement: (element: PrototypeElement, body: string) => void;
  onOwnsKeyboardChange?: (owns: boolean) => void;
  hidden?: boolean;
  theme?: Theme;
}

type SheetStatus = "loading" | "ready" | "unsupported" | "error";

/** Rows the compose card is given to grow into as a comment wraps, frame included. */
const COMPOSE_ROOM_ROWS = 8;
/** Compose-card width, so the floating composer reads like the plan/diff one
 *  instead of shrinking to its content. */
const COMPOSE_COLS = 46;
/** Pasted text is typed in pieces below the session's per-input text limit. */
const PASTE_PIECE_CHARACTERS = 1024;
/** Page pixels scrolled per wheel notch. */
const SCROLL_STEP = 240;
// The capture viewport width in CSS pixels; its height matches the region's
// cell aspect so the rendered image fills the box instead of letterboxing. The
// aspect comes from the terminal's reported cell pixels, falling back to a
// typical monospace ratio when the terminal never reports one.
const CAPTURE_WIDTH = 1280;
const FALLBACK_CELL_HEIGHT_OVER_WIDTH = 2.18;

function cellHeightOverWidth(renderer: {
  resolution: { width: number; height: number } | null;
  terminalWidth: number;
  terminalHeight: number;
}): number {
  const resolution = renderer.resolution;

  if (!resolution || renderer.terminalWidth < 1 || renderer.terminalHeight < 1) {
    return FALLBACK_CELL_HEIGHT_OVER_WIDTH;
  }

  return resolution.height / renderer.terminalHeight / (resolution.width / renderer.terminalWidth);
}

/** The view's screen cells, from the region box's layout. */
interface CellRegion {
  column: number;
  row: number;
  columns: number;
  rows: number;
}

function regionOf(box: BoxRenderable | null): CellRegion | null {
  if (!box || box.width < 1 || box.height < 1) return null;

  return { column: box.x, row: box.y, columns: box.width, rows: box.height };
}

type CaptureRenderer = {
  resolution: { width: number; height: number } | null;
  terminalWidth: number;
  terminalHeight: number;
};

/**
 * Capture at the region's own pixel size when the terminal reports its cell
 * pixels, so the terminal never downscales an oversized image (less Chromium
 * raster and fewer bytes). Without a resolution report, fall back to a fixed
 * width at 2x and derive the height from the cell aspect.
 */
function captureConfig(region: CellRegion, renderer: CaptureRenderer) {
  const resolution = renderer.resolution;

  if (resolution && renderer.terminalWidth >= 1 && renderer.terminalHeight >= 1) {
    const cellWidth = resolution.width / renderer.terminalWidth;
    const cellHeight = resolution.height / renderer.terminalHeight;

    return {
      viewport: {
        width: Math.max(1, Math.round(region.columns * cellWidth)),
        height: Math.max(1, Math.round(region.rows * cellHeight)),
      },
      deviceScaleFactor: 1,
    };
  }

  return {
    viewport: {
      width: CAPTURE_WIDTH,
      height: Math.round(
        (CAPTURE_WIDTH * region.rows * cellHeightOverWidth(renderer)) / region.columns,
      ),
    },
    deviceScaleFactor: 2,
  };
}

/**
 * The terminal's scheme, read from its reading-text color: a dark terminal
 * carries light text, a light terminal dark text. Passed to the renderer as
 * prefers-color-scheme so a theme-aware mockup emerges into the right surface.
 */
function terminalColorScheme(textColor: string): "dark" | "light" {
  const hex = textColor.replace("#", "");

  if (hex.length < 6) return "dark";

  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

  return luminance > 0.5 ? "dark" : "light";
}

function PrototypeContentViewImpl({
  prototypeHtml,
  canComment,
  onCommentElement,
  onOwnsKeyboardChange,
  hidden = false,
  theme,
}: PrototypeContentViewProps): React.ReactNode {
  const tokens = useComponentTheme(theme);
  const palette = annotationPaletteFor(tokens);
  const renderer = useRenderer();
  const regionRef = useRef<BoxRenderable | null>(null);
  const browserRef = useRef<BrowserSession | null>(null);
  const launchedRef = useRef(false);
  const viewportRef = useRef<PrototypeViewport>({ width: CAPTURE_WIDTH, height: 800 });
  const launchRef = useRef<() => void>(() => undefined);
  const hiddenRef = useRef(hidden);

  useEffect(() => {
    hiddenRef.current = hidden;
  });

  const [status, setStatus] = useState<SheetStatus>("loading");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [selected, setSelected] = useState<PrototypeElement | null>(null);
  const [overlayCell, setOverlayCell] = useState<
    (ComposerPlacement & { regionColumns: number }) | null
  >(null);
  const [composing, setComposing] = useState(false);
  // interacting: the page receives the mouse and keyboard; otherwise a click annotates
  const [interacting, setInteracting] = useState(false);

  const [png, setPng] = useState<Uint8Array | null>(null);

  // Every frame: start the browser once layout is known. The renderer owns the
  // picture itself (the <image> below), so nothing is written to the terminal here.
  useEffect(() => {
    if (!renderer) return;

    const onFrame = (): void => launchRef.current();

    renderer.on("frame", onFrame);

    return () => {
      renderer.off("frame", onFrame);
    };
  }, [renderer]);

  useEffect(() => {
    onOwnsKeyboardChange?.(composing || interacting);
  }, [composing, interacting, onOwnsKeyboardChange]);

  // leaving the view (another Thread opened) hands the keyboard back to the app
  useEffect(() => () => onOwnsKeyboardChange?.(false), [onOwnsKeyboardChange]);

  const unmountedRef = useRef(false);

  useEffect(() => {
    return () => {
      unmountedRef.current = true;
      void browserRef.current?.close();
    };
  }, []);

  const launch = (): void => {
    const region = regionOf(regionRef.current);
    const caps = renderer?.capabilities;

    if (launchedRef.current || !region) return;

    if (caps && Boolean(caps.terminal.name) && caps.kitty_graphics === false) {
      setStatus("unsupported");

      return;
    }

    launchedRef.current = true;
    const capture = captureConfig(region, renderer!);

    viewportRef.current = capture.viewport;
    void (async () => {
      try {
        const browser = await openPrototypeSession(prototypeHtml, {
          viewport: { ...capture.viewport, deviceScaleFactor: capture.deviceScaleFactor },
          colorScheme: terminalColorScheme(tokens.text),
        });

        // the sheet may have unmounted while the browser was launching; close the
        // late arrival instead of leaking the page
        if (unmountedRef.current) {
          void browser.close();

          return;
        }

        browserRef.current = browser;

        // the session captures after load and after any input that may change
        // the page, keeping only the latest frame for a slow terminal
        for await (const frame of browser.frames()) {
          setPng(frame.png);
          setStatus("ready");
        }

        if (!unmountedRef.current) {
          setErrorMessage("the browser session ended; reopen the prototype to continue");
          setStatus("error");
        }
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : String(error));
        setStatus("error");
      }

      // a page that is gone cannot own the keyboard
      setInteracting(false);
    })();
  };

  useEffect(() => {
    launchRef.current = launch;
  });

  const clearSelection = (): void => {
    setSelected(null);
    setOverlayCell(null);
    setComposing(false);
  };

  const send = (input: Parameters<BrowserSession["dispatch"]>[0]): void => {
    void browserRef.current?.dispatch(input).catch(() => undefined);
  };

  const setInteractive = (next: boolean): void => {
    clearSelection();
    setInteracting(next);
    // the page's focused field keeps its caret only while it owns the keyboard
    send({ type: "focus", focused: next });
  };

  // While the compose textarea or the interactive page owns the keyboard, the
  // global keymap is suppressed, so escape is handled here - matching the plan
  // composer, where escape closes the overlay.
  useKeyboard((key) => {
    if (composing) {
      if (key.name === "escape") clearSelection();

      return;
    }

    if (status !== "ready" || hiddenRef.current) return;

    if (interacting) {
      if (key.name === "escape") return setInteractive(false);

      for (const input of terminalKeyToBrowserInput(key)) send(input);

      return;
    }

    if (key.name === "i" && !key.ctrl && !key.meta) setInteractive(true);
  });

  // a paste while interacting is typed into the page, in pieces the session accepts
  usePaste((event) => {
    if (!interacting || status !== "ready" || hiddenRef.current) return;

    event.preventDefault();
    const characters = [...new TextDecoder().decode(event.bytes)];

    for (let start = 0; start < characters.length; start += PASTE_PIECE_CHARACTERS) {
      send({
        type: "text",
        text: characters.slice(start, start + PASTE_PIECE_CHARACTERS).join(""),
      });
    }
  });

  const cssPointOf = (event: { x: number; y: number }) => {
    const region = regionOf(regionRef.current);

    if (!region) return null;

    return imageCellToCss(
      event,
      { x: region.column, y: region.row, width: region.columns, height: region.rows },
      viewportRef.current,
    );
  };

  const onRegionMouseDown = (event: { x: number; y: number; button: number }): void => {
    if (interacting) {
      const point = cssPointOf(event);

      if (status === "ready" && point) {
        send({ type: "pointer-down", point, button: pointerButtonOf(event.button) });
      }

      return;
    }

    const browser = browserRef.current;
    const region = regionOf(regionRef.current);

    if (status !== "ready" || !browser || !region) return;

    const geometry = {
      x: region.column,
      y: region.row,
      width: region.columns,
      height: region.rows,
    };
    const cssPoint = imageCellToCss(event, geometry, viewportRef.current);

    if (!cssPoint) return;

    void (async () => {
      const element = await browser.targetAt(cssPoint);

      if (!element) return;

      const cell = cssBoxToCell(element.rect, geometry, viewportRef.current);
      const placement = composerPlacement(
        { ...cell, column: cell.column - geometry.x, row: cell.row - geometry.y },
        { columns: geometry.width, rows: geometry.height },
        { columns: Math.min(COMPOSE_COLS, geometry.width), rows: COMPOSE_ROOM_ROWS },
      );

      setSelected(element);
      setOverlayCell({ ...placement, regionColumns: geometry.width });

      // selecting an element opens the compose card directly, the same edit
      // primitive plan and diff use - there is no intermediate marker toolbar
      if (canComment) {
        onOwnsKeyboardChange?.(true);
        setComposing(true);
      } else {
        setComposing(false);
      }
    })().catch((error) => {
      setErrorMessage(error instanceof Error ? error.message : String(error));
      setStatus("error");
    });
  };

  const onRegionScroll = (event: {
    x: number;
    y: number;
    scroll?: { direction: string };
  }): void => {
    const browser = browserRef.current;
    const point = cssPointOf(event);

    if (status !== "ready" || !browser || !point) return;

    const deltaY = event.scroll?.direction === "up" ? -SCROLL_STEP : SCROLL_STEP;

    // a selection would drift once the page scrolls under it, so drop it
    clearSelection();
    void browser.dispatch({ type: "wheel", point, deltaX: 0, deltaY }).catch(() => undefined);
  };

  const onRegionMouseUp = (event: { x: number; y: number; button: number }): void => {
    const point = cssPointOf(event);

    if (interacting && status === "ready" && point) {
      send({ type: "pointer-up", point, button: pointerButtonOf(event.button) });
    }
  };

  const onRegionMouseMove = (event: { x: number; y: number }): void => {
    const point = cssPointOf(event);

    // hover only reaches the page while it owns the pointer, so annotating
    // never pays for a capture per mouse movement
    if (interacting && status === "ready" && point) send({ type: "pointer-move", point });
  };

  const commit = (body: string): void => {
    if (!canComment) return;

    if (selected && body.trim()) onCommentElement(selected, body.trim());

    clearSelection();
  };

  // the overlay carries an opaque fill so the compose card reads as a solid
  // card over the image, matching the plan surface
  const overlayStyle = {
    position: "absolute" as const,
    left: overlayCell?.left ?? 0,
    ...(overlayCell && "bottom" in overlayCell
      ? { bottom: Math.max(0, overlayCell.bottom) }
      : { top: Math.max(0, overlayCell?.top ?? 0) }),
    flexDirection: "column" as const,
    backgroundColor: tokens.elevated,
  };
  // keep the composer inside the region: never wider than the region, and
  // clamped so it cannot run off either edge on a narrow preview
  const regionColumns = overlayCell?.regionColumns ?? 0;
  const composeWidth = regionColumns > 0 ? Math.min(COMPOSE_COLS, regionColumns) : COMPOSE_COLS;
  const composeStyle = {
    ...overlayStyle,
    left: Math.max(0, Math.min(overlayStyle.left, regionColumns - composeWidth)),
    width: composeWidth,
  };

  return (
    <box
      style={{
        flexGrow: 1,
        flexDirection: "column",
      }}
    >
      <box
        ref={(instance: BoxRenderable | null) => {
          regionRef.current = instance;
        }}
        style={{ flexGrow: 1 }}
        onSizeChange={launch}
        onMouseDown={onRegionMouseDown}
        onMouseUp={onRegionMouseUp}
        onMouseMove={onRegionMouseMove}
        onMouseDrag={onRegionMouseMove}
        onMouseScroll={onRegionScroll}
      >
        {png && !hidden ? (
          <image source={png} fit="fill" style={{ width: "100%", height: "100%" }} />
        ) : null}
      </box>
      {status === "ready" && !composing ? (
        <box
          style={{
            position: "absolute",
            left: 1,
            bottom: 0,
            paddingLeft: 1,
            paddingRight: 1,
            backgroundColor: tokens.elevated,
          }}
        >
          <text fg={interacting ? tokens.text : tokens.textDim}>
            {interacting
              ? "interacting with the page - esc to annotate"
              : "click annotates - i interact"}
          </text>
        </box>
      ) : null}
      {status !== "ready" ? (
        <box style={{ position: "absolute", left: 2, top: 1 }}>
          <text fg={tokens.textDim}>{statusLine(status, errorMessage)}</text>
        </box>
      ) : null}
      {selected && composing ? (
        <box style={composeStyle}>
          <DiscussionCard
            tokens={tokens}
            segments={[
              {
                color: palette.cardEdge,
                node: (
                  <Composer
                    seed=""
                    glyph="●"
                    tokens={tokens}
                    onSave={commit}
                    onReady={() => undefined}
                    onInput={() => undefined}
                  />
                ),
              },
            ]}
          />
        </box>
      ) : null}
    </box>
  );
}

/**
 * Memoized so an unrelated App re-render (status ticks, a rail-width drag) does
 * not re-render the view; the parent passes a stable onCommentElement so the
 * shallow prop compare holds.
 */
export const PrototypeContentView = React.memo(PrototypeContentViewImpl);

function statusLine(status: SheetStatus, errorMessage: string): string {
  if (status === "loading") return "rendering prototype…";

  if (status === "unsupported")
    return "prototype preview needs a graphics terminal (kitty or ghostty)";

  return `prototype preview failed: ${errorMessage}`;
}
