# 424. Every failed check on an implementation PR is re-run once before a fix or a block on main

Status: written 2026-12-24 for issue #1194, from the design
`docs/designs/strong-tier-spend-per-merged-issue.md` (part 4 of its section 4).
It marks
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-1 (by AC-1), AC-2 (by AC-2), AC-3 (by AC-4) and AC-7 (by AC-6);
[101-out-of-scope-check-failure-costs-nothing](../101-out-of-scope-check-failure-costs-nothing/spec.md)
AC-2 and AC-3 (by AC-4), AC-5 (by AC-5);
[126-main-red-block-bound-and-pending-main-read](../126-main-red-block-bound-and-pending-main-read/spec.md)
AC-3 (by AC-6);
[404-main-red-blocks-implementation-pr](../404-main-red-blocks-implementation-pr/spec.md)
AC-1 (by AC-1), AC-2 (by AC-2 and AC-5), AC-3 and AC-4 (by AC-4);
[001-scheduler-core](../001-scheduler-core/spec.md) AC-14 (by AC-2 and AC-4);
[070-test-board](../070-test-board/spec.md) AC-2 (by AC-2 and AC-4); and
[405-failed-hil-result-is-judged-once](../405-failed-hil-result-is-judged-once/spec.md)
AC-1 and AC-2 (by AC-4), AC-3 (by AC-2 and AC-4). All seven specs are built,
so the marks are plain. This spec's build carries out these amendments.
Class: tooling. Domain: backend.
Parent: docs/designs/strong-tier-spend-per-merged-issue.md
Derives from: [strong-tier spend per merged issue](../../docs/designs/strong-tier-spend-per-merged-issue.md)
section 2 ("Rescues (candidate 4)") and section 4, part 4;
[delivery-system design](../../docs/delivery-system-design.md) section 4 (the
bounds count failures of the work);
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
(the block, its record and its resume);
[101-out-of-scope-check-failure-costs-nothing](../101-out-of-scope-check-failure-costs-nothing/spec.md)
AC-2, AC-3 and AC-5 (one re-run per head; the block returns what the failure
spent);
[404-main-red-blocks-implementation-pr](../404-main-red-blocks-implementation-pr/spec.md)
(the comparison with main on the issue track, for the required checks);
[070-test-board](../070-test-board/spec.md) (the board gate that judges the
`hil` check);
[405-failed-hil-result-is-judged-once](../405-failed-hil-result-is-judged-once/spec.md) and
[361-refused-hil-rerun-is-tried-again](../361-refused-hil-rerun-is-tried-again/spec.md) (a `hil` result the chain already acted on is
re-run once, and the request is repeated until GitHub accepts it);
[276-hil-degraded-link-is-the-rigs](../276-hil-degraded-link-is-the-rigs/spec.md) AC-8 (a result the rig spoiled is re-run without a fix).

## 1. Goal

No fix round and no rescue is spent on a check failure shared with main,
subject to the existing stops-pipeline label and block bound. Two rules do
it on the implementation track, for every check the chain waits on:

1. A failed required check or counted `hil` failure is re-run once per check
   per head before any fix or main-red block, whether main is red or green.
2. When it fails again and main's latest completed applicable result fails
   the same check (and, for `hil`, a test in common), the chain blocks as
   spec 060 blocks and returns the fixes spent on that failure. A rescue
   already in effect stays in effect: only its own first run can hand it
   back, as spec 006 AC-1 is already amended. The chain resumes when main's
   check passes or main has moved; for `hil`, a result that no longer fails
   any of the shared tests also releases it.

Every check still runs on every pull request. None is skipped or made
optional, and a PR merges only on a passing required check.

### What the records show (spec stage's reading, 2026-12-24)

Sources: `events/2026-12.jsonl` in the scheduler's state directory (the
`run.ended`, `hil.result` and `chain.transition` events of issue #446), the
`hil` workflow's runs on GitHub, and issue #1141. The brief's reading is
corrected in four places.

- **The rescue runs.** Between 2026-12-14 12:00Z and 23:10Z the event store
  has six `run.ended` events of #446 whose run id ends in `-rescue`, costing
  $10.72, three of them `failed` ($6.74). The design counts seven and $13.00:
  its second window holds three runs of #446 ($6.32), not four ($8.60). The
  first two (14:34Z and 17:49Z, $2.85) ended before the issue's first
  `hil.result` event (19:38Z), so no recorded `hil` failure started them. The
  other four ($7.87) followed `hil` failures of PR #1161.
- **The failing tests.** #446's five failing heads (12-14 19:38Z to 12-15
  14:57Z) failed `reset-relay` once (head 70ebc7aa) and `provision-claim-push`
  four times (heads 2ac0085d, 1f8f890b, 24a46a50, 03a552f9), not
  `relay-traffic` and `relay-reconnect`. Those two failed on issue #995's
  head 8489c2ab on 12-13 22:58Z. `provision-claim-push` is the test of #446's
  own subject (provision, claim, push a screen), and it failed on four heads
  in a row.
- **Main was green.** Main's `hil` runs on 12-14: a `push` run failed at
  07:22Z (9f7089f2); the `push` runs of 12:19Z and 19:49Z and the scheduled
  run of 14:14Z passed. At each of #446's failures the latest completed run
  on main had passed. So spec 060's block would not have applied even had it
  covered the issue track and the `hil` check: there was no red main to
  compare with.
- **Why no re-run applied.** Spec 060 AC-3's re-run is a rule of the spec and
  design tracks, and it re-runs the workflow run of a required check; a `hil`
  failure comes from the board gate and carries no run to re-run. None of
  the five heads was re-run: each of their workflow runs has `run_attempt` 1.
  The record's only re-run of a failing head is #995's 8489c2ab, which failed
  `relay-traffic` and `relay-reconnect` on attempt 1 and `spike-load` on
  attempt 2.

Since then two things have changed on `main`. Spec 404 (built 2026-12-23)
makes the comparison with main on the issue track for the required checks
(`test`), and leaves the `hil` check and any re-run on that track out. And a
result that `tools/hil/` marks `rig` (the board's link degraded, the cause
issue #1141 found) is re-run up to `bounds.rig_reruns` times without a fix.
What is left is to extend the one pre-fix re-run to every waited-on check
on the issue track, before a main-red block too, and to compare the board
gate's counted HIL failures with main.

### The decisions

*(agent's call)* **"The same way" for `hil` is a failing test in common.**
`hil` is one check over some twenty tests on one board. In the record of
12-13 to 12-15, PR heads failed in eight different tests while main failed
or passed for unrelated reasons, so the check's name alone says nothing: had
main's failed run of 07:22Z been its latest, a comparison by name would have
blocked #446 on a failure of its own new test. The test names are already in
the check's summary, where `tools/hil/` writes them and the scheduler's
`parseHil` reads them. A result with no test names (a build failure, a
summary that does not parse) is never "the same way". For the required
checks the comparison stays by name, as spec 404 decided: a coincidentally
same-named failure may delay the PR, but it does not waive its checks.

*(agent's call)* **One re-run per check per head before the first fix.**
The brief asks whether one re-run is enough, from how often #446's failing
heads passed on a re-run. The record cannot give a rate: no head of #446 was
re-run. What it gives is this. A `hil` run took 16 to 29 minutes of the rig
and no agent run; the fix that followed each failure cost $0.37 to $2.72 on
Fable while the rescue was in effect. `reset-relay` failed on single heads
of three different PRs (#444, #995, #446) within two days while main passed,
which is what a flake looks like. Four of #446's five failures were its own
test and could have failed again, each then costing one rig run before
the same fix. One re-run is the bound because the rig runs one job at a time, and the
rig's own failures already have their own bound of three. The same bound
applies to required checks, including `test`: a PR failure with main green
can be a flake there too. This deliberately amends spec 404's
no-re-run decision, rather than treating its later landing as an exception
to this issue. One re-run is enough as a bounded first response, not an
empirically established cure rate; there are no #446 re-runs from which to
claim such a rate.

*(agent's call)* **The re-run comes before the block too, for every check.**
Main's latest result can be a flake or be older than the PR's base. Even a
required check red on main may pass on a PR; a shared check name is not
proof of the same cause. One agent-free re-run that passes ends the matter.
This amends spec 404 AC-2's immediate block as well as AC-4's immediate fix.
Spec 398's pending/stale-main handling remains, but cannot spend a fix or
bypass the PR's one re-run.

*(agent's call)* **The block re-runs main's failed run once.** A `hil` run
on main normally starts on a firmware-path push; a default non-soak dispatch
on main also supplies an applicable result. A flake in the last result
would otherwise hold PRs until main moves or another applicable run
finishes. So the block asks GitHub to re-run main's failed run, as spec 398
re-tests a stale result, and the finding it files is the path for a
failure that is real.

These are local scheduler policy and result-reading changes using the
existing GitHub permissions and block machinery, not a costly-to-reverse
architectural choice, so no ADR is recorded.

## 2. Out of scope

- Making the `hil` tests steady: issue #1141's.
- Comparing required checks by job, step or failure text: the comparison
  stays by check name as spec 404 has it. Its pre-fix/pre-block behaviour
  changes in AC-4, and its refund changes in AC-5.
- The spec and design tracks: unchanged, whatever check fails.
- The board block, missing-workflow block and handling of `bricked`,
  `absent` and `rig` results before the gate counts a failure: unchanged.
  This spec starts where the gate returns a failed verdict, including an
  exhausted rig-retry bound or invalid output. Spec 405's judged-result
  mechanism is extended to invalid output on the issue track in AC-4.
- Spec 398's re-test of a stale result and its wait for a run in progress:
  not applied to `hil`. The latest completed run is what is compared.
- `MAX_BLOCKS`, the block's record and slot, the stops-pipeline label and
  who sets it.
- What the HIL harness tests and judges, the result it writes to the
  check's summary, the `hil` workflow and its triggers: unchanged. The one
  change under `tools/hil/` is that the check it posts carries a
  `details_url` naming the producing workflow run (AC-4).
- What a review, a plan and a window cost: the sibling specs.

## 3. Acceptance criteria

"Given" states use the fake harness, the mocked GitHub API and the recorded
worlds of the scheduler's tests. *The HIL check* is `firmware.hil_check`
(`hil`). *A counted HIL failure* is a verify in which the board gate returns
`{ hil: "failed" }` and the required checks did not fail. *The PR's tests*
are the names of the failed tests in that result (what `failedTests` reads),
as a list; empty when the result names none. *Main's HIL result* is the
latest completed applicable run/attempt of `firmware.hil_workflow` on branch
`main`, ordered by completion time (run id, then attempt break ties), joined
to the exact check run it produced, not another run on the same SHA. Both
`push` and default non-soak `workflow_dispatch` runs on main apply. The
check name must equal `firmware.hil_check`; a default interp/spike/no-budget
dispatch posts `hil` and its result is kind `main` (tools/hil/src/run.ts's
deriveKind). Scheduled and dispatched soaks are excluded even though they
also post `hil`: their result is kind `soak` and does not test main's image.
Non-default dispatches post differently named checks and are excluded.
Use workflow event/ref and check name plus the parsed result's kind to
distinguish these; an invalid candidate's summary makes main unknown, not
permission to fall back to an older passing or failing applicable result.
The result carries run id, commit, conclusion and failed tests. *The same
way* holds when main's HIL check failed and its failed tests and the PR's
tests have a name in common.
*Blocks* is `state.blocked?.blocks ?? 0`. *The label* is spec 404's.

- AC-1. **The driver reads main's HIL result when a HIL failure is counted
  on the issue track.** Given a counted HIL failure on an issue-track PR,
  when `verifyEvent` builds the `checks` event, then the event carries
  `hilTests` (the PR's tests) and, unless the issue carries the label or its
  labels cannot be read (spec 404 AC-1's two cases, with the same log
  lines), `mainHil: { run_id, sha, passed, tests }`. Given main has no such
  run, or the read fails, or the run's summary does not parse, then the
  event has no `mainHil` (for a failed read the log gains `{ kind:
  "main-hil-unknown", issue, error }`), and nothing is thrown: a read the
  driver cannot make never blocks a chain. The read selects the latest
  completed applicable result on `main`, considering both push and dispatch, with
  pagination as needed to exclude soak and differently named checks. It
  joins check runs to workflow run/attempt identity (for example via their
  details URL), never simply picks the latest check on that commit. It
  must not stop at an older push when a newer applicable dispatch exists.
  On the spec and design tracks the event is as today.
- AC-2. Amended by [440-board-failure-after-main-update-is-run-again](../440-board-failure-after-main-update-is-run-again/spec.md) AC-2: on a head that differs from an approved head only by the scheduler's update from main with the patch unchanged, a second HIL failure that shares no test with the first neither blocks nor starts a fix, and gets one more run. **Main failing the same test blocks the chain, after the re-run.**
  Given a `checks` event of a counted HIL failure on the issue track whose
  check on this head has had its re-run (AC-4), with `mainHil` failing the
  same way and blocks below `MAX_BLOCKS`, when the machine processes it, then no fix and
  no rescue starts; the history gains the entry of spec 056 AC-2 followed by
  `check <hil> also fails <tests> on origin/main's last run <run_id>
  (<sha>); blocked until main's run passes them or main moves`, where
  `<tests>` are the names in common and `<sha>` is the SHA that run tested
  (AC-3's `run_sha`); and the step is the block of AC-3. Given blocks at or
  above `MAX_BLOCKS`, then the fix runs with the history line of spec 126
  AC-1, as spec 404 AC-3 has it for a required check. Given `mainHil`
  passed, or fails only other tests, or names no test, or is absent, then
  the chain does not block and AC-4 decides. Given instead a failed
  required check, then spec 404 AC-2's comparison and block apply only
  after AC-4's re-run for that check on this head. Neither a red main nor
  the block bound bypasses the first re-run. The label still exempts the
  issue from comparison, but not from the re-run. With both required and
  HIL checks failing, required checks retain their existing priority;
  each check gets its own re-run before it can cause a fix or block.
- AC-3. **The block.** Given AC-2 blocks, then the condition is `{ kind:
  "main_green", check: <hil>, main_sha: <sha>, run_sha: <sha>, tests: <names
  in common>, main_run: <run_id> }`, where `main_sha` is `origin/main`'s
  current SHA read when the block is created and `run_sha` is the SHA that
  the failing HIL run `main_run` tested. The two differ when a commit that
  starts no HIL run (a documentation commit) advanced main after that run.
  AC-6's main-moved release compares `origin/main` with `main_sha` only, so
  it detects only a move after the block; `run_sha` says where the failure
  was seen and decides nothing. The blocked record keeps both fields.
  `blocks` is one higher, and the actions are, in
  order: one `finding` (`what: "HIL check <hil> fails <tests> on
  origin/main's last run and on an implementation PR"`, `where:
  "origin/main <run_sha>, workflow run <run_id>"`, the SHA being `run_sha`
  (the commit the failing run tested, as in AC-2's history line), never
  `main_sha`, `evidence` the history
  entry's failing lines, `noticed_how: "verify of PR #<n> on the issue
  track"`, `stops_pipeline: true`), one `comment` on the issue saying that
  the HIL check fails the named tests on this PR and on main's last run, that
  the chain spends no fix on it and waits for main's run to pass them or
  main to move, and that the failure has been filed (no @-mention), one `retest_main` for the
  HIL check on `<sha>`, and `{ type: "block", condition }`. The driver
  applies `retest_main` for the HIL check by re-running workflow run
  `<run_id>` through `actions: write`; a refusal is logged and is not an
  error of the step. The finding is sent once per block. The record, the
  freed slot and the worktree are spec 060 AC-4's.
- AC-4. Amended by [566-unchanged-fix-reruns-failed-check](../566-unchanged-fix-reruns-failed-check/spec.md) AC-2: an unchanged fix result on the head its required-check failure was read on requests one more re-run of that check, once per check per head, recorded apart from `checkReruns`. Amended by [440-board-failure-after-main-update-is-run-again](../440-board-failure-after-main-update-is-run-again/spec.md) AC-1 and AC-2: on a head that differs from an approved head only by the scheduler's update from main with the patch unchanged, each HIL failure left uncounted is filed as a finding, and a second failure that shares no test with the first gets one more re-run before AC-2 or the fix. **One re-run per check per head before a fix or main-red block.**
  The issue track gains `checkReruns: { head, checks: string[] } | null`;
  an old claim without it has no re-runs recorded. Spec/design tracks keep
  their existing `checkRerun` and ordering unchanged. Given an issue-track
  verify fails a required check or counts a HIL failure, and that check is
  not in `checkReruns.checks` for the PR's current head, when processed,
  then no fix, rescue or main-red block starts and no bound counter changes.
  The machine records the head and check, adds spec 056 AC-2's entry and
  `check <name> failed; re-run requested once`, and waits `PENDING_WAIT_S`
  at `verify`. This precedes AC-2's comparison, for red, green or unknown
  main, labelled issues and blocks at `MAX_BLOCKS` alike.

  For a required check, the step emits `rerun_check` with its failed check
  id before the wait. The driver re-runs the failed jobs of the producing
  workflow via spec 101 AC-2's actions: write mechanism, logging success,
  refusal or error as there; its non-error refusal policy stays unchanged.
  Spec 101 AC-3's once-per-head rule applies to this track too: unchanged
  fix results do not request it again. A refusal is not an unlimited retry
  route and is not a successful check; the next completed failed verify
  takes AC-2 or the existing fix path, never review on that failure.

  For HIL, the machine also sets `hilJudged` to the failed check id, and
  verify uses the board gate's `judged` re-run (specs 361 and 405), repeated
  until GitHub accepts it, with `rerun_at` preventing a duplicate accepted
  request. Valid results use their `result.run_id`. **Invalid output on
  the issue track is included:** extend that judged path to a completed
  check whose output does not parse, resolving the producing workflow run
  from the check's `details_url` (`/actions/runs/<id>/`), not from the
  untrusted/invalid summary. The producer does not set that URL today:
  `createCheck` in `tools/hil/src/check.ts` posts the check without
  `details_url`. This spec's build changes it: `createCheck` takes the
  producing run's URL, built from `GITHUB_SERVER_URL`, `GITHUB_REPOSITORY`
  and `GITHUB_RUN_ID` (read by `tools/hil/src/cli.ts`, which passes it at
  both `createCheck` calls), and sends it as `details_url`; with any of
  the three unset it is omitted and the check is as today. A check
  without `details_url` (older ones, or an unset environment) and with
  invalid output has no resolvable run: it stays pending with the logged
  reason below and is bounded by spec 006 AC-17, never guessed. The persisted hil-read entry's check id and
  `rerun_at` still identify and deduplicate it. A judged invalid result is
  pending while its re-run is requested or awaited, not counted again at
  the next poll. Missing/invalid run metadata or a refused request is
  logged as `hil-rerun-error` and retried at verify as spec 361 does; the
  pending-check bound of spec 006 AC-17 applies if no new result arrives.
  No workflow id is guessed, and no new check is reported as passed.
  This extends spec 405 AC-1 and AC-2 on the issue track only; invalid
  output on spec/design tracks is unchanged. The gate input carries that
  track distinction.

  Given the re-run passes, then verify can progress only if every other
  waited-on check passes too. Given it fails again, AC-2 decides and,
  where it does not block, the existing fix runs with the same input. No
  second pre-fix re-run is granted for the same check/head, even after an
  unchanged fix; spec 405 may still re-run a HIL result already acted on
  after a later fix, as today. A new head clears the issue-track map; a
  different failed check on the same head gets its own one re-run. A
  block/resume with an unchanged head retains this map; the board gate's
  separate judged-result re-run can still supply fresh HIL evidence on
  resume, but does not grant another pre-fix allowance on that head.
- AC-5. **The block returns what the failure spent without ending an
  established rescue.** The state gains
  `checkFixes: { check, tests, fixes } | null`. Given verify starts a fix
  for a failed check on the issue track, then this attribution counts it:
  one more for the same check and, for HIL, a failed test in common;
  otherwise it starts at `{ check, tests, fixes: 1 }` (`tests` null for a
  required check). It counts only fixes charged to the current `fixes`
  budget: when starting a rescue resets `fixes`, reset this attribution's
  fix count too, then count fixes actually charged in that rescue budget.
  A rescue's first retry that spends no fix adds no fictitious fix.

  Given pending verification (including a new head's checks, a judged HIL
  wait or the pre-fix re-run wait), then preserve `checkFixes` unchanged.
  A fix's new head alone does not clear it. Clear it when a completed
  verification establishes that the attributed check passed, or, for HIL,
  a completed counted failure names a nonempty set of only different
  tests; when another
  failure starts a fix replace it as above. A completed invalid HIL result
  proves neither a pass nor different failed tests and does not clear it.
  Clear it on a fresh `implement` success, branch replacement, re-plan,
  spec revision or merge, and after the matching block refund. These
  rules prevent a pending poll from losing the fixes before the failure
  can be compared with main.

  Given a `main_green` block on the issue track (HIL or required check)
  matches `checkFixes.check` and, for HIL, shares a test with its tests,
  then lower `fixes` by `checkFixes.fixes`, not below 0, add
  `block: returned <n> fixes` to history, and clear the attribution. With
  absent or nonmatching attribution nothing is refunded. A historical
  "rescue began on this failure" flag is never enough to refund a rescue.
  Apply spec 101 AC-5 as already limited by spec 006 AC-1's maintainer
  amendment: **only a block returned by the rescue's own first run**, with
  `rescueRun && rescueFirstRun` at the blocking transition, returns that
  rescue counter and ends its `rescueOn`; its history additionally says
  `and the rescue spent on main's failure`. Once that first run finishes,
  a later verify block or block in a subsequent round returns fixes only,
  even if the rescue began on exactly this failure. Keep the rescue in
  effect on its branch and its ledger, with `rescues` unchanged, across
  release and resume. This spec introduces no first-run blocking verdict
  on the issue track; its normal main-red blocks occur in verify after
  the run finished. Existing first-run verdict refunds on the other
  tracks remain unchanged. `replans`, `specRevisions` and `attempt` are
  never changed by a block.
- AC-6. **The loop resumes when main's check clears or main moves.**
  Given a `blocked/<issue>.json` record whose `main_green` condition
  carries `tests`, when a tick tests it, then spec 404 AC-7's label release
  applies first, unchanged. Otherwise, at most once per `BLOCK_RECHECK_S`
  per record, read origin/main's current SHA and main's HIL result as AC-1
  does. The condition holds if the current SHA differs from the recorded
  `condition.main_sha`, independently of the HIL result. Thus a main move
  that triggers no HIL run still releases the block, as spec 060 AC-7 asks.
  At an unchanged SHA it holds if the applicable HIL check passed, or a
  valid completed failing result names failed tests with no name in common
  with the condition's tests. An unknown read, absent run, invalid output
  or failure with no test names does not establish that the check cleared;
  with no established main move, retry at the next interval. Given the
  condition holds, resume as spec 060 AC-7 and AC-8 (`rebase_push`, then
  `verify`). An unchanged PR head gets a fresh HIL run via the gate's
  judged mechanism. A main_green record without tests keeps its current
  condition test, including release on a main move. Resume is not
  permission to merge unchecked; a changed head gets its pre-fix re-run,
  while an unchanged head keeps AC-4's already-consumed allowances.
- AC-7. **Nothing is skipped.** Given any path of AC-2 to AC-6, then the
  chain reaches review only after a verify in which every required check is
  green and, for a firmware PR, the board gate returns `pass` on the PR's
  head (a non-firmware PR has no board gate). No criterion
  here makes a check optional, changes `required_checks`, or merges on a
  failed or absent result.
- AC-8. **The cases end to end.** Tests that drive the loop, the machine and
  the driver against the mocked GitHub API show, for an issue-track firmware
  PR:
  - (a) the PR's `hil` fails `relay-traffic`, main's last run failed
    `relay-traffic` and `relay-reconnect`: the first verify waits for the
    re-run and the adapter runs no stage; with the re-run failing
    `relay-traffic` again the chain blocks with `tests: ["relay-traffic"]`,
    one finding is queued, the mock received one re-run of main's run, and
    the adapter ran no `fix`; after main's run passes, a tick resumes the
    issue and with `hil` green the chain reaches `review`;
  - (b) the same, with the re-run passing: `review`, no block, no `fix`;
  - (c) the PR's `hil` fails `provision-claim-push` twice on one head while
    main's last run failed `relay-traffic`: one re-run, then one `fix` with
    today's input, and no block;
  - (d) the PR's `hil` fails with main's last run passed: one re-run, then
    the `fix`;
  - (e) two charged fixes for `relay-traffic`, followed by pending checks
    on the new head, a failed HIL result, its re-run wait and another
    failure now shared with main: attribution survives both waits and the
    block returns the two fixes. Repeat with a rescue begun on this same
    failure whose first run already finished, and with a rescue in effect
    before the failure: both keep `rescues` unchanged and the rescue on
    its branch through the block, ledger release and resume. In the rescue
    cases two charged rounds within its reset budget return `fixes` to 0;
    pre-rescue fixes are not subtracted from another budget. Keep the
    existing first-rescue-run out-of-scope refund test on spec/design
    tracks, and pair it with a later-round block that returns fixes only;
  - (f) `test` fails while main's latest `test` passed: one failed-jobs
    re-run through actions: write, then a fix if it fails again, or review
    if it passes and all other gates pass. With main's `test` failed, the
    first failure still re-runs, a second failure blocks, queues one
    finding, and spends no fix/rescue. Test label and `MAX_BLOCKS` cases:
    the first failure still re-runs; on the second, the label bypasses
    comparison and the block bound bypasses the block. Test unchanged fix
    head (no second re-run), changed head (fresh re-run), and required
    then HIL failure on one head (one re-run for each check);
  - (g) an older passing push and a newer default non-soak dispatch on
    main failing `relay-traffic`: (a) blocks on the dispatch's run id.
    Reverse the conclusions: the newer passing dispatch prevents a block
    and releases an existing one without a main move. A newer soak or
    differently named dispatch does not replace the applicable result.
    Runs sharing a SHA and re-run attempts are joined by identity, not
    conflated; the latest applicable invalid summary gives unknown main;
  - (h0) main's HIL run was on A, a documentation commit advanced
    `origin/main` to B without a HIL run, and the PR fails the same test
    twice: the block records `main_sha` B and `run_sha` A, and the next
    tick at B does not release it by the SHA test;
  - (h) the block of (a), main's SHA advances without any new HIL run, and
    the old failed HIL result is still latest: a tick resumes with
    rebase_push then verify. Separately test an unchanged SHA with a
    passing re-test (resumes), and an unchanged SHA with the same failed
    result, missing/invalid output or failed reads (stays blocked);
  - (i) completed HIL output is invalid and its details_url, as the
    producer now emits it (test `createCheck`'s request body in
    `tools/hil/` with the three environment variables set and unset, and
    feed the scheduler a check built from that body), identifies the
    producing workflow: first failure waits, the next gate asks for its
    judged re-run, a refusal is retried and an accepted request persists
    rerun_at. Re-reading the old invalid result remains pending and sends
    no duplicate accepted request. A fresh invalid failed check after the
    re-run reaches a fix, not a second pre-fix re-run; a fresh passing
    result can reach review. Missing workflow metadata stays pending with
    the logged reason and the pending-check bound, never a false pass.
    Run the spec/design invalid-result case too: its behaviour is unchanged.

  Case (a) fails on the tree before the change (the adapter runs a `fix`).
  Unit tests of the machine cover AC-2, AC-4 and AC-5 clause by clause, the
  driver's tests AC-1's cases and AC-3's `retest_main`, the loop's tests
  AC-6.

## 4. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`: verifyEvent puts the PR's tests and
  main's HIL result on the event (AC-1); retestMain re-runs main's HIL run
  (AC-3).
- `tools/scheduler/src/chain/machine.ts`: verifyChecks takes the per-check
  re-run step before either a required-check or HIL block/fix on the issue
  track (AC-2 to AC-4); checkFixes attribution, budget resets and refunds
  that keep established rescues (AC-5).
- `tools/hil/src/check.ts`, `tools/hil/src/cli.ts`: the producer sets the
  check's `details_url` to the producing workflow run (AC-4); tests in
  `tools/hil/test/` pin the posted body.
- `tools/scheduler/src/chain/types.ts`: the event's hilTests and mainHil;
  tests, main_run and run_sha on the main_green condition (the blocked
  record's schema with them); checkFixes and per-head
  checkReruns on the state.
- `tools/scheduler/src/service/loop.ts`: the test of a main_green condition
  that carries tests (AC-6).
- `tools/scheduler/src/github/client.ts`: the read of completed applicable
  push/dispatch runs on main, pagination and exact workflow/check identity.
- `tools/scheduler/src/firmware/`: the track-aware gate and persisted judged
  re-run path for invalid output, resolving details_url without a parsed
  result; helper for failed test names and main-result applicability as
  needed (AC-1 and AC-4).
- `tools/scheduler/src/`: any other reader of the main_green condition or of
  the claim's state that the new fields make the typecheck name (the
  blocked record, the console's state). The implementation's description
  names each such file.
- `schemas/scheduler/`: the claim, the blocked record and the event schemas
  that hold the new fields, regenerated or edited as the schema tooling
  does.
- `tools/scheduler/test/`: new cases for AC-1 to AC-8, in new files or
  beside the tests of spec 404 and of the firmware gate;
  `tools/scheduler/test/helpers/`: mocked completed push and dispatch runs
  on main, soak/differently named exclusions, run-attempt/check identities,
  invalid summaries and HIL summaries with named failed tests.
- Written in this spec's PR and not changed by the implementation: the
  marks on specs 001, 060, 070, 101, 126, 404 and 405, and this spec's
  bullet in the parent design.

The tests that pin what changes. The spec stage searched the scheduler's
tests for spec 404, `hilRun`, `hilJudged` and the board gate. In
`tools/scheduler/test/chain.test.ts`, the cases of "chain: hilJudged (spec
405 AC-1)" send a failed event with `hilRun` at `verify`; where one of them
asserts that the fix follows the first failure of a head on the issue track,
AC-4 makes that false and the case is rewritten to expect the re-run step
first. The spec 404 cases there that assert immediate block or fix on the
first failed required check now expect the re-run and wait first; after
that re-run their existing block/fix assertions still apply. Add AC-5's
matching attribution cases rather than assuming it is always null. In
`tools/scheduler/test/driver-404.test.ts`, a case that asserts a HIL
failure's event carries nothing of main is changed by AC-1.
`tools/scheduler/test/e2e-firmware.test.ts`,
`tools/scheduler/test/firmware-driver.test.ts` and
`tools/scheduler/test/firmware.test.ts` hold worlds with a failed HIL
result; a world that goes from a counted HIL failure straight to a fix on
the issue track now sees the re-run first, and the implementation changes
it and names it in the PR's description. The spec stage did not read those
three files case by case.

Everything under tools/scheduler/ is a sensitive path, so the security
review applies to the implementation PR. Everything under tools/hil/ is a
sensitive path too (the harness handles the rig's WiFi passphrase and the
stub's TLS key), and the implementation changes it: the two producer files
and the tests named in the bullet above, to add the check's `details_url`
from three GitHub Actions environment variables that hold no secret. That
change is in scope and the security review reads it; nothing else under
tools/hil/ changes, and .github/ and agents/ are not changed. The change adds a route that spends no bound, held to `MAX_BLOCKS`,
and one pre-fix re-run per check per head; it skips no check (AC-7). It
adds reads of GitHub the App can already make and re-runs through
`actions: write`, which it already uses. It does not change the sensitive-path list, the
security review's criteria or instructions, what routes a sensitive diff to
the security review, that both reviews must approve, or that a sensitive
path must be listed in the spec.

## 5. Verification

- The tests of section 4 are part of `pnpm test`, so CI's required `test`
  check on the implementation PR carries AC-1 to AC-8, and the package's
  typecheck in the same check carries the new fields.
- The implement stage runs case (a) of AC-8 on its tree before the change
  and reports in the PR's description that it fails there. The review reads
  that report as a claim; the case's own assertions hold AC-2 and AC-4.
- The review, by reading the PR's head and diff: in `verifyChecks` the
  re-run step for each failed required check or counted HIL failure is
  reached before a main-red block and before `toFix`, on the issue track
  only; the HIL block needs a test name in common, and every main-red block
  needs blocks below `MAX_BLOCKS` and a non-exempt issue;
  a failed or absent read of main's result leaves the event without
  `mainHil`; no path reaches review or merge on a failed or pending check
  or applicable board gate (AC-7); and the list of changed files holds no path outside
  section 4, none under .github/ or agents/, and under tools/hil/ only
  the two producer files of section 4 and test files in its test
  directory.
- Live, by whoever reads the event store and GitHub check runs after deploy
  (the brief's measure): use the start/end timestamps and stage/run ids in
  `run.ended`, including rescue model runs, with the PR check run/attempt
  identities and the recorded main comparison. For each implementation
  head and failed check, identify its **first counted failure with an
  unconsumed pre-fix allowance** and its one pre-fix re-run. No fix or rescue starts
  from that first failure until the re-run has a completed result (or a
  required-check re-run has a recorded refusal under spec 101 AC-2). This
  is not an interval starting at every later failure: a failed re-run with
  green/unknown/nonmatching main is explicitly allowed to start a fix.
  For HIL use hil.result plus the check reads for invalid output, which
  produces no valid hil.result. A fix that pushes a new head begins a new
  head's observation, not an indefinite wait for another old-head result.
- For a second counted failure after that re-run, when main's latest
  applicable completed result fails the same check (and for HIL a test in
  common), no fix or rescue starts for it while that evidence applies,
  **unless** the issue carries the stops-pipeline label or its labels
  could not be read, or blocks has reached MAX_BLOCKS. Record those
  exceptions separately; unknown main is not evidence of main red. Check
  that a non-exempt main-red transition blocks with one filed finding,
  and that a later main move or clearing result resumes verification, not
  an unchecked merge. A failed second HIL run with green main may start
  the fix AC-4 requires, even if the old head never has another result.
  On #446's record the main-red measure would have changed nothing (main
  was green); the first-failure measure would have put one rig run before
  each fix.

## 6. Open decisions

None.
