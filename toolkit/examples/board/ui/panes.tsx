import { type ReactNode } from "react";
import { Group, Panel, Separator, useDefaultLayout } from "react-resizable-panels";
import { Action } from "./controls";

interface SplitProps {
  direction: "horizontal" | "vertical";
  first: ReactNode;
  second: ReactNode;
}
export function Split({ direction, first, second }: SplitProps) {
  const firstId = direction + "-first";
  const secondId = direction + "-second";
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: "cueloop-" + direction,
    panelIds: [firstId, secondId],
  });

  return (
    <Group orientation={direction} defaultLayout={defaultLayout} onLayoutChanged={onLayoutChanged}>
      <Panel
        id={firstId}
        minSize={direction === "vertical" ? "36%" : "22%"}
        defaultSize={direction === "horizontal" ? "42%" : "56%"}
      >
        {first}
      </Panel>
      <Separator className="divider" aria-label="Resize panes" />
      <Panel id={secondId} minSize="22%">
        {second}
      </Panel>
    </Group>
  );
}

export function PaneTools({
  onRight,
  onBelow,
  onMaximize,
  onClose,
  maximized,
}: {
  onRight?: () => void;
  onBelow?: () => void;
  onMaximize?: () => void;
  onClose?: () => void;
  maximized: boolean;
}) {
  return (
    <div className="pane-tools">
      {onRight && <Action icon="right" aria-label="Split right" onPress={onRight} />}
      {onBelow && <Action icon="below" aria-label="Split below" onPress={onBelow} />}
      {onMaximize && (
        <Action
          icon={maximized ? "restore" : "maximize"}
          aria-label={maximized ? "Restore panes" : "Maximize pane"}
          onPress={onMaximize}
        />
      )}
      {onClose && <Action icon="close" aria-label="Close pane" onPress={onClose} />}
    </div>
  );
}

export function Working({ label = "Working" }: { label?: string }) {
  return (
    <div role="status" className="working">
      <span aria-hidden="true" className="brand" />
      {label}
    </div>
  );
}
