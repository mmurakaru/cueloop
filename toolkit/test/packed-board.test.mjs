import assert from "node:assert/strict";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { execFile, spawn } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { promisify } from "node:util";
import { build } from "esbuild";

const execute = promisify(execFile);

test("a clean install opens a board and preserves a card across host restarts", async (context) => {
  const project = await mkdtemp(join(tmpdir(), "cueloop-consumer-"));

  context.after(() => rm(project, { recursive: true, force: true }));
  const { stdout } = await execute("npm", ["pack", "--silent", "--pack-destination", project], {
    cwd: join(import.meta.dirname, ".."),
  });
  const archive = stdout.trim().split("\n").at(-1);

  await writeFile(join(project, "package.json"), '{"type":"module","private":true}');
  await execute("npm", ["install", "--no-audit", "--no-fund", "--prefer-offline", "./" + archive], {
    cwd: project,
  });
  await verifyInstallation(project);
  await cp(
    join(project, "node_modules/@90percent/cueloop/examples/board"),
    join(project, "board"),
    { recursive: true },
  );
  const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const libraries = ["react", "react-dom", "react-aria-components", "react-resizable-panels"].map(
    (name) => name + "@" + manifest.devDependencies[name],
  );

  await execute("npm", ["install", "--no-audit", "--no-fund", "--prefer-offline", ...libraries], {
    cwd: project,
  });
  const bundle = await build({
    absWorkingDir: project,
    entryPoints: ["board/client.jsx"],
    jsx: "automatic",
    platform: "browser",
    bundle: true,
    write: false,
    metafile: true,
  });

  for (const path of Object.keys(bundle.metafile.inputs)) {
    assert.doesNotMatch(path, /\/(server|kundi|cli)\//);
  }

  const moduleUrl = (file) => pathToFileURL(join(project, file)).href;

  await writeFile(
    join(project, "imports.js"),
    [
      'export { createCueloop } from "@90percent/cueloop";',
      'export { createServer,evaluatePreview } from "@90percent/cueloop/server";',
      'export { createSyncTextState } from "@90percent/cueloop/sync";',
      'export { kundi } from "@90percent/cueloop/kundi";',
    ].join("\n"),
  );
  const { createCueloop, createServer, evaluatePreview, createSyncTextState, kundi } = await import(
    moduleUrl("imports.js")
  );
  const { board } = await import(moduleUrl("board/actor.js"));
  const { workspaceAgent } = await import(moduleUrl("board/priority.js"));
  const options = { actors: [board], agent: kundi(), directory: join(project, "data"), port: 0 };

  assert.equal(createSyncTextState("Hello").text, "Hello");
  let saved;
  let sessionId;

  {
    using host = await createServer(options);
    using client = await createCueloop(host.connection);
    const session = await client.sessions.create({ title: "Release" });

    sessionId = session.id;
    await session.send("Track the launch");
    const handle = await client.actors.create("board", { id: "launch", sessionId });

    saved = await handle.call("addCard", { title: "Check the release" });
    assert.equal(saved.revision, 2);
    assert.equal(saved.state.cards[0].title, "Check the release");
    assert.ok(saved.state.cards[0].id);
  }
  const simulatedAgent = workspaceAgent(
    async () => `cards => ({
    groups: ["High","Normal","Low"].map(key=>({key,label:key})),
    priorities: cards.map(card => card.priority ?? "Normal"),
    next: { High: "Low", Normal: "High", Low: "Normal" }
  })`,
  );
  using restarted = await createServer({ ...options, execute: simulatedAgent });
  using reader = await createCueloop(restarted.connection);
  const chat = await reader.sessions.get(sessionId).get();

  assert.equal(chat.state.messages[0].body, "Track the launch");
  assert.equal(chat.state.messages[1].attachmentId, "launch");
  const { stdout: result } = await execute(
    join(project, "node_modules/.bin/cueloop"),
    ["api", "call", "actor.get", '{"actorId":"launch"}', "--json"],
    {
      cwd: project,
      env: {
        ...process.env,
        CUELOOP_URL: restarted.connection.url,
        CUELOOP_TOKEN: restarted.connection.token,
      },
    },
  );

  assert.deepEqual(JSON.parse(result), saved);
  await verifyDiscovery(reader, project);
  await verifySharedSession(reader, sessionId, createCueloop);
  await verifyPreviewIsolation(evaluatePreview);
  const previewHost = {
    ...options,
    execute: simulatedAgent,
    directory: join(project, "preview"),
  };

  await verifyPublication(previewHost, createServer, createCueloop);
  await verifyPendingPublication(previewHost, createServer, createCueloop);
  await verifyLiveRuns(previewHost, createServer, createCueloop);
});

async function verifyInstallation(project) {
  const installation = join(project, "node_modules/@90percent/cueloop");
  const metadata = JSON.parse(await readFile(join(installation, "package.json"), "utf8"));
  const executable = join(project, "node_modules/.bin/cueloop");
  const options = {
    cwd: project,
    env: { PATH: process.env.PATH, CUELOOP_HOME: join(project, "workspace"), PORT: "0" },
    timeout: 15000,
  };

  assert.equal(metadata.name, "@90percent/cueloop");
  assert.deepEqual(Object.keys(metadata.bin), ["cueloop"]);
  assert.deepEqual(Object.keys(metadata.exports).toSorted(), [
    ".",
    "./kundi",
    "./server",
    "./sync",
  ]);
  assert.deepEqual(metadata.publishConfig, { access: "public", tag: "alpha" });
  for (const script of ["preinstall", "install", "postinstall", "prepare"]) {
    assert.equal(metadata.scripts?.[script], undefined);
  }
  const version = await execute(executable, ["--version"], options);

  assert.equal(version.stdout.trim(), metadata.version);
  const workspace = spawn(executable, ["workspace"], {
    ...options,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const closed = once(workspace, "close");

  try {
    const lines = createInterface({ input: workspace.stdout });
    const { value } = await lines[Symbol.asyncIterator]().next();

    assert.match(value, /^Workspace ready at /);
    const response = await fetch(value.slice("Workspace ready at ".length), {
      signal: AbortSignal.timeout(5000),
    });

    assert.equal(response.status, 200);
    const page = await response.text();

    assert.match(page, /<title>.*cueloop/i);
    assert.match(page, /data-agent="offline"/);
    assert.doesNotMatch(page, /data-dev="true"|Use local example|Preview priorities/);
    const methods = await execute(executable, ["api", "list", "--json"], options);

    assert.ok(JSON.parse(methods.stdout).some((method) => method.name === "board.addCard"));
  } finally {
    workspace.kill();
    await closed;
  }
}

async function verifySharedSession(owner, sessionId, connect) {
  const session = owner.sessions.get(sessionId);
  const link = await session.share({ role: "participant", uses: 3, includeAttachments: true });
  const readOnly = await session.share({ role: "viewer", includeAttachments: true });
  using first = await connect({ invite: link.url });
  using second = await connect({ invite: link.url });
  using third = await connect({ invite: link.url });
  using viewer = await connect({ invite: readOnly.url });

  await assert.rejects(connect({ invite: readOnly.url }), { code: "invalid_invite" });
  const privateChat = await owner.sessions.create({ title: "Private" });

  await assert.rejects(first.sessions.get(privateChat.id).get(), { code: "forbidden" });
  const clients = [owner, first, second, third, viewer];
  const boards = clients.map((client) => client.actors.get("launch"));
  const revoked = [];
  const received = [];

  await Promise.all(
    boards.map((board, index) =>
      board.subscribe(
        (snapshot) => {
          received[index] = snapshot;
        },
        (error) => {
          if (error.code === "forbidden") revoked.push(index);
        },
      ),
    ),
  );
  assert.equal((await boards[0].presence()).length, 5);
  await assert.rejects(boards[4].call("addCard", { title: "Forbidden" }), { code: "forbidden" });
  await Promise.all(
    boards
      .slice(0, 4)
      .map((board, index) => board.call("addCard", { title: "Task " + index }, "add")),
  );
  await boards[1].call("addCard", { title: "Task 1" }, "add");
  const snapshots = await Promise.all(boards.map((board) => board.get()));

  assert.equal(snapshots[0].state.cards.length, 5);
  assert.deepEqual(received, snapshots);
  for (const snapshot of snapshots) assert.deepEqual(snapshot, snapshots[0]);

  const changes = await viewer.events.list("launch");

  assert.ok(changes.some((change) => change.by.id === second.principal.id));
  assert.equal(
    (await viewer.api.list()).some((method) => method.name === "board.addCard"),
    false,
  );
  const description = await first.api.describe("board.addCard");

  assert.equal(description.permission, "edit");
  assert.equal(description.version, 1);
  assert.deepEqual(description.example.args, { title: "Check the release" });
  assert.equal(description.inputSchema.type, "object");
  assert.equal(description.outputSchema.type, "object");
  await verifyLivePublication(clients, boards, received);
  const beforeRevocation = await boards[0].get();
  using reconnected = await connect(first.connection);

  assert.deepEqual(await reconnected.actors.get("launch").get(), beforeRevocation);
  await owner.permissions.revoke({ actorId: "launch", principal: first.principal });
  const latest = await boards[0].call("addCard", { title: "After revocation" });

  await Promise.all(clients.map((client) => client.server.info()));
  assert.deepEqual(revoked, [1]);
  assert.deepEqual(received[1], beforeRevocation);
  for (const index of [0, 2, 3, 4]) assert.deepEqual(received[index], latest);
  using denied = await connect(first.connection);

  await assert.rejects(denied.actors.get("launch").get(), { code: "forbidden" });
  await assert.rejects(denied.actors.get("launch").call("addCard", { title: "Task 1" }, "add"), {
    code: "forbidden",
  });
}

async function verifyLivePublication(clients, boards, received) {
  const [owner, editor] = clients;
  const [board, shared] = boards;
  const actorId = board.id;
  const runtime = { type: "agent", id: "runtime" };
  const initial = await board.get();

  await assert.rejects(shared.submit("Add priorities"), { code: "forbidden" });
  await owner.permissions.grant({
    actorId,
    principal: editor.principal,
    actions: ["read", "history", "edit", "prompt"],
  });
  await owner.permissions.grant({
    actorId,
    principal: runtime,
    actions: ["read", "publish." + initial.revision],
  });
  const run = await shared.submit("Add priorities");
  const result = await editor.runs.wait(actorId, run.id, AbortSignal.timeout(5000));

  assert.equal(result.status, "completed", result.output);
  const published = await board.get();
  const canCycle = async (client) =>
    (await client.api.list(actorId)).some((method) => method.name === "board.cyclePriority");

  assert.equal(published.state.release.version, 1);
  assert.equal(published.state.cards.length, initial.state.cards.length);
  assert.deepEqual(await Promise.all(clients.map(canCycle)), [true, true, true, true, false]);
  for (const snapshot of received) assert.deepEqual(snapshot, published);

  const id = initial.state.cards[0].id;

  await shared.call("cyclePriority", { id });
  const restored = await board.call("rollback", { version: 1 });

  assert.equal(restored.state.cards[0].priority, "High");
  assert.deepEqual(await Promise.all(clients.map(canCycle)), [false, false, false, false, false]);
  for (const snapshot of received) assert.deepEqual(snapshot, restored);
}

async function verifyPreviewIsolation(evaluate) {
  const signal = AbortSignal.timeout(3000);

  const input = JSON.parse('{"__proto__":{"label":"keep"},"title":"Launch"}');

  assert.deepEqual(
    await evaluate("value => Object.keys(value)", input, signal),
    Object.keys(input),
  );
  await assert.rejects(evaluate("() => process.env", [], signal), { code: "preview_denied" });
  await assert.rejects(evaluate("() => fetch('https://example.invalid')", [], signal), {
    code: "preview_denied",
  });
  const cancellation = new AbortController();
  const runaway = evaluate("() => {while(true){}}", [], cancellation.signal);

  cancellation.abort();
  await assert.rejects(runaway, { name: "AbortError" });
  await assert.rejects(evaluate("() => {while(true){}}", [], signal), { code: "preview_denied" });
}

async function verifyPublication(options, start, connect) {
  const actorId = "release";
  const canCycle = async (client) =>
    (await client.api.list(actorId)).some((method) => method.name === "board.cyclePriority");

  {
    using host = await start(options);
    using client = await connect(host.connection);
    const board = await client.actors.create("board", { id: actorId });
    const saved = await board.call("addCard", { title: "Review" });
    const preview = async () => {
      const run = await board.submit("Add priorities");
      const result = await client.runs.wait(actorId, run.id, AbortSignal.timeout(5000));

      assert.equal(result.status, "completed", result.output);

      return JSON.parse(result.output);
    };
    const plan = await preview();

    assert.deepEqual(plan.priorities, ["Normal"]);
    assert.deepEqual(await board.get(), saved);
    assert.equal(await canCycle(client), false);
    await assert.rejects(board.call("publish", { ...plan, priorities: ["Low"] }), {
      code: "conflict",
    });
    const edited = await board.call("addCard", { title: "Publish" });

    await assert.rejects(board.call("publish", plan));
    assert.deepEqual(await board.get(), edited);
    await client.permissions.grant({
      actorId,
      principal: { type: "agent", id: "runtime" },
      actions: ["read", "publish." + edited.revision],
    });
    await preview();
    assert.equal(await canCycle(client), true);
    const changed = await board.call("cyclePriority", { id: saved.state.cards[0].id }, "cycle");

    assert.equal(changed.state.cards[0].priority, "High");
    assert.deepEqual(
      await board.call("cyclePriority", { id: saved.state.cards[0].id }, "cycle"),
      changed,
    );
    await board.call("addCard", { title: "After publication" });
    await board.call("rollback", { version: 1 });
    await assert.rejects(board.call("cyclePriority", { id: saved.state.cards[0].id }), {
      code: "method_not_found",
    });
  }
  using restarted = await start(options);
  using reader = await connect(restarted.connection);
  const restored = await reader.actors.get(actorId).get();

  assert.equal(await canCycle(reader), false);
  assert.equal(restored.state.cards[0].priority, "High");
  assert.equal(restored.state.cards[2].title, "After publication");
  assert.equal((await reader.events.list(actorId)).at(-1).method, "board.rollback");
}

async function verifyDiscovery(client, project) {
  const executable = join(project, "node_modules/.bin/cueloop");
  const environment = {
    ...process.env,
    CUELOOP_TOKEN: client.connection.token,
    CUELOOP_URL: client.connection.url,
  };
  const options = { cwd: project, env: environment };
  const description = await client.api.describe("board.addCard");
  const { stdout } = await execute(
    executable,
    ["api", "describe", "board.addCard", "--json"],
    options,
  );

  assert.deepEqual(JSON.parse(stdout), description);
  const child = spawn(executable, ["mcp"], {
    ...options,
    stdio: ["pipe", "pipe", "inherit"],
    timeout: 10000,
  });
  const messages = createInterface({ input: child.stdout })[Symbol.asyncIterator]();

  async function request(id, method, parameters) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params: parameters }) + "\n");
    const { value } = await messages.next();
    const response = JSON.parse(value);

    assert.equal(response.id, id);
    assert.equal(response.error, undefined);

    return response.result;
  }
  try {
    await request(1, "initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "consumer", version: "1.0.0" },
    });
    child.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n",
    );
    const response = await request(2, "tools/call", {
      name: "cueloop_describe",
      arguments: { method: "board.addCard" },
    });

    assert.deepEqual(JSON.parse(response.content[0].text), description);
  } finally {
    child.stdin.end();
    child.kill();
  }
}

async function verifyPendingPublication(options, start, connect) {
  let ready;
  const requestApproval = async (input) => {
    const decision = input.approve({ command: "pwd", directory: "." });

    ready.resolve();

    if (!(await decision)) throw new Error("Denied");

    return options.execute(input);
  };
  using host = await start({ ...options, execute: requestApproval });
  using owner = await connect(host.connection);
  const board = await owner.actors.create("board", { id: "decisions" });
  const initial = await board.call("addCard", { title: "Verify" });
  const actorId = board.id;
  const principal = { type: "agent", id: "runtime" };
  const invite = await board.share({ role: "viewer" });
  using viewer = await connect({ invite: invite.url });

  async function submit() {
    ready = Promise.withResolvers();
    const run = await board.submit("Add priorities");

    await Promise.race([
      ready.promise,
      new Promise((_, reject) =>
        AbortSignal.timeout(5000).addEventListener("abort", () => reject(new Error("No approval"))),
      ),
    ]);
    const [request] = await owner.approvals.list();

    assert.equal(request.runId, run.id);

    return request;
  }

  await owner.permissions.grant({
    actorId,
    principal,
    actions: ["read", "publish." + initial.revision],
  });
  const first = await submit();

  await assert.rejects(viewer.approvals.decide(first.id, true), { code: "forbidden" });
  await assert.rejects(viewer.runs.cancel(actorId, first.runId), { code: "forbidden" });
  await owner.runs.cancel(actorId, first.runId);
  assert.deepEqual(await owner.approvals.list(), []);
  assert.equal((await owner.runs.get(actorId, first.runId)).status, "cancelled");
  const second = await submit();

  await owner.permissions.revoke({ actorId, principal });
  await owner.approvals.decide(second.id, true);
  const result = await owner.runs.wait(actorId, second.runId, AbortSignal.timeout(5000));

  assert.equal(result.status, "completed");
  assert.deepEqual(await board.get(), initial);
  const plan = JSON.parse(result.output);
  const published = await board.call("publish", plan, "publish-once");

  assert.equal(published.state.release.version, 1);
  assert.deepEqual(await board.call("publish", plan, "publish-once"), published);
  assert.deepEqual(await board.get(), published);
}

async function verifyLiveRuns(options, start, connect) {
  const answer = Promise.withResolvers();
  const rendering = Promise.withResolvers();
  const contexts = [];
  const html = "<!doctype html><html>" + "x".repeat(5000) + "</html>";

  async function generate(input) {
    contexts.push(input.recentPrompts);

    if (input.text === "Render") {
      input.progress("<!doc");
      input.progress(html.slice(5, 32));
      input.progress(html.slice(32));
      rendering.resolve();

      return answer.promise;
    }

    if (input.text === "Stop") {
      input.progress("Preparing ");
      input.progress("an answer");
      await input.approve({ directory: ".", command: "pwd" });

      return "Stopped";
    }

    return "Done";
  }
  using server = await start({ ...options, execute: generate });
  using client = await connect(server.connection);
  const app = await client.artifacts.create({
    title: "App",
    mediaType: "text/html",
    content: "<html></html>",
  });
  const id = app.id;
  const link = await app.share({ role: "viewer" });
  using viewer = await connect({ invite: link.url });
  const first = await app.submit("Render");
  const signal = AbortSignal.timeout(5000);

  await rendering.promise;
  const [active] = await client.runs.activity(id);

  assert.equal(active.generatingApp, true);
  assert.equal(active.output, undefined);
  assert.equal((await client.runs.get(id, first.id)).output, html.slice(-4096));
  const abort = new AbortController();
  const abandoned = client.runs.wait(id, first.id, abort.signal);
  const waiting = client.runs.wait(id, first.id, signal);
  const revoked = assert.rejects(viewer.runs.wait(id, first.id, signal), { code: "forbidden" });

  // Read over both sockets to confirm the earlier waits reached the server.
  await Promise.all([client.runs.activity(id), viewer.runs.activity(id)]);
  abort.abort();
  await assert.rejects(abandoned, { name: "AbortError" });
  await client.permissions.revoke({ actorId: id, principal: viewer.principal });
  answer.resolve(html);
  await revoked;
  assert.equal((await waiting).output, html);
  assert.equal((await client.runs.list(id))[0].output, html);
  assert.equal((await client.runs.activity(id))[0].output, undefined);
  await assert.rejects(viewer.runs.activity(id), { code: "forbidden" });

  const stop = await app.submit("Stop");
  const cancelled = client.runs.wait(id, stop.id, signal);

  assert.equal((await client.runs.activity(id))[0].output, "Preparing an answer");
  await client.runs.cancel(id, stop.id);
  assert.equal((await cancelled).status, "cancelled");

  const messages = ["old", "a".repeat(600), "middle", "recent", "final"];
  const jobs = await Promise.all(messages.map((message) => app.submit(message)));

  await Promise.all(jobs.map((job) => client.runs.wait(id, job.id, signal)));
  assert.deepEqual(contexts[2], ["Render"]);
  assert.deepEqual(contexts.at(-1), ["a".repeat(500), "middle", "recent"]);
  assert.equal((await client.runs.activity(id))[0].output, "Done");
}
