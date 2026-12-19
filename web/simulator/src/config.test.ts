import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { canonicalConfig } from "./config.ts";
import { readScene, runConformance } from "./conformance.ts";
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

/** A config of `depth` containers, the root included. */
function nested(shape: "objects" | "arrays" | "alternating", depth: number): string {
  let text = "";
  for (let level = depth - 1; level >= 0; level--) {
    const object = level === 0 || shape === "objects" || (shape === "alternating" && level % 2 === 0);
    if (object) text = text === "" ? "{}" : `{"a":${text}}`;
    else text = `[${text}]`;
  }
  return text;
}

const twoScenes = (second: string): string =>
  sceneText("{}").replace(
    '"seed":1}]',
    `"seed":1},{"module":"m","x":0,"y":0,"width":1,"height":1,"z":0,"opacity":255,"config":${second},"seed":1}]`,
  );

describe("the config's nesting bound", () => {
  const over = /config depth is over 64/;
  const shapes = ["objects", "arrays", "alternating"] as const;

  it("accepts 64 and refuses 65 and 2048 by text, by object and directly", () => {
    for (const shape of shapes) {
      for (const depth of [1, 63, 64]) {
        const text = nested(shape, depth);
        expect(form(JSON.parse(text))).toBe(text);
        expect(readScene(sceneText(text)).placements).toHaveLength(1);
        expect(readScene(JSON.parse(sceneText(text))).placements).toHaveLength(1);
      }
      for (const depth of [65, 2048]) {
        const text = nested(shape, depth);
        expect(() => canonicalConfig(JSON.parse(text))).toThrow(SimulatorError);
        expect(() => canonicalConfig(JSON.parse(text))).toThrow(over);
        expect(() => readScene(twoScenes(text))).toThrow(/placements\[1\]\.config: config depth is over 64/);
        expect(() => readScene(JSON.parse(twoScenes(text)))).toThrow(/placements\[1\]\.config: config: config depth/);
      }
    }
  });

  it("sees an overwritten member and an escaped name, and no container in a string", () => {
    const deep = nested("arrays", 65);
    expect(() => readScene(twoScenes(`{"a":${deep},"a":1}`))).toThrow(/placements\[1\]\.config/);
    expect(() => readScene(sceneText(deep).replace('"config"', '"c\\u006fnfig"'))).toThrow(over);
    expect(() => readScene(sceneText(deep).replace('"placements"', '"pl\\u0061cements"'))).toThrow(over);
    const s = "[{".repeat(100);
    expect(readScene(sceneText(`{"${s}":"\\"${s}"}`)).placements).toHaveLength(1);
  });

  it("refuses a cycle and takes a shared subobject", () => {
    const cycle: Record<string, unknown> = {};
    cycle.a = cycle;
    expect(() => canonicalConfig(cycle)).toThrow(over);
    const list: unknown[] = [];
    list.push(list);
    expect(() => canonicalConfig({ a: list })).toThrow(SimulatorError);
    const shared = JSON.parse(nested("objects", 63)) as object;
    expect(() => canonicalConfig({ a: shared, b: shared, c: [shared].slice(0, 0) })).not.toThrow();
  });

  it("is checked by createScene and runConformance before any widget is called", async () => {
    const deep = JSON.parse(nested("objects", 65)) as Record<string, unknown>;
    const first = { width: 1, height: 1, spec: {} };
    const instantiate = vi.spyOn(WebAssembly, "instantiate");
    const err = await sceneOf({ width: 1, height: 1 }, [first, { width: 1, height: 1, config: deep, spec: {} }]).catch(
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ placement: 1, rule: "config" });
    expect((err as Error).message).toMatch(/placements\[1\]\.config: config: config depth is over 64/);
    // The two calls are of loading the two modules: no placement was instantiated.
    expect(instantiate).toHaveBeenCalledTimes(2);
    instantiate.mockRestore();

    const scene = readScene(twoScenes("{}"));
    (scene.placements[1] as { config: unknown }).config = deep;
    await expect(runConformance(scene, { modules: {}, assets: {}, fonts: { 1: "", 2: "" } })).rejects.toThrow(
      /placements\[1\]\.config/,
    );
  });
});
