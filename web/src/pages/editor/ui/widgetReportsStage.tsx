import { type ReactNode, useEffect, useRef, useState } from "react";
import { useDraftStore } from "@/entities/screen";
import type {
  AppliedScreen,
  Board,
  BoardReports,
  Placement,
  Screen,
  ScreenConfig,
  WidgetErrorReport,
  WidgetLogLine,
  WidgetManifest,
} from "@/shared/api";
import { Frame } from "@/shared/ui";
import type { PreviewEntry, View } from "@/widgets/screen-editor";
import clock from "../../../../../widgets/clock/manifest.json";
import { EditorScreen } from "./EditorScreen";

// The fixtures of spec 382's design (flow.md): board `kitchen`, 128 x 64, firmware 0.4.1, the screen Morning applied
// 12 Dec 2026, 09:14. No story opens a stream or runs the engine: reports and entries are fixed.
const CLOCK = clock as unknown as WidgetManifest;
const IMAGE = { ...CLOCK, name: "image" } as WidgetManifest;
export const CATALOGUE = [CLOCK, IMAGE];

const REF = (name: string) => ({ namespace: "panelator", name, version: "0.1.0" });
const place = (id: string, name: string, over: Partial<Placement>): Placement => ({
  id,
  widget: REF(name),
  x: 0,
  y: 0,
  width: 64,
  height: 32,
  z: 0,
  config: {},
  ...over,
});
export const PLACEMENTS: Placement[] = [
  place("clock-1", "clock", {}),
  place("image-1", "image", { x: 64, z: 1 }),
  place("clock-2", "clock", { y: 32, z: 2 }),
  place("image-2", "image", { x: 64, y: 32, z: 3 }),
];

export const APPLIED_AT = "2026-12-12T09:14:00Z";
const CONFIG = (placements: Placement[]): ScreenConfig => ({ panel: { width: 128, height: 64 }, placements });
export const BOARD = (connected = true): Board => ({
  id: "b1",
  name: "kitchen",
  panel: { width: 128, height: 64 },
  connected,
  firmware_version: "0.4.1",
  last_hello_at: "2026-12-13T08:00:00Z",
  applied: null,
});

export const line = (
  text: string,
  at: string,
  level: WidgetLogLine["level"] = "info",
  placement = "image-1",
): WidgetLogLine => ({ level, placement, received_at: at, text });
export const stopped = (error: string, placement = "image-1", detail = ""): WidgetErrorReport =>
  ({ error, placement, detail, reported_at: "2026-12-13T08:02:11Z" }) as WidgetErrorReport;
export const reports = (logs: WidgetLogLine[] = [], errors: WidgetErrorReport[] = []): BoardReports => ({
  logs,
  errors,
});
const at = (iso: string) => Date.parse(iso);
export const entry = (level: WidgetLogLine["level"], text: string, iso: string): PreviewEntry => ({
  kind: "line",
  level,
  text,
  at: at(iso),
});
export const restart = (iso: string): PreviewEntry => ({ kind: "restart", at: at(iso) });

export interface StageProps {
  /** The draft's placements; the applied screen has `onBoard`'s. */
  draft?: Placement[];
  onBoard?: Placement[];
  selected: string | null;
  view?: View;
  reports?: BoardReports;
  following?: boolean;
  failure?: { code: string; message: string } | null;
  connected?: boolean;
  previewEntries?: readonly PreviewEntry[];
  /** Scrolls every list to its top once, so that each is away from its end. */
  scrollAway?: boolean;
}

function Seed({ children, draft, selected }: { children: ReactNode; draft: Placement[]; selected: string | null }) {
  useState(() => {
    const store = useDraftStore.getState();
    store.open({ screenId: "s1", name: "Morning", config: CONFIG(draft), revision: 1 });
    store.select(selected);
  });
  return <Frame>{children}</Frame>;
}

/** The editor with fixed reports: `EditorScreen` rendered without the page's hook. */
export function Stage(p: StageProps) {
  const draft = p.draft ?? PLACEMENTS;
  const onBoard = p.onBoard ?? PLACEMENTS;
  const saved: Screen = {
    id: "s1",
    board_id: "b1",
    name: "Morning",
    config: CONFIG(draft),
    revision: 1,
    created_at: APPLIED_AT,
    updated_at: APPLIED_AT,
  };
  const applied: AppliedScreen = { screen_id: "s1", applied_at: APPLIED_AT, config: CONFIG(onBoard) };
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!p.scrollAway) return;
    const t = setTimeout(() => {
      for (const list of root.current?.querySelectorAll<HTMLElement>('[role="group"][tabindex="0"]') ?? []) {
        list.scrollTop = 0;
        list.dispatchEvent(new Event("scroll"));
      }
    }, 100);
    return () => clearTimeout(t);
  }, [p.scrollAway]);
  return (
    <div ref={root}>
      <Seed draft={draft} selected={p.selected}>
        <EditorScreen
          board={BOARD(p.connected ?? true)}
          screens={[{ id: "s1", name: "Morning", revision: 1, applied: true, updated_at: APPLIED_AT }]}
          screenId="s1"
          saved={saved}
          applied={applied}
          catalogue={CATALOGUE}
          onSelectScreen={() => undefined}
          onCreated={() => undefined}
          preview={false}
          initialView={p.view ?? "draft"}
          zone={{ kind: "board", zone: "Europe/Berlin" }}
          reports={{ reports: p.reports, following: p.following ?? true, failure: p.failure ?? null }}
          {...(p.previewEntries ? { previewEntries: p.previewEntries } : {})}
        />
      </Seed>
    </div>
  );
}
