import { useState } from "react";
import { Form } from "react-aria-components";
import { Action, Choice, Entry, usePending } from "./ui";
import { editApplication, publishVersion } from "./application.js";
import { Activity } from "./runs.jsx";

const policy =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'";

function AppFrame({ state, hidden }) {
  return (
    <iframe
      hidden={hidden}
      title={state.title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; payment 'none'"
      srcDoc={
        '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
        policy +
        '"><meta name="referrer" content="no-referrer">' +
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
      <AppFrame hidden={source} key={current.revision} state={current.state} />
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
