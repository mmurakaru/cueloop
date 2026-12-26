import { test } from "node:test";
import assert from "node:assert/strict";

import { editApplication } from "../examples/board/application.js";
import { workspaceAgent } from "../examples/board/priority.js";

const source = "<html><style>body{color:blue}</style><body>hello aaa</body></html>";
const snapshot = {
  kind: "artifact",
  id: "app",
  revision: 5,
  state: { mediaType: "text/html", content: source },
};

function applicationRequest(output, status = "completed") {
  const calls = [];
  const client = {
    actors: { get: () => ({ submit: () => ({ id: "one" }) }) },
    runs: { wait: () => ({ status, output }) },
    api: {
      call(method, request) {
        assert.equal(method, "artifact.publish");
        assert.equal(request.expectedRevision, snapshot.revision);
        assert.equal(request.actorId, snapshot.id);
        calls.push(request.args.content);
      },
    },
  };

  return { calls, response: editApplication(client, snapshot, "Edit", () => {}) };
}

test("app questions and edits get the current source, live data and recent prompts in isolation", async () => {
  const input = await workspaceAgent(async (request) => request)({
    snapshot,
    text: "Update the label",
    recentPrompts: ["Change the color"],
    inspectApps: async () => [{ id: "app", text: "visible", state: { items: 2 } }],
  });

  assert.equal(input.isolated, true);
  assert.match(input.text, /"edits"/);
  assert.match(input.text, /"answer"/);
  assert.match(input.text, /"state":\{"items":2\}/);
  assert.deepEqual(JSON.parse(input.text.split("\n").at(-1)), {
    earlier: ["Change the color"],
    source,
    request: "Update the label",
  });
});

test("compact edits are atomic, literal and relative to the original version", async () => {
  const edits = [
    { find: "hello", replace: "$&" },
    { find: "blue", replace: "hello" },
  ];
  const { calls, response } = applicationRequest(JSON.stringify({ edits }));

  assert.equal(await response, "Updated to version 6.");
  assert.deepEqual(calls, ["<html><style>body{color:hello}</style><body>$& aaa</body></html>"]);
});

test("questions, cancellations and unchanged documents leave the current app running", async () => {
  const question = applicationRequest(JSON.stringify({ answer: "Two items" }));

  assert.equal(await question.response, "Two items");
  assert.deepEqual(question.calls, []);
  const stopped = applicationRequest("partial", "cancelled");

  await assert.rejects(stopped.response, /Stopped/);
  assert.deepEqual(stopped.calls, []);
  const unchanged = applicationRequest(source);

  assert.equal(await unchanged.response, "No changes needed.");
  assert.deepEqual(unchanged.calls, []);
});

test("invalid or ambiguous edits never publish a partial revision", async () => {
  const valid = { find: "hello", replace: "hi" };
  const invalid = [
    { edits: [valid, { find: "missing", replace: "here" }] },
    { edits: [valid, { find: "aa", replace: "a" }] },
    { edits: [valid, { find: "ello", replace: "here" }] },
    { edits: [valid, { find: "</html>", replace: "" }] },
    { edits: [valid, { find: "", replace: "here" }] },
    { edits: [{ find: "hello", replace: "a".repeat(63950) }] },
    { edits: [valid], answer: "Hi" },
    { edits: [] },
    { edits: Array.from({ length: 41 }, () => valid) },
  ];

  await Promise.all(
    invalid.map(async (value) => {
      const { calls, response } = applicationRequest(JSON.stringify(value));

      await assert.rejects(response);
      assert.deepEqual(calls, []);
    }),
  );
});

test("complete HTML answers still publish large rewrites", async () => {
  const document = "<html><body>Updated</body></html>";
  const { calls, response } = applicationRequest(document);

  await response;
  assert.deepEqual(calls, [document]);
});
