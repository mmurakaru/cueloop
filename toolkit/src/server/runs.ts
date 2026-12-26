import {
  reject,
  type Change,
  type Fields,
  CueloopError,
  type Approval,
  type Principal,
  type Run,
  type Snapshot,
} from "../protocol.js";
import * as v from "valibot";
import {
  principal,
  contract,
  identifier,
  operation,
  target,
  text,
  json,
  type Handler,
} from "./contracts.js";
import { conversation } from "./builtins.js";
import type { Executor } from "./executor.js";
import type { Store } from "./store.js";

const statusSchema = v.picklist([
  "queued",
  "executing",
  "completed",
  "failed",
  "cancelled",
  "recovery-required",
]);
const jobSchema = v.object({
  id: identifier,
  actor: identifier,
  caller: v.pipe(v.string(), v.parseJson(), principal),
  prompt: text,
  status: statusSchema,
  output: v.nullable(v.string()),
});

type Job = v.InferOutput<typeof jobSchema>;
type Progress = { output: string; generatingApp: boolean };
type Pending = { request: Approval; resolve: (allow: boolean) => void };
const runSchema = v.object({
  id: identifier,
  actorId: identifier,
  requester: principal,
  prompt: text,
  status: statusSchema,
  output: v.optional(v.string()),
  generatingApp: v.optional(v.boolean()),
});
const example = { actorId: "launch", operationId: "job-1" };
const request = v.object({
  id: identifier,
  runId: identifier,
  command: v.string(),
  directory: v.string(),
});

function view(job: Job, progress?: Progress, compact = false): Run {
  const result = {
    requester: job.caller,
    prompt: job.prompt,
    id: job.id,
    actorId: job.actor,
    status: job.status,
  };

  if (job.status === "executing" && progress?.output) {
    if (compact && progress.generatingApp) return { ...result, generatingApp: true };

    if (compact && progress.output.length < 14 && /^\s*[<`]/.test(progress.output)) return result;

    return { ...result, output: progress.output.slice(-4096) };
  }

  return job.output === null ? result : { ...result, output: job.output };
}

export function createRuns(
  store: Store,
  execute: Executor,
  allowed: (caller: Principal, actorId: string) => boolean,
  publish: (actor: Snapshot, method: string, caller: Principal) => void,
  notify: (change: Change) => void,
  activate: (actor: Snapshot, publication: Fields, operationId: string) => Change | undefined,
) {
  const { database } = store;
  const active = new Map<string, AbortController>();
  const executing = new Set<string>();
  const streaming = new Map<string, Progress>();
  const approvals = new Map<string, Pending>();
  const settled = new Set<(id: string) => void>();
  let closed = false;

  database.exec(`
 CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,actor TEXT REFERENCES actors(id),caller TEXT,prompt TEXT,status TEXT,output TEXT);
 CREATE TABLE IF NOT EXISTS previews(run TEXT PRIMARY KEY REFERENCES runs(id),actor TEXT REFERENCES actors(id),revision INTEGER,data TEXT);
 CREATE INDEX IF NOT EXISTS run_activity ON runs(actor,(status='executing'));
 CREATE INDEX IF NOT EXISTS run_status ON runs(status,actor);
 UPDATE runs SET status='recovery-required' WHERE status='executing';
 `);
  function find(id: string, actorId: string) {
    const row = database
      .query<v.InferInput<typeof jobSchema>, [string, string]>(
        "SELECT * FROM runs WHERE id=? AND actor=?",
      )
      .get(id, actorId);

    if (!row) reject("not_found", "Run unavailable");

    return v.parse(jobSchema, row);
  }
  function finish(job: Job, status: Run["status"], output: string | null = null) {
    database.run(
      "UPDATE runs SET status=?,output=? WHERE id=? AND status IN ('queued','executing')",
      [status, output, job.id],
    );
    for (const wake of settled) wake(job.id);
  }
  function clear(id: string) {
    active.get(id)?.abort();
    for (const [key, pending] of approvals)
      if (pending.request.runId === id) {
        pending.resolve(false);
        approvals.delete(key);
      }
  }
  function approve(runId: string, input: { command: string; directory: string }) {
    const controller = active.get(runId);

    if (!controller || controller.signal.aborted) return Promise.resolve(false);

    const id = crypto.randomUUID();
    const decision = Promise.withResolvers<boolean>();

    approvals.set(id, {
      request: { id, runId, command: input.command, directory: input.directory },
      resolve: decision.resolve,
    });

    return decision.promise;
  }
  const complete = database.transaction(
    (job: Job, caller: Principal, result: Awaited<ReturnType<Executor>>, baseRevision: number) => {
      if (find(job.id, job.actor).status !== "executing") return;

      if (!allowed(caller, job.actor)) return finish(job, "cancelled");

      const actor = store.read(job.actor);
      const output = v.parse(text, result instanceof Object ? result.output : result);

      if (actor.kind !== "session") {
        if (result instanceof Object)
          database.run("INSERT INTO previews VALUES(?,?,?,?)", [
            job.id,
            job.actor,
            baseRevision,
            json(result.publication),
          ]);

        const event =
          result instanceof Object && actor.revision === baseRevision
            ? activate(actor, result.publication, job.id)
            : undefined;

        finish(job, "completed", output);

        return event;
      }

      const state = v.parse(conversation, actor.state);
      const by: Principal = { type: "agent", id: "runtime" };

      state.messages.push({ id: job.id, author: by, body: v.parse(text, output), replyTo: null });
      const updated = { ...actor, state, revision: actor.revision + 1 };

      finish(job, "completed", output);

      return store.save(updated, "run.completed", by);
    },
  );

  function recentPrompts(actorId: string) {
    const rows = database
      .query<{ prompt: string }, [string]>(
        "SELECT prompt FROM runs WHERE actor=? AND status='completed' ORDER BY rowid DESC LIMIT 3",
      )
      .all(actorId);

    return v
      .parse(v.array(v.object({ prompt: text })), rows)
      .toReversed()
      .map((row) => row.prompt.slice(0, 500));
  }
  async function dispatch(job: Job, caller: Principal, controller: AbortController) {
    try {
      const snapshot = store.read(job.actor);
      const baseRevision = snapshot.revision;
      let checkpoint = 0;
      const progress = { output: "", generatingApp: false };

      streaming.set(job.id, progress);
      const output = await execute({
        snapshot,
        recentPrompts: snapshot.kind === "artifact" ? recentPrompts(job.actor) : undefined,
        progress(message) {
          if (closed || controller.signal.aborted) return;

          // Keep the app marker even after the opening tag leaves the live tail.
          progress.generatingApp ||= /<!doctype\s+html|<html\b|```html/i.test(
            progress.output.slice(-32) + message,
          );
          progress.output += message;

          if (progress.output.length > 8192) progress.output = progress.output.slice(-4096);

          // Reads see the live tail immediately. Checkpoint at most twice a second
          // for restart recovery. A terminal transition always persists the full result.
          const now = performance.now();

          if (now < checkpoint) return;

          checkpoint = now + 500;
          database.run("UPDATE runs SET output=? WHERE id=? AND status='executing'", [
            progress.output.slice(-4096),
            job.id,
          ]);
        },
        actorId: job.actor,
        principal: caller,
        runId: job.id,
        text: job.prompt,
        signal: controller.signal,
        approve: (input) => approve(job.id, input),
      });

      if (closed || controller.signal.aborted) return;

      const event = complete(job, caller, output, baseRevision);

      if (event) notify(event);
    } catch (error) {
      if (!closed && !controller.signal.aborted)
        finish(
          job,
          "failed",
          error instanceof CueloopError
            ? error.message
            : "Execution failed. Check host configuration.",
        );
    } finally {
      clear(job.id);
      streaming.delete(job.id);
      active.delete(job.id);
      executing.delete(job.actor);

      if (!closed) queueMicrotask(pump);
    }
  }
  function pump() {
    if (closed) return;

    for (const id of active.keys())
      if (database.query("SELECT id FROM runs WHERE id=? AND status='cancelled'").get(id))
        clear(id);
    const jobs = database
      .query<{ rowid: number }, []>(
        "SELECT rowid,* FROM runs WHERE status IN ('queued','executing') ORDER BY rowid",
      )
      .all();
    const busy = new Set(executing);

    for (const row of jobs) {
      const parsed = v.safeParse(jobSchema, row);

      if (!parsed.success) {
        database.run("UPDATE runs SET status='failed' WHERE rowid=?", [row.rowid]);
        continue;
      }

      const job = parsed.output;
      const caller = job.caller;

      if (!allowed(caller, job.actor)) {
        finish(job, "cancelled");
        clear(job.id);
        continue;
      }

      if (busy.has(job.actor)) continue;

      busy.add(job.actor);

      if (job.status === "executing") continue;

      const controller = new AbortController();

      active.set(job.id, controller);
      executing.add(job.actor);
      database.run("UPDATE runs SET status='executing' WHERE id=?", [job.id]);
      void dispatch(job, caller, controller);
    }
  }
  function register(add: (handler: Handler) => void) {
    add(
      contract(
        "run.list",
        "Inspect recent runs and live progress",
        "read",
        v.strictObject({ ...target, compact: v.optional(v.boolean()) }),
        v.array(runSchema),
        { actorId: "launch" },
        (_, input) => {
          const rows = database
            .query<v.InferInput<typeof jobSchema>, [number, string]>(
              `SELECT id,actor,caller,prompt,status,
               CASE WHEN ? AND (status='recovery-required' OR (status='completed' AND octet_length(output)>1024))
                    THEN NULL ELSE output END AS output
               FROM runs WHERE actor=? ORDER BY (status='executing') DESC, rowid DESC LIMIT 10`,
            )
            .all(Number(input.compact === true), input.actorId);

          return v
            .parse(v.array(jobSchema), rows)
            .map((job) => view(job, streaming.get(job.id), input.compact));
        },
      ),
    );
    add(
      contract(
        "actor.prompt",
        "Run a prompt against a shared actor",
        "prompt",
        v.strictObject({ ...target, ...operation, text }),
        runSchema,
        { ...example, text: "Group by priority" },
        (caller, input) => {
          const actor = store.read(input.actorId);

          if (actor.kind === "session")
            reject("wrong_kind", "Use session.prompt for conversations");

          const id = crypto.randomUUID();

          database.run("INSERT INTO runs VALUES(?,?,?,?,'queued',NULL)", [
            id,
            input.actorId,
            JSON.stringify(caller),
            input.text,
          ]);

          return view(find(id, input.actorId));
        },
        true,
      ),
    );
    add(
      contract(
        "session.prompt",
        "Queue a prompt and return its stable run ID",
        "prompt",
        v.strictObject({ ...target, ...operation, text }),
        runSchema,
        { ...example, text: "Summarize this session" },
        (caller, input) => {
          const actor = store.read(input.actorId);

          if (actor.kind !== "session") reject("wrong_kind", "Expected a session");

          const state = v.parse(conversation, actor.state);

          state.messages.push({
            id: crypto.randomUUID(),
            author: caller,
            body: input.text,
            replyTo: null,
          });
          publish({ ...actor, state, revision: actor.revision + 1 }, "session.prompt", caller);
          const id = crypto.randomUUID();

          database.run("INSERT INTO runs VALUES(?,?,?,?,'queued',NULL)", [
            id,
            input.actorId,
            JSON.stringify(caller),
            input.text,
          ]);

          return view(find(id, input.actorId));
        },
        true,
      ),
    );
    add(
      contract(
        "run.get",
        "Read execution status",
        "read",
        v.strictObject({ ...target, id: identifier }),
        runSchema,
        { actorId: "launch", id: "run-1" },
        (_, input) => view(find(input.id, input.actorId), streaming.get(input.id)),
      ),
    );
    add(
      contract(
        "run.cancel",
        "Cancel a run",
        "cancel",
        v.strictObject({ ...target, ...operation, id: identifier }),
        runSchema,
        { ...example, id: "run-1" },
        (_, input) => {
          const job = find(input.id, input.actorId);

          finish(job, "cancelled");

          return view(find(input.id, input.actorId));
        },
        true,
      ),
    );
    add(
      contract(
        "approval.list",
        "List pending shell decisions",
        "owner",
        v.strictObject({}),
        v.array(request),
        {},
        () => [...approvals.values()].map((item) => item.request),
      ),
    );
    add(
      contract(
        "approval.decide",
        "Decide one pending tool request",
        "owner",
        v.strictObject({ id: identifier, allow: v.boolean() }),
        v.boolean(),
        { id: "request-1", allow: false },
        (_, input) => {
          const pending = approvals.get(input.id);

          if (!pending) reject("not_found", "Approval no longer pending");

          approvals.delete(input.id);
          pending.resolve(input.allow);

          return true;
        },
        "one-shot",
      ),
    );
  }
  function close() {
    closed = true;
    for (const id of active.keys()) clear(id);
  }

  return { register, pump, close, settled };
}
