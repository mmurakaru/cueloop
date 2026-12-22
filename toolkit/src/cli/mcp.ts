import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { EventsExtension } from "@modelcontextprotocol/server/ext/events";
import { toStandardJsonSchema } from "@valibot/to-json-schema";
import type { Client } from "../client/index.js";
import { CueloopError, type Json } from "../protocol.js";
import * as v from "valibot";
import { CLI_VERSION } from "./version.js";

const actorIdentifier = v.string();
const payload = v.object({
  sequence: v.number(),
  actorId: actorIdentifier,
  revision: v.number(),
  method: v.string(),
  by: v.object({ type: v.string(), id: v.string() }),
});

function changes(client: Client) {
  const events = new EventsExtension();

  events.registerEvent("actor.changed", {
    description: "Committed changes to an authorized actor. Resume from its sequence.",
    inputSchema: toStandardJsonSchema(v.strictObject({ actorId: actorIdentifier })),
    payloadSchema: toStandardJsonSchema(payload),
    delivery: { webhook: false },
    async check(context, { actorId }, cursor) {
      if (cursor === null) {
        const head = await client.api.call<number>("events.head", { actorId });

        return { events: [], cursor: String(head) };
      }

      const after = v.parse(v.pipe(v.number(), v.safeInteger(), v.minValue(0)), Number(cursor));
      const items = await client.events.list(actorId, after);
      const batch = items.slice(0, context.maxEvents ?? 100);

      return {
        events: batch.map((data) => ({ eventId: String(data.sequence), data })),
        cursor: String(batch.at(-1)?.sequence ?? after),
        hasMore: items.length > batch.length || items.length === 100,
        nextPollMs: 1000,
      };
    },
  });

  return events;
}

async function reply(result: Promise<Json>) {
  try {
    return { content: [{ type: "text" as const, text: JSON.stringify(await result) }] };
  } catch (error) {
    const failure =
      error instanceof CueloopError
        ? { code: error.code, message: error.message }
        : { code: "call_failed" };

    return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(failure) }] };
  }
}
function createTools(client: Client) {
  const server = new McpServer(
    { name: "cueloop", version: CLI_VERSION },
    { extensions: [changes(client)] },
  );

  server.registerTool(
    "cueloop_list",
    {
      description: "List methods and schemas available to this principal",
      inputSchema: toStandardJsonSchema(v.strictObject({})),
    },
    () => reply(client.api.list()),
  );
  server.registerTool(
    "cueloop_describe",
    {
      description: "Inspect a method's contract",
      inputSchema: toStandardJsonSchema(v.strictObject({ method: v.string() })),
    },
    ({ method }) => reply(client.api.describe(method)),
  );
  server.registerTool(
    "cueloop_call",
    {
      description: "Invoke a discovered method with its validated parameters",
      inputSchema: toStandardJsonSchema(
        v.strictObject({ method: v.string(), params: v.record(v.string(), v.any()) }),
      ),
    },
    ({ method, params }) => reply(client.api.call(method, params)),
  );

  return server;
}
export async function serveMcp(client: Client) {
  const server = serveStdio(() => createTools(client), {
    onerror: (error) => console.error(String(error)),
  });

  await new Promise<void>((resolve) => process.stdin.once("end", resolve));
  await server.close();
}
