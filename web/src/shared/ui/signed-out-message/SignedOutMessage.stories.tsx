import type { Meta, StoryObj } from "@storybook/react-vite";
import { SignedOutMessage } from "./SignedOutMessage";

const meta = { title: "shared/SignedOutMessage", component: SignedOutMessage } satisfies Meta<typeof SignedOutMessage>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
