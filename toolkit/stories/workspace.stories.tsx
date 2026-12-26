import { expect, screen, waitFor } from "storybook/test";
import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  Action,
  Choice,
  Entry,
  Sheet,
  SessionTree,
  Split,
  Working,
  Cards,
} from "../examples/board/ui";
const meta = { title: "Workspace/Controls" } satisfies Meta;

export default meta;
type Story = StoryObj;
export const AgentActivity: Story = { render: () => <Working /> };
export const Sessions: Story = {
  play: async ({ canvas, userEvent }) => {
    const search = canvas.getByRole("searchbox");

    await userEvent.type(search, "absent");
    await expect(canvas.getByText("No matches")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect(search).toHaveValue("");
    await userEvent.type(search, "checklist");
    await expect(canvas.queryByText("Landing page")).toBeNull();
    await expect(canvas.queryByText("Weekly planning")).toBeNull();
    await userEvent.click(canvas.getByText("Launch checklist"));
    await expect(canvas.getByRole("row", { name: "Launch checklist" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(search).toHaveValue("");
    await expect(canvas.getByText("Landing page")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: /Items in Spring launch/ }));
    await expect(canvas.queryByText("Landing page")).toBeNull();
    await userEvent.type(search, "LANDING");
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByRole("row", { name: "Landing page" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(search).toHaveValue("");
    await userEvent.keyboard("{ArrowDown}");
    await expect(canvas.getByRole("row", { name: "Spring launch" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(canvas.getByRole("row", { name: "Launch checklist" })).toHaveFocus();
    await expect(canvas.getByRole("row", { name: "Landing page" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByRole("row", { name: "Launch checklist" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  },
  render: function Sessions() {
    const [selected, select] = useState("launch");

    return (
      <aside>
        <SessionTree
          selected={selected}
          onOpen={select}
          items={[
            {
              id: "launch",
              title: "Spring launch",
              boards: [
                { id: "checklist", title: "Launch checklist", progress: { done: 0, total: 0 } },
                { id: "preview", title: "Landing page" },
              ],
            },
            { id: "planning", title: "Weekly planning", boards: [] },
          ]}
        />
      </aside>
    );
  },
};
export const BoardProgress: Story = {
  render: () => (
    <aside>
      <SessionTree
        selected="checklist"
        onOpen={() => {}}
        items={[{ id: "checklist", title: "Launch checklist", progress: { done: 1, total: 4 } }]}
      />
    </aside>
  ),
  play: async ({ canvas }) => {
    const row = canvas.getByRole("row", { name: "Launch checklist, 1 of 4 cards done" });

    await expect(row).toHaveTextContent("1/4");
  },
};

export const PaneAction: Story = {
  render: () => <Action icon="maximize" aria-label="Maximize pane" />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: "Maximize pane" })).toHaveFocus();
    await expect(await screen.findByRole("tooltip")).toHaveTextContent("Maximize pane");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  },
};

export const Settings: Story = {
  play: async ({ canvas, userEvent }) => {
    const trigger = canvas.getByRole("button", { name: "Settings" });

    await userEvent.click(trigger);
    await expect(await screen.findByRole("dialog", { name: "Settings" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  },
  render: function Settings() {
    const [open, setOpen] = useState(false);
    const [mode, setMode] = useState("system");

    return (
      <>
        <Action icon="settings" onPress={() => setOpen(true)}>
          Settings
        </Action>
        {open && (
          <Sheet title="Settings" onClose={() => setOpen(false)}>
            <Choice
              value={mode}
              label="Appearance"
              onChange={setMode}
              options={{ system: "System", light: "Light", dark: "Dark" }}
            />
            <Action onPress={() => setOpen(false)}>Done</Action>
          </Sheet>
        )}
      </>
    );
  },
};
export const Title: Story = { render: () => <Entry label="Title" id="name" /> };

function Board({ editable = true }) {
  const [status, setStatus] = useState("Doing");

  return (
    <Cards
      editable={editable}
      cards={[{ title: "Check the invitation", id: "invite", status }]}
      onMove={(_, value) => setStatus(value)}
      onCycle={() => {}}
    />
  );
}
export const Editable: Story = { render: () => <Board /> };
export const ReadOnly: Story = { render: () => <Board editable={false} /> };
export const Panes: Story = {
  play: async ({ canvas, userEvent }) => {
    const divider = canvas.getByRole("separator");

    divider.focus();
    const start = divider.getAttribute("aria-valuenow");

    await userEvent.keyboard("{ArrowLeft}");
    await waitFor(() => expect(divider.getAttribute("aria-valuenow")).not.toBe(start));
  },
  render: () => (
    <div style={{ height: 400 }}>
      <Split
        direction="horizontal"
        first={
          <main className="pane">
            <Working />
          </main>
        }
        second={
          <section className="pane">
            <Board />
          </section>
        }
      />
    </div>
  ),
};
