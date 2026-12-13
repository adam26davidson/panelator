import type { Meta, StoryObj } from "@storybook/react-vite";
import { FormColumn } from "./FormColumn";

const meta = {
  title: "shared/FormColumn",
  component: FormColumn,
  args: { children: <p>The form column</p> },
} satisfies Meta<typeof FormColumn>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
