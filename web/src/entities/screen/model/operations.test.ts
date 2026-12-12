import { describe, expect, it } from "vitest";
import type { Placement, ScreenConfig, SizeConstraints, WidgetManifest } from "@/shared/api";
import {
  addBlockedReason,
  addPlacement,
  drawOrder,
  movePlacement,
  reorderPlacement,
  resizePlacement,
} from "./operations";
import { screenScene } from "./scene";
import { equalValue, statusOf } from "./status";

const REF = { namespace: "panelator", name: "clock", version: "0.1.0" };
const SIZE: SizeConstraints = {
  min: { width: 25, height: 8 },
  default: { width: 64, height: 32 },
  max: { width: 128, height: 32 },
  resizable: true,
};
const manifest = (size: SizeConstraints = SIZE, name = "clock"): WidgetManifest =>
  ({ ...REF, name, size, config_schema: {} }) as unknown as WidgetManifest;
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
const screen = (placements: Placement[], w = 128, h = 64): ScreenConfig => ({
  panel: { width: w, height: h },
  placements,
});

describe("adding a widget (AC-8)", () => {
  it("names it, sizes it to the panel, places it at the origin and puts it in front", () => {
    const first = addPlacement(screen([]), manifest());
    expect(first?.placement).toMatchObject({ id: "clock-1", x: 0, y: 0, width: 64, height: 32, z: 0, config: {} });
    const second = addPlacement(first?.config as ScreenConfig, manifest());
    expect(second?.placement).toMatchObject({ id: "clock-2", z: 1 });
    const gap = addPlacement(screen([place("clock-1"), place("clock-3", { z: 4 })]), manifest());
    expect(gap?.placement).toMatchObject({ id: "clock-2", z: 5 });
  });
  it("cuts the name to 24 characters", () => {
    const long = addPlacement(screen([]), manifest(SIZE, "a".repeat(40)));
    expect(long?.placement.id).toBe(`${"a".repeat(24)}-1`);
  });
  it("reduces the default size to the panel but not below min", () => {
    expect(addPlacement(screen([], 32, 16), manifest())?.placement).toMatchObject({ width: 32, height: 16 });
    expect(addPlacement(screen([], 26, 8), manifest())?.placement).toMatchObject({ width: 26, height: 8 });
  });
  it("is disabled with a reason at 16 placements and when min does not fit", () => {
    const full = screen(Array.from({ length: 16 }, (_, i) => place(`c-${i}`)));
    expect(addBlockedReason(full, manifest())).toBe("This screen holds 16 widgets, the most a board shows.");
    expect(addPlacement(full, manifest())).toBeNull();
    expect(addBlockedReason(screen([], 20, 64), manifest())).toBe("Needs at least 25 × 8 LEDs; this panel is 20 × 64.");
  });
});

describe("moving and resizing (AC-9)", () => {
  const config = screen([place("a", { x: 10, y: 10, width: 30, height: 10 })]);
  const at = (c: ScreenConfig) => c.placements[0] as Placement;
  it("clamps a move inside the panel", () => {
    expect(at(movePlacement(config, "a", -5, -5))).toMatchObject({ x: 0, y: 0 });
    expect(at(movePlacement(config, "a", 500, 500))).toMatchObject({ x: 98, y: 54 });
    expect(at(movePlacement(config, "a", 3.6, 4.4))).toMatchObject({ x: 4, y: 4 });
  });
  it("clamps a resize to min, max and the panel", () => {
    expect(at(resizePlacement(config, "a", 1, 1, SIZE))).toMatchObject({ width: 25, height: 8 });
    expect(at(resizePlacement(config, "a", 900, 900, SIZE))).toMatchObject({ width: 118, height: 32 });
    const near = screen([place("a", { x: 100, y: 50, width: 25, height: 8 })]);
    expect(at(resizePlacement(near, "a", 100, 100, SIZE))).toMatchObject({ width: 28, height: 14 });
  });
  it("leaves the size of a widget that is not resizable or not in the catalogue as stored", () => {
    expect(resizePlacement(config, "a", 40, 20, { ...SIZE, resizable: false })).toBe(config);
    expect(resizePlacement(config, "a", 40, 20, undefined)).toBe(config);
  });
});

describe("order (AC-10)", () => {
  const config = screen([place("a", { z: 5 }), place("b", { z: 5 }), place("c", { z: 2 })]);
  it("draws ascending z, equal z in array order", () => {
    expect(drawOrder(config.placements).map((p) => p.id)).toEqual(["c", "a", "b"]);
  });
  it("renumbers z as the position from the back and keeps array order", () => {
    const next = reorderPlacement(config, "c", "front");
    expect(next.placements.map((p) => [p.id, p.z])).toEqual([
      ["a", 0],
      ["b", 1],
      ["c", 2],
    ]);
    const back = reorderPlacement(config, "b", "backward");
    expect(drawOrder(back.placements).map((p) => p.id)).toEqual(["c", "b", "a"]);
    expect(back.placements.map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(reorderPlacement(config, "a", "back").placements.map((p) => [p.id, p.z])).toEqual([
      ["a", 0],
      ["b", 2],
      ["c", 1],
    ]);
  });
});

describe("screenScene (AC-4)", () => {
  const table = [{ ...REF, file: "clock.wasm" }];
  it("maps an available placement and lists a missing one by id", () => {
    const other = place("old", { widget: { ...REF, version: "0.0.1" } });
    const out = screenScene(screen([other, place("a", { x: 3, y: 4, z: 7, config: { show_date: false } })]), table);
    expect(out.panel).toEqual({ width: 128, height: 64 });
    expect(out.missing).toEqual(["old"]);
    expect(out.placements).toEqual([
      { module: "clock", x: 3, y: 4, width: 64, height: 32, z: 7, opacity: 255, config: { show_date: false }, seed: 2 },
    ]);
  });
});

describe("the status (AC-16)", () => {
  const config = screen([place("a")]);
  const saved = { id: "s1", name: "N", config };
  it("is unsaved for a never-saved or changed draft", () => {
    expect(statusOf({ name: "N", config }, null, null)).toBe("Unsaved changes");
    expect(statusOf({ name: "M", config }, saved, null)).toBe("Unsaved changes");
    expect(statusOf({ name: "N", config: screen([place("a", { x: 1 })]) }, saved, null)).toBe("Unsaved changes");
  });
  it("is saved, not applied unless the applied screen is the same screen with the same config", () => {
    const copy = JSON.parse(JSON.stringify(config)) as ScreenConfig;
    expect(statusOf({ name: "N", config: copy }, saved, null)).toBe("Saved, not applied");
    expect(statusOf({ name: "N", config }, saved, { screen_id: "other", config })).toBe("Saved, not applied");
    expect(statusOf({ name: "N", config }, saved, { screen_id: "s1", config: screen([]) })).toBe("Saved, not applied");
    expect(statusOf({ name: "N", config: copy }, saved, { screen_id: "s1", config })).toBe("Applied");
  });
  it("compares objects whatever the key order", () => {
    expect(equalValue({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
    expect(equalValue({ a: 1 }, { a: 2 })).toBe(false);
  });
});
