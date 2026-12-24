import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setup } from "../scripts/setup.mjs";

async function fixture(t, run) {
  const directory = await mkdtemp(join(tmpdir(), "cueloop-login-"));
  let link;
  const development = await setup(directory, "owner", run, (value) => {
    link = value;
  });
  const server = createServer(development.handle);

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    development.cancel();
    server.close();
    await rm(directory, { recursive: true, force: true });
  });
  const url = "http://127.0.0.1:" + server.address().port;

  development.open(url);
  async function request(action, token = "owner", origin = url) {
    const response = await fetch(url + "/setup", {
      method: "POST",
      headers: {
        origin,
        authorization: "Bearer " + token,
        "x-cueloop-setup": action,
      },
    });

    return { code: response.status, body: await response.json() };
  }

  return { request, development, directory, ticket: link.split("#setup=")[1] };
}

test("only a single local claim can grant owner access", async (t) => {
  const { ticket, request } = await fixture(t, () => assert.fail());

  assert.equal((await request("claim", ticket, "https://other.test")).code, 403);
  assert.equal((await request("claim", ticket)).body.token, "owner");
  assert.equal((await request("claim", ticket)).code, 403);
  assert.equal((await request("openai", "guest")).code, 403);
  assert.equal((await request("status", "guest")).code, 403);
  assert.equal((await request("arbitrary")).code, 400);
});

test("Grok verification is cancellable and private output stays on the host", async (t) => {
  let aborted = false;
  const { request, development } = await fixture(t, async (parameters, signal, line) => {
    line("private account");
    line("Open https://auth.x.ai/verify and confirm code ABC-456.");
    await once(signal, "abort");
    aborted = true;
  });

  assert.deepEqual((await request("xai")).body, {
    state: "pending",
    provider: "xai",
    code: "ABC-456",
    link: "https://auth.x.ai/verify",
  });
  assert.equal((await request("openai")).code, 409);
  assert.equal((await request("cancel")).body.state, "idle");
  assert.ok(aborted);
  assert.equal(development.model, undefined);
});

test("retry, discover an available model and reuse it after restart", async (t) => {
  let fail = true;
  const { request, development, directory } = await fixture(t, async (parameters, signal, line) => {
    if (fail) throw new Error("private error");

    if (parameters[0] === "login") {
      line("https://auth.openai.com/authorize?request=example");

      return [];
    }

    assert.deepEqual(parameters, ["models", "--provider", "openai"]);

    return ["first", "preferred (default)"];
  });

  await request("openai");
  assert.deepEqual((await request("status")).body, { state: "error", provider: "openai" });
  fail = false;
  await request("retry");
  assert.equal(
    (await request("openai")).body.link,
    "https://auth.openai.com/authorize?request=example",
  );
  await t.waitFor(() => assert.equal(development.model, "preferred"));
  assert.equal(development.model, "preferred");
  assert.equal((await setup(directory, "owner")).model, "preferred");
});

test("reject invalid saved selections and malformed model output", async (t) => {
  const { directory, request } = await fixture(t, async () => ["invalid model text"]);

  await request("openai");
  await t.waitFor(async () => assert.equal((await request("status")).body.state, "error"), {
    timeout: 500,
  });
  await writeFile(
    join(directory, "provider.json"),
    JSON.stringify({ provider: "invalid", model: "test" }),
  );
  await assert.rejects(setup(directory, "owner"));
});

test("tabs can refresh mode without receiving private sign-in details", async (t) => {
  const { request, development } = await fixture(t, async () => ["available"]);

  assert.deepEqual((await request("mode", "guest")).body, { connected: false });
  await request("openai");
  await t.waitFor(() => assert.equal(development.model, "available"));
  assert.deepEqual((await request("mode", "guest")).body, { connected: true });
  assert.equal((await request("status", "guest")).code, 403);
});
