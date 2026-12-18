import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Octokit } from "octokit";
import { describe, expect, it } from "vitest";
import { applyResult, confirmBoardBack, markBricked, readBoard } from "../src/firmware/board.ts";
import { failureLines, parseHil, readHilReads, takeResult, type HilRead, type HilResult } from "../src/firmware/hil.ts";
import { criteria } from "../src/firmware/promote.ts";
import { derive, type FirmwareRelease } from "../src/firmware/releases.ts";
import { defaultConfigPath, loadConfig } from "../src/config.ts";
import { validate } from "../src/schema/validate.ts";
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

describe("the deployed firmware.paths (spec 291 AC-3, AC-5)", () => {
  const paths = loadConfig(defaultConfigPath).firmware!.paths;
  const spec = (p: string) => `## Interfaces and files\n\n- \`${p}\`\n`;
  const yes = ["tools/hil/src/run.ts", ".github/workflows/hil.yml", "backend/crates/relay/src/lib.rs", "backend/Cargo.lock"];
  const no = ["tools/scheduler/src/config.ts", ".github/workflows/ci.yml", "backend/Cargo.toml", "backend/crates/api/src/lib.rs"];
  it("makes a firmware PR of each of the five globs and of nothing else", () => {
    for (const p of ["firmware/main/app_main.c", ...yes]) expect(isFirmwarePr([p], paths), p).toBe(true);
    expect(isFirmwarePr([...no, "agents/scheduler.yaml"], paths)).toBe(false);
  });
  it("makes a spec naming the paths firmware work, and not the others", () => {
    for (const p of [...yes, "tools/hil/"]) expect(specNamesFirmware(spec(p), paths), p).toBe(true);
    for (const p of no) expect(specNamesFirmware(spec(p), paths), p).toBe(false);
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

describe("a soak's count is the largest one read for its image (spec 255 AC-5, AC-6)", () => {
  const R = "r".repeat(40);
  const hour = (h: number) => new Date(Date.parse("2026-12-01T00:00:00Z") + h * 3600_000).toISOString();
  const read = (id: number, kind: HilRead["kind"], h: number, resets: number | null, extra: Partial<HilRead> = {}): HilRead => ({
    check_run_id: id, sha: kind === "main" ? R : "p".repeat(40), kind, conclusion: "success", completed_at: hour(h), outcome: "pass", firmware_sha: R, resets, ...extra,
  });
  const release = (): FirmwareRelease => ({ tag: "v1", sha: R, published_at: hour(0), channel: "beta", hil: null, soak: null, promoted_at: null, promoted_by: null, demoted_at: null, criteria: null });
  const run = (reads: HilRead[], now = 18) => {
    const d = derive(release(), reads);
    const c = criteria({ release: { ...release(), ...d }, releases: [], soakMs: 12 * 3600_000, board: "ok", boardLeftOk: false, descends: () => false });
    void now;
    return { resets: d.soak?.resets, promoted: Object.values(c).every(Boolean) };
  };
  const main = read(1, "main", 0, 0);

  it("case 1: a PR run's zero does not replace an earlier two", () => {
    expect(run([main, read(2, "soak", 6, 2), read(3, "pr", 7, 0), read(4, "soak", 12, 0), read(5, "soak", 18, 0)])).toEqual({ resets: 2, promoted: false });
  });
  it("case 2: a before read of one holds the build", () => {
    const reads = [main, read(2, "soak", 6, 0), read(3, "pr", 7, 0, { before_sha: R, before_resets: 1 }), read(4, "soak", 12, 0), read(5, "soak", 18, 0)];
    expect(run(reads)).toEqual({ resets: 1, promoted: false });
  });
  it("case 3: a before read of zero promotes", () => {
    const reads = [main, read(2, "soak", 6, 0), read(3, "pr", 7, 0, { before_sha: R, before_resets: 0 }), read(4, "soak", 12, 0), read(5, "soak", 18, 0)];
    expect(run(reads)).toEqual({ resets: 0, promoted: true });
  });
  it("case 4: an unknown or negative count is unknown", () => {
    expect(run([main, read(2, "soak", 6, -1), read(4, "soak", 12, 0)]).resets).toBeNull();
    expect(run([main, read(2, "soak", 6, 0), read(3, "pr", 7, 0, { before_sha: R, before_resets: null }), read(4, "soak", 12, 0)])).toEqual({ resets: null, promoted: false });
  });
  it("reads an entry without the new fields as null for both", () => {
    expect(run([main, read(2, "soak", 6, 0), read(4, "soak", 12, 0)]).resets).toBe(0);
  });
  it("validates a result with and without before, and writes before_sha and before_resets", async () => {
    const base = hilResult("pass");
    expect(validate("hil-result", base).ok).toBe(true);
    expect(validate("hil-result", { ...base, before: { firmware_sha: "a".repeat(40), resets: 3 } }).ok).toBe(true);
    expect(validate("hil-result", { ...base, before: { firmware_sha: null } }).ok).toBe(false);
    const p = await world();
    await takeResult(p, at, hilRun(21, "pass", { before: { firmware_sha: "b".repeat(40), resets: 3 } }), { sha: "a".repeat(40), pr: null });
    await takeResult(p, at, hilRun(22, "pass"), { sha: "a".repeat(40), pr: null });
    const e = await readHilReads(p);
    expect(e[0]).toMatchObject({ before_sha: "b".repeat(40), before_resets: 3 });
    expect(e[1]).toMatchObject({ before_sha: null, before_resets: null });
  });
  it("validates a rig result with cause and link, writes its entry and the event payload, and leaves the board ok (spec 276 AC-6, AC-8)", async () => {
    const link = { samples: 12, bytes_sent: 9000, bytes_retrans: 800, rtt_ms_max: 640, host: "wifi" as const, rssi: -68 };
    const rig = hilResult("rig", { link });
    expect(validate("hil-result", rig).ok).toBe(true);
    expect(validate("hil-result", { ...rig, tests: [{ ...rig.tests[0]!, cause: "rig" }] }).ok).toBe(false);
    expect(validate("hil-result", { ...rig, link: { ...link, host: "radio" } }).ok).toBe(false);
    const p = await world();
    await applyResult(p, at, hilResult("pass"), who);
    await takeResult(p, at, hilRun(31, "rig", { link }), { sha: "a".repeat(40), pr: 5 });
    expect((await readHilReads(p))[0]).toMatchObject({ outcome: "rig", conclusion: "failure" });
    expect((await readBoard(p)).status).toBe("ok");
    // A rig result is not a pass: it keeps a soak from being clean.
    expect(derive(release(), [main, read(2, "soak", 6, 0)]).soak?.clean).toBe(true);
    expect(derive(release(), [main, { ...read(2, "soak", 6, 0), outcome: "rig" }]).soak?.clean).toBe(false);
  });
});
