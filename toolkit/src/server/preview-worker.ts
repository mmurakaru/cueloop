import * as v from "valibot";
import { parentPort, workerData } from "node:worker_threads";
import { getQuickJS, shouldInterruptAfterDeadline } from "quickjs-emscripten";

const program = v.parse(v.pipe(v.string(), v.maxLength(3_020_000)), workerData);
const engine = await getQuickJS();
const runtime = engine.newRuntime();

runtime.setMemoryLimit(12 * 1024 * 1024);
runtime.setMaxStackSize(256 * 1024);
runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 250));
const context = runtime.newContext();

try {
  const result = context.evalCode(program);

  if (result.error) {
    result.error.dispose();
    parentPort?.postMessage(null, []);
  } else {
    const value = result.value;

    try {
      parentPort?.postMessage(
        context.typeof(value) === "string" ? context.getString(value) : null,
        [],
      );
    } finally {
      value.dispose();
    }
  }
} finally {
  context.dispose();
  runtime.dispose();
}
