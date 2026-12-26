import * as v from "valibot";

const documentText = v.pipe(
  v.string(),
  v.maxLength(64000),
  v.regex(/^\s*(?:<!doctype html[^>]*>\s*)?<html\b[^>]*>[\s\S]*<\/html>\s*$/i),
);

export function applicationSource(output) {
  const candidate = output
    .trim()
    .replace(/^```html\s*/i, "")
    .replace(/```$/, "")
    .trim();
  const parsed = v.safeParse(documentText, candidate);

  return parsed.success ? parsed.output : undefined;
}

export function applicationTitle(content) {
  const title = /<title>([^<>]{1,160})<\/title>/i.exec(content);

  return title?.[1].trim() || "HTML preview";
}

export async function publishVersion(client, actor, content) {
  return client.api.call("artifact.publish", {
    actorId: actor.id,
    expectedRevision: actor.revision,
    operationId: crypto.randomUUID(),
    args: { content: v.parse(documentText, content) },
  });
}

const edit = v.strictObject({
  find: v.pipe(v.string(), v.nonEmpty()),
  replace: v.string(),
});

const response = v.pipe(
  v.string(),
  v.maxLength(64000),
  v.parseJson(),
  v.union([
    v.strictObject({ answer: v.pipe(v.string(), v.trim(), v.nonEmpty()) }),
    v.strictObject({ edits: v.pipe(v.array(edit), v.minLength(1), v.maxLength(40)) }),
  ]),
);

export function applicationResponse(output) {
  const content = applicationSource(output);

  if (content) return { content };

  const parsed = v.safeParse(
    response,
    output
      .trim()
      .replace(/^```json\s*/i, "")
      .replace(/```$/, ""),
  );

  return parsed.success ? parsed.output : undefined;
}

function revise(source, edits) {
  // Resolve every range against the same snapshot. A replacement cannot introduce a later match.
  const ranges = edits.map(({ find, replace }) => {
    const start = source.indexOf(find);

    if (start < 0 || source.indexOf(find, start + 1) !== -1)
      throw new Error("An edit needed a unique match. Try a more specific change.");

    return { start, end: start + find.length, replace };
  });
  const parts = [];
  let cursor = 0;

  for (const { start, end, replace } of ranges.toSorted(
    (leftRange, rightRange) => leftRange.start - rightRange.start,
  )) {
    if (start < cursor) throw new Error("The edits overlap. Try one change at a time.");

    parts.push(source.slice(cursor, start), replace);
    cursor = end;
  }
  parts.push(source.slice(cursor));
  const parsed = v.safeParse(documentText, parts.join(""));

  if (!parsed.success)
    throw new Error("The edit must keep a complete HTML app within 64,000 characters.");

  return parsed.output;
}

export async function editApplication(client, actor, instruction, submitted) {
  const run = await client.actors.get(actor.id).submit(instruction);

  submitted(run);
  const result = await client.runs.wait(actor.id, run.id);

  if (result.status !== "completed")
    throw new Error(
      result.status === "cancelled" ? "Stopped." : "The request did not finish. Try again.",
    );

  const reply = applicationResponse(result.output);

  if (!reply) throw new Error("Unexpected response. Try asking for a single change.");

  if (reply.answer) return reply.answer;

  const content = reply.content ?? revise(actor.state.content, reply.edits);

  if (content === actor.state.content) return "No changes needed.";

  try {
    await publishVersion(client, actor, content);

    return "Updated to version " + (actor.revision + 1) + ".";
  } catch (error) {
    if (error.code === "conflict")
      throw new Error(
        "The app changed while you were editing. Review the new version and try again.",
        { cause: error },
      );

    throw error;
  }
}
