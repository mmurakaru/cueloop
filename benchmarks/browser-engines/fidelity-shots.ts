/**
 * The same artifacts through each engine at the same viewport, saved as PNGs
 * for a side-by-side review (side-by-side.py composes them).
 *
 *   bun benchmarks/browser-engines/fidelity-shots.ts --examples DIR --out DIR
 */

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { launchChromeEngine } from "../../packages/browser/src/chrome/chrome-engine";
import { launchWpeEngine } from "../../packages/browser/src/wpe/wpe-engine";
import type { BrowserColorScheme, BrowserEngine } from "../../packages/browser/src/types";

const { values } = parseArgs({
  options: {
    examples: { type: "string", default: "/workspace/cueloop/browser-shots/examples" },
    out: { type: "string", default: "fidelity" },
    width: { type: "string", default: "1200" },
    height: { type: "string", default: "800" },
    scale: { type: "string", default: "1" },
  },
});

const viewport = { width: Number(values.width), height: Number(values.height), deviceScaleFactor: Number(values.scale) };
const files = readdirSync(values.examples!).filter((name) => name.endsWith(".html")).toSorted();
const engines: [string, () => Promise<BrowserEngine>][] = [
  ["chrome", () => launchChromeEngine()],
  ["wpe", () => launchWpeEngine()],
];

const COLOR_SCHEMES: BrowserColorScheme[] = ["light", "dark"];

mkdirSync(values.out!, { recursive: true });

for (const [engineName, launch] of engines) {
  // eslint-disable-next-line no-await-in-loop -- engines one at a time
  const engine = await launch();

  try {
    for (const file of files) {
      for (const colorScheme of COLOR_SCHEMES) {
        // eslint-disable-next-line no-await-in-loop -- pages one at a time
        const page = await engine.openPage({ artifact: { html: new Uint8Array(readFileSync(join(values.examples!, file))) }, viewport, colorScheme });

        // eslint-disable-next-line no-await-in-loop -- let web fonts and first paint settle the same way on both
        await Bun.sleep(300);
        // eslint-disable-next-line no-await-in-loop -- pages one at a time
        writeFileSync(join(values.out!, `${file.replace(/\.html$/, "")}-${colorScheme}-${engineName}.png`), await page.capture());
        // eslint-disable-next-line no-await-in-loop -- pages one at a time
        await page.close();
      }
    }
  } finally {
    // eslint-disable-next-line no-await-in-loop -- engines one at a time
    await engine.close();
  }
}
