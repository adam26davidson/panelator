import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendMerge } from "../src/state/merges.ts";
import { openIndex } from "../src/events/index.ts";
import { savePatch } from "../src/state/patches.ts";
import { initialChainState, ledgerOf } from "../src/chain/machine.ts";
import { readLedger, writeLedger } from "../src/state/ledger.ts";
import { type Claim, beginHold, clearHold, endHold, heldMs, listClaims, owedInvocation, readClaim, removeClaim, touchClaim, writeClaim } from "../src/state/claims.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { newRunId, pruneUsage, runDir, writeUsageRecord, type UsageRecord } from "../src/state/runs.ts";
import { readToken, writeToken } from "../src/state/token.ts";
import { StateFileError } from "../src/state/json-file.ts";
import { readAgentState, writeAgentState } from "../src/standing/state.ts";

function fresh() {
  return statePaths(mkdtempSync(join(tmpdir(), "state-")));
}

describe("statePaths", () => {
  it("lays out spec section 11", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    for (const d of [p.claims, p.runs, p.usage, p.patches, p.findingsRejected, p.log, p.worktrees]) expect(statSync(d).isDirectory()).toBe(true);
    expect(p.findingsQueue).toBe(join(p.root, "findings", "queue.jsonl"));
    expect(p.token).toBe(join(p.root, "token.json"));
    for (const d of [p.paused, p.escalations, join(p.root, "questions")]) expect(statSync(d).isDirectory()).toBe(true);
    expect(p.questionsLog).toBe(join(p.root, "questions", "log.jsonl"));
  });
  it("keeps the design re-evaluation record under design/ (spec 029 AC-8)", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    expect(p.designRelabelled).toBe(join(p.root, "design", "relabelled.json"));
    expect(statSync(join(p.root, "design")).isDirectory()).toBe(true);
  });
});

describe("claims", () => {
  it("round-trips main update provenance and independent review records; older claims omit both", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    const c: Claim = { issue: 7, state: initialChainState(7), worktree: "/w/7", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null };
    await writeClaim(p, c);
    expect((await readClaim(p, 7))!.state.mainUpdate).toBeUndefined();
    expect((await readClaim(p, 7))!.security_review_record).toBeUndefined();
    c.state.pr = { number: 9, head_sha: "b".repeat(40) };
    c.state.mainUpdate = { pr: 9, approved_head: "a".repeat(40), head: c.state.pr.head_sha, base: "c".repeat(40), main_sha: "d".repeat(40), patch_unchanged: true, security: true };
    c.security_review_record = { pr: 9, head_sha: "a".repeat(40), profile: "security", run_id: "security-run", verdict: "approve", findings_on_pr: [], criteria: [] };
    await writeClaim(p, c);
    expect(await readClaim(p, 7)).toEqual(c);
    await expect(writeClaim(p, { ...c, state: { ...c.state, mainUpdate: { ...c.state.mainUpdate, main_sha: "invalid" } } })).rejects.toThrow("invalid claim");
  });
  it("round-trips stackKept and stackedOnce (spec 482 AC-1); an old claim loads without them", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    const c: Claim = { issue: 7, state: initialChainState(7), worktree: "/w/7", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null };
    await writeClaim(p, c);
    expect((await readClaim(p, 7))!.state.stackKept ?? null).toBeNull();
    expect((await readClaim(p, 7))!.state.stackedOnce ?? null).toBeNull();
    const before = "a".repeat(40);
    const record = { pr: 9, head_sha: before, profile: "normal", run_id: "r1", verdict: "approve" as const, findings_on_pr: [], criteria: [] };
    const stackKept = { pr: 9, head: before, approvals: { pr: 9, head_sha: before, normal: true, security: false }, mainUpdate: null, review_record: record, security_review_record: null };
    const full: Claim = { ...c, state: { ...c.state, stackKept, stackedOnce: { pr: 9, head: before } } };
    await writeClaim(p, full);
    const back = (await readClaim(p, 7))!;
    expect(back.state.stackKept).toEqual(stackKept);
    expect(back.state.stackedOnce).toEqual({ pr: 9, head: before });
    await expect(writeClaim(p, { ...full, state: { ...full.state, stackKept: { ...stackKept, extra: 1 } as never } })).rejects.toThrow("invalid claim");
  });
  it("round-trips hilUnconfirmed and refuses a malformed one (spec 440 AC-5)", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    const c: Claim = { issue: 7, state: { ...initialChainState(7), hilUnconfirmed: { head: "a".repeat(40), runs: [["x"], ["y"]] } }, worktree: "/w/7", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null };
    await writeClaim(p, c);
    expect((await readClaim(p, 7))!.state.hilUnconfirmed).toEqual({ head: "a".repeat(40), runs: [["x"], ["y"]] });
    await expect(writeClaim(p, { ...c, state: { ...c.state, hilUnconfirmed: { head: "a", runs: "x" } as never } })).rejects.toThrow("invalid claim");
  });
  it("round-trips mergeHold and mergeQueued (spec 439); an old claim loads without them; a malformed one is refused", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    const c: Claim = { issue: 8, state: initialChainState(8), worktree: "/w/8", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null };
    await writeClaim(p, c);
    const old = (await readClaim(p, 8))!;
    expect(old.state.mergeHold ?? null).toBeNull();
    expect(old.state.mergeQueued ?? null).toBeNull();
    const held: Claim = { ...c, state: { ...c.state, mergeHold: { pr: 9, head: "b".repeat(40), since: "2026-12-24T10:00:00.000Z" }, mergeQueued: { pr: 9, at: "2026-12-24T09:00:00.000Z" } } };
    await writeClaim(p, held);
    expect(await readClaim(p, 8)).toEqual(held);
    await expect(writeClaim(p, { ...held, state: { ...held.state, mergeHold: { pr: 9, head: "nope", since: "x" } } })).rejects.toThrow("invalid claim");
    await expect(writeClaim(p, { ...held, state: { ...held.state, mergeQueued: { pr: 0, at: "2026-12-24T09:00:00.000Z" } } })).rejects.toThrow("invalid claim");
  });
  it("writes, reads, lists, touches and removes", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    const c = { issue: 7, state: initialChainState(7), worktree: "/w/7", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null };
    await writeClaim(p, c);
    expect(await readClaim(p, 7)).toEqual(c);
    expect(await readClaim(p, 8)).toBeNull();
    expect((await listClaims(p)).map((x) => x.issue)).toEqual([7]);
    const t = await touchClaim(p, 7, { run_id: "r1" });
    expect(t.run_id).toBe("r1");
    expect(t.last_activity_at > c.last_activity_at).toBe(true);
    await removeClaim(p, 7);
    expect(await readClaim(p, 7)).toBeNull();
  });
  const mk = (issue: number): Claim => ({ issue, state: initialChainState(issue), worktree: `/w/${issue}`, started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null });
  it("listClaims skips a listed file that has gone (spec 533 AC-1)", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    await writeClaim(p, mk(7));
    await writeClaim(p, mk(3));
    symlinkSync(join(p.claims, "gone-target"), join(p.claims, "5.json"));
    expect(await listClaims(p)).toEqual([await readClaim(p, 3), await readClaim(p, 7)]);
  });
  it("listClaims still rejects on other read errors and bad JSON (spec 533 AC-2)", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    await writeClaim(p, mk(3));
    mkdirSync(join(p.claims, "5.json"));
    await expect(listClaims(p)).rejects.toMatchObject({ code: "EISDIR" });
    const q = fresh();
    await ensureStateDirs(q);
    await writeClaim(q, mk(3));
    writeFileSync(join(q.claims, "5.json"), "not json");
    await expect(listClaims(q)).rejects.toThrow(SyntaxError);
  });
  it("reads a claim written before spec 113 with closedWork as an empty list, and keeps one that has it (AC-6)", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    const { closedWork: _c, ...old } = initialChainState(7);
    const c = { issue: 7, state: old, worktree: "/w/7", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null };
    writeFileSync(join(p.claims, "7.json"), JSON.stringify(c));
    expect((await readClaim(p, 7))!.state.closedWork).toEqual([]);
    const closed = [{ pr: 5, branch: "spec-7", head: "a".repeat(40), patch: null, at: null }];
    await writeClaim(p, { ...c, state: { ...initialChainState(7), closedWork: closed } });
    expect((await readClaim(p, 7))!.state.closedWork).toEqual(closed);
  });
  it("reads a ledger without closedWork and round-trips one with it (AC-6)", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    expect(await readLedger(p, 7)).toBeNull();
    writeFileSync(join(p.escalations, "7.json"), JSON.stringify(ledgerOf(initialChainState(7))));
    expect((await readLedger(p, 7))!.closedWork).toBeUndefined();
    const closed = [{ pr: 5, branch: "spec-7", head: "a".repeat(40), patch: "/p", at: "2026-11-23T00:00:00.000Z" }];
    await writeLedger(p, 7, { ...ledgerOf(initialChainState(7)), closedWork: closed });
    expect((await readLedger(p, 7))!.closedWork).toEqual(closed);
  });
  it("reads a claim and a ledger without droppedWork as [] and absent, and round-trips one with it (spec 284 AC-5)", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    const { droppedWork: _d, ...old } = initialChainState(7);
    const c = { issue: 7, state: old, worktree: "/w/7", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null };
    writeFileSync(join(p.claims, "7.json"), JSON.stringify(c));
    expect((await readClaim(p, 7))!.state.droppedWork).toEqual([]);
    const dropped = [{ branch: "spec-7", head: "a".repeat(40), prs: [5], patch: "/p", at: "2026-12-17T00:00:00.000Z" }];
    await writeClaim(p, { ...c, state: { ...initialChainState(7), droppedWork: dropped } });
    expect((await readClaim(p, 7))!.state.droppedWork).toEqual(dropped);
    writeFileSync(join(p.escalations, "7.json"), JSON.stringify(ledgerOf(initialChainState(7))));
    expect((await readLedger(p, 7))!.droppedWork).toBeUndefined();
    await writeLedger(p, 7, { ...ledgerOf(initialChainState(7)), droppedWork: dropped });
    expect((await readLedger(p, 7))!.droppedWork).toEqual(dropped);
  });
  it("reads a pre-034 claim without slot and drops it on the next write (spec 034 AC-4)", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    const c = { issue: 7, state: initialChainState(7), worktree: "/w/7", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null };
    writeFileSync(join(p.claims, "7.json"), JSON.stringify({ ...c, slot: 1 }));
    const got = await readClaim(p, 7);
    expect(got).toEqual(c);
    expect("slot" in got!).toBe(false);
    const [listed] = await listClaims(p);
    expect("slot" in listed).toBe(false);
    await touchClaim(p, 7, { run_id: "r1" });
    const disk = JSON.parse(readFileSync(join(p.claims, "7.json"), "utf8"));
    expect("slot" in disk).toBe(false);
    expect(disk.run_id).toBe("r1");
  });
  it("reads a pre-006 claim, normalised, and can rewrite it", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    const { track: _t, rescues: _r, specRescues: _a, replans: _b, specRevisions: _c, specAnswers: _d, decideReturns: _e, history: _h, ...old } = initialChainState(7);
    const raw = { issue: 7, state: { ...old, securityFinding: null }, worktree: "/w/7", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null };
    writeFileSync(join(p.claims, "7.json"), JSON.stringify(raw));
    for (const got of [await readClaim(p, 7), (await listClaims(p))[0]]) {
      expect(got?.state.track).toBe("issue");
      expect(got?.state.rescues).toBe(0);
      expect(got?.state.history).toEqual([]);
      expect(got?.state.heldWork).toEqual([]);
      expect(got?.state && "securityFinding" in got.state).toBe(false);
    }
    await writeClaim(p, (await readClaim(p, 7))!);
  });
  it("round-trips approvals and a refusal wait (spec 352 AC-8)", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    const state = {
      ...initialChainState(7), stage: "verify" as const, pr: { number: 9, head_sha: "a".repeat(40) },
      approvals: { pr: 9, head_sha: "a".repeat(40), normal: true, security: true },
      refusal: { phase: "waiting" as const, pr: 9, head_sha: "a".repeat(40), main_sha: "b".repeat(40), mergeable_state: "blocked", detail: "d", count: 1, since: "2026-10-12T00:00:00Z", next_poll_at: "2026-10-12T00:01:00Z" },
    };
    await writeClaim(p, { issue: 7, state, worktree: "/w/7", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null });
    expect((await readClaim(p, 7))!.state).toEqual(state);
  });

  it("round-trips a heldWork entry with a carried reason, and one without it stays a question hold (spec 053 AC-7)", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    const carried = { branch: "issue-7", head: "a".repeat(40), carried: "max budget reached" };
    const plain = { branch: "spec-7", head: "b".repeat(40) };
    await writeClaim(p, { issue: 7, state: { ...initialChainState(7), heldWork: [carried, plain] }, worktree: "/w/7", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null });
    expect((await readClaim(p, 7))?.state.heldWork).toEqual([carried, plain]);
    expect(JSON.parse(readFileSync(join(p.claims, "7.json"), "utf8")).state.heldWork[1]).not.toHaveProperty("carried");
  });
  it("reads a claim whose heldWork is absent, null or spec 011's single object, as a list (spec 040 AC-7)", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    const { heldWork: _h, ...without } = initialChainState(7);
    const one = { branch: "issue-7", head: "a".repeat(40) };
    for (const [heldWork, want] of [[undefined, []], [null, []], [one, [one]], [[one], [one]]] as const) {
      const raw = { issue: 7, state: { ...without, ...(heldWork === undefined ? {} : { heldWork }) }, worktree: "/w/7", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null };
      writeFileSync(join(p.claims, "7.json"), JSON.stringify(raw));
      expect((await readClaim(p, 7))?.state.heldWork).toEqual(want);
      await writeClaim(p, (await readClaim(p, 7))!);
      expect(JSON.parse(readFileSync(join(p.claims, "7.json"), "utf8")).state.heldWork).toEqual(want);
    }
  });
  it("round-trips pendingEvent and pendingActions", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    const c = {
      issue: 7, state: initialChainState(7), worktree: "/w/7", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null,
      pendingEvent: { type: "answered" as const, answer: "A", questionId: 100 },
      pendingActions: [{ type: "wait" as const, seconds: 5 }],
    };
    await writeClaim(p, c);
    expect(await readClaim(p, 7)).toEqual(c);
  });
  it("rejects an invalid claim", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    await expect(writeClaim(p, { issue: 0 } as never)).rejects.toThrow(/claim/);
  });
});

describe("runs and usage", () => {
  const rec: UsageRecord = {
    run_id: "7-plan-1-20261012T000000", issue: 7, stage: "plan", attempt: 1, outcome: "ok", harness: "fake", model: "fake",
    cost_usd: null, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0,
    wall_seconds: 1, started_at: "2026-10-12T00:00:00Z", ended_at: "2026-10-12T00:00:01Z", events_path: "runs/x/events.jsonl",
  };
  it("builds run ids and dirs", () => {
    expect(newRunId(7, "plan", 1, new Date("2026-10-12T01:02:03Z"))).toBe("7-plan-1-20261012T010203");
    expect(runDir(fresh(), "r")).toMatch(/runs\/r$/);
  });
  it("writes a validated usage record to both places", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    await writeUsageRecord(p, rec);
    expect(JSON.parse(readFileSync(join(p.usage, `${rec.run_id}.json`), "utf8"))).toEqual(rec);
    expect(JSON.parse(readFileSync(join(runDir(p, rec.run_id), "usage.json"), "utf8"))).toEqual(rec);
    await expect(writeUsageRecord(p, { ...rec, turns: "x" } as never)).rejects.toThrow(/usage/);
  });
  it("prunes usage records older than the retention", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    await writeUsageRecord(p, rec);
    await writeUsageRecord(p, { ...rec, run_id: "7-plan-2-20261012T000000", ended_at: "2026-01-01T00:00:00Z" });
    expect(await pruneUsage(p, new Date("2026-10-12T00:00:00Z"))).toBe(1);
  });
  it("skips unreadable usage files when pruning", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    await writeUsageRecord(p, rec);
    writeFileSync(join(p.usage, "garbage.json"), "not json");
    expect(await pruneUsage(p, new Date("2030-01-01T00:00:00Z"))).toBe(1);
    expect(existsSync(join(p.usage, "garbage.json"))).toBe(true);
  });
});

describe("merge records", () => {
  it("records one raw merge beside the existing merge log write", async () => {
    const p = fresh(); await ensureStateDirs(p);
    const m = { issue: 7, pr: 22, cls: "debt" as const, work: "system" as const, at: "2026-10-12T00:00:00.000Z" };
    await appendMerge(p, m);
    expect(readFileSync(join(p.root, "merges.jsonl"), "utf8")).toBe(JSON.stringify(m) + "\n");
    const db = openIndex(p);
    const rows = db.prepare("SELECT issue, payload FROM events WHERE kind = 'merge'").all();
    expect(rows).toHaveLength(1); expect(rows[0]!.issue).toBe(7);
    expect(JSON.parse(String(rows[0]!.payload))).toEqual(m); db.close();
  });
});

describe("token file", () => {
  it("round-trips with 0600 and returns null when absent", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    expect(await readToken(p)).toBeNull();
    await writeToken(p, { token: "ghs_x", expires_at: "2026-10-12T01:00:00Z" });
    expect(await readToken(p)).toEqual({ token: "ghs_x", expires_at: "2026-10-12T01:00:00Z" });
    expect(statSync(p.token).mode & 0o777).toBe(0o600);
  });
});

describe("savePatch", () => {
  it("never overwrites: a kind suffix separates same-second saves and a true collision gets a numeric suffix (spec 005 review)", async () => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "patches-")));
    await ensureStateDirs(p);
    const now = new Date("2026-10-16T12:00:00Z");
    const a = await savePatch(p, 7, "diff a\n", now, "uncommitted");
    const b = await savePatch(p, 7, "diff b\n", now, "commits");
    const c = await savePatch(p, 7, "diff c\n", now, "commits");
    const d = await savePatch(p, 7, "diff d\n", now);
    expect([a, b, c, d].map((x) => basename(x!))).toEqual(["7-20261016T120000-uncommitted.patch", "7-20261016T120000-commits.patch", "7-20261016T120000-commits-1.patch", "7-20261016T120000.patch"]);
    expect(readFileSync(a!, "utf8")).toBe("diff a\n");
    expect(readFileSync(b!, "utf8")).toBe("diff b\n");
    expect(readFileSync(c!, "utf8")).toBe("diff c\n");
    expect(await savePatch(p, 7, "  \n", now)).toBeNull();
  });
  it("writes bytes unchanged and saves nothing for whitespace-only bytes (spec 415 AC-3)", async () => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "patches-")));
    await ensureStateDirs(p);
    const now = new Date("2026-10-16T12:00:00Z");
    const probe = Buffer.from([0xa1, 0x63, 0xff, 0xfe, 0x80, 0x0a]);
    const f = await savePatch(p, 7, probe, now, "commits");
    expect(basename(f!)).toBe("7-20261016T120000-commits.patch");
    expect(readFileSync(f!).equals(probe)).toBe(true);
    expect(await savePatch(p, 7, new Uint8Array(0), now)).toBeNull();
    expect(await savePatch(p, 7, Buffer.from(" \t\r\n"), now)).toBeNull();
  });
  it("keeps the alert outbox and the sent map (spec 102)", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    expect(p.telegramOutbox).toBe(join(p.root, "telegram", "outbox.json"));
    expect(p.notifySent).toBe(join(p.root, "notify", "sent.json"));
    expect(statSync(join(p.root, "notify")).isDirectory()).toBe(true);
  });
});

describe("readAgentState (spec 132 AC-2)", () => {
  it("rejects an unreadable file naming its path, and returns a missing or valid one as before", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    expect(await readAgentState(p, "audit")).toBeNull();
    const state = { last_run: null, next_run: null, pending_events: [], paused: true, paused_by: "maintainer", failures: 0 };
    await writeAgentState(p, "audit", state);
    expect(await readAgentState(p, "audit")).toEqual(state);
    const file = join(p.agents, "audit.json");
    writeFileSync(file, "\u0000".repeat(8));
    const read = readAgentState(p, "audit");
    await expect(read).rejects.toBeInstanceOf(StateFileError);
    await expect(read).rejects.toMatchObject({ file, message: `${file}: 8 leading NUL bytes` });
  });
});

describe("claim priority hold and pending invocation (spec 370 AC-6, AC-7)", () => {
  const base = { issue: 7, state: initialChainState(7), worktree: "/w/7", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null };
  const t = (s: string) => new Date(s);

  it("reads an old claim as never held and without a continuation", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    await writeClaim(p, base);
    const c = (await readClaim(p, 7))!;
    expect(c.priority_hold).toBeUndefined();
    expect(heldMs(c, t("2026-10-12T00:00:00Z"), t("2026-10-12T05:00:00Z"))).toBe(0);
    expect(owedInvocation(c, "implement", 1, "abc")).toEqual({ owed: null, stale: false });
  });

  it("round-trips both fields without touching last_activity_at", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    const pending = { stage: "implement", attempt: 1, head: "abc", run_id: "r1-fresh", model: "m", harness: "claude", kind: "fresh-after-resume" as const, reason: "resume failed", resumed_session_id: "s1", fresh_prompt: true };
    const c = { ...beginHold(base, "launch-order", t("2026-10-12T01:00:00Z")), pending_invocation: pending };
    await writeClaim(p, c);
    expect(await readClaim(p, 7)).toEqual(c);
    expect(c.last_activity_at).toBe(base.last_activity_at);
  });

  it("rejects wrong types and unknown properties", async () => {
    const p = fresh();
    await ensureStateDirs(p);
    await expect(writeClaim(p, { ...base, priority_hold: { held_since: 5, reason: "launch-order", accumulated_ms: 0 } } as never)).rejects.toThrow(/invalid claim/);
    await expect(writeClaim(p, { ...base, priority_hold: { held_since: null, reason: "launch-order", accumulated_ms: 0, extra: 1 } } as never)).rejects.toThrow(/invalid claim/);
    await expect(writeClaim(p, { ...base, pending_invocation: { stage: "x" } } as never)).rejects.toThrow(/invalid claim/);
  });

  it("invalidates a continuation whose stage, attempt or head no longer matches", () => {
    const pending = { stage: "implement", attempt: 1, head: "abc", run_id: "r", model: "m", harness: "h", kind: "fallback" as const, reason: "limit" };
    const c = { ...base, pending_invocation: pending };
    expect(owedInvocation(c, "implement", 1, "abc")).toEqual({ owed: pending, stale: false });
    expect(owedInvocation(c, "implement", 2, "abc").stale).toBe(true);
    expect(owedInvocation(c, "implement", 1, "def").stale).toBe(true);
    expect(owedInvocation(c, "review", 1, "abc").stale).toBe(true);
  });

  it("counts held time after the anchor, including a hold that began before it, and folds ended holds", () => {
    const held = beginHold(base, "reserved-headroom", t("2026-10-12T01:00:00Z"));
    expect(heldMs(held, t("2026-10-12T00:00:00Z"), t("2026-10-12T04:00:00Z"))).toBe(3 * 3600_000);
    expect(heldMs(held, t("2026-10-12T02:00:00Z"), t("2026-10-12T04:00:00Z"))).toBe(2 * 3600_000);
    const ended = endHold(held, t("2026-10-12T02:00:00Z"));
    expect(ended.priority_hold).toEqual({ held_since: null, reason: "reserved-headroom", accumulated_ms: 3600_000, closed_at: "2026-10-12T02:00:00.000Z", intervals: [{ from: "2026-10-12T01:00:00.000Z", to: "2026-10-12T02:00:00.000Z" }] });
    // A completed hold before a later liveness anchor is not counted; downtime inside a hold is not excluded twice.
    expect(heldMs(ended, t("2026-10-12T03:00:00Z"), t("2026-10-12T04:00:00Z"))).toBe(0);
    expect(heldMs(held, t("2026-10-12T00:00:00Z"), t("2026-10-12T04:00:00Z"), () => 2 * 3600_000)).toBe(3600_000);
    expect(endHold(held, t("2026-10-12T04:00:00Z"), 2 * 3600_000).priority_hold?.accumulated_ms).toBe(3600_000);
    const again = beginHold(ended, "launch-order", t("2026-10-12T03:00:00Z"));
    expect(heldMs(again, t("2026-10-12T00:00:00Z"), t("2026-10-12T04:00:00Z"))).toBe(2 * 3600_000);
    expect(clearHold(again).priority_hold).toBeUndefined();
  });

  it("clips a completed hold to the liveness interval, and keeps several holds apart", () => {
    const first = endHold(beginHold(base, "launch-order", t("2026-10-12T01:00:00Z")), t("2026-10-12T04:00:00Z"));
    // activity at 03:00: only 03:00-04:00 of the hold is after the anchor
    expect(heldMs(first, t("2026-10-12T03:00:00Z"), t("2026-10-12T06:00:00Z"))).toBe(3600_000);
    const second = endHold(beginHold(first, "reserved-headroom", t("2026-10-12T05:00:00Z")), t("2026-10-12T05:30:00Z"));
    expect(heldMs(second, t("2026-10-12T00:00:00Z"), t("2026-10-12T06:00:00Z"))).toBe(3.5 * 3600_000);
    expect(heldMs(second, t("2026-10-12T03:00:00Z"), t("2026-10-12T06:00:00Z"))).toBe(1.5 * 3600_000);
    // downtime inside the counted part is removed once
    expect(heldMs(second, t("2026-10-12T03:00:00Z"), t("2026-10-12T06:00:00Z"), (from, to) => (to.getTime() - from.getTime()) / 2)).toBe(0.75 * 3600_000);
  });

  it("keeps every hold since the activity anchor, however many there are (no count cap)", () => {
    let c: Claim = base;
    for (let k = 0; k < 40; k++) c = endHold(beginHold(c, "reserved-headroom", t(`2026-10-12T00:${String(k).padStart(2, "0")}:00Z`)), t(`2026-10-12T00:${String(k).padStart(2, "0")}:30Z`));
    expect(heldMs(c, t("2026-10-11T00:00:00Z"), t("2026-10-12T02:00:00Z"))).toBe(40 * 30_000);
  });
});
