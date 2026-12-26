import { connect } from "./transport.js";
import {
  CueloopError,
  type Run,
  type Approval,
  type Access,
  type Grant,
  type ShareOptions,
  type Change,
  type Fields,
  type Connection,
  type Method,
  type Principal,
  type Snapshot,
} from "../protocol.js";
export type * from "../protocol.js";

export async function createCueloop(source: Connection | { invite: string }) {
  const {
    call,
    close,
    credentials,
    registerPreview,
    subscribe: watch,
    endpoint,
  } = await connect(source);

  function get(actorId: string, kind?: string) {
    const read = () => call<Snapshot>("actor.get", { actorId });

    async function invoke(
      method: string,
      input: Fields = {},
      operationId: string = crypto.randomUUID(),
    ) {
      const name = kind ?? (await read()).kind;

      return call<Snapshot>(name + "." + method, { actorId, args: input, operationId });
    }
    const subscribe = (
      receive: (snapshot: Snapshot, change?: Change) => void,
      fail?: Parameters<typeof watch>[2],
    ) => watch(actorId, receive, fail);
    const share = (options: ShareOptions) =>
      call<{ id: string; url: string }>("invitation.create", {
        actorId,
        expiresAt: Date.now() + 86400000,
        ...options,
      });
    const presence = () => call<Principal[]>("presence.list", { actorId });
    const revision = (number: number) =>
      call<Snapshot>("actor.revision", { actorId, revision: number });

    const submit = (text: string, operationId: string = crypto.randomUUID()) =>
      call<Run>("actor.prompt", { actorId, text, operationId });

    return { id: actorId, submit, revision, get: read, call: invoke, share, subscribe, presence };
  }
  async function create(
    kind: string,
    options: {
      id?: string;
      sessionId?: string;
      workspaceId?: string;
      initial?: Fields;
      operationId?: string;
    } = {},
  ) {
    const parameters: Fields = {
      kind,

      workspaceId: options.workspaceId ?? "default",
      initial: options.initial ?? {},
      operationId: options.operationId ?? crypto.randomUUID(),
    };

    if (options.id !== undefined) parameters.actorId = options.id;

    if (options.sessionId !== undefined) parameters.sessionId = options.sessionId;

    const actor = await call<Snapshot>("actor.create", parameters);

    return get(actor.id, kind);
  }
  const api = {
    call,
    list: (actorId?: string) => call<Method[]>("api.list", actorId ? { actorId } : {}),
    describe: (name: string) => call<Method>("api.describe", { name }),
  };
  const server = { info: () => call<{ protocol: number; kinds: string[] }>("server.info") };
  const permissions = {
    current: (actorId: string) => call<string[]>("permission.current", { actorId }),
    grant: (input: Grant) =>
      call("permission.grant", { ...input, operationId: crypto.randomUUID() }),
    revoke: (input: Access) =>
      call("permission.revoke", { ...input, operationId: crypto.randomUUID() }),
    list: (actorId: string) => call<Omit<Grant, "actorId">[]>("permission.list", { actorId }),
  };
  const invitations = {
    revoke: (id: string) => call("invitation.revoke", { id, operationId: crypto.randomUUID() }),
  };
  const principals = {
    issue: (principal: Principal) =>
      call<{ token: string; principal: Principal }>("principal.issue", { principal }),
  };
  const events = {
    list: (actorId: string, after = 0) => call<Change[]>("events.list", { actorId, after }),
  };
  const connection = {
    url: endpoint,
    token: "token" in source ? source.token : (credentials.token ?? ""),
  };
  const list = (workspaceId?: string) =>
    call<{ id: string; kind: string; workspaceId: string }[]>(
      "actor.list",
      workspaceId ? { workspaceId } : {},
    );
  const workspaces = {
    create: (name: string) =>
      call<{ id: string; name: string }>("workspace.create", {
        name,
        operationId: crypto.randomUUID(),
      }),
    list: () => call<{ id: string; name: string }[]>("workspace.list"),
  };
  const documents = { create: (text: string) => create("document", { initial: { text } }), get };
  const artifacts = {
    create: (initial: { title: string; mediaType: string; content: string }) =>
      create("artifact", { initial }),
    get,
  };
  const threads = { create: (title: string) => create("thread", { initial: { title } }), get };
  const operations = { get: (operationId: string) => call("operation.get", { operationId }) };
  const approvals = {
    list: () => call<Approval[]>("approval.list"),
    decide: (id: string, allow: boolean) => call<boolean>("approval.decide", { id, allow }),
  };
  let longPolling = true;
  const runs = {
    list: (actorId: string) => call<Run[]>("run.list", { actorId }),
    activity: (actorId: string) => call<Run[]>("run.list", { actorId, compact: true }),
    get: (actorId: string, id: string) => call<Run>("run.get", { actorId, id }),
    cancel: (actorId: string, id: string) =>
      call<Run>("run.cancel", { actorId, id, operationId: crypto.randomUUID() }),
    async wait(actorId: string, id: string, signal?: AbortSignal) {
      let useWait = longPolling;

      // Older hosts and saturated sockets can still use ordinary status reads.
      /* oxlint-disable no-await-in-loop */
      while (true) {
        signal?.throwIfAborted();
        let run: Run;

        try {
          run = useWait
            ? await call<Run>("run.wait", { actorId, id }, signal)
            : await runs.get(actorId, id);
        } catch (error) {
          if (
            !useWait ||
            !(error instanceof CueloopError) ||
            !["method_not_found", "busy"].includes(error.code)
          )
            throw error;

          if (error.code === "method_not_found") longPolling = false;

          useWait = false;
          continue;
        }

        if (run.status !== "queued" && run.status !== "executing") return run;

        if (!useWait) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      /* oxlint-enable no-await-in-loop */
    },
  };

  function session(actorId: string) {
    const actor = get(actorId, "session");
    const submit = (text: string, operationId: string = crypto.randomUUID()) =>
      call<Run>("session.prompt", { actorId, text, operationId });

    async function prompt(text: string, signal?: AbortSignal) {
      const run = await submit(text);

      return runs.wait(actorId, run.id, signal);
    }

    return { ...actor, submit, prompt, send: (body: string) => actor.call("send", { body }) };
  }
  const sessions = {
    get: session,
    create: async (input: { title: string; workspaceId?: string }) => {
      const created = await create("session", {
        initial: { title: input.title },
        workspaceId: input.workspaceId,
      });

      return session(created.id);
    },
  };

  return {
    server,
    registerPreview,
    sessions,
    runs,
    approvals,
    workspaces,
    documents,
    artifacts,
    threads,
    operations,
    principal: credentials.principal,
    joinedActorId: credentials.actorId,
    connection,
    permissions,
    invitations,
    principals,
    events,
    api,
    actors: { create, get, list },
    close,
    [Symbol.dispose]: close,
  };
}
export type Client = Awaited<ReturnType<typeof createCueloop>>;
