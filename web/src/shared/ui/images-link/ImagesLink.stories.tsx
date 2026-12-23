import type { Meta, StoryObj } from "@storybook/react-vite";
import { ImagesLink } from "./ImagesLink";

const meta = {
  title: "shared/ImagesLink",
  component: ImagesLink,
  args: { id: "b1", name: "kitchen" },
} satisfies Meta<typeof ImagesLink>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
