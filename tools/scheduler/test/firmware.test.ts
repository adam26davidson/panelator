import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Octokit } from "octokit";
import { describe, expect, it } from "vitest";
import { applyResult, confirmBoardBack, markBricked, readBoard } from "../src/firmware/board.ts";
import { firmwareHold } from "../src/firmware/tick.ts";
import { failedTests, failureCause, failureLines, parseHil, readHilReads, recordRerun, takeResult, type HilRead, type HilResult } from "../src/firmware/hil.ts";
import { criteria } from "../src/firmware/promote.ts";
import { derive, type FirmwareRelease } from "../src/firmware/releases.ts";
import { defaultConfigPath, loadConfig } from "../src/config.ts";
import { validate } from "../src/schema/validate.ts";
import { isFirmwarePr, specNamesFirmware } from "../src/firmware/paths.ts";
import { GitHubClient } from "../src/github/client.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { recordEvent } from "../src/events/store.ts";
import { hilResult, hilRun } from "./helpers/hil.ts";
import { mockGitHub, pageLink, type Route } from "./helpers/mock-github.ts";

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

describe("the deployed firmware.paths (spec 291 AC-3, AC-5; spec 394 AC-3, AC-4)", () => {
  const paths = loadConfig(defaultConfigPath).firmware!.paths;
  const spec = (p: string) => `## Interfaces and files\n\n- \`${p}\`\n`;
  const sources = [
    "firmware/main/app_main.c", "tools/hil/src/run.ts", ".github/workflows/hil.yml", "backend/crates/relay/src/lib.rs", "backend/Cargo.lock",
    "backend/crates/wire/src/lib.rs", "backend/Cargo.toml", "backend/build-relay-stub.sh", "sdk/rust/build-widgets.sh",
    "sdk/rust/panelator-widget/src/lib.rs", "sdk/conformance/golden/clock-default/frames.json", "widgets/clock/src/lib.rs",
    "Cargo.toml", "Cargo.lock", "rust-toolchain.toml", ".cargo/config.toml",
    "tools/hil/screens/clock.json", "tools/hil/board.json", "tools/hil/package.json", "tools/hil/rig-ca.pem", "tools/hil/tsconfig.json",
  ];
  const noPr = [
    "tools/scheduler/src/config.ts", ".github/workflows/ci.yml", "backend/crates/api/src/lib.rs", "backend/README.md",
    "backend/crates/server/Cargo.toml", "sdk/rust/test-host/src/main.rs", "sdk/rust/check.sh", "sdk/assemblyscript/package.json",
    "web/Cargo.toml", "pnpm-lock.yaml", "agents/scheduler.yaml",
    "tools/hil/test/workflows.test.ts", "tools/hil/test/fakes.ts", "tools/hil/test/fixtures/portal-frame.rgb",
  ];
  const noSpec = [
    "tools/scheduler/src/config.ts", ".github/workflows/ci.yml", "backend/crates/api/src/lib.rs", "backend/README.md",
    "sdk/rust/test-host/src/main.rs", "sdk/assemblyscript/package.json",
  ];
  it("makes a firmware PR of each source and of nothing left out", () => {
    for (const p of sources) expect(isFirmwarePr([p], paths), p).toBe(true);
    expect(isFirmwarePr(noPr, paths)).toBe(false);
    expect(isFirmwarePr([".github/workflows/ci.yml", "tools/hil/test/workflows.test.ts"], paths)).toBe(false);
  });
  it("covers every harness file outside its tests, and none of its tests (spec 564 AC-4)", () => {
    const root = join(import.meta.dirname, "..", "..", "..");
    const files = execFileSync("git", ["ls-files", "-z", "--", "tools/hil"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
    const tests = files.filter((f) => f.startsWith("tools/hil/test/"));
    const sourcesOfHarness = files.filter((f) => !f.startsWith("tools/hil/test/"));
    expect(tests.length).toBeGreaterThan(0);
    expect(sourcesOfHarness.length).toBeGreaterThan(0);
    for (const f of sourcesOfHarness) expect(isFirmwarePr([f], paths), `${f} needs a glob in both lists`).toBe(true);
    for (const f of tests) expect(isFirmwarePr([f], paths), `${f} is no firmware path`).toBe(false);
  });
  it("makes a spec naming the sources firmware work, and not the others", () => {
    for (const p of [...sources, "tools/hil/src/", "tools/hil/screens/", "widgets/", "widgets/clock/", "sdk/conformance/"]) expect(specNamesFirmware(spec(p), paths), p).toBe(true);
    for (const p of [...noSpec, "tools/hil/test/workflows.test.ts", "tools/hil/test/"]) expect(specNamesFirmware(spec(p), paths), p).toBe(false);
  });
});

describe("the board (spec 070 AC-4)", () => {
  const evs = (p: { events: string }) => readdirSync(p.events).filter((f) => f.endsWith(".jsonl")).map((f) => readFileSync(`${p.events}/${f}`, "utf8")).join("");
  const tm = (n: number) => new Date(at.getTime() + n * 60_000);
  it("follows results and never leaves bricked by one", async () => {
    const p = await world();
    expect((await readBoard(p)).status).toBe("unknown");
    await applyResult(p, at, tm(1), hilResult("absent"), who);
    expect((await readBoard(p)).status).toBe("absent");
    await applyResult(p, at, tm(2), hilResult("pass"), who);
    expect((await readBoard(p)).status).toBe("ok");
    await applyResult(p, at, tm(3), hilResult("bricked"), who);
    for (const [i, o] of (["bricked", "pass", "fail", "absent"] as const).entries()) await applyResult(p, at, tm(4 + i), hilResult(o), who);
    expect((await readBoard(p)).status).toBe("bricked");
    expect(await confirmBoardBack(p, at)).toEqual({ before: "bricked" });
    expect(await readBoard(p)).toMatchObject({ status: "ok", confirmed_by: "maintainer", confirmed_at: at.toISOString() });
    expect(await confirmBoardBack(p, at)).toEqual({ before: "ok" });
    await markBricked(p, at, "unplugged by hand");
    expect(await readBoard(p)).toMatchObject({ status: "bricked", reason: "unplugged by hand" });
  });
  it("leaves the file as it was for a stale result of each outcome (spec 295 AC-1)", async () => {
    const p = await world();
    await applyResult(p, at, tm(10), hilResult("pass"), who);
    const before = readFileSync(p.board, "utf8");
    const events = evs(p).length;
    for (const o of ["bricked", "absent", "pass", "fail", "rig"] as const) {
      for (const t of [tm(10), tm(5)]) {
        const r = await applyResult(p, tm(30), t, hilResult(o), who);
        expect(r).toMatchObject({ stale: true, did: "none" });
      }
    }
    expect(readFileSync(p.board, "utf8")).toBe(before);
    expect(evs(p).length).toBe(events);
  });
  it("moves only as_of for a newer result that agrees, and sets it for one that differs (spec 295 AC-1)", async () => {
    const p = await world();
    await applyResult(p, tm(1), tm(0), hilResult("absent"), who);
    expect(await readBoard(p)).toMatchObject({ status: "absent", since: tm(1).toISOString(), as_of: tm(0).toISOString() });
    const r = await applyResult(p, tm(9), tm(5), hilResult("absent"), { check_run_id: 99, pr: 7 });
    expect(r).toMatchObject({ stale: false, did: "as_of" });
    expect(await readBoard(p)).toMatchObject({ status: "absent", since: tm(1).toISOString(), as_of: tm(5).toISOString(), check_run_id: who.check_run_id, pr: who.pr });
    await applyResult(p, tm(20), tm(15), hilResult("pass"), who);
    expect(await readBoard(p)).toMatchObject({ status: "ok", since: tm(20).toISOString(), as_of: tm(15).toISOString() });
  });
  it("reads a board.json without as_of with its since, and no file with as_of null (spec 295 AC-1)", async () => {
    const p = await world();
    expect(await readBoard(p)).toMatchObject({ status: "unknown", as_of: null });
    writeFileSync(p.board, JSON.stringify({ status: "ok", since: tm(3).toISOString(), reason: null, check_run_id: null, pr: null, confirmed_at: null, confirmed_by: null }));
    expect((await readBoard(p)).as_of).toBe(tm(3).toISOString());
    expect((await applyResult(p, tm(9), tm(2), hilResult("absent"), who)).stale).toBe(true);
  });
  it("ends on the later run's status whichever result is read first (spec 295 AC-3)", async () => {
    for (const absentLater of [false, true]) {
      for (const absentFirst of [false, true]) {
        const p = await world();
        const items = [
          { o: "absent" as const, t: absentLater ? tm(2) : tm(1) },
          { o: "pass" as const, t: absentLater ? tm(1) : tm(2) },
        ];
        const order = absentFirst ? items : [...items].reverse();
        let n = 0;
        for (const i of order) await applyResult(p, tm(10 + n++), i.t, hilResult(i.o), who);
        expect((await readBoard(p)).status).toBe(absentLater ? "absent" : "ok");
        if (!absentLater && !absentFirst) expect(evs(p).includes('"to":"absent"')).toBe(false);
      }
    }
  });
});

describe("failed test names (spec 405 AC-4)", () => {
  it("joins the failed tests in order, and is null for none or an invalid output", () => {
    const t = (name: string, status: "pass" | "fail") => ({ name, status, duration_ms: 1 });
    const r: HilResult = { ...hilResult("fail"), tests: [t("a", "fail"), t("m", "pass"), t("b", "fail")] };
    expect(failedTests(parseHil(JSON.stringify(r)))).toBe("a, b");
    expect(failedTests(parseHil(JSON.stringify({ ...r, tests: [t("m", "pass")] })))).toBeNull();
    expect(failedTests(parseHil("{}"))).toBeNull();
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

describe("the lead of a HIL result's failed-check lines (spec 453 AC-1)", () => {
  const res = (extra: Partial<HilResult>): HilResult => ({
    ...hilResult("fail"),
    tests: [{ name: "a", status: "fail", duration_ms: 1, message: "m1" }, { name: "b", status: "pass", duration_ms: 1 }, { name: "c", status: "fail", duration_ms: 1 }],
    log: "l1\nl2\n", ...extra,
  });
  const p = (r: HilResult) => parseHil(JSON.stringify(r));
  it("names each failed test in order, an absent message as empty", () => {
    expect(failureCause(p(res({})))).toBe("a: m1\nc: ");
    expect(failureLines(p(res({})))).toBe("a: m1\nc: \nl1\nl2");
  });
  it("adds no line for a reason equal to a failed test's message, and one for a reason no test repeats", () => {
    expect(failureCause(p(res({ reason: "m1" })))).toBe("a: m1\nc: ");
    expect(failureCause(p(res({ reason: "board hung" })))).toBe("a: m1\nc: \nreason: board hung");
    expect(failureLines(p(res({ reason: "board hung" })))).toBe("a: m1\nc: \nreason: board hung\nl1\nl2");
  });
  it("gives the invalid line for an invalid output and the empty string for nothing failed", () => {
    expect(failureCause(parseHil("{}"))).toMatch(/^HIL result invalid: \//);
    expect(failureLines(parseHil("{}"))).toBe(failureCause(parseHil("{}")));
    const none = res({ tests: [] });
    expect(failureCause(p(none))).toBe("");
    expect(failureLines(p(none))).toBe("l1\nl2");
  });
});

describe("the read of a HIL result drops what the schema does not name (spec 423)", () => {
  const base = (): Record<string, any> => JSON.parse(JSON.stringify(hilResult("pass")));
  const withTests = (): Record<string, any> => ({ ...base(), tests: [{ name: "a", status: "pass", duration_ms: 1 }, { name: "b", status: "pass", duration_ms: 2 }] });
  const read = (o: unknown) => parseHil(JSON.stringify(o));

  it("drops an unknown property, at each depth, and lists it", () => {
    const b = base();
    expect(read({ ...b, extra: 1 })).toEqual({ ok: true, result: b, unread: ["/extra"] });
    expect(read({ ...b, board: { ...b.board, free_stack: 3 } })).toEqual({ ok: true, result: b, unread: ["/board/free_stack"] });
    const t = withTests();
    expect(read({ ...t, tests: t.tests.map((x: object) => ({ ...x, attempts: 2 })) })).toEqual({ ok: true, result: t, unread: ["/tests/attempts"] });
    expect(read({ ...b, x: { y: 1 } })).toEqual({ ok: true, result: b, unread: ["/x"] });
    const all = { ...t, extra: 1, x: { y: 1 }, board: { ...t.board, free_stack: 3 }, tests: t.tests.map((x: object) => ({ ...x, attempts: 2 })) };
    expect(read(all)).toEqual({ ok: true, result: t, unread: ["/board/free_stack", "/extra", "/tests/attempts", "/x"] });
    const bl = { ...b, before: { firmware_sha: null, resets: 0, q: 1 }, link: { samples: 1, bytes_sent: 1, bytes_retrans: 0, rtt_ms_max: null, host: "wifi", rssi: null, z: 1 } };
    expect(read(bl)).toMatchObject({ ok: true, unread: ["/before/q", "/link/z"] });
    expect(read({ ...b, toString: 1, constructor: 2 })).toEqual({ ok: true, result: b, unread: ["/constructor", "/toString"] });
    expect(read(b)).toEqual({ ok: true, result: b, unread: [] });
  });

  it("still refuses what the schema names", () => {
    const b = base();
    for (const text of ["nonsense", "[]", "1", "null"]) expect(parseHil(text).ok, text).toBe(false);
    const { sha: _s, ...noSha } = b;
    const bad: unknown[] = [noSha, { ...b, run_id: "x" }, { ...b, run_id: -1 }, { ...b, sha: "abc" }, { ...b, log: "x".repeat(32769) }, { ...b, outcome: "weird" },
      { ...b, tests: [{ name: "a", status: "fail", duration_ms: 1, cause: "rig" }] }, { ...b, board: "x", extra: 1 }, { ...b, tests: { a: 1 }, extra: 1 }];
    for (const o of bad) expect(read(o).ok, JSON.stringify(o).slice(0, 80)).toBe(false);
    const r = read({ ...b, outcome: "weird", extra: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).not.toContain("additional properties");
  });

  it("records the dropped names in the hil.result event, and nothing when none", async () => {
    const p = await world();
    const b = base();
    const dirty = { ...hilRun(21, "pass"), output_text: JSON.stringify({ ...b, extra: 1, board: { ...b.board, free_stack: 3 } }) };
    await takeResult(p, at, dirty, { sha: "a".repeat(40), pr: 5 });
    await takeResult(p, at, hilRun(22, "pass"), { sha: "a".repeat(40), pr: 5 });
    const evs = readdirSync(p.events).flatMap((f) => readFileSync(`${p.events}/${f}`, "utf8").trim().split("\n").map((l) => JSON.parse(l))).filter((e) => e.kind === "hil.result");
    expect(evs).toHaveLength(2);
    const { log: _l, ...clean } = b;
    expect(evs[0].payload).toEqual({ ...clean, unread: ["/board/free_stack", "/extra"] });
    expect(evs[1].payload).toEqual(clean);
    const reads = await readHilReads(p);
    const { check_run_id: _a, ...r0 } = reads[0]!;
    const { check_run_id: _b, ...r1 } = reads[1]!;
    expect(r0).toEqual(r1);
  });

  it("keeps the schema and the validator closed", () => {
    expect(validate("hil-result", { ...hilResult("pass"), extra: 1 }).ok).toBe(false);
    const found: object[] = [];
    const walk = (n: any): void => {
      if (!n || typeof n !== "object") return;
      if (n.properties) { found.push(n); expect(n.additionalProperties).toBe(false); }
      for (const v of Object.values(n.properties ?? {})) walk(v);
      walk(n.items);
    };
    walk(JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "schemas", "scheduler", "hil-result.json"), "utf8")));
    expect(found).toHaveLength(5);
  });
});

describe("the accepted re-run in a hil-read entry (spec 361 AC-1)", () => {
  const ref = { sha: "a".repeat(40), pr: 5 };

  it("validates an entry with and without rerun_at, and rejects one that is not a string", async () => {
    const p = await world();
    await takeResult(p, at, hilRun(41, "rig"), ref);
    const [entry] = await readHilReads(p);
    expect(entry).not.toHaveProperty("rerun_at");
    expect(validate("firmware-release", entry, "hil-read").ok).toBe(true);
    expect(validate("firmware-release", { ...entry, rerun_at: at.toISOString() }, "hil-read").ok).toBe(true);
    for (const rerun_at of [null, 1]) expect(validate("firmware-release", { ...entry, rerun_at }, "hil-read").ok).toBe(false);
  });

  it("returns it on a first and a later read, and writes only that entry's field", async () => {
    const p = await world();
    expect((await takeResult(p, at, hilRun(41, "rig"), ref)).rerun_at).toBeNull();
    await takeResult(p, at, hilRun(42, "pass"), ref);
    const before = await readHilReads(p);
    const accepted = new Date("2026-12-02T03:04:05Z");
    await recordRerun(p, 41, accepted);
    expect(await readHilReads(p)).toEqual([{ ...before[0], rerun_at: accepted.toISOString() }, before[1]]);
    expect(await takeResult(p, at, hilRun(41, "rig"), ref)).toMatchObject({ seen: true, rerun_at: accepted.toISOString() });
    expect(await takeResult(p, at, hilRun(42, "pass"), ref)).toMatchObject({ seen: true, rerun_at: null });
  });

  it("fails on a check run that has no entry", async () => {
    const p = await world();
    await expect(recordRerun(p, 99, at)).rejects.toThrow("no entry for check run 99");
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
    expect(await c.checkRunsNamed("s", "hil")).toEqual([{ id: 3, status: "completed", conclusion: "success", completed_at: "t", html_url: "u", output_text: "x", started_at: null, details_url: null }]);
    expect(await c.listReleases()).toEqual([{ tag_name: "firmware-v1", prerelease: true, draft: false, published_at: "t" }]);
    expect(await c.tagCommit("firmware-v1")).toBe("c1");
    await c.setReleasePrerelease("firmware-v1", false);
    expect(gh.calls.at(-1)).toMatchObject({ method: "PATCH", body: { prerelease: false } });
    expect(gh.unmatched).toEqual([]);
  }, 20000);
});

describe("workflowRuns (spec 290 AC-1)", () => {
  const run = (id: number, extra: Record<string, unknown> = {}) => ({ id, head_sha: `s${id}`, head_branch: "main", event: "push", status: "completed", run_attempt: 1, run_started_at: "t0", updated_at: "t1", ...extra });
  const client = (routes: Route[]) => {
    const gh = mockGitHub(routes);
    return { gh, c: new GitHubClient(new Octokit({ auth: "x", request: { fetch: gh.fetch } }), "o/r") };
  };
  const pages = (all: ReturnType<typeof run>[]): Route => ({
    method: "GET", path: /\/actions\/workflows\/([^/]+)\/runs$/,
    reply: (_m, _b, url) => {
      const page = Number(url.searchParams.get("page") ?? "1");
      return { body: { total_count: all.length, workflow_runs: all.slice((page - 1) * 100, page * 100) }, headers: pageLink(url, page, Math.ceil(all.length / 100)) };
    },
  });

  it("returns every run of more than 1,000, with the old one on the last page, and sends no search filter", async () => {
    const all = Array.from({ length: 1150 }, (_, i) => run(i + 1));
    const { gh, c } = client([pages(all)]);
    const runs = await c.workflowRuns("hil.yml");
    expect(runs).toHaveLength(1150);
    expect(runs.some((r) => r.id === 1150)).toBe(true);
    expect(gh.calls).toHaveLength(12);
    for (const call of gh.calls) {
      const u = new URL(call.url, "https://x");
      expect(u.pathname).toBe("/repos/o/r/actions/workflows/hil.yml/runs");
      expect([...u.searchParams.keys()].filter((k) => k !== "page")).toEqual(["per_page"]);
      expect(u.searchParams.get("per_page")).toBe("100");
    }
  }, 20000);

  it("uses the configured workflow name and returns all events and statuses with every field", async () => {
    const all = [run(1, { event: "schedule", status: "queued" }), run(2, { event: "pull_request", head_branch: "x", status: "in_progress", run_attempt: 2 }), run(3, { event: "workflow_dispatch" })];
    const { gh, c } = client([pages(all)]);
    const runs = await c.workflowRuns("other.yml");
    expect(gh.calls[0]!.url).toContain("/workflows/other.yml/runs");
    expect(runs.map((r) => [r.event, r.status, r.run_attempt])).toEqual([["schedule", "queued", 1], ["pull_request", "in_progress", 2], ["workflow_dispatch", "completed", 1]]);
    expect(runs[1]).toEqual({ id: 2, head_sha: "s2", head_branch: "x", event: "pull_request", status: "in_progress", run_attempt: 2, run_started_at: "t0", updated_at: "t1", conclusion: null });
  });

  it("returns [] for an empty listing and for a 404, and rejects when a later page fails", async () => {
    expect(await client([pages([])]).c.workflowRuns("hil.yml")).toEqual([]);
    expect(await client([{ method: "GET", path: /\/runs$/, reply: () => ({ status: 404, body: { message: "Not Found" } }) }]).c.workflowRuns("hil.yml")).toEqual([]);
    const all = Array.from({ length: 250 }, (_, i) => run(i + 1));
    const failing: Route = { method: "GET", path: /\/runs$/, reply: (m, b, url) => (url.searchParams.get("page") === "2" ? { status: 422, body: { message: "bad" } } : pages(all).reply(m, b, url)) };
    await expect(client([failing]).c.workflowRuns("hil.yml")).rejects.toMatchObject({ status: 422 });
  });

  it("lists named check runs across two pages", async () => {
    const mk = (id: number) => ({ id, name: "hil", status: "completed", conclusion: "success", completed_at: "t", html_url: "u", output: { text: "x" } });
    const all = Array.from({ length: 130 }, (_, i) => mk(i + 1));
    const { c } = client([{ method: "GET", path: /\/check-runs$/, reply: (_m, _b, url) => {
      const page = Number(url.searchParams.get("page") ?? "1");
      return { body: { total_count: 130, check_runs: all.slice((page - 1) * 100, page * 100) }, headers: pageLink(url, page, 2) };
    } }]);
    expect(await c.checkRunsNamed("s", "hil")).toHaveLength(130);
  });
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
  it("records before in the hil.result event and refuses a wrongly shaped before (spec 561 AC-2, AC-3)", async () => {
    const p = await world();
    const before = { firmware_sha: "c".repeat(40), resets: 3 };
    await takeResult(p, at, hilRun(41, "pass", { before }), { sha: "a".repeat(40), pr: null });
    await takeResult(p, at, hilRun(42, "pass"), { sha: "a".repeat(40), pr: null });
    const evs = readdirSync(p.events).flatMap((f) => readFileSync(`${p.events}/${f}`, "utf8").trim().split("\n").map((l) => JSON.parse(l))).filter((e) => e.kind === "hil.result");
    expect(evs).toHaveLength(2);
    const { log: _l, ...plain } = hilResult("pass");
    expect(evs[0].payload).toEqual({ ...plain, before });
    expect(evs[1].payload).toEqual(plain);
    expect("before" in evs[1].payload).toBe(false);
    const rec = (b: unknown) => recordEvent(p, { at: at.toISOString(), kind: "hil.result", payload: { ...plain, before: b } } as never);
    await expect(rec({ firmware_sha: null })).rejects.toThrow("invalid hil.result event");
    await expect(rec({ firmware_sha: null, resets: "3" })).rejects.toThrow("invalid hil.result event");
    await expect(rec({ firmware_sha: null, resets: null, extra: 1 })).rejects.toThrow("invalid hil.result event");
    await expect(rec({ firmware_sha: null, resets: null })).resolves.toMatchObject({ kind: "hil.result" });
  });
  it("validates a rig result with cause and link, writes its entry and the event payload, and leaves the board ok (spec 276 AC-6, AC-8)", async () => {
    const link = { samples: 12, bytes_sent: 9000, bytes_retrans: 800, rtt_ms_max: 640, host: "wifi" as const, rssi: -68 };
    const rig = hilResult("rig", { link });
    expect(validate("hil-result", rig).ok).toBe(true);
    expect(validate("hil-result", { ...rig, tests: [{ ...rig.tests[0]!, cause: "rig" }] }).ok).toBe(false);
    expect(validate("hil-result", { ...rig, link: { ...link, host: "radio" } }).ok).toBe(false);
    const p = await world();
    await applyResult(p, at, at, hilResult("pass"), who);
    await takeResult(p, at, hilRun(31, "rig", { link }), { sha: "a".repeat(40), pr: 5 });
    expect((await readHilReads(p))[0]).toMatchObject({ outcome: "rig", conclusion: "failure" });
    expect((await readBoard(p)).status).toBe("ok");
    // A rig result is not a pass: it keeps a soak from being clean.
    expect(derive(release(), [main, read(2, "soak", 6, 0)]).soak?.clean).toBe(true);
    expect(derive(release(), [main, { ...read(2, "soak", 6, 0), outcome: "rig" }]).soak?.clean).toBe(false);
  });
});

describe("a soak read that saw no status line counts against the release (spec 421 AC-2)", () => {
  const R = "c".repeat(40);
  const H = "d".repeat(40);
  const P = "e".repeat(40);
  const hour = (h: number) => new Date(Date.parse("2026-12-01T00:00:00Z") + h * 3600_000).toISOString();
  const release = (): FirmwareRelease => ({ tag: "v1", sha: R, published_at: hour(0), channel: "beta", hil: null, soak: null, promoted_at: null, promoted_by: null, demoted_at: null, criteria: null });
  const common: HilRead[] = [
    { check_run_id: 1, sha: R, kind: "main", conclusion: "success", completed_at: hour(0), outcome: "pass", firmware_sha: R, resets: 0 },
    { check_run_id: 2, sha: H, kind: "soak", conclusion: "success", completed_at: hour(6), outcome: "pass", firmware_sha: R, resets: 0 },
    { check_run_id: 3, sha: H, kind: "soak", conclusion: "success", completed_at: hour(12), outcome: "pass", firmware_sha: R, resets: 0 },
  ];
  const literal = {
    outcome: "fail", kind: "soak", sha: H, run_id: 77,
    board: { status: "ok", firmware_sha: R, uptime_s: null, resets: null, free_heap: null, free_psram: null },
    tests: [{ name: "status-line", status: "fail", duration_ms: 20000, message: `no status line within 20 s; board.firmware_sha names the last-good image ${R}, the image the harness last put on the board` }],
    log: "serial tail",
  };
  const soakClean = (reads: HilRead[]) => {
    const d = derive(release(), reads);
    const c = criteria({ release: { ...release(), ...d }, releases: [], soakMs: 12 * 3600_000, board: "ok", boardLeftOk: false, descends: () => false });
    return { d, soak_clean: c.soak_clean };
  };
  it("case 1: the result validates and its entry names the release's image", async () => {
    expect(validate("hil-result", literal).ok).toBe(true);
    const p = await world();
    await takeResult(p, at, { id: 50, status: "completed", conclusion: "failure", completed_at: hour(18), html_url: null, output_text: JSON.stringify(literal) }, { sha: H, pr: null });
    const e = await readHilReads(p);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ kind: "soak", outcome: "fail", firmware_sha: R, resets: null });
  });
  it("case 2: the soak is unclean and soak_clean is false", () => {
    const fail: HilRead = { check_run_id: 4, sha: H, kind: "soak", conclusion: "failure", completed_at: hour(18), outcome: "fail", firmware_sha: R, resets: null };
    const { d, soak_clean } = soakClean([...common, fail]);
    expect(d.soak).toEqual({ started_at: hour(0), results: 3, last_at: hour(18), resets: null, clean: false });
    expect(soak_clean).toBe(false);
  });
  it("case 3: a build-failed pr entry leaves the count unknown and holds the release", () => {
    const fail: HilRead = { check_run_id: 4, sha: P, kind: "pr", conclusion: "failure", completed_at: hour(18), outcome: "fail", firmware_sha: R, resets: null };
    const { d, soak_clean } = soakClean([...common, fail]);
    expect(d.soak?.resets).toBeNull();
    expect(soak_clean).toBe(false);
  });
});

describe("a soak is unclean only for a run that judged its own image (spec 420 AC-1)", () => {
  const R = "r".repeat(40);
  const P = "p".repeat(40);
  const B = "b".repeat(40);
  const hour = (h: number) => new Date(Date.parse("2026-12-01T00:00:00Z") + h * 3600_000).toISOString();
  const entry = (id: number, kind: HilRead["kind"], sha: string, h: number, extra: Partial<HilRead> = {}): HilRead => ({
    check_run_id: id, sha, kind, conclusion: "success", completed_at: hour(h), outcome: "pass", firmware_sha: R, resets: 0, ...extra,
  });
  const release = (): FirmwareRelease => ({ tag: "v1", sha: R, published_at: hour(0), channel: "beta", hil: null, soak: null, promoted_at: null, promoted_by: null, demoted_at: null, criteria: null });
  const hil = entry(1, "main", R, 0);
  const soaks = (over: Record<number, Partial<HilRead>> = {}) => [6, 12, 18].map((h) => entry(10 + h, "soak", P, h, over[h] ?? {}));
  const derived = (reads: HilRead[]) => {
    const d = derive(release(), reads);
    const c = criteria({ release: { ...release(), ...d }, releases: [], soakMs: 12 * 3600_000, board: "ok", boardLeftOk: false, descends: () => false });
    return { soak: d.soak, c };
  };
  const failing = (kind: HilRead["kind"], sha: string, outcome: HilRead["outcome"]) => entry(2, kind, sha, 7, { outcome, conclusion: "failure" });

  it("case 1: a failing pr run on another commit leaves the soak clean", () => {
    const { soak, c } = derived([hil, failing("pr", P, "fail"), ...soaks()]);
    expect(soak).toEqual({ started_at: hour(0), results: 4, last_at: hour(18), resets: 0, clean: true });
    expect(Object.values(c).every(Boolean)).toBe(true);
    const alone = derived([hil, failing("pr", P, "fail")]);
    expect(alone.soak?.results).toBe(1);
    expect(alone.soak?.clean).toBe(true);
  });
  it("case 2: a rig pr run, or a failing main run on another commit, leaves it clean", () => {
    expect(derived([hil, failing("pr", P, "rig"), ...soaks()]).soak?.clean).toBe(true);
    expect(derived([hil, failing("main", B, "fail"), ...soaks()]).soak?.clean).toBe(true);
  });
  it("case 3: a failing or rig soak entry makes it unclean", () => {
    for (const outcome of ["fail", "rig"] as const) {
      const r = derived([hil, ...soaks({ 12: { outcome, conclusion: "failure" } })]);
      expect(r.soak?.clean).toBe(false);
      expect(r.c.soak_clean).toBe(false);
    }
  });
  it("case 4: a failing run of the release's own commit makes it unclean", () => {
    expect(derived([hil, failing("main", R, "fail"), ...soaks()]).soak?.clean).toBe(false);
    expect(derived([hil, failing("pr", R, "fail"), ...soaks()]).soak?.clean).toBe(false);
  });
  it("case 5: the board fields of an entry that does not judge the image still count", () => {
    const r = derived([hil, { ...failing("pr", P, "fail"), resets: 1 }, ...soaks()]);
    expect(r.soak?.clean).toBe(true);
    expect(r.soak?.resets).toBe(1);
    expect(r.c.soak_clean).toBe(false);
  });
});

describe("firmwareHold counts only trusted PRs on a branch of this repository (spec 297 AC-2)", () => {
  const authors = ["app[bot]", "maint"];
  const pr = (number: number, ref: string, login: string | null, head: number | null) => ({
    number, user: login === null ? null : { login }, head: { ref, repo: head === null ? null : { id: head } }, base: { repo: { id: 1 } },
  });
  const prs = [
    pr(101, "issue-1", "app[bot]", 1), pr(102, "spec-2", "app[bot]", 1), pr(103, "design-3", "app[bot]", 1), pr(104, "issue-4", "maint", 1),
    pr(105, "issue-5", "stranger", 2), pr(106, "issue-6", "stranger", 1), pr(107, "issue-7", "maint", 2), pr(108, "issue-8", "app[bot]", null),
    pr(109, "fix/9", "app[bot]", 1), pr(110, "issue-10", "app[bot]", 1),
  ];
  const served = () => {
    const gh = mockGitHub([
      { method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ body: prs }) },
      { method: "GET", path: /^\/repos\/o\/r\/pulls\/(\d+)\/files$/, reply: (_m, _b, u) => ({ body: [{ filename: u.pathname.includes("/pulls/110/") ? "web/a.ts" : "firmware/main/app_main.c", status: "modified" }] }) },
    ]);
    return { gh, c: new GitHubClient(new Octokit({ auth: "x", request: { fetch: gh.fetch } }), "o/r") };
  };
  for (const status of ["bricked", "absent"] as const) {
    it(`holds exactly issues 1 to 4 while the board is ${status}`, async () => {
      const paths = await world();
      await markBricked(paths, new Date("2026-12-01T00:00:00Z"), "x");
      if (status === "absent") writeFileSync(paths.board, JSON.stringify({ ...(await readBoard(paths)), status: "absent" }));
      const { c, gh } = served();
      const hold = await firmwareHold(paths, c, ["firmware/**"], authors);
      expect([...hold!.issues].sort()).toEqual([1, 2, 3, 4]);
      expect(gh.calls.map((x) => x.url).filter((u) => u.includes("/pulls/105/") || u.includes("/pulls/106/"))).toEqual([]);
    });
  }
  it("returns undefined and lists nothing while the board is ok or unknown", async () => {
    const paths = await world();
    const { c, gh } = served();
    expect(await firmwareHold(paths, c, ["firmware/**"], authors)).toBeUndefined();
    expect(gh.calls).toEqual([]);
  });
});
