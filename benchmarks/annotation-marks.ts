import { makeAnchor, type Annotation } from "@cueloop/schema";
import {
  diffRowBlocks,
  fileContentsRows,
  marksByRows,
} from "../packages/client/src/diff/view-diff";
import { moduleSource } from "./lib/fixtures";
import { emitMetric, timeBatchMs } from "./lib/metric";

const lines = 18_000;
const comments = 50;
const rounds = 10;
const rows = fileContentsRows("example.ts", moduleSource("example", lines, "review"));
const blocks = diffRowBlocks(rows);
const annotations: Annotation[] = Array.from({ length: comments }, (_, index) => {
  const row = Math.floor((index * lines) / comments);

  return {
    id: String(index),
    kind: "comment",
    anchor: makeAnchor(blocks, row, 13, blocks[row]!.text.indexOf(" =")),
    body: "Check this value",
    createdAt: "2026-01-01T00:00:00Z",
  };
});

const marks = marksByRows(annotations, rows);

for (const annotation of annotations) {
  const mark = marks.get(annotation.anchor.blockIndex!)?.[0];

  if (
    mark?.annotationId !== annotation.id ||
    mark.start !== annotation.anchor.start ||
    mark.end !== annotation.anchor.end
  )
    throw new Error("Incorrect annotation placement");
}

emitMetric("lines", lines);
emitMetric("comments", comments);
emitMetric("rounds", rounds);
emitMetric(
  "annotation_marks_ms",
  timeBatchMs(() => marksByRows(annotations, rows), rounds),
);
