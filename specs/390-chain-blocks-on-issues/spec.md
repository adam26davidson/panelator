# 390. The chain can block on other issues: an `issues` condition for spec 060's block, ended when they are done, resumed into plan

Status: written 2026-12-23 for issue #980, the planned child
`chain-blocks-on-issues` of its parent design. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks three units of
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md):
AC-4 (by AC-1 and AC-3), AC-7 (by AC-4) and AC-8 (by AC-5); two units of
[006-no-human-stops](../006-no-human-stops/spec.md): AC-1 and AC-6 (both by
AC-2); and one unit of
[282-notices-that-ask-nothing-are-records](../282-notices-that-ask-nothing-are-records/spec.md):
AC-2 (by AC-3). All three specs are built (spec 006 by hand, issues #115 and
#575 closed), so the marks are plain and this spec's build carries out the
amended behaviour. The parent design names the marks on specs 060 and 006; the
mark on spec 282 follows from the record without a PR, since spec 282 (written
after the design) has the console snapshot read every record's PR (AC-3).
Not a correction of a landed spec: no landed criterion describes a block on
issues.
Class: tooling. Domain: backend.
Parent: docs/designs/plan-waits-for-predecessor-issues.md
Derives from: [the parent design](../../docs/designs/plan-waits-for-predecessor-issues.md)
section 2 (the chain's block, not the `blocked` label) and section 3 (the
split; this is the first child);
[delivery-system design](../../docs/delivery-system-design.md) section 3
("What happens while it waits": an issue that waits on something outside the
chain releases its slot so other work continues) and section 4 (every blocker
that is not the maintainer's is resolved by agents, inside bounds);
[spec 060](../060-out-of-scope-check-failure-blocks-on-main/spec.md) (the
block: a pause without a question);
[spec 229](../229-block-cause-and-end-recorded/spec.md) AC-2 to AC-4 (a
block's cause and end are recorded, the condition is tested on every tick, and
the claim follows when a slot is free), which this spec follows for the new
condition; [spec 006](../006-no-human-stops/spec.md) AC-6 and AC-7 (the bounds
are constants of the chain module; the ledger keeps the counts).

## 1. Goal

Spec 060 lets a chain block: the claim and the slot are released, a record
under `blocked/` keeps the chain's state, and the loop ends the block when its
condition holds. Every condition it knows is about `origin/main` or the test
board, every block has a pull request, and every resume rebases the pull
request and verifies it.

This spec gives the machine and the loop what a wait for other issues needs,
and nothing that asks for one:

- a fourth condition, `issues`, naming the issues waited for;
- a function of the chain module that starts such a block from a stage,
  counted by a new `waits` count with its own bound;
- a blocked record without a pull request;
- the loop's test of the condition, which ends the block when no named issue
  is open, or at once when one is closed as abandoned;
- a resume that runs the plan stage again instead of rebasing and verifying.

No stage reaches the function once this spec is built. The sibling child
`plan-waiting-result` of the parent design adds the plan's `waiting` result
and calls the function from the plan case.

## 2. Out of scope

- The plan's `waiting` verdict, the plan input's list of open issues, the
  driver's check of the named issues (self, unknown, done, abandoned, mutual)
  and the recorded worlds end to end: the sibling child.
- The `blocked` label, spec 066's markers and `liftFilerBlocks`, the children
  scan and the shortlist. The files tools/scheduler/src/filer/blocked.ts,
  tools/scheduler/src/children/scan.ts and
  tools/scheduler/src/shortlist/select.ts are not changed.
- A time ceiling on a wait. It ends when its issues are done, when one of them
  is closed as abandoned, or when its own issue is closed (spec 060's
  `blocked-dropped`).
- Re-pointing a wait from an abandoned issue to a replacement.
- A view of waits in the console. The snapshot's `blocked` list, its schema
  and the console's page of blocked pull requests stay as they are (AC-3).
- Blocks on `main_green`, `paths` and `board` conditions: they start, hold,
  end and resume as today.

## 3. Acceptance criteria

*Done* below is the rule of spec 031's `isDone`: the issue is closed and does
not carry the `abandoned` label. *Closed as abandoned* is closed and carrying
that label. `#a, #b` stands for the condition's issue numbers, each with `#`,
joined by `, `.

- AC-1. **A function of the chain module starts a wait on issues.**
  `tools/scheduler/src/chain/machine.ts` exports
  `blockOnIssues(state, stage, wait)`, where `stage` is the asking stage (a
  stage whose bound can be hit, the module's `Stuck`) and `wait` is
  `{ issues: number[]; main_sha: string; reason: string }`. `BlockCondition`
  gains `{ kind: "issues"; issues: number[]; main_sha: string }`. The
  condition's `issues` are the distinct numbers of `wait.issues`, ascending; a
  call with no number throws. Given `state.waits` below `MAX_WAITS`, when the
  function is called, then it returns a step whose state is the given state
  with `waits` one more, stage `blocked`,
  `blocked: { on: <condition>, since: null, check: null, main_sha: wait.main_sha, blocks }`
  (`blocks` as it was, 0 when the state had no `blocked`: a wait is not a
  block on `main`), and the history line `<stage>: waiting for #a, #b: <reason>`
  added as any history line is; every other field is as given. The function
  settles nothing: a caller that ends a stage's run settles it first. The
  step's actions are exactly two, in this order: one `comment` and
  `{ type: "block", condition }`. There is no `finding` and no `notify`
  action: nobody has anything to do. The comment reads `This issue waits for
  other issues: #a, #b. <reason> The chain holds no slot while it waits and
  plans this issue again when they are closed (wait <waits> of 3).`, with
  `<waits>` the new count, 3 written from `MAX_WAITS`, the reason as the
  caller gave it, and every `@` replaced by `(at)` as spec 060's block comment
  replaces it. No transition calls the function in this spec's build.

- AC-2. **The fourth wait is a bound hit, and `waits` is kept as `blocks`
  is.** `MAX_WAITS` (3) is an exported constant of the chain module beside
  `MAX_BLOCKS`. Given `state.waits` at or above `MAX_WAITS`, when
  `blockOnIssues` is called, then no block is made: the step is the bound hit
  of the asking stage, `escalate(state, stage, reason)` with the reason
  `waited 3 times and asks to wait again for #a, #b: <reason>` (3 from
  `MAX_WAITS`), so `waits` and `blocked` are as given and no `block` action is
  returned. `waits` is a count on `ChainState`: `initialChainState` sets 0;
  a ledger's `waits` seeds it through `seedFromLedger` when the issue is
  claimed again; `ledgerOf` carries it, written only once it is not 0, as
  `blocks` is; `normalizeChainState` gives 0 to a state written before this
  change. `schemas/scheduler/claim.json` allows an integer `waits` of 0 or
  more among the state's properties and does not require it;
  `schemas/scheduler/escalation-ledger.json` allows the same. The progress
  line of the escalation comment (`boundsText`) gains `wait <waits>/3` after
  the `block` count and before `incomplete request`. A claim and a ledger
  written with `waits` validate against their schemas.

- AC-3. Amended by [538-console-lists-issue-waits](../538-console-lists-issue-waits/spec.md) AC-1: a record whose condition is `issues` still gets no entry in `blocked` but gets one in the snapshot's new `waiting` list, which `schemas/scheduler/console-state.json` gains. **The driver writes the record, without a PR when the chain has
  none.** Given the driver applies a `block` action whose condition is
  `issues` (`blockIssue`), then it writes `blocked/<issue>.json` as spec 060
  AC-4 says, with `pr` when the state has a PR and without the key when it has
  none; it does not throw. For every other condition a state without a PR
  still throws `block without a PR`. `BlockedRecord.pr` is optional.
  `schemas/scheduler/blocked.json` allows the condition
  `{ kind: "issues", issues, main_sha }` (all three required, `issues` at
  least one integer of 1 or more, no other key) and requires `pr` for every
  condition except `issues`; the `blocked.on` of a claim's state in
  `schemas/scheduler/claim.json` allows the same condition. The
  `block.started` event carries
  `{ kind: "issues", main_sha, ends_when, reason: "issues", check: null, issues }`,
  and `blockEndsWhen` gives for the condition `none of the issues it names is
  open, or one of them is closed as abandoned`. `issue.released` is recorded,
  the claim goes, and the worktree and `in-progress` stay, as for any block;
  the shortlist, the held count, the number reservation and crash completion
  read the record as they read any blocked record. Two readers of the record's
  PR take the new shape. `strayPrOwner` names no PR for a record without one.
  `buildConsoleState` gives a record whose condition is `issues` no entry in
  `blocked` *(agent's call: the list and the console's page show blocked pull
  requests, the snapshot schema requires `pr` and one of three kinds, and the
  issue's own comment says what a wait waits for; an entry would need a schema
  change and a design decision for the page, which is a console spec's)*, so
  `schemas/scheduler/console-state.json` is unchanged and a snapshot built
  beside such a record validates.

- AC-4. **The loop ends the wait.** Given a blocked record whose condition is
  `issues` and which has not ended, when the blocked step of a tick tests it
  (every tick, slot or none, as spec 229 AC-3 says), then the test uses the
  tick's listing of open issues. Given that listing failed on this tick, then
  the condition is not tested: nothing is read and nothing is written. Given
  the listing, then a named issue in it is open, and every named issue absent
  from it is read with `gh.issue(n)`: one read as open is open; one closed
  with the `abandoned` label is abandoned; one closed without it is done; and
  one read as null is unknown, which is logged
  `{ kind: "blocked-issue-unknown", issue, waits_for: n }` and counts as done.
  Given no named issue is abandoned and at least one is open, then the
  condition does not hold and the record is not written. Given none is
  abandoned and none is open, then the condition holds, and the block ends as
  spec 229 AC-3 and AC-4 say: `block.ended` with
  `{ kind: "issues", main_sha }`, the record's `ended`, the `block-ended` log
  line, and, when a slot is free, the claim with
  `pendingEvent: { type: "unblocked", main_sha }` and the `unblocked` log
  line. Given at least one named issue is abandoned, whatever the others are,
  then the block ends the same way with `by: "abandoned"` and
  `abandoned: [<those numbers, ascending>]` on each of the five: the
  `block.ended` payload, the record's `ended`, the `block-ended` log line, the
  claim's `pendingEvent` and the `unblocked` log line (the last two read them
  from the record's `ended`, since the claim may follow on a later tick). A
  record that has ended is not tested again. A read that throws is the step's
  error for that record as today (`blocked <issue>: <message>` among the
  tick's errors), and the next tick tests again. Spec 060's drop of a record
  whose own issue is closed comes first and is unchanged.
  `schemas/scheduler/claim.json` allows `by: "abandoned"` and an `abandoned`
  array of integers on the `unblocked` pending event, and
  `schemas/scheduler/blocked.json` allows both on `ended`; `by: "age"` stays
  valid and any other `by` stays invalid.

- AC-5. **The resume plans again.** Given a claim at stage `blocked` whose
  `blocked.on` is an `issues` condition, when the chain's first step applies
  `unblocked`, then the next state is the one `toPlan` gives: stage `plan`
  with `attempt` 1 (or, when a maintainer answer is still unrecorded, the spec
  stage in `record` mode, as before any plan). `blocked` keeps `blocks` and
  has `on: null` and `since: null`, `plan` is null, and every counter
  (`waits`, `planFailures`, `specAnswers`, `fixes`, `rescues`, `specRescues`,
  `replans`, `specRevisions`) is as before the block. The actions are one
  `comment` and then the stage's run; there is no `rebase_push`, no `verify`
  and no `rerun_hil`. Without `by`, the history gains `wait ended: #a, #b are
  done; planning again on origin/main <main_sha>` and the comment reads `The
  wait ended: #a, #b are done. The chain plans this issue again.` With
  `by: "abandoned"`, with `#x` the event's `abandoned` numbers, the history
  gains `wait ended: #x closed as abandoned and will not be done; wait only
  for an open issue that carries the work, and return spec_gap when none
  does` and the comment reads `The wait ended: #x closed as abandoned. The
  chain plans this issue again.` The `unblocked` event's type gains
  `by: "abandoned"` and `abandoned`. The plan run is prepared as any plan run
  that resumes no session: the driver fetches `origin` and syncs the worktree
  first, so the plan reads `main` with the other issues' work. An `unblocked`
  event on a block of another kind steps as today, and so does every reader
  of a claim that holds the event (the quota reservation reads the resumed
  state from `transition`, so it sees a plan).

## 4. Interfaces and files

The implementation's file scope. Everything under tools/scheduler/ is a
sensitive path; the schemas are not.

- `schemas/scheduler/claim.json`: `waits` among the state's properties, not
  required (AC-2); the `issues` condition in the state's `blocked` (AC-3);
  `by: "abandoned"` and `abandoned` on the `unblocked` pending event (AC-4).
- `schemas/scheduler/blocked.json`: the `issues` condition; `pr` required
  except for it (AC-3); `by: "abandoned"` and `abandoned` on `ended` (AC-4).
- `schemas/scheduler/escalation-ledger.json`: `waits` (AC-2).
- `tools/scheduler/src/chain/types.ts`: `BlockCondition`, `waits` on
  `ChainState`, the `unblocked` event's `by` and `abandoned` (AC-1, AC-2,
  AC-5).
- `tools/scheduler/src/chain/machine.ts`: `MAX_WAITS`, `blockOnIssues`, the
  ledger counts, the seeding, `boundsText`, and the `blocked` case of
  `transition` (AC-1, AC-2, AC-5).
- `tools/scheduler/src/chain/driver.ts`: `blockIssue`, the payload of the
  block's start event, `strayPrOwner` (AC-3).
- `tools/scheduler/src/state/blocked.ts`: the record's `pr` optional, the
  type of `ended` (AC-3, AC-4).
- `tools/scheduler/src/service/loop.ts`: `blockEndsWhen` (AC-3); the blocked
  step and its test of the condition, given the open listing (AC-4).
- `tools/scheduler/src/console/state.ts`: the `blocked` list leaves out a
  record whose condition is `issues` (AC-3).
- `tools/scheduler/src/`: any other reader of the record's `pr`, of
  `BlockCondition` or of the ledger counts that the type check shows must take
  the new shape.
- `tools/scheduler/test/chain.test.ts`: "the escalation bounds (AC-6)" gains
  `MAX_WAITS` and its 3 in the first array (AC-2); the new tests of AC-1,
  AC-2 and AC-5.
- `tools/scheduler/test/block-ends-when.test.ts`: its list of one text for
  every member of `BlockCondition` gains the `issues` condition (AC-3).
- `tools/scheduler/test/schema.test.ts`: the new assertions of AC-2, AC-3 and
  AC-4.
- `tools/scheduler/test/console.test.ts`: a record with the `issues`
  condition and no `pr` gets no entry (AC-3).
- `tools/scheduler/test/loop-6.test.ts`: the tests of AC-4, beside the
  existing tests of the blocked step.
- `tools/scheduler/test/`: the other tests of section 5 and their fixtures
  and helpers, where a new file suits them better, and any existing test that
  builds a whole `ChainState` and must gain `waits: 0` for the type check.

The snapshot schema (console-state.json) and the event schema (event.json),
both under schemas/scheduler/, are not changed: the first by AC-3, the second
because it does not constrain the payload of a block's start or end.

Marks written by this spec's PR: spec 060 AC-4, AC-7 and AC-8; spec 006 AC-1
and AC-6; spec 282 AC-2.

## 5. Verification

`pnpm test` from the repo root carries every check below; CI's required
`test` check runs it. The tests live under `tools/scheduler/test/`.

- `chain.test.ts`, the block step (AC-1): from a state at `plan` with
  `waits` 0 and no `blocked`, `blockOnIssues` with issues `[9, 5, 9]` gives
  stage `blocked`, `waits` 1, the condition's issues `[5, 9]`, `blocks` 0, the
  history line, and actions whose types are exactly `["comment", "block"]`;
  the comment holds `wait 1 of 3` and, for a reason containing `@`, no `@`;
  from a state whose `blocked.blocks` is 2, `blocks` stays 2; a call with no
  issue throws.
- `chain.test.ts`, the bound (AC-2): with `waits` at `MAX_WAITS` the step has
  no `block` action, `waits` is unchanged, and the state is the one the plan
  stage's bound hit gives (a rescue run of plan on a fresh issue-track
  state); "the escalation bounds (AC-6)" holds `MAX_WAITS` as 3; a state
  seeded from a ledger with `waits: 2` has `waits` 2, `ledgerOf` of a state
  with `waits` 0 has no `waits` key, and `normalizeChainState` of a state
  without the field gives 0; the escalation comment's `Bounds hit:` line
  contains `wait 2/3` for a state with `waits` 2.
- `chain.test.ts`, the resume (AC-5): `unblocked` on a state blocked by
  `blockOnIssues` gives stage `plan`, attempt 1, `plan` null, `blocked.on`
  null, `waits` and `blocks` kept, and actions whose types are `comment` then
  `run_stage` for `plan`, none of them `rebase_push` or `verify`; with
  `by: "abandoned"` the history line and the comment name the abandoned
  numbers; with an unrecorded answer in the state the run is the spec stage's;
  `unblocked` on a `paths` block still gives `rebase_push` then `verify`.
- `schema.test.ts` (AC-2, AC-3, AC-4): a claim whose state has `waits` and an
  `issues` condition validates; a blocked record with that condition and no
  `pr` validates, with a `pr` validates, and with `issues: []` does not; a
  blocked record with a `main_green` condition and no `pr` does not validate;
  a ledger with `waits` validates; the `unblocked` pending event and the
  record's `ended` validate with `by: "abandoned"` and `abandoned: [5]`, and
  not with `by: "path"`.
- `block-ends-when.test.ts` (AC-3): the text for the `issues` condition.
- A driver test (AC-3, AC-5): `applyActions` with the two actions of
  `blockOnIssues`, on a claim whose state has no PR, writes a record that
  validates and has no `pr` key, removes the claim, and records
  `block.started` with `kind: "issues"`, `reason: "issues"` and the numbers;
  a `block` action with a `main_green` condition on a state without a PR
  rejects with `block without a PR`; a step on a claim holding `unblocked`
  over such a state posts one comment and launches a plan run, and pushes
  nothing.
- Loop tests (AC-4), each with a record written by `writeBlocked`: a named
  issue in the open listing keeps the wait and the record's file is not
  rewritten; with every named issue absent and read as closed without
  `abandoned`, the block ends and, with a free slot, the claim holds
  `{ type: "unblocked", main_sha }` exactly; with one read as closed with
  `abandoned` while another is still in the listing, the block ends and the
  claim's event, the `unblocked` log line and the `block.ended` event carry
  `by: "abandoned"` and the number; an issue read as null is logged
  `blocked-issue-unknown` and counts as done; on a tick whose listing fails,
  no issue is read and the record is unchanged.
- `console.test.ts` (AC-3): with a record of each of the three existing
  kinds and one `issues` record without `pr`, `blocked` holds the three
  entries and the snapshot validates.
- A quota-reservation test (AC-5): `effectiveState` of a blocked state with
  an `issues` condition and an `unblocked` event has stage `plan`.

Existing tests. One existing assertion changes: "the escalation bounds
(AC-6)" of `chain.test.ts`, whose first array gains one constant and one 3.
`block-ends-when.test.ts` gains one row, and `schema.test.ts`,
`console.test.ts` and `loop-6.test.ts` gain tests beside their existing ones. No existing test asserts behaviour
this spec reverses: no test expects `block without a PR`; the tests of
`unblocked` in the chain, driver and loop tests use `main_green`, `paths` and
`board` conditions, whose steps are unchanged; the schema test that refuses
`by: "path"` still holds; the progress line is asserted only by containment,
and `block <n>/3` stays in it; and the ledger of a state that never waited
has no new key. A test that builds a whole `ChainState` gains `waits: 0`
where the type check asks for it, which changes no behaviour.

The review checks by reading: that no code under tools/scheduler/src/ calls
`blockOnIssues` (the sibling child adds the first call), that the
three files section 2 names as unchanged are not in the list of changed
files, and that the marks on specs 060, 006 and 282 are on `main` with this
spec.

## 6. Open decisions

None.
