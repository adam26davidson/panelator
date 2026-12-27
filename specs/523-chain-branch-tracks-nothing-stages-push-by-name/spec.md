# 523. A chain's branch never tracks origin/main, and every stage prompt pushes by name

Status: written 2026-12-27 by the spec stage for issue #1592 (`ensureWorktree`
creates `issue-<n>` with `origin/main` as its upstream, so the fix stage's
plain `git push` pushes nothing). A spec derived from its parent design needs
no maintainer approval of its own (delivery-system design section 11). It
marks two units of other specs, both built, so the marks are the plain ones:
[149-fix-run-starts-on-pushed-rebase](../149-fix-run-starts-on-pushed-rebase/spec.md)
AC-6 (the fix prompt's paragraph on its head and its push), which AC-4 here
amends, and
[334-conflict-fix-always-merges-main](../334-conflict-fix-always-merges-main/spec.md)
AC-1 (the conflict fix's guidance), which AC-6 here amends.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain with no human stops: a fix's commits reach the pull
request it addresses);
[001-scheduler-core](../001-scheduler-core/spec.md) AC-16 (the issue's
worktree on branch `issue-<n>`);
[149-fix-run-starts-on-pushed-rebase](../149-fix-run-starts-on-pushed-rebase/spec.md)
AC-6;
[334-conflict-fix-always-merges-main](../334-conflict-fix-always-merges-main/spec.md)
AC-1; `AGENTS.md` ("never push to `main` directly and never force-push a
branch you did not create").

## 1. Goal

### What happens today (spec stage's reading, 2026-12-27)

- `ensureWorktree` (`tools/scheduler/src/runner/worktree.ts`) runs
  `git worktree add -B issue-<n> <path> origin/main` with no `--no-track`.
  Under git's default `branch.autoSetupMerge`, a branch started from a
  remote-tracking ref takes it as its upstream, so `issue-<n>` tracks
  `origin/main`.
- `checkoutBranch` in the same file passes `--no-track`, and its comment says
  why: "a branch cut from origin/main must not have main as its upstream, or a
  plain push would aim at main". But `--no-track` only stops git from setting
  an upstream. It does not remove one the branch already has. The spec stage
  checked this with git 2.56.1 in a scratch repository: after
  `git worktree add -B issue-1 ../w origin/main`, then
  `git checkout -q --no-track -B issue-1 origin/main`, `issue-1@{upstream}` is
  still `origin/main`. So every time the driver re-enters `issue-<n>` through
  `checkoutBranch`, the branch keeps the upstream `ensureWorktree` gave it.
- `agents/stages/fix.md` tells the fix stage to "push with a plain `git push`"
  (spec 149 AC-6), and the conflict fix's guidance (`CONFLICT_GUIDANCE` in
  `tools/scheduler/src/chain/machine.ts`, spec 334 AC-1) says the same. When
  the upstream is `origin/main`, `push.default simple` refuses that push
  because the upstream's name differs from the branch's. When the branch has
  no upstream (a branch `checkoutBranch` created fresh), git refuses it with
  "has no upstream branch". The push gets through only when an earlier stage
  happened to push with `-u`.
- `agents/stages/implement.md` says only "push the branch". The spec and
  design prompts say `git push -u origin HEAD`.

Evidence: run `912-fix-1-20261220T195514-rescue-fallback` (2026-12-20).
`git status -sb` showed `## issue-912...origin/main [ahead 13, behind 5]`,
`git push` printed the `push.default` upstream-mismatch hint, and the commit
reached the pull request only through `git push origin HEAD:issue-912`. The
risk is that a fix run reads the refused push as a rejected one. The prompt
then tells it to "push nothing, return the head you have", and its commit
never reaches the pull request.

The scheduler's own pushes always name the ref
(`git push origin HEAD:refs/heads/<branch>` in
`tools/scheduler/src/chain/driver.ts`), so they are not affected.

### What changes

Both repairs the issue offers are made, because each one alone leaves a gap.
Worktrees that already exist keep the bad upstream: `ensureWorktree` returns
early for a worktree that is already there, and the driver does not call
`checkoutBranch` while the worktree is already on the pull request's branch.
And a branch with no upstream still refuses a plain `git push`.

1. Neither `ensureWorktree` nor `checkoutBranch` leaves the branch it puts in
   place with an upstream (AC-1, AC-2). This makes `checkoutBranch`'s comment
   true and stops new chains from tracking `origin/main`.
2. Every stage prompt and scheduler-written stage input that tells a stage how
   to push names a push that works whatever the upstream is (AC-4 to AC-6):
   `git push origin HEAD` for the fix stage, whose branch is already on
   origin, and `git push -u origin HEAD` for the implement stage, as the spec
   and design prompts already say. With `HEAD` as the refspec, git pushes the
   current branch to the branch of the same name on origin, ignoring
   `push.default` and the upstream. So such a push never reaches `main` and is
   never refused for a mismatch (AC-3).

*(agent's call)* The branch gets no upstream rather than an upstream set to
`origin/<branch>`. `git branch --set-upstream-to` needs the remote-tracking
ref to exist, and a branch the chain is about to create on origin has none
yet. The spec test at `tools/scheduler/test/worktree.test.ts` ("a branch from
checkoutBranch tracks nothing") already pins the no-upstream state for a
fresh branch. And once every prompt pushes by name, the upstream no longer
matters.

### Marks on other specs

- **Spec 149 AC-6.** It pins, word for word, the fix prompt paragraph that
  ends in "push with a plain `git push`". AC-4 here replaces that paragraph.
  Marked:

  > Amended by [523-chain-branch-tracks-nothing-stages-push-by-name](../523-chain-branch-tracks-nothing-stages-push-by-name/spec.md) AC-4: the paragraph names the push `git push origin HEAD` and says a push git refuses before it reaches origin is not a rejection.
- **Spec 334 AC-1.** It pins, word for word, the conflict guidance, which says
  "push with a plain `git push`". AC-6 here changes that clause. Marked:

  > Amended by [523-chain-branch-tracks-nothing-stages-push-by-name](../523-chain-branch-tracks-nothing-stages-push-by-name/spec.md) AC-6: the guidance names the push `git push origin HEAD`, without force, in place of a plain `git push`.

## 2. Out of scope

- The scheduler's own pushes (`driver.ts`), which already name their ref.
- Rewriting the upstream of worktrees that already exist when the driver does
  not call `checkoutBranch` on them. Once the prompts push by name, a stale
  upstream does no harm, and the next `checkoutBranch` or a new worktree
  clears it.
- The spec and design prompts' `git push -u origin HEAD`, which already works
  whatever the upstream is.
- Any change to when the fix stage should push, or to how it reports a push
  that origin rejected because the branch moved.
- Git configuration outside the worktree (`push.default`,
  `branch.autoSetupMerge` in a global or system config): the scheduler does
  not depend on it, and `AGENTS.md` keeps host-wide configuration out of a
  chain's reach.

## 3. Acceptance criteria

- AC-1. **A new issue worktree's branch has no upstream.** Given a repository
  whose origin has `main`, when `ensureWorktree` creates the worktree for issue
  `n` (`created: true`), then the branch `issue-<n>` is at `origin/main`,
  `git rev-parse --abbrev-ref issue-<n>@{upstream}` fails, and the worktree's
  git config holds neither `branch.issue-<n>.remote` nor
  `branch.issue-<n>.merge`. The same holds when a local branch `issue-<n>`
  with upstream `origin/main` already exists in the repository and has no
  worktree (its directory was removed and pruned) before the call.
  `ensureWorktree`'s signature and its result for an existing worktree
  (`created: false`) do not change.
- AC-2. **`checkoutBranch` removes an upstream the branch already has.** Given
  a worktree whose branch `issue-<n>` has upstream `origin/main` (set with
  `git branch --set-upstream-to=origin/main issue-<n>`), when
  `checkoutBranch(worktree, "issue-<n>", base)` runs, both with the worktree
  already on `issue-<n>` and with it on another branch, then the worktree is on
  `issue-<n>` at `base`, and `issue-<n>@{upstream}` fails. When the branch has
  no upstream, `checkoutBranch` succeeds as before and leaves it with none. The
  comment above `checkoutBranch` describes this: a branch it puts in place
  has no upstream, whether it is new or reset.
- AC-3. **Pushing by name reaches the branch of the same name and never
  `main`.** Given an issue worktree whose branch `issue-<n>` has upstream
  `origin/main` (as a worktree made before this spec has it) and a commit
  that origin does not have, when `git push origin HEAD` runs in the worktree
  without force, then it exits 0, origin's `refs/heads/issue-<n>` is the
  worktree's `HEAD`, and origin's `refs/heads/main` is unchanged. Given the
  same branch with no upstream, the same command gives the same result.
- AC-4. **The fix prompt names the push.** `agents/stages/fix.md` carries,
  just before the paragraph that begins "Address each item", with a blank line
  before and after it, this paragraph, word for word and with these line
  breaks, in place of the paragraph spec 149 AC-6 gave:

  ```
  The worktree is on the pull request's head. When `main` had moved, the
  scheduler rebased the branch onto `origin/main` and pushed that rebase
  to the pull request before this run, so the head you start from is
  already on the remote branch: commit on it and push with
  `git push origin HEAD`, which pushes it to the branch of the same name
  on origin whatever upstream the local branch has. Never force-push. A
  push that git refuses before it reaches origin (a message about the
  upstream or `push.default`) is not a rejection: push again with that
  command. If your push is still rejected, the branch moved while you
  worked: push nothing, return the head you have, and say so in
  `findings`.
  ```

  The words "push with a plain" do not appear in `agents/stages/fix.md`.
- AC-5. **The implement prompt names the push.** In `agents/stages/implement.md`
  the sentence that begins "Then push the branch" reads, word for word:
  "Then push the branch with `git push -u origin HEAD` and open a pull request
  with `gh pr create`", followed by the rest of that sentence as it stands
  ("whose body starts with "Closes #<issue>"."). Nothing else in the prompt
  changes.
- AC-6. **The conflict fix's guidance names the push.** `CONFLICT_GUIDANCE` in
  `tools/scheduler/src/chain/machine.ts`, the text spec 334 AC-1 pins, reads
  word for word, as one line:

  > The scheduler's attempt to bring origin/main in stopped on this conflict and pushed nothing. Resolving it means pushing a new head that contains origin/main: merge origin/main into this branch, resolve the conflicts in the merge commit, and push with `git push origin HEAD`, without force. Do not rebase, whether or not the branch already holds a merge of main: a rebased head does not build on the pull request's head, so a plain push of it is rejected, and a force-push is forbidden. Returning the head you started from does not end the conflict: the conflict fix runs again.

  Spec 334 AC-1 to AC-3 otherwise hold as they are: the fix input's form, the
  retry that keeps the guidance, and the merge that ends the conflict, which
  spec 334 AC-3's test already pushes with `git push origin HEAD`.

## 4. Interfaces and files

The implementation changes or adds only these files:

- `tools/scheduler/src/runner/worktree.ts`: `ensureWorktree` creates the
  branch with `--no-track` and then removes any upstream the branch already
  had (AC-1). `checkoutBranch` removes any upstream after its checkout,
  treating a branch with no upstream as no error (AC-2), and its comment
  says so. A small shared helper for the removal is allowed. No exported
  signature changes.
- `tools/scheduler/src/chain/machine.ts`: `CONFLICT_GUIDANCE` (AC-6).
- `agents/stages/fix.md`: the paragraph of AC-4.
- `agents/stages/implement.md`: the sentence of AC-5.
- `tools/scheduler/test/worktree.test.ts`: new tests for AC-1, both cases,
  in the "worktrees (AC-16)" describe or a new describe naming spec 523; for
  AC-2, both cases and the no-upstream case, beside the "branch helpers
  (spec 006)" tests; and for AC-3, both cases. The existing test "a branch
  from checkoutBranch tracks nothing ..." stays and keeps passing.
- `tools/scheduler/test/stages.test.ts`: the test "fix.md says the head is the
  pull request's pushed rebase (spec 149 AC-6)" pins AC-4's paragraph instead,
  in the same form (the paragraph between blank lines, followed by "Address
  each item"), names spec 523 AC-4 in its title, and asserts that the words
  "push with a plain" are absent from `agents/stages/fix.md`. A new test pins
  AC-5's sentence in `agents/stages/implement.md`.
- `tools/scheduler/test/chain.test.ts`: the constant `CONFLICT_GUIDANCE_334`
  takes AC-6's text. Its comment notes spec 523 AC-6.
- `tools/scheduler/test/driver-2.test.ts`: the constant `CONFLICT_GUIDANCE_334`
  takes AC-6's text.
- `tools/scheduler/test/driver-1.test.ts`: the assertion that the conflict
  fix's input contains "merge origin/main into this branch, resolve the
  conflicts in the merge commit, and push with a plain `git push`." asserts
  instead that it contains "merge origin/main into this branch, resolve the
  conflicts in the merge commit, and push with `git push origin HEAD`,
  without force." (AC-6).

Tests searched and needing no change: the "worktrees (AC-16)" tests and every
other caller of `ensureWorktree` in tools/scheduler/test/ (none reads the
branch's upstream, and none pushes, pulls or rebases without naming its
ref, so a branch with no upstream changes none of them), and the tests in
tools/test-affected/test/wiring.test.ts and
tools/scheduler/test/workspace-config.test.ts, which read the fix and
implement prompts only for their `pnpm test:affected` text, which this spec
does not change.

This spec PR also writes the marks of section 1 on
specs/149-fix-run-starts-on-pushed-rebase/spec.md and
specs/334-conflict-fix-always-merges-main/spec.md. The implementation does
not change them.

tools/scheduler/ and agents/ are sensitive paths, so the implementation pull
request gets both the ordinary review and the security review. It changes
nothing that decides sensitivity, scope or which reviews run.

No persistent data store is added, moved or reclassified: the change alters
the git config of a worktree's branch, inside the worktree's repository.

## 5. Verification

- The tests of AC-1 to AC-6 named in section 4 pass in `pnpm test`, which CI's
  required `test` check runs on the pull request.
- The implement stage, before changing `tools/scheduler/src/runner/worktree.ts`,
  runs the new tests
  (`pnpm exec vitest run tools/scheduler/test/worktree.test.ts`) and reports
  in the pull request's description that both AC-1 tests and AC-2's two
  tests of a branch with an upstream fail on the unchanged source
  (`issue-<n>@{upstream}` resolves to `origin/main`), while AC-2's
  no-upstream test and AC-3's tests pass there, since they pin git's
  behaviour and what `checkoutBranch` already does. The review reads that
  report as a claim. What the criteria ask is held by the tests above.
- The review checks by reading that the list of files the pull request changes
  is the nine files of section 4, at most. It also checks that, in the head,
  the words "push with a plain" appear in none of
  agents/stages/fix.md, agents/stages/implement.md and
  tools/scheduler/src/chain/machine.ts. The search is limited to those three
  files, because the words stay in the marked earlier text of specs 149 and
  334 and in this spec's own quotations.

## 6. Open decisions

None.
