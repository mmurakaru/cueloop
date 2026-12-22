import { Working } from "./panes";
import { useRef } from "react";
import { TextField, TextArea, Form } from "react-aria-components";
import { Action, usePending } from "./controls";

interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: (value: string) => Promise<void>;
  onAttach?: () => void;
  promptLabel?: string;
  recipient?: string;
}

export function Composer({
  value,
  onChange,
  onSend,
  onAttach,
  promptLabel,
  recipient,
}: ComposerProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const { pending, run, error } = usePending();
  const text = value.trim();
  const canSend = !pending && !!text && text !== "/agent" && (!recipient || !!promptLabel);
  const withoutAgent = value.trimStart().replace(/^(\/agent +)+/, "");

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
      {recipient && (
        <div className="recipient" role="status">
          <span>Agent · {recipient}</span>
          <Action onPress={() => onChange(withoutAgent)}>Remove agent</Action>
        </div>
      )}
      <TextField aria-label="Message" value={value} onChange={onChange} isReadOnly={pending}>
        <TextArea
          ref={input}
          id="draft"
          rows={2}
          placeholder={recipient ? "Ask the agent…" : "Message the team…"}
          maxLength={64000}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
      </TextField>
      {pending && <Working label="Sending" />}
      {error && <p role="alert">{error}</p>}
      <footer>
        {onAttach && (
          <Action id="attach" icon="board" onPress={onAttach}>
            New board
          </Action>
        )}
        {promptLabel && !recipient && (
          <Action
            id="askAgent"
            onPress={() => {
              if (!value.startsWith("/agent ")) onChange("/agent " + value);

              input.current?.focus();
            }}
          >
            {promptLabel}
          </Action>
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
