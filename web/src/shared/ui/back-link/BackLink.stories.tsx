import type { Meta, StoryObj } from "@storybook/react-vite";
import { BackLink } from "./BackLink";

const meta = {
  title: "shared/BackLink",
  component: BackLink,
  args: { to: "/", children: "All boards" },
} satisfies Meta<typeof BackLink>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
