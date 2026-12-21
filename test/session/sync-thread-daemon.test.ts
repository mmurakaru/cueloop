import { recoverTestSyncDeletedThread } from "../helpers/sync-thread-delete";
import { runTestSyncDiffReview } from "../helpers/sync-thread-diff";
import { exerciseTestSyncThreadSharing } from "../helpers/sync-thread-sharing";
import {
  createTestSyncThreadDrafts,
  readTestPendingSyncThreadDraft,
} from "../helpers/sync-thread-drafts";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { Effect } from "effect";
import { Cueloop, createCueloop, type SyncOptions } from "@cueloop/sdk";
import { DaemonServer } from "@cueloop/daemon";
import { DaemonClient } from "@cueloop/daemon/client";
import { createSyncClient } from "@cueloop/sync";
import { submitSyncOperation } from "@cueloop/sync/operations";
import { syncThreadSchema } from "@cueloop/daemon/sync-thread-schema";
import { syncThreadQueries } from "@cueloop/daemon/sync-thread-queries";
import { syncThreadMutators } from "@cueloop/daemon/sync-thread-mutators";
import {
  syncThreadOperations,
  prepareSyncThreadImport,
} from "@cueloop/daemon/sync-thread-protocol";
import { lookupSyncThreadOperation } from "@cueloop/daemon/sync-thread-import-client";
import { runHarnessBridge } from "@cueloop/adapters/harness-bridge";
import { createTestSyncStack } from "../helpers/sync-stack";

async function retryTestRetainedSyncCommand(
  owner: DaemonClient,
  threadIdentifier: string,
  command: Awaited<ReturnType<typeof readTestPendingSyncThreadDraft>>,
) {
  const retained = (await owner.sessionSyncDrafts(threadIdentifier)).find(
    (draft) => draft.draftIdentifier === command.draftIdentifier,
  );

  if (!retained) return;

  expect(retained.status).not.toBe("draft");
  expect(retained.operationIdentifier).toBe(command.operation.operationIdentifier);
  await owner.sessionSyncRetry(threadIdentifier, retained.draftIdentifier);
}

async function importWithPromises(home: string, id: string, connection: SyncOptions) {
  using loop = await createCueloop({ home, autostart: false });

  return await loop.threads.join(id).sync(connection);
}

function importWithEffect(home: string, id: string, connection: SyncOptions) {
  const program = Effect.gen(function* () {
    const loop = yield* Cueloop;

    return yield* loop.threads.join(id).sync(connection);
  });

  return Effect.runPromise(program.pipe(Effect.provide(Cueloop.layer({ home, autostart: false }))));
}

test.skipIf(process.env.CUELOOP_RUN_SYNC !== "1").each([
  ["pending", importWithPromises],
  ["confirmed", importWithEffect],
] as const)(
  "native daemon import retains adapter delivery across restart with a %s command receipt",
  async (receiptAtShutdown, importThread) => {
    const stack = await createTestSyncStack({
      application: "thread",
      collaborator: true,
      interceptMutations: true,
    });
    const home = join(stack.directory, "owner");
    const credentialVariable = `CUELOOP_SYNC_TEST_${crypto.randomUUID().replaceAll("-", "_")}`;
    let enabled = true;
    let server = new DaemonServer({
      home,
      idleExitMs: 0,
      sync: { enabledForThread: () => enabled },
    });
    let owner: DaemonClient | undefined;
    let peer: DaemonClient | undefined;
    const reader = createSyncClient({
      schema: syncThreadSchema,
      mutators: syncThreadMutators,
      cacheURL: stack.cacheURL,
      userID: stack.userID,
      auth: stack.auth,
      kvStore: "mem",
      storageKey: stack.storageKey,
      context: { actorIdentifier: stack.userID },
    });

    process.env[credentialVariable] = stack.auth;
    server.start();

    try {
      const [workspace] = await reader.run(syncThreadQueries.workspaces({ pageSize: 1 }), {
        type: "complete",
      });

      if (!workspace) throw new Error("Sync daemon test requires its workspace");

      owner = await DaemonClient.connect({ home });
      const thread = await owner.sessionCreate(
        { repoRoot: stack.directory, branch: "main" },
        { type: "plan", content: "Original plan", meta: { title: "Native imported Thread" } },
      );
      const binding = await owner.harnessBind(thread.id, "claude-code", "sync-owner-test");
      const connection = {
        authorityURL: stack.authorityURL,
        cacheURL: stack.cacheURL,
        workspaceIdentifier: workspace.id,
        actorIdentifier: stack.userID,
        authenticationTokenEnvironment: credentialVariable,
      };
      const imported = await importThread(home, thread.id, connection);

      expect(thread.id).toBe(imported.id);
      expect(() => server.core.sessionSetWorkingCopy(thread.id, "Competing local edit")).toThrow(
        "authority",
      );
      peer = await DaemonClient.connect({
        home,
        role: "collaborator",
        author: "verified-ssh-author",
      });
      const commented = await peer.sessionAnnotate(thread.id, {
        id: "ssh-comment",
        kind: "comment",
        author: "forged-owner",
        body: "Review from an SSH collaborator",
        anchor: { quote: "Original", prefix: "", suffix: " plan" },
      });

      expect(
        commented.annotations.find((annotation) => annotation.id === "ssh-comment")?.author,
      ).toBe("verified-ssh-author");
      await expect(peer.sessionSendMessage(thread.id, "approved", "Unauthorized")).rejects.toThrow(
        "cannot call",
      );
      const edited = await owner.sessionSetWorkingCopy(
        thread.id,
        "Reviewed through the existing socket API",
      );

      expect(edited.workingCopy).toBe("Reviewed through the existing socket API");
      const lostAcknowledgement = stack.pauseNextMutation();
      const interruptedComment = owner
        .sessionAnnotate(thread.id, {
          id: "accepted-before-owner-restart",
          kind: "comment",
          author: stack.userID,
          body: "Retain this operation identity",
          anchor: { quote: "Reviewed", prefix: "", suffix: " through the existing socket API" },
        })
        .catch(() => undefined);

      await lostAcknowledgement.received;
      const savedCommand = await readTestPendingSyncThreadDraft({
        home,
        contentMarker: "accepted-before-owner-restart",
        connection: {
          authorityURL: stack.authorityURL,
          cacheURL: stack.cacheURL,
          actorIdentifier: stack.userID,
        },
      });

      lostAcknowledgement.forward();
      await lostAcknowledgement.processed;

      if (receiptAtShutdown === "confirmed") {
        const settledComment = await interruptedComment;

        expect(
          settledComment?.annotations.some(
            (annotation) => annotation.id === "accepted-before-owner-restart",
          ),
        ).toBe(true);
      }

      owner.close();
      peer.close();
      await server.shutdown();
      await interruptedComment;
      const [persistedMetadata] = await reader.run(
        syncThreadQueries.threads({ workspaceIdentifier: workspace.id, pageSize: 10 }),
        { type: "complete" },
      );

      if (!persistedMetadata)
        throw new Error("Interrupted draft fixture requires its imported Thread metadata");

      const interruptedDrafts = await createTestSyncThreadDrafts({
        authority: stack.authority,
        home,
        threadIdentifier: thread.id,
        expectedVersion: 4,
        submitted: receiptAtShutdown === "pending",
        connection: {
          authorityURL: stack.authorityURL,
          cacheURL: stack.cacheURL,
          actorIdentifier: stack.userID,
          workspaceIdentifier: workspace.id,
          recordIdentifier: persistedMetadata.id,
        },
      });

      await stack.restartAuthority();
      enabled = false;
      server = new DaemonServer({ home, idleExitMs: 0, sync: { enabledForThread: () => enabled } });
      server.start();
      owner = await DaemonClient.connect({ home });

      expect((await owner.sessionGet(thread.id)).workingCopy).toBe(edited.workingCopy);
      await expect(owner.sessionSetWorkingCopy(thread.id, "Flag-off fork")).rejects.toThrow(
        "read-only",
      );
      const unsubmitted = (await owner.sessionSyncDrafts(thread.id)).find(
        (draft) => draft.draftIdentifier === interruptedDrafts.retryIdentifier,
      );

      expect(unsubmitted?.status).toBe(receiptAtShutdown === "pending" ? "pending" : "draft");

      if (receiptAtShutdown === "pending")
        expect(unsubmitted?.operationIdentifier).toBe(
          interruptedDrafts.operation.operationIdentifier,
        );

      expect(unsubmitted?.content).toContain("Recovered unsent title");
      await owner.sessionSyncDiscard(thread.id, interruptedDrafts.discardIdentifier);
      enabled = true;
      await owner.sessionSyncResume(thread.id);
      await retryTestRetainedSyncCommand(owner, thread.id, savedCommand);

      expect(
        await lookupSyncThreadOperation({
          authorityURL: stack.authorityURL,
          authenticationToken: stack.auth,
          operation: savedCommand.operation,
        }),
      ).toMatchObject({
        status: "accepted",
        operationIdentifier: savedCommand.operation.operationIdentifier,
        workspaceIdentifier: savedCommand.operation.workspaceIdentifier,
      });
      expect(
        (await owner.sessionGet(thread.id)).annotations.filter(
          (annotation) => annotation.id === "accepted-before-owner-restart",
        ),
      ).toHaveLength(1);
      await owner.sessionSyncRetry(thread.id, interruptedDrafts.retryIdentifier);
      expect((await owner.sessionGet(thread.id)).artifact.meta.title).toBe(
        "Recovered unsent title",
      );
      expect(await owner.sessionSyncDrafts(thread.id)).toEqual([]);

      const waiting = owner.sessionWait(thread.id, 30000);
      const sent = await owner.sessionSendMessage(
        thread.id,
        "approved",
        "Ship this plan",
        undefined,
        "stable-native-message",
      );

      const nativeMessage = sent.message;

      if (!nativeMessage?.id)
        throw new Error("Imported Thread must receive an identified native Message");

      const messageIdentifier = nativeMessage.id;

      expect(await waiting).toMatchObject({ message: { id: messageIdentifier } });

      const pending = await runHarnessBridge(
        { operation: "pending", harness: "claude-code", harnessSessionId: "sync-owner-test" },
        home,
      );

      if (pending.operation !== "pending" || !pending.deliveries[0])
        throw new Error("Imported Thread must release a native adapter delivery after acceptance");

      expect(pending.deliveries).toHaveLength(1);
      expect(pending.deliveries[0].message.id).toBe(messageIdentifier);
      await runHarnessBridge(
        {
          operation: "ack",
          bindingId: binding.id,
          deliveryId: pending.deliveries[0].deliveryId,
          messageId: messageIdentifier,
        },
        home,
      );
      const replayed = await owner.sessionSendMessage(
        thread.id,
        "approved",
        "Ship this plan",
        undefined,
        "stable-native-message",
      );

      expect(replayed.message).toMatchObject({ id: messageIdentifier });
      expect(await owner.deliveryPending(binding.id)).toEqual([]);
      const [metadata] = await reader.run(
        syncThreadQueries.threads({ workspaceIdentifier: workspace.id, pageSize: 10 }),
        { type: "complete" },
      );

      if (!metadata) throw new Error("Imported Thread must retain its authority metadata");

      const replay = syncThreadOperations.command.create({
        authority: stack.authority,
        workspaceIdentifier: workspace.id,
        arguments: {
          recordIdentifier: metadata.id,
          expectedVersion: 1,
          method: "session.sendMessage",
          parameters: {
            id: thread.id,
            outcome: "approved",
            summary: "Ship this plan",
            operationId: "stable-native-message",
          },
        },
      });
      const receipt = await submitSyncOperation({
        operation: replay,
        submit: (operation) => reader.mutate(syncThreadMutators.thread.command(operation)),
        lookup: (operation) =>
          lookupSyncThreadOperation({
            authorityURL: stack.authorityURL,
            authenticationToken: stack.auth,
            operation,
          }),
      });

      expect(receipt.status).toBe("accepted");
      const fork = await owner.sessionFork(thread.id);

      expect(fork.id).not.toBe(thread.id);
      expect(fork.parentSessionId).toBe(thread.id);
      const recoveredDeletion = await recoverTestSyncDeletedThread({
        server,
        client: owner,
        home,
        threadIdentifier: fork.id,
        gate: stack.pauseNextMutation(),
      });

      server = recoveredDeletion.server;
      owner = recoveredDeletion.client;
      expect((await owner.sessionList()).map((item) => item.id)).not.toContain(fork.id);
      expect((await owner.sessionGet(thread.id)).message).toMatchObject({ id: messageIdentifier });
      const recoveryThread = await owner.sessionCreate(
        { repoRoot: stack.directory, branch: "main" },
        { type: "plan", content: "Retained after a rejected import", meta: {} },
      );
      const recoveryConnection = {
        authorityURL: stack.authorityURL,
        cacheURL: stack.cacheURL,
        workspaceIdentifier: workspace.id,
        actorIdentifier: stack.userID,
        authenticationTokenEnvironment: credentialVariable,
      };
      const recoveryUpload = await prepareSyncThreadImport({
        authority: stack.authority,
        workspaceIdentifier: workspace.id,
        thread: recoveryThread,
      });
      const expired = {
        ...recoveryUpload,
        operation: syncThreadOperations.import.create({
          authority: stack.authority,
          workspaceIdentifier: workspace.id,
          arguments: recoveryUpload.operation.arguments,
          now: () => Date.now() - 600000,
        }),
      };

      server.core.sessionFenceForSync({
        id: recoveryThread.id,
        snapshot: recoveryUpload.snapshot,
        connection: {
          ...recoveryConnection,
          recordIdentifier: recoveryUpload.operation.arguments.recordIdentifier,
        },
        upload: JSON.stringify(expired),
      });
      await expect(owner.sessionSyncResume(recoveryThread.id)).rejects.toThrow("rejected");
      expect(() =>
        server.core.sessionSetWorkingCopy(recoveryThread.id, "Unfenced rejected import"),
      ).toThrow("authority");
      const retried = await owner.sessionSyncImport(recoveryThread.id, recoveryConnection);

      expect(retried.id).toBe(recoveryThread.id);
      expect(retried.artifact.content).toBe("Retained after a rejected import");
      const sharedThread = await owner.sessionSetTitle(recoveryThread.id, "Shared sync review");
      const sharing = await exerciseTestSyncThreadSharing({
        client: owner,
        home,
        thread: sharedThread,
      });

      expect(sharing.sharedComment?.author).toMatch(/^SHA256:/);
      expect(sharing.merged.id).toBe(sharedThread.id);
      expect(sharing.republishedThread.id).toBe(sharedThread.id);
      expect(
        sharing.republishedThread.annotations.find(
          (annotation) => annotation.id === sharing.sharedComment?.id,
        )?.body,
      ).toBe("SSH feedback for the synced Thread");
      await runTestSyncDiffReview({
        client: owner,
        connection: recoveryConnection,
        inspect: (diffThread) => {
          expect(diffThread.artifact.content).toContain("+second owner diff");
          expect(() =>
            server.core.sessionSetWorkingCopy(diffThread.id, "Competing captured diff"),
          ).toThrow("authority");
        },
      });
    } finally {
      owner?.close();
      peer?.close();
      await server.shutdown();
      await reader.close();
      delete process.env[credentialVariable];
      await stack.close();
    }
  },
  120000,
);
