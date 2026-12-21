import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DaemonServer } from "@cueloop/daemon";
import { connectOwnerSdk } from "@cueloop/daemon/sdk";
import { createCueloop } from "@cueloop/sdk";
import { createTestSdkHarness } from "../helpers/sdk-harness";
import type { AgentHarnessAdapter } from "@cueloop/schema";

test.each(["effect", "promise"])(
  "the %s example selects the model and delivers feedback on the completed answer",
  async (example) => {
    const home = mkdtempSync(join(tmpdir(), "cueloop-effect-"));
    const prompts: string[] = [];
    const selected: string[] = [];
    const adapter: AgentHarnessAdapter = {
      id: "local",
      label: "Local",
      connect({ onEvent }) {
        function announce(currentValue: string) {
          onEvent({
            kind: "config",
            options: [
              {
                id: "model",
                name: "Model",
                currentValue,
                options: [{ value: "test/gpt-6.3-astra", name: "Astra" }],
              },
            ],
          });
        }

        return {
          async start() {
            announce("test/other");

            return "example";
          },
          async configure(id, value) {
            selected.push(id, value);
            announce(value);
          },
          async prompt(text) {
            prompts.push(text);
            onEvent({
              kind: "message",
              text:
                prompts.length === 1 ? "# Magic links\n\nLinks expire after an hour." : "Updated.",
            });

            return { outcome: "completed" };
          },
          cancel() {},
          permission() {},
          close() {},
        };
      },
    };
    const server = new DaemonServer({
      home,
      idleExitMs: 0,
      threadAgent: { enabled: true, adapter },
    });

    server.start();
    try {
      const child = Bun.spawn([process.execPath, "run", `examples/sdk/${example}.ts`], {
        env: { ...process.env, CUELOOP_HOME: home },
        stderr: "pipe",
      });
      const error = await new Response(child.stderr).text();

      expect(await child.exited, error).toBe(0);
      expect(selected).toEqual(["model", "test/gpt-6.3-astra"]);
      expect(prompts[0]).toContain("Input: Draft a sign-in plan titled 'Magic links'.");
      expect(prompts[1]).toContain("Quote: Magic links");
      expect(prompts[1]).toContain("Input: Expire after 15 minutes");
      expect(prompts[2]).toContain("Input: Revise the plan using my feedback.");
      expect(prompts).toHaveLength(3);
    } finally {
      server.stop();
      rmSync(home, { recursive: true, force: true });
    }
  },
);

test("a timed-out prompt accepts feedback on its eventual reply without resubmitting", async () => {
  const home = mkdtempSync(join(tmpdir(), "cueloop-timeout-"));
  const harness = createTestSdkHarness();
  const server = new DaemonServer({
    home,
    idleExitMs: 0,
    threadAgent: { enabled: true, adapter: harness.adapter },
  });

  server.start();
  const observer = await connectOwnerSdk({ home });

  try {
    using loop = await createCueloop({ home });
    const thread = await loop.threads.create({ type: "plan", content: "Answer" });

    await expect(thread.prompt("Explain", { timeoutMs: 5 })).rejects.toMatchObject({
      kind: "timeout",
    });
    await expect(thread.comment("Answer", "Too soon")).rejects.toThrow("completed agent reply");

    const state = await observer.agents.get(thread.id);
    const receipt = state.promptOperations?.[0];

    if (!receipt) throw new Error("Missing prompt receipt");

    harness.complete();
    await observer.agents.wait({
      threadId: thread.id,
      operationId: observer.ids.operation(receipt.operationId),
      submissionIds: receipt.result.map(observer.ids.submission),
    });
    await thread.comment("Answer", "Please clarify");

    const updated = await observer.agents.get(thread.id);

    expect(updated.submissions).toHaveLength(1);
    expect(updated.comments).toMatchObject([
      { body: "Please clarify", anchor: { quote: "Answer" } },
    ]);
    expect((await thread.get()).annotations).toHaveLength(0);
  } finally {
    observer.close();
    server.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
