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
}

export function Composer({ value, onChange, onSend, onAttach, promptLabel }: ComposerProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const { pending, run, error } = usePending();

  return (
    <Form
      id="composer"
      aria-label="Message composer"
      onSubmit={(event) => {
        event.preventDefault();

        if (value.trim())
          void run(async () => {
            await onSend(value.trim());
            input.current?.focus();
          });
      }}
    >
      <TextField aria-label="Message" value={value} onChange={onChange} isReadOnly={pending}>
        <TextArea
          ref={input}
          id="draft"
          rows={2}
          placeholder="Write a message…"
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
        {promptLabel && (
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
          isDisabled={pending || !value.trim()}
        />
      </footer>
    </Form>
  );
}
