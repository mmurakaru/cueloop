import { Effect } from "effect";
import { Cueloop, cueloopLayer } from "@cueloop/sdk";

const program = Effect.gen(function* () {
  const loop = yield* Cueloop;

  const thread = yield* loop.threads.create({
    title: "Authentication",
    model: "gpt-6.3-astra",
  });

  yield* thread.cue("Implement passwordless authentication");

  yield* thread.comment("Magic links", "Expire after 15 minutes");

  return yield* thread.cue("Address the review comments");
});

await Effect.runPromise(program.pipe(Effect.provide(cueloopLayer)));
