import * as v from "valibot";

const provider = v.picklist(["openai", "xai"]);
const model = v.pipe(v.string(), v.maxLength(256), v.regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/));
export const selection = v.strictObject({ provider, model });
export const modelList = v.pipe(
  v.array(
    v.pipe(
      v.string(),
      v.transform((line) => ({
        name: line.replace(/ \(default\)$/, ""),
        preferred: line.endsWith(" (default)"),
      })),
      v.strictObject({ name: model, preferred: v.boolean() }),
    ),
  ),
  v.nonEmpty(),
);
export const claimResponse = v.strictObject({ token: v.pipe(v.string(), v.regex(/^[\w-]{43}$/)) });
export const modeResponse = v.strictObject({ connected: v.boolean() });
export const setupResponse = v.union([
  v.strictObject({ state: v.literal("idle") }),
  v.strictObject({ state: v.picklist(["idle", "connected"]), ...selection.entries }),
  v.strictObject({ state: v.picklist(["checking", "error"]), provider }),
  v.strictObject({
    state: v.literal("pending"),
    provider,
    link: v.optional(v.pipe(v.string(), v.url(), v.startsWith("https://"))),
    code: v.optional(v.pipe(v.string(), v.regex(/^[\w-]+$/))),
  }),
]);
