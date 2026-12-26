import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { step } from "../src/chain/driver.ts";
import { writeClaim, type Claim, type ReviewRecord } from "../src/state/claims.ts";
import { openIndex } from "../src/events/index.ts";
import { at, commitIn, ghRoutes, inputOf, plan, setup, rateLimited, spec, type Scripted } from "./helpers/driver-harness.ts";
import { git, withTopDesign } from "./helpers/repo-pair.ts";
import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { holdStack, stackedRepo } from "./helpers/stacked-repo.ts";
import { initialChainState } from "../src/chain/machine.ts";
import type { Stack } from "../src/chain/types.ts";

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

describe("driver: spec-PR evidence lines (spec 288)", () => {
  const path = "specs/010-thing/spec.md";
  const prefix = spec.endsWith("\n") ? spec : `${spec}\n`;
  const offset = prefix.split("\n").length - 1;
  const line = (n: number) => offset + n;
  const original = Array.from({ length: 140 }, (_, i) => `paragraph line ${i + 1}`);
  const firstFix = [...original];
  firstFix[39] = "fixed criterion two";
  firstFix.splice(90, 0, "added one", "added two", "added three", "added four");
  const text = (body: string[]) => `${prefix}${body.join("\n")}\n`;
  const entries = [
    E("AC-1", "met", [`${path}:${line(10)}-${line(12)}`]),
    E("AC-2", "met", [`${path}:${line(40)}-${line(42)}`]),
    E("AC-3", "met", [`${path}:${line(80)}-${line(82)}`, "docs/top.md:1-3"]),
    E("AC-4", "met", [`${path}:${line(120)}`]),
  ];
  // Deliberately wrong evidence in the carried result: only the claim record is canonicalized.
  const returned = [E("AC-1", "met", ["ci"], true), E("AC-2", "met", [`${path}:${line(40)}`]), E("AC-3", "met", ["pr-description"], true), E("AC-4", "met", [`${path}:1`], true)];
  const canonical = [E("AC-1", "met", entries[0]!.evidence, true), returned[1], E("AC-3", "met", entries[2]!.evidence, true), E("AC-4", "met", [`${path}:${line(124)}`], true)];

  async function specWorld(results: Scripted[]) {
    let reviewed = "", current = "";
    const w = await setup(() => ({ review: results }), (sha) => {
      current = sha;
      return ghRoutes(sha, { headRef: "spec-7", prs: { 9: { headRef: "spec-7", head: () => current } } });
    }, (_p, wt) => {
      git(wt, "checkout", "-qb", "spec-7");
      reviewed = commitIn(wt, { [path]: text(original) }, "spec PR reviewed");
      commitIn(wt, { [path]: text(firstFix) }, "fix one criterion and insert four lines");
    }, withTopDesign({ "a.txt": "a\n", [path]: spec }, path));
    const logs: Record<string, unknown>[] = [];
    w.deps.log = (r) => { logs.push(r); };
    const record: ReviewRecord = { pr: 9, head_sha: reviewed, profile: "spec", run_id: "7-review-original", verdict: "approve", findings_on_pr: [], criteria: entries };
    const claim = (rec = record, head = current, attempt = 1) => at(w.claim, { stage: "review", track: "spec", attempt, pr: { number: 9, head_sha: head } }, { review_record: rec });
    const run = async (c: Claim) => { await writeClaim(w.paths, c); return step(w.deps, c); };
    const fix = (body: string[]) => { current = commitIn(w.claim.worktree, { [path]: text(body) }, "second fix at mapped evidence"); return current; };
    return { ...w, logs, reviewed, record, claim, run, fix };
  }

  it("hands three carries on one spec file, accepts them, and checks their mapped evidence on a third review", async () => {
    const third = [E("AC-1", "met", ["ci"], true), E("AC-2", "met", ["ci"], true), E("AC-3", "met", ["ci"], true), E("AC-4", "met", [`${path}:${line(127)}`])];
    const w = await specWorld([res(returned), res(third)]);
    const first = await w.run(w.claim());
    const input = inputOf(w.paths, "7-review-1-");
    expect(input.profile_instructions).toMatch(/^Spec profile\./);
    expect(input.re_review).toContain([
      "Per criterion:",
      `AC-1: may carry ${JSON.stringify(entries[0]!.evidence)}`,
      `AC-2: judge again (${entries[1]!.evidence[0]} changed)`,
      `AC-3: may carry ${JSON.stringify(entries[2]!.evidence)}`,
      `AC-4: may carry ["${path}:${line(124)}"]`,
    ].join("\n"));
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "review-record", handed: true, criteria: 4, may_carry: 3, paths: [path] }));
    expect(first.claim.review_record?.criteria).toEqual(canonical);
    expect(first.claim.review_record?.head_sha).toBe(w.sha);
    expect(first.claim.state.history.join("\n")).not.toContain("review: re-review");
    const kept = first.claim.review_record!;
    const body = [...firstFix];
    // More than three lines from the original evidence, within three of the mapped line.
    body[126] = "third review must judge criterion four again";
    const head = w.fix(body);
    const next = await w.run(w.claim(kept, head, 2));
    expect(inputOf(w.paths, "7-review-2-").re_review).toContain(`AC-4: judge again (${path}:${line(124)} changed)`);
    expect(w.logs.filter((r) => r.kind === "review-record").at(-1)).toMatchObject({ criteria: 4, may_carry: 3, from_run_id: kept.run_id });
    expect(next.claim.review_record?.head_sha).toBe(head);
    expect(next.claim.review_record?.criteria[0]?.evidence).toEqual(entries[0]!.evidence);
    expect(next.claim.state.history.join("\n")).not.toContain("review: re-review");
    // The run's result file is kept as returned, not rewritten to the claim's evidence.
    const runId = kept.run_id;
    expect(JSON.parse(readFileSync(`${w.paths.runs}/${runId}/result.json`, "utf8")).criteria).toEqual(returned);
  }, 60_000);

  it.each([false, true])("refuses touched carries and changed judgements (kept run: %s)", async (kept) => {
    for (const [criterion, bad, reason] of [
      ["AC-2", E("AC-2", "met", ["a.txt:1"], true), `${entries[1]!.evidence[0]} changed`],
      ["AC-1", E("AC-1", "not_applicable", [], true), "judged differs"],
    ] as const) {
      const criteria = returned.map((e) => e.criterion === criterion ? bad : e);
      const result = res(criteria);
      const w = await specWorld([result]);
      const c = w.claim();
      if (kept) c.stageRun = { stage: "review", attempt: c.state.attempt, run_id: "7-review-kept", result: result as never, start: w.sha, security: false, sensitive: false };
      const r = await w.run(c);
      expect(r.claim.review_record).toBeUndefined();
      expect(r.claim.state.history.join("\n")).toContain(`review: re-review carries ${criterion},`);
      expect(r.claim.state.history.join("\n")).toContain(reason);
      if (kept) expect(w.adapter.ran).toHaveLength(0);
    }
  }, 60_000);

  it("normalizes an accepted kept run with the same mapped evidence as a fresh run", async () => {
    const w = await specWorld([]);
    const c = w.claim();
    c.stageRun = { stage: "review", attempt: c.state.attempt, run_id: "7-review-kept", result: res(returned) as never, start: w.sha, security: false, sensitive: false };
    const r = await w.run(c);
    expect(w.adapter.ran).toHaveLength(0);
    expect(r.claim.review_record?.criteria).toEqual(canonical);
    expect(r.claim.review_record?.run_id).toBe("7-review-kept");
  }, 60_000);
});

describe("driver: the review record (spec 228)", () => {
  it("keeps the normal review's record on the claim, replaces it, and removes it for a result without criteria (AC-3)", async () => {
    const w = await world(() => ({ review: [res([E("AC-1")], "changes_requested", [{ criterion: "AC-1", file: "a.txt", line: 1, scenario: "z" }]), res(undefined)] }));
    const r1 = await w.run(w.claim());
    expect(r1.claim.review_record).toMatchObject({ pr: 9, head_sha: w.sha, profile: "backend", verdict: "changes_requested", criteria: [E("AC-1")] });
    expect(r1.claim.review_record?.run_id).toMatch(/^7-review-/);
    expect(w.handed()).toEqual([{ kind: "review-record", issue: 7, security: false, handed: false, reason: "no record" }]);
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
      expect(w.handed()[0], reason).toEqual({ kind: "review-record", issue: 7, security: false, handed: false, reason });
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
    const second = await w.run(first.claim);
    expect(second.claim.security_review_record).toMatchObject({ profile: "security", criteria: [E("AC-9", "met", [".github/x.yml:1"])] });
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

// Spec 353 AC-10: the kept PR is reviewed fresh after the spec PR's review replaced the claim's record.
describe("driver: the review of a returned PR is fresh (spec 353 AC-10)", () => {
  it("is handed no earlier record, and a sensitive diff still gets the security review", async () => {
    const w = await world(() => ({ review: [res([E("AC-1")]), res([E("AC-1")])] }), [{ "agents/note.md": "1\n" }, { "agents/note.md": "2\n" }]);
    const first = await w.run(w.claim({ specRevisions: 1 }, w.rec({ pr: 8, profile: "spec", run_id: "7-review-of-the-spec-pr", verdict: "approve", findings_on_pr: [] })));
    expect(inputOf(w.paths, "7-review-1-")).not.toHaveProperty("re_review");
    expect(w.handed()).toContainEqual(expect.objectContaining({ handed: false }));
    expect(first.claim.state).toMatchObject({ stage: "review", securityPass: true });
    const second = await step(w.deps, first.claim);
    expect(w.adapter.ran).toHaveLength(2);
    expect(second.claim.state.stage).toBe("merge");
  }, 60_000);
});


describe("scoped security review after main update (spec 403)", () => {
  it.each([false, true])("hands separate approved evidence and checks scoped security results (kept=%s)", async (kept) => {
    const w = await world(() => ({ review: [res([E("AC-1", "met", ["a.txt:1"], true)]), res([])] }), [{ "agents/note.md": "1\n" }, { "agents/note.md": "2\n" }]);
    const normal = w.rec({ verdict: "approve", findings_on_pr: [], criteria: [E("AC-1")] });
    const security = w.rec({ profile: "security", verdict: "approve", findings_on_pr: [], criteria: [E("AC-9")] });
    // Pin an empty incoming-main change here: provenance is tested independently
    // of the driver's merge operation, whose real two-parent merge has its own test.
    const c = w.claim({ mainUpdate: { pr: 9, approved_head: w.reviewed, head: w.sha, base: w.reviewed, main_sha: w.reviewed, patch_unchanged: true, security: true } }, normal);
    c.security_review_record = security;
    const first = await w.run(c);
    expect(first.claim.state.securityPass).toBe(true);
    const input = inputOf(w.paths, "7-review-");
    expect(input.main_update).toContain("Mode: scoped");
    expect(input.re_review).toContain('"criterion":"AC-1"');
    expect(input.re_review).not.toContain('"criterion":"AC-9"');
    if (kept) first.claim.stageRun = { stage: "review", attempt: 1, run_id: "kept-security", start: w.sha, security: true, sensitive: true, result: res([]) };
    const second = await w.run(first.claim);
    expect(second.claim.security_review_record).toBeUndefined();
    expect(second.claim.review_record?.head_sha).toBe(w.sha);
    expect(second.claim.state.history.join("\n")).toContain("review: re-review leaves out AC-9");
    if (!kept) {
      const sec = inputOf(w.paths, "7-review-");
      expect(sec.main_update).toContain("Mode: scoped");
      expect(sec.re_review).toContain('"criterion":"AC-9"');
      expect(sec.re_review).not.toContain('"criterion":"AC-1"');
    }
  }, 60_000);
  it("a replay cannot skip a scoped security check after the live record was removed", async () => {
    const w = await world(() => ({}), [{ "agents/note.md": "1\n" }, { "agents/note.md": "2\n" }]);
    const c = w.claim({ securityPass: true }, w.rec());
    const record = w.rec({ profile: "security", verdict: "approve", findings_on_pr: [], criteria: [E("AC-9")] });
    c.stageRun = { stage: "review", attempt: 1, run_id: "kept-security", start: w.sha, security: true, sensitive: true, result: res([]),
      review_handoff: { record, review: { handed: true, text: "handed", from_run_id: record.run_id, reviewed_head: record.head_sha, head: w.sha, paths: [], diff_chars: 0, criteria: 1, may_carry: 1, decisions: [{ criterion: "AC-9", may_carry: true, evidence: ["a.txt:1"] }] } } };
    const r = await w.run(c);
    expect(w.adapter.ran).toHaveLength(0);
    expect(r.claim.state.history.join("\n")).toContain("review: re-review leaves out AC-9");
    expect(r.claim.security_review_record).toBeUndefined();
  }, 60_000);
  it("keeps a valid security record and deletes it when a later security result has no criteria", async () => {
    const w = await world(() => ({ review: [res([E("AC-9")]), res(undefined)] }), [{ "agents/note.md": "1\n" }, { "agents/note.md": "2\n" }]);
    const c = w.claim({ securityPass: true }, w.rec());
    const first = await w.run(c);
    expect(first.claim.security_review_record?.criteria).toEqual([E("AC-9")]);
    const second = await w.run({ ...first.claim, state: { ...first.claim.state, stage: "review", securityPass: true } });
    expect(second.claim.security_review_record).toBeUndefined();
    expect(second.claim.review_record).toEqual(c.review_record);
  }, 60_000);
});


describe("reviews after a stacked update (spec 479)", () => {
  const files = withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec }, "specs/010-thing/spec.md");
  /** The stacked repository of spec 473 AC-14, with main moved on; `stack` and the passes' records are written by hand. */
  async function stackedWorld(results: Record<string, unknown[]>, prs: Record<number, { title?: string; titleFails?: boolean; headRef?: string }> = { 8: { title: "Holder title" } }, over: Partial<Stack> = {}) {
    let s!: ReturnType<typeof stackedRepo>;
    const w = await setup(() => results as never, (sha) => ghRoutes(sha, { prs }), (_pair, wt) => {
      s = stackedRepo(wt, { "other/h.txt": "h\n" }, { "agents/note.md": "own\n" }, {}, { "other/m.txt": "m\n" });
      git(wt, "push", "-q", "-u", "origin", "HEAD:refs/heads/issue-7");
    }, files);
    const logs: Record<string, unknown>[] = [];
    w.deps.log = (r) => { logs.push(r); };
    await holdStack(w, s);
    const stack: Stack = { ...s.stack, head: w.sha, ...over };
    const rec = (over2: Partial<ReviewRecord> = {}): ReviewRecord => ({ pr: 9, head_sha: s.before, profile: "backend", run_id: "7-review-earlier", verdict: "approve", findings_on_pr: [], criteria: [E("AC-1")], ...over2 });
    const normal = rec();
    const security = rec({ profile: "security", criteria: [E("AC-9")] });
    const claim = (patch: object = {}) => {
      const c = at(w.claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: w.sha }, stack, ...patch }, { review_record: normal });
      c.security_review_record = security;
      return c;
    };
    const run = async (c: Claim) => { await writeClaim(w.paths, c); return step(w.deps, c); };
    const stackedLogs = () => logs.filter((l) => l.kind === "stacked-update-review");
    return { ...w, s, stack, logs, claim, run, stackedLogs, rec };
  }
  const carried = (c: string) => res([E(c, "met", ["a.txt:1"], true)]);

  it("gives both passes the stacked text, scoped, from their own records, and logs one line per pass", async () => {
    const w = await stackedWorld({ review: [carried("AC-1"), carried("AC-9")] });
    const first = await w.run(w.claim());
    const normal = inputOf(w.paths, "7-review-");
    expect(normal.main_update).toContain("This is a stacked update");
    expect(normal.main_update).toContain(w.stack.before);
    expect(normal.main_update).toContain("#8 Holder title");
    expect(normal.main_update).toContain("main moved on");
    expect(normal.main_update).toContain("A\tother/m.txt");
    expect(normal.main_update).toContain("A\tother/h.txt");
    const mt = normal.main_update!;
    const at_ = [w.stack.before, w.stack.base, w.sha, w.stack.main_sha, "unchanged", "main moved on", "#8 Holder title", "A\tother/h.txt", "Mode: scoped"].map((x) => mt.indexOf(x));
    expect(at_.every((i) => i >= 0)).toBe(true);
    expect([...at_].sort((x, y) => x - y)).toEqual(at_);
    expect(normal.main_update!.split("\n").at(-1)).toBe("Mode: scoped");
    expect(normal.re_review).toContain('"criterion":"AC-1"');
    expect(first.claim.state.securityPass).toBe(true);
    const second = await step(w.deps, first.claim);
    expect(w.adapter.ran).toHaveLength(2);
    expect(second.claim.security_review_record?.head_sha).toBe(w.sha);
    expect(second.claim.security_review_record?.criteria[0]?.criterion).toBe("AC-9");
    expect(w.stackedLogs()).toEqual([false, true].map((security) => ({
      kind: "stacked-update-review", issue: 7, pr: 9, security, mode: "scoped", reason: null,
      approved_head: w.stack.before, head: w.sha, base: w.stack.base, base_pr: 8, main_sha: w.stack.main_sha })));
    expect(w.logs.filter((l) => l.kind === "main-update-review")).toHaveLength(0);
  }, 60_000);

  it("takes the stacked text over a mainUpdate naming the same head, and the old text when the record names another head", async () => {
    const mu = (w: { reviewed?: string }, sha: string) => ({ pr: 9, approved_head: sha, head: sha, base: sha, main_sha: sha, patch_unchanged: true, security: true, ...w });
    const w = await stackedWorld({ review: [res([E("AC-1")])] });
    await w.run(w.claim({ mainUpdate: mu({}, w.sha) }));
    expect(inputOf(w.paths, "7-review-").main_update).toContain("This is a stacked update");
    expect(w.logs.filter((l) => l.kind === "main-update-review")).toHaveLength(0);
    const o = await stackedWorld({ review: [res([E("AC-1")])] });
    await o.run(o.claim({ mainUpdate: mu({}, o.sha), stack: { ...o.stack, head: "f".repeat(40) } }));
    expect(inputOf(o.paths, "7-review-").main_update).toContain("scheduler's own merge of main");
    expect(o.stackedLogs()).toHaveLength(0);
    expect(o.logs.filter((l) => l.kind === "main-update-review")).toHaveLength(1);
  }, 60_000);

  it("gives a conversation turn on a stacked claim no stacked text and logs no stacked line", async () => {
    const w = await stackedWorld({ review: [res([E("AC-1")])] });
    const c = w.claim();
    c.state = { ...c.state, conversation: { asking: "plan", retried: false, next: c.state, actions: [] } };
    await w.run(c).catch(() => undefined);
    expect(w.adapter.ran).toHaveLength(1);
    for (const d of readdirSync(w.paths.runs).filter((x) => x.startsWith("7-review-"))) expect(inputOf(w.paths, d).main_update).toBeUndefined();
    expect(w.stackedLogs()).toHaveLength(0);
  }, 60_000);

  it("names the train nearest first, the unread rest, and a title that could not be read", async () => {
    const w = await stackedWorld({ review: [res([E("AC-1")])] }, { 8: { title: "Holder\ntitle" }, 5: { titleFails: true } });
    const ahead = { ...initialChainState(3), stage: "merge" as const, pr: { number: 8, head_sha: w.stack.base }, mergeHold: { pr: 8, head: w.stack.base, since: new Date().toISOString() }, stack: { ...w.stack, pr: 8, head: w.stack.base, base_pr: 5, base_issue: 4, base: "9".repeat(40) } };
    await writeClaim(w.paths, { ...w.claim(), issue: 3, state: ahead });
    await w.run(w.claim());
    const t = inputOf(w.paths, "7-review-").main_update!;
    expect(t).toContain("#8 Holder title\n#5 (title not read)\nThe pull requests ahead of #5 could not be read.");
    expect(w.stackedLogs()[0]?.mode).toBe("scoped");
  }, 60_000);

  it("names only the holder's pull request when its claim is missing", async () => {
    // Spec 482: with no claim ahead on disk the stack holds only when pull request 8 merged at B.
    const ref = { B: "" };
    const w = await stackedWorld({ review: [res([E("AC-1")])] }, { 8: { title: "Holder title", merged: true, head: () => ref.B } as never });
    ref.B = w.stack.base;
    await unlink(join(w.paths.claims, "3.json"));
    await w.run(w.claim());
    expect(inputOf(w.paths, "7-review-").main_update).toContain("#8 Holder title\nThe pull requests ahead of #8 could not be read.");
  }, 60_000);

  it.each([false, true])("fails a scoped security result that leaves out a recorded criterion (kept=%s)", async (kept) => {
    const w = await stackedWorld({ review: [carried("AC-1"), res([])] });
    const first = await w.run(w.claim());
    if (kept) first.claim.stageRun = { stage: "review", attempt: 1, run_id: "kept-security", start: w.sha, security: true, sensitive: true, result: res([]) };
    const second = await w.run(first.claim);
    expect(second.claim.security_review_record).toBeUndefined();
    expect(second.claim.state.history.join("\n")).toContain("review: re-review leaves out AC-9");
    if (kept) expect(w.adapter.ran).toHaveLength(1);
  }, 60_000);

  it("gives the security pass no record in full mode and logs the reason", async () => {
    const w = await stackedWorld({ review: [res([E("AC-1")]), res([E("AC-9")])] }, undefined, { patch_unchanged: false });
    const first = await w.run(w.claim());
    await step(w.deps, first.claim);
    const sec = inputOf(w.paths, "7-review-");
    expect(sec.main_update!.split("\n").at(-1)).toBe("Mode: full (patch changed)");
    expect(sec).not.toHaveProperty("re_review");
    expect(w.stackedLogs()).toContainEqual(expect.objectContaining({ security: true, mode: "full", reason: "patch changed" }));
  }, 60_000);
});
