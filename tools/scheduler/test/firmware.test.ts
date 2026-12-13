import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Octokit } from "octokit";
import { describe, expect, it } from "vitest";
import { applyResult, confirmBoardBack, markBricked, readBoard, sendBoardAlert } from "../src/firmware/board.ts";
import { failureLines, parseHil, readHilReads, takeResult, type HilRead, type HilResult } from "../src/firmware/hil.ts";
import { criteria } from "../src/firmware/promote.ts";
import { derive, type FirmwareRelease } from "../src/firmware/releases.ts";
import { isFirmwarePr, specNamesFirmware } from "../src/firmware/paths.ts";
import { GitHubClient } from "../src/github/client.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { hilResult, hilRun } from "./helpers/hil.ts";
import { mockGitHub } from "./helpers/mock-github.ts";

async function world() {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "fw-")));
  await ensureStateDirs(paths);
  return paths;
}
const at = new Date("2026-12-01T00:00:00Z");
const who = { check_run_id: 1, pr: 5 };

describe("firmware paths (spec 070 AC-1, AC-5)", () => {
  it("matches PR files and spec interfaces", () => {
    expect(isFirmwarePr(["a.ts", "firmware/main/x.c"], ["firmware/**"])).toBe(true);
    expect(isFirmwarePr(["tools/firmware/x"], ["firmware/**"])).toBe(false);
    expect(specNamesFirmware("## Interfaces and files\n\n- `firmware/main/`\n", ["firmware/**"])).toBe(true);
    expect(specNamesFirmware("## Goal\n\n`firmware/x.c`\n\n## Interfaces and files\n\n- `web/a.ts`\n", ["firmware/**"])).toBe(false);
  });
});

describe("the board (spec 070 AC-4)", () => {
  it("follows results and never leaves bricked by one", async () => {
    const p = await world();
    expect((await readBoard(p)).status).toBe("unknown");
    await applyResult(p, at, hilResult("absent"), who);
    expect((await readBoard(p)).status).toBe("absent");
    await applyResult(p, at, hilResult("pass"), who);
    expect((await readBoard(p)).status).toBe("ok");
    await applyResult(p, at, hilResult("bricked"), who);
    for (const o of ["bricked", "pass", "fail", "absent"] as const) await applyResult(p, at, hilResult(o), who);
    expect((await readBoard(p)).status).toBe("bricked");
    expect(await confirmBoardBack(p, at)).toEqual({ before: "bricked" });
    expect(await readBoard(p)).toMatchObject({ status: "ok", confirmed_by: "maintainer", confirmed_at: at.toISOString() });
    expect(await confirmBoardBack(p, at)).toEqual({ before: "ok" });
    await markBricked(p, at, "unplugged by hand");
    expect(await readBoard(p)).toMatchObject({ status: "bricked", reason: "unplugged by hand" });
  });

  it("alerts once per change and reminds once after 24 hours (AC-7)", async () => {
    const p = await world();
    const sent: string[] = [];
    const logs: Record<string, unknown>[] = [];
    let now = at;
    const d = { paths: p, repo: "o/r", now: () => now, log: (r: Record<string, unknown>) => void logs.push(r), telegram: { sendReply: async (t: string) => sent.push(t) } };
    await sendBoardAlert(d);
    expect(sent).toHaveLength(0);
    await applyResult(p, at, hilResult("bricked"), who);
    await sendBoardAlert(d);
    await sendBoardAlert(d);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("PR #5");
    expect(sent[0]).toContain("https://github.com/o/r/runs/1");
    expect(sent[0]!.endsWith("Firmware work waits until then; other work continues.")).toBe(true);
    for (const hours of [25, 60]) {
      now = new Date(at.getTime() + hours * 3_600_000);
      await sendBoardAlert(d);
    }
    expect(sent).toHaveLength(2);
    expect(logs.filter((l) => l.kind === "board-alert")).toHaveLength(2);
  });
});

describe("HIL results (spec 070 AC-2, AC-9)", () => {
  it("builds fix lines, reports an invalid output and applies each run once", async () => {
    const r: HilResult = { ...hilResult("fail"), tests: [{ name: "claim", status: "fail", duration_ms: 1, message: "no frame" }, { name: "boot", status: "pass", duration_ms: 1 }], log: "l1\nl2\n" };
    expect(failureLines(parseHil(JSON.stringify(r)))).toBe("claim: no frame\nl1\nl2");
    expect(failureLines(parseHil("{}"))).toMatch(/^HIL result invalid: \//);
    const p = await world();
    expect((await takeResult(p, at, hilRun(7, "bricked"), { sha: "a".repeat(40), pr: 5 })).seen).toBe(false);
    await confirmBoardBack(p, at);
    expect((await takeResult(p, at, hilRun(7, "bricked"), { sha: "a".repeat(40), pr: 5 })).seen).toBe(true);
    expect((await readBoard(p)).status).toBe("ok");
    await takeResult(p, at, { ...hilRun(8, "pass"), output_text: "nonsense" }, { sha: "a".repeat(40), pr: null });
    expect((await readHilReads(p))[1]).toMatchObject({ check_run_id: 8, kind: null, outcome: null, firmware_sha: null, resets: null });
  });
});

describe("GitHub calls for firmware", () => {
  it("lists named check runs with output, releases, peels a tag and edits the prerelease flag", async () => {
    const gh = mockGitHub([
      { method: "GET", path: /\/commits\/s\/check-runs$/, reply: () => ({ body: { total_count: 1, check_runs: [{ id: 3, name: "hil", status: "completed", conclusion: "success", completed_at: "t", html_url: "u", output: { text: "x" } }] } }) },
      { method: "GET", path: /\/releases$/, reply: () => ({ body: [{ tag_name: "firmware-v1", prerelease: true, draft: false, published_at: "t" }] }) },
      { method: "GET", path: /\/git\/ref\/tags\/firmware-v1$/, reply: () => ({ body: { object: { type: "tag", sha: "t1" } } }) },
      { method: "GET", path: /\/git\/tags\/t1$/, reply: () => ({ body: { object: { type: "commit", sha: "c1" } } }) },
      { method: "GET", path: /\/releases\/tags\/firmware-v1$/, reply: () => ({ body: { id: 9 } }) },
      { method: "PATCH", path: /\/releases\/9$/, reply: () => ({ body: {} }) },
    ]);
    const c = new GitHubClient(new Octokit({ auth: "x", request: { fetch: gh.fetch } }), "o/r");
    expect(await c.checkRunsNamed("s", "hil")).toEqual([{ id: 3, status: "completed", conclusion: "success", completed_at: "t", html_url: "u", output_text: "x" }]);
    expect(await c.listReleases()).toEqual([{ tag_name: "firmware-v1", prerelease: true, draft: false, published_at: "t" }]);
    expect(await c.tagCommit("firmware-v1")).toBe("c1");
    await c.setReleasePrerelease("firmware-v1", false);
    expect(gh.calls.at(-1)).toMatchObject({ method: "PATCH", body: { prerelease: false } });
    expect(gh.unmatched).toEqual([]);
  }, 20000);
});

describe("a soak's reset count is the largest one read for its image (spec 255 AC-5, AC-6)", () => {
  const R = "a".repeat(40);
  const hourAt = (h: number) => new Date(Date.parse("2026-10-12T00:00:00Z") + h * 3_600_000).toISOString();
  const release: FirmwareRelease = {
    tag: "v1", sha: R, published_at: hourAt(0), channel: "beta", promoted_at: null, promoted_by: null, demoted_at: null, criteria: null, hil: null, soak: null,
  };
  const read = (id: number, kind: "main" | "soak" | "pr", hour: number, resets: number | null, extra: Partial<HilRead> = {}): HilRead => ({
    check_run_id: id, sha: R, kind, conclusion: "success", completed_at: hourAt(hour), outcome: "pass", firmware_sha: R, resets, ...extra,
  });
  const promotable = (reads: HilRead[]) => {
    const d = derive(release, reads);
    const r = { ...release, ...d };
    const c = criteria({ release: r, releases: [r], soakMs: 12 * 3_600_000, board: "ok", boardLeftOk: false, descends: () => false });
    return { soak: d.soak, promoted: Object.values(c).every(Boolean) };
  };
  const base = (): HilRead[] => [read(1, "main", 0, 0), read(2, "soak", 6, 0), read(3, "pr", 7, 0), read(4, "soak", 12, 0), read(5, "soak", 18, 0)];

  it("case 1: a soak read of 2 followed by a pr run at 0 keeps 2", () => {
    const reads = base();
    reads[1] = read(2, "soak", 6, 2);
    const r = promotable(reads);
    expect(r.soak).toMatchObject({ resets: 2, clean: true });
    expect(r.promoted).toBe(false);
  });
  it("case 2: a before of 1 gives 1 and holds the release", () => {
    const reads = base();
    reads[2] = read(3, "pr", 7, 0, { before_sha: R, before_resets: 1 });
    const r = promotable(reads);
    expect(r.soak!.resets).toBe(1);
    expect(r.promoted).toBe(false);
  });
  it("case 3: a before of 0 promotes at the first tick after the soak", () => {
    const reads = base();
    reads[2] = read(3, "pr", 7, 0, { before_sha: R, before_resets: 0 });
    const r = promotable(reads);
    expect(r.soak!.resets).toBe(0);
    expect(r.promoted).toBe(true);
  });
  it("case 4: -1 or a null before is unknown and holds the release", () => {
    const a = base();
    a[1] = read(2, "soak", 6, -1);
    expect(promotable(a)).toMatchObject({ soak: { resets: null }, promoted: false });
    const b = base();
    b[2] = read(3, "pr", 7, 0, { before_sha: R, before_resets: null });
    expect(promotable(b)).toMatchObject({ soak: { resets: null }, promoted: false });
  });
  it("reads an entry without before_sha and before_resets as null for both, and ignores another image's before", () => {
    expect(promotable(base())).toMatchObject({ soak: { resets: 0 }, promoted: true });
    const reads = base();
    reads[2] = read(3, "pr", 7, 0, { before_sha: "c".repeat(40), before_resets: 9 });
    expect(promotable(reads).soak!.resets).toBe(0);
  });
  it("writes before_sha and before_resets from a result's before, and validates a result without one", async () => {
    const p = await world();
    const run = (id: number, extra: Partial<HilResult>) => ({ ...hilRun(id, "pass", extra) });
    await takeResult(p, at, run(1, { before: { firmware_sha: R, resets: 3 } }), { sha: R, pr: null });
    await takeResult(p, at, run(2, {}), { sha: R, pr: null });
    expect(await readHilReads(p)).toMatchObject([{ before_sha: R, before_resets: 3 }, { before_sha: null, before_resets: null }]);
    expect(parseHil(JSON.stringify(hilResult("pass"))).ok).toBe(true);
    expect(parseHil(JSON.stringify({ ...hilResult("pass"), before: { firmware_sha: R } })).ok).toBe(false);
  });
});
