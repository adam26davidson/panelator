import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalConfig } from "./config.ts";
import { readScene } from "./conformance.ts";
import { SimulatorError } from "./errors.ts";
import { suite } from "./files.ts";
import { sceneOf } from "./scenehelp.ts";
import { callv, emit, ld8 } from "./testwasm.ts";

const vectors = JSON.parse(readFileSync(join(suite, "config", "vectors.json"), "utf8")) as {
  cases: { name: string; config: string; canonical: string }[];
  rejected: { name: string; config: string }[];
};
const form = (config: unknown): string => new TextDecoder().decode(canonicalConfig(config));
const sceneText = (config: string): string =>
  `{"abi":"0.1","panel":{"width":1,"height":1},"start_unix_ms":0,"utc_offset_s":0,"ticks":[0],"assets":[],
    "placements":[{"module":"m","x":0,"y":0,"width":1,"height":1,"z":0,"opacity":255,"config":${config},"seed":1}]}`;

describe("the config's canonical form (spec 116 AC-8, AC-9)", () => {
  it("gives every vector its canonical bytes", () => {
    expect(vectors.cases.length).toBeGreaterThanOrEqual(34);
    for (const c of vectors.cases) {
      expect(canonicalConfig(JSON.parse(c.config)), c.name).toEqual(new TextEncoder().encode(c.canonical));
      expect(form(readScene(sceneText(c.config)).placements[0]?.config), c.name).toBe(c.canonical);
    }
  });

  it("equals JSON.stringify where there is nothing to sort", () => {
    const flat = vectors.cases.filter((c) => {
      const values = Object.values(JSON.parse(c.config) as Record<string, unknown>);
      return values.length === 1 && !JSON.stringify(values[0]).includes("{");
    });
    expect(flat.length).toBeGreaterThan(20);
    for (const c of flat) expect(form(JSON.parse(c.config)), c.name).toBe(JSON.stringify(JSON.parse(c.config)));
  });

  it("refuses every rejected vector when the scene is read, naming the field", () => {
    expect(vectors.rejected.length).toBeGreaterThanOrEqual(2);
    for (const r of vectors.rejected) {
      expect(() => readScene(sceneText(r.config)), r.name).toThrow(/placements\[0\]\.config/);
      expect(() => canonicalConfig(JSON.parse(r.config)), r.name).toThrow(SimulatorError);
    }
  });

  it("refuses what is not JSON data, and createScene names the placement", async () => {
    for (const bad of [
      { a: Number.NaN },
      { a: -Number.POSITIVE_INFINITY },
      { a: undefined },
      { a: () => 1 },
      { a: Symbol("s") },
      { a: 1n },
      { a: new Date(0) },
      { a: new Map() },
      { a: [undefined] },
      { a: new Array(1) },
      { "\udc00": 1 },
      { a: ["\ud800"] },
    ])
      expect(() => canonicalConfig(bad), String(Object.keys(bad))).toThrow(SimulatorError);
    for (const top of [[], null, 1, "a", new Date(0)]) expect(() => canonicalConfig(top)).toThrow(SimulatorError);
    expect(form(Object.assign(Object.create(null) as object, { b: 1, a: 2 }))).toBe('{"a":2,"b":1}');

    const err = await sceneOf({ width: 1, height: 1 }, [
      { width: 1, height: 1, spec: {} },
      { width: 1, height: 1, config: { a: Number.NaN }, spec: {} },
    ]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SimulatorError);
    expect(err).toMatchObject({ placement: 1 });
    expect((err as Error).message).toContain("placements[1].config");
  });

  it("is what a module reads: 13 bytes, sorted, for {b: 1, a: 2}", async () => {
    const init = [
      ...emit(0, callv("config_len")),
      ...emit(1, callv("config_read", 100, 64)),
      ...Array.from({ length: 13 }, (_, i) => emit(2 + i, ld8(100 + i))).flat(),
    ];
    const s = await sceneOf({ width: 16, height: 1 }, [
      { width: 16, height: 1, config: { b: 1, a: 2 }, spec: { init } },
    ]);
    const got = Array.from({ length: 15 }, (_, x) => s.frame[x * 3 + 2] as number);
    expect(got.slice(0, 2)).toEqual([13, 13]);
    expect(String.fromCharCode(...got.slice(2))).toBe('{"a":2,"b":1}');
  });
});
