import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultConfigPath, loadConfig } from "../src/config.ts";
import { buildSelectContext } from "../src/shortlist/fetch.ts";
import { appendMerge, recentMerges } from "../src/state/merges.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";

function git(cwd: string, ...a: string[]) {
  return execFileSync("git", a, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
}

describe("buildSelectContext", () => {
  it("reads specs and design listings from origin/main, not the working tree", () => {
    const root = mkdtempSync(join(tmpdir(), "fetch-"));
    const origin = join(root, "o.git");
    git(root, "init", "--bare", "-q", "-b", "main", origin);
    const repo = join(root, "repo");
    git(root, "clone", "-q", origin, repo);
    mkdirSync(join(repo, "specs", "010-x", "design"), { recursive: true });
    writeFileSync(join(repo, "specs", "010-x", "spec.md"), "# committed\n");
    writeFileSync(join(repo, "specs", "010-x", "design", "a.png"), "");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "spec");
    git(repo, "push", "-q", "origin", "main");
    writeFileSync(join(repo, "specs", "010-x", "spec.md"), "# dirty working tree\n");
    const ctx = buildSelectContext(repo, loadConfig(defaultConfigPath), new Set([3]), "panelator-pipeline[bot]");
    expect(ctx.readSpec("specs/010-x/spec.md")).toBe("# committed\n");
    expect(ctx.readSpec("specs/999-none/spec.md")).toBeNull();
    expect(ctx.listDesign("specs/010-x/spec.md")).toEqual(["a.png"]);
    expect(ctx.listDesign("specs/999-none/spec.md")).toEqual([]);
    expect(ctx.claimed.has(3)).toBe(true);
    expect(ctx.appBot).toBe("panelator-pipeline[bot]");
  });
});

describe("merges record", () => {
  it("counts recent merges by class", async () => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "m-")));
    await ensureStateDirs(p);
    await appendMerge(p, { issue: 1, pr: 2, cls: "feature", at: "2026-10-10T00:00:00Z" });
    await appendMerge(p, { issue: 3, pr: 4, cls: "debt", at: "2026-10-11T00:00:00Z" });
    await appendMerge(p, { issue: 5, pr: 6, cls: "feature", at: "2026-01-01T00:00:00Z" });
    expect(await recentMerges(p, new Date("2026-10-12T00:00:00Z"))).toEqual({ feature: 1, debt: 1 });
  });

  it("skips torn lines and recovers a NUL-prefixed one (spec 195 AC-1)", async () => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "m-")));
    await ensureStateDirs(p);
    const l = [
      JSON.stringify({ issue: 1, pr: 2, cls: "feature", at: "2026-10-10T00:00:00Z" }),
      "\0\0",
      "\0" + JSON.stringify({ issue: 3, pr: 4, cls: "debt", at: "2026-10-11T00:00:00Z" }),
      '{"issue":7,"pr":8,"cls":"feat',
      JSON.stringify({ issue: 5, pr: 6, cls: "feature", work: "system", at: "2026-10-11T23:00:00Z" }),
    ];
    writeFileSync(join(p.root, "merges.jsonl"), l.join("\n") + "\n");
    const now = new Date("2026-10-12T00:00:00Z");
    const logs: Record<string, unknown>[] = [];
    expect(await recentMerges(p, now, 14, (r) => logs.push(r))).toEqual({ feature: 2, debt: 1, system: 1 });
    const off = (n: number) => Buffer.byteLength(l.slice(0, n).join("\n") + "\n");
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ kind: "jsonl-skipped-lines", skipped: 2, recovered: 1, lines: [2, 3, 4], offsets: [off(1), off(2), off(3)] });
    expect(String(logs[0].file).endsWith("merges.jsonl")).toBe(true);
    expect(await recentMerges(p, now)).toEqual({ feature: 2, debt: 1, system: 1 });
  });

  it("returns empty counts for a missing file and throws on a directory (spec 195 AC-1)", async () => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "m-")));
    await ensureStateDirs(p);
    expect(await recentMerges(p, new Date())).toEqual({ feature: 0, debt: 0 });
    mkdirSync(join(p.root, "merges.jsonl"));
    await expect(recentMerges(p, new Date())).rejects.toThrow();
  });
});
