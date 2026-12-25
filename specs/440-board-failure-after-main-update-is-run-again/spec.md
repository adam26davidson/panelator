# 440. A board failure on a head the scheduler updated from main is run again before it counts

Status: written 2026-12-25 for issue #1775 (a bottleneck of the delivery
reflection, plan #1773); specs derived from the delivery-system design need
no maintainer approval (delivery-system design section 11). Amends
[424-no-fix-or-rescue-for-a-check-failing-on-main](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md)
AC-2 (a second failure in other tests neither blocks nor starts a fix; AC-2
here) and AC-4 (the uncounted failures are filed, and one more re-run is
granted; AC-1 and AC-2 here), each marked in this spec's PR. Spec 424 is
built (issue #1194 closed on 2026-12-24), so the marks are plain and this
spec's build carries them out. Not a correction of a landed spec (spec 200):
spec 424's criteria ask for the present behaviour. No ADR: one state field
and one condition in the machine, reversible in one PR. *(agent's call)*
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the bounds count failures of the work), section 5 ("Firmware and
the test board": firmware PRs wait on the board's check) and section 10
("Small work skips layers": a tooling spec hangs directly off a top design);
[ADR 0013](../../docs/decisions/0013-test-board-gate-before-firmware.md);
[424-no-fix-or-rescue-for-a-check-failing-on-main](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md)
AC-2, AC-4 and AC-7 (one re-run per check per head before a fix or a block);
[405-failed-hil-result-is-judged-once](../405-failed-hil-result-is-judged-once/spec.md)
AC-1 to AC-4 (the judged result, its re-run and `failed_step`);
[403-verified-head-contains-main](../403-verified-head-contains-main/spec.md)
AC-2, AC-4 and AC-5 (the update from `main`, `patch_unchanged` and the
state's `mainUpdate`).

## 1. Goal

Before a merge the scheduler merges `main` into a pull request whose head is
behind it (spec 403). The new head is verified again from nothing, the board
included. When the pull request's own patch is unchanged
(`patch_unchanged` true), the only thing the board run of the new head can
find that the run of the earlier head did not is something `main` brought
in, or a fault of the board or of a test. A failure in one test followed by a
failure in another test on the same head points at the board, not at `main`.

After this spec, on such a head:

1. the first HIL failure is re-run without a fix, as spec 424 already has it
   for every head, and is filed as a finding that names the failed tests;
2. a second failure that fails none of the tests the first failed is not
   counted either: it is filed, and the head gets one more board run;
3. a failure that repeats a test, or a third failed run whatever it fails, is
   judged as today (the comparison with main of spec 424 AC-2, then the fix).

The HIL check stays required: nothing merges without a passing run on the
head.

### What the records show, and what spec 424 already covers (spec stage's reading, 2026-12-25)

Source: `events/2026-12.jsonl` in the scheduler's state directory (the
`hil.result`, `merge.main_update`, `chain.transition` and `run.ended` events
of issues #1114, #1137, #1194 and #1196 on 2026-12-24). Spec 424's
implementation merged at 14:41Z that day (PR #1732).

Issue #1114 (PR #1706). Every `merge.main_update` of the day has
`patch_unchanged` true. Each row is one failed board run:

| Time | Workflow run | Failed test | What followed | Next result of that run |
| --- | --- | --- | --- | --- |
| 02:54Z | 51492039238 | `provision-claim-push` | fix, 17 min, $0.23 | pass, 03:38Z |
| 04:27Z | 51505779003 | `relay-connect` | fix, 13 s, $0.19 | pass, 04:49Z |
| 05:14Z | 51512550630 | `provision-claim-push` | rescue fix, 37 min, $1.42 | pass, 06:12Z |
| 08:16Z | 51534128829 | `reset-button` | rescue fix, 39 s, $0.93 | fail, 09:18Z |
| 09:18Z | 51534128829 | `portal-screen` | rescue fix, 41 s, $0.55 | pass, 10:22Z |
| 10:44Z | 51564997857 | `relay-reconnect` | escalation to plan | (none: the PR was replaced) |

- Five of the six are the first failed run of their head. The four that were
  run again passed on the second run of the same workflow run, which spec 405
  asked for after a fix that pushed nothing. Spec 424 AC-4 covers all five:
  the first counted HIL failure of a head on the issue track is re-run before
  any fix, and no bound counter changes. A head the update produced is a new
  head, so its allowance is unspent.
- The sixth, 09:18Z, is the second run of head `97329963`. It failed
  `portal-screen`, not `reset-button`, and the third run passed. Spec 424
  sends this one to a fix: its AC-4 grants one re-run per check per head and
  then lets AC-2 or the fix decide. This is the case that is left.
- So under spec 424 the day would have had one fix round where it had five
  and an escalation; under this spec, none.

The other three issues the brief names:

- #1137, `reset-button` at 09:03Z, on the head of the update of 08:35Z: a
  first failure, passed on the re-run at 10:04Z. Covered by spec 424.
- #1196, `reset-button` at 13:11Z, on the head of the update of 12:44Z
  (`8605b418`): a first failure, covered by spec 424. The same test failed
  again on that issue at 15:21Z, after spec 424 had landed: no fix followed,
  and the re-run passed at 15:54Z.
- #1194, `identity-created` at 06:58Z on head `39e942ef`: a first failure of
  its head, covered by spec 424 whatever the head. The events read (04:00Z
  to 14:00Z) show no update from main before it, so this spec's finding may
  not have applied to it.

No failure of this list was followed, on its head, by a second failure in
the same test, and the event store has no `chain.transition` that names the
HIL check in `failed_checks` after 14:41Z on 2026-12-24.

What spec 424 does not do, and this spec adds: the further run for a second
failure in other tests, and the finding for each failure that was not
counted. Spec 424 writes a history line and nothing else, so nothing counts
how often each test fails this way.

## 2. Out of scope

- Making the HIL tests steady. The findings of AC-3 are the input to that
  work; issues #1141, #1466 and #1505 hold the known causes.
- A head that is not an update head (below): a first head, a head a fix
  pushed, an update with `patch_unchanged` false, and a claim without
  `mainUpdate`. Spec 424 judges these, unchanged.
- The spec and design tracks, and every check other than the HIL check.
- The update from `main` itself, its hold (spec 439) and how often it runs.
- The fix bound, the rescue, the re-plan and the abandonment themselves. Only
  which HIL failures reach them changes.
- The board gate, the driver's request for a re-run and its record
  (`hilJudged`, `rerun_at`, `hil-rerun`): used as they are.
- `rig`, `bricked` and `absent` results and invalid output: handled before or
  beside a counted failure as today.
- The harness, the HIL workflow and what a result does to the board.

## 3. Acceptance criteria

"Given" states use the fakes of the scheduler's tests. *The HIL check*, *a
counted HIL failure* and *the PR's tests* are those of spec 424 section 3.
*An update head* is the bound head of an issue-track chain whose state's
`mainUpdate` names the bound pull request and that head (its `pr` and `head`)
and has `patch_unchanged` true. *The record* is the state's
`hilUnconfirmed`. *Named* is: joined by `, ` in the result's order, as
`failed_step` is (spec 405 AC-4).

- AC-1. **The first failure on an update head is recorded and filed.** Given
  a verify that counts a HIL failure on an update head and takes the re-run
  step of spec 424 AC-4 for the HIL check (the check is not yet in
  `checkReruns.checks` for the head), then the state, the history, the wait
  and the re-run are as spec 424 AC-4 gives them, and in addition the record
  is `{ head, runs: [tests] }`, with `head` the bound head and `tests` the
  PR's tests (an empty list when the result names none). Given the PR's
  tests are not empty, then the step's actions start with the one `finding`
  of AC-3. Given the head is not an update head, then the step is exactly
  spec 424 AC-4's, no finding is sent and the record is `null`.
- AC-2. **A second failure in other tests gets one more run.** Given a
  verify that counts a HIL failure on an update head whose HIL check is in
  `checkReruns.checks` for the head, and a record for that head whose `runs`
  holds exactly one list, where that list and the PR's tests are both not
  empty and have no name in common, when the machine processes the event,
  then:
  - no fix and no rescue starts, and the chain does not block: spec 424
    AC-2's comparison with main is not made, whatever `mainHil` holds, for a
    labelled issue and at `MAX_BLOCKS` alike;
  - `fixes`, `rescues`, `replans`, `specRevisions`, `attempt`, `checkFixes`,
    `checkReruns` and `blocked` are as they were, and `mainUpdate` stays;
  - `hilJudged` is the id of the failed check run, and the record's `runs`
    gains the PR's tests as its second list;
  - the history gains the entry of spec 056 AC-2 followed by `check <hil>
    failed <tests> on this head, which failed <earlier> before and differs
    from an approved head only by the update from main; one more run
    requested`, with `<tests>` the PR's tests and `<earlier>` the first
    list, both named;
  - the actions are the one `finding` of AC-3, then a wait of
    `PENDING_WAIT_S` at `verify`.

  The next verify finds the judged result still the head's latest, and the
  board gate asks for the re-run of its workflow run as it does for any
  judged result (spec 405 AC-2, spec 361): the request is repeated until
  GitHub accepts it, `rerun_at` prevents a second accepted one, and the wait
  is bounded by spec 006 AC-17. The gate and the driver do not change.
- AC-3. **The finding names the tests.** The `finding` action of AC-1 and
  AC-2 has the `stage` that the finding of spec 424 AC-3's block has, and
  the finding `{ what: "HIL check <hil> failed <tests> on a head whose patch
  passed it before the update from main", where: "PR #<n> head <head>, HIL
  check run <id>", evidence: <the failing lines of the history entry>,
  noticed_how: "verify of PR #<n> on the issue track, after the scheduler's
  merge of origin/main <main_sha>" }`, where `<tests>` is the PR's tests,
  named, `<head>` the bound head, `<id>` the failed check run's id and
  `<main_sha>` the `main_sha` of `mainUpdate`. It carries no
  `stops_pipeline` and no `security`. One finding is sent for each failure
  that AC-1 or AC-2 leaves uncounted, at the transition that leaves it
  uncounted, so the `what` texts can be counted by test. No other path of
  this spec sends a finding.
- AC-4. **Every other later failure is judged as today.** Given a verify
  that counts a HIL failure on a head whose HIL check is in
  `checkReruns.checks` for the head, and any of these holds: the PR's tests
  and the record's first list have a name in common; either of the two is
  empty; the record's `runs` already holds two lists (this is the head's
  third failed run); the record is absent, `null` or of another head; or the
  head is not an update head; then spec 424 AC-2 decides and, where it does
  not block, the fix runs with today's input and today's counting. No
  finding of AC-3 is sent, and the record is left as it is. So on one head
  at most two HIL failures go uncounted, and a test that fails twice on the
  head is acted on at its second failure.
- AC-5. **The record's life.** `hilUnconfirmed` is an optional
  `{ head: string; runs: string[][] }` or `null` on the chain state. It is
  kept through pending verifies, the waits of AC-1 and AC-2 and a restart.
  It is read only while its `head` is the bound head. It becomes `null` on a
  `main_update` event (the head is new) and wherever the machine removes
  `mainUpdate` (spec 403 AC-5: a fix, a head moved by anything else, a
  review that does not approve, another track, an end of the chain).
  `schemas/scheduler/claim.json` accepts the field with that shape, `null`
  and its absence, and refuses any other value; a claim written before this
  spec has no record, and its next failure after the re-run of spec 424 is
  judged by AC-4.
- AC-6. **Nothing is skipped.** Given any path of AC-1 to AC-4, then the
  chain reaches review or merge only after a verify in which every required
  check is green and the board gate returns `pass` on the bound head, as
  spec 424 AC-7 says. No criterion here makes the HIL check optional,
  changes `required_checks`, reuses the result of the earlier head, or
  counts an uncounted failure as a pass.
- AC-7. **Documented.** `tools/README.md` says, where it describes the
  scheduler's re-runs of HIL results, that on a head that differs from an
  approved head only by the scheduler's update from main with the patch
  unchanged, a second failed run that fails none of the tests the first
  failed is run once more without a fix, that a repeated test or a third
  failed run goes to the fix as any failure does, and that each failure left
  uncounted is filed as a finding naming its tests.
- AC-8. **The cases end to end.** Tests that drive the machine and the
  driver against the mocked GitHub API show, for an issue-track firmware PR
  at `verify` on an update head (the case may start from a claim whose state
  carries `mainUpdate` for the bound head with `patch_unchanged` true, as a
  claim saved after the update does, spec 403 AC-5):
  - (a) the HIL check fails `reset-button`, its re-run fails `portal-screen`,
    the next re-run passes: the chain reaches `review`, the adapter ran no
    `fix`, `fixes` and `rescues` are as at the start, the mock received two
    re-runs of the workflow run, and two findings were appended whose `what`
    names `reset-button` and `portal-screen` in that order;
  - (b) the HIL check fails `reset-button` and its re-run fails
    `reset-button` and `portal-screen`: one `fix` with today's input, one
    finding (the first failure's), one re-run;
  - (c) the same as (b) with main's last run failing `reset-button`: the
    chain blocks as spec 424 AC-2 has it, with no `fix`;
  - (d) three failed runs in three different tests: two findings, two
    re-runs, then one `fix`;
  - (e) the same two failures as (a) on a claim whose `mainUpdate` has
    `patch_unchanged` false, and on one without `mainUpdate`: one re-run,
    then a `fix` at the second failure, and no finding.

  Case (a) fails on the tree before the change: the adapter runs a `fix`
  after the second failure. Unit tests of the machine cover AC-1, AC-2, AC-4
  and AC-5 clause by clause.

## 4. Design notes (agent's calls)

- **Why the head's earlier pass needs no new record.** `mainUpdate` is set
  only when the claim held completed approvals of the earlier head (spec 403
  AC-5), a head is reviewed only after a verify in which the board gate
  passed on it (spec 424 AC-7), and the gate applies to a pull request by the
  paths it changes, which an unchanged patch leaves the same. So an update
  head whose HIL check fails is a head whose patch passed the board before
  the update. `mainUpdate` is removed by exactly the events after which this
  no longer holds, so the spec reads it and adds no second copy.
- **Why a second failure in other tests is not counted.** The brief says a
  second failure in the same step is judged as today and leaves the other
  case open. The record decides it: #1114's head `97329963` failed
  `reset-button`, then `portal-screen`, then passed. And a fix that changes
  nothing is followed by spec 405's re-run of the same head anyway, so the
  further run costs no board time that the present path saves; it only
  leaves out the fix run in between ($0.55 to $1.42 on the strong tier in
  that record) and its count toward the rescue and the escalation.
- **Why two, and why "a test in common".** One further run is the bound
  because the rig runs one job at a time and three failed runs of one head
  in three tests say the board is too unsteady for more runs to settle
  anything: a fix run then at least records what it saw. A test in common
  with the first failure is the evidence that the failure is not chance, and
  it is the comparison spec 424 already uses against main. A result without
  test names cannot be compared, so it is never left uncounted a second
  time.
- **Why the comparison with main waits too.** A second failure in other
  tests that main's last run shares would block today. It gets its further
  run first: if that run passes there was nothing to block on, and if it
  fails the block of spec 424 AC-2 follows one run later.
- **Why a finding at the failure, not at the later pass.** The brief asks
  for each such failure to be recorded with its step. Filing at the
  transition needs no state carried to a later verify and cannot be lost
  with a head that is replaced first. The text says what was seen (a failure
  on a patch that had passed), not that the test is flaky: a failure that
  then repeats is acted on by AC-4, and the reader of the findings has the
  check run to follow.
- **What it costs.** At most one board run per update head more than spec
  424 allows, and only after two failures in different tests. One finding
  per uncounted failure: on the record of 2026-12-24 that is six for #1114
  and one each for #1137 and #1196.

## 5. Interfaces and files

Source:

- `tools/scheduler/src/chain/machine.ts`: `verifyChecks` writes the record
  and sends the finding at spec 424 AC-4's re-run step on an update head
  (AC-1, AC-3), takes the step of AC-2 before the comparison with main, and
  otherwise goes on as today (AC-4); the `main_update` case and the place
  where `transition` removes `mainUpdate` set the record to `null` (AC-5).
- `tools/scheduler/src/chain/types.ts`: `ChainState` gains the optional
  `hilUnconfirmed` (AC-5).
- `tools/scheduler/src/`: any other reader or writer of the claim's state
  that the typecheck names for the new field. The implementation's
  description names each such file. The driver's verify, the board gate and
  the re-run request are expected to stay as they are: the event already
  carries `hilTests` and `hilRun`, and the driver already applies a
  `finding` action.
- `schemas/scheduler/claim.json`: the chain state admits `hilUnconfirmed`
  (AC-5).
- `tools/README.md` (AC-7).

Tests:

- `tools/scheduler/test/`: new cases for AC-1 to AC-5 and AC-8, in new files
  or beside the tests of spec 424 (the machine's cases, the cases that drive
  the driver with the firmware fakes, and the file that validates claims
  against the schema, for a state with the record, with `null`, without the
  field and with a malformed one).
- `tools/scheduler/test/helpers/`: only if a fake cannot yet give three
  check runs on one head or a claim at `verify` that carries `mainUpdate`.

The tests that pin what changes. The spec stage searched every test file
under tools/ for spec 424 and its AC-2 and AC-4, for `mainUpdate` and
`main_update`, and for `hilRun` and `hilTests`. The cases of spec 424 (in
the scheduler's chain-424, e2e-424, firmware-driver, driver-404 and chain
test files) run on states without `mainUpdate`, so AC-4 here leaves them as
they are. Of the eleven test files that name `mainUpdate` or `main_update`,
only the chain test file also sends a HIL failure, and the search found no
case there that does both in one state. So no existing assertion was found
that becomes false; if the implementation finds one, it changes it and
names it in the PR's description.

Every path above under tools/scheduler/ is a sensitive path, so the security
review applies to the implementation PR. The change adds no outbound call
site, no command and no listener, and no new kind of request to GitHub: the
further re-run goes through the board gate's existing judged path. It skips
no check (AC-6). tools/hil/, agents/ and .github/ do not change, and neither
do the sensitive-path list, the security review's criteria or what routes a
diff to that review.

Written in this spec's PR and not changed by the implementation: the marks
on spec 424 and this spec's bullet in the parent design.

## 6. Verification

- The tests of section 5 are part of `pnpm test`, so CI's required `test`
  check on the implementation PR carries AC-1 to AC-6 and AC-8, and the
  package's typecheck in the same check carries the new field. The
  implement stage runs `pnpm test:affected`, which runs the whole
  `pnpm test` for this diff because it touches schemas/.
- The implement stage runs case (a) of AC-8 on its tree before the change
  and reports in the PR's description that it fails there. The review reads
  that report as a claim; the case's own assertions hold AC-1 to AC-3.
- The review, by reading the PR's head and diff: in `verifyChecks` the step
  of AC-2 is reached only on the issue track, only for the HIL check, only
  on an update head and only with a record of one list for the bound head;
  it comes before the comparison with main and before the fix; no path
  through it reaches review or merge on a failed or pending check (AC-6);
  the record is set to `null` where `mainUpdate` is removed and on a
  `main_update` event (AC-5); `tools/README.md` says what AC-7 asks; and the
  list of changed files holds no path outside section 5 and none under
  tools/hil/, agents/ or .github/.
- The measure afterwards, read from the event store and the findings by the
  delivery reflection and not by this PR's review: after a
  `merge.main_update` with `patch_unchanged` true, no `fix` run of that
  issue starts while the head is unchanged unless two `hil.result` events
  of that head failed a test in common or three of them failed; no chain
  goes to plan or spec with HIL failures in more than two different tests
  on update heads; and the findings of AC-3 give, by their `what`, a count
  for each test.

## 7. Open decisions

None.
