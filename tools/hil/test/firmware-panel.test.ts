// Static checks on the firmware's sources (spec 123 AC-1, AC-2, AC-4, AC-8; spec 312 AC-2, AC-4).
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

describe("the panel line's refresh rate is the real sweep's (spec 312 AC-2)", () => {
  const source = read("firmware/components/panel/panel_hub75.cpp");

  it("does not use the library's figure from the requested clock", () => {
    expect(source).not.toContain("calculated_refresh_rate");
    expect(source).toMatch(/\bpc_panel_refresh_hz\(/);
  });
});

describe("the panel's clock choice and minimum refresh (spec 312 AC-4)", () => {
  const kconfig = read("firmware/components/panel/Kconfig");
  /** The lines of the entry that starts at the line `head`, up to the next entry. */
  const entry = (head: string) => {
    const start = kconfig.indexOf(`    ${head}\n`);
    expect(start).toBeGreaterThanOrEqual(0);
    const rest = kconfig.slice(start + head.length + 5);
    const end = rest.search(/^ {4}(config|choice) /m);
    return rest.slice(0, end < 0 ? rest.length : end);
  };

  it("offers no 8 MHz clock", () => {
    expect(kconfig).not.toMatch(/PANELATOR_PANEL_CLOCK_8M|8000000/);
  });

  it("defaults to the 10 MHz choice and its value", () => {
    const start = kconfig.indexOf("choice PANELATOR_PANEL_CLOCK\n");
    const choice = kconfig.slice(start, kconfig.indexOf("endchoice", start));
    expect(choice).toMatch(/^\s+default PANELATOR_PANEL_CLOCK_10M$/m);
    expect(entry("config PANELATOR_PANEL_CLOCK_HZ")).toMatch(/^\s+default 10000000 if PANELATOR_PANEL_CLOCK_10M$/m);
  });

  it("asks for a minimum refresh of 75 Hz", () => {
    expect(entry("config PANELATOR_PANEL_MIN_REFRESH_HZ").match(/^\s+default .*$/gm)?.map((l) => l.trim())).toEqual(["default 75"]);
  });
});

describe("internal RAM with WiFi up (spec 444 AC-1, AC-5)", () => {
  const header = () => read("firmware/main/tasks.h");
  it("puts the stacks of status, dns and dump in PSRAM and no other, with the field in every image", () => {
    const text = header();
    const entries = [...text.matchAll(/\[TASK_(\w+)\] = \{[^\n]*\}/g)];
    expect(entries.map((e) => e[1])).toEqual(["STATUS", "RENDER", "PRESENT", "RELAY", "DNS", "BUTTON", "DUMP"]);
    expect(entries.filter((e) => e[0].includes(".psram_stack = true")).map((e) => e[1])).toEqual(["STATUS", "DNS", "DUMP"]);
    const decl = text.indexOf("bool psram_stack;");
    expect(decl).toBeGreaterThan(0);
    const before = text.slice(0, decl);
    const opens = (before.match(/^#if\b/gm) ?? []).length;
    const closes = (before.match(/^#endif\b/gm) ?? []).length;
    expect(opens - closes).toBe(0);
  });
  it("ends a task with a PSRAM stack by task_delete, called by the task that ran the portal", () => {
    expect(header()).toMatch(/void task_delete\(const task_spec_t\* spec, TaskHandle_t handle\);/);
    expect(read("firmware/main/tasks.c")).toContain("vTaskDeleteWithCaps(");
    expect(filesMatching(/vTaskDeleteWithCaps\(/)).toEqual(["firmware/main/tasks.c"]);
    const portal = read("firmware/main/provisioning/portal.c");
    expect(portal).not.toContain("vTaskDelete");
    expect(portal).toContain("task_delete(&k_tasks[TASK_DNS],");
    expect(portal).not.toMatch(/task_create\(&k_tasks\[TASK_DNS\], dns_task, NULL, NULL\)/);
  });
  it("gives the status line its own bound and leaves PC_LINE_MAX alone", () => {
    const core = read("firmware/components/panelator_core/include/panelator_core.h");
    expect(core).toMatch(/^#define PC_LINE_MAX 912U$/m);
    expect(core).toMatch(/^#define PC_STATUS_LINE_MAX 960U$/m);
    expect(read("firmware/main/main.c")).toMatch(/static void status_task[\s\S]*?char line\[PC_STATUS_LINE_MAX\];/);
  });
});
