import type { Meta, StoryObj } from "@storybook/react-vite";
import { entry, line, PLACEMENTS, reports, restart, Stage } from "./widgetReportsStage";

// editor-widget-log (spec 382 AC-6 to AC-9): the log panel of the selected placement, in its states.
const meta = { title: "pages/editor/widget-log", component: Stage } satisfies Meta<typeof Stage>;
export default meta;
type Story = StoryObj<typeof meta>;

const PREVIEW = [
  restart("2026-12-13T08:00:00Z"),
  entry("debug", "pn_init: started", "2026-12-13T08:00:00Z"),
  entry("info", "frame 1 decoded", "2026-12-13T08:00:01Z"),
  entry("warn", "frame delay 0 raised to 20 ms", "2026-12-13T08:00:02Z"),
  entry("error", "no image chosen", "2026-12-13T08:00:03Z"),
];
const BOARD_LINES = [
  line("boot ok", "2026-12-12T09:14:30Z", "debug"),
  line("loop 1", "2026-12-12T23:59:58Z"),
  line("gif looped", "2026-12-13T07:59:10Z", "warn"),
  line("decode failed once", "2026-12-13T08:01:00Z", "error"),
];

export const Default: Story = {
  args: { selected: "image-1", previewEntries: PREVIEW, reports: reports(BOARD_LINES) },
};
export const NoneSelected: Story = { args: { selected: null, reports: reports(BOARD_LINES) } };
export const NotOnBoard: Story = {
  args: {
    selected: "image-2",
    previewEntries: PREVIEW,
    onBoard: PLACEMENTS.filter((p) => p.id !== "image-2"),
    reports: reports(BOARD_LINES),
  },
};
export const BoardOffline: Story = {
  args: { selected: "image-1", previewEntries: PREVIEW, reports: reports(BOARD_LINES), connected: false },
};
export const Unread: Story = {
  args: {
    selected: "image-1",
    previewEntries: PREVIEW,
    following: false,
    failure: { code: "unavailable", message: "the backend is restarting" },
  },
};
const LONG = "x".repeat(256);
const MANY = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
export const LongLines: Story = {
  args: {
    selected: "image-1",
    scrollAway: true,
    previewEntries: MANY.map((t, i) => entry("info", i === 20 ? LONG : t, "2026-12-13T08:00:00Z")),
    reports: reports(MANY.map((t, i) => line(i === 20 ? LONG : t, "2026-12-13T08:00:00Z"))),
  },
};
