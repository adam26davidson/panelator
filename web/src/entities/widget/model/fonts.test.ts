import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { fontsForAbi, HOST_FONTS, imageProperties } from "./fonts";

describe("the host fonts", () => {
  const abi = readFileSync(resolve(process.cwd(), "..", "docs/widget-abi.md"), "utf8");
  const section = abi.slice(abi.indexOf("## Fonts and text"));
  it("have the ids and cell heights of docs/widget-abi.md", () => {
    const f1 = /font \*\*1\*\* is\s+Spleen 5x8 \(cell height (\d+)\)/.exec(section);
    const f2 = /font \*\*2\*\* is Spleen 8x16 \(cell height (\d+)\)/.exec(section);
    const f3 = section.slice(section.indexOf("**Font 3"), section.indexOf("**Font 4"));
    const f4 = section.slice(section.indexOf("**Font 4"), section.indexOf("**What text costs"));
    expect(f3).toMatch(/\*\*Font 3, Unifont\*\* \*\(version 0\.2\)\*/);
    expect(f4).toMatch(/\*\*Font 4, Unscii-8\*\* \*\(version 0\.2\)\*/);
    const read = [
      [1, Number(f1?.[1])],
      [2, Number(f2?.[1])],
      [3, Number(/cell height (\d+)/.exec(f3)?.[1])],
      [4, Number(/cell height is (\d+)/.exec(f4)?.[1])],
    ];
    expect(HOST_FONTS.map((f) => [f.id, f.cell])).toEqual(read);
  });
  it("are offered by the manifest's abi", () => {
    expect(fontsForAbi("0.1").map((f) => f.id)).toEqual([1, 2]);
    expect(fontsForAbi("0.2").map((f) => f.id)).toEqual([1, 2, 3, 4]);
    expect(fontsForAbi("0.3").map((f) => f.id)).toEqual([1, 2, 3, 4]);
  });
});

describe("imageProperties", () => {
  it("takes x-picker at the top level and not below it", () => {
    const top = {
      config_schema: {
        type: "object",
        properties: {
          image: { type: "object", "x-picker": "image-asset" },
          font: { type: "integer", "x-picker": "font" },
          text: { type: "string" },
        },
      },
    };
    expect(imageProperties(top)).toEqual(["image"]);
    const below = {
      config_schema: {
        type: "object",
        properties: { group: { type: "object", properties: { image: { type: "object", "x-picker": "image-asset" } } } },
      },
    };
    expect(imageProperties(below)).toEqual([]);
    expect(imageProperties(undefined)).toEqual([]);
  });
});
