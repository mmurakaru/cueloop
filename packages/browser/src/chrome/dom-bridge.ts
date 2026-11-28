/// <reference lib="dom" />
/**
 * DOM bridge scripts. Each function is serialized and run in an isolated
 * execution world, so page script cannot patch the DOM APIs they call; it
 * still controls the DOM itself, so the session validates every answer.
 */

/** Resolve a CSS point to the component element under it: quote, selector hint, and rectangle. */
export function targetAtScript(x: number, y: number) {
  const SEMANTIC = new Set([
    "SECTION",
    "ARTICLE",
    "LI",
    "NAV",
    "HEADER",
    "FOOTER",
    "ASIDE",
    "FORM",
  ]);
  const isNamed = (element: Element): boolean =>
    element.classList.length > 0 || SEMANTIC.has(element.tagName);
  const hasOwnText = (element: Element): boolean =>
    [...element.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "",
    );
  // a card wraps several children and a row or badge carries its own label:
  // climb to the nearest named element that is either, else the nearest named
  // ancestor, else the clicked leaf
  const componentRoot = (start: Element): Element => {
    let namedFallback: Element | null = null;
    let current: Element | null = start;

    while (current && current !== document.body) {
      if (isNamed(current)) {
        if (current.childElementCount > 1 || hasOwnText(current)) return current;

        namedFallback = namedFallback ?? current;
      }

      current = current.parentElement;
    }

    return namedFallback ?? start;
  };
  const selectorFor = (start: Element): string => {
    const parts: string[] = [];
    let current: Element | null = start;

    while (current && current.nodeType === 1 && current !== document.documentElement) {
      let part = current.tagName.toLowerCase();

      if (current.id) {
        parts.unshift(part + "#" + CSS.escape(current.id));
        break;
      }

      const parent: Element | null = current.parentElement;

      if (parent) {
        const currentTagName = current.tagName;
        const twins = [...parent.children].filter((child) => child.tagName === currentTagName);

        if (twins.length > 1) part += ":nth-of-type(" + (twins.indexOf(current) + 1) + ")";
      }

      parts.unshift(part);
      current = current.parentElement;
    }

    return parts.join(" > ");
  };
  // Prefer the nearest focusable target before falling back to its component container.
  const focusableTarget = (start: Element | null): Element | null => {
    for (
      let element: Element | null = start;
      element && element !== document.body;
      element = element.parentElement
    ) {
      if (element instanceof HTMLElement && element.tabIndex >= 0) {
        return element;
      }
    }

    return null;
  };
  const hit = document.elementFromPoint(x, y);

  if (!(hit instanceof Element)) return null;

  const node = focusableTarget(hit) ?? componentRoot(hit);
  const selector = selectorFor(node);

  if (!selector) return null;

  const text = (node.textContent || "").replace(/\s+/g, " ").trim();
  const tag = node.tagName.toLowerCase();
  const quote = text
    ? text.slice(0, 80)
    : node.id
      ? tag + "#" + node.id
      : node.classList.length
        ? tag + "." + node.classList[0]
        : tag;
  const rect = node.getBoundingClientRect();

  return {
    selector,
    quote,
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
  };
}

/**
 * Let the mockup emerge into the terminal's own surface: strip the root
 * background so a capture with alpha shows the active theme around it.
 */
export function transparentRootScript(): void {
  for (const element of [document.documentElement, document.body]) {
    element?.style.setProperty("background", "transparent", "important");
  }
}

/** Resolve after the next two animation frames, once queued visual changes have painted. */
export function nextPaintScript(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

/** Blur the focused element and hand it back, so focus can return to it later. */
export function parkFocusScript(): Element | null {
  const focused = document.activeElement;

  if (!(focused instanceof HTMLElement) || focused === document.body) return null;

  focused.blur();
  // text insertion follows the caret, which a blurred text field can still hold
  document.getSelection()?.removeAllRanges();

  return focused;
}

/** Return keyboard focus to a parked element, unless the page has since removed it. */
export function restoreFocusScript(parked: HTMLElement): void {
  if (parked.isConnected) parked.focus();
}

/**
 * Resolve once finite CSS transitions and animations finish, capped at
 * `limitMs`, so a capture after input shows where the page settles rather
 * than a mid-transition frame. Infinite animations never hold a capture.
 */
export async function settleAnimationsScript(limitMs: number): Promise<void> {
  const finite = document
    .getAnimations()
    .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime ?? 0));

  await Promise.race([
    Promise.all(finite.map((animation) => animation.finished.catch(() => undefined))),
    new Promise((resolve) => setTimeout(resolve, limitMs)),
  ]);
}
