import type { Meta, StoryObj } from "@storybook/react-vite";
import { FailedState } from "./FailedState";

const meta = {
  title: "shared/FailedState",
  component: FailedState,
  args: {
    what: "The boards could not be loaded",
    message: "unreachable: 502 Bad Gateway",
    onReload: () => undefined,
  },
} satisfies Meta<typeof FailedState>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
