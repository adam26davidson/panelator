import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentsDir } from "../src/config.ts";
import { record, recordBackfillEvent } from "../src/events/store.ts";
import { buildReflectionInput, timeline, type ReflectionDeps } from "../src/reflection/input.ts";
import { loadMetricDefinitions } from "../src/metrics/definitions.ts";
import { validate } from "../src/schema/validate.ts";
import { appendQuestionLog } from "../src/state/questions.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { initializeAgents } from "../src/standing/state.ts";
import { loadRegistry } from "../src/standing/registry.ts";
import { EVENT_NAMES } from "../src/standing/events.ts";
import { KINDS } from "../src/actions/index.ts";
import { git } from "./helpers/repo-pair.ts";
import type { CheckResult } from "../src/reflection/input.ts";
import type { IssueData } from "../src/types.ts";

const NOW = new Date("2026-11-10T12:00:00.000Z");
const FROM = new Date("2026-11-03T12:00:00.000Z");
const registry = () => loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, Object.keys(KINDS));

async function world() {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "reflection-")));
  await ensureStateDirs(paths);
  return paths;
}
const issueData = (number: number, over: Partial<IssueData> = {}): IssueData => ({ number, title: `t${number}`, author: "bot", body: "", labels: [], labelEvents: [], createdAt: "2026-10-01T00:00:00Z", state: "open", ...over });
function deps(paths: ReturnType<typeof statePaths>, over: Partial<ReflectionDeps> = {}, issues: IssueData[] = []): ReflectionDeps {
  return {
    paths, botLogin: "bot", parameters: { all: async () => ({}) } as never, metrics: loadMetricDefinitions(join(agentsDir, "metrics")), agentsDir,
    reflectionAgents: ["delivery-reflection", "charter-reflection", "meta-reflection"], now: () => NOW,
    gh: { listIssues: async () => issues, issue: async (n: number) => issues.find((i) => i.number === n) ? { number: n, author: "bot", state: "open", labels: issues.find((i) => i.number === n)!.labels, closedAt: null, pullRequests: [] } : null },
    ...over,
  };
}
const merge = (paths: ReturnType<typeof statePaths>, issue: number, pr: number, at = "2026-11-05T10:00:00.000Z") => record(paths, "merge", at, { issue, pr, cls: "class:tooling", at, work: "system" }, { issue });

describe("reflection input (spec 028 AC-5)", () => {
  it("carries every qualifying issue in issue order: 70 timelines, no cap", async () => {
    const paths = await world();
    for (let n = 70; n >= 1; n--) await merge(paths, n, 1000 + n);
    const def = registry()["delivery-reflection"]!;
    const root = mkdtempSync(join(tmpdir(), "root-"));
    const input = await buildReflectionInput(deps(paths), def, "run-1", FROM, root);
    expect((input.issues as { issue: number }[]).map((i) => i.issue)).toEqual(Array.from({ length: 70 }, (_, i) => i + 1));
    expect(validate("reflection-input", input)).toEqual({ ok: true });
  });

  it.each(["delivery-reflection", "charter-reflection", "meta-reflection"])("gives %s the period's tick gaps and idle windows, and the schema requires both (spec 342 AC-7)", async (agent) => {
    const paths = await world();
    const sample = (when: string) => record(paths, "slots.sample", when, { active: 0, slots: 4, chains: 1, standing: 0 });
    await record(paths, "issue.claimed", "2026-11-04T00:00:00.000Z", {}, { issue: 7 });
    await sample("2026-11-02T00:00:00.000Z");
    await sample("2026-11-02T06:00:00.000Z");
    await sample("2026-11-04T00:00:00.000Z");
    await sample("2026-11-05T00:00:00.000Z");
    const input = await buildReflectionInput(deps(paths), registry()[agent]!, "r", FROM, mkdtempSync(join(tmpdir(), "root-")));
    // The gap that ended before the period is not listed; the history before it serves the metrics only.
    expect(input.tick_gaps).toMatchObject({ total: { count: 2 }, gaps: [{ from: "2026-11-02T06:00:00.000Z", to: "2026-11-04T00:00:00.000Z", claims_to: [7] }, { from: "2026-11-04T00:00:00.000Z", to: "2026-11-05T00:00:00.000Z" }] });
    expect(input.idle_windows).toMatchObject({ threshold_minutes: 60, windows: [{ from: "2026-11-05T00:00:00.000Z", to: NOW.toISOString(), open: true }] });
    expect((input.events_summary as { by_kind: Record<string, number> }).by_kind["slots.sample"]).toBe(2);
    expect(validate("reflection-input", input)).toEqual({ ok: true });
    for (const field of ["tick_gaps", "idle_windows"] as const) {
      const { [field]: value, ...without } = input;
      expect(validate("reflection-input", without), field).toMatchObject({ ok: false });
      expect(validate("reflection-input", { ...input, [field]: null }), field).toMatchObject({ ok: false });
      expect(validate("reflection-input", { ...input, [field]: { ...(value as object), extra: 1 } }), field).toMatchObject({ ok: false });
    }
  });

  it("tells the delivery reflection how to read the tick gaps and idle windows (spec 342 AC-9)", () => {
    const text = readFileSync(join(agentsDir, "standing", "delivery-reflection.md"), "utf8").replace(/\s+/g, " ");
    for (const phrase of ["`tick_gaps` lists the stretches of the period in which no tick ran", "`cause`, where null means none was recorded", "`restarted.previous` `unclean`", "`idle_windows` lists those in which the scheduler ticked but no chain moved", "`waiting` with `quota` true waited for a usage limit", "`verify` waited for CI or the board", "`runs` names a long run in flight", "every slot was taken", "or says no cause was recorded"]) expect(text).toContain(phrase);
  });

  describe("findings_pending.queued (spec 197)", () => {
    const rec = (n: number) => JSON.stringify({ finding: { what: `w${n}` } });
    const row = (ref: number) => JSON.stringify({ ref: String(ref), outcome: "discard", reason: "r", run_id: "x", at: "2026-10-26T00:00:00Z" }) + "\n";
    const queued = async (lines: (string | null)[] | null, settled: number[], cursor?: number) => {
      const paths = await world();
      if (lines) writeFileSync(paths.findingsQueue, lines.map((l, i) => (l ?? "\u0000".repeat(30)) + "\n").join(""));
      writeFileSync(paths.findingsTriage, settled.map(row).join(""));
      if (cursor !== undefined) writeFileSync(paths.findingsCursor, JSON.stringify({ line: cursor }));
      const input = await buildReflectionInput(deps(paths), registry()["delivery-reflection"]!, "r", FROM, mkdtempSync(join(tmpdir(), "root-")));
      expect(validate("reflection-input", input)).toEqual({ ok: true });
      return (input.findings_pending as { queued: number }).queued;
    };
    it("is 0 when a torn line is followed by settled records (AC-3)", async () => {
      const lines = Array.from({ length: 50 }, (_, i) => (i === 1 ? null : rec(i + 1)));
      const settled = Array.from({ length: 50 }, (_, i) => i + 1).filter((n) => n !== 2);
      expect(await queued(lines, settled, 1)).toBe(0);
    });
    it("counts unsettled records after a hole but not the hole (AC-4)", async () => {
      expect(await queued([rec(1), null, rec(3), rec(4), rec(5), rec(6)], [1, 3, 5])).toBe(2);
    });
    it("does not count a settled ref after an unsettled one (AC-5)", async () => {
      expect(await queued([1, 2, 3, 4, 5].map(rec), [1, 2, 4, 5], 2)).toBe(1);
    });
    it("is 0 with no queue, and with every record settled (AC-6)", async () => {
      expect(await queued(null, [])).toBe(0);
      expect(await queued([1, 2, 3].map(rec), [1, 2, 3], 3)).toBe(0);
    });
  });

  describe("findings_pending oldest (spec 385 AC-9)", () => {
    const rec = (n: number, timestamp?: string) => JSON.stringify({ finding: { what: `w${n}` }, ...(timestamp ? { timestamp } : {}) });
    const row = (ref: number) => JSON.stringify({ ref: String(ref), outcome: "discard", reason: "r", run_id: "x", at: "2026-10-26T00:00:00Z" }) + "\n";
    const pending = async (lines: (string | null)[], settled: number[], cursor?: number, now = NOW) => {
      const paths = await world();
      writeFileSync(paths.findingsQueue, lines.map((l) => (l ?? "\u0000".repeat(30)) + "\n").join(""));
      writeFileSync(paths.findingsTriage, settled.map(row).join(""));
      if (cursor !== undefined) writeFileSync(paths.findingsCursor, JSON.stringify({ line: cursor }));
      const input = await buildReflectionInput(deps(paths, { now: () => now }), registry()["delivery-reflection"]!, "r", FROM, mkdtempSync(join(tmpdir(), "root-")));
      expect(validate("reflection-input", input)).toEqual({ ok: true });
      return input.findings_pending as { queued: number; oldest_queued_at: string | null; oldest_age_days: number | null };
    };
    it("the worked example: records of 2026-12-20 and 2026-12-22, built 2026-12-23T06:04:52Z, give 3.3 days", async () => {
      const p = await pending([rec(1, "2026-12-20T00:04:52Z"), rec(2, "2026-12-22T10:00:00Z")], [], undefined, new Date("2026-12-23T06:04:52Z"));
      expect(p).toMatchObject({ queued: 2, oldest_queued_at: "2026-12-20T00:04:52Z", oldest_age_days: 3.3 });
    });
    it("is null with no unsettled record", async () => {
      expect(await pending([rec(1, "2026-12-20T00:04:52Z")], [1])).toMatchObject({ queued: 0, oldest_queued_at: null, oldest_age_days: null });
    });
    it("the schema accepts both fields as values or nulls and refuses an input without either", async () => {
      const p = await pending([rec(1, "2026-11-01T00:00:00Z")], []);
      const paths = await world();
      const input = await buildReflectionInput(deps(paths), registry()["delivery-reflection"]!, "r", FROM, mkdtempSync(join(tmpdir(), "root-")));
      const fp = input.findings_pending as Record<string, unknown>;
      expect(p.oldest_queued_at).toBe("2026-11-01T00:00:00Z");
      expect(validate("reflection-input", { ...input, findings_pending: { ...fp, oldest_queued_at: "2026-11-01T00:00:00Z", oldest_age_days: 9.5 } })).toEqual({ ok: true });
      for (const k of ["oldest_queued_at", "oldest_age_days"]) {
        const { [k]: _gone, ...rest } = fp;
        expect(validate("reflection-input", { ...input, findings_pending: rest })).toMatchObject({ ok: false });
      }
    });
    it("passes over a settled, torn or before-cursor oldest record", async () => {
      const p = await pending([rec(1, "2026-11-01T00:00:00Z"), null, rec(3, "2026-11-02T00:00:00Z"), rec(4, "2026-11-03T00:00:00Z"), rec(5, "2026-11-04T00:00:00Z")], [3], 1);
      expect(p.oldest_queued_at).toBe("2026-11-03T00:00:00Z");
    });
  });

  it("spec 229 AC-5: a block gives its cause, blocked hours and slot wait; a transition names the failed check", async () => {
    const paths = await world();
    const T = (at: string, kind: Parameters<typeof record>[1], payload: Record<string, unknown>) => record(paths, kind, at, payload, { issue: 103 });
    await T("2026-11-08T18:54:00.000Z", "chain.transition", { from: "verify", to: "fix", event: "checks", attempt: 1, fixes: 0, track: "spec", rescue: false, failed_checks: ["test"], failed_step: "Run sdk/rust/check.sh" });
    await T("2026-11-08T19:01:00.000Z", "block.started", { kind: "paths", reason: "paths", check: "test", paths: ["Cargo.lock"], source: "fix", cause: "yanked", ends_when: "main changes a file equal to or under one of the paths" });
    await T("2026-11-08T23:12:18.000Z", "block.ended", { kind: "paths", main_sha: "a" });
    await T("2026-11-09T00:04:15.000Z", "issue.claimed", {});
    await T("2026-11-09T01:00:00.000Z", "block.started", { kind: "board" });
    const input = await buildReflectionInput(deps(paths), registry()["delivery-reflection"]!, "run-1", FROM, mkdtempSync(join(tmpdir(), "root-")));
    const [t] = input.issues as { issue: number; transitions: Record<string, unknown>[]; blocks: Record<string, unknown>[] }[];
    expect(t!.issue).toBe(103);
    expect(t!.transitions[0]).toMatchObject({ failed_checks: ["test"], failed_step: "Run sdk/rust/check.sh" });
    expect(t!.blocks[0]).toMatchObject({ kind: "paths", reason: "paths", check: "test", paths: ["Cargo.lock"], source: "fix", cause: "yanked", ended_at: "2026-11-08T23:12:18.000Z", reclaimed_at: "2026-11-09T00:04:15.000Z", blocked_hours: 4.19, slot_wait_hours: 0.87 });
    // A block recorded before this spec, still open: what the events do not give is null.
    expect(t!.blocks[1]).toMatchObject({ kind: "board", reason: null, check: null, ends_when: null, ended_at: null, reclaimed_at: null, blocked_hours: null, slot_wait_hours: null });
    expect(validate("reflection-input", input)).toEqual({ ok: true });
  });

  it("builds the timeline of an issue from its events and records the run's metrics.snapshot", async () => {
    const paths = await world();
    await record(paths, "issue.eligible", "2026-11-04T00:00:00.000Z", { rank: 1, work: "system", cls: "class:tooling", stops_pipeline: false, validated_at: "2026-11-04T00:00:00.000Z", created_at: "2026-11-03T00:00:00.000Z" }, { issue: 7 });
    await record(paths, "issue.claimed", "2026-11-04T01:00:00.000Z", {}, { issue: 7 });
    await record(paths, "pause.started", "2026-11-04T02:00:00.000Z", { stage: "spec", reason: "question" }, { issue: 7 });
    const input = await buildReflectionInput(deps(paths), registry()["delivery-reflection"]!, "run-1", FROM, mkdtempSync(join(tmpdir(), "root-")));
    const [t] = input.issues as { issue: number; eligible_at: string; claimed_at: string[]; pauses: unknown[] }[];
    expect(t).toMatchObject({ issue: 7, eligible_at: "2026-11-04T00:00:00.000Z", claimed_at: ["2026-11-04T01:00:00.000Z"] });
    expect(t!.pauses).toHaveLength(1);
    const { openIndex } = await import("../src/events/index.ts");
    const db = openIndex(paths, { readOnly: true });
    expect((db.prepare("SELECT count(*) AS c FROM events WHERE kind = 'metrics.snapshot' AND run_id = 'run-1'").get() as { c: number }).c).toBe(1);
    db.close();
  });

  it("carries cost_estimated and timeout on a run entry that has them (spec 245 AC-9)", async () => {
    const paths = await world();
    const timeout = { killed_at: "2026-11-04T03:00:00.000Z", last_event_at: null, minutes_from_last_event: null, last_tool: "Bash", last_tool_at: null, last_tool_answered: false, background_running: false, final_answer_at: null };
    await record(paths, "run.ended", "2026-11-04T03:00:00.000Z", { run_id: "a", issue: 9, attempt: 1, harness: "claude", input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 0, tool_calls: 0, wall_seconds: 1, started_at: "2026-11-04T02:00:00.000Z", ended_at: "2026-11-04T03:00:00.000Z", events_path: "p", stage: "implement", model: "m", outcome: "timeout", cost_usd: 1.5, cost_estimated: true, timeout }, { issue: 9, run_id: "a" });
    await record(paths, "run.ended", "2026-11-04T04:00:00.000Z", { run_id: "b", issue: 9, attempt: 1, harness: "claude", input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 0, tool_calls: 0, wall_seconds: 1, started_at: "2026-11-04T02:00:00.000Z", ended_at: "2026-11-04T03:00:00.000Z", events_path: "p", stage: "fix", model: "m", outcome: "ok", cost_usd: 1 }, { issue: 9, run_id: "b" });
    const { openIndex } = await import("../src/events/index.ts");
    const db = openIndex(paths, { readOnly: true });
    const t = timeline(db, 9);
    db.close();
    expect(t.runs[0]).toMatchObject({ cost_usd: 1.5, cost_estimated: true, timeout });
    expect(t.runs[1]).not.toHaveProperty("cost_estimated");
    expect(t.runs[1]).not.toHaveProperty("timeout");
    expect(t.total_cost_usd).toBe(2.5);
  });

  it("uses the corrected cost of a resumed run, in the timeline and in cost_per_merged_issue_usd (spec 253 AC-3)", async () => {
    const paths = await world();
    const ended = (run_id: string, at: string) => record(paths, "run.ended", at, { run_id, issue: 9, attempt: 1, harness: "claude", input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 0, tool_calls: 0, wall_seconds: 1, started_at: at, ended_at: at, events_path: "p", stage: "implement", model: "m", outcome: "failed", cost_usd: 0.69 }, { issue: 9, run_id });
    await ended("r1", "2026-11-04T03:00:00.000Z");
    await ended("r2", "2026-11-04T04:00:00.000Z");
    await record(paths, "run.cost_corrected", "2026-11-09T00:00:00.000Z", { run_id: "r2", recorded_cost_usd: 0.69, cost_usd: 0 }, { issue: 9, run_id: "r2" });
    await merge(paths, 9, 50);
    const { openIndex } = await import("../src/events/index.ts");
    const db = openIndex(paths, { readOnly: true });
    const t = timeline(db, 9);
    expect(t.runs.map((r) => r.cost_usd)).toEqual([0.69, 0]);
    expect(t.total_cost_usd).toBe(0.69);
    const { computeMetrics } = await import("../src/metrics/compute.ts");
    const defs = loadMetricDefinitions(join(agentsDir, "metrics"));
    const r = computeMetrics(db, defs, { from: new Date("2026-11-02T00:00:00.000Z"), to: new Date("2026-11-09T00:00:00.000Z"), names: ["cost_per_merged_issue_usd"] });
    expect(r.metrics[0]!.buckets).toEqual([{ bucket: "2026-11-02", value: 0.69, n: 1 }]);
    db.close();
  });

  it("counts quota.limit and quota.deferred events in events_summary.by_kind and reports quota_hours (spec 260 AC-12)", async () => {
    const paths = await world();
    await record(paths, "quota.limit", "2026-11-05T10:00:00.000Z", { key: "claude", scope: "session", resets_at: "2026-11-05T13:00:00.000Z", source: "stated", stage: "review", model: "claude-fable-5-2" }, { issue: 430, run_id: "r1" });
    await record(paths, "quota.deferred", "2026-11-05T10:05:00.000Z", { key: "claude", scope: "session", resets_at: "2026-11-05T13:00:00.000Z", stage: "spec", model: "claude-fable-5-2", cause: "limit" }, { issue: 429 });
    const input = await buildReflectionInput(deps(paths), registry()["delivery-reflection"]!, "run-1", FROM, mkdtempSync(join(tmpdir(), "root-")));
    const by = (input.events_summary as { by_kind: Record<string, number> }).by_kind;
    expect([by["quota.limit"], by["quota.deferred"]]).toEqual([1, 1]);
    expect(JSON.stringify(input.metrics ?? input)).toContain("quota_hours");
  });

  it("counts the period's postponements by cause and carries the cause on the timeline (spec 517 AC-5)", async () => {
    const paths = await world();
    const empty = await buildReflectionInput(deps(paths), registry()["delivery-reflection"]!, "run-0", FROM, mkdtempSync(join(tmpdir(), "root-")));
    expect((empty.events_summary as { postponements: unknown }).postponements).toEqual({ by_cause: {}, by_week: {} });
    const sp = { free_bytes: 1, need_bytes: 2, reserved_bytes: 3, floor_bytes: 4, running: [5], reserve: "build" };
    const w = (at: string, extra: Record<string, unknown>) => record(paths, "chain.transition", at, { from: "implement", to: "waiting", event: "stage_failed", attempt: 1, fixes: 0, track: "issue", rescue: 0, ...extra }, { issue: 430 });
    await w("2026-11-05T10:00:00.000Z", { cause: "space", reason: "space: x", space: sp });
    await w("2026-11-05T10:05:00.000Z", { cause: "space", reason: "space: y", space: sp });
    await w("2026-11-06T10:00:00.000Z", { cause: "quota", reason: "limit", quota: true });
    await w("2026-11-07T10:00:00.000Z", {});
    await record(paths, "merge", "2026-11-08T10:00:00.000Z", { issue: 430, pr: 9, cls: "feature", work: "product", pr_type: "spec", at: "2026-11-08T10:00:00.000Z" }, { issue: 430 });
    await record(paths, "chain.transition", "2026-11-05T11:00:00.000Z", { from: "waiting", to: "implement", event: "tick", attempt: 1, fixes: 0, track: "issue", rescue: 0 }, { issue: 430 });
    const input = await buildReflectionInput(deps(paths), registry()["delivery-reflection"]!, "run-1", FROM, mkdtempSync(join(tmpdir(), "root-")));
    const pp = (input.events_summary as { postponements: { by_cause: Record<string, number>; by_week: Record<string, Record<string, number>> } }).postponements;
    expect(pp.by_cause).toEqual({ space: 2, quota: 1, unknown: 1 });
    expect(pp.by_week["2026-11-02"]).toEqual({ space: 2, quota: 1, unknown: 1 });
    const t = (input.issues as { issue: number; transitions: { to: string; cause?: string; reason?: string; space?: unknown }[] }[]).find((i) => i.issue === 430)!;
    expect(t.transitions.find((x) => x.cause === "space")).toMatchObject({ reason: "space: x", space: sp });
    expect(validate("reflection-input", input)).toEqual({ ok: true });
  });

  it("carries a timeline for an issue with only spec and design merges, and fate ignores them (spec 253 AC-6, AC-7)", async () => {
    const paths = await world();
    const m = (pr: number, pr_type: string, at: string) => record(paths, "merge", at, { issue: 430, pr, cls: "feature", work: "product", pr_type, at }, { issue: 430 });
    await m(473, "spec", "2026-11-05T10:00:00.000Z");
    await m(477, "design", "2026-11-05T11:00:00.000Z");
    await m(482, "spec", "2026-11-05T12:00:00.000Z");
    const input = await buildReflectionInput(deps(paths), registry()["delivery-reflection"]!, "run-1", FROM, mkdtempSync(join(tmpdir(), "root-")));
    const t = (input.issues as { issue: number; merges: { pr: number; pr_type: string }[] }[]).find((i) => i.issue === 430)!;
    expect(t.merges.map((x) => [x.pr, x.pr_type])).toEqual([[473, "spec"], [477, "design"], [482, "spec"]]);
    expect((input.events_summary as { by_kind: Record<string, number> }).by_kind.merge).toBe(3);
    const { fate } = await import("../src/reflection/input.ts");
    const { openIndex } = await import("../src/events/index.ts");
    const db = openIndex(paths, { readOnly: true });
    expect(await fate(deps(paths), db, 430)).toMatchObject({ state: "open" });
    db.close();
  });

  it("carries the review counts on a timeline's review entries, null without them (spec 234 AC-7)", async () => {
    const paths = await world();
    const base = { pr: 1, head_sha: "h", verdict: "changes_requested", findings: 2, criteria_failed: [], independent: true, reviewer_model: "m", security: false };
    await record(paths, "review.result", "2026-11-04T01:00:00.000Z", base, { issue: 7 });
    await record(paths, "review.result", "2026-11-04T02:00:00.000Z", { ...base, re_review: true, findings_repeated: 1, findings_introduced: 0, findings_late: 1, findings_unclassified: 0, earlier_settled: 2, earlier_unsettled: 1 }, { issue: 7 });
    const { openIndex } = await import("../src/events/index.ts");
    const db = openIndex(paths, { readOnly: true });
    const t = timeline(db, 7) as { reviews: Record<string, unknown>[] };
    db.close();
    expect(t.reviews[0]).toMatchObject({ re_review: null, repeated: null, introduced: null, late: null, unclassified: null, earlier_unsettled: null });
    expect(t.reviews[1]).toMatchObject({ verdict: "changes_requested", findings: 2, re_review: true, repeated: 1, introduced: 0, late: 1, unclassified: 0, earlier_unsettled: 1 });
  });

  it("gives a timeline its merge refusals in order and each review's PR and head (spec 352 AC-7)", async () => {
    const paths = await world();
    const refusal = { pr: 9, head_sha: "h", main_sha: "m", mergeable: false, mergeable_state: "dirty", message: null, source: "precheck" };
    const second = { ...refusal, mergeable: true, message: "Base branch was modified", source: "merge_api" };
    const update = { pr: 9, before: "a".repeat(40), after: "b".repeat(40), base: "c".repeat(40), main_sha: "d".repeat(40), patch_unchanged: true };
    await record(paths, "merge.main_update", "2026-11-04T02:30:00.000Z", update, { issue: 7 });
    const hold = { pr: 9, head: "b".repeat(40), since: "2026-11-04T02:00:00.000Z", ended_by: "merged" };
    await record(paths, "merge.hold", "2026-11-04T02:40:00.000Z", hold, { issue: 7 });
    const stack = { pr: 9, before: "a".repeat(40), head: "b".repeat(40), base: "c".repeat(40), base_pr: 8, since: "2026-11-04T02:00:00.000Z", ended_by: "merged" };
    await record(paths, "merge.stack", "2026-11-04T02:41:00.000Z", stack, { issue: 7 });
    await record(paths, "merge.refused", "2026-11-04T02:00:00.000Z", second, { issue: 7 });
    await record(paths, "merge.refused", "2026-11-04T01:00:00.000Z", refusal, { issue: 7 });
    await recordBackfillEvent(paths, { kind: "review.result", at: "2026-11-04T01:00:00.000Z", issue: 7, payload: { verdict: "approve", findings: 0, security: false } });
    await record(paths, "review.result", "2026-11-04T03:00:00.000Z", { pr: 9, head_sha: "h", verdict: "approve", findings: 0, criteria_failed: [], independent: true, reviewer_model: "m", security: false }, { issue: 7 });
    const { openIndex } = await import("../src/events/index.ts");
    const db = openIndex(paths, { readOnly: true });
    const t = timeline(db, 7);
    const none = timeline(db, 8);
    db.close();
    expect(t.merge_refusals).toEqual([{ at: "2026-11-04T01:00:00.000Z", ...refusal }, { at: "2026-11-04T02:00:00.000Z", ...second }]);
    expect(t.main_updates).toEqual([{ at: "2026-11-04T02:30:00.000Z", ...update }]);
    expect(none.main_updates).toEqual([]);
    expect(t.merge_holds).toEqual([{ at: "2026-11-04T02:40:00.000Z", ...hold }]);
    expect(none.merge_holds).toEqual([]);
    expect(t.merge_stacks).toEqual([{ at: "2026-11-04T02:41:00.000Z", ...stack }]);
    expect(none.merge_stacks).toEqual([]);
    expect(t.reviews.map((r) => [r.pr, r.head_sha])).toEqual([[null, null], [9, "h"]]);
    expect(t.total_cost_usd).toBe(0);
    expect(none.merge_refusals).toEqual([]);
    // An issue with nothing but a refusal in the period is listed; one refused before the period is not.
    await record(paths, "merge.refused", "2026-11-04T05:00:00.000Z", refusal, { issue: 21 });
    await record(paths, "merge.refused", "2026-09-01T00:00:00.000Z", refusal, { issue: 22 });
    const input = await buildReflectionInput(deps(paths), registry()["delivery-reflection"]!, "run-1", FROM, mkdtempSync(join(tmpdir(), "root-")));
    expect((input.issues as { issue: number }[]).map((i) => i.issue)).toEqual([7, 21]);
    await record(paths, "merge.main_update", "2026-11-04T06:00:00.000Z", update, { issue: 23 });
    const withUpdate = await buildReflectionInput(deps(paths), registry()["delivery-reflection"]!, "run-2", FROM, mkdtempSync(join(tmpdir(), "root-")));
    expect((withUpdate.issues as { issue: number }[]).map((i) => i.issue)).toEqual([7, 21, 23]);
  });

  it("lists an open question although nothing else is pending, and drops an answered one", async () => {
    const paths = await world();
    await appendQuestionLog(paths, { issue: 9, at: "2026-11-05T00:00:00.000Z", event: "sent", asking_stage: "spec", question_comment_id: 55 }, "Should we ship X?");
    await appendQuestionLog(paths, { issue: 10, at: "2026-11-05T00:00:00.000Z", event: "sent", asking_stage: "plan", question_comment_id: 56 }, "Y?");
    await appendQuestionLog(paths, { issue: 10, at: "2026-11-06T00:00:00.000Z", event: "answered", asking_stage: "plan", question_comment_id: 56 });
    const input = await buildReflectionInput(deps(paths), registry()["delivery-reflection"]!, "r", FROM, mkdtempSync(join(tmpdir(), "root-")));
    expect(input.open_questions).toEqual([{ issue: 9, stage: "spec", sent_at: "2026-11-05T00:00:00.000Z", question: "Should we ship X?" }]);
  });

  it("takes a sent credential request's question text from its send event, and an answered one is not open (spec 068 AC-3)", async () => {
    const paths = await world();
    const request = { type: "credential" as const, name: "aws-sso", provider: "aws", access: ["sts:GetCallerIdentity"], setup: ["1. log in"] };
    await appendQuestionLog(paths, { issue: 9, at: "2026-11-05T00:00:00.000Z", event: "sent", asking_stage: "plan", question_comment_id: 70, request }, "May we have the AWS session?");
    await appendQuestionLog(paths, { issue: 11, at: "2026-11-05T00:00:00.000Z", event: "sent", asking_stage: "plan", question_comment_id: 71, request }, "Second request?");
    await appendQuestionLog(paths, { issue: 11, at: "2026-11-06T00:00:00.000Z", event: "answered", asking_stage: "plan", question_comment_id: 71, request, answer: "done (verified)", outcome: "verified" });
    const input = await buildReflectionInput(deps(paths), registry()["delivery-reflection"]!, "r", FROM, mkdtempSync(join(tmpdir(), "root-")));
    expect(input.open_questions).toEqual([{ issue: 9, stage: "plan", sent_at: "2026-11-05T00:00:00.000Z", question: "May we have the AWS session?" }]);
  });

  it("matches answers to the question comment, not merely the issue and stage", async () => {
    const paths = await world();
    await appendQuestionLog(paths, { issue: 9, at: "2026-11-05T00:00:00.000Z", event: "sent", asking_stage: "spec", question_comment_id: 55 }, "First question?");
    await appendQuestionLog(paths, { issue: 9, at: "2026-11-05T01:00:00.000Z", event: "sent", asking_stage: "spec", question_comment_id: 56 }, "Follow-up?");
    await appendQuestionLog(paths, { issue: 9, at: "2026-11-06T00:00:00.000Z", event: "answered", asking_stage: "spec", question_comment_id: 55 });
    const input = await buildReflectionInput(deps(paths), registry()["delivery-reflection"]!, "r", FROM, mkdtempSync(join(tmpdir(), "root-")));
    expect(input.open_questions).toEqual([{ issue: 9, stage: "spec", sent_at: "2026-11-05T01:00:00.000Z", question: "Follow-up?" }]);
  });

  it("groups maintainer contacts by kind and label and marks a recurring kind (charter reflection)", async () => {
    const paths = await world();
    const c = (at: string, label: string, text: string) => record(paths, "maintainer.contact", at, { channel: "issue", kind: "question", label, text });
    await c("2026-11-04T00:00:00.000Z", "spec", "a"); await c("2026-11-05T00:00:00.000Z", "spec", "b"); await c("2026-11-06T00:00:00.000Z", "plan", "c");
    const root = mkdtempSync(join(tmpdir(), "root-"));
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "docs/charter.md"), "# Charter\n\nFirst clause.\n\nSecond clause.\n");
    const input = await buildReflectionInput(deps(paths), registry()["charter-reflection"]!, "r", FROM, root);
    expect(input.maintainer_contacts).toEqual([
      { kind: "question", label: "spec", count: 2, first: "2026-11-04T00:00:00.000Z", last: "2026-11-05T00:00:00.000Z", examples: ["a", "b"], recurring: true },
      { kind: "question", label: "plan", count: 1, first: "2026-11-06T00:00:00.000Z", last: "2026-11-06T00:00:00.000Z", examples: ["c"], recurring: false },
    ]);
    expect((input.charter as { n: number }[]).map((x) => x.n)).toEqual([1, 2, 3]);
    expect(validate("reflection-input", input)).toEqual({ ok: true });
  });

  it("reports an issue's current state, with the last abandonment apart (spec 238 AC-8)", async () => {
    const paths = await world();
    await record(paths, "issue.released", "2026-11-05T00:00:00.000Z", { reason: "abandoned" }, { issue: 41 });
    await record(paths, "issue.released", "2026-11-03T00:00:00.000Z", { reason: "abandoned" }, { issue: 42 });
    await record(paths, "issue.released", "2026-11-06T00:00:00.000Z", { reason: "abandoned" }, { issue: 42 });
    const plan = { title: "T", summary: "s", observations: [], items: [item(0, { existing_issue: 42 })], metrics_note: "", open_questions_note: "", deferred: [] };
    await record(paths, "reflection.plan", "2026-11-01T00:00:00.000Z", { plan, plan_key: "delivery-reflection-1", plan_issue: 40, filed: [41] }, { agent: "delivery-reflection" });
    const issues = [issueData(41, { labels: ["validated", "class:tooling"] }), issueData(42, { labels: ["in-progress"] })];
    for (const agent of ["delivery-reflection", "meta-reflection"]) {
      const input = await buildReflectionInput(deps(paths, {}, issues), registry()[agent]!, "r", FROM, mkdtempSync(join(tmpdir(), "root-")));
      const [p] = (agent === "meta-reflection" ? input.all_plans : input.previous_plans) as { filed: unknown[]; pointed_at: unknown[] }[];
      expect(p!.filed).toEqual([{ issue: 41, state: "open", last_abandoned_at: "2026-11-05T00:00:00.000Z" }]);
      expect(p!.pointed_at).toEqual([{ issue: 42, state: "in progress", last_abandoned_at: "2026-11-06T00:00:00.000Z" }]);
    }
  });

  it("shows a plan's abandoned issue as abandoned in previous_plans, and lists open bot issues", async () => {
    const paths = await world();
    await record(paths, "issue.released", "2026-11-05T00:00:00.000Z", { reason: "abandoned" }, { issue: 41 });
    const plan = { title: "T", summary: "s", observations: [], items: [], metrics_note: "", open_questions_note: "", deferred: [] };
    await record(paths, "reflection.plan", "2026-11-01T00:00:00.000Z", { plan, plan_key: "delivery-reflection-1", plan_issue: 40, filed: [41, 42] }, { agent: "delivery-reflection" });
    const input = await buildReflectionInput(deps(paths, {}, [issueData(41, { state: "closed", labels: ["abandoned"] }), issueData(42, { labels: ["in-progress"] }), issueData(43, { author: "someone" })]), registry()["delivery-reflection"]!, "r", FROM, mkdtempSync(join(tmpdir(), "root-")));
    const [p] = input.previous_plans as { plan_issue: number; filed: { issue: number; state: string }[] }[];
    expect(p!.filed).toEqual([{ issue: 41, state: "abandoned", last_abandoned_at: "2026-11-05T00:00:00.000Z" }, { issue: 42, state: "in progress" }]);
    expect(p).toHaveProperty("plan", plan);
    expect((input.open_bot_issues as { number: number }[]).map((i) => i.number)).toEqual([42]);
  });

  it("lists per open bot issue the plan items of the last 30 days that pointed at it (spec 239 AC-4)", async () => {
    const paths = await world();
    const at = (d: number) => new Date(NOW.getTime() + d * 86400000).toISOString();
    const it_ = (n: number, existing_issue: number) => ({ title: `Title ${n}`, body: `Body ${n}`, class: "class:tooling", kind: "bottleneck", existing_issue });
    const plan = (items: object[]) => ({ title: "T", summary: "s", observations: [], items, metrics_note: "", open_questions_note: "", deferred: [] });
    await record(paths, "reflection.plan", at(-40), { plan: plan([it_(1, 41)]), plan_key: "k1", plan_issue: 10, filed: [] }, { agent: "delivery-reflection" });
    await record(paths, "reflection.plan", at(-5), { plan: plan([it_(2, 41)]), plan_key: "k2", plan_issue: 11, filed: [] }, { agent: "meta-reflection" });
    await record(paths, "reflection.plan", at(-1), { plan: plan([it_(3, 41), it_(4, 41)]), plan_key: "k3", plan_issue: 12, filed: [] }, { agent: "delivery-reflection" });
    const input = await buildReflectionInput(deps(paths, {}, [issueData(41), issueData(42)]), registry()["delivery-reflection"]!, "r", FROM, mkdtempSync(join(tmpdir(), "root-")));
    const open = input.open_bot_issues as { number: number; pointed_by: unknown[] }[];
    expect(open.find((i) => i.number === 41)!.pointed_by).toEqual([
      { agent: "meta-reflection", at: at(-5), plan_issue: 11, plan_key: "k2", item_title: "Title 2", item_body: "Body 2" },
      { agent: "delivery-reflection", at: at(-1), plan_issue: 12, plan_key: "k3", item_title: "Title 3", item_body: "Body 3" },
      { agent: "delivery-reflection", at: at(-1), plan_issue: 12, plan_key: "k3", item_title: "Title 4", item_body: "Body 4" },
    ]);
    expect(open.find((i) => i.number === 42)!.pointed_by).toEqual([]);
    expect(validate("reflection-input", input)).toEqual({ ok: true });
  });

  const fatesPlan = (items: object[] | undefined) => ({ title: "T", summary: "s", observations: [], ...(items ? { items } : {}), metrics_note: "", open_questions_note: "", deferred: [] });
  type Fates = { filed: unknown[]; pointed_at: unknown[] };
  // 41 and 5 are closed without a pull request; 42 is abandoned.
  const fatesDeps = (paths: ReturnType<typeof statePaths>) => deps(paths, {
    gh: { listIssues: async () => [], issue: async (n: number) => ({ number: n, author: "bot", state: "closed", labels: n === 42 ? ["abandoned"] : [], closedAt: null, pullRequests: [] }) },
  });
  const inputFor = async (paths: ReturnType<typeof statePaths>, agent: string) =>
    buildReflectionInput(fatesDeps(paths), registry()[agent]!, "r", FROM, mkdtempSync(join(tmpdir(), "root-")));
  const planned = async (items: object[] | undefined, filed: number[]) => {
    const paths = await world();
    // The backfill's writer skips the payload check, so a plan without `items` can be recorded.
    const write = items ? record : (p: typeof paths, kind: "reflection.plan", at: string, payload: Record<string, unknown>, who: { agent: string }) => recordBackfillEvent(p, { at, kind, payload, ...who });
    await write(paths, "reflection.plan", "2026-11-05T00:00:00.000Z", { plan: fatesPlan(items), plan_key: "delivery-reflection-1", plan_issue: 40, filed }, { agent: "delivery-reflection" });
    return paths;
  };

  it("reports a plan's filed and pointed-at issues apart, in previous_plans and all_plans (spec 180 AC-3)", async () => {
    const paths = await planned([item(0), item(1, { existing_issue: 41 }), item(2, { existing_issue: 41 })], [42]);
    const expected = { filed: [{ issue: 42, state: "abandoned" }], pointed_at: [{ issue: 41, state: "closed" }] };
    for (const agent of ["delivery-reflection", "charter-reflection", "meta-reflection"]) {
      const [p] = (await inputFor(paths, agent)).previous_plans as Fates[];
      expect(p).toMatchObject(expected);
    }
    const [all] = (await inputFor(paths, "meta-reflection")).all_plans as Fates[];
    expect(all).toMatchObject(expected);
  });

  it("drops pointed-at numbers from the filed of an event recorded before spec 180 (AC-4)", async () => {
    const paths = await planned([item(0), item(1, { existing_issue: 5 })], [41, 5]);
    const [p] = (await inputFor(paths, "delivery-reflection")).previous_plans as Fates[];
    expect(p!.filed).toEqual([{ issue: 41, state: "closed" }]);
    expect(p!.pointed_at).toEqual([{ issue: 5, state: "closed" }]);
  });

  it("has an empty pointed_at for a plan without existing issues, or without items (spec 180 AC-5)", async () => {
    for (const items of [[item(0)], undefined]) {
      const [p] = (await inputFor(await planned(items, [42]), "delivery-reflection")).previous_plans as Fates[];
      expect(p!.filed).toEqual([{ issue: 42, state: "abandoned" }]);
      expect(p!.pointed_at).toEqual([]);
    }
  });

  it("derives design_tree from a fixture repository: the adding commit's (#N), the merge events, planned children", async () => {
    const paths = await world();
    const root = mkdtempSync(join(tmpdir(), "repo-"));
    git(root, "init", "-q", "-b", "main");
    const put = (p: string, c: string) => { mkdirSync(join(root, p, ".."), { recursive: true }); writeFileSync(join(root, p), c); };
    put("docs/charter.md", "# Charter\n");
    put("docs/delivery-system-design.md", "Parent: docs/charter.md\n## Children\n- `docs/designs/x.md`\n");
    put("docs/designs/x.md", "Parent: docs/delivery-system-design.md\n## Children\n- `specs/010-a/spec.md`\n- `docs/designs/missing.md`\n- planned: nolink\n  title: No link\n  brief: b\n- planned: dead\n  title: Dead one\n  brief: b\n  issue: #99\n");
    git(root, "add", "-A"); git(root, "commit", "-q", "-m", "init");
    put("specs/010-a/spec.md", "# 010. A\n\nStatus: written\n");
    put("specs/011-b/spec.md", "# 011. B\n\nStatus: written\n");
    git(root, "add", "-A"); git(root, "commit", "-q", "-m", "spec 010: a (#500)");
    await merge(paths, 17, 500, "2026-10-01T00:00:00.000Z");
    await merge(paths, 17, 510, "2026-11-05T00:00:00.000Z");
    const input = await buildReflectionInput(deps(paths, {}, [issueData(99, { state: "closed", labels: ["abandoned"] })]), registry()["delivery-reflection"]!, "r", FROM, root);
    const tree = input.design_tree as { designs: { path: string; children: Record<string, unknown>[] }[]; specs: Record<string, unknown>[] };
    expect(tree.specs.find((s) => s.path === "specs/010-a/spec.md")).toMatchObject({ status: "written", issue: 17, implemented: true });
    // spec 011 was added by the same commit, whose (#500) names issue 17 too: both derive from the commit.
    const x = tree.designs.find((d) => d.path === "docs/designs/x.md")!;
    expect(x.children).toContainEqual({ kind: "file", path: "docs/designs/missing.md", exists: false });
    expect(x.children).toContainEqual({ kind: "planned", slug: "nolink", title: "No link", issue: null, done: false, dead: false });
    expect(x.children).toContainEqual({ kind: "planned", slug: "dead", title: "Dead one", issue: 99, done: false, dead: true });
    expect(validate("reflection-input", input)).toEqual({ ok: true });
  });
  it("sets implemented false when only the spec's own PR merged, and null with no issue", async () => {
    const paths = await world();
    const root = mkdtempSync(join(tmpdir(), "repo-"));
    git(root, "init", "-q", "-b", "main");
    mkdirSync(join(root, "specs/020-c"), { recursive: true });
    writeFileSync(join(root, "specs/020-c/spec.md"), "Status: written\n");
    git(root, "add", "-A"); git(root, "commit", "-q", "-m", "spec 020 (#600)");
    mkdirSync(join(root, "specs/021-d"), { recursive: true });
    writeFileSync(join(root, "specs/021-d/spec.md"), "Status: written\n");
    git(root, "add", "-A"); git(root, "commit", "-q", "-m", "no number here");
    await merge(paths, 30, 600, "2026-10-01T00:00:00.000Z");
    const input = await buildReflectionInput(deps(paths), registry()["delivery-reflection"]!, "r", FROM, root);
    const specs = (input.design_tree as { specs: Record<string, unknown>[] }).specs;
    expect(specs.find((s) => s.path === "specs/020-c/spec.md")).toMatchObject({ issue: 30, implemented: false });
    expect(specs.find((s) => s.path === "specs/021-d/spec.md")).toMatchObject({ issue: null, implemented: null });
  });

  describe("design_tree's issue and implemented (spec 202)", () => {
    type Added = { spec: string; text?: string; subject: string; extra?: string[] };
    /** A fixture repository: one commit per spec, with the given subject, adding the spec and any extra paths. */
    function repoWith(...adds: Added[]) {
      const root = mkdtempSync(join(tmpdir(), "repo-"));
      git(root, "init", "-q", "-b", "main");
      const put = (p: string, c: string) => { mkdirSync(join(root, p, ".."), { recursive: true }); writeFileSync(join(root, p), c); };
      put("docs/charter.md", "# Charter\n");
      git(root, "add", "-A"); git(root, "commit", "-q", "-m", "init");
      for (const a of adds) {
        put(`specs/${a.spec}/spec.md`, a.text ?? `# ${a.spec}\n\nStatus: written\n`);
        for (const x of a.extra ?? []) put(x, "x\n");
        git(root, "add", "-A"); git(root, "commit", "-q", "-m", a.subject);
      }
      return root;
    }
    type State = Awaited<ReturnType<ReflectionDeps["gh"]["issue"]>>;
    /** A fake `gh` whose `issue` answers from `answer` and records every number it is asked. */
    function ghWith(listing: IssueData[], answer: (n: number) => State | Promise<State> = () => null) {
      const calls: number[] = [];
      return { calls, gh: { listIssues: async () => listing, issue: async (n: number) => { calls.push(n); return answer(n); } } };
    }
    const closed = (n: number, stateReason: string | null, pullRequests: number[]): State => ({ number: n, author: "bot", state: "closed", labels: [], closedAt: "2026-11-01T00:00:00Z", pullRequests, stateReason });
    async function tree(paths: ReturnType<typeof statePaths>, root: string, gh: ReflectionDeps["gh"]) {
      const input = await buildReflectionInput(deps(paths, { gh }), registry()["delivery-reflection"]!, "r", FROM, root);
      expect(validate("reflection-input", input)).toEqual({ ok: true });
      const specs = (input.design_tree as { specs: { path: string; issue: number | null; implemented: boolean | null }[] }).specs;
      return { input, spec: (dir: string) => specs.find((s) => s.path === `specs/${dir}/spec.md`) };
    }

    it("reads the issue from a scheduler squash merge's subject, and the build from a merge event (AC-4)", async () => {
      const root = repoWith({ spec: "030-e", subject: "Spec 030: e (issue #41) (#700)" });
      const paths = await world();
      await merge(paths, 41, 705, "2026-10-01T00:00:00.000Z");
      const g = ghWith([]);
      expect((await tree(paths, root, g.gh)).spec("030-e")).toMatchObject({ issue: 41, implemented: true });
      expect(g.calls).toEqual([]);
      const open = ghWith([issueData(41)]);
      expect((await tree(await world(), root, open.gh)).spec("030-e")).toMatchObject({ issue: 41, implemented: false });
      expect(open.calls).not.toContain(41);
    });

    it("reads the issue from the status paragraph when the subject names none, and only its for issue form (AC-5)", async () => {
      const root = repoWith(
        { spec: "031-f", subject: "spec 031: f (#710)", text: "# 031. F\n\nStatus: written 2026-10-29 from the design for issues #52 and\n#53; specs derived from it need no approval.\nClass: bug.\n" },
        { spec: "032-g", subject: "spec 032: g (#711)", text: "# 032. G\n\nStatus: written for the abandonment of issue #15 (PR #77).\n" },
      );
      const t = await tree(await world(), root, ghWith([]).gh);
      expect(t.spec("031-f")).toMatchObject({ issue: 52, implemented: false });
      expect(t.spec("032-g")).toMatchObject({ issue: null, implemented: null });
    });

    describe("asks GitHub what the events do not (AC-6)", () => {
      const root = () => repoWith({ spec: "040-h", subject: "Spec 040: h (issue #60) (#720)" });
      const cases: [string, (n: number) => State | Promise<State>, boolean][] = [
        ["completed with another merged PR", (n) => closed(n, "completed", [720, 725]), true],
        ["completed with only the adding PR", (n) => closed(n, "completed", [720]), false],
        ["closed as not planned", (n) => closed(n, "not_planned", [725]), false],
        ["no state", () => null, false],
        ["a throw", () => { throw new Error("boom"); }, false],
      ];
      for (const [name, answer, implemented] of cases) {
        it(`${name} gives implemented ${implemented}`, async () => {
          const g = ghWith([issueData(60, { state: "closed" })], answer);
          const t = await tree(await world(), root(), g.gh);
          expect(t.spec("040-h")).toMatchObject({ issue: 60, implemented });
          expect(g.calls).toEqual([60]);
          expect(t.input.findings_pending).toBeDefined();
        });
      }
      it("asks once for two specs of the same issue, comparing each spec's own adding PR", async () => {
        const r = repoWith({ spec: "040-h", subject: "Spec 040: h (issue #60) (#720)" }, { spec: "041-i", subject: "Spec 041: i (issue #60) (#725)" });
        const g = ghWith([issueData(60, { state: "closed" })], (n) => closed(n, "completed", [720]));
        const t = await tree(await world(), r, g.gh);
        expect(g.calls).toEqual([60]);
        expect(t.spec("040-h")).toMatchObject({ issue: 60, implemented: false });
        expect(t.spec("041-i")).toMatchObject({ issue: 60, implemented: true });
      });
    });

    it("marks a spec added with its build implemented without asking GitHub (AC-7)", async () => {
      const text = "# 032. G\n\nStatus: written for issue #70.\n";
      const g = ghWith([]);
      const withCode = repoWith({ spec: "032-g", text, subject: "fix(scheduler): g (spec 032) (#730)", extra: ["tools/x/src/g.ts"] });
      expect((await tree(await world(), withCode, g.gh)).spec("032-g")).toMatchObject({ issue: 70, implemented: true });
      expect(g.calls).not.toContain(70);
      const docsOnly = repoWith({ spec: "032-g", text, subject: "fix(scheduler): g (spec 032) (#730)", extra: ["docs/designs/g.md"] });
      expect((await tree(await world(), docsOnly, ghWith([]).gh)).spec("032-g")).toMatchObject({ issue: 70, implemented: false });
    });
  });
});

import { readFileSync } from "node:fs";
import { applyReflectionResult, rankingOf, planMarker, itemMarker, commentMarker, type ApplyDeps, type ReflectionResult, type PlanItem } from "../src/reflection/apply.ts";
import { openIndex } from "../src/events/index.ts";

interface FakeIssue { number: number; title: string; body: string; labels: string[]; author: string; state: "open" | "closed"; comments: { author: string; body: string }[]; labelEvents?: { label: string; actor: string; action: "labeled" | "unlabeled"; at: string }[] }
function fakeGh(seed: FakeIssue[] = []) {
  const issues = new Map(seed.map((i) => [i.number, i]));
  let next = 100;
  const called = new Set<string>();
  const failAt = { create: 0, n: 0, addLabels: 0, labelN: 0 };
  const addLabelCalls: { issue: number; labels: string[] }[] = [];
  const labelEventCalls: number[] = [];
  const removeLabelCalls: { issue: number; label: string }[] = [];
  const tap = <T extends (...a: never[]) => unknown>(name: string, fn: T) => ((...a: never[]) => { called.add(name); return fn(...a); }) as T;
  const gh = {
    createIssue: tap("createIssue", async (title: string, body: string, labels: string[]) => {
      if (failAt.create && ++failAt.n === failAt.create) throw new Error("boom");
      const number = next++;
      issues.set(number, { number, title, body, labels, author: "bot", state: "open", comments: [] });
      return number;
    }),
    comment: tap("comment", async (n: number, body: string) => { issues.get(n)!.comments.push({ author: "bot", body }); return { id: 1, created_at: "x" }; }),
    listComments: tap("listComments", async (n: number) => (issues.get(n)?.comments ?? []).map((c, i) => ({ id: i, author: c.author, at: "x", body: c.body }))),
    closeIssue: tap("closeIssue", async (n: number, c: string) => { if (c) issues.get(n)!.comments.push({ author: "bot", body: c }); issues.get(n)!.state = "closed"; }),
    setIssueBody: tap("setIssueBody", async (n: number, body: string) => { issues.get(n)!.body = body; }),
    searchOpenIssuesByMarker: tap("searchOpenIssuesByMarker", async (m: string) => [...issues.values()].filter((i) => i.state === "open" && i.body.includes(m)).map((i) => issueData(i.number, { title: i.title, author: i.author, body: i.body, labels: i.labels }))),
    issue: tap("issue", async (n: number) => { const i = issues.get(n); return i ? { number: n, author: i.author, state: i.state, labels: i.labels, closedAt: null, pullRequests: [] } : null; }),
    listOpenIssuesByLabel: tap("listOpenIssuesByLabel", async (label: string) => [...issues.values()].filter((i) => i.state === "open" && i.labels.includes(label)).map((i) => issueData(i.number, { title: i.title, author: i.author, body: i.body, labels: i.labels }))),
    labelEvents: tap("labelEvents", async (n: number) => { labelEventCalls.push(n); return issues.get(n)?.labelEvents ?? []; }),
    addLabels: tap("addLabels", async (n: number, labels: string[]) => {
      if (failAt.addLabels && ++failAt.labelN === failAt.addLabels) throw new Error("label boom");
      addLabelCalls.push({ issue: n, labels });
      const i = issues.get(n)!;
      for (const l of labels) if (!i.labels.includes(l)) { i.labels = [...i.labels, l]; (i.labelEvents ??= []).push({ label: l, actor: "bot", action: "labeled", at: "x" }); }
    }),
    removeLabel: tap("removeLabel", async (n: number, label: string) => {
      removeLabelCalls.push({ issue: n, label });
      const i = issues.get(n)!;
      i.labels = i.labels.filter((l) => l !== label);
      (i.labelEvents ??= []).push({ label, actor: "bot", action: "unlabeled", at: "x" });
    }),
  };
  return { gh: gh as unknown as ApplyDeps["gh"], issues, called, failAt, addLabelCalls, removeLabelCalls, labelEventCalls };
}
const body = (extra = "") => `What: change X. Why: evidence from issue 12 and the merged_per_week metric shows a slow stage. How to tell: issue_to_merge_days should fall. ${extra}`.padEnd(220, ".");
const item = (i: number, over: Partial<PlanItem> = {}): PlanItem => ({ title: `Item ${i}`, body: body(), class: "class:tooling", kind: "bottleneck", ...over });
const resultOf = (items: PlanItem[], over: Partial<ReflectionResult["plan"]> = {}): ReflectionResult => ({ summary: "s", plan: { title: "T", summary: "The summary", observations: [{ what: "obs", evidence: "ev" }], items, metrics_note: "m", open_questions_note: "none", deferred: [], ...over } });
async function applyWorld(over: Partial<ApplyDeps> = {}, seed: FakeIssue[] = []) {
  const paths = await world();
  const f = fakeGh(seed);
  let clock = NOW.getTime();
  let directCalls = 0;
  const logs: Record<string, unknown>[] = [];
  const base: ApplyDeps = { paths, gh: f.gh, botLogin: "bot", classes: ["class:product", "class:bug", "class:tooling", "class:dependency"], maxIssues: 8, ranking: null, now: () => new Date((clock += 60_000)), log: (e) => { logs.push(e); }, applyDirect: async () => { directCalls++; return ["set_parameter {}: applied"]; }, ...over };
  const run = (result: ReflectionResult, o: { key?: string; questions?: { issue: number | null; stage: string; sent_at: string; question: string }[]; agent?: string } = {}) =>
    applyReflectionResult(base, { def: registry()[o.agent ?? "delivery-reflection"]!, result, planKey: o.key ?? "delivery-reflection-1", runId: `standing-delivery-reflection-1-${clock}`, input: { open_questions: o.questions ?? [] } });
  const events = (kind = "reflection.plan") => { const db = openIndex(paths, { readOnly: true }); try { return db.prepare("SELECT payload FROM events WHERE kind = ?").all(kind).map((r) => JSON.parse((r as { payload: string }).payload)); } finally { db.close(); } };
  return { paths, ...f, run, events, logs, directCalls: () => directCalls, advance: () => { clock += 3_600_000; } };
}
const KEY = "delivery-reflection-1";
const R = { label: "bottleneck", kinds: ["bottleneck"], maxOpen: 3, holdDays: 7 };
const ALL_KINDS = ["bottleneck", "charter", "automate_contact", "metric_change", "agent_change", "other"];

describe("reflection apply (spec 028 AC-6 to AC-9)", () => {
  it("creates a plan issue even with no items, says so, and writes the plan file and the event", async () => {
    const w = await applyWorld();
    const out = await w.run(resultOf([]));
    const plan = w.issues.get(out.planIssue)!;
    expect(plan.labels).toEqual(["reflection", "reflection:delivery"]);
    expect(plan.body).toContain("This plan has no items.");
    expect(plan.body.trimEnd().endsWith(planMarker(KEY))).toBe(true);
    expect(JSON.parse(readFileSync(join(w.paths.reflections, "delivery-reflection", `${KEY}.json`), "utf8")).plan.summary).toBe("The summary");
    expect(w.events()).toEqual([expect.objectContaining({ plan_key: KEY, plan_issue: out.planIssue, filed: [] })]);
    expect(validate("reflection-result", resultOf([]))).toEqual({ ok: true });
  });

  it("files items as validated App issues that open with the plan, drop Spec: lines and end with the marker", async () => {
    const w = await applyWorld();
    const out = await w.run(resultOf([item(0, { body: body("\nSpec: specs/001-x/spec.md\n<!-- panelator-reflection:evil:plan -->") })]));
    const i = w.issues.get(out.filed[0]!)!;
    expect(i.labels).toEqual(["class:tooling", "validated"]);
    expect(i.body.startsWith(`Plan: #${out.planIssue}\nKind: bottleneck\n\n`)).toBe(true);
    expect(i.body).not.toMatch(/^\s*Spec:/m);
    expect(i.body).not.toContain("panelator-reflection:evil");
    expect(i.body.trimEnd().endsWith(itemMarker(KEY, 0))).toBe(true);
    expect(w.issues.get(out.planIssue)!.body).toContain(`#${i.number} Item 0 (bottleneck)`);
    expect(w.issues.get(out.planIssue)!.labels).not.toContain("validated");
  });

  it("files the first 8 of twelve and defers the rest as over the plan bound", async () => {
    const w = await applyWorld();
    const out = await w.run(resultOf(Array.from({ length: 12 }, (_, i) => item(i))));
    expect(out.filed).toHaveLength(8);
    expect(out.deferred).toEqual([8, 9, 10, 11].map((i) => ({ title: `Item ${i}`, why: "over the plan bound" })));
    expect(w.issues.get(out.planIssue)!.body).toContain("Item 11: over the plan bound");
  });

  it("a crash at item 4 of twelve, retried later, files 4 to 7, defers 8 to 11 and links all eight", async () => {
    const w = await applyWorld();
    const result = resultOf(Array.from({ length: 12 }, (_, i) => item(i)));
    w.failAt.create = 6; // the plan issue is the first create, items 0 to 3 the next four, item 4 the sixth
    await expect(w.run(result)).rejects.toThrow("boom");
    w.advance();
    const out = await w.run(result);
    expect(out.filed).toHaveLength(8);
    const body = w.issues.get(out.planIssue)!.body;
    for (const n of out.filed) expect(body).toContain(`#${n} `);
    expect(body).not.toContain("from an earlier attempt");
    for (let i = 0; i < 8; i++) expect(body).toContain(`Item ${i} (`);
    expect(out.deferred.map((d) => d.title)).toEqual(["Item 8", "Item 9", "Item 10", "Item 11"]);
    expect([...w.issues.values()].filter((i) => i.labels.includes("validated"))).toHaveLength(8);
    expect([...w.issues.values()].filter((i) => i.labels.includes("reflection"))).toHaveLength(1);
    expect(w.events()).toHaveLength(1);
  });

  it("a crash after the plan issue creates no second plan issue and the rewritten body names the items of both attempts", async () => {
    const w = await applyWorld();
    const result = resultOf([item(0), item(1), item(2)]);
    w.failAt.create = 3; // plan, item 0, then item 1 fails
    await expect(w.run(result)).rejects.toThrow("boom");
    w.advance();
    const out = await w.run(result);
    expect([...w.issues.values()].filter((i) => i.labels.includes("reflection"))).toHaveLength(1);
    const body = w.issues.get(out.planIssue)!.body;
    for (const n of out.filed) expect(body).toContain(`#${n} `);
    expect(out.filed).toHaveLength(3);
    // the item found by its marker was left as it was
    expect(w.issues.get(out.filed[0]!)!.body).toContain(`Plan: #${out.planIssue}`);
  });

  it("counts all existing items of the key before creating anything on a changed retry", async () => {
    const w = await applyWorld();
    await w.run(resultOf(Array.from({ length: 8 }, (_, i) => item(i))));
    w.advance();
    const out = await w.run(resultOf([item(0, { class: "invalid" }), ...Array.from({ length: 8 }, (_, i) => item(i + 1))]));
    expect([...w.issues.values()].filter((i) => i.labels.includes("validated"))).toHaveLength(8);
    expect(out.deferred).toContainEqual({ title: "Item 8", why: "over the plan bound" });
    // spec 184 AC-2: the issue filed at index 0 is still linked although its item is now deferred
    expect(out.filed).toHaveLength(8);
    const first = [...w.issues.values()].find((i) => i.body.includes(itemMarker(KEY, 0)))!.number;
    expect(out.filed[0]).toBe(first);
    const plan = w.issues.get(out.planIssue)!.body;
    expect(plan).toContain(`- #${first} Item 0 (bottleneck, from an earlier attempt)`);
    expect(plan.split("## Deferred")[1]).toContain("- Item 0: class invalid is not a class label");
  });

  // Spec 184: a first attempt that crashes at item 4, so items 0 to 3 are filed, then a retry with a shorter result.
  async function crashedAfterFour(seed: FakeIssue[] = []) {
    const w = await applyWorld({}, seed);
    w.failAt.create = 6;
    await expect(w.run(resultOf(Array.from({ length: 5 }, (_, i) => item(i))))).rejects.toThrow("boom");
    w.advance();
    const earlier = [0, 1, 2, 3].map((i) => [...w.issues.values()].find((x) => x.number >= 100 && x.body.includes(itemMarker(KEY, i)))!.number);
    const retry = () => w.run(resultOf([item(0), item(1)]));
    return { ...w, earlier, retry };
  }
  const section = (body: string, name: string) => body.split(`## ${name}\n`)[1]!.split("\n\n")[0]!;

  it("a shorter retry links the earlier attempt's issues (spec 184 AC-1)", async () => {
    const w = await crashedAfterFour();
    const before = w.issues.size;
    const out = await w.retry();
    expect(w.issues.size).toBe(before);
    expect(out.filed).toEqual(w.earlier);
    expect(w.events()).toEqual([expect.objectContaining({ filed: w.earlier })]);
    expect(section(w.issues.get(out.planIssue)!.body, "Items").split("\n")).toEqual([
      `- #${w.earlier[0]} Item 0 (bottleneck)`,
      `- #${w.earlier[1]} Item 1 (bottleneck)`,
      `- #${w.earlier[2]} Item 2 (bottleneck, from an earlier attempt)`,
      `- #${w.earlier[3]} Item 3 (bottleneck, from an earlier attempt)`,
    ]);
  });

  it("a retry with no items still lists what was filed (spec 184 AC-3)", async () => {
    const w = await applyWorld();
    w.failAt.create = 3;
    await expect(w.run(resultOf([item(0), item(1)]))).rejects.toThrow("boom");
    w.advance();
    const out = await w.run(resultOf([]));
    const plan = w.issues.get(out.planIssue)!.body;
    expect(out.filed).toHaveLength(1);
    expect(section(plan, "Items")).toBe(`- #${out.filed[0]} Item 0 (bottleneck, from an earlier attempt)`);
    expect(plan).not.toContain("This plan has no items.");
  });

  it("a result whose only item is deferred says None, not that the plan has no items (spec 184 AC-3)", async () => {
    const w = await applyWorld();
    const out = await w.run(resultOf([item(0, { class: "invalid" })]));
    const plan = w.issues.get(out.planIssue)!.body;
    expect(section(plan, "Items")).toBe("None.");
    expect(plan).not.toContain("This plan has no items.");
    expect(section(plan, "Deferred")).toBe("- Item 0: class invalid is not a class label");
    expect(out.filed).toEqual([]);
  });

  it("sweeps only open App-authored item issues of the plan key (spec 184 AC-4)", async () => {
    const stray = (number: number, over: Partial<FakeIssue>): FakeIssue => ({ number, title: `Stray ${number}`, body: itemMarker(KEY, 7), labels: [], author: "bot", state: "open", comments: [], ...over });
    const w = await crashedAfterFour([stray(5, { author: "collab" }), stray(6, { state: "closed" }), stray(7, { body: itemMarker("delivery-reflection-0", 7) })]);
    const out = await w.retry();
    expect(out.filed).toEqual(w.earlier);
    const plan = w.issues.get(out.planIssue)!.body;
    for (const n of [5, 6, 7]) expect(plan).not.toContain(`#${n} `);
    expect(plan).not.toContain("Stray");
  });

  it("lists a swept issue without a Kind: line as other (spec 184 AC-5)", async () => {
    const w = await crashedAfterFour();
    const i = w.issues.get(w.earlier[3]!)!;
    i.body = i.body.replace(/^Kind:.*\n/m, "");
    const out = await w.retry();
    expect(w.issues.get(out.planIssue)!.body).toContain(`#${i.number} Item 3 (other, from an earlier attempt)`);
  });

  it("applies the direct actions once per plan key, and lists them in the plan", async () => {
    const w = await applyWorld();
    const result = resultOf([item(0), item(1)]);
    w.failAt.create = 3;
    await expect(w.run(result)).rejects.toThrow("boom");
    w.advance();
    const out = await w.run(result);
    expect(w.directCalls()).toBe(1);
    expect(w.issues.get(out.planIssue)!.body).toContain("- set_parameter {}: applied");
  });

  it("comments once on an existing_issue, even across a retry", async () => {
    const w = await applyWorld({}, [{ number: 5, title: "old", body: "b", labels: [], author: "bot", state: "open", comments: [] }]);
    const result = resultOf([item(0, { existing_issue: 5 })]);
    await w.run(result);
    w.advance();
    await w.run(result);
    const comments = w.issues.get(5)!.comments;
    expect(comments).toHaveLength(1);
    expect(comments[0]!.body.trimEnd().endsWith(commentMarker(KEY, 0))).toBe(true);
  });

  it("still comments on an issue an earlier plan pointed at the day before (spec 239 AC-6)", async () => {
    const w = await applyWorld({}, [{ number: 5, title: "old", body: "b", labels: [], author: "bot", state: "open", comments: [] }]);
    await record(w.paths, "reflection.plan", new Date(Date.now() - 86400000).toISOString(), { plan: resultOf([item(0, { existing_issue: 5 })]).plan, plan_key: "delivery-reflection-0", plan_issue: 7, filed: [] }, { agent: "delivery-reflection" });
    await w.run(resultOf([item(0, { existing_issue: 5 })]));
    expect(w.issues.get(5)!.comments).toHaveLength(1);
  });

  const seed5 = (): FakeIssue[] => [{ number: 5, title: "old", body: "b", labels: [], author: "bot", state: "open", comments: [] }];
  const validatedNumbers = (issues: Map<number, FakeIssue>) => [...issues.values()].filter((i) => i.labels.includes("validated")).map((i) => i.number);

  it("records and returns only the issues it filed, not the existing_issue it commented on (spec 180 AC-1)", async () => {
    const w = await applyWorld({}, seed5());
    const out = await w.run(resultOf([item(0), item(1), item(2, { existing_issue: 5 })]));
    expect(w.issues.get(5)!.comments).toHaveLength(1);
    expect(out.filed).toEqual(validatedNumbers(w.issues));
    expect(out.filed).toHaveLength(2);
    expect(out.filed.map((n) => w.issues.get(n)!.title)).toEqual(["Item 0", "Item 1"]);
    expect(out.filed).not.toContain(5);
    expect(w.events()).toEqual([expect.objectContaining({ filed: out.filed })]);
  });

  it("returns the same filed numbers on a retry after a crash after the items (spec 180 AC-1)", async () => {
    let crash = true;
    const w = await applyWorld({ applyDirect: async () => { if (crash) { crash = false; throw new Error("boom"); } return []; } }, seed5());
    const result = resultOf([item(0), item(1), item(2, { existing_issue: 5 })]);
    await expect(w.run(result)).rejects.toThrow("boom");
    const first = validatedNumbers(w.issues);
    expect(first).toHaveLength(2);
    w.advance();
    const out = await w.run(result);
    expect(out.filed).toEqual(first);
    expect(w.events()).toEqual([expect.objectContaining({ filed: first })]);
  });

  it("files nothing for a plan of only pointed-at items (spec 180 AC-2)", async () => {
    const w = await applyWorld({}, seed5());
    const out = await w.run(resultOf([item(0, { existing_issue: 5 })]));
    expect(out.filed).toEqual([]);
    expect(w.events()).toEqual([expect.objectContaining({ filed: [] })]);
    expect(w.issues.get(5)!.comments).toHaveLength(1);
  });

  it("lists an open question from the input although the agent's note says none", async () => {
    const w = await applyWorld();
    const out = await w.run(resultOf([], { open_questions_note: "none" }), { questions: [{ issue: 9, stage: "spec", sent_at: "2026-11-05T00:00:00.000Z", question: "Should we ship X?" }] });
    expect(w.issues.get(out.planIssue)!.body).toContain("- #9 (spec, sent 2026-11-05T00:00:00.000Z): Should we ship X?");
  });

  it("closes the previous plan by its recorded number, and leaves a collaborator's issue labelled reflection:delivery", async () => {
    const w = await applyWorld({}, [
      { number: 7, title: "Delivery plan", body: "x", labels: ["reflection", "reflection:delivery"], author: "bot", state: "open", comments: [] },
      { number: 8, title: "fake", body: "x", labels: ["reflection:delivery"], author: "collab", state: "open", comments: [] },
      { number: 9, title: "fake2", body: "x", labels: ["reflection:delivery"], author: "collab", state: "open", comments: [] },
    ]);
    await record(w.paths, "reflection.plan", "2026-11-01T00:00:00.000Z", { plan: resultOf([]).plan, plan_key: "delivery-reflection-0", plan_issue: 7, filed: [] }, { agent: "delivery-reflection" });
    const out = await w.run(resultOf([]));
    expect(w.issues.get(7)!.state).toBe("closed");
    expect(w.issues.get(7)!.comments[0]!.body).toContain(`#${out.planIssue}`);
    expect(w.issues.get(8)!.state).toBe("open");
    expect(w.issues.get(out.planIssue)!.state).toBe("open");
    // a predecessor recorded as a collaborator's issue is kept
    const w2 = await applyWorld({}, [{ number: 8, title: "fake", body: "x", labels: ["reflection:delivery"], author: "collab", state: "open", comments: [] }]);
    await record(w2.paths, "reflection.plan", "2026-11-01T00:00:00.000Z", { plan: resultOf([]).plan, plan_key: "delivery-reflection-0", plan_issue: 8, filed: [] }, { agent: "delivery-reflection" });
    await w2.run(resultOf([]));
    expect(w2.issues.get(8)!.state).toBe("open");
  });

  it("files a charter-change item and marks it in the plan; defers bad class, short body and a metric_change without rationale", async () => {
    const w = await applyWorld();
    const out = await w.run(resultOf([
      item(0, { body: body("Change docs/charter.md clause 3.") }),
      item(1, { class: "class:nonsense" }), item(2, { body: "short" }),
      item(3, { kind: "metric_change" }), item(4, { kind: "metric_change", body: `## Rationale\nwhy.\n${body()}` }),
    ]));
    expect(out.filed).toHaveLength(2);
    expect(w.issues.get(out.planIssue)!.body).toContain("charter change: needs the maintainer");
    expect(out.deferred.map((d) => d.why)).toEqual(["class class:nonsense is not a class label", "body is under 200 characters", "a metric_change needs a ## Rationale section"]);
  });

  it("calls only the GitHub operations of AC-8 and writes only under the state directory", async () => {
    // Spec 223 AC-7, spec 240 AC-8: the list grows by listOpenIssuesByLabel, labelEvents, addLabels and removeLabel, and both carry only the agent's own label.
    const stale = { label: "bottleneck", actor: "bot", action: "labeled" as const, at: "2026-10-01T00:00:00.000Z" };
    const seed = [5, 7, 8, 9].map((number) => ({ number, title: "old", body: "b", labels: number === 5 ? [] : ["bottleneck"], author: "bot", state: "open" as const, comments: [], labelEvents: number === 5 ? [] : [stale] }));
    const w = await applyWorld({ ranking: R }, seed);
    await w.run(resultOf([item(0), item(1, { existing_issue: 5 })]));
    expect([...w.called].sort()).toEqual(["addLabels", "comment", "createIssue", "issue", "labelEvents", "listComments", "listOpenIssuesByLabel", "removeLabel", "searchOpenIssuesByMarker", "setIssueBody"]);
    expect(w.addLabelCalls.length).toBe(2);
    expect(w.removeLabelCalls.length).toBe(2);
    for (const c of w.addLabelCalls) expect(c.labels).toEqual(["bottleneck"]);
    for (const c of w.removeLabelCalls) expect(c.label).toBe("bottleneck");
    const src = readFileSync(new URL("../src/reflection/apply.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/child_process|\.octokit/);
    expect([...src.matchAll(/addLabels\(([^)]*)\)/g)].map((m) => m[1])).toEqual(["l.issue, [label]"]);
    expect([...src.matchAll(/removeLabel\(([^)]*)\)/g)].map((m) => m[1])).toEqual(["c.issue, label"]);
    for (const m of src.matchAll(/(?:writeFile|rename|mkdir)\(([^,)]+)/g)) expect(m[1]).toMatch(/^(`\$\{file\}\.tmp`|dir|file)$/);
    expect(src).toMatch(/const dir = join\(d\.paths\.reflections/);
  });
});

describe("the reflection's items rank ahead (spec 223 AC-3 to AC-5, spec 240 AC-3 to AC-6)", () => {
  const B = { ranking: R };
  const open = (number: number, over: Partial<FakeIssue> = {}): FakeIssue => ({ number, title: `old ${number}`, body: "b", labels: [], author: "bot", state: "open", comments: [], ...over });
  const five = () => resultOf([item(0), item(1), item(2), item(3, { existing_issue: 5 }), item(4, { existing_issue: 6 })]);
  const labelled = (w: { issues: Map<number, FakeIssue> }) => [...w.issues.values()].filter((i) => i.labels.includes("bottleneck")).map((i) => i.number).sort((a, b) => a - b);
  const items = (w: { issues: Map<number, FakeIssue> }, plan: number) => w.issues.get(plan)!.body.split("## Items\n")[1]!.split("\n\n")[0]!.split("\n");
  const entries = (w: { logs: Record<string, unknown>[] }) => w.logs.filter((e) => e.kind === "reflection-ranking");

  it("labels the first three of five bottleneck items in index order and says so in the plan and the log", async () => {
    const w = await applyWorld(B, [open(5), open(6)]);
    const out = await w.run(five());
    expect(out.filed).toEqual([101, 102, 103]);
    expect(labelled(w)).toEqual([101, 102, 103]);
    expect(items(w, out.planIssue)).toEqual([
      "- #101 Item 0 (bottleneck, ranked ahead)", "- #102 Item 1 (bottleneck, ranked ahead)", "- #103 Item 2 (bottleneck, ranked ahead)",
      "- #5 Item 3 (bottleneck, existing issue, not ranked ahead: cap of 3 reached)", "- #6 Item 4 (bottleneck, existing issue, not ranked ahead: cap of 3 reached)",
    ]);
    expect(entries(w)).toEqual([{ kind: "reflection-ranking", agent: "delivery-reflection", plan_key: KEY, label: "bottleneck", labelled: [101, 102, 103], kept: [], released: [], skipped: [{ issue: 5, reason: "cap of 3 reached" }, { issue: 6, reason: "cap of 3 reached" }] }]);
    // AC-4: the label events are never read for an issue this attempt created.
    expect(w.labelEventCalls).toEqual([]);
  });

  it("counts the open issues already carrying the label, but not an abandoned one", async () => {
    const w = await applyWorld(B, [open(5), open(6), open(7, { labels: ["bottleneck"] }), open(8, { labels: ["bottleneck"] })]);
    await w.run(five());
    expect(labelled(w)).toEqual([7, 8, 101]);
    const w2 = await applyWorld(B, [open(5), open(6), open(7, { labels: ["bottleneck"] }), open(8, { labels: ["bottleneck", "abandoned"] })]);
    await w2.run(five());
    expect(labelled(w2)).toEqual([7, 8, 101, 102]);
  });

  it("skips a closed and an abandoned item issue, keeps a labelled one, handles a twice-named issue once, and labels no other kind or deferred item", async () => {
    const w = await applyWorld(B, [open(5, { state: "closed" }), open(6, { labels: ["abandoned"] }), open(7, { labels: ["bottleneck"] }), open(9)]);
    const out = await w.run(resultOf([
      item(0, { existing_issue: 5 }), item(1, { existing_issue: 6 }), item(2, { existing_issue: 7 }), item(3, { existing_issue: 9 }), item(4, { existing_issue: 9 }),
      item(5, { kind: "other" }), item(6, { class: "class:nonsense" }),
    ]));
    expect(labelled(w)).toEqual([7, 9]);
    expect(w.addLabelCalls).toEqual([{ issue: 9, labels: ["bottleneck"] }]);
    expect(items(w, out.planIssue)).toEqual([
      "- #5 Item 0 (bottleneck, existing issue, not ranked ahead: not open)", "- #6 Item 1 (bottleneck, existing issue, not ranked ahead: abandoned)",
      "- #7 Item 2 (bottleneck, existing issue, ranked ahead)", "- #9 Item 3 (bottleneck, existing issue, ranked ahead)", "- #9 Item 4 (bottleneck, existing issue, ranked ahead)",
      `- #${out.filed[0]} Item 5 (other)`,
    ]);
    expect(entries(w)).toEqual([expect.objectContaining({ labelled: [9], kept: [7], skipped: [{ issue: 5, reason: "not open" }, { issue: 6, reason: "abandoned" }] })]);
  });

  it("lists and labels nothing for an agent that does not label, and leaves its lines unchanged", async () => {
    const w = await applyWorld({}, [open(5)]);
    const out = await w.run(resultOf([item(0), item(1, { existing_issue: 5 })]), { agent: "charter-reflection" });
    expect([...w.called]).not.toContain("listOpenIssuesByLabel");
    expect([...w.called]).not.toContain("addLabels");
    expect([...w.called]).not.toContain("labelEvents");
    expect(items(w, out.planIssue)).toEqual(["- #101 Item 0 (bottleneck)", "- #5 Item 1 (bottleneck, existing issue)"]);
    expect(entries(w)).toEqual([]);
    const cfg = { reflection_ranking: { hold_days: 4, agents: { "delivery-reflection": { label: "bn", kinds: ["bottleneck"], max_open: 3 }, "meta-reflection": { label: "m", kinds: ["other"], max_open: 0 } } } };
    expect(rankingOf(cfg, "delivery-reflection")).toEqual({ label: "bn", kinds: ["bottleneck"], maxOpen: 3, holdDays: 4 });
    expect(rankingOf(cfg, "charter-reflection")).toBeNull();
    expect(rankingOf(cfg, "meta-reflection")).toBeNull();
  });

  it("writes no entry and makes no call for a plan without a bottleneck item", async () => {
    const w = await applyWorld(B);
    const out = await w.run(resultOf([item(0, { kind: "other" })]));
    expect(items(w, out.planIssue)).toEqual([`- #${out.filed[0]} Item 0 (other)`]);
    expect([...w.called]).not.toContain("listOpenIssuesByLabel");
    expect(entries(w)).toEqual([]);
  });

  it("fails when a label call fails, and the retry labels the same three and nothing more", async () => {
    const w = await applyWorld(B, [open(5), open(6)]);
    w.failAt.addLabels = 2;
    await expect(w.run(five())).rejects.toThrow("label boom");
    expect(labelled(w)).toEqual([101]);
    w.advance();
    const out = await w.run(five());
    expect(labelled(w)).toEqual([101, 102, 103]);
    expect(entries(w).at(-1)).toMatchObject({ labelled: [102, 103], kept: [101] });
    expect(items(w, out.planIssue).filter((l) => l.includes(", ranked ahead"))).toHaveLength(3);
  });

  it("tells the delivery reflection what the kind does, naming no number (AC-8)", () => {
    const text = readFileSync(join(agentsDir, "standing", "delivery-reflection.md"), "utf8");
    expect(text).toContain("ranked ahead");
    expect(text.split("ranked ahead")[1]!.split("most first.")[0]).not.toMatch(/\d/);
  });

  it("tells each reflection how its items are ranked, naming no number (spec 240 AC-9)", () => {
    for (const name of ["meta", "charter", "delivery"]) {
      const text = readFileSync(join(agentsDir, "standing", `${name}-reflection.md`), "utf8");
      expect(text, name).toContain("ranked ahead");
      expect(text, name).toContain("existing_issue");
      const para = text.split("\n\n").find((x) => x.startsWith("Ranking of plan items"))!;
      expect(para, name).toBeTruthy();
      expect(para, name).toContain("previous_plans");
      expect(para, name).toMatch(/week after the last plan that named it/);
      expect(para, name).not.toMatch(/\d/);
      if (name !== "delivery") expect(para, name).toContain("ranked ahead of older issues of the same kind of work");
    }
    expect(readFileSync(join(agentsDir, "standing", "meta-reflection.md"), "utf8")).toContain("Take no direct actions");
  });

  it("does not re-add a label another account removed, and re-adds one only the App removed (AC-4)", async () => {
    const removed = (actor: string) => [{ label: "bottleneck", actor: "bot", action: "labeled" as const, at: "1" }, { label: "bottleneck", actor, action: "unlabeled" as const, at: "2" }];
    const w = await applyWorld(B, [open(5, { labelEvents: removed("adam26davidson") }), open(6, { labelEvents: removed("bot") })]);
    const out = await w.run(resultOf([item(0, { existing_issue: 5 }), item(1, { existing_issue: 6 })]));
    expect(labelled(w)).toEqual([6]);
    expect(items(w, out.planIssue)).toEqual(["- #5 Item 0 (bottleneck, existing issue, not ranked ahead: label removed by hand)", "- #6 Item 1 (bottleneck, existing issue, ranked ahead)"]);
  });
});

describe("each reflection ranks its own items with its own label and cap (spec 240 AC-3 to AC-6)", () => {
  const META = { label: "ranked:meta", kinds: ALL_KINDS, maxOpen: 3, holdDays: 7 };
  const CHARTER = { label: "ranked:charter", kinds: ALL_KINDS, maxOpen: 3, holdDays: 7 };
  const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
  const ev = (label: string, actor: string, d: number, action: "labeled" | "unlabeled" = "labeled") => ({ label, actor, action, at: daysAgo(d) });
  const open = (number: number, over: Partial<FakeIssue> = {}): FakeIssue => ({ number, title: `old ${number}`, body: "b", labels: [], author: "bot", state: "open", comments: [], ...over });
  const carrier = (number: number, label: string, days: number, over: Partial<FakeIssue> = {}) => open(number, { labels: [label], labelEvents: [ev(label, "bot", days)], ...over });
  const labelled = (w: { issues: Map<number, FakeIssue> }, label: string) => [...w.issues.values()].filter((i) => i.labels.includes(label)).map((i) => i.number).sort((a, b) => a - b);
  const items = (w: { issues: Map<number, FakeIssue> }, plan: number) => w.issues.get(plan)!.body.split("## Items\n")[1]!.split("\n\n\n")[0]!.split("\n\n")[0]!.split("\n");
  const entries = (w: { logs: Record<string, unknown>[] }) => w.logs.filter((e) => e.kind === "reflection-ranking");
  const metaRun = (w: { run: (r: ReflectionResult, o?: { key?: string; agent?: string }) => Promise<{ planIssue: number; filed: number[] }> }, r: ReflectionResult) => w.run(r, { agent: "meta-reflection", key: "meta-reflection-1" });
  const earlierPlan = (paths: Parameters<typeof record>[0], existing: number[], d: number) =>
    record(paths, "reflection.plan", new Date(daysAgo(d)), { plan: { title: "t", summary: "s", observations: [], items: existing.map((e, n) => item(n, { existing_issue: e, kind: "other" })), metrics_note: "m", open_questions_note: "n", deferred: [] }, plan_key: "meta-reflection-0", plan_issue: 1, filed: [] }, { agent: "meta-reflection", run_id: "r0" });

  it("(a) a meta plan ranks its first three items of any kind, in index order", async () => {
    const w = await applyWorld({ ranking: META });
    const out = await metaRun(w, resultOf([item(0, { kind: "metric_change", body: body("\n## Rationale\nr") }), item(1, { kind: "agent_change" }), item(2, { kind: "other" }), item(3, { kind: "other" })]));
    expect(labelled(w, "ranked:meta")).toEqual(out.filed.slice(0, 3));
    expect(items(w, out.planIssue)).toEqual([
      `- #${out.filed[0]} Item 0 (metric_change, ranked ahead)`, `- #${out.filed[1]} Item 1 (agent_change, ranked ahead)`, `- #${out.filed[2]} Item 2 (other, ranked ahead)`,
      `- #${out.filed[3]} Item 3 (other, not ranked ahead: cap of 3 reached)`,
    ]);
    expect(entries(w)).toEqual([{ kind: "reflection-ranking", agent: "meta-reflection", plan_key: "meta-reflection-1", label: "ranked:meta", labelled: out.filed.slice(0, 3), kept: [], released: [], skipped: [{ issue: out.filed[3], reason: "cap of 3 reached" }] }]);
  });

  it("(b) the charter's items are not limited by another agent's label", async () => {
    const w = await applyWorld({ ranking: CHARTER }, [carrier(5, "bottleneck", 1), carrier(6, "bottleneck", 1), carrier(7, "bottleneck", 1)]);
    const out = await w.run(resultOf([item(0, { kind: "automate_contact" }), item(1, { kind: "charter" })]), { agent: "charter-reflection", key: "charter-reflection-1" });
    expect(labelled(w, "ranked:charter")).toEqual(out.filed);
    expect(w.addLabelCalls.every((c) => c.labels.length === 1 && c.labels[0] === "ranked:charter")).toBe(true);
  });

  it("(c) the delivery reflection labels only its bottleneck items", async () => {
    const w = await applyWorld({ ranking: R });
    const out = await w.run(resultOf([item(0, { kind: "other" }), item(1)]));
    expect(labelled(w, "bottleneck")).toEqual([out.filed[1]]);
    expect(items(w, out.planIssue)).toEqual([`- #${out.filed[0]} Item 0 (other)`, `- #${out.filed[1]} Item 1 (bottleneck, ranked ahead)`]);
  });

  describe("(d) a stale place passes on", () => {
    const three = (days: [number, number, number], over: Partial<FakeIssue>[] = [{}, {}, {}]) => [5, 6, 7].map((n, i) => carrier(n, "ranked:meta", days[i]!, over[i]));
    const two = () => resultOf([item(0, { kind: "other" }), item(1, { kind: "agent_change" })]);

    it("releases the oldest holds first, for both new items", async () => {
      const w = await applyWorld({ ranking: META }, three([10, 9, 8]));
      const out = await metaRun(w, two());
      expect(labelled(w, "ranked:meta")).toEqual([7, ...out.filed]);
      expect(w.removeLabelCalls).toEqual([{ issue: 5, label: "ranked:meta" }, { issue: 6, label: "ranked:meta" }]);
      const plan = w.issues.get(out.planIssue)!.body;
      expect(plan).toContain(`Places passed on: #5 to #${out.filed[0]}, #6 to #${out.filed[1]}`);
      expect(entries(w)[0]).toMatchObject({ released: [{ issue: 5, for: out.filed[0] }, { issue: 6, for: out.filed[1] }], skipped: [] });
    });

    it("an earlier plan that named an issue restarts its hold", async () => {
      const w = await applyWorld({ ranking: META }, three([10, 9, 8]));
      await earlierPlan(w.paths, [5], 2);
      const out = await metaRun(w, two());
      expect(w.removeLabelCalls.map((c) => c.issue)).toEqual([6, 7]);
      expect(labelled(w, "ranked:meta")).toEqual([5, ...out.filed]);
    });

    it("never releases a claimed issue, a maintainer's addition or a recent place", async () => {
      const w = await applyWorld({ ranking: META }, [carrier(5, "ranked:meta", 10, { labels: ["ranked:meta", "in-progress"] }), open(6, { labels: ["ranked:meta"], labelEvents: [ev("ranked:meta", "adam26davidson", 10)] }), carrier(7, "ranked:meta", 3)]);
      const out = await metaRun(w, two());
      expect(w.removeLabelCalls).toEqual([]);
      expect(items(w, out.planIssue)).toEqual([`- #${out.filed[0]} Item 0 (other, not ranked ahead: cap of 3 reached)`, `- #${out.filed[1]} Item 1 (agent_change, not ranked ahead: cap of 3 reached)`]);
    });

    it("does not release an issue the plan points at", async () => {
      const w = await applyWorld({ ranking: META }, three([10, 9, 8]));
      const out = await metaRun(w, resultOf([item(0, { existing_issue: 5, kind: "other" }), item(1, { kind: "agent_change" })]));
      expect(w.removeLabelCalls).toEqual([{ issue: 6, label: "ranked:meta" }]);
      expect(labelled(w, "ranked:meta")).toEqual([5, 7, out.filed[0]]);
      expect(entries(w)[0]).toMatchObject({ kept: [5], labelled: [out.filed[0]] });
    });

    it("(e) a retry after a failure part way labels and releases nothing further", async () => {
      const w = await applyWorld({ ranking: META }, three([10, 9, 8]));
      w.failAt.addLabels = 2;
      await expect(metaRun(w, two())).rejects.toThrow("label boom");
      w.advance();
      const out = await metaRun(w, two());
      expect(labelled(w, "ranked:meta")).toEqual([7, ...out.filed]);
      expect(w.removeLabelCalls.map((c) => c.issue)).toEqual([5, 6]);
      const [A, B] = out.filed as [number, number];
      expect(w.issues.get(out.planIssue)!.body).toContain(`Places passed on: #5 to #${A}, #6 to #${B}`);
      const file = JSON.parse(readFileSync(join(w.paths.reflections, "meta-reflection", "meta-reflection-1.json"), "utf8"));
      expect(file.released).toEqual([{ issue: 5, for: A }, { issue: 6, for: B }]);
      expect(file.applied).toEqual(["set_parameter {}: applied"]);
      expect(w.directCalls()).toBe(1);
      expect(entries(w).at(-1)).toMatchObject({ released: [], kept: [A], labelled: [B] });
    });

    it("(b) a retry after the first addLabels failed keeps the earlier pair first", async () => {
      const w = await applyWorld({ ranking: META }, three([10, 9, 8]));
      w.failAt.addLabels = 1;
      await expect(metaRun(w, two())).rejects.toThrow("label boom");
      w.advance();
      const out = await metaRun(w, two());
      const [A, B] = out.filed as [number, number];
      expect(labelled(w, "ranked:meta")).toEqual([7, A, B]);
      expect(w.removeLabelCalls.map((c) => c.issue)).toEqual([5, 6]);
      expect(w.issues.get(out.planIssue)!.body).toContain(`Places passed on: #5 to #${A}, #6 to #${B}`);
      expect(entries(w).at(-1)).toMatchObject({ released: [{ issue: 6, for: B }] });
    });

    it("(c) a retry after setIssueBody failed still lists the pairs", async () => {
      const w = await applyWorld({ ranking: META }, three([10, 9, 8]));
      const original = w.gh.setIssueBody;
      let fail = true;
      (w.gh as { setIssueBody: unknown }).setIssueBody = async (n: number, b: string) => { if (fail) { fail = false; throw new Error("body boom"); } return original(n, b); };
      await expect(metaRun(w, two())).rejects.toThrow("body boom");
      w.advance();
      const out = await metaRun(w, two());
      const [A, B] = out.filed as [number, number];
      expect(w.issues.get(out.planIssue)!.body).toContain(`Places passed on: #5 to #${A}, #6 to #${B}`);
      expect(w.removeLabelCalls.length).toBe(2);
      expect(entries(w).at(-1)).toMatchObject({ kept: [A, B], released: [] });
    });

    it("(d) a second run of a completed apply keeps the line", async () => {
      const w = await applyWorld({ ranking: META }, three([10, 9, 8]));
      await metaRun(w, two());
      w.advance();
      const out = await metaRun(w, two());
      const [A, B] = out.filed as [number, number];
      expect(w.issues.get(out.planIssue)!.body).toContain(`Places passed on: #5 to #${A}, #6 to #${B}`);
    });

    it("(f) a failing removeLabel fails the apply, and the retry completes it", async () => {
      const w = await applyWorld({ ranking: META }, three([10, 9, 8]));
      const original = w.gh.removeLabel;
      let fail = true;
      (w.gh as { removeLabel: unknown }).removeLabel = async (n: number, l: string) => { if (fail) throw new Error("remove boom"); return original(n, l); };
      await expect(metaRun(w, two())).rejects.toThrow("remove boom");
      fail = false; w.advance();
      const out = await metaRun(w, two());
      expect(labelled(w, "ranked:meta")).toEqual([7, ...out.filed]);
    });
  });

  it("AC-4: pointing at an open item of an earlier plan labels it", async () => {
    const w = await applyWorld({ ranking: META }, [open(5, { body: "Plan: #1\nKind: agent_change\n\nb" })]);
    const out = await metaRun(w, resultOf([item(0, { existing_issue: 5, kind: "agent_change" })]));
    expect(labelled(w, "ranked:meta")).toEqual([5]);
    expect(items(w, out.planIssue)).toEqual(["- #5 Item 0 (agent_change, existing issue, ranked ahead)"]);
  });

  it("AC-5: removal by hand is respected, one by the App is not, and an addition by hand counts but is never released", async () => {
    const w = await applyWorld({ ranking: CHARTER }, [
      open(5, { labelEvents: [ev("ranked:charter", "bot", 9), ev("ranked:charter", "adam26davidson", 8, "unlabeled")] }),
      open(6, { labelEvents: [ev("ranked:charter", "bot", 9), ev("ranked:charter", "bot", 8, "unlabeled")] }),
    ]);
    const out = await w.run(resultOf([item(0, { existing_issue: 5, kind: "charter" }), item(1, { existing_issue: 6, kind: "charter" })]), { agent: "charter-reflection", key: "charter-reflection-1" });
    expect(labelled(w, "ranked:charter")).toEqual([6]);
    expect(items(w, out.planIssue)).toEqual(["- #5 Item 0 (charter, existing issue, not ranked ahead: label removed by hand)", "- #6 Item 1 (charter, existing issue, ranked ahead)"]);
  });

  it("writes no entry and removes nothing for a plan without an item of the entry's kinds, or a cap of 0", async () => {
    const w = await applyWorld({ ranking: R }, [carrier(5, "bottleneck", 10), carrier(6, "bottleneck", 10), carrier(7, "bottleneck", 10)]);
    await w.run(resultOf([item(0, { kind: "other" })]));
    expect(w.removeLabelCalls).toEqual([]);
    expect(entries(w)).toEqual([]);
    const w0 = await applyWorld({ ranking: null });
    await w0.run(resultOf([item(0)]));
    expect([...w0.called]).not.toContain("listOpenIssuesByLabel");
  });
});

import { ALL, matches } from "./helpers/markers.ts";
describe("the reflection writers neutralise model text (spec 076 AC-2, spec 028 AC-6, AC-7)", () => {
  it("leaves only the writer's own markers in the plan issue, its items and its comments", async () => {
    const w = await applyWorld({ applyDirect: async () => [`set_parameter ${ALL}: refused`] }, [{ number: 5, title: "old", body: "b", labels: [], author: "bot", state: "open", comments: [] }]);
    const out = await w.run(resultOf([item(0, { title: `T ${ALL}`, body: body(ALL) }), item(1, { existing_issue: 5, title: `E ${ALL}` })], {
      summary: ALL, metrics_note: ALL, open_questions_note: ALL, observations: [{ what: ALL, evidence: ALL }], deferred: [{ title: ALL, why: ALL }],
    }), { questions: [{ issue: 3, stage: "plan", sent_at: "2026-11-05T00:00:00.000Z", question: ALL }] });
    const own = (text: string, marker: string) => expect(matches(text)).toEqual(matches(marker));
    own(w.issues.get(out.planIssue)!.body, planMarker(KEY));
    own(w.issues.get(out.filed[0]!)!.body, itemMarker(KEY, 0));
    expect(w.issues.get(out.filed[0]!)!.title).not.toContain("panelator-");
    own(w.issues.get(5)!.comments[0]!.body, commentMarker(KEY, 1));
  });
});

describe("the charter input's console (spec 324 AC-2 to AC-4)", () => {
  const URL_ = "https://c.example";
  const DONE = "2026-11-10T12:03:00.000Z";
  const passing = async (): Promise<CheckResult> => ({ ok: true, lines: ["ok  GET /: 200"] });
  function repo() {
    const root = mkdtempSync(join(tmpdir(), "console-root-"));
    git(root, "init", "-q");
    mkdirSync(join(root, "console"));
    const commit = (path: string, text: string) => { writeFileSync(join(root, path), text); git(root, "add", "-A"); git(root, "commit", "-qm", path); return git(root, "rev-parse", "HEAD").trim(); };
    const first = commit("console/a.txt", "a");
    return { root, first, commit, tree: git(root, "rev-parse", "HEAD:console").trim() };
  }
  async function build(root: string, o: { console?: ReflectionDeps["console"]; record?: string; agent?: string } = {}) {
    const paths = await world();
    if (o.record !== undefined) writeFileSync(paths.consoleDeploy, o.record);
    const logs: Record<string, unknown>[] = [];
    // The check ends three minutes after the run's start.
    let at = NOW;
    const c = o.console;
    const check = c?.check;
    const input = await buildReflectionInput(deps(paths, {
      now: () => at, log: (r) => logs.push(r),
      ...(c ? { console: { ...c, ...(check ? { check: async () => { at = new Date(DONE); return check(); } } : {}) } } : {}),
    }), registry()[o.agent ?? "charter-reflection"]!, "r", FROM, root);
    expect(validate("reflection-input", input)).toEqual({ ok: true });
    return { input, logs };
  }
  const record = (commit: string, console_tree: string) => JSON.stringify({ commit, console_tree, deployed_at: "2026-11-01T00:00:00.000Z" });
  const cfg = (check?: () => Promise<CheckResult>, clientId = "cid") => ({ url: URL_, clientId, ...(check ? { check } : {}) });

  it("is not behind with main's console tree, also after a commit outside console/, and is behind after one under it", async () => {
    const r = repo();
    let calls = 0;
    const c = cfg(async () => { calls++; return passing(); });
    const rec = record(r.first, r.tree);
    const same = await build(r.root, { console: c, record: rec });
    expect(same.input.console).toEqual({ url: URL_, deployed_commit: r.first, main_commit: r.first, behind_main: false, last_check_at: DONE, last_check_ok: true });
    expect(same.input.console_available).toBe(true);
    expect(same.logs).toEqual([]);
    expect(calls).toBe(1);
    const unrelated = r.commit("other.txt", "o");
    expect((await build(r.root, { console: c, record: rec })).input.console).toMatchObject({ deployed_commit: r.first, main_commit: unrelated, behind_main: false });
    const changed = r.commit("console/a.txt", "b");
    expect((await build(r.root, { console: c, record: rec })).input.console).toMatchObject({ deployed_commit: r.first, main_commit: changed, behind_main: true });
  });

  it("gives null for no record and a malformed one, the console still available", async () => {
    const r = repo();
    for (const rec of [undefined, "{", JSON.stringify({ commit: r.first })]) {
      const { input } = await build(r.root, { console: cfg(passing), record: rec });
      expect(input.console).toMatchObject({ deployed_commit: null, main_commit: r.first, behind_main: null });
      expect(input.console_available).toBe(true);
    }
  });

  it("gives null for what git cannot say", async () => {
    const none = await build(mkdtempSync(join(tmpdir(), "no-repo-")), { console: cfg(passing), record: record("a".repeat(40), "b".repeat(40)) });
    expect(none.input.console).toMatchObject({ deployed_commit: "a".repeat(40), main_commit: null, behind_main: null });
    const r = repo();
    git(r.root, "rm", "-qr", "console");
    git(r.root, "commit", "-qm", "gone");
    const head = git(r.root, "rev-parse", "HEAD").trim();
    expect((await build(r.root, { console: cfg(passing), record: record(r.first, r.tree) })).input.console).toMatchObject({ main_commit: head, behind_main: null });
  });

  it("is not available after a failed check or one that throws, and logs the failed lines only", async () => {
    const r = repo();
    const failed = await build(r.root, { console: cfg(async () => ({ ok: false, lines: ["ok  GET /: 200", "failed  PUT /state: 500"] })) });
    expect(failed.input.console).toMatchObject({ last_check_at: DONE, last_check_ok: false });
    expect(failed.input.console_available).toBe(false);
    expect(failed.logs).toEqual([{ kind: "console", status: "check-failed", lines: ["failed  PUT /state: 500"] }]);
    expect(JSON.stringify(failed.input)).not.toContain("PUT /state");
    const thrown = await build(r.root, { console: cfg(async () => { throw new Error("boom"); }) });
    expect(thrown.input.console).toMatchObject({ last_check_at: DONE, last_check_ok: false });
    expect(thrown.input.console_available).toBe(false);
    expect(thrown.logs).toEqual([{ kind: "console", status: "check-failed", lines: ["boom"] }]);
  });

  it("is not available without a client id, a URL, a check or a console block", async () => {
    const r = repo();
    let calls = 0;
    const counted = async () => { calls++; return passing(); };
    const noId = await build(r.root, { console: cfg(counted, "") });
    expect(noId.input.console).toMatchObject({ last_check_ok: true });
    expect(noId.input.console_available).toBe(false);
    expect(calls).toBe(1);
    expect((await build(r.root, { console: { url: "", clientId: "cid", check: passing } })).input.console_available).toBe(false);
    const unchecked = await build(r.root, { console: cfg() });
    expect(unchecked.input.console).toMatchObject({ url: URL_, last_check_at: null, last_check_ok: null });
    expect(unchecked.input.console_available).toBe(false);
    const off = await build(r.root);
    expect(off.input.console).toBeNull();
    expect(off.input.console_available).toBe(false);
  });

  it("gives the other reflections neither field and runs no check", async () => {
    const r = repo();
    for (const agent of ["delivery-reflection", "meta-reflection"]) {
      let calls = 0;
      const { input } = await build(r.root, { agent, console: cfg(async () => { calls++; return passing(); }) });
      expect(input).not.toHaveProperty("console");
      expect(input).not.toHaveProperty("console_available");
      expect(calls).toBe(0);
    }
  });

  it("the schema refuses a console with a missing or an extra field", async () => {
    const r = repo();
    const { input } = await build(r.root, { console: cfg(passing) });
    const c = input.console as Record<string, unknown>;
    for (const field of Object.keys(c)) {
      const { [field]: _, ...rest } = c;
      expect(validate("reflection-input", { ...input, console: rest }).ok, field).toBe(false);
    }
    expect(validate("reflection-input", { ...input, console: { ...c, extra: 1 } }).ok).toBe(false);
  });
});

describe("the charter input's weekly contacts (spec 372 AC-3, AC-4, AC-6)", () => {
  type Week = { bucket: string; count: number; by_label: { label: string; count: number }[] };
  const AGENTS = ["delivery-reflection", "charter-reflection", "meta-reflection"];
  const contact = (paths: ReturnType<typeof statePaths>, at: string, over: Record<string, unknown> = {}) =>
    record(paths, "maintainer.contact", at, { channel: "telegram", kind: "notification", label: "ci", text: "t", ...over });
  async function charter(paths: ReturnType<typeof statePaths>, now = NOW, from = FROM, agent = "charter-reflection") {
    const root = mkdtempSync(join(tmpdir(), "root-"));
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "docs/charter.md"), "# Charter\n");
    return buildReflectionInput(deps(paths, { now: () => now }), registry()[agent]!, "r", from, root);
  }
  const metricBuckets = (input: Awaited<ReturnType<typeof charter>>) => (input.metrics.metrics as { name: string; buckets: { bucket: string; value: number | null; n: number }[] }[]).find((m) => m.name === "maintainer_contacts_per_week")!.buckets;

  it("matches the metric's buckets and counts, groups by exact label across kinds and leaves log records out", async () => {
    const paths = await world();
    await contact(paths, "2026-11-04T00:00:00.000Z", { kind: "question", label: "spec" });
    await contact(paths, "2026-11-05T00:00:00.000Z", { kind: "reminder", label: "spec", channel: "issue" });
    await contact(paths, "2026-11-05T01:00:00.000Z", { kind: "notification", label: "Zed" });
    await contact(paths, "2026-11-05T02:00:00.000Z", { kind: "notification", label: "alpha" });
    await contact(paths, "2026-11-06T00:00:00.000Z", { label: "ci", channel: "log" });
    const input = await charter(paths);
    const weeks = input.maintainer_contacts_by_week as Week[];
    const mb = metricBuckets(input);
    expect(weeks.map((w) => w.bucket)).toEqual(mb.map((b) => b.bucket));
    for (const [i, w] of weeks.entries()) {
      expect(w.count).toBe(mb[i]!.n);
      if (mb[i]!.value !== null) expect(w.count).toBe(mb[i]!.value);
      expect(w.by_label.reduce((n, l) => n + l.count, 0)).toBe(w.count);
    }
    const w = weeks.find((x) => x.bucket === "2026-11-02")!;
    expect(w).toEqual({ bucket: "2026-11-02", count: 4, by_label: [{ label: "Zed", count: 1 }, { label: "alpha", count: 1 }, { label: "spec", count: 2 }] });
    expect(weeks.find((x) => x.bucket === "2026-10-26")).toEqual({ bucket: "2026-10-26", count: 0, by_label: [] });
    // Spec 475 AC-4: the groups leave the log record out; events_summary still counts it.
    expect((input.maintainer_contacts as { label: string }[]).some((g) => g.label === "ci")).toBe(false);
    expect((input.events_summary as { by_kind: Record<string, number> }).by_kind["maintainer.contact"]).toBe(5);
    expect(validate("reflection-input", input)).toEqual({ ok: true });
  });

  it("the groups leave out log records already stored (spec 475 AC-4)", async () => {
    const paths = await world();
    await contact(paths, "2026-11-04T00:00:00.000Z", { channel: "log", kind: "notification", label: "needs-decision", text: "a" });
    await contact(paths, "2026-11-04T01:00:00.000Z", { channel: "log", kind: "notification", label: "needs-decision", text: "b" });
    await contact(paths, "2026-11-04T02:00:00.000Z", { channel: "issue", kind: "question", label: "spec", text: "q" });
    await contact(paths, "2026-11-04T03:00:00.000Z", { channel: "telegram", kind: "reminder", label: "spec", text: "r" });
    const input = await charter(paths);
    expect(input.maintainer_contacts).toEqual([
      { kind: "question", label: "spec", count: 1, first: "2026-11-04T02:00:00.000Z", last: "2026-11-04T02:00:00.000Z", examples: ["q"], recurring: false },
      { kind: "reminder", label: "spec", count: 1, first: "2026-11-04T03:00:00.000Z", last: "2026-11-04T03:00:00.000Z", examples: ["r"], recurring: false },
    ]);
    expect((input.events_summary as { by_kind: Record<string, number> }).by_kind["maintainer.contact"]).toBe(4);
    expect((input.maintainer_contacts_by_week as Week[]).find((w) => w.bucket === "2026-11-02")).toEqual({ bucket: "2026-11-02", count: 2, by_label: [{ label: "spec", count: 2 }] });
    expect(validate("reflection-input", input)).toEqual({ ok: true });
    // The store is untouched and a rebuilt index gives the same groups.
    const snap = () => readdirSync(paths.events).filter((f) => f.endsWith(".jsonl")).sort().map((f) => ({ file: f, bytes: readFileSync(join(paths.events, f)) }));
    const before = snap();
    rmSync(paths.eventsIndex);
    const { openIndex } = await import("../src/events/index.ts");
    const { groupContacts } = await import("../src/reflection/input.ts");
    const db = openIndex(paths);
    try {
      expect(groupContacts(db, FROM.toISOString(), NOW.toISOString())).toEqual(input.maintainer_contacts);
    } finally { db.close(); }
    expect(snap()).toEqual(before);
    // Building the full input also records its own metrics.snapshot, but gives the same contact groups.
    expect((await charter(paths)).maintainer_contacts).toEqual(input.maintainer_contacts);
  });

  it("two log records and one delivered record of one kind and label are one non-recurring contact (spec 475 AC-4)", async () => {
    const paths = await world();
    await contact(paths, "2026-11-04T00:00:00.000Z", { channel: "log", text: "a" });
    await contact(paths, "2026-11-04T01:00:00.000Z", { channel: "log", text: "b" });
    await contact(paths, "2026-11-04T02:00:00.000Z", { channel: "telegram", text: "c" });
    // A legacy contact with no channel still counts, as in the weekly metric.
    await recordBackfillEvent(paths, { kind: "maintainer.contact", at: "2026-11-04T03:00:00.000Z", payload: { kind: "question", label: "legacy", text: "no channel" } });
    const input = await charter(paths);
    expect(input.maintainer_contacts).toEqual([
      { kind: "notification", label: "ci", count: 1, first: "2026-11-04T02:00:00.000Z", last: "2026-11-04T02:00:00.000Z", examples: ["c"], recurring: false },
      { kind: "question", label: "legacy", count: 1, first: "2026-11-04T03:00:00.000Z", last: "2026-11-04T03:00:00.000Z", examples: ["no channel"], recurring: false },
    ]);
    expect((input.events_summary as { by_kind: Record<string, number> }).by_kind["maintainer.contact"]).toBe(4);
    expect((input.maintainer_contacts_by_week as Week[]).find((w) => w.bucket === "2026-11-02")).toEqual({ bucket: "2026-11-02", count: 2, by_label: [{ label: "ci", count: 1 }, { label: "legacy", count: 1 }] });
    expect(validate("reflection-input", input)).toEqual({ ok: true });
  });

  it("includes contacts of the 2026-10-26 week for a reflection at 2026-12-22", async () => {
    const paths = await world();
    await contact(paths, "2026-10-27T00:00:00.000Z", { label: "old" });
    const input = await charter(paths, new Date("2026-12-22T12:00:00.000Z"), new Date("2026-12-15T12:00:00.000Z"));
    expect(metricBuckets(input).find((b) => b.bucket === "2026-10-26")).toEqual({ bucket: "2026-10-26", value: 1, n: 1 });
    expect((input.maintainer_contacts_by_week as Week[]).find((w) => w.bucket === "2026-10-26")).toEqual({ bucket: "2026-10-26", count: 1, by_label: [{ label: "old", count: 1 }] });
  });

  it.each(AGENTS)("puts the metric in %s's report and snapshot; only the charter carries the weekly view", async (agent) => {
    const paths = await world();
    await contact(paths, "2026-11-04T00:00:00.000Z");
    const input = await charter(paths, NOW, FROM, agent);
    expect(metricBuckets(input).length).toBeGreaterThan(0);
    expect("maintainer_contacts_by_week" in input).toBe(agent === "charter-reflection");
    expect(validate("reflection-input", input)).toEqual({ ok: true });
    const db = openIndex(paths, { readOnly: true });
    const snap = db.prepare("SELECT payload FROM events WHERE kind = 'metrics.snapshot' AND agent = ?").get(agent) as { payload: string };
    db.close();
    expect(JSON.parse(snap.payload).metrics.map((m: { name: string }) => m.name)).toContain("maintainer_contacts_per_week");
  });

  it("is validated: required for the charter, with counts and entries checked", async () => {
    const paths = await world();
    await contact(paths, "2026-11-04T00:00:00.000Z");
    const input = await charter(paths);
    const weeks = input.maintainer_contacts_by_week as Week[];
    const { maintainer_contacts_by_week: _drop, ...without } = input;
    const bad = (v: unknown) => validate("reflection-input", { ...input, maintainer_contacts_by_week: v }).ok;
    expect(validate("reflection-input", without).ok).toBe(false);
    const i = weeks.findIndex((w) => w.count > 0);
    const patch = (p: Partial<Week> | Record<string, unknown>) => weeks.map((w, j) => (j === i ? { ...w, ...p } : w));
    expect(bad(weeks)).toBe(true);
    expect(bad(patch({ count: -1 }))).toBe(false);
    expect(bad(patch({ count: 1.5 }))).toBe(false);
    expect(bad(patch({ by_label: "x" }))).toBe(false);
    expect(bad(patch({ by_label: [{ count: 1 }] }))).toBe(false);
    expect(bad(patch({ by_label: [{ label: "ci", count: 0 }] }))).toBe(false);
    expect(bad(patch({ extra: 1 }))).toBe(false);
    expect(bad(patch({ by_label: [{ label: "ci", count: 1, extra: 1 }] }))).toBe(false);
  });
});

describe("a reflection sees its own parameter changes that still hold (spec 574 AC-1 to AC-4)", () => {
  const A1 = "2026-12-06T06:15:00.000Z", A2 = "2026-12-06T19:34:00.000Z";
  const row = (id: string, at: string, from: unknown, to: unknown, over: Record<string, unknown> = {}) => ({ id, at, kind: "set_parameter", args: { name: "slots", value: to }, agent: "delivery-reflection", run_id: `run-${id}`, why: `why ${id} long enough`, status: "applied", undo: { kind: "set_parameter", args: { name: "slots", value: from } }, ...over });
  const hist = (at: string, actor: string, field = "value") => ({ name: "slots", old: 0, new: 0, field, actor, at });
  const lines = (rs: unknown[]) => rs.map((r) => JSON.stringify(r)).join("\n") + "\n";
  async function run(rows: unknown[], history: unknown[], current: unknown, setBy: string, agent = "delivery-reflection") {
    const paths = await world();
    writeFileSync(paths.actionsLog, lines(rows));
    writeFileSync(paths.parametersHistory, lines(history));
    const parameters = { all: async () => ({ slots: { value: current, mode: "auto", set_by: setBy, at: A2 } }) } as never;
    const input = await buildReflectionInput(deps(paths, { parameters }), registry()[agent]!, "r", FROM, mkdtempSync(join(tmpdir(), "root-")));
    expect(validate("reflection-input", input)).toEqual({ ok: true });
    return input;
  }
  const r1 = row("a1", A1, 2, 3), r2 = row("a2", A2, 3, 4);
  const h = [hist(A1, "delivery-reflection"), hist(A2, "delivery-reflection")];
  const ids = (i: Record<string, unknown>) => (i.open_parameter_changes as { action_id: string }[]).map((e) => e.action_id);

  it("lists the recorded case in order with the eight fields", async () => {
    const input = await run([r1, r2], h, 4, "delivery-reflection");
    expect(input.open_parameter_changes).toEqual([
      { action_id: "a1", at: A1, run_id: "run-a1", parameter: "slots", from: 2, to: 3, current: 4, why: "why a1 long enough" },
      { action_id: "a2", at: A2, run_id: "run-a2", parameter: "slots", from: 3, to: 4, current: 4, why: "why a2 long enough" },
    ]);
  });
  it("drops what a set-back restored", async () => {
    const back = row("a3", "2026-12-08T00:00:00.000Z", 4, 3);
    expect(ids(await run([r1, r2, back], [...h, hist(back.at, "delivery-reflection")], 3, "delivery-reflection"))).toEqual(["a1"]);
    const back2 = row("a4", "2026-12-09T00:00:00.000Z", 3, 2);
    expect(ids(await run([r1, r2, back, back2], h, 2, "delivery-reflection"))).toEqual([]);
    const direct = row("a5", "2026-12-09T00:00:00.000Z", 4, 2);
    expect(ids(await run([r1, r2, direct], h, 2, "delivery-reflection"))).toEqual([]);
  });
  it("lists nothing after the maintainer's change or undo", async () => {
    expect(ids(await run([r1, r2], [...h, hist("2026-12-07T00:00:00.000Z", "maintainer")], 4, "maintainer"))).toEqual([]);
    expect(ids(await run([r1, { ...r2, status: "undone" }], h, 3, "maintainer"))).toEqual([]);
  });
  it("ignores other statuses, other agents, mode changes; a later own change after an outside one is listed", async () => {
    const input = await run([r1, { ...r2, status: "refused" }, row("x", A2, 3, 4, { agent: "charter-reflection" })], [...h, hist(A2, "maintainer", "mode")], 3, "delivery-reflection");
    expect(ids(input)).toEqual(["a1"]);
    const later = row("a6", "2026-12-10T00:00:00.000Z", 4, 3);
    expect(ids(await run([r1, r2, later], [...h, hist("2026-12-07T00:00:00.000Z", "maintainer"), hist(later.at, "delivery-reflection")], 3, "delivery-reflection"))).toEqual(["a6"]);
  });
  it("compares values deeply and keeps parameters apart", async () => {
    const o1 = row("o1", A1, { a: [1] }, { a: [2] }), o2 = row("o2", A2, { a: [2] }, { a: [1] });
    expect(ids(await run([o1, o2], h, { a: [1] }, "delivery-reflection"))).toEqual([]);
    const other = row("p1", A1, 1, 2, { args: { name: "other", value: 2 } });
    expect(ids(await run([r1, other], h, 3, "delivery-reflection"))).toEqual(["a1"]);
  });
  it("gives only the agent its own changes, and meta-reflection no key", async () => {
    expect(ids(await run([r1, r2], h, 4, "delivery-reflection", "charter-reflection"))).toEqual([]);
    expect(await run([r1, r2], h, 4, "delivery-reflection", "meta-reflection")).not.toHaveProperty("open_parameter_changes");
  });
  it("the schema fixes the eight fields (AC-3)", async () => {
    const input = await run([r1], h, 3, "delivery-reflection");
    const [e] = input.open_parameter_changes as Record<string, unknown>[];
    const { why, ...noWhy } = e!;
    expect(validate("reflection-input", { ...input, open_parameter_changes: [noWhy] }).ok).toBe(false);
    expect(validate("reflection-input", { ...input, open_parameter_changes: [{ ...e, extra: 1 }] }).ok).toBe(false);
    expect(validate("reflection-input", { ...input, open_parameter_changes: [{ ...e, from: null, to: { a: [1] }, current: "x" }] })).toEqual({ ok: true });
  });
  it.each(["delivery-reflection", "charter-reflection"])("the %s prompt asks for a verdict on each change (AC-4)", (name) => {
    const text = readFileSync(join(agentsDir, "standing", `${name}.md`), "utf8");
    expect(text).toContain("open_parameter_changes");
    expect(text).toContain("action_id");
  });
});
