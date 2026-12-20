# 340. The specs that name the old end-to-end test file name the split files

Status: written 2026-12-20 from the delivery-system design for issue #789;
specs derived from that design need no maintainer approval (design section 11).
It marks no text: its implementation PR corrects file names in 23 landed specs
and two plan files directly, as section 3 gives them, the convention of specs
047, 087 and 177 for a wrong pointer with nothing to preserve.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 6.2 (a reviewed PR for every change to repository
content); [177-spec-028-names-event-kinds-test](../177-spec-028-names-event-kinds-test/spec.md)
section 2 (which left these mentions to a separate piece of work);
[047-spec-017-cites-stages-section](../047-spec-017-cites-stages-section/spec.md)
and [087-spec-041-schemas-not-a-sensitive-path](../087-spec-041-schemas-not-a-sensitive-path/spec.md)
(the convention: the implementation PR edits the landed text);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
section 2 (an implementation PR may edit a spec its own spec lists).

## 1. Goal

An agent that follows a landed spec or plan to the end-to-end test it names
finds a file that exists and holds that test.

### What is wrong today

PR #474 (issue #360) split `tools/scheduler/test/e2e.test.ts` along its
describe blocks into `e2e-1.test.ts` to `e2e-10.test.ts` and
`e2e-event-kinds.test.ts`, and removed it. Other changes added
`e2e-11.test.ts`, `e2e-aws.test.ts`, `e2e-correction.test.ts`,
`e2e-firmware.test.ts` and `e2e-sweep.test.ts` beside them. The 23 specs and two plans of
section 4 still name the removed file.

### The fix

Each mention in those 25 files names the split file that now holds the test it
speaks of. Where a mention speaks of every recorded chain, it names the files
together as `tools/scheduler/test/e2e-*.test.ts`, the form the header comment
of `tools/scheduler/test/helpers/e2e-chain.ts` uses, which stays true when a
file is added *(agent's call)*. No criterion asks anything new: only where its
test lives is corrected.

## 2. Out of scope

- Any test or code change, and any move of a test between files.
- A mark under spec 039 on the corrected specs. The earlier text is a file
  name that is no longer right, with nothing to preserve.
- Specs 177 and 201, which name the old file as a record of what was true
  then (177 to say it is gone, 201 as the file an earlier PR conflicted on).
- Specs the issue does not name that write only the bare name `e2e.test.ts`
  (for example 007, 029 and 060), and the mentions of `loop.test.ts` and
  `driver.test.ts`, which the same PR split, on the corrected lines and
  elsewhere. This spec's stage records both as findings.
- What else the two plans say of the time they were carried out, such as
  "Expected: 1 passed" in plan 3 of spec 001: a plan is a record of its build.
- The rest of spec 057's reading of 2026-11-14. Its line numbers are those of
  the old file at commit 2be2212, so lines 41 and 56 name the split file and
  keep the old name beside the commit.
- `docs/charter.md`, and `docs/delivery-system-design.md` beyond its
  `## Children` section: not touched.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch, read as text.

- AC-1. **Each mention names the file that holds its test.** Given the 25
  files of section 4, when an agent reads the lines listed under "The
  replacements" below, then each carries the new text given there. Line
  numbers are those of `main` at 0e44d180; a line that has moved since is
  found by its text. If a test has moved to another file by the time of the
  implementation, the mention names the file that then holds it, and the pull
  request's description says so.
- AC-2. **No pointer to the removed file is left in them.** Given the same 25
  files, then none contains `test/e2e.test.ts`, and the bare name
  `e2e.test.ts`, not preceded by a hyphen, occurs only on the two lines of
  spec 057 that give it beside commit 2be2212.
- AC-3. **Every file named exists.** Given each split or reflection file name
  the replacements put in place of the old one, then `tools/scheduler/test/`
  holds that file, and it contains the test or block the mention speaks of;
  the form with `*` matches the end-to-end files there.
- AC-4. **Nothing else changes.** Given the implementation PR's diff, then it
  changes only the 25 files of section 4, in them only the listed lines, and
  on each line only the listed text; no line is reflowed, no mark is added,
  and no text marked `(maintainer answer, question #<id>)` changes.
- AC-5. **The documentation checks pass.** Given the change, when
  `pnpm test:docs` runs from the repository root, then it passes.

### The replacements

Name only: on these lines `e2e.test.ts` becomes the new name, and the
directory written before it, if any, stays.

| File | Lines | New name | What it holds |
|---|---|---|---|
| `specs/011-asking-stage-keeps-its-work/spec.md` | 300 | `e2e-4.test.ts` | the chains of spec 011 AC-10 |
| `specs/013-quota-planning/spec.md` | 256 | `e2e-8.test.ts` | the standing-agent tests of spec 013 AC-7 and AC-10 |
| `specs/020-failure-finding-does-not-wake-its-agent/spec.md` | 88, 183 | `e2e-8.test.ts` | the standing runs, with the spec 020 tests |
| `specs/025-filer-results-and-wakes/spec.md` | 235 | `e2e-8.test.ts` | the spec 020 test that cites spec 025 AC-14 |
| `specs/040-held-work-per-branch/spec.md` | 261 | `e2e-4.test.ts` | the two chains of spec 040 AC-8 |
| `specs/048-bin-drops-dead-finding-queued-listener/spec.md` | 100, 129, 140, 149, 170, 201, 204 | `e2e-8.test.ts` | the standing runs, with the reworded spec 020 test |
| `specs/050-infra-alarm-kind-and-aws-cap-zero/spec.md` | 112, 218, 257 | `e2e-8.test.ts` | the standing runs, with the spec 045 AC-5 test |
| `specs/053-incomplete-implement-run-keeps-its-work/spec.md` | 212 | `e2e-6.test.ts` | the chains of spec 053 AC-5 |
| `specs/057-design-stage-e2e-run-carries-held-work/spec.md` | 99, 184, 214, 216 | `e2e-9.test.ts` | the design-stage block (spec 029) |
| `specs/062-capability-answer-settles-nothing/spec.md` | 253 | `e2e-2.test.ts` | the spec 062 AC-3 chain |
| `specs/085-spec-rescue-keeps-issue-hold/spec.md` | 191 | `e2e-4.test.ts` | the two chains of spec 085 AC-5 |
| `specs/088-scheduler-bin-exit-78-test/spec.md` | 43 | `e2e-8.test.ts` | the standing-agents block that spawns `action undo` |
| `specs/092-chain-stage-waits-out-network-outage/spec.md` | 243 | `e2e-7.test.ts` | the spec 092 chains (AC-5, AC-6) |
| `specs/093-scheduler-failure-findings-name-their-cause/spec.md` | 206 | `e2e-8.test.ts` | `FAILED_TWICE` and the spec 045 AC-6 test |
| `specs/094-default-emit-event-reaches-subscribers/spec.md` | 87; 105 | `e2e-8.test.ts`; `e2e-3.test.ts` | line 87 the spec 020 two-parameter test, line 105 the abandonment chain |
| `specs/102-scheduler-alerts-reach-telegram/spec.md` | 302 | `e2e-8.test.ts` | the spec 102 AC-7 test |
| `specs/001-scheduler-core/plans/3-service.md` | 49, 1956, 1962, 2072, 2081 | `e2e-1.test.ts` | the plan's one recorded chain, "claims, plans, implements, ..." |
| `specs/006-no-human-stops/plans/plan.md` | 352 | `e2e-1.test.ts` | the chain that builds its repository with `withTopDesign` |

With other words: on these lines the text on the left becomes the text on the
right, because the mention covers several files or a word beside the name has
to agree with it.

- `specs/026-event-store/spec.md`
  - line 316: ``in `tools/scheduler/test/e2e.test.ts`,`` becomes
    ``in the `tools/scheduler/test/e2e-*.test.ts` files,``
- `specs/028-reflection-agents/spec.md`
  - line 383: `` `tools/scheduler/test/e2e.test.ts`, `` becomes
    `` `tools/scheduler/test/e2e-10.test.ts`, `tools/scheduler/test/reflection-e2e.test.ts` and `tools/scheduler/test/reflection-recovery-e2e.test.ts`, ``
- `specs/039-spec-pr-marks-superseded-text/spec.md`
  - line 196: ``of `tools/scheduler/test/e2e.test.ts` without`` becomes
    ``of the `tools/scheduler/test/e2e-*.test.ts` files without``
- `specs/050-infra-alarm-kind-and-aws-cap-zero/spec.md`
  - line 230: `` `test/loop.test.ts` and `test/e2e.test.ts`. `` becomes
    `` `test/loop.test.ts`, `test/e2e-5.test.ts` and `test/e2e-8.test.ts`. ``
- `specs/051-console/spec.md`
  - line 117: `` `tools/scheduler/test/e2e.test.ts` pass `` becomes
    ``the `tools/scheduler/test/e2e-*.test.ts` files pass``
  - line 412: ``in `e2e.test.ts`,`` becomes
    ``in the `e2e-*.test.ts` files,``
- `specs/052-spec-pr-lists-its-new-sub-design/spec.md`
  - line 182: `` of `tools/scheduler/test/e2e.test.ts` `` becomes
    ``of the `tools/scheduler/test/e2e-*.test.ts` files``
- `specs/057-design-stage-e2e-run-carries-held-work/spec.md`
  - line 41: `` `tools/scheduler/test/e2e.test.ts`, `` becomes
    `` `tools/scheduler/test/e2e-9.test.ts` (at 2be2212 still `e2e.test.ts`), ``
  - line 56: ``(e2e.test.ts lines`` becomes
    ``(now in `tools/scheduler/test/e2e-4.test.ts`; at 2be2212 e2e.test.ts lines``
- `specs/080-review-reads-pr-description/spec.md`
  - line 138: ``of `tools/scheduler/test/e2e.test.ts` (whose`` becomes
    ``of the `tools/scheduler/test/e2e-*.test.ts` files (whose``
- `specs/081-loop-tests-fail-on-unexpected-tick-errors/spec.md`
  - line 63: `` `test/e2e.test.ts` and its `` becomes
    ``the `test/e2e-*.test.ts` files and their``
- `specs/094-default-emit-event-reaches-subscribers/spec.md`
  - line 47: ``(`test/e2e.test.ts`, the spec 045 AC-5 and spec 059 AC-6 tests;`` becomes
    ``(`test/e2e-8.test.ts`, the spec 045 AC-5 test, and `test/e2e-3.test.ts`, the spec 059 AC-6 test;``
  - line 172: `` `tools/scheduler/test/e2e.test.ts` and `` becomes
    `` `tools/scheduler/test/e2e-2.test.ts`, `tools/scheduler/test/e2e-3.test.ts`, `tools/scheduler/test/e2e-8.test.ts` and ``
  - line 181: ``edits two files:`` becomes
    ``edits these files:``
  - line 183: `` `tools/scheduler/test/e2e.test.ts`: `` becomes
    `` `tools/scheduler/test/e2e-2.test.ts`, `tools/scheduler/test/e2e-3.test.ts` and `tools/scheduler/test/e2e-8.test.ts`: ``
  - line 216: ``tools/scheduler/test/e2e.test.ts` matches`` becomes
    ``tools/scheduler/test/e2e-2.test.ts tools/scheduler/test/e2e-3.test.ts tools/scheduler/test/e2e-8.test.ts` matches``
- `specs/006-no-human-stops/plans/plan.md`
  - line 811: `` `tools/scheduler/test/e2e.test.ts` `` becomes
    `` `tools/scheduler/test/e2e-2.test.ts`, `tools/scheduler/test/e2e-3.test.ts` ``
  - line 812: ``if `e2e.test.ts` becomes`` becomes
    ``if `e2e-2.test.ts` and `e2e-3.test.ts` become``
  - line 815: `` `e2e.test.ts` `` becomes
    `` `e2e-1.test.ts` ``
  - line 833: `` tools/scheduler/test/e2e.test.ts` `` becomes
    `` tools/scheduler/test/e2e-2.test.ts tools/scheduler/test/e2e-3.test.ts` ``

Why these files, where the line alone does not say:

- Spec 028's recorded runs of section 6 are in the two `reflection` files, and
  its plan and metrics snapshot run is in `e2e-10.test.ts`.
- Spec 050 line 230 speaks of the spec 015 tests (`e2e-5.test.ts`, "the chain
  keeps its work (spec 015 AC-12)") and the spec 045 tests (`e2e-8.test.ts`).
- Spec 094's four tests are the abandonment (AC-1) and the full temp volume
  (AC-3) in `e2e-3.test.ts`, the standing outage alarm (AC-2) in
  `e2e-8.test.ts`, and the answered question (AC-4) in `e2e-2.test.ts`. Its
  line 181 counted two files, hence its new wording.
- Plan 006's ten chains are seven in `e2e-2.test.ts` and three in
  `e2e-3.test.ts` (the abandonment, the security finding and the charter). The
  harness names it lists on line 815 are all used in `e2e-1.test.ts`.

## 4. Interfaces and files

No code, schema, test or prompt changes. The implementation PR edits these
files, on the lines section 3 lists:

- `specs/001-scheduler-core/plans/3-service.md`
- `specs/006-no-human-stops/plans/plan.md`
- `specs/011-asking-stage-keeps-its-work/spec.md`
- `specs/013-quota-planning/spec.md`
- `specs/020-failure-finding-does-not-wake-its-agent/spec.md`
- `specs/025-filer-results-and-wakes/spec.md`
- `specs/026-event-store/spec.md`
- `specs/028-reflection-agents/spec.md`
- `specs/039-spec-pr-marks-superseded-text/spec.md`
- `specs/040-held-work-per-branch/spec.md`
- `specs/048-bin-drops-dead-finding-queued-listener/spec.md`
- `specs/050-infra-alarm-kind-and-aws-cap-zero/spec.md`
- `specs/051-console/spec.md`
- `specs/052-spec-pr-lists-its-new-sub-design/spec.md`
- `specs/053-incomplete-implement-run-keeps-its-work/spec.md`
- `specs/057-design-stage-e2e-run-carries-held-work/spec.md`
- `specs/062-capability-answer-settles-nothing/spec.md`
- `specs/080-review-reads-pr-description/spec.md`
- `specs/081-loop-tests-fail-on-unexpected-tick-errors/spec.md`
- `specs/085-spec-rescue-keeps-issue-hold/spec.md`
- `specs/088-scheduler-bin-exit-78-test/spec.md`
- `specs/092-chain-stage-waits-out-network-outage/spec.md`
- `specs/093-scheduler-failure-findings-name-their-cause/spec.md`
- `specs/094-default-emit-event-reaches-subscribers/spec.md`
- `specs/102-scheduler-alerts-reach-telegram/spec.md`

No test pins this text: a search of the test files for these specs' numbers
and paths finds none that asserts a changed line, so no test file changes.

None of the 25 is a sensitive path: agents/sensitive-paths.txt lists the
spec.md of specs 001 and 006, not their plans, so the ordinary review applies
to the implementation PR. The spec PR also lists this spec under
the Children section of docs/delivery-system-design.md, which is a sensitive
path, so the security review runs on the spec PR (spec 006 AC-9). This spec
plans no change to the charter, to a protected maintainer decision, or to how
either is enforced.

## 5. Verification

- CI's required `test` check runs `pnpm test:docs` on the implementation PR,
  whose diff is documentation only (AC-5). The implement stage runs the same
  command and includes its output.
- The review reads the pull request's diff against the replacements of
  section 3 (AC-1, AC-4), searches the 25 files for `e2e.test.ts` with its
  search tool (AC-2), and finds each named file, and the test it is named for,
  under `tools/scheduler/test/` (AC-3).

## 6. Open decisions

None.
