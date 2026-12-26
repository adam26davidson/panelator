# 479. The reviews after a stacked update are told how the head moved and are scoped as after an update from main

Status: written 2026-12-26 for issue #1896, the second child of the design
for stacked merge updates. Nothing creates a stack yet, so no review a chain
runs changes when this is built. It marks
[403-verified-head-contains-main](../403-verified-head-contains-main/spec.md)
AC-7, AC-8 and AC-9, a built spec.
Class: tooling. Domain: automation.
Parent: docs/designs/stacked-merge-updates.md
Derives from: [stacked merge updates](../../docs/designs/stacked-merge-updates.md)
section 6; [delivery-system design](../../docs/delivery-system-design.md)
section 6.3 (the paragraph "A review after a stacked update");
[design tree](../../docs/design-tree.md) L4;
[403-verified-head-contains-main](../403-verified-head-contains-main/spec.md)
AC-4 and AC-6 to AC-9 (the patch comparison, the context, the mode, the
per-pass record and the result checks of a review after an update from
`main`);
[473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) AC-1,
AC-2 and AC-9 (the `stack` record, when it counts, and the diff a review of
a stacked head is handed);
[228-re-review-reuses-first-review-record](../228-re-review-reuses-first-review-record/spec.md)
(the record a scoped review starts from).

## 1. Goal

A stacked head is an approved head merged, by the scheduler, with the head
of the pull request ahead of it. Every required review runs again on it, in
a fresh session, with its own verdict. Today such a review would be told
nothing about how the head moved: `mainUpdate` does not name a stacked head,
so both passes would read the whole pull request again, and a stack would
cost two full reviews.

The maintainer's answer to question #8076934194, recorded in section 6.3 of
the delivery-system design, says that after a stacked update "each review is
told how the head moved (through the scheduler's own merge of that head, not
of `main` alone), whether the pull request's own patch is unchanged and what
that head brought in, and is scoped in the same way when the patch is
unchanged". This spec carries that out. For a claim whose `stack` names the
bound head, both review passes get the context spec 403 AC-7 gives after an
update from `main`, worded truthfully for a stacked update; the mode,
`scoped` or `full`, by the same reasons read on what the base brought in;
the per-pass record of spec 403 AC-8; and the result checks of spec 403
AC-9. The review prompt says what a stacked update is. It decides nothing
beyond the answer.

## 2. Out of scope

- Creating a stack, the hold, the test before the merge and the
  `merge.stack` event: `waiting-chain-stacks-on-holder`. That child writes
  the record this spec reads, `patch_unchanged` included (AC-5 says with
  which comparison).
- Undoing a stack, the copy of the approval evidence, the review records and
  `mainUpdate` that a claim keeps for `before`, and keeping a stacked head
  out of the fix stage: `broken-stack-restores-approved-head`. This spec
  reads each pass's record where specs 228 AC-3 and 403 AC-6 keep it, and a
  review of the stacked head replaces it there as those criteria say.
- Which diff and file list a review of a stacked head is handed and how the
  prompt names them: spec 473 AC-9 and AC-10, unchanged.
- The review after an update from `main` for a claim that is not stacked,
  the machine's review decisions, the review result schema, the review
  criteria of every profile and the security profile: unchanged.
- Checking the record against the commits. As with `mainUpdate`, the review
  input trusts the record the scheduler wrote; the guard against a wrongly
  recorded base is the test before the merge (the design's section 3, (c)).

## 3. Acceptance criteria

In the criteria a claim is **stacked** when spec 473 AC-2 says its record
counts. S is that record, P the bound pull request, H the bound head
(`S.head`), B is `S.base`, and A is the merge base of `S.before` and B. The
names of functions are the implementer's; the names of log kinds, fields,
reasons and the placeholder are as given.

- AC-1. **Which claim gets the stacked context.** Given a review run that
  is not a conversation turn, on a stacked claim, when the driver builds its
  input, then the input's `main_update` holds the stacked text of AC-2, and
  the text of spec 403 AC-7 is not built, whatever the claim's `mainUpdate`
  holds. Given a claim that is not stacked (no record, or a record that
  names another pull request or another head), then `main_update`,
  `re_review` and the `main-update-review` log line are what spec 403 AC-7
  and AC-8 give today, and the existing tests of them pass with their
  expectations unchanged. Given a conversation turn, then the input has no
  stacked text. `main_update` stays the one optional string of the stage
  input, rendered at the one `{{main_update}}` placeholder, and
  schemas/scheduler/stage-input.json is unchanged.

- AC-2. **What the text says.** Given AC-1's stacked text, then it holds,
  in this order:
  1. that this is a stacked update, and that the pull request was approved
     on `S.before`. It does not say by which reviews: the record has no
     field for it, and each pass's own record decides its mode (AC-4)
     *(agent's call; the design's section 6 asks for the approved head
     only)*;
  2. that the head then moved only through the scheduler's own merge of B,
     the head of pull request `#<S.base_pr>`, giving the current head H;
     that B is `main` at `S.main_sha` plus pull requests that are approved
     and not yet merged; and that no fix and no other push came between;
  3. whether the pull request's own patch is unchanged
     (`S.patch_unchanged`, AC-5);
  4. what the base brought in (AC-3);
  5. the mode, `scoped` or `full`, with the reason of a `full` one, as a
     last line of the form `Mode: scoped` or `Mode: full (<reason>)`.
  Every commit id in the text is written in full, except the short ids of
  AC-3's commit lines.

- AC-3. **What the base brought in.** Given a stacked claim, then the text
  lists, in this order:
  - `main`'s commits: the first-parent commits from A to `S.main_sha`, one
    line each with the short sha and the subject, or `(none)`;
  - the pull requests of the train ahead, nearest first, one line each with
    `#<number>` and the title GitHub gives, cut to one line of at most 200
    characters. The first is `#<S.base_pr>`. The walk reads the claim of
    issue `S.base_issue`: when that claim binds pull request `S.base_pr` at
    head B and is itself stacked, the next line names its record's
    `base_pr`, and the walk goes on from its record's `base_issue`,
    `base_pr` and `base` in the same way; when it binds them and is not
    stacked, it is the holder and the walk ends. When a claim on the way is
    missing, or binds another pull request or another head, the walk ends
    with a line saying that the pull requests ahead of the last one named
    could not be read. No claim is visited twice. A title that cannot be
    read gives `#<number> (title not read)`, and the run goes on;
  - the paths that differ: the output of `git diff --name-status A B`, or
    `(none)`.
  The commit lines and the path lines together are cut at the 20,000
  characters of spec 403 AC-7, with a last line giving the number of lines
  left out; the lines that name the pull requests are not counted and not
  cut, so the mode does not depend on a title. A git read that fails
  propagates as it does for the text of spec 403 AC-7.

- AC-4. **The mode and its reasons.** Given a stacked claim, then the mode
  is `scoped` only when all of these hold, and otherwise `full` with the
  first reason that applies: the run is a rescue run (`rescue`);
  `S.patch_unchanged` is false (`patch changed`); a path that differs
  between A and B, read without rename detection so that both names of a
  renamed file count, is under `agents/`, is `AGENTS.md` or is the issue's
  spec file (`rules changed on base`); the lists of AC-3 were cut
  (`base change too long`); the pass has no record of its own for P and its
  profile whose `head_sha` is `S.before` and whose verdict is `approve`,
  the record being `review_record` on the normal pass and
  `security_review_record` on the security pass (`no approved record`); a
  reason of spec 228 AC-5 applies to that record (that reason). The mode
  and the reason depend only on the claim, the pass's record, the issue's
  spec path and git, so the driver finds the same ones when it builds the
  input and when it checks a kept run's result (AC-8).

- AC-5. **What `patch_unchanged` means for a stack.** The review input
  reads `S.patch_unchanged` and computes nothing in its place. Its meaning
  is spec 403 AC-4's comparison with B in the place of `main`: true exactly
  when `git patch-id --stable` gives the same id for the diff from A to
  `S.before` and for the diff from B to H, and both ids exist; a stack is
  never made with a Children resolution, so that term is false. Given the
  function that makes spec 403 AC-4's comparison on `main` today, when it
  is given A, `S.before`, B and H and no Children resolution on a stacked
  repository, then it returns true when the pull request ahead changed
  another file, true when it changed the pull request's file far from its
  hunks, and false when it made one of the pull request's changes itself.
  `waiting-chain-stacks-on-holder` writes the field with that call.

- AC-6. **The per-pass record.** Given a stacked claim and AC-4's mode
  `scoped`, then the input's `re_review` is built from the pass's own
  record as spec 403 AC-8 builds it after an update from `main`: by spec
  228 AC-4 and spec 288 AC-3, with the list of the files the pull request
  changes at the bound head being the own patch (spec 473 AC-9), on the
  security pass from `security_review_record`, with the `review-record` log
  line and its `security` field. Given the mode is `full`, then the normal
  pass gets `re_review` exactly when spec 228 AC-4 and AC-5 give it one and
  the security pass gets none.

- AC-7. **The prompt says what a stacked update is.** Given
  `agents/stages/review.md`, when it is rendered, then:
  - the line above the `{{main_update}}` placeholder reads
    ``A scheduler-owned update (from main, or a stacked update), or `(none)`:``;
  - the sentences of spec 403 AC-9's paragraph stay as they are;
  - after them the paragraph says that the text names a stacked update when
    it is one; that a stacked update is the scheduler's merge, into the
    branch of an already approved pull request, of the head of the pull
    request ahead of it in the merge order, which is `main` plus pull
    requests that are approved and not yet merged, so that this pull
    request is checked and reviewed while they wait to merge; that for a
    stacked update "what main brought in" in this paragraph is what the
    text lists as brought in by that head, `main`'s commits and the changes
    of the pull requests ahead; that those changes are in the review
    worktree and not in the diff; that the pull requests ahead have their
    own reviews and are not judged here, while a defect that exists only
    through this pull request and a pull request ahead together is a
    finding on this pull request like any other; and that the modes mean
    for a stacked update what they mean for an update from `main`. The
    added sentences hold the phrases `stacked update` and
    `approved and not yet merged`;
  - the last sentence of the re-review paragraph (spec 228 AC-6's) says
    that the security pass receives its own record only in `scoped` mode
    after a scheduler-owned update, from `main` or stacked, in place of
    "only in `scoped` main-update mode".
  Nothing else in the prompt changes.

- AC-8. **The result checks, and nothing weakened.** Given a security-pass
  run on a stacked claim that was handed a record and ends `ok` with
  verdict `approve` or `changes_requested`, when the driver checks its
  result (and when it checks a kept run's result again), then the checks of
  spec 403 AC-9 apply against `security_review_record` as after an update
  from `main`, a refused result is a failed review run with the existing
  handling, and an accepted one replaces the record (spec 403 AC-6). The
  normal pass's result is checked against `review_record` as spec 228 AC-7
  has it. The machine's review decisions are unchanged: the security pass
  follows the normal review's approval, both must approve the bound head, a
  finding or a request for changes from either leaves the review stage as
  today, and approval evidence for H comes only from runs whose input named
  H. The implementation changes nothing in the review case of the machine.

- AC-9. **The log.** Given AC-1's stacked text is built, then the log has
  `{ kind: "stacked-update-review", issue, pr, security, mode, reason,
  approved_head, head, base, base_pr, main_sha }`, with `approved_head`
  `S.before`, `reason` null for `scoped`, and no `main-update-review` line
  for that run.

- AC-10. **Tests set the record by hand, and no store.** The tests build
  the stacked repository of spec 473 AC-14, write `stack` and the passes'
  records into the claim themselves, and, for a train of three, write the
  claim ahead with its own record. No source file under tools/scheduler/src/
  comes to create or remove a `stack` record through this spec. The log
  line is one more kind in the scheduler's existing log and the claim gains
  no field: no persistent data store is added, moved or reclassified.

## 4. Interfaces and files

The scheduler and the stage prompts are sensitive paths; the files the
implementation changes or adds are these.

- `tools/scheduler/src/chain/review-record.ts`: the stacked text, what the
  base brought in, the mode and its reasons (AC-1 to AC-4, AC-6).
- `tools/scheduler/src/chain/driver.ts`: the stacked claim's record, the
  train ahead and the titles handed to the preparation of a review, in the
  input and in the check of a kept run's result, and the log line (AC-1,
  AC-3, AC-8, AC-9).
- `tools/scheduler/src/chain/own-patch.ts`: the reading of the train ahead
  from the claims, if it is placed beside the other readings of a stack
  (AC-3).
- `tools/scheduler/src/`: any other source of the scheduler the change
  reaches, such as the GitHub client for a title. The machine's review case
  is not changed (AC-8).
- `agents/stages/review.md`: the line above the placeholder, the added
  sentences and the last sentence of the re-review paragraph (AC-7).
- `tools/scheduler/test/`: the tests of section 5, with their fixtures and
  helpers. The test that pins what changes:
  `tools/scheduler/test/review-record-schema.test.ts` asserts the line above
  the placeholder with its `(none)`, and takes the new line (AC-7); its
  other phrases stay true. Tests that gain cases:
  `tools/scheduler/test/review-record.test.ts` (AC-2 to AC-4, AC-6),
  `tools/scheduler/test/driver-review-record.test.ts` (AC-1, AC-3, AC-6,
  AC-8, AC-9), `tools/scheduler/test/merge-freshness.test.ts` (AC-5) and the
  helper `tools/scheduler/test/helpers/stacked-repo.ts`.

The searches for spec 403's tests (AC-7 to AC-9) and for the prompt's
sentences found no other assertion this change makes false: a claim that is
not stacked gets today's text, mode and log line (AC-1), and the sentences
the other prompt tests read stay.

No persistent data store changes (AC-10), so the recovery catalog and its
register are not touched.

## 5. Verification

Tests that `pnpm test` runs, so CI's required `test` check carries them;
they live under the test directory section 4 names.

- AC-1: a stacked claim whose `mainUpdate` also names the bound head gets
  the stacked text and no `main-update-review` line; the same claim with
  the record naming another head gets the text of spec 403 AC-7; a
  conversation turn gets none.
- AC-2, AC-3: on the stacked repository with a commit on `main` between A
  and `main_sha`, the text holds `before`, B, `#<base_pr>` with its title,
  H, `main_sha`, the word for an unchanged and for a changed patch, the
  commit's short sha and subject, the name-status line of a file the pull
  request ahead changed, and the mode as its last line, in the order of
  AC-2. With a claim ahead that is itself stacked, both pull requests are
  named, nearest first; with the claim ahead missing, `#<base_pr>` is named
  and the line saying the rest could not be read follows; a title read that
  throws gives `(title not read)` and the same mode.
- AC-4: each `full` reason is produced by its case and named in the mode
  line: a rescue run, `patch_unchanged: false`, a path under `agents/`
  brought in by the base, the issue's spec file brought in by the base,
  lists longer than the cut, a record on another head, a record with
  `changes_requested`, and a record of another profile; with none of them
  the mode is `scoped`. A long title does not change the mode.
- AC-5: the three cases of the criterion, on the stacked repository.
- AC-6, AC-8: on a stacked claim with a sensitive own patch and both
  records approved on `before`, the normal and the security run each have
  the stacked text with `Mode: scoped` and a `re_review` from their own
  record; a scoped security result that leaves out a recorded criterion is
  a failed review run, also when the run was kept; a well-formed one
  replaces `security_review_record`; in a `full` mode the security run has
  no `re_review`.
- AC-7: the prompt test renders `agents/stages/review.md` without
  `main_update` and finds the new line followed by `(none)`, and with it
  finds the text, the phrases `stacked update` and
  `approved and not yet merged`, and the phrases it asserts today.
- AC-9: the log of the driver test has one `stacked-update-review` line per
  pass with the fields of the criterion.

By reading, the review checks on the diff it is handed that the review case
of tools/scheduler/src/chain/machine.ts is unchanged (AC-8), that no source
file assigns or removes a `stack` record (AC-10), that the prompt's other
sentences are unchanged (AC-7), and that the marks of the status line are
on the criteria named.

## 6. Open decisions

None.
