import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../../../toolkit/dist/server/index.js";
import { workspaceAgent } from "../../../toolkit/dist/web/priority.js";

const directory = await mkdtemp(join(tmpdir(), "cueloop-ios-"));

const simulator = process.argv[2] === "--simulator";
let created = false;
const fixture = new URL("../UITests/fixture.json", import.meta.url);

try {
  using host = await createServer({
    directory,
    port: 0,
    execute: workspaceAgent(async ({ snapshot }) =>
      snapshot.kind === "session"
        ? `<html><title>Counter</title><body style="background:blue;display:grid;place-items:center"><button style="font-size:32px;padding:20px" onclick="this.textContent='Count 1'">Count 0</button></body></html>`
        : JSON.stringify({ edits: [{ find: "blue", replace: "red" }] }),
    ),
  });
  const credentials = JSON.stringify({
    address: host.connection.url,
    token: host.connection.token,
  });

  if (simulator) {
    await writeFile(fixture, credentials, { mode: 0o600, flag: "wx" });
    created = true;
  }

  const client = simulator
    ? spawn("xcodebuild", process.argv.slice(3), { stdio: "inherit" })
    : spawn(process.argv[2], [], { stdio: ["pipe", "inherit", "inherit"] });

  if (!simulator) client.stdin.end(credentials);

  const [status] = await once(client, "exit");

  if (status !== 0) throw new Error("Swift client failed");
} finally {
  if (created) await rm(fixture, { force: true });

  await rm(directory, { recursive: true, force: true });
}
