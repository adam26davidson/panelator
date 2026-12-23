import type { LogLine } from "@panelator/simulator";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScreenConfig } from "@/shared/api";
import { previewLog } from "./previewLog";
import { usePreview } from "./usePreview";

const created: { onLog?: (line: LogLine) => void }[] = [];
vi.mock("@panelator/simulator", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@panelator/simulator")>()),
  createScene: vi.fn((o: { onLog?: (line: LogLine) => void }) => {
    created.push({ onLog: o.onLog });
    return { frame: new Uint8Array(0) };
  }),
  runLive: vi.fn(() => ({ stop: () => undefined })),
}));
vi.mock("@/entities/widget", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/entities/widget")>()),
  loadFonts: vi.fn(async () => ({})),
  loadRow: vi.fn(async () => ({})),
}));

const PANEL = { width: 128, height: 64 };
const CONFIG: ScreenConfig = {
  panel: PANEL,
  placements: [
    {
      id: "c1",
      widget: { namespace: "panelator", name: "clock", version: "0.1.0" },
      x: 0,
      y: 0,
      width: 64,
      height: 32,
      settings: {},
    },
  ],
} as unknown as ScreenConfig;
const ZONE = { kind: "unknown" } as never;
const line = (): LogLine => ({ placement: 0, level: "info", text: "hello" }) as LogLine;

describe("usePreview and the log (spec 382 AC-5)", () => {
  beforeEach(() => {
    created.length = 0;
  });

  it("gives the draft's scene an onLog that keeps a line, and the Applied view's none", async () => {
    const panel = { current: null };
    const draft = renderHook(() => usePreview(CONFIG, panel, true, ZONE, undefined, { view: "draft", openings: 7 }));
    await waitFor(() => expect(created).toHaveLength(1));
    const onLog = created[0]?.onLog;
    expect(onLog).toBeTypeOf("function");
    onLog?.(line());
    expect(previewLog.entries("c1").filter((e) => e.kind === "line")).toHaveLength(1);
    draft.unmount();

    created.length = 0;
    const applied = renderHook(() =>
      usePreview(CONFIG, panel, true, ZONE, undefined, { view: "applied", openings: 7 }),
    );
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]?.onLog).toBeUndefined();
    applied.unmount();
    expect(previewLog.entries("c1").filter((e) => e.kind === "line")).toHaveLength(1);
  });
});
