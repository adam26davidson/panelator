# 424. A `hil` failure on an implementation PR is re-run once before any fix, and blocks on main when main's last `hil` run fails the same test

Status: written 2026-12-24 for issue #1194, from the design
`docs/designs/strong-tier-spend-per-merged-issue.md` (part 4 of its section 4).
It marks
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-1 (by AC-1), AC-2 (by AC-2), AC-3 (by AC-4) and AC-7 (by AC-6);
[101-out-of-scope-check-failure-costs-nothing](../101-out-of-scope-check-failure-costs-nothing/spec.md)
AC-5 (by AC-5);
[126-main-red-block-bound-and-pending-main-read](../126-main-red-block-bound-and-pending-main-read/spec.md)
AC-3 (by AC-6); and
[404-main-red-blocks-implementation-pr](../404-main-red-blocks-implementation-pr/spec.md)
AC-1 (by AC-1), AC-2 (by AC-5) and AC-4 (by AC-4). All four specs are built,
so the marks are plain.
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

No fix round and no rescue is spent on a `hil` failure that the pull
request's diff cannot have caused. Two rules do it, both on the
implementation track:

1. A counted `hil` failure is re-run once per head before any fix starts.
2. When the re-run fails too, and main's latest completed `hil` run fails one
   of the same tests, the chain blocks on main as spec 060 blocks, returns the
   fix rounds and the rescue it had spent on that failure, and resumes when
   main's `hil` run no longer fails those tests.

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
What is left for this spec is the `hil` failure with outcome `fail`.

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
checks the comparison stays by name, as spec 404 decided: `test` cannot pass
on a PR while it is red on main's head.

*(agent's call)* **One re-run per head before the first fix, for `hil` only.**
The brief asks whether one re-run is enough, from how often #446's failing
heads passed on a re-run. The record cannot give a rate: no head of #446 was
re-run. What it gives is this. A `hil` run took 16 to 29 minutes of the rig
and no agent run; the fix that followed each failure cost $0.37 to $2.72 on
Fable while the rescue was in effect. `reset-relay` failed on single heads
of three different PRs (#444, #995, #446) within two days while main passed,
which is what a flake looks like. Four of #446's five failures were its own
test and would have failed again, each costing one rig run before the same
fix. One re-run is the bound because the rig runs one job at a time, and the
rig's own failures already have their own bound of three. The required
checks on the issue track keep spec 404 AC-4 (no re-run): this issue's
record is of `hil` alone, and spec 404's reason stands for `test`.

*(agent's call)* **The re-run comes before the block too.** Main's latest
`hil` run can be hours old and on an earlier commit, so "main fails this
test" is weaker evidence than a red required check on main's head. The PR's
re-run costs nothing and a pass ends the matter. A required check red on
main's head still blocks at once (spec 404 AC-2), since a re-run cannot pass
there.

*(agent's call)* **The block re-runs main's failed run once.** A `hil` run
on main starts only on a push that touches the firmware paths. A flake in
main's last run would otherwise hold every PR that fails the same test until
such a push. So the block asks GitHub to re-run main's failed run, as spec
398 re-tests a stale result, and the finding it files is the path for a
failure that is real.

None of these is costly to reverse (one branch in the machine, one read in
the driver, one test in the loop), so no ADR is recorded.

## 2. Out of scope

- Making the `hil` tests steady: issue #1141's.
- The required checks on the issue track: spec 404 stands, with no re-run
  and the comparison by name. Only what a `main_green` block returns changes
  for them (AC-5).
- The spec and design tracks: unchanged, whatever check fails.
- A `hil` result with outcome `rig`, `bricked` or `absent`, a result the
  chain already acted on, the board block and the missing-workflow block
  (specs 070, 276, 295, 361 and 405): unchanged. This spec starts where the
  board gate returns a failed verdict.
- Spec 398's re-test of a stale result and its wait for a run in progress:
  not applied to `hil`. The latest completed run is what is compared.
- `MAX_BLOCKS`, the block's record and slot, the stops-pipeline label and
  who sets it.
- What `tools/hil/` writes, the `hil` workflow and its triggers: unchanged.
- What a review, a plan and a window cost: the sibling specs.

## 3. Acceptance criteria

"Given" states use the fake harness, the mocked GitHub API and the recorded
worlds of the scheduler's tests. *The HIL check* is `firmware.hil_check`
(`hil`). *A counted HIL failure* is a verify in which the board gate returns
`{ hil: "failed" }` and the required checks did not fail. *The PR's tests*
are the names of the failed tests in that result (what `failedTests` reads),
as a list; empty when the result names none. *Main's HIL result* is the
latest completed run of `firmware.hil_workflow` on branch `main` with event
`push`, read with its HIL check run's summary: its run id, its commit, its
conclusion and its failed tests. *The same way* holds when main's HIL result
did not pass and its failed tests and the PR's tests have a name in common.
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
  driver cannot make never blocks a chain. The read is one request for the
  latest completed `push` run on `main` and one for that commit's HIL check
  runs; it does not list the workflow's whole history. On the spec and
  design tracks the event is as today.
- AC-2. **Main failing the same test blocks the chain, after the re-run.**
  Given a `checks` event of a counted HIL failure on the issue track whose
  head has had its re-run (AC-4), with `mainHil` failing the same way and
  blocks below `MAX_BLOCKS`, when the machine processes it, then no fix and
  no rescue starts; the history gains the entry of spec 056 AC-2 followed by
  `check <hil> also fails <tests> on origin/main's last run <run_id>
  (<sha>); blocked until main's run passes them`, where `<tests>` are the
  names in common; and the step is the block of AC-3. Given blocks at or
  above `MAX_BLOCKS`, then the fix runs with the history line of spec 126
  AC-1, as spec 404 AC-3 has it for a required check. Given `mainHil`
  passed, or fails only other tests, or names no test, or is absent, then
  the chain does not block and AC-4 decides.
- AC-3. **The block.** Given AC-2 blocks, then the condition is `{ kind:
  "main_green", check: <hil>, main_sha: <sha>, tests: <names in common>,
  main_run: <run_id> }`, `blocks` is one higher, and the actions are, in
  order: one `finding` (`what: "HIL check <hil> fails <tests> on
  origin/main's last run and on an implementation PR"`, `where:
  "origin/main <sha>, workflow run <run_id>"`, `evidence` the history
  entry's failing lines, `noticed_how: "verify of PR #<n> on the issue
  track"`, `stops_pipeline: true`), one `comment` on the issue saying that
  the HIL check fails the named tests on this PR and on main's last run, that
  the chain spends no fix on it and waits for main's run to pass them, and
  that the failure has been filed (no @-mention), one `retest_main` for the
  HIL check on `<sha>`, and `{ type: "block", condition }`. The driver
  applies `retest_main` for the HIL check by re-running workflow run
  `<run_id>` through `actions: write`; a refusal is logged and is not an
  error of the step. The finding is sent once per block. The record, the
  freed slot and the worktree are spec 060 AC-4's.
- AC-4. **One re-run per head before the fix.** Given a `checks` event of a
  counted HIL failure on the issue track, with `state.checkRerun` not equal
  to the PR's head, when the machine processes it, then no fix starts and no
  counter changes: `checkRerun` is set to the head, `hilJudged` is set to
  the failed check run as today, the history gains the entry of spec 056
  AC-2 and `check <hil> failed; re-run requested once`, and the step is a
  `wait` of `PENDING_WAIT_S` with the stage still `verify`. The re-run
  itself is the one the board gate already asks for a result the chain has
  acted on (cause `judged`), repeated until GitHub accepts it; the machine
  needs no new action for it. This holds whatever `mainHil` says, and for a
  labelled issue too. Given the re-run's result passes, then review runs as
  for any green verify. Given a counted HIL failure with `checkRerun` equal
  to the head, then AC-2 decides, and where it does not block the fix runs
  as today, with the same input. `checkRerun` is cleared by a new head only
  (a fix, an implement run or a rebase that pushes one), as spec 101 AC-3
  has it; a fix that returns the head unchanged brings no second re-run of
  this kind. A failed required check on the issue track takes no re-run, as
  spec 404 AC-4 says.
- AC-5. **The block returns what the failure spent.** The state gains
  `checkFixes: { check, tests, fixes, rescued } | null`. Given verify starts
  a fix for a failed check on the issue track, then `checkFixes` counts it:
  one more when it names the same check and, for the HIL check, a test in
  common with `tests`; otherwise it starts again at `{ check, tests, fixes:
  1, rescued: false }` (`tests` null for a required check). Given a rescue
  begins while the pending fix input is that failed check's, then `rescued`
  is true. Given a verify whose checks did not fail, or a `stage_ok` of
  `implement`, then `checkFixes` is null. Given a `main_green` block on the
  issue track (AC-2's, or spec 404 AC-2's) whose check is `checkFixes.check`
  and, for the HIL check, whose tests share a name with `checkFixes.tests`,
  then `fixes` is lowered by `checkFixes.fixes`, not below 0; when `rescued`
  is true the `rescues` counter is one lower, not below 0, and that rescue
  is no longer in effect, as spec 101 AC-5 returns one; the history gains
  `block: returned <n> fixes and the rescue spent on main's failure` or
  `block: returned <n> fixes`; and `checkFixes` is null. Given `rescued` is
  false, then a rescue in effect on the branch stays in effect across the
  block and its counter is unchanged. Given `checkFixes` is null or names
  another check, then nothing is returned and no line is added. `replans`,
  `specRevisions` and `attempt` are never changed by a block.
- AC-6. **The loop resumes the block when main's HIL result no longer fails
  those tests.** Given a `blocked/<issue>.json` record whose `main_green`
  condition carries `tests`, when a tick tests it, then the loop reads
  main's HIL result as AC-1 does, at most once per `BLOCK_RECHECK_S` per
  record, and the condition holds when that result passed or its failed
  tests share no name with the condition's `tests`. A failed read, or no
  run, does not hold and is tried again at the next interval. Spec 404
  AC-7's release by the label applies first, unchanged. Given it holds, then
  the resume is spec 060 AC-7 and AC-8's (`rebase_push`, then `verify`), and
  a head the rebase did not change gets a fresh HIL run by the board gate's
  `judged` re-run. A `main_green` record without `tests` is tested as today.
- AC-7. **Nothing is skipped.** Given any path of AC-2 to AC-6, then the
  chain reaches review only after a verify in which every required check is
  green and the board gate returns `pass` on the PR's head. No criterion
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
  - (e) a chain with `fixes` 2 and a rescue begun on a `hil` failure of
    `relay-traffic`, then (a)'s block: the ledger shows `fixes` 0 and
    `rescues` one lower; and the same with the rescue in effect before the
    first `hil` failure: `rescues` unchanged and the rescue still in effect.

  Case (a) fails on the tree before the change (the adapter runs a `fix`).
  Unit tests of the machine cover AC-2, AC-4 and AC-5 clause by clause, the
  driver's tests AC-1's cases and AC-3's `retest_main`, the loop's tests
  AC-6.

## 4. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`: verifyEvent puts the PR's tests and
  main's HIL result on the event (AC-1); retestMain re-runs main's HIL run
  (AC-3).
- `tools/scheduler/src/chain/machine.ts`: verifyChecks takes the re-run step
  and the block for a counted HIL failure on the issue track (AC-2 to AC-4);
  checkFixes and what a main_green block returns (AC-5).
- `tools/scheduler/src/chain/types.ts`: the event's hilTests and mainHil;
  tests and main_run on the main_green condition; checkFixes on the state.
- `tools/scheduler/src/service/loop.ts`: the test of a main_green condition
  that carries tests (AC-6).
- `tools/scheduler/src/github/client.ts`: the read of the latest completed
  push run of a workflow on main.
- `tools/scheduler/src/firmware/`: a helper that turns a HIL check run into
  the list of failed test names, beside failedTests, if the implementation
  needs one.
- `tools/scheduler/src/`: any other reader of the main_green condition or of
  the claim's state that the new fields make the typecheck name (the
  blocked record, the console's state). The implementation's description
  names each such file.
- `schemas/scheduler/`: the claim, the blocked record and the event schemas
  that hold the new fields, regenerated or edited as the schema tooling
  does.
- `tools/scheduler/test/`: new cases for AC-1 to AC-8, in new files or
  beside the tests of spec 404 and of the firmware gate;
  `tools/scheduler/test/helpers/`: the mocked route for the latest push run
  on main and a HIL summary with named failed tests, where the helpers do
  not offer them.
- Written in this spec's PR and not changed by the implementation: the
  marks on specs 060, 101, 126 and 404, and this spec's bullet in the
  parent design.

The tests that pin what changes. The spec stage searched the scheduler's
tests for spec 404, `hilRun`, `hilJudged` and the board gate. In
`tools/scheduler/test/chain.test.ts`, the cases of "chain: hilJudged (spec
405 AC-1)" send a failed event with `hilRun` at `verify`; where one of them
asserts that the fix follows the first failure of a head on the issue track,
AC-4 makes that false and the case is rewritten to expect the re-run step
first. The spec 404 cases there build a failed required check and stay true
(AC-5 returns nothing while `checkFixes` is null). In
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
review applies to the implementation PR. tools/hil/ and .github/ are not
changed. The change adds a route that spends no bound, held to `MAX_BLOCKS`,
and one re-run per head; it skips no check (AC-7). It adds two reads of
GitHub the App can already make and one re-run through `actions: write`,
which it already uses. It does not change the sensitive-path list, the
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
  re-run step for a counted HIL failure is reached before the comparison
  with main's result and before `toFix`, on the issue track only; the block
  is reached only with a test name in common and blocks below `MAX_BLOCKS`;
  a failed or absent read of main's result leaves the event without
  `mainHil`; no path sets a stage past `verify` from a failed or pending
  board gate (AC-7); and the list of changed files holds no path outside
  section 4 and none under tools/hil/, .github/ or agents/.
- Live, by whoever reads the event store after deploy (the brief's measure):
  for an implementation PR, no `run.ended` of stage `fix` starts between a
  `hil.result` with outcome `fail` on the PR's head and the next
  `hil.result` of that head, and none starts while main's latest `hil.result`
  of kind `main` fails a test the PR's result fails. On #446's own record
  the second half would have changed nothing (main was green); the first
  would have put one rig run before each fix.

## 6. Open decisions

None.
