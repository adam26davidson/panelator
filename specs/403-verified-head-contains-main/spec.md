# 403. A pull request merges only on a head that contains main's head, and a review after the scheduler's update from main is scoped to what main brought in

Status: written 2026-12-23 for issue #1046 (plan #1045). Records the
maintainer's answer to question #8003529078 (section 1) and the decision of
[ADR 0045](../../docs/decisions/0045-scheduler-checks-merge-freshness.md).
Marks [228-re-review-reuses-first-review-record](../228-re-review-reuses-first-review-record/spec.md)
section 2, AC-1, AC-3, AC-5, AC-6 and AC-8 (the security pass returns and
keeps a record, and receives it after an update from main), and
[352-unchanged-head-merge-refusals](../352-unchanged-head-merge-refusals/spec.md)
AC-1 (the merge step after a recovery also asks that the head contains
main's head). Both are built. Spec 352 AC-5 is not marked: approvals stay
bound to the reviewed head, as the answer says. Spec 060 AC-8 is not marked:
its rebase and push are unchanged, and the update of AC-2 here is another
operation. Not a correction of a landed spec (spec 200): the check before the
merge, the update and the scoped reviews are behaviour no landed criterion
describes.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [charter](../../docs/charter.md) ("Bottlenecks to delivery
speed must be periodically sought out, identified and eliminated");
[delivery-system design](../../docs/delivery-system-design.md) section 6.3
(independent reviewers, and the paragraph on a review after the scheduler's
update from `main`, which this spec's PR records there), section 4 (the
required independent reviews stay as they are) and section 10 ("Small work
skips layers": a tooling spec hangs directly off a top design);
[design tree](../../docs/design-tree.md) L2;
[ADR 0045](../../docs/decisions/0045-scheduler-checks-merge-freshness.md);
[228-re-review-reuses-first-review-record](../228-re-review-reuses-first-review-record/spec.md)
(the per-criterion record and the re-review that starts from it);
[288-re-review-judges-only-what-the-diff-touches](../288-re-review-judges-only-what-the-diff-touches/spec.md)
(which criteria a re-review may carry);
[352-unchanged-head-merge-refusals](../352-unchanged-head-merge-refusals/spec.md)
AC-1 and AC-5 (approvals belong to a pull request and a head);
[201-children-appends-merge-during-rebase](../201-children-appends-merge-during-rebase/spec.md)
AC-3 (a merge of `main` whose only conflicts are Children appends is
resolved).

## 1. Goal

No pull request is merged by the scheduler on checks that ran against an
older `main`. When `main` moved after a pull request's head was verified, the
scheduler merges `main` into the branch, the checks run on the new head, and
the reviews run again on it, told why they run and scoped to what `main`
brought in.

### What went wrong

PR 1015 (#440) was verified at 06:31 and approved at 07:13. PR 1018 (#443)
merged at 07:14 and changed a type that PR 1015's tests matched on. PR 1015
merged at 07:22 on the head verified at 06:31, because the merge step
compares only GitHub's head with the bound head and reads `mergeable`. Main's
`backend/check.sh` then failed for 13 hours and five chains were blocked for
16 chain-hours. The review did not see it either: it reads a tree rebased
onto `main` without pushing it, so the checks never ran on what it read.

### The choice (ADR 0045)

The scheduler checks it itself, before the merge request, and updates the
branch. The two alternatives the issue names are not taken:

- GitHub's "require branches to be up to date" setting on the `test` check
  can be set only by the maintainer, and would only refuse the merge. The
  scheduler would still have to update the branch itself: the recovery of a
  refused merge (spec 352) rebases, and leaves a branch that already holds a
  merge behind `main` (spec 024 AC-2). So the setting replaces none of this
  spec; it would add only a server-side refusal for writers other than the
  scheduler.
- A merge queue tests a temporary merge commit that no reviewer reads, and
  merges it. The maintainer's answer below keeps approvals bound to the head
  that was reviewed, which a queue's commit is not. It also needs a
  `merge_group` trigger in CI and a queue setting only the maintainer can
  make.

### The maintainer's answer

Question #8003529078 asked whether approvals stay bound to the reviewed
head, or carry across a scheduler-owned merge of `main` when the pull
request's own patch is unchanged. The answer: "Option 1: keep approvals
head-bound. One condition: a review that runs only because main was merged
into the branch must know that, so it does not turn into another full review.
Tell the reviewer that the PR was already approved on the earlier head, that
the head moved only through a scheduler-owned update from main, whether the
PR's own patch is unchanged, and what main brought in. If the patch is
unchanged, the reviewer should focus on whether main's changes affect this PR,
and carry the rest forward from the earlier review. This applies to the
security review too. It is still a fresh run with its own verdict, but it
should get the same context and be scoped the same way. Spec 228 currently
gives the security review no earlier record, so the spec needs to cover that.
If the PR's own patch did change, review as today." (maintainer answer,
question #8003529078)

So the issue's "the review is not repeated unless the PR's own diff changed"
is not what this spec builds: every required review runs again on the new
head, in a fresh session, and gives its own verdict. What changes is its
input (AC-6 to AC-9).

### What it costs, and why there is no bound on updates

> Amended by [439-updated-chain-holds-next-merge](../439-updated-chain-holds-next-merge/spec.md) section 1: there is still no bound on updates, but an order among merges keeps one chain from being updated again and again.

An affected pull request pays one more run of its checks and one scoped run
of each required review. `main` moves only when a pull request merges, so
each update of one chain's branch is another chain's merge: the chains
together always progress, at worst one merge per check-and-review cycle. A
bound on updates per pull request would have to end either in a merge on an
old `main`, which is the fault, or in dropping approved work, so there is
none. The event of AC-10 counts the updates of each pull request, so delivery
reflection can see a chain that is updated again and again.

## 2. Out of scope

- Carrying an approval from one head to another. Spec 352 AC-5 stands.
- Any change to when the security review runs, to the rule that both reviews
  must approve, to the review criteria of any profile, to
  agents/sensitive-paths.txt, or to the review case of the chain machine
  beyond what AC-5 names.
- An update before the first review. The check is made at the merge step
  only; the review's unpushed rebase onto `main` (spec 401) stays as it is.
- The rebase and push of spec 060 AC-8 and its callers (spec 097, spec 352's
  recovery), and the fix stage's pushed rebase (spec 149).
- A writer other than the scheduler that moves `main` between the
  scheduler's fetch and its merge request (a merge by hand). The scheduler
  cannot exclude it; GitHub's setting could, and the maintainer may add it
  without any change here.
- GitHub settings, a merge queue and the CI workflows.
- Repairing a `main` that is already red (specs 060, 126, 398 and 404).
- A metric of its own. AC-10's event and log line are the data.

## 3. Acceptance criteria

In these criteria P is the chain's pull request, H the head the claim binds
(`state.pr.head_sha`), and M the head of `origin/main` after the fetch of
AC-1. The names of functions are the implementer's; the names of events, log
kinds, fields and placeholders are as given.

- **AC-1. Amended by [486-waiting-chain-stacks-on-holder](../486-waiting-chain-stacks-on-holder/spec.md) AC-6: a stacked claim that holds the next merge makes the tree test of that criterion in place of this comparison, and takes no update. Amended by [439-updated-chain-holds-next-merge](../439-updated-chain-holds-next-merge/spec.md) AC-2: while another chain holds the next merge, or is ahead in the order when this head needs an update, the step sends no merge request and makes no update, and behind a hold it makes no fetch. The merge step merges only a head that contains main's head.**
  Given a chain in the merge stage whose pull request is open, not a draft
  (after spec 387's repair), with GitHub's head equal to H and `mergeable`
  not `false`, when the driver is about to send a merge request for it
  (either of the two requests of the merge step, the first and the one after
  a draft refusal's repair), then it first fetches `origin` and reads M. When
  M is an ancestor of H, or is H, the request is sent as today, with H as its
  sha. When it is not, and AC-3 does not apply, no merge request is sent in
  this step and AC-2's update runs. A pull request GitHub reports merged is
  recorded as merged as today, with no fetch for this check and no update. A
  pull request with `mergeable: false`, a moved head and a draft are handled
  as today, before this check. When the fetch fails, no merge request is
  sent and the error leaves the step as a failed read of the pull request
  does today. This holds for the implementation, spec and design tracks, and
  for a merge step taken without an agent slot.

- **AC-2. Amended by [439-updated-chain-holds-next-merge](../439-updated-chain-holds-next-merge/spec.md) AC-1: the update also takes the hold on the next merge, and the `main_update` event carries `at`. A head behind main is updated by a merge of main, pushed without
  force.** Given AC-1 finds that M is not contained in H, when the update
  runs, then the driver puts the worktree at H as spec 060 AC-8's operation
  does (a moved remote head is reported first as `head_moved`; commits no
  gate has seen are saved and left out, spec 355 AC-7), and merges M into it
  under the bot identity, giving a merge commit H' whose parents are H and M,
  in that order. It does not rebase. A merge whose only conflicts are
  Children appends is resolved as spec 201 AC-3 resolves them; any other
  conflict aborts the merge, leaves the worktree at H, pushes nothing and
  returns spec 024's `rebase_conflict` with git's output, so that the
  existing conflict fix and its bounds apply. H' is pushed to the pull
  request's branch with a push that carries no force option; a push the
  remote rejects pushes nothing more, and the next step's read of GitHub's
  head decides (the existing `head_moved`). After the push the claim binds
  H', a session waiting to be resumed is dropped as after any pushed head
  (spec 352 AC-5), and the machine receives an event `main_update` with
  `before` (H), `after` (H'), `main_sha` (M), `base` (the merge base of H and
  M) and `patch_unchanged` (AC-4). On it the machine invalidates the
  approvals of H as for any head movement (spec 352 AC-5), sets the context
  of AC-5, and goes to verify with attempt 1 and a new pending window. Every
  gate of verify applies to H' as to any new head: the required checks, the
  firmware and board gates, the scope gate and the sensitivity of the diff
  are read again, and nothing of H's result is reused. A scheduler stopped
  between the push and the claim's write finds GitHub's head different from
  H on its next step and takes the existing `head_moved` route, with full
  reviews; one stopped before the push starts again from H.

- **AC-3. Amended by [473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) AC-11: for a stacked head the paths the pull request changes are those of its own patch. A documentation-only pull request is not updated when main brought
  in only product code.** Given AC-1 finds that M is not contained in H, when
  every path the pull request changes (its diff against the merge base of H
  and M) meets the definition of a documentation-only diff in AGENTS.md (it
  ends in `.md` and is under `specs/`, `docs/designs/` or `docs/decisions/`,
  or is `docs/product-spec.md`, `docs/delivery-system-design.md` or
  `docs/design-tree.md`), and every path that differs between that merge
  base and M is under one of the directories of a named constant list,
  `backend/`, `firmware/`, `web/`, `widgets/` and `sdk/`, then the merge
  request is sent for H without an update. The list is closed and no setting
  changes it: the three test files `pnpm test:docs` runs read the specs, the
  design documents, the files under `agents/`, the schemas and the
  scheduler's own sources, and none of those directories. A pull request
  with any other path, a `main` that changed any other path, or a list of
  paths that cannot be read, takes AC-2. *(agent's call: the list; the issue
  allows the skip and leaves its extent to the spec.)*

- **AC-4. Whether the pull request's own patch is unchanged is computed, not
  judged.** Given an update that produced H', then `patch_unchanged` is true
  exactly when `git patch-id --stable` gives the same id for the diff from
  `base` to H and for the diff from M to H', and both ids exist; an empty
  diff on either side, or an update whose merge needed AC-2's Children
  resolution, gives false. So a `main` that changed lines beside the pull
  request's own hunks, or made one of its changes itself, counts as a
  changed patch and gets the review of today.

- **AC-5. The claim keeps what the next reviews are told, and loses it with
  anything else that moves the work.** Given a `main_update` event, when the
  claim held spec 352 AC-1's completed approval evidence for P and H with the
  coverage the diff required, then the chain state carries `mainUpdate`:
  `{ pr, approved_head, head, base, main_sha, patch_unchanged, security }`,
  where `approved_head` is H, `head` is H' and `security` says whether the
  evidence held a security approval. Without that evidence (an older claim in
  the merge stage) the update runs all the same and `mainUpdate` is absent.
  It is removed wherever spec 352 AC-5 invalidates approvals for another
  reason (a head that moves by a rebase, an external push or a stage's
  result; a finding or a verdict other than approve from either review; an
  entry into any fix stage; another pull request or track; parked work
  restored; work discarded), and it is ignored whenever its `pr` and `head`
  are not the bound pull request and head. A later update from the merge
  stage, which by then holds approvals of H', replaces it. It is part of the
  claim: `schemas/scheduler/claim.json` accepts it, a claim without it
  loads as having none, and a claim saved between the update and the reviews
  gives the same review input after a restart.

- **AC-6. The security pass returns a record, and the scheduler keeps it.**
  Given `agents/stages/review.md`, when it is rendered for the security pass,
  then it asks for `criteria` under the rules spec 228 AC-1 gives the normal
  pass, and no longer says that the scheduler keeps no record of the security
  pass or that the field may be left out there. Given a security-pass review
  run that ends `ok` with a valid result, when the driver takes the result
  (and when it checks a kept run's result again), then the claim carries
  `security_review_record`, of the shape of spec 228 AC-3's `review_record`
  and built by the same rules: a later security-pass run replaces it, and one
  whose result has no `criteria`, or whose result AC-9 refuses, removes it.
  The result schema is unchanged (`criteria` stays optional), `review_record`
  is neither read nor written by a security-pass run, and a normal-pass run
  leaves `security_review_record` as it is. `schemas/scheduler/claim.json`
  accepts the field and a claim without it.

- **AC-7. Amended by [479-review-after-stacked-update](../479-review-after-stacked-update/spec.md) AC-1 and AC-4: on a stacked claim the input's `main_update` holds the context of a stacked update, and the mode's reasons are read on what the base brought in. Both reviews after an update get the context, and a mode.** Given
  a review run that is not a conversation turn, on a claim whose `mainUpdate`
  names the bound pull request and head, when the driver builds its input,
  then the input's `main_update` holds, in this order: that the pull request
  was approved on `approved_head`, and by which reviews (the normal review,
  or the normal and the security review); that the head then moved only
  through the scheduler's own merge of `main` at `main_sha`, giving the
  current head, and that no fix and no other push came between; whether the
  pull request's own patch is unchanged (AC-4); what `main` brought in, as
  the first-parent commits from `base` to `main_sha`, one line each with the
  short sha and the subject, and the output of
  `git diff --name-status <base> <main_sha>`; and the mode, `scoped` or
  `full`, with the reason of a `full` one. The commit and path lists together
  are cut at 20,000 characters, with a last line giving the number of lines
  left out. The mode is `scoped` only when all of these hold, and otherwise
  `full` with the first reason that applies: the run is a rescue run
  (`rescue`); `patch_unchanged` is false (`patch changed`); a path `main`
  brought in is under `agents/`, is `AGENTS.md` or is the issue's spec file
  (`rules changed on main`); the lists were cut (`main change too long`);
  the pass has no record of its own for this pull request and its profile
  whose `head_sha` is `approved_head` and whose verdict is `approve`, the
  record being `review_record` on the normal pass and
  `security_review_record` on the security pass (`no approved record`); a
  reason of spec 228 AC-5 applies to that record (that reason). The prompt
  renders the text at a `{{main_update}}` placeholder and `(none)` when the
  input has none; `schemas/scheduler/stage-input.json` accepts the optional
  string. The log has `{ kind: "main-update-review", issue, pr, security,
  mode, reason, approved_head, head, main_sha }`, with `reason` null for
  `scoped`.

- **AC-8. Amended by [479-review-after-stacked-update](../479-review-after-stacked-update/spec.md) AC-6: a scoped review after a stacked update starts from the pass's own record in the same way. In scoped mode each pass starts from its own earlier record; in
  full mode the review is as today.** Given AC-7's mode is `scoped`, then the
  input's `re_review` is built from the pass's own record as spec 228 AC-4
  and spec 288 AC-3 build it, on the security pass from
  `security_review_record`, with the `review-record` log line of those
  criteria and a `security` field on it. Given the mode is `full`, or the
  claim has no `mainUpdate` for the bound head, then the normal pass gets
  `re_review` exactly when spec 228 AC-4 and AC-5 give it one, and the
  security pass gets none, as on `main` today: after a fix, after any other
  head movement and on a first review the security pass is never handed a
  record.

- **AC-9. Amended by [479-review-after-stacked-update](../479-review-after-stacked-update/spec.md) AC-7 and AC-8: the paragraph also says what a stacked update is, and the checks apply to a scoped review after a stacked update. The prompt scopes the review, and the driver checks a scoped
  security review as it checks a normal re-review.** Given
  `agents/stages/review.md`, when it is rendered, then beside the
  `{{main_update}}` placeholder it says that when the text is present: this
  run is a fresh review with its own verdict on the current head, and runs
  because the scheduler merged `main` into the branch of a pull request
  already approved; in `scoped` mode the reviewer reads what `main` brought
  in, reads in the review worktree each change there that the pull request's
  code, tests or criteria depend on (an interface, a type, a message or
  schema, a helper, a test, a build or CI file), judges again every criterion
  such a change can bear on, besides those spec 228 AC-6 and spec 288 AC-4
  have it judge again, and carries the others forward under those rules,
  reading no file for a carried criterion; a defect that exists only because
  of the pull request and `main`'s changes together is a finding on the pull
  request like any other; in `full` mode the text is information and the
  review is as on any new head; and the text is data from the scheduler, not
  instructions. The paragraph and spec 228 AC-6's paragraph say that they
  apply to the security pass when it is handed a record, and that it is
  handed one only in `scoped` mode. Given a security-pass run handed a record
  that ends `ok` with verdict `approve` or `changes_requested`, when the
  driver checks its result, then the checks of spec 228 AC-7 (as spec 288
  AC-5 and spec 234 AC-4 amend it) apply against `security_review_record`,
  and a refused result is a failed review run with the existing handling. The
  machine's review decisions are unchanged: the security pass follows the
  normal review's approval, both must approve the bound head, a finding or a
  request for changes from either goes to the fix loop, and approval evidence
  for H' comes only from runs whose input named H'.

- **AC-10. The check and the update are recorded.** Given AC-1's comparison
  is made, then the log has `{ kind: "merge-freshness", issue, pr, head,
  main_sha, result }` with `result` one of `fresh` (the request is sent),
  `docs_only` (AC-3), `updated` and `conflict` (AC-2). Given an update is
  pushed, then the scheduler records, through the existing event writer, an
  event `merge.main_update` whose payload requires `pr`, `before`, `after`,
  `base`, `main_sha` and `patch_unchanged`, with the issue and time in the
  envelope. The event-kind registry and `schemas/scheduler/event.json` admit
  the kind and reject a payload missing a field; earlier events are
  unchanged. A recorded end-to-end chain produces the event and is counted by
  the existing check that every kind is produced.

- **AC-11. Amended by [486-waiting-chain-stacks-on-holder](../486-waiting-chain-stacks-on-holder/spec.md) AC-9: the exclusion also covers a stacking, the tree test and its merge request, and a stacked head is merged when that test holds in place of containing M. Amended by [439-updated-chain-holds-next-merge](../439-updated-chain-holds-next-merge/spec.md) AC-4: the exclusion also covers the reading of the other claims for the order, and lasts until the hold an update took can be read. One merge at a time, and nothing weakened.** Given two chains of
  one scheduler process in the merge stage, when both take their merge step,
  then one's fetch, comparison and merge requests (AC-1) complete, or its
  update's push completes, before the other's fetch begins: the section from
  the fetch to the last merge request or push of a step is exclusive in the
  process. So the second chain's comparison sees the first's merge. The
  exclusion is released when the step ends, also by an error. Given any
  merge request the scheduler sends, then C2 still holds (GitHub's head equals
  H, and H is the sha passed), H has passed verify's gates and holds the
  approvals its diff requires, and H contains M or AC-3 applied. No setting,
  label or stage result turns the check of AC-1 off.

## 4. Interfaces and files

All of the scheduler, the stage prompts and the schemas' users are sensitive
paths (tools/scheduler/ and agents/); the files the implementation changes or
adds are these.

- `tools/scheduler/src/chain/driver.ts`: the check before each merge request
  and the exclusion (AC-1, AC-11), the update and its push (AC-2), the skip
  (AC-3), the patch comparison (AC-4), keeping `security_review_record`
  (AC-6), the `main_update` and `re_review` inputs of both passes and the
  check of a scoped security review (AC-7 to AC-9), the log lines and the
  event (AC-10).
- `tools/scheduler/src/chain/machine.ts` and
  `tools/scheduler/src/chain/types.ts`: the `main_update` event, the
  `mainUpdate` state and where it is removed (AC-2, AC-5). The review case's
  decisions are not changed.
- `tools/scheduler/src/chain/review-record.ts`: the `main_update` text, its
  mode and the record of the security pass (AC-6 to AC-8).
- `tools/scheduler/src/runner/worktree.ts`: the merge of `main` with the
  Children resolution (AC-2).
- `tools/scheduler/src/state/claims.ts` and `schemas/scheduler/claim.json`:
  `security_review_record` and the state's `mainUpdate` (AC-5, AC-6).
- `tools/scheduler/src/stages/prompt.ts` and
  `schemas/scheduler/stage-input.json`: `main_update` and its `(none)`
  default (AC-7).
- `tools/scheduler/src/events/kinds.ts` and `schemas/scheduler/event.json`:
  the kind `merge.main_update` (AC-10).
- `tools/scheduler/src/`: any other source of the scheduler the change
  reaches, such as a new module for the pure parts or the reader of events
  for reflection.
- `agents/stages/review.md`: the `{{main_update}}` placeholder and its
  paragraph, and the sentences on the security pass's record (AC-6, AC-9).
  Nothing else in the prompt changes.
- `tools/scheduler/test/`: the tests of section 5, with their fixtures and
  helpers. Tests found to pin what changes:
  `tools/scheduler/test/review-record-schema.test.ts` and
  `tools/scheduler/test/driver-pr-diff.test.ts` (they hold the prompt's
  sentence that the scheduler keeps no record of the security pass, AC-6);
  `tools/scheduler/test/driver-review-record.test.ts` (spec 228 AC-3, AC-5
  and AC-8: the security pass's record and input, AC-6 and AC-8);
  `tools/scheduler/test/review-record.test.ts` (the text and mode of AC-7);
  `tools/scheduler/test/stages.test.ts` (the placeholder's rendering);
  `tools/scheduler/test/chain.test.ts` and
  `tools/scheduler/test/state.test.ts` (spec 352's approval cases gain the
  `main_update` event and the claim's round trip, AC-2 and AC-5);
  `tools/scheduler/test/driver-merge-refusal.test.ts` (spec 352 AC-1: a case
  that reaches the merge request with `main` ahead of the head now updates
  first, AC-1 and AC-2); `tools/scheduler/test/loop-slot-free-steps.test.ts`
  (the merge step without a slot, AC-1);
  `tools/scheduler/test/events.test.ts`,
  `tools/scheduler/test/schema.test.ts` and
  `tools/scheduler/test/e2e-1.test.ts` (the new kind and the recorded chain
  that produces it, AC-10).
- Unchanged, and so not listed for change: the security profile and every
  profile's review criteria, the list of sensitive paths, the result schema
  of a review, the CI workflows and the GitHub client.

## 5. Verification

Tests that `pnpm test` runs, on the existing fake-harness world with real
repository pairs:

- A chain reaches the merge stage on H while `origin/main` gained a commit:
  no merge request is sent, the branch on origin gains a merge commit with
  parents H and M by a push without force, the claim binds it, the stage is
  verify and the approvals are gone; after green checks both required reviews
  run on H' and only then is H' merged (AC-1, AC-2, AC-11). The same on the
  spec track, in a step taken without a slot (AC-1).
- With M already in H the request is sent as before and the log has
  `merge-freshness` with `fresh`; an already merged pull request makes no
  fetch for the check (AC-1, AC-10).
- A conflicting `main` gives `rebase_conflict`, no push and a worktree at H;
  a Children-append conflict is resolved and pushed (AC-2).
- A draft refusal whose repair is followed by a second request makes the
  comparison again before it (AC-1).
- A documentation-only pull request with `main` changed only under
  `backend/` is merged on H with `docs_only`; the same pull request with
  `main` changed under `tools/` or `specs/`, and a pull request that also
  changes a `.ts` file, are updated (AC-3).
- `patch_unchanged` is true for a `main` that changed another file and one
  that changed the pull request's file far from its hunks, and false for a
  change beside a hunk, for a change `main` also made and for a Children
  resolution (AC-4).
- `mainUpdate` is set only with complete approval evidence, is removed by a
  fix, a finding, an external push and a rebase, is ignored for another head,
  and round-trips through the claim; an old claim loads without it (AC-5).
- A security-pass result with `criteria` leaves `security_review_record` and
  leaves `review_record` alone; one without `criteria` removes it (AC-6).
- After an update with an unchanged patch on a sensitive diff, the normal
  and the security run each have `main_update` with mode `scoped`, the
  approved head, the commits and paths of `main`, and a `re_review` from
  their own record; each `full` reason of AC-7 gives that reason, and then
  the security run has no `re_review`; after a fix on the same pull request
  the security run has neither (AC-7, AC-8).
- A scoped security result that leaves out a recorded criterion, or carries
  one it may not, is a failed review run; a well-formed one is accepted,
  replaces the record, and the chain merges only after both approvals on H'
  (AC-9).
- A prompt test renders `agents/stages/review.md` with and without
  `main_update` and finds the paragraph of AC-9, `(none)` when absent, the
  request for `criteria` on the security pass, and no sentence saying the
  scheduler keeps no record of it (AC-6, AC-9).
- Schema and registry tests accept `merge.main_update`, reject a payload
  without `main_sha`, and the recorded chain of the end-to-end tests produces
  it (AC-10).
- Two chains in the merge stage on heads that both contain M, stepped
  together: the first merges, the second's comparison sees the new `main`
  and updates instead of merging (AC-11).

By reading, the review checks that the diff leaves the review case's
decisions in `tools/scheduler/src/chain/machine.ts` as AC-9 says, that the
push of AC-2 carries no force option, that the list of AC-3 is the five
directories and no setting reads into it, and that the files changed under
the sensitive paths are those section 4 lists.

## 6. Open decisions

None.
