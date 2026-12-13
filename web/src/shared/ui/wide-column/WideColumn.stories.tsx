import type { Meta, StoryObj } from "@storybook/react-vite";
import { GroupHeading, WideColumn } from "./WideColumn";

const meta = {
  title: "shared/WideColumn",
  component: WideColumn,
  args: {
    children: (
      <section aria-labelledby="g">
        <GroupHeading id="g">2 boards</GroupHeading>
        <p>Content in the wide column.</p>
      </section>
    ),
  },
} satisfies Meta<typeof WideColumn>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
