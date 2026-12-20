import { Effect } from "effect";
import { Cueloop, cueloopLayer } from "@cueloop/sdk";

const program = Effect.gen(function* () {
  const loop = yield* Cueloop;

  const thread = yield* loop.threads.create({
    title: "Authentication",
    model: "gpt-6.3-astra",
  });

  yield* thread.prompt("Draft a sign-in plan titled 'Magic links'.");

  yield* thread.comment("Magic links", "Expire after 15 minutes");

  return yield* thread.prompt("Revise the plan using my feedback.");
});

await Effect.runPromise(program.pipe(Effect.provide(cueloopLayer)));
