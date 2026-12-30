import { defineActor, v } from "@90percent/cueloop/server";

import { priority, publication } from "./publication.js";

const title = v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(160));
const status = v.picklist(["Todo", "Doing", "Done"]);
const cardSchema = v.strictObject({
  id: v.string(),
  title,
  status,
  priority: v.optional(priority),
});

export const board = defineActor({
  name: "board",
  version: 1,
  state: v.strictObject({
    title,
    cards: v.array(cardSchema),
    release: v.optional(
      v.strictObject({
        version: v.number(),
        groups: v.optional(publication.entries.groups, () =>
          ["High", "Normal", "Low"].map((key) => ({ key, label: key })),
        ),
        next: publication.entries.next,
        source: publication.entries.source,
      }),
    ),
    sequence: v.optional(v.number()),
  }),
  initial: (input) => ({ title: input.title ?? "Board", cards: [] }),
})
  .method("addCard", {
    description: "Add a card to the board",
    args: v.strictObject({ title }),
    example: { title: "Check the release" },
    apply(state, input) {
      const entry = { id: crypto.randomUUID(), title: input.title, status: "Todo" };

      if (state.release) entry.priority = "Normal";

      state.cards.push(entry);
    },
  })
  .method("moveCard", {
    description: "Move a card to another column",
    args: v.strictObject({ id: v.string(), status }),
    example: { id: "card-1", status: "Done" },
    apply(state, input) {
      const current = state.cards.find((item) => item.id === input.id);

      if (!current) throw new Error("Card unavailable");

      current.status = input.status;
    },
  })
  .method("publish", {
    description: "Activate the preview for this board revision",
    permission: "publish",
    requiresPreview: true,
    args: publication,
    example: {
      runId: "preview-1",
      groups: ["High", "Normal", "Low"].map((key) => ({ key, label: key })),
      baseRevision: 1,
      source: "cards => ({ priorities: [], next: {High:'Low',Normal:'High',Low:'Normal'} })",
      priorities: [],
      next: { High: "Low", Normal: "High", Low: "Normal" },
    },
    apply(state, plan, context) {
      if (plan.baseRevision !== context.revision || state.cards.length !== plan.priorities.length)
        throw new Error("Stale preview");

      if (state.release) throw new Error("Roll back the active release first");

      state.cards.forEach((card, index) => {
        card.priority ??= plan.priorities[index];
      });
      state.sequence = (state.sequence ?? 0) + 1;
      state.release = {
        groups: plan.groups,
        version: state.sequence,
        source: plan.source,
        next: plan.next,
      };
    },
  })
  .method("cyclePriority", {
    description: "Advance a card through its published priorities",
    args: v.strictObject({ id: v.string() }),
    example: { id: "card-1" },
    available: (state) => Boolean(state.release),
    apply(state, { id }) {
      const card = state.cards.find((item) => item.id === id);

      if (!card || !state.release) throw new Error("Unavailable priority");

      card.priority = state.release.next[card.priority ?? "Normal"];
    },
  })
  .method("rollback", {
    description: "Restore the status view and retain all card data",
    permission: "owner",
    args: v.strictObject({ version: v.number() }),
    example: { version: 1 },
    apply(state, { version }) {
      if (state.release?.version !== version) throw new Error("Release changed");

      delete state.release;
    },
  });
