import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
function npm(...args) {
  const result = spawnSync("npm", args, { stdio: "inherit" });

  if (result.error) throw result.error;

  if (result.status !== 0) process.exit(result.status ?? 1);
}

const hash = createHash("sha256").update(process.version);

hash.update(await readFile("package.json")).update(await readFile("package-lock.json"));
const fingerprint = hash.digest("hex");
const stamp = "node_modules/.cueloop-dev";

if ((await readFile(stamp, "utf8").catch(() => "")) !== fingerprint) {
  npm("ci", "--ignore-scripts", "--no-audit", "--no-fund");
  await writeFile(stamp, fingerprint);
}

npm("run", "build");

// Keep development sign-ins, tools and data apart from regular workspaces.
const directory = join(homedir(), ".cueloop", "dev");

process.env.CUELOOP_HOME = directory;
process.env.CUELOOP_HOST = "127.0.0.1";
delete process.env.CUELOOP_PUBLIC_URL;
delete process.env.CUELOOP_MODEL;
process.env.XDG_CONFIG_HOME = join(directory, "config");
process.env.XDG_STATE_HOME = join(directory, "state");
const { start } = await import("../examples/board/workspace.js");
const { setup } = await import("./setup.mjs");

await start(setup);
