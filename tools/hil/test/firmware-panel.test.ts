// Static checks on the firmware's sources (spec 123 AC-1, AC-2, AC-4, AC-8).
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** Every C and C++ source and header under firmware/main/ and firmware/components/, relative to the root. */
function sources(): string[] {
  return ["firmware/main", "firmware/components"].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && /\.(c|h|cpp|hpp)$/.test(e.name))
      .map((e) => relative(ROOT, join(e.parentPath, e.name))),
  );
}
const filesMatching = (pattern: RegExp) => sources().filter((f) => pattern.test(read(f))).sort();

const SIGNALS = ["R1", "G1", "B1", "R2", "G2", "B2", "A", "B", "C", "D", "E", "CLK", "LAT", "OE"];

describe("the board definition (AC-1)", () => {
  it("holds the fourteen GPIOs of hardware/README.md's pin mapping table", () => {
    const readme = read("hardware/README.md");
    const section = readme.slice(readme.indexOf("## Pin mapping"));
    const table = new Map([...section.matchAll(/^\| (\w+) \| \d+ \| GPIO(\d+) \|/gm)].map((m) => [m[1]!, Number(m[2])]));
    const header = read("firmware/components/board/boards/devkit_carrier_a1.h");
    const defined = new Map([...header.matchAll(/^#define BOARD_HUB75_(\w+)_GPIO (\d+)\b/gm)].map((m) => [m[1]!, Number(m[2])]));
    expect([...table.keys()].sort()).toEqual([...SIGNALS].sort());
    expect([...defined.keys()].sort()).toEqual([...SIGNALS].sort());
    for (const signal of SIGNALS) expect([signal, defined.get(signal)]).toEqual([signal, table.get(signal)]);
    expect(header).toContain('#define BOARD_NAME "devkit_carrier_a1"');
  });

  it("is the only place that names a GPIO", () => {
    const outside = filesMatching(/GPIO_NUM_\d|#\s*define\s+BOARD_HUB75_/).filter((f) => !f.startsWith("firmware/components/board/"));
    expect(outside).toEqual([]);
  });
});
