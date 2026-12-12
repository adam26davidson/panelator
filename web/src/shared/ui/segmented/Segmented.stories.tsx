import type { Meta, StoryObj } from "@storybook/react-vite";
import { Segmented } from "./Segmented";

const meta = {
  title: "shared/Segmented",
  component: Segmented,
  args: { label: "Look", options: ["LED look", "Raw pixels"], value: "LED look" },
} satisfies Meta<typeof Segmented>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
export const OneDisabled: StoryObj<typeof meta> = { args: { disabled: "LED look", value: "Raw pixels" } };
