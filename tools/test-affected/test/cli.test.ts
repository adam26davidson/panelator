import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  it("the dry run outside a git repository starts nothing and prints no command or admission line", () => {
    const r = run("--dry-run");
    expect(r.stdout).toContain("mode: full");
    expect(r.stdout).not.toContain("$ pnpm");
    expect(r.stderr + r.stdout).not.toMatch(/waiting|admitted/);
  });
  it("the fail-closed full mode runs `pnpm run test` once, without PANELATOR_TEST_PART, and a failing script fails the run", { timeout: 60_000 }, () => {
    const sub = mkdtempSync(join(dir, "full-"));
    const marker = join(sub, "marker.txt");
    writeFileSync(
      join(sub, "package.json"),
      JSON.stringify({ name: "stand-in", scripts: { test: `node -e "require('fs').appendFileSync(process.argv[1], 'part=' + (process.env.PANELATOR_TEST_PART ?? 'unset') + '\\n'); process.exit(5)" ${marker}` } }),
    );
    const r = spawnSync("node", [cli], {
      cwd: sub,
      encoding: "utf8",
      env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir(), PANELATOR_TEST_PART: "rest" },
    });
    expect(readFileSync(marker, "utf8")).toBe("part=unset\n");
    expect(r.status, r.stdout + r.stderr).toBe(1);
  });
  it("an unknown argument exits 2 before anything runs", () => {
    const r = run("--bogus");
    expect(r.status).toBe(2);
    expect(r.stdout).not.toContain("mode:");
  });
});
