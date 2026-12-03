import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Octokit } from "octokit";
import { describe, expect, it } from "vitest";
import { applyResult, confirmBoardBack, markBricked, readBoard, sendBoardAlert } from "../src/firmware/board.ts";
import { failureLines, parseHil, readHilReads, takeResult, type HilResult } from "../src/firmware/hil.ts";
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
