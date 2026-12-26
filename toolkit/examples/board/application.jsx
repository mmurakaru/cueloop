import * as v from "valibot";
import { useEffect, useRef, useState } from "react";
import { Form } from "react-aria-components";
import { Action, Choice, Entry, usePending } from "./ui";
import { editApplication, publishVersion } from "./application.js";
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

function AppFrame({ actor, hidden, client }) {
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
}

function Versions({ actor, client, owner, connected, draft }) {
  const [selection, setSelection] = useState();
  const history = selection?.base === actor.revision ? selection.version : undefined;
  const [source, setSource] = useState(false);
  const [refresh, update] = useState(0);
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
      {owner && connected && !history && (
        <>
          <Activity {...{ actor, client, owner, connected, refresh }} />
          <Form
            className="app-edit"
            onSubmit={(event) => {
              event.preventDefault();
              const text = draft.value.trim();

              if (!text || pending) return;

              void run(async () => {
                await editApplication(client, actor, text, () => update((value) => value + 1));
                draft.onChange("");
              });
            }}
          >
            <Entry
              id={"edit-" + actor.id}
              maximumLength={16000}
              label="Edit app"
              placeholder="Describe a change…"
              {...draft}
              readOnly={pending}
            />
            <Action
              type="submit"
              className="primary"
              aria-label="Apply edit"
              icon="send"
              isDisabled={pending || !draft.value.trim()}
            />
          </Form>
        </>
      )}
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
