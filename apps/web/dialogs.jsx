import { useEffect, useState } from "react";
import { Checkbox, Form } from "react-aria-components";
import { Action, Choice, Entry, Sheet, usePending } from "./ui";
import { signOut } from "./connection.js";

export function Settings({ onClose, onProvider }) {
  const [theme, setTheme] = useState(localStorage.theme ?? "system");

  return (
    <Sheet title="Settings" onClose={onClose}>
      <div className="setting">
        Appearance
        <Choice
          label="Appearance"
          options={{ system: "System", light: "Light", dark: "Dark" }}
          value={theme}
          onChange={(value) => {
            localStorage.theme = value;
            document.documentElement.style.colorScheme = value === "system" ? "light dark" : value;
            setTheme(value);
          }}
        />
      </div>
      {onProvider && (
        <div className="setting">
          Agent<Action onPress={onProvider}>Connect provider</Action>
        </div>
      )}
      <footer>
        <Action onPress={signOut}>Sign out</Action>
        <Action className="primary" onPress={onClose}>
          Done
        </Action>
      </footer>
    </Sheet>
  );
}

export function NameDialog({ title, onCreate, onClose }) {
  const { pending, error, run } = usePending();

  return (
    <Sheet title={title} onClose={onClose}>
      <Form
        onSubmit={(event) => {
          event.preventDefault();
          const name = new FormData(event.currentTarget).get("name").trim();

          void run(async () => {
            await onCreate(name);
            onClose();
          });
        }}
      >
        <Entry id="name" label="Title" autoFocus />
        {error && <p role="alert">{error}</p>}
        <footer>
          <Action onPress={onClose}>Cancel</Action>
          <Action className="primary" type="submit" isDisabled={pending}>
            Create
          </Action>
        </footer>
      </Form>
    </Sheet>
  );
}

export function ShareDialog({ client, actor, title, onClose }) {
  const [role, setRole] = useState("participant");
  const [include, setInclude] = useState(false);
  const [link, setLink] = useState("");
  const [copy, setCopy] = useState("Copy link");
  const [members, setMembers] = useState(null);
  const { pending, error, run } = usePending();
  const actorId = actor.id;

  async function reload() {
    setMembers(await client.permissions.list(actorId));
  }
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let closed = false;

    client.permissions
      .list(actorId)
      .then((result) => {
        if (!closed) setMembers(result);
      })
      .catch((reason) => {
        if (!closed) setLoadError(reason.message);
      });

    return () => {
      closed = true;
    };
  }, [client, actorId]);

  async function invite() {
    const { url } = await client.actors.get(actorId).share({ role, includeAttachments: include });

    setLink(location.origin + "/join" + new URL(url).hash);
    setCopy("Copy link");
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopy("Copied");
    } catch {
      document.getElementById("link").select();
      setCopy("Copy manually");
    }
  }

  return (
    <Sheet title={"Share " + (title ?? actor.state.title)} onClose={onClose}>
      <div id="invitation">
        <p>One use, valid for 24 hours. Accepted grants last until revoked.</p>
        <div className="setting">
          Access
          <Choice
            label="Access"
            value={role}
            options={{ participant: "Can edit", viewer: "Can view" }}
            disabled={pending}
            onChange={(value) => {
              setRole(value);
              setLink("");
            }}
          />
        </div>
        {actor.kind === "session" && (
          <Checkbox
            isDisabled={pending}
            isSelected={include}
            onChange={(next) => {
              setInclude(next);
              setLink("");
            }}
          >
            <span aria-hidden="true">{include ? "✓" : ""}</span> Include current attachments
          </Checkbox>
        )}
        {(actor.kind === "artifact" || (actor.kind === "session" && include)) && (
          <p>Anyone with app access can read its prompts and replies.</p>
        )}
        <Action id="generate" className="primary" isDisabled={pending} onPress={() => run(invite)}>
          Create invitation
        </Action>
        {link && (
          <div id="generated">
            <Entry label="Invitation link" id="link" readOnly value={link} />
            <Action onPress={copyLink}>{copy}</Action>
          </div>
        )}
        <h2>Access to this item</h2>
        <p>Manage each attachment separately.</p>
        <div id="members">
          {loadError && <p role="alert">{loadError}</p>}
          {!members && !loadError && <p role="status">Loading access…</p>}
          {members?.length === 0 && !loadError && !pending && <p>Only you</p>}
          {members?.map(({ principal, actions, expiresAt }) => {
            const editor = actions.includes("edit");
            const prompts = actions.includes("prompt");
            const name = principal.type + " " + principal.id.slice(0, 8);
            const toggle = prompts ? "Stop prompts" : "Allow prompts";

            return (
              <div key={principal.type + principal.id}>
                <span>
                  {name} · {editor ? "Editor" : "Viewer"}
                </span>
                {editor && principal.type === "human" && (
                  <Action
                    isDisabled={pending}
                    aria-label={toggle + " for " + name}
                    onPress={() =>
                      run(async () => {
                        await client.permissions.grant({
                          actorId,
                          principal,
                          expiresAt,
                          actions: prompts
                            ? actions.filter((item) => item !== "prompt")
                            : [...actions, "prompt"],
                        });
                        await reload();
                      })
                    }
                  >
                    {toggle}
                  </Action>
                )}
                <Action
                  isDisabled={pending}
                  aria-label={"Revoke access for " + name}
                  onPress={() =>
                    run(async () => {
                      await client.permissions.revoke({ actorId, principal });
                      await reload();
                    })
                  }
                >
                  Revoke
                </Action>
              </div>
            );
          })}
        </div>
        {error && <p role="alert">{error}</p>}
        <footer>
          <Action onPress={onClose}>Done</Action>
        </footer>
      </div>
    </Sheet>
  );
}
