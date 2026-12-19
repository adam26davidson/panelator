// The guarded clang-format entry point and the host check's use of it (spec 318 AC-1, AC-2, AC-5).
// Every external tool is a fake in a temporary directory: no formatter, Rust, ESP-IDF or board is needed.
import { spawnSync } from "node:child_process";
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../../..");
const PIN = "18.1.3";
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const find = (name: string) => {
  const r = spawnSync("bash", ["-c", `type -P ${name}`], { encoding: "utf8" });
  return r.stdout.trim();
};

function write(path: string, text: string, mode = 0o644) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  chmodSync(path, mode);
}

const script = (path: string, body: string) => write(path, `#!${find("bash")}\n${body}\n`, 0o755);

interface Options {
  /** The fake formatter's --version output; null installs no formatter. */
  version?: string | null;
  queryStatus?: number;
  formatStatus?: number;
}

// A temporary checkout with copies of the two scripts and the pin, and a PATH that holds only what
// the test puts there, so that an absent formatter is really absent.
function checkout(o: Options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "clang-format-"));
  dirs.push(dir);
  const repo = join(dir, "a repo");
  const bin = join(dir, "bin");
  const log = join(dir, "log");
  for (const f of ["firmware/scripts/check-host.sh", "firmware/scripts/clang-format.sh", "firmware/clang-format-version.txt"]) {
    mkdirSync(dirname(join(repo, f)), { recursive: true });
    copyFileSync(join(root, f), join(repo, f));
    chmodSync(join(repo, f), f.endsWith(".sh") ? 0o755 : 0o644);
  }
  mkdirSync(bin);
  writeFileSync(log, "");
  for (const tool of ["bash", "cat", "dirname", "xargs"]) symlinkSync(find(tool), join(bin, tool));
  // Every call is one record: the tool's name and its arguments, NUL-separated, so that names with spaces survive.
  const record = (name: string) => `{ printf '%s\\0' ${name} "$@"; printf '\\n'; } >> '${log}'`;
  script(join(bin, "find"), `${record("find")}\nexec '${find("find")}' "$@"`);
  for (const tool of ["cargo", "python3", "cmake", "clang-tidy-18", "ctest"]) script(join(bin, tool), record(tool));
  script(join(repo, "sdk/rust/build-widgets.sh"), record("build-widgets"));
  const version = o.version === undefined ? `clang-format version ${PIN}` : o.version;
  if (version !== null) {
    write(join(dir, "version"), version);
    script(join(bin, "clang-format"), [
      `if [ "$*" = --version ]; then cat '${join(dir, "version")}'; exit ${o.queryStatus ?? 0}; fi`,
      record("clang-format"),
      `exit ${o.formatStatus ?? 0}`,
    ].join("\n"));
  }
  const run = (path: string, ...args: string[]) =>
    spawnSync(join(repo, path), args, { cwd: dir, env: { PATH: bin }, encoding: "utf8" });
  const calls = () =>
    readFileSync(log, "utf8").split("\0\n").filter((l) => l !== "").map((l) => l.split("\0"));
  return { dir, repo, bin, run, calls };
}

const REJECTED: { what: string; options: Options; observed: string }[] = [
  { what: "another patch release", options: { version: "Ubuntu clang-format version 18.1.8 (1)" }, observed: "18.1.8" },
  { what: "another major version", options: { version: "clang-format version 19.1.3" }, observed: "19.1.3" },
  { what: "a numeric prefix match", options: { version: "clang-format version 18.1.30" }, observed: "18.1.30" },
  { what: "a longer version", options: { version: "clang-format version 18.1.3.1" }, observed: "18.1.3.1" },
  { what: "no formatter", options: { version: null }, observed: "not found" },
  { what: "no output", options: { version: "" }, observed: "unrecognised" },
  { what: "malformed output", options: { version: "clang-format 18.1.3" }, observed: "unrecognised" },
  { what: "a failed version query", options: { queryStatus: 3 }, observed: "--version failed" },
];

describe("the version pin (spec 318 AC-1)", () => {
  it("holds exactly the pinned release and a newline", () => {
    expect(readFileSync(join(root, "firmware/clang-format-version.txt"), "utf8")).toBe(`${PIN}\n`);
  });
});

describe("firmware/scripts/clang-format.sh (spec 318 AC-1)", () => {
  const WRAPPER = "firmware/scripts/clang-format.sh";

  it.each([`clang-format version ${PIN}`, `Ubuntu clang-format version ${PIN} (1ubuntu1)`])(
    "accepts %s and forwards the arguments unchanged",
    (version) => {
      const c = checkout({ version });
      const args = ["-i", "--style=file", "a b.c", "", "*.h"];
      const r = c.run(WRAPPER, ...args);
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
      expect(c.calls()).toEqual([["clang-format", ...args]]);
    },
  );

  it("passes the formatter's exit status on", () => {
    const c = checkout({ formatStatus: 7 });
    expect(c.run(WRAPPER, "-i", "a.c").status).toBe(7);
  });

  it.each(REJECTED)("refuses $what without formatting", ({ options, observed }) => {
    const c = checkout(options);
    const r = c.run(WRAPPER, "-i", "a.c");
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain(`required ${PIN}`);
    expect(r.stderr).toContain(observed);
    expect(r.stderr).toContain("firmware/README.md");
    expect(r.stderr).toContain("Host checks");
    expect(c.calls()).toEqual([]);
  });
});

describe("firmware/scripts/check-host.sh formatting (spec 318 AC-2)", () => {
  const HOST = "firmware/scripts/check-host.sh";

  it.each(REJECTED)("fails before any other step with $what, with and without sources", ({ options }) => {
    for (const sources of [["main/a.c"], []]) {
      const c = checkout(options);
      for (const f of sources) write(join(c.repo, "firmware", f), "");
      const r = c.run(HOST);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain(`required ${PIN}`);
      expect(c.calls()).toEqual([]);
    }
  });

  const tree = (c: ReturnType<typeof checkout>) => {
    const kept = ["main/a.c", "main/b name.h", "components/x/c.cpp", "test/host/d.hpp"];
    const skipped = [
      "main/e.py", "main/f.cc", "build/g.c", "managed_components/h.c", "third_party/i.c", "test/host/third_party/u/j.h",
    ];
    for (const f of [...kept, ...skipped]) write(join(c.repo, "firmware", f), "");
    for (const d of ["panelator_core", "wasm"]) mkdirSync(join(c.repo, "firmware/components", d), { recursive: true });
    return kept.map((f) => `./${f}`);
  };

  it("dry-runs exactly the eligible files, then runs the later checks", () => {
    const c = checkout();
    const kept = tree(c);
    const r = c.run(HOST);
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    const calls = c.calls();
    const format = calls.filter((x) => x[0] === "clang-format");
    expect(format).toHaveLength(1);
    expect(format[0]!.slice(1, 3)).toEqual(["--dry-run", "--Werror"]);
    expect(format[0]!.slice(3).sort()).toEqual([...kept].sort());
    expect(calls.map((x) => x[0])).toEqual([
      "find", "clang-format", "build-widgets", "cargo", "python3", "cmake", "cmake", "find", "clang-tidy-18", "ctest",
    ]);
  });

  it("stops at a formatting failure", () => {
    const c = checkout({ formatStatus: 1 });
    tree(c);
    expect(c.run(HOST).status).not.toBe(0);
    expect(c.calls().map((x) => x[0])).toEqual(["find", "clang-format"]);
    expect(existsSync(join(c.repo, "firmware/build/host"))).toBe(false);
  });
});
