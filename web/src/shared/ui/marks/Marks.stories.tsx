import type { Meta, StoryObj } from "@storybook/react-vite";
import { Connection, Dot, Tag } from "./Marks";

const meta = {
  title: "shared/Marks",
  component: Connection,
  args: { connected: true },
  render: (args) => (
    <div className="flex flex-wrap items-center gap-4 p-6">
      <Connection {...args} />
      <Connection connected={false} />
      <Dot look="warn" />
      <Tag>default</Tag>
      <Tag tone="warn">no preview</Tag>
      <Tag tone="danger">1 problem</Tag>
    </div>
  ),
} satisfies Meta<typeof Connection>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
