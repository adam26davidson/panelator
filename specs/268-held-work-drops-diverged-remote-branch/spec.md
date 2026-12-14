# 268. A kept hold drops the branch on origin that its head cannot push to

Status: written 2026-12-14 for issue #530. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Amends [113-retried-chain-starts-from-closed-pr](../113-retried-chain-starts-from-closed-pr/spec.md)
AC-3 and [011-asking-stage-keeps-its-work](../011-asking-stage-keeps-its-work/spec.md)
AC-2, each marked in this spec's PR (spec 039). Both are built (issues #256
and #13 are closed), so the marks are plain and this spec's build carries
out the amendments. Not a correction of a landed spec (spec 200): no
criterion of spec 011, 113 or 006 asks the preparation to clear a branch on
origin while it keeps a hold, and spec 011 AC-2 asks it to leave that branch
untouched, so the fix adds behaviour.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (a failed attempt is retried and then rescued, and "C's re-triage
is the recovery path" after an abandonment: a retry that cannot push never
recovers) and section 10 ("Small work skips layers": a bug spec hangs
directly off a top design);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-21 (with no PR
bound, a branch a failed attempt left on origin is saved as a patch, its PRs
are closed and it is deleted: the step this spec applies beside a kept
hold); [011-asking-stage-keeps-its-work](../011-asking-stage-keeps-its-work/spec.md)
AC-2 and AC-5 (how a hold is kept, advanced or restored);
[113-retried-chain-starts-from-closed-pr](../113-retried-chain-starts-from-closed-pr/spec.md)
AC-3 and AC-5 (a closed-PR hold is restored, survives the stage's failure,
and is pushed by the stage);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
(the marks).

## 1. Goal

When the preparation of a stage keeps a hold on the chain's branch and that
branch on origin holds a head the kept head does not build on, the branch
on origin is cleared before the stage runs, as a failed attempt's branch is
cleared today. The stage is then told the truth about origin, and its
ordinary `git push` succeeds.

### What is wrong today (spec agent's reading of `main`, 2026-12-14)

A closed-PR hold (spec 113) survives the first stage's failure (spec 113
AC-5). Spec 113 AC-3 says the restored branch "builds on an older
`origin/main`; the driver does not rebase it, the stage pushes it", so a
stage that rebases the restored work onto `main` before it pushes is doing
what the spec expects. If that attempt pushes the rebased head (and perhaps
opens a PR) and then fails, the next preparation runs `syncWorktree` in
`tools/scheduler/src/chain/driver.ts`:

- `keepHeldWork` finds the local tip does not descend from the held head,
  saves the tip's own commits as a `held-diverged` patch, checks the branch
  out at the held head and returns `true` (`held-work-restored`,
  `held-work-kept`). It never looks at origin's branch.
- `syncWorktree` returns as soon as `keepHeldWork` returns `true`, before
  `dropStaleRemoteBranch`, the step whose own comment says it exists for "an
  implement or spec run that pushed but failed before reporting its PR".

So the local branch is at the closed PR's head and origin's branch is at the
rebased head, perhaps with an open PR. `heldWorkText` tells the next attempt
that the branch is at the held head and "it is on origin", and lists the
open PR; the attempt's ordinary push is rejected as non-fast-forward. After
the bounds run out, `abandon()` closes only the bound PR (there is none),
so the branch and its PR stay on origin and the `closedWork` entry stays in
the ledger: the next retry restores the same hold and meets the same
branch.

An attempt that only adds commits is fine: `keepHeldWork` advances the hold
to the tip (`held-work-advanced`), which builds on what was pushed. The same
state can arise for a question hold (spec 011) kept through a quota
postponement, when the resumed stage rewrote and pushed its branch before
the postponement: the hold is kept at the asked head and origin's branch is
the rewritten one.

### The fix

After the preparation has kept a hold on the chain's branch, it looks up
that branch on origin. When the branch is there at a head the kept head
does not build on (neither that head nor an ancestor of it), the driver
applies the failed-attempt step of spec 006 AC-21 to it, as
`dropStaleRemoteBranch` does: save its commits as a patch, close its open
PRs with a comment, delete it. The kept hold, the worktree and the local
branch are not touched. A branch the kept head builds on is left alone,
because the stage's push fast-forwards it.

*(agent's call)* The kept head stays the closed PR's head (or the asked
head), not the rebased head the failed attempt pushed. Spec 113 AC-5 already
says the closed PR's work, not the failed attempt's, is the input of the next
attempt, and spec 011 AC-5 already puts a diverged local branch back at the
held head. Adopting the pushed head would mean judging whether a rewritten
history still carries the held work, which a failed attempt gives no reason
to trust. Nothing is lost: the rebased commits are saved twice, as the
`held-diverged` patch of the local tip and as the `stale-branch` patch of
origin's head. A branch on origin that is ahead of the kept head (it builds
on it, which needs a worktree that lost commits it had pushed) is not an
ancestor of the kept head either, so it is dropped the same way: one rule,
whose only cost in that rare case is a saved patch instead of a kept commit.
The change is small and reversible: no ADR (design section 3, item 2).

## 2. Out of scope

- The bound-PR path of `syncWorktree` (`syncToRemote` and
  `settleHeldOnPr`): with a PR bound, the remote head already wins
  (spec 005 AC-3, spec 011 AC-2).
- The preparation of a resumed step (`prepareResumedTree`, spec 205): it
  leaves the tree as it is, and it is not where a failed attempt is
  retried.
- A hold on a branch other than the chain's (an `issue-<n>` hold while the
  spec track records an answer, spec 011 AC-6): the preparation does not
  push or keep it there, so its branch on origin is not looked at.
- The abandonment: it still closes only the bound PR, and `closedWork`
  still records only what `abandon()` closes. A branch it leaves on origin
  is dropped by the retried chain's first preparation (AC-1).
- The driver rebasing held work, or adopting a pushed head as the hold.
- The stage prompts: the stage pushes as today; its push now succeeds.
- The question check's input and the hold's lifetime (spec 113 AC-5, spec
  040): unchanged.

## 3. Acceptance criteria

"Given" states use the repo-pair setup of the driver tests (a worktree, a
bare origin, the mocked GitHub API) and the recorded worlds of
`tools/scheduler/test/helpers/e2e-routes.ts`. The *kept head* is the head of
the hold on the chain's branch when `keepHeldWork` returns `true` (after any
`held-work-advanced` or `held-work-restored`).

- AC-1. **A branch on origin the kept head does not build on is dropped.**
  Given no PR bound, a hold on the chain's branch that the preparation keeps
  at head K (a closed-PR hold of spec 113 or a hold without `pr`), and the
  chain's branch on origin (a live `ls-remote` lookup, after the fetch) at a
  head R that is neither K nor an ancestor of K, when the stage is prepared,
  then before the stage runs the driver:
  - fetches R, saves its commits not on `origin/main` as a `stale-branch`
    patch (spec 005), closes each open PR from the branch with the comment
    `Closed by the scheduler: this PR is from a failed attempt at issue
    #<n>, which continues from its held work at <K>, not from this branch.
    Its commits are saved as a patch.`, deletes the branch on GitHub and
    removes the tracking ref;
  - logs `{ kind: "stale-branch-dropped", issue, branch, prs, patch, held:
    K }`;
  - leaves the worktree on the chain's branch at K, the hold as it was (with
    its `pr` when it has one), and writes no `recovered-commits` patch.

  The open-PR lookup and its failure behave as in `dropStaleRemoteBranch`
  today: a failed lookup is logged as a warning and the branch is still
  deleted. A failed `ls-remote`, fetch or delete fails the preparation step,
  as the same failures of `dropStaleRemoteBranch` do; the next preparation
  keeps the same hold (the local branch is already at K, so no second
  `held-diverged` patch is saved) and tries again. This applies whatever
  left the branch there: a failed attempt of this chain, or of an earlier
  chain abandoned since, whose branch and PR the abandonment did not close.
- AC-2. **A branch the kept head builds on is left alone.** Given the same
  hold kept at K, when the chain's branch is not on origin, or is on origin
  at K or at an ancestor of K (a stage that pushed and then committed more,
  `held-work-advanced`; or a hold restored from origin, `source: "origin"`),
  then the preparation is exactly as today: no `stale-branch-dropped`, no
  PR closed, the branch on origin untouched, as spec 011 AC-2 says.
- AC-3. **The next attempt is told the truth and can push.** Given AC-1
  dropped the branch, when the stage's input is built, then `held_work`
  says the branch is at K and "it is not on origin", with "Open pull
  requests from it: (none)", and for a closed-PR hold the closing sentence
  of spec 113 AC-4. The stage's ordinary `git push -u origin HEAD` from K is
  accepted by origin.
- AC-4. **Driver tests.** On the repo-pair setup, with a closed-PR hold at
  K on `spec-<n>`:
  - the local branch rebased onto a commit added to origin's `main`, pushed
    to the bare origin, and an open PR from `spec-<n>` on the mocked GitHub:
    after the preparation `HEAD` is K on `spec-<n>`; the bare origin has no
    `spec-<n>`; the PR was commented on with AC-1's text and closed; the
    patches directory holds a `held-diverged` and a `stale-branch` patch;
    the log has `held-work-restored`, `held-work-kept` and
    `stale-branch-dropped` with `held: K`; `heldWork` still holds `{ branch:
    "spec-<n>", head: K, pr }`; the built `held_work` says the branch is not
    on origin and lists no open PR;
  - the local branch is at K but the bare origin's `spec-<n>` is at a commit
    that does not build on K (an earlier chain's leftover): the same drop,
    with no `held-diverged` patch;
  - the local branch advanced from K by one commit and pushed: no drop,
    `held-work-advanced`, origin's `spec-<n>` unchanged;
  - origin's `spec-<n>` at K: no drop (the existing held-work tests stand);
  - a hold without `pr` on `issue-<n>` (a question hold kept through a quota
    postponement) whose origin branch was rewritten: the same drop as the
    first bullet, on `issue-<n>`;
  - `ls-remote` fails: the step fails, nothing on origin or on the mocked
    GitHub changes, and the hold is kept.
- AC-5. **End to end.** In `tools/scheduler/test/e2e-3.test.ts`, beside the
  spec 113 AC-7 chain "a retried spec stage that fails twice still starts
  from the closed head", a recorded chain whose retried spec stage, on its
  first attempt, adds a commit to origin's `main` from the test, rebases the
  restored `spec-<n>` onto it, pushes it, opens a PR from it on the mocked
  GitHub, and fails; then:
  - the second attempt's `HEAD` is the closed PR's head, origin has no
    `spec-<n>` when it starts, and the PR the first attempt opened is closed;
  - the second attempt pushes `spec-<n>` with an ordinary push and returns
    `revised` with a PR that merges.
  The test fails on `main` before the change (origin's `spec-<n>` still at
  the rebased head and the PR still open when the second attempt starts).

## 4. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`: `syncWorktree`, after
  `keepHeldWork` returns `true`, checks the chain's branch on origin against
  the kept head and drops it as AC-1 says; `dropStaleRemoteBranch` gains an
  optional kept head that selects AC-1's comment and adds `held` to its log
  record (AC-1, AC-2). No other function changes.
- `tools/scheduler/test/driver-1.test.ts` or
  `tools/scheduler/test/driver-2.test.ts`: the tests of AC-4, next to the
  spec 011 and spec 113 held-work tests.
- `tools/scheduler/test/e2e-3.test.ts`: the chain of AC-5.
- `tools/scheduler/test/helpers/`: what AC-4 and AC-5 need from the repo
  pair, the mocked GitHub and the recorded worlds (an open PR registered on
  a branch, a commit added to origin's `main`).

The spec PR itself adds this file, marks spec 113 AC-3 and spec 011 AC-2,
and lists this spec under `## Children` in the delivery-system design.

The scheduler's code and tests are sensitive paths; they are listed above
for the scope gate, and the security review applies to the implementation
PR. The change deletes, on origin, only the chain's own branch, which the
preparation already deletes whenever it keeps no hold; it saves the
branch's commits first, as that step does. It does not change the
sensitive-path list, the security review criteria or instructions, what
routes a sensitive diff to the security review, that both reviews must
approve, that a sensitive path must be listed in the spec, or any bound.

## 5. Verification

- `pnpm test:affected` (or `pnpm test`, as `AGENTS.md` says) from the
  repository root passes with the tests of section 4 added, and
  `pnpm -F @panelator/scheduler typecheck` is clean.
- The AC-5 chain fails on `main` before the change and passes after it; the
  existing held-work, closed-PR and stale-branch tests pass unchanged.
- `grep -n "held:" tools/scheduler/src/chain/driver.ts` shows the `held`
  field on the `stale-branch-dropped` record.
- Live check after deploy, recorded in the PR if it occurs before review:
  a service log line `stale-branch-dropped` carrying `held` for a branch
  whose `held-work-kept` precedes the same stage's run. If none occurs, the
  AC-5 chain stands in for it, and the PR says so.

## 6. Open decisions

None.
