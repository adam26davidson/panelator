import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { ApiFailure } from "@/shared/lib";
import { Frame, type PixelTheme, ReadingColumn } from "@/shared/ui";
import { TimezoneSectionView, type TimezoneViewProps } from "./TimezoneSectionView";

// The states of spec 248 section 7 (the design's `board-timezone` stories), at the browser's clock 2026-12-13 13:05 UTC.
const NOW = Date.UTC(2026, 11, 13, 13, 5);
const z = (name: string, utc_offset_s: number) => ({ name, utc_offset_s });
const BERLIN = z("Europe/Berlin", 3600);
const NEW_YORK = z("America/New_York", -18000);
const ZONES = [
  z("Africa/Abidjan", 0),
  z("Africa/Accra", 0),
  z("Africa/Addis_Ababa", 10800),
  z("Africa/Algiers", 3600),
  NEW_YORK,
  z("America/North_Dakota/New_Salem", -21600),
  BERLIN,
  z("UTC", 0),
];
const KITCHEN = { name: "kitchen", connected: true };
const HALLWAY = { name: "hallway", connected: false };

const none = () => undefined;
const base: TimezoneViewProps = {
  board: KITCHEN,
  reads: { state: "ready", timezone: "Europe/Berlin", zones: ZONES },
  now: NOW,
  browser: BERLIN,
  chosen: undefined,
  saving: false,
  onChoose: none,
  onSave: none,
  onUse: none,
  onCancel: none,
  onReloadZones: none,
};

const meta = {
  title: "features/board-timezone",
  component: TimezoneSectionView,
  args: base,
  decorators: [
    function ThemedStory(Story, context) {
      const pixel = useState<PixelTheme>(context.parameters.theme ?? "wave");
      return (
        <Frame pixel={pixel}>
          <ReadingColumn>
            <Story />
          </ReadingColumn>
        </Frame>
      );
    },
  ],
} satisfies Meta<typeof TimezoneSectionView>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const UtcHint: Story = { args: { reads: { state: "ready", timezone: "UTC", zones: ZONES } } };
export const Searching: Story = {
  args: { browser: NEW_YORK, initial: { text: "new", open: true, typed: true, focused: true } },
};
export const Browsing: Story = { args: { initial: { text: "", open: true, focused: true } } };
export const Chosen: Story = { args: { chosen: NEW_YORK.name } };
export const Saving: Story = { args: { chosen: NEW_YORK.name, saving: true } };
export const Saved: Story = { args: { notice: { sent: true, zone: BERLIN.name } } };
export const SavedOffline: Story = {
  args: {
    board: HALLWAY,
    reads: { state: "ready", timezone: NEW_YORK.name, zones: ZONES },
    notice: { sent: false, zone: NEW_YORK.name },
  },
};
export const SaveFailed: Story = {
  args: {
    chosen: NEW_YORK.name,
    failure: new ApiFailure(503, { error: "unavailable", message: "the database is not answering" }),
  },
};
export const SaveInvalid: Story = {
  args: {
    chosen: NEW_YORK.name,
    failure: new ApiFailure(422, {
      error: "invalid",
      message: "invalid",
      problems: [{ pointer: "/timezone", message: "not a zone of this backend" }],
    }),
  },
};
export const SignedOut: Story = {
  args: {
    chosen: NEW_YORK.name,
    failure: new ApiFailure(401, { error: "unauthenticated", message: "Sign in first." }),
  },
};
export const Loading: Story = { args: { reads: { state: "loading" } } };
export const LoadFailed: Story = {
  args: {
    reads: {
      state: "failed",
      what: "zones",
      message: "unreachable: 502 Bad Gateway (the dev server could not reach http://127.0.0.1:8080)",
      onReload: none,
    },
  },
};
export const NotInList: Story = { args: { reads: { state: "ready", timezone: "America/Godthab", zones: ZONES } } };
export const Offline: Story = { args: { board: HALLWAY } };

export const Loop: StoryObj<typeof meta> = { parameters: { theme: "loop" } };
