import type { Meta, StoryObj } from "@storybook/react-vite";
import { Frame } from "./Frame";

const meta = {
  title: "shared/Frame",
  component: Frame,
  args: { children: <p className="p-4">The matched route</p> },
} satisfies Meta<typeof Frame>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
export const WithAccountControl: StoryObj<typeof meta> = {
  args: {
    accountControl: (
      <nav aria-label="Account" className="ml-auto">
        <a href="/login" className="inline-flex min-h-tap items-center px-2 font-semibold text-text no-underline">
          Sign in
        </a>
      </nav>
    ),
  },
};
