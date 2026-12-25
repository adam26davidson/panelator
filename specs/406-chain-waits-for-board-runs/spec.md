# 406. The chain dispatches and waits for board runs that outlast a stage

Status: written 2026-12-23 for issue #1627; specs derived from the delivery
system design need no maintainer approval (design section 11). It amends
[375-firmware-fonts-and-host-animations](../375-firmware-fonts-and-host-animations/spec.md)
AC-13 and the paragraph **On the board** of its section 5, which carry marks.
Spec 375 is not yet built (issue #907 is open), and this spec's build provides
the wait the amended text relies on, so the marks apply once 406 is built.
It also amends [006-no-human-stops](../006-no-human-stops/spec.md) AC-6, which
carries a plain mark: spec 006 is built, and this spec's build adds the bound
of AC-8 to the bounds fixed in code.
Class: tooling. Domain: scheduler (sensitive paths: the scheduler and the
stage prompts, section 4).
Parent: docs/delivery-system-design.md
Derives from: [ADR 0049](../../docs/decisions/0049-chain-waits-for-board-runs.md)
(the scheduler, not a stage, dispatches and awaits measurement runs);
[delivery-system design](../../docs/delivery-system-design.md) section 4
(every blocker that is not a maintainer's is resolved by agents).

## 1. Goal

A spec may ask for evidence from board runs other than the pull request's own
`hil` check: dispatched runs of the `hil` workflow in another mode, scene or
budget, all on one commit C (specs 128, 191 and 375). The rig is one board and
a flashing run takes 12 to 17 minutes, so three or four such runs take longer
than a fix run (60 minutes, of which 45 may be spent waiting) and often longer
than an implement run. Issue #907 could not finish spec 375 AC-13 on any head
in several fix rounds for this reason.

A stage already leaves the pull request's own checks to the scheduler. This
spec does the same for dispatched board runs. The implement or fix stage names
the runs it needs on the head it returns. The scheduler waits for that head's
own checks, dispatches the runs, waits for each to end without holding a stage
slot, and then starts a fix run whose only work is to record the results. It
also tells later stages whether the measured inputs have changed since C, so a
rebase that changes none of them does not make the runs obsolete.

## 2. Out of scope

- The timeouts of the stages (`timeout_min` in agents/stages/) and the bounds
  of the fix loop (spec 006 AC-6). They stay as they are.
- The `hil` workflow, its inputs, its check names and the harness. Nothing
  under .github/ or tools/hil/ changes.
- The board gate's judgement of the head's own `hil` check (spec 070), except
  that AC-3 waits for it.
- What a spec's measurement criteria ask of the numbers. Spec 375 AC-14's
  gates and AC-15's record keep their text.
- Specs 128 and 191. Both are built and their runs are recorded; they carry
  no mark.
- The implementation pull request of issue #907 (PR #1560). Its chain uses
  this mechanism once it is on `main`.
- Soak runs and scheduled runs of the `hil` workflow.

## 3. Acceptance criteria

- AC-1. **The request.** Given an implement or fix result on the issue track,
  when it carries the optional field `board_runs`, then the result schema
  accepts an array of one to four objects, each with `mode` (`interp` or
  `aot`), `scene` (matching `^[a-z0-9][a-z0-9-]*$`) and optionally `budget_us`
  (a string matching `^[1-9][0-9]{2,6}$`), and no other key. The check name
  of an entry is the one `hil.yml` gives a dispatch with those inputs
  (spec 191 AC-5): `hil-<mode>`, then `-<scene>` unless the scene is `spike`,
  then `-b<budget_us>` when a budget is given. An entry whose mode is
  `interp`, whose scene is `spike` and which has no budget, or two entries
  with the same check name, make the result invalid. The field is refused in
  the result of every other stage, and on the spec and design tracks.
- AC-2. Amended by [473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) AC-8: for a stacked head the diff is the pull request's own patch. **When the request is not honoured.** Given a valid result with
  `board_runs`, when the configuration has no `firmware` block, or the pull
  request's diff touches no path of `firmware.paths`, or the pull request has
  already had four board waits (AC-8), then the scheduler dispatches nothing,
  writes one comment on the pull request that says which of the three holds,
  and carries on as for a result without the field.
- AC-3. **The head's own checks come first.** Given a request the scheduler
  honours, on returned head C, when verify runs, then the required checks and
  the board gate's `hil` check on C are judged as they are today, and nothing
  is dispatched while either is pending or while the board gate blocks. When
  one fails, the request is dropped and the fix run that follows is told, in
  its input, that the requested runs were not dispatched because that check
  failed on C.
- AC-4. **Dispatch.** Given the required checks and `hil` have passed on C,
  and C is still the pull request's head, when the scheduler takes the next
  step of verify, then for each entry, in the order given, it reads the
  latest check run of the entry's name on C. An entry whose latest check run
  is completed with conclusion `success` is not dispatched (a run an earlier
  stage dispatched on the same commit counts). For the first entry that has
  no such check run it dispatches the `firmware.hil_workflow` workflow on the
  pull request's branch with `soak` `false` and the entry's `mode`, `scene`
  and `budget_us` (an empty string when absent), and records the entry, the
  dispatch time and C in the claim before it does anything else. One entry is
  dispatched at a time: the next is dispatched when the one before it has
  ended (AC-5). A dispatch recorded in the claim is not repeated after a
  restart of the scheduler. The scheduler writes one comment on the pull
  request when the wait begins, naming C and the check names.
- AC-5. **The wait.** An entry that AC-4 does not dispatch because its latest
  check run on C is completed with conclusion `success` has ended at once,
  with that check run's conclusion and the URL of its workflow run. Given a
  dispatched entry, when verify polls, then the
  entry has ended when the latest check run of its name on C that started at
  or after the dispatch time is completed; its conclusion and the URL of its
  workflow run are recorded. When no such check run is completed 30 minutes
  after the dispatch, the entry is dispatched once more; when none is
  completed 30 minutes after the second dispatch, the entry has ended as
  `unreported`. Both periods are counted in scheduler running time. While
  the chain waits it holds no stage slot, no agent runs for it, the wait
  counts neither as a fix nor towards verify's bound on pending required
  checks, and the chain's issue stays `in-progress`.
- AC-6. **A head that moves.** Given a board wait on C, when the pull
  request's head is found to be another commit, then the wait is dropped, a
  note in the chain's record says so, and the chain carries on as it does
  today for a moved head. The runs already dispatched are left to end.
- AC-7. **The evidence run.** Given every entry has ended, when the scheduler
  takes the next step, then it starts a fix run, the evidence run, without
  rebasing the branch onto `origin/main` first, so that the run starts on C
  and its push fast-forwards. Its input has one item. The item names C and,
  for each entry, the check name, the inputs, the workflow run's id and URL,
  and the conclusion (`success`, the check's own conclusion, or
  `unreported`), together with the same four facts for the `hil` check on C.
  It says that the scheduler did not rebase the branch, and that the run's
  work is to retrieve each run's result and console and write the record its
  spec asks for, changing no measured input when every conclusion is
  `success`. When every entry concluded `success`, the evidence run does not
  count towards the fix bound; otherwise it counts as one fix. *(agent's
  call)* The fix bound limits attempts to repair a failure, and an evidence
  run after successful runs repairs nothing, as a conflict round or a re-run
  of a result that says nothing of the diff spends no fix today. The values
  of the fix bounds (spec 006 AC-6) do not change, and AC-8 bounds the waits. The evidence
  run's head is verified as any fix's head is, and after a board wait the
  review starts only once an evidence run has returned a result without
  `board_runs`. A result
  of the evidence run that carries `board_runs` again starts another wait
  under AC-2 to AC-5.
- AC-8. **The bound.** A pull request has at most four board waits
  (`MAX_BOARD_WAITS`, 4). A wait is counted when the scheduler honours a
  request (AC-2), at the step that begins the wait and records it in the
  claim, whether or not any entry then needs a dispatch; a request whose
  entries all concluded `success` on C earlier is counted too. The constant is fixed in code beside the fix bounds, a bound of
  the kind spec 006 AC-6 lists, which carries a mark; no stage definition or
  prompt can change it, and the test that asserts those bounds' values
  asserts this one. The count is kept in the claim.
- AC-9. **Whether the measured inputs changed.** Given a chain whose last
  board wait ended with every conclusion `success` on C, when the scheduler
  prepares the input of a review or of a fix run that is not the evidence
  run, then the input holds a paragraph headed `Board evidence` that names C
  and the check names, and says one of three things: that no file matching
  `firmware.paths` differs between C and the tree the stage reads; that
  files matching it differ, with their paths; or that C could not be read,
  so the comparison was not made. The comparison is between the two trees,
  not between lists of commits, so a rebase that changes no measured input
  gives the first answer. The scheduler keeps C reachable in its own clone,
  under a ref of its own that it never pushes, until the chain ends.
- AC-10. **The stage prompts.** `agents/stages/implement.md` and
  `agents/stages/fix.md` each gain a paragraph with the bold title
  `**Board runs that outlast the run.**`. It says: when the spec asks for
  dispatched runs of the `hil` workflow on one commit, finish and push all
  other work first, dispatch none of them and wait for none of them, and
  return `board_runs` naming them beside the head; the scheduler then waits
  for the head's checks, dispatches the runs one at a time, and starts a fix
  run with their conclusions; a run that records such conclusions commits
  only the record. The result shape each prompt shows names `board_runs` as
  optional. The paragraph `**Time and waiting.**` keeps its text.
- AC-11. **Spec 375 as amended.** In spec 375 AC-13 and its section 5
  paragraph **On the board**, the implement or fix stage no longer dispatches
  the three additional runs or waits for them. It freezes C by returning it
  with `board_runs` naming `interp` with `host-still`, `interp` with
  `host-scroll`, and `aot` with `spike`. The scheduler's 30-minute repeat of
  AC-5 is the repeat AC-13 asks for. The evidence run of AC-7 retrieves the
  results and writes the dev-log, the tables and the budget section, and its
  head is the evidence-only head. "If a repair changes code or harness
  inputs, choose a new C and repeat the complete set" reads: the set is
  repeated when a file matching `firmware.paths` differs between C and the
  head, as AC-9 reports it; a rebase or an integration of `main` that
  changes none keeps the runs on C as the runs of record. Everything else in
  those units stands: a queued, unfinished, failed or unreported run does
  not satisfy the criterion, and all four checks on C must have concluded
  `success`. *(agent's call)* The marks carry `applying once 406 is built`
  because the wait does not exist before; spec 375's own build (issue #907)
  writes the record.

## 4. Interfaces and files

Most paths the implementation changes are sensitive (the scheduler and the
stage definitions); the two result schemas are not.

- `schemas/scheduler/implement-result.json` and
  `schemas/scheduler/fix-result.json`: the optional `board_runs` property
  (AC-1), which both files' `additionalProperties: false` otherwise refuses.
- `tools/scheduler/src/`: the types of the implement and fix results
  (AC-1); the chain state, the machine and the driver (AC-2 to
  AC-9), the claim's new fields for the pending request, the dispatches and
  the count of waits; the GitHub client's new method for GitHub's
  "create a workflow dispatch event" request, which needs the Actions write
  permission the client's re-run of a workflow run already uses; the constant of AC-8 in
  `tools/scheduler/src/gates/fix-loop.ts`.
- `tools/scheduler/test/`: tests of each criterion, among them
  `tools/scheduler/test/stage-prompts-time.test.ts`, which reads the two
  prompts' paragraph on time and waiting and gains the assertions of AC-10.
- `agents/stages/implement.md` and `agents/stages/fix.md`: AC-10.

Unchanged: agents/scheduler.yaml (no new setting; the firmware block's paths,
check name and workflow name are read as they are), .github/workflows/hil.yml
and tools/hil/.

Tests that pin what the spec amends: no test file names spec 375, whose
AC-13 and paragraph **On the board** ask a stage for a way of working and are
judged by the review. The test that asserts the values of spec 006 AC-6's
bounds is under `tools/scheduler/test/` and gains the value of AC-8. The
other existing test that must gain assertions is the prompt test named above.

## 5. Verification

- **`pnpm test`** (CI's required `test` check) runs the scheduler's tests:
  - AC-1: the schema accepts and refuses each case the criterion lists, and
    the check name follows from the inputs for `interp` with `host-still`
    (`hil-interp-host-still`), `aot` with `spike` (`hil-aot`) and `interp`
    with `spike` and budget `16000` (`hil-interp-b16000`).
  - AC-2 to AC-8, against the fake GitHub client and clock the chain tests
    use: no dispatch before `hil` passes on C; a failed check drops the
    request and the fix input says so; an entry with a successful check run
    on C is not dispatched; entries are dispatched one at a time in order; a
    restart between two ticks dispatches nothing twice; the second dispatch
    after 30 minutes and `unreported` after 60; a moved head drops the wait;
    the evidence run starts without a rebase when `origin/main` has moved,
    counts no fix when all concluded `success` and one fix otherwise; no
    review starts before the evidence run returns; a fifth wait is refused
    with the comment of AC-2; `MAX_BOARD_WAITS` is 4.
  - AC-9: with a git fixture, the paragraph gives each of its three answers,
    the first after a rebase that changes only a file outside
    `firmware.paths`.
  - AC-10: each prompt holds the titled paragraph and names `board_runs` in
    its result shape, and the paragraph on time and waiting is unchanged.
- **The review**, by reading: that the list of changed files holds no file
  under .github/ or tools/hil/ and not agents/scheduler.yaml; that the
  dispatch is made only after the checks of AC-3 and only on the bound head;
  and that no stage timeout and no fix bound changed in the diff.
- AC-11 is text in spec 375 and this spec; the review of issue #907's
  implementation judges it there.

## 6. Open decisions

None.
