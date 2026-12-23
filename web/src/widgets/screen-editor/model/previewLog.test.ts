import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { AppliedScreen } from "@/shared/api";
import { isOnBoard, logSink, PREVIEW_LOG_CAP, PreviewLog } from "./previewLog";

const p = (id: string, name = "clock", version = "1.0.0") => ({
  id,
  widget: { namespace: "panelator", name, version },
});

describe("PreviewLog (spec 382 AC-5)", () => {
  it("keeps the newest 200 entries of a placement", () => {
    const log = new PreviewLog();
    log.reconcile(0, [p("a")]);
    for (let i = 0; i < 201; i++) log.add("a", "info", `l${i}`, i);
    const entries = log.entries("a");
    expect(entries).toHaveLength(PREVIEW_LOG_CAP);
    expect(entries[0]).toMatchObject({ text: "l1" });
  });

  it("adds one restart entry for two scenes in a row, and a line between them makes another", () => {
    const log = new PreviewLog();
    log.reconcile(0, [p("a")]);
    log.started(["a"]);
    log.started(["a"]);
    expect(log.entries("a").map((e) => e.kind)).toEqual(["restart"]);
    log.add("a", "warn", "x");
    log.started(["a"]);
    expect(log.entries("a").map((e) => e.kind)).toEqual(["restart", "line", "restart"]);
  });

  it("drops entries for a removed placement, another widget, another opening", () => {
    const log = new PreviewLog();
    log.reconcile(0, [p("a"), p("b"), p("c")]);
    for (const id of ["a", "b", "c"]) log.add(id, "info", "x");
    log.reconcile(0, [p("a"), p("b", "image"), p("d")]);
    expect(log.entries("a")).toHaveLength(1);
    expect(log.entries("b")).toHaveLength(0);
    expect(log.entries("c")).toHaveLength(0);
    log.reconcile(1, [p("a")]);
    expect(log.entries("a")).toHaveLength(0);
    log.add("a", "info", "x");
    log.reconcile(1, []);
    expect(log.entries("a")).toHaveLength(0);
    log.add("a", "info", "late");
    log.started(["a"]);
    expect(log.entries("a")).toHaveLength(0);
  });

  it("notifies subscribers, and a throwing subscriber does not escape the sink", () => {
    const log = new PreviewLog();
    log.reconcile(0, [p("a")]);
    const seen = vi.fn();
    log.subscribe(() => {
      throw new Error("boom");
    });
    log.subscribe(seen);
    const sink = logSink(log, ["a"]);
    expect(() => sink({ tick: 0, placement: 0, level: "error", text: "t" })).not.toThrow();
    expect(() => sink({ tick: 0, placement: 5, level: "error", text: "t" })).not.toThrow();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(log.entries("a")).toHaveLength(1);
  });

  it("says whether a placement is on the board", () => {
    const applied = { applied_at: "x", config: { panel: {}, placements: [p("a")] } } as unknown as AppliedScreen;
    expect(isOnBoard(p("a"), applied)).toBe(true);
    expect(isOnBoard(p("a", "clock", "1.0.1"), applied)).toBe(false);
    expect(isOnBoard(p("b"), applied)).toBe(false);
    expect(isOnBoard(p("a"), undefined)).toBe(false);
  });

  it("is imported by usePreview alone among the sources, as the stores are, and writes to no storage", () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const text = readFileSync(join(dir, "previewLog.ts"), "utf8");
    expect(text).not.toMatch(/localStorage|sessionStorage|indexedDB|fetch\(/);
    expect(text).not.toMatch(/draftStores/);
    expect(readdirSync(dir)).toContain("usePreview.ts");
  });
});
