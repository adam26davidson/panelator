import type { Meta, StoryObj } from "@storybook/react-vite";
import { Fact, FactList } from "./FactList";

const meta = {
  title: "shared/FactList",
  component: FactList,
  args: {
    children: (
      <>
        <Fact term="Panel">64 × 32 LEDs</Fact>
        <Fact term="Firmware">0.1.0</Fact>
      </>
    ),
  },
} satisfies Meta<typeof FactList>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
