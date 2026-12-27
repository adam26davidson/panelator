# 547. A block ends a merge-refusal episode

Status: written for issue #1673 from the delivery-system design. Specs derived
from that design need no maintainer approval (design section 11). Amends
[352-unchanged-head-merge-refusals](../352-unchanged-head-merge-refusals/spec.md)
AC-4 through AC-1 here and
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-8 through AC-2 here. Both specs are built (issues #842 and #115 are
closed); the marks are plain and this spec's build carries out
the amendments. [404-main-red-blocks-implementation-pr](../404-main-red-blocks-implementation-pr/spec.md)
is built too (issue #1047 is closed), so its `main_green` block on the issue
track is one of the blocks this spec covers.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 4 (bounded autonomous recovery) and 10 (small bug work can hang from
the top design); [352-unchanged-head-merge-refusals](../352-unchanged-head-merge-refusals/spec.md)
AC-4 (a no-progress merge-recovery episode, its count bound and its time
bound); [060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-4 and AC-8 (a block is a pause without a question; the resume rebases,
pushes and verifies).

## 1. Goal

A merge-refusal episode (spec 352) bounds how long, and how many times, the
chain tries to get GitHub to merge an approved pull request whose head does
not move. Its clock starts at the first non-moving recovery (`refusal.since`)
and, on `main`, runs for six hours of scheduler running time less host
downtime (`pastRefusalCeiling` in tools/scheduler/src/chain/machine.ts, fed by
the driver's `refusal_downtime_ms`, which is host downtime only).

A chain can block (spec 060, spec 404) inside such an episode: a refusal in
phase `retry` returns to verify, and a required check that fails there for a
cause outside the pull request blocks the chain on main. `block()`, the board
block of `firmwareBlock` and `blockOnIssues` keep `state.refusal`, and the
`unblocked` resume keeps it too. `keyed()` drops the refusal only when the
pull request's head changes, so a resume whose rebase leaves the head as it
was (main made green by a re-run on the same commit, or a rebase that pushes
nothing) carries the old episode on. A `main_green` block has no time
ceiling, so the six hours pass easily while the chain waits, and the first
pending check summary after the resume sends the chain to the stuck fix with
`merge refused: still not merged after 6 hours`, although during those hours
the chain was waiting for main and not for the merge. The test "a rebase after
a block, with the refusal past six hours, leaves the head: the old clock
still runs" in tools/scheduler/test/driver-merge-refusal.test.ts pins this.

The decision, the agent's call: **a block ends the episode, as a fix does**
(spec 352 AC-4 and AC-5), and does not pause its clock.

- A block is a change of route. The chain stops trying to merge, gives up its
  slot, and comes back through spec 060 AC-8's rebase, push and verify,
  where, for a green check, "review runs as today". That is the route of a
  chain that has no episode. The episode's observation (main's SHA and the
  mergeable state it compares with) is stale by then, since the block ends
  only once main has changed or gone green.
- Pausing the clock needs the block's running time, less the host downtime
  inside it, carried into the episode: a new field on the refusal, a time on
  the `unblocked` event (it has none), and a driver subtraction that must not
  count downtime inside the block twice. That is more state for a narrow path,
  with an arithmetic error that would make the ceiling too lenient or too
  strict.
- Ending the episode stays bounded. A chain blocks at most `MAX_BLOCKS` (3)
  times, and `blocks` is never reset within a chain, so at most three fresh
  episodes follow, each with its own count bound (`MAX_UNMOVED_REFUSALS`, 2)
  and its own six-hour ceiling.
- The price is that a green verify after the resume runs the reviews again on
  the unchanged head instead of reusing their approvals (spec 352 AC-1 reuses
  them only inside an episode). This happens only on this narrow path, and it
  is what happens after every other block.

## 2. Out of scope

- The approvals of the head (`state.approvals`). A block does not move the
  head, and spec 352 AC-5 keys approvals to the head; they stay as they are.
  They are reused only inside an episode, so after the block a new episode
  starts from a fresh refusal before they count again.
- A refusal episode that is not interrupted by a block: its count bound, its
  ceiling, its polling and the driver's downtime arithmetic are unchanged.
- The block itself: its conditions, its comment, its finding, its record, its
  bound and the resume's rebase, push and verify are unchanged, apart from
  the history line of AC-1 and the cleared episode.
- The pending-verify window (`pendingSince`, spec 100 AC-7), which `block()`
  already resets.
- Open issue #1558's branch shape (a rebase that pushes nothing); this spec
  needs only that such a resume no longer finds an old episode.

## 3. Acceptance criteria

- AC-1. **Entering a block ends the merge-refusal episode.** Given a chain
  whose state holds a refusal (`state.refusal` not null, in any phase), when
  the machine moves it to stage `blocked` by any of its three entries
  (`block()`, which spec 060's verdict and main blocks, spec 404's issue-track
  `main_green` block, the HIL `main_green` block and the firmware `workflow`
  block use; the board block of `firmwareBlock`; and `blockOnIssues`), then
  the blocked state has `refusal: null`, and its history gains the line
  `block: the merge-refusal episode of PR #<pr> on head <head_sha> ends; a refusal after the block starts a new one`,
  with the refusal's own `pr` and `head_sha`, before the step's actions run.
  The block's actions (finding, comment, `block`, and any `retest_main`) and
  every other field of the blocked state are as without the refusal;
  `approvals` is kept. Given the state holds no refusal, then nothing
  changes: no history line is added.

- AC-2. **The resume never carries an episode on.** Given a blocked chain
  whose state still holds a refusal (a claim saved before this spec's build),
  when the `unblocked` event resumes it by any route (to verify, with or
  without `by: "age"` or `by: "stops_pipeline"`, or to the plan stage after a
  wait on issues), then the resumed state has `refusal: null`, its history
  gains the line of AC-1 before the route's own lines, and the resume's
  actions are as without the refusal. `approvals` is kept. Given no refusal,
  then the resume is as on `main`.

- AC-3. **After the resume the chain is bounded as a chain with no episode.**
  Given a chain that blocked inside a refusal episode whose `since` is more
  than six hours of running time before the resume, and the resume's rebase
  leaves the head unchanged, when the first verify after the resume reads a
  pending check summary, then the chain waits (`{ type: "wait" }`, stage
  `verify`, `pendingSince` set to the summary's time) and does not go to the
  fix with `merge refused: still not merged after 6 hours`; `rescues` is as
  before. Given verify then finds the checks green, then the normal review
  runs (spec 060 AC-8), not the merge. Given a later merge of the same head
  is refused, then the refusal starts a new episode as spec 352 AC-2 and
  AC-4 describe, with `count` 0 before its first non-moving recovery and its
  own `since`.

- AC-4. **Tests.** The machine tests in tools/scheduler/test/chain.test.ts
  cover AC-1 for `block()` (a verdict block and a `main_green` block), the
  board block and `blockOnIssues`, each with a refusal (state, history line,
  kept approvals, unchanged actions) and one without (no history line), and
  AC-2 for a resume to verify and a resume to plan of a blocked state that
  still holds a refusal. The driver test in
  tools/scheduler/test/driver-merge-refusal.test.ts "a rebase after a block,
  with the refusal past six hours, %s (AC-4, AC-5)" keeps its moving case and
  changes its unchanged-head case to AC-3: its title says the episode ends
  with the block instead of "the old clock still runs", the state after the
  resume has `refusal: null` with `approvals` of the head kept, and the next
  step waits in verify with `rescues: 0` instead of going to the fix.

## 4. Interfaces and files

The implementation may change only these files. Each is under tools/scheduler/,
a sensitive path, so each is listed here for the scope gate.

- `tools/scheduler/src/chain/machine.ts`: one helper that clears a held
  refusal and writes AC-1's history line, applied in `block()`, in the board
  block of `firmwareBlock`, in `blockOnIssues` and in the `unblocked` case of
  the `blocked` stage (AC-1, AC-2). No type, no event, no claim field and no
  driver change: the refusal is already nullable in the claim schema.
- `tools/scheduler/test/chain.test.ts`: the new machine tests of AC-4.
- `tools/scheduler/test/driver-merge-refusal.test.ts`: the unchanged-head case
  of "a rebase after a block, with the refusal past six hours" changes as
  AC-4 says (it asserts today that the refusal survives the resume and that
  the next step goes to the fix, which AC-2 and AC-3 make false).

The searches for the tests that pin the change: the test files that name spec
352 (`rg -i 'spec 352'` over the files named like *.test.*) and those that name
`refusal` beside `block` or `unblocked`. The only hit that asserts a refusal
across a block is the driver test above. The spec 060 AC-8 test in
tools/scheduler/test/chain.test.ts ("unblocked verifies again after a rebase
push with the returned counters and the block count") already expects
`refusal: null` on a state that held none, and stays true. No other test
asserts what AC-1 to AC-3 change.

## 5. Verification

- The tests of AC-4 run in `pnpm test`, so CI's required `test` check carries
  them.
- The implement stage runs the changed driver test before its change to
  machine.ts and reports in the pull request's description that the
  unchanged-head case fails on `main` (the refusal survives the resume and the
  next step goes to the fix); the review reads this as a claim, since AC-4's
  tests hold the behaviour.
- The review checks by reading that the list of changed files holds only the
  three files of section 4, and that machine.ts's `pastRefusalCeiling`,
  `refusalRebased`, `refusalPoll` and the driver's `refusal_downtime_ms` are
  unchanged.

## 6. Open decisions

None.
