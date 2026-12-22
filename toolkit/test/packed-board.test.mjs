import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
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
  await cp(
    join(project, "node_modules/@90percent/cueloop/examples/board"),
    join(project, "board"),
    { recursive: true },
  );
  const bundle = await build({
    absWorkingDir: project,
    entryPoints: ["board/client.js"],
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
      'export { createServer } from "@90percent/cueloop/server";',
      'export { createSyncTextState } from "@90percent/cueloop/sync";',
      'export { kundi } from "@90percent/cueloop/kundi";',
    ].join("\n"),
  );
  const { createCueloop, createServer, createSyncTextState, kundi } = await import(
    moduleUrl("imports.js")
  );
  const { board } = await import(moduleUrl("board/actor.js"));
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
  using restarted = await createServer(options);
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
  await verifySharedSession(reader, sessionId, createCueloop);
});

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
  using reconnected = await connect(first.connection);

  assert.deepEqual(await reconnected.actors.get("launch").get(), snapshots[0]);
  await owner.permissions.revoke({ actorId: "launch", principal: first.principal });
  const latest = await boards[0].call("addCard", { title: "After revocation" });

  await Promise.all(clients.map((client) => client.server.info()));
  assert.deepEqual(revoked, [1]);
  assert.deepEqual(received[1], snapshots[1]);
  for (const index of [0, 2, 3, 4]) assert.deepEqual(received[index], latest);
  using denied = await connect(first.connection);

  await assert.rejects(denied.actors.get("launch").get(), { code: "forbidden" });
  await assert.rejects(denied.actors.get("launch").call("addCard", { title: "Task 1" }, "add"), {
    code: "forbidden",
  });
}
