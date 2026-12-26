import * as v from "valibot";
import type { WebSocket } from "ws";
import { conversation } from "./builtins.js";
import { isOwner, type Store } from "./store.js";
import type { Execution } from "./executor.js";
import { reject, type Fields, type Snapshot } from "../protocol.js";
import { decode, fields, identifier, natural } from "./contracts.js";

const response = v.strictObject({
  requestId: identifier,
  view: v.nullable(
    v.strictObject({
      html: v.string(),
      text: v.string(),
      state: v.optional(v.string()),
    }),
  ),
});

type View = v.InferOutput<typeof response>["view"];

export function createInspection() {
  const previews = new Map<WebSocket, Map<string, number>>();
  const pending = new Map<string, { socket: WebSocket; resolve: (view: View) => void }>();

  function register(socket: WebSocket, input: Fields) {
    const { actorId, revision } = decode(
      v.strictObject({ actorId: identifier, revision: v.nullable(natural) }),
      input,
    );
    const open = previews.get(socket) ?? new Map<string, number>();

    if (revision === null) open.delete(actorId);
    else open.set(actorId, revision);

    previews.set(socket, open);

    return true;
  }
  function receive(socket: WebSocket, input: Fields) {
    const { requestId, view } = decode(response, input);
    const request = pending.get(requestId);

    if (request?.socket === socket) request.resolve(view);

    return true;
  }
  function close(socket: WebSocket) {
    previews.delete(socket);
    for (const request of pending.values()) if (request.socket === socket) request.resolve(null);
  }
  async function inspect(actor: Snapshot, read: Store["read"]) {
    if (actor.kind !== "artifact" || actor.state.mediaType !== "text/html")
      reject("wrong_kind", "Expected an HTML app");

    const matches = [...previews].filter(([, open]) => open.has(actor.id));

    if (matches.length > 1)
      reject("conflict", "Close duplicate previews before inspecting this app");

    const [socket, open] = matches[0] ?? [];

    if (!socket || open?.get(actor.id) !== actor.revision)
      reject("not_found", "Open the current app version in the owner browser");

    const requestId = crypto.randomUUID();
    const request = Promise.withResolvers<View>();
    const timer = setTimeout(() => request.resolve(null), 3000);

    pending.set(requestId, { socket, resolve: request.resolve });
    try {
      socket.send(
        JSON.stringify({
          event: "inspect",
          actorId: actor.id,
          revision: actor.revision,
          requestId,
        }),
      );
      const view = await request.promise;

      if (!view || open.get(actor.id) !== actor.revision)
        reject("unavailable", "The preview could not provide its current state");

      if (read(actor.id).revision !== actor.revision)
        reject("conflict", "App changed during inspection");

      const state = v.safeParse(v.pipe(v.string(), v.parseJson(), fields), view.state);

      return {
        actorId: actor.id,
        revision: actor.revision,
        source: actor.state.content ?? null,
        html: view.html,
        text: view.text,
        state: state.success ? state.output : null,
      };
    } finally {
      clearTimeout(timer);
      pending.delete(requestId);
    }
  }

  async function context(input: Execution, read: Store["read"]): Promise<Fields[]> {
    if (!isOwner(input.principal)) return [];

    const actor = input.snapshot;
    const ids =
      actor.kind === "session"
        ? v
            .parse(conversation, actor.state)
            .messages.flatMap((message) => (message.attachmentId ? [message.attachmentId] : []))
        : [actor.id];
    const open = ids.filter((id) => [...previews.values()].some((items) => items.has(id)));

    return Promise.all(
      open.map(async (id): Promise<Fields> => {
        const application = actor.id === id ? actor : read(id);
        const applicationContext: Fields = {
          id,
          revision: application.revision,
          title: application.state.title ?? null,
          text: null,
        };

        const view = await inspect(application, read).catch(() => null);

        if (!view) return applicationContext;

        const includeState = JSON.stringify(view.state).length <= 32000;

        applicationContext.text = view.text.slice(0, 32000);
        applicationContext.state = includeState ? view.state : null;
        applicationContext.truncated = view.text.length > 32000 || !includeState;

        return applicationContext;
      }),
    );
  }

  return { register, receive, close, inspect, context };
}
export type Inspection = ReturnType<typeof createInspection>;
