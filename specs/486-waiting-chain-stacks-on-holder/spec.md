# 486. A chain that waits behind the merge hold is stacked on the head ahead of it and merges when main holds that head's tree

Status: written 2026-12-26 for issue #1898, the fourth child of the design
for stacked merge updates and the one that creates the first stack. Its
three siblings are built (issues #1895, #1896 and #1897 are closed), and so
are specs 403 and 439, so every mark is plain and this spec's build carries
out the amendments. It marks
[403-verified-head-contains-main](../403-verified-head-contains-main/spec.md)
AC-1 (a stacked claim that holds makes the tree test, AC-6 here) and AC-11
(the exclusion and what a merged head must show, AC-9 here);
[439-updated-chain-holds-next-merge](../439-updated-chain-holds-next-merge/spec.md)
AC-2 (a chain that waits is stacked when it can be, AC-1 here), AC-3 (a
stacked claim that holds, AC-6 here), AC-6 (the train's launches, AC-10
here) and AC-9 (what is not weakened, AC-9 here); and
[473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) AC-14
(the stacking now writes the `stack` record, AC-3 here). Not a correction of
a landed spec (spec 200): stacking is behaviour no landed criterion
describes. No ADR: the design and ADR 0048 decide the rule, and what this
spec adds is marked *(agent's call)*.
Class: tooling. Domain: automation.
Parent: docs/designs/stacked-merge-updates.md
Derives from: [stacked merge updates](../../docs/designs/stacked-merge-updates.md)
sections 3, 4 and 8; [delivery-system design](../../docs/delivery-system-design.md)
section 6.3 (the paragraph on a stacked update); [design tree](../../docs/design-tree.md)
L2 and L4; [ADR 0045](../../docs/decisions/0045-scheduler-checks-merge-freshness.md)
and [ADR 0048](../../docs/decisions/0048-stacked-head-merges-on-a-tree-test.md);
[403-verified-head-contains-main](../403-verified-head-contains-main/spec.md)
(the check before a merge, the update, the exclusion);
[439-updated-chain-holds-next-merge](../439-updated-chain-holds-next-merge/spec.md)
(the hold, the order, the holder's slot);
[473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) (the
`stack` record, the own patch, `judged_paths`);
[479-review-after-stacked-update](../479-review-after-stacked-update/spec.md)
(the reviews of a stacked head, `patch_unchanged`);
[482-broken-stack-restores-approved-head](../482-broken-stack-restores-approved-head/spec.md)
(`stackKept`, `stackedOnce`, the undo and its log line).

## 1. Goal

While one pull request holds the next merge, the first approved chain behind
it no longer waits idle. Its merge step merges the head ahead of it into its
own approved head, pushes the result, and verify and the required reviews
run on that stacked head while the holder's run. When the holder merges, the
stacked chain holds the next merge and merges at once, with no update from
`main`, provided `main` holds exactly the tree its head was stacked on and
the merge lands exactly the tree that was checked and reviewed.

Everything the siblings built is inert until a stack exists. This spec
creates it, passes the hold down the train, makes the test before the merge,
gives the train its running slots and records every stack that ends.

## 2. Out of scope

- The `stack` record's shape, the own patch and the writing of
  `judged_paths` (spec 473); what the reviews of a stacked head are told
  (spec 479); when a stack is broken by the claim ahead or by the claim's
  own hold, the undo and its push, `stackKept`'s and `stackedOnce`'s shape
  (spec 482). This spec calls the undo and changes nothing in it but the
  event of AC-11.
- Spec 439's bound on a hold, its liveness rule and its order, and spec
  403's check and update for a head that is not stacked.
- Carrying an approval from one head to another, a merge queue, a GitHub
  setting, a merge method other than squash.
- A setting, label or stage result that turns stacking on or off or changes
  `STACK_MAX`.
- The stage prompts and profiles, the review criteria, the list of
  sensitive paths, the CI workflows and the scheduler's settings file.

## 3. Acceptance criteria

P is a chain's pull request. Y is a chain in the merge stage that is not
stacked, and `before` the head its claim binds. A claim **holds the next
merge**, and a hold is **in force by (a) to (c)**, as spec 439 section 3
says; a claim is **stacked** as spec 473 AC-2 says. The **train** is the
holder and then, repeatedly, the claim on disk that is stacked, whose
`stack.base_issue`, `stack.base_pr` and `stack.base` are the issue, the pull
request and the bound head of the member before it, and whose own hold is in
force by (a) to (c). B is the bound head of the train's last member, and M
the head of `origin/main` after the step's fetch. The names of functions are
the implementer's; the names of fields, events, log kinds, results and the
constant are as given.

- AC-1. **When a waiting chain is stacked.** Given Y's merge step, after
  what the step does first today (a pull request GitHub reports merged is
  recorded, and a moved head, a draft and `mergeable: false` are handled),
  with `mergeQueued` set as spec 439 AC-3 says, when another claim holds the
  next merge, then the step stacks Y (AC-2, AC-3) when all of these hold,
  and otherwise waits as spec 439 AC-2 says, with its `hold-wait` line and
  no fetch:
  - Y is not stacked, and spec 482 AC-1's function says Y was not stacked
    on the head it binds;
  - every stacked claim on disk is in the train *(agent's call: a stacked
    claim outside it is due its undo and returns to the order with the
    `mergeQueued` it had, so until then the order is not settled)*;
  - no claim outside the train is ahead of Y by spec 439 AC-3's rule
    *(agent's call: the design's "no claim is ahead of Y" cannot count the
    holder and the stacked claims, which are ahead of every waiting chain
    and are what Y is stacked on)*;
  - fewer than `STACK_MAX` claims of the train are stacked. `STACK_MAX` is a
    named constant of 3 that no setting changes;
  - after a fetch of `origin`, M is B or an ancestor of B *(agent's call:
    the record's `main_sha` is a `main` the stacked head contains, as
    section 5 of the design relies on; a `main` that a hand moved past the
    holder is the holder's to update first)*, and the branch of the pull
    request ahead has B as its head on `origin`;
  - the merge and the prediction of AC-2 succeed.
  This holds for the implementation, spec and design tracks and for a
  documentation-only pull request.

- AC-2. **The stacked head and the prediction.** Given AC-1's other
  conditions hold, then the driver puts Y's worktree at `before` as spec 403
  AC-2's update does (a moved remote head is reported first as
  `head_moved`) and merges B into it under the bot identity, giving a merge
  commit H whose parents are `before` and B, in that order. It does not
  rebase. Any conflict, a Children append included, aborts the merge: no
  resolution is made, spec 201's included. It then makes a commit C with
  B's tree and M as its only parent, which no ref names and which is never
  pushed, and runs `git merge-tree --write-tree C H`: the prediction
  succeeds when the command ends clean and the tree it gives is the tree of
  H. Given a conflict or a failed prediction, then the worktree is left at
  `before`, nothing is pushed or written, no `rebase_conflict` and no other
  event reaches the machine, Y waits as spec 439 AC-2 says, and the log has
  `{ kind: "merge-stack", issue, pr, head, base, base_pr, result:
  "not-stacked", reason }` with `head` `before` and `reason` `conflict` or
  `prediction`. The attempt is not made again in the process for the same
  `before`, B and M.

- AC-3. **The claim is written, then the head is pushed.** Given H of AC-2,
  then, in this order:
  1. The machine receives an event `stacked` with `before`, `after` (H),
     `base` (B), `base_pr`, `base_issue`, `main_sha` (M), `patch_unchanged`,
     `at` (the driver's time) and the claim's `review_record` and
     `security_review_record`. `patch_unchanged` is the result of spec 479
     AC-5's call. The event is valid only for a state in stage `merge` that
     is not stacked. The resulting state binds P at H in stage `verify`
     with attempt 1 and a new pending window; `approvals` no longer count
     for the bound head, and every field of one head that the `main_update`
     transition resets is reset as there; `stack` is `{ pr, before, head: H,
     base: B, base_pr, base_issue, main_sha: M, since: at, patch_unchanged,
     judged_paths: null }`; `stackKept` is `{ pr, head: before, approvals,
     mainUpdate, review_record, security_review_record }` with what the
     state and the claim held for `before` (`null` where there was none);
     `mergeHold` is `{ pr, head: H, since: at }`; `mergeQueued`, the
     ledger's counters and `sensitive` are unchanged. The claim's own
     `review_record` and `security_review_record` stay, since a scoped
     review starts from them (spec 479 AC-6). A session waiting to be
     resumed is dropped as after any new head.
  2. The claim file is written.
  3. H is pushed to P's branch with a push that carries no force option.
  *(agent's call: the design names the push before the machine's event.
  Written first, a scheduler stopped before the push leaves a claim whose
  next step finds GitHub's head on `before` and completes the undo by spec
  482 AC-7, with the approvals kept. Pushed first, it would leave a head
  that holds another pull request's changes and no record of it, which the
  `head_moved` route would verify against `main` and send to a fix nobody
  can make.)* Given the push fails, then the stack is undone in the same
  step as spec 482 AC-7 says for what GitHub's head then is, with the
  reason `left`; the cost is that Y is not stacked again on `before`.
  Given a stacking, then no `merge.main_update` event is recorded, and the
  log has `{ kind: "merge-stack", issue, pr, head, before, base, base_pr,
  since, result: "stacked" }` with `head` H. From the next step on, verify
  and every gate apply to H as to any new head, with the readings of spec
  473 and the reviews of spec 479.

- AC-4. **The hold passes down the train.** Given a train of a holder and
  stacked claims, then by spec 439's rule (d) the holder is the claim with
  the earliest `since`, each stacked claim's `since` is the time of its
  stacking, and when the holder's pull request merges the first stacked
  claim holds the next merge: no chain outside the train sends a merge
  request or takes an update between two merges of the train. Given a
  stacked claim whose merge step runs while another claim holds, then,
  after spec 482 AC-3's check, it waits as spec 439 AC-2 says, with its
  `hold-wait` line, is never stacked again, and is not judged stalled (spec
  439 AC-7).

- AC-5. **A stacked claim never takes spec 403's route.** Given a stacked
  claim's merge step, then it makes no containment comparison, no
  documentation-only skip (spec 403 AC-3) and no update from `main`, and
  writes no `merge-freshness` line with `fresh`, `docs_only`, `updated` or
  `conflict`: it waits (AC-4), or makes the test of AC-6.

- AC-6. **The tree test before the merge.** Given a stacked claim that
  holds the next merge, whose pull request is open, not a draft, with
  GitHub's head equal to H and `mergeable` not `false`, when its merge step
  is about to send a merge request (either request of the step), then it
  fetches `origin`, reads M, and sends the request, with H as its sha, only
  when all three hold:
  - (a) the tree of M is the tree of `stack.base`;
  - (b) `git merge-tree --write-tree M H` ends clean and the tree it gives
    is the tree of H;
  - (c) the paths that differ between the trees of M and H, read with the
    git options with which spec 473 writes `judged_paths` and with M in the
    place of `stack.base`, as a sorted list of distinct paths, equal
    `stack.judged_paths`. A `judged_paths` of `null` fails.
  When they hold, the log has `{ kind: "merge-freshness", issue, pr, head,
  main_sha, result: "stacked" }`. A fetch that fails sends no request and
  ends the step as spec 403 AC-1 says. The approvals the diff requires are
  read on the own patch (spec 473) and are those of H, as for any head.

- AC-7. **A failed test is a broken stack.** Given AC-6's test fails, then
  no merge request is sent, the log has the `merge-freshness` line with
  `result: "stack-broken"` and `failed` naming the first of `a`, `b` and
  `c` that failed, and the stack is undone by spec 482 AC-5's undo with the
  reason `test`, inside the exclusion the step already holds. The claim's
  next merge step is spec 439's, on `before`.

- AC-8. **The landed tree is compared.** Given the merge step records P as
  merged while the claim is stacked on P's head (after its own request, or
  when a step finds the pull request already merged after a stop), then the
  driver reads the merge commit GitHub reports for P, fetches it, and
  compares its tree with the tree of H. The log has `{ kind: "merge-stack",
  issue, pr, head, before, base, base_pr, since, result: "merged", landed }`
  with `landed` one of `same`, `differs` and `unread` (the commit could not
  be read). Given `differs`, then one finding is filed through the
  scheduler's findings writer, as the finding of an issue left open after
  its merge is, naming P, H, the merge commit and both trees. In all three
  cases the merge is recorded and the chain goes on as after any merge.

- AC-9. **The exclusion, and nothing weakened.** Given two chains of one
  scheduler process, then a stacking (from the reading of the other claims
  to the push of AC-3), the test of AC-6, its merge request and an undo it
  calls lie inside spec 403 AC-11's exclusion, and no other chain's reading
  of the claims runs between a stacking's start and the moment that reading
  can see the claim written in AC-3. So of two waiting chains, one is
  stacked on the holder and the other is stacked on the first or waits.
  Given any merge request the scheduler sends, then GitHub's head equals
  the bound head and is the sha passed, the head has passed verify's gates
  and holds the approvals its diff requires, given by runs whose input
  named that head, and either spec 403 AC-11's last condition holds or the
  claim is stacked and AC-6's test held. Stacking sends one push that spec
  439 would not; it sends no merge request, and no approval of `before`
  counts for H. No setting, label or stage result turns AC-6's test off.

- AC-10. **The train's launches follow the holder's.** Given a free running
  slot and the claims on disk that may start (a review, a security pass, a
  postponed review whose reset has passed), then the holder's is tried
  first as spec 439 AC-6 says, then those of the stacked claims of the
  train, in train order, then the others in today's order, also when the
  holder is not among those that may start. The limits of spec 439 AC-6
  apply to the train as to the holder: it is not put ahead of a ready
  pipeline-stopping launch or an answered resume, it takes a chain's turn,
  and the priority and restart admissions apply.

- AC-11. **Every stack that ends is recorded.** Given a claim whose `stack`
  counted and a step after which the claim has none that counts, then the
  scheduler records, through the existing event writer, one event
  `merge.stack` whose payload requires `pr`, `before`, `head`, `base`,
  `base_pr`, `since` and `ended_by`, taken from the record, with the issue
  and time in the envelope. `ended_by` is `merged` for AC-8, and otherwise
  the reason of the undo: `ahead`, `bound`, `left` or `test`. It is
  recorded where spec 482 AC-9 writes its log line, for each of that line's
  results (`undone`, `unapproved`, `not-restored`), and in AC-8. The
  event-kind registry and `schemas/scheduler/event.json` admit the kind and
  refuse a payload that lacks a field or has an `ended_by` outside the
  five; earlier events are unchanged. A recorded end-to-end chain of AC-14
  produces the kind, so the existing check that every kind is produced
  counts it.

- AC-12. **The reflection input.** Given the events of a window, then the
  input of delivery reflection carries the `merge.stack` events as
  `merge_stacks`, built as `merge_holds` is built, and an empty list when
  there are none.

- AC-13. **Without a holder nothing changes, and no store.** Given a merge
  step of a claim that is not stacked when no other claim holds the next
  merge, then it does what spec 439 AC-3 and spec 403 say today, with the
  same requests. Given a waiting chain for which a condition of AC-1 fails
  before the fetch, then its step is spec 439 AC-2's, with no fetch. The
  `stacked` event, the fields it sets and `merge.stack` are records of the
  existing claims and event-store datasets, and the log lines are lines of
  the existing log: no persistent data store is added, moved or
  reclassified.

- AC-14. **End to end.** Given the recorded end-to-end world with real
  repository pairs, a holder X made by spec 403 AC-2's update and a second
  approved chain Y whose patch touches other files, then:
  - **a train of two.** Y's branch on the origin gets a merge commit whose
    parents are Y's approved head and X's head; Y's verify and reviews run
    on it; after X merges, Y's next merge step merges it. The events hold
    no `merge.main_update` with Y's issue, one `merge.stack` for Y with
    `ended_by: "merged"` and a `merge.hold` for Y with `ended_by:
    "merged"`; the tree of `main` is the tree of Y's stacked head; the log
    has Y's `merge-freshness` line with `result: "stacked"`.
  - **a holder that fails.** X's review returns a finding after Y was
    stacked. Y's branch on the origin is its approved head again, its claim
    holds the approvals it had, one `merge.stack` for Y has `ended_by:
    "ahead"`, Y is not stacked again on that head, and Y merges by spec
    439's route.
  - **a `main` moved by hand.** After X merged and before Y's merge step, the
    test pushes a commit to `main`. Y sends no merge request for its
    stacked head, the log has `result: "stack-broken"` with `failed: "a"`,
    one `merge.stack` for Y has `ended_by: "test"`, Y's branch is its
    approved head again, and Y then takes spec 403 AC-2's update and merges.

## 4. Interfaces and files

The scheduler's sources and tests are sensitive paths (tools/scheduler/);
the files the implementation changes or adds are these.

- `tools/scheduler/src/chain/driver.ts`: the stacking in the merge step,
  the test before a stacked claim's merge request, the comparison of the
  landed tree and its finding, the log lines and the `merge.stack` event,
  also in the undo (AC-1 to AC-9, AC-11).
- `tools/scheduler/src/chain/merge-freshness.ts` and
  `tools/scheduler/src/chain/own-patch.ts`: the pure parts (the train,
  `STACK_MAX`, whether a claim may be stacked, the three parts of the test)
  (AC-1, AC-4, AC-6).
- `tools/scheduler/src/chain/machine.ts` and
  `tools/scheduler/src/chain/types.ts`: the `stacked` event and its
  transition (AC-3).
- `tools/scheduler/src/runner/worktree.ts`: the merge of a head with no
  resolution (AC-2).
- `tools/scheduler/src/github/client.ts`: the merge commit of a merged pull
  request, where the client does not give it yet (AC-8).
- `tools/scheduler/src/service/loop.ts`: the train's place among the
  claims tried for a running slot (AC-10).
- `tools/scheduler/src/events/kinds.ts` and `schemas/scheduler/event.json`:
  the kind `merge.stack` (AC-11).
- `tools/scheduler/src/reflection/input.ts`: `merge_stacks` (AC-12).
- `tools/scheduler/src/`: any other source of the scheduler the change
  reaches, such as a new module for the stacking.
- `vitest.config.ts`: only when a new end-to-end test file has to be named
  in its groups; the list of end-to-end files itself is under the test
  directory below.
- `tools/scheduler/test/`: the tests of section 5, with their fixtures and
  helpers. Tests found to pin what changes:
  `tools/scheduler/test/driver-merge-freshness.test.ts` (spec 439 AC-2 to
  AC-4: a chain that waits behind a holder with `hold-wait` is now stacked
  where AC-1 holds, so each such case either states the condition that
  fails or expects the stack);
  `tools/scheduler/test/loop-slot-free-steps.test.ts` (a waiting merge step
  on a tick, and the order of launches, AC-1 and AC-10);
  `tools/scheduler/test/e2e-1.test.ts` (the recorded chain that produces
  `merge.main_update` and `merge.hold`: a second chain that waited there is
  judged by AC-1);
  `tools/scheduler/test/chain.test.ts` (the table of every event in every
  stage gains `stacked`, AC-3);
  `tools/scheduler/test/merge-freshness.test.ts` (the pure parts);
  `tools/scheduler/test/broken-stack-driver.test.ts` and
  `tools/scheduler/test/loop-broken-stack.test.ts` (each undo also records
  `merge.stack`, AC-11);
  `tools/scheduler/test/events.test.ts` and
  `tools/scheduler/test/schema.test.ts` (the new kind, AC-11);
  `tools/scheduler/test/reflection.test.ts` (`merge_stacks`, AC-12). The
  search for spec 439 AC-6 and AC-9 and spec 403 AC-11 in the tests found
  no other assertion that this change makes false: a claim that is not
  stacked, with no holder, behaves as it did (AC-13).

No persistent data store changes (AC-13), so the recovery catalog and its
register are not touched. Unchanged, and so not listed: the stage prompts
and profiles, the reflection prompt, the list of sensitive paths, the claim
schema and the result schemas, the CI workflows and the scheduler's
settings file.

## 5. Verification

All of it is tests that `pnpm test` runs, so CI's required `test` check
carries it. They live under the test directory section 4 names, on the
fake-harness world with real repository pairs.

- AC-1: with a holder on disk, a waiting chain is stacked; it waits with
  `hold-wait`, and the origin's branch is unchanged, for each of: a claim
  that was stacked on its head once, a stacked claim on disk outside the
  train, a claim outside the train ahead of it, three claims already
  stacked, a `main` moved past B, and a branch ahead whose head on the
  origin is not B. A fourth chain behind a train of a holder and three
  stacked claims waits.
- AC-2: a patch that touches the lines of the holder's patch, and two spec
  pull requests that append to one `## Children`, are not stacked: the
  branch is unchanged, the claim is unchanged but for `mergeQueued`, one
  `not-stacked` line is written with its reason, and a second step for the
  same heads makes no merge. The prediction's pure part is false for a C
  and an H the test builds by hand whose merge gives a tree other than H's
  (an H that lacks one of B's changes).
- AC-3: after a stacking the origin's branch is a merge commit with the
  two parents in order; the claim file has stage `verify`, `stack` with
  `judged_paths: null`, `stackKept` with the approvals, `mainUpdate` and
  both review records it held, `mergeHold` with the stack's `since`, the
  `mergeQueued` it had and both review records; no `merge.main_update` is
  recorded. With a remote that refuses the push, the claim is at `merge` on
  `before` with its approvals, `stackedOnce` and no stack. A claim written
  as stacked whose head was never pushed is restored by its next step. The
  machine refuses `stacked` in every stage but `merge` and for a stacked
  state.
- AC-4, AC-5: a stacked claim at `merge` behind its holder waits with
  `hold-wait`, makes no fetch and writes no `merge-freshness` line; with
  the holder merged it holds; a third chain's update and merge request
  wait while the stacked claim holds.
- AC-6, AC-7: on a repository in which `main` is the squash of the holder,
  the request is sent with H and the `stacked` line; with a further commit
  on `main` the test fails `a`, with a `main` of B's tree that shares no
  history with H it fails `b`, with a `judged_paths` that lacks a
  path or is `null` it fails `c`; each failure sends no request, writes
  `stack-broken` and leaves the claim undone on `before` with reason
  `test`.
- AC-8: a fake GitHub whose merge commit has H's tree gives `landed:
  "same"` and no finding; one with another tree gives `differs` and one
  finding; one with no readable commit gives `unread`; all three record
  the merge.
- AC-9: two waiting chains whose steps run at the same time end as one
  stacked on the holder and the other stacked on the first; no merge
  request is sent for a stacked head whose test did not hold.
- AC-10: with a holder and two stacked claims all ready to start and one
  slot a tick, the launches come in train order, ahead of an earlier
  listed claim outside the train, and behind a pipeline-stopping launch.
- AC-11, AC-12: the event validates, and is refused without each field and
  with another `ended_by`; each undo of the existing broken-stack tests
  records it once with its reason; the reflection input lists the events
  as `merge_stacks`, and `[]` without any.
- AC-13: the existing tests of a merge step with no holder pass with their
  expectations unchanged.
- AC-14: the three end-to-end cases, in a file whose worlds are recorded
  for the check that every event kind is produced.

The implement stage, once, before its change: it runs its new test files
on `main` and reports in the pull request's description that they fail.
The review reads that as a claim. The review, by reading the diff it is
handed: that the push of AC-3 carries no force option and that the only
pushes with a lease are those of spec 482's undo; that `STACK_MAX` is read
from no setting; that no path sends a merge request for a stacked claim
without AC-6's test; and that the marks of the status line are on the
criteria named.

## 6. Open decisions

None.
