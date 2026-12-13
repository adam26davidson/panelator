import type { Meta, StoryObj } from "@storybook/react-vite";
import { Field } from "./Field";

const meta = {
  title: "shared/Field",
  component: Field,
  args: {
    id: "email",
    label: "Email address",
    hint: "We email you a link that signs you in. No password.",
    type: "email",
  },
} satisfies Meta<typeof Field>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
export const Refused: StoryObj<typeof meta> = {
  args: { defaultValue: "ada", error: "Enter an address with an @ and a part on each side, like name@example.com." },
};
