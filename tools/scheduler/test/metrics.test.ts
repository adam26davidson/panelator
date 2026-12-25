import { execFileSync } from "node:child_process";
import { cpSync, closeSync, mkdirSync, openSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openIndex } from "../src/events/index.ts";
import { agentsDir, defaultConfigPath, loadConfig } from "../src/config.ts";
import { backfillEvents } from "../src/events/backfill.ts";
import { computeMetrics, historyRange, recordSnapshot } from "../src/metrics/compute.ts";
import { formatReport } from "../src/metrics/format.ts";
import { loadMetricDefinitions, type MetricDefinition } from "../src/metrics/definitions.ts";
import { record } from "../src/events/store.ts";
import { validate } from "../src/schema/validate.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";

const fixtures = join(import.meta.dirname, "fixtures", "events");
const expected = JSON.parse(readFileSync(join(fixtures, "expected.json"), "utf8")) as { from: string; to: string; metrics: Record<string, { bucket: string; value: number | null; n: number }[]> };
const seeds = loadMetricDefinitions(join(agentsDir, "metrics"), new Date());

async function fixtureState() {
  const p = statePaths(mkdtempSync(join(tmpdir(), "metrics-")));
  await ensureStateDirs(p);
  for (const f of readdirSync(fixtures).filter((f) => f.endsWith(".jsonl"))) cpSync(join(fixtures, f), join(p.events, f));
  return p;
}
const range = { from: new Date(expected.from), to: new Date(expected.to) };

describe("the seed set (AC-5, AC-6)", () => {
  it("loads the twenty-six definitions of the repository", () => {
    expect(Object.keys(seeds).sort()).toEqual(["chain_hours", "cost_per_merged_issue_usd", "eligible_to_claimed_days", "eligible_to_final_chain_days", "final_chain_hours", "issue_to_merge_days", "maintainer_contacts_per_week", "maintainer_wait_hours", "merged_per_week", "merged_per_week_product", "merged_per_week_system", "plan_items_built_share", "post_merge_defects", "postponed_hours", "questions_decide_yourself", "questions_per_week", "quota_hours", "review_rework_per_merge", "rework_per_merge", "scheduler_idle_hours", "stage_minutes_fix", "stage_minutes_implement", "stage_minutes_plan", "stage_minutes_review", "stage_minutes_spec", "stage_minutes_verify"]);
    expect(new Set(Object.values(seeds).map((d) => d.goal))).toEqual(new Set(["speed", "delivery", "quality", "spend", "autonomy"]));
  });

  it("returns the values of expected.json over the fixture events", async () => {
    const p = await fixtureState();
    const db = openIndex(p, { readOnly: true });
    const report = computeMetrics(db, seeds, { ...range, today: range.to });
    for (const m of report.metrics) {
      const want = expected.metrics[m.name]!;
      expect(m.buckets.map((b) => b.bucket), m.name).toEqual(want.map((b) => b.bucket));
      m.buckets.forEach((b, i) => {
        expect(b.n, `${m.name} ${b.bucket}`).toBe(want[i]!.n);
        if (want[i]!.value === null) expect(b.value, `${m.name} ${b.bucket}`).toBeNull();
        else expect(b.value, `${m.name} ${b.bucket}`).toBeCloseTo(want[i]!.value!, 6);
      });
    }
    expect(report.metrics).toHaveLength(26);
    db.close();
  });

  it("every definition reading merge events counts only the completing ones (spec 253 AC-7)", () => {
    const reading = Object.values(seeds).filter((d) => d.query.includes("kind = 'merge'"));
    expect(reading).toHaveLength(20);
    for (const d of reading) expect(d.query, d.name).toContain("'$.pr_type') IS NULL");
  });

  it("counts a rescue once per rescue run and leaves out outage transitions (spec 253 AC-8)", async () => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "rework-")));
    await ensureStateDirs(p);
    const t = (n: number, hour: number, from: string, to: string, event: string, rescue: boolean) =>
      record(p, "chain.transition", `2026-11-10T${String(hour).padStart(2, "0")}:00:00.000Z`, { from, to, event, attempt: 1, fixes: 0, track: "issue", rescue }, { issue: n });
    const steps: [string, string, string, boolean][] = [
      ["review", "fix", "stage_ok", false], ["fix", "waiting", "stage_failed", false], ["waiting", "fix", "start", false],
      ["plan", "waiting", "stage_failed", true], ["waiting", "plan", "start", true], ["plan", "released", "chain_error", true],
      ["waiting", "plan", "start", true], ["plan", "waiting", "stage_failed", true], ["waiting", "plan", "start", true], ["plan", "implement", "stage_ok", false],
    ];
    for (const [i, s] of steps.entries()) await t(301, i, ...s);
    await record(p, "merge", "2026-11-11T00:00:00.000Z", { issue: 301, pr: 1, cls: "debt", work: "system", at: "2026-11-11T00:00:00.000Z" }, { issue: 301 });
    await record(p, "merge", "2026-11-11T01:00:00.000Z", { issue: 302, pr: 2, cls: "debt", work: "system", at: "2026-11-11T01:00:00.000Z" }, { issue: 302 });
    const db = openIndex(p, { readOnly: true });
    const report = computeMetrics(db, seeds, { from: new Date("2026-11-09T00:00:00.000Z"), to: new Date("2026-11-16T00:00:00.000Z"), names: ["rework_per_merge"] });
    expect(report.metrics[0]!.buckets).toEqual([{ bucket: "2026-11-09", value: 1, n: 2 }]);
    db.close();
  });

  it("counts the fix rounds a review asked for and the paid rescues that succeeded (spec 338 AC-2 to AC-4)", async () => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "review-rework-")));
    await ensureStateDirs(p);
    const at = (day: string, minute: number) => `2026-11-${day}T00:${String(minute).padStart(2, "0")}:00.000Z`;
    const tr = (minute: number, from: string, to: string, event: string, rescue = false) =>
      record(p, "chain.transition", at("10", minute), { from, to, event, attempt: 1, fixes: 0, track: "issue", rescue }, { issue: 401 });
    const review = (minute: number, verdict: string) => record(p, "review.result", at("10", minute), { pr: 501, head_sha: "a".repeat(40), verdict, findings: 1, criteria_failed: [], independent: true, reviewer_model: "claude-fable-5-2", security: false }, { issue: 401 });
    const ended = (day: string, id: string, stage: string, outcome: string, cost: number | null) =>
      record(p, "run.ended", at(day, 30), { run_id: id, issue: 401, stage, attempt: 1, outcome, harness: "claude", model: "claude-opus-5-5", cost_usd: cost, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 1, wall_seconds: 1, started_at: at(day, 29), ended_at: at(day, 30), events_path: "runs/x/events.jsonl" }, { issue: 401, run_id: id });
    const correct = (day: string, id: string, cost: number) => record(p, "run.cost_corrected", at(day, 40), { run_id: id, recorded_cost_usd: 0.5, cost_usd: cost }, { issue: 401, run_id: id });

    await review(1, "changes_requested"); await tr(2, "review", "fix", "stage_ok");
    await tr(3, "fix", "verify", "stage_ok"); await tr(4, "verify", "fix", "checks");
    await tr(5, "fix", "waiting", "stage_failed"); await tr(6, "waiting", "fix", "start");
    await tr(7, "fix", "verify", "stage_ok"); await tr(8, "verify", "review", "stage_ok"); await tr(9, "review", "fix", "rebase_conflict");
    await review(10, "escalate"); await tr(11, "review", "fix", "stage_ok");
    await tr(12, "plan", "released", "chain_error", true);

    // Runs from before the reporting range count: the whole history of a merged issue does.
    await ended("01", "401-implement-1-rescue", "implement", "ok", 0.4);
    await ended("10", "401-fix-1-rescue-fallback", "fix", "ok", 0.2);
    await ended("10", "401-fix-2-rescue", "fix", "failed", 0);
    await ended("10", "401-fix-3-rescue", "fix", "failed", 0.3);
    await ended("10", "401-fix-4-rescue", "fix", "ok", null);
    await ended("10", "401-fix-5-rescue", "fix", "ok", 0.5);
    await correct("10", "401-fix-5-rescue", 0.7); await correct("11", "401-fix-5-rescue", 0);
    await ended("10", "401-fix-6", "fix", "ok", 0.5);

    const merge = (issue: number, extra: Record<string, unknown> = {}) =>
      record(p, "merge", at("11", issue % 60), { issue, pr: issue + 100, cls: "debt", work: "system", at: at("11", issue % 60), ...extra }, { issue });
    await merge(401); await merge(402); await merge(403, { pr_type: "spec" });

    const db = openIndex(p, { readOnly: true });
    const report = computeMetrics(db, seeds, { from: new Date("2026-11-09T00:00:00.000Z"), to: new Date("2026-11-16T00:00:00.000Z"), names: ["review_rework_per_merge"] });
    expect(report.metrics[0]!.buckets).toEqual([{ bucket: "2026-11-09", value: 1.5, n: 2 }]);
    db.close();
  });

  it("shows a week with no events as null with n 0, and renders a table", async () => {
    const p = await fixtureState();
    const db = openIndex(p, { readOnly: true });
    const report = computeMetrics(db, seeds, { ...range, today: range.to });
    expect(report.metrics.find((m) => m.name === "merged_per_week")!.buckets[3]).toEqual({ bucket: "2026-10-05", value: null, n: 0 });
    expect(formatReport(report)).toMatch(/merged_per_week\s+delivery\s+active\s+2026-10-05\s+-\s+0/);
    db.close();
  });

  it("gives the same values after the index is deleted (AC-3)", async () => {
    const p = await fixtureState();
    let db = openIndex(p, { readOnly: true });
    const before = computeMetrics(db, seeds, { ...range, today: range.to });
    db.close();
    rmSync(p.eventsIndex);
    db = openIndex(p, { readOnly: true });
    expect(computeMetrics(db, seeds, { ...range, today: range.to })).toEqual(before);
    db.close();
  });

  it("shows the full backfilled history, including weeks before introduced", async () => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "metric-history-")));
    cpSync(join(fixtures, "backfill-state"), p.root, { recursive: true });
    await ensureStateDirs(p); await backfillEvents(p);
    const db = openIndex(p, { readOnly: true });
    const dates = historyRange(db, seeds.issue_to_merge_days!, new Date("2026-10-28"));
    // The old-shape usage record is August 1, earlier than the September usage record.
    expect(dates.from.toISOString()).toBe("2026-07-27T00:00:00.000Z");
    const report = computeMetrics(db, seeds, { ...dates, names: ["issue_to_merge_days"] });
    expect(report.metrics[0]!.buckets[0]!.bucket).toBe("2026-07-27");
    db.close();
    const empty = statePaths(mkdtempSync(join(tmpdir(), "metric-empty-"))); await ensureStateDirs(empty);
    const e = openIndex(empty, { readOnly: true });
    expect(historyRange(e, seeds.issue_to_merge_days!, dates.to).from.toISOString()).toBe("2026-10-26T00:00:00.000Z"); e.close();
  });

  it("records a snapshot event for a computation", async () => {
    const p = await fixtureState();
    const db = openIndex(p, { readOnly: true });
    await recordSnapshot(p, computeMetrics(db, seeds, { ...range, today: range.to }), { agent: "snapshot-test", run_id: "r1" });
    db.close();
    const idx = openIndex(p);
    expect(idx.prepare("SELECT count(*) AS c FROM events WHERE kind = 'metrics.snapshot' AND agent = 'snapshot-test'").get()).toEqual({ c: 1 });
    idx.close();
  });
});

const good = (over: Partial<MetricDefinition> & Record<string, unknown> = {}) => ({
  name: "m", goal: "speed", description: "d", unit: "u", direction: "lower", introduced: "2026-10-01",
  rationale: "r".repeat(210), query: "SELECT strftime('%Y-%W', at) AS bucket, count(*) AS value, count(*) AS n FROM events GROUP BY bucket", ...over,
});
function load(files: Record<string, Record<string, unknown>>, today = "2026-10-28") {
  const dir = mkdtempSync(join(tmpdir(), "metric-defs-"));
  for (const [name, def] of Object.entries(files)) writeFileSync(join(dir, `${name}.yaml`), JSON.stringify(def));
  return () => loadMetricDefinitions(dir, new Date(today));
}

describe("definition checks (AC-5, AC-7, AC-8)", () => {
  it("accepts a good definition", () => expect(load({ m: good() })()).toHaveProperty("m"));
  it.each([
    ["an unknown key", { extra: 1 }, /m\.yaml: extra/],
    ["a missing key", { unit: undefined }, /m\.yaml: unit/],
    ["a goal outside the five", { goal: "fun" }, /m\.yaml: goal/],
    ["a name that is not the file name", { name: "other" }, /m\.yaml: name/],
    ["a rationale under 200 characters", { rationale: "short" }, /m\.yaml: rationale/],
    ["a statement that is not a SELECT", { query: "DELETE FROM events" }, /m\.yaml: query/],
    ["two statements", { query: "SELECT 1 AS bucket, 1 AS value, 1 AS n; SELECT 1" }, /m\.yaml: query/],
    ["a query naming the meta table", { query: "SELECT key AS bucket, 1 AS value, 1 AS n FROM meta" }, /m\.yaml: query/],
    ["a query that does not prepare", { query: "SELECT nope AS bucket, 1 AS value, 1 AS n FROM events" }, /m\.yaml: query/],
    ["a query with two columns", { query: "SELECT kind AS bucket, count(*) AS value FROM events GROUP BY kind" }, /m\.yaml: query/],
    ["a query reading pragma_table_list", { query: "SELECT name AS bucket, 1 AS value, 1 AS n FROM pragma_table_list" }, /m\.yaml: query: .*reads pragma_table_list/],
    ["a query reading pragma_table_info('meta')", { query: "SELECT name AS bucket, 1 AS value, 1 AS n FROM pragma_table_info('meta')" }, /m\.yaml: query: .*reads pragma_table_info/],
    ["a query reading dbstat", { query: "SELECT name AS bucket, 1 AS value, 1 AS n FROM dbstat" }, /m\.yaml: query: .*reads dbstat/],
  ] as [string, Record<string, unknown>, RegExp][])("rejects %s, naming the file and key", (_n, over, re) => {
    expect(load({ m: good(over) })).toThrow(re);
  });

  it("accepts a query joining events with json_each", () => {
    const query = "SELECT kind AS bucket, count(*) AS value, count(*) AS n FROM events, json_each(events.payload) GROUP BY kind";
    expect(load({ m: good({ query }) })).not.toThrow();
  });

  it("keeps a replaced metric until 28 days after the replacement's introduced date", () => {
    const withNew = { new: good({ name: "new", replaces: "m", introduced: "2026-10-20", rationale: "n".repeat(210) }) };
    expect(load(withNew, "2026-10-28")).toThrow(/new\.yaml: replaces: m must keep running/);
    expect(load(withNew, "2026-11-20")).not.toThrow();
    expect(load({ m: good(), ...withNew }, "2026-10-28")).not.toThrow();
  });

  it("rejects a replacement whose rationale is unchanged", () => {
    expect(load({ m: good(), new: good({ name: "new", replaces: "m", introduced: "2026-10-20" }) }, "2026-10-28")).toThrow(/new\.yaml: rationale: unchanged/);
  });
});

describe("the report's statuses (AC-7, AC-9)", () => {
  const defs = (retired?: string) => {
    const dir = mkdtempSync(join(tmpdir(), "metric-status-"));
    mkdirSync(dir, { recursive: true });
    const w = (d: Record<string, unknown>) => writeFileSync(join(dir, `${d.name}.yaml`), JSON.stringify(d));
    w(good({ name: "old", introduced: "2026-09-01", ...(retired ? { retired } : {}) }));
    w(good({ name: "new", replaces: "old", introduced: "2026-10-20", rationale: "n".repeat(210) }));
    w(good({ name: "gone", introduced: "2026-01-01", retired: "2026-06-01" }));
    return loadMetricDefinitions(dir, new Date("2026-10-28"));
  };
  it("marks the old metric replaced with the days left, and leaves a retired one out unless asked", async () => {
    const p = await fixtureState();
    const db = openIndex(p, { readOnly: true });
    const today = new Date("2026-10-28");
    const report = computeMetrics(db, defs(), { from: new Date("2026-10-05"), to: today, today });
    expect(report.metrics.map((m) => m.name).sort()).toEqual(["new", "old"]);
    expect(report.metrics.find((m) => m.name === "old")).toMatchObject({ status: "replaced", replaced_by: "new", overlap_days_left: 20 });
    expect(report.metrics.find((m) => m.name === "new")!.status).toBe("active");
    const all = computeMetrics(db, defs(), { from: new Date("2026-10-05"), to: today, today, includeRetired: true });
    expect(all.metrics.find((m) => m.name === "gone")!.status).toBe("retired");
    db.close();
  });
});

describe("review_rework_per_merge replaces rework_per_merge (spec 338 AC-1)", () => {
  it("marks the repository's old metric replaced and the new one active", async () => {
    const p = await fixtureState();
    const db = openIndex(p, { readOnly: true });
    const today = new Date(Date.parse(`${seeds.review_rework_per_merge!.introduced}T00:00:00Z`) + 8 * 86_400_000);
    const report = computeMetrics(db, seeds, { from: range.from, to: range.to, today, names: ["rework_per_merge", "review_rework_per_merge"] });
    db.close();
    expect(report.metrics.find((m) => m.name === "rework_per_merge")).toMatchObject({ status: "replaced", replaced_by: "review_rework_per_merge", overlap_days_left: 20 });
    expect(report.metrics.find((m) => m.name === "review_rework_per_merge")!.status).toBe("active");
    expect(seeds.rework_per_merge!.retired).toBeUndefined();
  });
});

describe("final_chain_hours and eligible_to_final_chain_days replace the first-claim metrics (spec 371 AC-1)", () => {
  it.each([["chain_hours", "final_chain_hours"], ["eligible_to_claimed_days", "eligible_to_final_chain_days"]])("marks %s replaced by %s", async (oldName, newName) => {
    const p = await fixtureState();
    const db = openIndex(p, { readOnly: true });
    const today = new Date(Date.parse(`${seeds[newName]!.introduced}T00:00:00Z`) + 8 * 86_400_000);
    const report = computeMetrics(db, seeds, { from: range.from, to: range.to, today, names: [oldName, newName] });
    db.close();
    expect(report.metrics.find((m) => m.name === oldName)).toMatchObject({ status: "replaced", replaced_by: newName, overlap_days_left: 20 });
    expect(report.metrics.find((m) => m.name === newName)!.status).toBe("active");
    expect(seeds[oldName]!.retired).toBeUndefined();
  });
});

describe("post_merge_defects cites #<pr> not followed by a digit (AC-2)", () => {
  const filed = (n: number, body: string) => ({ number: n, by: "bot", class: "class:bug", labels: ["class:bug"], marker: "m", body });
  async function count(pr: number, body: string, daysAfter = 3) {
    const p = statePaths(mkdtempSync(join(tmpdir(), "metrics-cite-")));
    await ensureStateDirs(p);
    await record(p, "merge", "2026-10-01T00:00:00.000Z", { issue: 1, pr, cls: "feature", work: "product", at: "2026-10-01T00:00:00.000Z" }, { issue: 1 });
    await record(p, "issue.filed", new Date(Date.parse("2026-10-01T00:00:00Z") + daysAfter * 86_400_000), filed(9, body), { issue: 9 });
    const db = openIndex(p, { readOnly: true });
    const report = computeMetrics(db, seeds, { from: new Date("2026-09-28"), to: new Date("2026-11-20"), names: ["post_merge_defects"] });
    db.close();
    return report.metrics[0]!.buckets.reduce((a, b) => a + (b.value ?? 0), 0);
  }
  it("does not match #12 against a merge of PR 123", async () => expect(await count(123, "Regression, see #12.")).toBe(0));
  it("does not match #1234 against PR 123", async () => expect(await count(123, "see #1234 here")).toBe(0));
  it.each(["see #123", "see #123.", "(#123)", "#123: broken", "x\n#123\n"])("matches %j against PR 123", async (b) => expect(await count(123, b)).toBe(1));
  it("does not count a citation of a PR merged more than 30 days before", async () => expect(await count(123, "see #123", 40)).toBe(0));
});

describe("plan_items_built_share (spec 238)", () => {
  type Plan = { at: string; filed?: number[]; items?: { existing_issue?: number }[] };
  type Extra = { filed?: [number, string][] };
  async function run(plans: Plan[], merges: ([number, string] | [number, string, Record<string, unknown>])[], from = "2026-11-02", to = "2026-12-14", extra: Extra = {}) {
    const p = statePaths(mkdtempSync(join(tmpdir(), "metrics-built-")));
    await ensureStateDirs(p);
    for (const pl of plans) await record(p, "reflection.plan", pl.at, { plan: { title: "t", summary: "s", observations: [], items: (pl.items ?? []).map((it, n) => ({ title: `i${n}`, body: "b".repeat(220), class: "class:tooling", kind: "bottleneck", ...it })), metrics_note: "m", open_questions_note: "n", deferred: [] }, plan_key: "k", plan_issue: 1, filed: pl.filed ?? [] }, {});
    for (const [issue, at, more] of merges) await record(p, "merge", at, { issue, pr: issue + 100, cls: "feature", work: "product", at, ...more }, { issue });
    for (const [number, marker] of extra.filed ?? []) await record(p, "issue.filed", "2026-11-09T00:00:00.000Z", { number, by: "bot", class: "class:tooling", labels: [], marker, body: "b" }, { issue: number });
    const db = openIndex(p, { readOnly: true });
    const report = computeMetrics(db, seeds, { from: new Date(from), to: new Date(to), names: ["plan_items_built_share"] });
    db.close();
    return report.metrics[0]!.buckets.filter((b) => b.n > 0);
  }
  it("places a plan in the bucket 14 days after its week's Monday (AC-2)", async () => {
    const b = await run([{ at: "2026-11-09T00:00:00.000Z", filed: [1] }, { at: "2026-11-15T23:59:59.000Z", filed: [2] }, { at: "2026-11-16T00:00:00.000Z", filed: [3] }], []);
    expect(b.map((x) => [x.bucket, x.n])).toEqual([["2026-11-23", 2], ["2026-11-30", 1]]);
  });
  it("counts an issue once in a plan and once per plan (AC-3)", async () => {
    const b = await run([{ at: "2026-11-10T00:00:00.000Z", filed: [5], items: [{ existing_issue: 5 }, {}] }, { at: "2026-11-11T00:00:00.000Z", filed: [5] }], []);
    expect(b).toMatchObject([{ bucket: "2026-11-23", n: 2, value: 0 }]);
  });
  it("counts a merge in [T, T+14d] before :to (AC-4)", async () => {
    const at = "2026-11-10T00:00:00.000Z";
    const b = await run([{ at, filed: [1, 2, 3, 4] }], [[1, "2026-11-24T00:00:00.000Z"], [2, "2026-11-24T00:00:00.001Z"], [3, "2026-11-09T23:59:59.000Z"], [4, at]]);
    expect(b[0]).toMatchObject({ n: 4, value: 0.5 });
    const c = await run([{ at: "2026-11-15T12:00:00.000Z", filed: [1] }], [[1, "2026-11-28T00:00:00.000Z"]], "2026-11-02", "2026-11-24T00:00:00.000Z");
    expect(c[0]).toMatchObject({ n: 1, value: 0 });
  });
  it("computes the worked example (AC-5)", async () => {
    const b = await run([{ at: "2026-11-11T10:00:00.000Z", filed: [7, 5], items: [{ existing_issue: 5 }, { existing_issue: 6 }, {}] }], [[5, "2026-11-20T00:00:00.000Z"], [7, "2026-11-26T00:00:00.000Z"], [6, "2026-11-01T00:00:00.000Z"]]);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ bucket: "2026-11-23", n: 3 });
    expect(b[0]!.value).toBeCloseTo(1 / 3, 6);
  });
  describe("a split item is built by a child's implementation merge (spec 454 AC-6)", () => {
    const at = "2026-11-10T00:00:00.000Z";
    const X = ["docs/designs/x.md"];
    const marker = (d = "docs/designs/x.md") => `<!-- panelator-child:${d}:a -->`;
    const value = async (split: Record<string, unknown>, child?: [number, string, Record<string, unknown>?], m = marker()) => {
      const b = await run([{ at, filed: [1] }], [[1, "2026-11-11T00:00:00.000Z", split], ...(child ? [child as [number, string, Record<string, unknown>]] : [])], "2026-11-02", "2026-12-14", { filed: child ? [[11, m]] : [] });
      expect(b[0]!.n).toBe(1);
      return b[0]!.value;
    };
    it("(a) is not built by the split alone", async () => expect(await value({ split_into: X })).toBe(0));
    it("(b) is built by a child's merge in the window", async () => expect(await value({ split_into: X }, [11, "2026-11-20T00:00:00.000Z"])).toBe(1));
    it("(c) is not built by a child's merge after the window", async () => expect(await value({ split_into: X }, [11, "2026-11-24T00:00:00.001Z"])).toBe(0));
    it("(d) is not built by a spec merge or a split of the child", async () => {
      expect(await value({ split_into: X }, [11, "2026-11-20T00:00:00.000Z", { pr_type: "spec" }])).toBe(0);
      expect(await value({ split_into: X }, [11, "2026-11-20T00:00:00.000Z", { split_into: ["docs/designs/y.md"] }])).toBe(0);
    });
    it("(e) is not built by a child of another design whose path extends the name", async () =>
      expect(await value({ split_into: X }, [11, "2026-11-20T00:00:00.000Z"], marker("docs/designs/xy.md"))).toBe(0));
    it("(f) a flat split is never built", async () => expect(await value({ split_into: [] }, [11, "2026-11-20T00:00:00.000Z"])).toBe(0));
    it("(g) a merge without split_into builds as before", async () => expect(await value({})).toBe(1));
  });
});

describe("where the waiting is (spec 252)", () => {
  type Ev = [kind: string, at: string, payload: Record<string, unknown>, issue?: number];
  const NAMES = ["eligible_to_claimed_days", "chain_hours", "stage_minutes_spec", "stage_minutes_plan", "stage_minutes_implement", "stage_minutes_verify", "stage_minutes_review", "stage_minutes_fix", "maintainer_wait_hours", "postponed_hours", "scheduler_idle_hours"];
  const ELIGIBLE = { rank: 0, stops_pipeline: false, work: "system", cls: "debt", validated_at: "2026-11-01T00:00:00Z", created_at: "2026-11-01T00:00:00Z" };
  const d = (t: string) => `2026-11-${t}Z`;
  const tr = (issue: number, at: string, to: string): Ev => ["chain.transition", d(at), { from: "implement", to, event: "stage_ok", attempt: 1, fixes: 0, track: "issue", rescue: false }, issue];
  async function run(events: Ev[], from = "2026-11-09", to = "2026-11-30", names = NAMES) {
    const p = statePaths(mkdtempSync(join(tmpdir(), "metrics-wait-")));
    await ensureStateDirs(p);
    for (const [kind, at, payload, issue] of events) await record(p, kind as never, at, payload as never, issue === undefined ? {} : { issue });
    const db = openIndex(p, { readOnly: true });
    const report = computeMetrics(db, seeds, { from: new Date(from), to: new Date(to), names });
    db.close();
    const out: Record<string, { bucket: string; value: number | null; n: number }[]> = {};
    for (const m of report.metrics) out[m.name] = m.buckets.filter((b) => b.n > 0 || b.value !== null);
    return out;
  }
  const merge = (issue: number, at: string): Ev => ["merge", d(at), { issue, pr: issue + 100, cls: "feature", work: "product", at: d(at) }, issue];
  const sample = (at: string): Ev => ["slots.sample", d(at), { active: 0, slots: 1, chains: 0, standing: 0 }];
  const q = (event: string, at: string, id: number): Ev => ["question", d(at), { issue: 7, at: d(at), event, asking_stage: "implement", question_comment_id: id }, 7];
  const example: Ev[] = [
    ["issue.eligible", d("09T08:00:00"), ELIGIBLE, 7], ["issue.eligible", d("10T08:00:00"), ELIGIBLE, 7],
    ["issue.claimed", d("11T08:00:00"), {}, 7], ["issue.claimed", d("12T08:00:00"), {}, 7],
    tr(7, "11T08:00:00", "spec"), tr(7, "11T09:00:00", "plan"), tr(7, "11T09:30:00", "implement"), tr(7, "11T10:30:00", "waiting"),
    tr(7, "11T14:30:00", "implement"), tr(7, "11T15:00:00", "paused"), tr(7, "12T08:00:00", "implement"), tr(7, "12T09:00:00", "verify"),
    tr(7, "12T09:45:00", "review"), tr(7, "12T10:00:00", "fix"), tr(7, "12T10:20:00", "review"), tr(7, "12T10:30:00", "merge"),
    ["pause.started", d("11T15:00:00"), { stage: "plan", reason: "product" }, 7], q("sent", "11T15:01:00", 900), q("answered", "12T07:00:00", 900), ["pause.ended", d("12T07:00:00"), { stage: "plan", question_comment_id: 900, reason: "answered" }, 7],
    merge(7, "12T10:40:00"),
    tr(8, "12T20:00:00", "implement"), merge(8, "13T00:00:00"),
    sample("22T22:44:15"), sample("22T22:45:00"), sample("23T04:39:00"), sample("23T04:39:45"), sample("23T04:49:45"), sample("23T05:00:45"),
  ];
  const near = (b: { value: number | null; n: number } | undefined, value: number, n: number) => { expect(b?.n).toBe(n); expect(b?.value).toBeCloseTo(value, 4); };

  it("computes the worked example (AC-8)", async () => {
    for (const from of ["2026-11-09", "2026-11-23"]) {
      const r = await run(example, from);
      const at = (n: string, bucket: string) => r[n]!.find((b) => b.bucket === bucket);
      if (from === "2026-11-09") {
        near(at("eligible_to_claimed_days", "2026-11-09"), 2, 1);
        near(at("chain_hours", "2026-11-09"), 10.6667, 1);
        near(at("stage_minutes_spec", "2026-11-09"), 60, 1);
        near(at("stage_minutes_plan", "2026-11-09"), 30, 1);
        near(at("stage_minutes_implement", "2026-11-09"), 195, 2);
        near(at("stage_minutes_verify", "2026-11-09"), 45, 1);
        near(at("stage_minutes_review", "2026-11-09"), 25, 1);
        near(at("stage_minutes_fix", "2026-11-09"), 20, 1);
        near(at("maintainer_wait_hours", "2026-11-09"), 15.9833, 1);
        near(at("postponed_hours", "2026-11-09"), 2, 2);
        near(at("scheduler_idle_hours", "2026-11-16"), 0, 0);
        expect(Object.values(r).flat().filter((b) => b.n > 0).map((b) => b.bucket).every((b) => ["2026-11-09", "2026-11-16", "2026-11-23"].includes(b))).toBe(true);
      }
      near(at("scheduler_idle_hours", "2026-11-23"), 6.0833, 2);
    }
  });

  it("sums only the waits marked quota in quota_hours, beside postponed_hours (spec 260 AC-11)", async () => {
    const trq = (issue: number, at: string, to: string, quota?: true): Ev => ["chain.transition", d(at), { from: "implement", to, event: "stage_failed", attempt: 1, fixes: 0, track: "issue", rescue: false, ...(quota ? { quota } : {}) }, issue];
    const events: Ev[] = [
      trq(7, "11T10:30:00", "waiting", true), trq(7, "11T14:30:00", "implement"), trq(7, "11T15:00:00", "waiting"), trq(7, "11T16:00:00", "implement"), merge(7, "12T10:40:00"),
      trq(8, "12T20:00:00", "implement"), merge(8, "13T00:00:00"),
    ];
    const p = statePaths(mkdtempSync(join(tmpdir(), "metrics-quota-")));
    await ensureStateDirs(p);
    for (const [kind, at, payload, issue] of events) await record(p, kind as never, at, payload as never, { issue: issue! });
    const db = openIndex(p, { readOnly: true });
    const report = computeMetrics(db, seeds, { from: new Date("2026-11-09"), to: new Date("2026-11-30"), names: ["quota_hours", "postponed_hours"] });
    db.close();
    const at = (n: string) => report.metrics.find((m) => m.name === n)!.buckets.find((b) => b.bucket === "2026-11-09");
    near(at("quota_hours"), 2, 2);
    near(at("postponed_hours"), 2.5, 2);
  });
  it("ignores a later claim and leaves out an issue with no eligible event (AC-2)", async () => {
    const r = await run([["issue.eligible", d("10T00:00:00"), ELIGIBLE, 1], ["issue.claimed", d("11T00:00:00"), {}, 1], ["issue.claimed", d("14T00:00:00"), {}, 1], ["issue.claimed", d("11T00:00:00"), {}, 2]]);
    near(r.eligible_to_claimed_days![0], 1, 1);
  });
  it("runs an unended pause to the merge and counts only the latest merge (AC-3)", async () => {
    const r = await run([["issue.claimed", d("10T00:00:00"), {}, 1], ["pause.started", d("10T12:00:00"), { stage: "plan", reason: "product" }, 1], merge(1, "10T18:00:00"), merge(1, "11T00:00:00")]);
    near(r.chain_hours![0], 12, 1);
    const early = await run([["issue.claimed", d("10T00:00:00"), {}, 1], merge(1, "10T18:00:00"), merge(1, "11T00:00:00")], "2026-11-09", "2026-11-10T20:00:00");
    near(early.chain_hours![0], 18, 1);
  });
  it("leaves out an issue that never entered the stage (AC-4)", async () => {
    const r = await run([tr(1, "10T00:00:00", "implement"), merge(1, "10T01:00:00")]);
    expect(r.stage_minutes_fix).toEqual([]);
    near(r.stage_minutes_implement![0], 60, 1);
  });
  it("gives no value for a question sent and not answered (AC-5)", async () => {
    const r = await run([q("sent", "10T00:00:00", 1), q("sent", "10T00:00:00", 2), q("answered", "10T02:00:00", 2)]);
    near(r.maintainer_wait_hours![0], 2, 1);
  });
  it("counts an interval over ten minutes as a gap, and exactly ten as none (AC-7)", async () => {
    const r = await run([sample("10T00:00:00"), sample("10T00:10:00"), sample("10T00:20:00.001")]);
    const b = r.scheduler_idle_hours![0]!;
    expect(b.n).toBe(1);
    expect(b.value).toBeCloseTo(600.001 / 3600, 5);
  });

  describe("the final chain (spec 371)", () => {
    const FN = ["final_chain_hours", "eligible_to_final_chain_days", "chain_hours", "eligible_to_claimed_days"];
    const rel = (issue: number, at: string, reason: string): Ev => ["issue.released", d(at), { reason }, issue];
    const claim = (issue: number, at: string): Ev => ["issue.claimed", d(at), {}, issue];
    const elig = (issue: number, at: string): Ev => ["issue.eligible", d(at), ELIGIBLE, issue];
    const ps = (issue: number, at: string): Ev => ["pause.started", d(at), { stage: "plan", reason: "product" }, issue];
    const pe = (issue: number, at: string): Ev => ["pause.ended", d(at), { stage: "plan", question_comment_id: 1, reason: "answered" }, issue];
    const go = (events: Ev[], from = "2026-11-02", to = "2026-11-30") => run(events, from, to, FN);
    const worked: Ev[] = [
      elig(21, "02T08:00:00"), claim(21, "03T08:00:00"), rel(21, "03T08:00:17", "abandoned"), claim(21, "20T08:00:00"), ps(21, "20T09:00:00"), rel(21, "20T09:00:00", "paused"), pe(21, "20T10:00:00"), claim(21, "20T10:00:00"), merge(21, "20T11:00:00"),
      elig(22, "16T08:00:00"), claim(22, "17T08:00:00"), rel(22, "17T09:00:00", "postponed"), claim(22, "17T12:00:00"), merge(22, "17T14:00:00"),
      elig(23, "16T08:00:00"), claim(23, "18T08:00:00"), rel(23, "18T08:00:10", "abandoned"),
      elig(24, "10T08:00:00"), claim(24, "11T08:00:00"), rel(24, "11T09:00:00", "abandoned"), claim(24, "19T08:00:00"),
      elig(25, "08T02:00:00"), claim(25, "09T02:00:00"), rel(25, "09T03:00:00", "abandoned"), claim(25, "10T12:00:00"), rel(25, "10T13:00:00", "abandoned"), claim(25, "18T02:00:00"), rel(25, "18T03:00:00", "blocked"), claim(25, "18T05:00:00"), merge(25, "18T06:00:00"),
    ];
    it("computes the worked example in both ranges (AC-5)", async () => {
      const r = await go(worked);
      near(r.final_chain_hours![0], 4, 3);
      expect(r.final_chain_hours).toHaveLength(1);
      expect(r.final_chain_hours![0]!.bucket).toBe("2026-11-16");
      near(r.eligible_to_final_chain_days![0], 9.5, 4);
      expect(r.eligible_to_final_chain_days).toHaveLength(1);
      expect(r.eligible_to_final_chain_days![0]!.bucket).toBe("2026-11-16");
      near(r.chain_hours![0], 220, 3);
      expect(r.chain_hours![0]!.bucket).toBe("2026-11-16");
      const e = (b: string) => r.eligible_to_claimed_days!.find((x) => x.bucket === b);
      near(e("2026-11-02"), 1, 1);
      near(e("2026-11-09"), 1, 2);
      near(e("2026-11-16"), 1.5, 2);
      const early = await go(worked, "2026-11-02", "2026-11-19");
      near(early.final_chain_hours![0], 5, 2);
      near(early.eligible_to_final_chain_days![0], 5.5, 2);
      expect(early.final_chain_hours![0]!.bucket).toBe("2026-11-16");
      expect(early.eligible_to_final_chain_days![0]!.bucket).toBe("2026-11-16");
    });
    it.each(["paused", "postponed", "blocked", "error", "stopped", "done"])("a release with reason %s leaves the start at the first claim (AC-2)", async (reason) => {
      const r = await go([elig(1, "10T00:00:00"), claim(1, "11T00:00:00"), rel(1, "11T01:00:00", reason), claim(1, "11T05:00:00"), merge(1, "11T10:00:00")]);
      near(r.final_chain_hours![0], 10, 1);
      near(r.eligible_to_final_chain_days![0], 1, 1);
    });
    it("does not take a claim at the same instant as an abandonment as the start (AC-2)", async () => {
      const r = await go([elig(1, "10T00:00:00"), claim(1, "11T00:00:00"), rel(1, "11T01:00:00", "abandoned"), claim(1, "11T01:00:00"), claim(1, "12T00:00:00"), merge(1, "12T06:00:00")]);
      near(r.final_chain_hours![0], 6, 1);
    });
    it("ignores an abandonment at or after the final merge and a claim after it (AC-2)", async () => {
      const r = await go([elig(1, "10T00:00:00"), claim(1, "11T00:00:00"), merge(1, "11T10:00:00"), rel(1, "11T10:00:00", "abandoned"), claim(1, "12T00:00:00")]);
      near(r.final_chain_hours![0], 10, 1);
      near(r.eligible_to_final_chain_days![0], 1, 1);
    });
    it("counts an abandonment after a merge with a pr_type and before the final merge (AC-2)", async () => {
      const outside: Ev = ["merge", d("11T02:00:00"), { issue: 1, pr: 1, cls: "feature", work: "product", at: d("11T02:00:00"), pr_type: "outside" }, 1];
      const r = await go([elig(1, "10T00:00:00"), claim(1, "11T00:00:00"), outside, rel(1, "11T03:00:00", "abandoned"), claim(1, "12T00:00:00"), merge(1, "12T04:00:00")]);
      near(r.final_chain_hours![0], 4, 1);
      near(r.eligible_to_final_chain_days![0], 2, 1);
    });
    it("gives no start to an issue abandoned and not claimed again before the bound (AC-2, AC-3, AC-4)", async () => {
      const r = await go([elig(1, "10T00:00:00"), claim(1, "11T00:00:00"), rel(1, "11T01:00:00", "abandoned"), merge(1, "12T00:00:00")]);
      expect(r.final_chain_hours).toEqual([]);
      expect(r.eligible_to_final_chain_days).toEqual([]);
    });
    it("leaves out an issue with no eligible event at or before its start (AC-4)", async () => {
      const r = await go([claim(1, "11T00:00:00"), elig(1, "12T00:00:00"), merge(1, "11T10:00:00")]);
      expect(r.eligible_to_final_chain_days).toEqual([]);
      near(r.final_chain_hours![0], 10, 1);
    });
    it("takes nothing off for a pause that ended before the start (AC-3)", async () => {
      const r = await go([elig(1, "10T00:00:00"), claim(1, "11T00:00:00"), ps(1, "11T01:00:00"), pe(1, "11T02:00:00"), rel(1, "11T02:00:00", "abandoned"), claim(1, "12T00:00:00"), merge(1, "12T05:00:00")]);
      near(r.final_chain_hours![0], 5, 1);
    });
    it("gives the old values without an abandonment (AC-6)", async () => {
      const r = await go(example, "2026-11-09", "2026-11-30");
      near(r.final_chain_hours![0], 10.6667, 1);
      near(r.eligible_to_final_chain_days![0], 2, 1);
      expect(r.final_chain_hours![0]!.bucket).toBe("2026-11-09");
    });
  });
});

describe("the commands (AC-6)", () => {
  async function cli(args: string[]) {
    const p = await fixtureState();
    const config = join(p.root, "cli-config.json");
    writeFileSync(config, JSON.stringify({ ...loadConfig(defaultConfigPath), state_dir: p.root }));
    // The command ends with process.exit, which cuts a piped stdout short once the report is large; a file is written synchronously.
    const run = (a: string[]) => {
      const out = join(p.root, "cli-out.txt");
      const fd = openSync(out, "w");
      try {
        execFileSync(process.execPath, [join(agentsDir, "..", "tools", "scheduler", "bin", "scheduler.ts"), ...a, "--config", config], { stdio: ["ignore", fd, "pipe"] });
      } finally {
        closeSync(fd);
      }
      return readFileSync(out, "utf8");
    };
    return { p, run: () => run(args), runOther: run };
  }
  it("prints the report as JSON, records one snapshot with --snapshot, and queries read-only", async () => {
    const { p, runOther } = await cli([]);
    const report = JSON.parse(runOther(["metrics", "--json", "--snapshot", "--weeks", "52"]));
    expect(report.metrics.map((m: { name: string }) => m.name)).toHaveLength(26);
    expect(validate("metrics-report", report)).toEqual({ ok: true });
    const rows = runOther(["events", "query", "SELECT count(*) AS c FROM events WHERE kind = 'metrics.snapshot'"]).trim().split("\n").map((l) => JSON.parse(l));
    expect(rows).toEqual([{ c: 2 }]); // the fixture's own snapshot and this one
    expect(runOther(["metrics", "--weeks", "4"])).toMatch(/metric\s+goal\s+status\s+week\s+value\s+n/);
    expect(JSON.parse(runOther(["metrics", "show", "merged_per_week"])).history[0].bucket).toBe("2026-09-14");
    expect(report.metrics.map((m: { name: string }) => m.name)).toContain("maintainer_contacts_per_week");
    expect(JSON.parse(runOther(["metrics", "show", "maintainer_contacts_per_week"])).history[0].bucket).toBe("2026-09-14");
    expect(() => runOther(["events", "query", "DELETE FROM events"])).toThrow();
    expect(() => runOther(["events", "query", "SELECT 1; SELECT 2"])).toThrow();
    expect(readdirSync(p.events).filter((f) => f.endsWith(".jsonl")).length).toBeGreaterThan(0);
  }, 60_000);
});

describe("the event index serves an issue's events of one kind (spec 343 AC-6)", () => {
  const NAMES = ["stage_minutes_plan", "stage_minutes_implement", "stage_minutes_verify", "stage_minutes_review", "stage_minutes_fix", "stage_minutes_spec", "postponed_hours", "quota_hours"];
  it.each(NAMES)("%s searches events_kind_issue_at by kind and issue", async (name) => {
    const p = statePaths(mkdtempSync(join(tmpdir(), "metrics-plan-")));
    await ensureStateDirs(p);
    const db = openIndex(p, { readOnly: true });
    const plan = (db.prepare(`EXPLAIN QUERY PLAN ${seeds[name]!.query}`).all({ from: "0000", to: "9999" }) as { detail: string }[]).map((r) => r.detail);
    db.close();
    const byIssue = plan.filter((d) => /^SEARCH [ex] .*issue=\?/.test(d));
    expect(byIssue.length).toBeGreaterThan(0);
    for (const d of byIssue) expect(d).toContain("events_kind_issue_at (kind=? AND issue=?");
    expect(plan.filter((d) => d.includes("events_issue"))).toEqual([]);
  });
});

describe("maintainer_contacts_per_week (spec 372)", () => {
  const NAME = "maintainer_contacts_per_week";
  const KINDS = ["notification", "question", "reminder", "credential", "funds", "first_contact"];
  async function fresh() {
    const p = statePaths(mkdtempSync(join(tmpdir(), "contacts-")));
    await ensureStateDirs(p);
    return p;
  }
  const contact = (p: ReturnType<typeof statePaths>, at: string, over: Record<string, unknown> = {}, who: { issue?: number } = {}) =>
    record(p, "maintainer.contact", at, { channel: "telegram", kind: "notification", label: "ci", text: "t", ...over }, who);
  function buckets(p: ReturnType<typeof statePaths>, from: string, to: string, name = NAME) {
    const db = openIndex(p, { readOnly: true });
    const r = computeMetrics(db, seeds, { from: new Date(from), to: new Date(to), names: [name] });
    db.close();
    return r.metrics[0]!.buckets;
  }
  it("is an additional autonomy definition (AC-1)", () => {
    const d = seeds[NAME]!;
    expect(d).toMatchObject({ name: NAME, goal: "autonomy", unit: "contacts", direction: "lower" });
    expect(d.rationale.length).toBeGreaterThanOrEqual(200);
    expect(d).not.toHaveProperty("replaces");
    expect(d).not.toHaveProperty("retired");
    expect(seeds.questions_per_week).toBeDefined();
  });

  it("counts every non-log contact once, across kinds and channels (AC-2)", async () => {
    const p = await fresh();
    for (const [i, kind] of KINDS.entries()) {
      await contact(p, `2026-12-08T0${i}:00:00.000Z`, { kind, channel: "telegram" }, { issue: 5 });
      await contact(p, `2026-12-09T0${i}:00:00.000Z`, { kind, channel: "issue", label: "ci" }, { issue: 5 });
      await contact(p, `2026-12-10T0${i}:00:00.000Z`, { kind, channel: "log" });
    }
    await contact(p, "2026-12-11T00:00:00.000Z", { label: "answer", kind: "question" }, { issue: 5 });
    await record(p, "question", "2026-12-11T01:00:00.000Z", { event: "sent", issue: 5, at: "2026-12-11T01:00:00.000Z", asking_stage: "plan", question_comment_id: 1 } as never, { issue: 5 });
    expect(buckets(p, "2026-12-07T00:00:00.000Z", "2026-12-14T00:00:00.000Z")).toEqual([{ bucket: "2026-12-07", value: 13, n: 13 }]);
  });

  it("includes :from, excludes :to and splits weeks at Monday 00:00 (AC-6)", async () => {
    const p = await fresh();
    await contact(p, "2026-12-07T00:00:00.000Z");
    await contact(p, "2026-12-13T23:59:59.999Z");
    await contact(p, "2026-12-14T00:00:00.000Z");
    await contact(p, "2026-12-21T00:00:00.000Z");
    expect(buckets(p, "2026-12-07T00:00:00.000Z", "2026-12-21T00:00:00.000Z")).toEqual([
      { bucket: "2026-12-07", value: 2, n: 2 },
      { bucket: "2026-12-14", value: 1, n: 1 },
    ]);
  });

  it("leaves a week of only log contacts, or none, as a gap (AC-2)", async () => {
    const p = await fresh();
    await contact(p, "2026-12-08T00:00:00.000Z", { channel: "log" });
    expect(buckets(p, "2026-12-07T00:00:00.000Z", "2026-12-21T00:00:00.000Z")).toEqual([
      { bucket: "2026-12-07", value: null, n: 0 },
      { bucket: "2026-12-14", value: null, n: 0 },
    ]);
  });

  it("gives 30 and 26 for the synthetic history, with questions_per_week still 4 (AC-6)", async () => {
    const p = await fresh();
    for (let i = 0; i < 39; i++) await contact(p, `2026-12-${String(8 + (i % 3)).padStart(2, "0")}T${String(i % 24).padStart(2, "0")}:00:00.000Z`, { channel: i < 9 ? "log" : "telegram", label: i % 2 ? "a" : "b" });
    for (let i = 0; i < 32; i++) await contact(p, `2026-12-1${5 + (i % 3)}T${String(i % 24).padStart(2, "0")}:00:00.000Z`, { channel: i < 6 ? "log" : "issue" });
    for (let i = 0; i < 4; i++) await record(p, "question", `2026-12-15T0${i}:00:00.000Z`, { event: "sent", issue: 10 + i, at: `2026-12-15T0${i}:00:00.000Z`, asking_stage: "plan", question_comment_id: 100 + i } as never, { issue: 10 + i });
    const b = buckets(p, "2026-12-07T00:00:00.000Z", "2026-12-21T00:00:00.000Z");
    expect(b).toEqual([{ bucket: "2026-12-07", value: 30, n: 30 }, { bucket: "2026-12-14", value: 26, n: 26 }]);
    expect(buckets(p, "2026-12-07T00:00:00.000Z", "2026-12-21T00:00:00.000Z", "questions_per_week")[1]).toEqual({ bucket: "2026-12-14", value: 4, n: 4 });
  });

  it("includes contacts before introduced and survives an index rebuild (AC-4)", async () => {
    const p = await fresh();
    await contact(p, "2026-10-27T00:00:00.000Z");
    const first = buckets(p, "2026-10-26T00:00:00.000Z", "2026-11-02T00:00:00.000Z");
    expect(first).toEqual([{ bucket: "2026-10-26", value: 1, n: 1 }]);
    for (const suffix of ["", "-wal", "-shm"]) rmSync(p.eventsIndex + suffix, { force: true });
    expect(buckets(p, "2026-10-26T00:00:00.000Z", "2026-11-02T00:00:00.000Z")).toEqual(first);
  });
});
