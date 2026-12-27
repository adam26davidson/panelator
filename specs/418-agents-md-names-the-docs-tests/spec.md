# 418. `AGENTS.md` names the three tests that `pnpm test:docs` runs

Status: written 2026-12-24 from the delivery-system design for issue #1116.
A spec derived from its parent design needs no maintainer approval
(delivery-system design section 11). It marks one unit of a landed spec,
[167-docs-only-diff-runs-docs-checks](../167-docs-only-diff-runs-docs-checks/spec.md):
AC-3 (by AC-1). Spec 167 is built (issue #360 is closed), so the mark is
plain and this spec's build carries out the amendment.
Not a correction of a landed spec (spec 200): spec 167 AC-3 gives the
paragraph of `AGENTS.md` word for word, and this spec changes one sentence
of it.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design); `AGENTS.md` (its statement that agents change the file through
an ordinary reviewed PR);
[167-docs-only-diff-runs-docs-checks](../167-docs-only-diff-runs-docs-checks/spec.md)
AC-3 (the paragraph this spec changes) and AC-6 (the test block that holds
the scripts and the rule in step);
[250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md)
AC-7 (the third file of `test:docs`).

## 1. Goal

The paragraph of `AGENTS.md` on a documentation-only diff begins:

> A diff that is documentation only runs `pnpm test:docs` instead of
> `pnpm test`, wherever this file, a stage prompt or a profile asks for
> `pnpm test`: it runs the design-tree and spec checks, the only tests that
> read those files.

Since spec 250 AC-7 the root `package.json`'s `test:docs` script runs three
files: `tools/scheduler/test/design-tree.test.ts`,
`tools/scheduler/test/spec.test.ts` and
`tools/scheduler/test/stages.test.ts`, the last because it reads the real
`specs/README.md` (spec 250 section 1). Spec 250 AC-9 changed another
sentence of the paragraph and nothing else in `AGENTS.md`, so the first
sentence still names two of the three tests and calls them the only ones.

This spec makes the sentence name what the script runs, and has a test keep
the two in step, so that a file added to `test:docs` later cannot leave the
sentence behind again.

**The sentence claims no completeness.** *(agent's call)* The issue
proposes "the design-tree, spec and stages tests, the tests that read those
files". That wording still says that no other test reads the files of a
documentation-only diff, and on `main` one does:
`tools/scheduler/test/quota-capacity-replay.test.ts` reads
`specs/363-window-capacity-keeps-its-evidence/replay-input.md` and
`specs/363-window-capacity-keeps-its-evidence/replay.md`, both in the
documentation-only set, and is not in `test:docs`. So the new sentence says
of the three tests only that they read those files ("which read those
files"), which is true on `main` and stays true whatever is decided about
that fourth test. Whether `test:docs` should run it is a separate question
(section 2).

## 2. Out of scope

- The `test:docs` script, the `test` script and every other line of the
  root package.json: unchanged. Adding `quota-capacity-replay.test.ts` to
  `test:docs`, or moving what it reads out of the documentation-only set,
  is not decided here; the spec stage recorded it as a finding. When a file
  is added to the script, the test of AC-2 fails until the sentence names
  it.
- The definition of a documentation-only diff, what CI runs, and every other
  sentence of `AGENTS.md`: unchanged.
- The stage prompts under agents/, spec 250's text and the `## Children`
  bullet of spec 167 in the delivery-system design (it describes spec 167 as
  written; the mark on spec 167 AC-3 points here).
- Spec 250 AC-9 gets no mark: the sentence it gives word for word is kept,
  and its "Nothing else in `AGENTS.md` changes" bounded that spec's own
  build.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch.

- AC-1. Amended by [557-docs-tests-cover-every-docs-reader](../557-docs-tests-cover-every-docs-reader/spec.md) AC-2: the sentence names the five tests of `test:docs`, "it runs the design-tree, spec, stages, quota-capacity-replay and text-diffed-files tests, which read those files". **The sentence names the three tests.** Given `AGENTS.md`, then the
  first sentence of the paragraph of spec 167 AC-3 reads, word for word:

  > A diff that is documentation only runs `pnpm test:docs` instead of
  > `pnpm test`, wherever this file, a stage prompt or a profile asks for
  > `pnpm test`: it runs the design-tree, spec and stages tests, which read
  > those files.

  The words "it runs the design-tree and spec checks, the only tests that
  read those files" replaced by "it runs the design-tree, spec and stages
  tests, which read those files" are the whole change: the paragraph's other
  three sentences (the definition of a documentation-only diff, the sentence
  of spec 250 AC-9 and the sentence of spec 263 AC-12) and every other
  paragraph of `AGENTS.md` are as on `main`. The line wrapping of the
  paragraph is the implementation's choice.

- AC-2. **A test holds the sentence and the script in step.** Given the
  `describe` block "a documentation-only diff runs the documentation checks
  (spec 167)" of `tools/scheduler/test/workspace-config.test.ts`, then it
  has one more test, titled "names in AGENTS.md the tests that test:docs
  runs (spec 418 AC-2)", which:
  1. reads the root `package.json`'s `test:docs` script and takes the file
     arguments after the prefix `vitest run --project tests `, as the
     block's second test does;
  2. takes each file's name, without its directories and without the ending
     `.test.ts` (on `main`: `design-tree`, `spec`, `stages`), and builds the
     list of names in the script's order: every name but the last joined
     with a comma and a space, then the word "and" between spaces, then the
     last name (on `main`: "design-tree, spec and stages");
  3. expects `AGENTS.md`, with every run of white space replaced by one
     space, to contain `it runs the <names> tests, which read those files.`
     with `<names>` that joined list (on `main`'s script: "it runs the
     design-tree, spec and stages tests, which read those files.").

  The block's four existing tests are unchanged. Given `AGENTS.md` as on
  `main` before this change, then the new test fails, because the file does
  not contain that string. Given a fourth file added to the `test:docs`
  script and `AGENTS.md` not edited, then the new test fails. Given AC-1 and
  the script as on `main`, then `pnpm test` passes.

## 4. Interfaces and files

The implementation PR changes two files and adds none:

- `AGENTS.md` (sensitive path): the one sentence of AC-1.
- `tools/scheduler/test/workspace-config.test.ts` (sensitive path): one
  test added to the spec 167 block (AC-2).

Both are sensitive paths, so the implementation PR gets the security review
(spec 006 AC-9). Its criterion on the test wiring is the one in play: the PR
drops, skips and narrows nothing that `pnpm test` or `pnpm test:docs` runs;
it changes how `AGENTS.md` describes the second and adds one assertion to
the suite.

The tests that pin the changed text were searched for (the tests naming
spec 167 or spec 250, the tests that read `AGENTS.md`, and the literals of
the old sentence). No existing assertion becomes false:

- the spec 167 block asserts of `AGENTS.md` only four strings (the name of
  the documentation command, the git command of the definition, the clause
  of spec 250 AC-9 on what CI runs, and the rule to run the suite before
  claiming a task done), all in sentences this spec keeps;
- the spec 263 test in the test-affected package asserts the next paragraph
  and the paragraph's last sentence, both kept;
- the spec 046 and spec 409 tests in the scheduler's profiles test read
  other sentences and sections;
- no test holds "the design-tree and spec checks" or "the only tests that
  read those files".

So the only test file that changes is the one above, which gains AC-2's
test.

The spec PR itself adds this file, lists it under `## Children` in the
delivery-system design, and writes the mark on spec 167 AC-3.

## 5. Verification

- **A test in `pnpm test`.** The test of AC-2 runs in `pnpm test`. The
  implementation PR changes `AGENTS.md`, which is outside the
  documentation-only set, so CI's required `test` check runs the whole suite
  on it and carries the test.
- **The implement stage, once, before it edits `AGENTS.md`.** With AC-2's
  test added and `AGENTS.md` still as on `main`, the implement stage runs
  `pnpm exec vitest run --project tests tools/scheduler/test/workspace-config.test.ts`
  and reports in the pull request's description that the test titled "names
  in AGENTS.md the tests that test:docs runs (spec 418 AC-2)" fails and that
  the block's four other tests pass. The review reads that report as a
  claim; AC-2's test on the head and the reading checks below are what the
  criteria rest on.
- **The review, by reading.** In the worktree at the pull request's head,
  the first sentence of the paragraph in `AGENTS.md` is AC-1's, word for
  word, and the file holds neither "the design-tree and spec checks" nor
  "the only tests that read those files". In the pull request's diff, the
  change to `AGENTS.md` is AC-1's replacement of words and nothing else, and
  the change to `tools/scheduler/test/workspace-config.test.ts` adds AC-2's
  test and alters no existing test. The list of the files the pull request
  changes holds exactly `AGENTS.md` and
  `tools/scheduler/test/workspace-config.test.ts`.
- **The review, by reading AC-2's test.** It builds the expected string
  from the `test:docs` script's file arguments, not from a literal list of
  names, so that it fails when the script gains a file that the sentence
  does not name.

## 6. Open decisions

None.
