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

export async function start(setup) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    await writeFile(keyPath, randomBytes(32).toString("base64url"), { mode: 0o600, flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }

  const ownerToken = await readFile(keyPath, "utf8");
  const development = await setup?.(directory, ownerToken);
  const model = () => development?.model ?? process.env.CUELOOP_MODEL;
  const html = await readFile(new URL("../../dist/workspace.html", import.meta.url), "utf8");
  const host = await createServer({
    directory,
    hostname: process.env.CUELOOP_HOST,
    publicURL: process.env.CUELOOP_PUBLIC_URL,
    port: Number(process.env.PORT ?? 4173),
    ownerToken,
    setup: development?.handle,
    actors: [board],
    agentConnected: () => Boolean(model()),
    renderPage: () =>
      html.replace(
        'data-agent="offline"',
        (model() ? 'data-agent="connected"' : 'data-agent="offline"') +
          (development ? ' data-dev="true"' : ""),
      ),
    agent: (store, dataDirectory) => {
      let live;
      let selected;

      return (input) => {
        const current = model();

        if (!current) return Promise.reject(new Error("No provider connected."));

        if (current !== selected) {
          live = workspaceAgent(kundi({ model: current })(store, dataDirectory));
          selected = current;
        }

        return live(input);
      };
    },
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
  const stop = () => {
    development?.cancel();
    host.close();
  };

  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  console.log("Workspace ready at " + connection.url);
  development?.open(connection.url);
}

export async function runWorkspace() {
  if (process.argv[3] === "key") {
    console.log(await readFile(keyPath, "utf8"));
  } else {
    await start();
  }
}
