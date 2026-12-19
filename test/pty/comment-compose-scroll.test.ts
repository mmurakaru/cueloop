import { expect } from "bun:test";
import { createTestGitRepo } from "../helpers/git-repo";
import { createTestReviewHome } from "../helpers/review-home";
import { launchTuiSession } from "../helpers/pty-tui-session";
import { launchPlanReview, ptyTest } from "../helpers/pty-reviews";

ptyTest("typing a comment in a project file preserves visible selection position", async () => {
  const content = Array.from(
    { length: 160 },
    (_, index) => `project line ${String(index).padStart(3, "0")} content`,
  ).join("\n");
  const repo = createTestGitRepo([{ path: "LICENSE", before: content, after: content }]);
  const reviewHome = createTestReviewHome();
  const session = launchTuiSession({
    home: reviewHome.home,
    args: [],
    cwd: repo.dir,
    cols: 120,
    rows: 28,
  });

  try {
    await session.waitForReady();
    await session.waitForText("project");
    await session.click("project");
    await session.waitForText("LICENSE");
    await session.click("LICENSE");
    await session.waitForText("project line 000");
    await session.click("project line 000");
    for (let step = 0; step < 80; step++) {
      await session.press("down");
    }
    const firstVisible = session.text().match(/project line (\d{3})/);

    if (!firstVisible) throw new Error("project file rows missing");

    const first = Number(firstVisible[1]);

    expect(first).toBeGreaterThan(0);
    const startText = `project line ${String(first + 3).padStart(3, "0")}`;
    const endText = `project line ${String(first + 7).padStart(3, "0")}`;
    const start = session.locate(startText);
    const end = session.locate(endText);

    await session.dragAt(start.column, start.row, end.column + endText.length, end.row);
    const before = session.locate(startText).row;

    session.captureTerminalFrames = true;
    await session.type("h");
    await session.waitForText("● h");
    session.captureTerminalFrames = false;
    expect(session.terminalFrames.length).toBeGreaterThan(0);
    for (const frame of session.terminalFrames) {
      expect(frame.split("\n").findIndex((line) => line.includes(startText))).toBe(before);
    }
    expect(session.locate(startText).row).toBe(before);
    await session.type("ello world");
    await session.waitForText("hello world");
    expect(session.locate(startText).row).toBe(before);
  } finally {
    await session.close();
    reviewHome.cleanup();
    repo.cleanup();
  }
});

ptyTest("typing on a visible plan selection keeps the document still", async () => {
  const reviewHome = createTestReviewHome();
  const content = Array.from({ length: 60 }, (_, index) => `Paragraph ${index} content`).join(
    "\n\n",
  );
  const { session } = await launchPlanReview(reviewHome, {
    content,
    readyText: "Paragraph 5 content",
  });

  try {
    for (let step = 0; step < 10; step++) {
      // eslint-disable-next-line no-await-in-loop
      await session.wheelAt(40, 12, "down");
    }
    const target = session.text().match(/Paragraph (\d+) content/g)?.[3];

    if (!target || target === "Paragraph 3 content") throw new Error("Plan did not scroll");

    const { column, row } = session.locate(target);

    await session.dragAt(column, row, column + 8, row);
    session.captureTerminalFrames = true;
    await session.type("j");
    await session.waitForText("● j");
    await session.type("ust checking");
    await session.waitForText("just checking");
    session.captureTerminalFrames = false;
    expect(session.terminalFrames.length).toBeGreaterThan(0);
    for (const frame of session.terminalFrames) {
      expect(frame.split("\n").findIndex((line) => line.includes(target))).toBe(row);
    }
  } finally {
    await session.close();
    reviewHome.cleanup();
  }
});

ptyTest("editing an early line in a tall comment keeps the input visible", async () => {
  const reviewHome = createTestReviewHome();
  const { session } = await launchPlanReview(reviewHome, { rows: 18 });

  try {
    await session.click("Ship the daemon");
    await session.type("Draft");
    await session.waitForText("● Draft");
    const lines = Array.from({ length: 20 }, (_, index) => `Note ${index + 10}`);

    session.writeRaw(`\x1b[200~\n${lines.join("\n")}\x1b[201~`);
    await session.waitForText("Note 29");
    for (let step = 0; step < 11; step++) {
      // eslint-disable-next-line no-await-in-loop
      await session.wheelAt(40, 8, "up");
    }
    const { column, row } = session.locate("Note 13");

    await session.clickAt(column + 7, row);
    await session.press("enter");
    await session.type("Details");
    expect(session.text()).toContain("Details");
    expect(session.locate("Details").row).toBe(row + 1);
    expect(session.locate("Note 13").row).toBe(row);
  } finally {
    await session.close();
    reviewHome.cleanup();
  }
});
