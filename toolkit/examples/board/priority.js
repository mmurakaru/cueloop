import { evaluatePreview, v } from "@90percent/cueloop/server";

export const priority = v.picklist(["High", "Normal", "Low"]);
const transformation = v.strictObject({
  groups: v.pipe(
    v.array(
      v.strictObject({
        key: priority,
        label: v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(32)),
      }),
    ),
    v.length(3),
    v.check((groups) => new Set(groups.map((group) => group.key)).size === 3),
  ),
  priorities: v.array(priority),
  next: v.strictObject({ High: priority, Normal: priority, Low: priority }),
});
export const publication = v.strictObject({
  ...transformation.entries,
  runId: v.string(),
  baseRevision: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  source: v.pipe(v.string(), v.maxLength(16000)),
});

const exampleSource = `cards => ({
  groups: ["High","Normal","Low"].map(key=>({key,label:key})),
  priorities: cards.map(card => card.priority ?? (card.status === "Doing" ? "High" : "Normal")),
  next: { High: "Low", Normal: "High", Low: "Normal" }
})`;

export function workspaceAgent(generate) {
  return async (input) => {
    if (input.snapshot.kind === "session") {
      if (!generate)
        return "Open a board and choose Preview priorities to try the local example. Connect Kundi on the host for custom prompts.";

      return generate(input);
    }

    if (input.snapshot.kind !== "board") throw new Error("Unsupported actor");

    const { state, revision } = input.snapshot;
    const source = generate
      ? await generate({
          ...input,
          text: [
            "Return only a JavaScript arrow function. No markdown or tool calls.",
            "Input is an array of cards with title, status (Todo, Doing, Done), optional priority.",
            "Return priorities for every card in order and the next priority for each action. Preserve explicit priorities.",
            "Follow this shape:",
            exampleSource,
            input.text,
          ].join("\n"),
        })
      : exampleSource;

    input.progress("Checking the priority view in isolation");
    const result = await evaluatePreview(source, state.cards, input.signal);
    const plan = v.parse(publication, {
      ...v.parse(transformation, result),
      runId: input.runId,
      baseRevision: revision,
      source,
    });

    if (plan.priorities.length !== state.cards.length) throw new Error("Missing priority");

    for (const [index, card] of state.cards.entries()) {
      if (card.priority) plan.priorities[index] = card.priority;
    }

    return { publication: plan, output: JSON.stringify(plan) };
  };
}
