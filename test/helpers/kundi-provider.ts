import { appendFileSync } from "node:fs";
import { join } from "node:path";

const home = process.env.CUELOOP_HOME;

if (!home) throw new Error("Missing test home");

async function testProvider(
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
) {
  const request = new Request(input, init);

  if (request.url !== "https://api.x.ai/v1/responses")
    throw new Error("Unexpected provider request");

  appendFileSync(join(home!, "requests.jsonl"), (await request.text()) + "\n");
  const events = [
    { type: "response.output_text.delta", delta: "Magic links" },
    { type: "response.completed", response: { output: [] } },
  ];

  return new Response(events.map((event) => "data: " + JSON.stringify(event) + "\n\n").join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

globalThis.fetch = Object.assign(testProvider, { preconnect: fetch.preconnect });
