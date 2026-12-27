# 334. A conflict fix always merges origin/main: its guidance no longer allows a rebase that cannot be pushed

Status: written 2026-12-20 by the spec stage for issue #743 (the conflict fix
guidance still allows a rebase, which can only be pushed with the force-push
the fix prompt forbids). A spec derived from its parent design needs no
maintainer approval of its own (delivery-system design section 11). It marks
one unit of
[024-rebase-respects-merged-main](../024-rebase-respects-merged-main/spec.md):
AC-3, whose sentence on what a conflict's fix input says AC-1 here amends.
Spec 024 is built, so the mark is the plain one.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain with no human stops, and its per-issue bounds);
[024-rebase-respects-merged-main](../024-rebase-respects-merged-main/spec.md)
AC-3 (the conflict's fix input, and the conflict round each conflict fix
spends);
[149-fix-run-starts-on-pushed-rebase](../149-fix-run-starts-on-pushed-rebase/spec.md)
AC-6 (the fix prompt: a plain push, never a force-push) and its section 2,
which left the conflict path out; `AGENTS.md` ("never force-push a branch you
did not create").

## 1. Goal

### What happens today (spec stage's reading, 2026-12-20)

When bringing `origin/main` into a PR branch hits a conflict, the machine
raises `rebase_conflict` and the fix runs with the conflict's detail and
`CONFLICT_GUIDANCE` (`tools/scheduler/src/chain/machine.ts`). The guidance asks
for a merge only "if this branch already holds a merge of main". On any other
branch the agent is free to rebase, and a rebased head no longer builds on the
PR's head: a plain `git push` of it is rejected. `agents/stages/fix.md` forbids
a force-push and says to push nothing when the push is rejected, so such a run
leaves the conflict in place and spends a conflict round.

Retained conflict fix runs show agents taking the rebase. Before spec 149's
paragraph was in the prompt, the runs `263-fix-1-20261204T000421`,
`264-fix-1-20261204T004533`, `265-fix-1-20261203T233719` and
`270-fix-1-20261204T095417` rebased and then force-pushed with a lease. Since
then, `637-fix-1-20261218T225246` rebased, resolved the conflict, reset the
branch to its remote head and made the same resolution again as a merge.

### After this spec

The guidance names one method for every conflict: merge `origin/main` into the
branch and push with a plain `git push`. It says not to rebase, and why.

### Why a merge, and why only the guidance changes *(agent's call)*

- A merge commit has the PR's head as a parent, so a plain push of it is a
  fast-forward. The other way out, letting the agent force-push or having the
  driver push the agent's rebase with a lease, is what spec 149 section 1
  decided against, for reasons that hold here too.
- The chain already handles a branch that holds a merge of main (spec 024 AC-1
  and AC-2, spec 201 AC-3), and a PR is merged with a squash, so the merge
  commit never reaches `main`.
- The guidance is in the fix input of every conflict and of every retry of it,
  beside the conflict it is about. The fix prompt serves every other fix too,
  and its push rule is already right, so it stays as it is.

## 2. Out of scope

- `agents/stages/fix.md` and `AGENTS.md`: unchanged. The guidance tells the
  conflict fix that nothing was pushed for this conflict, which is where its
  start differs from the one the prompt's spec 149 paragraph describes.
- The driver's own handling of main: `rebaseOntoMain`, `rebasePush` and the
  push before a non-conflict fix (specs 024, 060, 149 and 201).
- `CONFLICT_FIX_LINE`, the retry text of an unchanged head, conflict rounds and
  `MAX_CONFLICT_ROUNDS`.
- Refusing a rebase or a force-push mechanically.
- A worktree ahead of the PR's remote head whose commits are never pushed
  (issue #862).

## 3. Acceptance criteria

- AC-1. Amended by [523-chain-branch-tracks-nothing-stages-push-by-name](../523-chain-branch-tracks-nothing-stages-push-by-name/spec.md) AC-6: the guidance names the push `git push origin HEAD`, without force, in place of a plain `git push`. **The guidance asks for a merge on every branch.** Given a chain in a
  stage where `rebase_conflict` is valid, when the event arrives with a detail
  and the conflict fix is run, then the fix input is
  `origin/main conflicts with this branch:`, the detail on the next line, a
  blank line, and this text, word for word, as one line:

  > The scheduler's attempt to bring origin/main in stopped on this conflict and pushed nothing. Resolving it means pushing a new head that contains origin/main: merge origin/main into this branch, resolve the conflicts in the merge commit, and push with a plain `git push`. Do not rebase, whether or not the branch already holds a merge of main: a rebased head does not build on the pull request's head, so a plain push of it is rejected, and a force-push is forbidden. Returning the head you started from does not end the conflict: the conflict fix runs again.

  The text is the same whether or not the branch holds a merge of main.
- AC-2. **A retry keeps the guidance.** Given AC-1's conflict fix, when the run
  returns the head it started from, or fails, below `MAX_CONFLICT_ROUNDS`, then
  the next conflict fix's input still contains AC-1's text.
- AC-3. **The method the guidance names ends the conflict with a plain push.**
  Given a PR branch on origin with no merge of main in it, whose content
  conflicts with a moved `origin/main`, when a review is prepared, then the
  chain goes to `fix` with AC-1's text in the stage input; and when that fix
  merges `origin/main`, resolves the conflict and pushes with
  `git push origin HEAD` without force, then the push succeeds, the remote
  branch is the merge commit, whose first parent is the PR's earlier head, the
  chain goes to `verify` with `conflictRounds` 1 and `conflictPending` false,
  and the next review runs on that head with no new `rebase_conflict`.

## 4. Marks on other specs

- **Spec 024 AC-3.** "Every conflict's fix input ... says that a branch already
  holding a merge of main takes another merge, not a rebase." AC-1 here asks
  for a merge on every branch. The input still opens with `CONFLICT_FIX_LINE`,
  which names no method, and still says that resolving means a new head
  containing origin/main. Marked:
  `Amended by [334-conflict-fix-always-merges-main](../334-conflict-fix-always-merges-main/spec.md) AC-1: every conflict's fix input asks for a merge of origin/main and forbids a rebase, whether or not the branch already holds a merge of main.`

Spec 024 section 2 says in passing that the agent "runs the merge or rebase
itself"; that gives the reason for leaving a refresh of the detail out, which
still holds, so it carries no mark. Spec 149 section 2 says only that spec 149
does not change the conflict guidance, which stays true.

## 5. Interfaces and files

- `tools/scheduler/src/chain/machine.ts`: the text of `CONFLICT_GUIDANCE` and
  the comment above it (AC-1). No signature, state field or transition changes.
- `tools/scheduler/test/chain.test.ts`: in the describe block for spec 024, the
  test "the fix input says what resolving means and warns off rebasing past a
  merge (AC-3)" pins AC-1's input in full and is renamed to match; the tests of
  an unchanged head and of a failed conflict fix assert that the retry contains
  the guidance (AC-2).
- `tools/scheduler/test/driver-1.test.ts`: the test "a branch holding a merge
  with a real conflict is told to merge, not rebase, and its merge survives"
  asserts the old wording ("merge origin/main into it rather than rebasing"),
  which AC-1 makes false; it asserts the new wording.
- `tools/scheduler/test/driver-2.test.ts`: the test "runs one fix after a rebase
  conflict without rebasing again, and reaches verify (C1, AC-16)" covers a
  branch with no merge; it, or a new test beside it, gains AC-3's plain push to
  the repo pair's origin and its assertions.

**Sensitive paths.** Every file above lies under tools/scheduler/, which is on
the sensitive-path list, so the implementation PR gets the security review. It
weakens no check: the force-push rule stays, and the guidance now agrees with
it.

## 6. Verification

- The tests of AC-1 to AC-3 pass in `pnpm test`, which CI's required `test`
  check runs.
- For the implement stage, once, before the change: the new assertions of AC-1
  fail against the old text. AC-3's push already works on `main`; its test
  guards the method the guidance now prescribes, and only its assertion on the
  input fails there.
- For the review, by reading: the diff leaves `agents/stages/fix.md` and
  `AGENTS.md` unchanged, and `CONFLICT_GUIDANCE` holds AC-1's text.

## 7. Open decisions

None.
