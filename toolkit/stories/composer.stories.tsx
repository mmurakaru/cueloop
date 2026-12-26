import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { Composer } from "../examples/board/ui";

const meta = {
  component: Composer,
  title: "Chat/Composer",
  args: {
    value: "",
    onChange: fn(),
    onAttach: fn(),
    onSend: fn(),
    mode: "agent",
    agentAvailable: true,
    setMode: fn(),
  },
  render: function Interactive(args) {
    const [value, setValue] = useState(args.value);

    return (
      <Composer
        {...args}
        value={value}
        onChange={setValue}
        onSend={async (text) => {
          await args.onSend(text);
          setValue("");
        }}
      />
    );
  },
} satisfies Meta<typeof Composer>;

export default meta;
type Story = StoryObj<typeof meta>;
export const Message: Story = {
  play: async ({ canvas, userEvent, args }) => {
    const field = canvas.getByRole("textbox", { name: "Message" });

    await userEvent.type(field, "First line{Shift>}{Enter}{/Shift}Next line");
    await expect(field).toHaveValue("First line\nNext line");
    await userEvent.keyboard("{Enter}");
    await expect(args.onSend).toHaveBeenCalledWith("First line\nNext line");
  },
};
export const BoardPrompt: Story = {
  args: { mode: "team", value: "Group cards by priority" },
};
export const Member: Story = { args: { onAttach: undefined, agentAvailable: false, mode: "team" } };
export const UnavailableRecipient: Story = {
  args: { agentAvailable: false, mode: "agent", value: "Group cards" },
  play: async ({ canvas, userEvent, args }) => {
    await expect(canvas.getByRole("status")).toHaveTextContent("Agent unavailable");
    await expect(canvas.getByRole("button", { name: "Send message" })).toBeDisabled();
    await userEvent.click(canvas.getByRole("textbox"));
    await userEvent.keyboard("{Enter}");
    await expect(args.onSend).not.toHaveBeenCalled();
  },
};
