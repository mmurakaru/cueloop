import { useLayoutEffect, useRef, type RefObject } from "react";
import type { BoxRenderable, ScrollBoxRenderable } from "@opentui/core";
import { useFrameMeasure } from "../ui/use-frame-measure";
import type { AnnotationSurface } from "./use-annotation-surface";

export function useComposerVisibility(
  surface: AnnotationSurface,
  scrollRef: RefObject<ScrollBoxRenderable | null>,
): void {
  const revealedComposer = useRef<{ node: BoxRenderable; height: number } | null>(null);
  const composerBounds = useFrameMeasure<{
    node: BoxRenderable;
    top: number;
    bottom: number;
  } | null>(
    () => {
      const composer = surface.composerRef.current;
      const palette = surface.composerPaletteRef.current;

      if (!composer || composer.height <= 0) return null;

      const composerBottom = composer.y + composer.height - 1;

      return {
        node: composer,
        top: composer.y,
        bottom:
          palette && palette.height > 0
            ? Math.max(composerBottom, palette.y + palette.height - 1)
            : composerBottom,
      };
    },
    (left, right) =>
      left?.node === right?.node && left?.top === right?.top && left?.bottom === right?.bottom,
    null,
    Boolean(surface.compose),
  );

  useLayoutEffect(() => {
    const scrollbox = scrollRef.current;

    if (
      !surface.compose ||
      !composerBounds ||
      !scrollbox ||
      composerBounds.node !== surface.composerRef.current
    )
      return;

    const height = composerBounds.bottom - composerBounds.top + 1;

    // Only mounting or resizing the input can override a manual scroll.
    if (
      revealedComposer.current?.node === composerBounds.node &&
      revealedComposer.current.height === height
    )
      return;

    revealedComposer.current = { node: composerBounds.node, height };
    const top = scrollbox.viewport.y;
    const bottom = top + scrollbox.viewport.height - 1;

    const editor = surface.composerEditorRef.current;
    const oversized = editor && height > scrollbox.viewport.height;
    const revealTop = oversized
      ? composerBounds.top + editor.visualCursor.visualRow
      : composerBounds.top;
    const revealBottom = oversized ? revealTop : composerBounds.bottom;

    if (revealBottom > bottom) scrollbox.scrollBy(revealBottom - bottom);
    else if (revealTop < top) scrollbox.scrollBy(revealTop - top);
  }, [surface.compose, surface.composerRef, surface.composerEditorRef, composerBounds, scrollRef]);
}
