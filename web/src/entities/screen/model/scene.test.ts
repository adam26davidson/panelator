import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { canonicalConfig } from "@panelator/simulator";
import { describe, expect, it } from "vitest";
import type { Placement, ScreenConfig } from "@/shared/api";
import { screenScene } from "./scene";

// The shared screen-to-scene vectors (spec 242 AC-2): the board's mapping meets the same cases in test_screen_scene.
interface Case {
  name: string;
  screen: string;
  table: { namespace: string; name: string; version: string; module: string }[];
  panel: { width: number; height: number };
  placements: {
    module: string;
    x: number;
    y: number;
    width: number;
    height: number;
    z: number;
    opacity: number;
    config: string;
  }[];
  missing: string[];
}

const repo = (path: string): string => resolve(process.cwd(), "..", path); // vitest runs in web/
const vectors = JSON.parse(readFileSync(repo("sdk/conformance/screen-scene/vectors.json"), "utf8")) as {
  cases: Case[];
};

const REF = { namespace: "panelator", name: "clock", version: "0.1.0" };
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
const screen = (placements: Placement[]): ScreenConfig => ({ panel: { width: 128, height: 64 }, placements });

// The bytes a widget reads; a config that is no config is reported as text, so the failure names the case and field.
const configText = (config: unknown): string => {
  try {
    return new TextDecoder().decode(canonicalConfig(config));
  } catch (e) {
    return `canonicalConfig refused it: ${(e as Error).message}`;
  }
};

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

describe("the shared screen-to-scene vectors (spec 242 AC-2)", () => {
  it("holds cases", () => {
    expect(vectors.cases.length).toBeGreaterThan(0);
  });
  for (const c of vectors.cases) {
    it(c.name, () => {
      const config = JSON.parse(
        readFileSync(repo(`schemas/product/fixtures/screen-config-${c.screen}.json`), "utf8"),
      ) as ScreenConfig;
      const rows = c.table.map((r) => ({
        namespace: r.namespace,
        name: r.name,
        version: r.version,
        file: `${r.module}.wasm`,
      }));
      const got = screenScene(config, rows);
      const at = (what: string): string => `case ${c.name}: ${what}`;
      expect(got.panel, at("panel")).toEqual(c.panel);
      expect(
        c.placements.length + c.missing.length,
        at("placements and missing as many as the screen's placements"),
      ).toBe(config.placements.length);
      expect(got.placements.length, at("placements (count)")).toBe(c.placements.length);
      c.placements.forEach((want, i) => {
        const p = got.placements[i];
        const name = `placement ${i}`;
        expect(p?.module, at(`${name} module`)).toBe(want.module);
        expect(p?.x, at(`${name} x`)).toBe(want.x);
        expect(p?.y, at(`${name} y`)).toBe(want.y);
        expect(p?.width, at(`${name} width`)).toBe(want.width);
        expect(p?.height, at(`${name} height`)).toBe(want.height);
        expect(p?.z, at(`${name} z`)).toBe(want.z);
        expect(p?.opacity, at(`${name} opacity`)).toBe(want.opacity);
        const text = p === undefined ? undefined : configText(p.config);
        expect(text, at(`${name} config`)).toBe(want.config);
      });
      expect(got.missing, at("missing")).toEqual(c.missing);
    });
  }
});
