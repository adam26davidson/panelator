import type { Meta, StoryObj } from "@storybook/react-vite";
import { DeleteAccountSection } from "@/features/delete-account";
import { SignOutSection } from "@/features/sign-out";
import type { Account } from "@/shared/api";
import { Frame } from "@/shared/ui";
import { AccountView } from "./AccountView";

const ADDRESS = "ada.lovelace@example.com";
const ACCOUNT: Account = {
  id: "0b6f6b6e-6f7c-4a53-9f43-1f1d9e0c0001",
  email: ADDRESS,
  created_at: "2026-12-02T10:00:00Z",
  logins: ["email", "github"],
};

const ready = (open: boolean) => ({
  state: "ready" as const,
  account: ACCOUNT,
  signOut: <SignOutSection />,
  remove: (
    <DeleteAccountSection
      address={ADDRESS}
      boardCount={2}
      {...(open ? { initialOpen: true, initialTyped: ADDRESS } : {})}
    />
  ),
});

const meta = {
  title: "pages/account",
  component: AccountView,
  args: { onReload: () => undefined, view: ready(false) },
  decorators: [
    (Story) => (
      <Frame>
        <Story />
      </Frame>
    ),
  ],
} satisfies Meta<typeof AccountView>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
export const Confirm: StoryObj<typeof meta> = { args: { view: ready(true) } };
export const Failed: StoryObj<typeof meta> = {
  args: { view: { state: "failed", message: "unreachable: 502 Bad Gateway" } },
};
