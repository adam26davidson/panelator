import type { Meta, StoryObj } from "@storybook/react-vite";
import { ClaimFormView } from "@/features/claim-board";
import { Frame } from "@/shared/ui";
import { ClaimFailed, ClaimView } from "./ClaimView";

const meta = {
  title: "pages/claim",
  component: ClaimFormView,
  args: { code: "", name: "" },
  decorators: [
    (Story) => (
      <Frame>
        <Story />
      </Frame>
    ),
  ],
  render: (args) => <ClaimView form={<ClaimFormView {...args} />} />,
} satisfies Meta<typeof ClaimFormView>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
export const Problems: StoryObj<typeof meta> = {
  args: {
    code: "7KQ2 M9X",
    codeError: "The code is 8 letters and digits, as the panel shows it. This one has 7.",
    name: "Kitchen panel beside the fridge door",
    nameError: "The name is longer than 32 characters (36).",
  },
};
export const NotFound: StoryObj<typeof meta> = {
  args: {
    code: "7KQ2-M9XD",
    name: "kitchen",
    banner: {
      title: "No board is showing that code",
      body: "Check the panel again: the code changes each time the board reconnects, so an older code no longer works.",
    },
  },
};
export const NameTaken: StoryObj<typeof meta> = {
  args: {
    code: "7KQ2-M9XD",
    name: "kitchen",
    nameError: "Another of your boards is called kitchen. Choose another name.",
  },
};
export const Limited: StoryObj<typeof meta> = {
  args: {
    code: "7KQ2-M9XD",
    name: "kitchen",
    banner: {
      title: "Too many codes matched no board",
      body: "Too many codes matched no board in the last hour, so claiming is paused for now. Try again later.",
    },
  },
};
export const SignedOut: StoryObj<typeof meta> = { args: { code: "7KQ2-M9XD", name: "kitchen", signedOut: true } };

/** `failed`: the account read failed with something other than `unauthenticated` (AC-2); the band shows nothing. */
export const Failed: StoryObj<typeof meta> = {
  render: () => <ClaimFailed message="unreachable: 502 Bad Gateway" onReload={() => undefined} />,
};
