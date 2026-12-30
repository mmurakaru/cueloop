import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../../../toolkit/dist/server/index.js";
import { workspaceAgent } from "../../../toolkit/dist/web/priority.js";

const directory = await mkdtemp(join(tmpdir(), "cueloop-ios-"));

try {
  using host = await createServer({
    directory,
    port: 0,
    execute: workspaceAgent(async ({ snapshot }) =>
      snapshot.kind === "session"
        ? "<html><title>Color</title><body style='background:blue'></body></html>"
        : JSON.stringify({ edits: [{ find: "blue", replace: "red" }] }),
    ),
  });
  const client = spawn(process.argv[2], [], { stdio: ["pipe", "inherit", "inherit"] });

  client.stdin.end(JSON.stringify({ address: host.connection.url, token: host.connection.token }));
  const [status] = await once(client, "exit");

  if (status !== 0) throw new Error("Swift client failed");
} finally {
  await rm(directory, { recursive: true, force: true });
}
