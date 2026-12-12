import type { Meta, StoryObj } from "@storybook/react-vite";
import { LedPanel } from "./LedPanel";

const meta = {
  title: "shared/LedPanel",
  component: LedPanel,
  args: { panel: { width: 128, height: 64 }, look: "led", label: "LED panel, 128 by 64" },
  decorators: [
    (Story) => (
      <div className="mx-auto flex w-full max-w-wide flex-col gap-3 px-4 py-6 tablet:px-6">
        <p className="text-sm text-muted">The engine does not run in stories: the canvas is the unlit panel.</p>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof LedPanel>;
export default meta;

/** The engine does not run in stories: the canvas is the unlit panel. */
export const Led: StoryObj<typeof meta> = {};
export const Raw: StoryObj<typeof meta> = { args: { look: "raw" } };
