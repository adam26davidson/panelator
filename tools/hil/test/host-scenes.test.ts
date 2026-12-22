// Spec 375 AC-12: the load and every measurement placement are fixed, not a lighter approximation.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../../..");
const read = (path: string) => JSON.parse(readFileSync(resolve(root, path), "utf8"));
const spike = read("sdk/conformance/scenes/spike.json");

describe("the host font and animation measurement loads", () => {
  for (const name of ["host-still", "host-scroll"]) {
    it(`${name}: keeps spike and adds exactly the specified seven placements`, () => {
      const scene = read(`firmware/scenes/${name}.json`);
      expect(scene).toEqual({
        ...spike,
        abi: "0.2",
        ticks: [0],
        placements: [
          ...spike.placements,
          ...[1, 1, 2, 3, 4, 3].map((font, i) => ({
            module: "text-cost", x: 0, y: [0, 16, 32, 48, 0, 16][i], width: 128, height: 16,
            z: i + 3, opacity: 255, seed: i + 4,
            config: { font, text: i === 0 ? "" : i === 5 ? "Grüße, 東京 12:34" : "panelator 60 Hz" },
          })),
          { module: "conf-motion", x: 0, y: 0, width: 128, height: 64, z: 9, opacity: 128, seed: 10,
            config: { text: "Grüße, 東京 12:34", content: [512, 64], scroll: name === "host-still" ? [0, 0] : [-30, 7] } },
        ],
      });
    });
  }
  it("differs only in the scroll vector", () => {
    const still = read("firmware/scenes/host-still.json");
    const scroll = read("firmware/scenes/host-scroll.json");
    still.placements[9].config.scroll = [-30, 7];
    expect(scroll).toEqual(still);
  });
});
