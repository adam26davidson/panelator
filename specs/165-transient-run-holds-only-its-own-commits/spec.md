# 165. A transient implement run holds work only when it moved `HEAD` itself, so a conversation turn that lost the API keeps the question's hold

Status: written 2026-12-07 from the delivery-system design for issue #352;
specs derived from that design need no maintainer approval (design section 11).
Amends [092-chain-stage-waits-out-network-outage](../092-chain-stage-waits-out-network-outage/spec.md)
AC-3 (an implement run that lost the API keeps its commits). Spec 092 is
built (issue #189 closed), so the mark is a plain one, and this spec's own
build changes the code (section 5).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain keeps an agent's work across a question and a failed
attempt) and section 10 ("Small work skips layers": a bug spec hangs
directly off a top design);
[092-chain-stage-waits-out-network-outage](../092-chain-stage-waits-out-network-outage/spec.md)
AC-1 to AC-3 (a transient run rejects the step; a conversation turn's
worktree check comes first; a transient implement run that left commits
keeps them);
[011-asking-stage-keeps-its-work](../011-asking-stage-keeps-its-work/spec.md)
AC-1 and AC-4 (a question's hold, and the "from before your question"
sentence of the resumed stage's `held_work` input);
[053-incomplete-implement-run-keeps-its-work](../053-incomplete-implement-run-keeps-its-work/spec.md)
AC-2 and AC-4 (a carried entry, and the "earlier attempt, which stopped
before it finished" sentence), which this spec leaves as they are.

## 1. Goal

A transient implement run (spec 092 AC-1: its harness lost the model API)
with no PR bound records a hold only for work it made itself. A conversation
turn that lost the API, which the worktree check has already proved changed
nothing, leaves the question's hold as it was, so the retried turn is told
its work is from before the question, not that it is finishing a stopped
attempt.

### What is wrong today (spec agent's reading of the code, 2026-12-07)

`rejectTransient` in `tools/scheduler/src/chain/driver.ts` holds work when

```ts
stage === "implement" && state.pr === null && (await commitsPatch(claim.worktree, "origin/main")).trim()
```

that is, whenever any commits off `origin/main` are in the worktree, whoever
made them. A conversation turn calls `rejectTransient` only after its
worktree check has found `HEAD`, the uncommitted patch and the index as they
were at `start`, so on an implement asking stage the commits it finds are
the asking run's, restored by the preparation from the question's hold
(spec 011 AC-1, AC-2). The turn then:

- saves another `held` patch of those commits and logs `held-work` with
  `carried: <reason>`;
- replaces the question's `issue-<n>` entry of `heldWork` (no `carried`)
  with `{ branch, head, carried: <reason> }`, written with the claim.

On the retried turn, `heldWorkText` finds `HEAD` at the held head and,
because `carried` is set, gives spec 053 AC-4's sentence ("This is the work
of your earlier attempt at this stage, which stopped before it finished")
instead of spec 011 AC-4's ("This is your own work from before your question
was asked"). The wrong entry lasts only for the conversation: when it
settles or its single retry fails, `machine.ts` replaces the state with the
pre-conversation `conversation.next`. The harm is a wrong instruction to the
retried turn and a needless patch and log line.

Spec 092 AC-3 is written for "a transient implement run with no PR bound
that left commits"; the code reads "left" as "commits exist". The same
reading reaches a resumed implement run after an answer (not a
conversation turn) that lost the API before committing anything: its
question's hold is replaced by a carried entry, although the retry resumes
the same session with the same answer (spec 092 AC-1 keeps
`resumeSession`), so the question's sentence is still the true one.

### The fix

*(agent's call)* The hold is keyed on the run having moved `HEAD`:
`rejectTransient` holds only when, in addition to today's conditions, the
worktree's `HEAD` differs from `start`, the head recorded before the run
(after the driver's own rebase, which an implement run with no PR bound
never has, so `undoRebase` leaves `HEAD` alone there). A run that did not
move `HEAD` changed no commits; whatever commits are in the worktree were
there when it started, the claim's `heldWork` already says how they got
there (a question's hold, an earlier attempt's carried entry, or none for a
fresh branch on `origin/main`), and the retry's preparation finds them the
same way again. Two alternatives were weighed:

- skipping the hold for a conversation turn only, as the issue also
  proposes: it fixes the reported case but leaves the resumed run of the
  same reading, and adds a second condition where one rule covers both;
- comparing `HEAD` with the held head of `heldWork`: that misses a run that
  started at a fresh `origin/main` and committed (no entry, yet its commits
  are new), which the `start` comparison catches.

The change narrows one condition in one function and is cheap to reverse; no
ADR (design section 3, item 2).

## 2. Out of scope

- A genuinely failed implement run (spec 053 AC-1, `stage_failed` with
  `head`): its hold condition and spec 053 AC-2's replacement of a
  question's hold are unchanged.
- `heldWorkText`, `buildInput`, `holdWork` and `machine.ts`: unchanged; with
  the entry left as it was they already give the right sentence.
- A transient run on another stage, or with a PR bound: nothing is held
  today and nothing is held after this change (spec 092 section 2).
- The order of the checks (spec 092 AC-2), the rejection's log line, error
  and `resumeSession` (spec 092 AC-1): unchanged.
- Held patches or `heldWork` entries written by earlier transient turns:
  they did not outlive their conversations and are not rewritten.

## 3. Acceptance criteria

"Given" states use the fake harness, the mocked GitHub API and the repo-pair
setup of the driver tests, as spec 092 does. A *transient run* is as spec
092 defines it; `start` is the worktree head `runAgentStageOnce` records
before the run.

- AC-1. **Only a run that moved `HEAD` holds.** Given a transient implement
  run with no PR bound, when the driver rejects it (spec 092 AC-1), then it
  holds work as spec 092 AC-3 says (the `held` patch, the `held-work` line
  with `carried` the run's reason, and the `issue-<n>` entry of `heldWork`
  set to `{ branch: "issue-<n>", head, carried: <reason> }`) only when the
  worktree's `HEAD` after `undoRebase` differs from `start` and commits off
  `origin/main` remain. Given `HEAD` equals `start`, then no patch is saved,
  no `held-work` line is logged, and `heldWork` is unchanged, whatever
  commits off `origin/main` the worktree holds; the `stage-transient` line,
  the claim write and the rejection are as spec 092 AC-1 says.
- AC-2. **A conversation turn keeps the question's hold.** Given an implement
  stage that asked a question with no PR bound, so `heldWork` holds the
  question's `issue-<n>` entry with no `carried` (spec 011 AC-1) and the
  worktree holds its commits, and a conversation turn that changed nothing
  and is a transient run, when the step runs, then the step rejects as spec
  092 AC-1 and AC-2 say (`stage-transient`, `retried` unchanged), no
  `held-work` line is logged and no `held` patch is saved, and the claim's
  `heldWork` equals what it was before the turn. When the turn is retried
  after `retry_at`, then its `held_work` input ends with spec 011 AC-4's
  sentence, "This is your own work from before your question was asked; you
  continue from it, you do not start again.", and does not contain "earlier
  attempt".
- AC-3. **A resumed run that committed nothing keeps the question's hold.**
  Given the same question's hold and a resumed implement run (the asking
  session resumed with the answer, not a conversation turn) that made no
  commit and is a transient run, then `heldWork` is unchanged, no
  `held-work` line is logged, `resumeSession` is kept (spec 092 AC-1), and
  the retry's `held_work` input carries spec 011 AC-4's sentence.
- AC-4. **A run that committed still holds.** Given a transient implement
  run with no PR bound that made a commit on `issue-<n>` (from a fresh
  branch on `origin/main`, or on top of a question's or a carried hold),
  then spec 092 AC-3 applies as today: the `held` patch, `held-work` with
  `carried`, and the `issue-<n>` entry replaced by the carried one at the
  new head. Given a transient retry of that carried hold that made no
  commit, then the carried entry stays as it was (the first run's head and
  reason) and no second patch is saved. The existing spec 092 tests and the
  AC-6 end-to-end chains pass unchanged.

## 4. Amendments to earlier specs

- Spec 092 AC-3 is marked `Amended by
  [165-transient-run-holds-only-its-own-commits](../165-transient-run-holds-only-its-own-commits/spec.md)
  AC-1`: the run holds only when it moved `HEAD` from where it started; a
  run that made no commit, a conversation turn included, leaves `heldWork`
  as it was.

Spec 011 AC-4 and spec 053 AC-2 to AC-4 are not amended: they are what the
unchanged entry now gives the retried run.

## 5. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`: in `rejectTransient`, the hold
  condition gains `(await worktreeHead(claim.worktree)) !== start` (AC-1),
  checked after `undoRebase`; its doc comment cites this spec.
- `tools/scheduler/test/driver-2.test.ts`, in the spec 092 `describe`:
  - a conversation turn on an implement asking stage whose question held
    commits, transient and changing nothing: no `held-work`, no new file in
    the patches directory, `heldWork` deep-equal to before, `retried` falsy;
    the next turn's input `held_work` carries spec 011 AC-4's sentence
    (AC-2);
  - a resumed implement run with a question's hold that commits nothing and
    is transient: `heldWork` unchanged, no `held-work` (AC-3);
  - a transient retry of a carried hold that commits nothing: the entry
    unchanged, no second `held` patch (AC-4);
  - the existing test of an implement run that commits and then loses the
    API stays as it is (AC-4).
- `specs/092-chain-stage-waits-out-network-outage/spec.md`: the AC-3 mark of
  section 4.
- `docs/delivery-system-design.md`: this spec under `## Children`.

`tools/scheduler/` is a sensitive path; the security review applies to the
implementation PR (spec 006 AC-9). Nothing here changes the sensitive-path
list, the security criteria, or what routes a sensitive diff to the security
review. No parameter, stage prompt, stage definition or schema changes.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass, and `pnpm -F @panelator/scheduler typecheck` is clean, with the
  tests of section 5 added.
- The AC-2 test fails on `main` before the change (the turn logs `held-work`
  and the entry gains `carried`) and passes after it.
- Live check after deploy: in `log/service.jsonl`, a `stage-transient` line
  for a conversation turn on implement is not preceded by a `held-work` line
  for the same issue in the same step.

## 7. Open decisions

None.
