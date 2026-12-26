import * as v from "valibot";
import {
  CueloopError,
  type Fields,
  type Json,
  type Snapshot,
  type Connection,
  type Change,
} from "../protocol.js";
const valueSchema: v.GenericSchema<Json> = v.lazy(() =>
  v.union([
    v.string(),
    v.number(),
    v.boolean(),
    v.null(),
    v.array(valueSchema),
    v.record(v.string(), valueSchema),
  ]),
);
const principal = v.strictObject({
  id: v.string(),
  type: v.picklist(["human", "agent", "service"]),
});
const identity = v.strictObject({
  principal,
  token: v.optional(v.string()),
  actorId: v.optional(v.string()),
});
const snapshot = v.strictObject({
  id: v.string(),
  workspaceId: v.string(),
  kind: v.string(),
  revision: v.number(),
  version: v.number(),
  state: v.record(v.string(), valueSchema),
});
const change = v.strictObject({
  actorId: v.string(),
  method: v.string(),
  revision: v.number(),
  sequence: v.number(),
  by: principal,
});
const frame = v.union([
  v.strictObject({
    event: v.literal("inspect"),
    actorId: v.string(),
    revision: v.number(),
    requestId: v.string(),
  }),
  v.strictObject({ id: v.string(), result: valueSchema }),
  v.strictObject({
    id: v.string(),
    error: v.strictObject({ code: v.string(), message: v.string() }),
  }),
  v.strictObject({ event: v.literal("revoked"), actorId: v.string() }),
  v.strictObject({ event: v.literal("changed"), actorId: v.string(), snapshot, change }),
]);

type Watcher = {
  receive: (snapshot: Snapshot, change?: Change) => void;
  fail: (error: CueloopError) => void;
};
export async function connect(options: Connection | { invite: string }) {
  const invite = "invite" in options ? new URL(options.invite) : undefined;
  const endpoint = "url" in options ? options.url : new URL(options.invite).origin;
  const url = new URL("/socket", endpoint);

  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url);

  const previews = new Map<string, { revision: number; capture: () => Promise<Fields> }>();
  const subscriptions = new Map<string, Set<Watcher>>();
  const pending = new Map<string, ReturnType<typeof Promise.withResolvers<Json>>>();
  const ready = Promise.withResolvers<void>();

  socket.addEventListener("open", () => ready.resolve());
  socket.addEventListener("error", () =>
    ready.reject(new CueloopError("connection_failed", "Cannot connect to Cueloop")),
  );
  socket.addEventListener("close", () => {
    const error = new CueloopError(
      "disconnected",
      "Connection closed. Check receipts before retrying.",
    );

    ready.reject(error);
    for (const request of pending.values()) request.reject(error);
    pending.clear();
    for (const watchers of subscriptions.values())
      for (const watcher of watchers) watcher.fail(error);
    subscriptions.clear();
  });
  socket.addEventListener("message", (event) => {
    let response: v.InferOutput<typeof frame>;

    try {
      response = v.parse(frame, JSON.parse(String(event.data)));
    } catch {
      socket.close(4000, "Invalid response");

      return;
    }

    if ("event" in response) {
      if (response.event === "inspect") {
        const { actorId, revision, requestId } = response;
        const preview = previews.get(actorId);
        const capture =
          preview?.revision === revision
            ? preview.capture().catch(() => null)
            : Promise.resolve(null);

        void capture.then((view) => call("app.result", { requestId, view })).catch(() => {});

        return;
      }

      const watchers = subscriptions.get(response.actorId);

      if (!watchers) return;

      if (response.event === "revoked") {
        subscriptions.delete(response.actorId);
        for (const watcher of watchers)
          watcher.fail(new CueloopError("forbidden", "Access revoked"));
      } else for (const watcher of watchers) watcher.receive(response.snapshot, response.change);

      return;
    }

    const request = pending.get(response.id);

    if (!request) return;

    pending.delete(response.id);

    if ("error" in response)
      request.reject(new CueloopError(response.error.code, response.error.message));
    else request.resolve(response.result);
  });
  async function call<T extends Json = Json>(
    method: string,
    parameters: Fields = {},
    signal?: AbortSignal,
  ): Promise<T> {
    signal?.throwIfAborted();

    if (socket.readyState !== WebSocket.OPEN)
      throw new CueloopError("disconnected", "Connection closed");

    const id = crypto.randomUUID();
    const request = Promise.withResolvers<Json>();
    const message = JSON.stringify({ id, method, params: parameters });

    const abort = () => request.reject(signal?.reason);

    signal?.addEventListener("abort", abort, { once: true });
    pending.set(id, request);
    try {
      socket.send(message);

      // SAFETY: The server validates each response against the registered output schema.
      return (await request.promise) as T;
    } finally {
      signal?.removeEventListener("abort", abort);
      pending.delete(id);
    }
  }
  const close = () => socket.close();

  await ready.promise;
  const credentials = await call(
    "connect",
    "token" in options ? { token: options.token } : { invite: invite?.hash.slice(1) ?? "" },
  )
    .then((value) => v.parse(identity, value))
    .catch((error) => {
      close();
      throw error;
    });

  async function subscribe(
    actorId: string,
    receive: Watcher["receive"],
    fail: Watcher["fail"] = () => {},
  ) {
    const watcher = { receive, fail };
    const watchers = subscriptions.get(actorId) ?? new Set<Watcher>();

    watchers.add(watcher);
    subscriptions.set(actorId, watchers);
    function stop() {
      watchers.delete(watcher);

      if (!watchers.size && subscriptions.get(actorId) === watchers) {
        subscriptions.delete(actorId);
        void call("unwatch", { actorId }).catch(() => {});
      }
    }
    try {
      receive(await call<Snapshot>("watch", { actorId }));
    } catch (error) {
      stop();
      throw error;
    }

    return stop;
  }

  function registerPreview(actorId: string, revision: number, capture: () => Promise<Fields>) {
    const preview = { revision, capture };

    previews.set(actorId, preview);
    void call("app.register", { actorId, revision }).catch(() => {});

    return () => {
      if (previews.get(actorId) !== preview) return;

      previews.delete(actorId);
      void call("app.register", { actorId, revision: null }).catch(() => {});
    };
  }

  return { call, close, credentials, subscribe, endpoint, registerPreview };
}
