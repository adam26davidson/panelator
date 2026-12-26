# 473. For a stacked head the scheduler reads the pull request's own patch against the head it was stacked on

Status: written 2026-12-26 for issue #1895, the first child of the design
for stacked merge updates. Nothing creates a stack yet, so nothing a chain
does changes when this is built. It marks, all on built specs:
[006-no-human-stops](../006-no-human-stops/spec.md) AC-9, AC-22 and the
paragraph "A citation counts only if the scheduler verifies it" of AC-10;
[052-spec-pr-lists-its-new-sub-design](../052-spec-pr-lists-its-new-sub-design/spec.md) AC-4;
[065-scheduler-reserves-spec-and-adr-numbers](../065-scheduler-reserves-spec-and-adr-numbers/spec.md)
AC-3 and AC-4; [070-test-board](../070-test-board/spec.md) AC-2;
[228-re-review-reuses-first-review-record](../228-re-review-reuses-first-review-record/spec.md)
AC-4;
[293-firmware-pr-behind-main-rebases-for-the-hil-workflow](../293-firmware-pr-behind-main-rebases-for-the-hil-workflow/spec.md)
AC-3;
[297-outside-pr-holds-no-issue-and-no-number](../297-outside-pr-holds-no-issue-and-no-number/spec.md)
AC-2 and AC-3;
[300-read-only-stages-have-no-shell](../300-read-only-stages-have-no-shell/spec.md)
AC-4 and AC-5;
[401-review-names-its-rebased-tree](../401-review-names-its-rebased-tree/spec.md)
AC-1 and AC-2;
[403-verified-head-contains-main](../403-verified-head-contains-main/spec.md)
AC-3; [406-chain-waits-for-board-runs](../406-chain-waits-for-board-runs/spec.md)
AC-2; and
[463-split-design-is-the-one-that-gained-children](../463-split-design-is-the-one-that-gained-children/spec.md)
AC-2.
Class: tooling. Domain: automation.
Parent: docs/designs/stacked-merge-updates.md
Derives from: [stacked merge updates](../../docs/designs/stacked-merge-updates.md)
sections 2 and 5; [delivery-system design](../../docs/delivery-system-design.md)
section 6.3 (the paragraph on a stacked update); [design tree](../../docs/design-tree.md)
L4; [ADR 0048](../../docs/decisions/0048-stacked-head-merges-on-a-tree-test.md).

## 1. Goal

A stacked head is a pull request's approved head merged with the head of
the pull request ahead of it. Until that one merges, the difference between
the stacked head and `main` also holds the changes of every pull request
ahead. A gate that reads that difference would judge files the pull request
never touched: its scope gate would fail on the holder's files, a
documentation pull request stacked on a scheduler change would get the
security review, and a review would be handed another pull request's diff.

So the chain state gains the `stack` record, and one function gives the
**own patch** of the head a claim binds: for a stacked head the difference
between the trees of `stack.base` and the head, and for every other head,
as today, the difference from the merge base with `origin/main`. Every
reading of what the pull request changes goes through that function.

The change to what the scope gate, the sensitivity decision and the reviews
read is the maintainer's, by the answer to question #8076934194. It is
recorded on `main` in section 6.3 of the delivery-system design: "For a
stacked head the scope gate, the decision that a diff is sensitive and the
reviews read the pull request's own patch against the head it was stacked
on." This spec carries that sentence out and decides nothing beyond it. The
guard that goes with it, the files read again against `main` before the
merge, is the sibling's (section 2); this spec records the list the guard
compares with, `judged_paths`.

## 2. Out of scope

- Creating a stack, the hold that passes down the train, the test before
  the merge (which compares `judged_paths`), the `merge.stack` event:
  `waiting-chain-stacks-on-holder`.
- What a review is told about how the head moved, its mode and the
  per-pass record after a stacked update (spec 403 AC-7 to AC-9):
  `review-after-stacked-update`. This spec changes only which diff and file
  list the review is handed and how the prompt names them.
- Undoing a stack and keeping a stacked head out of the fix stage:
  `broken-stack-restores-approved-head`.
- The CI workflows. They compare with the pull request's base on GitHub and
  see more than the own patch, never less.
- Readings that are not of what the pull request changes: a run's own
  commits (the range from the run's start to `HEAD`, as the recorded-answer
  checks use), whether a branch's changes are already on `main`, the
  commits a worktree holds that `main` lacks, what `main` brought in (spec
  393 AC-4's pull request summaries, spec 403's incoming paths), and the
  scheduler's own update detection.
- The list the plan of an owed spec change is given (spec 353 AC-5). A
  claim that owes a spec change was sent back by a review, which breaks its
  stack, so that reading is never made for a stacked head and stays as it
  is.
- The sticky `sensitive` flag of the chain state, the list of sensitive
  paths and what the security review judges: unchanged.

## 3. Acceptance criteria

In the criteria, a claim is **stacked** when AC-2 says its record counts;
B is `stack.base`, H is `stack.head`. "As today" means the git arguments and
the GitHub request `main` uses before this spec.

- AC-1. **The record.** Given the chain state type and
  `schemas/scheduler/claim.json`, then the state has an optional `stack`
  that is `null` or an object with exactly these ten fields, all required:
  `pr`, `base_pr` and `base_issue` (integers of at least 1); `before`,
  `head`, `base` and `main_sha` (non-empty strings, commit ids); `since`
  (a date-time string); `patch_unchanged` (a boolean); and `judged_paths`
  (`null` or an array of strings). Given a claim file without `stack`, or
  with `stack: null`, then it validates and loads as it does today and is
  not stacked. Given a `stack` with a field missing, of another type or
  beside the ten, then the schema refuses the claim.

- AC-2. **When the record counts.** Given a chain state, then it is stacked
  only when `stack` is an object, the state has a pull request, `stack.pr`
  is that pull request's number and `stack.head` is its bound head
  (`pr.head_sha`). In every other case (no record, another pull request,
  another head) the claim is not stacked and each reading below is as
  today; the record is left in the state as it is. Nothing in this spec
  creates a record, removes one or changes a field other than
  `judged_paths` (AC-4).

- AC-3. **One function.** Given the new module
  `tools/scheduler/src/chain/own-patch.ts`, then it exports the function
  that answers, for a chain state, whether it is stacked (AC-2) and what a
  reading of the pull request's changes starts from: for a stacked claim
  the commit B, read as the difference between two trees (`git diff B X`);
  for any other claim `origin/main` (or the commit of `origin/main` a
  review pinned), read from the merge base (`git diff main...X`), as today.
  X is what the reading reads today: the worktree's `HEAD`, with its
  uncommitted files where today's reading counts them, or a named head.
  The readers built on it (the changed paths, the name-and-status list, the
  added files, the added lines per file, the whole diff, the text of a file
  at the start of the patch) live in that module or take its answer, and
  no reading named in AC-4 to AC-12 composes its own range from
  `origin/main`. For a stacked claim the git options of each reader, other
  than the range, are those of today's reading.

- AC-4. **The scope gate, and `judged_paths`.** Given a stacked claim, when
  the scope gate of any track judges its worktree (in the verify step, and
  in the result checks of the implement, fix, spec and design stages), then
  the changed files it is given, and the added ADRs and marked ADR lines
  that widen the scope, are those of the own patch.
  Given a stacked claim at verify whose `judged_paths` is `null`, or whose
  `mainUpdateScope` names the bound head, when the verify step runs with
  the worktree on H, then the scope gate judges the own patch before any
  check is counted. When it passes, `stack.judged_paths` is set to the
  paths it was given, sorted, without duplicates, and the claim file holds
  them when the step's event is applied. When it fails, the step returns
  the scope failure it returns today and `judged_paths` stays `null`.
  A file that only a pull request ahead changes is in the worktree and is
  neither judged nor listed.
  Given a stacked spec-track claim, when the gate compares the parent
  design's and the top design's earlier text with their text in the worktree
  (spec 052 AC-4), then the earlier text is the file's text at B, not on
  `origin/main` (the empty string when absent at B), so that an edit only
  a pull request ahead made is not reported as a change outside `## Children`.

- AC-5. **Whether the diff is sensitive.** Given a stacked claim, when the
  verify step and the preparation of a review decide whether the diff
  touches a sensitive path, then they read the paths of the own patch.
  Given a stacked head whose own patch touches no sensitive path while B's
  difference from `main` does, then the checks event carries
  `sensitive: false` and the review preparation picks no security pass on
  that ground. Given an own patch that touches one, both say sensitive, as
  today.

- AC-6. **Added files and added lines.** Given a stacked claim, then the
  files the branch adds (the held-number checks of spec 065 AC-3 and AC-4,
  the ADRs a pull request adds) and the lines it adds (the ids the diff
  cites for the cited-answers list, the marks that keep an ADR in scope)
  are those of the own patch. Given B adds `specs/480-x/spec.md` and a line
  citing a question id, and the own patch adds neither, then the stacked
  claim's held-number check does not name 480 and its cited-answers list
  does not hold that id.

- AC-7. **The lists other chains read of an open pull request.** Given an
  open pull request that some claim binds as stacked, when the number
  holders (spec 297 AC-3) and the firmware hold (spec 297 AC-2) list open
  pull requests, then that pull request's added files and its files are
  read from git as its own patch (B against H, in the scheduler's clone)
  and not taken from GitHub's files of the pull request; its number, its
  branch and who opened it still come from GitHub. Every other open pull
  request is listed as today. Given the holder adds `specs/480-x/spec.md`
  and a pull request stacked on it does not, then the holder's own
  held-number check finds no other holder of 480. A git read that fails
  propagates as a read error of that listing does today.

- AC-8. **The firmware and board gates.** Given a stacked claim, then the
  board gate of verify decides whether the pull request is a firmware pull
  request on the paths of the own patch; the test of spec 293 for a head
  that lacks the HIL workflow reads B where it reads the merge base; and
  the refusal of spec 406 AC-2 ("touches no path of `firmware.paths`")
  reads the own patch. Given a stacked head whose own patch touches no
  path of `firmware.paths` while B's difference from `main` does, and an
  HIL check on H that is queued, running or failed, when verify runs with
  the required checks green, then the board gate returns nothing, the
  board run is not waited for and its result is not counted against the
  pull request.

- AC-9. **The review input.** Given a stacked claim at the review stage,
  when the stage is prepared, then:
  - no rebase onto `main` and no merge of `main` is made in the worktree;
  - the file list (`pr_files`) and the diff file (`pr.diff`) are the own
    patch, B against the worktree's `HEAD`, and when `HEAD` is not H the
    run is postponed with a reason that starts `pr diff:`, as a failed
    diff read is today;
  - the review tree context keeps its lines for the bound head and the
    worktree's `HEAD`; its comparison line names B in full and the pull
    request `#<base_pr>` whose head it is, in place of the line that names
    `origin/main`; its preparation sentence is the one today's code gives
    for a head that preparation did not move (or for a resumed session);
    and it says that the changes of the pull requests ahead are in the
    worktree and not in the diff;
  - the changed files the rig-evidence test reads are that file list;
  - the re-review record's list of the files the pull request changes at
    the bound head (spec 228 AC-4) is the own patch. The list at the
    reviewed head, which the record does not bind as stacked, is as today.

- AC-10. **The sentence of the prompt that names the diff.** Given a
  stacked claim, then every form of the review prompt (a fresh run, a
  resumed session, a run resumed after a cut) says that the file list and
  the diff file are the pull request's own patch against the head it was
  stacked on, names B, and nowhere says that either is taken against a
  merge base with `origin/main`. Given a claim that is not stacked, then
  each form renders the text it renders today, and the existing assertions
  on that text stay unchanged and pass.

- AC-11. **The documentation-only test.** Given a stacked claim, when the
  merge step asks whether a documentation-only pull request can skip the
  update (spec 403 AC-3), then "every path the pull request changes" is the
  paths of the own patch, read with the options that test uses today
  (a rename lists both paths); what `main` brought in is read as today.
  `waiting-chain-stacks-on-holder` replaces, for a stacked claim, the
  comparison this test belongs to, and no stack exists before it is built;
  the reading is defined here so that none is left on the merge base.

- AC-12. **The split design of a spec pull request.** Given a stacked
  spec-track claim, when the scope gate before the merge looks for the
  design a split was read from (spec 463 AC-2), then the changed files are
  those of the own patch and the base text of a file is its text at B.

- AC-13. **A head that is not stacked.** Given a claim without a record
  that counts, then every reading of AC-4 to AC-12 runs the git command or
  the GitHub request it runs today, with the same arguments, and no
  existing test changes its expectation except to pass the chain state to
  a function that now takes it.

- AC-14. Amended by [486-waiting-chain-stacks-on-holder](../486-waiting-chain-stacks-on-holder/spec.md) AC-3: the `stacked` transition of that criterion also writes a `stack` record. **Tests set the record by hand.** The tests build a repository in
  which `main` is M, a holder branch adds and changes files on M (its head
  is B), and a second branch has its own commit on M (`before`) and the
  merge commit H with parents `before` and B. They write `stack` into the
  claim's state themselves. No source file under tools/scheduler/src/
  assigns a `stack` record other than to set `judged_paths` on the one a
  state already holds.

- AC-15. **No store.** The `stack` field is one more field of the claim
  record, in the claims dataset the recovery catalog already classifies:
  no persistent data store is added, moved or reclassified.

## 4. Interfaces and files

- `tools/scheduler/src/` (sensitive): the new module
  `tools/scheduler/src/chain/own-patch.ts`; the chain state type in
  `tools/scheduler/src/chain/types.ts`; the readings in
  `tools/scheduler/src/chain/driver.ts`,
  `tools/scheduler/src/chain/board-wait.ts`,
  `tools/scheduler/src/chain/merge-freshness.ts`,
  `tools/scheduler/src/chain/review-record.ts`,
  `tools/scheduler/src/chain/numbers.ts`,
  `tools/scheduler/src/firmware/gate.ts`,
  `tools/scheduler/src/firmware/tick.ts` and
  `tools/scheduler/src/runner/worktree.ts`; the prompt's sentence in
  `tools/scheduler/src/stages/prompt.ts`; and whatever beside them carries
  the state to a reading.
- `tools/scheduler/test/` (sensitive): a new test file for the module and
  the stacked readings, additions to the tests of the files above, and the
  fixtures and helpers that build the stacked repository and claim.
- `agents/stages/review.md` (sensitive): the paragraph that names the file
  list and the diff, if the stacked wording needs a placeholder there
  (AC-10).
- `schemas/scheduler/claim.json`: the `stack` property (AC-1).

No persistent data store changes (AC-15), so the recovery catalog and its
register are not touched.

Tests that pin what changes. The searches for the marked criteria and the
changed files found no assertion that this change makes false, because
every reading of a head that is not stacked stays as it is (AC-13). These
gain assertions: the claim schema tests under tools/scheduler/test/ (AC-1),
the stage prompt tests in `tools/scheduler/test/stages.test.ts` (AC-10) and
the review input tests in `tools/scheduler/test/run.test.ts` (AC-9).

## 5. Verification

All of it is tests that `pnpm test` runs, so CI's required `test` check
carries it; they live under the test directory section 4 names.

- AC-1: the schema accepts a claim without `stack`, with `stack: null` and
  with a full record, and refuses a record with a missing field, an extra
  field and a wrongly typed `judged_paths`.
- AC-2, AC-3: on the repository of AC-14 the function reports stacked for
  the bound pull request and head, and not stacked when the record names
  another pull request or another head; the changed paths are the own
  commit's paths for the stacked claim and the paths of both branches for
  the same head read as not stacked.
- AC-4: a verify step on a stacked claim with `judged_paths: null` whose
  holder changed a file outside the plan's scope passes the scope gate and
  leaves the sorted own paths in the claim file; one whose own patch holds
  such a file returns the scope failure and leaves `null`.
- AC-4, parent and top text: a spec-track gate on a stacked claim whose
  holder edited the parent design outside `## Children` and whose own patch
  adds only the `## Children` bullet passes, with the earlier text read at B;
  the same claim with the own patch editing the parent elsewhere fails.
- AC-5 to AC-8, AC-11, AC-12: one test each with the holder touching what
  the own patch does not (a sensitive path, an added spec number and a
  cited id, a firmware path with a failed HIL check on H, a product path
  under a documentation-only own patch, a design's `## Children`), and the
  converse case in which the own patch touches it.
- AC-9, AC-10: a prepared review of a stacked claim has the own commit's
  files alone in `pr_files` and in the diff file, leaves `HEAD` on H, names
  B and `#<base_pr>` in the review tree context, and renders each prompt
  form with the stacked wording and without the sentences that name a
  merge base for the file list and the diff; a worktree whose `HEAD` is
  not H is postponed.
- AC-13: the existing tests of the changed files pass with their
  expectations unchanged.

The implement stage, once, before its change: it runs the new test file on
`main` and reports in the pull request's description that it fails. The
review reads that as a claim. The review, by reading: that no source file
assigns a `stack` record (AC-14), on the diff it is handed; and that the
marks of the status line are on the criteria named.

## 6. Open decisions

None.
