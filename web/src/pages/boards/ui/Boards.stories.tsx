import type { Meta, StoryObj } from "@storybook/react-vite";
import type { Board } from "@/shared/api";
import { Frame } from "@/shared/ui";
import { BoardsView } from "./BoardsView";

const BOARDS: Board[] = [
  {
    id: "5b7f0c1e-0b8f-4c55-9d1a-2f4a7e3b9c10",
    name: "hallway",
    panel: { width: 64, height: 32 },
    connected: false,
    firmware_version: "0.4.0",
    last_hello_at: "2026-12-11T22:40:00Z",
    applied: null,
  },
  {
    id: "9e2d4a77-61c3-4f0b-8a5e-0c6b1d2e3f40",
    name: "kitchen",
    panel: { width: 128, height: 64 },
    connected: true,
    firmware_version: "0.4.1",
    last_hello_at: "2026-12-13T06:02:00Z",
    applied: { applied_at: "2026-12-12T09:14:00Z", screen_id: "s1" },
  },
];

const meta = {
  title: "pages/boards",
  component: BoardsView,
  args: { onReload: () => undefined, view: { state: "list", boards: BOARDS } },
  decorators: [
    (Story) => (
      <Frame>
        <Story />
      </Frame>
    ),
  ],
} satisfies Meta<typeof BoardsView>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
export const Claimed: StoryObj<typeof meta> = {
  args: { notice: { kind: "claimed", board: BOARDS[1] as Board }, onDismiss: () => undefined },
};
export const Reset: StoryObj<typeof meta> = {
  args: { notice: { kind: "reset", result: "sent", name: "kitchen" } },
};
export const ResetOffline: StoryObj<typeof meta> = {
  args: { notice: { kind: "reset", result: "offline", name: "kitchen" } },
};
export const Gone: StoryObj<typeof meta> = { args: { notice: { kind: "reset", result: "gone", name: "kitchen" } } };
export const Loading: StoryObj<typeof meta> = { args: { view: { state: "loading" } } };
export const Empty: StoryObj<typeof meta> = { args: { view: { state: "empty" } } };
export const Failed: StoryObj<typeof meta> = {
  args: { view: { state: "failed", message: "unreachable: 502 Bad Gateway" } },
};

// boards-widget-errors (spec 382 AC-14): an offline board with three stopped widgets, a connected one with one, one
// with none.
const STOPPED: Board[] = [
  ...BOARDS,
  {
    id: "c4a1e8d2-7f3b-4e6a-9b05-1d2c3e4f5a60",
    name: "bedroom",
    panel: { width: 64, height: 32 },
    connected: true,
    firmware_version: "0.4.1",
    last_hello_at: "2026-12-13T07:50:00Z",
    applied: { applied_at: "2026-12-12T21:00:00Z", screen_id: "s2" },
  },
];
export const WidgetErrors: StoryObj<typeof meta> = {
  args: {
    view: {
      state: "list",
      boards: STOPPED,
      stopped: { [STOPPED[0]?.id as string]: 3, [STOPPED[1]?.id as string]: 1, [STOPPED[2]?.id as string]: 0 },
    },
  },
};
