# 512. The specs that name the old loop and driver test files name the split files

Status: written 2026-12-26 from the delivery-system design for issue #1582;
specs derived from that design need no maintainer approval (design section 11).
It marks no text: its implementation PR corrects file names in 50 landed specs
directly, as section 3 gives them, the convention of specs 047, 087, 177, 340
and 508 for a wrong pointer with nothing to preserve.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 6.2 (a reviewed PR for every change to repository
content); [340-specs-name-the-split-e2e-files](../340-specs-name-the-split-e2e-files/spec.md)
section 2 (which left these mentions to a finding) and section 1 (the form of
the fix); [508-more-specs-name-the-split-e2e-files](../508-more-specs-name-the-split-e2e-files/spec.md)
section 2 (which left them to this issue, also on shared lines) and section 1
(a name with no test behind it is removed);
[047-spec-017-cites-stages-section](../047-spec-017-cites-stages-section/spec.md)
and [087-spec-041-schemas-not-a-sensitive-path](../087-spec-041-schemas-not-a-sensitive-path/spec.md)
(the convention: the implementation PR edits the landed text);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
section 2 (an implementation PR may edit a spec its own spec lists).

## 1. Goal

An agent that follows a landed spec to the loop or driver test it names finds
a file that exists and holds that test.

### What is wrong today

PR #474 (issue #360, commit 10ab18f) split `tools/scheduler/test/loop.test.ts`
into `loop-1.test.ts` to `loop-6.test.ts` and
`tools/scheduler/test/driver.test.ts` into `driver-1.test.ts` and
`driver-2.test.ts`, along their describe blocks, moved their shared setup to
`tools/scheduler/test/helpers/loop-harness.ts` and
`tools/scheduler/test/helpers/driver-harness.ts`, and removed both files.
Later changes added more `loop-*.test.ts` and `driver-*.test.ts` files beside
them. The 50 landed specs of section 4 still name the removed files, 100
times on 93 lines, in their interfaces, criteria or verification text.

### The fix

As specs 340 and 508 did for `e2e.test.ts`: each mention names the split file
that now holds the test it speaks of. Where a mention speaks of the harness
(`setup(...)`, the fakes, a test world), it names the helper file that holds
it. Where it speaks of the loop or driver tests in general, with no test in
particular, it names the files together as `loop-*.test.ts` or
`driver-*.test.ts`, the form of the header comments of the two helper files.
Where a mention claims tests that no split file holds, and the line already
names the files that do, the name is removed *(agent's call, as spec 508 did:
no split file is right for it)*. No criterion asks anything new: only where
its test lives is corrected.

## 2. Out of scope

- Any test or code change, and any move of a test between files.
- A mark under spec 039 on the corrected specs. The earlier text is a file
  name that is no longer right, with nothing to preserve.
- Plans, among them `specs/001-scheduler-core/plans/3-service.md` and
  `specs/006-no-human-stops/plans/plan.md`: a plan is a record of its build,
  and issue #1582 allows the work to be bounded to `spec.md` files.
- Specs that name the old files as a record of what was true then, or of the
  split itself: 058, 081, 120 and 166 (about the old `loop.test.ts`, its line
  numbers and its tests of the time), 167 and 174 (about the split or what a
  spec named), 154 line 51 (it already says the old file's tests "now live"
  in `driver-2.test.ts`), and 340 and 508 (they name the files to leave them
  out).
- Spec 101 line 43, which tells the history of the test that failed then, and
  spec 101 line 251, which gives the path the fixture's scripted
  `OUT_OF_SCOPE` result names, a literal that
  `tools/scheduler/test/helpers/e2e-routes.ts` and `e2e-7.test.ts` still
  carry.
- Anything else on a corrected line that is out of date: a quoted test title
  that has grown since (spec 091 line 40), "the file's `setup` helper" (specs
  009, 011, 016), a grep that now finds nothing for another reason (spec 101
  line 328), a test file that does not exist under any name
  (`question-check.test.ts`, spec 030 line 615). This spec's stage records
  these as findings.
- The mentions of `e2e.test.ts`, which specs 340 and 508 corrected.
- `docs/charter.md`, and `docs/delivery-system-design.md` beyond its
  `## Children` section: not touched.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch, read as text.

- AC-1. **Each mention names the file that holds its test.** Given the 50
  files of section 4, when an agent reads the lines listed under "The
  replacements" below, then each carries the new text given there. Line
  numbers are those of `main` at d845ee9f; a line that has moved since is
  found by its text. If a test has moved to another file by the time of the
  implementation, the mention names the file that then holds it, and the pull
  request's description says so.
- AC-2. **No pointer to the removed files is left in them.** Given the same 50
  files, then none contains `loop.test.ts` or `driver.test.ts` preceded by
  neither a hyphen nor a word character, except spec 101 on its lines 43 and
  251 (section 2).
- AC-3. **Every file named exists.** Given each file name the replacements put
  in place of an old one, then `tools/scheduler/test/` holds that file, and it
  contains the test, block or helper the mention speaks of; each form with
  `*` matches files there.
- AC-4. **Nothing else changes.** Given the implementation PR's diff, then it
  changes only the 50 files of section 4, in them only the listed lines, and
  on each line only the listed text; no line is reflowed, no mark is added,
  and no text marked `(maintainer answer, question #<id>)` changes.
- AC-5. **The documentation checks pass.** Given the change, when
  `pnpm test:docs` runs from the repository root, then it passes.

### The replacements

Name only: on these lines the old name becomes the new name, the directory
written before it, if any, stays, and the text around it stays. Where a line
holds two old names, each becomes its own new name, in the order given.

| File | Line | Old → new | What it holds |
|---|---|---|---|
| `specs/005-keep-unpushed-commits/spec.md` | 56 | `driver.test.ts` → `driver-2.test.ts` | the C1 and R1 tests and the spec 005 AC-3, AC-4 tests |
| `specs/007-telegram-channel/spec.md` | 373 | `loop.test.ts` → `loop-2.test.ts`; `driver.test.ts` → `driver-1.test.ts` | "Telegram answers and watchdog fallback"; "Telegram pause and conversation protection" |
| `specs/009-postponed-chain-holds-slot/spec.md` | 109 | `loop.test.ts` → `loop-5.test.ts` | "a postponed chain holds its slot (spec 009)" |
| `specs/011-asking-stage-keeps-its-work/spec.md` | 295 | `driver.test.ts` → `driver-1.test.ts` | "a stage that asks a question keeps its work (spec 011)" |
| `specs/013-quota-planning/spec.md` | 256; 257 | `driver.test.ts` → `driver-1.test.ts`; `loop.test.ts` → `loop-1.test.ts` | "driver: quota (spec 013)"; the spec 013 AC-5 loop test |
| `specs/014-filer-batch-integrity/spec.md` | 223 | `loop.test.ts` → `loop-2.test.ts` | the spec 014 AC-8 test |
| `specs/015-chain-keeps-its-work/spec.md` | 304 | `loop.test.ts` → `loop-3.test.ts` | "transient failures (spec 015)", AC-5 to AC-9, AC-11, AC-13 |
| `specs/022-delivery-aws-account/spec.md` | 304 | `loop.test.ts` → `loop-6.test.ts` | "Scheduler.tick AWS step (spec 022 ...)" |
| `specs/023-waiting-claim-is-not-stalled/spec.md` | 116 | `loop.test.ts` → `loop-5.test.ts` | "a waiting claim is not stalled (spec 023)" and the spec 009 AC-1 test |
| `specs/024-rebase-respects-merged-main/spec.md` | 147 | `driver.test.ts` → `driver-1.test.ts` | "a rebase respects merged main (spec 024)" |
| `specs/029-design-stage/spec.md` | 292; 293 | `driver.test.ts` → `driver-1.test.ts`; `loop.test.ts` → `loop-1.test.ts` | "design track (spec 029)"; the spec 029 AC-1 and AC-8 loop tests |
| `specs/031-design-files-children/spec.md` | 418; 419 | `loop.test.ts` → `loop-1.test.ts`; `driver.test.ts` → `driver-1.test.ts` | the spec 031 AC-3 children scan tests; "a split spec merged (spec 031 AC-9)" |
| `specs/034-claim-drops-slot-field/spec.md` | 125 | `loop.test.ts` → `loop-*.test.ts` | the fixtures, in general |
| `specs/034-claim-drops-slot-field/spec.md` | 126 | `driver.test.ts` → `driver-*.test.ts` (the first name on the line only) | the fixtures, in general |
| `specs/036-main-checks-watcher-needs-subscriber/spec.md` | 125 | `loop.test.ts` → `loop-6.test.ts` | "main check watcher (spec 036)" |
| `specs/040-held-work-per-branch/spec.md` | 255 | `driver.test.ts` → `driver-1.test.ts` | the spec 040 AC-5 and AC-6 tests |
| `specs/042-poller-handler-failure-is-not-an-outage/spec.md` | 176 | `loop.test.ts` → `loop-2.test.ts` | the spec 042 AC-4 test |
| `specs/043-telegram-connects-with-backoff/spec.md` | 230 | `loop.test.ts` → `loop-6.test.ts` | "Telegram attaches when connected (spec 043)" |
| `specs/050-infra-alarm-kind-and-aws-cap-zero/spec.md` | 111 | `loop.test.ts` → `helpers/loop-harness.ts` | `outageSetup`, the chain outage world |
| `specs/050-infra-alarm-kind-and-aws-cap-zero/spec.md` | 216, 230, 257 | `loop.test.ts` → `loop-3.test.ts` | "transient failures (spec 015)" and its AC-8 outage alarm test |
| `specs/051-console/spec.md` | 416 | `loop.test.ts` → `loop-6.test.ts` | "Scheduler.tick console step (spec 051 AC-1, AC-3)" |
| `specs/052-spec-pr-lists-its-new-sub-design/spec.md` | 223 | `driver.test.ts` → `driver-1.test.ts` | the spec 052 AC-4 tests |
| `specs/053-incomplete-implement-run-keeps-its-work/spec.md` | 210 | `driver.test.ts` → `driver-1.test.ts` | "an implement run stopped before it finished keeps its work (spec 053)" |
| `specs/059-full-disk-postpones-runs/spec.md` | 323; 324 | `driver.test.ts` → `driver-2.test.ts`; `loop.test.ts` → `loop-3.test.ts` | "a full volume postpones runs (spec 059)"; the spec 059 AC-4, AC-5 loop tests |
| `specs/060-out-of-scope-check-failure-blocks-on-main/spec.md` | 164 | `driver.test.ts` → `driver-*.test.ts`; `loop.test.ts` → `loop-*.test.ts` | the unit tests, in general |
| `specs/060-out-of-scope-check-failure-blocks-on-main/spec.md` | 388; 389 | `driver.test.ts` → `driver-2.test.ts`; `loop.test.ts` → `loop-6.test.ts` | "a check failing outside the PR's scope (spec 060)"; "a chain blocked on main (spec 060)" |
| `specs/062-capability-answer-settles-nothing/spec.md` | 144 | `driver.test.ts` → `helpers/driver-harness.ts` | `setup` and the driver fakes |
| `specs/062-capability-answer-settles-nothing/spec.md` | 251 | `driver.test.ts` → `driver-1.test.ts` | the spec 062 AC-1 test |
| `specs/063-pipeline-stopping-finding-ranks-first/spec.md` | 153 | `loop.test.ts` → `loop-3.test.ts` (the first name); `loop.test.ts` → `loop-1.test.ts` (the second) | the spec 059 alarm tests; the spec 063 AC-5 eligible-event test |
| `specs/063-pipeline-stopping-finding-ranks-first/spec.md` | 220, 274 | `loop.test.ts` → `loop-1.test.ts` | the spec 063 AC-5 test |
| `specs/064-disk-sweep-and-infra-health/spec.md` | 368 | `loop.test.ts` → `loop-6.test.ts` | "the disk sweep step (spec 064)" |
| `specs/065-scheduler-reserves-spec-and-adr-numbers/spec.md` | 295 | `driver.test.ts` → `driver-2.test.ts` | "spec and ADR numbers are reserved by the scheduler (spec 065)" |
| `specs/067-incomplete-request-is-sent-back-for-completion/spec.md` | 157 | `driver.test.ts` → `helpers/driver-harness.ts` | the driver fakes |
| `specs/070-test-board/spec.md` | 452 | `driver.test.ts` → `driver-*.test.ts`; `loop.test.ts` → `loop-*.test.ts` | the unit tests, in general |
| `specs/071-spec-pr-moves-its-spec/spec.md` | 263 | `driver.test.ts` → `driver-2.test.ts` | "a spec PR moves its spec (spec 071)" |
| `specs/072-plain-credential-file-reminder/spec.md` | 237 | `loop.test.ts` → `loop-4.test.ts` | "Scheduler.tick plain files (spec 072)" |
| `specs/077-plan-names-its-implementation-profiles/spec.md` | 52, 156, 171 | `driver.test.ts` → `driver-2.test.ts` | the I4 test and the spec 077 AC-2 test |
| `specs/080-review-reads-pr-description/spec.md` | 131, 154 | `driver.test.ts` → `driver-2.test.ts` | the spec 080 AC-3, AC-4 test |
| `specs/090-telegram-attach-failure-and-pause-test/spec.md` | 64, 212 | `loop.test.ts` → `loop-6.test.ts` | "Telegram attaches when connected (spec 043)" with the spec 090 AC-3/AC-4 test |
| `specs/090-telegram-attach-failure-and-pause-test/spec.md` | 136 | `loop.test.ts` → `helpers/loop-harness.ts` | the loop test harness |
| `specs/091-spec-044-result-errors-text-and-review-retry-test/spec.md` | 40, 108 | `driver.test.ts` → `driver-2.test.ts` | the spec 044 AC-2 tests |
| `specs/092-chain-stage-waits-out-network-outage/spec.md` | 240 | `driver.test.ts` → `driver-2.test.ts` | "a run that cannot reach the API waits out the outage (spec 092)" |
| `specs/093-scheduler-failure-findings-name-their-cause/spec.md` | 215 | `loop.test.ts` → `loop-2.test.ts` | the `pending work keeps failing: boom` assertion |
| `specs/094-default-emit-event-reaches-subscribers/spec.md` | 71, 84 | `loop.test.ts` → `loop-2.test.ts` | the capability close test and its world |
| `specs/094-default-emit-event-reaches-subscribers/spec.md` | 150, 173, 187 | `loop.test.ts` → `loop-6.test.ts` | "the constructor's default emitEvent (spec 094 AC-5)" |
| `specs/096-stale-claim-drop-records-issue-released/spec.md` | 95 | `loop.test.ts` → `helpers/loop-harness.ts` | `setup(...)` |
| `specs/096-stale-claim-drop-records-issue-released/spec.md` | 129, 170 | `loop.test.ts` → `loop-1.test.ts` | the stale-claim release test and the two spec 096 AC-2 tests |
| `specs/097-verify-rebases-conflicting-pr/spec.md` | 81 | `driver.test.ts` → `helpers/driver-harness.ts` | `setup(...)` |
| `specs/097-verify-rebases-conflicting-pr/spec.md` | 122, 146 | `driver.test.ts` → `driver-2.test.ts` | "verify does not wait on a PR that conflicts with main (spec 097)" |
| `specs/098-web-ui-profile/spec.md` | 257, 288 | `driver.test.ts` → `driver-2.test.ts` | the I4 test and its reason string |
| `specs/100-host-outage-pauses-scheduler/spec.md` | 371 | `driver.test.ts` → `driver-2.test.ts` | the spec 100 AC-7 test |
| `specs/101-out-of-scope-check-failure-costs-nothing/spec.md` | 159 | `driver.test.ts` → `driver-*.test.ts`; `loop.test.ts` → `loop-*.test.ts` | the unit tests, in general |
| `specs/101-out-of-scope-check-failure-costs-nothing/spec.md` | 165, 286, 328 | `loop.test.ts` → `loop-2.test.ts` | the spec 042 AC-4 case |
| `specs/101-out-of-scope-check-failure-costs-nothing/spec.md` | 308 | `loop.test.ts` → `loop-2.test.ts`; `driver.test.ts` → `driver-2.test.ts` | the spec 042 AC-4 case; the spec 101 AC-2 `rerun-failed-jobs` tests |
| `specs/101-out-of-scope-check-failure-costs-nothing/spec.md` | 330 | `driver.test.ts` → `driver-2.test.ts` | the spec 101 AC-2 tests |
| `specs/102-scheduler-alerts-reach-telegram/spec.md` | 307 | `loop.test.ts` → `loop-3.test.ts` | "alerts reach the chat (spec 102 AC-3, AC-4)" |
| `specs/104-pending-restart-is-downtime/spec.md` | 96 | `loop.test.ts` → `loop-4.test.ts` | the spec 104 tests in spec 100's block |
| `specs/118-expired-harness-login-pauses-scheduler/spec.md` | 447 | `driver.test.ts` → `driver-2.test.ts` | the spec 118 AC-3 tests |

With other words: on these lines the text on the left becomes the text on the
right, because the mention covers several files, or none, or a word beside the
name has to agree with it.

- `specs/015-chain-keeps-its-work/spec.md`
  - line 303: `` `driver.test.ts` (AC-1 to AC-3, `` becomes
    `` `driver-1.test.ts` and `driver-2.test.ts` (AC-1 to AC-3, ``
- `specs/016-fair-slot-scheduling/spec.md`
  - line 176: `` `tools/scheduler/test/loop.test.ts`: a `describe` for spec 016 `` becomes
    `` `tools/scheduler/test/loop-5.test.ts` and `tools/scheduler/test/loop-6.test.ts`: `describe`s for spec 016 ``
- `specs/023-waiting-claim-is-not-stalled/spec.md`
  - line 75: ``in `tools/scheduler/test/loop.test.ts`.`` becomes
    ``in the `tools/scheduler/test/loop-*.test.ts` files.``
- `specs/030-beyond-github/spec.md`
  - line 615: the words `` and `driver.test.ts` `` are removed, so that the
    line ends with `` `question-check.test.ts` ``
- `specs/034-claim-drops-slot-field/spec.md`
  - line 63: ``as in `tools/scheduler/test/loop.test.ts`,`` becomes
    ``as in the `tools/scheduler/test/loop-*.test.ts` files,``
  - line 126: ``(in `loop.test.ts`)`` becomes
    ``(in `loop-1.test.ts` and `loop-2.test.ts`)``
- `specs/036-main-checks-watcher-needs-subscriber/spec.md`
  - line 69: ``as in `tools/scheduler/test/loop.test.ts`.`` becomes
    ``as in the `tools/scheduler/test/loop-*.test.ts` files.``
- `specs/044-conversation-turn-outside-a-conversation-is-an-invalid-result/spec.md`
  - line 188: `` `tools/scheduler/test/driver.test.ts`: `` becomes
    `` `tools/scheduler/test/driver-1.test.ts` and `tools/scheduler/test/driver-2.test.ts`: ``
- `specs/091-spec-044-result-errors-text-and-review-retry-test/spec.md`
  - line 65: `` `driver.test.ts` (implement and spec) `` becomes
    `` `driver-1.test.ts` and `driver-2.test.ts` (implement and spec) ``
- `specs/094-default-emit-event-reaches-subscribers/spec.md`
  - line 48: `` `test/loop.test.ts`, the capability close and `outageSetup` tests) `` becomes
    `` `test/loop-2.test.ts`, the capability close test, and `test/loop-3.test.ts` and `test/loop-4.test.ts`, the `outageSetup` tests) ``
  - line 86: ``and its `outageSetup` tests`` becomes
    ``and the `outageSetup` tests of `test/loop-3.test.ts` and `test/loop-4.test.ts` ``
- `specs/099-beyond-github-rest-on-the-credential-store/spec.md`
  - line 378: the words `` `driver.test.ts` and `` are removed, so that
    `` (AC-6, AC-7), `` is followed directly by `` `telegram.test.ts` (AC-4, AC-5) ``
- `specs/100-host-outage-pauses-scheduler/spec.md`
  - line 370: `` `loop.test.ts` (AC-2 to AC-6, AC-8) `` becomes
    `` `loop-4.test.ts` and `loop-7.test.ts` (AC-2 to AC-6, AC-8) ``
- `specs/101-out-of-scope-check-failure-costs-nothing/spec.md`
  - line 173: ``of `loop.test.ts` with`` becomes
    ``of the `loop-*.test.ts` files with``

Why these files, where the line alone does not say:

- A harness mention (specs 050 line 111, 062 line 144, 067 line 157, 090 line
  136, 096 line 95, 097 line 81) speaks of `setup(...)`, `outageSetup` or the
  fakes, which the two helper files export; the tests that use them are many.
- The `*` form (specs 023, 034, 036, 060, 070 and 101 line 159 and 173)
  stands where the line speaks of the setup style, the fixtures or the unit
  tests in general, with no test in particular, as spec 340 used it.
- Spec 015's driver tests are the "the chain keeps its work (spec 015)" block
  of `driver-2.test.ts` and the spec 015 AC-10 escalation test of
  `driver-1.test.ts`; its loop tests are in `loop-3.test.ts` only (the
  `loop-4.test.ts` block of the same title holds spec 100 and 118 tests).
- Spec 016's tests are the two fair-slot blocks of `loop-5.test.ts` and
  `loop-6.test.ts`, hence `describe`s.
- Spec 091 line 65 names the spec 044 AC-3 tests of the implement run
  (`driver-2.test.ts`) and the spec run (`driver-1.test.ts`).
- Spec 044's AC-2 test is in `driver-2.test.ts`, and the AC-3 tests the same
  bullet goes on to name are in `driver-1.test.ts` and `driver-2.test.ts`.
- Spec 094 line 48 and line 86 speak of the capability close test
  (`loop-2.test.ts`) and the `outageSetup` tests that came from the old file
  (`loop-3.test.ts`, `loop-4.test.ts`); after line 84's change "its" would
  point at the wrong file, hence line 86.
- Spec 100's AC-2 to AC-6 tests are "host outage pauses the scheduler (spec
  100)" in `loop-4.test.ts`, with the AC-8 outage ageing test, and its AC-6
  first-tick test in `loop-7.test.ts`.
- Specs 030 and 099 credit `driver.test.ts` with request and contact tests
  (spec 030 AC-6 to AC-8, spec 099 AC-4 and AC-5) that no `driver-*.test.ts`
  file holds; the same lines already name the files that hold such tests
  (`contacts.test.ts`, `notify.test.ts`, `telegram.test.ts`), so the name is
  removed, as spec 508 removed `e2e.test.ts` where the test went elsewhere.

## 4. Interfaces and files

No code, schema, test or prompt changes. The implementation PR edits these
files, on the lines section 3 lists:

- `specs/005-keep-unpushed-commits/spec.md`
- `specs/007-telegram-channel/spec.md`
- `specs/009-postponed-chain-holds-slot/spec.md`
- `specs/011-asking-stage-keeps-its-work/spec.md`
- `specs/013-quota-planning/spec.md`
- `specs/014-filer-batch-integrity/spec.md`
- `specs/015-chain-keeps-its-work/spec.md`
- `specs/016-fair-slot-scheduling/spec.md`
- `specs/022-delivery-aws-account/spec.md`
- `specs/023-waiting-claim-is-not-stalled/spec.md`
- `specs/024-rebase-respects-merged-main/spec.md`
- `specs/029-design-stage/spec.md`
- `specs/030-beyond-github/spec.md`
- `specs/031-design-files-children/spec.md`
- `specs/034-claim-drops-slot-field/spec.md`
- `specs/036-main-checks-watcher-needs-subscriber/spec.md`
- `specs/040-held-work-per-branch/spec.md`
- `specs/042-poller-handler-failure-is-not-an-outage/spec.md`
- `specs/043-telegram-connects-with-backoff/spec.md`
- `specs/044-conversation-turn-outside-a-conversation-is-an-invalid-result/spec.md`
- `specs/050-infra-alarm-kind-and-aws-cap-zero/spec.md`
- `specs/051-console/spec.md`
- `specs/052-spec-pr-lists-its-new-sub-design/spec.md`
- `specs/053-incomplete-implement-run-keeps-its-work/spec.md`
- `specs/059-full-disk-postpones-runs/spec.md`
- `specs/060-out-of-scope-check-failure-blocks-on-main/spec.md`
- `specs/062-capability-answer-settles-nothing/spec.md`
- `specs/063-pipeline-stopping-finding-ranks-first/spec.md`
- `specs/064-disk-sweep-and-infra-health/spec.md`
- `specs/065-scheduler-reserves-spec-and-adr-numbers/spec.md`
- `specs/067-incomplete-request-is-sent-back-for-completion/spec.md`
- `specs/070-test-board/spec.md`
- `specs/071-spec-pr-moves-its-spec/spec.md`
- `specs/072-plain-credential-file-reminder/spec.md`
- `specs/077-plan-names-its-implementation-profiles/spec.md`
- `specs/080-review-reads-pr-description/spec.md`
- `specs/090-telegram-attach-failure-and-pause-test/spec.md`
- `specs/091-spec-044-result-errors-text-and-review-retry-test/spec.md`
- `specs/092-chain-stage-waits-out-network-outage/spec.md`
- `specs/093-scheduler-failure-findings-name-their-cause/spec.md`
- `specs/094-default-emit-event-reaches-subscribers/spec.md`
- `specs/096-stale-claim-drop-records-issue-released/spec.md`
- `specs/097-verify-rebases-conflicting-pr/spec.md`
- `specs/098-web-ui-profile/spec.md`
- `specs/099-beyond-github-rest-on-the-credential-store/spec.md`
- `specs/100-host-outage-pauses-scheduler/spec.md`
- `specs/101-out-of-scope-check-failure-costs-nothing/spec.md`
- `specs/102-scheduler-alerts-reach-telegram/spec.md`
- `specs/104-pending-restart-is-downtime/spec.md`
- `specs/118-expired-harness-login-pauses-scheduler/spec.md`

No test pins this text. A search of the test files under tools/, agents/ and
web/ for the two old names finds only test data that names the old path as a
literal (the `OUT_OF_SCOPE` fixture and a failed-log string in the chain
tests) and the helpers' header comments, none of which reads a spec, so no
test file changes.

None of the 50 is a sensitive path: agents/sensitive-paths.txt lists the
spec.md of specs 001 and 006, neither of which changes, so the ordinary review
applies to the implementation PR. The spec PR also lists this spec under the
Children section of docs/delivery-system-design.md, which is a sensitive path,
so the security review runs on the spec PR (spec 006 AC-9). This spec plans no
change to the charter, to a protected maintainer decision, or to how either is
enforced, and adds, moves or reclassifies no persistent data store.

## 5. Verification

- CI's required `test` check runs `pnpm test:docs` on the implementation PR,
  whose diff is documentation only (AC-5). The implement stage runs the same
  command and includes its output.
- The review reads the pull request's diff against the replacements of
  section 3 (AC-1, AC-4), searches the 50 files with its search tool for
  `loop.test.ts` and `driver.test.ts` not preceded by a hyphen or a word
  character and finds only spec 101's lines 43 and 251 (AC-2), and finds each
  named file, and the test, block or helper it is named for, under
  `tools/scheduler/test/` (AC-3).

## 6. Open decisions

None.
