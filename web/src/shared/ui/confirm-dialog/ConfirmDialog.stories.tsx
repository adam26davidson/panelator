import type { Meta, StoryObj } from "@storybook/react-vite";
import { ConfirmDialog } from "./ConfirmDialog";

const meta = {
  title: "shared/ConfirmDialog",
  component: ConfirmDialog,
  args: {
    open: true,
    onClose: () => undefined,
    onConfirm: () => undefined,
    title: "Factory reset kitchen?",
    children: <p>kitchen leaves this account and its screens are deleted. This cannot be undone.</p>,
    label: "Type kitchen to confirm",
    expected: "kitchen",
    matches: (typed: string) => typed === "kitchen",
    confirmLabel: "Factory reset",
    busyLabel: "Resetting…",
    initialTyped: "kitch",
  },
} satisfies Meta<typeof ConfirmDialog>;
export default meta;

export const Disabled: StoryObj<typeof meta> = {};
export const Ready: StoryObj<typeof meta> = { args: { initialTyped: "kitchen" } };
export const Failed: StoryObj<typeof meta> = {
  args: { initialTyped: "kitchen", error: <p>unreachable: 502 Bad Gateway</p> },
};
