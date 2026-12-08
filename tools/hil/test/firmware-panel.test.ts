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

describe("the panel configuration is read in one place (AC-2)", () => {
  it("names the panel's Kconfig symbols in panel_config.c only", () => {
    const using = filesMatching(/CONFIG_PANELATOR_(PANEL_|BOOT_BRIGHTNESS|CONTENT_HZ)/);
    expect(using).toEqual(["firmware/components/panel/panel_config.c"]);
  });
});

describe("the HUB75 library is behind one file (AC-4)", () => {
  it("is included by panel_hub75.cpp only", () => {
    expect(filesMatching(/#\s*include\s*[<"][^<>"]*(ESP32-HUB75|ESP32-VirtualMatrixPanel)/)).toEqual(["firmware/components/panel/panel_hub75.cpp"]);
  });

  it("is pinned by a full commit hash", () => {
    const manifest = read("firmware/components/panel/idf_component.yml");
    expect(manifest).toMatch(/ESP32-HUB75-MatrixPanel-DMA:\n\s+git: https:\/\/github\.com\/mrfaptastic\/\S+\n\s+version: [0-9a-f]{40}\b/);
    expect(read("firmware/dependencies.lock")).toContain(/version: ([0-9a-f]{40})/.exec(manifest)![1]);
  });
});

describe("tasks are created in one place (AC-8)", () => {
  it("calls xTaskCreate in the file of the creating function only", () => {
    expect(filesMatching(/xTaskCreate/)).toEqual(["firmware/main/tasks.c"]);
  });
});

describe("core 1 runs only rendering (spec 183 AC-2)", () => {
  // The entries of the task table: name, core and priority.
  const entries = [...read("firmware/main/tasks.h").matchAll(/\.name = "(\w+)", \.core = (\w+), \.priority = (\d+)/g)].map((m) => ({
    name: m[1]!, core: m[2]!, priority: Number(m[3]),
  }));

  it("puts exactly the render and present tasks there", () => {
    expect(entries.filter((e) => e.core === "RENDER_CORE").map((e) => e.name).sort()).toEqual(["present", "render"]);
    expect(entries.every((e) => e.core === "RENDER_CORE" || e.core === "NET_CORE")).toBe(true);
  });

  it("runs present above render", () => {
    const priority = (name: string) => entries.find((e) => e.name === name)!.priority;
    expect(priority("present")).toBeGreaterThan(priority("render"));
  });

  it("flips the buffers in the present task's function only", () => {
    const source = read("firmware/components/panel/panel_hub75.cpp");
    expect(source.match(/->flipDMABuffer\(\)/g)).toHaveLength(1);
    expect(source.slice(source.indexOf("void panel_present_task("))).toMatch(/->flipDMABuffer\(\)/);
    expect(filesMatching(/(->|\.)flipDMABuffer\(/)).toEqual(["firmware/components/panel/panel_hub75.cpp"]);
  });
});
