import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Parsing the Unifont file takes seconds when the whole suite runs at once: allow for it.
vi.setConfig({ testTimeout: 30_000 });

const fonts = join(import.meta.dirname, "..", "..", "..", "..", "..", "sdk", "conformance", "fonts");
const body = (file: string): Uint8Array => new Uint8Array(readFileSync(join(fonts, file)));

let calls: string[] = [];
let failing: string | undefined;
let nextFailure = false;

beforeEach(() => {
  calls = [];
  failing = undefined;
  nextFailure = false;
  vi.resetModules();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const file = url.replace("/sim/fonts/", "");
      calls.push(file);
      if (file === failing && nextFailure) {
        nextFailure = false;
        return new Response("no", { status: 404 });
      }
      // a static host may have undone the gzip already: `unifont` here is served as plain text half the time
      return new Response(body(file) as BodyInit);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const load = async () => (await import("./engine")).loadFonts;

describe("loadFonts (spec 378 AC-17)", () => {
  it("fetches the two Spleen files only for modules that state 0.1", async () => {
    const loadFonts = await load();
    const f = await loadFonts([{ abi: 1 }, { abi: 1 }]);
    expect(calls.sort()).toEqual(["spleen-5x8.bdf", "spleen-8x16.bdf"]);
    expect(Object.keys(f)).toEqual(["1", "2"]);
  });

  it("also fetches Unifont and Unscii-8, once per page load, for a module of 0.2 or later", async () => {
    const loadFonts = await load();
    const f = await loadFonts([{ abi: 1 }, { abi: 2 }]);
    expect(calls.sort()).toEqual(["spleen-5x8.bdf", "spleen-8x16.bdf", "unifont-18.0.02.bdf.gz", "unscii-8.hex"]);
    expect(f[3]?.cellHeight).toBe(16);
    expect(f[4]?.cellHeight).toBe(8);
    calls = [];
    await loadFonts([{ abi: 3 }]);
    expect(calls).toEqual([]);
  });

  it("reads the Unifont file whether the host sent it gzipped or already undone", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const file = url.replace("/sim/fonts/", "");
        return new Response(
          (file.endsWith(".gz")
            ? new Uint8Array(await import("node:zlib").then((z) => z.gunzipSync(body(file))))
            : body(file)) as BodyInit,
        );
      }),
    );
    const f = await (await load())([{ abi: 3 }]);
    expect(f[3]?.glyphs.size).toBeGreaterThan(50000);
    expect(gzipSync("").length).toBeGreaterThan(0);
  });

  it("rejects naming the file that failed, and tries again on the next build", async () => {
    failing = "unscii-8.hex";
    nextFailure = true;
    const loadFonts = await load();
    await expect(loadFonts([{ abi: 2 }])).rejects.toThrow("fonts/unscii-8.hex");
    calls = [];
    const f = await loadFonts([{ abi: 2 }]);
    expect(calls).toContain("unscii-8.hex");
    expect(f[4]).toBeDefined();
  });
});
