const paths = {
  app: "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 9h18M6 6h.1M9 6h.1",
  right: "M3 4H21V20H3Z M12 4V20",
  below: "M3 4H21V20H3Z M3 12H21",
  maximize: "M4 10V4H10 M14 4H20V10 M20 14V20H14 M10 20H4V14",
  restore: "M3 9H15V21H3Z M9 9V3H21V15H15",
  close: "M5 5L19 19 M5 19L19 5",
  new: "M12 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7 M10 14l1-4 8-8 3 3-8 8z",
  menu: "M3 4h18v16H3z M9 4v16",
  settings: "M4 8h6m4 0h6M4 16h10m4 0h2M10 6v4h4V6zM14 14v4h4v-4z",
  board: "M3 4h18v16H3z M9 4v16m6-16v16",
  share: "M12 15V3m-5 5 5-5 5 5M5 11H3v10h18V11h-2",
  send: "M12 20V4m-7 7 7-7 7 7",
  plus: "M12 5v14M5 12h14",
  rotate: "M20 7v5h-5M4 17v-5h5M5 8a8 8 0 0 1 15 4M19 16a8 8 0 0 1-15-4",
  back: "M21 12H3m7-7-7 7 7 7",
  expand: "m9 6 6 6-6 6",
  collapse: "m6 9 6 6 6-6",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  chat: "M3 5h18v13H9l-6 4z",
};

import { useState, type ReactNode } from "react";
import {
  Button,
  Tooltip,
  TooltipTrigger,
  type ButtonProps,
  Dialog,
  Heading,
  Modal,
  ModalOverlay,
  Select,
  SelectValue,
  Popover,
  ListBox,
  ListBoxItem,
  Input,
  TextField,
  FieldError,
} from "react-aria-components";

type IconName = keyof typeof paths;
export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}

export function Action({
  icon,
  children,
  ...properties
}: Omit<ButtonProps, "children"> & { icon?: IconName; children?: ReactNode }) {
  const button = (
    <Button {...properties}>
      {icon && <Icon name={icon} />}
      {children}
    </Button>
  );
  const label = properties["aria-label"];

  if (!icon || children || !label) return button;

  return (
    <TooltipTrigger delay={450}>
      {button}
      <Tooltip placement="bottom">{label}</Tooltip>
    </TooltipTrigger>
  );
}

export function Choice({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <Select
      aria-label={label}
      value={value}
      isDisabled={disabled}
      onChange={(next) => {
        if (next !== null) onChange(String(next));
      }}
    >
      <Button>
        <SelectValue />
        <Icon name="collapse" />
      </Button>
      <Popover>
        <ListBox>
          {Object.entries(options).map(([key, title]) => (
            <ListBoxItem key={key} id={key}>
              {title}
            </ListBoxItem>
          ))}
        </ListBox>
      </Popover>
    </Select>
  );
}

export function Sheet({
  title,
  children,
  onClose,
  drawer = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  drawer?: boolean;
}) {
  return (
    <ModalOverlay
      className={drawer ? "overlay drawer" : "overlay"}
      isOpen
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal>
        <Dialog aria-label={title} className={drawer ? "drawer-content" : "dialog"}>
          {drawer ? null : <Heading slot="title">{title}</Heading>}
          {children}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

export function Entry({
  id,
  label,
  placeholder,
  maximumLength = 160,
  secret = false,
  autoFocus = false,
  readOnly = false,
  value,
  onChange,
}: {
  id: string;
  label: string;
  placeholder?: string;
  maximumLength?: number;
  secret?: boolean;
  autoFocus?: boolean;
  readOnly?: boolean;
  value?: string;
  onChange?: (value: string) => void;
}) {
  return (
    <TextField
      aria-label={label}
      type={secret ? "password" : "text"}
      isRequired={!readOnly}
      isReadOnly={readOnly}
      value={value}
      onChange={onChange}
      autoFocus={autoFocus}
      validate={(text) => (text.trim() ? null : "Enter " + label.toLowerCase() + ".")}
    >
      <Input
        id={id}
        name={id}
        placeholder={placeholder ?? label}
        autoComplete={secret ? "current-password" : "off"}
        maxLength={secret || readOnly ? undefined : maximumLength}
      />
      <FieldError />
    </TextField>
  );
}

export function usePending() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function run(task: () => Promise<void>) {
    if (pending) return;

    setPending(true);
    setError("");
    try {
      await task();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Request failed.");
    } finally {
      setPending(false);
    }
  }

  return { pending, run, error };
}
