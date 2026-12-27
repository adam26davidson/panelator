# 149. A fix run starts on a pushed rebase: the driver pushes its own rebase of the PR branch, with a lease, before the fix runs

Status: written 2026-12-06 by the spec stage for issue #320 (the fix stage
is not told its branch was rebased onto main, or how to push it, so a careful
fix run pushes nothing). A spec derived from its parent design needs no
maintainer approval of its own (delivery-system design section 11). It marks
one unit of [015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md):
AC-1, which AC-3 here amends (a fix run has no unpushed rebase to undo).
Spec 015 is built (issues #35 and #29 closed), so the mark is the plain one.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain with no human stops: a fix addresses the review or the
failed checks and the chain verifies the PR again);
[001-scheduler-core](../001-scheduler-core/spec.md) AC-16 (the worktree is
rebased before the next stage starts);
[015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md) AC-1 (a run
without a result undoes the driver's unpushed rebase) and AC-3 (a rebased
head is not saved as dropped work);
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-6 (an out-of-scope verdict holds only with the head unchanged) and AC-8
(`rebase_push`: the driver rebases the PR branch and pushes it with a lease);
`AGENTS.md` ("never force-push a branch you did not create").

## 1. Goal

### What happens today (spec stage's reading of the code, 2026-12-06)

Before a fix run with a PR bound (no conflict pending, no held work on the
PR's branch, not a resumed session or a conversation turn),
`runAgentStageOnce` in `tools/scheduler/src/chain/driver.ts` syncs the
worktree to the PR's remote head and rebases it onto `origin/main`
(`rebaseOntoMain`). It does not push the result. When `main` has moved, the
fix stage therefore starts on a local branch that has diverged from
`origin/<branch>`: a plain `git push` of its commits is rejected as a
non-fast-forward. Nothing tells the stage so: `agents/stages/fix.md` says
only "commit and push", and `AGENTS.md` says "never force-push a branch you
did not create". A fix run that keeps that rule pushes nothing. On #139 (run
`139-fix-1-20261118T101229`) the stage reported: "The local worktree branch
diverged from origin/issue-139: it is rebased onto a newer main (bf0d587),
4 ahead and 3 behind. I pushed nothing, to avoid a force-push."

The cost is a whole fix attempt, not only a delay. The driver checks a fix
result with `prBound`, which requires the PR's head to be the `head_sha` the
result names; an unpushed head fails it as `result: pr mismatch`, a failed
fix run. The same check fails a spec-track fix that correctly returns the
head it started from with an `out_of_scope` verdict (spec 060 AC-6): the
head it started from is the unpushed rebase, not the PR's head.

The scheduler already pushes its own rebase in one place: `rebasePush`
(spec 060 AC-8, spec 097 AC-2) syncs, rebases and pushes the PR branch with
`--force-with-lease=<branch>:<before>`, then sets the PR's head in the state.

### After this spec

When the rebase before a fix run moves the branch, the driver pushes the
rebased head to the PR's branch with a lease on the head it rebased from,
records it as the PR's head, and only then runs the fix. The fix stage
starts on the PR's head whatever `main` did, so its own plain `git push` is a
fast-forward, and the force-push rule in `AGENTS.md` stays as it is. The fix
prompt says so in one paragraph.

### Why the driver pushes, and before the run *(agent's call)*

The issue offers two fixes: tell the fix stage that the scheduler rebased the
branch and that a `--force-with-lease` push is expected (and relax
`AGENTS.md`'s rule for it), or have the driver push the rebased head before
the run, as `rebasePush` does. The second is chosen:

- The rebase is the scheduler's own rewrite of the branch; the scheduler is
  the one party that knows the lease value (the head it rebased from) and
  already pushes such a rewrite safely in `rebasePush`. An agent told to
  force-push would have to work out the lease itself, and a force-push in an
  agent's hands can drop commits the scheduler cannot see.
- `AGENTS.md`'s rule stays true without an exception, and every stage keeps
  one simple push rule: never force-push.
- It also mends the out-of-scope path above: the head a fix starts from is
  the PR's head, so an unchanged head binds.

Pushing after the run instead (the driver forcing the fix's commits out
with a lease) would leave the stage's own `git push` rejected, which is the
confusion the issue reports. The cost of pushing before is one extra CI run
on the rebased head when the fix then pushes its own commits on top; a fix
run is rare enough beside the rest of the chain that this is accepted.

## 2. Out of scope

- The review stage. It also runs on the driver's unpushed rebase, but it
  never commits or pushes; spec 015 AC-1's undo and AC-3's sync stay its
  rules.
- An implement run with a PR bound, and any stage other than fix: they keep
  spec 015 AC-1 as it is.
- A fix with a conflict pending (spec 024, C1). The driver's rebase failed,
  so nothing is pushed and the worktree is at the PR's head, as today; how
  the conflict fix ends the conflict (spec 024 AC-3's guidance) is not
  changed here.
- Held work on the PR's branch (spec 011), a resumed session, and a
  conversation turn: none of them is rebased today, and none is pushed.
- `rebasePush` and the verify path (specs 060 and 097), `rebaseOntoMain`
  and spec 024's merge-aware rule: unchanged.
- `AGENTS.md`: its force-push rule stays as written.

## 3. Acceptance criteria

"Given" states use the fake harness, a mocked GitHub API whose PR head
follows the remote branch, and the repo-pair setup of the driver tests, as
in spec 015.

- AC-1. Amended by [355-kept-commits-reach-the-pull-request](../355-kept-commits-reach-the-pull-request/spec.md) AC-6: when the worktree holds commits ahead of the PR's remote head, the lease and the record's `from` are that remote head, not `before`. **The driver pushes its moved rebase before a fix run.** Given a
  claim in stage `fix` with a PR bound on branch `B` (`branchOf(state)`:
  `issue-<n>`, `spec-<n>` or `design-<n>`), no conflict pending, no held work
  on `B`, no resumed session and no conversation, whose remote head is
  behind a moved `origin/main`, when the run is prepared and the rebase
  succeeds and moves `HEAD` from `before` to `after`, then before the
  stage's input is built and before the run is launched the driver runs
  `git push --force-with-lease=B:<before> origin HEAD:refs/heads/B` in the
  worktree, sets the claim's `state.pr.head_sha` to `after`, writes the
  claim, and logs `{ kind: "rebase-pushed", issue, stage: "fix", from:
  before, to: after }`. The stage input's `pr.head_sha` is `after`. The
  test's fix run commits on its starting head and pushes with a plain `git
  push -q origin HEAD` (no force); the push succeeds, the result binds, the
  chain goes to `verify`, the remote `B` is the fix's commit and that
  commit's parent is `after`, which contains `origin/main`.
- AC-2. **A rebase that does not move pushes nothing.** Given AC-1's claim
  with the remote head already on `origin/main` (the rebase leaves `HEAD`
  where it was), then the driver pushes nothing, logs no `rebase-pushed`,
  and `state.pr.head_sha` is unchanged.
- AC-3. **A fix run has no rebase to undo.** Given AC-1's push, when the
  fix run ends without an `ok` outcome (postponed on a rate limit, failed,
  host-refused under spec 059 AC-4, or transient under spec 092 AC-1), then
  the driver resets nothing and logs no `rebase-undone`, and the retry's
  preparation finds the worktree at the remote head: no `worktree-synced`
  record with a `dropped` head and no `dropped` patch. A review run keeps
  spec 015 AC-1 as it is: its rebase is not pushed and is undone (the
  existing AC-1 tests pass unchanged).
- AC-4. **A refused push leaves nothing behind and runs no stage.** Given
  AC-1's claim, when the lease push fails (the remote refuses it, or
  `origin/B` moved after the sync), then the driver resets the worktree to
  `before` (`git reset -q --hard <before>`), leaves `state.pr` as it was,
  launches no run, and the step throws the push's error, which spec 015's
  classification judges as it judges any driver error (a transport failure
  is transient and retried, a refusal is genuine and counted). The test
  makes the remote refuse with a `pre-receive` hook in the bare repository
  that exits 1, and asserts the worktree head is `before`, no stage ran and
  the claim's `state.pr.head_sha` is the old head.
- AC-5. **An unchanged head after the push binds.** Given AC-1's push on a
  spec-track claim whose fix input is a failed required check, when the fix
  run returns the head it started from (`after`) with an `out_of_scope`
  verdict, then `prBound` accepts the result (the PR's head is `after`) and
  the verdict is judged by spec 060 AC-6 (the event carries `outOfScope`,
  not `result: pr mismatch`); and a fix that returns `after` without a
  verdict is the unchanged head of spec 101 (the machine's `headUnchanged`
  compares against `after`).
- AC-6. Amended by [523-chain-branch-tracks-nothing-stages-push-by-name](../523-chain-branch-tracks-nothing-stages-push-by-name/spec.md) AC-4: the paragraph names the push `git push origin HEAD` and says a push git refuses before it reaches origin is not a rejection. **The fix prompt says where its head comes from.**
  `agents/stages/fix.md` carries, just before the paragraph that begins
  "Address each item", this paragraph, word for word:

  > The worktree is on the pull request's head. When `main` had moved, the
  > scheduler rebased the branch onto `origin/main` and pushed that rebase
  > to the pull request before this run, so the head you start from is
  > already on the remote branch: commit on it and push with a plain `git
  > push`. Never force-push. If your push is still rejected, the branch moved
  > while you worked: push nothing, return the head you have, and say so in
  > `findings`.

  A test in `stages.test.ts` pins the paragraph in `fix.md`.

## 4. Marks on other specs

- **Spec 015 AC-1.** "when a review, fix or implement run is prepared (the
  rebase moves `HEAD`) and the run ends without an `ok` outcome ..., then
  the driver resets the branch to the head it had before the rebase". After
  this spec a fix run's moved rebase is pushed before the run (AC-1), so
  there is no unpushed rebase to undo; AC-3 says what applies. Marked:
  `Amended by [149-fix-run-starts-on-pushed-rebase](../149-fix-run-starts-on-pushed-rebase/spec.md) AC-3: a fix run's moved rebase is pushed before the run, so a fix run has no rebase to undo.`
  Spec 059 AC-4 and spec 092 AC-1 undo "its own rebase (spec 015 AC-1)" by
  reference and need no mark of their own.

## 5. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`, `runAgentStageOnce`: in the
  rebase block, on the branch where no conflict is pending and the rebase
  moved, for `stage === "fix"` push instead of recording `beforeRebase`
  (so `undoRebase` stays a no-op for the fix run). The push and the state
  update share one helper with `rebasePush` (for example
  `pushRebased(deps, claim, before): Promise<string>` returning the pushed
  head): lease on `branchOf(claim.state)` at `before`, `state.pr.head_sha`
  set to the new head. The function holds `state` as `claim.state`, so the
  helper updates `claim.state.pr` in place (or the caller re-reads it);
  `rebasePush` keeps clearing `pendingSince`. A push that throws resets the
  worktree to `before` before rethrowing (AC-4). The claim is written after
  the update and before `buildInput`. The `rebase-pushed` log record gains
  an optional `stage` field.
- `agents/stages/fix.md`: AC-6's paragraph.
- Tests: `tools/scheduler/test/driver-2.test.ts` (or a new
  `driver-*.test.ts` beside it) for AC-1 to AC-5, reusing the
  `prBehindMain` setup of the spec 015 tests;
  `tools/scheduler/test/stages.test.ts` for AC-6.
- `specs/015-chain-keeps-its-work/spec.md`: the mark of section 4.

**Sensitive paths.** The implementation changes `tools/scheduler/` and
`agents/`, both on `agents/sensitive-paths.txt`, so its PR gets the
security review. It weakens no check: the push is the scheduler's own, to
the chain's own PR branch, with a lease, as `rebasePush` already does, and
`AGENTS.md`'s force-push rule is unchanged.

## 6. Verification

- `pnpm test` from the repo root passes, with the new tests of AC-1 to AC-6
  and the existing spec 015 AC-1 to AC-3 tests (review runs) unchanged.
- AC-1's test shows the end-to-end effect the issue asks for: a fix run that
  uses only a plain `git push` updates the PR after `main` moved.

## 7. Open decisions

None.
