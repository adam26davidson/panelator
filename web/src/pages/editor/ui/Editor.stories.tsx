import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactNode, useState } from "react";
import { useDraftStore } from "@/entities/screen";
import type { Message } from "@/features/save-apply";
import type { AppliedScreen, Board, Placement, Screen, ScreenConfig, WidgetManifest } from "@/shared/api";
import { Frame } from "@/shared/ui";
import type { ZoneState } from "@/widgets/screen-editor";
import clock from "../../../../../widgets/clock/manifest.json";
import { EditorScreen } from "./EditorScreen";
import { FailedRegion, LoadingEditor, NotFoundRegion } from "./EditorStates";

const CLOCK = clock as unknown as WidgetManifest;
const REF = { namespace: "panelator", name: "clock", version: "0.1.0" };
const BOARD: Board = {
  id: "b1",
  name: "kitchen",
  panel: { width: 128, height: 64 },
  connected: true,
  firmware_version: "0.1.0",
  last_hello_at: "2026-12-12T08:00:00Z",
  applied: { applied_at: "2026-12-12T09:14:00Z", screen_id: "s1" },
};
const place = (id: string, over: Partial<Placement> = {}): Placement => ({
  id,
  widget: REF,
  x: 0,
  y: 0,
  width: 64,
  height: 32,
  z: 0,
  config: {},
  ...over,
});
const TWO: ScreenConfig = {
  panel: { width: 128, height: 64 },
  placements: [place("clock-1"), place("clock-2", { x: 40, y: 22, z: 1, config: { show_seconds: true } })],
};
const SCREEN: Screen = {
  id: "s1",
  board_id: "b1",
  name: "Kitchen",
  config: TWO,
  revision: 3,
  created_at: "2026-12-12T08:00:00Z",
  updated_at: "2026-12-12T09:00:00Z",
};
const APPLIED: AppliedScreen = { screen_id: "s1", applied_at: "2026-12-12T09:14:00Z", config: TWO };
const SUMMARY = [{ id: "s1", name: "Kitchen", revision: 3, applied: true, updated_at: SCREEN.updated_at }];

/** Opens the draft before the first render: the stories' state is the store's. */
function Seed({
  config,
  selected,
  isNew,
  children,
}: {
  config: ScreenConfig;
  selected?: string;
  isNew?: boolean;
  children: ReactNode;
}) {
  useState(() => {
    const store = useDraftStore.getState();
    store.open({
      screenId: isNew ? null : "s1",
      name: isNew ? "Screen 1" : "Kitchen",
      config,
      revision: isNew ? null : 3,
    });
    store.select(selected ?? null);
  });
  return <Frame>{children}</Frame>;
}

interface Props {
  config?: ScreenConfig;
  selected?: string;
  isNew?: boolean;
  saved?: Screen | null;
  applied?: AppliedScreen | null;
  message?: Message;
  problems?: { pointer: string; message: string }[];
  view?: "draft" | "applied";
  look?: "led" | "raw";
  board?: Board;
  zone?: ZoneState;
}

function Editor({
  config = TWO,
  selected,
  isNew,
  saved = null,
  applied = null,
  message,
  problems,
  view,
  look,
  board = BOARD,
  zone = { kind: "board", zone: "Europe/Berlin" },
}: Props) {
  useState(() => {
    if (problems) setTimeout(() => useDraftStore.getState().setProblems(problems));
  });
  return (
    <Seed config={config} {...(selected ? { selected } : {})} {...(isNew ? { isNew } : {})}>
      <EditorScreen
        board={board}
        screens={SUMMARY}
        screenId={isNew ? null : "s1"}
        saved={saved}
        applied={applied}
        catalogue={[CLOCK]}
        onSelectScreen={() => undefined}
        onCreated={() => undefined}
        preview={false}
        zone={zone}
        {...(message ? { initialMessage: message } : {})}
        {...(view ? { initialView: view } : {})}
        {...(look ? { initialLook: look } : {})}
      />
    </Seed>
  );
}

const meta = { title: "pages/editor", component: Editor } satisfies Meta<typeof Editor>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { selected: "clock-2" } };
export const Raw: Story = { args: { selected: "clock-2", look: "raw" } };
export const Empty: Story = { args: { isNew: true, config: { panel: { width: 128, height: 64 }, placements: [] } } };
export const Problems: Story = {
  args: {
    selected: "clock-2",
    message: {
      kind: "invalid",
      verb: "saved",
      problems: [
        { pointer: "/name", message: "must not be empty" },
        { pointer: "/config/placements/1/x", message: "outside the panel" },
      ],
    },
    problems: [
      { pointer: "/name", message: "must not be empty" },
      { pointer: "/config/placements/1/x", message: "outside the panel" },
    ],
  },
};
export const Stale: Story = { args: { selected: "clock-2", saved: SCREEN, message: { kind: "stale" } } };
export const Applied: Story = {
  args: { saved: SCREEN, applied: APPLIED, view: "applied", message: { kind: "sent", at: "2026-12-12T09:14:00Z" } },
};
export const OfflineApplied: Story = {
  args: { saved: SCREEN, applied: APPLIED, message: { kind: "offline" }, board: { ...BOARD, connected: false } },
};
export const Missing: Story = {
  args: {
    selected: "clock-2",
    config: {
      panel: { width: 128, height: 64 },
      placements: [place("clock-1"), place("clock-2", { x: 40, y: 22, z: 1, widget: { ...REF, version: "0.0.9" } })],
    },
  },
};
export const OtherPanel: Story = {
  args: { config: { panel: { width: 64, height: 32 }, placements: [place("clock-1")] }, selected: "clock-1" },
};
export const Json: Story = {
  args: { selected: "clock-2" },
  play: async ({ canvasElement }) => {
    const root = canvasElement.ownerDocument;
    const tab = [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "JSON");
    tab?.click();
    await new Promise((r) => setTimeout(r, 50));
    const area = root.querySelector<HTMLTextAreaElement>("textarea");
    if (!area) return;
    // A text that does not parse, applied: the error with its position, the config unchanged.
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    set?.call(area, '{\n  "a": 1,\n}');
    area.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === "Use this JSON")?.click();
  },
};
export const Loading: StoryObj = {
  render: () => (
    <Frame>
      <LoadingEditor board={BOARD} />
    </Frame>
  ),
};
export const NotFound: StoryObj = {
  render: () => (
    <Frame>
      <NotFoundRegion />
    </Frame>
  ),
};
export const Failed: StoryObj = {
  render: () => (
    <Frame>
      <FailedRegion message="unreachable: 502 Bad Gateway" onReload={() => undefined} />
    </Frame>
  ),
};

/* Spec 249 (design editor-board-zone): the preview's timezone line. */
export const ZoneDefault: Story = { args: { selected: "clock-2" } };
export const ZoneApplied: Story = {
  args: { saved: SCREEN, applied: APPLIED, view: "applied", message: { kind: "sent", at: "2026-12-12T09:14:00Z" } },
};
export const ZoneUnknown: Story = {
  args: { selected: "clock-2", zone: { kind: "unknown", zone: "America/Ciudad_Juarez" } },
};
export const ZoneUnread: Story = {
  args: { selected: "clock-2", zone: { kind: "unread", browser: "America/New_York" } },
};
export const ZonePending: Story = { args: { selected: "clock-2", zone: { kind: "pending" } } };
