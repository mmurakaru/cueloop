import { useMemo, useEffect, useState, useRef, useCallback } from "react";
import { createCueloop } from "@90percent/cueloop";

export function signOut() {
  sessionStorage.removeItem("token");
  sessionStorage.removeItem("session");
  sessionStorage.removeItem("panes");
  location.reload();
}

export async function connect(credentials) {
  const client = await createCueloop(credentials);

  sessionStorage.token = client.connection.token;

  return client;
}

export function useWorkspace(client, disconnect, report, draftState) {
  const [actors, setActors] = useState(new Map());
  const [access, setAccess] = useState(new Map());
  const [drafts, setDrafts] = draftState;
  const reload = useRef();
  const [selection, select] = useState(sessionStorage.session);
  const [ready, setReady] = useState(false);
  const sessionId = actors.get(selection)?.kind === "session" ? selection : undefined;
  const sessions = useMemo(
    () => [...actors.values()].filter((item) => item.kind === "session").toReversed(),
    [actors],
  );
  const boards = useMemo(
    () => [...actors.values()].filter((item) => ["board", "artifact"].includes(item.kind)),
    [actors],
  );
  const board =
    boards.find((item) => item.id === selection) ?? (!sessions.length ? boards[0] : undefined);
  const session =
    sessions.find((item) =>
      board
        ? item.state.messages.some((message) => message.attachmentId === board.id)
        : item.id === sessionId,
    ) ?? (!board ? sessions[0] : undefined);
  const current = session?.id;
  const active = board?.id;
  const owner = client.principal.type === "human" && client.principal.id === "owner";

  useEffect(() => {
    let closed = false;
    const subscriptions = new Map();

    function remove(id, error) {
      if (closed) return;

      if (error.code === "disconnected") return disconnect();

      subscriptions.delete(id);
      setActors((previous) => {
        const next = new Map(previous);

        next.delete(id);

        return next;
      });
      setAccess((previous) => {
        const next = new Map(previous);

        next.delete(id);

        return next;
      });
      setDrafts((previous) => {
        const next = new Map(previous);

        next.delete(id);
        next.delete("prompt/" + id);

        return next;
      });
      report(error);
    }
    async function watch(id) {
      const stop = await client.actors.get(id).subscribe(
        (snapshot) => {
          if (!closed) setActors((previous) => new Map(previous).set(id, snapshot));
        },
        (error) => remove(id, error),
      );

      if (closed) stop();

      return stop;
    }
    async function refresh() {
      try {
        const list = await client.actors.list();

        if (closed) return;

        await Promise.all(
          list
            .filter((item) => ["board", "session", "artifact"].includes(item.kind))
            .map(({ id }) => {
              if (!subscriptions.has(id))
                subscriptions.set(
                  id,
                  watch(id).catch((error) => remove(id, error)),
                );

              return subscriptions.get(id);
            }),
        );

        if (!closed) setReady(true);
      } catch (error) {
        if (closed) return;

        if (error.code === "disconnected") disconnect();
        else report(error);
      }
    }
    reload.current = refresh;
    void refresh();
    const interval = setInterval(refresh, 4000);

    document.addEventListener("visibilitychange", refresh);

    return () => {
      closed = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
      for (const promise of subscriptions.values()) void promise.then((stop) => stop?.());
    };
  }, [client, disconnect, report, setDrafts]);

  const track = useCallback(
    (ids) => {
      let closed = false;

      async function refresh(id) {
        try {
          const [present, actions] = await Promise.all([
            client.actors.get(id).presence(),
            client.permissions.current(id),
          ]);

          if (!closed)
            setAccess((previous) => new Map(previous).set(id, { count: present.length, actions }));
        } catch (error) {
          if (!closed && error.code !== "disconnected") report(error);
        }
      }
      function update() {
        for (const id of ids) if (id) void refresh(id);
      }
      update();
      const timer = setInterval(update, 4000);

      return () => {
        closed = true;
        clearInterval(timer);
      };
    },
    [client, report],
  );

  useEffect(() => track([current, active]), [current, active, track]);

  async function open(id) {
    if (!actors.has(id)) await reload.current();

    sessionStorage.session = id;
    select(id);
  }
  function allowed(item, action) {
    const actions = access.get(item?.id)?.actions ?? [];

    return !!item && (owner || actions.includes(action));
  }
  function draft(id, defaultMode) {
    const saved = drafts.get(id);

    return {
      value: saved?.value ?? "",
      mode: saved?.mode ?? defaultMode,
      setMode: (mode) =>
        setDrafts((previous) =>
          new Map(previous).set(id, { ...previous.get(id), mode, explicit: true }),
        ),
      onChange: (value) =>
        setDrafts((previous) => {
          const next = new Map(previous);
          const existing = previous.get(id);

          if (value || existing?.explicit)
            next.set(id, { ...existing, value, mode: existing?.mode ?? defaultMode });
          else next.delete(id);

          return next;
        }),
    };
  }

  return {
    track,
    sessions,
    boards,
    actors,
    ready,
    session,
    board,
    owner,
    access,
    open,
    allowed,
    draft,
  };
}
