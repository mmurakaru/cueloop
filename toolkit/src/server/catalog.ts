import * as v from "valibot";
import { reject, type Principal } from "../protocol.js";
import {
  valueSchema,
  contract,
  identifier,
  natural,
  operation,
  snapshot,
  target,
  title,
  type Handler,
} from "./contracts.js";
import { subject, isOwner, type Store } from "./store.js";

export function catalog(
  store: Store,
  register: (handler: Handler) => void,
  allows: (caller: Principal, id: string, permission: string) => boolean,
) {
  const { database } = store;
  const workspace = v.strictObject({ id: identifier, name: title });

  register(
    contract(
      "workspace.create",
      "Create a workspace",
      "owner",
      v.strictObject({ ...operation, name: title }),
      workspace,
      { name: "Engineering", operationId: "one" },
      (_, input) => {
        const row = { name: input.name, id: crypto.randomUUID() };

        database.run("INSERT INTO workspaces VALUES(?,?)", [row.id, row.name]);

        return row;
      },
      true,
    ),
  );
  register(
    contract(
      "workspace.list",
      "List workspaces",
      "owner",
      v.strictObject({}),
      v.array(workspace),
      {},
      () =>
        database
          .query<{ id: string; name: string }, []>("SELECT id,name FROM workspaces ORDER BY id")
          .all(),
    ),
  );
  register(
    contract(
      "actor.list",
      "List accessible actors",
      "public",
      v.strictObject({ workspaceId: v.optional(identifier) }),
      v.array(v.object({ id: identifier, kind: identifier, workspaceId: identifier })),
      {},
      (caller, input) => {
        const rows = database
          .query<{ id: string; kind: string; workspaceId: string }, []>(
            "SELECT id,kind,workspace as workspaceId FROM actors ORDER BY id",
          )
          .all();

        return rows.filter(
          (row) =>
            (!input.workspaceId || input.workspaceId === row.workspaceId) &&
            allows(caller, row.id, "read"),
        );
      },
    ),
  );
  register(
    contract(
      "actor.revision",
      "Read a specific historical snapshot",
      "history",
      v.strictObject({ ...target, revision: natural }),
      snapshot,
      { actorId: "launch", revision: 1 },
      (_, input) => {
        const row = database
          .query<{ data: string }, [string, number]>(
            "SELECT data FROM revisions WHERE actor=? AND revision=?",
          )
          .get(input.actorId, input.revision);

        if (!row) reject("not_found", "No such revision");

        return JSON.parse(row.data);
      },
    ),
  );
  register(
    contract(
      "operation.get",
      "Recover your committed result",
      "public",
      v.strictObject(operation),
      v.object({ method: v.string(), result: valueSchema }),
      { operationId: "one" },
      (caller, input) => {
        const stored = database
          .query<
            { actor: string; result: string; method: string; permission: string },
            [string, string]
          >("SELECT actor,result,method,permission FROM receipts WHERE caller=? AND operation=?")
          .get(subject(caller), input.operationId);

        const row = v.parse(
          v.optional(
            v.strictObject({
              actor: v.union([identifier, v.literal("")]),
              result: v.pipe(v.string(), v.parseJson(), valueSchema),
              method: title,
              permission: identifier,
            }),
          ),
          stored,
        );

        if (!row || (!isOwner(caller) && !allows(caller, row.actor, row.permission)))
          reject("not_found", "Receipt unavailable");

        return { method: row.method, result: row.result };
      },
    ),
  );
}
