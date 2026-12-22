import { createCueloop } from "@90percent/cueloop";
import { find, element, action, renderTree, renderCards } from "./view.js";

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

  if (!board) return;

  find("#boardTitle").textContent = board.state.title;
  renderCards(board.state.cards, (id, status) => {
    client.actors.get(board.id).call("moveCard", { id, status }).catch(report);
  });
}

function select(sessionId, boardId) {
  current = sessionId;
  sessionStorage.session = sessionId ?? "";
  activeBoard = boardId;
  find("#unavailable").hidden = sessions.size + boards.size > 0;
  workspace.classList.remove("drawer");
  draft.value = drafts.get(current) ?? "";
  find("#send").disabled = !draft.value.trim();
  find("#card").value = drafts.get(boardId) ?? "";
  tree();
  transcript();
  showBoard();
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
  const actors = await client.actors.list();

  await Promise.all(
    actors
      .filter((actor) => ["session", "board"].includes(actor.kind))
      .map((actor) => watch(actor.id)),
  );
  transcript();
}

async function subscribe(id) {
  await client.actors.get(id).subscribe(
    (snapshot, change) => {
      if (change?.method === "session.attach") refresh().catch(report);

      const session = snapshot.kind === "session";
      const collection = session ? sessions : boards;

      collection.set(id, snapshot);
      tree();

      if (id === current) transcript();

      if (id === activeBoard) showBoard();
    },
    (error) => {
      subscriptions.delete(id);

      if (error.code === "disconnected") {
        for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
        workspace.hidden = true;
        sessions.clear();
        boards.clear();
        drafts.clear();
        select();
        find("#login").hidden = false;
        report(new Error("Disconnected. Reload to reconnect."));

        return;
      }

      sessions.delete(id);
      boards.delete(id);
      drafts.delete(id);
      for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
      select(
        sessions.has(current) ? current : sessions.keys().next().value,
        boards.has(activeBoard) ? activeBoard : undefined,
      );
      report(error);
    },
  );
}

async function connect(credentials) {
  client = await createCueloop(credentials);
  sessionStorage.token = client.connection.token;
  const owner = client.principal.type === "human" && client.principal.id === "owner";

  for (const selector of ["#create", "#start", "#attach", "#share", "#shareBoard"])
    find(selector).hidden = !owner;
  await refresh();
  find("#login").hidden = true;
  find("#key").value = "";
  workspace.hidden = false;
  const previous = sessionStorage.session;

  select(
    sessions.has(previous) ? previous : sessions.keys().next().value,
    sessions.size ? undefined : boards.keys().next().value,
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

submit("#composer", async () => {
  const session = current;
  const text = draft.value.trim();

  if (!text) return;

  if (text.startsWith("/board ")) await createBoard(text.slice(7).trim());
  else await client.sessions.get(session).send(text);

  drafts.delete(session);

  if (current === session) {
    draft.value = "";
    find("#send").disabled = true;
    requestAnimationFrame(() => draft.focus());
  }
});

find("#card").addEventListener("input", () => drafts.set(activeBoard, find("#card").value));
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

async function share(actor) {
  const { url } = await client.actors.get(actor.id).share({ role: "participant" });

  find("#inviteTitle").textContent = "Share " + actor.state.title;
  find("#link").value = location.origin + "/join" + new URL(url).hash;
  find("#copy").textContent = "Copy link";
  find("#invitation").showModal();
}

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
