import type { Meta, StoryObj } from "@storybook/react-vite";
import { SettingsLink } from "./SettingsLink";

const meta = {
  title: "shared/SettingsLink",
  component: SettingsLink,
  args: { id: "b1", name: "kitchen" },
} satisfies Meta<typeof SettingsLink>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
