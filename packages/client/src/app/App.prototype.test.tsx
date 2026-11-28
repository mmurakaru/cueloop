/** Prototype review end to end, in the opt-in EXPERIMENTAL pixel mode ([experimental] prototype_pixels): a click on the rendered page selects a DOM element and opens the compose card directly - the same inline composer plan and diff use - a typed comment saves through the controller on cmd+enter, and the annotation anchors to the element's selector. Pressing i hands the page the mouse and keyboard until escape. The browser engine is replaced with a fake behind the real @cueloop/browser session, so no Chrome or kitty output is needed. Char-frame assertions over the real App and a real in-process daemon. */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import React from "react";
import { DaemonServer } from "@cueloop/daemon";
import type { Thread } from "@cueloop/schema";
import { App } from "./App";
import type { BrowserInput } from "@cueloop/browser";
import { setPrototypeBrowserEngineForTest } from "../prototype/prototype-browser";
import { TestBrowserEngine } from "../testing/test-browser-engine";
import { ImageRenderable, type Renderable } from "@opentui/core";
import {
  isolateUserConfig,
  press,
  pressKey,
  renderReadyApp,
  settle,
  typeText,
  waitForState,
  waitForText,
  waitForTextGone,
} from "../testing/test-support";

const HTML = "<main><div class='card'><h2>Pro</h2><p>$24/mo</p></div></main>";

const CARD_TARGET = {
  selector: "main > div.card",
  quote: "Pro $24/mo",
  // mid-page, so the popover anchors well away from the click point below
  rect: { x: 440, y: 320, width: 320, height: 220 },
};

let engine: TestBrowserEngine;

function captures(): number {
  return engine.page?.captures ?? 0;
}

function pageInputs(type: BrowserInput["type"]): BrowserInput[] {
  return (engine.page?.inputs ?? []).filter((input) => input.type === type);
}

function wheelDeltas(): number[] {
  return pageInputs("wheel").map((input) => (input.type === "wheel" ? input.deltaY : 0));
}

function imagesOnScreen(node: Renderable): ImageRenderable[] {
  const own = node instanceof ImageRenderable ? [node] : [];

  return [...own, ...node.getChildren().flatMap((child) => imagesOnScreen(child))];
}

let home: string;
let server: DaemonServer;
let session: Thread;
let restoreUserConfig: () => void;

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "cueloop-prototype-"));
  // the pixel mockup is opt-in; these tests exercise that experimental path
  writeFileSync(join(home, "config.toml"), "[experimental]\nprototype_pixels = true\n");
  restoreUserConfig = isolateUserConfig(home, "config.toml");
  server = new DaemonServer({ home, idleExitMs: 0 });
  server.start();
  session = server.core.sessionCreate({
    workspace: { repoRoot: "/repo", branch: "main" },
    artifact: {
      type: "prototype",
      content: HTML,
      meta: { title: "Pricing cards", prototypePath: "/repo/cards.html" },
    },
  });
  engine = new TestBrowserEngine();
  engine.target = CARD_TARGET;
  await setPrototypeBrowserEngineForTest(engine.launch);
});
afterEach(async () => {
  await setPrototypeBrowserEngineForTest(null);
  restoreUserConfig();
  server.stop();
  rmSync(home, { recursive: true, force: true });
});

async function renderApp() {
  const setup = await renderReadyApp(<App home={home} sessionId={session.id} />, {
    width: 120,
    height: 32,
  });

  await waitForText(setup, "cueloop");

  return setup;
}

describe("prototype review", () => {
  test("click an element, comment on it, and it saves to the daemon", async () => {
    // Arrange - wait until the fake browser produced its first screenshot, so
    // the sheet is interactive before the click
    const setup = await renderApp();

    await waitForState(setup, () => captures() > 0);
    await settle(setup);
    // selecting an element must not re-capture the page (the compose-open
    // lag regression): the click opens the composer, not a fresh browser capture
    const capturesAfterLoad = captures();

    // Act - a click opens the compose card directly on the element
    await setup.mockMouse.click(6, 6);
    await waitForText(setup, "●");
    expect(captures()).toBe(capturesAfterLoad);
    expect(pageInputs("pointer-down")).toEqual([]);
    // the keymap-suppression flag must propagate before typing so keys reach the
    // textarea, not the global keymap
    await settle(setup);
    await typeText(setup, "tighten the padding");
    // cmd+enter sends, matching the plan and diff composer; plain enter is a newline
    setup.mockInput.pressKey("RETURN", { meta: true });

    // Assert - the annotation is stored against the element's selector
    await waitForState(setup, () => server.core.sessionGet(session.id).annotations.length === 1);
    const stored = server.core.sessionGet(session.id).annotations[0]!;

    expect(stored.kind).toBe("comment");
    expect(stored.body).toBe("tighten the padding");
    expect(stored.anchor.selector).toBe("main > div.card");
  });

  test("escape cancels the compose, matching the plan composer", async () => {
    // Arrange
    const setup = await renderApp();

    await waitForState(setup, () => captures() > 0);
    await settle(setup);
    await setup.mockMouse.click(6, 6);
    await waitForText(setup, "●");
    await settle(setup);

    // Act
    await press(setup, "escape");

    // Assert - the composer closes and nothing was saved
    await waitForTextGone(setup, "●");
    expect(server.core.sessionGet(session.id).annotations).toHaveLength(0);
  });

  test("wheel over the preview scrolls the page down, then up, and clears a selection", async () => {
    // Arrange
    const setup = await renderApp();

    await waitForState(setup, () => captures() > 0);
    await settle(setup);

    // open a selection, then scroll: the scroll drops it (it would drift once
    // the page moves under it)
    await setup.mockMouse.click(6, 6);
    await waitForText(setup, "●");
    // scrolling moves the page, so it DOES re-capture (unlike a click)
    const capturesBeforeScroll = captures();

    await setup.mockMouse.scroll(6, 6, "down");
    await waitForState(setup, () => wheelDeltas().length === 1);
    await waitForTextGone(setup, "●");
    await waitForState(setup, () => captures() > capturesBeforeScroll);

    // Act - scroll back up
    await setup.mockMouse.scroll(6, 6, "up");
    await waitForState(setup, () => wheelDeltas().length === 2);

    // Assert - down was a positive delta, up was negative
    expect(wheelDeltas()[0]!).toBeGreaterThan(0);
    expect(wheelDeltas()[1]!).toBeLessThan(0);
  });

  test("the browser renders the Thread's HTML bytes, never the submitter's file path", async () => {
    // Act
    const setup = await renderApp();

    await waitForState(setup, () => captures() > 0);

    // Assert - /repo/cards.html does not exist here; the artifact content does
    expect(engine.page!.html).toBe(HTML);
  });

  test("the page's latest frame is on screen as an image in the content region", async () => {
    // Act
    const setup = await renderApp();

    await waitForState(setup, () => captures() > 0);
    await waitForState(setup, () => imagesOnScreen(setup.renderer.root).length === 1);

    // Assert - the renderer, not a raw terminal write, owns the picture
    const [image] = imagesOnScreen(setup.renderer.root);

    expect(image!.source).toEqual(engine.page!.lastCapture!);
    expect(image!.width).toBeGreaterThan(0);
    expect(image!.height).toBeGreaterThan(0);
  });

  test("while interacting, tab, arrows and enter reach the page instead of moving between panes or Threads", async () => {
    // Arrange - a second Thread in the list that enter would otherwise open
    server.core.sessionCreate({
      workspace: { repoRoot: "/repo", branch: "main" },
      artifact: {
        type: "plan",
        content: "# Other plan\n\nOTHER PLAN BODY",
        meta: { title: "Other plan" },
      },
    });
    const setup = await renderApp();

    await waitForState(setup, () => captures() > 0);
    // open the Threads sidebar, the pane tab would otherwise move to
    await setup.mockMouse.click(4, 0);
    await waitForText(setup, "Other plan");
    await press(setup, "i");
    await waitForText(setup, "esc to annotate");

    // Act
    await pressKey(setup, "TAB");
    await press(setup, "down");
    await press(setup, "enter");
    await waitForState(setup, () => pageInputs("key-up").length === 3);
    await settle(setup);

    // Assert - the page got both keys, and the prototype is still the open, interactive Thread
    expect(
      pageInputs("key-down").map((input) => (input.type === "key-down" ? input.key : "")),
    ).toEqual(["Tab", "ArrowDown", "Enter"]);
    expect(setup.captureCharFrame()).toContain("esc to annotate");
    expect(setup.captureCharFrame()).not.toContain("OTHER PLAN BODY");
  });

  test("a page that ends while interacting hands the keyboard back to the app", async () => {
    // Arrange - a second Thread the sidebar can open once the keyboard is free
    server.core.sessionCreate({
      workspace: { repoRoot: "/repo", branch: "main" },
      artifact: {
        type: "plan",
        content: "# Other plan\n\nOTHER PLAN BODY",
        meta: { title: "Other plan" },
      },
    });
    const setup = await renderApp();

    await waitForState(setup, () => captures() > 0);
    await setup.mockMouse.click(4, 0);
    await waitForText(setup, "Other plan");
    await press(setup, "i");
    await waitForText(setup, "esc to annotate");

    // Act - the next capture fails, ending the page; then tab to the sidebar and open the other Thread
    engine.page!.captureFailure = new Error("page crashed");
    await typeText(setup, "x");
    await waitForText(setup, "page crashed");
    await pressKey(setup, "TAB");
    await press(setup, "down");
    await press(setup, "enter");

    // Assert
    await waitForText(setup, "OTHER PLAN BODY");
  });

  test("an app dialog opened while interacting takes the keyboard, and escape closes it", async () => {
    // Arrange
    const setup = await renderApp();

    await waitForState(setup, () => captures() > 0);
    await settle(setup);
    await press(setup, "i");
    await waitForText(setup, "esc to annotate");

    // Act
    await setup.mockMouse.click(1, 0);
    await waitForText(setup, "General");
    await press(setup, "escape");

    // Assert - the dialog closed, and the page is still the one being interacted with
    await waitForTextGone(setup, "General");
    expect(setup.captureCharFrame()).toContain("esc to annotate");
  });

  test("while interacting, a paste reaches the page as text", async () => {
    // Arrange
    const setup = await renderApp();

    await waitForState(setup, () => captures() > 0);
    await settle(setup);
    await press(setup, "i");
    await waitForText(setup, "esc to annotate");

    // Act
    await setup.mockInput.pasteBracketedText("ada@example.com 👋");
    await waitForState(setup, () => pageInputs("text").length === 1);

    // Assert
    expect(pageInputs("text")).toEqual([{ type: "text", text: "ada@example.com 👋" }]);
  });

  test("i hands the page the mouse and keyboard, and escape returns to annotating", async () => {
    // Arrange
    const setup = await renderApp();

    await waitForState(setup, () => captures() > 0);
    await settle(setup);

    // Act - interact: a click presses the page, typing and enter reach it
    await press(setup, "i");
    await waitForText(setup, "esc to annotate");
    await setup.mockMouse.click(6, 6);
    await waitForState(setup, () => pageInputs("pointer-up").length === 1);
    await typeText(setup, "hi");
    await press(setup, "enter");
    await waitForState(setup, () => pageInputs("key-up").length === 1);

    // Assert - no composer opened, the page got pointer, text and key input
    expect(setup.captureCharFrame()).not.toContain("●");
    expect(pageInputs("pointer-down")).toHaveLength(1);
    expect(pageInputs("text")).toEqual([
      { type: "text", text: "h" },
      { type: "text", text: "i" },
    ]);
    expect(pageInputs("key-down")).toEqual([{ type: "key-down", key: "Enter" }]);
    expect(pageInputs("focus")).toEqual([{ type: "focus", focused: true }]);

    // Act - escape leaves interaction; the next click annotates again
    await press(setup, "escape");
    await waitForText(setup, "i interact");
    await setup.mockMouse.click(6, 6);
    await waitForText(setup, "●");

    // Assert
    expect(pageInputs("pointer-down")).toHaveLength(1);
    expect(pageInputs("focus")).toEqual([
      { type: "focus", focused: true },
      { type: "focus", focused: false },
    ]);
  });

  test("while interacting, pointer movement hovers the page", async () => {
    // Arrange
    const setup = await renderApp();

    await waitForState(setup, () => captures() > 0);
    await settle(setup);
    await setup.mockMouse.moveTo(8, 8);
    expect(pageInputs("pointer-move")).toEqual([]);

    // Act
    await press(setup, "i");
    await waitForText(setup, "esc to annotate");
    await setup.mockMouse.moveTo(20, 10);

    // Assert - only movement in interactive mode reaches the page
    await waitForState(setup, () => pageInputs("pointer-move").length > 0);
  });
});
