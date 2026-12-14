import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "test-affected-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const run = (...args: string[]) =>
  spawnSync("node", [cli, ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() } });

describe("test:affected CLI (spec 263 AC-10, AC-11)", () => {
  it("--dry-run outside a git repository is the mode full, naming the git error, and exits 0", () => {
    const r = run("--dry-run");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("mode: full");
    expect(r.stdout).toMatch(/git rev-parse --show-toplevel failed/);
  });
  it("an unknown argument exits 2 before anything runs", () => {
    const r = run("--bogus");
    expect(r.status).toBe(2);
    expect(r.stdout).not.toContain("mode:");
  });
});
