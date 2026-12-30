import { DatabaseSync } from "node:sqlite";
import { createServer as createHttpServer } from "node:http";
import { once } from "node:events";
import { WebSocketServer, type WebSocket, type RawData } from "ws";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Executor, kundi } from "./executor.js";
export type { Executor, Execution } from "./executor.js";

import {
  CueloopError,
  reject,
  type Connection,
  type Principal,
  type Change,
  type Fields,
  type Json,
} from "../protocol.js";
import * as v from "valibot";
import {
  fields,
  isFields,
  asFields,
  decode,
  identifier,
  json,
  type Definition,
} from "./contracts.js";
import { createEngine } from "./engine.js";
import { createInspection } from "./inspection.js";
import { isOwner, owner, secret, subject } from "./store.js";
export { v };
export { evaluatePreview } from "./preview.js";
export { defineActor } from "./contracts.js";

export interface ServerOptions {
  directory: string;
  port?: number;
  hostname?: string;
  publicURL?: string;
  actors?: { definition: Definition }[];
  execute?: Executor;
  agent?: ReturnType<typeof kundi>;
  ownerToken?: string;
  page?: string;
  renderPage?: () => string;
  agentConnected?: () => boolean;
  setup?: import("node:http").RequestListener;
}
type Peer = { principal?: Principal; subscriptions: Set<string>; waits: Set<() => void> };
type Socket = WebSocket & { data: Peer };
const requestSchema = v.strictObject({
  id: identifier,
  method: v.string(),
  params: fields,
});

export async function createServer(options: ServerOptions) {
  if (options.ownerToken !== undefined && options.ownerToken.length < 32)
    throw new Error("Invalid owner key");

  mkdirSync(options.directory, { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(join(options.directory, "writer.sqlite"));

  try {
    lock.exec("BEGIN EXCLUSIVE");

    return await listen(options, lock);
  } catch (error) {
    lock.close();
    throw error;
  }
}
async function listen(options: ServerOptions, lock: DatabaseSync) {
  const peers = new Set<Socket>();

  function present(actorId: string) {
    const people = new Map<string, Principal>();

    for (const socket of peers) {
      const identity = socket.data.principal;

      if (
        identity &&
        socket.data.subscriptions.has(actorId) &&
        engine.access.allows(identity, actorId, "read")
      )
        people.set(subject(identity), identity);
    }

    return [...people.values()];
  }
  const origin = options.publicURL ? new URL(options.publicURL).origin : undefined;
  const inspection = createInspection();
  const engine = createEngine(
    options.directory,
    options.actors?.map((actor) => actor.definition) ?? [],
    () => origin ?? connection.url,
    present,
    inspection,
    options.execute,
    options.agent,
  );
  const token = options.ownerToken ?? secret();

  function connect(socket: Socket, input: Fields) {
    if (socket.data.principal) reject("unauthorized", "Already signed in");

    const credentials = input.invite
      ? engine.access.redeem(String(input.invite))
      : {
          principal:
            input.token === token ? owner : engine.access.authenticate(String(input.token)),
        };

    socket.data.principal = credentials.principal;
    peers.add(socket);

    return credentials;
  }
  async function waitForRun(socket: Socket, caller: Principal, input: Fields) {
    const run = engine.call(caller, "run.get", input);

    if (!isFields(run) || (run.status !== "queued" && run.status !== "executing")) return run;

    const { waits } = socket.data;

    if (waits.size >= 32) reject("busy", "Too many concurrent run waits");

    const ready = Promise.withResolvers<void>();
    const wake = (id: string) => {
      if (id === run.id) ready.resolve();
    };
    const timer = setTimeout(ready.resolve, 5000);

    waits.add(ready.resolve);
    engine.settled.add(wake);
    try {
      await ready.promise;
    } finally {
      clearTimeout(timer);
      waits.delete(ready.resolve);
      engine.settled.delete(wake);
    }

    if (!peers.has(socket)) reject("disconnected", "Connection closed");

    // A grant may have changed while the result was pending.
    return engine.call(caller, "run.get", input);
  }
  async function handle(socket: Socket, method: string, input: Fields): Promise<Json> {
    if (method === "connect") return connect(socket, input);

    const caller = socket.data.principal;

    if (!caller) reject("unauthorized", "Sign in first");

    if (method === "workspace.status")
      return { connected: options.agentConnected?.() ?? !!(options.execute || options.agent) };

    if (method.startsWith("app.")) {
      if (!isOwner(caller)) reject("forbidden", "Only the owner can inspect app previews");

      if (method === "app.register") return inspection.register(socket, input);

      if (method === "app.result") return inspection.receive(socket, input);

      if (method === "app.inspect")
        return engine.inspect(decode(identifier, input.actorId ?? null));
    }

    if (method === "run.wait") return waitForRun(socket, caller, input);

    if (method === "watch") {
      const actorId = decode(identifier, input.actorId ?? null);
      const initial = engine.call(caller, "actor.get", { actorId });

      socket.data.subscriptions.add(actorId);

      return initial;
    }

    if (method === "unwatch") return socket.data.subscriptions.delete(String(input.actorId));

    return engine.call(caller, method, input);
  }
  function update(socket: Socket, actorId: string, change?: Change) {
    try {
      if (socket.readyState !== socket.OPEN || socket.bufferedAmount > 4_000_000) {
        socket.terminate();

        return;
      }

      deliver(socket, actorId, change);
    } catch {
      socket.terminate();
    }
  }

  function deliver(socket: Socket, actorId: string, change?: Change) {
    const caller = socket.data.principal;

    if (!caller) return;

    if (!engine.access.allows(caller, actorId, "read")) {
      socket.data.subscriptions.delete(actorId);
      socket.send(JSON.stringify({ actorId, event: "revoked" }));
    } else if (change) {
      const snapshot = engine.call(caller, "actor.get", { actorId });

      socket.send(json({ actorId, event: "changed", change, snapshot }));
    }
  }
  function reconcile() {
    for (const socket of peers) for (const id of socket.data.subscriptions) update(socket, id);
  }
  engine.listeners.add((change) => {
    for (const socket of peers)
      if (socket.data.subscriptions.has(change.actorId)) update(socket, change.actorId, change);
  });
  async function receive(socket: Socket, message: RawData) {
    let id = "";

    try {
      const frame = decode(requestSchema, JSON.parse(String(message)));

      id = frame.id;
      const result = await handle(socket, frame.method, asFields(frame.params));

      if (frame.method.startsWith("permission.")) reconcile();

      socket.send(json({ id, result }));
    } catch (error) {
      const failure =
        error instanceof CueloopError
          ? error
          : new CueloopError("invalid_request", "Request failed");

      socket.send(JSON.stringify({ id, error: { code: failure.code, message: failure.message } }));
    }
  }

  const server = createHttpServer((request, response) => {
    const path = request.url?.split("?")[0];

    if (options.setup && request.method === "POST" && path === "/setup") {
      // The host authenticates its own setup requests.
      options.setup(request, response);

      return;
    }

    if ((options.renderPage || options.page) && (path === "/" || path === "/join")) {
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store",
        "X-Frame-Options": "DENY",
      });
      response.end(options.renderPage?.() ?? options.page);

      return;
    }

    response.end("Cueloop multiplayer server");
  });

  try {
    server.listen(options.port ?? 4000, options.hostname ?? "127.0.0.1");
    await once(server, "listening");
  } catch (error) {
    engine.close();
    throw error;
  }
  const sockets = new WebSocketServer({ server, path: "/socket", maxPayload: 1_600_000 });

  sockets.on("connection", (peer) => {
    const data: Peer = { subscriptions: new Set(), waits: new Set() };
    const socket = Object.assign(peer, { data });

    socket.on("close", () => {
      peers.delete(socket);
      for (const stop of data.waits) stop();
      inspection.close(socket);
    });
    socket.on("error", () => socket.terminate());
    socket.on("message", (message) => receive(socket, message));
  });
  const address = server.address();

  if (!(address instanceof Object)) throw new Error("Missing TCP address");

  const host = address.family === "IPv6" ? "[" + address.address + "]" : address.address;
  const connection: Connection = { url: "http://" + host + ":" + address.port, token };
  const timer = setInterval(() => {
    reconcile();
    engine.pump();
  }, 500);

  let closed = false;

  function close() {
    if (closed) return;

    closed = true;
    clearInterval(timer);
    peers.clear();
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
    server.close();
    server.closeAllConnections();
    engine.close();
    lock.close();
  }

  return { connection, close, [Symbol.dispose]: close };
}
