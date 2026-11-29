/** Terminal key events map onto the page input the browser package accepts. */

import { describe, expect, test } from "bun:test";
import { terminalKeyToBrowserInput, type TerminalKey } from "./prototype-input";

function key(overrides: Partial<TerminalKey>): TerminalKey {
  return { name: "", sequence: "", ctrl: false, meta: false, shift: false, ...overrides };
}

describe("terminalKeyToBrowserInput", () => {
  test("a printable character becomes text", () => {
    expect(terminalKeyToBrowserInput(key({ name: "a", sequence: "a" }))).toEqual([
      { type: "text", text: "a" },
    ]);
  });

  test("an emoji and a printable run delivered in one event become text whole", () => {
    expect(terminalKeyToBrowserInput(key({ sequence: "👋" }))).toEqual([
      { type: "text", text: "👋" },
    ]);
    expect(terminalKeyToBrowserInput(key({ sequence: "héllo" }))).toEqual([
      { type: "text", text: "héllo" },
    ]);
  });

  test("named keys become key presses, with their modifiers", () => {
    expect(terminalKeyToBrowserInput(key({ name: "tab", sequence: "\t", shift: true }))).toEqual([
      { type: "key-down", key: "Tab", modifiers: { shift: true } },
      { type: "key-up", key: "Tab", modifiers: { shift: true } },
    ]);
  });

  test("a control chord is a key press, and an unknown escape sequence is nothing", () => {
    expect(terminalKeyToBrowserInput(key({ name: "a", sequence: "\u0001", ctrl: true }))).toEqual([
      { type: "key-down", key: "a", modifiers: { control: true } },
      { type: "key-up", key: "a", modifiers: { control: true } },
    ]);
    expect(terminalKeyToBrowserInput(key({ name: "f13", sequence: "\u001b[25~" }))).toEqual([]);
  });
});
