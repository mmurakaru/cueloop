import { execFile } from "node:child_process";
import { promisify } from "node:util";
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

const application = `<html><title>Reading list</title><body>
<section>To read<div>Mountain trails</div><div id="card">River routes</div></section>
<section id="done">Finished</section>
<input aria-label="Filter"><input type="password">
<button onclick="document.querySelector('#done').append(document.querySelector('#card'));this.textContent='Moved'">Move</button>
<script>
window.cueloopState = () => ({ archived: ["Island guide"], completed: document.querySelector("#done").childElementCount });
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

      if (input.text.includes("Which books are left?")) return "List checked";

      if (input.text.endsWith('"request":"How many?"}'))
        return JSON.stringify({ answer: "Two items remain." + " More detail.".repeat(100) });

      if (input.text.includes("slow edit")) {
        await finish.promise;
      }

      return input.snapshot.kind === "session"
        ? application
        : JSON.stringify({ edits: [{ find: "Move</button>", replace: "Revised</button>" }] });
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
    await page.locator("#draft").fill("Build a reading list");
    await click("Send message");
    const preview = page.frameLocator("iframe");

    await preview
      .locator("body[data-framed=yes][data-separate=yes][data-private=yes][data-blocked=yes]")
      .waitFor();
    await preview.getByText("Move", { exact: true }).click();
    await page.locator(".board").getByRole("button", { name: "Maximize pane" }).click();
    await preview.getByText("Moved").waitFor();
    assert.ok(!(await page.locator("#draft").isVisible()));
    await click("Restore panes");
    await page.setViewportSize({ width: 375, height: 750 });
    await click("Back to chat");
    await click("Reading list Interactive app");
    await preview.getByText("Moved").waitFor();
    await page.setViewportSize({ width: 1280, height: 800 });
    await click("Source");
    await click("Preview");
    await preview.getByText("Moved").waitFor();
    const entry = (await owner.actors.list()).find((item) => item.kind === "artifact");
    const first = await owner.actors.get(entry.id).get();

    const inspect = async () => {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        ["bin/cueloop.js", "app", "inspect", entry.id],
        {
          env: {
            ...process.env,
            CUELOOP_URL: host.connection.url,
            CUELOOP_TOKEN: host.connection.token,
          },
        },
      );

      return JSON.parse(stdout);
    };

    await preview.getByLabel("Filter").fill("travel");
    await preview.locator("input[type=password]").fill("private-entry");
    const view = await inspect();

    assert.equal(view.source, application);
    assert.deepEqual(view.state, { archived: ["Island guide"], completed: 1 });
    assert.match(view.html, />Moved<\/button>/);
    assert.match(view.html, /value="travel"/);
    assert.ok(!view.html.includes("private-entry"));
    assert.match(view.html, /<section id="done">Finished<div id="card">River routes/);
    assert.equal(
      view.text.replaceAll(/\s+/g, " "),
      "To read Mountain trails Finished River routes Moved",
    );
    const invite = await owner.actors.get(entry.id).share({ role: "viewer" });
    using viewer = await createCueloop({ invite: invite.url });

    await assert.rejects(viewer.api.call("app.inspect", { actorId: entry.id }), {
      code: "forbidden",
    });
    await page.locator("#draft").fill("Which books are left?");
    await click("Send message");
    await page.getByText("List checked", { exact: true }).waitFor();
    assert.ok(generated[1].includes("app inspect " + entry.id));
    assert.ok(generated[1].includes(JSON.stringify(view.text)));

    assert.ok(generated[1].includes(JSON.stringify(view.state)));
    assert.ok(!generated[1].includes("private-entry"));
    await preview.locator("body").evaluate(() => delete window.cueloopState);
    const legacy = await inspect();

    assert.equal(legacy.state, null);
    assert.equal(legacy.text, view.text);

    await page.getByRole("textbox", { name: "Edit app" }).fill("Change the label");
    await click("Apply edit");
    await preview.getByText("Revised", { exact: true }).waitFor();
    assert.ok(generated[2].includes("Change the label"));
    assert.ok(generated[2].includes("Move</button>"));
    assert.ok(generated[2].includes(JSON.stringify(view.text)));
    const revised = await inspect();

    assert.match(revised.text, /Revised$/);
    assert.equal(revised.state.completed, 0);
    await assert.rejects(publishVersion(owner, first, application), { code: "conflict" });
    await page.getByRole("textbox", { name: "Edit app" }).fill("How many?");
    await click("Apply edit");
    const history = page.getByRole("log", { name: "App chat" });

    await history.getByText("Two items remain.").waitFor();
    assert.equal((await owner.actors.get(entry.id).get()).revision, 2);
    assert.ok(!(await page.locator("#messages").innerText()).includes("How many?"));
    await page.routeWebSocket("**/socket", (socket) => {
      const server = socket.connectToServer();
      let interrupted = false;

      socket.onMessage((message) => {
        const request = JSON.parse(message);

        if (!interrupted && request.method === "run.get") {
          interrupted = true;
          socket.send(
            JSON.stringify({ id: request.id, error: { code: "busy", message: "Try again" } }),
          );
        } else server.send(message);
      });
    });
    await page.reload();
    await click("Show app chat");
    await click("Retry loading reply");
    await history.getByText("Two items remain.").waitFor();
    await preview.getByText("Revised", { exact: true }).waitFor();
    await page.getByRole("button", { name: /App version/ }).click();
    await page.getByRole("option", { name: "Version 1" }).click();
    await preview.getByText("Move", { exact: true }).waitFor();
    await assert.rejects(owner.api.call("app.inspect", { actorId: entry.id }), {
      code: "not_found",
    });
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
      application.replace("Move</button>", "Concurrent</button>"),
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

test("private new sessions, agent progress, team routing and keyboard search", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "routing-test-"));

  context.after(() => rm(directory, { recursive: true, force: true }));
  const html = await readFile(new URL("../dist/workspace.html", import.meta.url), "utf8");
  const prompts = [];
  const finish = Promise.withResolvers();
  using host = await createServer({
    directory,
    port: 0,
    page: html.replace('data-agent="offline"', 'data-agent="connected"'),
    execute: async (input) => {
      prompts.push(input.text);
      input.progress("Drafting an answer");
      await finish.promise;

      return "Ready to go";
    },
  });
  using owner = await createCueloop(host.connection);
  const shared = await owner.sessions.create({ title: "New chat" });
  const browser = await chromium.launch();

  try {
    const page = await browser.newPage();

    page.setDefaultTimeout(6000);
    await page.goto(host.connection.url);
    await page.evaluate((token) => {
      sessionStorage.token = token;
    }, host.connection.token);
    await page.reload();
    const click = (name) => page.getByRole("button", { name, exact: true }).click();

    await click("New chat");
    await page.waitForFunction(
      (id) => sessionStorage.session && sessionStorage.session !== id,
      shared.id,
    );
    const field = page.locator("#draft");

    await field.fill("A private question");
    await field.press("Enter");
    await page.getByText("Drafting an answer").waitFor();
    finish.resolve();
    await page.getByText("Ready to go").waitFor();
    assert.equal((await owner.actors.get(shared.id).get()).state.messages.length, 0);
    await page.locator("#composer .react-aria-Select button").click();
    await page.getByRole("option", { name: "Team" }).click();
    await field.fill("discard");
    await field.fill("");
    await field.fill("Team update");
    await field.press("Enter");
    await page.locator("#messages").getByText("Team update", { exact: true }).waitFor();
    await field.fill("Another update");
    await field.press("Enter");
    await page.locator("#messages").getByText("Another update", { exact: true }).waitFor();
    assert.deepEqual(prompts, ["A private question"]);
    await click("Toggle sessions");
    await page.keyboard.press("Control+k");
    await page.locator("#search:focus").fill("private");
    await page.locator("#search").press("Enter");
    await page.getByRole("button", { name: /Team Send to/ }).waitFor();
  } finally {
    finish.resolve();
    await browser.close();
  }
});
