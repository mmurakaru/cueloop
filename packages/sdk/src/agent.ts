import { DaemonClientError } from "@cueloop/daemon/client";
import type { OwnerDaemonSdk, SdkThreadId } from "@cueloop/daemon/sdk";
import { newAnnotationId, type AgentMessage } from "@cueloop/schema";
import { anchorFor } from "./anchor";
import type { ReviewThread } from "./review";

export function createAgent(
  client: OwnerDaemonSdk,
  threadId: SdkThreadId,
  commentOnArtifact: ReviewThread["comment"],
) {
  let target: "artifact" | "pending" | AgentMessage = "artifact";

  async function prompt(text: string, options: { timeoutMs?: number; signal?: AbortSignal } = {}) {
    const operationId = client.ids.operation(crypto.randomUUID());
    const accepted = await client.agents.prompt(
      { threadId, operationId, text },
      { signal: options.signal },
    );

    target = "pending";

    const completed = await client.agents.wait(accepted, options);

    if (completed.outcome !== "completed") {
      const phase = completed.state.phase;
      const reason = phase.kind === "failed" ? phase.error : `Agent request ${completed.outcome}`;

      throw new DaemonClientError(`agent_${completed.outcome}`, reason);
    }

    const submissionId = accepted.submissionIds.at(-1);

    const answer = completed.state.messages.findLast(
      (message) =>
        message.role === "agent" && message.complete && message.submissionId === submissionId,
    );

    if (answer) target = answer;

    return completed;
  }

  async function comment(quote: string, body: string, signal?: AbortSignal) {
    if (target === "artifact") return commentOnArtifact(quote, body, signal);

    if (target === "pending")
      throw new DaemonClientError(
        "invalid_params",
        "Wait for a completed agent reply before commenting.",
      );

    const anchor = anchorFor(target.text, quote);
    const feedback = { id: newAnnotationId(), messageId: target.id, anchor, body, sent: false };

    return client.agents.comment({ threadId, comment: feedback }, { signal });
  }

  return { prompt, comment };
}

export async function selectModel(
  client: OwnerDaemonSdk,
  threadId: SdkThreadId,
  model: string,
  signal?: AbortSignal,
) {
  const state = await client.agents.configure({ threadId }, { signal });
  const option = state.configOptions?.find((entry) => entry.id === "model");
  const values = option?.options.map((entry) => entry.value) ?? [];
  const matches = values.includes(model)
    ? [model]
    : values.filter((value) => value.endsWith(`/${model}`));
  const [value] = matches;

  if (!value || matches.length !== 1) {
    const reason = matches.length ? "ambiguous" : "unavailable";

    throw new DaemonClientError(
      "invalid_params",
      `Model ${model} is ${reason} for Thread ${threadId}. Choose an advertised model with its provider.`,
    );
  }

  if (option?.currentValue === value) return;

  const updated = await client.agents.configure({ threadId, configId: "model", value }, { signal });
  const confirmed = updated.configOptions?.find((entry) => entry.id === "model");

  if (confirmed?.currentValue !== value) {
    throw new DaemonClientError(
      "model_unconfirmed",
      `Harness did not confirm ${value} for Thread ${threadId}`,
    );
  }
}
