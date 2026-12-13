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
