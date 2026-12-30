import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { TimezoneSectionView } from "@/features/board-timezone";
import { FactoryResetSection } from "@/features/factory-reset";
import type { Board } from "@/shared/api";
import { Frame, type PixelTheme } from "@/shared/ui";
import { BoardSettingsView } from "./BoardSettingsView";

const KITCHEN: Board = {
  id: "9e2d4a77-61c3-4f0b-8a5e-0c6b1d2e3f40",
  name: "kitchen",
  panel: { width: 128, height: 64 },
  connected: true,
  firmware_version: "0.4.1",
  last_hello_at: "2026-12-13T06:02:00Z",
  applied: { applied_at: "2026-12-12T09:14:00Z", screen_id: "s1" },
};
const HALLWAY: Board = {
  ...KITCHEN,
  id: "5b7f0c1e-0b8f-4c55-9d1a-2f4a7e3b9c10",
  name: "hallway",
  panel: { width: 64, height: 32 },
  connected: false,
  firmware_version: "0.4.0",
  last_hello_at: "2026-12-11T22:40:00Z",
  applied: null,
};

const ready = (board: Board, extra: { open?: boolean; typed?: string } = {}) => ({
  state: "ready" as const,
  board,
  timezone: (
    <TimezoneSectionView
      board={board}
      reads={{
        state: "ready",
        timezone: "Europe/Berlin",
        zones: [
          { name: "America/New_York", utc_offset_s: -18000 },
          { name: "Europe/Berlin", utc_offset_s: 3600 },
        ],
      }}
      now={Date.UTC(2026, 11, 13, 13, 5)}
      browser={undefined}
      chosen={undefined}
      saving={false}
      onChoose={() => undefined}
      onSave={() => undefined}
      onUse={() => undefined}
      onCancel={() => undefined}
      onReloadZones={() => undefined}
    />
  ),
  reset: (
    <FactoryResetSection
      board={board}
      onDone={() => undefined}
      {...(extra.open ? { initialOpen: true } : {})}
      {...(extra.typed ? { initialTyped: extra.typed } : {})}
    />
  ),
});

const meta = {
  title: "pages/board-settings",
  component: BoardSettingsView,
  args: { onReload: () => undefined, view: ready(KITCHEN) },
  decorators: [
    function ThemedStory(Story, context) {
      const pixel = useState<PixelTheme>(context.parameters.theme ?? "wave");
      return (
        <Frame pixel={pixel}>
          <Story />
        </Frame>
      );
    },
  ],
} satisfies Meta<typeof BoardSettingsView>;
export default meta;

export const Default: StoryObj<typeof meta> = {};
export const Offline: StoryObj<typeof meta> = { args: { view: ready(HALLWAY) } };
export const Unknown: StoryObj<typeof meta> = {
  args: { view: { ...ready(KITCHEN), refreshError: "unreachable: 502 Bad Gateway" } },
};
export const Confirm: StoryObj<typeof meta> = { args: { view: ready(KITCHEN, { open: true, typed: "kitc" }) } };
export const NotFound: StoryObj<typeof meta> = { args: { view: { state: "not-found" } } };
export const Loading: StoryObj<typeof meta> = { args: { view: { state: "loading" } } };
export const Failed: StoryObj<typeof meta> = {
  args: { view: { state: "failed", message: "unreachable: 502 Bad Gateway" } },
};

export const Loop: StoryObj<typeof meta> = { parameters: { theme: "loop" } };
