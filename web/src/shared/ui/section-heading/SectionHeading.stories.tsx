import type { Meta, StoryObj } from "@storybook/react-vite";
import { SectionHeading } from "./SectionHeading";

const meta = {
  title: "shared/SectionHeading",
  component: SectionHeading,
  args: { children: "Details" },
} satisfies Meta<typeof SectionHeading>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
export const Danger: StoryObj<typeof meta> = { args: { tone: "danger", children: "Factory reset" } };
