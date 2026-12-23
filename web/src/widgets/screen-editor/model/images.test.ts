import { describe, expect, it } from "vitest";
import type { AssetList, Placement, ScreenConfig, WidgetManifest } from "@/shared/api";
import { imageKeysOf, previewImages } from "./images";

const A = "0b6f2c4e-8d1a-4f3b-9c7e-5a2d1e0f9b31";
const REF = { namespace: "panelator", name: "image", version: "0.1.0" };
const MANIFEST = {
  ...REF,
  abi: "0.3",
  config_schema: {
    type: "object",
    properties: {
      image: { type: "object", "x-picker": "image-asset" },
      nested: { type: "object", properties: { image: { type: "object", "x-picker": "image-asset" } } },
    },
  },
} as unknown as WidgetManifest;
const LIST: AssetList = {
  assets: [
    {
      id: A,
      name: "sunrise",
      width: 64,
      height: 32,
      frames: 1,
      delays_ms: [],
      applied: false,
      created_at: "2026-12-12T09:00:00Z",
    },
  ],
  budget: { used_bytes: 0, board_bytes: 3500000, asset_bytes: 3000000 },
};
const place = (id: string, w: number, h: number, config: Record<string, unknown>): Placement => ({
  id,
  widget: REF,
  x: 0,
  y: 0,
  width: w,
  height: h,
  z: 0,
  config,
});
const screen = (placements: Placement[]): ScreenConfig => ({ panel: { width: 128, height: 64 }, placements });

describe("previewImages (spec 379 AC-14)", () => {
  it("takes the image keys from the catalogue's manifest, top level only", () => {
    expect(imageKeysOf([MANIFEST])({ widget: REF })).toEqual(["image"]);
    expect(imageKeysOf([])({ widget: REF })).toEqual([]);
  });
  it("resolves two placements of one image at one size to one asset, and names it per placement", () => {
    const r = previewImages(
      screen([
        place("a", 64, 32, { image: { asset: A } }),
        place("b", 64, 32, { image: { asset: A, fit: "contain" } }),
      ]),
      [MANIFEST],
      LIST,
    );
    expect(r.wanted).toHaveLength(1);
    expect(r.names.get("a")).toEqual([`${A}-64x32-contain`]);
    expect(r.config.placements[0]?.config.image).toMatchObject({ name: `${A}-64x32-contain`, frames: 1 });
  });
  it("gives another asset for another size and leaves a missing image's key out", () => {
    const r = previewImages(
      screen([
        place("a", 64, 32, { image: { asset: A } }),
        place("b", 32, 32, { image: { asset: A } }),
        place("c", 8, 8, {}),
      ]),
      [MANIFEST],
      LIST,
    );
    expect(r.wanted.map((w) => w.name)).toEqual([`${A}-64x32-contain`, `${A}-32x32-contain`]);
    expect("image" in (r.config.placements[2]?.config ?? {})).toBe(false);
    expect(r.names.has("c")).toBe(false);
  });
  it("fetches nothing without the list", () => {
    expect(previewImages(screen([place("a", 64, 32, { image: { asset: A } })]), [MANIFEST], undefined).wanted).toEqual(
      [],
    );
  });
});
