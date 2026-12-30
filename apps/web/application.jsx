import * as v from "valibot";
import { memo, useEffect, useRef, useState } from "react";
import { Form, TextArea, TextField } from "react-aria-components";
import { Action, Choice, usePending } from "./ui";
import { applicationResponse, editApplication, publishVersion } from "./application.js";
import { Activity } from "./runs.jsx";

const policy =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'";

function installInspector() {
  window.addEventListener("message", (event) => {
    if (event.source !== parent || event.data !== "cueloop.inspect" || !event.ports[0]) return;

    const copy = document.documentElement.cloneNode(true);

    copy.querySelector("script[data-cueloop-inspector]")?.remove();
    const controls = copy.querySelectorAll("input,textarea,option");

    document.querySelectorAll("input,textarea,option").forEach((control, index) => {
      const target = controls[index];

      if (control instanceof HTMLTextAreaElement) target.textContent = control.value;
      else if (control instanceof HTMLOptionElement)
        target.toggleAttribute("selected", control.selected);
      else if (control.type === "password" || control.type === "file")
        target.removeAttribute("value");
      else {
        target.setAttribute("value", control.value);
        target.toggleAttribute("checked", control.checked);
      }
    });
    let state;

    try {
      state = JSON.stringify(window.cueloopState?.());
    } catch {
      state = undefined;
    }

    event.ports[0].postMessage({ html: copy.outerHTML, text: document.body.innerText, state });
  });
}

async function capturePreview(frame) {
  const channel = new MessageChannel();
  const result = Promise.withResolvers();
  const timer = setTimeout(() => result.reject(new Error("Preview unavailable")), 2000);

  try {
    channel.port1.addEventListener(
      "message",
      ({ data }) => {
        const view = v.safeParse(
          v.strictObject({ html: v.string(), text: v.string(), state: v.optional(v.string()) }),
          data,
        );

        if (!view.success) return result.reject(new Error("Invalid preview"));

        if (new TextEncoder().encode(JSON.stringify(view.output)).length > 1_000_000)
          return result.reject(new Error("Preview too large"));

        result.resolve(view.output);
      },
      { once: true },
    );
    channel.port1.start();
    frame.contentWindow.postMessage("cueloop.inspect", "*", [channel.port2]);

    return await result.promise;
  } finally {
    clearTimeout(timer);
    channel.port1.close();
  }
}

const AppFrame = memo(function AppFrame({ actor, hidden, client }) {
  const frame = useRef(null);
  const { state, id, revision } = actor;

  useEffect(() => {
    if (client) return client.registerPreview(id, revision, () => capturePreview(frame.current));
  }, [client, id, revision]);

  return (
    <iframe
      ref={frame}
      hidden={hidden}
      title={state.title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; payment 'none'"
      srcDoc={
        '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
        policy +
        '"><meta name="referrer" content="no-referrer">' +
        "<script data-cueloop-inspector>(" +
        installInspector.toString() +
        ")()</script>" +
        state.content
      }
    />
  );
});

function AppAnswer({ run, client }) {
  const [output, setOutput] = useState();

  useEffect(() => {
    if (output !== undefined || run.output !== undefined || run.status !== "completed") return;

    let closed = false;

    void client.runs.get(run.actorId, run.id).then(
      (result) => {
        if (!closed) setOutput(result.output);
      },
      () => {
        if (!closed) setOutput(null);
      },
    );

    return () => {
      closed = true;
    };
  }, [client, run.actorId, run.id, run.output, run.status, output]);

  if (run.status === "cancelled") return "Stopped.";

  if (run.status !== "completed")
    return ["queued", "executing"].includes(run.status) ? null : "Request interrupted.";

  const body = run.output ?? output;

  if (body === undefined) return "Loading reply…";

  if (body === null)
    return (
      <Action
        onPress={() => {
          setOutput(undefined);
        }}
      >
        Retry loading reply
      </Action>
    );

  const reply = applicationResponse(body);

  if (!reply) return "Reply unavailable.";

  return reply.answer ?? "Edit prepared.";
}

function AppHistory({ runs, client, recent }) {
  const log = useRef(null);
  const turns = new Map(runs.map((run) => [run.id, run]));

  for (const turn of recent) if (turns.has(turn.id) || !turn.reply) turns.set(turn.id, turn);

  const messages = [...turns.values()].slice(-10);
  const last = messages.at(-1);

  const latest = last && [last.id, last.status, !!last.reply].join("/");

  useEffect(() => {
    if (latest) log.current.scrollTop = log.current.scrollHeight;
  }, [latest]);

  return (
    <div className="app-history" role="log" aria-label="App chat" ref={log}>
      {!messages.length && <p>Ask about this app or describe a change.</p>}
      {messages.map((turn) => (
        <article key={turn.id}>
          <p aria-label="You">{turn.prompt}</p>
          <div>{turn.local ? turn.reply : <AppAnswer run={turn} client={client} />}</div>
        </article>
      ))}
    </div>
  );
}

function AppChat({ actor, client, draft, pending, run }) {
  const [expanded, setExpanded] = useState(false);
  const [recent, setRecent] = useState([]);
  const [refresh, update] = useState(0);
  const input = useRef(null);

  function submit(event) {
    event.preventDefault();
    const prompt = draft.value.trim();

    if (!prompt || pending) return;

    setExpanded(true);
    input.current.focus();
    void run(async () => {
      const optimistic = crypto.randomUUID();
      let id = optimistic;

      function show(reply) {
        const turn = { local: true, id, prompt, reply };

        setRecent((previous) =>
          [...previous.filter((item) => item.id !== optimistic && item.id !== turn.id), turn].slice(
            -10,
          ),
        );
      }

      show();
      try {
        const reply = await editApplication(client, actor, prompt, (request) => {
          id = request.id;
          show();
          update((value) => value + 1);
        });

        show(reply);
        draft.onChange("");
      } catch (error) {
        show("No changes applied.");
        throw error;
      } finally {
        update((value) => value + 1);
      }
    });
  }

  return (
    <div className="app-chat">
      <Activity owner connected {...{ actor, client, refresh }}>
        {({ runs }) =>
          expanded && <AppHistory runs={runs.toReversed()} client={client} recent={recent} />
        }
      </Activity>
      <Form className="app-edit" aria-label="App composer" onSubmit={submit}>
        <Action
          icon="chat"
          aria-label={expanded ? "Hide app chat" : "Show app chat"}
          aria-expanded={expanded}
          onPress={() => setExpanded(!expanded)}
        />
        <TextField
          aria-label="Edit app"
          value={pending ? "" : draft.value}
          onChange={draft.onChange}
          isReadOnly={pending}
        >
          <TextArea
            ref={input}
            rows={1}
            maxLength={16000}
            placeholder={pending ? "Waiting for reply…" : "Ask or edit this app…"}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </TextField>
        <Action
          type="submit"
          className="primary"
          aria-label="Apply edit"
          icon="send"
          isDisabled={pending || !draft.value.trim()}
        />
      </Form>
    </div>
  );
}

function Versions({ actor, client, owner, connected, draft }) {
  const [selection, setSelection] = useState();
  const history = selection?.base === actor.revision ? selection.version : undefined;
  const [source, setSource] = useState(false);
  const { run, error, pending } = usePending();
  const current = history ?? actor;
  const options = Object.fromEntries(
    Array.from({ length: actor.revision }, (_, index) => [
      String(index + 1),
      "Version " + (index + 1),
    ]),
  );
  const handle = client.actors.get(actor.id);

  return (
    <>
      <div className="versions">
        <Choice
          label="App version"
          value={String(current.revision)}
          options={options}
          disabled={pending}
          onChange={(value) =>
            void run(async () =>
              setSelection(
                Number(value) === actor.revision
                  ? undefined
                  : { base: actor.revision, version: await handle.revision(Number(value)) },
              ),
            )
          }
        />
        {owner && history && (
          <Action
            isDisabled={pending}
            onPress={() => void run(() => publishVersion(client, actor, history.state.content))}
          >
            Restore
          </Action>
        )}
        <Action onPress={() => setSource(!source)}>{source ? "Preview" : "Source"}</Action>
      </div>
      {source && <pre className="content">{current.state.content}</pre>}
      <AppFrame
        hidden={source}
        key={current.revision}
        actor={current}
        client={owner ? client : undefined}
      />
      {owner && connected && !history && <AppChat {...{ actor, client, draft, pending, run }} />}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function Artifact(properties) {
  const { actor } = properties;

  if (actor.state.mediaType !== "text/html")
    return <pre className="content">{actor.state.content}</pre>;

  return <Versions key={actor.id} {...properties} />;
}
