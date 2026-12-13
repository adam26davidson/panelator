import type { Meta, StoryObj } from "@storybook/react-vite";
import { EmailLoginView } from "@/features/email-login";
import { Frame } from "@/shared/ui";
import { bannersFor, LoginView } from "./LoginView";

const ADA = "ada.lovelace@example.com";

const meta = {
  title: "pages/login",
  component: LoginView,
  args: { google: true, github: true, email: <EmailLoginView step="form" address="" /> },
  decorators: [
    (Story) => (
      <Frame>
        <Story />
      </Frame>
    ),
  ],
} satisfies Meta<typeof LoginView>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
export const EmailOnly: StoryObj<typeof meta> = { args: { google: false, github: false } };
export const GithubOnly: StoryObj<typeof meta> = { args: { google: false } };
export const Sent: StoryObj<typeof meta> = { args: { email: <EmailLoginView step="sent" address={ADA} /> } };
export const Invalid: StoryObj<typeof meta> = {
  args: {
    email: (
      <EmailLoginView
        step="form"
        address="ada.lovelace.example.com"
        fieldError="Enter an address with an @ and a part on each side, like name@example.com."
      />
    ),
  },
};
export const Limited: StoryObj<typeof meta> = {
  args: {
    email: (
      <EmailLoginView
        step="form"
        address={ADA}
        banner={{
          title: "Too many sign-in links for this address",
          body: "Too many links were asked for this address in the last hour. Use the last link we sent, wait a while and ask again, or sign in another way.",
        }}
      />
    ),
  },
};
export const CallbackError: StoryObj<typeof meta> = { args: { banners: bannersFor({ error: "no_verified_email" }) } };
export const Notice: StoryObj<typeof meta> = { args: { banners: [{ tone: "ok", title: "You are signed out." }] } };
