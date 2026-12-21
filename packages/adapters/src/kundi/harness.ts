import type { Agent, CreateAgentOptions } from "@90percent/kundi/agent";
import type { AgentHarnessAdapter, AgentHarnessOptions } from "@cueloop/schema";

type AgentFactory = (options: CreateAgentOptions) => Promise<Agent>;

async function openAgent(options: CreateAgentOptions) {
  const { createAgent } = await import("@90percent/kundi/agent");

  return createAgent(options);
}

export function createKundiHarness(createAgent: AgentFactory = openAgent): AgentHarnessAdapter {
  return {
    id: "kundi",
    label: "Kundi",
    recovery: "session",
    connect: (options) => connectKundi(options, createAgent),
  };
}

function connectKundi(options: AgentHarnessOptions, createAgent: AgentFactory) {
  let agent: Agent | undefined;
  let modelChange: Promise<string> | undefined;
  let active: AbortController | undefined;
  let pending: { id: string; resolve: (allowed: boolean) => void } | undefined;
  let closed = false;

  async function approveShell(
    request: { command: string; directory: string },
    signal: AbortSignal,
  ) {
    if (closed || pending || signal.aborted) return false;

    const id = crypto.randomUUID();
    const approval = Promise.withResolvers<boolean>();
    const deny = () => approval.resolve(false);

    pending = { id, resolve: approval.resolve };
    signal.addEventListener("abort", deny, { once: true });

    try {
      options.onEvent({
        kind: "permission",
        permission: {
          id,
          title: `Run in ${request.directory}: ${request.command}`,
          options: [
            { optionId: "reject", name: "Reject", kind: "reject_once" },
            { optionId: "allow", name: "Allow once", kind: "allow_once" },
          ],
        },
      });

      return await approval.promise;
    } finally {
      signal.removeEventListener("abort", deny);
      pending = undefined;
    }
  }

  async function open(model?: string) {
    const next = await createAgent({
      cwd: options.cwd,
      sessionId: agent?.sessionId ?? options.sessionId,
      model,
      approveShell,
      onText(text) {
        if (active && !active.signal.aborted) options.onEvent({ kind: "message", text });
      },
    });

    if (closed) {
      next[Symbol.dispose]();
      throw new Error("Kundi connection is closed");
    }

    agent?.[Symbol.dispose]();
    agent = next;
    const value = `${next.provider}/${next.model}`;

    options.onEvent({
      kind: "config",
      options: [
        {
          id: "model",
          name: "Model",
          category: "custom_model",
          currentValue: value,
          options: [{ value, name: next.model }],
        },
      ],
    });

    return next.sessionId;
  }

  function cancel() {
    active?.abort();
    pending?.resolve(false);
  }

  return {
    start: () => open(options.model?.replace(/^[^/]+\//, "")),
    async configure(id: string, value: string) {
      if (modelChange) throw new Error("Kundi is already switching models");

      if (!agent || active || id !== "model" || !value.startsWith(agent.provider + "/"))
        throw new Error("Select a model from the current Kundi provider");

      const model = value.slice(agent.provider.length + 1);

      if (!model.trim()) throw new Error("Missing Kundi model");

      modelChange = open(model);
      try {
        await modelChange;
      } finally {
        modelChange = undefined;
      }
    },
    async prompt(text: string) {
      if (!agent || closed || active) throw new Error("Kundi is not ready for a prompt");

      const controller = new AbortController();

      active = controller;

      try {
        if (modelChange) await modelChange;

        controller.signal.throwIfAborted();
        const answer = await agent.prompt(text, { signal: controller.signal });

        controller.signal.throwIfAborted();
        options.onEvent({ kind: "message", text: answer, replace: true });

        return { outcome: "completed" as const };
      } catch (error) {
        if (controller.signal.aborted) return { outcome: "cancelled" as const };

        throw error;
      } finally {
        active = undefined;
      }
    },
    permission(id: string, optionId?: string) {
      if (pending?.id === id) pending.resolve(optionId === "allow");
    },
    cancel,
    close() {
      closed = true;
      cancel();
      agent?.[Symbol.dispose]();
      agent = undefined;
    },
  };
}
