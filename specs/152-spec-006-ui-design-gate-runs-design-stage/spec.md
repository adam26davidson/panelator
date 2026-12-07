# 152. Spec 006 says a failed UI-design gate runs the design stage of spec 029, not a park with `needs-design-stage`

Status: written 2026-12-07 from the delivery-system design for issue #336;
specs derived from that design need no maintainer approval (design section 11).
Marks four units of [006-no-human-stops](../006-no-human-stops/spec.md), each
as section 4 records: section 2 (amended: its bullet on spec E's park), AC-4
(amended: its sentence on a UI-design failure after a spec PR merges), AC-20
(superseded: the park at claim time) and section 4 (amended: the chain table's
row "merge, spec track | merged, UI design missing on `origin/main`"). Spec 006
is built, and so is [029-design-stage](../029-design-stage/spec.md), which
changed the behaviour (issue #38 is closed); the code already does what this
spec says applies, so each mark is the plain one. Records what spec 029 AC-1,
AC-7 and AC-8 already shipped; no behaviour changes.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (`needs-design` becomes work for an agent), section 10 ("Small work
skips layers": a tooling spec hangs directly off a top design) and section 11
(row E);
[029-design-stage](../029-design-stage/spec.md) AC-1 (a missing design starts
the design stage, at claim and after a spec PR merges; `needs-design-stage` is
applied by no code path), AC-7 (the gate's failure is a reason, not a label)
and AC-8 (issues parked earlier are relabelled once);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
AC-5 and [ADR 0009](../../docs/decisions/0009-spec-pr-marks-superseded-text.md)
(the spec PR marks the earlier text in place);
[075-spec-006-split-closes-issue](../075-spec-006-split-closes-issue/spec.md)
(the precedent beside this passage; its section 2 left this passage out of
scope as a finding).

## 1. Goal

An agent that reads spec 006 for what happens when a `web-ui` or `widget`
spec lacks its design, at claim time or after a spec-track PR merges, reads
the rule that ships: the design stage of spec 029 runs, and no issue is
parked or labelled `needs-design-stage`.

### What is wrong today

Read on `main` at d83743e:

1. **Section 2** says, in its bullet on spec E: "Until E lands, a `web-ui` or
   `widget` issue without design artifacts is parked (AC-20). No human is
   asked. Spec E re-evaluates every issue labelled `needs-design-stage` and
   removes the label once it can run the design stage; this spec only applies
   it."
2. **AC-4** ends: "Given the UI-design gate fails, then the issue receives
   `needs-design-stage` as in AC-20 and the claim is released; the escalation
   ledger is kept."
3. **AC-20** ("UI issues without designs wait for spec E") says a shortlisted
   UI issue without its design artifacts receives `needs-design-stage` with a
   comment, is not claimed, and that spec E removes the label.
4. **Section 4's chain table** has the row "merge, spec track | merged, UI
   design missing on `origin/main` | delete `spec-<issue>`;
   `needs-design-stage`; released, ledger kept".

Spec 029 is spec E's first part. Its AC-1 replaced the park at both points:
the chain runs the `design` stage on `design-<issue>` with the gate's reason,
and "`needs-design-stage` is applied by no code path any more". Its AC-7 made
the gate's failure a reason instead of a label and removed the "spec E will
provide" text; its AC-8 removes the label, once, from any issue parked
earlier. The code follows spec 029:

- `specMerged` in `tools/scheduler/src/chain/machine.ts`, after the
  spec-present branch: "Spec 029 AC-1: the UI design is missing on main, so
  the design stage runs with the gate's reason, on a fresh revision count",
  then `toDesign(...)` with `designProblem` set to the gate's reason and
  `designRevisions: 0`, after the `delete_branch` action for `spec-<issue>`;
- the `claimed` case of `transition`, on `start`: when `designProblem` is set,
  `toDesign(state)` (or the spec stage in `record` mode first when an answer
  is not yet recorded);
- `selectEligible` in `tools/scheduler/src/shortlist/select.ts`: a UI-design
  failure makes the issue eligible with its reason;
- `tools/scheduler/src/service/loop.ts`: `needs-design-stage` is only ever
  removed (spec 029 AC-8), never added.

None of the four passages of spec 006 carries a mark. Spec 029 section 5
lists no change to spec 006, which was outside its PR's scope.

One recorded test still says the old thing in its name: the case "after a
spec-track merge, a spec-present failure reruns the spec stage within bounds
and a UI failure parks the issue (AC-4)" in
`tools/scheduler/test/chain.test.ts` asserts the design stage runs (`stage:
"design"`, `track: "design"`, no `needs-design-stage` in the actions) while its
title says the issue is parked.

### The fix

- In this spec PR, four marks on spec 006 (spec 039 AC-5), each pointing to
  the criterion here that says what applies (AC-1 to AC-4).
- In the implementation PR, the recorded test's title says what it asserts
  (AC-5). No transition, gate, label, code or assertion changes.

## 2. Out of scope

- The behaviour of spec 029 (the design stage, its track, its review, its
  bounds, the relabelling of AC-8): unchanged. This spec records what shipped.
- Spec 006 section 5's file bullet "`ui-design.ts` returns
  `needs-design-stage`". Section 5 is the list of files spec 006's own build
  changed, a record of that build, not a rule the chain follows; spec 029
  section 5 records the later change to `gates/ui-design.ts`. It is left as it
  is.
- Every other passage of spec 006 (among them its other section 4 rows and
  the marks of spec 075 on AC-4 and section 4, which stay as they are), and
  spec 029's own text.
- Any change under `tools/scheduler/src/`, `agents/`, `schemas/` or
  `.github/`; the sensitive-path list, the security review criteria or
  instructions, and what routes a sensitive diff to the security review.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

"Given" states are the files on the branch, read as text, and the chain as
`tools/scheduler/` implements it; "then" clauses are checked by reading the
files and by `pnpm test` where it says so.

- AC-1. **What applies after a spec PR merges and the UI-design gate fails.**
  Given a spec-track PR has merged, spec-present passes on `origin/main` and
  the UI-design gate fails there, then, as spec 029 AC-1 says: `spec-<issue>`
  is deleted; the chain runs the `design` stage on the design track, on
  `design-<issue>`, with the gate's reason as its design problem, a fresh
  design-revision count and fresh stage counters; the claim is kept (the
  issue is neither released nor labelled `needs-design-stage`); the
  escalation ledger is kept as for any running chain. Spec 006 AC-4's other
  outcomes (both gates pass; spec-present fails, with spec 075 AC-1's split
  case) are unchanged.
- AC-2. **What applies to a UI issue without its design at claim time.**
  Given a bot-authored, validated issue whose `web-ui` or `widget` spec on
  `main` fails the UI-design gate, when shortlisted, then, as spec 029 AC-1
  says, the issue is eligible with the gate's reason, it is claimed, and its
  chain starts at the `design` stage (at the spec stage in `record` mode first
  when an answer is still unrecorded); no `needs-design-stage` label and no
  "spec E will provide" comment is posted. An issue that still carries
  `needs-design-stage` from before spec 029 has the label removed once, with
  one comment, and is left to the shortlist (spec 029 AC-8). This replaces
  spec 006 AC-20 in full.
- AC-3. **What applies to section 2's bullet on spec E.** Given spec 006
  section 2, then producing UI design artifacts stays out of spec 006's scope
  and belongs to spec E, whose first part is spec 029: spec 006 itself parks
  no issue, the design stage of spec 029 runs instead (AC-1, AC-2 here), and
  spec 029 AC-8 has removed the label from issues spec 006's build parked.
  Every other bullet of section 2 is unchanged.
- AC-4. **What applies to the chain table.** Given spec 006 section 4's
  table, then the row "merge, spec track | merged, UI design missing on
  `origin/main`" reads: "delete `spec-<issue>`; `design` stage on
  `design-<issue>` with the gate's reason, fresh design-revision count and
  stage counters; claim kept (spec 029 AC-1)". Every other row is unchanged.
- AC-5. **The recorded test's title says what it asserts.** Given
  `tools/scheduler/test/chain.test.ts` after the implementation PR, then the
  case whose title is today "after a spec-track merge, a spec-present failure
  reruns the spec stage within bounds and a UI failure parks the issue
  (AC-4)" is titled "after a spec-track merge, a spec-present failure reruns
  the spec stage within bounds and a UI failure starts the design stage
  (AC-4, spec 029 AC-1)". The diff of that file changes that one string
  only; no assertion, case or other test changes.
- AC-6. **No maintainer decision and no enforcement changes.** Given this
  spec's PR and its implementation PR, then neither changes text marked
  `(maintainer answer, question #<id>)`, the sensitive-path list, the
  security criteria or instructions, or what routes a sensitive diff to the
  security review. The marks change only what spec 006 says about cases spec
  029, a merged and built spec, already changed.
- AC-7. **The test suite still passes.** Given each PR, when `pnpm test`
  runs from the repository root, then it passes: the spec-present gate and
  the design-tree check accept spec 006, spec 029 and this spec, and the
  recorded chain tests pass with their assertions unchanged.

## 4. Marks on spec 006

Each is prepended to the unit named, as spec 039 AC-5 says; the earlier text
follows unchanged. Where a unit already carries a mark of spec 075, the new
mark is placed after it, so spec 075's marks stay where its AC-1 and AC-2
put them.

- **Section 2**, a block quote (a line beginning `> `) as the first thing
  under the heading `## 2. Out of scope`:
  `Amended by [152-spec-006-ui-design-gate-runs-design-stage](../152-spec-006-ui-design-gate-runs-design-stage/spec.md) AC-3:`
  followed by one clause saying that spec E's first part, spec 029, runs the
  design stage instead of the park, so spec 006 parks no issue and spec 029
  AC-8 removed the label, and a period.
- **AC-4**, after spec 075's mark and before the bold title
  `**A merged spec PR is checked again, then the work goes on.**`:
  `Amended by [152-spec-006-ui-design-gate-runs-design-stage](../152-spec-006-ui-design-gate-runs-design-stage/spec.md) AC-1:`
  followed by one clause saying that a UI-design failure after the merge runs
  the design stage of spec 029 AC-1 with the claim kept, instead of
  `needs-design-stage` and a release, and a period.
- **AC-20**, after `AC-20.` and before the bold title
  `**UI issues without designs wait for spec E.**`:
  `Superseded by [152-spec-006-ui-design-gate-runs-design-stage](../152-spec-006-ui-design-gate-runs-design-stage/spec.md) AC-2:`.
- **Section 4**, a block quote under the heading `## 4. Chain changes`,
  after spec 075's block quote and separated from it by a blank line:
  `Amended by [152-spec-006-ui-design-gate-runs-design-stage](../152-spec-006-ui-design-gate-runs-design-stage/spec.md) AC-4:`
  followed by one clause giving the row "merge, spec track | merged, UI
  design missing on `origin/main`" as AC-4 here states it, and a period.

## 5. Interfaces and files

No schema, prompt or behaviour change. No ADR: the change records shipped
behaviour and decides nothing.

The spec PR changes:

- `specs/152-spec-006-ui-design-gate-runs-design-stage/spec.md` (this file);
- `specs/006-no-human-stops/spec.md`: the four marks of section 4, nothing
  else;
- `docs/delivery-system-design.md`: this spec listed under `## Children`.

The implementation PR changes exactly one file:

- `tools/scheduler/test/chain.test.ts`: the one test title of AC-5.

Sensitive paths: `specs/006-no-human-stops/spec.md` (the spec PR) and
`tools/scheduler/` (the implementation PR) are on
`agents/sensitive-paths.txt`, so the security review runs on both PRs as spec
006 AC-9 says, and both paths are listed here so the scope gate accepts the
diffs. Neither change touches what makes a path sensitive, the security
criteria, or the review routing.

## 6. Verification

- `pnpm test` from the repository root passes on each PR (AC-7).
- `git diff main -- specs/006-no-human-stops/spec.md` on the spec PR shows
  only the four marks of section 4: two added block quotes (one under
  `## 2. Out of scope`, one under `## 4. Chain changes` after spec 075's), the
  AC-4 line gaining a mark between spec 075's mark and `**A merged spec PR`,
  and the AC-20 line gaining a mark between `AC-20.` and `**UI issues`
  (AC-1 to AC-4).
- `grep -c "152-spec-006-ui-design-gate-runs-design-stage" specs/006-no-human-stops/spec.md`
  prints `4`.
- `git diff main -- tools/scheduler/test/chain.test.ts` on the implementation
  PR changes one line, the title of AC-5 (AC-5); `grep -n "UI failure parks"
  tools/scheduler/test/chain.test.ts` finds nothing.

## 7. Open decisions

None.
