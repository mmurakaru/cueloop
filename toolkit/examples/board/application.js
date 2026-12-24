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

export async function editApplication(client, actor, instruction, refresh) {
  const run = await client.actors.get(actor.id).submit(instruction);

  refresh();
  const result = await client.runs.wait(actor.id, run.id);

  if (result.status !== "completed")
    throw new Error("The edit did not finish. The previous version is still available.");

  const content = applicationSource(result.output);

  if (!content) throw new Error("Expected a complete HTML document. Try a more specific edit.");

  try {
    await publishVersion(client, actor, content);
  } catch (error) {
    if (error.code === "conflict")
      throw new Error(
        "The app changed while you were editing. Review the new version and try again.",
        { cause: error },
      );

    throw error;
  }
}
