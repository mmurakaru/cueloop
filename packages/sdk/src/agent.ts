import { DaemonClientError } from "@cueloop/daemon/client";
import type { AgentAcceptance, OwnerDaemonSdk, SdkThreadId } from "@cueloop/daemon/sdk";
import { newAnnotationId } from "@cueloop/schema";
import { anchorFor } from "./anchor";
import type { ReviewThread } from "./review";

export function createAgent(
  client: OwnerDaemonSdk,
  threadId: SdkThreadId,
  commentOnArtifact: ReviewThread["comment"],
) {
  let latestPrompt: AgentAcceptance | undefined;

  async function prompt(text: string, options: { timeoutMs?: number; signal?: AbortSignal } = {}) {
    const operationId = client.ids.operation(crypto.randomUUID());
    const accepted = await client.agents.prompt(
      { threadId, operationId, text },
      { signal: options.signal },
    );

    latestPrompt = accepted;

    const completed = await client.agents.wait(accepted, options);

    if (completed.outcome !== "completed") {
      const phase = completed.state.phase;
      const reason = phase.kind === "failed" ? phase.error : `Agent request ${completed.outcome}`;

      throw new DaemonClientError(`agent_${completed.outcome}`, reason);
    }

    return completed;
  }

  async function comment(quote: string, body: string, signal?: AbortSignal) {
    const accepted = latestPrompt;

    if (!accepted) return commentOnArtifact(quote, body, signal);

    const state = await client.agents.get(threadId, { signal });
    const receipt = state.promptOperations?.find(
      (entry) => entry.operationId === accepted.operationId,
    );
    const submissionId = accepted.submissionIds.at(-1);
    const target = state.messages.findLast(
      (message) =>
        message.role === "agent" && message.complete && message.submissionId === submissionId,
    );

    if (receipt?.outcome !== "completed" || !target)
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

  if (!matches.length && option?.category === "custom_model" && model.trim()) {
    const provider = option.currentValue.split("/")[0];

    matches.push(model.includes("/") ? model : `${provider}/${model}`);
  }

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
