import * as v from "valibot";
import { reject, type Principal, type Method, type Fields } from "../protocol.js";
import {
  contract,
  identifier,
  natural,
  operation,
  principal,
  target,
  write,
  type Handler,
} from "./contracts.js";
import { conversation } from "./builtins.js";
import { hash, secret, subject, isOwner, type Store } from "./store.js";

const actions = v.pipe(v.array(identifier), v.minLength(1), v.maxLength(64));
const granted = v.strictObject({ principal, actions, expiresAt: v.optional(natural) });
const role = v.picklist(["viewer", "participant"]);
const grantInput = { ...write, principal, actions, expiresAt: v.optional(natural) };
const example = { actorId: "launch", operationId: "share-1" };
const person: Principal = { type: "human", id: "maya" };

type Grant = { principal: Principal; actions: string[]; expiresAt?: number };
type Invitation = {
  id: string;
  actor: string;
  role: "viewer" | "participant";
  uses: number;
  expires: number;
};
export function createAccess(store: Store, origin: () => string) {
  const { database } = store;

  database.exec(`
 CREATE TABLE IF NOT EXISTS credentials(hash TEXT PRIMARY KEY,identity TEXT);
 CREATE TABLE IF NOT EXISTS grants(actor TEXT REFERENCES actors(id),person TEXT,details TEXT,expires INTEGER,PRIMARY KEY(actor,person));
 CREATE TABLE IF NOT EXISTS invitations(id TEXT PRIMARY KEY,hash TEXT UNIQUE,actor TEXT REFERENCES actors(id),role TEXT,uses INTEGER,expires INTEGER);
 CREATE TABLE IF NOT EXISTS invitation_targets(invitation TEXT REFERENCES invitations(id) ON DELETE CASCADE, actor TEXT REFERENCES actors(id), PRIMARY KEY(invitation,actor));
 `);
  function issue(identity: Principal) {
    if (isOwner(identity) || subject(identity) === "agent:runtime")
      reject("forbidden", "Reserved credentials cannot be issued");

    const token = secret();

    database.run("INSERT INTO credentials VALUES(?,?)", [hash(token), JSON.stringify(identity)]);

    return { token, principal: identity };
  }
  function authenticate(token: string): Principal {
    const row = database
      .query<{ identity: string }, [string]>("SELECT identity FROM credentials WHERE hash=?")
      .get(hash(token));

    if (!row) reject("unauthorized", "Invalid connection");

    return v.parse(principal, JSON.parse(row.identity));
  }
  function grant(actorId: string, entry: Grant) {
    store.read(actorId);

    if (
      isOwner(entry.principal) ||
      entry.actions.includes("owner") ||
      !entry.actions.includes("read")
    )
      reject("invalid_params", "Include read and omit owner");

    database.run("INSERT OR REPLACE INTO grants VALUES(?,?,?,?)", [
      actorId,
      subject(entry.principal),
      JSON.stringify(entry),
      entry.expiresAt ?? null,
    ]);

    return entry;
  }
  function grants(actorId: string): Grant[] {
    return database
      .query<{ details: string }, [string, number]>(
        "SELECT details FROM grants WHERE actor=? AND (expires IS NULL OR expires>?)",
      )
      .all(actorId, Date.now())
      .map((row) => v.parse(granted, JSON.parse(row.details)));
  }
  function allows(caller: Principal, actorId: string, permission: string) {
    if (isOwner(caller) || permission === "public") return true;

    if (permission === "owner") return false;

    const row = database
      .query<{ details: string }, [string, string, number]>(
        "SELECT details FROM grants WHERE actor=? AND person=? AND (expires IS NULL OR expires>?)",
      )
      .get(actorId, subject(caller), Date.now());

    if (!row) return false;

    const entry: Grant = v.parse(granted, JSON.parse(row.details));

    return entry.actions.includes(permission);
  }
  function authorize(caller: Principal, info: Method, input: Fields) {
    if (!allows(caller, String(input.actorId ?? ""), info.permission))
      reject("forbidden", "Access denied");
  }
  function discover(caller: Principal, info: Method) {
    if (isOwner(caller) || info.permission === "public") return true;

    const rows = database
      .query<{ actor: string; kind: string }, [string]>(
        "SELECT actor,kind FROM grants JOIN actors ON actors.id=grants.actor WHERE person=?",
      )
      .all(subject(caller));

    return rows.some(
      (row) =>
        (info.name.startsWith(row.kind + ".") ||
          info.name.startsWith("run.") ||
          info.name.startsWith("actor.") ||
          info.name.startsWith("events.") ||
          info.name === "permission.current" ||
          info.name.startsWith("presence.")) &&
        allows(caller, row.actor, info.permission),
    );
  }
  const redeem = database.transaction((token: string) => {
    const stored = database
      .query<Invitation, [string, number]>(
        "SELECT * FROM invitations WHERE hash=? AND uses>0 AND expires>?",
      )
      .get(hash(token), Date.now());

    const invite = v.parse(
      v.optional(
        v.object({ id: identifier, actor: identifier, role, uses: natural, expires: natural }),
      ),
      stored,
    );

    if (!invite) reject("invalid_invite", "Invitation unavailable");

    const credentials = issue({ type: "human", id: crypto.randomUUID() });

    const targets = database
      .query<{ actor: string }, [string]>("SELECT actor FROM invitation_targets WHERE invitation=?")
      .all(invite.id);

    for (const id of [
      invite.actor,
      ...v.parse(v.array(v.object({ actor: identifier })), targets).map((item) => item.actor),
    ])
      grant(id, {
        principal: credentials.principal,
        actions: invite.role === "viewer" ? ["read", "history"] : ["read", "history", "edit"],
      });
    database.run("UPDATE invitations SET uses=uses-1 WHERE id=?", [invite.id]);

    return { ...credentials, actorId: invite.actor };
  });

  function register(add: (handler: Handler) => void) {
    add(
      contract(
        "principal.issue",
        "Issue a credential for a human, agent or service",
        "owner",
        v.strictObject({ principal }),
        v.object({ principal, token: v.string() }),
        { principal: person },
        (_, input) => issue(input.principal),
        "one-shot",
      ),
    );
    add(
      contract(
        "permission.grant",
        "Replace the named principal's actions on an actor",
        "owner",
        v.strictObject(grantInput),
        granted,
        { ...example, principal: person, actions: ["read", "edit"] },
        (_, input) =>
          grant(input.actorId, {
            principal: input.principal,
            actions: input.actions,
            expiresAt: input.expiresAt,
          }),
        true,
      ),
    );
    add(
      contract(
        "permission.current",
        "Read your permitted actions",
        "read",
        v.strictObject(target),
        v.array(identifier),
        { actorId: "launch" },
        (caller, input) => {
          store.read(input.actorId);

          if (isOwner(caller)) return ["owner"];

          return (
            grants(input.actorId).find((entry) => subject(entry.principal) === subject(caller))
              ?.actions ?? []
          );
        },
      ),
    );
    add(
      contract(
        "permission.list",
        "List current actor grants",
        "owner",
        v.strictObject(target),
        v.array(granted),
        { actorId: "launch" },
        (_, input) => grants(input.actorId),
      ),
    );
    add(
      contract(
        "permission.revoke",
        "Remove a principal's actor grant",
        "owner",
        v.strictObject({ ...write, principal }),
        v.object({ revoked: v.boolean() }),
        { ...example, principal: person },
        (_, input) => ({
          revoked:
            database.run("DELETE FROM grants WHERE actor=? AND person=?", [
              input.actorId,
              subject(input.principal),
            ]).changes > 0,
        }),
        true,
      ),
    );
    add(
      contract(
        "invitation.create",
        "Create a limited use invitation",
        "owner",
        v.strictObject({
          ...target,
          role,
          includeAttachments: v.optional(v.boolean()),
          uses: v.optional(v.pipe(natural, v.minValue(1)), 1),
          expiresAt: natural,
        }),
        v.object({ id: identifier, url: v.string() }),
        { actorId: "launch", role: "participant", expiresAt: 2000000000000 },
        (_, input) => {
          const actor = store.read(input.actorId);

          if (input.expiresAt <= Date.now())
            reject("invalid_params", "Invitation must expire in the future");

          const token = secret();
          const id = crypto.randomUUID();

          database.run("INSERT INTO invitations VALUES(?,?,?,?,?,?)", [
            id,
            hash(token),
            input.actorId,
            input.role,
            input.uses,
            input.expiresAt,
          ]);

          if (input.includeAttachments) {
            if (actor.kind !== "session")
              reject("invalid_params", "Only sessions have attachments");

            for (const { attachmentId } of v.parse(conversation, actor.state).messages) {
              if (!attachmentId) continue;

              const attachment = store.read(attachmentId);

              if (attachment.workspaceId !== actor.workspaceId)
                reject("forbidden", "Invalid attachment");

              database.run("INSERT OR IGNORE INTO invitation_targets VALUES(?,?)", [
                id,
                attachmentId,
              ]);
            }
          }

          return { id, url: origin() + "/join#" + token };
        },
        "one-shot",
      ),
    );
    add(
      contract(
        "invitation.revoke",
        "Stop new redemptions",
        "owner",
        v.strictObject({ id: identifier, ...operation }),
        v.object({ revoked: v.boolean() }),
        { id: "invite-1", operationId: "withdraw-1" },
        (_, input) => ({
          revoked: database.run("DELETE FROM invitations WHERE id=?", [input.id]).changes > 0,
        }),
        true,
      ),
    );
  }

  return { allows, authorize, discover, register, authenticate, redeem };
}
