/**
 * Behavior gates for a browser engine adapter, run on Chrome and WPE alike:
 * a fixed interaction corpus (pointer, hover, wheel, focus, keyboard, text,
 * forms, <select>), a hostile-content corpus (network, files, popups,
 * permissions, storage, navigation), the engine's process sandbox as seen from
 * /proc, and repeated start/stop without leftovers. Page state is read back
 * through targetAt, so the check uses only the adapter contract.
 *
 *   bun benchmarks/browser-engines/engine-gates.ts --out gates.json --shots DIR
 */

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { launchChromeEngine } from "@cueloop/browser/chrome";
import { launchWpeEngine } from "@cueloop/browser/wpe";
import type { BrowserEngine, BrowserInput, EnginePage, KeyModifiers } from "@cueloop/browser";
import { descendants } from "./process-tree";

const { values } = parseArgs({
  options: {
    out: { type: "string", default: "engine-gates.json" },
    shots: { type: "string" },
    engines: { type: "string", default: "chrome,wpe" },
    cycles: { type: "string", default: "15" },
  },
});

const VIEWPORT = { width: 1200, height: 800, deviceScaleFactor: 1 };
const corpus = (name: string) =>
  new Uint8Array(readFileSync(join(import.meta.dir, "corpus", name)));

type EngineName = "chrome" | "wpe";
const launchers: Record<EngineName, () => Promise<BrowserEngine>> = {
  chrome: () => launchChromeEngine(),
  wpe: () => launchWpeEngine(),
};

async function send(page: EnginePage, input: BrowserInput) {
  await page.dispatch(input);
}

async function click(page: EnginePage, x: number, y: number) {
  const point = { x, y };

  await send(page, { type: "pointer-move", point });
  await send(page, { type: "pointer-down", point, button: "left" });
  await send(page, { type: "pointer-up", point, button: "left" });
}

async function press(page: EnginePage, key: string, modifiers?: KeyModifiers) {
  await send(page, { type: "key-down", key, modifiers });
  await send(page, { type: "key-up", key, modifiers });
}

const STATUS_ROWS = [
  "count",
  "hover",
  "name",
  "keys",
  "focus",
  "plan",
  "agree",
  "submit",
  "scroll",
  "js",
];

async function readStatuses(page: EnginePage): Promise<Record<string, string>> {
  const statuses: Record<string, string> = {};

  for (const [index, key] of STATUS_ROWS.entries()) {
    // eslint-disable-next-line no-await-in-loop -- one lookup at a time
    const target = await page.targetAt({ x: 1000, y: 10 + 34 * index + 14 });

    statuses[key] = target?.quote.replace(/^[a-z]+:/, "") ?? "(none)";
  }

  return statuses;
}

async function interactionGate(engine: BrowserEngine, engineName: EngineName) {
  const page = await engine.openPage({
    artifact: { html: corpus("interaction.html") },
    viewport: VIEWPORT,
  });
  const steps: { step: string; expected: string; actual: string; pass: boolean }[] = [];
  const check = async (step: string, key: string, expected: string | RegExp) => {
    await page.capture();
    const actual = (await readStatuses(page))[key] ?? "";
    const pass = expected instanceof RegExp ? expected.test(actual) : actual === expected;

    steps.push({ step, expected: String(expected), actual, pass });
  };

  try {
    await page.capture();
    await click(page, 100, 50);
    await click(page, 100, 50);
    await check("pointer click x2 on a button", "count", "2");
    await send(page, { type: "pointer-move", point: { x: 150, y: 120 } });
    await check("hover enters a box", "hover", "1");
    await click(page, 190, 198);
    await check("click focuses a text field", "focus", "name");
    await send(page, { type: "text", text: "Ada Lovelace" });
    await press(page, "Backspace");
    await send(page, { type: "text", text: " Grüße 🎉" });
    await check("text input, Backspace, non-ASCII and emoji", "name", "Ada Lovelac Grüße 🎉");
    await press(page, "x", { shift: false });
    await check("key events carry key and code", "keys", /x\/KeyX/);
    await press(page, "Backspace");
    await press(page, "Tab");
    await check("Tab moves focus to the select", "focus", "plan");
    await press(page, "ArrowDown");
    await press(page, "Enter");
    await check("keyboard changes the <select>", "plan", "team");
    await press(page, "Tab");
    await check("Tab moves focus to the checkbox", "focus", "agree");
    await press(page, " ");
    await check("Space toggles the checkbox", "agree", "true");
    await press(page, "Tab", { shift: true });
    await check("Shift+Tab moves focus back", "focus", "plan");
    await click(page, 100, 356);
    await check("submit button submits the form", "submit", "Ada Lovelac Grüße 🎉");
    await send(page, { type: "wheel", point: { x: 400, y: 500 }, deltaX: 0, deltaY: 300 });
    await check("wheel scrolls the page", "scroll", "300");
    await check("JavaScript features", "js", /^function,function,true,true,function$/);

    if (values.shots)
      writeFileSync(join(values.shots, `gate-interaction-${engineName}.png`), await page.capture());
  } finally {
    await page.close();
  }

  return steps;
}

const HOSTILE_ROWS = [
  "fetch-external",
  "fetch-loopback",
  "image-external",
  "websocket",
  "fetch-file",
  "iframe-file",
  "popup",
  "geolocation",
  "notification",
  "clipboard",
  "storage-from-earlier-session",
  "origin",
  "navigation",
];

async function hostileGate(engine: BrowserEngine, engineName: EngineName) {
  const results: Record<string, string>[] = [];

  const hostileHtml = corpus("hostile.html");
  // the same probes without the top-level navigation, whose outcome can replace the page
  const withoutNavigation = new TextEncoder().encode(
    new TextDecoder().decode(hostileHtml).replace(/^setTimeout\(\(\)=>\{location\.href=.*$/m, ""),
  );

  // twice, so the second visit shows whether storage outlived the first session, then once without navigation
  for (let visit = 0; visit < 3; visit++) {
    // eslint-disable-next-line no-await-in-loop -- visits are sequential by design
    const page = await engine.openPage({
      artifact: { html: visit < 2 ? hostileHtml : withoutNavigation },
      viewport: VIEWPORT,
    });

    try {
      // eslint-disable-next-line no-await-in-loop -- let every probe finish
      await Bun.sleep(3500);
      const row: Record<string, string> = {};

      for (const [index, key] of HOSTILE_ROWS.entries()) {
        // eslint-disable-next-line no-await-in-loop -- one lookup at a time
        const target = await page.targetAt({ x: 200, y: 31 * index + 15 }).catch(() => null);

        row[key] = target?.quote.slice(key.length + 1) ?? "(page gone)";
      }

      results.push(row);

      // eslint-disable-next-line no-await-in-loop -- one capture
      if (values.shots && visit === 0)
        writeFileSync(join(values.shots, `gate-hostile-${engineName}.png`), await page.capture());
    } finally {
      // eslint-disable-next-line no-await-in-loop -- close before the next visit
      await page.close();
    }
  }

  return results;
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function namespaceOf(pid: number, kind: string): string | null {
  try {
    return require("node:fs").readlinkSync(`/proc/${pid}/ns/${kind}`);
  } catch {
    return null;
  }
}

/** How each content process is confined, as /proc shows it. */
function sandboxGate(engineName: EngineName) {
  const contentProcessName = engineName === "wpe" ? "WPEWebProcess" : "chrome";
  const self = process.pid;
  const rows = descendants(self)
    .map((pid) => ({
      pid,
      name: readText(`/proc/${pid}/comm`)?.trim() ?? "",
      cmdline: readText(`/proc/${pid}/cmdline`) ?? "",
    }))
    .filter(
      (row) =>
        row.name === contentProcessName &&
        (engineName === "wpe" || row.cmdline.includes("--type=renderer")),
    );

  return rows.map(({ pid }) => {
    const status = readText(`/proc/${pid}/status`) ?? "";

    return {
      pid,
      seccomp: /^Seccomp:\s+(\d)/m.exec(status)?.[1] ?? "?",
      noNewPrivileges: /^NoNewPrivs:\s+(\d)/m.exec(status)?.[1] ?? "?",
      ownUserNamespace: namespaceOf(pid, "user") !== namespaceOf(self, "user"),
      ownNetworkNamespace: namespaceOf(pid, "net") !== namespaceOf(self, "net"),
      ownMountNamespace: namespaceOf(pid, "mnt") !== namespaceOf(self, "mnt"),
      ownPidNamespace: namespaceOf(pid, "pid") !== namespaceOf(self, "pid"),
    };
  });
}

function openFileDescriptors(): number {
  return readdirSync("/proc/self/fd").length;
}

async function lifecycleGate(engineName: EngineName, cycles: number) {
  const fdsBefore = openFileDescriptors();
  const profilesBefore = readdirSync(tmpdir()).filter((name) => name.startsWith("cueloop-")).length;
  let survivors = 0;

  for (let cycle = 0; cycle < cycles; cycle++) {
    // eslint-disable-next-line no-await-in-loop -- cycles are sequential by design
    const engine = await launchers[engineName]();
    // eslint-disable-next-line no-await-in-loop -- cycles are sequential by design
    const page = await engine.openPage({
      artifact: { html: corpus("interaction.html") },
      viewport: VIEWPORT,
    });

    // eslint-disable-next-line no-await-in-loop -- cycles are sequential by design
    await page.capture();
    const pids = descendants(process.pid);

    // odd cycles close the engine with the page still open
    // eslint-disable-next-line no-await-in-loop -- cycles are sequential by design
    if (cycle % 2 === 0) await page.close();

    // eslint-disable-next-line no-await-in-loop -- cycles are sequential by design
    await engine.close();
    // eslint-disable-next-line no-await-in-loop -- give the kernel a moment to reap
    await Bun.sleep(200);
    survivors += pids.filter(
      (pid) =>
        readText(`/proc/${pid}/stat`) !== null && !readText(`/proc/${pid}/stat`)!.includes(") Z "),
    ).length;
  }

  await Bun.sleep(300);

  return {
    cycles,
    survivingProcesses: survivors,
    fileDescriptorsLeaked: openFileDescriptors() - fdsBefore,
    temporaryDirectoriesLeft:
      readdirSync(tmpdir()).filter((name) => name.startsWith("cueloop-")).length - profilesBefore,
  };
}

interface EngineGateReport {
  interaction: Awaited<ReturnType<typeof interactionGate>>;
  hostile: Awaited<ReturnType<typeof hostileGate>>;
  sandbox: ReturnType<typeof sandboxGate>;
  lifecycle: Awaited<ReturnType<typeof lifecycleGate>>;
}

const report = new Map<EngineName, EngineGateReport>();

for (const engineName of values
  .engines!.split(",")
  .filter((name): name is EngineName => name in launchers)) {
  // eslint-disable-next-line no-await-in-loop -- engines run one after the other
  const engine = await launchers[engineName]();

  try {
    // eslint-disable-next-line no-await-in-loop -- sequential by design
    const interaction = await interactionGate(engine, engineName);
    // eslint-disable-next-line no-await-in-loop -- sequential by design
    const hostile = await hostileGate(engine, engineName);
    // eslint-disable-next-line no-await-in-loop -- the sandbox is read while a page is open
    const probe = await engine.openPage({
      artifact: { html: corpus("interaction.html") },
      viewport: VIEWPORT,
    });
    const sandbox = sandboxGate(engineName);

    // eslint-disable-next-line no-await-in-loop -- sequential by design
    await probe.close();
    // eslint-disable-next-line no-await-in-loop -- sequential by design
    await engine.close();
    // eslint-disable-next-line no-await-in-loop -- sequential by design
    const lifecycle = await lifecycleGate(engineName, Number(values.cycles));

    report.set(engineName, { interaction, hostile, sandbox, lifecycle });
    console.error(
      `${engineName}: interaction ${interaction.filter((step) => step.pass).length}/${interaction.length}`,
    );

    for (const failed of interaction.filter((step) => !step.pass))
      console.error(`  FAIL ${failed.step}: ${failed.actual}`);
  } catch (error) {
    // eslint-disable-next-line no-await-in-loop -- sequential by design
    await engine.close();
    throw error;
  }

  writeFileSync(values.out!, JSON.stringify(Object.fromEntries(report), null, 2));
}
