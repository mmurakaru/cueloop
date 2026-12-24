import { useEffect, useState } from "react";
import { Action, Sheet } from "./ui";

export const development = document.documentElement.dataset.dev === "true";

export async function setupRequest(action, token = sessionStorage.token) {
  const response = await fetch("/setup", {
    method: "POST",
    redirect: "error",
    headers: { Authorization: "Bearer " + token, "X-Cueloop-Setup": action },
  });

  if (!response.ok)
    throw new Error("Could not reach local setup. Restart the dev server and try again.");

  return response.json();
}

export function ProviderDialog({ onClose }) {
  const [status, setStatus] = useState({ state: "loading" });
  const [action, setAction] = useState({ command: "status" });
  const busy = ["loading", "pending", "checking"].includes(status.state);

  useEffect(() => {
    let stopped = false;
    let timer;

    async function check(command) {
      try {
        const next = await setupRequest(command);

        if (stopped) return;

        if (next.model) document.documentElement.dataset.agent = "kundi";

        setStatus(next);

        if (["pending", "checking"].includes(next.state))
          timer = setTimeout(() => check("status"), 750);
      } catch {
        if (!stopped) setStatus({ state: "error" });
      }
    }
    void check(action.command);

    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [action]);

  function close() {
    if (busy) void setupRequest("cancel").catch(() => {});

    sessionStorage.setupSkipped = "true";
    onClose();
  }
  function start(provider) {
    setStatus({ state: "loading" });
    setAction({ command: provider });
  }
  const connected = Boolean(status.model);

  return (
    <Sheet title={connected ? "Kundi is connected" : "Connect Kundi"} onClose={close}>
      <div className="provider">
        {busy ? (
          <>
            <p role="status">
              {status.state === "checking"
                ? "Finding available models…"
                : status.state === "loading"
                  ? "Preparing sign-in…"
                  : status.provider === "xai"
                    ? "Confirm the code in Grok to finish signing in."
                    : "Finish signing in with ChatGPT in your browser."}
            </p>
            {status.code && <strong>{status.code}</strong>}
            {status.link && (
              <a href={status.link} target="_blank" rel="noreferrer">
                Open sign-in page ↗
              </a>
            )}
            <Action onPress={close}>{status.state === "checking" ? "Close" : "Cancel"}</Action>
          </>
        ) : status.state === "error" ? (
          <>
            <p role="alert">
              Kundi couldn’t connect. Check your connection and provider access, then try again.
            </p>
            <Action className="primary" onPress={() => start("retry")}>
              Try again
            </Action>
            <Action onPress={close}>Close</Action>
          </>
        ) : connected ? (
          <>
            <p>
              {status.provider === "openai" ? "ChatGPT" : "Grok"} · {status.model}
            </p>
            <Action className="primary" onPress={close}>
              Continue to workspace
            </Action>
            <Action onPress={() => start(status.provider)}>Sign in again</Action>
          </>
        ) : (
          <>
            <p>
              Choose a provider to ask questions and change your boards. You’ll sign in with the
              provider in your browser.
            </p>
            <Action className="primary" onPress={() => start("openai")}>
              Continue with ChatGPT
            </Action>
            <Action onPress={() => start("xai")}>Continue with Grok</Action>
            <Action onPress={close}>Use local example</Action>
            <small>
              Only grant prompt access to people you trust. Kundi tools run on this computer.
            </small>
          </>
        )}
      </div>
    </Sheet>
  );
}
