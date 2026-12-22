import { createRunPanel } from "./runs.js";
import { createCueloop } from "@90percent/cueloop";
import { find, element, action, renderTree, renderCards } from "./view.js";

const runs = createRunPanel(report);
const workspace = find("#workspace");
const draft = find("#draft");
const theme = find("#theme");
const sessions = new Map();
const boards = new Map();
const drafts = new Map();
const folded = new Set();
const subscriptions = new Map();
let current;
let activeBoard;
let client;
let noticeTimer;
let reconnectTimer;
let connectionGeneration = 0;
const permissions = new Map();

function canEdit(id) {
  const actions = permissions.get(id) ?? [];

  return actions.includes("owner") || actions.includes("edit");
}

function updateControls() {
  const selected = permissions.get(activeBoard ?? current) ?? [];

  find("#askAgent").hidden = !(selected.includes("owner") || selected.includes("prompt"));
  find("#askAgent").textContent = activeBoard ? "Ask about board" : "Ask agent";
  find("#composer").hidden = !canEdit(current);
  find("#boardPrompt").hidden =
    !activeBoard || !(selected.includes("owner") || selected.includes("prompt"));
  find("#add").hidden = !canEdit(activeBoard);
  for (const control of document.querySelectorAll("#cards select,#cards button"))
    control.disabled = !canEdit(activeBoard);
}

async function updatePresence(id, selector) {
  const generation = connectionGeneration;
  const [present, actions] = await Promise.all([
    client.actors.get(id).presence(),
    client.permissions.current(id),
  ]);

  if (
    generation !== connectionGeneration ||
    id !== (selector === "#online" ? current : activeBoard)
  )
    return;

  permissions.set(id, actions);
  find(selector).textContent = present.length + " online";
  updateControls();
}

function updateSession() {
  if (workspace.hidden) return;

  refresh().catch((error) => {
    if (error.code === "disconnected" && !workspace.hidden) reconnect();
    else if (!workspace.hidden) report(error);
  });

  if (document.hidden) return;

  if (current) updatePresence(current, "#online").catch(report);

  if (activeBoard) updatePresence(activeBoard, "#boardOnline").catch(report);
}

setInterval(updateSession, 4000);
document.addEventListener("visibilitychange", updateSession);

function report(error) {
  const notice = find("#notice");

  (find("dialog[open]") ?? document.body).append(notice);
  notice.textContent = error.message;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice.hidden = true;
  }, 5000);
}

function submit(selector, handler) {
  const form = find(selector);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (form.inert) return;

    form.inert = true;
    try {
      await handler();
    } catch (error) {
      report(error);
    } finally {
      form.inert = false;
    }
  });
}

function tree() {
  renderTree([...sessions.values()].toReversed(), boards, folded, current, activeBoard, select);
}

function transcript() {
  const session = sessions.get(current);
  const messages = find("#messages");

  find("main").hidden = !session;
  messages.replaceChildren();

  if (!session) return;

  find("#title").textContent = session.state.title;
  find("#empty").hidden = !!session.state.messages.length;
  for (const message of session.state.messages) {
    const entry = element("article");
    const own =
      message.author.id === client.principal.id && message.author.type === client.principal.type;
    const author = own
      ? "You"
      : message.author.id === "owner"
        ? "Owner"
        : message.author.id.slice(0, 8);
    const board = boards.get(message.attachmentId);

    entry.append(element("strong", author), element("p", message.body));

    if (board) entry.append(action(board.state.title, "board", () => select(session.id, board.id)));

    messages.append(entry);
  }
  find("#chat").scrollTop = find("#chat").scrollHeight;
}

function showBoard() {
  const board = boards.get(activeBoard);

  find("#board").hidden = !board;
  workspace.classList.toggle("split", !!board);
  find("#close").hidden = !sessions.size;
  find("#boardMenu").hidden = !!sessions.size;

  runs.show(client, current, board);

  if (!board) return;

  find("#boardTitle").textContent = board.state.title;
  renderCards(
    board.state.cards,
    (id, status) => {
      client.actors.get(board.id).call("moveCard", { id, status }).catch(report);
    },
    board.state.release
      ? (id) => client.actors.get(board.id).call("cyclePriority", { id }).catch(report)
      : undefined,
    board.state.release?.groups,
  );
}

function select(sessionId, boardId) {
  current = sessionId;
  sessionStorage.session = sessionId ?? "";
  activeBoard = boardId ?? (sessionId ? undefined : boards.keys().next().value);
  find("#unavailable").hidden = sessions.size + boards.size > 0;
  workspace.classList.remove("drawer");
  draft.value = drafts.get(current) ?? "";
  find("#send").disabled = !draft.value.trim();
  find("#request").value = drafts.get("prompt/" + activeBoard) ?? "";
  find("#card").value = drafts.get(activeBoard) ?? "";
  tree();
  transcript();
  showBoard();
  updateControls();
  updateSession();
}

function watch(id) {
  if (!subscriptions.has(id))
    subscriptions.set(
      id,
      subscribe(id).catch((error) => {
        subscriptions.delete(id);
        throw error;
      }),
    );

  return subscriptions.get(id);
}

async function refresh() {
  const generation = connectionGeneration;
  const actors = await client.actors.list();

  if (generation !== connectionGeneration || actors.every((actor) => subscriptions.has(actor.id)))
    return;

  await Promise.all(
    actors
      .filter((actor) => ["session", "board"].includes(actor.kind))
      .map((actor) => watch(actor.id)),
  );
  transcript();
}

async function subscribe(id) {
  const generation = connectionGeneration;

  permissions.set(id, await client.permissions.current(id));
  await client.actors.get(id).subscribe(
    (snapshot, change) => {
      if (change?.method === "session.attach") refresh().catch(report);

      const session = snapshot.kind === "session";
      const collection = session ? sessions : boards;

      collection.set(id, snapshot);
      tree();

      if (id === current) transcript();

      if (id === activeBoard) {
        showBoard();
        updateControls();
      }
    },
    (error) => {
      if (generation !== connectionGeneration) return;

      subscriptions.delete(id);
      permissions.delete(id);

      if (error.code === "disconnected") {
        reconnect();

        return;
      }

      sessions.delete(id);
      boards.delete(id);
      drafts.delete(id);
      drafts.delete("prompt/" + id);
      for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
      select(
        sessions.has(current) ? current : sessions.keys().next().value,
        boards.has(activeBoard) ? activeBoard : undefined,
      );
      report(error);
    },
  );
}

function reconnect(delay = 500) {
  connectionGeneration++;
  runs.clear();
  clearTimeout(reconnectTimer);
  for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
  workspace.hidden = true;
  sessions.clear();
  boards.clear();
  subscriptions.clear();
  permissions.clear();
  find("#messages").replaceChildren();
  find("#cards").replaceChildren();
  find("nav").replaceChildren();
  report(new Error("Connection lost. Reconnecting…"));
  reconnectTimer = setTimeout(async () => {
    try {
      await connect({ url: location.origin, token: sessionStorage.token });
      find("#notice").hidden = true;
    } catch (error) {
      if (error.code === "unauthorized") {
        sessionStorage.removeItem("token");
        location.reload();

        return;
      }

      reconnect(Math.min(10000, delay * 2));
    }
  }, delay);
}

async function connect(credentials) {
  client = await createCueloop(credentials);
  sessionStorage.token = client.connection.token;
  const owner = client.principal.type === "human" && client.principal.id === "owner";

  for (const selector of ["#askAgent", "#create", "#start", "#attach", "#share", "#shareBoard"])
    find(selector).hidden = !owner;
  await refresh();
  find("#login").hidden = true;
  find("#key").value = "";
  workspace.hidden = false;
  const previous = sessionStorage.session;

  select(
    sessions.has(previous) ? previous : sessions.keys().next().value,
    boards.has(activeBoard) ? activeBoard : sessions.size ? undefined : boards.keys().next().value,
  );
}

async function createBoard(title) {
  const sessionId = current;
  const board = await client.actors.create("board", { sessionId, initial: { title } });

  await watch(board.id);
  find("#search").value = "";
  folded.delete(sessionId);
  select(sessionId, board.id);
}

let creatingSession = false;

function ask(session) {
  creatingSession = session;
  const question = session ? "New chat" : "New board";

  find("#question").textContent = question;
  find("#name").value = "";
  find("#prompt").showModal();
  find("#name").focus();
}

submit("#nameForm", async () => {
  const title = find("#name").value.trim();

  if (!title) return;

  if (creatingSession) {
    const session = await client.sessions.create({ title });

    await watch(session.id);
    find("#search").value = "";
    select(session.id);
  } else {
    await createBoard(title);
  }

  find("#prompt").close();
});

find("#askAgent").addEventListener("click", () => {
  draft.value = "/agent " + draft.value;
  draft.focus();
  draft.dispatchEvent(new Event("input"));
});
submit("#composer", async () => {
  const session = current;
  const text = draft.value.trim();

  if (!text) return;

  if (text.startsWith("/board ")) await createBoard(text.slice(7).trim());
  else if (text.startsWith("/agent ")) {
    if (activeBoard) await client.actors.get(activeBoard).submit(text.slice(7));
    else await client.sessions.get(session).submit(text.slice(7));

    runs.show(client, current, boards.get(activeBoard));
  } else await client.sessions.get(session).send(text);

  drafts.delete(session);

  if (current === session) {
    draft.value = "";
    find("#send").disabled = true;
    requestAnimationFrame(() => draft.focus());
  }
});

find("#card").addEventListener("input", () => drafts.set(activeBoard, find("#card").value));
find("#request").addEventListener("input", () =>
  drafts.set("prompt/" + activeBoard, find("#request").value),
);
submit("#boardPrompt", async () => {
  const boardId = activeBoard;
  const text = find("#request").value.trim();

  if (!text) return;

  await client.actors.get(boardId).submit(text);
  drafts.delete("prompt/" + boardId);

  if (activeBoard !== boardId) return;

  find("#request").value = "";
  runs.show(client, current, boards.get(boardId));
});
submit("#add", async () => {
  const boardId = activeBoard;
  const title = find("#card").value.trim();

  if (!title) return;

  await client.actors.get(boardId).call("addCard", { title });
  drafts.delete(boardId);

  if (activeBoard !== boardId) return;

  find("#card").value = "";
  requestAnimationFrame(() => find("#card").focus());
});

let invitationGeneration = 0;

async function share(actor) {
  const generation = ++invitationGeneration;
  const dialog = find("#invitation");
  const members = find("#members");

  find("#inviteTitle").textContent = "Share " + actor.state.title;
  find("#generated").hidden = true;
  find("#include").hidden = actor.kind !== "session";
  find("#includeBoards").checked = false;
  find("#role").value = "participant";
  members.replaceChildren();
  dialog.dataset.actor = actor.id;
  dialog.showModal();
  const grants = await client.permissions.list(actor.id);

  if (generation !== invitationGeneration) return;

  for (const { principal, actions, expiresAt } of grants) {
    const row = element("div");
    const revoke = element("button", "Revoke");

    revoke.addEventListener("click", () =>
      client.permissions
        .revoke({ actorId: actor.id, principal })
        .then(() => row.remove())
        .catch(report),
    );
    row.append(
      element(
        "span",
        principal.type +
          " " +
          principal.id.slice(0, 8) +
          " · " +
          (actions.includes("edit") ? "Editor" : "Viewer"),
      ),
      revoke,
    );

    if (principal.type === "human" && actions.includes("edit")) {
      const toggle = element(
        "button",
        actions.includes("prompt") ? "Stop prompts" : "Allow prompts",
      );

      toggle.addEventListener("click", async () => {
        toggle.disabled = true;
        try {
          const next = actions.includes("prompt")
            ? actions.filter((permission) => permission !== "prompt")
            : [...actions, "prompt"];

          await client.permissions.grant({
            actorId: actor.id,
            principal,
            actions: next,
            expiresAt,
          });

          if (generation === invitationGeneration && dialog.open) await share(actor);
        } catch (error) {
          report(error);
        } finally {
          toggle.disabled = false;
        }
      });
      row.insertBefore(toggle, revoke);
    }

    members.append(row);
  }

  if (!grants.length) members.append(element("p", "Only you"));
}

find("#generate").addEventListener("click", async () => {
  const dialog = find("#invitation");
  const id = dialog.dataset.actor;
  const button = find("#generate");
  const generation = invitationGeneration;
  const role = find("#role").value;
  const includeAttachments = find("#includeBoards").checked;

  button.disabled = true;
  try {
    const { url } = await client.actors.get(id).share({ role, includeAttachments });

    if (
      !dialog.open ||
      generation !== invitationGeneration ||
      role !== find("#role").value ||
      includeAttachments !== find("#includeBoards").checked
    )
      return;

    find("#link").value = location.origin + "/join" + new URL(url).hash;
    find("#copy").textContent = "Copy link";
    find("#generated").hidden = false;
  } catch (error) {
    report(error);
  } finally {
    button.disabled = false;
  }
});
for (const control of ["#includeBoards", "#role"])
  find(control).addEventListener("change", () => {
    find("#generated").hidden = true;
  });
find("#copy").addEventListener("click", async () => {
  find("#link").select();
  try {
    await navigator.clipboard.writeText(find("#link").value);
    find("#copy").textContent = "Copied";
  } catch {
    find("#copy").textContent = "Copy manually";
  }
});
find("#share").addEventListener("click", () => share(sessions.get(current)).catch(report));
find("#shareBoard").addEventListener("click", () => share(boards.get(activeBoard)).catch(report));
find("#create").addEventListener("click", () => ask(true));
for (const button of document.querySelectorAll("#start,#attach"))
  button.addEventListener("click", () => ask(false));
find("#close").addEventListener("click", () => select(current ?? sessions.keys().next().value));
find("#search").addEventListener("input", tree);
for (const button of document.querySelectorAll("#boardMenu,#menu"))
  button.addEventListener("click", () =>
    workspace.classList.toggle(matchMedia("(max-width: 760px)").matches ? "drawer" : "collapsed"),
  );
find("#backdrop").addEventListener("click", () => workspace.classList.remove("drawer"));
find("#settings").addEventListener("click", () => find("#preferences").showModal());
for (const button of document.querySelectorAll("#leave,#logout"))
  button.addEventListener("click", () => {
    sessionStorage.removeItem("token");
    sessionStorage.removeItem("session");
    location.reload();
  });
for (const button of document.querySelectorAll("[data-dismiss]"))
  button.addEventListener("click", () => button.closest("dialog").close());
theme.value = localStorage.theme ?? "system";
function applyTheme() {
  localStorage.theme = theme.value;
  document.documentElement.style.colorScheme =
    theme.value === "system" ? "light dark" : theme.value;
}
theme.addEventListener("change", applyTheme);
applyTheme();
draft.addEventListener("input", () => {
  drafts.set(current, draft.value);
  find("#send").disabled = !draft.value.trim();
});
draft.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    find("#composer").requestSubmit();
  }
});
submit("#login", () => connect({ url: location.origin, token: find("#key").value.trim() }));

if (location.pathname === "/join" && location.hash) {
  const invite = location.href;

  history.replaceState(null, "", "/");
  connect({ invite }).catch(report);
} else if (sessionStorage.token) {
  connect({ url: location.origin, token: sessionStorage.token }).catch(report);
}
