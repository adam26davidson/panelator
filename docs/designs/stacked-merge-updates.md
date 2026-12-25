# Waiting chains are stacked on the head that holds the next merge, and verified and reviewed while it is

Status: written 2026-12-25 for issue #1879 (plan #1878), when spec 469 was
split. Since spec 439 a chain the scheduler updated from `main` holds the
next merge, and every other approved chain waits: in 16.5 hours approved
pull requests waited about 6.3 hours at `merge`, a documentation-only spec
pull request up to 56 minutes, and 40 updates were paid for 51 merges. This
design lets the chains that wait be updated on top of the holder's head and
checked and reviewed in the same time. The maintainer's answer to question
#8076934194 allows it, with reviews scoped as after an update from `main`
and with the gates reading a stacked head's own patch. The work is four
children, because what is read for a stacked head, the reviews' context and
the way back from a broken stack can each be built and reviewed alone, and
all three are inert until the fourth creates the first stack.
Parent: docs/delivery-system-design.md
Derives from: [charter](../charter.md) ("Bottlenecks to delivery speed must
be periodically sought out, identified and eliminated");
[delivery-system design](../delivery-system-design.md) section 6.3 (the
paragraphs on a review after the scheduler's update from `main` and after a
stacked update); [design tree](../design-tree.md) L2 and L4;
[ADR 0045](../decisions/0045-scheduler-checks-merge-freshness.md) and
[ADR 0048](../decisions/0048-stacked-head-merges-on-a-tree-test.md);
[403-verified-head-contains-main](../../specs/403-verified-head-contains-main/spec.md)
(the check before a merge, the update, the scoped reviews) and
[439-updated-chain-holds-next-merge](../../specs/439-updated-chain-holds-next-merge/spec.md)
(the hold and the order).

## 1. Goal

While one pull request holds the next merge, the approved chains behind it
do not wait idle. Each is updated on top of the head ahead of it, its checks
and its required reviews run while the holder's run, and when the holder
merges it merges at once, on the head that was checked and reviewed.

Spec 403's rule becomes: the checks and each required review ran on the
tree that lands. Nothing else of specs 403 and 439 is given up: approvals
stay bound to the reviewed head, every required check and review runs on the
head that is merged, each review gives its own verdict, and no setting,
label or stage result turns any of it off.

The measures, read from the event store: fewer than 0.3 `merge.main_update`
events per merge, with no pull request above one update per approval; a
median under 5 minutes from a review's approval to the merge for spec and
design pull requests, and under one verify duration for implementations; no
fall in merges per day; `final_chain_hours` under 1.5.

## 2. Terms

- The **holder** is the claim that holds the next merge (spec 439 section 3).
- A claim is **stacked** when its chain state carries `stack`:
  `{ pr, before, head, base, base_pr, base_issue, main_sha, since,
  patch_unchanged, judged_paths }`. `before` is the head that was approved,
  `base` the head it was stacked on (the bound head of the claim ahead of
  it), `head` the merge commit whose parents are `before` and `base`, in
  that order, and `main_sha` the head of `origin/main` when it was made. The
  record counts only while `pr` and `head` are the pull request and head the
  claim binds.
- The **train** is the holder and the stacked claims behind it, each stacked
  on the bound head of the one ahead.
- The **own patch** of a stacked head is the difference between the trees of
  `base` and `head`. For every other head it is, as today, the difference
  from the merge base with `origin/main`.

## 3. When a stacked head is as fresh as main

A stacked head H with base B is merged only when all of these hold for M,
the head of `origin/main` after the merge step's fetch:

- (a) the tree of M is the tree of B: `main` holds exactly what lay beneath
  the patch when it was checked and reviewed;
- (b) `git merge-tree --write-tree M H` ends clean and gives the tree of H:
  the tree a merge request would land is the tree that was checked and
  reviewed;
- (c) the paths that differ between the trees of M and H, read without the
  record's `base`, are exactly `judged_paths`, the paths the scope gate
  judged on H. A wrongly recorded base therefore cannot hide a file from
  the gate or from a review.

Merges are squash merges, so M is never an ancestor of H here and (b) is a
real three-way merge with the earlier `main` as its base. It fails when the
patch touches lines beside those of a pull request ahead of it (two spec
pull requests that append to the same `## Children`). Such a pair is not
stacked: section 4 predicts (b) before it stacks. After GitHub reports the
merge, the scheduler compares the tree of the new `main` with the tree of H;
a difference is recorded and filed as a finding.

A head that is not stacked is judged as spec 403 AC-1 judges it. The
containment rule is the same test where it applies: a head that contains M
lands its own tree.

## 4. Stacking a waiting chain

Spec 439 AC-2 has every merge step wait while another claim holds. Now the
step of chain Y stacks Y when all of these hold:

- another claim holds the next merge, and Y's pull request is open, not a
  draft, with GitHub's head equal to the bound head and `mergeable` not
  `false`;
- no claim is ahead of Y in spec 439 AC-3's order, so chains are stacked in
  the order of their first approval;
- fewer than `STACK_MAX` claims are stacked behind the holder, a named
  constant of 3 that no setting changes *(author's call: a failure in the
  train discards the work of every claim behind it, and each stacked claim
  takes a running slot for its reviews)*;
- Y has not been stacked before on the head it binds (section 7);
- the merge of B, the bound head of the train's last claim, into Y's head is
  clean with no resolution, not even spec 201's Children resolution, and a
  local commit with B's tree and `origin/main`'s head as its parent merges
  with the result as (b) asks. That commit stands for the `main` the holder
  will leave and is never pushed.

Otherwise Y waits as today. The stacked head is pushed to Y's branch without
force, as spec 403 AC-2's update is. The machine then treats it as it treats
an update from `main`: the approvals of the earlier head no longer count for
the bound head, verify starts with attempt 1, and every gate applies to the
new head. Unlike an update from `main`, what the claim held for `before`
(its approval evidence, its review records, its `mainUpdate`) is kept beside
the stack for section 7. No `merge.main_update` event is recorded.

**The hold passes down the train.** A stacked claim takes a `mergeHold` with
the time of its push as `since`. By spec 439's rule (d) the holder is still
the claim with the earliest `since`, and when it merges the first stacked
claim holds, so no chain outside the train moves `main` between two merges
of the train. A stacked claim that reaches `merge` before the claim ahead
has merged waits as spec 439 AC-2 says. When it holds, its merge step makes
section 3's test in place of spec 403 AC-1's comparison and sends the merge
request, with the bound head as its sha and `result: "stacked"` in the
`merge-freshness` log line. The stacking, the test and the request lie
inside spec 403 AC-11's exclusion.

**Slots.** The ready launches of the stacked claims are tried after the
holder's (spec 439 AC-6) and before the other claims, in train order, under
the same limits *(author's call: a stack whose reviews wait for a slot gains
nothing)*.

## 5. What is read for a stacked head

Until its pull request merges, the difference between a stacked head and
`main`, as GitHub lists it and as `git diff origin/main...HEAD` gives it,
also holds the changes of the pull requests ahead of it. So every reading of
"what this pull request changes" takes the own patch (section 2) through one
function: the scope gate, the decision that a diff is sensitive and gets the
security review, the documentation-only test, the firmware and board gates,
the lists of added files and lines, and the file list and diff handed to a
review (maintainer answer, question #8076934194). `judged_paths` is written
when the scope gate judges the head. The review's unpushed rebase onto
`main` (spec 401) is not made for a stacked head, which already contains
`main_sha`.

The CI workflows are unchanged. They compare with the pull request's base
on GitHub and so see more than the own patch, never less: the `test` check
of a stacked documentation-only pull request runs the whole suite on the
tree that will land. A board run that the HIL workflow starts for a stacked
head whose own patch needs none is not waited for.

## 6. The reviews after a stacked update

Each required review runs again on the stacked head, in a fresh session,
with its own verdict. It is told what spec 403 AC-7 tells a review after an
update from `main`, truthfully for this case: that the pull request was
approved on `before`; that the head then moved only through the scheduler's
own merge of the head of pull request `base_pr`, which is `main` at
`main_sha` plus pull requests that are approved and not yet merged, and that
no fix and no other push came between; whether the own patch is unchanged
(spec 403 AC-4's comparison, with `base` in the place of `main`); and what
that head brought in, as `main`'s commits and, for each pull request of the
train ahead, its number and title, with the paths that differ. The mode is
`scoped` or `full` by spec 403 AC-7's reasons, read on what the base brought
in, and in scoped mode each pass starts from its own earlier record (spec
403 AC-8 and AC-9) (maintainer answer, question #8076934194).

## 7. A stack that breaks

A stack is a bet that the claims ahead merge as they are. It is broken when:

- the claim ahead no longer binds `base` on the path a hold covers (its head
  moved, it went to a fix, a question, a pause or a release, or its hold
  ended) and its pull request has not merged;
- the stacked chain's own transition would remove its hold for any reason
  but its merge (spec 439 AC-5: a failed check, a finding, a request for
  changes, a conflict, a moved head, a question, a pause);
- section 3's test fails at its merge step (a writer other than the
  scheduler moved `main`, or the merge did not give the tree).

A broken stack is undone, never repaired. The branch is put back on `before`
by a push with a lease on the stacked head, the push the scheduler's rebase
uses. The claim binds `before` again with what it held for that head: the
approval evidence, the review records and `mainUpdate`. Its stage is
`merge`, its `mergeQueued` is as it was, and it has no hold. A run in flight
on the stacked head is ended and its result discarded. The chain then takes
its place in spec 439's order and pays its update from `main` as today, so
the worst case is today's cost and the checks and reviews of the stack. The
approvals restored are those of the head the branch is on again: they stay
bound to the reviewed head. A stacked head never enters a fix stage: a
defect that the pull request and the holder have only together shows again
on the update from `main`, on the same tree, and goes to the fix loop there.
The claim records that this head was stacked once and is not stacked again
while it binds it.

## 8. Records

Every stack that ends is recorded as an event `merge.stack` with `pr`,
`before`, `head`, `base`, `base_pr`, `since` and `ended_by` (`merged`, or
the reason of section 7), and the input of delivery reflection carries the
events as `merge_stacks`. The claim's new fields and the event are records
of the existing claims and event-store datasets: no persistent data store is
added, moved or reclassified.

## 9. Not part of this design

- Carrying an approval from one head to another, a merge queue, a GitHub
  setting, and a merge method other than squash.
- The issue's smaller alternative (a documentation-only pull request taking
  the hold ahead of a head whose verify has not started): with stacking it
  merges directly behind the holder.
- Spec 439's bound on a hold, its liveness rule and its order, and spec
  403's update from `main` for a head that is not stacked.
- The CI workflows and the review criteria of every profile.

## 10. Breakdown

| Part | Child |
| --- | --- |
| Sections 2 and 5: the `stack` record and the own patch | `stacked-head-own-patch` |
| Section 6: the reviews' context and mode | `review-after-stacked-update` |
| Section 7: undoing a broken stack | `broken-stack-restores-approved-head` |
| Sections 3, 4 and 8: the test, stacking, the hold, slots, records | `waiting-chain-stacks-on-holder` |

No child is larger than one chain; should one prove so, it is split as a
sub-design of this one.

## Children

- planned: stacked-head-own-patch
  title: For a stacked head the scheduler reads the pull request's own patch against the head it was stacked on
  brief: Sections 2 and 5 of this design. The chain state and `schemas/scheduler/claim.json` gain the
    `stack` record of section 2 (a claim without it loads as not stacked, and it counts only for the
    bound pull request and head). One function gives the own patch of the bound head, and every
    reading of what the pull request changes goes through it: the scope gate, the decision that a
    diff is sensitive, the documentation-only test, the firmware and board gates, the lists of added
    files and lines, the file list and diff of the review input (where the list comes from GitHub's
    files of a pull request, a stacked head takes it from git), and the sentence of the review prompt
    that names the diff. For a head that is not stacked each reading is as on `main` today, held by
    the existing tests. The scope gate writes `judged_paths`. The review's unpushed rebase is skipped
    for a stacked head, and a board run the own patch does not need is not waited for. Tests set the
    record on a claim by hand, since nothing creates one yet. The spec cites the maintainer's answer
    to question #8076934194 for the change to what the gates read, marks the criteria of the specs
    that define each reading, and leaves the reviews' `main_update` text, the undoing of a stack and
    its creation to its siblings.
  class: class:tooling
- planned: review-after-stacked-update
  title: The reviews after a stacked update are told how the head moved and are scoped as after an update from main
  brief: Section 6 of this design. For a claim whose `stack` names the bound head, both review passes
    get the context of spec 403 AC-7 worded for a stacked update (approved on `before`; moved only
    through the scheduler's merge of the head of pull request `base_pr`, which is `main` plus pull
    requests approved and not yet merged; whether the own patch is unchanged; what the base brought
    in, with each pull request of the train ahead named), the mode and its reasons read on what the
    base brought in, the per-pass record of spec 403 AC-8 and the result checks of AC-9, and the
    paragraph of `agents/stages/review.md` says what a stacked update is. The spec marks spec 403
    AC-7 to AC-9. Tests set the record by hand. It leaves what the gates read, the undoing of a
    stack and its creation to its siblings.
  after: stacked-head-own-patch
  class: class:tooling
- planned: broken-stack-restores-approved-head
  title: A broken stack is undone: the branch returns to the approved head with its approvals, in its place in the order
  brief: Section 7 of this design. The three ways a stack breaks, checked on each step of a stacked
    claim and in the transitions spec 439 AC-5 names; the push of `before` with a lease on the
    stacked head; the claim's return to `merge` on `before` with the approval evidence, review
    records and `mainUpdate` kept beside the stack, without a hold and with `mergeQueued` unchanged;
    the ending of a run in flight; the record that the head was stacked once; and that a stacked
    head never enters a fix stage. Approvals are restored only to the head they were given for. The
    spec marks spec 439 AC-5 and spec 352 AC-5. Tests build a stacked claim and branch by hand. It
    leaves the event of section 8 and the creation of a stack to `waiting-chain-stacks-on-holder`.
  after: stacked-head-own-patch
  class: class:tooling
- planned: waiting-chain-stacks-on-holder
  title: A chain that waits behind the merge hold is stacked on the head ahead of it and merges when main holds that head's tree
  brief: Sections 3, 4 and 8 of this design. The merge step stacks the first chain in the order when
    section 4's conditions hold (the prediction of the squash merge included), pushes the stacked
    head without force, keeps what the claim held for `before`, and gives the machine an event on
    which verify starts as after an update from `main`; a stacked claim takes a `mergeHold` so that
    the hold passes down the train; a stacked claim that holds makes section 3's test (a) to (c) in
    place of spec 403 AC-1's comparison, sends the merge request with `result: "stacked"`, and
    compares the landed tree; a failed test is a broken stack. The train's launches follow the
    holder's for a running slot. The `merge.stack` event, recorded at every end of a stack including
    those its sibling undoes, its schema and registry entry, and `merge_stacks` in the reflection
    input. The spec marks spec 403 AC-1 and AC-11 and spec 439 AC-2, AC-3, AC-6 and AC-9, with
    end-to-end tests of a train of two that merges with no `merge.main_update`, of a holder that
    fails, and of a `main` moved by hand.
  after: stacked-head-own-patch, review-after-stacked-update, broken-stack-restores-approved-head
  class: class:tooling
