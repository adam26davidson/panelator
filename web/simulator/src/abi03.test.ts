import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readScene } from "./conformance.ts";
import { suite } from "./files.ts";
import { type Font, fontText, parseHexFont } from "./font.ts";
import { loadModule } from "./module.ts";
import { createScene, type LogLine, type Scene } from "./scene.ts";
import { bitmap, fixedEnv, fonts, fonts34, type Place, sceneOf } from "./scenehelp.ts";
import { createStore } from "./store.ts";
import { assemble, call, callv, emit, i32c, ld8 } from "./testwasm.ts";

const bytes = (s: string): number[] => [...new TextEncoder().encode(s)];
const signed = (v: number): number => (v >= 0x800000 ? v - 0x1000000 : v);
const at = (scene: Scene, slot: number, x0 = 0): number =>
  signed(
    (scene.frame[(x0 + slot) * 3] as number) * 65536 +
      (scene.frame[(x0 + slot) * 3 + 1] as number) * 256 +
      (scene.frame[(x0 + slot) * 3 + 2] as number),
  );
const results = (scene: Scene, n: number): number[] => Array.from({ length: n }, (_, i) => at(scene, i));
/** Instructions run only when the tick (pn_update's parameter) is `t`. */
const atTick = (t: number, body: number[]): number[] => [0x20, 0, 0x42, t, 0x51, 0x04, 0x40, ...body, 0x0b];
const WHITE = -1;
const v3 = { version: 3 };
const one = (init: number[], data: { offset: number; bytes: number[] }[] = [], w = 16) =>
  sceneOf({ width: w, height: 1 }, [{ width: w, height: 1, spec: { ...v3, init, data } }]);

describe("parseHexFont and fontText (AC-2)", () => {
  const hex = readFileSync(join(suite, "fonts", "unscii-8.hex"), "utf8");
  it("reads rows of the file, an 8-wide and a 16-wide glyph", () => {
    const f = parseHexFont(hex);
    expect(f.cellHeight).toBe(8);
    expect(f.cellWidth).toBe(8);
    expect(f.glyphs.size).toBe(3191);
    const a = f.glyphs.get(0x41);
    expect(a?.advance).toBe(8);
    expect(a?.rows).toHaveLength(8);
    const rowsOf = (digits: string): number[][] =>
      Array.from({ length: 8 }, (_, r) => {
        const w = digits.length / 16;
        return Array.from({ length: w }, (_, b) =>
          Number.parseInt(digits.slice((r * w + b) * 2, (r * w + b) * 2 + 2), 16),
        );
      });
    const lineOf = (cp: number): string =>
      hex.split("\n").find((l) => Number.parseInt(l.split(":")[0] as string, 16) === cp && l.includes(":")) as string;
    expect(a?.rows.map((r) => [...r])).toEqual(rowsOf(lineOf(0x41).split(":")[1] as string));
    expect(a?.rows.map((r) => [...r])).toEqual(rowsOf("183C66667E666600"));
    // the file's one 16-wide glyph (U+0000) is blank; a synthetic row set tells the byte order
    const g0 = f.glyphs.get(0);
    expect(g0?.advance).toBe(16);
    expect(g0?.rows.map((r) => [...r])).toEqual(rowsOf(lineOf(0).split(":")[1] as string));
    const digits = "0102030405060708090A0B0C0D0E0F10";
    const g = parseHexFont(`0100:${digits}\n`).glyphs.get(0x100);
    expect(g?.advance).toBe(16);
    expect(g?.rows.map((r) => [...r])).toEqual(rowsOf(digits));
    expect(g?.rows[1]).toEqual(Uint8Array.of(0x03, 0x04));
  });
  it("refuses a line of another form, naming its number", () => {
    for (const bad of ["0041:ABC", "41 00", "0041:00000000000000000000000000000000000"]) {
      const err = (() => {
        try {
          parseHexFont(`0040:0000000000000000\n${bad}\n`);
        } catch (e) {
          return e as { rule: string; message: string };
        }
      })();
      expect(err?.rule).toBe("font");
      expect(err?.message).toContain("line 2");
    }
  });
  it("fontText gunzips bytes that start 0x1f 0x8b and decodes any others as they are", async () => {
    const text = "STARTFONT 2.1\nüñ\n";
    expect(await fontText(new Uint8Array(gzipSync(text)))).toBe(text);
    expect(await fontText(new TextEncoder().encode(text))).toBe(text);
  });
});

describe("fonts 3 and 4 (AC-3)", () => {
  const text = bytes("Grüße, 東京 12:34"); // 18 bytes
  const pana = bytes("panelator 60 Hz"); // 15 bytes
  const data = [
    { offset: 16, bytes: text },
    { offset: 64, bytes: pana },
    { offset: 96, bytes: [0xf0, 0x9f, 0x98, 0x80] },
    { offset: 112, bytes: [0xff] },
  ];
  const init = [
    ...emit(0, callv("text_width", 3, 16, text.length)),
    ...emit(1, callv("text_width", 4, 64, pana.length)),
    ...emit(2, callv("font_height", 3)),
    ...emit(3, callv("font_height", 4)),
    ...emit(4, callv("text_width", 3, 96, 4)),
    ...emit(5, callv("text_width", 3, 112, 1)),
    ...emit(6, callv("text_width", 4, 112, 1)),
    ...emit(7, callv("draw_text", 5, 0, 0, 16, 1, WHITE)),
  ];
  it("measures as the document says", async () => {
    expect(results(await one(init, data), 8)).toEqual([136, 120, 16, 8, 16, 16, 8, -1]);
  });
  it("a module that states 0.1 sees fonts 3 and 4 as unknown ids", async () => {
    const s = await sceneOf({ width: 8, height: 1 }, [
      {
        width: 8,
        height: 1,
        spec: {
          data,
          init: [
            ...emit(0, callv("draw_text", 3, 0, 0, 16, 4, WHITE)),
            ...emit(1, callv("text_width", 4, 64, 3)),
            ...emit(2, callv("font_height", 3)),
          ],
        },
      },
    ]);
    expect(results(s, 3)).toEqual([-1, -1, -1]);
  });
  it("a 0.1 module sees fonts 3 and 4 as unknown ids although the scene has them", async () => {
    const module = await loadModule(
      assemble({
        data,
        init: [
          ...emit(0, callv("draw_text", 3, 0, 0, 16, 4, WHITE)),
          ...emit(1, callv("text_width", 3, 16, text.length)),
          ...emit(2, callv("font_height", 4)),
        ],
      }),
    );
    const s = await createScene({
      panel: { width: 8, height: 1 },
      fonts: { ...fonts, ...fonts34() },
      assets: [],
      placements: [{ module, x: 0, y: 0, width: 8, height: 1, z: 0, opacity: 255 }],
      environment: fixedEnv(),
    });
    expect(results(s, 3)).toEqual([-1, -1, -1]);
  });
  it("U+1F600 draws nothing in font 3", async () => {
    const s = await sceneOf({ width: 32, height: 16 }, [
      { width: 32, height: 16, spec: { ...v3, data, init: call("draw_text", 3, 0, 0, 96, 4, WHITE) } },
    ]);
    expect(
      bitmap(s)
        .flat()
        .some((v) => v === 1),
    ).toBe(false);
  });
  it("draws Unifont and Unscii-8 glyphs", async () => {
    const s = await sceneOf({ width: 16, height: 8 }, [
      { width: 16, height: 8, spec: { ...v3, data, init: call("draw_text", 4, 0, 0, 64, 1, WHITE) } },
    ]);
    expect(
      bitmap(s)
        .flat()
        .some((v) => v === 1),
    ).toBe(true);
  });
  it("createScene fails with rule fonts, naming the font and the placement, before any instantiation", async () => {
    const module = await loadModule(assemble({ ...v3 }));
    for (const missing of [3, 4] as const) {
      const f: { 1: Font; 2: Font; 3?: Font; 4?: Font } = { ...fonts, ...fonts34() };
      delete f[missing];
      const err = await createScene({
        panel: { width: 1, height: 1 },
        fonts: f,
        assets: [],
        placements: [{ module, name: "mine", x: 0, y: 0, width: 1, height: 1, z: 0, opacity: 255 }],
        environment: fixedEnv(),
      }).catch((e: unknown) => e as { rule: string; message: string });
      expect((err as { rule: string }).rule).toBe("fonts");
      expect((err as unknown as Error).message).toContain(`font ${missing}`);
      expect((err as unknown as Error).message).toContain("placement 0");
    }
  });
});

describe("the content, the scroll and the fade (AC-4 to AC-6)", () => {
  it("layer_content accepts and refuses the sizes of the document", async () => {
    const s = await sceneOf({ width: 128, height: 16 }, [
      {
        width: 128,
        height: 16,
        spec: {
          ...v3,
          width: 128,
          height: 16,
          init: [
            ...emit(0, callv("layer_content", 2048, 16)),
            ...emit(1, callv("layer_content", 2049, 16)),
            ...emit(2, callv("layer_content", 127, 16)),
            ...emit(3, callv("layer_content", 4097, 16)),
            ...emit(4, callv("layer_width")),
            ...emit(5, callv("layer_height")),
          ],
        },
      },
    ]);
    expect(results(s, 6)).toEqual([0, -1, -1, -1, 128, 16]);
    const big = await sceneOf({ width: 256, height: 256 }, [
      {
        width: 256,
        height: 256,
        spec: {
          ...v3,
          width: 256,
          height: 256,
          init: [...emit(0, callv("layer_content", 256, 256)), ...emit(1, callv("layer_content", 257, 256))],
        },
      },
    ]);
    expect(results(big, 2)).toEqual([0, -1]);
  });

  it("a successful layer_content clears the content, position and speed and keeps the level; a refusal changes nothing", async () => {
    const mk = (size: [number, number]) =>
      sceneOf({ width: 16, height: 16 }, [
        {
          width: 16,
          height: 16,
          spec: {
            ...v3,
            hz: 60,
            width: 16,
            height: 16,
            init: [...call("draw_pixel", 0, 0, WHITE), ...call("layer_scroll", 60, 0)],
            update: atTick(5, call("layer_content", size[0], size[1])),
          },
        },
      ]);
    const lit = (s: Scene) =>
      bitmap(s)
        .flat()
        .filter((v) => v === 1).length;
    const refused = await mk([15, 16]);
    for (let t = 0; t <= 6; t++) refused.step();
    expect(lit(refused)).toBe(1);
    expect(bitmap(refused)[0]?.[6]).toBe(1);
    const ok = await mk([16, 16]);
    for (let t = 0; t <= 6; t++) ok.step();
    expect(lit(ok)).toBe(0);
    const drawn = await sceneOf({ width: 16, height: 16 }, [
      {
        width: 16,
        height: 16,
        spec: {
          ...v3,
          hz: 60,
          width: 16,
          height: 16,
          init: call("layer_scroll", 60, 0),
          update: atTick(5, [...call("layer_content", 16, 16), ...call("draw_pixel", 0, 0, WHITE)]),
        },
      },
    ]);
    for (let t = 0; t <= 8; t++) drawn.step();
    expect(lit(drawn)).toBe(1);
    expect(bitmap(drawn)[0]?.[0]).toBe(1);
    const lvl = await sceneOf({ width: 1, height: 1 }, [
      {
        width: 1,
        height: 1,
        spec: {
          ...v3,
          hz: 0,
          width: 1,
          height: 1,
          init: [...call("layer_fade", 128, 0), ...call("layer_content", 1, 1), ...call("draw_fill", WHITE)],
        },
      },
    ]);
    lvl.step(0);
    expect(lvl.frame[0]).toBe(128);
  });

  it("clamps a speed to 4096, and a call with the clamped speed in force changes nothing", async () => {
    const at60 = async (vx: number, extra: number[] = []) => {
      const s = await sceneOf({ width: 128, height: 1 }, [
        {
          width: 128,
          height: 1,
          spec: {
            ...v3,
            hz: 60,
            width: 128,
            height: 1,
            init: [...call("draw_pixel", 0, 0, WHITE), ...call("layer_scroll", vx, 0)],
            update: extra,
          },
        },
      ]);
      for (let t = 0; t <= 60; t++) s.step();
      return bitmap(s)[0] as number[];
    };
    const clamped = await at60(4096);
    expect(await at60(10000)).toEqual(clamped);
    expect(await at60(-10000)).toEqual(await at60(-4096));
    expect(await at60(4096, atTick(10, call("layer_scroll", 5000, 0)))).toEqual(clamped);
  });

  const scrolled = (vx: number, vy: number, extra: number[] = [], hz = 0) =>
    sceneOf({ width: 16, height: 16 }, [
      {
        width: 16,
        height: 16,
        spec: {
          ...v3,
          hz,
          width: 16,
          height: 16,
          init: [...call("draw_pixel", 0, 0, WHITE), ...call("layer_scroll", vx, vy)],
          update: extra,
        },
      },
    ]);
  const where = (s: Scene): [number, number] => {
    const b = bitmap(s);
    const y = b.findIndex((r) => r.includes(1));
    return [(b[y] as number[]).indexOf(1), y];
  };

  it("a speed of -30 has moved 0 pixels at ticks 0 and 1, 1 at 2 and 30 at 60", async () => {
    const s = await scrolled(-30, 0);
    const seen: Record<number, number> = {};
    for (let t = 0; t <= 60; t++) {
      if (t > 0) s.step();
      else s.step();
      if ([0, 1, 2, 60].includes(t)) seen[t] = where(s)[0];
    }
    expect(seen).toEqual({ 0: 0, 1: 0, 2: 15, 60: ((-30 % 16) + 16) % 16 });
  });

  it("each axis keeps its own anchor: (30, 7), then (-30, 7) at tick 10, is (1, 2) at tick 18", async () => {
    const s = await scrolled(30, 7, atTick(10, call("layer_scroll", -30, 7)), 60);
    for (let t = 0; t <= 18; t++) s.step();
    expect(where(s)).toEqual([1, 2]);
  });

  it("repeating a call in every update gives the frames of one call", async () => {
    const a = await scrolled(30, 7, call("layer_scroll", 30, 7), 60);
    const b = await scrolled(30, 7, [], 60);
    for (let t = 0; t <= 100; t++) {
      a.step();
      b.step();
      expect(a.frame).toEqual(b.frame);
    }
  });

  const faded = (update: number[] = [], hz = 0) =>
    sceneOf({ width: 1, height: 1 }, [
      {
        width: 1,
        height: 1,
        spec: {
          ...v3,
          hz,
          width: 1,
          height: 1,
          init: [...call("draw_fill", WHITE), ...call("layer_fade", 0, 45)],
          update,
        },
      },
    ]);

  it("layer_fade(0, 45) gives the levels 255, 250, 131, 6 and 0", async () => {
    const s = await faded();
    const levels: number[] = [];
    s.step(0);
    levels.push(s.frame[0] as number);
    for (const t of [1, 22, 44, 45]) {
      s.step(t);
      levels.push(s.frame[0] as number);
    }
    expect(levels).toEqual([255, 250, 131, 6, 0]);
  });

  it("a call with the same level and ticks changes nothing, and a jump equals every tick", async () => {
    const a = await faded(call("layer_fade", 0, 45), 60);
    const b = await faded([], 0);
    const c = await faded([], 0);
    for (let t = 0; t <= 30; t++) a.step();
    for (let t = 0; t <= 30; t++) b.step();
    c.step(0);
    c.step(30);
    expect(a.frame).toEqual(b.frame);
    expect(c.frame).toEqual(b.frame);
  });

  it("applies the level to the opacity: o = (opacity * level + 127) / 255", async () => {
    const s = await sceneOf({ width: 1, height: 1 }, [
      {
        width: 1,
        height: 1,
        opacity: 128,
        spec: { ...v3, hz: 0, width: 1, height: 1, init: [...call("draw_fill", WHITE), ...call("layer_fade", 128, 0)] },
      },
    ]);
    s.step(0);
    const o = Math.floor((128 * 128 + 127) / 255);
    expect(s.frame[0]).toBe(Math.floor((255 * Math.floor((255 * o + 127) / 255) + 127) / 255));
  });
});

describe("the store (AC-7, AC-8)", () => {
  const key = { offset: 16, bytes: bytes("k") };
  const val = { offset: 32, bytes: bytes("panelator") };
  it("returns what the document says", async () => {
    const init = [
      ...emit(0, callv("kv_get", 16, 1, 64, 4)), // -1: no entry
      ...emit(1, callv("kv_set", 16, 1, 32, 9)), // 0
      ...emit(2, callv("kv_get", 16, 1, 64, 4)), // 9
      ...emit(3, ld8(64)),
      ...emit(4, ld8(67)),
      ...emit(5, ld8(68)), // untouched
      ...emit(6, callv("kv_get", 16, 0, 64, 4)), // -2
      ...emit(7, callv("kv_set", 16, 0, 32, 9)), // -2
      ...emit(8, callv("kv_set", 16, 1, 32, 1025)), // -3
      ...emit(9, callv("kv_delete", 16, 0)), // -2
      ...emit(10, callv("kv_delete", 16, 1)), // 0
      ...emit(11, callv("kv_delete", 16, 1)), // -1
      ...emit(12, callv("kv_set", 16, 1, 32, 0)), // 0: an empty value is an entry
      ...emit(13, callv("kv_get", 16, 1, 64, 0)), // 0
      ...emit(14, callv("kv_set", 17, 1, 32, 1)), // key byte 0x00: -2
    ];
    const s = await one(init, [key, val], 16);
    expect(results(s, 15)).toEqual([-1, 0, 9, 0x70, 0x65, 0, -2, -2, -3, -2, 0, -1, 0, 0, -2]);
    // the value was `panelator` and the buffer held `pane`
    expect(bytes("pane")).toEqual([0x70, 0x61, 0x6e, 0x65]);
  });
  it("copies the first bytes of a value into the buffer", async () => {
    const store = createStore({ k: "panelator" });
    const s = await sceneOf({ width: 8, height: 1 }, [
      {
        width: 8,
        height: 1,
        store,
        spec: {
          ...v3,
          data: [key],
          init: [
            ...emit(0, callv("kv_get", 16, 1, 64, 4)),
            ...emit(1, ld8(64)),
            ...emit(2, ld8(65)),
            ...emit(3, ld8(66)),
            ...emit(4, ld8(67)),
          ],
        },
      },
    ]);
    expect(results(s, 5)).toEqual([9, 0x70, 0x61, 0x6e, 0x65]);
  });
  it("holds the caps: 4096 bytes, 64 entries", async () => {
    const full = createStore({ a: "x".repeat(1024), b: "x".repeat(1024), c: "x".repeat(1024), d: "x".repeat(1020) });
    const s = await sceneOf({ width: 8, height: 1 }, [
      {
        width: 8,
        height: 1,
        store: full,
        spec: {
          ...v3,
          data: [
            { offset: 16, bytes: bytes("d") },
            { offset: 24, bytes: bytes("e") },
          ],
          init: [
            ...emit(0, callv("kv_set", 16, 1, 1000, 1020)), // same length: 0
            ...emit(1, callv("kv_set", 16, 1, 1000, 1021)), // one byte longer: -4
            ...emit(2, callv("kv_get", 16, 1, 1000, 0)), // still 1020
            ...emit(3, callv("kv_set", 24, 1, 1000, 0)), // a new key: -4
          ],
        },
      },
    ]);
    expect(results(s, 4)).toEqual([0, -4, 1020, -4]);
    const many = createStore(
      Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`k${String(i).padStart(2, "0")}`, ""])),
    );
    const t = await sceneOf({ width: 4, height: 1 }, [
      {
        width: 4,
        height: 1,
        store: many,
        spec: {
          ...v3,
          data: [
            { offset: 16, bytes: bytes("new") },
            { offset: 24, bytes: bytes("k07") },
          ],
          init: [...emit(0, callv("kv_set", 16, 3, 0, 0)), ...emit(1, callv("kv_set", 24, 3, 0, 1))],
        },
      },
    ]);
    expect(results(t, 2)).toEqual([-4, 0]);
  });
  it("checks kv_set in order: range, key (-2), length (-3), caps (-4)", async () => {
    const full = createStore({ a: "x".repeat(1024), b: "x".repeat(1024), c: "x".repeat(1024), d: "x".repeat(1020) });
    const s = await sceneOf({ width: 4, height: 1 }, [
      {
        width: 4,
        height: 1,
        store: full,
        spec: {
          ...v3,
          data: [
            { offset: 16, bytes: bytes("e") },
            { offset: 24, bytes: [0x20] },
          ],
          init: [
            ...emit(0, callv("kv_set", 24, 1, 1000, 1025)),
            ...emit(1, callv("kv_set", 16, 1, 1000, 1025)),
            ...emit(2, callv("kv_set", 16, 1, 1000, 1)),
          ],
        },
      },
    ]);
    expect(results(s, 3)).toEqual([-2, -3, -4]);
  });
  it("a range outside the memory traps, for each function, before anything else", async () => {
    const trap = (body: number[]) =>
      one(body, [key]).then(
        () => "ok",
        (e: { rule?: string }) => e.rule,
      );
    expect(await trap(call("kv_get", 16, 0, 65536, 1))).toBe("memory");
    expect(await trap(call("kv_get", 16, 1, 0, -1))).toBe("memory");
    expect(await trap(call("kv_get", 65536, 1, 0, 0))).toBe("memory");
    expect(await trap(call("kv_set", 16, 0, 65536, 1))).toBe("memory");
    expect(await trap(call("kv_set", 16, -1, 0, 0))).toBe("memory");
    expect(await trap(call("kv_set", 16, 1, 65535, 2000))).toBe("memory");
    expect(await trap(call("kv_delete", 65536, 1))).toBe("memory");
    expect(await trap(call("kv_delete", 16, -1))).toBe("memory");
  });
  it("createStore refuses an entry over a cap, and entries() is a copy", () => {
    const badEntries: Record<string, string>[] = [
      { "": "a" },
      { "a b": "x" },
      { k: "x".repeat(1025) },
      { [`${"k".repeat(33)}`]: "" },
    ];
    for (const bad of badEntries) expect(() => createStore(bad)).toThrow(/store/);
    const s = createStore({ a: "1" });
    s.entries().set("b", new Uint8Array(1));
    expect([...s.entries().keys()]).toEqual(["a"]);
  });
  it("two placements of one module have a store each", async () => {
    const s = await sceneOf({ width: 8, height: 1 }, [
      {
        width: 4,
        height: 1,
        store: createStore(),
        spec: { ...v3, data: [key, val], init: call("kv_set", 16, 1, 32, 9) },
      },
      {
        x: 4,
        width: 4,
        height: 1,
        store: createStore(),
        spec: { ...v3, data: [key], init: emit(0, callv("kv_get", 16, 1, 64, 0)) },
      },
    ]);
    expect(at(s, 0, 4)).toBe(-1);
  });
  it("one Store for two placements is refused with rule store", async () => {
    const store = createStore();
    const places: Place[] = [0, 1].map((i) => ({ x: i, width: 1, height: 1, store, spec: v3 }));
    const err = await sceneOf({ width: 2, height: 1 }, places).catch(
      (e: unknown) => e as { rule: string; message: string },
    );
    expect((err as { rule: string }).rule).toBe("store");
    expect((err as unknown as Error).message).toMatch(/placements\[0\].*placements\[1\]/);
  });
  it("a Store a first scene wrote is read by a second scene's pn_init", async () => {
    const store = createStore();
    await sceneOf({ width: 1, height: 1 }, [
      { width: 1, height: 1, store, spec: { ...v3, data: [key, val], init: call("kv_set", 16, 1, 32, 9) } },
    ]);
    const s = await sceneOf({ width: 4, height: 1 }, [
      { width: 4, height: 1, store, spec: { ...v3, data: [key], init: emit(0, callv("kv_get", 16, 1, 64, 0)) } },
    ]);
    expect(at(s, 0)).toBe(9);
  });
});

describe("the log (AC-9, AC-10)", () => {
  const msg = { offset: 16, bytes: bytes("hi") };
  const collect = () => {
    const lines: LogLine[] = [];
    return { lines, onLog: (l: LogLine) => lines.push(l) };
  };
  it("returns what the document says, in its order", async () => {
    const { lines, onLog } = collect();
    const init = [
      ...emit(0, callv("log", 1, 16, 2)), // 0
      ...emit(1, callv("log", 4, 16, 2)), // -2
      ...emit(2, callv("log", -1, 16, 2)), // -2
      ...emit(3, callv("log", 9, 0, 257)), // level first: -2
      ...emit(4, callv("log", 1, 0, 257)), // -3
      ...emit(5, callv("log", 1, 100, 1)), // 0xff: -3
      ...emit(6, callv("log", 3, 16, 0)), // an empty text is a line: 0
    ];
    const s = await sceneOf(
      { width: 8, height: 1 },
      [{ width: 8, height: 1, spec: { ...v3, data: [msg, { offset: 100, bytes: [0xff] }], init } }],
      { onLog },
    );
    expect(results(s, 7)).toEqual([0, -2, -2, -2, -3, -3, 0]);
    expect(lines).toEqual([
      { tick: 0, placement: 0, level: "info", text: "hi" },
      { tick: 0, placement: 0, level: "error", text: "" },
    ]);
  });
  it("turns each byte 0x00 to 0x1f and 0x7f into a space, and names the levels", async () => {
    const { lines, onLog } = collect();
    const text = [0x61, 0x09, 0x00, 0x7f, 0x62, 0xc3, 0xa9];
    await sceneOf(
      { width: 1, height: 1 },
      [
        {
          width: 1,
          height: 1,
          spec: {
            ...v3,
            data: [{ offset: 16, bytes: text }],
            init: [0, 1, 2, 3].flatMap((l) => call("log", l, 16, text.length)),
          },
        },
      ],
      { onLog },
    );
    expect(lines.map((l) => l.level)).toEqual(["debug", "info", "warn", "error"]);
    expect(lines[0]?.text).toBe("a   bé");
  });
  it("a range outside the memory traps", async () => {
    const err = await one(call("log", 1, 65536, 1), [msg]).catch((e: { rule: string }) => e);
    expect((err as { rule: string }).rule).toBe("memory");
    const neg = await one(call("log", 9, 16, -1), [msg]).catch((e: { rule: string }) => e);
    expect((err as { rule: string }).rule).toBe("memory");
    expect((neg as { rule: string }).rule).toBe("memory");
  });
  it("hands the lines over after a call that traps, and a callback's throw reaches the caller", async () => {
    const { lines, onLog } = collect();
    const err = await sceneOf(
      { width: 1, height: 1 },
      [
        {
          width: 1,
          height: 1,
          spec: { ...v3, data: [msg], init: [...call("log", 2, 16, 2), ...call("kv_delete", 65536, 1)] },
        },
      ],
      { onLog },
    ).catch((e: { rule: string }) => e);
    expect((err as { rule: string }).rule).toBe("memory");
    expect(lines).toHaveLength(1);
    const thrown = await sceneOf(
      { width: 1, height: 1 },
      [{ width: 1, height: 1, spec: { ...v3, data: [msg], init: call("log", 2, 16, 2) } }],
      {
        onLog: () => {
          throw new Error("boom");
        },
      },
    ).catch((e: Error) => e);
    expect((thrown as unknown as Error).message).toBe("boom");
  });
  const flood = (n: number, hz = 60): Place => ({
    width: 1,
    height: 1,
    spec: { ...v3, hz, data: [msg], update: Array.from({ length: n }, () => call("log", 1, 16, 2)).flat() },
  });
  it("allows 16 lines at first and one more at each multiple of 60 (the document's table)", async () => {
    const { lines, onLog } = collect();
    const s = await sceneOf({ width: 1, height: 1 }, [flood(4)], { onLog });
    const want = new Map([
      [0, 4],
      [3, 16],
      [4, 16],
      [59, 16],
      [60, 17],
      [61, 17],
      [600, 26],
    ]);
    for (let t = 0; t <= 600; t++) {
      s.step();
      const taken = want.get(t);
      if (taken !== undefined) {
        expect(lines.length, `taken after tick ${t}`).toBe(taken);
        expect(4 * (t + 1) - lines.length, `returned -1 after tick ${t}`).toBe(
          { 0: 0, 3: 0, 4: 4, 59: 224, 60: 227, 61: 231, 600: 2378 }[t as 0],
        );
      }
    }
  });
  it("a placement's lines take nothing from another's allowance", async () => {
    const { lines, onLog } = collect();
    const s = await sceneOf({ width: 2, height: 1 }, [flood(20), { ...flood(3), x: 1 }], { onLog });
    s.step(0);
    expect(lines.filter((l) => l.placement === 0)).toHaveLength(16);
    expect(lines.filter((l) => l.placement === 1)).toHaveLength(3);
  });
  it("step past several multiples of 60 gains one for each, up to 16", async () => {
    const { lines, onLog } = collect();
    const s = await sceneOf({ width: 1, height: 1 }, [flood(20)], { onLog });
    s.step(0);
    expect(lines).toHaveLength(16);
    s.step(200);
    expect(lines).toHaveLength(19);
    s.step(10000);
    expect(lines).toHaveLength(35);
  });
  it("without a callback the returns and the allowance are the same", async () => {
    const s = await sceneOf({ width: 1, height: 1 }, [flood(20)]);
    s.step(0);
    s.step(60);
    expect(s.tick).toBe(60);
  });
});

describe("scene files of 0.2 and 0.3 (AC-11)", () => {
  const scene = (abi: string, placement: Record<string, unknown> = {}) => ({
    abi,
    panel: { width: 8, height: 8 },
    start_unix_ms: 0,
    utc_offset_s: 0,
    ticks: [0],
    assets: [],
    placements: [
      { module: "m", x: 0, y: 0, width: 8, height: 8, z: 0, opacity: 255, config: {}, seed: 1, ...placement },
    ],
  });
  const refused = (v: unknown, ...parts: string[]) => {
    try {
      readScene(v);
    } catch (e) {
      expect((e as { rule: string }).rule).toBe("scene field");
      for (const p of parts) expect((e as Error).message).toContain(p);
      return;
    }
    expect.fail("the scene was read");
  };
  it("accepts 0.1, 0.2 and 0.3 and refuses another abi", () => {
    expect(readScene(scene("0.1")).abi).toBe("0.1");
    expect(readScene(scene("0.2")).abi).toBe("0.2");
    expect(readScene(scene("0.3", { store: { a: "b" } })).placements[0]?.initialStore).toEqual({ a: "b" });
    refused(scene("0.4"), "abi");
    refused(scene("1.0"), "abi");
  });
  it("requires store in 0.3, refuses it earlier, and checks its members", () => {
    refused(scene("0.3"), "placements[0].store");
    refused(scene("0.2", { store: {} }), "placements[0].store");
    refused(scene("0.1", { store: {} }), "placements[0].store");
    refused(scene("0.3", { store: { a: 1 } }), "placements[0]");
    refused(scene("0.3", { store: { "a b": "x" } }), "placements[0]");
    refused(scene("0.3", { store: { a: "x".repeat(1025) } }), "placements[0]");
  });
});
