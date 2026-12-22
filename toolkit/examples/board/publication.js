import * as v from "valibot";

export const priority = v.picklist(["High", "Normal", "Low"]);
export const transformation = v.strictObject({
  groups: v.pipe(
    v.array(
      v.strictObject({
        key: priority,
        label: v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(32)),
      }),
    ),
    v.length(3),
    v.check((groups) => new Set(groups.map((group) => group.key)).size === 3),
  ),
  priorities: v.array(priority),
  next: v.strictObject({ High: priority, Normal: priority, Low: priority }),
});
export const publication = v.strictObject({
  ...transformation.entries,
  runId: v.string(),
  baseRevision: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  source: v.pipe(v.string(), v.maxLength(16000)),
});
