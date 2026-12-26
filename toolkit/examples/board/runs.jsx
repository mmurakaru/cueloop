import { useEffect, useState } from "react";
import * as v from "valibot";
import { publication } from "./publication.js";
import { Action, Working, usePending } from "./ui";

const runtime = { type: "agent", id: "runtime" };

const active = (run) => ["queued", "executing"].includes(run?.status);

function Preview({ output, board, publish }) {
  const result = v.safeParse(v.pipe(v.string(), v.parseJson(), publication), output);

  if (!result.success) return <p>Invalid preview. Request another change.</p>;

  const plan = result.output;
  const stale = plan.baseRevision !== board.revision;

  return (
    <>
      <details>
        <summary>Priority preview · revision {plan.baseRevision}</summary>
        <pre>
          {plan.source +
            "\n\n" +
            (stale
              ? plan.priorities.join(", ")
              : board.state.cards
                  .map((card, index) => card.title + " · " + plan.priorities[index])
                  .join("\n"))}
        </pre>
      </details>
      {stale && <p>Board changed. Create another preview.</p>}
      {!stale && publish && <Action onPress={() => publish(plan)}>Publish priorities</Action>}
    </>
  );
}

export function Activity({ connected, actor, client, owner, refresh, children }) {
  const [data, setData] = useState({ runs: [], approvals: [], grants: [] });
  const [revision, update] = useState(0);
  const { pending: busy, run, error } = usePending();
  const id = actor.id;
  const board = actor.kind === "board";
  const release = actor.state.release;
  const target = client.actors.get(id);

  const requestKey = [id, refresh, revision, actor.revision].join("/");

  useEffect(() => {
    let closed = false;
    let timer;

    async function check() {
      let delay = 4000;

      try {
        const [runs, approvals, grants] = await Promise.all([
          board ? client.runs.list(id) : client.runs.activity(id),
          owner ? client.approvals.list() : [],
          owner && board ? client.permissions.list(id) : [],
        ]);

        if (closed) return;

        if (runs.some(active)) delay = board ? 500 : 220;

        setData({
          id,
          requestKey,
          runs,
          grants,
          approvals: approvals.filter((item) => runs.some((request) => request.id === item.runId)),
        });
      } catch {
        if (!closed) setData((previous) => ({ ...previous, unavailable: true }));
      } finally {
        if (!closed) timer = setTimeout(check, delay);
      }
    }
    void check();

    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [id, board, client, owner, requestKey]);

  function perform(task) {
    return run(async () => {
      await task();
      update((value) => value + 1);
    });
  }
  const pending = busy || data.requestKey !== requestKey;
  const runs = data.id === id ? data.runs : [];
  const request = runs.find(active) ?? runs[0];
  const working = active(request);

  return (
    <>
      {children?.({ runs })}
      <div className={board ? "evolution" : "activity"} role="group" aria-label="Agent activity">
        {board && (
          <BoardActions
            {...{
              owner,
              connected,
              release,
              actor,
              pending,
              perform,
              target,
              working,
              client,
              id,
              data,
            }}
          />
        )}
        {data.unavailable && <p role="status">Reconnecting to agent activity…</p>}
        {request && (board || request.status !== "completed") && (
          <RunStatus
            {...{
              request,
              working,
              owner,
              pending,
              perform,
              client,
              id,
              board,
              release,
              actor,
              target,
            }}
          />
        )}
        {data.id === id &&
          data.approvals.map((item) => (
            <div key={item.id}>
              <strong role="alert">Shell request</strong>
              <pre>{item.directory + "\n" + item.command}</pre>
              {[false, true].map((allow) => (
                <Action
                  key={String(allow)}
                  isDisabled={pending}
                  onPress={() => perform(() => client.approvals.decide(item.id, allow))}
                >
                  {allow ? "Allow once" : "Deny"}
                </Action>
              ))}
            </div>
          ))}
        {error && <p role="alert">{error}</p>}
      </div>
    </>
  );
}

function BoardActions({
  owner,
  connected,
  release,
  actor,
  pending,
  perform,
  target,
  working,
  client,
  id,
  data,
}) {
  const action = "publish." + actor.revision;
  const grant = data.grants.some(
    (item) =>
      item.principal.type === "agent" &&
      item.principal.id === "runtime" &&
      item.actions.includes(action),
  );
  const access = { actorId: id, principal: runtime };

  return (
    <>
      {" "}
      <div>
        <strong>
          {release ? "Priorities · v" + release.version : "Status · revision " + actor.revision}
        </strong>
        {owner &&
          (connected || release) &&
          (release ? (
            <Action
              isDisabled={pending}
              onPress={() => perform(() => target.call("rollback", { version: release.version }))}
            >
              Roll back
            </Action>
          ) : (
            <Action
              isDisabled={pending || working}
              onPress={() =>
                perform(() => target.submit("Group cards by priority and add a priority action"))
              }
            >
              Ask agent for priorities
            </Action>
          ))}
      </div>
      {connected && owner && !release && (
        <Action
          isDisabled={pending}
          onPress={() =>
            perform(() =>
              grant
                ? client.permissions.revoke(access)
                : client.permissions.grant({ ...access, actions: ["read", action] }),
            )
          }
        >
          {grant ? "Revoke publication" : "Allow auto-publish for revision " + actor.revision}
        </Action>
      )}
    </>
  );
}

function RunStatus({
  request,
  working,
  owner,
  pending,
  perform,
  client,
  id,
  board,
  release,
  actor,
  target,
}) {
  const label =
    request.status === "queued"
      ? "Queued"
      : request.generatingApp
        ? "Building app…"
        : actor.kind === "artifact"
          ? "Updating app…"
          : "Working…";

  return (
    <>
      {working ? <Working label={label} /> : <span role="status">Agent · {request.status}</span>}
      {board && (
        <span>
          {" "}
          · {request.requester.id === "owner" ? "Owner" : request.requester.id.slice(0, 8)}
        </span>
      )}
      {working && owner && (
        <Action
          isDisabled={pending}
          onPress={() => perform(() => client.runs.cancel(id, request.id))}
        >
          Cancel
        </Action>
      )}
      {request.output && actor.kind !== "artifact" && request.status !== "completed" && (
        <pre className="live-answer">{request.output}</pre>
      )}
      {board && !release && request.status === "completed" && request.output && (
        <Preview
          output={request.output}
          board={actor}
          publish={owner ? (plan) => perform(() => target.call("publish", plan)) : undefined}
        />
      )}
    </>
  );
}
