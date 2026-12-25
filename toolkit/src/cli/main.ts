#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { text } from "node:stream/consumers";
import { join } from "node:path";
import { homedir } from "node:os";
import { writeFileSync, rmSync } from "node:fs";
import { parseArgs } from "node:util";
import * as v from "valibot";
import { createCueloop, type Client } from "../client/index.js";
import { CueloopError } from "../protocol.js";
import { CLI_VERSION } from "./version.js";

const directory = process.env.CUELOOP_HOME ?? join(homedir(), ".cueloop", "workspace");
const credentials = join(directory, "connection.json");
const { positionals, values } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  options: {
    port: { type: "string", default: "4000" },
    host: { type: "string", default: "127.0.0.1" },
    "public-url": { type: "string" },
    json: { type: "boolean" },
    version: { type: "boolean", short: "v" },
    help: { type: "boolean", short: "h" },
  },
});

async function serve() {
  const { createServer } = await import("../server/index.js");
  using server = await createServer({
    directory,
    port: Number(values.port),
    hostname: values.host,
    publicURL: values["public-url"],
  });

  writeFileSync(credentials, JSON.stringify(server.connection), { mode: 0o600 });
  console.log("Cueloop listening on " + server.connection.url);
  try {
    await new Promise<void>((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    });
  } finally {
    rmSync(credentials, { force: true });
  }
}

async function connect() {
  const { CUELOOP_URL: url, CUELOOP_TOKEN: token } = process.env;

  if (url || token) {
    if (!url || !token) throw new Error("Set both CUELOOP_URL and CUELOOP_TOKEN");

    return createCueloop({ url, token });
  }

  if (positionals[0] === "mcp")
    throw new Error("Set CUELOOP_URL and CUELOOP_TOKEN for this MCP principal");

  const file = await readFile(credentials, "utf8").catch(() => {
    throw new Error("Start cueloop serve first");
  });

  return createCueloop(v.parse(v.object({ url: v.string(), token: v.string() }), JSON.parse(file)));
}
async function invoke(client: Client) {
  const [, action, method, raw = "{}"] = positionals;

  if (action === "list") {
    const list = await client.api.list();

    if (!values.json) return list.map((item) => item.name + "  " + item.description).join("\n");

    return list;
  }

  if (method && action === "describe") return client.api.describe(method);

  if (method && action === "call")
    return client.api.call(method, JSON.parse(raw === "-" ? await text(process.stdin) : raw));

  throw new Error("Expected api list, describe <method> or call <method> [JSON|-]");
}
async function main() {
  if (values.version) return console.log(CLI_VERSION);

  const [command] = positionals;

  if (values.help || !command)
    return console.log(
      "cueloop workspace [key]\ncueloop serve [--host HOST] [--port PORT] [--public-url URL]\ncueloop api list | describe METHOD | call METHOD [JSON|-] [--json]\ncueloop app inspect ACTOR_ID\ncueloop mcp",
    );

  if (command === "serve") return serve();

  using client = await connect();

  if (command === "mcp") return await (await import("./mcp.js")).serveMcp(client);

  if (command === "app" && positionals[1] === "inspect" && positionals[2])
    return console.log(
      JSON.stringify(await client.api.call("app.inspect", { actorId: positionals[2] })),
    );

  if (command !== "api") throw new Error("Unknown command");

  const result = await invoke(client);

  if (positionals[1] === "list" && !values.json) console.log(result);
  else console.log(JSON.stringify(result, null, process.stdout.isTTY ? 2 : 0));
}
try {
  await main();
} catch (error) {
  console.error(
    JSON.stringify({
      code: error instanceof CueloopError ? error.code : "command_failed",
      message: error instanceof Error ? error.message : "Invalid request",
    }),
  );
  process.exitCode = 1;
}
