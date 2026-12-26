import { useRef } from "react";
import { TextField, TextArea, Form } from "react-aria-components";
import { Action, Choice, usePending } from "./controls";

interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: (value: string) => Promise<void>;
  onAttach?: () => void;
  onConnect?: () => void;
  agentAvailable?: boolean;
  mode?: string;
  setMode?: (mode: string) => void;
}

export function Composer({
  value,
  onChange,
  onSend,
  onAttach,
  onConnect,
  agentAvailable,
  mode,
  setMode,
}: ComposerProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const { pending, run, error } = usePending();
  const text = value.trim();
  const agent = mode === "agent";
  const unavailable = (agent || text.startsWith("/agent ")) && !agentAvailable;
  const canSend = !pending && !!text && text !== "/agent" && !unavailable;

  return (
    <Form
      id="composer"
      aria-label="Message composer"
      onSubmit={(event) => {
        event.preventDefault();

        if (canSend)
          void run(async () => {
            await onSend(text);
            input.current?.focus();
          });
      }}
    >
      <TextField aria-label="Message" value={value} onChange={onChange} isReadOnly={pending}>
        <TextArea
          ref={input}
          id="draft"
          rows={1}
          placeholder={agent ? "Ask anything or describe an app…" : "Message the team…"}
          maxLength={64000}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
      </TextField>
      {unavailable && (
        <p role="status">
          Agent unavailable.{" "}
          {text.startsWith("/agent ")
            ? "Remove /agent to continue."
            : "Switch to Team to send a message."}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        {onAttach && <Action id="attach" icon="plus" aria-label="New board" onPress={onAttach} />}
        {(agentAvailable || agent) && setMode && mode ? (
          <Choice
            label="Send to"
            value={mode}
            options={{ agent: "Agent", team: "Team" }}
            disabled={pending}
            onChange={(next) => {
              setMode(next);
              input.current?.focus();
            }}
          />
        ) : (
          onConnect && <Action onPress={onConnect}>Connect provider</Action>
        )}
        <Action
          type="submit"
          className="primary"
          icon="send"
          aria-label="Send message"
          id="send"
          isDisabled={!canSend}
        />
      </footer>
    </Form>
  );
}
