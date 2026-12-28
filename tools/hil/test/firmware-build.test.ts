// firmware/scripts/build.sh configures from the current defaults on every build (spec 326). The real script runs in a
// temporary checkout; Docker, cargo, the widget build, wamrc and the AOT compiler are stubs. The stubbed `docker`
// records what the container would see. CMake's side of the per-mode selection is checked statically.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  symlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../../", import.meta.url));

const GENERATED = ["firmware/sdkconfig", "firmware/build/sdkconfig", "firmware/build/sdkconfig.aot"];
const RUN = "firmware/build/sdkconfig.run";
const DEFAULTS = "firmware/sdkconfig.defaults";
const DEFAULTS_AOT = "firmware/sdkconfig.defaults.aot";
const CACHED = [
  "firmware/build/CMakeCache.txt",
  "firmware/build/esp-idf/object.o",
  "firmware/managed_components/component/source.c",
  "target/widgets/unrelated.wasm",
  "wamrc-cache/unrelated",
];
const DECLARATION_MODULES = [
  "decl-abi-random-u32", "decl-abi-draw-pixel", "decl-hz-random-u32", "decl-hz-draw-pixel",
  "decl-width-random-u32", "decl-width-draw-pixel", "decl-height-random-u32", "decl-height-draw-pixel", "decl-healthy",
];
const MODES = ["interp", "aot"] as const;
type Mode = (typeof MODES)[number];

const ALL_OVERRIDES: Record<string, string> = {
  PANELATOR_LIVE_SCENE: "spike-scroll",
  PANELATOR_WIDGET_BUDGET_US: "2500",
  PANELATOR_RELAY_UP_RATE: "7",
  PANELATOR_DEFAULT_BACKEND_URL: "https://example.test:8443/base",
  PANELATOR_FRAME_DUMP: "1",
  PANELATOR_PORTAL_DIAG: "1",
};
const ALL_ENCODED = [
  'CONFIG_PANELATOR_LIVE_SCENE="spike-scroll"',
  "CONFIG_PANELATOR_WIDGET_BUDGET_US=2500",
  "CONFIG_PANELATOR_RELAY_UP_RATE=7",
  'CONFIG_PANELATOR_DEFAULT_BACKEND_URL="https://example.test:8443/base"',
  "CONFIG_PANELATOR_FRAME_DUMP=y",
  "CONFIG_PANELATOR_PORTAL_DIAG=y",
  "",
].join("\n");

interface Boundary {
  args: string[];
  generated: string[];
  defaults: string;
  defaultsAot: string;
  run: string | null;
  extraCa: string | null;
}

let checkout: string;
/** The checked-in defaults as they were before the latest run of the script. */
let inputs: Pick<Boundary, "defaults" | "defaultsAot">;

const at = (path: string) => join(checkout, path);

/** The caller's environment without its build settings and without anything that redirects git. */
const inheritedEnv = () =>
  Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(PANELATOR|GIT)_/.test(name)));

function git(cwd: string, ...args: string[]): string {
  const identity = ["-c", "user.name=test", "-c", "user.email=test@example.test", "-c", "commit.gpgsign=false"];
  const result = spawnSync("git", [...identity, ...args], { cwd, encoding: "utf8", env: inheritedEnv() });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

function put(path: string, content: string): void {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), content);
}

function stub(path: string, body: string): void {
  put(path, `#!/usr/bin/env bash\nset -euo pipefail\n${body}\n`);
  chmodSync(at(path), 0o755);
}

beforeEach(() => {
  // One level down, so that a test can make the directory around the checkout a repository.
  checkout = join(mkdtempSync(join(tmpdir(), "panelator-fw-build-")), "checkout with spaces");
  for (const path of ["firmware/scripts/build.sh", "firmware/scripts/stop-build.sh", "firmware/idf-image.txt", "firmware/wamr-commit.txt"]) {
    mkdirSync(dirname(at(path)), { recursive: true });
    copyFileSync(join(repo, path), at(path));
  }
  chmodSync(at("firmware/scripts/build.sh"), 0o755);
  put(DEFAULTS, "CONFIG_KEPT=y\nCONFIG_CHANGED=1\nCONFIG_REMOVED=y\n");
  put(DEFAULTS_AOT, "CONFIG_AOT_CHANGED=1\nCONFIG_AOT_REMOVED=y\n");

  const log = `echo "$(basename "$0") $*" >>"${checkout}/host.log"`;
  stub(
    "sdk/rust/build-widgets.sh",
    `${log}\nmkdir -p "${checkout}/target/widgets"
for w in spike-clock spike-scroll spike-image clock image; do : >"${checkout}/target/widgets/$w.wasm"; done`,
  );
  stub("bin/cargo", `${log}\nmkdir -p "\${@: -1}"\nfor m in overrun ${DECLARATION_MODULES.join(" ")} decl-width-config-read; do : >"\${@: -1}/$m.wasm"; done`);
  stub("firmware/scripts/build-wamrc.sh", log);
  stub("firmware/scripts/wasm/compile-aot.sh", log);

  put(
    "bin/docker",
    `#!${process.execPath}
const fs = require("node:fs");
const root = ${JSON.stringify(checkout)};
const read = (p) => (fs.existsSync(root + "/" + p) ? fs.readFileSync(root + "/" + p, "utf8") : null);
const args = process.argv.slice(2);
fs.appendFileSync(root + "/docker.log", JSON.stringify(args) + "\\n");
const inventoryPath = root + "/inventory.json";
const inventory = fs.existsSync(inventoryPath) ? JSON.parse(fs.readFileSync(inventoryPath, "utf8")) : {};
if (args[0] === "inspect") {
  if (process.env.FAKE_INSPECT_STATUS) process.exit(1);
  if (process.env.FAKE_INSPECT_RESPONSE !== undefined) {
    process.stdout.write(process.env.FAKE_INSPECT_RESPONSE);
    process.exit(0);
  }
  const entry = inventory[args[3]];
  if (!entry) process.exit(1);
  if (process.env.FAKE_DISAPPEAR) {
    delete inventory[args[3]];
    fs.writeFileSync(inventoryPath, JSON.stringify(inventory));
  }
  process.stdout.write(JSON.stringify([entry]));
  process.exit(0);
}
if (args[0] === "stop") {
  if (process.env.FAKE_STOP_STATUS || !inventory[args[3]]) process.exit(1);
  delete inventory[args[3]];
  fs.writeFileSync(inventoryPath, JSON.stringify(inventory));
  process.exit(0);
}
if (args[0] !== "run") throw new Error("unexpected Docker operation");
if (args.includes("--cidfile")) {
  const cid = args[args.indexOf("--cidfile") + 1];
  const id = (Object.keys(inventory).length + 1).toString(16).padStart(64, "a");
  fs.writeFileSync(cid, id + "\\n", { flag: "wx" });
  const labels = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--label") {
      const split = args[++i].indexOf("=");
      labels[args[i].slice(0, split)] = args[i].slice(split + 1);
    }
  }
  inventory[id] = { Id: id, Config: { Labels: labels } };
  fs.writeFileSync(inventoryPath, JSON.stringify(inventory));
}
fs.writeFileSync(root + "/boundary.json", JSON.stringify({
  args: process.argv.slice(2),
  generated: ${JSON.stringify(GENERATED)}.filter((p) => fs.existsSync(root + "/" + p)),
  defaults: read(${JSON.stringify(DEFAULTS)}),
  defaultsAot: read(${JSON.stringify(DEFAULTS_AOT)}),
  run: read(${JSON.stringify(RUN)}),
  extraCa: read("firmware/build/extra-ca.pem"),
}));
process.exit(Number(process.env.FAKE_RUN_STATUS || 0));
`,
  );
  chmodSync(at("bin/docker"), 0o755);
});

afterEach(() => rmSync(dirname(checkout), { recursive: true, force: true }));

function run(mode: Mode, overrides: Record<string, string> = {}, scriptRoot = checkout) {
  for (const path of ["boundary.json", "host.log"]) rmSync(at(path), { force: true });
  inputs = { defaults: readFileSync(at(DEFAULTS), "utf8"), defaultsAot: readFileSync(at(DEFAULTS_AOT), "utf8") };
  // Nothing of the caller's build settings reaches the script, which is run from outside the checkout.
  return spawnSync("bash", [join(scriptRoot, "firmware/scripts/build.sh")], {
    cwd: tmpdir(),
    encoding: "utf8",
    env: {
      ...inheritedEnv(),
      PATH: `${at("bin")}:${process.env.PATH}`,
      PANELATOR_WAMRC_DIR: at("wamrc-cache"),
      PANELATOR_WASM_MODE: mode,
      ...overrides,
    },
  });
}

/** Seeds every generated sdkconfig with a stale value, builds, and returns what Docker saw. */
function build(mode: Mode, overrides: Record<string, string> = {}): Boundary {
  for (const path of GENERATED) put(path, "CONFIG_STALE_SENTINEL=y\n");
  const result = run(mode, overrides);
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(readFileSync(at("boundary.json"), "utf8")) as Boundary;
}

function expectFresh(seen: Boundary, mode: Mode, wanted: string | null): void {
  expect(seen.generated).toEqual([]);
  expect(seen.defaults).toBe(inputs.defaults);
  expect(seen.defaultsAot).toBe(inputs.defaultsAot);
  expect(seen.run).toBe(wanted);
  expect(seen.args).toContain(`PANELATOR_WASM_MODE=${mode}`);
  expect(seen.args.slice(-3)).toEqual(["idf.py", "reconfigure", "build"]);
}

describe("bounded declaration-check embedding (spec 579)", () => {
  for (const mode of MODES) {
    it(`${mode}: copies only the eight rejection modules and healthy control, AOT compiling them with the ordinary modules`, () => {
      build(mode);
      const modules = ["clock", "image", "overrun", "spike-clock", "spike-image", "spike-scroll", ...DECLARATION_MODULES].sort();
      expect(readdirSync(at("target/firmware/modules")).sort()).toEqual(modules.map((m) => `${m}.wasm`));
      const cmake = readFileSync(join(repo, "firmware/main/CMakeLists.txt"), "utf8");
      for (const name of DECLARATION_MODULES) expect(cmake).toContain(name);
      expect(cmake).not.toContain("decl-width-config-read");
      const host = readFileSync(at("host.log"), "utf8");
      if (mode === "aot") {
        const line = host.split("\n").find((l) => l.startsWith("compile-aot.sh "))!;
        for (const name of modules) expect(line).toContain(`/modules/${name}.wasm`);
        expect(line).not.toContain("decl-width-config-read");
      } else expect(host).not.toContain("compile-aot.sh");
    });
  }
});

describe("every configure starts without generated configuration (spec 326)", () => {
  for (const mode of MODES) {
    it(`${mode}: removes all three generated files with no overrides, as the defaults change (AC-1, AC-2)`, () => {
      expectFresh(build(mode), mode, null);
      expectFresh(build(mode), mode, null);
      put(DEFAULTS, "CONFIG_KEPT=y\nCONFIG_CHANGED=2\nCONFIG_ADDED=y\n");
      expectFresh(build(mode), mode, null);
      put(DEFAULTS_AOT, "CONFIG_AOT_CHANGED=2\n");
      expectFresh(build(mode), mode, null);
    });

    it(`${mode}: keeps only this run's overrides (AC-1, AC-3)`, () => {
      expectFresh(build(mode, ALL_OVERRIDES), mode, ALL_ENCODED);
      expectFresh(build(mode, ALL_OVERRIDES), mode, ALL_ENCODED);
      expectFresh(
        build(mode, { PANELATOR_WIDGET_BUDGET_US: "100", PANELATOR_RELAY_UP_RATE: "0" }),
        mode,
        "CONFIG_PANELATOR_WIDGET_BUDGET_US=100\nCONFIG_PANELATOR_RELAY_UP_RATE=0\n",
      );
      const disabled = Object.fromEntries(Object.keys(ALL_OVERRIDES).map((name) => [name, ""]));
      expectFresh(build(mode, { ...disabled, PANELATOR_FRAME_DUMP: "0", PANELATOR_PORTAL_DIAG: "0" }), mode, null);
      expect(existsSync(at(RUN))).toBe(false);
      expectFresh(build(mode, ALL_OVERRIDES), mode, ALL_ENCODED);
      expectFresh(build(mode), mode, null);
      expect(existsSync(at(RUN))).toBe(false);
    });

    it(`${mode}: builds a fresh checkout`, () => {
      const result = run(mode);
      expect(result.status, result.stderr).toBe(0);
      expectFresh(JSON.parse(readFileSync(at("boundary.json"), "utf8")) as Boundary, mode, null);
    });

    it(`${mode}: keeps the host preparation, the container invocation and the caches (AC-3)`, () => {
      for (const path of CACHED) put(path, "cached");
      const commit = "0123456789abcdef0123456789abcdef01234567";
      const { args } = build(mode, { PANELATOR_COMMIT: commit });
      for (const path of CACHED) expect(readFileSync(at(path), "utf8"), path).toBe("cached");

      const image = readFileSync(at("firmware/idf-image.txt"), "utf8").trim();
      expect(args.slice(0, 4)).toEqual(["run", "--rm", "--user", `${process.getuid!()}:${process.getgid!()}`]);
      expect(args.filter((arg) => arg === "--label")).toHaveLength(2);
      expect(args).toContain("panelator.firmware-build=1");
      expect(args).toContain(`panelator.worktree=${checkout}`);
      expect(args).toContain(`PANELATOR_COMMIT=${commit}`);
      expect(args).toContain(`${checkout}:/work`);
      expect(args.slice(-4)).toEqual([image, "idf.py", "reconfigure", "build"]);
      expect(args).toEqual([
        "run", "--rm", "--user", `${process.getuid!()}:${process.getgid!()}`,
        "--cidfile", handleOf({ args } as Boundary),
        "--label", "panelator.firmware-build=1", "--label", `panelator.worktree=${checkout}`,
        "--tmpfs", "/opt/esp/root_managed_components:rw,mode=1777",
        "-e", "HOME=/tmp/idf-home", "-e", "IDF_TARGET=esp32s3", "-e", `PANELATOR_WASM_MODE=${mode}`,
        "-e", `PANELATOR_COMMIT=${commit}`, "-v", `${checkout}:/work`, "-w", "/work/firmware",
        image, "idf.py", "reconfigure", "build",
      ]);
      expect(dockerLog()).toEqual([args]);

      const host = readFileSync(at("host.log"), "utf8").trim().split("\n").map((line) => line.split(" ")[0]);
      const aot = mode === "aot" ? ["build-wamrc.sh", "compile-aot.sh"] : [];
      expect(host).toEqual(["build-widgets.sh", "cargo", ...aot]);
    });
  }

  it("carries no other mode's configuration when the mode switches (AC-2)", () => {
    for (const mode of ["interp", "aot", "interp", "aot"] as const) expectFresh(build(mode), mode, null);
  });

  for (const path of GENERATED) {
    it(`does not start the container when ${path} cannot be removed (AC-1)`, () => {
      put(`${path}/occupant`, "a directory where a file belongs");
      const result = run("interp");
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("sdkconfig");
      expect(existsSync(at("boundary.json"))).toBe(false);
      expect(existsSync(at(`${path}/occupant`))).toBe(true);
    });
  }
});

describe("invocation-owned build handles (spec 437 AC-1, AC-2)", () => {
  for (const mode of MODES) {
    it(`${mode}: announces a fresh private handle on every launch, written only by Docker`, () => {
      const handles: string[] = [];
      for (let i = 0; i < 2; i++) {
        const result = run(mode);
        expect(result.status, result.stderr).toBe(0);
        const { args } = JSON.parse(readFileSync(at("boundary.json"), "utf8")) as Boundary;
        expect(args.filter((arg) => arg === "--cidfile")).toHaveLength(1);
        const cid = args[args.indexOf("--cidfile") + 1];
        expect(cid).toMatch(new RegExp(`^${checkout}/firmware/build/container-runs/[^/]+/container\\.cid$`));
        expect(result.stderr).toContain(cid);
        expect(result.stderr).toContain("after Docker has written");
        expect(readFileSync(cid, "utf8")).toMatch(/^[a-f0-9]{64}\n$/);
        expect(statSync(dirname(cid)).mode & 0o777).toBe(0o700);
        handles.push(cid);
      }
      expect(handles[0]).not.toBe(handles[1]);
      for (const cid of handles) expect(existsSync(cid)).toBe(true);
    });
  }

  it("uses the physical root through a symlinked checkout path, including cancellation", () => {
    const alias = join(dirname(checkout), "checkout alias");
    symlinkSync(checkout, alias);
    const result = run("interp", {}, alias);
    expect(result.status, result.stderr).toBe(0);
    const seen = JSON.parse(readFileSync(at("boundary.json"), "utf8")) as Boundary;
    expect(seen.args.filter((arg) => arg.startsWith("panelator.worktree="))).toEqual([`panelator.worktree=${checkout}`]);
    const handle = handleOf(seen);
    expect(handle.startsWith(`${checkout}/`)).toBe(true);
    expect(result.stderr).toContain(handle);
    const id = readFileSync(handle, "utf8").trim();
    clearDockerLog();
    const stopped = spawnSync("bash", [join(alias, "firmware/scripts/stop-build.sh"), handle.replace(checkout, alias)], {
      cwd: tmpdir(), encoding: "utf8", env: { ...inheritedEnv(), PATH: `${at("bin")}:${process.env.PATH}` },
    });
    expect(stopped.status, stopped.stderr).toBe(0);
    expect(dockerLog()).toEqual([["inspect", "--type", "container", id], ["stop", "--time", "10", id]]);
  });

  it("propagates Docker run failure", () => {
    expect(run("interp", { FAKE_RUN_STATUS: "42" }).status).toBe(42);
  });

  it("aborts before Docker when private-directory allocation fails", () => {
    stub("bin/mktemp", 'echo "allocation refused" >&2; exit 1');
    const result = run("interp");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("allocation refused");
    expect(existsSync(at("docker.log"))).toBe(false);
  });

  it("refuses an escaping run-directory parent before Docker", () => {
    mkdirSync(at("firmware/build"), { recursive: true });
    symlinkSync(dirname(checkout), at("firmware/build/container-runs"));
    const result = run("interp");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("container-runs");
    expect(existsSync(at("docker.log"))).toBe(false);
  });
});

interface Container {
  Id: string;
  Config: { Labels: Record<string, string> | null };
}

const inventory = (): Record<string, Container> => JSON.parse(readFileSync(at("inventory.json"), "utf8"));
const dockerLog = (): string[][] => existsSync(at("docker.log"))
  ? readFileSync(at("docker.log"), "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as string[])
  : [];
const clearDockerLog = () => rmSync(at("docker.log"), { force: true });
const handleOf = ({ args }: Boundary) => args[args.indexOf("--cidfile") + 1];

function stop(args: string[], env: Record<string, string> = {}) {
  return spawnSync("bash", [at("firmware/scripts/stop-build.sh"), ...args], {
    cwd: tmpdir(),
    encoding: "utf8",
    env: { ...inheritedEnv(), PATH: `${at("bin")}:${process.env.PATH}`, ...env },
  });
}

describe("checked single-build cancellation (spec 437 AC-3)", () => {
  it("inspects ownership and stops only the full ID in the retained handle", () => {
    const first = build("interp");
    const handle = handleOf(first);
    const id = readFileSync(handle, "utf8").trim();
    const second = build("aot");
    const secondHandle = handleOf(second);
    expect(secondHandle).not.toBe(handle);
    const foreign = join(dirname(checkout), "other checkout");
    cpSync(checkout, foreign, { recursive: true });
    const foreignResult = spawnSync("bash", [join(foreign, "firmware/scripts/build.sh")], {
      cwd: tmpdir(), encoding: "utf8",
      env: { ...inheritedEnv(), PATH: `${at("bin")}:${process.env.PATH}` },
    });
    expect(foreignResult.status, foreignResult.stderr).toBe(0);
    const foreignBuild = JSON.parse(readFileSync(at("boundary.json"), "utf8")) as Boundary;
    const foreignId = readFileSync(handleOf(foreignBuild), "utf8").trim();
    expect(inventory()[foreignId].Config.Labels).toEqual({
      "panelator.firmware-build": "1", "panelator.worktree": foreign,
    });
    const before = inventory();
    for (const [digit, labels] of [["d", { "panelator.dev-db": "1" }], ["e", { tool: "hil" }]] as const) {
      const unrelatedId = digit.repeat(64);
      before[unrelatedId] = { Id: unrelatedId, Config: { Labels: { ...labels } } };
    }
    put("inventory.json", JSON.stringify(before));
    // The full launch log contains exactly the three explicit builds, and nothing was discovered.
    expect(dockerLog()).toEqual([first.args, second.args, foreignBuild.args]);
    clearDockerLog();
    const foreignRefusal = stop([handleOf(foreignBuild)]);
    expect(foreignRefusal.status).not.toBe(0);
    expect(dockerLog()).toEqual([]);
    expect(inventory()).toEqual(before);
    const result = stop([handle]);
    expect(result.status, result.stderr).toBe(0);
    expect(dockerLog()).toEqual([["inspect", "--type", "container", id], ["stop", "--time", "10", id]]);
    delete before[id];
    expect(inventory()).toEqual(before);
  });

  for (const content of ["", "a".repeat(63), "A".repeat(64), "--all", "name", `${"a".repeat(64)}\n\n`, `${"a".repeat(64)}\n${"b".repeat(64)}\n`, `${"a".repeat(64)}\0`, `${"a".repeat(64)}\r\n`]) {
    it(`refuses malformed CID bytes ${JSON.stringify(content)} without any Docker call`, () => {
      const handle = handleOf(build("interp"));
      writeFileSync(handle, content);
      clearDockerLog();
      const before = inventory();
      const result = stop([handle]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("stop-build.sh:");
      expect(dockerLog()).toEqual([]);
      expect(inventory()).toEqual(before);
    });
  }

  for (const content of ["no newline", "one newline"] as const) {
    it(`accepts a full ID with ${content}`, () => {
      const handle = handleOf(build("interp"));
      const id = readFileSync(handle, "utf8").trim();
      writeFileSync(handle, id + (content === "one newline" ? "\n" : ""));
      clearDockerLog();
      const result = stop([handle]);
      expect(result.status, result.stderr).toBe(0);
      expect(dockerLog()).toEqual([["inspect", "--type", "container", id], ["stop", "--time", "10", id]]);
      expect(inventory()).toEqual({});
    });
  }

  it("refuses missing, relative, extra, unwritten and non-file handles without Docker", () => {
    const handle = handleOf(build("interp"));
    const before = inventory();
    const unwritten = at("firmware/build/container-runs/not-yet-written/container.cid");
    mkdirSync(dirname(unwritten));
    const directory = at("firmware/build/container-runs/directory/container.cid");
    mkdirSync(directory, { recursive: true });
    const nested = at("firmware/build/container-runs/nested/too/deep/container.cid");
    put("firmware/build/container-runs/nested/too/deep/container.cid", "a".repeat(64));
    const wrongName = join(dirname(handle), "other.cid");
    writeFileSync(wrongName, "a".repeat(64));
    for (const args of [[], [handle, handle], ["firmware/build/container-runs/missing/container.cid"],
      [at("absent")], [unwritten], [directory], [nested], [wrongName]]) {
      clearDockerLog();
      const result = stop(args);
      expect(result.status, JSON.stringify(args)).not.toBe(0);
      expect(result.stderr).toContain("stop-build.sh:");
      expect(dockerLog()).toEqual([]);
      expect(inventory()).toEqual(before);
    }
  });

  for (const escape of ["file", "run directory", "tree", "build ancestor"] as const) {
    it(`refuses a symlink escape through the ${escape} without Docker`, () => {
      const handle = handleOf(build("interp"));
      const before = inventory();
      const outside = join(dirname(checkout), "foreign");
      mkdirSync(outside);
      if (escape === "file") {
        copyFileSync(handle, join(outside, "container.cid"));
        rmSync(handle);
        symlinkSync(join(outside, "container.cid"), handle);
      } else {
        const path = escape === "run directory" ? dirname(handle)
          : escape === "tree" ? at("firmware/build/container-runs") : at("firmware/build");
        const moved = join(outside, "moved");
        renameSync(path, moved);
        symlinkSync(moved, path);
      }
      clearDockerLog();
      const result = stop([handle]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("stop-build.sh:");
      expect(dockerLog()).toEqual([]);
      expect(inventory()).toEqual(before);
    });
  }

  for (const labels of [null, {}, { "panelator.worktree": "local" }, { "panelator.firmware-build": "1" },
    { "panelator.firmware-build": "0", "panelator.worktree": "local" },
    { "panelator.firmware-build": "1", "panelator.worktree": "foreign" }]) {
    it(`refuses missing or wrong ownership labels ${JSON.stringify(labels)}`, () => {
      const handle = handleOf(build("interp"));
      const id = readFileSync(handle, "utf8").trim();
      const entries = inventory();
      entries[id].Config.Labels = labels === null ? null : Object.fromEntries(
        Object.entries(labels).map(([key, value]) => [key, value === "local" ? checkout : value]),
      );
      put("inventory.json", JSON.stringify(entries));
      clearDockerLog();
      const result = stop([handle]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("ownership");
      expect(dockerLog()).toEqual([["inspect", "--type", "container", id]]);
      expect(inventory()).toEqual(entries);
    });
  }

  for (const response of ["", "not json", "{}", "[]", "[{}, {}]", "[null]", '[{"Config":null}]',
    '[{"Id":"wrong","Config":{"Labels":{}}}]', '[{"Id":"one","Id":"two"}]']) {
    it(`refuses failed or unreadable inspection ${JSON.stringify(response)}`, () => {
      const handle = handleOf(build("interp"));
      const id = readFileSync(handle, "utf8").trim();
      const before = inventory();
      clearDockerLog();
      const result = stop([handle], { FAKE_INSPECT_RESPONSE: response });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("stop-build.sh:");
      expect(dockerLog()).toEqual([["inspect", "--type", "container", id]]);
      expect(inventory()).toEqual(before);
    });
  }

  for (const failure of ["inspection failure", "absent container", "stop failure", "disappears before stop"] as const) {
    it(`fails closed with no fallback on ${failure}`, () => {
      const handle = handleOf(build("interp"));
      const id = readFileSync(handle, "utf8").trim();
      const before = inventory();
      if (failure === "absent container") {
        delete before[id];
        put("inventory.json", JSON.stringify(before));
      }
      clearDockerLog();
      const env: Record<string, string> = failure === "inspection failure" ? { FAKE_INSPECT_STATUS: "1" }
        : failure === "stop failure" ? { FAKE_STOP_STATUS: "1" }
        : failure === "disappears before stop" ? { FAKE_DISAPPEAR: "1" } : {};
      const result = stop([handle], env);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("stop-build.sh:");
      const calls = [["inspect", "--type", "container", id]];
      if (failure === "stop failure" || failure === "disappears before stop") calls.push(["stop", "--time", "10", id]);
      expect(dockerLog()).toEqual(calls);
      if (failure === "disappears before stop") delete before[id];
      expect(inventory()).toEqual(before);
    });
  }

  it("refuses a copied foreign ID before mutation", () => {
    const handle = handleOf(build("interp"));
    const entries = inventory();
    const id = "f".repeat(64);
    entries[id] = { Id: id, Config: { Labels: { "panelator.firmware-build": "1", "panelator.worktree": `${checkout}-other` } } };
    writeFileSync(handle, `${id}\n`);
    put("inventory.json", JSON.stringify(entries));
    clearDockerLog();
    const result = stop([handle]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("ownership");
    expect(dockerLog()).toEqual([["inspect", "--type", "container", id]]);
    expect(inventory()).toEqual(entries);
  });
});

describe("the extra CA is the current invocation's alone (spec 309 AC-1)", () => {
  const WANTED = 'CONFIG_MBEDTLS_CUSTOM_CERTIFICATE_BUNDLE=y\nCONFIG_MBEDTLS_CUSTOM_CERTIFICATE_BUNDLE_PATH="/work/firmware/build/extra-ca.pem"\n';

  function certificate(name: string, constraints: string, subject = `/CN=${name}`): string {
    const made = spawnSync(
      "openssl",
      ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "1", "-subj", subject, "-addext", `basicConstraints=critical,${constraints}`, "-keyout", at(`${name}.key`), "-out", at(`${name}.pem`)],
      { encoding: "utf8" },
    );
    expect(made.status, made.stderr).toBe(0);
    return at(`${name}.pem`);
  }

  for (const mode of MODES) {
    it(`${mode}: set, changed, empty and unset over stale sdkconfigs`, () => {
      const first = certificate("first", "CA:TRUE");
      const second = certificate("second", "CA:TRUE");
      for (const path of [first, second]) {
        const seen = build(mode, { PANELATOR_EXTRA_CA_FILE: path });
        expectFresh(seen, mode, WANTED);
        expect(seen.extraCa).toBe(readFileSync(path, "utf8"));
      }
      for (const overrides of [{ PANELATOR_EXTRA_CA_FILE: "" }, {} as Record<string, string>]) {
        build(mode, { PANELATOR_EXTRA_CA_FILE: first });
        const seen = build(mode, overrides);
        expectFresh(seen, mode, null);
        expect(seen.extraCa).toBeNull();
      }
    });

    it(`${mode}: refuses a leaf certificate whose subject says CA:TRUE, before any build`, () => {
      const leaf = certificate("leaf", "CA:FALSE", "/CN=CA:TRUE");
      const result = run(mode, { PANELATOR_EXTRA_CA_FILE: leaf });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("PANELATOR_EXTRA_CA_FILE");
      expect(existsSync(at("boundary.json"))).toBe(false);
      expect(existsSync(at("host.log"))).toBe(false);
    });
  }
});

describe("CMake selects each mode's configuration (spec 326 AC-2)", () => {
  const cmake = readFileSync(join(repo, "firmware/CMakeLists.txt"), "utf8");

  it("names both sdkconfig paths, so a cached selection never wins", () => {
    expect(cmake).toMatch(
      /if\("\$ENV\{PANELATOR_WASM_MODE\}" STREQUAL "aot"\)\n {2}list\(APPEND SDKCONFIG_DEFAULTS "\$\{CMAKE_CURRENT_LIST_DIR\}\/sdkconfig\.defaults\.aot"\)\n {2}set\(SDKCONFIG "\$\{CMAKE_CURRENT_LIST_DIR\}\/build\/sdkconfig\.aot"\)\nelse\(\)\n {2}set\(SDKCONFIG "\$\{CMAKE_CURRENT_LIST_DIR\}\/sdkconfig"\)\nendif\(\)/,
    );
  });

  it("orders the common, aot and run defaults before the project starts", () => {
    const positions = [
      'set(SDKCONFIG_DEFAULTS "${CMAKE_CURRENT_LIST_DIR}/sdkconfig.defaults")',
      'list(APPEND SDKCONFIG_DEFAULTS "${CMAKE_CURRENT_LIST_DIR}/sdkconfig.defaults.aot")',
      'list(APPEND SDKCONFIG_DEFAULTS "${CMAKE_CURRENT_LIST_DIR}/build/sdkconfig.run")',
      "include($ENV{IDF_PATH}/tools/cmake/project.cmake)",
      "project(panelator)",
    ].map((line) => cmake.indexOf(line));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });
});

/** The commit settings of a build, as the container receives them. */
const commitEnv = ({ args }: Boundary) => args.filter((arg) => arg.startsWith("PANELATOR_COMMIT"));

const OTHER = "0123456789abcdef0123456789abcdef01234567";

/** Commits the files of the checkout that the tests change, and returns the new HEAD. */
function commitCheckout(): string {
  git(checkout, "add", DEFAULTS, DEFAULTS_AOT, "firmware/idf-image.txt");
  git(checkout, "commit", "-q", "-m", "checkout");
  return git(checkout, "rev-parse", "HEAD");
}

describe("build.sh names the commit from the host's git (spec 106 AC-2)", () => {
  let main: string;

  beforeEach(() => (main = mkdtempSync(join(tmpdir(), "panelator-fw-main-"))));
  afterEach(() => rmSync(main, { recursive: true, force: true }));

  /** Makes the checkout a linked worktree, its git directory under another repository, outside the mount. */
  function linkWorktree(): void {
    git(main, "init", "-q");
    git(main, "commit", "-q", "--allow-empty", "-m", "main");
    git(main, "worktree", "add", "-q", "--no-checkout", "-b", "linked", join(main, "linked"));
    renameSync(join(main, "linked", ".git"), at(".git"));
    git(checkout, "worktree", "repair");
  }

  const layouts = { "an ordinary checkout": () => void git(checkout, "init", "-q"), "a linked worktree": linkWorktree };

  for (const [layout, prepare] of Object.entries(layouts)) {
    for (const mode of MODES) {
      it(`${mode}, ${layout}: passes its own HEAD, marked dirty by staged and unstaged tracked changes`, () => {
        prepare();
        const head = commitCheckout();
        const clean = [`PANELATOR_COMMIT=${head}`];
        const dirty = [...clean, "PANELATOR_COMMIT_DIRTY=1"];
        expect(commitEnv(build(mode))).toEqual(clean);
        expect(commitEnv(build(mode, { PANELATOR_COMMIT: "" }))).toEqual(clean);
        const seen = build(mode, { PANELATOR_COMMIT_DIRTY: "1" });
        expect(commitEnv(seen)).toEqual(clean);
        expect(seen.args.filter((arg) => arg.endsWith(":/work"))).toEqual([`${checkout}:/work`]);
        expect(seen.args.filter((arg) => arg.startsWith("panelator.worktree="))).toEqual([`panelator.worktree=${checkout}`]);

        put(DEFAULTS, "CONFIG_UNSTAGED=y\n");
        expect(commitEnv(build(mode))).toEqual(dirty);
        git(checkout, "add", DEFAULTS);
        expect(commitEnv(build(mode))).toEqual(dirty);
        expect(commitEnv(build(mode, { PANELATOR_COMMIT: OTHER }))).toEqual([`PANELATOR_COMMIT=${OTHER}`]);
      });
    }
  }

  it("has a HEAD in the linked worktree that is not the main repository's", () => {
    linkWorktree();
    expect(commitCheckout()).not.toBe(git(main, "rev-parse", "HEAD"));
    expect(readFileSync(at(".git"), "utf8")).toContain(`gitdir: ${main}`);
  });

  for (const mode of MODES) {
    it(`${mode}: passes no commit where git metadata is absent or broken, leaving CMake to decide`, () => {
      expect(commitEnv(build(mode))).toEqual([]);
      put(".git", `gitdir: ${join(main, "gone")}\n`);
      expect(commitEnv(build(mode))).toEqual([]);
    });
  }

  it("does not take the commit of a repository that only contains the sources", () => {
    git(dirname(checkout), "init", "-q");
    git(dirname(checkout), "commit", "-q", "--allow-empty", "-m", "around");
    expect(commitEnv(build("interp"))).toEqual([]);
  });
});

describe("CMake's commit string (spec 106 AC-2)", () => {
  const cmake = readFileSync(join(repo, "firmware/CMakeLists.txt"), "utf8");
  const start = cmake.indexOf("# The commit this image is built from");
  const end = cmake.indexOf("\n", cmake.indexOf('message(STATUS "panelator commit:'));

  /** Runs the commit block of CMakeLists.txt alone, in the checkout. */
  function configure(env: Record<string, string>) {
    expect(start).toBeGreaterThanOrEqual(0);
    put("commit.cmake", cmake.slice(start, end));
    return spawnSync("cmake", ["-P", at("commit.cmake")], { encoding: "utf8", env: { ...inheritedEnv(), ...env } });
  }

  const commitOf = (env: Record<string, string>) => {
    const result = configure(env);
    expect(result.status, result.stderr).toBe(0);
    return /panelator commit: (.*)/.exec(result.stdout)?.[1];
  };

  it("takes the given commit, adding -dirty only when build.sh says so", () => {
    expect(commitOf({ PANELATOR_COMMIT: OTHER })).toBe(OTHER);
    expect(commitOf({ PANELATOR_COMMIT: OTHER, PANELATOR_COMMIT_DIRTY: "1" })).toBe(`${OTHER}-dirty`);
  });

  it("refuses a value that is not 40 hex digits, a -dirty suffix included", () => {
    for (const value of [`${OTHER}-dirty`, OTHER.slice(1), OTHER.toUpperCase()]) {
      const result = configure({ PANELATOR_COMMIT: value });
      expect(result.status, value).not.toBe(0);
      expect(result.stderr).toContain("PANELATOR_COMMIT must be");
    }
  });

  it("asks git when no commit is given, and names PANELATOR_COMMIT when git cannot tell", () => {
    const missing = configure({ PANELATOR_COMMIT: "" });
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain("set PANELATOR_COMMIT");
    git(checkout, "init", "-q");
    const head = commitCheckout();
    expect(commitOf({})).toBe(head);
    put(DEFAULTS, "CONFIG_UNSTAGED=y\n");
    expect(commitOf({})).toBe(`${head}-dirty`);
  });
});
