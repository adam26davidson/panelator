import type { Meta, StoryObj } from "@storybook/react-vite";
import { Message } from "./Message";

const meta = {
  title: "shared/Message",
  component: Message,
  args: {
    tone: "ok",
    title: "Sent to the board",
    children: <p className="text-sm text-muted">kitchen was sent this screen.</p>,
  },
} satisfies Meta<typeof Message>;
export default meta;

export const Ok: StoryObj<typeof meta> = {};
export const Danger: StoryObj<typeof meta> = {
  args: { tone: "danger", role: "alert", title: "Not saved: 2 problems" },
};
export const Warn: StoryObj<typeof meta> = {
  args: { tone: "warn", role: "alert", title: "This screen was changed elsewhere" },
};
export const Dismissible: StoryObj<typeof meta> = {
  args: { onDismiss: () => undefined, title: "kitchen is now in this account" },
};
