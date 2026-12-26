# 504. A resume's rebase_push merges main into a branch that holds a merge of main

Status: written 2026-12-26 for issue #1558 ("Possible design flaw"), settled
by the spec stage's own investigation and recorded in
[ADR 0050](../../docs/decisions/0050-resume-merges-main-into-merge-holding-branch.md).
Marks [024-rebase-respects-merged-main](../024-rebase-respects-merged-main/spec.md)
AC-2, [060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-8 and [352-unchanged-head-merge-refusals](../352-unchanged-head-merge-refusals/spec.md)
AC-2; all three are built, and this spec's own build carries out what the
marks say. Not a correction of a landed spec (spec 200): no landed criterion
asks for a merge of main on a resume, and spec 024 AC-2 says the opposite.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain with no human stops) and section 10 ("Small work skips
layers": a bug spec hangs directly off a top design);
[ADR 0050](../../docs/decisions/0050-resume-merges-main-into-merge-holding-branch.md);
[ADR 0045](../../docs/decisions/0045-scheduler-checks-merge-freshness.md) (an
update by a merge of main);
[024-rebase-respects-merged-main](../024-rebase-respects-merged-main/spec.md)
AC-1 and AC-2;
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-8; [097-verify-rebases-conflicting-pr](../097-verify-rebases-conflicting-pr/spec.md)
AC-2; [293-firmware-pr-behind-main-rebases-for-the-hil-workflow](../293-firmware-pr-behind-main-rebases-for-the-hil-workflow/spec.md)
AC-3; [352-unchanged-head-merge-refusals](../352-unchanged-head-merge-refusals/spec.md)
AC-2; [403-verified-head-contains-main](../403-verified-head-contains-main/spec.md)
AC-2 (the merge of main and its push);
[201-children-appends-merge-during-rebase](../201-children-appends-merge-during-rebase/spec.md)
AC-3; [334-conflict-fix-always-merges-main](../334-conflict-fix-always-merges-main/spec.md)
AC-1; [473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) and
[486-waiting-chain-stacks-on-holder](../486-waiting-chain-stacks-on-holder/spec.md)
AC-6 (a stacked head).

## 1. Goal

When the chain runs `rebase_push` to bring `main`'s newer commits into a pull
request's head, the head it verifies next contains `origin/main`'s head,
also when the branch already holds a merge of `main`.

### What happens today (read from the code)

`rebase_push` is the step that a chain takes to pick up `main`: after a
block ends (spec 060 AC-8), after verify finds the HIL workflow on `main` and
not on the branch (spec 293 AC-3), after GitHub reports the pull request
conflicting (spec 097 AC-2), and in the recovery of a refused merge (spec
352 AC-2). `rebasePush` in tools/scheduler/src/chain/driver.ts calls
`rebaseOntoMain`, and on `{ ok: true, moved: false }` pushes nothing.

For a branch whose `origin/main..HEAD` holds a merge commit and which merges
cleanly with the newer `main`, `rebaseOntoMain` returns exactly that (spec
024 AC-2), so nothing is pushed and verify runs on the head that still lacks
the commit the chain waited for:

- after a block on a check that also failed on `main`, verify reads the same
  failed check on the same head, and the fix that the block was meant to
  spare runs;
- after spec 293's firmware gate, the next verify finds the HIL workflow
  still missing from the branch and sends the chain to `rebase_push` again,
  with nothing counted (spec 293 AC-3), a loop that only `main` moving past a
  conflict can end;
- in spec 352's recovery, the unmoved head enters the bounded wait and,
  after it, the stuck-fix ladder, although a merge of `main` would have
  given the checks a new head.

Since spec 334 AC-1 every conflict fix merges `origin/main`, so every pull
request that once had a conflict is such a branch.

Re-running a check does not help: a workflow run of a `pull_request` event
runs again on the commit it first ran on, and verify reads the checks of the
head. Only a new head gets checks against the newer `main`.

## 2. Out of scope

- The rebase before a stage runs, and the review's unpushed rebase: spec 024
  AC-2 stands there, and a stage still runs on a branch holding a merge
  without `main`'s newest commits.
- Spec 403's update from `main` at the merge step, and spec 486's tree test
  of a stacked head.
- A branch that already contains `origin/main` (spec 024 AC-1), and a linear
  branch, which `rebaseOntoMain` rebases as today.
- The machine's routes after `rebase_push` and after `refusal_rebased`, the
  conflict-round accounting of spec 024 AC-3 and spec 352, and every bound.
- What the conflict fix is told (spec 334).

## 3. Acceptance criteria

"Given" states use real git in the repo-pair setup, the fake harness and a
mocked GitHub API, as in the driver tests. In these criteria B is the head
the worktree holds after `rebasePush`'s sync (spec 060 AC-8, spec 355 AC-7)
with no moved head reported, and M the `origin/main` sha that `rebasePush`
reads before it rebases. The names of functions are the implementer's;
log kinds, fields and event names are as given.

- AC-1. **A clean merge-holding branch behind main gets main merged in and
  pushed.** Given a claim that is not stacked (AC-3), when `rebasePush` runs
  for any of its callers (the `rebase_push` action, whichever step sent it,
  and spec 352's recovery), `rebaseOntoMain` returns `{ ok: true, moved:
  false }`, and M is not an ancestor of B, then the driver merges M into B as
  spec 403 AC-2's update merges (the `mergeMain` operation of
  tools/scheduler/src/runner/worktree.ts: `git merge --no-ff --no-edit` under
  the bot identity as author and committer, giving a merge commit B' whose
  parents are B and M, in that order; a merge whose only conflicts are
  Children appends is resolved as spec 201 AC-3 resolves them). It does not
  rebase. The service log has `{ kind: "resume-merged-main", issue, from: B,
  to: B', main_sha: M }`. B' is pushed to the pull request's branch by the
  push that `rebase_push` makes for a rebased head (a lease on B; B' descends
  from B, so the push rewrites nothing), the claim binds B' as the pull
  request's head, the log has `rebase-pushed` with `from` B and `to` B' as
  for a rebased head, `pendingSince` is cleared, and the outcome is `{
  before: B, after: B', main_sha: M }`. Given the merge reports any other
  conflict (only possible if git disagrees with the clean `merge-tree` that
  `rebaseOntoMain` made), then it is aborted, the worktree stays at B,
  nothing is pushed, and the outcome is spec 024's `{ conflict }` with git's
  output, as for a conflicting rebase. Given M is an ancestor of B, or
  `rebaseOntoMain` moved the head or reported a conflict, then the outcome is
  as today.
- AC-2. **The moved head takes the existing moving route.** Given AC-1's
  outcome with B' different from B, then the machine receives it as it
  receives a rebase that moved the head, with no change to tools/scheduler/src/chain/machine.ts:
  after `unblocked`, after spec 293's firmware gate and after spec 097's
  conflicts, verify runs on B' with the approvals and any resumable session
  of B dropped (spec 352 AC-4, AC-5); in spec 352's recovery,
  `refusal_rebased` with `after` B' adds one conflict round and goes to
  verify, as a moved rebase does. Every gate of verify reads B' afresh, so
  the firmware gate finds on B' the HIL workflow that M holds and reports no
  `hil-workflow-behind` for that path again.
- AC-3. **A stacked head is left as it is.** Given a claim whose state is
  stacked (spec 473: `isStacked` holds), when `rebasePush` runs, then AC-1
  does not apply: no merge of `main` is made, no `resume-merged-main` line is
  logged, and the outcome is as today. *(agent's call: a stacked head is
  judged against its stack base, and spec 486 AC-6's tree test requires the
  tree of `main` to be the stack base's; a merge of `main` into the stacked
  head would fail that test and break the stack, which spec 482 handles
  otherwise.)*
- AC-4. **The rebase before a stage is unchanged.** Given a stage about to
  run on a branch holding a merge that merges cleanly with a newer `main`,
  when the driver's rebase before the stage runs, then nothing is merged or
  pushed and the stage runs on the branch's head, as spec 024 AC-2 says.
  `rebaseOntoMain` itself is unchanged and still returns `{ ok: true, moved:
  false }` for such a branch.
- AC-5. **Tests.** A driver test file holds, each with real git:
  - (a) a claim at stage `blocked` with a pending `unblocked` event, whose
    branch holds a merge of `main` (the shape of `mergeMainResolved`) and
    is pushed, after which `main` gains an unrelated commit: after one step
    the pull request's branch on origin is a commit whose first parent is
    the old head and second parent is `origin/main`'s head, `origin/main` is
    its ancestor, the earlier merge commit is still in it, the claim's
    `pr.head_sha` is that commit, the stage is `verify`, and the service log
    holds `resume-merged-main` and `rebase-pushed` with `from` the old head
    and `to` the new one;
  - (b) the same branch with `main` unchanged since the merge: nothing is
    pushed, the head is the old head, and no `resume-merged-main` line is
    logged;
  - (c) a refused merge (spec 352's recovery) on such a branch behind
    `main`: the step's event is `refusal_rebased` with `after` different
    from `before`, the claim's `conflictRounds` is one higher, its
    approvals are null and its stage is `verify`;
  - (d) a stacked claim (a state with `stack` set, as the stacking tests
    build it) on a branch holding a merge, with `main` moved: `rebase_push`
    pushes nothing and logs no `resume-merged-main` line;
  - (e) a stage's preparation (a review about to run) on the branch of (a):
    nothing is pushed and the review runs on the old head.

## 4. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`: `rebasePush` (AC-1, AC-3) and its
  doc comment, which says that a branch holding a merge has main merged in.
  `rebaseOntoMain` and `mergeMain` in tools/scheduler/src/runner/worktree.ts
  are called unchanged, and the chain machine is unchanged (AC-2).
- `tools/scheduler/test/driver-resume-merges-main.test.ts`: new, the tests
  of AC-5.
- `tools/scheduler/test/helpers/driver-harness.ts`: a helper the tests of
  AC-5 may add, such as a branch holding a merge of `main` with `main`
  moved on after it.
- `docs/decisions/0050-resume-merges-main-into-merge-holding-branch.md`:
  the decision.
- docs/delivery-system-design.md: this spec under its Children section (this PR; the implementation does not change it).
- Marks: specs/024-rebase-respects-merged-main/spec.md AC-2,
  specs/060-out-of-scope-check-failure-blocks-on-main/spec.md AC-8 and
  specs/352-unchanged-head-merge-refusals/spec.md AC-2.

The searches for tests that pin the amended criteria and the changed file
(the tests naming spec 024, spec 060, spec 097, spec 293 and spec 352,
those of `rebase_push`, `rebase-pushed` and `hil-workflow-behind`, and
those built on `mergeMainResolved`) found none to change: the worktree test
of spec 024 AC-2 calls `rebaseOntoMain`, which is unchanged, and every
driver test of an unchanged `rebase_push` uses a linear branch or a head
that already contains `origin/main`.

tools/scheduler/ is a sensitive path, and so is docs/delivery-system-design.md;
the security review applies.

## 5. Verification

- `pnpm test` from the repository root passes, and with it the tests of
  AC-5 (CI's required `test` check carries them).
- The implement stage runs tests (a) and (c) of AC-5 on `main`'s code before
  its change and reports in the pull request's description that they fail
  there (on `main` nothing is pushed). The review reads this as a claim; the
  tests themselves hold what AC-1 and AC-2 ask.
- The review checks, by reading the list of changed files it is handed,
  that the implementation changes only the files section 4 names, and, by
  reading the diff, that tools/scheduler/src/runner/worktree.ts and
  tools/scheduler/src/chain/machine.ts are not in it.

## 6. Open decisions

None.
