import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..", "..", "..");
const load = (path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));

describe("firmware/scenes/spike-plus5.json (spec 191 AC-1)", () => {
  const base = load("sdk/conformance/scenes/spike.json");
  const plus = load("firmware/scenes/spike-plus5.json");
  it("keeps spike.json's panel, time, offset and assets, and captures nothing", () => {
    for (const key of ["abi", "panel", "start_unix_ms", "utc_offset_s", "assets"]) expect(plus[key]).toEqual(base[key]);
    expect(plus.ticks).toEqual([0]);
  });
  it("holds spike.json's placements first, then five full-panel layers", () => {
    expect(plus.placements.slice(0, 3)).toEqual(base.placements);
    const extra = plus.placements.slice(3);
    const modules = ["spike-clock", "spike-scroll", "spike-image", "spike-clock", "spike-scroll"];
    expect(plus.placements).toHaveLength(8);
    expect(extra.map((p: { module: string }) => p.module)).toEqual(modules);
    extra.forEach((p: Record<string, unknown>, i: number) => {
      const config = modules[i] === "spike-scroll" ? { text: "panelator 60 Hz" } : {};
      expect(p).toEqual({ module: modules[i], x: 0, y: 0, width: 128, height: 64, z: 3 + i, opacity: 128, config, seed: 4 + i });
    });
  });
});
