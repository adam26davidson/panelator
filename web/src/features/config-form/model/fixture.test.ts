import { describe, expect, it } from "vitest";
import clock from "../../../../../widgets/clock/manifest.json";
import fixtureText from "../../../../e2e/fixtures/applied-screen.json?raw";
import { checkConfig, type Schema } from "./checks";

// The parity test's fixture (spec 230 AC-21) is a screen the clock's manifest and spec 210's rules accept.
const fixture = JSON.parse(fixtureText) as {
  config: {
    panel: { width: number; height: number };
    placements: {
      id: string;
      x: number;
      y: number;
      width: number;
      height: number;
      z: number;
      config: Record<string, unknown>;
    }[];
  };
};

describe("applied-screen.json", () => {
  const { panel, placements } = fixture.config;
  it("is 128 by 64 with three overlapping placements of unequal and equal z", () => {
    expect(panel).toEqual({ width: 128, height: 64 });
    expect(placements).toHaveLength(3);
    type P = (typeof placements)[number];
    const overlaps = (p: P, q: P) =>
      p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;
    const [a, b, c] = placements as [P, P, P];
    expect(overlaps(a, b)).toBe(true);
    expect(overlaps(b, c)).toBe(true);
    expect(a.z).not.toBe(b.z);
    expect(b.z).toBe(c.z);
  });
  it("uses the manifest's min, default and max sizes and stays inside the panel", () => {
    const { min, default: def, max } = clock.size;
    expect(placements.map((p) => [p.width, p.height])).toEqual([
      [max.width, max.height],
      [def.width, def.height],
      [min.width, min.height],
    ]);
    for (const p of placements) {
      expect(p.width).toBeGreaterThanOrEqual(min.width);
      expect(p.width).toBeLessThanOrEqual(max.width);
      expect(p.height).toBeGreaterThanOrEqual(min.height);
      expect(p.height).toBeLessThanOrEqual(max.height);
      expect(p.x + p.width).toBeLessThanOrEqual(panel.width);
      expect(p.y + p.height).toBeLessThanOrEqual(panel.height);
    }
  });
  it("has configs that pass the clock's schema and differ in format, seconds, date and zone", () => {
    for (const p of placements) expect(checkConfig(clock.config_schema as Schema, p.config), p.id).toEqual([]);
    const keys = new Set(placements.flatMap((p) => Object.entries(p.config).map(([k, v]) => `${k}=${v}`)));
    for (const want of [
      "hour_format=12h",
      "show_seconds=false",
      "show_date=false",
      "timezone=America/New_York",
      "date_format=dmy",
    ])
      expect(keys.has(want), want).toBe(true);
  });
});
