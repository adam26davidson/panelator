import type { Meta, StoryObj } from "@storybook/react-vite";
import { Track } from "./Track";

const meta = {
  title: "shared/Track",
  component: Track,
  args: { part: 0.4 },
  render: (args) => (
    <div className="flex flex-col gap-2">
      <Track {...args} />
      <p>{Math.round(args.part * 100)}% (the values are always written as text)</p>
    </div>
  ),
} satisfies Meta<typeof Track>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
export const Checking: StoryObj<typeof meta> = { args: { part: 1, tone: "ok" } };
