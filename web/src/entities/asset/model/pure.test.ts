import { describe, expect, it } from "vitest";
import type { Asset, AssetList } from "@/shared/api";
import {
  assetFacts,
  draftTotals,
  framesBytes,
  framesName,
  maxFrames,
  resolveImages,
  sizeText,
  thumbSize,
  uploadName,
} from "./pure";

const A = "0b6f2c4e-8d1a-4f3b-9c7e-5a2d1e0f9b31";
const B = "5d0e9a1c-3b7f-4a62-8e4d-7c1f2b3a4d55";
const asset = (id: string, frames = 1, delays: number[] = []): Asset => ({
  id,
  name: id.slice(0, 4),
  width: 160,
  height: 80,
  frames,
  delays_ms: delays,
  applied: false,
  created_at: "2026-12-12T09:00:00Z",
});
const list: AssetList = {
  assets: [asset(A, 100, [100]), asset(B)],
  budget: { used_bytes: 0, board_bytes: 3500000, asset_bytes: 3000000 },
};
const widget = { namespace: "panelator", name: "image", version: "0.1.0" };
const keys = () => ["image"];
const place = (id: string, w: number, h: number, config: Record<string, unknown>) => ({
  id,
  width: w,
  height: h,
  config,
  widget,
});

describe("text and sizes", () => {
  it("writes sizes in MB with one decimal and kB below 0.1 MB", () => {
    expect(sizeText(3000000)).toBe("3 MB");
    expect(sizeText(3500000)).toBe("3.5 MB");
    expect(sizeText(1400000)).toBe("1.4 MB");
    expect(sizeText(2100000)).toBe("2.1 MB");
    expect(sizeText(6144)).toBe("6 kB");
    expect(sizeText(0)).toBe("0 kB");
  });
  it("names an upload from the file's name", () => {
    expect(uploadName("holiday.lights.gif")).toBe("holiday.lights");
    expect(uploadName("a\u0007b.png")).toBe("ab");
    expect(uploadName(`${"x".repeat(80)}.png`)).toHaveLength(64);
    expect(uploadName(".png")).toBe(".png".slice(0));
    expect(uploadName("\u0001.png")).toBe("image");
  });
  it("sizes a thumbnail", () => {
    expect(thumbSize(1024, 768)).toEqual({ w: 96, h: 72 });
    expect(thumbSize(64, 32)).toEqual({ w: 64, h: 32 });
    expect(thumbSize(4000, 2)).toEqual({ w: 96, h: 1 });
  });
  it("tells a still from a gif's frames and length", () => {
    expect(assetFacts(asset(B))).toBe("160 × 80 px · Still");
    expect(assetFacts(asset(A, 100, [100]))).toBe("160 × 80 px · 100 frames, 10.0 s");
    expect(assetFacts(asset(A, 3, [100, 200]))).toBe("160 × 80 px · 3 frames, 0.4 s");
  });
  it("names frames and counts bytes", () => {
    expect(framesName(A, 64, 32, undefined)).toBe(`${A}-64x32-contain`);
    expect(framesBytes(64, 32, 2)).toBe(12288);
    expect(maxFrames(3000000, 128, 64)).toBe(122);
  });
});

describe("resolveImages (AC-14)", () => {
  it("gives one asset for two placements of one image at one size and fit", () => {
    const r = resolveImages(
      [place("a", 64, 32, { image: { asset: B } }), place("b", 64, 32, { image: { asset: B, fit: "contain" } })],
      keys,
      list,
    );
    expect(r.wanted).toHaveLength(1);
    expect(r.wanted[0]?.name).toBe(`${B}-64x32-contain`);
    expect(r.configs[0]?.image).toEqual({
      name: `${B}-64x32-contain`,
      width: 64,
      height: 32,
      frames: 1,
      delays_ms: [],
    });
  });
  it("gives another name for another size or fit", () => {
    const r = resolveImages(
      [
        place("a", 64, 32, { image: { asset: B } }),
        place("b", 32, 32, { image: { asset: B } }),
        place("c", 64, 32, { image: { asset: B, fit: "cover" } }),
      ],
      keys,
      list,
    );
    expect(r.wanted.map((w) => w.name)).toEqual([`${B}-64x32-contain`, `${B}-32x32-contain`, `${B}-64x32-cover`]);
  });
  it("leaves the key out and fetches nothing in the four cases", () => {
    const r = resolveImages(
      [
        place("none", 64, 32, {}),
        place("bad", 64, 32, { image: "x" }),
        place("gone", 64, 32, { image: { asset: "11111111-1111-1111-1111-111111111111" } }),
        place("big", 160, 80, { image: { asset: A } }),
      ],
      keys,
      list,
    );
    expect(r.wanted).toEqual([]);
    expect(r.configs.every((c) => !("image" in c))).toBe(true);
    expect(r.leftOut.map((l) => l.reason)).toEqual([
      "no value",
      "not an image value",
      "not in the list",
      "over the cap",
    ]);
  });
  it("leaves a placement without image keys alone", () => {
    const cfg = { a: 1 };
    expect(resolveImages([place("a", 1, 1, cfg)], () => [], list).configs[0]).toBe(cfg);
  });
});

describe("draftTotals", () => {
  it("sums distinct frames", () => {
    const t = draftTotals(
      [
        place("a", 64, 32, { image: { asset: B } }),
        place("b", 64, 32, { image: { asset: B } }),
        place("c", 64, 32, { image: { asset: A } }),
      ],
      keys,
      list,
    );
    expect(t).toEqual({ bytes: 6144 + 6144 * 100, names: 2 });
  });
});
