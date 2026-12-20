import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DaemonServer } from "@cueloop/daemon";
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
