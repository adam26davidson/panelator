# 516. A fix owed for a failed check goes back to verify when the head has moved since the failure

Status: written 2026-12-26 from the delivery-system design for issue #1600;
specs derived from that design need no maintainer approval (design section
11). Amends
[006-no-human-stops](../006-no-human-stops/spec.md) AC-1 (a rescue runs the
stuck stage once more) and section 4 (the row "any agent stage | failed,
postponed for quota": waiting, then the same stage). Both units are marked in
this spec's PR (spec 039). Spec 006 is built, so the marks are plain and this
spec's build carries them out.
Class: bug. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (agents resolve every blocker that is not a maintainer's) and
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-1 and section 4 (the
rescue and the postponed stage, amended here);
[149-fix-run-starts-on-pushed-rebase](../149-fix-run-starts-on-pushed-rebase/spec.md)
AC-1 (a fix starts on a rebase the driver pushes first, unchanged);
[169-stage-timeout-retried-before-it-counts](../169-stage-timeout-retried-before-it-counts/spec.md)
AC-1 (unchanged).

## 1. Goal

When a required check fails, verify turns the failure into the fix input
`A required check failed: ...` and keeps it in the chain state as
`pendingFixInput`. Two later steps start a fix with that text unchanged: the
rescue that `escalate` runs after a bound (spec 006 AC-1), and the `start` that
ends a quota wait with `resumeStage: "fix"` (spec 006 section 4). Neither step
checks which head the failure was read on.

The head can move in between, and the scheduler moves it itself. Every fix run
begins with the driver rebasing the branch onto `origin/main` and pushing it,
and `pushRebased` in `tools/scheduler/src/chain/driver.ts` records the pushed
head as `state.pr.head_sha` (spec 149 AC-1). A fix run that then fails, or is
postponed by a usage limit, leaves the chain holding the old failure while the
pull request has a new head whose checks have run or are running.

Issue #905 (PR #1455) shows this. The scheduler's log for the issue reads:

- At 2026-12-21T05:07:17Z verify read the `hil` failure on head 388eea50 and
  the fix loop's bound sent it to a rescue fix.
- That run's rebase pushed bcd2acdf (`rebase-pushed`, 05:07:23Z). The run then
  ended at the weekly limit (429) and the chain waited.
- 36 hours later, at 2026-12-22T17:01:52Z, the `start` resumed the fix with
  the same input. The new run's rebase pushed 1fe9d8c8, and the strong-model
  rescue run was asked to repair a failure of 388eea50, two pushes back. It
  found that bcd2acdf's `hil` run had passed, made no commit and returned the
  head unchanged.

So the chain now records, with the owed check failure, the head verify read it
on. At these two steps, when the pull request's head is no longer that head,
the chain goes back to verify instead of starting the fix. A fix then runs only
if the check fails on the new head, with that head's failure as its input.

## 2. Out of scope

- The first fix after a failure. It is started in the step that reads the
  failure, on the head the failure was read on, and the driver's rebase before
  it (spec 149 AC-1) is unchanged. In #905 the rescue-fallback run of
  2026-12-21T05:07Z was this case. It started on head 388eea50, where the
  failure was read, and only its own rebase made the head bcd2acdf.
- How verify picks the check runs it reads, and #1516 (verify counts one
  failed result twice).
- #1047 (a check that fails the same way on `main`) and the block rules of
  specs 060 and 424, including the `checkFixes` charge, which this spec leaves
  as it is.
- The other steps that start a fix with the owed input:
  - the rerun after a first wall-clock timeout (spec 169 AC-1);
  - a fix resumed after an answer or sent back to decide (`resume` in
    `machine.ts`);
  - a conversation turn (spec 313);
  - a conflict fix (spec 024);
  - a board evidence fix (spec 406).

  The issue names the rescue and the end of a quota wait only. A resumed or
  timed-out run continues work or a session the earlier run left, which going
  to verify would drop.
- Fix inputs that are not a check failure: review findings, scope
  violations, description repairs and escalation questions.
- The driver. tools/scheduler/src/chain/driver.ts is not changed: the machine
  already holds the pushed head in `state.pr.head_sha` when it handles the
  next event.
- The recovery catalog. This spec adds no persistent data store, moves none
  and reclassifies none. The new field is one more property of the chain state
  in the existing claim record, whose dataset and classification are
  unchanged.

## 3. Acceptance criteria

Terms used below:

- **A check-failure input** is a fix input that begins with the line
  `A required check failed:`.
- **The owed fix is stale** in a state when all of these hold:
  - its `pendingFixInput` is a check-failure input;
  - its `pendingFixHead` is a string;
  - `pr` is not null and `pr.head_sha` differs from `pendingFixHead`;
  - `conflictPending` and `conflictRound` are false;
  - `boardEvidenceRun` is not true.

- AC-1. **The failure keeps the head it was read on.** Given a chain in
  `verify` with the pull request's head H, when a `checks` event with
  `status: "failed"` makes a step that sets `pendingFixInput` to a
  check-failure input (the fix of `toFix`, or the rescue `escalate` runs when
  the fix loop's bound is reached), then that step's state has
  `pendingFixHead: H`.
  - A step that leaves `pendingFixInput` as it was keeps `pendingFixHead` as
    it was. This covers a postponement, a rescue or timeout rerun with the
    same text, and the driver's `pushRebased`, which changes only `pr`.
  - A step that sets `pendingFixInput` to null or to a text that is not a
    check-failure input sets `pendingFixHead` to null. This covers `FRESH`,
    the re-plan and spec revision of `escalate`, a fix that returns
    `stage_ok`, a block and a conflict retry.
  - A state with no `pendingFixHead` property, from a claim written before
    this spec, is read as `pendingFixHead: null`.
- AC-2. **The end of a quota wait verifies a moved head first.** Given a
  chain in `waiting` with `resumeStage: "fix"` and `conversation` null, whose
  owed fix is stale, with no held work on the pull request's branch
  (`heldOn(state, branchOf(state))` is null), when the `start` event arrives,
  then no fix run starts. The step's state is:
  - `stage: "verify"`, with the single action `{ type: "verify" }`;
  - `pendingFixInput: null`, `pendingFixHead: null` and `rescueRun: false`;
  - `checkRerun`, `mainRetest`, `pendingSince`, `approvals`, `refusal` and
    `resumeSession` null, with `unchangedWithoutVerdict` and `securityPass`
    false (the fields `headMoved` resets);
  - `history` gaining the one entry
    `fix not started: the check failure it owes was read on <h>, the pull request's head is now <n>; verify reads the new head's checks`,
    where `<h>` is the first 12 characters of `pendingFixHead` and `<n>` the
    first 12 of `pr.head_sha`.

  `fixes`, `rescues`, `specRescues`, `replans`, `specRevisions`, `attempt`,
  `rescueOn`, `rescueFirstRun`, `heldWork` and `checkFixes` are as they were.
  A rescue that was waiting is still in effect for the pull request, so the
  next fix on it runs as the rescue (`run` sets `rescueRun` when
  `rescueActive`). When the owed fix is not stale, or the branch holds held
  work, `start` runs the fix with `pendingFixInput` as before.
- AC-3. **A rescue verifies a moved head first.** Given a step in which
  `escalate` with stuck stage `fix` takes a rescue that would run the fix
  again, with input equal to the state's `pendingFixInput`, in a state whose
  owed fix is stale as AC-1 leaves it for that step, then the rescue is
  spent: `rescues` (issue and design tracks) or `specRescues` (spec track)
  rise by one, and `rescueOn`, `rescueFirstRun: true`, `fixes: 0`,
  `heldWork`, `track` and the history entry `fix: <reason>` are as the rescue
  sets them now. No fix run starts. The step goes to `verify` with the fields
  and the history entry of AC-2, after the `fix: <reason>` entry.

  This covers a failed fix run (`fix` failed) and a failed rescue run while a
  spec-track rescue remains. A rescue taken in the step that reads the
  failure is never stale, since AC-1 gives that step `pendingFixHead` equal to
  the pull request's head, and its fix runs as now. When the owed fix is not
  stale, the rescue runs the fix with the input as before.
- AC-4. **The new head's checks decide.** Given the state AC-2 or AC-3 leaves,
  when verify reads the new head's checks:
  - all green: the chain goes on to review as after any verify, and no fix
    runs;
  - failed: the step is that of AC-1 with the new head's failure text and
    `pendingFixHead` equal to the new head, through the fix loop's gate as for
    any failed check. Under a rescue still in effect, that fix is the rescue's
    run.
- AC-5. **The claim schema knows the field.** `schemas/scheduler/claim.json`
  gives the state the property `pendingFixHead`, typed string or null, with a
  description naming this spec, and does not require it. A claim whose state
  has `pendingFixHead` as a 40-character sha, as null, or not at all
  validates. A claim whose state has it as a number does not.

## 4. Interfaces and files

- `tools/scheduler/src/chain/types.ts`: `ChainState` gains
  `pendingFixHead?: string | null`, with a comment naming this spec (AC-1).
- `tools/scheduler/src/chain/machine.ts` (AC-1 to AC-4):
  - the initial state and `FRESH` set `pendingFixHead: null`;
  - `verifyChecks` gives the state it hands `toFix` `pendingFixHead` equal to
    the pull request's head;
  - every place that sets `pendingFixInput` to null or to a text that is not a
    check-failure input also sets `pendingFixHead: null`;
  - a helper that judges whether the owed fix is stale, and the step that
    AC-2 and AC-3 take instead of the fix. That step reuses `headMoved` on the
    pull request's own head, then clears `pendingFixInput`, `pendingFixHead`
    and `rescueRun` and adds the history entry;
  - the `waiting` case's `start` and `escalate`'s rescue of a stuck fix call
    it.
- `schemas/scheduler/claim.json`: the property of AC-5.
- `tools/scheduler/test/chain-516.test.ts` (new): the machine tests of AC-1
  to AC-4.
- `tools/scheduler/test/schema.test.ts`: the claim validation cases of AC-5.
- `tools/scheduler/test/`: an existing test that asserts a whole state after a
  failed check, with `toEqual` on the state or on the fields AC-1 changes,
  gains `pendingFixHead` there (AC-1). The files that send failed `checks`
  events to the machine, and so may hold such a test, are
  `tools/scheduler/test/chain.test.ts`,
  `tools/scheduler/test/chain-424.test.ts`,
  `tools/scheduler/test/chain-398.test.ts`,
  `tools/scheduler/test/chain-440.test.ts`,
  `tools/scheduler/test/board-wait.test.ts` and
  `tools/scheduler/test/broken-stack.test.ts`. No assertion's meaning changes
  otherwise.

Searches made for the tests this spec changes:

- The test files were searched for spec 006, and their hits for AC-1, AC-27,
  rescue and postpone. The rescue and postponement tests in
  tools/scheduler/test/chain.test.ts build their states with no
  `pendingFixHead`. Examples are "a quota failure in a rescue run postpones it
  without spending it (AC-27)", "a postponed stage_failed in a rescue run
  leaves rescueRun true and every counter unchanged (AC-27)" and "runs a
  postponed fix turn again as the first try, with a rescue in effect on the
  branch (AC-3)". AC-1 reads such a state as null, so these tests hold as
  they are.
- The whole repository was searched for `pendingFixInput`. Outside the test
  files named above, the hits are the machine, the driver, the state type,
  the claim schema, and the earlier specs and plans that describe it.
- The literal of AC-2's history entry is new and no test asserts it.

This spec's own PR writes the marks on specs/006-no-human-stops/spec.md; the
implementation does not change it. tools/scheduler/src/chain/driver.ts is read
only.

## 5. Verification

The suite carries every criterion; CI's required `test` check runs it.

- `tools/scheduler/test/chain-516.test.ts`, through `transition` from
  `tools/scheduler/src/chain/machine.ts`. Heads are 40-character shas: H for
  the failure, H′ for the pull request's head after a pushed rebase.
  - AC-1: a `checks` failure on an issue-track chain in `verify` with head H
    and fixes below the bound gives a `fix` step with `pendingFixHead: H`.
    With fixes at the bound, it gives a rescue fix step with
    `pendingFixHead: H`. A postponement of that fix keeps `pendingFixHead`. A
    `stage_ok` of the fix sets it to null.
  - AC-1, AC-2: a `waiting` state with `resumeStage: "fix"` and the owed fix
    stale, but no `pendingFixHead` property, runs the fix on `start` with
    `fixInput` equal to `pendingFixInput`.
  - AC-2: the #905 sequence. A rescue fix with `pendingFixHead: H` is
    postponed (`stage_failed`, `postpone: true`, `quota: true`). The test
    then sets `pr.head_sha` to H′, as `pushRebased` does, and sends `start`.
    The step is `{ type: "verify" }` only, with `stage: "verify"`,
    `pendingFixInput: null`, `pendingFixHead: null`, `rescueRun: false`,
    `rescueOn` and `rescueFirstRun` unchanged, and the counters of AC-2
    unchanged. The last history entry is AC-2's literal with the first 12
    characters of H and H′.
  - AC-2: with `pr.head_sha` equal to H, `start` runs the fix with the owed
    input. With held work on the pull request's branch, it runs the fix too.
    With `conflictPending: true`, it runs the fix too. With a review-findings
    input and a moved head, it runs the fix too.
  - AC-3: a `fix` stage on the issue track with the owed fix stale and no
    rescue used. A `stage_failed` (not postponed, no timeout) gives
    `stage: "verify"`, `rescues: 1`, `fixes: 0`, `rescueOn: "issue-<n>"`,
    `rescueFirstRun: true`, `rescueRun: false` and the single action
    `{ type: "verify" }`. The history ends with `fix: failed: <reason>` and
    then AC-2's entry. The same on the spec track spends `specRescues`. With
    the head unchanged, the same failure runs the rescue fix with the owed
    input, as before.
  - AC-4: from AC-2's verify state, a green `checks` event goes to review. A
    failed `checks` event with a new log runs a fix whose `fixInput` is the
    new text, with `pendingFixHead: H′` and `rescueRun: true` under the
    rescue still in effect.
- `tools/scheduler/test/schema.test.ts`: AC-5's four claims, three valid and
  one invalid.
- The review, by reading: the list of changed files holds only the paths of
  section 4. `escalate`'s other routes (re-plan, spec revision, abandonment)
  and the `resume` function are unchanged in the diff.
- The implement stage, once, before the change: on `main`, the tests that
  assert the new behaviour fail: AC-2's #905 sequence (the moved head still
  runs the fix on `start`), AC-3's moved-head failure on the issue track and
  on the spec track, and AC-4's tests that start from AC-2's verify state.
  The tests that assert unchanged behaviour pass on `main`: AC-2's cases with
  `pr.head_sha` equal to H, with held work, with `conflictPending: true` and
  with a review-findings input and a moved head, AC-3's case with the head
  unchanged, AC-1's `waiting` case with no `pendingFixHead` property, and the
  AC-1 assertions on `pendingFixHead` fail on `main` where the property does
  not exist. It reports the output in the pull request's description. The
  tests above carry the criteria; this report is a claim only.

## 6. Open decisions

None.
