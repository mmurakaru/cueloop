import { Context, Effect, Layer } from "effect";
import { normalizeSdkError } from "@cueloop/daemon/sdk";
import type { Anchor } from "@cueloop/schema";
import {
  createCueloop,
  type OwnerOptions,
  type ReviewerOptions,
  type ThreadInput,
  type SyncOptions,
  type OwnerThread,
  type OwnerConnection,
  type ReviewConnection,
} from "./cueloop";
import type { ReviewThread } from "./review";

export class Cueloop extends Context.Service<Cueloop, ReturnType<typeof ownerService>>()(
  "@cueloop/sdk/Cueloop",
) {
  static layer(options: OwnerOptions = {}) {
    const connection = openConnection(() => createCueloop(options));

    return Layer.effect(Cueloop, Effect.map(connection, ownerService));
  }
}

export const cueloopLayer = Cueloop.layer();

export class CueloopReviewer extends Context.Service<
  CueloopReviewer,
  ReturnType<typeof reviewerService>
>()("@cueloop/sdk/CueloopReviewer") {
  static layer(options: ReviewerOptions) {
    const connection = openConnection(() => createCueloop(options));

    return Layer.effect(CueloopReviewer, Effect.map(connection, reviewerService));
  }
}

function ownerService(loop: OwnerConnection) {
  const create = (input: ThreadInput) =>
    request((signal) => loop.threads.create(input, signal)).pipe(Effect.map(ownerThread));
  const join = (id: string) => ownerThread(loop.threads.join(id));

  return { threads: { create, join }, create, join };
}

function reviewerService(loop: ReviewConnection) {
  const join = (id: string) => reviewThread(loop.threads.join(id));

  return { threads: { join }, join };
}

function ownerThread(thread: OwnerThread) {
  function prompt(text: string, options?: { timeoutMs?: number }) {
    return request((signal) => thread.prompt(text, { ...options, signal }));
  }

  function sync(connection: SyncOptions) {
    return request((signal) => thread.sync(connection, signal));
  }

  return { ...reviewThread(thread), prompt, sync };
}

function reviewThread(thread: ReviewThread | OwnerThread) {
  const get = () => request((signal) => thread.get(signal));
  const annotate = (anchor: Anchor, body: string) =>
    request((signal) => thread.annotate(anchor, body, signal));
  const comment = (quote: string, body: string) =>
    request((signal) => thread.comment(quote, body, signal));

  function subscribe(...callbacks: Parameters<ReviewThread["subscribe"]>) {
    return Effect.acquireRelease(
      Effect.sync(() => thread.subscribe(...callbacks)),
      (stop) => Effect.sync(stop),
    );
  }

  return { id: thread.id, get, subscribe, annotate, comment };
}

function openConnection<Connection extends { close(): void }>(connect: () => Promise<Connection>) {
  return Effect.acquireRelease(request(connect), (connection) =>
    Effect.sync(() => connection.close()),
  );
}

function request<Result>(run: (signal: AbortSignal) => Promise<Result>) {
  return Effect.tryPromise({ try: run, catch: normalizeSdkError });
}
