import { defineActor, v } from "@90percent/cueloop/server";

const title = v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(160));
const status = v.picklist(["Todo", "Doing", "Done"]);
const card = v.strictObject({ id: v.string(), title, status });

export const board = defineActor({
  name: "board",
  version: 1,
  state: v.strictObject({ title, cards: v.array(card) }),
  initial: (input) => ({ title: input.title ?? "Board", cards: [] }),
})
  .method("addCard", {
    description: "Add a card to the board",
    args: v.strictObject({ title }),
    example: { title: "Check the release" },
    apply(state, input) {
      state.cards.push({ id: crypto.randomUUID(), title: input.title, status: "Todo" });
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
  });
