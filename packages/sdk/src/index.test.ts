import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DaemonServer } from "@cueloop/daemon";
import { Effect, Layer } from "effect";
import { Cueloop, CueloopReviewer, createCueloop } from "./index";

test("a second client comments on a live Thread without owner privileges", async () => {
  const home = mkdtempSync(join(tmpdir(), "cueloop-sdk-"));
  const server = new DaemonServer({ home, idleExitMs: 0 });

  server.start();
  try {
    using owner = await createCueloop({ home, autostart: false });
    using reviewer = await createCueloop({
      home,
      autostart: false,
      role: "collaborator",
      author: "Maya",
    });
    const thread = await owner.create({
      type: "plan",
      content: "# Deploy\n\nShip on Friday.\n\nShip in stages.",
    });
    const peer = reviewer.join(thread.id);
    const initial = Promise.withResolvers<void>();
    const update = Promise.withResolvers<string>();
    const stop = thread.subscribe(
      (snapshot) => {
        const comment = snapshot.annotations[0];

        if (comment) update.resolve(comment.body);
        else initial.resolve();
      },
      (error) => {
        initial.reject(error);
        update.reject(error);
      },
    );

    await initial.promise;
    expect("create" in reviewer).toBe(false);
    expect("sync" in peer).toBe(false);
    await expect(peer.comment("Ship", "Which one?")).rejects.toThrow("ambiguous");
    await expect(peer.comment("Monday", "Missing")).rejects.toThrow("not found");
    await peer.comment("Friday", "Who is on call?");
    expect(await update.promise).toBe("Who is on call?");
    stop();
    expect((await thread.get()).annotations).toMatchObject([
      { author: "Maya", anchor: { quote: "Friday", prefix: "Ship on ", suffix: "." } },
    ]);
  } finally {
    server.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test("Effect reviewers can observe and annotate a Thread with review permissions", async () => {
  const home = mkdtempSync(join(tmpdir(), "cueloop-review-"));
  const server = new DaemonServer({ home, idleExitMs: 0 });
  const connections = Layer.merge(
    Cueloop.layer({ home, autostart: false }),
    CueloopReviewer.layer({ home, role: "collaborator", author: "Maya", autostart: false }),
  );

  const program = Effect.gen(function* () {
    const owner = yield* Cueloop;
    const reviewer = yield* CueloopReviewer;
    const thread = yield* owner.threads.create({ type: "plan", content: "Ship on Friday." });
    const peer = reviewer.threads.join(thread.id);
    const ready = Promise.withResolvers<void>();
    const update = Promise.withResolvers<string>();

    expect("create" in reviewer.threads).toBe(false);
    expect("prompt" in peer).toBe(false);
    expect("sync" in peer).toBe(false);

    yield* peer.subscribe(
      (snapshot) => {
        const comment = snapshot.annotations[0];

        if (comment) update.resolve(comment.body);
        else ready.resolve();
      },
      (error) => {
        ready.reject(error);
        update.reject(error);
      },
    );

    yield* Effect.promise(() => ready.promise);
    yield* peer.comment("Friday", "Who is on call?");
    expect(yield* Effect.promise(() => update.promise)).toBe("Who is on call?");

    const snapshot = yield* owner.threads.join(thread.id).get();
    const [comment] = snapshot.annotations;

    expect(comment).toMatchObject({ author: "Maya", anchor: { quote: "Friday" } });

    if (!comment) throw new Error("Missing comment");

    yield* thread.annotate(comment.anchor, "I am on call.");
    expect((yield* peer.get()).annotations.map((entry) => entry.body)).toEqual([
      "Who is on call?",
      "I am on call.",
    ]);
  });

  server.start();
  try {
    await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(connections)));
  } finally {
    server.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
