# 205. A run resumed after an answer sees the main that moved while it waited

Status: written 2026-12-10 from the delivery-system design for issue #451;
specs derived from that design need no maintainer approval (design section
11). Amends [124-refused-or-postponed-resume-keeps-asking-session](../124-refused-or-postponed-resume-keeps-asking-session/spec.md)
section 3 (its definition of the *resumed preparation*) and
[007-telegram-channel](../007-telegram-channel/spec.md) AC-13 (what the reply
prompt holds), marked as section 4 records; both are built.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 ("What happens while it waits": on a reply the work "resumes where
it stopped"), section 8 ("The reply resumes the agent session that asked,
with its context") and section 10 ("Small work skips layers": a bug spec
hangs directly off a top design);
[007-telegram-channel](../007-telegram-channel/spec.md) AC-13 (the resumed
session runs in the same worktree, with the reply prompt);
[011-asking-stage-keeps-its-work](../011-asking-stage-keeps-its-work/spec.md)
AC-2 and AC-5 (held work is kept where it is; a held head on `origin/main`
holds nothing to keep), which this spec keeps;
[124-refused-or-postponed-resume-keeps-asking-session](../124-refused-or-postponed-resume-keeps-asking-session/spec.md)
section 3 (the resumed preparation: no quota-book launch decision, no
`syncWorktree`, no rebase) and AC-1, AC-2 (a refused or postponed resumed
run is resumed again in a later step).

## 1. Goal

A stage resumed after the maintainer's answer works on a tree that shows
what has merged since it asked, whenever that can be done without touching
work of its own; when it cannot, the stage is told that `origin/main` has
moved, where its tree stands, and which paths differ.

### What happens today (spec agent's reading of the issue and the code, 2026-12-10)

`runAgentStageOnce` (`tools/scheduler/src/chain/driver.ts`) prepares the
worktree with `syncWorktree` only for a run with neither
`state.conversation` nor `state.resumeSession`, and rebases onto
`origin/main` under the same condition (spec 124 section 3 calls this the
*resumed preparation*). A resumed run, and a conversation turn, therefore
runs in the worktree exactly as the question check's preparation left it,
which may be days old by the time the answer comes. Nothing fetches either:
`origin/main` in the worktree is whatever the last fetch of the shared
repository left.

Observed on issue #130 (run `130-plan-1-20261121T165901`): plan asked about
prerequisites not yet on main. The maintainer merged them and answered
"done". The resumed plan session ran on branch `issue-130` at `5f4155b`
while `origin/main` was at `8cebdd3`; `tools/scheduler/src/aws/` and
`tools/scheduler/src/notify/telegram.ts` were absent from its tree. Plan has
only Read, Glob and Grep, so a plan run that read its tree would report the
prerequisites missing again; this one got round it with `git show
origin/main:<path>`, which a plan stage is not meant to be able to do.

Plan commits nothing, so its branch holds no work of its own: its held head
(spec 011 AC-1) is the `origin/main` of the question check's preparation,
and spec 011 AC-5 already says such a hold has "nothing to keep". Moving
that branch forward to the new `origin/main` loses nothing. A branch that
does carry the stage's own commits (a spec or implement stage that committed
before asking, a fix with a PR bound) is a different matter: spec 011 AC-2
keeps it where it is because rewritten commits would be unpushed and
diverged from origin, and a rebase that stops on a conflict would leave a
half-done tree under a session that knows nothing of it.

### The decision

*(agent's call)* The issue names three options. This spec takes the first
and the third together and rejects the second:

- **Fast-forward when the branch holds no commits of its own** (AC-1). It is
  what a fresh run's preparation would have done for that branch (reset to
  `origin/main`, spec 006 AC-21), it cannot conflict, it discards nothing,
  and it covers the observed case and every read-only stage that asks
  (plan, and any conversation turn of a stage that committed nothing).
- **Tell the stage in every other case** (AC-2), and also after a
  fast-forward (AC-3), since the session remembers files it read from the
  older tree. The note names the commits and the paths that differ, so a
  stage with a shell can look, and a read-only stage knows which of its
  reads describe its own tree rather than `origin/main`.
- **Not rebasing held work before a resume.** It would rewrite the stage's
  commits under a session that knows their old ids, leave them unpushed and
  diverged from the pushed branch (the reason spec 011 AC-2 does not rebase
  held work on a PR's branch), and a conflict would stop the resume with
  nobody to resolve it. The stage that pushes, or the next stage's own
  preparation, rebases as today.

## 2. Out of scope

- The preparation of a fresh run (`syncWorktree` and the rebase before plan,
  implement, review, fix and verify): unchanged. A conversation turn that
  settles hands over to a fresh run, which is prepared as today.
- Rebasing or resetting a branch that holds commits of its own, a PR's
  branch, or a tree with uncommitted changes, before a resumed run.
- Giving a read-only stage a way to read `origin/main`'s files (a tool, a
  copy of the files, or the files' contents in its input).
- The chain machine, `heldWork` and its entries, the paused record, the
  question check and the quota book: unchanged. A fast-forward changes no
  hold; a hold whose head is now on `origin/main` is handled by the next
  fresh preparation as spec 011 AC-5 already says.
- Telegram off: the reply then starts a fresh run, which `syncWorktree`
  already brings up to `origin/main`.

## 3. Acceptance criteria

"Given" states use the fake harness, the mocked GitHub API and the repo-pair
setup of the driver tests (a bare origin and the scheduler's clone), as
specs 011 and 124 do. Definitions:

- A *resumed step* is a step of `runAgentStageOnce` for a claim whose
  `state.conversation` or `state.resumeSession` is set: the steps that today
  skip `syncWorktree` and the rebase.
- The *chain's branch* is `branchOf(state)`.
- `B`, the commit the asking session last saw, is the head of the claim's
  hold on the chain's branch (spec 011, spec 040) when there is one and that
  commit exists in the repository; otherwise it is the worktree's `HEAD`
  before the step's preparation. `H` is the worktree's `HEAD` after the
  preparation of AC-1. `M` is `origin/main` after that preparation's fetch.
- A *path list* from commit `X` to commit `Y` is `git diff --name-only X Y`,
  one backticked path per line, at most 50 of them in the order git gives,
  followed by `and <k> more` when `k` paths were left out.

- AC-1. **A resumed step fetches, then fast-forwards a branch with no commits
  of its own.** Given a resumed step, when the driver prepares the worktree
  (where a fresh run calls `syncWorktree`: after the host-space check, before
  `start` is read), then it first calls `deps.fetchOrigin()`. Then, given all
  of these hold: no PR is bound (`state.pr` is null); the worktree is on the
  chain's branch; the tree has no uncommitted, staged or untracked changes
  (`git status --porcelain` prints nothing); and `HEAD`
  is an ancestor of `M` and not `M` itself, then the driver moves the
  chain's branch, the index and the tree to `M` (a fast-forward: nothing is
  discarded, so no patch is saved), and logs
  `{ kind: "resume-tree-advanced", issue, stage, branch, from, to }` with
  `from` the head before and `to` `M`. Given any of them fails, the
  worktree, its branch and the branch on origin are left exactly as they
  were: no patch, no reset, no rebase, no checkout. Given `HEAD` is already
  `M`, or `M` is an ancestor of `HEAD`, nothing is logged. `state.heldWork`
  is unchanged in every case. A fetch that fails fails the step as the
  fresh preparation's failed fetch does; the claim keeps
  `state.resumeSession` and `state.conversation` (no run was taken, spec 124
  AC-4). Since the fast-forward happens before `start` is read, a
  conversation turn's read-only check (worktree, tree and index against
  `start`) is unchanged and a turn that changed nothing still passes it.
- AC-2. **A tree left behind `origin/main` is named in the run's input.**
  Given a resumed step after AC-1's preparation in which `M` is not an
  ancestor of `H`, then the stage input carries `resume_tree`, a text that
  says, in this order: that `origin/main` moved since the stage asked and is
  now at `M` (short id) with `<n>` commits the worktree does not have (`n`
  being `git rev-list --count H..M`); that the worktree is on `<branch>` at
  `H` (short id) and the scheduler left it as it is, for the first reason
  that applies of: "a pull request is bound to this branch" (a PR is bound),
  "the worktree is on another branch than the chain's" (not on the chain's
  branch), "the tree has uncommitted changes" (a dirty tree, index or untracked file), "the
  branch holds commits of its own" (otherwise); the path list from
  `git merge-base H M` to `M`, introduced as the paths that differ between
  the tree's base and `origin/main`; and that a file read in the worktree
  shows the tree's version, so a path missing from the tree or older there
  may exist or be newer on `origin/main`, and a result that depends on
  `origin/main`'s version says so instead of reporting the file missing.
  The driver logs `{ kind: "resume-tree-behind", issue, stage, branch, head,
  main, behind, reason }` with `head` `H`, `main` `M`, `behind` `n` and
  `reason` one of `pr`, `branch`, `uncommitted`, `commits` for the four
  reasons above.
- AC-3. **A tree moved forward since the session saw it is named too.** Given
  a resumed step in which `H` is `M`, `B` is not `H`, and `B` is an ancestor
  of `H` (the tree was fast-forwarded in this step, or in an earlier resumed
  step whose run was refused or postponed, spec 124 AC-1 and AC-2, so the
  session never read the note), then the stage input carries `resume_tree`, a
  text that says: that `origin/main` moved since the stage asked and the
  scheduler fast-forwarded the worktree's branch `<branch>` from `B` to `M`
  (short ids) with `<n>` commits (`git rev-list --count B..M`); the path
  list from `B` to `M`, introduced as the paths that changed; and that a
  file the stage read before asking may have changed, so it reads such a
  file again before relying on it. Given neither AC-2 nor AC-3 applies
  (`origin/main` did not move past `B`), then `resume_tree` is absent. A
  fresh step never carries `resume_tree`.
- AC-4. Amended by [300-read-only-stages-have-no-shell](../300-read-only-stages-have-no-shell/spec.md) AC-7: a review's reply prompt also carries one line naming the file that holds the pull request's diff, with or without `resume_tree`. **The note reaches the run's prompt.** Given a stage input with
  `resume_tree`, then the runner's prompt carries it as its own paragraph:
  in the reply prompt (`renderReplyPrompt`, spec 007 AC-13) after the answer
  and before the line `Continue <stage> in <mode> mode.`, for a resumed run
  and for a conversation turn alike; and in a fresh run of a resumed step
  (a quota fallback run, spec 124 AC-3, or a run whose harness changed)
  after `FRESH_WITH_ANSWER_NOTE`. Given no `resume_tree`, then both prompts
  are byte for byte what they are today. `input.json` of the run records the
  field, and `schemas/scheduler/stage-input.json` accepts it as an optional
  string; the stage templates gain no placeholder.
- AC-5. **The observed case.** Given an issue whose plan run asked a
  question with no commits of its own (its hold's head is the `origin/main`
  of the question check's preparation), a commit then merged to
  `origin/main` that adds `tools/scheduler/src/aws/a.ts`, and the
  maintainer's answer resuming plan with the asking session, when the
  resumed step runs, then the run is a resumed run (the adapter is given
  `resume` with the session id), its worktree holds
  `tools/scheduler/src/aws/a.ts` when the fake harness runs, the log carries
  `resume-tree-advanced` from the hold's head to the new `origin/main`, the
  reply prompt carries the AC-3 note naming
  `tools/scheduler/src/aws/a.ts`, and `state.heldWork` is as before the
  step. The same holds when the step is a conversation turn of that plan
  (`state.conversation` set), whose read-only check passes.

## 4. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`: in `runAgentStageOnce`, a resumed
  step calls a new `prepareResumedTree(deps, claim, stage)` where a fresh
  step calls `syncWorktree`; it does AC-1's fetch and fast-forward and
  returns the `resume_tree` text of AC-2 or AC-3, or `undefined`. The text
  is set on the input `buildInput` returns, for every run of the step. Log
  kinds `resume-tree-advanced` and `resume-tree-behind` are new.
  `syncWorktree`, `keepHeldWork`, `settleHeldOnPr` and the rebase are
  unchanged.
- `tools/scheduler/src/stages/prompt.ts`: `StageInput` gains
  `resume_tree?: string`; `renderReplyPrompt` takes an optional
  `resume_tree` and puts it where AC-4 says. `renderPrompt`'s placeholder
  table is unchanged.
- `tools/scheduler/src/runner/run.ts`: passes `input.resume_tree` to
  `renderReplyPrompt`, and appends it after `FRESH_WITH_ANSWER_NOTE` for a
  fresh run with an answer (AC-4).
- `schemas/scheduler/stage-input.json`: an optional string property
  `resume_tree`.
- Tests: a new `tools/scheduler/test/driver-resume-tree.test.ts` for AC-1 to
  AC-3 and AC-5, and `tools/scheduler/test/stages.test.ts` for the prompt
  rendering of AC-4, with any helper they need under
  `tools/scheduler/test/`.

No new parameter, stage definition, stage template placeholder, chain state
field or event kind.

## 5. Verification

`pnpm test` from the repo root passes, with these tests, all on the fake
harness and the repo-pair setup:

- AC-1: a resumed step with no PR, a clean tree on the chain's branch at a
  commit `origin/main` has since moved past: the fetch is called, `HEAD` and
  the branch are `M` after the step, `resume-tree-advanced` is logged, no
  patch file is written, and the branch on origin is untouched. Four
  variants each leave `HEAD`, the branch, the tree and the patch directory
  unchanged: a PR bound; the worktree on another branch; an uncommitted
  change (still present after the step); a commit of its own on the branch.
  A fetch that throws fails the step and the claim on disk keeps
  `resumeSession`. A conversation turn that changed nothing after a
  fast-forward returns `stage_ok`, not `conversation: worktree changed`.
- AC-2: for each of the four variants above with `origin/main` moved, the
  run's `input.json` carries `resume_tree` naming `M`, `H`, the reason text
  and the changed paths, and the log carries `resume-tree-behind` with the
  matching `reason`; a list of 60 changed paths shows 50 and `and 10 more`.
- AC-3: the fast-forward case's `resume_tree` names `B`, `M` and the changed
  paths; a second resumed step after a postponed first one (spec 124 AC-2),
  with `origin/main` unmoved since, still carries it; a resumed step in
  which `origin/main` did not move past `B` carries no `resume_tree`, and a
  fresh step never does.
- AC-4: `renderReplyPrompt` with `resume_tree` puts it after the answer and
  before `Continue <stage> in <mode> mode.`, for a conversation turn and a
  resumed run; without it the output equals today's for the existing
  `stages.test.ts` cases; a fresh run with an answer and `resume_tree` has
  it after `FRESH_WITH_ANSWER_NOTE`; the stage-input schema accepts it.
- AC-5: the observed case as stated, end to end through the driver.

## 6. Open decisions

None.
