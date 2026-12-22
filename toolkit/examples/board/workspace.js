import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createCueloop } from "@90percent/cueloop";
import { createServer } from "@90percent/cueloop/server";
import { kundi } from "@90percent/cueloop/kundi";
import { workspaceAgent } from "./priority.js";
import { board } from "./actor.js";

const directory = process.env.CUELOOP_HOME ?? join(homedir(), ".cueloop", "workspace");
const keyPath = join(directory, "owner.key");

async function start() {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    await writeFile(keyPath, randomBytes(32).toString("base64url"), { mode: 0o600, flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }

  const host = await createServer({
    directory,
    hostname: process.env.CUELOOP_HOST,
    publicURL: process.env.CUELOOP_PUBLIC_URL,
    port: Number(process.env.PORT ?? 4173),
    ownerToken: await readFile(keyPath, "utf8"),
    actors: [board],
    page: (await readFile(new URL("../../dist/workspace.html", import.meta.url), "utf8")).replace(
      'data-agent="example"',
      process.env.CUELOOP_MODEL ? 'data-agent="kundi"' : 'data-agent="example"',
    ),
    agent: (store, dataDirectory) =>
      workspaceAgent(
        process.env.CUELOOP_MODEL
          ? kundi({ model: process.env.CUELOOP_MODEL })(store, dataDirectory)
          : undefined,
      ),
  });
  const connection = {
    ...host.connection,
    url: host.connection.url.replace("://0.0.0.0:", "://127.0.0.1:"),
  };

  try {
    await writeFile(join(directory, "connection.json"), JSON.stringify(connection), {
      mode: 0o600,
    });
    const client = await createCueloop(connection);

    try {
      if (!(await client.actors.list()).some((actor) => actor.kind === "session"))
        await client.sessions.create({ title: "General" });
    } finally {
      client.close();
    }
  } catch (error) {
    host.close();
    throw error;
  }
  process.once("SIGTERM", host.close);
  process.once("SIGINT", host.close);
  console.log("Workspace ready at " + connection.url);
}

if (process.argv[3] === "key") {
  console.log(await readFile(keyPath, "utf8"));
} else {
  await start();
}
