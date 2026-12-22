// Static checks of the widget runtime (spec 128 AC-1, AC-3, AC-5).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");

function files(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = join(dir, name);
    return statSync(join(root, path)).isDirectory() ? files(path) : [path];
  });
}

describe("WAMR is pinned once (AC-1)", () => {
  const commit = read("firmware/wamr-commit.txt").trim();

  it("names a full commit hash", () => {
    expect(commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("is the commit of the component manifest and the lock", () => {
    const manifest = read("firmware/components/wasm/idf_component.yml");
    expect(/wasm-micro-runtime:\s+git: \S+\s+version: ([0-9a-f]+)/.exec(manifest)?.[1]).toBe(commit);
    const lock = read("firmware/dependencies.lock");
    expect(/\n {2}wasm-micro-runtime:[\s\S]*?\n {4}version: ([0-9a-f]+)/.exec(lock)?.[1]).toBe(commit);
  });

  it.each(["firmware/test/host/CMakeLists.txt", "firmware/scripts/build-wamrc.sh"])("is read from the file by %s", (path) => {
    const text = read(path);
    expect(text).toContain("wamr-commit.txt");
    // No second pin: no other 40-digit hash in the file.
    expect(text.match(/\b[0-9a-f]{40}\b/g)).toBeNull();
  });
});

describe("the widget host is the only code that touches WAMR (AC-3)", () => {
  it("no other file of main/ or components/ includes a WAMR header", () => {
    const wamrHeader = /#\s*include\s*[<"](wasm_export|wasm_c_api|lib_export|wasm_runtime\w*|wasm|aot\w*|bh_\w+)\.h[>"]/;
    const offenders = [...files("firmware/main"), ...files("firmware/components")]
      .filter((f) => /\.(c|h|cpp|hpp)$/.test(f) && !f.startsWith("firmware/components/wasm/"))
      .filter((f) => wamrHeader.test(read(f)));
    expect(offenders).toEqual([]);
  });
});

describe("the registered imports are the document's (AC-5)", () => {
  const valtype: Record<string, string> = { i32: "i", i64: "I" };

  it("has the same names and signatures", () => {
    const table = read("docs/widget-abi.md").split("## Imports")[1]!.split("\n## ")[0]!;
    // The board implements 0.2: all rows whose Since is at most that (spec 375 AC-1).
    const documented = [...table.matchAll(/^\| `panelator` \| `(\w+)` \|([^|]*)\|([^|]*)\|[^|]*\| 0\.[12] \|$/gm)].map(([, name, params, result]) => {
      const types = (cell: string) => [...cell.matchAll(/\bi(?:32|64)\b/g)].map((m) => valtype[m[0]]).join("");
      return `${name} (${types(params!)})${types(result!)}`;
    });
    const registered = [...read("firmware/components/wasm/wh_imports.c").matchAll(/\bIMPORT\((\w+), "([^"]*)"\)/g)].map(
      ([, name, signature]) => `${name} ${signature}`,
    );
    expect(documented).toHaveLength(19);
    expect(registered).toEqual(documented);
  });
});

describe("the image's memory layout (AC-2, AC-11)", () => {
  it("selects the image's own partition table: nvs, phy_init, a 5 MB app and 4 MB of LittleFS last (spec 224 AC-1)", () => {
    const settings = ["firmware/sdkconfig.defaults", "firmware/sdkconfig.defaults.aot"].flatMap((file) =>
      read(file)
        .split("\n")
        .filter((line) => line.startsWith("CONFIG_PARTITION_TABLE")),
    );
    expect(settings).toEqual(["CONFIG_PARTITION_TABLE_CUSTOM=y", 'CONFIG_PARTITION_TABLE_CUSTOM_FILENAME="partitions.csv"', 'CONFIG_PARTITION_TABLE_FILENAME="partitions.csv"']);
    const rows = read("firmware/partitions.csv")
      .split("\n")
      .filter((l) => l !== "" && !l.startsWith("#"))
      .map((l) => l.split(",").map((f) => f.trim()));
    expect(rows.map((r) => r.slice(0, 5))).toEqual([
      ["nvs", "data", "nvs", "0x9000", "0x6000"],
      ["phy_init", "data", "phy", "0xf000", "0x1000"],
      ["factory", "app", "factory", "0x10000", "5M"],
      ["storage", "data", "littlefs", "0xC00000", "4M"],
    ]);
    expect(0xc00000 + 4 * 1024 * 1024).toBe(16 * 1024 * 1024);
    expect(read("firmware/components/storage/idf_component.yml")).toContain("joltwallet/littlefs");
  });

  it("keeps constants in flash and instructions in PSRAM in both modes (spec 375 AC-4)", () => {
    const common = read("firmware/sdkconfig.defaults");
    expect(common).toMatch(/^CONFIG_SPIRAM_RODATA=n$/m);
    expect(common).toMatch(/^CONFIG_SPIRAM_FETCH_INSTRUCTIONS=y$/m);
    expect(common).toMatch(/^CONFIG_SPIRAM_SPEED_80M=y$/m);
    expect(common).toMatch(/^CONFIG_ESP32S3_DATA_CACHE_LINE_64B=y$/m);
    for (const later of [read("firmware/sdkconfig.defaults.aot")]) {
      expect(later).not.toMatch(/^CONFIG_SPIRAM_(RODATA|FETCH_INSTRUCTIONS)=/m);
    }
  });

  it.each(["os_mmap", "os_munmap", "os_get_dbus_mirror", "os_dcache_flush"])("replaces WAMR's %s for AOT code", (name) => {
    expect(read("firmware/main/CMakeLists.txt")).toMatch(new RegExp(`foreach\\(f [^)]*\\b${name}\\b`));
    expect(read("firmware/main/wasm/pn_aot_memory.c")).toContain(`__wrap_${name}(`);
  });

  it("builds WAMR without strict aliasing, which its Xtensa relocator breaks", () => {
    expect(read("firmware/CMakeLists.txt")).toMatch(/target_compile_options\(\$\{wamr_lib\} PRIVATE -fno-strict-aliasing\)/);
  });
});
