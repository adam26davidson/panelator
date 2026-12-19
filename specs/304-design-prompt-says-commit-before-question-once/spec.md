# 304. The design stage's prompt says "Commit your work before you return a question" once

Status: written 2026-12-19 from the delivery-system design for issue #641;
specs derived from that design need no maintainer approval (design section
11). Marks no earlier spec: no landed criterion says how often the design
prompt carries the sentence (spec 029 section 5 only names "the question
rules of the spec stage" among what `agents/stages/design.md` holds, and
spec 011 section 5 asks for the sentence in the implement, fix and spec
prompts), so nothing is amended or superseded.
Not a correction of a landed spec (spec 200): the fix is an edit to a stage
prompt and a new test, and no landed acceptance criterion asks for either.
Class: tooling. Domain: backend (the work is under `agents/` and `tools/`,
both sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 4 (the chain has no human stops, so a stage's prompt
is the only instruction the stage gets);
[011-asking-stage-keeps-its-work](../011-asking-stage-keeps-its-work/spec.md)
section 5 (the sentence, "commit your work before you escalate; it is kept,
and your resumed run continues from it", in the prompts of the stages that
ask);
[029-design-stage](../029-design-stage/spec.md) section 5 (the design
stage's prompt carries the question rules of the spec stage; its build wrote
the sentence twice);
[136-design-stage-is-told-the-request-rule](../136-design-stage-is-told-the-request-rule/spec.md)
section 2 (the repeated sentence, left out of that spec's scope and recorded
as a finding).

## 1. Goal

`agents/stages/design.md` holds this line twice, as line 107 and line 109 on
`main` at `254a404b`, with one blank line between them:

```
Commit your work before you return a question: it is kept, and your resumed run continues from it.
```

Line 107 is the last line of the paragraph that says which questions the
design stage may return (it starts "In short: that a user could notice a
change does not make it a product decision."). Line 109 stands alone as a
paragraph of its own, before the paragraph headed **Follow-up.**
`agents/stages/spec.md`, whose question rules the design prompt copies (spec
029 section 5), holds the line once, as the last line of the same paragraph.

The build of spec 029 wrote both lines in the commit that added the file
(`cc56a288`). Nothing reads the sentence in `design.md`: the test that pins
it, in tools/scheduler/test/stages.test.ts, checks the implement, fix and
spec prompts only (spec 011). The spec stage for issue #287 and the
implement stage for issue #264 each noticed the repeat; the filer confirmed
it.

The repeat does no harm to a run, since the stage is told the same thing
twice. It costs every reader of the prompt a moment to check that the two
lines do not differ, and it would let an edit change one copy and leave the
other.

After this spec the design prompt holds the line once, where the spec prompt
holds it, and a test holds both prompts to one copy.

**Why a test and not only the edit.** *(agent's call)* The sentence is the
only instruction that makes a design run commit before it asks, and the
scheduler keeps the work only when it is committed (spec 011). No test would
fail today if an edit removed both copies from `design.md`, and none failed
when the build wrote two. One assertion that counts the sentence covers both
mistakes. The alternative, the edit alone, leaves the design prompt the one
asking stage's prompt whose copy of the sentence nothing checks.

## 2. Out of scope

- **The sentence's words, and what the scheduler does with committed work**
  (spec 011, spec 015 and the specs that amend them): unchanged.
- **The other stage prompts.** `agents/stages/spec.md` holds the sentence
  once and `agents/stages/implement.md` and `agents/stages/fix.md` hold
  their own variant once ("Commit your work before you escalate"); none of
  them changes. A search of every file under agents/stages/ and
  agents/profiles/ for a line of more than 40 characters that a file holds
  twice finds only this one.
- **The rest of `agents/stages/design.md`.** Only the lines of AC-1 change.
- **The existing test of the sentence** (the spec 011 AC-4 test, which
  checks the implement, fix and spec prompts): it keeps its text.
- Changing the sensitive-path list, the security review criteria or
  instructions, or what routes a sensitive diff to the security review.

## 3. Acceptance criteria

- AC-1. **The design prompt holds the sentence once.** Given
  `agents/stages/design.md` on `main`, when the implementing PR merges, then
  the second copy of the line quoted in section 1 (the one that stands alone
  as a paragraph) and one of the two blank lines around it are removed, and
  no other line of the file changes. The file then holds the line exactly
  once, as the last line of the paragraph that starts "In short: that a user
  could notice a change does not make it a product decision.", directly
  after the line "the three kinds comes back to you in `decide` mode.", and
  followed by exactly one blank line and then the paragraph headed
  **Follow-up.**, as `agents/stages/spec.md` holds it at the end of the same
  paragraph. The line numbers of section 1 are those of `main` at
  `254a404b`; where a later merge has moved the two lines, the
  implementation finds them by their text.
- AC-2. **A test holds the spec and design prompts to one copy.** Given
  `pnpm test` from the repository root, then one test in
  `tools/scheduler/test/stages.test.ts`, whose title names spec 304 AC-2,
  runs once for `spec` and once for `design`, reads the prompt from
  `agents/stages/` as the file's other prompt tests read it, and asserts
  that the text `Commit your work before you return a question: it is kept,
  and your resumed run continues from it.` occurs in it exactly once. The
  test passes on the implementing PR. On `main` before the change its
  `design` case fails (two occurrences) and its `spec` case passes. It also
  fails, with the change made locally and not committed, when the sentence
  is removed from `design.md` altogether. No existing test of the file
  changes.
- AC-3. **The design prompt still renders.** Given the test "renderPrompt
  fills spec_path, design_problem and viewports, and NONE when absent" in
  `tools/scheduler/test/stages.test.ts`, and every other existing test that
  reads `design.md`, when they run after the change, then they pass
  unchanged: the removed line holds no `{{...}}` placeholder and no text
  another test asserts.
- AC-4. **Nothing else changes.** Given the implementing PR, when its diff
  is listed with `git diff --name-only origin/main...HEAD`, then it holds
  `agents/stages/design.md`, `tools/scheduler/test/stages.test.ts` and the
  implementation's log under `dev-logs/`, and no other path: no other file
  under agents/, no file under tools/scheduler/src/, schemas/ or specs/, no
  `package.json` and no vitest configuration.

## 4. Interfaces and files

- `agents/stages/design.md`: the two removed lines of AC-1. This file is a
  sensitive path (it lies under agents/, which agents/sensitive-paths.txt
  lists), so the implementing PR gets the security review. The change
  removes a repeated sentence; the prompt keeps one copy of it and every
  other instruction.
- `tools/scheduler/test/stages.test.ts`: one new test (AC-2). This file is a
  sensitive path (it lies under tools/scheduler/). The test only reads two
  prompt files; it weakens no existing assertion.
- `dev-logs/`: the implementation's log.

No other sensitive path is changed. The spec PR lists this spec under
`## Children` of docs/delivery-system-design.md; the implementing PR does
not touch that file. Nothing here changes the sensitive-path list, the
security criteria, what routes a sensitive diff to the security review, that
both reviews must approve, that a sensitive path must be listed in the spec,
section 3 of the design, or any text marked as a maintainer answer. No new
network call, listener or shell execution; no secret is read or written.

The tests that pin what this spec changes: a search of every test file
(those named with .test. or .spec.) and of the test directories for "Commit
your work" and for "return a question" finds one assertion, in
tools/scheduler/test/stages.test.ts (the spec 011 AC-4 test), which matches
the sentence in the implement, fix and spec prompts and does not read
`agents/stages/design.md`, so it stays true and keeps its text. The tests of
that file that read `agents/stages/design.md` (those of spec 063 AC-2, spec
067 AC-4, spec 121 AC-6, spec 146 AC-2 and spec 284 AC-3 and AC-4, and the
render test of AC-3 here) assert other text of the prompt and need no
change. No fixture or recorded prompt holds the sentence. The one test file
that gains an assertion is the one listed above.

This spec writes no mark on another spec.

## 5. Verification

- `pnpm test:affected` from the repository root passes on the implementing
  PR. The diff changes files under `agents/` and `tools/`, so it is not
  documentation only.
- `pnpm vitest run tools/scheduler/test/stages.test.ts` passes, and the
  implement stage checks locally that the new test's `design` case fails
  before the edit of AC-1 and with the sentence removed altogether, without
  committing either state, and says so in its result.
- `grep -c "Commit your work before you return a question" agents/stages/design.md`
  prints `1`, and so does the same command on `agents/stages/spec.md`.
- `git diff origin/main -- agents/stages/design.md` shows two removed lines
  (the sentence and a blank line) and no added line.
- `git diff --name-only origin/main...HEAD` lists only the paths of AC-4.
- Live check after deploy: the next design run's `prompt.md` contains the
  sentence once.

## 6. Open decisions

None.
