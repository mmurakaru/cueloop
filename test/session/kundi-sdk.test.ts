import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCueloop } from "@cueloop/sdk";

test("the default daemon resumes Kundi history and the selected model after restart", async () => {
  const home = mkdtempSync(join(tmpdir(), "cueloop-kundi-"));
  const config = join(home, "config.toml");

  mkdirSync(join(home, "kundi"));
  writeFileSync(join(home, "kundi/config.json"), JSON.stringify({ provider: "xai" }));
  writeFileSync(config, "[experimental]\nthread_agent = true\n");

  async function runWithDaemon<Result>(run: () => Promise<Result>) {
    const child = Bun.spawn(
      [
        process.execPath,
        "--preload",
        "./test/helpers/kundi-provider.ts",
        "./packages/cli/src/main.ts",
        "daemon",
      ],
      {
        env: {
          ...process.env,
          CUELOOP_HOME: home,
          CUELOOP_AGENT_HARNESS: undefined,
          CUELOOP_CONFIG: config,
          XDG_CONFIG_HOME: home,
          XDG_STATE_HOME: home,
          XAI_API_KEY: crypto.randomUUID(),
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    try {
      const reader = child.stdout.getReader();
      const { value } = await reader.read();

      if (!value) throw new Error(await new Response(child.stderr).text());

      expect(new TextDecoder().decode(value)).toContain("on ");
      reader.releaseLock();

      return await run();
    } finally {
      child.kill();
      await child.exited;
    }
  }

  try {
    const id = await runWithDaemon(async () => {
      using loop = await createCueloop({ home, autostart: false });
      const thread = await loop.threads.create({ title: "Authentication", model: "test-model" });
      const result = await thread.prompt("Draft a plan");

      expect(result.state.harness?.id).toBe("kundi");
      expect(result.state.messages.at(-1)?.text).toBe("Magic links");
      await thread.comment("Magic links", "Set an expiry");

      return thread.id;
    });

    await runWithDaemon(async () => {
      using loop = await createCueloop({ home, autostart: false });

      await loop.threads.join(id).prompt("Revise the plan");
    });
    const requests = readFileSync(join(home, "requests.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));

    expect(requests).toHaveLength(3);
    expect(requests[2]).toMatchObject({
      model: "test-model",
      input: [
        { role: "user", content: expect.stringContaining("Draft a plan") },
        { role: "assistant", content: "Magic links" },
        { role: "user", content: expect.stringContaining("Set an expiry") },
        { role: "assistant", content: "Magic links" },
        { role: "user", content: expect.stringContaining("Revise the plan") },
      ],
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 30_000);
