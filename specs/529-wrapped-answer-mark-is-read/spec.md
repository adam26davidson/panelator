# 529. A maintainer-answer mark wrapped across a line break is read by the scheduler's mark checks, and the stages write it on one line

Status: written 2026-12-27 from the delivery-system design for issue #1603;
specs derived from that design need no maintainer approval (design section
11). It marks no earlier spec. Spec 006 AC-18 asks that a run recording an
answer carry the mark `(maintainer answer, question #<id>)` in its own
commits, and that an edited ADR stay in scope while its added lines carry a
verified mark; it does not say that the mark must sit on one line. This spec
says how a mark that prose wrapping broke across two lines is read, and adds
to the spec and fix prompts that the mark is written unbroken. What spec 006
AC-18 and spec 121 AC-3 decide (which answers are recorded, where, and that a
run without the mark fails) is unchanged.

Class: bug. Domain: backend.

Parent: docs/delivery-system-design.md

Derives from: [delivery-system design section 4](../../docs/delivery-system-design.md)
(answers are recorded before the chain continues) and
[spec 006 AC-18](../006-no-human-stops/spec.md).

## 1. Goal

The scheduler decides whether a run recorded a maintainer answer by finding
the mark `(maintainer answer, question #<id>)` in the lines the run added.
Three checks in `tools/scheduler/src/chain/driver.ts` read those lines one at
a time: `carriesMarks` (the failure `result: answer not marked`),
`recordsAnswer` (the failure `result: answer not recorded under
docs/decisions/`), both through `marksAll`, and `verifiedDecisionFiles`
(through the regular expression `MARKED`), which keeps an edited ADR in an
issue PR's scope. Documentation prose is wrapped at a fixed width, and a wrap
can fall inside the mark, with `(maintainer` ending one line and
`answer, question #<id>)` starting the next. Such a mark reads correctly and
is invisible to the three checks. Three marks on `main` are wrapped in this
way: in `docs/product-spec.md` (the answer recorded for #905, at lines 91-92),
in `docs/design-tree.md` (the launch-order entry) and in
`docs/decisions/0020-aws-scale-cloudfront-scope.md` (lines 29-30).

After this spec:

- the three checks read the marks in each file's added text with one line
  break, and the spaces or tabs around it, allowed between the mark's words,
  so a wrapped mark counts as the same mark on one line does;
- the spec and fix stage prompts tell the stage to write the mark on one
  line, so that the other readers of the mark (people searching the
  repository, the review agents, the cited-answers list) find it too.

The wrapped marks already on `main` need no edit and get none.

## 2. Out of scope

- Editing any existing mark, including the three wrapped ones named above.
  `docs/product-spec.md`, `docs/design-tree.md` and the ADRs are not changed.
- The cited-answers list of the review input (`answeredQuestions` and its
  pattern `CITED`, which reads `question #<id>` one added line at a time), and
  `marksIn` in `tools/recovery/src/hosting-export.ts`. The issue asks about
  the checks that decide whether a run recorded an answer; these readers stay
  as they are, and the prompt sentence of AC-5 keeps new marks readable by
  them.
- A mark broken by anything other than spaces, tabs and one line break: a
  blank line (two line breaks), a block-quote `>` or a list marker at the
  start of the continuation line, a break inside `#<id>`, or a missing or
  changed word or comma. None of these is read as a mark.
- Which answers must be marked, where they are recorded, and the failure
  reasons' wording: these stay as spec 006 AC-18 and spec 121 AC-3 say.
- The stage prompts other than `agents/stages/spec.md` and
  `agents/stages/fix.md`, the profiles and the review criteria.

## 3. Acceptance criteria

- AC-1. **One reading of the mark.** Given a text, when the scheduler looks
  for the mark of answer `<id>` in it, then it finds `(maintainer`, `answer,`,
  `question` and `#<id>)` in that order, with each pair of neighbouring words
  separated by either one or more spaces or tabs, or by one line break (`\n`,
  optionally preceded by `\r`) with any number of spaces or tabs before and
  after it, and nothing else. `<id>` is a run of decimal digits followed
  directly by `)`. A text with two line breaks between two of the words, with
  any other character between them (such as `>` or `-`), or with a line break
  inside `#<id>`, holds no mark. The reading is in a new module
  `tools/scheduler/src/chain/answer-marks.ts`, which exports
  `markIds(text: string): number[]` (the ids of every mark in the text, each
  once, in ascending order) and `hasMark(text: string, id: number): boolean`.

- AC-2. **Added text, per file and per hunk.** Given the output of
  `git diff --unified=0` that `ownDiffUnified0` returns, when the scheduler
  builds the added text it reads marks in, then it builds one text per file:
  the added lines of each hunk joined by `\n`, and the hunks of the file
  joined by `\n\n`, so that a mark is read across a line break between two
  added lines that are neighbours in the new file, and never across two hunks
  or two files. A file is named by its `+++ ` header as `addedLinesByFile`
  names it (the `b/` prefix removed, a deleted file `/dev/null` skipped), and
  each `@@` line starts a new hunk. The function is
  `addedTextByFile(diff: string): Map<string, string>` in
  `tools/scheduler/src/chain/answer-marks.ts`. `addedLinesByFile` and its
  other callers are unchanged.

- AC-3. **The record checks read the added text.** Given a spec run or a fix
  run that has answers still to record (`recordIds`), when `carriesMarks`
  decides whether the run's own commits (`<start>..HEAD`) carry the mark of
  every such answer, then each id counts as carried when `hasMark` finds its
  mark in the added text of at least one file of that range. When
  `recordsAnswer` decides the same for a recording fix, then each id counts
  when `hasMark` finds it in the added text of at least one file the branch
  adds under `docs/decisions/`, and the check still fails when the branch adds
  no such file. So a run whose only mark of an answer is wrapped across two
  added lines passes the check, and a run whose mark is missing, or split
  across two hunks or two files, fails with `result: answer not marked` or
  `result: answer not recorded under docs/decisions/` as before.

- AC-4. **The ADR scope rule reads the added text.** Given an issue PR whose
  diff edits an ADR under `docs/decisions/` on `main`, when
  `verifiedDecisionFiles` decides whether the ADR stays in the plan's scope,
  then it takes the ids from `markIds` over that file's added text, and the
  ADR stays in scope when one of them is verified for the issue, as before.
  A mark wrapped across two added lines of the ADR counts.

- AC-5. **The stages write the mark unbroken.** Given the spec stage prompt
  `agents/stages/spec.md` and the fix stage prompt `agents/stages/fix.md`,
  when a stage reads the paragraph that tells it to carry the mark (the
  paragraph **Marking recorded answers.** in the spec prompt, and the
  paragraph on recording the answer as an ADR in the fix prompt), then that
  paragraph also says: "Write the mark on one line, with no line break inside
  it, also where the prose around it is wrapped: a person or a tool that
  searches for it reads one line at a time." Nothing else in either prompt
  changes.

## 4. Interfaces and files

The implementation adds or changes these files; tools/scheduler/ and agents/
are sensitive paths, so each file the implementation touches there is named:

- `tools/scheduler/src/chain/answer-marks.ts` (new): `markIds`, `hasMark` and
  `addedTextByFile` (AC-1, AC-2).
- `tools/scheduler/src/chain/driver.ts`: `carriesMarks`, `recordsAnswer` and
  `verifiedDecisionFiles` read the added text through the new module (AC-3,
  AC-4); a driver helper runs `ownDiffUnified0` and passes its output to
  `addedTextByFile`. `MARKED`, `answerMark` and `marksAll` are removed or
  replaced when nothing else uses them. `addedLinesByFile`, `answeredQuestions`
  and `CITED` are unchanged.
- `agents/stages/spec.md` and `agents/stages/fix.md`: the sentence of AC-5.
- `tools/scheduler/test/answer-marks.test.ts` (new): the unit tests of AC-1
  and AC-2.
- `tools/scheduler/test/driver-wrapped-marks.test.ts` (new): the driver tests
  of AC-3 and AC-4, built on the existing helpers of
  tools/scheduler/test/helpers/driver-harness.ts, which is read and not
  changed.
- `tools/scheduler/test/stages.test.ts`: gains the assertion of AC-5.

The tests that pin the changed checks were searched for (`answer not marked`,
`answer not recorded`, `verifiedDecisionFiles`, `Task 6`, and the mark's
text in the tests of tools/scheduler/): the hits in
tools/scheduler/test/driver-1.test.ts and tools/scheduler/test/driver-2.test.ts
use marks on one line, or no mark, and their outcomes stay as they are, so
neither file changes. The tests that read the two prompts
(tools/scheduler/test/stages.test.ts `fix.md marks a recorded ADR` and
`spec.md marks answers, ...`, and tools/test-affected/test/wiring.test.ts)
assert text that AC-5 keeps; only the new assertion is added.

No persistent data store is added, moved or reclassified.

## 5. Verification

Tests that `pnpm test` runs, so that CI's required `test` check carries them:

1. `tools/scheduler/test/answer-marks.test.ts` (AC-1, AC-2), with marks
   written for answer id 555:
   - a mark on one line: `markIds` gives `[555]` and `hasMark(text, 555)` is
     true;
   - the mark wrapped at each of its three word gaps in turn (a line break
     after `(maintainer`, after `answer,` and after `question`), each with
     the continuation line indented by two spaces, and one with `\r\n`: each
     is found;
   - two marks of different ids in one text, one of them wrapped:
     `markIds` gives both ids in ascending order;
   - the words separated by a blank line, by `\n> `, or with the line break
     inside the id (`#55` then `5)`), and the text with `answer` without its
     comma: no mark is found;
   - `addedTextByFile` over a two-file `--unified=0` diff: a mark wrapped
     across two added lines of one hunk is found in that file's text; a mark
     whose first half ends one hunk and whose second half starts the next
     hunk of the same file is not found; a mark split between the last added
     line of one file and the first of the next is found in neither; a
     deleted file has no entry.
2. `tools/scheduler/test/driver-wrapped-marks.test.ts` (AC-3, AC-4):
   - a spec stage with answer 555 to record whose spec PR adds the mark only
     wrapped across two lines passes the mark check (the history holds no
     `answer not marked` and `recordIds` is empty afterwards), and the same
     run with the mark split across two hunks fails with
     `spec attempt 1 failed: result: answer not marked`;
   - a recording fix whose new ADR carries the mark only wrapped across two
     lines moves on to `verify`, and does not fail with
     `result: answer not recorded under docs/decisions/`;
   - a fix on an issue PR that edits an ADR on `main` and adds a wrapped mark
     of an answer logged for the issue keeps the ADR in scope (the stage
     moves to `verify`), while the same edit with the mark of an answer not
     logged for the issue is reported outside the plan's file scope.
3. `tools/scheduler/test/stages.test.ts` (AC-5): both `agents/stages/spec.md`
   and `agents/stages/fix.md` match
   `/Write\s+the\s+mark\s+on\s+one\s+line,\s+with\s+no\s+line\s+break\s+inside\s+it/`,
   a pattern that tolerates the prompts' own line wrapping.

The implement stage runs the new test files on the tree before its change to
the source and reports in the pull request's description that the wrapped
cases fail there (a claim the review reads, not evidence; the tests above
hold the behaviour).

The review checks by reading that the list of files the pull request changes
holds only the files of section 4, and that no line of
`docs/product-spec.md`, `docs/design-tree.md` or any file under
docs/decisions/ changes.

## 6. Open decisions

None.
