import { Artifact } from "./application.jsx";
import { applicationSource, applicationTitle } from "./application.js";
import { development, ProviderDialog, setupRequest, useProviderMode } from "./provider.jsx";
import * as v from "valibot";
import { useMemo, useLayoutEffect, useEffect, useState, useCallback, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Form } from "react-aria-components";
import {
  Action,
  Cards,
  Composer,
  Entry,
  Icon,
  PaneTools,
  SessionTree,
  Sheet,
  Split,
  Working,
  usePending,
} from "./ui";
import { Settings, NameDialog, ShareDialog } from "./dialogs.jsx";
import { connect, signOut, useWorkspace } from "./connection.js";
import { Activity } from "./runs.jsx";

function Login({ onConnect }) {
  const { run, pending, error } = usePending();

  return (
    <Form
      id="login"
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        const token = new FormData(event.currentTarget).get("key").trim();

        void run(async () => onConnect(await connect({ url: location.origin, token })));
      }}
    >
      <strong className="brand">cueloop</strong>
      <h1>Open your workspace</h1>
      <p>Get the owner key from the host, or use an invitation link to join a chat.</p>
      <code>docker compose exec workspace cueloop workspace key</code>
      <Entry id="key" label="Owner key" secret />
      <Action type="submit" className="primary" isDisabled={pending}>
        Open workspace
      </Action>
      {error && <p role="alert">{error}</p>}
    </Form>
  );
}

function authorLabel(author, principal, members) {
  if (author.type === principal.type && author.id === principal.id) return "You";

  if (author.type === "agent") return "Agent";

  if (author.type === "service") return "Service " + author.id.slice(0, 8);

  return author.id === "owner" ? "Owner" : "Member " + members.get(author.id);
}

function sessionTitle(session) {
  const { title, messages } = session.state;

  if (title !== "New chat") return title;

  return (
    messages
      .find((message) => !message.attachmentId)
      ?.body.trim()
      .split("\n")[0]
      .slice(0, 70) || title
  );
}

function Transcript({ session, principal, actors, open, onPreview }) {
  const log = useRef(null);
  const pinned = useRef(true);
  const [behind, setBehind] = useState(false);
  const messages = session.state.messages;
  const entries = useMemo(() => {
    const members = new Map();

    return messages.flatMap((message) => {
      const { author, attachmentId } = message;

      if (author.type === "human" && author.id !== "owner" && !members.has(author.id))
        members.set(author.id, members.size + 1);

      const mine = author.type === principal.type && author.id === principal.id;
      const html = author.type === "agent" && applicationSource(message.body);

      if (html && actors.has("preview-" + message.id)) return [];

      const attachment = actors.get(attachmentId);

      return [{ message, mine, html, attachment, label: authorLabel(author, principal, members) }];
    });
  }, [messages, principal, actors]);

  const latest = useCallback(() => {
    const chat = log.current.parentElement;

    chat.scrollTop = chat.scrollHeight;
    pinned.current = true;
    setBehind(false);
  }, []);

  useLayoutEffect(() => {
    const chat = log.current.parentElement;

    function observe() {
      pinned.current = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 48;

      if (pinned.current) setBehind(false);
    }
    chat.addEventListener("scroll", observe);
    const resize = new ResizeObserver(() => {
      if (pinned.current) latest();
    });

    resize.observe(chat);
    resize.observe(log.current);

    return () => {
      resize.disconnect();
      chat.removeEventListener("scroll", observe);
    };
  }, [latest]);
  const lastId = messages.at(-1)?.id;
  const ownMessage = entries.at(-1)?.mine;

  useLayoutEffect(() => {
    if (!lastId || pinned.current || ownMessage) latest();
    else setBehind(true);
  }, [lastId, ownMessage, latest]);

  return (
    <>
      <div id="messages" role="log" aria-label="Messages" ref={log}>
        {entries.map(({ message, mine, html, attachment, label }) => {
          if (attachment)
            return (
              <article key={message.id} className="attachment">
                <Action
                  icon={attachment.kind === "artifact" ? "app" : "board"}
                  onPress={() => open(attachment.id)}
                >
                  <span>
                    {attachment.state.title}
                    <small>{attachment.kind === "artifact" ? "Interactive app" : "Board"}</small>
                  </span>
                  <Icon name="expand" />
                </Action>
              </article>
            );

          return (
            <article key={message.id} className={mine ? "outgoing" : "incoming"} aria-label={label}>
              {!mine && (
                <strong>
                  {message.author.type === "agent" && <span aria-hidden="true" className="brand" />}
                  {label}
                </strong>
              )}
              {html ? (
                onPreview ? (
                  <Action icon="app" onPress={() => onPreview(message)}>
                    Open {applicationTitle(html)}
                  </Action>
                ) : (
                  <details>
                    <summary>HTML source</summary>
                    <p>{message.body}</p>
                  </details>
                )
              ) : (
                <p>{message.body}</p>
              )}
            </article>
          );
        })}
      </div>
      {behind && (
        <Action className="jump" onPress={latest}>
          New messages ↓
        </Action>
      )}
    </>
  );
}
function BoardInput({ actorId, draft, onSubmit, prompt = false }) {
  const { run, error, pending } = usePending();

  return (
    <Form
      className={prompt ? "boardPrompt" : "add"}
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await onSubmit(draft.value.trim());
          draft.onChange("");
        });
      }}
    >
      <Entry
        id={(prompt ? "request-" : "card-") + actorId}
        maximumLength={prompt ? 16000 : 160}
        label={prompt ? "Board prompt" : "Card title"}
        placeholder={prompt ? "Ask about this board…" : "Add a card…"}
        {...draft}
        readOnly={pending}
      />
      <Action
        type="submit"
        className="primary"
        icon={prompt ? "send" : "plus"}
        aria-label={prompt ? "Send board prompt" : "Add card"}
        isDisabled={pending}
      />
      {error && <p role="alert">{error}</p>}
    </Form>
  );
}

function usePaneFocus() {
  const focusPane = useRef();

  useEffect(() => {
    if (!focusPane.current) return;

    const heading = document.getElementById("pane-" + focusPane.current);

    if (!heading) return;

    heading.focus();
    focusPane.current = undefined;
  });

  return (id) => {
    focusPane.current = id;
  };
}

function WorkspaceSettings({ connected, dialog, owner, setDialog, close }) {
  return (
    <>
      {dialog === "settings" && (
        <Settings
          onClose={close}
          onProvider={owner && development ? () => setDialog("provider") : undefined}
        />
      )}
      {dialog === "provider" && owner && development && (
        <ProviderDialog key={String(connected)} onClose={close} />
      )}
    </>
  );
}

function visiblePane(narrow, sessionId, bottom, right, maximized) {
  return !narrow && (bottom || right) && [sessionId, bottom?.id, right?.id].includes(maximized)
    ? maximized
    : undefined;
}

function Workspace({ client, disconnect, report, drafts }) {
  const connected = useProviderMode();
  const model = useWorkspace(client, disconnect, report, drafts);
  const { sessions, actors, boards, board, session, owner, access, ready, draft, allowed } = model;
  const [dialog, setDialog] = useState(() =>
    owner && development && !connected && !sessionStorage.setupSkipped ? "provider" : null,
  );
  const [collapsed, setCollapsed] = useState(() => localStorage.sidebar === "hidden");

  useEffect(() => {
    localStorage.sidebar = collapsed ? "hidden" : "visible";
  }, [collapsed]);
  const [slots, setSlots] = useState(() => {
    try {
      return parseLayouts(sessionStorage.panes ?? "{}");
    } catch {
      return {};
    }
  });

  useEffect(() => {
    sessionStorage.panes = JSON.stringify(slots);
  }, [slots]);
  const [maximized, maximize] = useState();
  const [refresh, update] = useState(0);
  const [narrow, setNarrow] = useState(matchMedia("(max-width:760px)").matches);
  const sessionId = session?.id;
  const items = useMemo(() => treeItems(sessions, actors, boards), [actors, sessions, boards]);
  const { track } = model;
  const choices = items.find((item) => item.id === sessionId)?.boards ?? [];
  const { bottom, right } = usePanes({ actors, board, slots, sessionId, ready, track });
  const focused = visiblePane(narrow, sessionId, bottom, right, maximized);
  const close = () => setDialog(null);
  const focusPane = usePaneFocus();

  useEffect(() => {
    const media = matchMedia("(max-width:760px)");
    const change = () => {
      setNarrow(media.matches);
      setDialog((current) => (current === "drawer" ? null : current));
    };

    media.addEventListener("change", change);

    return () => media.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    function search(event) {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== "k" ||
        event.shiftKey ||
        event.altKey ||
        dialog
      )
        return;

      event.preventDefault();

      if (narrow) setDialog("drawer");
      else setCollapsed(false);

      requestAnimationFrame(() => {
        const input = document.getElementById("search");

        input?.focus();
        input?.select();
      });
    }
    window.addEventListener("keydown", search);

    return () => window.removeEventListener("keydown", search);
  }, [narrow, dialog]);
  function place(id, position) {
    const next = { right: right?.id, below: bottom?.id };

    for (const key of ["right", "below"]) if (next[key] === id) delete next[key];

    if (position) next[position] = id;

    setSlots((previous) => ({ ...previous, [sessionId]: next }));
  }
  function show(id) {
    focusPane(id);
    maximize(undefined);

    return model.open(id);
  }
  async function open(id, position) {
    close();
    const parent = items.find((item) => item.boards?.some((child) => child.id === id));

    if (parent) {
      const key = parent.id;
      const next = key === sessionId ? { right: right?.id, below: bottom?.id } : { ...slots[key] };
      const target = position ?? (next.below === id ? "below" : "right");

      if (next.right === id) delete next.right;

      if (next.below === id) delete next.below;

      next[target] = id;
      setSlots((previous) => ({ ...previous, [key]: next }));
    }

    await show(id);
  }
  async function create(title, kind, position = "right") {
    const created =
      kind === "session"
        ? await client.sessions.create({ title })
        : await client.actors.create("board", { sessionId, initial: { title } });

    if (kind === "board") place(created.id, position);

    await show(created.id);
  }
  async function prompt(actor, text) {
    if (!connected) throw new Error("Connect a provider before asking the agent.");

    if (!allowed(actor, "prompt")) throw new Error("Ask the owner for prompt access.");

    if (actor.kind === "session") {
      const request = await client.sessions.get(actor.id).submit(text);

      if (owner)
        void client.runs
          .wait(actor.id, request.id)
          .then((result) => {
            if (result.status === "completed" && applicationSource(result.output))
              return preview({ id: request.id, body: result.output });
          })
          .catch(report);
    } else await client.actors.get(actor.id).submit(text);

    update((value) => value + 1);
  }
  const agentAvailable = connected && allowed(session, "prompt");
  const message = draft(sessionId, agentAvailable ? "agent" : "team");

  const visibleSession = useRef(sessionId);

  useEffect(() => {
    visibleSession.current = sessionId;

    return () => {
      visibleSession.current = undefined;
    };
  }, [sessionId]);
  async function preview(sourceMessage) {
    try {
      const content = applicationSource(sourceMessage.body);

      if (!content) throw new Error("Ask for a complete HTML document.");

      const options = {
        sessionId,
        operationId: "preview-" + sourceMessage.id,

        initial: { title: applicationTitle(content), mediaType: "text/html", content },
      };
      const item = await client.actors
        .create("artifact", { ...options, id: options.operationId })
        .catch((error) => {
          if (error.code !== "operation_conflict") throw error;

          // Existing previews were created with server-assigned identifiers.
          return client.actors.create("artifact", options);
        });

      if (visibleSession.current !== sessionId) return;

      place(item.id, "right");
      await show(item.id);
    } catch (error) {
      report(error);
    }
  }
  async function send(text) {
    if (text.startsWith("/board ")) await create(text.slice(7).trim(), "board");
    else if (text.startsWith("/agent ")) await prompt(session, text.slice(7).trim());
    else if (message.mode === "agent") await prompt(session, text);
    else await client.sessions.get(sessionId).send(text);

    draft(sessionId).onChange("");
  }
  function menu() {
    if (narrow) setDialog("drawer");
    else setCollapsed((value) => !value);
  }
  async function newChat() {
    close();
    await create("New chat", "session");
    requestAnimationFrame(() => document.getElementById("draft")?.focus());
  }
  const sidebar = (
    <aside>
      <div className="rail-head">
        <strong className="brand">cueloop</strong>
        {!narrow && <Action icon="menu" aria-label="Toggle sessions" onPress={menu} />}
      </div>
      {owner && (
        <Action id="create" icon="new" onPress={() => void newChat().catch(report)}>
          New chat
        </Action>
      )}
      <SessionTree items={items} selected={board?.id ?? sessionId} onOpen={(id) => open(id)} />
      <Action id="settings" icon="settings" onPress={() => setDialog("settings")}>
        Settings
      </Action>
    </aside>
  );

  function split(position) {
    const candidate = choices.find((item) => item.id !== right?.id && item.id !== bottom?.id);

    if (candidate) void open(candidate.id, position);
    else setDialog(position);
  }
  function isOnlyPane(id) {
    return !session || focused === id;
  }
  function header(actor) {
    const chat = actor.kind === "session";
    const count = access.get(actor.id)?.count;
    const showMenu = narrow || (collapsed && (chat || isOnlyPane(actor.id)));
    const title = chat ? sessionTitle(actor) : actor.state.title;
    const multiple = session && (right || bottom);

    function splitAction(position, item) {
      if (
        !chat ||
        item ||
        focused ||
        (!owner && !choices.some((choice) => choice.id !== right?.id && choice.id !== bottom?.id))
      )
        return;

      return () => split(position);
    }

    return (
      <header>
        {showMenu && <Action icon="menu" aria-label="Toggle sessions" onPress={menu} />}
        {!chat && session && narrow && (
          <Action icon="back" aria-label="Back to chat" onPress={() => open(sessionId)} />
        )}
        {!chat && <Icon name={actor.kind === "artifact" ? "app" : "board"} />}
        <h1 id={"pane-" + actor.id} title={title} tabIndex={-1}>
          {title}
        </h1>
        {count > 1 && <small>{count} online</small>}
        {owner && (
          <Action
            icon="share"
            aria-label={"Share " + actor.state.title}
            onPress={() => setDialog({ share: actor.id })}
          />
        )}
        {!narrow && (
          <PaneTools
            maximized={!!focused}
            onRight={splitAction("right", right)}
            onBelow={splitAction("below", bottom)}
            onMaximize={
              multiple
                ? () => {
                    focusPane(actor.id);
                    maximize(focused ? undefined : actor.id);
                  }
                : undefined
            }
            onClose={
              !chat && session
                ? () => {
                    place(actor.id);
                    void open(sessionId);
                  }
                : undefined
            }
          />
        )}
      </header>
    );
  }
  function pane(item) {
    const handle = client.actors.get(item.id);
    const editable = allowed(item, "edit");
    const change = (name, input) => handle.call(name, input).catch(report);

    return (
      <section
        className="pane board"
        data-zoom={(narrow ? board?.id === item.id : focused === item.id) || undefined}
        key={item.id}
        aria-label={item.state.title}
      >
        {header(item)}
        {item.kind === "artifact" ? (
          <Artifact
            actor={item}
            client={client}
            owner={owner}
            connected={connected}
            draft={draft("edit/" + item.id)}
          />
        ) : (
          <>
            <Activity
              connected={connected}
              actor={item}
              client={client}
              owner={owner}
              refresh={refresh}
            />
            {connected && allowed(item, "prompt") && (
              <BoardInput
                actorId={item.id}
                prompt
                draft={draft("prompt/" + item.id)}
                onSubmit={(text) => prompt(item, text)}
              />
            )}
            {editable && (
              <BoardInput
                actorId={item.id}
                draft={draft(item.id)}
                onSubmit={(title) => handle.call("addCard", { title })}
              />
            )}
            <Cards
              cards={item.state.cards}
              groups={item.state.release?.groups}
              editable={editable}
              onMove={(id, status) => change("moveCard", { id, status })}
              onCycle={(id) => change("cyclePriority", { id })}
            />
          </>
        )}
      </section>
    );
  }
  function conversation() {
    const empty = !session.state.messages.length;

    return (
      <section
        data-zoom={(narrow ? !board : focused === sessionId) || undefined}
        aria-label="Conversation"
        key={sessionId}
        className={empty ? "pane empty" : "pane"}
      >
        {header(session)}
        <section id="chat" aria-label="Chat">
          {empty && (
            <div id="empty">
              <strong className="brand" />
              <h1>{agentAvailable ? "What shall we build?" : "Start a conversation"}</h1>
            </div>
          )}
          <Transcript
            onPreview={owner ? preview : undefined}
            session={session}
            actors={actors}
            principal={client.principal}
            open={open}
          />
        </section>
        <Activity
          connected={connected}
          actor={session}
          client={client}
          owner={owner}
          refresh={refresh}
        />
        {allowed(session, "edit") && (
          <Composer
            value={message.value}
            onChange={message.onChange}
            mode={message.mode}
            setMode={message.setMode}
            agentAvailable={agentAvailable}
            onConnect={owner && development && !connected ? () => setDialog("provider") : undefined}
            onSend={send}
            onAttach={owner ? () => setDialog("board") : undefined}
          />
        )}
      </section>
    );
  }
  function panes() {
    if (!ready) return <Working label="Opening workspace" />;

    if (!session)
      return board ? (
        pane(board)
      ) : (
        <section id="unavailable">
          <h1>No shared items</h1>
          <p>Ask the owner for a new invitation.</p>
          <Action onPress={signOut}>Sign out</Action>
        </section>
      );

    const chat = conversation();

    const top = right ? <Split direction="horizontal" first={chat} second={pane(right)} /> : chat;

    return bottom ? <Split direction="vertical" first={top} second={pane(bottom)} /> : top;
  }

  return (
    <div id="workspace" className={session ? "has-session" : ""}>
      {!narrow && !collapsed && sidebar}
      <main className="stage" aria-label="Workspace panes">
        {panes()}
      </main>
      {dialog === "drawer" && (
        <Sheet drawer title="Sessions" onClose={close}>
          {sidebar}
        </Sheet>
      )}
      <WorkspaceSettings {...{ connected, dialog, owner, setDialog, close }} />
      {dialog?.share && actors.has(dialog.share) && (
        <ShareDialog
          title={dialog.share === sessionId ? sessionTitle(session) : undefined}
          actor={actors.get(dialog.share)}
          client={client}
          onClose={close}
        />
      )}
      {["board", "below", "right"].includes(dialog) && (
        <NameDialog
          title="New board"
          onCreate={(title) => create(title, "board", dialog === "below" ? "below" : "right")}
          onClose={close}
        />
      )}
    </div>
  );
}

const invitation = location.pathname === "/join" && location.hash ? location.href : null;

if (invitation) history.replaceState(null, "", "/");

document.documentElement.style.colorScheme = ["light", "dark"].includes(localStorage.theme)
  ? localStorage.theme
  : "light dark";

function Application() {
  const [client, setClient] = useState();
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);
  const drafts = useState(new Map());
  const report = useCallback((error) => setNotice(error.message), []);
  const disconnect = useCallback(() => {
    setClient(undefined);
    setAttempt((previous) => previous + 1);
  }, []);

  useEffect(() => {
    if (!notice) return;

    const timer = setTimeout(() => setNotice(""), 6000);

    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (client) return;

    const credentials =
      !attempt && invitation
        ? { invite: invitation }
        : { url: location.origin, token: sessionStorage.token };

    if (!credentials.token && !credentials.invite) return;

    const timer = setTimeout(
      () =>
        connect(credentials)
          .then(setClient)
          .catch((error) => {
            if (credentials.token && error.code !== "unauthorized") disconnect();
            else {
              if (credentials.token) sessionStorage.removeItem("token");

              report(error);
              setAttempt(0);
            }
          }),
      attempt ? Math.min(10000, 500 * 2 ** (attempt - 1)) : 0,
    );

    return () => clearTimeout(timer);
  }, [attempt, client, disconnect, report]);
  useEffect(() => () => client?.close(), [client]);

  return (
    <>
      {client ? (
        <Workspace client={client} drafts={drafts} disconnect={disconnect} report={report} />
      ) : attempt ? (
        <Working label="Reconnecting" />
      ) : (
        <Login onConnect={setClient} />
      )}
      {notice && (
        <output id="notice" role="alert">
          {notice}
        </output>
      )}
    </>
  );
}

async function mount() {
  let error;

  if (development && !invitation && location.hash.startsWith("#setup=")) {
    const ticket = location.hash.slice(7);

    history.replaceState(null, "", "/");
    try {
      sessionStorage.token = (await setupRequest("claim", ticket)).token;
    } catch {
      error =
        "This private link expired or was already used. Restart the dev server for a new link.";
    }
  }

  createRoot(document.getElementById("root")).render(
    error ? <p role="alert">{error}</p> : <Application />,
  );
}
void mount();

function attachmentItem(actor) {
  const { id, state } = actor;

  if (actor.kind !== "board") return { id, title: state.title };

  const done = state.cards.filter((card) => card.status === "Done").length;

  return { id, title: state.title, progress: { done, total: state.cards.length } };
}

function treeItems(sessions, actors, boards) {
  const items = sessions.map((item) => ({
    id: item.id,
    title: sessionTitle(item),
    boards: item.state.messages
      .map((message) => actors.get(message.attachmentId))
      .filter(Boolean)
      .map(attachmentItem),
  }));
  const attached = new Set(items.flatMap((item) => item.boards.map((child) => child.id)));

  for (const item of boards) if (!attached.has(item.id)) items.push(attachmentItem(item));

  return items;
}

function usePanes({ actors, board, slots, sessionId, ready, track }) {
  function attachment(id) {
    const actor = actors.get(id);

    if (
      actor &&
      ["board", "artifact"].includes(actor.kind) &&
      actors.get(sessionId)?.state.messages.some((message) => message.attachmentId === id)
    )
      return actor;
  }
  const bottom = attachment(slots[sessionId]?.below);
  const right = board && board.id !== bottom?.id ? board : attachment(slots[sessionId]?.right);

  useEffect(() => {
    if (!ready) return;

    const ids = [right?.id, bottom?.id].filter((id) => id && id !== board?.id);

    if (!ids.length) return;

    return track(ids);
  }, [ready, right?.id, bottom?.id, board?.id, track]);

  return { bottom, right };
}

function parseLayouts(value) {
  const slot = v.strictObject({ right: v.optional(v.string()), below: v.optional(v.string()) });

  return v.parse(v.pipe(v.string(), v.parseJson(), v.record(v.string(), slot)), value);
}
