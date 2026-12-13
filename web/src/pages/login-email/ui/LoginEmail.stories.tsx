import type { Meta, StoryObj } from "@storybook/react-vite";
import { Frame } from "@/shared/ui";
import { LoginEmailView } from "./LoginEmailView";

const meta = {
  title: "pages/login-email",
  component: LoginEmailView,
  args: { view: { state: "verifying" }, onRetry: () => undefined },
  decorators: [
    (Story) => (
      <Frame>
        <Story />
      </Frame>
    ),
  ],
} satisfies Meta<typeof LoginEmailView>;
export default meta;

export const Verifying: StoryObj<typeof meta> = {};
export const Expired: StoryObj<typeof meta> = { args: { view: { state: "expired" } } };
export const Failed: StoryObj<typeof meta> = {
  args: { view: { state: "failed", message: "unreachable: 502 Bad Gateway", unreachable: true } },
};
