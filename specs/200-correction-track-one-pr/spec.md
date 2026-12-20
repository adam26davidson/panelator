# 200. A correction to a landed spec's text or tests lands as one reviewed PR

Status: written 2026-12-09 from the delivery-system design for issue #420
(plan #419); specs derived from that design need no maintainer approval
(design section 11). The decision is
[ADR 0025](../../docs/decisions/0025-correction-track-lands-as-one-pr.md), an
agent's call: the spec-first order is a rule of agents' specs (spec 006 AC-19,
spec 008 AC-18), not a protected maintainer decision, as the ADR's context
shows. Marks, all on built specs: [spec 001](../001-scheduler-core/spec.md)
section 6 (the plan result), [spec 006](../006-no-human-stops/spec.md) AC-19
(the spec stage's routing), AC-21 (the spec stage's contract) and section 4
(the chain's transitions), [spec 008](../008-agent-registry/spec.md) AC-16
(the filer's decisions) and AC-18 (the filed issue's body).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [ADR 0025](../../docs/decisions/0025-correction-track-lands-as-one-pr.md);
[delivery-system design](../../docs/delivery-system-design.md) section 4 (the
chain with no human stops), section 6.2 (level 2: a reviewed PR) and section
10 (specs into plans, plans into PRs; "Small work skips layers");
[ADR 0009](../../docs/decisions/0009-spec-pr-marks-superseded-text.md) (marks
are for supersession by a new spec);
[spec 006](../006-no-human-stops/spec.md) AC-19 and AC-21;
[spec 008](../008-agent-registry/spec.md) AC-16 and AC-18;
[spec 039](../039-spec-pr-marks-superseded-text/spec.md) section 2 (an
implementation PR may edit a spec; stale text that is not an amended criterion
is not a mark); [spec 071](../071-spec-pr-moves-its-spec/spec.md) AC-4 (the
scheduler rewrites an issue's body lines); specs
[157](../157-four-specs-schemas-not-a-sensitive-path/spec.md) and
[174](../174-spec-095-text-follows-what-landed/spec.md) (landed text corrected
in place by an implementation PR).

## 1. Goal

A follow-up whose whole fix is a correction to a spec that has already landed
(a wrong path, a stale sentence, a missing mark, a test that does not pin what
a criterion asks, code that falls short of a criterion as written) lands as
one reviewed PR: plan, implement (the spec's text and the code or tests
together), verify, review, security review where the diff is sensitive,
merge. It no longer needs a new spec, a spec PR and a second merge. An issue
that brings new behaviour keeps the spec-first track exactly as today.

The issue's measures, for reflection to read: merges per issue for follow-up
issues fall from 2 to 1; their claimed-to-done chain time falls from about 75
to about 40 minutes; issues filed minus issues merged per week moves toward
zero; issue-to-merge days fall; post-merge defects and rework per merge do not
rise on the new track.

### What happens today (spec agent's reading, 2026-12-09)

`filer/apply.ts` strips every `Spec:` line from a filed issue's body (spec 008
AC-18). The shortlist's spec-present gate then fails with "issue body has no
`Spec:` line" and the chain starts at the spec stage (spec 006 AC-19), which
writes a new spec, opens a spec PR that verify and the spec review run on, and
merges it; only then does plan run on the issue track. Specs 174, 177, 188,
193, 194 and 198 are such specs: each says its implementation PR corrects a
landed spec's text or a test of a criterion that already exists. An
implementation PR may already edit another spec's `spec.md` when its plan lists
the file (the scope gate, `gates/scope.ts`, checks the plan's files, and a
sensitive file against the spec on `main`), so nothing but the routing and the
review rule is missing.

## 2. Out of scope

- New metrics. The merge record carries the track (AC-9) so reflection can
  split the existing ones; which metric to watch is reflection's (design
  section 7).
- The review criteria files under `agents/profiles/*/review-criteria.md`, the
  security review's profile and instructions, the scope gate, the
  sensitive-path list, the verify stage, CI and every bound. The track adds a
  rule to the review stage's prompt (AC-8); it changes no criterion.
- Issues filed by the reflection agents (spec 028) and the filer's `rewrite`
  and `escalate` outcomes: they keep the spec-first track. A spec stage run on
  such an issue may still choose the correction track (AC-3).
- A correction to a spec not yet built (its building issue open): its own
  build carries text changes, as criterion 5 of the spec review criteria
  already describes.
- Batching several follow-ups into one PR.
- A review verdict that moves an issue between tracks. A review that finds new
  behaviour requests changes (AC-8); the fix loop, rescue and re-plan (where
  plan can answer `spec_first`) handle the rest with their existing bounds.

## 3. Acceptance criteria

- AC-1. **The track line.** `trackFromIssueBody(body)` in
  `tools/scheduler/src/spec/link.ts` returns `"correction"` when the body has
  a line matching `^Track:\s*correction\s*$` (multiline) and a `Spec:` line
  that `specPathFromIssueBody` accepts, and `"spec-first"` otherwise (no
  `Track:` line, another value, or no valid `Spec:` line). Given an issue body
  `"x\n\nSpec: specs/095-a/spec.md\nTrack: correction"`, then it returns
  `"correction"`; given the same body without its `Spec:` line, or with
  `Track: Correction ok`, then `"spec-first"`. `withoutCorrectionTrack(body)`
  returns the body with its `Spec:` line and its `Track:` line removed and
  every other byte kept. The shortlist and its gates are unchanged: a
  correction-track issue's `Spec:` line names a spec on `main`, so
  spec-present passes and its chain starts at plan, as for any issue with a
  spec.

- AC-2. **What counts as a correction.** The rule the filer (AC-4), the spec
  stage (AC-3), the plan stage (AC-5) and the review (AC-8) apply, written in
  each of their prompts in these terms: an issue is a correction of a landed
  spec when every change its fix needs is one of these, and nothing else:
  1. an edit to that spec's text that makes it say correctly what it already
     asks or what `main` already does (a path, a file, a function name, a
     signature, a number, a test's title, a sentence that misdescribes
     behaviour on `main` that no criterion asks otherwise);
  2. a mark that the spec's own PR should have written on another spec's
     `spec.md`, pointing at that spec, in the forms of spec 039;
  3. a test, fixture or helper change that makes a test check what one of the
     spec's acceptance criteria already asks;
  4. a code change that makes `main` do what one of the spec's acceptance
     criteria already asks.

  It is not a correction when the fix adds, removes or changes what any
  acceptance criterion asks; adds behaviour that no landed spec's criteria
  describe; edits text marked `(maintainer answer, question #<id>)`; touches a
  top design or `docs/charter.md`; or needs a sensitive path (per
  `agents/sensitive-paths.txt`) that the corrected spec's interfaces and files
  section on `main` does not name, since the scope gate reads that section
  from `main`. The corrected spec must be built (its building issue closed).

- AC-3. **The spec stage may put an issue on the correction track.** In
  `write` mode, on an issue whose body has no `Spec:` line, the spec stage may
  return `{ "verdict": "correction", "spec_path": "specs/NNN-slug/spec.md",
  "findings": [] }` naming the landed spec the issue corrects (AC-2), with no
  `pr_number` and no `head_sha`; `schemas/scheduler/spec-result.json` admits
  this shape. The scheduler checks, in order, and a failing check is a failed
  run whose reason starts `result: `, counted as any failed spec run is:
  1. the mode is `write` and the issue body has no `Spec:` line
     (`result: correction outside write mode on an issue without a Spec: line`);
  2. the chain's `correctionRefused` is false (AC-6)
     (`result: correction refused by the plan stage`);
  3. `spec_path` matches the spec path pattern and the file exists on
     `origin/main` (`result: no spec at <path> on main`);
  4. spec-present (`gates/spec-present.ts`) passes for an issue body naming
     `spec_path` against `origin/main` (`result: <the gate's reason>`);
  5. no open PR has head `spec-<issue>` (`result: correction with an open spec PR`).

  When every check passes, the scheduler sets the issue body to the body
  followed by `\n\nSpec: <spec_path>\nTrack: correction`, sets the claim's
  reserved spec and ADR numbers to null, deletes `spec-<issue>` on origin if it
  exists, writes a service log line `{ "kind": "track", "issue": <n>, "track":
  "correction", "by": "spec" }`, and runs plan on the issue track (branch
  `issue-<issue>`), with the spec text read from `main`, as after a merged
  spec PR. The spec stage's prompt (`agents/stages/spec.md`) states the
  verdict, the rule of AC-2, and that a new spec is written whenever the rule
  does not hold or it is unsure.

- AC-4. Amended by [357-filer-removes-track-lines-from-reason](../357-filer-removes-track-lines-from-reason/spec.md) AC-1: the `Spec:` and `Track:` lines are removed from the decision's reason as from its body, so the filed issue carries only the filer's own two lines. **The filer may file a correction.** The issue object of a `file`
  decision may carry `corrects`, a spec path
  (`schemas/scheduler/filer-result.json`). `filer/apply.ts` removes every
  `Spec:` line and every `Track:` line from the decision's body, as it removes
  `Spec:` lines today. Given `corrects` names a spec that exists on `main` and
  passes spec-present there, then the created issue's body ends with
  `Spec: <corrects>` and `Track: correction` on two lines before the hidden
  marker of spec 008 AC-18, and a service log line `{ "kind": "track",
  "issue": <n>, "track": "correction", "by": "filer" }` is written. Given it
  names a path that is missing on `main` or fails spec-present, then the issue
  is filed without either line and its triage line says `corrects ignored:
  <reason>`. A `merge_into` decision applied as `file` (spec 008 AC-18) is
  handled the same way. The filer's prompt
  (`agents/standing/findings-filer.md`) states the field, the rule of AC-2,
  and that a "Spec NNN follow-ups" issue carries `corrects` only when every
  item it lists is a correction of spec NNN.

- AC-5. **The plan stage confirms or refuses the track.** On an issue whose
  track is `correction` (AC-1), the plan prompt (`agents/stages/plan.md`)
  tells the plan stage to check the issue against AC-2 and either plan it,
  with tasks whose files may include the corrected spec's `spec.md` and the
  `spec.md` that takes a mark of AC-2 item 2, or return `{ "verdict":
  "spec_first", "reason": "...", "findings": [] }` when the fix is not a
  correction. `schemas/scheduler/plan-result.json` and `PlanResult` admit the
  verdict, with `reason` required and `domain` and `tasks` not required for
  it. A `spec_gap` on the correction track is handled as today (spec 006
  AC-19): the spec stage answers it in a spec PR that edits the corrected
  spec, and plan runs again on the same track.

- AC-6. **A refused correction goes to the spec stage once.** Given a plan
  result `spec_first` on an issue whose track is `correction`, then the plan
  run is settled without counting as a failure; the scheduler sets the issue
  body to `withoutCorrectionTrack(body)`, sets the chain state's
  `correctionRefused` to true, writes a service log line `{ "kind": "track",
  "issue": <n>, "track": "spec-first", "by": "plan", "reason": "..." }`, and
  enters the spec stage in `write` mode with the problem `the plan stage moved
  this issue to the spec-first track: <reason>`. The spec stage then writes a
  new spec at its reserved number as for any issue without a `Spec:` line
  (spec 006 AC-21, spec 065). Given `spec_first` on an issue whose track is
  `spec-first`, then the plan run fails with `result: spec_first on an issue
  not on the correction track`. `correctionRefused` is part of the chain state
  the claim persists (`schemas/scheduler/claim.json`), false in a fresh
  chain.

- AC-7. **Implement edits the spec and the code in one PR.** On an issue whose
  track is `correction`, the implement prompt (`agents/stages/implement.md`)
  and the fix prompt (`agents/stages/fix.md`) say: the corrected spec's text is
  edited in place in the same PR as the code and tests, with no
  `Superseded by` or `Amended by` mark of its own (a correction supersedes
  nothing; the PR and git history keep the earlier text, as specs 157 and 174
  did); the spec keeps every section spec-present requires; text marked
  `(maintainer answer, question #<id>)` is left as it is; and the PR body has a
  line `Track: correction`. The PR is opened, verified and merged as any
  implementation PR, and the scope gate is unchanged.

- AC-8. **Review rejects behaviour no spec describes.**
  `agents/stages/review.md` gains a paragraph headed `**The correction
  track.**`, applying when the issue body has the line `Track: correction`:
  the review judges the PR with its unchanged criteria and, beside them,
  returns `changes_requested` with a finding citing `rule:agents/stages/review.md`
  for each change that is not a correction under AC-2: a code change that makes
  the code do something no acceptance criterion of a landed spec asks for or
  describes; an edit to a spec's text that adds or removes an acceptance
  criterion or changes what one asks, rather than how its text says it; an
  edit to the text of a spec other than the one the `Spec:` line names that is
  not a mark of AC-2 item 2. The paragraph names the spec the review is given
  as the text on `main` and the PR's diff as where the corrected text is. The
  security review runs whenever the diff touches a sensitive path, as today.

- AC-9. **A merge records its track.** `MergeRecord`
  (`tools/scheduler/src/state/merges.ts`) gains an optional `track:
  "correction"`. Given the merge of an implementation PR of an issue whose
  track is `correction`, then its `merges.jsonl` line and its `merge` event
  carry `track: "correction"`; every other merge record is written as today,
  without the field. `recentMerges` and every other reader of `merges.jsonl`
  read a line with the field as one without it.

- AC-10. **The design says so.** The implementation PR adds to
  `docs/delivery-system-design.md` section 4, after the paragraph that points
  to ADR 0015, one paragraph headed `**Two tracks.**` saying: an issue whose
  whole fix is a correction to a landed spec's text or to the tests and code it
  already covers takes the correction track (plan, implement, verify, review,
  security review where sensitive, merge: one PR), chosen by the findings filer
  or the spec stage and confirmed or refused by the plan stage; review rejects
  a change on it that adds behaviour no spec describes; every other issue
  keeps the spec-first track; ending in `*(author's call: ADR 0025, spec
  200)*`. No other statement of the design changes. `docs/process-spec.md`
  section 3 gains one sentence after its stage table: a correction to a landed
  spec skips the spec row and is made by the implementation PR (delivery-system
  design section 4). `specs/README.md` gains one paragraph: a correction-track
  implementation PR edits the corrected spec's text in place, without a mark,
  and every other change to what a landed spec asks is a new spec that marks
  it (ADR 0009, ADR 0025).

- AC-11. **Recorded chain tests.** Recorded end-to-end chain tests under
  `tools/scheduler/test/` show, with the fake harness:
  1. a filed issue with `corrects` (AC-4) is claimed, runs plan, implement,
     verify, review and merge, with exactly one PR (from `issue-<n>`), no
     `spec-<n>` branch and one `merges.jsonl` line carrying `track:
     "correction"`;
  2. an issue without a `Spec:` line whose spec stage returns `correction`
     gets the two lines appended, opens no spec PR, runs plan next, and ends
     with one merge;
  3. a correction-track issue whose plan returns `spec_first` loses both lines,
     runs the spec stage in `write` mode with the AC-6 problem, and a second
     `correction` verdict from that spec stage is a failed run with
     `result: correction refused by the plan stage`;
  4. a sensitive correction-track PR (one touching `tools/scheduler/`) gets
     the security review as any sensitive PR does.

  Unit tests cover `trackFromIssueBody` and `withoutCorrectionTrack` (AC-1),
  each failing check of AC-3 with its reason, the filer's `corrects` handling
  both ways (AC-4), and the merge record field (AC-9).

## 4. Interfaces and files

Changed:

- `tools/scheduler/src/spec/link.ts`: `trackFromIssueBody`,
  `withoutCorrectionTrack` (AC-1).
- `tools/scheduler/src/types.ts`: `PlanResult` gains verdict `spec_first`
  and `reason` (AC-5); the spec result type gains verdict `correction` (AC-3),
  wherever it is declared.
- `tools/scheduler/src/chain/machine.ts`: the `correction` spec result and the
  `spec_first` plan result (AC-3, AC-6).
- `tools/scheduler/src/chain/driver.ts`: the AC-3 checks and the issue body
  writes of AC-3 and AC-6; the merge record's track (AC-9).
- `tools/scheduler/src/chain/types.ts`: `correctionRefused` in the chain state
  (AC-6).
- `tools/scheduler/src/gates/ready.ts`, if `readyGate` must tell `spec_first`
  from `spec_gap` (AC-5).
- `tools/scheduler/src/filer/apply.ts`: `corrects`, and `Track:` lines removed
  from a decision's body (AC-4).
- `tools/scheduler/src/state/merges.ts`: the merge record's `track` field (AC-9).
- `tools/scheduler/src/`: any other file under it that the changes above need,
  such as a stage-input or result-validation helper.
- `schemas/scheduler/spec-result.json`, `schemas/scheduler/plan-result.json`,
  `schemas/scheduler/filer-result.json`, `schemas/scheduler/claim.json`, and
  `schemas/scheduler/event.json` if the merge event's payload is listed there.
- `agents/stages/spec.md` (AC-3), `agents/stages/plan.md` (AC-5),
  `agents/stages/implement.md` and `agents/stages/fix.md` (AC-7),
  `agents/stages/review.md` (AC-8), `agents/standing/findings-filer.md`
  (AC-4).
- `docs/delivery-system-design.md` section 4 (AC-10).
- `docs/process-spec.md` section 3 and `specs/README.md` (AC-10).
- Tests, fixtures and helpers under `tools/scheduler/test/` (AC-11), among
  them the recorded chain tests' fixtures under `tools/scheduler/test/fixtures/`.

Sensitive paths (per the sensitive-path list) the implementation changes
or adds: `tools/scheduler/src/`, `tools/scheduler/test/`,
`agents/stages/spec.md`, `agents/stages/plan.md`,
`agents/stages/implement.md`, `agents/stages/fix.md`,
`agents/stages/review.md`, `agents/standing/findings-filer.md`,
`docs/delivery-system-design.md`.

Not changed, and named here without backticks so the scope gate does not
read them as listed: every profile's review criteria file, the security
profile's directory, the sensitive-path list, the two scope gates (scope.ts
and spec-scope.ts under the scheduler's gates directory), the charter, and
every protected statement of the designs.

## 5. Verification

- `pnpm test` from the repository root passes, including the AC-11 tests and
  the existing recorded chain tests (`e2e-*.test.ts`) unchanged, which show
  the spec-first track is untouched.
- The AC-11 item 1 and item 2 tests fail on the code before this spec, which
  the implement stage shows by running them before its change to the chain.
- `grep -n "Track: correction" agents/stages/spec.md agents/stages/plan.md
  agents/stages/implement.md agents/stages/fix.md agents/stages/review.md
  agents/standing/findings-filer.md` lists each file at least once.
- `git diff origin/main -- 'agents/profiles/*/review-criteria.md'
  agents/profiles/security/ agents/sensitive-paths.txt
  tools/scheduler/src/gates/scope.ts` is empty.
- After deployment (an observation for reflection, not a test): merges in
  `merges.jsonl` with `track: "correction"` appear for follow-up issues, one
  per issue.

## 6. Open decisions

None.
