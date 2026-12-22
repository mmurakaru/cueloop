import * as v from "valibot";
import { publication } from "./publication.js";
import { element, find } from "./view.js";

const runtime = { type: "agent", id: "runtime" };
const local = document.documentElement.dataset.agent === "example";

function button(title, command, onError) {
  const control = element("button", title);

  control.addEventListener("click", async () => {
    control.disabled = true;
    try {
      await command();
    } catch (error) {
      onError(error);
    } finally {
      control.disabled = false;
    }
  });

  return control;
}

function renderRun(container, run, client, owner, report) {
  const running = run.status === "queued" || run.status === "executing";
  const label = run.requester.id === "owner" ? "Owner" : run.requester.id.slice(0, 8);

  container.append(
    element("strong", (local ? "Local example" : "Kundi") + " · " + run.status + " · " + label),
  );

  if (running && owner)
    container.append(button("Cancel", () => client.runs.cancel(run.actorId, run.id), report));

  if (run.output && run.status !== "completed") container.append(element("pre", run.output));
}

export function createRunPanel(report) {
  let generation = 0;
  let timer;
  const panel = find("#evolution");
  const chat = find("#activity");

  function clear() {
    generation++;
    clearTimeout(timer);
    panel.replaceChildren();
    chat.replaceChildren();
  }

  function show(client, sessionId, board) {
    clear();
    const version = generation;
    const owner = client.principal.type === "human" && client.principal.id === "owner";
    const boardId = board?.id;
    const release = board?.state.release;
    const header = element("div");
    const result = element("div");
    const permission = element("div");
    const approval = element("div");

    panel.append(header, permission, result);
    const detail = element("details");
    const source = element("pre");

    detail.append(element("summary", "Inspect priority preview"), source);
    let last = "";

    function renderBoardRun(boardRun, grants) {
      if (!release && owner) {
        const action = "publish." + board.revision;
        const granted = grants.some(
          (grant) =>
            grant.principal.type === "agent" &&
            grant.principal.id === "runtime" &&
            grant.actions.includes(action),
        );

        permission.append(
          button(
            granted ? "Revoke publication" : "Allow auto-publish for revision " + board.revision,
            async () => {
              const access = { actorId: board.id, principal: runtime };

              if (granted) await client.permissions.revoke(access);
              else await client.permissions.grant({ ...access, actions: ["read", action] });

              if (version === generation) show(client, sessionId, board);
            },
            report,
          ),
        );
      }

      if (!boardRun) return;

      renderRun(result, boardRun, client, owner, report);

      if (release || boardRun.status !== "completed" || !boardRun.output) return;

      const plan = v.parse(publication, JSON.parse(boardRun.output));

      if (plan.baseRevision !== board.revision) {
        result.append(element("p", "Board changed. Create another preview."));

        return;
      }

      source.textContent =
        "Revision " +
        plan.baseRevision +
        "\n" +
        plan.source +
        "\n\n" +
        board.state.cards
          .map((card, index) => card.title + " · " + plan.priorities[index])
          .join("\n");
      result.append(detail);

      if (owner)
        result.append(
          button(
            "Publish priorities",
            () => client.actors.get(board.id).call("publish", plan),
            report,
          ),
        );
    }

    async function update() {
      if (version !== generation) return;

      let interval = 5000;

      try {
        const [sessions, boards, approvals, grants] = await Promise.all([
          sessionId ? client.runs.list(sessionId) : [],
          boardId ? client.runs.list(boardId) : [],
          owner ? client.approvals.list() : [],
          boardId && owner ? client.permissions.list(boardId) : [],
        ]);

        if (version !== generation) return;

        const sessionRun = sessions[0];
        const boardRun = boards[0];
        const active = [sessionRun, boardRun].some(
          (run) => run && ["executing", "queued"].includes(run.status),
        );
        const signature = JSON.stringify([sessionRun, boardRun, approvals, grants]);

        interval = active ? 600 : 5000;

        if (last === signature) return;

        last = signature;
        chat.replaceChildren();
        result.replaceChildren();
        permission.replaceChildren();
        approval.replaceChildren();

        if (sessionRun) renderRun(chat, sessionRun, client, owner, report);

        for (const pending of approvals) {
          if (![...sessions, ...boards].some((run) => run.id === pending.runId)) continue;

          approval.append(
            element("strong", "Shell request"),
            element("pre", pending.directory + "\n" + pending.command),
          );
          for (const allow of [false, true])
            approval.append(
              button(
                allow ? "Allow once" : "Deny",
                async () => {
                  await client.approvals.decide(pending.id, allow);
                  approval.replaceChildren();
                },
                report,
              ),
            );
        }

        if (!board) {
          chat.append(approval);

          return;
        }

        panel.append(approval);

        renderBoardRun(boardRun, grants);
      } catch (error) {
        if (version === generation) report(error);
      } finally {
        if (version === generation) timer = setTimeout(update, interval);
      }
    }

    if (board) {
      header.append(
        element(
          "strong",
          release ? "Priorities · v" + release.version : "Status · revision " + board.revision,
        ),
      );

      if (owner && release)
        header.append(
          button(
            "Roll back",
            () => client.actors.get(board.id).call("rollback", { version: release.version }),
            report,
          ),
        );

      if (owner && !release)
        header.append(
          button(
            local ? "Preview priorities" : "Ask Kundi for priorities",
            async () => {
              await client.actors
                .get(board.id)
                .submit("Group cards by priority and add a priority action");

              if (version === generation) show(client, sessionId, board);
            },
            report,
          ),
        );
    }

    void update();
  }

  return { show, clear };
}
