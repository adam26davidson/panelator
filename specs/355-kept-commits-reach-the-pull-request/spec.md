# 355. Commits kept ahead of the pull request's head are pushed before a conflict is called gone

Status: written 2026-12-20 by the spec stage for issue #862 (a PR branch whose
worktree head is ahead of origin is never pushed by the driver; PR #824 spent
20 conflict rounds). A spec derived from its parent design needs no maintainer
approval of its own (delivery-system design section 11). It marks two units:
[024-rebase-respects-merged-main](../024-rebase-respects-merged-main/spec.md)
AC-4, which AC-1 to AC-3 here amend, and
[149-fix-run-starts-on-pushed-rebase](../149-fix-run-starts-on-pushed-rebase/spec.md)
AC-1, which AC-6 here amends. Both specs are built, so the marks are the plain
ones.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain with no human stops, and its per-issue bounds);
[024-rebase-respects-merged-main](../024-rebase-respects-merged-main/spec.md)
AC-4 (a conflict that is gone runs no agent);
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-8 (`rebase_push` starts from the PR's remote head);
[149-fix-run-starts-on-pushed-rebase](../149-fix-run-starts-on-pushed-rebase/spec.md)
AC-1 and AC-4 (the driver's push before a fix run, and a refused push);
[352-unchanged-head-merge-refusals](../352-unchanged-head-merge-refusals/spec.md)
AC-5 (approvals and gates belong to the head the PR holds).

## 1. Goal

When the chain decides that a conflict with `origin/main` is gone, it is gone
for the head GitHub holds, not only for a local one.

### What happens today (spec stage's reading of the code, 2026-12-20)

`B` is the chain's PR branch (`branchOf(state)`). The *kept commits* are the
commits the worktree holds on top of `origin/B` that are not on `origin/B`.
Mostly a fix run committed them and its push did not arrive (it was stopped
first, or the push was rejected). The driver's own merge of main before a
review (spec 201 AC-3), which is not pushed, is the other source.

- `syncToRemote` (`tools/scheduler/src/runner/worktree.ts`) keeps them, on the
  ground that "the stage pushes them".
- A conflict fix whose head is not on the PR fails as `result: pr mismatch`
  (`prBound`), spends a conflict round and is run again.
- Before that next run `runAgentStageBody` (`tools/scheduler/src/chain/driver.ts`)
  checks the conflict by rebasing the kept head. When the kept commits hold the
  merge that resolved the conflict, the rebase succeeds, `conflict-gone` is
  logged and no agent runs. The stage that would have pushed the commits never
  starts, and the PR still conflicts.
- Verify or the merge then finds the PR unmergeable and applies `rebase_push`.
  `rebasePush` keeps the commits too. If the kept head contains main it pushes
  nothing. If main moved and the rebase moves the head, `pushRebased` pushes
  with a lease on the kept head, which origin does not hold, so the push is
  refused and the step throws.

Each turn costs a conflict round, and nothing in the loop changes the PR. On
#420 it ended when a rescue run made a plain push by hand.

The same wrong lease breaks a fix with no conflict pending: kept commits plus a
main that moved make the push of spec 149 AC-1 fail on every attempt.

### After this spec

Before a conflict is called gone on a head that is ahead of the PR, the driver
pushes that head, plainly, and judges it as the result of the fix run that made
it. Until a judgement binds, the head is judged again at every check, whether
or not the push has already arrived. The driver's other pushes take their lease on the head origin holds, and
`rebase_push` works from the PR's head, as spec 060 AC-8 says.

### Why push the kept commits, and not drop them or run an agent *(agent's call)*

- **Dropping them** (reset to the PR's head, keep a patch) makes a new agent run
  repeat a resolution that is already made. The patch does not hold it either:
  `git format-patch` leaves merge commits out, and spec 334 has every conflict
  fix make a merge commit.
- **Running the fix again**, told to push, pays for a run whose only work is one
  command, and leaves the loop in place if that run does not push either.
- **The driver's push** costs nothing and cannot lose work: the kept head
  descends from the PR's head, so a plain push is a fast-forward. If the push
  itself is what fails, the step now fails with the push's own error, where
  today nothing says so.

### Why the pushed head is judged as a fix result *(agent's call)*

A fix result's head passes the checks of `codeEvent`: the PR binding, the ADR
number and the scope gate. `conflict_gone` has none of them. A driver that
pushed the commits and then raised `conflict_gone` would carry commits no gate
has seen to verify. Judging them as the fix result they were meant to be gives
the chain the state it would have had if the run's push had arrived.

The push comes before the judgement, so the judgement can fail with the commits
already on origin: GitHub may still report the old head, for one. The worktree
is then level with `origin/B`, but the claim still records the old head. So the
driver decides what is unjudged from the head the claim records
(`state.pr.head_sha`), not only from origin *(agent's call)*.

## 2. Out of scope

- Why the fix runs' pushes on #420 did not arrive. It is not established, and
  this spec does not depend on it.
- Held work on the PR's branch (spec 011), a resumed session and a conversation
  turn. None of them reaches the conflict check or the driver's rebase before a
  stage, and the resumed stage pushes its own work.
- A worktree that has diverged from `origin/B`: the remote wins, as today (R1,
  spec 005 AC-3).
- Verify and review on a worktree ahead of the PR's head. Spec 352 AC-5 binds
  them to the PR's head, and its build (issue #842) carries that out.
- A fix run with kept commits whose conflict is still real, or with no conflict
  pending and a rebase that does not move: it starts on the kept head and its
  own plain push carries the commits, as today.
- `syncToRemote`'s behaviour, `rebaseOntoMain`, `prBound`, the conflict rounds
  and `MAX_CONFLICT_ROUNDS`, `CONFLICT_GUIDANCE`, `agents/stages/fix.md`.

## 3. Acceptance criteria

> Amended by [353-spec-change-escalation-keeps-the-pr](../353-spec-change-escalation-keeps-the-pr/spec.md) AC-6, applying once 353 is built: owed work also includes a spec change whose plan has been updated.

> Amended by [521-conflict-gone-runs-the-owed-scope-fix](../521-conflict-gone-runs-the-owed-scope-fix/spec.md) AC-3: owed work also includes a scope fix no judged head has repaired (`scopeFixOwed`).

"Given" states use the fake harness, a mocked GitHub API whose PR head follows
the branch in the bare origin, and the repo-pair setup of the driver tests.
"No held work, resumed session or conversation" holds in AC-1 to AC-6. `R` is
the commit of `origin/B` after the preparation's fetch, `P` the head the claim
records (`state.pr.head_sha`) and `K` the worktree's head. `K` is *unjudged*
when it is a strict descendant of `R` or of `P`. In AC-1 to AC-4, `P` is `R`
and `K` is a strict descendant of it, unless a criterion says otherwise. *Owed work* is what makes `conflictGone` run a
fix: `recordAnswer`, a non-empty `recordIds`, `answer` or `decideInput`.

- AC-1. **A resolution that was never pushed is pushed, and no agent runs.**
  Given a claim in stage `fix` with `conflictPending`, a PR bound on `B` at `R`,
  no owed work, and a kept head `K` on which the conflict check finds no
  conflict with `origin/main`, when the step runs, then the driver resets any
  rebase the check made, so that the worktree is at `K`, runs `git push origin
  HEAD:refs/heads/B` with no force and no lease option, and logs `{ kind:
  "kept-commits-pushed", issue, stage: "fix", branch: B, from: R, to: K }`. No
  agent runs, no `conflict-gone` is logged, and the event is the `stage_ok` of a
  fix whose result is `{ head_sha: K, addressed: [] }` (AC-2). After the
  transition the stage is `verify`, `state.pr.head_sha` is `K`,
  `conflictPending` is false, `conflictRounds` is one higher and `fixes` is
  unchanged. The bare origin's `B` is `K`.

- AC-2. **The pushed head passes the checks of a fix result.** Given AC-1's
  push, then the result is judged by the same code as a fix run's
  (`codeEvent`), with `P` as the run's start. Given the kept commits change a
  file outside the plan's scope, then the transition is the existing one for a
  fix that violates the scope: the stage is `fix`, `scopeViolations` is 1 and
  the fix input names the file. Given the result does not bind (the PR is
  closed, or GitHub does not yet report `K`), then it is the existing
  `result: pr mismatch` and a conflict round, `state.pr.head_sha` stays `P`,
  and AC-9 applies at the next check. Given the judgement fails for any other
  reason (an ADR number the branch adds is held elsewhere), then the step does
  not return that failure: the fix run starts on `K`, with the reason put
  before its fix input, and its result passes `codeEvent` like any other. Only
  a run can repair such a head, so judging it again without one would spend
  every conflict round.
- AC-3. **Owed work still runs.** Given AC-1's claim with owed work, then the
  driver pushes and logs as in AC-1, sets the claim's `state.pr.head_sha` to
  `K`, logs `conflict-gone` with head `K` and raises `conflict_gone`, so the
  owed fix runs next as spec 024 AC-4 says and its result passes `codeEvent`.

- AC-4. **A refused push is the step's error.** Given AC-1's or AC-3's claim and
  a remote that refuses the push (a `pre-receive` hook in the bare origin that
  exits 1), then the step throws the push's error, which is classified as any
  driver error (spec 149 AC-4). No agent runs, no `conflict-gone` and no
  `kept-commits-pushed` is logged, the worktree is at `K`, and the claim on disk
  keeps `conflictPending` and `state.pr.head_sha` `R`.

- AC-5. **Nothing else about the check changes.** Given `conflictPending` and a
  kept head `K` that still conflicts with `origin/main`, then the driver pushes
  nothing and the fix run starts on `K`. Given `conflictPending`, no conflict
  any more, and a `K` that is not unjudged (for one, a worktree level
  with `origin/B` at `P`, or a `B` with no counterpart on origin and a `K` that
  does not descend from `P`), then the driver pushes nothing, and spec 024 AC-4
  applies: the rebase is reset, `conflict-gone` is logged and `conflict_gone` is
  raised.

- AC-6. **The lease is on the head origin holds.** Given a claim in stage `fix`
  with no conflict pending, a kept head `K` ahead of `R`, and a moved
  `origin/main` onto which the rebase moves `K` to `after`, then the push of
  spec 149 AC-1 carries the lease `B:R`, succeeds, and logs `rebase-pushed` with
  `from: R` and `to: after`; `state.pr.head_sha` is `after`; and the fix run
  starts on `after`. The head the failed check ran on, from which the
  out-of-scope block's base is taken (spec 060 AC-6), is `R`. With no kept
  commits `R` is the head before the rebase, and spec 149 AC-1 to AC-5 hold
  word for word.

- AC-7. **`rebase_push` starts from the PR's head.** Given `rebase_push` is
  applied with a kept head `K` and no held work on `B`, then before the rebase
  the kept commits are saved as a `dropped` patch, the worktree is reset to `R`,
  and a `worktree-synced` record names `dropped: K` and the patch. The rebase,
  its push with a lease on `R`, its conflict and its unchanged head then follow
  spec 060 AC-8 and spec 352 AC-2 for the PR's own head. Two cases are tested:
  main moved with an unrelated file, where the pushed head contains `origin/main`
  and not the kept change, which the patch holds; and a PR whose head `R`
  conflicts with main while `K` merged main and resolved it, where nothing is
  pushed and the conflict comes back as `rebase_conflict`. The commits are not
  pushed here *(agent's call)*: `rebase_push` runs between verify, review and
  merge, where the head under judgement is the PR's, and commits no gate has
  seen do not belong in it. If the conflict is real, the conflict fix makes the
  merge again.

- AC-8. **The loop of #420 ends.** Given a claim in stage `fix` with
  `conflictPending`, `conflictRounds` 0 and a worktree level with `origin/B`
  at `P`,
  and a conflict fix run that merges
  `origin/main`, resolves the conflict, commits, does not push, and returns its
  head, when the chain takes that step and the next one, then exactly one agent
  run has happened, the first step failed with `result: pr mismatch`, the second
  pushed the merge, the stage is `verify`, `conflictRounds` is 2, and the bare
  origin's `B` is the merge commit and contains `origin/main`.

- AC-9. **A head already pushed but not judged is still judged.** Given
  `conflictPending`, no conflict any more, a worktree level with `origin/B` at
  `K`, and `P` a strict ancestor of `K`, then the driver pushes nothing, logs no
  `kept-commits-pushed`, and does what AC-2 says (with no owed work) or AC-3
  says (with owed work, apart from the push). One case is tested end to end: a
  PR read that still reports `R` after the driver's push, with kept commits that
  change a file outside the plan's scope. The first step fails with `result: pr
  mismatch`; the second, with the read caught up, raises the scope violation of
  AC-2; neither runs an agent, and the chain does not reach `verify`.

## 4. Marks on other specs

- **Spec 024 AC-4**: "Otherwise any rebase it made is reset, `conflict-gone` is
  logged, no agent runs, and the event `conflict_gone` is raised." On an
  unjudged head the driver first pushes what origin does not hold, and with no
  owed work judges the head as a fix result instead.
- **Spec 149 AC-1**: the lease "on `<before>`". With kept commits `before` is
  not what origin holds; the lease is on the PR's remote head.

Spec 060 AC-8 takes no mark: AC-7 makes the driver do what it already says
("syncing the worktree to the PR's remote head").

## 5. Interfaces and files

- `tools/scheduler/src/runner/worktree.ts`: a new exported helper, for example
  `keptOn(worktree, remoteBranch): Promise<string | null>`, that returns the
  remote head when `HEAD` is a strict descendant of it, and null when the two
  are level, the remote is ahead, they have diverged, or the branch has no
  remote counterpart (AC-1, AC-5 to AC-7). The ancestor test it uses is
  available to the driver for `P` (AC-9). `syncToRemote` keeps its signature
  and its results; its comment says which caller pushes or drops the commits it
  keeps.
- `tools/scheduler/src/chain/driver.ts`: the conflict check in
  `runAgentStageBody` (AC-1 to AC-5, AC-9), which reads the issue and the spec
  text before it calls `codeEvent` with `P` as `start`. In the AC-1 path the driver
  does not write `K` into `claim.state.pr` itself: the machine compares the
  result's head with it, and an equal head is an unresolved conflict. The rebase
  before a fix, its `checkedHead`, and `pushRebased`, which takes the lease head
  from its caller (AC-6). `rebasePush` and its comment (AC-7).
- `tools/scheduler/src/chain/machine.ts`: the owed-work condition of
  `conflictGone` becomes an exported function that the driver calls too, so the
  two cannot differ (AC-3). No transition changes.
- `tools/scheduler/test/driver-kept-commits.test.ts`: new, for AC-1 to AC-9.
- `tools/scheduler/test/worktree.test.ts`: the new helper's cases.
- `tools/scheduler/test/helpers/driver-harness.ts`: only if the new tests need a
  shared setup.

The open build of spec 352 (issue #842, PR #1437) changes `rebasePush` as well,
and as it stands resets a worktree that is ahead to the PR's head there. If it
has merged when this spec is built, AC-7 keeps that code and adds its tests.

No existing test has to change. The searches covered the tests that name specs
024, 060 and 149, those that import the two source files, and the literals
`conflict-gone`, `rebase-pushed`, `worktree-synced` and `rebase_push`. The spec
024 AC-4 tests in the driver suite have no PR branch on origin, the spec 201
test of a conflict that is gone has a level one, the spec 149 tests have no kept
commits, and the `rebase_push` tests start on the PR's head.

**Sensitive paths.** Everything under tools/scheduler/ is sensitive, so the
implementation PR gets the security review. The change adds one push, a plain
one to the chain's own PR branch, of commits the chain itself made there. It
removes no gate: AC-2 and AC-9 put those commits through the fix result's checks
before the chain reaches verify, and
verify, review and the security review judge the pushed head as any other.

## 6. Verification

- The new and the existing driver, worktree and chain tests run in `pnpm test`,
  which CI's required `test` check carries. They hold every criterion.
- The implement stage runs the new test file once against the unchanged source
  and reports the output: AC-1's, AC-6's and AC-8's main cases fail there (the
  branch on origin stays at `R` in the first and the last, and the lease is
  refused in AC-6's).
- The review checks by reading that the AC-1 push carries no force or lease
  option, that the pushed head goes through `codeEvent`, and that the diff
  changes no file outside section 5.

## 7. Open decisions

None.
