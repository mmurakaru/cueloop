import { Worker } from "node:worker_threads";
import * as v from "valibot";
import { CueloopError, type Json } from "../protocol.js";
import { json, valueSchema } from "./contracts.js";

const resultSchema = v.pipe(v.string(), v.maxLength(128000), v.parseJson(), valueSchema);
let running = 0;

export async function evaluatePreview(
  source: string,
  input: Json,
  signal: AbortSignal,
): Promise<Json> {
  signal.throwIfAborted();

  if (running >= 4) throw new CueloopError("busy", "Preview capacity reached");

  if (source.length > 16000) throw new CueloopError("size_limit", "Reduce the preview source");

  const worker = new Worker(new URL("./preview-worker.js", import.meta.url), {
    workerData:
      '"use strict"; JSON.stringify((' +
      source +
      ")(JSON.parse(" +
      JSON.stringify(json(input)) +
      ")))",
    env: {},
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 48 },
  });
  const result = Promise.withResolvers<Json>();
  const cancel = () => result.reject(signal.reason);
  const fail = () =>
    result.reject(
      new CueloopError("preview_denied", "Code failed, exceeded a limit or returned invalid data"),
    );
  const timer = setTimeout(fail, 2000);

  running++;
  signal.addEventListener("abort", cancel, { once: true });
  worker.once("error", fail);
  worker.once("exit", fail);
  worker.once("message", (value) => {
    try {
      const parsed = v.safeParse(resultSchema, value);

      if (parsed.success) result.resolve(parsed.output);
      else fail();
    } catch {
      fail();
    }
  });
  try {
    return await result.promise;
  } finally {
    signal.removeEventListener("abort", cancel);
    clearTimeout(timer);
    await worker.terminate();
    running--;
  }
}
