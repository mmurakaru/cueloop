/**
 * Chrome adapter vs WPE adapter on the same machine, same artifacts, same
 * viewport. Runs are interleaved (chrome, wpe, chrome, wpe, ...) so drift on a
 * shared machine lands on both sides. Every number comes from the engine's
 * whole process tree (/proc PSS and CPU ticks) plus the host process's own CPU.
 *
 *   bun benchmarks/browser-engines/compare-engines.ts --runs 10 --out results.json
 *
 * Linux only. Needs an installed Chrome and a WPE runtime
 * (packages/browser/native/wpe/README.md).
 */

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { launchChromeEngine } from "@cueloop/browser/chrome";
import { launchWpeEngine } from "@cueloop/browser/wpe";
import type { BrowserEngine, BrowserInput, EnginePage } from "@cueloop/browser";
import { commandOf, cpuMillisecondsOf, descendants, memoryOf } from "./process-tree";

const { values } = parseArgs({
  options: {
    runs: { type: "string", default: "10" },
    out: { type: "string", default: "browser-engine-results.json" },
    examples: { type: "string", default: "/workspace/cueloop/browser-shots/examples" },
    engines: { type: "string", default: "chrome,wpe" },
    "loop-seconds": { type: "string", default: "10" },
    "idle-seconds": { type: "string", default: "10" },
  },
});

const RUNS = Number(values.runs);
const LOOP_MS = Number(values["loop-seconds"]) * 1000;
const IDLE_MS = Number(values["idle-seconds"]) * 1000;
const VIEWPORT = { width: 1200, height: 800, deviceScaleFactor: 1 };
const SETTLE_BEFORE_MEMORY_MS = 1000;
const CAPTURE_SAMPLES = 15;
const INPUT_SAMPLES = 20;
const examples = (name: string) => new Uint8Array(readFileSync(join(values.examples!, name)));
const PRICING = examples("pricing-toggle.html");
const FEED = examples("activity-feed.html");
const ROTATION = ["checkout-dashboard.html", "signup-form.html", "pricing-toggle.html"].map(
  examples,
);

type EngineName = "chrome" | "wpe";
const launchers: Record<EngineName, () => Promise<BrowserEngine>> = {
  chrome: () => launchChromeEngine(),
  wpe: () => launchWpeEngine(),
};

const tree = () => descendants(process.pid);
const sleep = (milliseconds: number) => Bun.sleep(milliseconds);
const hostCpuMs = () => {
  const usage = process.cpuUsage();

  return (usage.user + usage.system) / 1000;
};

async function click(page: EnginePage, x: number, y: number): Promise<void> {
  const point = { x, y };

  await page.dispatch({ type: "pointer-move", point });
  await page.dispatch({ type: "pointer-down", point, button: "left" });
  await page.dispatch({ type: "pointer-up", point, button: "left" });
}

async function timed<T>(work: () => Promise<T>): Promise<[T, number]> {
  const started = performance.now();
  const result = await work();

  return [result, performance.now() - started];
}

/** Monthly/Yearly toggle centers in pricing-toggle.html at 1200 px wide; verified per run with targetAt. */
const TOGGLE_POINTS = [
  { x: 643, y: 139, label: "Yearly" },
  { x: 543, y: 139, label: "Monthly" },
];

async function oneRun(engineName: EngineName, runIndex: number) {
  const before = new Set(tree());
  const cpuBeforeLaunch = cpuMillisecondsOf(tree());
  const hostBeforeLaunch = hostCpuMs();
  const [engine, launchMs] = await timed(launchers[engineName]);
  const [page, openMs] = await timed(() =>
    engine.openPage({ artifact: { html: PRICING }, viewport: VIEWPORT }),
  );
  const [firstFrame, firstCaptureMs] = await timed(() => page.capture());
  const coldToFirstFrameMs = launchMs + openMs + firstCaptureMs;
  const cpuColdMs = cpuMillisecondsOf(tree()) - cpuBeforeLaunch;
  const hostCpuColdMs = hostCpuMs() - hostBeforeLaunch;
  const enginePids = tree().filter((pid) => !before.has(pid));
  const processNames = enginePids.map(commandName);

  await sleep(SETTLE_BEFORE_MEMORY_MS);
  const memoryAfterFirstPage = memoryOf(tree());

  // capture latency on an unchanged page, through the adapter contract
  const captureLatencies: number[] = [];

  for (let index = 0; index < CAPTURE_SAMPLES; index++) {
    // eslint-disable-next-line no-await-in-loop -- sequential by design
    captureLatencies.push((await timed(() => page.capture()))[1]);
  }

  // input to new frame: click the billing toggle, then capture the changed page
  const toggleTargets = await Promise.all(TOGGLE_POINTS.map((point) => page.targetAt(point)));
  const toggleVerified = toggleTargets.every((target, index) =>
    target?.quote.includes(TOGGLE_POINTS[index]!.label),
  );
  const inputLatencies: number[] = [];
  const inputFrameBytes: number[] = [];
  let settledChecks = 0;
  let settledMismatches = 0;

  for (let index = 0; index < INPUT_SAMPLES; index++) {
    const point = TOGGLE_POINTS[index % 2]!;
    // eslint-disable-next-line no-await-in-loop -- sequential by design
    const [frame, latency] = await timed(async () => {
      await click(page, point.x, point.y);

      return page.capture();
    });

    inputLatencies.push(latency);
    inputFrameBytes.push(frame.byteLength);

    // every fourth frame: does the frame returned right after input equal the settled page?
    if (index % 4 === 3) {
      // eslint-disable-next-line no-await-in-loop -- sequential by design
      await sleep(400);
      // eslint-disable-next-line no-await-in-loop -- sequential by design
      const settled = await page.capture();

      settledChecks += 1;

      if (Bun.hash(settled) !== Bun.hash(frame)) settledMismatches += 1;
    }
  }

  await page.close();

  // a scroll and hover loop on the activity feed, then idle with it open
  const feed = await engine.openPage({ artifact: { html: FEED }, viewport: VIEWPORT });

  await feed.capture();
  await sleep(500);
  const loopCpuBefore = cpuMillisecondsOf(tree());
  const loopHostBefore = hostCpuMs();
  const loopStarted = performance.now();
  let loopFrames = 0;
  let step = 0;

  while (performance.now() - loopStarted < LOOP_MS) {
    const direction = Math.floor(step / 6) % 2 === 0 ? 1 : -1;
    const input: BrowserInput =
      step % 2 === 0
        ? { type: "wheel", point: { x: 600, y: 400 }, deltaX: 0, deltaY: 120 * direction }
        : {
            type: "pointer-move",
            point: { x: 500 + ((step * 37) % 200), y: 200 + ((step * 53) % 500) },
          };

    // eslint-disable-next-line no-await-in-loop -- one input and its frame at a time
    await feed.dispatch(input);
    // eslint-disable-next-line no-await-in-loop -- one input and its frame at a time
    await feed.capture();
    loopFrames += 1;
    step += 1;
  }

  const loopElapsed = performance.now() - loopStarted;
  const loopCpuPercent = ((cpuMillisecondsOf(tree()) - loopCpuBefore) / loopElapsed) * 100;
  const loopHostCpuPercent = ((hostCpuMs() - loopHostBefore) / loopElapsed) * 100;

  await sleep(1000);
  const idleCpuBefore = cpuMillisecondsOf(tree());
  const idleStarted = performance.now();

  await sleep(IDLE_MS);
  const idleCpuPercent =
    ((cpuMillisecondsOf(tree()) - idleCpuBefore) / (performance.now() - idleStarted)) * 100;

  await feed.close();

  // steady state: three pages opened, captured and closed in turn
  const rotationOpenMs: number[] = [];

  for (const html of ROTATION) {
    // eslint-disable-next-line no-await-in-loop -- in turn by design
    const [rotated, opened] = await timed(() =>
      engine.openPage({ artifact: { html }, viewport: VIEWPORT }),
    );

    rotationOpenMs.push(opened);
    // eslint-disable-next-line no-await-in-loop -- in turn by design
    await rotated.capture();
    // eslint-disable-next-line no-await-in-loop -- in turn by design
    await rotated.close();
  }

  await sleep(SETTLE_BEFORE_MEMORY_MS);
  const memorySteady = memoryOf(tree());
  const steadyByProcess = tree()
    .filter((pid) => !before.has(pid))
    .map((pid) => ({ name: commandName(pid), pssKib: memoryOf([pid]).pssKib }));
  const pidsBeforeClose = tree().filter((pid) => !before.has(pid));
  const [, closeMs] = await timed(() => engine.close());

  await sleep(500);
  const survivors = pidsBeforeClose.filter((pid) => tree().includes(pid) || existsPid(pid));
  const leftoverProfiles = readdirSync(tmpdir()).filter((name) =>
    name.startsWith("cueloop-browser-"),
  ).length;

  return {
    engine: engineName,
    run: runIndex,
    launchMs,
    openMs,
    firstCaptureMs,
    coldToFirstFrameMs,
    cpuColdMs,
    hostCpuColdMs,
    firstFrameBytes: firstFrame.byteLength,
    processNames,
    memoryAfterFirstPage,
    captureLatencies,
    toggleVerified,
    inputLatencies,
    inputFrameBytes,
    settledChecks,
    settledMismatches,
    loopFrames,
    loopCpuPercent,
    loopHostCpuPercent,
    idleCpuPercent,
    rotationOpenMs,
    memorySteady,
    steadyByProcess,
    closeMs,
    survivors: survivors.length,
    leftoverProfiles,
  };
}

function commandName(pid: number): string {
  try {
    return readFileSync(`/proc/${pid}/comm`, "utf8").trim();
  } catch {
    return commandOf(pid);
  }
}

function existsPid(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

/** Idle memory right after launch, measured on its own engine so the first page cannot leak into it. */
async function idleLaunchMemory(engineName: EngineName) {
  const engine = await launchers[engineName]();

  await sleep(SETTLE_BEFORE_MEMORY_MS);
  const memory = memoryOf(tree());

  await engine.close();
  await sleep(300);

  return memory;
}

const engines = values.engines!.split(",").filter((name): name is EngineName => name in launchers);
const results: unknown[] = [];

for (let runIndex = 0; runIndex < RUNS; runIndex++) {
  for (const engineName of runIndex % 2 === 0 ? engines : engines.toReversed()) {
    // eslint-disable-next-line no-await-in-loop -- runs are sequential by design
    const memoryIdle = await idleLaunchMemory(engineName);
    // eslint-disable-next-line no-await-in-loop -- runs are sequential by design
    const run = await oneRun(engineName, runIndex);

    results.push({ ...run, memoryIdle });
    console.error(
      `${engineName} run ${runIndex}: cold ${run.coldToFirstFrameMs.toFixed(0)} ms, idle ${(memoryIdle.pssKib / 1024).toFixed(0)} MiB, first page ${(run.memoryAfterFirstPage.pssKib / 1024).toFixed(0)} MiB, steady ${(run.memorySteady.pssKib / 1024).toFixed(0)} MiB, loop ${run.loopCpuPercent.toFixed(0)}% (${run.loopFrames} frames), idle ${run.idleCpuPercent.toFixed(1)}%, survivors ${run.survivors}`,
    );
    writeFileSync(values.out!, JSON.stringify({ viewport: VIEWPORT, runs: results }, null, 2));
  }
}
