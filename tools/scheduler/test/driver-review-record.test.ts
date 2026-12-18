import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { step } from "../src/chain/driver.ts";
import { writeClaim, type ReviewRecord } from "../src/state/claims.ts";
import { openIndex } from "../src/events/index.ts";
import { at, commitIn, inputOf, plan, setup, rateLimited } from "./helpers/driver-harness.ts";

// Spec 228: the review record kept on the claim, handed to the next normal review and checked.
const E = (criterion: string, judged: "met" | "not_met" | "not_applicable" = "met", evidence: string[] = ["a.txt:1"], carried = false) => ({ criterion, judged, evidence, carried });
const res = (criteria: unknown, verdict = "approve", findings: unknown[] = []) => ({ verdict, findings_on_pr: findings, declined_to_judge: [], ...(criteria === undefined ? {} : { criteria }) });

/** A worktree with a reviewed commit and a fix commit on top; `reviewed` and the record are for the first. */
async function world(results: (sha: string) => Record<string, unknown[]>, files: [Record<string, string>, Record<string, string>] = [{ "work.txt": "1\n" }, { "work.txt": "2\n" }]) {
  let reviewed = "";
  const w = await setup(results as never, undefined, (_p, wt) => { reviewed = commitIn(wt, files[0], "first"); commitIn(wt, files[1], "fix"); });
  const logs: Record<string, unknown>[] = [];
  w.deps.log = (r) => { logs.push(r); };
  const rec = (over: Partial<ReviewRecord> = {}): ReviewRecord => ({
    pr: 9, head_sha: reviewed, profile: "backend", run_id: "7-review-earlier", verdict: "changes_requested",
    findings_on_pr: [{ criterion: "AC-2", file: "work.txt", line: 1, scenario: "s" }],
    criteria: [E("AC-1", "met", ["a.txt:1"]), E("AC-2", "not_met", ["work.txt:1"]), E("AC-3", "not_applicable", [])], ...over,
  });
  const claim = (state: object = {}, record?: ReviewRecord) => at(w.claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: w.sha }, ...state }, record ? { review_record: record } : {});
  const run = async (c: ReturnType<typeof claim>) => { await writeClaim(w.paths, c); return step(w.deps, c); };
  const handed = () => logs.filter((l) => l.kind === "review-record");
  return { ...w, reviewed, rec, claim, run, logs, handed };
}
const withEarlier = (r: ReturnType<typeof res>, e: { finding: number; settled: boolean }[] = [{ finding: 1, settled: true }]) => ({ ...r, earlier_findings: e });
const good = [E("AC-1", "met", ["a.txt:1"], true), E("AC-2", "met", ["work.txt:1"]), E("AC-3", "not_applicable", [], true)];

describe("driver: the review record (spec 228)", () => {
  it("keeps the normal review's record on the claim, replaces it, and removes it for a result without criteria (AC-3)", async () => {
    const w = await world(() => ({ review: [res([E("AC-1")], "changes_requested", [{ criterion: "AC-1", file: "a.txt", line: 1, scenario: "z" }]), res(undefined)] }));
    const r1 = await w.run(w.claim());
    expect(r1.claim.review_record).toMatchObject({ pr: 9, head_sha: w.sha, profile: "backend", verdict: "changes_requested", criteria: [E("AC-1")] });
    expect(r1.claim.review_record?.run_id).toMatch(/^7-review-/);
    expect(w.handed()).toEqual([{ kind: "review-record", issue: 7, handed: false, reason: "no record" }]);
    // A result without criteria removes the record.
    const r2 = await w.run(w.claim({}, r1.claim.review_record));
    expect(r2.claim.review_record).toBeUndefined();
  }, 60_000);

  it("hands the record and the diff since after a fix (AC-4) and accepts a well-formed re-review that replaces the record (AC-7)", async () => {
    const w = await world(() => ({ review: [withEarlier(res(good))] }));
    const r = await w.run(w.claim({}, w.rec()));
    const input = inputOf(w.paths, "7-review-");
    const t = input.re_review!;
    expect(t).toContain(`Reviewed head: ${w.reviewed}`);
    expect(t).toContain(`Current head: ${w.sha}`);
    expect(t).toContain("changes_requested");
    expect(t).toContain('"criterion":"AC-2"');
    expect(t).toContain("-1\n+2");
    expect(w.handed()[0]).toMatchObject({ kind: "review-record", handed: true, from_run_id: "7-review-earlier", reviewed_head: w.reviewed, head: w.sha, paths: ["work.txt"] });
    expect(r.claim.review_record?.run_id).toMatch(/^7-review-\d/);
    expect(r.claim.review_record?.verdict).toBe("approve");
    expect(r.claim.state.stage).not.toBe("failed");
  }, 60_000);

  it.each([
    ["leaves out a criterion", [E("AC-1", "met", ["a.txt:1"], true), E("AC-2", "met", ["work.txt:1"])]],
    ["carries a not_met criterion", [E("AC-1", "met", ["a.txt:1"], true), E("AC-2", "not_met", ["work.txt:1"], true), E("AC-3", "not_applicable", [], true)]],
    ["carries one whose recorded evidence lines a hunk touches", [E("AC-1", "met", ["work.txt:1"], true), E("AC-2", "met", ["work.txt:1"]), E("AC-3", "not_applicable", [], true)]],
    ["has no criteria", undefined],
  ])("refuses a re-review that %s (AC-7)", async (name, criteria) => {
    const w = await world(() => ({ review: [res(criteria), res(criteria)] }));
    const r = await w.run(w.claim({}, w.rec({ criteria: [E("AC-1", "met", [name.includes("recorded") ? "work.txt:1" : "a.txt:1"]), E("AC-2", name.includes("not_met") ? "not_met" : "met", ["a.txt:2"]), E("AC-3", "not_applicable", [])], findings_on_pr: [] })));
    expect(r.claim.review_record).toBeUndefined();
    expect(JSON.stringify(r.claim.state.history ?? [])).toContain("review: re-review");
  }, 60_000);

  it("refuses a carried criterion a finding of the earlier review cites (AC-7)", async () => {
    const w = await world(() => ({ review: [res([E("AC-1", "met", ["a.txt:1"], true), E("AC-2", "met", ["a.txt:1"], true), E("AC-3", "not_applicable", [], true)])] }));
    const r = await w.run(w.claim({}, w.rec({ criteria: [E("AC-1"), E("AC-2"), E("AC-3", "not_applicable", [])] })));
    expect(r.claim.review_record).toBeUndefined();
    expect(JSON.stringify(r.claim.state.history)).toContain("review: re-review carries AC-2");
  }, 60_000);

  it("gives a full review, with the reason logged, for another pr, another profile, a rescue and a missing reviewed head (AC-5)", async () => {
    const reasons: [string, object, Partial<ReviewRecord>][] = [
      ["other pr", {}, { pr: 10 }],
      ["other profile", {}, { profile: "spec" }],
      ["rescue", { rescueRun: true }, {}],
      ["reviewed head missing", {}, { head_sha: "b".repeat(40) }],
    ];
    for (const [reason, state, over] of reasons) {
      const w = await world(() => ({ review: [res([E("AC-1")])] }));
      await w.run(w.claim(state, w.rec(over)));
      expect(inputOf(w.paths, "7-review-").re_review, reason).toBeUndefined();
      expect(w.handed()[0], reason).toEqual({ kind: "review-record", issue: 7, handed: false, reason });
    }
  }, 120_000);

  it("is handed to a run the quota book moved to the fallback model too (AC-4)", async () => {
    const w = await world(() => ({}));
    const adapter = rateLimited({ review: [undefined, res(good)] });
    w.deps.adapterFor = () => adapter;
    await w.run(w.claim({}, w.rec()));
    const dirs = adapter.ran.length;
    expect(dirs).toBeGreaterThanOrEqual(1);
    expect(inputOf(w.paths, "7-review-").re_review).toContain(`Reviewed head: ${w.reviewed}`);
  }, 60_000);

  it("on a sensitive diff the security pass gets no record and leaves the claim's record alone (AC-5, AC-8)", async () => {
    const w = await world(() => ({ review: [withEarlier(res(good)), res([E("AC-9", "met", [".github/x.yml:1"])])] }), [{ ".github/x.yml": "1\n" }, { ".github/x.yml": "2\n" }]);
    const first = await w.run(w.claim({}, w.rec()));
    expect(first.claim.state).toMatchObject({ stage: "review", securityPass: true });
    const kept = first.claim.review_record;
    expect(kept?.run_id).toMatch(/^7-review-\d/);
    expect(inputOf(w.paths, "7-review-").re_review).toContain("Reviewed head:");
    const nLogs = w.handed().length;
    await w.run(first.claim);
    const secInput = inputOf(w.paths, "7-review-");
    expect(secInput.profile_instructions).toMatch(/^Security review profile\./);
    expect(secInput.re_review).toBeUndefined();
    expect(w.handed().length).toBe(nLogs);
    expect(JSON.parse(readFileSync(`${w.paths.claims}/7.json`, "utf8")).review_record.run_id).toBe(kept?.run_id);
  }, 60_000);

  const reviewEvents = (paths: Parameters<typeof openIndex>[0]) => {
    const db = openIndex(paths);
    try { return (db.prepare("SELECT payload FROM events WHERE kind = 'review.result' ORDER BY at, rowid").all() as { payload: string }[]).map((r) => JSON.parse(r.payload) as Record<string, unknown>); } finally { db.close(); }
  };
  const NULLS = { findings_repeated: null, findings_introduced: null, findings_late: null, findings_unclassified: null, earlier_settled: null, earlier_unsettled: null };

  it("records re_review false and null counts for a first review (spec 234 AC-6)", async () => {
    const w = await world(() => ({ review: [res([E("AC-1")])] }));
    await w.run(w.claim());
    expect(reviewEvents(w.paths)[0]).toMatchObject({ re_review: false, ...NULLS });
  }, 60_000);

  it("records the counts of a re-review's findings (spec 234 AC-6)", async () => {
    const w = await world(() => ({ review: [{ ...res([E("AC-1", "met", ["a.txt:1"], true), E("AC-2", "not_met", ["work.txt:1"]), E("AC-3", "not_applicable", [], true)], "changes_requested", [
      { criterion: "AC-2", file: "work.txt", line: 1, scenario: "still" }, { criterion: "AC-1", file: "a.txt", line: 1, scenario: "late" }]), earlier_findings: [{ finding: 1, settled: false }] }] }));
    await w.run(w.claim({}, w.rec()));
    expect(reviewEvents(w.paths)[0]).toMatchObject({ re_review: true, findings: 2, findings_repeated: 1, findings_introduced: 0, findings_late: 1, findings_unclassified: 0, earlier_settled: 0, earlier_unsettled: 1 });
  }, 60_000);

  it("refuses a re-review whose earlier_findings leaves out an earlier finding, the event still recorded (spec 234 AC-4)", async () => {
    const w = await world(() => ({ review: [withEarlier(res(good), []), withEarlier(res(good), [])] }));
    const r = await w.run(w.claim({}, w.rec()));
    expect(r.claim.review_record).toBeUndefined();
    expect(JSON.stringify(r.claim.state.history)).toContain("review: re-review leaves out earlier finding 1");
    expect(reviewEvents(w.paths)[0]).toMatchObject({ re_review: true });
  }, 60_000);

  it("records re_review false for the security pass (spec 234 AC-6)", async () => {
    const w = await world(() => ({ review: [withEarlier(res(good)), res([E("AC-9", "met", [".github/x.yml:1"])])] }), [{ ".github/x.yml": "1\n" }, { ".github/x.yml": "2\n" }]);
    const first = await w.run(w.claim({}, w.rec()));
    await w.run(first.claim);
    const ev = reviewEvents(w.paths);
    expect(ev[0]).toMatchObject({ re_review: true, security: false });
    expect(ev[1]).toMatchObject({ re_review: false, security: true, ...NULLS });
  }, 60_000);
});
