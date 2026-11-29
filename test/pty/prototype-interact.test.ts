/**
 * The interactive prototype in a real terminal: a real Chrome renders the
 * page, i hands it the keyboard, tab, shift+tab and enter reach the page
 * instead of moving between panes or opening another Thread, and escape gives
 * the app its keys back. Skipped where no Chrome is installed.
 */

import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { findChromeExecutable } from "@cueloop/browser/chrome";
import { createTestReviewHome } from "../helpers/review-home";
import { launchTuiSession } from "../helpers/pty-tui-session";
import { ptyTest } from "../helpers/pty-reviews";

const PAGE = `<main>
  <h1>Signup</h1>
  <label>Email <input id="email" /></label>
  <button>Continue</button>
</main>`;

/** Chrome launch and the first capture take a few seconds on a cold runner. */
const BROWSER_READY_TIMEOUT_MS = 45_000;

const prototypeTest = findChromeExecutable() ? ptyTest : test.skip;

prototypeTest(
  "interact mode keeps tab, shift+tab and enter for the page until escape",
  async () => {
    const reviewHome = createTestReviewHome();

    // pixel mode is opt-in; the Threads list is open so tab and enter have somewhere else to go
    writeFileSync(
      join(reviewHome.home, "no-config.toml"),
      '[experimental]\nprototype_pixels = true\n[ui]\nlayout = { threads = true, right_sidebar = "off", zoom_changes = false }\n',
    );
    const prototype = reviewHome.server.core.sessionCreate({
      workspace: { repoRoot: "/repo", branch: "main" },
      artifact: {
        type: "prototype",
        content: PAGE,
        meta: { title: "Signup page", prototypePath: "/repo/signup.html" },
      },
    });

    reviewHome.createPlanSession("# Other plan\n\nOTHER PLAN BODY", "Other plan");
    const session = launchTuiSession({
      home: reviewHome.home,
      args: [prototype.id],
      cols: 120,
      rows: 32,
    });

    try {
      await session.waitForReady();
      await session.waitForText("click annotates - i interact", {
        timeoutMs: BROWSER_READY_TIMEOUT_MS,
        what: "the page rendered by Chrome",
      });
      // open the Threads sidebar, which tab and enter would otherwise reach
      await session.clickAt(4, 0);
      await session.waitForText("Other plan");

      // interact: the page owns tab, shift+tab and enter
      await session.press("i");
      await session.waitForText("esc to annotate");
      await session.press("tab");
      await session.press(["shift", "tab"]);
      await session.press("tab");
      await session.press("down");
      await session.press("enter");
      await session.waitIdle();

      expect(session.text()).toContain("esc to annotate");
      expect(session.text()).not.toContain("OTHER PLAN BODY");

      // escape returns the keys: tab reaches the sidebar and enter opens the other Thread
      await session.press("escape");
      await session.waitForText("i interact");
      await session.press("tab");
      await session.press("down");
      await session.press("enter");
      await session.waitForText("OTHER PLAN BODY");
    } finally {
      await session.close();
      reviewHome.cleanup();
    }
  },
);
