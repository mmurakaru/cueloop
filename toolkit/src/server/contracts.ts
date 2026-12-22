import {
  reject,
  type Fields,
  type Json,
  type Method,
  type Principal,
  type Snapshot,
} from "../protocol.js";
import * as v from "valibot";
import { toJsonSchema } from "@valibot/to-json-schema";

export const identifier = v.pipe(v.string(), v.regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/));
export const principal = v.strictObject({
  type: v.picklist(["human", "agent", "service"]),
  id: identifier,
});
export const title = v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(160));
export const text = v.pipe(v.string(), v.nonEmpty(), v.maxLength(64000));
export const natural = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
export const target = { actorId: identifier };
export const operation = { operationId: identifier };
export const write = { ...target, ...operation, expectedRevision: v.optional(natural) };
export const valueSchema: v.GenericSchema<Json> = v.lazy(() =>
  v.union([
    v.string(),
    v.number(),
    v.boolean(),
    v.null(),
    v.array(valueSchema),
    v.record(v.string(), valueSchema),
  ]),
);
export const fields = v.record(v.string(), valueSchema);
export const snapshot = v.strictObject({
  id: identifier,
  kind: identifier,
  workspaceId: identifier,
  version: natural,
  revision: natural,
  state: fields,
});

export function decode<T>(schema: v.GenericSchema<unknown, T>, value: Json): T {
  const result = v.safeParse(schema, value);

  if (!result.success) reject("invalid_params", result.issues[0].message);

  return result.output;
}

export function isFields(value: Json): value is Fields {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function asFields(value: Json): Fields {
  if (!isFields(value)) reject("invalid_params", "Expected a JSON object");

  return value;
}
export function json(value: Json): string {
  const encoded = JSON.stringify(value);

  if (!encoded || Buffer.byteLength(encoded) > 1_500_000)
    reject("size_limit", "Reduce the request or state size");

  return encoded;
}
export function schemaOf(schema: v.GenericSchema): Fields {
  return JSON.parse(JSON.stringify(toJsonSchema(schema, { errorMode: "ignore" })));
}
export type Context = {
  revision: number;
  principal: Principal;
  actorId: string;
  operationId: string;
};
export type Definition = {
  name: string;
  version: number;
  state: v.GenericSchema<unknown, Fields>;
  initial: (input: Fields) => Fields;
  methods: Record<
    string,
    {
      requiresPreview?: boolean;
      available?: (state: Fields) => boolean;
      description: string;
      permission: string;
      args: v.GenericSchema<unknown, Fields>;
      example: Fields;
      apply: (state: Fields, input: Fields, context: Context) => Fields;
    }
  >;
};
export function defineActor<S extends Fields>(config: {
  name: string;
  version: number;
  state: v.GenericSchema<unknown, S>;
  initial: (input: Fields) => S;
}) {
  const definition: Definition = { ...config, methods: Object.create(null) };

  function method<A extends Fields>(
    name: string,
    options: {
      requiresPreview?: boolean;
      available?: (state: S) => boolean;
      description: string;
      permission?: string;
      args: v.GenericSchema<unknown, A>;
      example: A;
      apply: (state: S, input: A, context: Context) => void;
    },
  ) {
    v.parse(identifier, name);

    if (definition.methods[name]) throw new Error("Duplicate method " + name);

    definition.methods[name] = {
      ...options,
      available: options.available
        ? (state) => options.available!(decode(config.state, state))
        : undefined,
      permission: options.permission ?? "edit",
      apply(state, input, context) {
        const draft = decode(config.state, state);
        // SAFETY: The method contract has already parsed and transformed the arguments.
        const result = options.apply(draft, input as A, context);

        if (result !== undefined)
          reject("invalid_method", "Actor methods must change the draft synchronously");

        return decode(config.state, draft);
      },
    };

    return builder;
  }
  const builder = { definition, method };

  return builder;
}
export const methodSchema = v.strictObject({
  name: title,
  description: v.string(),
  permission: identifier,
  inputSchema: fields,
  outputSchema: fields,
  example: fields,
  version: natural,
  mutation: v.boolean(),
});

export type Handler = {
  receipt: boolean;
  info: Method;
  invoke: (principal: Principal, input: Fields) => Json;
};
export function contract<I extends Fields>(
  name: string,
  description: string,
  permission: string,
  input: v.GenericSchema<unknown, I>,
  output: v.GenericSchema,
  example: Fields,
  run: (principal: Principal, input: I) => Json,
  mutation: boolean | "one-shot" = false,
  version = 1,
): Handler {
  const info = {
    name: v.parse(title, name),
    description,
    permission,
    inputSchema: schemaOf(input),
    outputSchema: schemaOf(output),
    example,
    mutation: mutation !== false,
    version,
  };

  return {
    info,
    receipt: mutation === true,
    invoke(caller, parameters) {
      const result = run(caller, decode(input, parameters));

      if (!v.is(output, result)) reject("invalid_result", "Method returned an invalid result");

      return result;
    },
  };
}
export type StoredActor = Snapshot;
