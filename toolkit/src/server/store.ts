import * as v from "valibot";
import { openDatabase } from "./database.js";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import {
  reject,
  type Change,
  type Fields,
  type Json,
  type Principal,
  type Snapshot,
} from "../protocol.js";
import {
  json,
  valueSchema,
  isFields,
  snapshot,
  decode,
  principal,
  title,
  natural,
  identifier,
} from "./contracts.js";

const storedChange = v.strictObject({
  actorId: identifier,
  method: title,
  by: principal,
  revision: natural,
});
export const secret = () => randomBytes(32).toString("base64url");
export const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const subject = (identity: Principal) => identity.type + ":" + identity.id;
export const owner: Principal = { type: "human", id: "owner" };
export const isOwner = (caller: Principal) => subject(caller) === subject(owner);

function canonical(value: Json): Json {
  if (Array.isArray(value)) return value.map(canonical);

  if (isFields(value))
    return Object.fromEntries(
      Object.keys(value)
        .toSorted()
        .map((key) => [key, canonical(value[key]!)]),
    );

  return value;
}
export function openStore(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const database = openDatabase(join(directory, "cueloop.sqlite"));

  database.exec(`
 PRAGMA journal_mode=WAL;
 PRAGMA foreign_keys=ON;
 PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY,name TEXT NOT NULL);
 INSERT OR IGNORE INTO workspaces VALUES('default','Personal');
 CREATE TABLE IF NOT EXISTS actors(id TEXT PRIMARY KEY, workspace TEXT REFERENCES workspaces(id), kind TEXT NOT NULL, data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS revisions(actor TEXT REFERENCES actors(id),revision INTEGER,data TEXT NOT NULL,PRIMARY KEY(actor,revision));
 CREATE TABLE IF NOT EXISTS receipts(method TEXT,permission TEXT,caller TEXT,operation TEXT,actor TEXT,fingerprint TEXT,result TEXT,PRIMARY KEY(caller,operation));
 CREATE TABLE IF NOT EXISTS changes(sequence INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT REFERENCES actors(id),data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS actor_changes ON changes(actor,sequence);
 `);
  function read(id: string): Snapshot {
    const row = database
      .query<{ data: string }, [string]>("SELECT data FROM actors WHERE id=?")
      .get(id);

    if (!row) reject("not_found", "Actor unavailable");

    return decode(snapshot, JSON.parse(row.data));
  }
  function save(actor: Snapshot, method: string, by: Principal) {
    database.run(
      "INSERT INTO actors VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
      [actor.id, actor.workspaceId, actor.kind, json(actor)],
    );
    database.run("INSERT INTO revisions VALUES(?,?,?)", [actor.id, actor.revision, json(actor)]);
    const event = { actorId: actor.id, method, by, revision: actor.revision };
    const { lastInsertRowid } = database.run("INSERT INTO changes(actor,data) VALUES(?,?)", [
      actor.id,
      json(event),
    ]);

    const change = { ...event, sequence: Number(lastInsertRowid) };

    // Check the largest notification before the transaction commits.
    json({ actorId: actor.id, event: "changed", change, snapshot: actor });

    return change;
  }
  function changes(actorId: string, after: number): Change[] {
    return database
      .query<{ sequence: number; data: string }, [string, number]>(
        "SELECT sequence,data FROM changes WHERE actor=? AND sequence>? ORDER BY sequence LIMIT 100",
      )
      .all(actorId, after)
      .map((row) =>
        Object.assign(decode(storedChange, JSON.parse(row.data)), { sequence: row.sequence }),
      );
  }
  function once(
    caller: Principal,
    name: string,
    permission: string,
    parameters: Fields,
    action: () => Json,
  ): Json {
    const key = [subject(caller), String(parameters.operationId)];
    const fingerprint = hash(json(canonical([name, parameters])));
    const row = database
      .query<{ fingerprint: string; result: string }, string[]>(
        "SELECT fingerprint,result FROM receipts WHERE caller=? AND operation=?",
      )
      .get(...key);

    if (row) {
      if (row.fingerprint !== fingerprint)
        reject("operation_conflict", "Retry with the original method and input");

      return decode(valueSchema, JSON.parse(row.result));
    }

    const result = action();

    database.run("INSERT INTO receipts VALUES(?,?,?,?,?,?,?)", [
      name,
      permission,
      ...key,
      String(parameters.actorId ?? ""),
      fingerprint,
      json(result),
    ]);

    return result;
  }

  return { database, read, save, changes, once };
}
export type Store = ReturnType<typeof openStore>;
