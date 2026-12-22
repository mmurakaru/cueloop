import * as v from "valibot";
import { createSyncTextState, mergeSyncTextUpdate, SyncTextUpdateSchema } from "../sync.js";
import { reject } from "../protocol.js";
import { defineActor, identifier, natural, principal, text, title } from "./contracts.js";

const counter = defineActor({
  name: "counter",
  version: 1,
  state: v.strictObject({ count: natural }),
  initial: () => ({ count: 0 }),
}).method("increment", {
  description: "Increase a shared counter",
  args: v.strictObject({ amount: v.pipe(natural, v.minValue(1)) }),
  example: { amount: 1 },
  apply(state, input) {
    state.count += input.amount;
  },
});

const document = defineActor({
  name: "document",
  version: 1,
  state: v.strictObject({ encoded: v.string(), text: v.string() }),
  initial(input) {
    const initial = createSyncTextState(v.parse(v.optional(v.string(), ""), input.text));

    return { encoded: initial.state, text: initial.text };
  },
}).method("update", {
  description: "Merge a Yjs text update",
  args: v.strictObject({ update: SyncTextUpdateSchema }),
  example: { update: "AAA=" },
  apply(state, input) {
    const merged = mergeSyncTextUpdate({ state: state.encoded, update: input.update });

    state.encoded = merged.state;
    state.text = merged.text;
  },
});

const artifact = defineActor({
  name: "artifact",
  version: 1,
  state: v.strictObject({ title, mediaType: title, content: text }),
  initial(input) {
    return v.parse(v.strictObject({ title, mediaType: title, content: text }), input);
  },
}).method("publish", {
  description: "Publish new content",
  permission: "publish",
  args: v.strictObject({ content: text }),
  example: { content: "Draft" },
  apply(state, input) {
    state.content = input.content;
  },
});

const message = v.strictObject({
  id: identifier,
  author: principal,
  body: text,
  replyTo: v.nullable(identifier),
  attachmentId: v.optional(identifier),
});
export const conversation = v.strictObject({ title, messages: v.array(message) });

function discussion(name: string) {
  return defineActor({
    name,
    version: 1,
    state: conversation,
    initial: (input) => ({ title: v.parse(title, input.title), messages: [] }),
  }).method("send", {
    description: "Send an attributed message or reply",
    args: v.strictObject({ body: text, replyTo: v.optional(identifier) }),
    example: { body: "Ready" },
    apply(state, input, context) {
      if (input.replyTo && !state.messages.some((item) => item.id === input.replyTo))
        reject("not_found", "Missing parent message");

      state.messages.push({
        id: crypto.randomUUID(),
        author: context.principal,
        body: input.body,
        replyTo: input.replyTo ?? null,
      });
    },
  });
}
export const builtins = [counter, document, artifact, discussion("thread"), discussion("session")];
