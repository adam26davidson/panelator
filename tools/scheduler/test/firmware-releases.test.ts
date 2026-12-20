import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Octokit } from "octokit";
import { describe, expect, it } from "vitest";
import { confirmBoardBack, markBricked, readBoard, sendBoardAlert } from "../src/firmware/board.ts";
import { readHilReads } from "../src/firmware/hil.ts";
import { LIST_EVERY_MS, readReleases, readStep, type ReleaseDeps } from "../src/firmware/releases.ts";
import { GitHubClient } from "../src/github/client.ts";
import type { HilCheckRun, WorkflowRun } from "../src/github/types.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { hilRoutes, workflowRun } from "./helpers/firmware.ts";
import { hilRun } from "./helpers/hil.ts";
import { mockGitHub } from "./helpers/mock-github.ts";
import { git, repoPair } from "./helpers/repo-pair.ts";

const CFG = { paths: ["firmware/**"], hil_check: "hil", hil_workflow: "hil.yml", release_tag_prefix: "firmware-v" };
const iso = (h: number) => new Date(Date.parse("2026-12-01T00:00:00Z") + h * 3_600_000).toISOString();

/** R (the beta image), A (a main head a soak run started on) and B (a later head); a settable clock and a rebuildable client. */
async function world() {
  const pair = repoPair();
  const commit = (name: string) => {
    writeFileSync(join(pair.repo, name), name);
    git(pair.repo, "add", "-A");
    git(pair.repo, "commit", "-q", "-m", name);
    git(pair.repo, "push", "-q", "origin", "main");
    return git(pair.repo, "rev-parse", "HEAD").trim();
  };
  const R = commit("r");
  const paths = statePaths(mkdtempSync(join(tmpdir(), "rel-")));
  await ensureStateDirs(paths);
  const checks: Record<string, HilCheckRun[]> = {};
  const wruns: WorkflowRun[] = [];
  const published: { tag_name: string; prerelease: boolean; draft: boolean; published_at: string }[] = [];
  const tags: Record<string, string> = {};
  let failCheck: string | null = null;
  let failRuns = false;
  const mock = () => mockGitHub([
    { method: "GET", path: /\/releases$/, reply: () => ({ body: published }) },
    { method: "GET", path: /\/git\/ref\/tags\/(.+)$/, reply: (m) => ({ body: { object: { type: "commit", sha: tags[m[1]!] } } }) },
    { method: "GET", path: /\/commits\/([0-9a-f]+)\/check-runs$/, reply: (m, _b, url, h) => (failCheck === m[1] ? { status: 422, body: { message: "x" } } : hilRoutes((s) => checks[s] ?? [])[1]!.reply(m, null, url, h)) },
    { method: "GET", path: /\/runs$/, reply: (m, b, url, h) => (failRuns ? { status: 422, body: { message: "x" } } : hilRoutes(() => [], () => wruns)[0]!.reply(m, b, url, h)) },
  ]);
  let gh = mock();
  let client = new GitHubClient(new Octokit({ auth: "x", request: { fetch: gh.fetch } }), "o/r");
  let now = Date.parse("2026-12-10T00:00:00Z");
  const deps = (): ReleaseDeps => ({ cfg: CFG, paths, gh: client, repoDir: pair.repo, now: () => new Date(now), log: () => {}, fetchOrigin: async () => void git(pair.repo, "fetch", "-q", "origin") });
  return {
    pair, paths, R, commit, checks, wruns, published,
    get calls() { return gh.calls; },
    publish: (tag: string, sha: string) => { tags[tag] = sha; published.push({ tag_name: tag, prerelease: true, draft: false, published_at: iso(0) }); },
    /** A restart: new client (so no in-process record), same state. */
    restart: () => { gh = mock(); client = new GitHubClient(new Octokit({ auth: "x", request: { fetch: gh.fetch } }), "o/r"); },
    read: async (advanceMs = LIST_EVERY_MS + 1000) => { now += advanceMs; return readStep(deps()); },
    advance: (ms: number) => { now += ms; },
    failCheckOn: (s: string | null) => { failCheck = s; },
    failRuns: (v: boolean) => { failRuns = v; },
    mark: () => gh.calls.length,
    listed: (from = 0) => gh.calls.slice(from).filter((c) => c.url.includes("/check-runs")).map((c) => /commits\/([0-9a-f]+)\//.exec(c.url)![1]!),
  };
}

const soak = (id: number, firmware: string, at: number, extra = {}, outcome: "pass" | "absent" | "bricked" | "fail" = "pass") =>
  hilRun(id, outcome, { kind: "soak", ...extra }, iso(at), { firmware_sha: firmware });
const mainRun = (id: number, sha: string, at: number) => hilRun(id, "pass", { kind: "main", sha }, iso(at), { firmware_sha: sha });

describe("the release read step reads former main heads (spec 290)", () => {
  it("queries a former head found on a late page of a history over 1,000 runs, once, with no filter, and ignores PR and other-branch runs", async () => {
    const w = await world();
    const A = w.commit("a"); w.commit("b");
    for (let i = 0; i < 1100; i++) w.wruns.push(workflowRun(1000 + i, "f".repeat(39) + "0", { updated_at: "2026-11-01T00:00:00Z", run_started_at: "2026-11-01T00:00:00Z" }));
    w.wruns.push(workflowRun(1, A, { event: "push", status: "in_progress" }), workflowRun(2, A, { event: "workflow_dispatch", status: "in_progress" }));
    w.wruns.push(workflowRun(3, "c".repeat(40), { event: "pull_request" }), workflowRun(4, "d".repeat(40), { event: "workflow_dispatch", head_branch: "x" }));
    w.publish("firmware-v1", w.R);
    w.wruns.push(workflowRun(5, w.R, { status: "in_progress" }));
    await w.read();
    const listed = w.listed();
    expect(listed.filter((s) => s === A)).toHaveLength(1);
    expect(listed.filter((s) => s === w.R)).toHaveLength(1);
    expect(listed).not.toContain("c".repeat(40));
    expect(listed).not.toContain("d".repeat(40));
    for (const c of w.calls.filter((c) => c.url.includes("/actions/"))) {
      expect(c.url).toMatch(/^\/repos\/o\/r\/actions\/workflows\/hil\.yml\/runs\?/);
      expect([...new URL(c.url, "https://x").searchParams.keys()].filter((k) => k !== "page")).toEqual(["per_page"]);
    }
  }, 60_000);

  it("consumes a soak result on a former head once, as R's soak, across a restart and a repeated read (AC-4)", async () => {
    const w = await world();
    w.publish("firmware-v1", w.R);
    w.checks[w.R] = [mainRun(1, w.R, 0)];
    const A = w.commit("a");
    w.wruns.push(workflowRun(10, A, { status: "queued" }));
    await w.read(); // before A's check exists
    w.commit("b");
    w.checks[A] = [{ ...soak(2, w.R, 13, { sha: A }), status: "in_progress", conclusion: null, completed_at: null }];
    w.wruns[0] = workflowRun(10, A, { status: "in_progress" });
    await w.read(); // pending
    w.commit("c");
    w.checks[A] = [soak(2, w.R, 13, { sha: A })];
    w.wruns[0] = workflowRun(10, A, { updated_at: iso(14), run_started_at: iso(12) });
    w.restart();
    await w.read(); // completed
    const reads = await readHilReads(w.paths);
    expect(reads.filter((e) => e.check_run_id === 2)).toEqual([expect.objectContaining({ sha: A, firmware_sha: w.R })]);
    expect((await readReleases(w.paths))[0]).toMatchObject({ soak: { results: 1, clean: true } });
    w.restart();
    await w.read();
    await w.read();
    expect((await readHilReads(w.paths)).filter((e) => e.check_run_id === 2)).toHaveLength(1);
  }, 60_000);

  it("counts the soak toward R when its release is published only later, and one more result does not promote", async () => {
    const w = await world();
    const A = w.commit("a"); w.commit("b");
    w.checks[w.R] = [mainRun(1, w.R, 0)];
    w.checks[A] = [soak(2, w.R, 13, { sha: A }), soak(3, w.R, 25, { sha: A })];
    w.wruns.push(workflowRun(10, A));
    await w.read();
    w.publish("firmware-v1", w.R);
    await w.read();
    const [rel] = await readReleases(w.paths);
    expect(rel).toMatchObject({ soak: { results: 2, resets: 0, clean: true }, promoted_at: null, channel: "beta" });
  }, 60_000);

  it("lists a run seen in progress and completed at the next read, even when updated_at has not moved", async () => {
    const w = await world();
    const A = w.commit("a"); w.commit("b");
    w.wruns.push(workflowRun(10, A, { status: "in_progress", updated_at: iso(1) }));
    await w.read();
    let m = w.mark();
    w.wruns[0] = workflowRun(10, A, { status: "completed", updated_at: iso(1) });
    w.checks[A] = [soak(2, w.R, 1, { sha: A })];
    await w.read();
    expect(w.listed(m)).toContain(A);
    m = w.mark();
    await w.read();
    expect(w.listed(m)).not.toContain(A);
  }, 60_000);

  it("lists a rerun of an old workflow and consumes its new check", async () => {
    const w = await world();
    const A = w.commit("a"); w.commit("b");
    w.wruns.push(workflowRun(10, A));
    w.checks[A] = [soak(2, w.R, 1, { sha: A })];
    await w.read();
    const m = w.mark();
    await w.read();
    expect(w.listed(m)).not.toContain(A);
    w.wruns[0] = workflowRun(10, A, { run_attempt: 2, updated_at: iso(30), run_started_at: iso(29) });
    w.checks[A]!.push(soak(3, w.R, 30, { sha: A }));
    await w.read();
    expect((await readHilReads(w.paths)).map((e) => e.check_run_id).sort()).toEqual([2, 3]);
  }, 60_000);

  it("after a restart lists no fully read old head, but one rerun after its newest entry, an unread later one and an unfinished one", async () => {
    const w = await world();
    const heads: string[] = [];
    for (let i = 0; i < 8; i++) heads.push(w.commit(`h${i}`));
    w.commit("tip");
    // Five read heads: each run's updated_at is later than its check's completed_at.
    heads.slice(0, 5).forEach((h, i) => {
      w.checks[h] = [soak(20 + i, w.R, i + 0.5, { sha: h })];
      w.wruns.push(workflowRun(100 + i, h, { run_started_at: iso(i), updated_at: iso(i + 1) }));
    });
    await w.read();
    w.restart();
    // 4: rerun started after its newest entry; 5: unread, finished after the newest recorded result; 6: unfinished.
    w.wruns[4] = workflowRun(104, heads[4]!, { run_attempt: 2, run_started_at: iso(10), updated_at: iso(11) });
    w.wruns.push(workflowRun(200, heads[5]!, { run_started_at: iso(10), updated_at: iso(12) }));
    w.wruns.push(workflowRun(201, heads[6]!, { status: "in_progress", run_started_at: iso(10), updated_at: iso(12) }));
    // 7: unread, finished before the newest recorded result: not recovered after a restart.
    w.wruns.push(workflowRun(202, heads[7]!, { run_started_at: iso(0), updated_at: iso(0.2) }));
    const m = w.mark();
    await w.read();
    const listed = w.listed(m);
    expect(listed.filter((s) => heads.slice(0, 4).includes(s))).toEqual([]);
    expect(listed).toEqual(expect.arrayContaining([heads[4]!, heads[5]!, heads[6]!]));
    expect(listed).not.toContain(heads[7]);
  }, 60_000);

  it("consumes a failed soak on a former head as R's unclean soak, once", async () => {
    const w = await world();
    w.publish("firmware-v1", w.R);
    w.checks[w.R] = [mainRun(1, w.R, 0)];
    const A = w.commit("a"); w.commit("b");
    w.wruns.push(workflowRun(10, A));
    w.checks[A] = [soak(2, w.R, 13, { sha: A }, "fail")];
    await w.read();
    await w.read();
    expect((await readHilReads(w.paths)).filter((e) => e.check_run_id === 2)).toEqual([expect.objectContaining({ sha: A, firmware_sha: w.R })]);
    expect((await readReleases(w.paths))[0]).toMatchObject({ soak: { results: 1, clean: false } });
  }, 60_000);

  it("reports a failed check listing, still reads the head, and consumes the former head on the next read", async () => {
    const w = await world();
    const A = w.commit("a"); const B = w.commit("b");
    w.wruns.push(workflowRun(10, A));
    w.checks[B] = [mainRun(1, B, 0)];
    w.checks[A] = [soak(2, w.R, 5, { sha: A })];
    w.failCheckOn(A);
    await expect(w.read()).rejects.toBeTruthy();
    expect((await readHilReads(w.paths)).map((e) => e.check_run_id)).toEqual([1]);
    w.failCheckOn(null);
    await w.read();
    expect((await readHilReads(w.paths)).map((e) => e.check_run_id)).toEqual([1, 2]);
  }, 60_000);

  it("reports a workflow-listing failure, still reads the head and beta SHAs, and finds the former head later", async () => {
    const w = await world();
    w.publish("firmware-v1", w.R);
    const A = w.commit("a"); w.commit("b");
    w.wruns.push(workflowRun(10, A));
    w.checks[w.R] = [mainRun(1, w.R, 0)];
    w.checks[A] = [soak(2, w.R, 13, { sha: A })];
    w.failRuns(true);
    await expect(w.read()).rejects.toBeTruthy();
    expect((await readHilReads(w.paths)).map((e) => e.check_run_id)).toEqual([1]);
    w.failRuns(false);
    await w.read();
    expect((await readHilReads(w.paths)).map((e) => e.check_run_id)).toEqual([1, 2]);
  }, 60_000);

  it("keeps the head and beta lookups when the workflow history is empty", async () => {
    const w = await world();
    const B = w.commit("b");
    w.checks[B] = [mainRun(1, B, 0)];
    await w.read();
    expect((await readHilReads(w.paths)).map((e) => e.check_run_id)).toEqual([1]);
  }, 60_000);

  it("applies results of several SHAs oldest first (ties by ID), skips a repeated or already consumed ID, and records an invalid output once", async () => {
    const w = await world();
    const A = w.commit("a"); const B = w.commit("b"); const C = w.commit("c");
    w.wruns.push(workflowRun(10, A), workflowRun(11, B));
    w.checks[C] = [soak(9, w.R, 5, { sha: C }, "absent")];
    w.checks[B] = [soak(8, w.R, 2, { sha: B }), soak(5, w.R, 4, { sha: B }), { ...soak(6, w.R, 4), output_text: "not json" }];
    w.checks[A] = [soak(7, w.R, 1, { sha: A }), soak(5, w.R, 4, { sha: A })];
    await w.read();
    const reads = await readHilReads(w.paths);
    expect(reads.map((e) => e.check_run_id)).toEqual([7, 8, 5, 6, 9]);
    expect(reads.find((e) => e.check_run_id === 6)).toMatchObject({ outcome: null });
    expect((await readBoard(w.paths)).status).toBe("absent");
    w.restart();
    await w.read();
    expect(await readHilReads(w.paths)).toHaveLength(5);
  }, 60_000);

  it("applies absent and bricked results on a former head with no beta release, once", async () => {
    const w = await world();
    const A = w.commit("a"); w.commit("b");
    w.wruns.push(workflowRun(10, A));
    w.checks[A] = [soak(2, w.R, 1, { sha: A }), hilRun(3, "bricked", { kind: "soak", sha: A }, iso(2), { firmware_sha: null })];
    await w.read();
    expect((await readBoard(w.paths)).status).toBe("bricked");
    const events = readFileSyncJsonl(w.paths.events);
    expect(events.filter((e) => e.kind === "hil.result")).toHaveLength(2);
    await w.read();
    expect(readFileSyncJsonl(w.paths.events).filter((e) => e.kind === "hil.result")).toHaveLength(2);
  }, 60_000);

  for (const outcome of ["bricked", "absent"] as const) {
    it(`does not put the board back on hold by a ${outcome} soak result that completed before board back (spec 295 AC-2)`, async () => {
      for (const after of [false, true]) {
        const w = await world();
        const A = w.commit("a"); w.commit("b");
        w.wruns.push(workflowRun(10, A));
        await markBricked(w.paths, new Date(iso(10)), "unplugged");
        await confirmBoardBack(w.paths, new Date(iso(100)));
        w.checks[A] = [soak(2, w.R, 1, { sha: A }), hilRun(3, outcome, { kind: "soak", sha: A }, iso(after ? 120 : 50), { firmware_sha: null })];
        const notices: { label?: string }[] = [];
        const alertDeps = { paths: w.paths, repo: "o/r", now: () => new Date(iso(130)), log: () => {}, notifier: { async notify(x: { label?: string }) { notices.push(x); }, async clear() {} } };
        await sendBoardAlert(alertDeps as never);
        const before = notices.length;
        await w.read();
        await sendBoardAlert(alertDeps as never);
        const sinceRead = notices.slice(before);
        const changed = readFileSyncJsonl(w.paths.events).filter((e) => e.kind === "board.changed");
        expect(readFileSyncJsonl(w.paths.events).filter((e) => e.kind === "hil.result")).toHaveLength(2);
        expect((await readHilReads(w.paths)).map((e) => e.check_run_id)).toContain(3);
        if (after) {
          expect((await readBoard(w.paths)).status).toBe(outcome);
          expect(changed).toHaveLength(3);
          expect(sinceRead.map((n) => n.label)).toEqual([`board-${outcome}`]);
        } else {
          expect(await readBoard(w.paths)).toMatchObject({ status: "ok", confirmed_at: iso(100) });
          expect(changed).toHaveLength(2);
          expect(sinceRead).toEqual([]);
          // The board condition (spec 070 AC-6) still holds at the next tick: another read leaves it ok and sends nothing.
          await w.read();
          await sendBoardAlert(alertDeps as never);
          expect((await readBoard(w.paths)).status).toBe("ok");
          expect(notices.slice(before)).toEqual([]);
        }
      }
    }, 60_000);
  }

  it("makes no call before 600 seconds have passed", async () => {
    const w = await world();
    await w.read();
    const m = w.mark();
    await w.read(LIST_EVERY_MS - 1000);
    expect(w.mark()).toBe(m);
  }, 60_000);

  it("says whether it listed (spec 296 AC-3)", async () => {
    const w = await world();
    expect(await w.read()).toBe(true);
    expect(await w.read(LIST_EVERY_MS - 1000)).toBe(false);
    w.failRuns(true);
    await expect(w.read()).rejects.toThrow();
  }, 60_000);
});

import { readdirSync, readFileSync } from "node:fs";
function readFileSyncJsonl(dir: string): { kind: string }[] {
  return readdirSync(dir).flatMap((f) => readFileSync(join(dir, f), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)));
}
