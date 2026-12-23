import { describe, expect, it } from "vitest";
import { IMPORT_TABLE } from "./abi.ts";
import { SimulatorError } from "./errors.ts";
import { loadModule } from "./module.ts";
import { sceneOf } from "./scenehelp.ts";
import { assemble, call, emit, growv, i32c, ld32, type ModuleSpec, st32 } from "./testwasm.ts";

const rejects = async (spec: ModuleSpec | Uint8Array, ...parts: string[]) => {
  const err = await loadModule(spec instanceof Uint8Array ? spec : assemble(spec)).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(SimulatorError);
  for (const p of parts) expect((err as Error).message).toContain(p);
};

describe("loadModule (AC-3)", () => {
  it("loads a conforming module and reports its four declarations", async () => {
    const m = await loadModule(assemble({ hz: 30, width: 12, height: 5 }));
    expect([m.abi, m.updateHz, m.width, m.height]).toEqual([1, 30, 12, 5]);
  });

  it("refuses bytes that are not a module", async () => {
    await rejects(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]), "module form");
  });

  it("refuses an import outside the table, from another module, of another kind or with another signature", async () => {
    await rejects({ imports: [{ name: "draw_nothing", params: [], results: [] }] }, "imports", "draw_nothing");
    await rejects(
      { imports: [{ module: "env", name: "layer_width", params: [], results: ["i32"] }] },
      "imports",
      "env.layer_width",
    );
    await rejects(
      { imports: [{ name: "layer_width", params: [], results: ["i64"] }] },
      "imports",
      "layer_width",
      "signature",
    );
    await rejects({ imports: [{ name: "draw_pixel", params: ["i32", "i32"], results: [] }] }, "imports", "draw_pixel");
  });

  it("loads a module that uses externref only inside itself (AC-1)", async () => {
    // local 0 and global 0 are externref: set both to null and test them with ref.is_null.
    const init = [0xd0, 0x6f, 0x21, 0, 0xd0, 0x6f, 0x24, 0, 0x20, 0, 0xd1, 0x1a, 0x23, 0, 0xd1, 0x1a];
    const m = await loadModule(
      assemble({ init, initLocals: ["externref"], nullGlobals: ["externref"], tables: ["externref"] }),
    );
    expect(m.abi).toBe(1);
  });

  it("refuses an externref in an import or export signature, naming it (AC-1)", async () => {
    await rejects(
      { imports: [{ name: "draw_fill", params: ["externref"], results: [] }] },
      "imports",
      "draw_fill",
      "signature",
    );
    await rejects({ imports: [{ name: "layer_width", params: [], results: ["externref"] }] }, "imports", "layer_width");
    await rejects({ sigOverride: { pn_init: { params: ["externref"], results: [] } } }, "pn_init", "signature");
    await rejects({ sigOverride: { pn_update: { params: ["externref"], results: [] } } }, "pn_update", "signature");
  });

  it("refuses a missing export, a wrong signature and an extra export", async () => {
    await rejects({ omit: ["pn_init"] }, "exports", "pn_init", "missing");
    await rejects({ sigOverride: { pn_update: { params: ["i32"], results: [] } } }, "pn_update", "signature");
    await rejects({ extraExport: "pn_extra" }, "pn_extra");
  });

  it("refuses no memory exported as `memory` and two memories", async () => {
    await rejects({ exportMemory: false }, "memory");
    await rejects({ memories: [] }, "memory");
    await rejects(
      {
        memories: [
          { min: 1, max: 4 },
          { min: 1, max: 4 },
        ],
      },
      "memory",
      "2 memories",
    );
  });

  it.each([
    [{ min: 1 }, ["initial 1 page(s)", "no maximum", "4 pages"]],
    [{ min: 4 }, ["initial 4 page(s)", "no maximum", "4 pages"]],
    [{ min: 5 }, ["initial 5 page(s)", "no maximum", "4 pages"]],
    [{ min: 1, max: 5 }, ["initial 1", "maximum 5", "4 pages"]],
    [{ min: 1, max: 65536 }, ["initial 1", "maximum 65536", "4 pages"]],
  ])("refuses the memory %o by the rule `memory`", async (memory, parts) => {
    await rejects({ memories: [memory] }, "memory: ", ...parts);
    await expect(loadModule(assemble({ memories: [memory] }))).rejects.toMatchObject({ rule: "memory" });
  });

  it.each([
    { min: 1, max: 4 },
    { min: 4, max: 4 },
    { min: 1, max: 1 },
  ])("loads the memory %o", async (memory) => {
    await expect(loadModule(assemble({ memories: [memory] }))).resolves.toBeDefined();
  });

  it("refuses a start function", async () => {
    await rejects({ start: 20 }, "start function");
  });

  it("refuses another ABI major or a newer minor, naming both versions", async () => {
    await rejects({ version: 0x10000 }, "version", "1.0", "0.3");
    await rejects({ version: 4 }, "version", "0.4", "0.3");
    await rejects({ version: 0x10003 }, "version", "1.3", "0.3");
  });

  it("loads a module that states 0.1, 0.2 or 0.3 (spec 378 AC-1)", async () => {
    for (const version of [1, 2, 3]) await expect(loadModule(assemble({ version }))).resolves.toBeDefined();
  });

  it("refuses an import whose Since is later than the stated version, naming it and both versions", async () => {
    for (const [name, since] of Object.entries(IMPORT_TABLE).map(([n, r]) => [n, r.since] as const)) {
      for (let version = 1; version < since; version++) {
        const err = await loadModule(assemble({ version, allImports: true })).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(SimulatorError);
        expect((err as SimulatorError).rule).toBe("version");
        // The first import in table order whose Since is too late is the one named.
        const first = Object.entries(IMPORT_TABLE).find(([, r]) => r.since > version) as [string, { since: number }];
        expect((err as Error).message).toContain(first[0]);
        expect((err as Error).message).toContain(`0.${version}`);
        expect((err as Error).message).toContain(`0.${first[1].since}`);
      }
      const only = {
        name,
        params: [...(IMPORT_TABLE[name]?.params ?? [])],
        results: [...(IMPORT_TABLE[name]?.results ?? [])],
      };
      if (since > 1) {
        const err = await loadModule(assemble({ version: since - 1, imports: [only as never] })).catch(
          (e: unknown) => e,
        );
        expect((err as SimulatorError).rule).toBe("version");
        expect((err as Error).message).toContain(name);
        await expect(loadModule(assemble({ version: since, imports: [only as never] }))).resolves.toBeDefined();
      }
    }
  });

  it("calls no export but the declarations before it fails on the version", async () => {
    // pn_init would call an import, which the declarations' instance refuses: the load fails on the version, not there.
    await rejects({ version: 0x20000, init: call("draw_fill", -1) }, "version", "2.0");
  });

  it("refuses a rate outside 0 to 60 and a size outside 1 to 4096", async () => {
    await rejects({ hz: 61 }, "pn_update_hz", "61");
    await rejects({ hz: -1 }, "pn_update_hz");
    await rejects({ width: 0 }, "pn_width");
    await rejects({ width: 4097 }, "pn_width", "4097");
    await rejects({ height: 0 }, "pn_height");
    await rejects({ height: 4097 }, "pn_height");
    await expect(loadModule(assemble({ hz: 0, width: 4096, height: 1 }))).resolves.toBeDefined();
  });
});

describe("memory growth (spec 130 AC-5)", () => {
  // memory.grow's result is written as a pixel's colour: -1 shows as ffffff.
  it.each([
    { max: 4, first: 3, second: 1, results: [1, 0xffffff] },
    { max: 2, first: 1, second: 1, results: [1, 0xffffff] },
  ])("returns -1 past a declared maximum of $max pages and the scene steps on", async (c) => {
    const scene = await sceneOf({ width: 3, height: 1 }, [
      {
        width: 3,
        height: 1,
        spec: {
          memories: [{ min: 1, max: c.max }],
          init: [...emit(0, growv(c.first)), ...emit(1, growv(c.second))],
          update: emit(2, i32c(7)),
        },
      },
    ]);
    scene.step();
    scene.step();
    const pixel = (x: number) => scene.frame.subarray(x * 3, x * 3 + 3).reduce((v, b) => v * 256 + b, 0);
    expect([pixel(0), pixel(1), pixel(2)]).toEqual([...c.results, 7]);
    expect(scene.tick).toBe(1);
  });
});

describe("the order of the four declarations (spec 286 AC-5)", () => {
  // Declaration number k traps unless the number at address 0 is `expects`, then stores `n * 5 + k`.
  const step = (expects: number, k: number): number[] => [
    ...ld32(0),
    ...i32c(expects),
    0x47, // i32.ne
    0x04,
    0x40, // if
    0x00, // unreachable
    0x0b, // end
    ...st32(0, [...ld32(0), ...i32c(5), 0x6c, ...i32c(k), 0x6a]),
  ];

  it("loads the strict witness, whose declarations return only in the table's order", async () => {
    const m = await loadModule(
      assemble({
        hz: 30,
        width: 12,
        height: 5,
        declare: {
          pn_abi_version: step(0, 1),
          pn_update_hz: step(1, 2),
          pn_width: step(7, 3),
          pn_height: step(38, 4),
        },
      }),
    );
    expect([m.abi, m.updateHz, m.width, m.height]).toEqual([1, 30, 12, 5]);
  });

  it("refuses the strict witness when its declarations are called in another order", async () => {
    // The module expects pn_abi_version, pn_width, pn_update_hz, pn_height; the engine calls pn_update_hz second.
    const err = await loadModule(
      assemble({
        declare: {
          pn_abi_version: step(0, 1),
          pn_width: step(1, 3),
          pn_update_hz: step(8, 2),
          pn_height: step(42, 4),
        },
      }),
    ).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(SimulatorError);
    expect((err as SimulatorError).rule).toBe("declarations");
    expect((err as SimulatorError).export).toBe("pn_update_hz");
  });
});
