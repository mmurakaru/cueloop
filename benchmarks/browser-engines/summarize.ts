/**
 * Median and spread per metric from compare-engines.ts results, as Markdown.
 *
 *   bun benchmarks/browser-engines/summarize.ts results.json
 */

import { readFileSync } from "node:fs";
import * as v from "valibot";

const MemorySchema = v.object({ processes: v.number(), pssKib: v.number(), rssKib: v.number() });
const RunSchema = v.object({
  engine: v.string(),
  launchMs: v.number(),
  openMs: v.number(),
  firstCaptureMs: v.number(),
  coldToFirstFrameMs: v.number(),
  cpuColdMs: v.number(),
  hostCpuColdMs: v.number(),
  memoryIdle: MemorySchema,
  memoryAfterFirstPage: MemorySchema,
  memorySteady: MemorySchema,
  captureLatencies: v.array(v.number()),
  inputLatencies: v.array(v.number()),
  inputFrameBytes: v.array(v.number()),
  loopCpuPercent: v.number(),
  loopHostCpuPercent: v.number(),
  loopFrames: v.number(),
  idleCpuPercent: v.number(),
  rotationOpenMs: v.array(v.number()),
  closeMs: v.number(),
  settledMismatches: v.number(),
  settledChecks: v.number(),
  survivors: v.number(),
  toggleVerified: v.boolean(),
  steadyByProcess: v.array(v.object({ name: v.string(), pssKib: v.number() })),
});

type Run = v.InferOutput<typeof RunSchema>;
const { runs } = v.parse(
  v.object({ runs: v.array(RunSchema) }),
  JSON.parse(readFileSync(process.argv[2]!, "utf8")),
);

function quantile(values: number[], q: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);

  return sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (position - lower);
}

const mib = (kib: number) => kib / 1024;
const metrics: [string, (run: Run) => number, number][] = [
  ["Engine launch (ms)", (run) => run.launchMs, 0],
  ["First page open, load event (ms)", (run) => run.openMs, 0],
  ["First capture after open (ms)", (run) => run.firstCaptureMs, 0],
  ["Cold start to first frame (ms)", (run) => run.coldToFirstFrameMs, 0],
  ["CPU time, cold start to first frame, engine processes (ms)", (run) => run.cpuColdMs, 0],
  ["CPU time, cold start to first frame, host process (ms)", (run) => run.hostCpuColdMs, 0],
  ["PSS idle after launch (MiB)", (run) => mib(run.memoryIdle.pssKib), 1],
  ["Processes idle after launch", (run) => run.memoryIdle.processes, 0],
  ["PSS after first page (MiB)", (run) => mib(run.memoryAfterFirstPage.pssKib), 1],
  ["RSS sum after first page (MiB)", (run) => mib(run.memoryAfterFirstPage.rssKib), 1],
  ["Processes with one page open", (run) => run.memoryAfterFirstPage.processes, 0],
  ["PSS steady, 3 pages opened and closed in turn (MiB)", (run) => mib(run.memorySteady.pssKib), 1],
  ["Capture latency p50, unchanged page (ms)", (run) => quantile(run.captureLatencies, 0.5), 0],
  ["Capture latency p95, unchanged page (ms)", (run) => quantile(run.captureLatencies, 0.95), 0],
  ["Input to new frame p50, click toggle (ms)", (run) => quantile(run.inputLatencies, 0.5), 0],
  ["Input to new frame p95, click toggle (ms)", (run) => quantile(run.inputLatencies, 0.95), 0],
  ["PNG bytes per interaction frame (KiB)", (run) => quantile(run.inputFrameBytes, 0.5) / 1024, 1],
  ["Scroll and hover loop, engine CPU (% of one core)", (run) => run.loopCpuPercent, 0],
  ["Scroll and hover loop, host process CPU (%)", (run) => run.loopHostCpuPercent, 1],
  ["Scroll and hover loop, frames in 10 s", (run) => run.loopFrames, 0],
  [
    "Scroll and hover loop, engine CPU ms per frame",
    (run) => (run.loopCpuPercent * 100) / run.loopFrames,
    0,
  ],
  ["Idle with a page open, engine CPU (%)", (run) => run.idleCpuPercent, 2],
  ["Later page open, load event (ms)", (run) => quantile(run.rotationOpenMs, 0.5), 0],
  ["Engine close (ms)", (run) => run.closeMs, 0],
];

const engines = [...new Set(runs.map((run) => run.engine))];
const format = (value: number, digits: number) => value.toFixed(digits);

console.log(
  `Runs per engine: ${engines.map((engine) => `${engine} ${runs.filter((run) => run.engine === engine).length}`).join(", ")}. Median [min - max].\n`,
);
console.log(`| Metric | ${engines.join(" | ")} |`);
console.log(`| --- | ${engines.map(() => "---").join(" | ")} |`);

for (const [label, pick, digits] of metrics) {
  const cells = engines.map((engine) => {
    const values = runs.filter((run) => run.engine === engine).map(pick);

    return `${format(quantile(values, 0.5), digits)} [${format(Math.min(...values), digits)} - ${format(Math.max(...values), digits)}]`;
  });

  console.log(`| ${label} | ${cells.join(" | ")} |`);
}

for (const engine of engines) {
  const engineRuns = runs.filter((run) => run.engine === engine);
  const mismatches = engineRuns.reduce((sum, run) => sum + run.settledMismatches, 0);
  const checks = engineRuns.reduce((sum, run) => sum + run.settledChecks, 0);
  const survivors = engineRuns.reduce((sum, run) => sum + run.survivors, 0);
  const toggles = engineRuns.every((run) => run.toggleVerified);
  const byProcess: Record<string, number[]> = {};

  for (const run of engineRuns) {
    const totals: Record<string, number> = {};

    for (const process of run.steadyByProcess)
      totals[process.name] = (totals[process.name] ?? 0) + process.pssKib;

    for (const [name, kib] of Object.entries(totals)) (byProcess[name] ??= []).push(kib);
  }

  console.log(
    `\n${engine}: frames right after input equal to the settled page: ${checks - mismatches}/${checks}; toggle targets verified: ${toggles}; surviving processes after close: ${survivors}`,
  );
  console.log(
    `${engine} steady PSS by process (median MiB): ${Object.entries(byProcess)
      .map(([name, values]) => `${name} ${format(mib(quantile(values, 0.5)), 1)}`)
      .join(", ")}`,
  );
}
