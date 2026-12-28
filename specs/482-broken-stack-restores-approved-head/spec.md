# 482. A broken stack is undone: the branch returns to the approved head with its approvals, in its place in the order

Status: written 2026-12-26 for issue #1897, the third child of the design
for stacked merge updates. Nothing creates a stack yet, so nothing a chain
does changes when this is built. It marks, both on built specs, so the marks
are plain and this spec's build carries out the amendments:
[439-updated-chain-holds-next-merge](../439-updated-chain-holds-next-merge/spec.md)
AC-5 (for a stacked claim, a transition that would end the hold other than
by the merge undoes the stack, AC-4 here) and
[352-unchanged-head-merge-refusals](../352-unchanged-head-merge-refusals/spec.md)
AC-5 (the undo binds the approved head again with the approvals kept for
it, AC-5 here). Not a correction of a landed spec (spec 200): the undo is
behaviour no landed criterion describes. No ADR: the design's section 7
decides the rule, and what this spec adds is marked *(agent's call)*.
Class: tooling. Domain: automation.
Parent: docs/designs/stacked-merge-updates.md
Derives from: [stacked merge updates](../../docs/designs/stacked-merge-updates.md)
sections 2, 4 and 7; [delivery-system design](../../docs/delivery-system-design.md)
section 6.3 (the paragraph on a stacked update); [design tree](../../docs/design-tree.md)
L4; [ADR 0048](../../docs/decisions/0048-stacked-head-merges-on-a-tree-test.md);
[473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) (the
`stack` record and when it counts);
[439-updated-chain-holds-next-merge](../439-updated-chain-holds-next-merge/spec.md)
(the hold, the order, `mergeQueued`);
[352-unchanged-head-merge-refusals](../352-unchanged-head-merge-refusals/spec.md)
(approvals bound to a pull request and a head);
[403-verified-head-contains-main](../403-verified-head-contains-main/spec.md)
(the update from `main` and the exclusion of AC-11).

## 1. Goal

A stack is a bet that the claims ahead merge as they are. When the bet is
lost, the scheduler does not repair the stacked head. It puts the branch
back on the head that was approved, binds that head again with the approvals
and review records it had, and lets the chain wait at `merge` in the order
of spec 439, where it pays its update from `main` as any chain does. The
worst case is then today's cost and the checks and reviews of the stack.

Two things keep this safe. The approvals that come back are those given for
the commit the branch is on again, and for no other: when that cannot be
shown, the head is verified and reviewed as a head without approvals. And a
stacked head never enters a fix stage, a question, a block or a rebase: a
defect that the pull request and the head ahead have only together shows
again on the update from `main`, on the same tree, and goes to the fix loop
there.

## 2. Out of scope

- Creating a stack, the writing of the `stack` record and of what is kept
  beside it (AC-1 gives the shape the sibling fills), the `mergeHold` a
  stacked claim takes, section 3's test before the merge, the slots of the
  train, and the `merge.stack` event with `merge_stacks`:
  `waiting-chain-stacks-on-holder`. That sibling records the event where
  this spec writes its log line (AC-9), and calls this spec's undo when its
  test fails (AC-2, reason `test`).
- What a stacked claim's merge step does when it holds the next merge.
  Until the sibling is built no claim is stacked outside a test.
- The own patch and `judged_paths` (spec 473), and the reviews' context
  after a stacked update (spec 479).
- Spec 439's bound, liveness rule and order, and spec 403's update from
  `main`, for a claim that is not stacked. After an undo the claim is such a
  claim.
- Carrying an approval to a head other than the one it was given for.
- The review criteria, the stage prompts, the list of sensitive paths, the
  CI workflows and the scheduler's settings.

## 3. Acceptance criteria

P is the claim's pull request. A claim is **stacked** as spec 473 AC-2
says; its record is `stack`, H is `stack.head`, B is `stack.base` and
`before` is `stack.before`. The **claim ahead** is the claim of issue
`stack.base_issue`. A hold is **in force by (a) to (c)** as spec 439
section 3 defines it, without (d). The names of functions and actions are
the implementer's; the names of fields, the event, the reasons and the log
kind are as given.

- AC-1. **What is kept beside the stack, and the record that a head was
  stacked.** Given the chain state type and `schemas/scheduler/claim.json`,
  then the state has two optional fields.
  `stackKept` is `null` or an object with exactly these six fields, all
  required: `pr` (an integer of at least 1); `head` (a non-empty string,
  the approved head); `approvals` (`null` or the shape of the state's
  `approvals`); `mainUpdate` (`null` or the shape of the state's
  `mainUpdate`); `review_record` and `security_review_record` (each `null`
  or the shape of the claim's `review_record`). It holds what the claim
  held for `before` when it was stacked, and counts only while the claim
  is stacked and `stackKept.pr` is `stack.pr` and `stackKept.head` is
  `stack.before`.
  `stackedOnce` is `null` or `{ pr, head }`, both required (an integer of
  at least 1, a non-empty string). One exported function answers whether a
  state was stacked on the head it binds: true only when `stackedOnce.pr`
  is the bound pull request and `stackedOnce.head` its bound head.
  Given a claim file without either field, or with `null`, then it
  validates and loads as today. Given either with a field missing, of
  another type or beside those named, then the schema refuses the claim.
  No source file under tools/scheduler/src/ assigns `stackKept` other than
  to remove it; the sibling's stacking writes it.

- AC-2. **When a stack is broken.** Given a stacked claim in stage
  `verify`, `review` or `merge`, or `waiting` with `review` as the stage it
  resumes, then its stack is broken when one of these holds, read in this
  order, and the first that holds gives the reason:
  - `ahead`: pull request `stack.base_pr` has not merged with B as its
    head, and no claim of `stack.base_issue` on disk binds `stack.base_pr`
    and B with its own hold in force by (a) to (c). A claim ahead that
    binds B with such a hold settles it without a request to GitHub; in
    every other case the pull request is read from GitHub, and one that is
    merged with a head other than B is broken too;
  - `bound`: the claim's own `mergeHold` names P and H and fails only (c);
  - `left`: the claim has no `mergeHold` that names P and H *(agent's
    call: the design names the hold of the claim ahead; a stacked claim
    whose own hold ended has no rule for its merge step, so it is undone
    like one whose hold a transition removed)*.
  The fourth reason, `test`, is given by the caller: the merge step of
  `waiting-chain-stacks-on-holder` calls the undo of AC-5 with it when
  section 3's test of the design fails. This spec exports the undo so that
  it can, and its own tests call it with `test`.
  The part that needs no request (the claim ahead and the claim's own
  hold, at a given time) is a pure exported function. A read from GitHub
  that fails ends the step as a failed read does today, and nothing is
  undone.

- AC-3. **Where the check is made.** Given a stacked claim on disk, then
  AC-2's check is made, and a broken stack undone (AC-5), before anything
  else is done for the claim:
  - at the start of every driver step of the claim: the slot-free steps of
    `verify` and `merge` (spec 346), after a merge step has recorded a pull
    request GitHub reports merged as today; the launch of a review or a
    security pass; and the resume of a postponed review;
  - on every tick, for a stacked claim that has no drive in flight and got
    no such step in the tick (one that waits for a running slot or for a
    postponement to pass);
  - while a run of the claim is in flight, at least once every
    `PENDING_WAIT_S` seconds (AC-6).
  A claim in a transient outage (spec 015) still gets the full check
  unless it carries a pending event. When a pending event has an outage
  or has reached the failure threshold in spec 006 AC-7, the tick checks
  local stack state but defers remote reads and any undo until the
  driver runs the pending retry. An auxiliary check
  cannot reset the pending failure count or postpone that retry. When
  the retry is due, the driver checks the stack before applying the
  pending event. Given a train of three in which the first stacked claim
  is undone, then the claim stacked on it is
  broken by `ahead` and is undone at its own next check, with no rule of
  its own.

- AC-4. **The stacked chain's own transitions.** Given a stacked claim and
  an event that today's machine would answer with a state that no longer
  holds the stack's hold on the path (spec 439 AC-5: a failed check or a
  failed board run, a finding or a request for changes, a scope failure, a
  review or verify failure at its bound, a conflict or `mergeable: false`,
  a refused merge, a moved head, a question, a pause, a block, another
  pull request or track, a release or an abandonment), other than the
  merge of P, then the stack is undone with reason `left` and the event is
  not applied: the claim's history gains one line that names the event and
  what it reported (the failed check's name, the finding's `what`, the
  refusal's detail), and nothing else of it is carried, no fix input
  included. An event that ends the claim whatever its stage (a release by
  liveness or after repeated scheduler errors, an abandonment) is then
  applied to the restored state, as it is to any claim at `merge`.
  The transitions spec 439 AC-5 keeps a hold through (a pending verify, a
  wait for a board run, the security pass after the normal review, a
  postponed review, a failed run that is tried again, the approval that
  returns the chain to `merge`) are as today and keep the stack.
  Given any state that is stacked and any event, then the machine gives no
  state that binds H in stage `fix`, `plan`, `implement`, `spec`,
  `design`, `question-check`, `paused` or `blocked`, and no action that
  starts a fix, rebases the branch, merges `main` into it or asks a
  question. The driver's own rebases (the recovery of a refused merge,
  spec 352; verify's rebase of a conflicting pull request, spec 097; the
  rebase for the HIL workflow, spec 293; the rebase after a block ends,
  spec 060) are not made for a stacked claim: where a step would make one,
  the stack is undone instead.

- AC-5. **The undo.** Given a broken stack with reason R, when it is
  undone, then, in this order and inside spec 403 AC-11's exclusion (a
  merge step already inside it does not take it again):
  1. `before` is pushed to P's branch with a lease on H
     (`--force-with-lease=<branch>:<H>`), the push the scheduler's rebase
     uses. No other ref is written and nothing is merged or rebased.
  2. The machine receives the event `stack_undone` with `reason` R, and
     the resulting state binds P at `before` with stage `merge`; `stack`
     and `stackKept` are `null`; `mergeHold` is `null`; `mergeQueued` is as
     it was; `stackedOnce` is `{ pr: P, head: before }`; `approvals` is that
     of `stackKept`, and `mainUpdate` is too when it names P and `before`
     as its `head` and is `null` otherwise; and every field of one head
     that the `main_update` transition resets today (`securityPass`,
     `pendingSince`, `checksRerun`, `checkRerun`, `hilJudged`,
     `hilUnconfirmed`, `mainRetest`, `unchangedWithoutVerdict`, `refusal`,
     `resumeSession`) is reset, with `mainUpdateScope`, `resumeStage` and
     `postponedUntil` `null`. A board request or an open board wait on H
     is dropped with a note, as the rebase's push drops one (spec 406
     AC-6). The counters of the ledger (`fixes`, `conflictRounds` and the
     others) and `sensitive` are unchanged, and no fix, conflict round or
     attempt is counted.
  3. The claim's `review_record` and `security_review_record` are those of
     `stackKept` (absent where `stackKept` holds `null`), its record of a
     run on H is removed, and the claim file is written. The worktree is
     brought to `before` as a worktree is brought to a bound head today.
  The removal of the hold is recorded as spec 439 AC-8 records any
  (`merge.hold` with `ended_by` `bound` when the hold failed (c),
  otherwise `left`).
  **Approvals only for the head they were given for.** The state goes to
  `merge` with the kept approvals only when `stackKept` counts (AC-1),
  `before` is the first parent of H, and `stackKept.approvals` names P and
  `before` and covers what the diff requires (spec 352 AC-1's coverage, as
  the `main_update` transition reads it). In every other case the undo
  still pushes `before`, and the state binds it with stage `verify`,
  attempt 1, `approvals` and `mainUpdate` `null` and no restored review
  record, so that the head is verified and gets every required review as
  a head without approvals does.
  After the undo the claim is not stacked. Its next merge step is spec
  439's: it waits behind a hold or behind a claim ahead of it by
  `mergeQueued`, merges at once when `before` contains `main`'s head, and
  otherwise takes spec 403 AC-2's update in its turn, with the reviews of
  spec 403 AC-5 to AC-9.

- AC-6. **A run in flight.** Given a review or a security pass of a
  stacked claim that is running when AC-3's check finds the stack broken,
  then the run's processes are ended through the process group the runner
  started, never by a match on a name or a command line; its result file
  is not read and gives the machine no event; no attempt, failure, outage
  or fallback is counted for it; its usage and its end are recorded as
  those of a run the scheduler ended, with the reason `stack undone`; and
  the undo of AC-5 follows in the same step. A run that ended on its own
  before the check is judged as today, and AC-4 applies to its event.
  Given a run whose stack is not broken, then the check changes nothing
  about it.

- AC-7. **A push that does not go through, and a stop between the push
  and the write.** Given the push of AC-5 fails, then the driver reads P's
  head from GitHub:
  - it is H: the failure was not the lease. The step fails as a failed git
    command does today, the claim is unchanged, and the next check tries
    again;
  - it is `before` (a scheduler stopped after the push and before the
    claim's write, or a hand that put the branch back): the undo goes on
    from step 2 without a push;
  - it is another commit X: nothing is restored. `stack` and `stackKept`
    are removed, `stackedOnce` is not set, and the claim takes today's
    `head_moved` route with X, which binds X without approvals and
    verifies it.
  Given a step of a stacked claim that finds P's head on GitHub equal to
  `before` before any push, then the same holds: the undo is completed
  with the reason AC-2 gives at that moment, or `left` when it gives none,
  and it is not treated as a head moved by another writer. Given an event
  that ends the claim (AC-4) and a push that fails, then the ending is
  applied all the same and the log line of AC-9 has `result:
  "not-restored"`.

- AC-8. **Stacked once.** Given a state whose `stackedOnce` names the
  bound pull request and head, then AC-1's function answers true, through
  every later wait, merge step and refused merge on that head, and after a
  restart. Given a transition whose result binds another pull request or
  another head (the update from `main`, a fix's new head, a moved head),
  then `stackedOnce` is removed in that transition, as approvals of
  another head are. Nothing in this spec reads the answer:
  `waiting-chain-stacks-on-holder` stacks no claim for which it is true.

- AC-9. **The log line.** Given an undo, then the log has
  `{ kind: "merge-stack", issue, pr, head, before, base, base_pr, since,
  result, reason }` once, with `head` H, the fields of the record, the
  reason of AC-2 or AC-4, and `result`: `undone` when the claim returned
  to `merge` with its approvals, `unapproved` when AC-5 sent it to
  `verify`, and `not-restored` for AC-7's third case and its last
  sentence. The claim's history gains a line that gives the reason and
  both heads.

- AC-10. **A claim that is not stacked, and no store.** Given a claim
  without a `stack` record that counts, then no check of AC-3 is made for
  it, no request is sent that is not sent today, and every existing test
  of the machine, the driver and the loop keeps its expectation, except
  the table of every event in every stage, which gains `stack_undone`
  (valid only for a stacked state in the stages of AC-2, invalid
  elsewhere). `stackKept` and `stackedOnce` are two more fields of the
  claim record, in the claims dataset the recovery catalog already
  classifies, and the log line is one more line of the existing log: no
  persistent data store is added, moved or reclassified.

- AC-11. **Tests build the stack by hand.** The tests build the repository
  of spec 473 AC-14 (`main` at M, a holder branch with head B, a second
  branch with `before` and the merge commit H whose parents are `before`
  and B, pushed as P's branch), write `stack`, `stackKept` and the
  `mergeHold` of both claims into the claim files themselves, and read the
  branch on the origin after each undo.

## 4. Interfaces and files

The scheduler's sources and tests are sensitive paths (tools/scheduler/);
the files the implementation changes or adds are these.

- `tools/scheduler/src/chain/types.ts`: `stackKept`, `stackedOnce`, the
  event `stack_undone` and its reasons (AC-1, AC-5).
- `tools/scheduler/src/chain/machine.ts`: the `stack_undone` transition,
  the rule that a stacked state leaves the path only through it, and the
  removal of `stackedOnce` with another head (AC-4, AC-5, AC-8).
- `tools/scheduler/src/chain/own-patch.ts` and
  `tools/scheduler/src/chain/merge-freshness.ts`: the pure parts (whether
  `stackKept` counts, whether a state was stacked on its head, whether a
  stack is broken by the claim ahead or by its own hold) (AC-1, AC-2).
- `tools/scheduler/src/chain/driver.ts`: the check at the start of a
  step, the events that undo, the push with its lease, the restored review
  records, the reading of GitHub's head after a failed push, the rebases
  not made for a stacked claim, and the log line (AC-2 to AC-7, AC-9).
- `tools/scheduler/src/service/loop.ts`: the check of the stacked claims
  that got no step in a tick (AC-3).
- `tools/scheduler/src/runner/`: the ending of a run in flight by its
  process group and the record of a run the scheduler ended (AC-6).
- `tools/scheduler/src/state/claims.ts` and `schemas/scheduler/claim.json`:
  the two fields (AC-1).
- `tools/scheduler/src/`: any other source of the scheduler the change
  reaches, such as a new module for the undo.
- `tools/scheduler/test/`: the tests of section 5, with their fixtures and
  helpers. Tests found to pin what changes:
  `tools/scheduler/test/chain.test.ts` (the table of every event in every
  stage gains `stack_undone`, AC-10, and the cases of AC-4, AC-5 and AC-8);
  `tools/scheduler/test/schema.test.ts` and
  `tools/scheduler/test/state.test.ts` (the two fields and the claim's
  round trip, AC-1). The searches for spec 439 AC-5 and spec 352 AC-5 in
  the tests, and for the files above, found no assertion that this change
  makes false, because a claim that is not stacked behaves as it did
  (AC-10); the tests of a moved head that must not get its old approvals
  back (in tools/scheduler/test/driver-2.test.ts, chain.test.ts and
  driver-merge-freshness.test.ts) stay as they are and pass.

No persistent data store changes (AC-10), so the recovery catalog and its
register are not touched. Unchanged, and so not listed: the stage prompts
and profiles, the list of sensitive paths, the result schemas, the event
schema and the event-kind registry, the CI workflows and the GitHub
client.

## 5. Verification

All of it is tests that `pnpm test` runs, so CI's required `test` check
carries it; they live under the test directory section 4 names and use the
repository and claims of AC-11.

- AC-1: the schema accepts a claim without the two fields, with `null`
  and with full records, and refuses each with a missing field, an extra
  field and a wrongly typed one; a claim with both round-trips through the
  claim store; the function of `stackedOnce` is true for the bound pull
  request and head and false for another of either.
- AC-2: the check, with a GitHub client the test supplies: a claim ahead
  that binds B with a hold in force is not broken and no pull request is
  read; a claim ahead in `fix`, one bound to another head, one whose hold
  is past the bound and none on disk are each `ahead` while the pull
  request is reported open; none on disk is not broken when the pull
  request is reported merged at B, and `ahead` when merged at another
  head; the claim's own hold past the bound is `bound` and an absent one
  `left`.
- AC-3: a slot-free step of a stacked claim at `verify` and at `merge`
  whose claim ahead went to `fix` undoes the stack before any check is
  read or any merge request sent; a tick undoes a stacked claim that waits
  for a slot at `review` and one in `waiting`; a train of three is undone
  down to the holder within two ticks.
- AC-4: for a stacked state, each of a failed required check, a failed
  board run, a scope failure, a review with a finding, a review that
  requests changes, a security pass with a finding, `mergeable: false` at
  the merge step, a moved head, verify's question and a block on `main`
  gives the undone state and a history line, and starts no fix; a pending
  verify, a board wait, the security pass after an approval, a postponed
  review and the approval that returns to `merge` keep the stack; a
  release after repeated errors leaves the branch on `before` and the
  claim released. Over every event of the table and every stacked state,
  no resulting state binds H in a stage AC-4 excludes.
- AC-5: after an undo the origin's branch is `before`; the claim file has
  stage `merge`, the kept approvals, `mainUpdate` and both review records,
  no `stack`, `stackKept` or `mergeHold`, the `mergeQueued` it had and
  `stackedOnce`; a `merge.hold` event is recorded. The same undo with
  `stackKept` absent, with `stackKept.head` another commit, with approvals
  that lack the security approval of a sensitive diff, and with an H whose
  first parent is not `before`, each leaves the claim at `verify` on
  `before` with no approvals. A next merge step of the undone claim waits
  behind a holder with `hold-wait`, and with no holder and `main` moved
  takes the update from `main`.
- AC-6: with a fake runner whose run does not end, a tick after the claim
  ahead left the path ends the run through the runner's handle, applies no
  review event, counts no attempt and undoes the stack; the run of a claim
  whose stack holds goes on.
- AC-7: a push that fails with the branch still on H leaves the claim
  unchanged; with the branch on `before` (set by the test before the step)
  the undo completes and the claim has its approvals; with the branch on a
  third commit the claim binds that commit at `verify` without approvals,
  `stack`, `stackKept` or `stackedOnce`.
- AC-8, AC-9: `stackedOnce` survives a merge step that waits and a reload
  of the claim, and is gone after a `main_update`; each undo above writes
  one `merge-stack` line with its reason and result.
- AC-10: the existing tests of the changed files pass with their
  expectations unchanged but for the table of events.

The implement stage, once, before its change: it runs the new test file
on `main` and reports in the pull request's description that it fails. The
review reads that as a claim. The review, by reading the diff it is handed:
that no source file assigns `stack` or `stackKept` other than to remove
them and to set `judged_paths` (AC-1, spec 473 AC-14); that a run is ended
only through the runner's own handle of its process group (AC-6); and that
the marks of the status line are on the criteria named.

## 6. Open decisions

None.
