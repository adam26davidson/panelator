# 171. A PR a mismatched stage result names on another branch is closed

Status: written 2026-12-07 from the delivery-system design for issue #372;
specs derived from that design need no maintainer approval (design section 11).
Amends [006-no-human-stops](../006-no-human-stops/spec.md) AC-21's titled
paragraph "A branch left by a failed attempt", which carries a mark (section
4); spec 006 is built, so the mark applies now.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain with no human stops: a failed attempt's work is saved as a
patch and its PR closed, and the chain starts again) and section 10 ("Small
work skips layers": a bug spec hangs directly off a top design);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-21 ("A branch left by
a failed attempt": the T2 cleanup this spec extends) and its plan's `prBound`
(`specs/006-no-human-stops/plans/plan.md`, the `result: pr mismatch` reason);
[044-conversation-turn-outside-a-conversation-is-an-invalid-result](../044-conversation-turn-outside-a-conversation-is-an-invalid-result/spec.md)
(which names `result: pr mismatch` as a failed run and leaves it unchanged);
[011-asking-stage-keeps-its-work](../011-asking-stage-keeps-its-work/spec.md)
and [060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md) (a paused and a
blocked chain hold no claim and keep their work and PR).

## 1. Goal

When an implement, spec or design result names an open PR that the App opened
on a branch no chain works on (running, paused or blocked), and the result fails with `result: pr
mismatch`, the scheduler treats that PR as it treats the chain's own stale
branch: it saves the PR's commits as a patch, closes the PR with a comment and
deletes its branch. No PR a failed attempt opened is left open against `main`
with nobody to close it.

### What is wrong today

`prBound` (`tools/scheduler/src/chain/driver.ts`) binds a result's PR only when
its head branch is the chain's branch (`branchOf`: `issue-<n>`, `spec-<n>` or
`design-<n>`). A result naming a PR on any other branch fails the stage with
`result: pr mismatch`, and nothing else happens to that PR. The only cleanup of
a failed attempt's PR, `dropStaleRemoteBranch` (spec 006 AC-21's "A branch
left by a failed attempt", the driver's T2), runs before the next attempt and
looks only at the chain's own branch name. A PR on another name stays open with
no comment, and no later step reaches it. Issue #372 records one: issue #198's
first implement attempt opened PR #361 from `spec-198` and failed with `pr
mismatch`; the second attempt found #361 still open and opened #362 on
`issue-198`. (#361 has since been closed, so no one-time cleanup is owed.)

### The fix

*(agent's call)* After any of the three `pr mismatch` failures of a result
that names a PR (implement, spec, design), the driver runs one cleanup,
`dropStrayPr`, on the PR the result named. It acts only when every one of
these holds, so it cannot touch work that something else owns:

- the PR is open;
- its author is the App's bot login (`cfg.app.bot_login`): only chain stages
  open PRs as the App, so a PR by anyone else (the maintainer) is never
  touched;
- its head branch is not `main`, and no *owner* names that branch;
- no owner names its number.

An *owner* is a chain state that still has work to come back to: that of every
claim (this one included), of every paused record and of every blocked record
in the state directory. A paused or blocked chain has no claim (the record
replaces it), but its PR and branch are picked up again when it resumes or is
unblocked. An owner names these branches: `branchOf` its state; the branch of
each `heldWork` entry (which may be the issue's other track's branch while an
answer is recorded, spec 011 AC-6); and `issue-<n>` when it has a parked PR
(`parkedPr`, the issue PR set aside while a spec PR records an answer). It
names these PR numbers: `state.pr`, `state.parkedPr` and, for a blocked
record, the record's `pr`.

A PR on the chain's own branch is left to T2, which closes it before the next
attempt as today. A PR on another owner's branch belongs to that
owner's chain. Within these limits the PR is the work of a failed attempt that nothing
else will ever visit, which is the case T2's intent already covers; the
cleanup is the same three steps T2 takes, so it adds no new kind of action.
The failure itself is unchanged: the stage still fails with `result: pr
mismatch`, with the same history line and the same retry. A small change in
one file's failure path, cheap to reverse; no ADR (design section 3, item 2).

## 2. Out of scope

- `prBound` itself and when a result is bound: unchanged. The reason text
  `result: pr mismatch` and its history line: unchanged (spec 044).
- The fix stage: its result names no PR (the fix binds `state.pr`, which is a
  claim's bound PR and so never a stray), so the cleanup does not run there.
- T2 (`dropStaleRemoteBranch`) and the chain's own branch: unchanged.
- A sweep of every open bot-authored PR, outside a failing result: not asked.
  The cleanup reaches only the PR a failing result names.
- Telling the next attempt about the closed PR in its input: not asked; the
  history line is unchanged.
- PR #361 named in the issue: already closed; nothing to do by hand.

## 3. Acceptance criteria

"Given" states use the driver test rig of `tools/scheduler/test/driver-2.test.ts`
(implement) and `driver-1.test.ts` (spec, design), with the fake `gh` whose
`pullRequest(n)` returns the PR the test sets up and records `comment`,
`closePullRequest` and `deleteBranch` calls, and the repo pair those files use
for the stale-branch tests. *The bot* is the config's `app.bot_login`. A
*stray PR* is an open PR authored by the bot whose head branch is none of the
branches an owner names (section 1) and whose number no owner names.

- AC-1. **A stray PR named by a failed implement result is closed.** Given
  an issue-track chain for issue `n` at implement, and origin holding branch
  `spec-n` with one commit not on `origin/main` and an open PR `P` from
  `spec-n` into `main` authored by the bot, and no owner naming `spec-n` or
  `P`, when the implement result names `pr_number: P`, then:
  - the stage fails with `result: pr mismatch`, and the chain's history gets
    the same line it gets today;
  - a patch with kind `stray-pr` holding that commit is saved under the
    patches directory;
  - `P` gets one comment, `Closed by the scheduler: this PR is from branch
    spec-n, not branch issue-n that the stage result for issue #n had to use,
    so the result failed (result: pr mismatch). Its commits are saved as a
    patch.`, and is closed;
  - branch `spec-n` is deleted on GitHub;
  - the log has one `stray-pr-closed` record with `issue`, `pr`, `branch` and
    `patch` (the saved path, or null when the PR held no commit outside
    `origin/main`).
  The same holds for a spec result (chain branch `spec-n`) and a design result
  (chain branch `design-n`) naming a stray PR on another branch, for example
  `issue-n` or `fix-n`.
- AC-2. **The head check does not matter.** Given the setup of AC-1 but the
  result's `head_sha` is not the worktree's head (so `prBound` returns before
  reading the PR), then the cleanup of AC-1 still runs on `P`.
- AC-3. **Owned PRs are left alone.** Given a result that fails with `result:
  pr mismatch` and names an open PR `P`, then no comment, close or branch
  deletion is made for `P` and no `stray-pr-closed` record is written when:
  - `P` is authored by an account other than the bot;
  - `P`'s head branch is this chain's own branch (`branchOf`), for example
    the head SHA differs; T2 closes it before the next attempt, as today;
  - `P`'s head branch is the `branchOf` of another claim in the state
    directory (for example `issue-m` of a claimed issue `m`);
  - `P`'s head branch is the branch of a `heldWork` entry of any claim (for
    example `issue-n` held while the spec track of `n` records an answer);
  - a claim has a parked PR and `P`'s head branch is that claim's
    `issue-<n>`;
  - `P`'s number is the `state.pr` or `state.parkedPr` of any claim;
  - a paused record names `P`'s head branch or number (for example issue `m`
    paused on a question with its PR `P` open on `spec-m`);
  - a blocked record names `P`'s head branch or number (for example issue `m`
    waiting for `main` with its PR `P` open on `issue-m`);
  - `P` is closed or merged.
  For each of the cases with `P` open, the log has one `stray-pr-kept` record
  with `issue`, `pr`, `branch` and `reason`, the first that applies of: `not
  the bot's`, `own branch`, `claimed branch` (a claim's `branchOf`, or its
  `issue-<n>` beside a parked PR), `held branch` (a claim's `heldWork`),
  `bound pr` (a claim's PR numbers), `paused branch`, `paused pr`, `blocked
  branch`, `blocked pr` (any branch, or any PR number, that a record of that
  kind names); for the chain's own branch the record is the only effect.
- AC-4. **A failing cleanup does not change the failure.** Given a stray PR
  named by a failed result, when reading the PR, listing claims, paused or
  blocked records, fetching its
  head, commenting, closing or deleting throws, then the stage still fails with
  exactly `result: pr mismatch`, no step after the one that threw is taken,
  and the log has one `stray-pr-cleanup-failed` record with `issue`, `pr` and
  the error's message. The claim is not released and no chain error is
  counted.
- AC-5. **No cleanup without a named PR.** Given an implement, spec or design
  result that fails with `result: pr mismatch` and names no `pr_number`, or a
  fix result that fails with it, then `pullRequest` is called no more often
  than today and no comment, close or deletion is made.
- AC-6. **The earlier text is marked.** Spec 006 AC-21's paragraph "A branch
  left by a failed attempt" carries the mark of section 4, after its bold
  title, and its earlier text follows unchanged.

## 4. Amendments to earlier specs

- Spec 006 AC-21, the titled paragraph **A branch left by a failed attempt.**,
  is marked, right after its bold title, `Amended by
  [171-mismatched-result-pr-is-closed](../171-mismatched-result-pr-is-closed/spec.md)
  AC-1: an open PR by the App that a result failing with result: pr mismatch
  names, on a branch no claim, paused issue or blocked issue works on or holds, is saved, closed with a
  comment and has its branch deleted in the same way when the stage fails.`
  The mark is in this spec's PR; this spec's build carries out the amended
  text, and spec 006 is built (its issue is closed), so the mark has no
  "applying once" clause.

## 5. Interfaces and files

- `tools/scheduler/src/github/types.ts`, `PullRequestInfo`: a new field
  `author: string`, the PR's `user.login`.
- `tools/scheduler/src/github/client.ts`, `pullRequest`: fills `author` from
  `data.user.login` (empty string when absent).
- `tools/scheduler/src/chain/driver.ts`:
  - a new `dropStrayPr(deps, claim, prNumber)`: reads the PR with
    `deps.gh.pullRequest`; returns when it is not open; logs `stray-pr-kept`
    and returns for each exclusion of AC-3, checked in the order of its reasons.
    The owners are read from `listClaims(deps.paths)`, `listPaused(deps.paths)`
    and `listBlocked(deps.paths)` (this claim's own state is `claim.state`,
    which may be newer than its file). It lists claims, then the paused and
    blocked records, then claims again, and excludes what any of the reads
    names: a chain moves between a claim and a record by writing the new file
    before removing the old, so one that pauses, resumes, blocks or is
    unblocked during the reads is still seen. Otherwise it fetches
    `+refs/pull/<n>/head` into a temporary ref `refs/remotes/origin/stray-pr-<n>`
    in the worktree, saves `commitsPatch(worktree, "origin/main", <ref>)` with
    `savePatch(..., "stray-pr")`, posts the AC-1 comment (fixed text with the
    branch names and issue number only, passed through `neutraliseMarkers`),
    closes the PR, deletes its head branch with `deps.gh.deleteBranch`,
    removes the temporary ref, and logs `stray-pr-closed`. The whole body is
    in one `try`; a throw logs `stray-pr-cleanup-failed` (AC-4). It returns
    nothing.
  - `codeEvent`: when `stage === "implement"`, `result.pr_number` is set and
    the result fails `prBound`, it awaits `dropStrayPr` before returning the
    `stage_failed` event, which is unchanged.
  - `specEvent` and `designEvent`: when `r.pr_number` is set and the PR is not
    bound, the same, before `failed("result: pr mismatch")`.
- `tools/scheduler/test/driver-2.test.ts` (implement) and
  `tools/scheduler/test/driver-1.test.ts` (spec, design): tests for AC-1 to
  AC-5 (among them a paused record and a blocked record owning `P`, with the
  reasons `paused branch` and `blocked pr`, the latter on a branch the record
  does not name), using the repo pair of the stale-branch tests so the PR's head is a
  real ref on the fake origin (`refs/pull/<n>/head` set up beside the branch).
  The fake `gh`'s `pullRequest` returns an `author`; the existing fakes that
  build a `PullRequestInfo` gain the field (the bot login where the test's
  PR is the chain's own), so the existing `pr mismatch` tests pass unchanged.
- `specs/006-no-human-stops/spec.md`: the mark of section 4, in this spec's PR.

No file outside `tools/scheduler/` and `specs/` is changed by the
implementation. `tools/scheduler/` is a sensitive path, so the security review
runs on the implementation PR as spec 006 AC-9 says. No schema, config key,
stage prompt or state file format changes; the log gains the three record
kinds `stray-pr-closed`, `stray-pr-kept` and `stray-pr-cleanup-failed`.

## 6. Verification

- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean,
  with the AC-1 to AC-5 tests added and the existing `pr mismatch`,
  stale-branch and spec 044 tests passing unchanged.
- A grep of `tools/scheduler/src/chain/driver.ts` shows `dropStrayPr` called
  at the implement, spec and design `pr mismatch` sites and nowhere else.
- AC-6: spec 006 AC-21's paragraph "A branch left by a failed attempt" begins,
  after its bold title, with the mark of section 4.

## 7. Open decisions

None.
