import type { Meta, StoryObj } from "@storybook/react-vite";
import { Frame } from "@/shared/ui";
import { AccountControlView } from "./AccountControl";

const ADDRESS = "ada.lovelace@example.com";

const meta = {
  title: "widgets/AccountControl",
  component: AccountControlView,
  args: { view: { kind: "session", address: ADDRESS } },
  decorators: [
    (Story) => (
      <Frame accountControl={<Story />}>
        <p className="p-4">The matched route</p>
      </Frame>
    ),
  ],
} satisfies Meta<typeof AccountControlView>;
export default meta;

export const Session: StoryObj<typeof meta> = {};
export const MenuOpen: StoryObj<typeof meta> = {
  args: { view: { kind: "session", address: ADDRESS, menuOpen: true } },
};
export const SignedOut: StoryObj<typeof meta> = { args: { view: { kind: "signed-out" } } };
export const None: StoryObj<typeof meta> = { args: { view: { kind: "none" } } };
