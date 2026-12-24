import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));

const git = (args: string[]): { status: number | null; stdout: string } => {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout };
};

const checkIgnore = (path: string): { status: number | null; stdout: string; source: string; pattern: string } => {
  const r = git(["check-ignore", "-v", path]);
  const meta = r.stdout.split("\t")[0] ?? "";
  const first = meta.indexOf(":");
  const second = meta.indexOf(":", first + 1);
  return {
    ...r,
    source: first < 0 ? "" : meta.slice(0, first),
    pattern: second < 0 ? "" : meta.slice(second + 1),
  };
};

describe("spec 413 AC-2: bytecode is ignored by the root .gitignore", () => {
  it("ignores a .pyc inside __pycache__", () => {
    const r = checkIgnore("firmware/scripts/__pycache__/gen_fixture_tables.cpython-314.pyc");
    expect(r.status).toBe(0);
    expect(r.source).toBe(".gitignore");
  });
  it("ignores a .pyc outside __pycache__ by *.pyc", () => {
    const r = checkIgnore("firmware/scripts/gen_tables.pyc");
    expect(r.status).toBe(0);
    expect(r.source).toBe(".gitignore");
    expect(r.pattern).toBe("*.pyc");
  });
  it("ignores an interrupted-write temp file by __pycache__/", () => {
    const r = checkIgnore("firmware/scripts/__pycache__/test_gen_fixture_tables.cpython-314.pyc.140213");
    expect(r.status).toBe(0);
    expect(r.source).toBe(".gitignore");
    expect(r.pattern).toBe("__pycache__/");
  });
  it("does not ignore Python source", () => {
    const r = git(["check-ignore", "-v", "firmware/scripts/gen_fixture_tables.py"]);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
  });
});

describe("spec 413 AC-3: no bytecode is tracked", () => {
  it("tracks no .pyc file and no __pycache__ path", () => {
    const r = git(["ls-files", "-z"]);
    expect(r.status).toBe(0);
    const offenders = r.stdout
      .split("\0")
      .filter((p) => p !== "" && (p.endsWith(".pyc") || p.split("/").includes("__pycache__")));
    expect(offenders).toEqual([]);
  });
});
