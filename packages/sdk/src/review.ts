import { DaemonClientError } from "@cueloop/daemon/client";
import type { DaemonSdkError, ReviewDaemonSdk, SdkThread, SdkThreadId } from "@cueloop/daemon/sdk";
import { isMarkdownArtifact, newAnnotationId, type Anchor } from "@cueloop/schema";
import { anchorFor } from "./anchor";

export function reviewThread(client: ReviewDaemonSdk, threadId: SdkThreadId, author?: string) {
  function get(signal?: AbortSignal) {
    return client.threads.get(threadId, { signal });
  }

  function subscribe(
    onValue: (thread: SdkThread) => void,
    onError: (error: DaemonSdkError) => void,
  ) {
    return client.observeThread({ threadId, onValue, onError });
  }

  function annotate(anchor: Anchor, body: string, signal?: AbortSignal) {
    const annotation = { id: newAnnotationId(), kind: "comment" as const, author, anchor, body };

    return client.comments.add({ threadId, annotation }, { signal });
  }

  async function comment(quote: string, body: string, signal?: AbortSignal) {
    const thread = await get(signal);

    if (!isMarkdownArtifact(thread.artifact.type))
      throw new DaemonClientError("invalid_params", "Provide an explicit anchor for a diff.");

    const content = thread.workingCopy ?? thread.artifact.content;

    return annotate(anchorFor(content, quote), body, signal);
  }

  return { id: threadId, get, subscribe, annotate, comment };
}

export type ReviewThread = ReturnType<typeof reviewThread>;
