# 275. The spec stage searches for the tests that pin what its spec changes, and lists them in the interfaces and files section

Status: written 2026-12-15 from the delivery-system design for issue #544;
specs derived from that design need no maintainer approval (design section
11). It marks no text: no landed criterion changes. The paragraphs of the
spec stage's prompt that earlier specs wrote stay as they are, in text and in
order (AC-2); this spec adds one paragraph between two of them.
Class: tooling. Domain: backend *(agent's call, as in specs 196 and 264: the
work is one prompt and one test, both under the plan stage's `backend`
domain)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (agents resolve blockers: a spec the chain can build from without a
round lost to its file list) and section 10 ("Small work skips layers": a
tooling spec hangs directly off a top design);
[001-scheduler-core](../001-scheduler-core/spec.md) section 10 (the spec's
interfaces and files section);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
(the paragraph **Marking superseded text.**, which covers the earlier spec's
text and not its tests);
[196-spec-names-sensitive-paths-in-section-4](../196-spec-names-sensitive-paths-in-section-4/spec.md)
and
[264-section-4-backticks-only-paths-it-changes](../264-section-4-backticks-only-paths-it-changes/spec.md)
(how the section lists a sensitive file, its tests included, and that it
backticks only what the implementation changes);
[115-simulator-engine](../115-simulator-engine/spec.md) (the spec whose first
chain met the gap; its status line records the revision).

## 1. Goal

When a spec amends an earlier spec's criterion, or has the implementation
change a file that exists on `main`, the tests that assert the earlier
behaviour or the file's content have to change in the same implementation
PR. The plan stage takes its file scope from the spec, and the scope gate
admits a sensitive test file only when the spec's interfaces and files
section names it. So that section has to list those tests, and the spec is
the only place where they can be listed before an implement run is spent.

Nothing tells the spec stage to look for them. `agents/stages/spec.md` tells
it to mark the amended text (**Marking superseded text.**) and to name every
sensitive file with its tests (**Sensitive paths in section 4.**), but not
how to find a test it does not already know. Spec 115 was written from
`.github/workflows/ci.yml` and the app's source, and missed two:

- `tools/hil/test/workflows.test.ts`, which pins the step order of the CI
  job that spec 106 AC-7 describes. It is under the sensitive directory
  `tools/hil/`, the spec did not name it, the scope gate refused it twice
  and the review escalated. Its header comment reads "spec 106 AC-1, AC-7,
  AC-8", and it names `ci.yml`: a search for either finds it.
- `web/src/app/app.test.tsx`, which pins the Home page of spec 112 AC-7.
  The plan stage recorded it as a finding on both of its runs. The file
  names neither spec 112 nor the Home page's files: it imports
  `./router` and asserts what the rendered page says. A search for the
  spec's number or the changed file's name does not find it; a search for
  the page's copy, or for the tests that import the router, does.

Spec 115 was then revised so that its interfaces and files section lists the
test files its criteria change.

After this change the spec stage's prompt has a paragraph telling it to
search the repository's tests before it writes the interfaces and files
section: for the number of every earlier spec and criterion it amends, for
the name of every existing file it has the implementation change (and, for
a source file, the tests that import it), and for a literal a criterion
changes. It reads each hit and lists, in that section, each test file the
change makes fail or that must gain an assertion. A test pins the
paragraph's wording.

*(agent's call: the issue's fix direction names two searches, for the spec
and criterion number and for the file's name. The second of its own two
cases, `web/src/app/app.test.tsx`, is found by neither, as the bullet above
shows, so the paragraph adds the tests that import a changed source file and
the literal a criterion changes. Both serve what the issue asks, that the
section lists the tests that pin the change.)*

*(agent's call: the section lists the test files the change touches, not
every hit. The issue says "lists the hits"; `rg -l ci.yml tools/ web/` gives
twelve files on `main` today, most of which a given change to the workflow
leaves alone, and the scope gate reads every backticked path in the section
as listed (spec 264). So the stage reads each hit and lists those whose
assertions the change makes false or that must gain one.)*

## 2. Out of scope

- The spec review criteria (`agents/profiles/spec/review-criteria.md`), the
  spec profile's instructions, `specs/README.md`, and the plan, implement,
  fix and review stage prompts. The issue asks for the search where the spec
  is written. The plan stage already reports a file the spec does not cover
  (a `spec_gap` for a sensitive one, a finding otherwise), and stays the
  check behind the spec stage's search.
- Any change to the scope gate, the parser of the interfaces and files
  section, `agents/sensitive-paths.txt` or anything else under
  `tools/scheduler/src/`. What the gate admits stays as it is.
- A mechanical check that a spec's section lists the tests its change
  reaches. Whether a test's assertion becomes false is a judgement made by
  reading the test.
- Rewriting the interfaces and files section of specs already on `main`. A
  spec found to miss a test is corrected or revised as any other.
- The correction track: a `correction` verdict writes no spec, and the plan
  stage names the files of a correction.
- The text and order of every existing paragraph of `agents/stages/spec.md`
  (AC-2).

## 3. Acceptance criteria

- AC-1. **The spec stage is told to search for the tests and to list
  them.** Given `agents/stages/spec.md`, when it is read, then it holds a
  paragraph headed `**The tests that pin what the spec changes.**`, placed
  after the paragraph headed `**Marking superseded text.**` and before the
  paragraph headed `**The spec's field set.**`, that says, in substance:
  - why: a test that asserts what an earlier criterion asks, or the content
    or behaviour of a file the implementation changes, has to change in the
    implementation PR; the plan takes its file scope from the spec, and the
    scope gate admits a sensitive test file only when the interfaces and
    files section names it (the paragraph **Sensitive paths in section 4.**
    below it says in which form);
  - when: before writing the interfaces and files section, and again in any
    mode in which the run changes what the spec amends or which files its
    implementation changes;
  - the first search: for every criterion of an earlier spec that the spec
    amends or supersedes (every mark it writes), the earlier spec's number
    across the tests, for example `rg -n -i 'spec 106' -g '*.test.*'`, and
    then the criterion's number in the files that hit, because a test file
    often names the spec once, in a header comment, and after that only the
    criterion, as `(AC-7)` (the text contains the phrase "every criterion of
    an earlier spec that the spec amends or supersedes");
  - the second search: for every existing file the spec has the
    implementation change, the file's name, for example
    `rg -n 'ci\.yml' tools/ web/`, and, for a source file, the test files
    beside it and those that import it (the text contains the phrases "every
    existing file the spec has the implementation change" and "those that
    import it");
  - the third search: where a criterion changes a literal that a test could
    assert (a heading, a line of copy, a step's name, a count, an order),
    that literal;
  - where to search: the files named `*.test.*` and `*.spec.*` and the test
    directories of every part of the repository, such as `web/e2e/`, a
    crate's `tests/` and the `#[cfg(test)]` modules of Rust source, not only
    the package that holds the changed file, since the test of a file may
    live in another package (the test of `.github/workflows/ci.yml` is
    `tools/hil/test/workflows.test.ts`);
  - what to do with the hits: read each hit, and list in the interfaces and
    files section every test file that holds an assertion the spec's change
    makes false, or that must gain an assertion, as a backticked path
    written in full from the repository root, with the criterion that
    changes it; a hit that needs no change is not listed there (the text
    contains the phrases "Read each hit" and "in the interfaces and files
    section");
  - when nothing is found: when the spec amends a criterion or changes an
    existing file and the searches find no test to change, the section says
    so in one sentence.

  The paragraph names no placeholder `{{...}}`, so `renderPrompt` renders
  the prompt as before. Its two example commands are examples: the
  implementer may word the paragraph otherwise, as long as each point above
  is said and the quoted phrases are present.
- AC-2. **Nothing else in the prompt changes.** Given the implementation
  PR, when `git diff origin/main...HEAD -- agents/stages/spec.md` is read,
  then it holds added lines only, all of them the paragraph of AC-1 and the
  blank line that separates it: the front matter, every other paragraph and
  their order are as on `main`. In particular the paragraph
  `**Sensitive paths in section 4.**` still follows
  `**The spec's field set.**` directly (spec 196 AC-1) and is still followed
  by `**Pull request.**` (the slice the spec 264 AC-5 test reads). Given the
  tests of `tools/scheduler/test/stages.test.ts` that exist on `main`, when
  they run against the changed prompt, then each passes unchanged; so the
  new paragraph holds none of the texts those tests refuse in the prompt (among
  them a `git checkout`, `git switch` or `git branch` command, "a user would
  notice", `` in `record` mode. `` and "next free number").
- AC-3. **A test pins the wording.** Given
  `tools/scheduler/test/stages.test.ts`, when it runs, then a test in the
  `describe` block that holds the spec 264 AC-5 test, whose title names
  spec 275 AC-3, asserts that, with runs of whitespace in the prompt
  collapsed to one space:
  - `agents/stages/spec.md` contains the headings
    `**Marking superseded text.**`,
    `**The tests that pin what the spec changes.**` and
    `**The spec's field set.**` in that order;
  - the text from the second of those headings to the third contains each
    of "every criterion of an earlier spec that the spec amends or
    supersedes", "every existing file the spec has the implementation
    change", "those that import it", "Read each hit" and "in the interfaces
    and files section";
  - that text contains no `{{`.

  Removing any one of the five phrases from the paragraph, or moving the
  paragraph after `**The spec's field set.**`, fails it. The test of
  "every committed prompt renders with a full StageInput" passes as on
  `main`.

## 4. Interfaces and files

- `agents/stages/spec.md`: the paragraph of AC-1, between the paragraphs
  **Marking superseded text.** and **The spec's field set.**
- `tools/scheduler/test/stages.test.ts`: the test of AC-3, added; no
  existing test in the file changes (AC-2).

No source file changes, and no new interface. The two bullets above are the
only backticked paths in this section, so the scope gate admits exactly
those files. Both are under sensitive directories (agents/ and
tools/scheduler/, per agents/sensitive-paths.txt), so the security review
runs on the implementation PR. This spec changes nothing that decides that a
sensitive diff gets the security review, that both reviews must approve, or
that a sensitive path must be listed in the spec, and nothing in the
charter, a protected maintainer decision, the sensitive-path list or the
security criteria.

The searches of AC-1, made for this spec on main at 649c173f. It amends no
criterion. It changes one existing file other than a test, the spec stage's
prompt. The tests that read that prompt and assert on its text are in four
files of the scheduler's test directory: the stages test file listed above
and three further ones. contacts.test.ts reads the prompt of each stage it
names, spec among them, and asserts phrases of the paragraph Reach of the
App's token; mentions.test.ts reads every .md file of agents/stages/ and
requires its Mentions paragraph, with the mention-accounts placeholder and
github-mention; prices.test.ts reads each prompt's front matter and requires
a price for every Claude model it names. All four build the prompt's path
from the directory and the stage's or file's name, so the search that finds
them is the one for the readers of the directory agents/stages/ and not the
one for the file's name. The scheduler's e2e and
loop harnesses also load every stage definition and render every prompt, and
assert nothing about this prompt's text. The three further tests and the existing
tests of the stages test file assert the front matter, phrases and paragraphs
this spec leaves in place, or slices of the prompt that this spec's paragraph
lies outside of (AC-2), so none of them changes and no other test file is
listed.

## 5. Verification

- `pnpm test:affected` from the repository root passes, running the AC-3
  test with the other tests of `tools/scheduler/test/stages.test.ts` and the
  scheduler package's typecheck (the diff touches `agents/` and `tools/`, so
  by `AGENTS.md` it is not documentation only).
- `git diff --name-only origin/main...HEAD` on the implementation branch
  lists only the two files of section 4, and the diff of
  `agents/stages/spec.md` holds added lines only (AC-2).
- Check of AC-3, once, by the implementer, reported in the PR body: with
  "Read each hit" temporarily removed from the new paragraph, the AC-3 test
  fails; the change is reverted before commit.

## 6. Open decisions

None.
