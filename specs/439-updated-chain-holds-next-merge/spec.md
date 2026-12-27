# 439. A chain the scheduler updated from main holds the next merge

Status: written 2026-12-24 for issue #1774 (plan #1773). Marks
[001-scheduler-core](../001-scheduler-core/spec.md) AC-15 and
[023-waiting-claim-is-not-stalled](../023-waiting-claim-is-not-stalled/spec.md)
AC-5 (a wait at `merge` under this spec does not count toward
`liveness_hours`, AC-7). Marks
[403-verified-head-contains-main](../403-verified-head-contains-main/spec.md)
section 1's paragraph on cost, AC-1, AC-2 and AC-11 (an update takes a hold,
other chains wait, and the exclusion covers the order check),
[009-postponed-chain-holds-slot](../009-postponed-chain-holds-slot/spec.md)
AC-5 and [016-fair-slot-scheduling](../016-fair-slot-scheduling/spec.md) AC-4
(the holder's launch comes before other claims in listing order). All three
are built. Not a correction of a landed spec (spec 200): the hold, the order
and the wait are behaviour no landed criterion describes. No ADR: the choice
is not costly to reverse (one field on a claim and one check in the merge
step), and section 1 gives its reasons.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [charter](../../docs/charter.md) ("Bottlenecks to delivery
speed must be periodically sought out, identified and eliminated");
[delivery-system design](../../docs/delivery-system-design.md) section 6.3
(the paragraph on a review after the scheduler's update from `main`) and
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design); [design tree](../../docs/design-tree.md) L2;
[ADR 0045](../../docs/decisions/0045-scheduler-checks-merge-freshness.md);
[403-verified-head-contains-main](../403-verified-head-contains-main/spec.md)
(the check before a merge, the update and the exclusion);
[346-verify-and-merge-without-running-slots](../346-verify-and-merge-without-running-slots/spec.md)
(a merge step takes no running slot);
[370-pipeline-stop-runs-first](../370-pipeline-stop-runs-first/spec.md) AC-2
and [016-fair-slot-scheduling](../016-fair-slot-scheduling/spec.md) (the
order in which running slots are granted).

## 1. Goal

A chain whose merge step found `main` ahead and updated its branch (spec 403
AC-2) merges next. While its updated head is verified and reviewed, no other
chain's merge step merges or updates, so `main` does not move under it and it
is not updated a second time. The other approved chains wait at `merge`, in
the order they were first approved, and each then pays one update of its own.

### What went wrong

Since spec 403 merged (2026-12-24T00:07Z) the event store holds 50
`merge.main_update` events for 75 merges in 25 hours, every one with
`patch_unchanged` true. Spec 403 argues that the chains together always
progress, and they do, but the chain that progresses is the one whose verify
is shortest. `main` moved about every 20 minutes; a board-gated chain's
verify takes 20 to 60 minutes, so it loses every race. #1206 was approved at
16:13Z and updated 6 times, unmerged four hours later. #1196 was first
approved at 10:41Z and had 6 updates, 5 conflicts and one board failure.
#1136 merged after 7 updates and 14 review runs for a patch nobody changed.
Each update costs a verify and one or two scoped reviews.

### The choice

An order, not a bound. Spec 403 section 1 rules out a bound on updates,
because it ends in a merge on an old `main` or in dropped work. An order does
neither: every merge is still of a head that contains `main`'s head, verified
and approved as that head (spec 403 AC-11, and the maintainer's answer to
question #8003529078 recorded there, which this spec leaves as it is).

- **The hold.** The update itself takes the hold. Nothing is reserved before
  a chain has paid for an update, so an approved chain whose head is still
  fresh merges at once, as today.
- **The order among waiting chains is first approval.** A chain keeps the
  time of its first merge step for its pull request through later updates and
  fixes, so the chain that has waited longest updates next, and a chain that
  lost its hold to a failed check is first again once it is approved. Shortest
  verify first would lower the average wait and starve the board-gated chains,
  which is the fault.
- **A documentation-only merge does not go ahead of a head that holds.** Any
  merge moves `main`, and spec 403 AC-1 then updates the holder again: for a
  board-gated head that is another board run of 20 to 60 minutes and another
  chance of a board failure, against a wait of the same length for the
  documentation pull request. So a hold stops every merge step, whatever its
  track or diff. When no chain holds, a merge that needs no update (a fresh
  head, or spec 403 AC-3's documentation-only skip) is sent at once, whatever
  the order: it costs no chain an update, since every waiting chain has its
  update still ahead of it. A documentation-only pull request that needs an
  update takes its place by first approval like any other.
- **The bound on a hold is 120 minutes of running time.** It has to cover a
  board-gated verify (up to 60 minutes observed, and the 30-minute wait for a
  board run's report) and the two reviews after it. The verify stage's own
  bound (6 hours) is too long to stop every merge for. A hold that reaches
  the bound passes to the next chain; the chain that lost it is first in the
  order when it reaches `merge` again.
- **The holder's review takes the next running slot.** While the holder
  waits for a slot, every merge waits, so its review is launched before the
  other chains' runs (AC-6).

### What it does not give

A chain behind a board-gated holder waits for that holder's verify, not its
own. So the issue's third measure ("no approved pull request stays unmerged
for more than two of its own verify durations") cannot hold for a short pull
request queued behind a long one; what holds is that a chain waits for at
most the holds ahead of it, each at most 120 minutes. The measures the
change is judged by are the others: at most two `merge.main_update` events
per pull request between its first approval and its merge, fewer than 0.3
such events per merge, and no rise in `final_chain_hours`. AC-8's event
gives delivery reflection the length of every hold and how it ended.

## 2. Out of scope

- Everything spec 403 decides and this spec does not mark: when a head is
  fresh, the update by a merge of `main`, the documentation-only skip, the
  patch comparison, the context and scope of the reviews after an update, and
  the rule that approvals belong to one head.
- A bound on the updates of one pull request, and a merge on a head that does
  not contain `main`'s head.
- A merge queue, a speculative update of a waiting chain onto the holder's
  head, and GitHub settings.
- A writer other than the scheduler that moves `main` (a merge by hand). The
  holder is then updated again and keeps its hold (AC-1).
- The order in which issues are claimed, the turn between standing agents
  and chains, and the place of pipeline-stopping launches and answered
  resumes (specs 370 and 016), which stay ahead of the holder's launch.
- The rebase recovery of a refused merge (spec 352) and the conflict fix
  (spec 024): a chain in either has left the path a hold covers.
- A setting for the bound, and a metric of its own. AC-8's event and log
  lines are the data.

## 3. Acceptance criteria

P is a chain's pull request and H the head its claim binds, as in spec 403.
The names of functions are the implementer's; the names of events, log kinds,
fields and the constant are as given.

A claim **holds the next merge** when its chain state carries `mergeHold`,
`{ pr, head, since }`, and all of these are true:

- (a) `pr` and `head` are the pull request and head the claim binds;
- (b) the chain's stage is `verify`, `review` or `merge`, or `waiting` with
  `review` as the stage it resumes;
- (c) the running time from `since` to now is less than `MERGE_HOLD_MAX_MIN`,
  a named constant of 120 minutes that no setting changes, with the host's
  downtime left out as spec 100 AC-7 leaves it out of the pending window;
- (d) no other claim that meets (a) to (c) has an earlier `since`, or the
  same `since` and a lower issue number.

At most one claim holds at a time, by (d).

- **AC-1. An update from main takes the hold.** Given spec 403 AC-2's update
  has pushed H' for a chain in the merge stage, when the machine receives the
  `main_update` event, which now also carries `at` (the driver's time of the
  push), then the resulting state carries `mergeHold` with `pr` P, `head` H'
  and `since`: the `since` of the hold the claim held on H when the step
  began (an update of the holder itself, after a writer other than the
  scheduler moved `main`), and otherwise `at`. The log has
  `{ kind: "merge-order", issue, pr, head, result: "hold-taken", since }`,
  with `head` H'. A merge request sent for a fresh head or under spec 403
  AC-3, and an update that ends in a conflict, take no hold. Everything else
  in spec 403 AC-2 is as it was.

- **AC-2. Amended by [486-waiting-chain-stacks-on-holder](../486-waiting-chain-stacks-on-holder/spec.md) AC-1: a chain that waits behind a hold is stacked on the last head of the train when that criterion's conditions hold, and for that it fetches, merges and pushes. While a chain holds, every other merge step waits and starts
  nothing.** Given a chain X in the merge stage whose pull request is open,
  not a draft, with GitHub's head equal to H and `mergeable` not `false`,
  when X's merge step runs and another claim holds the next merge, then the
  step makes no fetch for spec 403 AC-1, no comparison, no update and no
  merge request, launches no agent, and gives the machine no event except
  the recording of `mergeQueued` that AC-3 asks for: X stays in `merge` with
  its state unchanged but for that field, takes no running slot (spec 346), and
  gets a step on each later tick. The log has `{ kind: "merge-order", issue,
  pr, head, result: "hold-wait", behind, behind_pr, behind_head }`, naming
  the holder's issue, pull request and head, once for each holder head a
  process sees X wait behind, not once a step. This holds for the
  implementation, spec and design tracks and for a documentation-only pull
  request, and whether or not X's head contains `main`'s head. What the merge
  step does today before the check of spec 403 AC-1 it still does first: a
  pull request GitHub reports merged is recorded as merged, and a moved head,
  a draft and `mergeable: false` are handled as today, hold or no hold.

- **AC-3. Amended by [486-waiting-chain-stacks-on-holder](../486-waiting-chain-stacks-on-holder/spec.md) AC-6: a stacked claim that holds the next merge makes the tree test in place of the fetch and comparison, and takes no update. With no hold, a merge that needs no update goes at once, and the
  chain approved first updates next.** The chain state carries `mergeQueued`,
  `{ pr, at }`: the time of the chain's first merge step for P. It is set
  when any merge step for P runs, one that waits under AC-2 as much as any
  other, and the state has none for P (a chain that reaches `merge` during a
  hold is so ordered by its first step, not by its place in listing order), is kept through every
  later update, fix and review of P, and is replaced when the chain works on
  another pull request. Given X's merge step as in AC-2, when no other claim
  holds the next merge, then the step makes spec 403 AC-1's fetch and
  comparison. When the result is `fresh` or `docs_only`, the merge request is
  sent as spec 403 says, whatever the order. When the head needs spec 403
  AC-2's update, the update runs only if X itself holds the next merge or no
  other claim is ahead of X. A claim is ahead of X when it is in the merge
  stage with a pull request, is not in a transient outage (spec 015), and
  its `mergeQueued` for its pull request has an earlier `at` than X's, or
  the same `at` and a lower issue number; a claim without `mergeQueued` for
  its pull request is not ahead. Otherwise X waits as in AC-2, with no
  update and no merge request, and the log line's `result` is `queue-wait`
  and `behind`, `behind_pr` and `behind_head` name the first claim ahead.

- **AC-4. The check and the taking of a hold are exclusive, and both survive
  a restart.** Given two chains of one scheduler process whose merge steps
  run at the same time, then the reading of the other claims for AC-2 and
  AC-3, the fetch, the comparison, the merge requests and an update's push
  all lie inside spec 403 AC-11's exclusion, and no other chain's reading
  runs between an update's push and the moment that reading can see the hold
  it took. So of two chains that both need an update, exactly one updates
  and the other waits. `mergeHold` and `mergeQueued` are part of the claim:
  `schemas/scheduler/claim.json` accepts both, a claim without them loads as
  having neither, and after a restart the same claim holds, with the same
  `since`. A scheduler stopped between the push and the claim's write takes
  spec 403 AC-2's `head_moved` route, and no claim holds.

- **AC-5. Amended by [482-broken-stack-restores-approved-head](../482-broken-stack-restores-approved-head/spec.md) AC-4: for a stacked claim, a transition that would remove the hold for any reason but the merge of P undoes the stack instead, and the claim returns to `merge` on its approved head without a hold. A hold ends when its chain merges, leaves the path or reaches the
  bound.** Given a claim with `mergeHold`, when a transition gives a state
  that fails (a) or (b), then the field is removed in that transition: the
  merge of P; a failed check, a finding or a request for changes that leads
  to a fix; a head moved by anything but the chain's own next update from
  `main`; a rebase or a conflict; a question, a pause or a block; a release
  or an abandonment; another pull request or track. It is kept through a
  pending verify, a wait for a board run, the security pass after the normal
  review, a postponed review and the approval that returns the chain to
  `merge`. A hold that fails (c) holds nothing from that moment, for every
  check of AC-2, AC-3 and AC-6; its field is removed by the chain's next
  transition that removes it for another reason, or replaced by AC-1 when the
  chain updates again, with the new `at` as `since`. A chain whose hold has
  ended and which reaches `merge` again is ordered by its `mergeQueued` like
  any other.

- **AC-6. Amended by [558-private-fix-chain](../558-private-fix-chain/spec.md) AC-6: a ready stage of the private lane is tried before the holder's launch. Amended by [486-waiting-chain-stacks-on-holder](../486-waiting-chain-stacks-on-holder/spec.md) AC-10: the ready launches of the stacked claims of the train are tried next after the holder's, in train order. The holder's ready launch is tried first among the claims on
  disk.** Given a free running slot that the tick is about to grant to a
  chain, and the claim that holds the next merge is among those that may
  start (its review, its security pass, or its postponed review whose reset
  has passed), when the claims on disk are tried for the slot, then the
  holder's claim is tried before the others, whatever its place in listing
  order, and before the shortlist. It is not put ahead of a ready
  pipeline-stopping launch (spec 370 AC-2) or an answered resume (spec 016),
  it takes the chain's turn and not a standing agent's (spec 016 AC-4 and
  AC-5), and the priority and restart admissions apply to it as to any
  claim. With no holder among the startable claims the order is as today.

- **AC-7. A chain that waits is not judged stalled.** Given a chain that
  waits at `merge` under AC-2 or AC-3, when the liveness check judges its
  claim, then the time it has spent waiting does not count as idleness, as a
  `waiting` claim's does not (spec 023): a claim is not expired for a wait
  this spec imposes, however many holds pass before its turn.

- **AC-8. Every hold that ends is recorded.** Given a transition that
  removes `mergeHold` or replaces it with one of another `since`, then the
  scheduler records, through the existing event writer, an event
  `merge.hold` whose payload requires `pr`, `head`, `since` and `ended_by`,
  with the issue and time in the envelope. `ended_by` is `bound` when the
  hold failed (c) at that moment, otherwise `merged` when the transition is
  the merge of P, otherwise `left`. A hold renewed with the same `since`
  (AC-1) records nothing. The event-kind registry and
  `schemas/scheduler/event.json` admit the kind and reject a payload missing
  a field; earlier events are unchanged. The input of delivery reflection
  carries the events as `merge_holds`, built as `main_updates` is built. The
  recorded end-to-end chain that produces `merge.main_update` produces
  `merge.hold` with `ended_by: "merged"`, and is counted by the existing
  check that every kind is produced.

- **AC-9. Amended by [486-waiting-chain-stacks-on-holder](../486-waiting-chain-stacks-on-holder/spec.md) AC-9: a stacked head is merged when the tree test holds in place of containing `main`'s head, and a stacking sends a push that spec 403 would not. Nothing is weakened.** Given any merge request the scheduler
  sends, then spec 403 AC-11's conditions hold as before: GitHub's head
  equals H, H is the sha passed, H has passed verify's gates and holds the
  approvals its diff requires, and H contains `main`'s head or spec 403 AC-3
  applied. The order only delays a request or an update that spec 403 would
  make; it sends none that spec 403 would not. A chain that waited and then
  updated gets spec 403 AC-5 to AC-9's reviews as any updated chain. No
  setting, label or stage result turns the order off or lets a chain pass a
  hold.

## 4. Interfaces and files

The scheduler's sources and tests are sensitive paths (tools/scheduler/);
the files the implementation changes or adds are these.

- `tools/scheduler/src/chain/driver.ts`: the reading of the other claims and
  the wait before spec 403's check, the order before an update, the time on
  the `main_update` event, `mergeQueued`, the log lines and the `merge.hold`
  event (AC-1 to AC-5, AC-8).
- `tools/scheduler/src/chain/merge-freshness.ts`: the pure parts (whether a
  claim holds, which claim is ahead, the constant) and the exclusion's
  extent (AC-2 to AC-4).
- `tools/scheduler/src/chain/machine.ts` and
  `tools/scheduler/src/chain/types.ts`: `mergeHold`, `mergeQueued`, the `at`
  of the `main_update` event, and where the hold is removed (AC-1, AC-5).
  The review case's decisions are not changed.
- `tools/scheduler/src/service/loop.ts`: the holder's place among the claims
  tried for a running slot, and the liveness check of a waiting chain (AC-6,
  AC-7).
- `tools/scheduler/src/state/claims.ts` and `schemas/scheduler/claim.json`:
  the two fields (AC-4).
- `tools/scheduler/src/events/kinds.ts` and `schemas/scheduler/event.json`:
  the kind `merge.hold` (AC-8).
- `tools/scheduler/src/reflection/input.ts`: `merge_holds` (AC-8).
- `tools/scheduler/src/`: any other source of the scheduler the change
  reaches, such as a new module for the order or the liveness gate.
- `tools/scheduler/test/`: the tests of section 5, with their fixtures and
  helpers. Tests found to pin what changes:
  `tools/scheduler/test/chain.test.ts` (its `main_update` events gain `at`,
  and the cases of spec 403 AC-2 and AC-5 gain the hold and its removal,
  AC-1 and AC-5); `tools/scheduler/test/driver-merge-freshness.test.ts` (the
  case of two serialized chains: the second's update now takes the hold, and
  new cases for AC-2 to AC-4); `tools/scheduler/test/merge-freshness.test.ts`
  (the pure parts); `tools/scheduler/test/state.test.ts` and
  `tools/scheduler/test/schema.test.ts` (the claim's round trip and the
  schemas, AC-4 and AC-8); `tools/scheduler/test/events.test.ts` (the new
  kind, AC-8); `tools/scheduler/test/e2e-1.test.ts` and
  `tools/scheduler/test/e2e-event-kinds.test.ts` (the recorded chain that
  produces `merge.main_update` also produces `merge.hold`, AC-8);
  `tools/scheduler/test/loop-slot-free-steps.test.ts` (a waiting merge step
  on a tick, AC-2, AC-6 and AC-7); `tools/scheduler/test/reflection.test.ts`
  (`merge_holds`, AC-8).
- Unchanged, and so not listed for change: the stage prompts and profiles,
  the list of sensitive paths, the result schemas, the CI workflows, the
  GitHub client and the scheduler's settings file.

## 5. Verification

Tests that `pnpm test` runs, on the existing fake-harness world with real
repository pairs and on the pure machine:

- A `main_update` event in the merge stage gives a state with `mergeHold` for
  the new head and `since` equal to the event's `at`; a second update of the
  same holder keeps the first `since`; a fresh merge, a `docs_only` merge and
  a conflict leave no hold (AC-1).
- Two chains in the merge stage, `main` ahead of both. The one approved first
  updates and holds. The other's step then sends no merge request, makes no
  fetch and no push, gives no event, leaves its claim's state as it was but for `mergeQueued`, and
  logs `hold-wait` once over several steps. After the holder's checks and
  reviews it merges without a second update; the other chain then updates
  once, holds and merges. The event store ends with one `merge.main_update`
  for each pull request (AC-1, AC-2, AC-9).
- Chains A and B reach `merge` in that order while X holds, B listed before
  A, so each has a `mergeQueued` from its waiting step. When X merges and
  both need an update, A updates and holds and B waits with `queue-wait`,
  whatever the listing order (AC-2, AC-3).
- The same with a waiting pull request that is documentation only and whose
  head spec 403 AC-3 would merge without an update: it waits while the hold
  is in force and merges on its first step after the holder merged, with
  `docs_only` (AC-2, AC-3).
- With no hold and `main` ahead: the chain with the later `mergeQueued`,
  stepped first, logs `queue-wait` and pushes nothing; the earlier one
  updates. A fresh chain with the later `mergeQueued` merges at once. A
  claim ahead that is in a transient outage does not make the other wait.
  `mergeQueued` survives an update, a fix and a new approval of the same pull
  request (AC-3).
- Two merge steps started together, both needing an update: one branch on
  origin gains a merge commit and the other is unchanged (AC-4). A claim with
  `mergeHold` and `mergeQueued` round-trips; an old claim loads without them;
  a scheduler restarted during a hold finds the same holder (AC-4).
- The hold is removed by each transition AC-5 names (a failed check, a
  finding, a moved head, a conflict, a pause, a release, the merge) and kept
  by a pending verify, a board wait, the security pass and a postponed
  review. With the clock past 120 minutes of running time a waiting chain's
  step proceeds as with no hold, and downtime inside the window does not
  count (AC-5).
- A tick with one free running slot, a holder ready for its review and an
  earlier-listed claim ready for another stage starts the holder's review; a
  ready pipeline-stopping launch and an answered resume still come first;
  without a holder the first claim in listing order starts (AC-6).
- A claim that has waited at `merge` behind holds for longer than
  `liveness_hours` is not expired (AC-7).
- Schema and registry tests accept `merge.hold`, reject a payload without
  `ended_by`, and give `ended_by` `merged`, `left` and `bound` for a merge, a
  failed check and a hold past the bound; the reflection input lists the
  events as `merge_holds`; the recorded chain of the end-to-end tests
  produces the kind (AC-8).

By reading, the review checks that the diff sends no merge request on a path
that skips spec 403 AC-1's comparison, that no setting, label or stage result
is read by the checks of AC-2 and AC-3, that the bound is the one constant,
that the review case's decisions in `tools/scheduler/src/chain/machine.ts`
are as before, and that the files changed under the sensitive paths are
those section 4 lists.

## 6. Open decisions

None.
