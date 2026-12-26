import { isDeepStrictEqual } from "node:util";
import { createAccess } from "./access.js";
import { kundi, type Executor } from "./executor.js";
import { createRuns } from "./runs.js";
import * as v from "valibot";
import {
  protocolVersion,
  reject,
  type Change,
  type Fields,
  type Principal,
  type Snapshot,
} from "../protocol.js";
import {
  methodSchema,
  contract,
  identifier,
  principal,
  operation,
  snapshot,
  target,
  title,
  write,
  natural,
  fields,
  asFields,
  decode,
  type Definition,
  type Handler,
} from "./contracts.js";
import type { Inspection } from "./inspection.js";
import { openStore } from "./store.js";

import { builtins, conversation } from "./builtins.js";
import { catalog } from "./catalog.js";
export function createEngine(
  directory: string,
  custom: Definition[],
  origin: () => string,
  present: (id: string) => Principal[],
  inspection: Inspection,
  execute?: Executor,
  agent = kundi(),
) {
  const store = openStore(directory);
  const { database } = store;
  const access = createAccess(store, origin);
  const definitions = new Map<string, Definition>();
  const handlers = new Map<string, Handler>();
  const pending: Change[] = [];
  const listeners = new Set<(change: Change) => void>();

  function register(handler: Handler) {
    if (handlers.has(handler.info.name)) throw new Error("Duplicate method " + handler.info.name);

    handlers.set(handler.info.name, handler);
  }
  function save(actor: Snapshot, method: string, caller: Principal) {
    pending.push(store.save(actor, method, caller));

    return actor;
  }
  function definitionOf(name: string) {
    const definition = definitions.get(name);

    if (!definition) reject("unknown_kind", "Register this actor type first");

    return definition;
  }
  const conditional = new Map<string, { kind: string; available: (state: Fields) => boolean }>();

  function checkMethod(
    actor: Snapshot,
    definition: Definition,
    method: Definition["methods"][string],
    input: Fields,
  ) {
    if (actor.kind !== definition.name || actor.version !== definition.version)
      reject("wrong_kind", "Actor type or version mismatch");

    if (method.available && !method.available(actor.state))
      reject("method_not_found", "Method unavailable");

    if (!method.requiresPreview) return;

    const runId = decode(identifier, input.runId ?? null);
    const row = database
      .query<{ data: string }, [string, string, number]>(
        "SELECT data FROM previews WHERE run=? AND actor=? AND revision=?",
      )
      .get(runId, actor.id, actor.revision);

    if (!row || !isDeepStrictEqual(decode(method.args, JSON.parse(row.data)), input))
      reject("conflict", "Create a fresh preview for this revision");
  }

  function define(definition: Definition) {
    v.parse(identifier, definition.name);

    if (definitions.has(definition.name)) throw new Error("Duplicate actor " + definition.name);

    definitions.set(definition.name, definition);
    for (const [key, method] of Object.entries(definition.methods)) {
      if (method.permission === "public")
        throw new Error("Actor writes require an explicit permission");

      const name = definition.name + "." + key;

      if (method.available)
        conditional.set(name, { kind: definition.name, available: method.available });

      register(
        contract(
          name,
          method.description,
          method.permission,
          v.strictObject({ ...write, args: method.args }),
          snapshot,
          { actorId: "launch", operationId: "op-1", args: method.example },
          (caller, input) => {
            const actor = store.read(input.actorId);

            checkMethod(actor, definition, method, asFields(input.args));

            if (input.expectedRevision !== undefined && input.expectedRevision !== actor.revision)
              reject("conflict", "Refresh the actor before editing");

            const state = method.apply(actor.state, asFields(input.args), {
              principal: caller,
              revision: actor.revision,
              actorId: actor.id,
              operationId: input.operationId,
            });

            return save({ ...actor, state, revision: actor.revision + 1 }, name, caller);
          },
          true,
          definition.version,
        ),
      );
    }
  }
  function visible(caller: Principal, actorId?: string) {
    return [...handlers.values()]
      .map((item) => item.info)
      .filter((method) => {
        if (!access.discover(caller, method)) return false;

        const condition = conditional.get(method.name);

        if (!condition) return true;

        const actors = database
          .query<{ id: string }, [string]>("SELECT id FROM actors WHERE kind=?")
          .all(condition.kind);

        return actors.some(
          ({ id }) =>
            (!actorId || id === actorId) &&
            access.allows(caller, id, method.permission) &&
            condition.available(store.read(id).state),
        );
      });
  }
  register(
    contract(
      "server.info",
      "Inspect protocol and registered types",
      "public",
      v.strictObject({}),
      v.object({ protocol: v.number(), kinds: v.array(v.string()) }),
      {},
      () => ({ protocol: protocolVersion, kinds: [...definitions.keys()] }),
    ),
  );
  register(
    contract(
      "api.list",
      "List available contracts",
      "public",
      v.strictObject({ actorId: v.optional(identifier) }),
      v.array(methodSchema),
      {},
      (caller, input) => visible(caller, input.actorId),
    ),
  );
  register(
    contract(
      "api.describe",
      "Read a method contract",
      "public",
      v.strictObject({ name: title }),
      methodSchema,
      { name: "actor.get" },
      (caller, { name }) =>
        visible(caller).find((item) => item.name === name) ??
        reject("method_not_found", "Method unavailable"),
    ),
  );
  register(
    contract(
      "actor.create",
      "Create a persistent actor",
      "owner",
      v.strictObject({
        ...operation,
        actorId: v.optional(identifier),
        sessionId: v.optional(identifier),
        kind: identifier,
        workspaceId: v.optional(identifier, "default"),
        initial: v.optional(fields),
      }),
      snapshot,
      { actorId: "launch", kind: "counter", operationId: "create-1" },
      (caller, input) => {
        const definition = definitionOf(input.kind);
        const actorId = input.actorId ?? crypto.randomUUID();

        if (database.query("SELECT id FROM actors WHERE id=?").get(actorId))
          reject("conflict", "Actor already exists");

        if (!database.query("SELECT id FROM workspaces WHERE id=?").get(input.workspaceId))
          reject("not_found", "Workspace not found");

        const state = asFields(decode(definition.state, definition.initial(input.initial ?? {})));

        if (input.sessionId) {
          const session = store.read(input.sessionId);

          if (
            session.kind !== "session" ||
            session.workspaceId !== input.workspaceId ||
            input.kind === "session"
          )
            reject("invalid_params", "Choose a session in this workspace");

          const chat = v.parse(conversation, session.state);

          chat.messages.push({
            id: crypto.randomUUID(),
            author: caller,
            body: "Created a " + input.kind,
            attachmentId: actorId,
            replyTo: null,
          });
          save(
            { ...session, state: chat, revision: session.revision + 1 },
            "session.attach",
            caller,
          );
        }

        return save(
          {
            id: actorId,
            kind: input.kind,
            workspaceId: input.workspaceId,
            state,
            version: definition.version,
            revision: 1,
          },
          "actor.create",
          caller,
        );
      },
      true,
    ),
  );
  register(
    contract(
      "actor.get",
      "Read an actor snapshot",
      "read",
      v.strictObject(target),
      snapshot,
      { actorId: "launch" },
      (caller, input) => store.read(input.actorId),
    ),
  );
  function notify(change: Change) {
    for (const listener of listeners) listener(change);
  }
  const run = execute ?? agent(store, directory);
  const runs = createRuns(
    store,
    (input) => run({ ...input, inspectApps: () => inspection.context(input, store.read) }),
    (caller, id) => access.allows(caller, id, "prompt"),
    save,
    notify,
    (actor, publication, operationId) => {
      const runtime = { type: "agent", id: "runtime" } as const;
      const method = definitionOf(actor.kind).methods.publish;

      if (
        !method ||
        method.permission !== "publish" ||
        !access.allows(runtime, actor.id, "publish." + actor.revision)
      )
        return;

      const input = decode(method.args, publication);

      checkMethod(actor, definitionOf(actor.kind), method, input);
      const state = method.apply(actor.state, input, {
        principal: runtime,
        actorId: actor.id,
        operationId,
        revision: actor.revision,
      });

      return store.save(
        { ...actor, state, revision: actor.revision + 1 },
        actor.kind + ".publish",
        runtime,
      );
    },
  );

  runs.register(register);
  access.register(register);
  catalog(store, register, access.allows);
  register(
    contract(
      "presence.list",
      "List principals watching this actor",
      "read",
      v.strictObject(target),
      v.array(principal),
      { actorId: "launch" },
      (_, input) => present(input.actorId),
    ),
  );
  register(
    contract(
      "events.head",
      "Get the latest committed change sequence",
      "read",
      v.strictObject(target),
      natural,
      { actorId: "launch" },
      (_, input) =>
        database
          .query<{ sequence: number }, [string]>(
            "SELECT coalesce(max(sequence),0) as sequence FROM changes WHERE actor=?",
          )
          .get(input.actorId)!.sequence,
    ),
  );
  register(
    contract(
      "events.list",
      "Read committed changes after a sequence",
      "read",
      v.strictObject({ ...target, after: v.optional(natural, 0) }),
      v.array(
        v.object({
          sequence: natural,
          method: title,
          actorId: identifier,
          revision: natural,
          by: principal,
        }),
      ),
      { actorId: "launch", after: 0 },
      (_, input) => store.changes(input.actorId, input.after),
    ),
  );
  for (const definition of [...builtins.map((actor) => actor.definition), ...custom])
    define(definition);
  const dispatch = database.transaction((caller: Principal, name: string, parameters: Fields) => {
    const handler = handlers.get(name);

    if (!handler) reject("method_not_found", "Unknown method");

    access.authorize(caller, handler.info, parameters);
    const invoke = () => handler.invoke(caller, parameters);

    return handler.receipt
      ? store.once(caller, name, handler.info.permission, parameters, invoke)
      : invoke();
  });

  function call(caller: Principal, name: string, parameters: Fields) {
    try {
      const result = dispatch(caller, name, parameters);

      for (const change of pending.splice(0)) notify(change);

      if (
        name === "actor.prompt" ||
        name === "session.prompt" ||
        name === "run.cancel" ||
        name.startsWith("permission.")
      )
        runs.pump();

      return result;
    } finally {
      pending.length = 0;
    }
  }

  return {
    call,
    inspect: (id: string) => inspection.inspect(store.read(id), store.read),
    listeners,
    access,
    pump: runs.pump,
    settled: runs.settled,
    close() {
      runs.close();
      database.close();
    },
  };
}
export type Engine = ReturnType<typeof createEngine>;
