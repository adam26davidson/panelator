import type { Meta, StoryObj } from "@storybook/react-vite";
import { ClaimFormView } from "@/features/claim-board";
import { FailedState, Frame, PageHeading } from "@/shared/ui";
import { ClaimView } from "./ClaimView";

const meta = {
  title: "pages/claim",
  component: ClaimFormView,
  args: { code: "", name: "" },
  decorators: [
    (Story) => (
      <Frame>
        <ClaimView form={<Story />} />
      </Frame>
    ),
  ],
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
  decorators: [
    (Story) => (
      <Frame>
        <Story />
      </Frame>
    ),
  ],
  render: () => (
    <div className="mx-auto flex w-full max-w-[calc(1040px+2*var(--pad-x))] flex-col gap-6 px-(--pad-x) pt-6 pb-12 [--pad-x:var(--space-4)] tablet:pt-8 tablet:[--pad-x:var(--space-6)] desktop:[--pad-x:var(--space-8)]">
      <div className="max-w-reading">
        <PageHeading eyebrow="Boards" title="Claim a board" lead="Claiming puts a board in this account." />
      </div>
      <FailedState
        what="This page could not be loaded"
        message="unreachable: 502 Bad Gateway"
        onReload={() => undefined}
      />
    </div>
  ),
};
