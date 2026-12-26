# 284. Work the stale-branch cleanup drops, and the answers an earlier chain got, reach the next run

Status: written 2026-12-17 from the delivery-system design for issue #606;
specs derived from that design need no maintainer approval (design section 11).
Amends [113-retried-chain-starts-from-closed-pr](../113-retried-chain-starts-from-closed-pr/spec.md)
AC-1 (the fresh ledger written at abandonment) and AC-4 (what `held_work`
says when nothing is restored, and the `{{held_work}}` line of the stage
files), and
[011-asking-stage-keeps-its-work](../011-asking-stage-keeps-its-work/spec.md)
AC-4 (when `held_work` is absent). Each is marked in this spec's PR as
section 4 records (spec 039). Both specs are built.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (abandonment keeps "the full record" and "C's re-triage is the
recovery path") and section 10 ("Small work skips layers": a bug spec hangs
directly off a top design);
[005-keep-unpushed-commits](../005-keep-unpushed-commits/spec.md) (the
`stale-branch` patch is saved so the work is not lost; this spec hands it on);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-7 (the ledger and what
a re-claim starts with) and AC-18 (a capability answer is not a decision and
is not recorded);
[011-asking-stage-keeps-its-work](../011-asking-stage-keeps-its-work/spec.md)
and [040-held-work-per-branch](../040-held-work-per-branch/spec.md) (held
work and the `held_work` input);
[113-retried-chain-starts-from-closed-pr](../113-retried-chain-starts-from-closed-pr/spec.md)
(the record, carry and pointer this spec extends);
[268-held-work-drops-diverged-remote-branch](../268-held-work-drops-diverged-remote-branch/spec.md)
(the cleanup's second caller);
[062-capability-answer-settles-nothing](../062-capability-answer-settles-nothing/spec.md)
(the issue's answered questions as the question check already gets them);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
(the marks).

## 1. Goal

When the scheduler's stale-branch cleanup drops a branch of an issue (its
commits saved as a patch, its open PRs closed, the branch deleted on GitHub),
the drop is recorded in the chain state and the ledger, and the next run on
that branch is told where the work is: in the same chain, and in a chain
retried after an abandonment. The spec, design, plan and implement stages
are also given the answers the maintainer already gave on the issue that the
chain no longer holds as its answer, so a retried stage neither asks again
nor works without them.

### What is wrong today (spec agent's reading of the code and the records, 2026-12-17)

`dropStaleRemoteBranch` in `tools/scheduler/src/chain/driver.ts` saves the
branch's commits as a `stale-branch` patch, closes each open PR from the
branch with a comment, deletes the branch and logs `stale-branch-dropped`.
It writes nothing to the claim's state. Spec 113 records only the PRs that
`abandon()` closes (`closedWork`), which are the PR bound to the claim and a
parked issue PR, so the stage input's `held_work` names no work that the
cleanup dropped. An answer reaches a stage only through the state's `answer`
field. Across an abandonment, a release or a merge only `pendingAnswer`
survives, and `answered()` in `tools/scheduler/src/chain/machine.ts` fills
it only for a product or technical answer, or a follow-up to one (spec 006
AC-18). A capability answer is dropped.

Issue #427, from `log/service.jsonl`, `questions/log.jsonl`, the patches
directory and GitHub. The records differ from the issue body in one respect:
the cleanup that closed PR #483 ran inside the original chain, not in the
retried claim.

- 2026-11-22 07:38: the spec stage asked capability question 7076041741;
  the maintainer's reply 7084092138 (19:04) said which branch holds the
  imported files and when the predecessor would be frozen.
- 19:11: the resumed stage pushed `spec-427` and opened PR #483 with the
  finished spec; its result failed (`spec number 106 is held`), so the PR was
  never bound to the claim.
- 22:27: the next attempt's preparation dropped `spec-427` and closed
  PR #483 with the failed-attempt comment (`stale-branch-dropped`, `prs:
  [483]`). That attempt asked capability question 7086987013 at 22:38, its
  work held at `eb30585`.
- 2026-11-26 10:00: the resumed run failed on the host's expired login, the
  hold was dropped as spec 040 AC-3 says, the next preparation dropped
  `spec-427` again (`prs: []`) and the chain was abandoned. `abandon()` had no
  PR to close; the archived ledger has no `closedWork` and `pendingAnswer:
  null`.
- 2026-12-03: the retried spec run got `held_work` `(none)` and an answer of
  `(none)`. It found `refs/pull/483/head` and the reply only by reading the
  issue's comments.

The path the issue body describes is also in the code: a chain whose last
attempt pushed and opened a PR and then failed on its result is abandoned
with no PR bound, the PR stays open, and the retried claim's first
preparation closes it through the same function.

### The fix

1. **Record.** Every drop that saved a patch or closed a PR is recorded in
   the claim's state as *dropped work* and written to the claim file and the
   ledger before anything is closed or deleted.
2. **Carry.** The ledger carries dropped work like `closedWork`: across a
   release, and into the fresh ledger an abandonment writes.
3. **Tell.** With no PR bound and no hold kept, `held_work` names the
   dropped work on the chain's branch: the head, the patch and, where a PR
   was closed, `refs/pull/<pr>/head`.
4. **Earlier answers.** The spec, design, plan and implement stages get a
   new input, `earlier_answers`, read from the questions log when the input
   is built.

*(agent's call)* The dropped work is pointed to, never restored as a hold.
It is the work of an attempt that failed or of a run nobody accepted, so its
state is not known to be good, and a branch dropped without a PR exists only
as a patch, which spec 113 section 1 already decided not to replay. A stage
that is told where the work is can read it and take what holds. That is what
the retried run of #427 did by hand.

*(agent's call)* The record is made at the drop, in whichever chain drops,
because both drops of #427 happened before the abandonment. A retry inside
the same chain is therefore told as well. It already gets the failure in its
history, and with the pointer it can correct the failed work instead of
writing it again.

*(agent's call)* A capability answer is not carried in the chain state. The
issue asks whether it must be carried. The stage is told it instead:
`pendingAnswer` means "a decision still to record", and putting a capability
answer there would send the chain to the spec stage in `record` mode with
nothing to record. The questions log already holds every answered question
of the issue and the question check already reads it (spec 062), so reading
it for the working stages needs no state and covers every way a chain loses
its `answer` field. The list is given for every run of those four stages,
not only after an abandonment: the rule "answered on this issue and not the
answer in hand" needs no knowledge of how the chain started.

All three are small and reversible, so no ADR (design section 3, item 2).

## 2. Out of scope

> Amended by [474-abandonment-drops-the-issues-branches](../474-abandonment-drops-the-issues-branches/spec.md) AC-1: an abandonment itself drops the issue's branches left on origin and closes their open PRs, so the PR of the third bullet no longer stays open until a next claim.

- What the cleanup does to the branch, the patch and the PR: unchanged,
  including both PR comments and the `stale-branch-dropped` log record.
- Restoring dropped work as a hold or replaying a patch. Spec 113's
  closed-PR hold and its seeding are unchanged.
- An open PR that an abandonment leaves on origin because no PR was bound:
  it stays open until the next claim's preparation drops it, as today. This
  spec records that drop.
- `dropStrayPr` (spec 171, a PR on a branch no chain works on) and a PR on
  any branch other than the chain's own (issue #372).
- A restored hold that diverged on origin (issue #530, spec 268): the drop
  spec 268 added is recorded by AC-1, and nothing else of it changes.
- Answers lost when an issue is rewritten under a new number (issue #316,
  spec 145): `earlier_answers` reads the entries of this issue's number only.
- What is recorded as a decision: `pendingAnswer`, the `record` mode and the
  marks are unchanged, and nothing is recorded from `earlier_answers`.
- The question check's input, the review's cited-answers list, and the fix,
  review and verify stages.
- The filer, the abandonment comment, the counts and the history of a
  retried chain.

## 3. Acceptance criteria

"Given" states use the fake harness, the mocked GitHub API, the repo-pair
setup of the driver tests and the recorded worlds of
`tools/scheduler/test/helpers/e2e-routes.ts`.

**Definitions.** *Dropped work* is the field `droppedWork` of `ChainState`
and of the ledger: a list, oldest first, of `{ branch, head, prs, patch, at }`
entries (`branch` the branch the cleanup dropped, `head` the head it had on
origin, `prs` the numbers of the open PRs the cleanup found from it,
possibly empty, `patch` the saved `stale-branch` patch's path or `null`,
`at` the ISO time of the drop). The list holds at most three entries per
branch (`MAX_DROPPED_WORK`) and at most one per pair of branch and head.
*The chain's branch* is `branchOf(state)`.

- AC-1. Amended by [474-abandonment-drops-the-issues-branches](../474-abandonment-drops-the-issues-branches/spec.md) AC-1: the cleanup also runs, for each of the issue's three branches, when the driver applies an abandonment's `done`, with the comment and the log field of AC-2 there. **The cleanup records what it drops.** Given `dropStaleRemoteBranch`
  is about to drop a branch (from the preparation with no hold, from the
  preparation with a kept hold as spec 268 AC-1 says, or after a
  `correction` verdict), when the patch it saved is not null or it found at
  least one open PR from the branch, then, before it comments on or closes a
  PR and before it deletes the branch, the driver adds
  `{ branch, head, prs, patch, at }` to `claim.state.droppedWork` and writes
  the claim file and the ledger (`ledgerOf(claim.state)`). An entry with the
  same branch and head replaces the earlier one, so a drop repeated after a
  scheduler stop leaves one entry. A fourth entry on a branch removes that
  branch's oldest. Given the patch is null and no open PR was found (the
  branch held nothing `origin/main` lacks), nothing is recorded. Given the
  branch is left alone (not on origin, or at the kept head or an ancestor of
  it), nothing is recorded. A failed lookup of the open PRs records `prs: []`,
  as the log record does today. The patch, the comments, the closing, the
  deletion and the log record are as today.
- AC-2. **The ledger carries it.** `ledgerOf` carries `droppedWork`, written
  only when non-empty, like `closedWork`. Given a claim whose ledger carries
  it, when `initialChainState` seeds from the ledger, then the state's
  `droppedWork` is the ledger's list; without a ledger it is `[]`. Dropped
  work never becomes a hold: `heldWork` is seeded as spec 113 AC-2 says and
  no other way. `abandon()` leaves `droppedWork` as it is. When the driver
  applies the abandonment's `done`, then after archiving the ledger it
  writes the fresh ledger whenever `droppedWork` or `closedWork` is non-empty
  or an answer is pending, carrying all three; given none of the three, no
  fresh ledger is written, as today. The list changes in three places only:
  - AC-1 adds to it;
  - given a PR from a branch merges on this chain, the entries on that
    branch are removed, as spec 113 AC-2 removes that branch's `closedWork`;
  - given the `escalate` transition that closes the issue PR to re-plan (it
    raises `replans`) or to revise the spec (it raises `specRevisions`), the
    entries on `issue-<n>` are removed: those are discards by design (spec
    113 section 2), and the new plan starts clean. `designToSpecRevise`
    keeps the list, as it keeps the `issue-<n>` holds (spec 155).

  Every other transition, a release and a pause carry the list unchanged.
- AC-3. **The stage is told.** Given no PR bound, a spec, design, plan or
  implement stage, no hold kept on the chain's branch at the worktree's
  `HEAD` (`heldWorkText` returns the pointer of spec 113 AC-4 or nothing
  today) and at least one `droppedWork` entry on the chain's branch, then
  `held_work` is not absent. It holds, in this order, separated by a blank
  line: the pointer of spec 113 AC-4 when a `closedWork` entry is on the
  chain's branch, unchanged; then one line per dropped entry on the chain's
  branch, newest first; then one closing line. An entry's line is
  `An earlier run left <branch> at <head> on origin, and the scheduler's
  cleanup dropped it on <at>.`, followed, when `prs` is not empty, by
  ` It closed PR #<a>` (more as `, #<b>`) ` from it; the commits stay on
  origin at refs/pull/<a>/head` (more as `, refs/pull/<b>/head`) `.`, and
  then by ` Its commits are saved as a patch at <patch> on this machine.` or,
  when `patch` is null, ` No patch of it was saved.` The closing line on
  `spec-<n>` and `design-<n>` is: `This is work of this issue that no run was
  told to continue: a failed attempt's, or a chain's that was abandoned. The
  history and the issue's comments say what failed. Read it, check it
  against the issue, its parent design and main as it is now, and reuse what
  holds instead of writing it again.` On `issue-<n>` it is: `This is work of
  this issue from an attempt that failed or a chain that was abandoned. Read
  it as reference where your plan or task covers the same ground; the
  history says what failed.`

  Given a hold kept on the chain's branch at the worktree's `HEAD`, then
  `held_work` is the text of spec 011 AC-4 and spec 113 AC-4 as today and
  names no dropped work. A stage with a PR bound (fix, review, verify) and
  the question check get nothing from this criterion. Entries on another
  branch are not named.

  The `{{held_work}}` line of `agents/stages/spec.md`, `agents/stages/design.md`
  and `agents/stages/plan.md` reads: `Work of an earlier run of this issue
  (before your question, of an attempt whose branch the scheduler dropped,
  or of a chain that was abandoned and retried), if any:`. The line of
  `agents/stages/implement.md` adds `an attempt whose branch the scheduler
  dropped` to the cases it names. Nothing else in the four files changes
  under this criterion.
- AC-4. **The stage is given the issue's earlier answers.** Given a spec,
  design, plan or implement stage, when its input is built, then
  `earlier_answers` is built from the `answered` entries of the questions
  log for this issue (`answeredForIssue`) whose `question_comment_id` is not
  in the state's `answerQuestionIds`, oldest first. Each entry is
  `#<question_comment_id> (<kind>, answered <at>): Question: <the question on
  one line> Answer: <the answer>`, entries separated by a blank line. `<kind>`
  is the logged question's kind, `unknown` when no question is logged, with
  `, protected change` added as `issueAnswers` adds it. The answer keeps its
  line breaks and is cut after 4,000 characters; a cut answer ends with
  ` [cut; the rest is in reply comment #<reply_comment_id> on the issue]`, or
  ` [cut]` when the entry has no reply comment id. Only the newest ten
  entries are given; when more exist, the first line is `(<k> older answers
  are not shown; the issue's comments hold them.)`. Given no such entry, or
  any other stage, `earlier_answers` is absent and renders as `(none)`. The
  answers in hand (`answer`) are not repeated in it. A questions log that
  cannot be read fails the step, as it does for the question check today.

  `agents/stages/spec.md`, `agents/stages/design.md`, `agents/stages/plan.md`
  and `agents/stages/implement.md` gain, directly after the line `The
  maintainer's answer, if any: {{answer}}`, the line `Answers the maintainer
  gave to earlier questions on this issue, if any: {{earlier_answers}}` and,
  once in each file, a paragraph that says: these were given to an earlier
  run or an earlier chain of this issue; they are not the answer to a
  question of this run, and nothing is recorded from them (a product or
  technical answer among them is on `main` with its mark, or is given above
  as the maintainer's answer); do not ask a question this list already
  answers; a capability answer reports what the maintainer did on its date,
  so check that it still holds (the branch exists, the access works) before
  relying on it.
- AC-5. **Old records load.** Given a ledger, a claim, a paused record or a
  blocked record without `droppedWork`, when it is read, then it normalizes
  to `[]`, also in a conversation's `next` state.
  `schemas/scheduler/escalation-ledger.json` and `schemas/scheduler/claim.json`
  accept the field and reject an entry missing `branch` or `head`;
  `schemas/scheduler/stage-input.json` accepts `earlier_answers`.
- AC-6. Amended by [474-abandonment-drops-the-issues-branches](../474-abandonment-drops-the-issues-branches/spec.md) AC-6: in the first chain the abandonment itself closes the last PR and records the entry, and the retried claim's preparation drops nothing. **End to end.** Recorded worlds drive and assert:
  - *The drop in the retried claim.* A spec-track chain asks a capability
    question and is answered; the resumed spec run pushes `spec-<n>` and
    opens a PR, and its result fails, in each of the runs that follow up to
    the abandonment. The abandonment closes no PR and the last PR stays
    open. The test removes the `abandoned` label on the mocked GitHub; the
    loop claims the issue again. Then the preparation closes that PR with
    the failed-attempt comment, the claim's state and `escalations/<n>.json`
    carry a `droppedWork` entry for `spec-<n>` with the PR, its head and a
    patch path, the spec stage's worktree `HEAD` is `origin/main`, its
    `history` is `(none)`, its `held_work` names the PR, the head, the patch
    and `refs/pull/<pr>/head` with the closing line of AC-3, its `answer` is
    absent and its `earlier_answers` carries the question's id, `capability`
    and the reply's text. The retried stage returns `revised` with a PR that
    merges; afterwards `droppedWork` has no `spec-<n>` entry. This test
    fails on `main` before the change (`held_work` and `earlier_answers`
    absent).
  - *The drop inside the chain, as on #427.* A spec run pushes, opens a PR
    and fails on its result. The retry's preparation drops the branch: the
    claim and the ledger carry the entry, and the retry's `held_work` names
    it. The chain is then driven to abandonment with no PR bound; the fresh
    `escalations/<n>.json` after `done` carries `droppedWork` and fresh
    counts. After the label is removed, the retried spec stage's `held_work`
    names the PR although the retried claim's own preparation dropped
    nothing.

  Driver tests on the repo-pair setup assert AC-1: an entry with a PR, an
  entry with a patch and no PR, no entry for a branch with nothing of its
  own, one entry after the same head is dropped twice, three entries after
  four drops, the entry of a drop with a kept hold (spec 268), and that the
  claim file and the ledger hold the entry when the mocked GitHub refuses
  the PR's closing. They assert AC-3's texts: one entry with a PR, one
  without a patch, two entries newest first, the spec 113 pointer followed
  by an entry, the `issue-<n>` closing line for plan and implement, and no
  dropped work named beside a kept hold or with a PR bound. They assert
  AC-4's text from a questions log with a capability, a technical and an
  unlogged question, an id in `answerQuestionIds` left out, a cut answer and
  an eleventh entry. Chain tests assert AC-2 (the ledger's shape with and
  without entries, the seeding, the merge and the two `escalate` removals,
  `designToSpecRevise`, the abandonment) and AC-5. The existing stale-branch,
  held-work and abandonment tests pass unchanged except where they assert
  an absent `held_work` after a drop that now records an entry on the
  chain's branch, or the `{{held_work}}` line's wording.

## 4. Amendments to earlier specs

Each is marked in that spec's text in this PR (spec 039, ADR 0009); the
marks point here. Both marked specs are built, so the marks are plain.

- **Spec 113 AC-1.** The fresh ledger is also written when dropped work is
  recorded, and carries it beside the closed PRs and an unrecorded answer
  (AC-2).
- **Spec 113 AC-4.** With no hold kept, `held_work` also names the work the
  cleanup dropped on the chain's branch, after the closed PR's pointer or
  alone, and the `{{held_work}}` line of the four stage files names that
  case (AC-3).
- **Spec 011 AC-4.** `held_work` is not absent when dropped work is recorded
  on the chain's branch and no hold is kept (AC-3).

Spec 006 AC-7 is not marked again: its words stand, and its mark from spec
113 leads to spec 113 AC-1, which carries this spec's mark. Spec 006 AC-18
is not amended: a capability answer is still not recorded, and
`earlier_answers` records nothing. Spec 268 AC-1 is not amended: its drop,
comment and log record are unchanged, and the hold is still not touched.
Spec 062 is not amended: the question check's lists are unchanged.

## 5. Interfaces and files

- `tools/scheduler/src/chain/types.ts`: `droppedWork: DroppedWork[]` on
  `ChainState`, with `DroppedWork = { branch: string; head: string; prs:
  number[]; patch: string | null; at: string }`.
- `tools/scheduler/src/chain/machine.ts`: `MAX_DROPPED_WORK`; `LedgerCounts`
  and `ledgerOf` carry `droppedWork` when non-empty; `initialChainState`
  sets `[]` and takes the ledger's list (AC-2); the merge transition and the
  two `escalate` transitions remove entries (AC-2); `normalizeChainState`
  defaults the field (AC-5).
- `tools/scheduler/src/chain/driver.ts`: `dropStaleRemoteBranch` records the
  entry and writes the claim and the ledger (AC-1); the `done` case writes
  the fresh ledger with `droppedWork` (AC-2); `heldWorkText` and
  `closedWorkPointer` give the lines of AC-3; `buildInput` sets
  `earlier_answers` (AC-4).
- `tools/scheduler/src/stages/prompt.ts`: `earlier_answers` on the stage
  input and in the rendered placeholders (AC-4).
- `tools/scheduler/src/state/questions.ts` and
  `tools/scheduler/src/state/ledger.ts`: no change expected; listed in case
  the reading of AC-4 or the ledger write of AC-1 needs a helper there.
- `schemas/scheduler/escalation-ledger.json`, `schemas/scheduler/claim.json`
  and `schemas/scheduler/stage-input.json` (AC-5).
- `agents/stages/spec.md`, `agents/stages/design.md`, `agents/stages/plan.md`,
  `agents/stages/implement.md`: the `{{held_work}}` line of AC-3 and the line
  and paragraph of AC-4, and nothing else in those files.
- `tools/scheduler/test/chain.test.ts`: AC-2 and AC-5.
- `tools/scheduler/test/driver-1.test.ts` and
  `tools/scheduler/test/driver-2.test.ts`: AC-1, AC-3 and AC-4. The
  stale-branch tests ("a branch left on origin by a failed attempt", the
  spec 268 group) gain the record's assertions, the spec 113 group gains the
  pointer followed by an entry, and the abandonment tests gain the fresh
  ledger with `droppedWork`.
- `tools/scheduler/test/stages.test.ts`: the `{{held_work}}` line's wording,
  which the test of spec 011 AC-4 pins for the four stages (AC-3), and the
  new placeholder and line (AC-4).
- `tools/scheduler/test/schema.test.ts` and
  `tools/scheduler/test/state.test.ts`: AC-5.
- `tools/scheduler/test/e2e-3.test.ts`, `tools/scheduler/test/e2e-4.test.ts`
  and `tools/scheduler/test/e2e-6.test.ts`: the chains that assert an absent
  `held_work` or a ledger's shape after a stale-branch drop, where the drop
  now records an entry on the chain's branch (AC-3); the re-plan chain of
  the last file stays as it is where the re-plan removes the entries (AC-2).
- `tools/scheduler/test/helpers/`: what the chains of AC-6 need from the
  recorded worlds.
- `tools/scheduler/test/`: the end-to-end chains of AC-6, added to an
  existing end-to-end test file or a new one, and any other test there that
  compares a whole state or ledger and so gains the new field.

The spec PR itself adds this file, marks specs 113 and 011 as section 4 says
and lists this spec under `## Children` in the delivery-system design.

The tools/scheduler/, agents/ and schemas/ paths above are listed for the
scope gate; the security review applies to the implementation PR where they
are sensitive (spec 006 AC-9). The change adds a record of what the
scheduler itself dropped and two texts in the stage input. It does not
change the sensitive-path list, the security review criteria or
instructions, what routes a sensitive diff to the security review, that
both reviews must approve, that a sensitive path must be listed in the
spec, or any bound. The answers given to a stage are the maintainer's own
replies on the same issue, which are public comments there already; the
driver fetches and pushes nothing new.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass, and `pnpm -F @panelator/scheduler typecheck` is clean, with the
  tests of section 5 added.
- The first chain of AC-6 fails on `main` before the change and passes after
  it.
- `grep -n "droppedWork" tools/scheduler/src/chain/machine.ts
  tools/scheduler/src/chain/driver.ts` prints the ledger field, the seeding,
  the three removals, the record in `dropStaleRemoteBranch`, the `done`
  write and the `held_work` lines.
- Live check after deploy, recorded in the PR: the next `stale-branch-dropped`
  line in the service log for a branch with commits is followed by a
  `droppedWork` entry in that issue's claim and ledger, and the next spec,
  design, plan or implement run input of that issue carries the entry in
  `held_work`; the next run of an issue with an answered question outside
  its chain's answer carries it in `earlier_answers`. If neither occurs
  before the PR is reviewed, the recorded chains of AC-6 stand in for it,
  and the PR says so.

## 7. Open decisions

None.
