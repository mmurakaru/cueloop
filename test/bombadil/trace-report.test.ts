import { expect, test } from "bun:test";
import { summarizeBombadilTrace } from "./trace-report.ts";

const INITIAL_SIZE = { columns: 100, rows: 40 };
const CLICK_WITH_VIOLATION = {
  metadata: {
    action: { Click: { row: 1, column: 2 } },
    violations: [{ name: "noReplacementChars" }],
  },
  screen: null,
};

/** Stands in for the trace reader and prints the given records. */
function traceReaderPrinting(records: readonly unknown[]) {
  const output = records.map((record) => JSON.stringify(record)).join("\n");

  return [process.execPath, "-e", `console.log(${JSON.stringify(output)})`];
}

test("a time limit record at the end keeps the counts and violations before it", async () => {
  // Arrange
  const reader = traceReaderPrinting([
    CLICK_WITH_VIOLATION,
    { action: null, action_template_key: null, error: { kind: "time_limit" } },
  ]);

  // Act
  const summary = await summarizeBombadilTrace(reader, "unused.bmbd", INITIAL_SIZE);

  // Assert
  expect(summary).toMatchObject({
    states: 1,
    actions: 1,
    clicks: 1,
    violations: ["noReplacementChars"],
  });
});

test("any other error record is rejected", async () => {
  // Arrange
  const reader = traceReaderPrinting([CLICK_WITH_VIOLATION, { error: { kind: "crash" } }]);

  // Act
  const summary = summarizeBombadilTrace(reader, "unused.bmbd", INITIAL_SIZE);

  // Assert
  await expect(summary).rejects.toThrow();
});
