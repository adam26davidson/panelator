# 566. A fix that returns a failed check's head unchanged gets the check re-run once on that head before verify judges it

Status: written 2026-12-27 from the delivery-system design for issue #2176
(plan #2175); specs derived from that design need no maintainer approval
(design section 11). Amends
[101-out-of-scope-check-failure-costs-nothing](../101-out-of-scope-check-failure-costs-nothing/spec.md)
AC-3 (one re-run per head, kept after a fix that changed nothing) and
[424-no-fix-or-rescue-for-a-check-failing-on-main](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md)
AC-4 (unchanged fix results do not request the re-run again). Both units
are marked in this spec's PR (spec 039). Both specs are built (issues #252
and #1194 are closed), so the marks are plain, and this spec's build carries
out the amendment.
Class: bug. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (agents resolve every blocker that is not a maintainer's) and
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design);
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-3 (the re-run before the fix, unchanged);
[101-out-of-scope-check-failure-costs-nothing](../101-out-of-scope-check-failure-costs-nothing/spec.md)
AC-2 (the failed-jobs re-run mechanism, reused) and AC-3 (amended here);
[424-no-fix-or-rescue-for-a-check-failing-on-main](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md)
AC-4 (amended here);
[405-failed-hil-result-is-judged-once](../405-failed-hil-result-is-judged-once/spec.md)
(the HIL check, left to it);
[516-owed-check-fix-verifies-a-moved-head](../516-owed-check-fix-verifies-a-moved-head/spec.md)
AC-1 (`pendingFixHead`, read here).

## 1. Goal

When a required check fails, verify asks GitHub once to re-run it on that
head: spec 060 AC-3 on the spec and design tracks, and spec 424 AC-4 on the
issue track. If the re-run also fails, a fix runs. When that fix finds
nothing to repair and returns the head unchanged, the chain goes back to
verify. Verify then reads the same completed failed run the fix was given
and starts the next fix about 4 seconds later. Spec 101 AC-3, carried to the
issue track by spec 424 AC-4, keeps the once-per-head record across such a
fix, so no new run ever happens on that head. Each fix that returns the head
unchanged spends a fix round on a result nobody re-tested.

The scheduler's log for issue #1742 (PR #2160, head 0e611604) on 2026-12-27
shows this:

- At 20:05:28Z verify asked for spec 424's re-run of the failed `test` check
  (`rerun-check`, run 52162906655). The re-run failed with vitest's unhandled
  error `Timeout calling onTaskUpdate` while all 4542 tests passed (#2126).
- The fix of 20:15:27Z ran `pnpm test:affected`, found it passing and
  returned 0e611604 unchanged at 20:17:28Z. Verify went to the next fix 8 s
  later. It did the same 4 s after each of the next three fixes, two of them
  rescue runs on the strong model. All four returned 0e611604 unchanged and
  named #2126.
- 4 s after the fifth fix (20:28:55Z) the chain closed the PR and replanned.
  The re-implemented head then passed verify.

A CI run takes about ten minutes, so none of those verifies read a new run.

So when a fix for a failed required check returns the head the failure was
read on, the chain asks for one more re-run of that check on that head and
waits for its result. A pass goes to review and the fix is not counted. A
failure stands and counts the fix, as today. Each such re-run is recorded as
a `check.rerun` event with its outcome, so a reflection can measure how often
a re-run passes.

## 2. Out of scope

- The re-run before the first fix: spec 060 AC-3 on the spec and design
  tracks, and spec 424 AC-4 on the issue track. Its rule, its order and its
  `checkRerun` and `checkReruns` records are unchanged. This spec adds a
  second allowance, after a fix that returned the head unchanged. It is
  recorded separately, and both are at most once per check per head.
- The HIL check. A failure that verify reads as a HIL failure (the `checks`
  event carries `hilRun`) keeps spec 405's judged path and spec 424's
  re-run through the board gate. It gets no re-run under this spec.
- A fix that returns a head other than the one the failure was read on. This
  covers the driver's own rebase push before the fix (spec 149 AC-1), which
  moves the head before the fix runs. Verify then reads the new head's checks,
  which are new runs.
- Fix inputs that are not a check failure (review findings, scope violations,
  description repairs, conflict fixes and board evidence fixes), and fix
  results that take another route: an escalation, an honoured `out_of_scope`
  verdict, a scope violation, a description that fails its check, or a
  planned spec change that is still owed.
- Re-recording the re-runs before the first fix as `check.rerun` events. They
  stay in the service log (`rerun-check`, `rerun-check-refused`).
- The flakes themselves (#2126, #2127, #2128). No test is skipped, retried
  inside the suite or given a longer timeout: the re-run must pass on the
  same head.
- The driver's `rerunCheck` and `rerunChecks`, which are reused unchanged.
- The recovery catalog. AC-6 says why no store is added, moved or
  reclassified.

## 3. Acceptance criteria

Terms used below:

- **A check-failure input** is a fix input that begins with the line
  `A required check failed:` (spec 516).
- **The owed check** of a state is its `pendingFixCheck` when all of these
  hold:
  - `pendingFixCheck` is not null;
  - `pendingFixInput` is a check-failure input;
  - `pendingFixHead` is a string;
  - `conflictPending` and `conflictRound` are false;
  - `boardEvidenceRun` is not true.
- **The record** is the state's `fixRerun`. An absent property, as in a claim
  written before this spec, is read as null.

- AC-1. **The failed check is kept with the fix it starts.** `ChainState`
  gains `pendingFixCheck?: { check: string; id: number } | null`.
  - Given verify reads a failed required check that is not a HIL failure
    (no `hilRun`), with `failedId` set, and the step goes to `toFix` with the
    check-failure input, as spec 516 AC-1 describes, then that step sets
    `pendingFixCheck` to `{ check: <name>, id: <failedId> }`. Here `<name>`
    is the first line of the log, which verify already uses as the check's
    name.
  - Given the failure is a HIL failure, or `failedId` is not set, then that
    step sets `pendingFixCheck: null`.
  - The initial state and `FRESH` set `pendingFixCheck: null`. Every other
    step leaves it as it was.
  - The value is read only through the owed check, so a stale value beside
    another input, or beside a null `pendingFixHead`, has no effect.
- AC-2. **A fix that returns the failure's head unchanged asks for the
  re-run.** `ChainState` gains
  `fixRerun?: { head: string; checks: string[]; awaiting: { check: string; id: number } | null } | null`.
  Given a `stage_ok` for `fix` whose step would end, as today, in
  `{ stage: "verify", pendingFixInput: null }` with the single action
  `{ type: "verify" }`, then this criterion applies when all of these hold:
  - the result's `head_sha` equals `pr.head_sha` before the step;
  - that head equals `pendingFixHead`;
  - the state has an owed check C;
  - no record has `head` equal to that head with C's `check` in `checks`;
  - the record is null or its `awaiting` is null, so a fix for another check
    never replaces a re-run whose result is still unread.

  Then no `verify` action is emitted. The step's state is today's, and so
  counts the fix (`fixes` as today), with:
  - `fixRerun` set to `{ head, checks: [...prior, C.check], awaiting: C }`,
    where `prior` is the record's `checks` when the record's `head` is this
    head and `[]` otherwise;
  - `history` gaining the entry
    `fix returned the head unchanged; check <check> re-run requested on <h> before the fix is judged`,
    where `<h>` is the first 12 characters of the head.

  The actions are `{ type: "rerun_check", id: C.id }` and then
  `{ type: "wait", seconds: PENDING_WAIT_S }`. The driver applies
  `rerun_check` through `rerunCheck`, as spec 101 AC-2 describes, with no
  change to it.

  When any of the conditions above fails, the step is the same as today. This
  holds on the issue, spec and design tracks alike. The note and the input
  paragraph of spec 101 AC-4 (`unchangedWithoutVerdict`) are unchanged.
- AC-3. **The re-run's result decides.** Given a state whose record has
  `awaiting` A, the step judges the record when a `checks` event is handled
  at verify, and also when a `board` event with action `wait` or `evidence`
  is handled there (spec 406). The driver sends a `board` event in place of
  a `checks` event only on green checks, when the state has a board request
  or an open board wait (`tools/scheduler/src/chain/driver.ts`), so for
  this judgement such an event counts as a `green` read of the head it was
  taken on. A `board` event with action `refused` or `dropped` already
  reaches `verifyChecks` as a `green` `checks` event. The judgement is made
  before `boardStep` acts, and the actions of `boardStep` follow the
  `check_rerun_outcome` action. In the cases below, "the event" is the
  `checks` event or that `board` event:
  - If `pr.head_sha` differs from the record's `head`, the step first sets
    `awaiting` to null and emits
    `{ type: "check_rerun_outcome", check: A.check, sha: <record head>, outcome: "superseded" }`.
    It then handles the event as today, on the new head.
  - If the event is a `checks` event with status `pending` and A.check is in
    neither its `failed` nor its `passed`, the step is today's and
    `awaiting` stays. A `pending` event that lists A.check in `passed`
    settles as `passed` below.
  - If the event is `green`, or a `board` event as above, or lists A.check in
    `passed`, then `fixes` becomes `max(0, fixes − 1)`, so the unchanged fix
    is not counted, and `awaiting` becomes null. The history gains
    `check <check> passed on its re-run after the unchanged fix; the fix is not counted`.
    The step emits `check_rerun_outcome` with `outcome: "passed"`, and then
    the actions of today's step for the event: review, or merge when
    approvals cover the head (spec 352 AC-1) for `green`, the board step for
    a `board` event, the failed step for the other checks' failure.
  - If the event is `failed` and lists A.check in `failed`, the outcome is
    `not_run` when the event's `failedId` equals `A.id`, meaning the run the
    fix was given is still the latest because the re-run was refused or
    never started. Otherwise it is `failed`. `awaiting` becomes null,
    `fixes` is unchanged, and the history gains
    `check <check> failed on its re-run after the unchanged fix; the fix stands`
    or, for `not_run`,
    `check <check> was not re-run after the unchanged fix; the fix stands`.
    The step emits `check_rerun_outcome` with that outcome, followed by the
    actions of today's failed step, which runs on the state with `awaiting`
    null. It is the failed step of specs 060, 398, 404, 424 and 516 as they
    stand, through the fix loop's gate. The record keeps C's `check` for this
    head, so a later fix that again returns this head unchanged asks for no
    second re-run (AC-2's last condition).
  - If the event is `failed` and lists A.check in neither `failed` nor
    `passed` (another check failed and A.check has not finished), the step
    is today's and `awaiting` stays, so no outcome is recorded for A.check.
    If today's step then starts a fix for the other check and that fix
    returns this head unchanged, AC-2 does not apply (its last condition), so
    that fix takes today's verify step and A's result is still read.
  - The `firmwareBehind` and `firmware` events of spec 293 are handled as
    today, and `awaiting` is left as it is.
- AC-4. **One re-run per check per head, bounded.** Given a chain whose every
  fix for a failed required check returns the head unchanged, and whose
  every re-run fails, then each head gets at most one AC-2 re-run per check.
  The fix loop's bound, the rescue, the replan and the abandonment are
  reached as today, with at most one extra wait and re-run per head on the
  way. A re-run that passes is the only way a fix goes uncounted under this
  spec.
- AC-5. **The outcome is an event.** The action
  `{ type: "check_rerun_outcome"; check: string; sha: string; outcome: "passed" | "failed" | "not_run" | "superseded" }`
  is added to `Action`. The driver applies it by recording one event of the
  new kind `check.rerun` with the payload
  `{ check, sha, pr: <the PR's number or null>, outcome }` and the claim's
  issue, through the same `record` call that records `block.started`.
  `check.rerun` is added to `EVENT_KINDS` and to the `kind` enum of
  `schemas/scheduler/event.json`, in the same position in both. No payload
  schema is registered, so the payload is checked as any object, like the
  other kinds absent from `PAYLOAD_SCHEMAS`.
- AC-6. **The stores are unchanged.** The new event is one more kind of
  record in the events files, which are the dataset `scheduler-events`:
  `internal`, protected, with snapshot `jsonl-prefix`. Its payload holds a
  check name, a commit sha, a pull request number and an outcome, all of a
  kind the dataset's other records already hold. The two new state
  properties are part of the chain state in the existing claim record. No
  path is added or moved. The classification of the claim and events
  datasets in tools/recovery/catalog.yaml, and the lines of
  tools/recovery/stores.yaml, are unchanged.
- AC-7. **The claim schema knows the fields.** `schemas/scheduler/claim.json`
  gives the state two properties, neither required, each with a description
  naming this spec:
  - `pendingFixCheck`, an object with `check` (string) and `id` (integer), or
    null;
  - `fixRerun`, an object with `head` (string), `checks` (an array of
    strings) and `awaiting` (an object of the `pendingFixCheck` form, or
    null), or null.

  A claim whose state has each of the two as a valid object, as null, or not
  at all validates. A claim whose state has `pendingFixCheck: { check: "test" }`
  (no `id`), or `fixRerun` as a string, does not.

## 4. Interfaces and files

tools/scheduler/ is a sensitive path. The files below are the ones the
implementation may change or add.

- `tools/scheduler/src/chain/types.ts`: `ChainState` gains `pendingFixCheck`
  (AC-1) and `fixRerun` (AC-2), each with a comment naming this spec.
  `Action` gains `check_rerun_outcome` (AC-5).
- `tools/scheduler/src/chain/machine.ts`:
  - the initial state and `FRESH` set `pendingFixCheck: null` and
    `fixRerun: null` (AC-1);
  - `verifyChecks` sets `pendingFixCheck` in its `toFix` call beside
    `pendingFixHead` (AC-1), and, after its `firmwareBehind` and `firmware`
    branches and before it reads the status, judges a record that is
    awaiting a result (AC-3); `boardStep` judges it the same way for a
    `board` event with action `wait` or `evidence`, before it acts (AC-3);
  - the `implement`/`fix` case of `stage_ok` takes AC-2's step in place of
    its final `verify` step when AC-2's conditions hold.
- `tools/scheduler/src/chain/driver.ts`: applies `check_rerun_outcome` by
  recording `check.rerun` (AC-5). `rerunCheck` is not changed.
- `tools/scheduler/src/events/kinds.ts` and `schemas/scheduler/event.json`:
  the kind `check.rerun` (AC-5).
- `schemas/scheduler/claim.json`: the properties of AC-7.
- `tools/scheduler/test/chain-566.test.ts` (new): the machine tests of AC-1 to
  AC-4.
- `tools/scheduler/test/driver-566.test.ts` (new): the driver test of AC-5.
- `tools/scheduler/test/schema.test.ts`: the claim cases of AC-7.
- `tools/scheduler/test/e2e-event-kinds.test.ts`: `check.rerun` joins
  `RESERVED`, with a comment that it is asserted in
  `tools/scheduler/test/driver-566.test.ts` and that no end-to-end chain
  returns an unchanged head for a failed check (AC-5). If an end-to-end world
  does produce it, the entry is not needed and is left out.
- `tools/scheduler/test/chain.test.ts`: the test "AC-3: the first failure on
  a head re-requests the check once, the second goes to the fix with the
  whole excerpt, a new head clears it" pins spec 101 AC-3, which is amended
  here. Its assertions still hold under AC-2 and AC-3. It gains the assertion
  that the unchanged fix's step now emits
  `[{ type: "rerun_check", id: 41 }, { type: "wait", seconds: 60 }]`, and its
  comment changes to say so (AC-2).
- `tools/scheduler/test/`: an existing test whose step asserts the
  `{ type: "verify" }` action, or the whole state, after a `stage_ok` for
  `fix` that returns the head unchanged, with a check-failure input,
  `pendingFixHead` equal to the head and an owed check, gains AC-2's
  actions and fields there. No assertion's meaning changes otherwise.

Searches made for the tests this spec changes:

- The test files were searched for "spec 101" and "spec 424", and their hits
  for AC-3 and AC-4 and for "unchanged". The test in
  tools/scheduler/test/chain.test.ts named above is the only one that sends
  a fix with an unchanged head after a check failure and then reads the next
  step. tools/scheduler/test/chain-424.test.ts's "an unchanged head gets no
  second re-run" sends two failures with no fix between them, which AC-2
  does not touch.
- tools/scheduler/test/driver-3.test.ts's "a fix that returns the pushed head
  without a verdict is spec 101's unchanged head" returns the head the
  driver's rebase pushed, which differs from the head the failure was read on.
  AC-2 does not apply, so the test holds.
- tools/scheduler/test/driver-2.test.ts's spec 101 AC-4 test starts at `fix`
  and reads only the fix input, so it holds.
- tools/scheduler/test/events.test.ts asserts that the event schema's enum
  equals `EVENT_KINDS`. It holds once both gain the kind, in the same order.
- The literals of AC-2's and AC-3's history entries are new. None ends with
  `re-run requested once`, so the count of such entries in the chain.test.ts
  test above stays 1.

This spec's own PR writes the marks on
specs/101-out-of-scope-check-failure-costs-nothing/spec.md and
specs/424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md; the
implementation does not change them.

## 5. Verification

The suite carries every criterion, and CI's required `test` check runs it.

- `tools/scheduler/test/chain-566.test.ts`, through `transition` from
  `tools/scheduler/src/chain/machine.ts`. Heads are 40-character shas: H is
  the head the failure is read on, H′ a new head.
  - AC-1: an issue-track verify at H, with the head's spec 424 re-run already
    spent and `failedId: 41`, fails `test` and goes to the fix with
    `pendingFixCheck: { check: "test", id: 41 }` and `pendingFixHead: H`.
    The same with `failedId` unset gives `pendingFixCheck: null`, and so does
    a HIL failure (`hilRun` set) that reaches the fix.
  - AC-2: from that fix state, a `stage_ok` with `head_sha: H` gives
    `stage: "verify"`, a `fixes` value one above the state's, the record
    `{ head: H, checks: ["test"], awaiting: { check: "test", id: 41 } }`,
    AC-2's history literal with the first 12 characters of H, and exactly
    the actions `rerun_check` with id 41 and `wait` with `PENDING_WAIT_S`.
    The same holds on the spec track and on the design track.
  - AC-2, unchanged route: each of these gives today's `{ type: "verify" }`
    step with no `rerun_check`:
    - a `stage_ok` with `head_sha: H′`;
    - `pendingFixHead` not equal to H;
    - `pendingFixCheck: null`;
    - a review-findings input;
    - `conflictRound: true`;
    - a record that already holds `test` for H;
    - a state with no `pendingFixCheck` property.
  - AC-3, passed: from AC-2's state, a `pending` event waits and keeps
    `awaiting`. A `green` event then gives `fixes` one below AC-2's state's
    (and 0 from 0), `awaiting: null`, the passed history literal, and the
    actions `check_rerun_outcome` (`passed`, sha H) then `run_stage`
    `review`.
  - AC-3, failed: from AC-2's state, a `failed` event with `failedId: 42`
    gives `check_rerun_outcome` (`failed`) as its first action, then a fix
    `run_stage` with `fixes` unchanged and `awaiting: null`. With
    `failedId: 41` the outcome is `not_run`. A further `stage_ok` with
    `head_sha: H` then takes today's `verify` step, with no second
    `rerun_check`.
  - AC-3, board event: from AC-2's state with a board request, a `board`
    event with action `wait` gives `fixes` one below AC-2's state's,
    `awaiting: null`, `check_rerun_outcome` (`passed`, sha H) before the
    dispatch and wait, and a later `checks` event on a new head H′ records
    no `superseded` outcome.
  - AC-3, another check: from AC-2's state, a `failed` event with
    `failed: ["docs"]` and `failedId: 50`, and A.check `test` in `passed`,
    gives `passed` for `test`; with `test` in neither list it records no
    outcome and keeps `awaiting`; with `failed: ["test"]` and
    `failedId: 42` it gives `failed`. With `awaiting` set, a fix for
    `docs` that returns H unchanged emits `verify` and no `rerun_check`, and
    leaves `fixRerun` as it was.
  - AC-3, superseded: from AC-2's state with `pr.head_sha` set to H′, a
    `pending` event gives `check_rerun_outcome` (`superseded`, sha H) and the
    wait, with `awaiting: null` and `fixes` unchanged.
  - AC-4: driving an issue-track chain in which every fix for `test` returns
    the head unchanged and every check is failed ends at `abandoned` within
    the bounds. The test gives each implement result its own head. Over the
    steps, each head gets at most one `rerun_check` action from a `stage_ok`
    step, which the test counts per head from the actions of each step (the
    history is capped and is not counted).
- `tools/scheduler/test/driver-566.test.ts`: a step whose action list holds
  `check_rerun_outcome` writes one `check.rerun` event into the events
  directory, with the payload `{ check, sha, pr, outcome }` and the claim's
  issue, and that event validates against `schemas/scheduler/event.json`
  (AC-5).
- `tools/scheduler/test/schema.test.ts`: AC-7's claims, the valid ones and
  the two invalid ones.
- `tools/scheduler/test/events.test.ts` and
  `tools/scheduler/test/e2e-event-kinds.test.ts` pass with the new kind
  (AC-5).
- The review, by reading:
  - the list of changed files holds only the paths of section 4;
  - the diff does not change `rerunCheck`, `rerunChecks`, spec 424's
    `checkReruns` handling or spec 060's `checkRerun` handling;
  - the diff changes nothing in tools/recovery/ (AC-6).
- The implement stage, once, before the change, on `main`: AC-2's
  unchanged-head test fails there, because the step is `{ type: "verify" }`.
  So do AC-3's tests, which start from AC-2's state, built by hand where
  needed. AC-2's unchanged-route cases pass on `main`, apart from their
  assertions on the new properties. It reports the output in the pull
  request's description. The tests above carry the criteria, and this report
  is a claim only.

After the merge, the issue's measures are read from the event store, not by
any stage of this chain:

- no verify with a failed `test` follows a fix's `stage_ok` on an unchanged
  head by less than 60 s;
- the `check.rerun` events give the pass rate of re-runs.

## 6. Open decisions

None.
