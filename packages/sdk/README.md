# @cueloop/sdk

Use [Promises](../../examples/sdk/promise.ts) or [Effect](../../examples/sdk/effect.ts) to run the same agent review loop.
Both clients use the local Cueloop daemon.

## Create and review a Thread

```ts
import { createCueloop } from "@cueloop/sdk";

using loop = await createCueloop();
const thread = await loop.threads.create({ title: "Authentication" });

await thread.cue("Implement passwordless authentication");
await thread.comment("Magic links", "Expire after 15 minutes");
await thread.cue("Address the review comments");
```

Enable `thread_agent = true` under `[experimental]` in `config.toml` and start the Cueloop CLI daemon before running agent examples.
The examples send real prompts.
Use a model offered by the configured harness or omit `model` to use its default.
The daemon saves the Thread before it selects a model.

- `threads.create({ type: "plan", content })` starts a review with an existing artifact.
- `threads.join(id)` returns a handle to an existing Thread.
- `thread.get()` reads the current snapshot.
- `thread.subscribe(onValue, onError)` observes snapshots until you call the returned stop function or close the connection.
  Effect also releases the subscription when its scope ends.
- `thread.annotate(anchor, body)` adds feedback to an explicit artifact anchor.
- `thread.comment(quote, body)` targets the artifact until you cue an agent on that handle.
  After a cue, it targets the completed agent reply.
  The quote must occur exactly once in a single Markdown block.
- `thread.cue(text)` sends pending agent comments before the prompt and waits up to 30 seconds for completion.
  Use `thread.cue(text, { timeoutMs: 120_000 })` for a longer wait.
  A timeout leaves the agent running.

## Connect as a reviewer

Only owners can create Threads or cue agents.
See [the two-client review example](../../examples/sdk/run.ts) for a local collaborator.

For Promises, pass `{ role: "collaborator", author: "Maya" }` to `createCueloop`.
For Effect, provide `CueloopReviewer.layer({ role: "collaborator", author: "Maya" })` and use `yield* CueloopReviewer`.
Both accept the `agent` role for review access.

Use `cueloopLayer` for the default Effect owner or `Cueloop.layer({ home, autostart: false })` to select a running daemon.
In Effect, use `yield*` for asynchronous operations.
Joining by ID is synchronous in both interfaces.
