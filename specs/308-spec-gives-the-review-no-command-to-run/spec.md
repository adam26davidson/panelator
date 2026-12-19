# 308. The spec stage is told which stages have a shell, so a spec gives the review no command to run

Status: written 2026-12-19 from the delivery-system design for issue #643;
specs derived from that design need no maintainer approval (design section
11). Marks no earlier spec: no landed criterion says what the spec stage's
prompt tells it about the other stages' tools, and the paragraphs of the
prompt that earlier specs wrote stay as they are, in text and in order
(AC-2), so nothing is amended or superseded.
Not a correction of a landed spec (spec 200): the fix is a new paragraph in
a stage prompt and a new test, and no landed acceptance criterion asks for
either.
Class: tooling. Domain: backend *(agent's call, as in specs 196, 264 and
275: the work is one prompt and one test, both under the plan stage's
`backend` domain)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain has no human stops, so a stage's prompt is the only
instruction the stage gets), section 6.3 (reviewers run with a read-only
tool set) and section 10 ("Small work skips layers": a tooling spec hangs
directly off a top design);
[001-scheduler-core](../001-scheduler-core/spec.md) section 10 (a spec's
verification section);
[046-agents-md-conditions-pnpm-test-on-a-shell](../046-agents-md-conditions-pnpm-test-on-a-shell/spec.md)
AC-1 (the `AGENTS.md` sentence that says which sessions have a shell);
[300-read-only-stages-have-no-shell](../300-read-only-stages-have-no-shell/spec.md)
AC-1 (the plan, review and question-check stages have no shell tool on
Claude) and AC-4 to AC-6 (what the review is handed in its place);
[119-hardware-carrier-pcb](../119-hardware-carrier-pcb/spec.md) section 5
(the verification that showed the gap).

## 1. Goal

A spec's verification section says how each acceptance criterion is checked,
and often by whom. The spec stage writes it without being told what the
other stages can do. `agents/stages/spec.md` names no stage's tools: a
search of agents/stages/ for "shell" finds only `agents/stages/review.md`
("You have no shell and no `git`"), and the spec profile's instructions and
review criteria do not mention it either.

So a spec can hand the review a check the review cannot carry out. Spec 119
section 5 does: it gives the byte-identity check of its AC-1 "by the
implement stage and again by the review" as two `git ls-tree -r` commands,
and has `git diff --stat origin/main...HEAD` list the paths of its AC-8. In
the review of that spec's implementation (run
`427-review-1-20261204T043430`, pull request #563) both shell calls were
refused, and the review could take the two checks only from what the pull
request's description claimed. A statement in the description that a
command was run is a claim, not evidence (`agents/stages/review.md`), so the
second check the spec asked for did not happen.

At that time some reviews on Claude still got a shell command through; since
spec 300 none does. The plan, review and question-check stages run with
Read, Glob, Grep, and Write and Edit for their result file only. In place of
`git`, every review is handed the list of the files the pull request changes
and the pull request's whole diff as a file (spec 300 AC-4 to AC-6), beside
the description and the conclusion of each required check. A check such as
"the diff changes only these paths" is therefore still the review's to make,
by reading; a command for the review to run is not.

After this spec the spec stage's prompt says which stages have a shell, what
the review can read, and how to write a check that needs a command: as a
test, as a CI step, or as a command of the implement stage whose report the
review reads as a claim. A test holds the paragraph in the prompt.

### Decisions *(agent's call)*

- **The paragraph goes into the stage prompt, not the spec profile.** The
  spec profile's instructions are also rendered into the review of a spec
  PR, which writes no verification section. The stage prompt is read only by
  the stage that writes one, and the issue names it.
- **No new criterion for the review of a spec PR.** A criterion would turn
  every spec whose verification names a command without saying who runs it
  into a finding and a fix round. The cost of a miss is small and already
  bounded: `AGENTS.md` says a command a session without a shell could not
  run is not a missing verification, and the review says so in its result.
  The gap was that the spec stage did not know; the paragraph tells it. If
  specs still give the review commands after this, a criterion is the next
  step, in an issue of its own.
- **A command of the implement stage stays allowed, and is named as what it
  is.** Some checks can be made only once or only before the change (that a
  new test fails on `main`). They are useful and cannot be tests. The
  paragraph keeps them, says the review reads their report as a claim, and
  asks that no acceptance criterion rest on such a report alone.
- **Landed specs are not rewritten.** Spec 119 is built (issue #427 is
  closed), so no review will read its section 5 again, and a mark there
  would change nothing that runs. The same holds for every other built
  spec. A spec not yet built whose verification gives the review a command
  is judged as `AGENTS.md` says; when such a spec is revised for another
  reason, the paragraph applies to the revision (its last sentence).

## 2. Out of scope

- **Any other stage prompt, the profiles and `AGENTS.md`.** The review, plan
  and question-check prompts already say, or are covered by the `AGENTS.md`
  sentence that says, that the session has no shell. The plan stage writes
  its verification steps for the implement stage, which has a shell.
- **The review criteria for spec PRs** (agents/profiles/spec/review-criteria.md)
  and `specs/README.md`, whose second paragraph lists what the scheduler's
  gates enforce; this rule is not a gate.
- **The text of spec 119 and of every other landed spec**, as decided above.
- **The tools of any stage** (spec 300, spec 004) and what the review is
  handed. This spec describes them to the spec stage and changes none.
- **Every other paragraph of `agents/stages/spec.md`.** Only the lines of
  AC-1 are added.
- Changing the sensitive-path list, the security review criteria or
  instructions, or what routes a sensitive diff to the security review.

## 3. Acceptance criteria

- AC-1. **The spec prompt says who can carry out a verification.** Given
  `agents/stages/spec.md` on `main`, when the implementing PR merges, then
  the file holds the following paragraph, word for word, between the
  paragraph headed **The spec's field set.** (which ends "gets the design
  stage.") and the paragraph headed **Sensitive paths in section 4.**, with
  one blank line before it and one after it. Its lines may be wrapped
  differently, at no more than 100 characters as the rest of the file is;
  its words, its three list items, its backticks and its blank lines are as
  here:

  ```
  **Who carries out a verification.** The plan, review and question-check stages have no shell:
  they have Read, Glob and Grep, and write nothing but their result file. Only the spec, design,
  implement and fix stages can run a command. So the verification section gives the review no
  command to run (no `git`, `pnpm`, `gh`, build or script) and no check that only a command's
  output settles. Write a check that needs a command as one of these:

  - a test that `pnpm test` runs, so that CI's required `test` check carries it;
  - a step of a CI workflow;
  - a command for the implement stage, named there as the implement stage's, when it can be run
    only once or only before the change (that a new test fails on `main`, for example). The
    implement stage reports its output in the pull request's description, and the review reads
    that report as a claim, not as evidence. So no acceptance criterion rests on such a report
    alone: what it asks is also held by a test or is something the review can judge by reading.

  A check given to the review is one it does by reading. What it can read: the worktree at the
  pull request's head; the list of the files the pull request changes and the pull request's
  whole diff against its merge base with `main`, both handed to it by the scheduler; the pull
  request's description; and the conclusion of each required check. So "the diff changes only
  these paths" is a check the review makes on the list it is handed, and is written without a
  `git diff` for it to run. Where a check is not a test, say which stage carries it out. This
  holds in every mode in which you write or change a verification section.
  ```

  The paragraph holds no `{{...}}` placeholder.
- AC-2. **Nothing else in the prompt changes.** Given the implementing PR's
  diff of `agents/stages/spec.md`, then it holds only added lines: the
  lines of AC-1, the blank lines inside it included, and the one blank line
  that separates them from the paragraph after them. No line of the file is removed or changed, the front
  matter included, and the paragraphs **Marking superseded text.**, **The
  tests that pin what the spec changes.**, **The spec's field set.**,
  **Sensitive paths in section 4.** and **Pull request.** stand in that
  order as before, with the new paragraph between the third and the fourth.
- AC-3. **A test holds the paragraph.** Given `pnpm test` from the
  repository root, then one test in `tools/scheduler/test/stages.test.ts`,
  whose title names spec 308 AC-3, reads the spec prompt from
  `agents/stages/` as the file's other prompt tests read it, replaces every
  run of whitespace by one space, and asserts:
  - the headings `**The spec's field set.**`, `**Who carries out a
    verification.**` and `**Sensitive paths in section 4.**` each occur, in
    that order, and the new heading occurs exactly once;
  - the text between the new heading and `**Sensitive paths in section
    4.**` contains each of: "The plan, review and question-check stages have
    no shell"; "Only the spec, design, implement and fix stages can run a
    command"; "gives the review no command to run"; "a test that `pnpm test`
    runs"; "a step of a CI workflow"; "as a claim, not as evidence"; "A check
    given to the review is one it does by reading"; "say which stage carries
    it out";
  - that text does not contain `{{`.

  The test passes on the implementing PR and fails on `main` before the
  change (the heading is absent).
- AC-4. **The existing tests of the prompt pass unchanged.** Given every
  existing test that reads `agents/stages/spec.md`, when it runs after the
  change, then it passes with its text unchanged. In particular the test
  "spec.md marks answers, refers with Refs and never switches branches"
  still finds no `git checkout`, `git switch` or `git branch` in the prompt;
  the spec 275 AC-3 test still finds its paragraph between **The tests that
  pin what the spec changes.** and **The spec's field set.**; and the spec
  264 AC-5 test still finds its paragraph between **Sensitive paths in
  section 4.** and **Pull request.**
- AC-5. **Nothing else changes.** Given the implementing PR, then the files
  it changes are `agents/stages/spec.md`,
  `tools/scheduler/test/stages.test.ts` and the implementation's log under
  `dev-logs/`, and no other path: no other file under agents/, no file under
  tools/scheduler/src/, schemas/ or specs/, no `package.json` and no vitest
  configuration.

## 4. Interfaces and files

- `agents/stages/spec.md`: the added paragraph of AC-1. This file is a
  sensitive path (it lies under agents/, which agents/sensitive-paths.txt
  lists), so the implementing PR gets the security review. The change adds
  guidance on how a spec words its verification; it removes no instruction
  and gives no stage a tool, a path or a permission.
- `tools/scheduler/test/stages.test.ts`: one new test (AC-3). This file is a
  sensitive path (it lies under tools/scheduler/). The test only reads one
  prompt file; it changes no existing assertion.
- `dev-logs/`: the implementation's log.

No other sensitive path is changed. The spec PR lists this spec under
`## Children` of docs/delivery-system-design.md; the implementing PR does
not touch that file. Nothing here changes the sensitive-path list, the
security criteria, what routes a sensitive diff to the security review, that
both reviews must approve, that a sensitive path must be listed in the spec,
section 3 of the design, the charter, or any text marked as a maintainer
answer. No new network call, listener or shell execution; no secret is read
or written.

The tests that pin what this spec changes: this spec amends no criterion.
The one existing file it changes besides the test file is
`agents/stages/spec.md`. A search of every test file (those named with
.test. or .spec.) and of the test directories for that file's name and for
the ways the tests read it finds one file that reads it,
tools/scheduler/test/stages.test.ts, the file listed above. Its tests of the
spec prompt assert text the added paragraph neither removes nor contradicts
(AC-4): those that assert an absence look for `git checkout`, `git switch`
or `git branch`, "a user would notice", "next free number", "in `record`
mode." and a line about editing the issue body, none of which the paragraph
holds; the test that counts "Commit your work before you return a question"
(spec 304) still counts one; and the tests that slice a paragraph by its
heading (spec 264 AC-5, spec 275 AC-3) slice ranges the new paragraph lies
outside. The spec 017 AC-4 test, which wants "shell" in every sentence that
names `pnpm test`, reads the plan, review and question-check prompts and not
this one. So no existing test changes, and the one test file that gains an
assertion is the one listed above.

This spec writes no mark on another spec.

## 5. Verification

Following the paragraph this spec adds, each item says who carries it out.

- AC-1 to AC-3, by the test suite: the test of AC-3 runs in `pnpm test`, so
  CI's required `test` check carries it on the implementing PR.
- AC-1 and AC-2, by the review, reading: the pull request's diff of
  `agents/stages/spec.md` holds only added lines, they are the lines of
  AC-1 word for word and one separating blank line, and they stand between
  the two paragraphs AC-1 names.
- AC-3, by the implement stage, once: with the test written and the prompt
  not yet changed, `pnpm vitest run tools/scheduler/test/stages.test.ts`
  fails in the new test only; it says so in the pull request's description.
  The review reads that as a claim. The criterion does not rest on it: that
  the test fails on `main` follows from reading the test and the prompt on
  `main`, which does not hold the heading.
- AC-4, by the test suite: `pnpm test:affected` from the repository root
  passes on the implementing PR, run by the implement stage and reported
  with its output. The diff changes files under `agents/` and `tools/`, so
  it is not documentation only. By the review, reading: the diff removes or
  changes no line of `tools/scheduler/test/stages.test.ts`.
- AC-5, by the review, reading: the list of changed files it is handed
  names only the paths of AC-5.
- After the merge, as an observation and not a gate of the implementing PR:
  the `prompt.md` of the next spec run holds the paragraph.

## 6. Open decisions

None.
