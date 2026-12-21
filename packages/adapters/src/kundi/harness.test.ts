import { expect, test } from "bun:test";
import type { AgentPermission } from "@cueloop/schema";
import { createKundiHarness } from "./harness";

test("Kundi only accepts the current permission and cancels a pending command on close", async () => {
  const approvals: boolean[] = [];
  let requested = Promise.withResolvers<AgentPermission>();
  const adapter = createKundiHarness(async (options) => ({
    model: "test",
    provider: "openai",
    sessionId: "session",
    async prompt(_text, request) {
      if (!options.approveShell || !request?.signal) throw new Error("Missing approval callback");

      const allowed = await options.approveShell(
        { directory: "/workspace", command: "pwd" },
        request.signal,
      );

      approvals.push(allowed);

      return "Done";
    },
    [Symbol.dispose]() {},
  }));
  const connection = adapter.connect({
    cwd: "/workspace",
    onEvent(event) {
      if (event.kind === "permission") requested.resolve(event.permission);
    },
    onExit(error) {
      throw error;
    },
  });

  await connection.start();
  const first = connection.prompt("Check directory");
  const permission = await requested.promise;

  expect(permission.title).toContain("pwd");
  connection.permission("stale", "reject");
  connection.permission(permission.id, "allow");
  expect(await first).toEqual({ outcome: "completed" });

  requested = Promise.withResolvers<AgentPermission>();
  const second = connection.prompt("Check again");

  await requested.promise;
  connection.permission(permission.id, "allow");
  await connection.close();
  expect(await second).toEqual({ outcome: "cancelled" });
  expect(approvals).toEqual([true, false]);
});

test("a prompt waits for the selected Kundi model to open", async () => {
  const ready = Promise.withResolvers<void>();
  const models: string[] = [];
  const adapter = createKundiHarness(async ({ model = "original" }) => {
    if (model === "selected") await ready.promise;

    return {
      model,
      provider: "openai",
      sessionId: "session",
      async prompt() {
        models.push(model);

        return "Done";
      },
      [Symbol.dispose]() {},
    };
  });
  const connection = adapter.connect({
    cwd: "/workspace",
    onEvent() {},
    onExit(error) {
      throw error;
    },
  });

  await connection.start();
  const change = connection.configure!("model", "openai/selected");
  const prompt = connection.prompt("Review");

  ready.resolve();
  await change;
  expect(await prompt).toEqual({ outcome: "completed" });
  expect(models).toEqual(["selected"]);
  await connection.close();
});
