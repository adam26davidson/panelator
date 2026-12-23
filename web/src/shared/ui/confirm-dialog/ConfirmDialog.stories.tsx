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

/** Spec 379: without `label`, `expected` and `matches` the dialog has no field and its button is ready at once. */
export const Plain: StoryObj<typeof meta> = {
  args: {
    title: "Delete family-photo?",
    children: <p>A saved screen that names this image will show nothing in its place.</p>,
    label: undefined,
    expected: undefined,
    matches: undefined,
    confirmLabel: "Delete image",
    busyLabel: "Deleting…",
    initialTyped: undefined,
  },
};
