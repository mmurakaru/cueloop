import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "@90percent/cueloop/server";
import { createCueloop } from "@90percent/cueloop";
import { workspaceAgent } from "../examples/board/priority.js";
import { publishVersion } from "../examples/board/application.js";

const application = `<html><title>Counter</title><body>
<button onclick="this.textContent='Clicked'">Count</button>
<script>
try { top.location.href="https://example.invalid/escape" } catch { document.body.dataset.framed='yes' }
try { parent.document.title='unexpected' } catch { document.body.dataset.separate='yes' }
try { sessionStorage.getItem("token") } catch { document.body.dataset.private='yes' }
fetch("https://example.invalid/probe").catch(()=>document.body.dataset.blocked='yes')
</script></body></html>`;

test("run, edit, reopen and restore an isolated app", async (testContext) => {
  const directory = await mkdtemp(join(tmpdir(), "app-test-"));

  testContext.after(() => rm(directory, { recursive: true, force: true }));
  const html = await readFile(new URL("../dist/workspace.html", import.meta.url), "utf8");
  const generated = [];

  const finish = Promise.withResolvers();
  using host = await createServer({
    directory,
    port: 0,
    page: html.replace('data-agent="offline"', 'data-agent="connected"'),
    execute: workspaceAgent(async (input) => {
      generated.push(input.text);

      if (input.text.includes("slow edit")) {
        await finish.promise;
      }

      return input.snapshot.kind === "session"
        ? application
        : application.replace("Count</button>", "Revised</button>");
    }),
  });
  using owner = await createCueloop(host.connection);

  await owner.sessions.create({ title: "Testing" });
  const browser = await chromium.launch();

  try {
    const page = await browser.newPage();
    const requests = [];

    await page.route("https://example.invalid/**", (route) => {
      requests.push(route.request().url());

      return route.abort();
    });
    page.setDefaultTimeout(7000);
    const click = (name) => page.getByRole("button", { name, exact: true }).click();

    await page.goto(host.connection.url);
    await page.evaluate((token) => {
      sessionStorage.token = token;
    }, host.connection.token);
    await page.reload();
    await click("Ask agent");
    await page.locator("#draft").fill("/agent Build a counter");
    await click("Send message");
    const preview = page.frameLocator("iframe");

    await preview
      .locator("body[data-framed=yes][data-separate=yes][data-private=yes][data-blocked=yes]")
      .waitFor();
    await preview.getByText("Count", { exact: true }).click();
    await click("Source");
    await click("Preview");
    await preview.getByText("Clicked").waitFor();
    const entry = (await owner.actors.list()).find((item) => item.kind === "artifact");
    const first = await owner.actors.get(entry.id).get();

    await page.getByRole("textbox", { name: "Edit app" }).fill("Change the label");
    await click("Apply edit");
    await preview.getByText("Revised", { exact: true }).waitFor();
    assert.ok(generated[1].includes("Change the label"));
    assert.ok(generated[1].includes("Count</button>"));
    await assert.rejects(publishVersion(owner, first, application), { code: "conflict" });
    await page.reload();
    await preview.getByText("Revised", { exact: true }).waitFor();
    await page.getByRole("button", { name: /App version/ }).click();
    await page.getByRole("option", { name: "Version 1" }).click();
    await click("Restore");
    await page.getByText("Version 3", { exact: true }).first().waitFor();
    assert.equal((await owner.actors.get(entry.id).get()).state.content, application);
    const editor = page.getByRole("textbox", { name: "Edit app" });

    await editor.fill("slow edit");
    await click("Apply edit");
    await testContext.waitFor(() =>
      assert.ok(generated.some((text) => text.includes("slow edit"))),
    );
    const latest = await owner.actors.get(entry.id).get();

    await publishVersion(
      owner,
      latest,
      application.replace("Count</button>", "Concurrent</button>"),
    );
    await preview.getByText("Concurrent", { exact: true }).waitFor();
    finish.resolve();
    await page.getByRole("alert").filter({ hasText: "The app changed" }).waitFor({ timeout: 2000 });
    assert.equal(await editor.inputValue(), "slow edit");
    assert.equal((await owner.actors.get(entry.id).get()).revision, 4);
    const frame = page.frames().find((item) => item.parentFrame() === page.mainFrame());

    await frame.evaluate(() => {
      location.href = "https://example.invalid/navigation";
    });
    await page.waitForTimeout(250);
    assert.equal(new URL(page.url()).origin, host.connection.url);
    assert.deepEqual(requests, []);
  } finally {
    await browser.close();
  }
});
