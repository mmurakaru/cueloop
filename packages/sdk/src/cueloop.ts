import {
  connectOwnerSdk,
  connectReviewSdk,
  type OwnerDaemonSdk,
  type ReviewDaemonSdk,
} from "@cueloop/daemon/sdk";
import { resolveWorkspace } from "@cueloop/daemon/thread-review";
import type { SyncThreadConnection } from "@cueloop/daemon/client";
import type { Artifact } from "@cueloop/schema";
import { reviewThread } from "./review";
import { createAgent, selectModel } from "./agent";

export type SyncOptions = Omit<SyncThreadConnection, "recordIdentifier">;
type ConnectionOptions = { home?: string; autostart?: boolean };
export type OwnerOptions = ConnectionOptions & { role?: "owner" };
export type ReviewerOptions = ConnectionOptions & {
  role: "collaborator" | "agent";
  author: string;
};
export type ThreadInput =
  | { title: string; model?: string }
  | (Omit<Artifact, "meta"> & { meta?: Artifact["meta"]; model?: string });

export function createCueloop(options?: OwnerOptions): Promise<OwnerConnection>;
export function createCueloop(options: ReviewerOptions): Promise<ReviewConnection>;
export async function createCueloop(options: OwnerOptions | ReviewerOptions = {}) {
  const { home, autostart = true } = options;

  if (options.role === "collaborator" || options.role === "agent") {
    const client = await connectReviewSdk({ ...options, autostart });

    return reviewConnection(client, options.author);
  }

  if (options.role !== undefined && options.role !== "owner")
    throw new Error("Unknown Cueloop role");

  return ownerConnection(await connectOwnerSdk({ home, autostart }));
}

function ownerConnection(client: OwnerDaemonSdk) {
  function join(id: string) {
    const threadId = client.ids.thread(id);
    const review = reviewThread(client, threadId);
    const agent = createAgent(client, threadId, review.comment);

    const sync = (connection: SyncOptions, signal?: AbortSignal) =>
      client.threads.sync(threadId, connection, { signal });

    return { ...review, ...agent, sync };
  }

  async function create(input: ThreadInput, signal?: AbortSignal) {
    const workspace = await resolveWorkspace();
    const artifact = threadArtifact(input);
    const thread = await client.threads.create({ workspace, artifact }, { signal });

    if (input.model !== undefined) await selectModel(client, thread.id, input.model, signal);

    return join(thread.id);
  }

  const close = () => client.close();

  return { threads: { create, join }, create, join, close, [Symbol.dispose]: close };
}

function threadArtifact(input: ThreadInput): Artifact {
  if ("title" in input) return { type: "plan", content: "", meta: { title: input.title } };

  const { type, content, files, meta = {} } = input;

  return { type, content, files, meta };
}

function reviewConnection(client: ReviewDaemonSdk, author: string) {
  const join = (id: string) => reviewThread(client, client.ids.thread(id), author);
  const close = () => client.close();

  return { threads: { join }, join, close, [Symbol.dispose]: close };
}

export type OwnerConnection = ReturnType<typeof ownerConnection>;
export type ReviewConnection = ReturnType<typeof reviewConnection>;
export type OwnerThread = ReturnType<OwnerConnection["join"]>;
