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
});
