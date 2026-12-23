import type { Meta, StoryObj } from "@storybook/react-vite";
import { line, PLACEMENTS, reports, Stage, stopped } from "./widgetReportsStage";

// editor-widget-errors (spec 382 AC-10 to AC-13): the summary, the marks and `Apply` at the status `Applied`.
const meta = { title: "pages/editor/widget-errors", component: Stage } satisfies Meta<typeof Stage>;
export default meta;
type Story = StoryObj<typeof meta>;

const LINES = [
  line("frame 1 took 31 ms", "2026-12-13T08:01:00Z", "warn"),
  line("stopped", "2026-12-13T08:02:10Z", "error"),
];

export const Default: Story = {
  args: { selected: "image-1", reports: reports(LINES, [stopped("overruns")]) },
};
export const EachKind: Story = {
  args: {
    selected: "image-1",
    reports: reports(LINES, [
      stopped("overruns", "clock-1"),
      stopped("trap", "clock-2"),
      stopped("load", "image-1", "pn_init returned -3"),
      stopped("missing", "image-2"),
    ]),
  },
};
export const NotInDraft: Story = {
  args: {
    selected: "image-1",
    draft: PLACEMENTS.filter((p) => p.id !== "image-2"),
    onBoard: PLACEMENTS,
    reports: reports(LINES, [stopped("trap", "image-2")]),
  },
};
export const AppliedView: Story = {
  args: { selected: null, view: "applied", reports: reports(LINES, [stopped("overruns")]) },
};
