import * as v from "valibot";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Principal, Snapshot, Fields } from "../protocol.js";
import type { Store } from "./store.js";

export interface Execution {
  readonly isolated?: boolean;
  readonly recentPrompts?: string[];
  readonly inspectApps?: () => Promise<Fields[]>;
  readonly snapshot: Snapshot;
  readonly progress: (message: string) => void;
  readonly actorId: string;
  readonly principal: Principal;
  readonly runId: string;
  readonly text: string;
  readonly signal: AbortSignal;
  readonly approve: (input: { command: string; directory: string }) => Promise<boolean>;
}
export type Executor = (
  input: Execution,
) => Promise<string | { output: string; publication: Fields }>;
export function kundi(options: { model?: string } = {}) {
  return (store: Store, directory: string): Executor =>
    createKundiExecutor(store, directory, options.model);
}

function createKundiExecutor(store: Store, directory: string, model?: string): Executor {
  const { database } = store;

  database.exec(
    "CREATE TABLE IF NOT EXISTS kundi_sessions(actor TEXT PRIMARY KEY,session TEXT NOT NULL,provider TEXT NOT NULL)",
  );
  const workingDirectory = join(directory, "work");

  mkdirSync(workingDirectory, { recursive: true, mode: 0o700 });

  return async (input) => {
    const { createAgent } = await import("@90percent/kundi/agent");

    input.signal.throwIfAborted();
    const stored = input.isolated
      ? undefined
      : database
          .query<{ session: string; provider: "openai" | "xai" }, [string]>(
            "SELECT session,provider FROM kundi_sessions WHERE actor=?",
          )
          .get(input.actorId);
    const previous = v.parse(
      v.optional(
        v.strictObject({
          session: v.pipe(v.string(), v.nonEmpty()),
          provider: v.picklist(["openai", "xai"]),
        }),
      ),
      stored,
    );
    using agent = await createAgent({
      cwd: workingDirectory,
      model,
      provider: previous?.provider,
      sessionId: previous?.session,
      onText: input.progress,
      approveShell: input.approve,
    });

    input.signal.throwIfAborted();

    if (!input.isolated)
      database.run("INSERT OR REPLACE INTO kundi_sessions VALUES(?,?,?)", [
        input.actorId,
        agent.sessionId,
        agent.provider,
      ]);

    return await agent.prompt(input.text, { signal: input.signal });
  };
}
