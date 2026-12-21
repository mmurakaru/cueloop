# @cueloop/sdk

Use [Promises](../../examples/sdk/promise.ts) or [Effect](../../examples/sdk/effect.ts) to run the same agent review loop.
Both clients use the local Cueloop daemon.

## Create and review a Thread

```ts
import { createCueloop } from "@cueloop/sdk";

using loop = await createCueloop();
const thread = await loop.threads.create({ title: "Authentication" });

await thread.prompt("Draft a sign-in plan titled 'Magic links'.");
await thread.comment("Magic links", "Expire after 15 minutes");
await thread.prompt("Revise the plan using my feedback.");
```

Enable `thread_agent = true` under `[experimental]` in `config.toml` and start the Cueloop CLI daemon before running agent examples.
Kundi runs new Threads by default.
Sign in with Kundi and select a model from its configured provider.
Kundi keeps its own session history after you delete a Cueloop Thread.
The examples send real prompts.
Use a model offered by the configured harness or omit `model` to use its default.
The daemon saves the Thread before it selects a model.

- `threads.create({ type: "plan", content })` starts a review with an existing artifact.
- `threads.join(id)` returns a handle to an existing Thread.
- `thread.get()` reads the current snapshot.
- `thread.subscribe(onValue, onError)` observes snapshots until you call the returned stop function or close the connection.
  Effect also releases the subscription when its scope ends.
- `thread.annotate(anchor, body)` adds feedback to an explicit artifact anchor.
- `thread.comment(quote, body)` targets the artifact until you prompt an agent on that handle.
  After a prompt, it saves feedback on the completed agent reply.
  The next prompt sends that feedback to the agent.
  The quote must occur exactly once in a single Markdown block.
- `thread.prompt(text)` sends pending agent comments before the prompt and waits up to 30 seconds for completion.
  Use `thread.prompt(text, { timeoutMs: 120_000 })` for a longer wait.
  A timeout leaves the agent running.
  When the reply is ready, use the same Thread handle to comment without sending the prompt again.

## Connect as a reviewer

Only owners can create Threads or prompt agents.
See [the two-client review example](../../examples/sdk/run.ts) for a local collaborator.

For Promises, pass `{ role: "collaborator", author: "Maya" }` to `createCueloop`.
For Effect, provide `CueloopReviewer.layer({ role: "collaborator", author: "Maya" })` and use `yield* CueloopReviewer`.
Both accept the `agent` role for review access.

Use `cueloopLayer` for the default Effect owner or `Cueloop.layer({ home, autostart: false })` to select a running daemon.
In Effect, use `yield*` for asynchronous operations.
Joining by ID is synchronous in both interfaces.

## Sync a Thread

The owner can transfer a local Thread to a [configured sync workspace](../daemon/SDK.md#workspace-authority).
Enable `sync = true` under `[experimental]` and set the authentication token in the daemon environment.

```ts
await thread.sync({
  authorityURL,
  cacheURL,
  workspaceIdentifier,
  actorIdentifier,
  authenticationTokenEnvironment: "CUELOOP_SYNC_TOKEN",
});
```

With Effect, use `yield* thread.sync(connection)`.
The workspace controls writes after import.
The daemon keeps a local copy for reads and subscriptions.
Disabling sync leaves this copy read-only.
Joining a Thread by ID still requires a local daemon that knows the Thread.
