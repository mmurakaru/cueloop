/**
 * Terminal input -> browser input for the interactive prototype: printable
 * characters become text insertion, named keys become DOM key presses, and
 * mouse buttons map to pointer buttons. The browser package receives only CSS
 * pixels and DOM key values; this module owns the terminal side of that map.
 */

import type { BrowserInput, KeyModifiers, PointerButton } from "@cueloop/browser";

export interface TerminalKey {
  name: string;
  sequence: string;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
  option?: boolean;
}

/** Terminal key names -> DOM key values. */
const NAMED_KEYS = new Map([
  ["return", "Enter"],
  ["enter", "Enter"],
  ["linefeed", "Enter"],
  ["backspace", "Backspace"],
  ["delete", "Delete"],
  ["tab", "Tab"],
  ["space", " "],
  ["up", "ArrowUp"],
  ["down", "ArrowDown"],
  ["left", "ArrowLeft"],
  ["right", "ArrowRight"],
  ["home", "Home"],
  ["end", "End"],
  ["pageup", "PageUp"],
  ["pagedown", "PageDown"],
]);

// oxlint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

function modifiersOf(key: TerminalKey): KeyModifiers | undefined {
  const modifiers: KeyModifiers = {};

  if (key.ctrl) modifiers.control = true;

  if (key.meta) modifiers.meta = true;

  if (key.option) modifiers.alt = true;

  if (key.shift) modifiers.shift = true;

  return Object.keys(modifiers).length > 0 ? modifiers : undefined;
}

function press(key: string, modifiers: KeyModifiers | undefined): BrowserInput[] {
  return modifiers
    ? [
        { type: "key-down", key, modifiers },
        { type: "key-up", key, modifiers },
      ]
    : [
        { type: "key-down", key },
        { type: "key-up", key },
      ];
}

/** The browser input one terminal key event stands for; empty when it has no page meaning. */
export function terminalKeyToBrowserInput(key: TerminalKey): BrowserInput[] {
  const named = NAMED_KEYS.get(key.name);
  const chorded = key.ctrl || key.meta || key.option === true;

  if (named) return press(named, modifiersOf(key));

  // any printable text, a single character, an emoji, or a run the terminal
  // delivered in one event; control characters and escape sequences are not text
  if (key.sequence !== "" && !CONTROL_CHARACTER.test(key.sequence) && !chorded) {
    return [{ type: "text", text: key.sequence }];
  }

  if (chorded && key.name.length === 1) return press(key.name, modifiersOf(key));

  return [];
}

/** Terminal mouse button number -> pointer button; anything unknown is the primary button. */
export function pointerButtonOf(button: number): PointerButton {
  if (button === 1) return "middle";

  if (button === 2) return "right";

  return "left";
}
