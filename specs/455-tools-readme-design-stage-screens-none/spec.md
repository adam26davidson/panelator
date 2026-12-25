# 455. `tools/README.md` says which UI-domain spec starts the design stage: one that names screens, not one that says `Screens: none`

Status: written 2026-12-25 from the delivery-system design for issue #1270;
specs derived from that design need no maintainer approval (design section
11). Marks no other spec: no criterion of an earlier spec asks anything of
the sentence this spec changes (section 1).
Class: tooling. Domain: backend *(agent's call: the work is one document
under `tools/`, which the plan stage's `backend` domain holds, as it held
the documents of
[spec 273](../273-ui-domain-spec-declares-no-screens/spec.md))*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 4 (`needs-design` is work for an agent: the design stage produces
the design artifacts), 9 ("Design first") and 10 ("Small work skips
layers": a tooling spec hangs directly off a top design);
[273-ui-domain-spec-declares-no-screens](../273-ui-domain-spec-declares-no-screens/spec.md)
AC-3 (the UI design gate passes a spec that declares no screens) and AC-4
(such a spec's chain has no design stage);
[029-design-stage](../029-design-stage/spec.md) AC-1 (a failing UI design
gate starts the design stage) and section 4 (`tools/README.md` describes
the stage).

## 1. Goal

The section "The design stage" of `tools/README.md` opens with this
sentence:

> A `web-ui` or `widget` spec on `main` without its design artifacts (three
> renders per named screen and a story or token prototype) starts the
> `design` stage (`agents/stages/design.md`, strong tier) instead of parking
> the issue.

It was true when spec 029 wrote it. Since spec 273 was built it is wrong for
one kind of spec: a `web-ui` or `widget` spec whose UI design section says
`Screens: none` has no design artifacts, passes the UI design gate with no
design files (`uiDesignGate` returns its pass when `uiNoScreens` is true,
spec 273 AC-3) and its chain has no design stage (spec 273 AC-4). A reader
of the section who meets such a spec expects a design run that never comes,
or takes the missing `design/` for a fault.

Spec 273 changed `specs/README.md`, the spec prompt and the spec review
criteria, and its section 4 names no other document, so its build left
`tools/README.md` as it was. No criterion of spec 273 or of spec 029 asks
anything of this sentence (spec 029 names the file in its section 4 only,
for "the design package and the stage"), so the fix is not a correction of
either and gets this spec.

This spec limits the sentence to a spec that names screens and adds one
paragraph to the section for the `Screens: none` case. It changes no
behaviour.

## 2. Out of scope

- Any change to the parser, the UI design gate, the shortlist, the driver or
  the design stage. What they do is spec 273's and spec 029's, and is as it
  is on `main`.
- Any other statement of `tools/README.md`, the rest of the section "The
  design stage" included: the branch, the stories and renders, the design
  PR's scope, its review, the fix loop, the re-check of the gate on `main`
  and `bounds.design_revisions` are described as they are today. Issues #638
  and #1092 concern other statements of the file and stay their own.
- `specs/README.md`, `agents/stages/spec.md` and
  `agents/profiles/spec/review-criteria.md`, which spec 273 brought in line,
  and the web-ui profile, which
  [spec 451](../451-web-ui-profile-covers-a-spec-with-no-design/spec.md)
  brought in line.
- A test of the new text *(agent's call)*. The behaviour the text describes
  is held by the tests of spec 273 AC-3 and AC-4
  (tools/scheduler/test/gates.test.ts and
  tools/scheduler/test/shortlist.test.ts). A test of the README could only
  assert that certain words are present, which does not show the paragraph
  true, and it would put a file under tools/scheduler/ into a change of one
  paragraph of prose. The review judges the text by reading it (section 5).

## 3. Acceptance criteria

Definitions. *The section* is the text of `tools/README.md` from the heading
`## The design stage` up to the next line that starts with `## `. On `main`
it holds one paragraph, written, like every paragraph of that file, as one
line. *The first sentence* is that paragraph's text up to and including the
first `instead of parking the issue.`

- AC-1. **The first sentence is limited to a spec that names screens.**
  Given `tools/README.md` at the head of the implementation PR, when the
  section is read, then the first sentence reads exactly (as one run of
  text on the paragraph's line; it is wrapped here):

  > A `web-ui` or `widget` spec on `main` that names screens and lacks its
  > design artifacts (three renders per named screen and a story or token
  > prototype) starts the `design` stage (`agents/stages/design.md`, strong
  > tier) instead of parking the issue.

  The rest of that paragraph, from ` It runs on branch` to
  `the chain plans the implementation.`, is unchanged, character for
  character, and stays on the same line as the first sentence.
- AC-2. **The section states the `Screens: none` case.** Given the same
  file, when the section is read, then one new paragraph follows the
  paragraph of AC-1, with one blank line before it and one blank line
  between it and the heading `## Planned children of a design`. It is one
  line and reads exactly (wrapped here):

  > A spec in one of these domains whose UI design section says
  > `Screens: none`, with its reason, has no design artifacts to lack: it
  > passes the UI design gate with no `design/` directory, and its chain has
  > no design stage (spec 273).

  The section holds these two paragraphs and nothing else.
- AC-3. **Nothing else changes.** Given the implementation PR, when the list
  of the files it changes is read, then it holds `tools/README.md` and no
  other file; and when its diff is read, then every changed or added line
  lies in the section: the line of the paragraph of AC-1 is changed, and one
  blank line and the line of the paragraph of AC-2 are added. No file under
  `tools/scheduler/`, `agents/` or `specs/` changes, and no behaviour does.

## 4. Interfaces and files

- `tools/README.md`: the section "The design stage", as AC-1 and AC-2 give
  it.

That bullet holds the only backticked path in this section. The file is not
a sensitive path, and the implementation changes no sensitive path, no
source file and no test, so no security review runs on the implementation
PR.

No interface changes: no export, schema, label, state file, log line or
prompt.

The tests that pin the change. No criterion of an earlier spec is amended,
so no test of one changes. Five test files read the README and none reads
the section: tools/scheduler/test/profiles.test.ts (the two sentences on
the profiles, spec 301 AC-2), tools/scheduler/test/credentials.test.ts (the
`aws_scale` policy, spec 143 AC-3), tools/recovery/test/absence.test.ts
(the entry of the recovery package), tools/hardware-check/test/unit-acceptance.test.ts
(the names of the reader and its commands) and
tools/scheduler/test/plan-input.test.ts (the file's name only, in a
fixture of cited paths). No test file under tools/, web/, backend/ or
firmware/ holds the words "without its design artifacts". So the searches
find no test to change, and the implementation adds none (section 2).

## 5. Verification

- The implement stage runs `pnpm test:affected` from the repository root
  once the change is committed, and it passes; CI's required `test` check
  carries the same on the pull request. The diff is not documentation only
  by `AGENTS.md`, since `tools/README.md` is outside the documentation set.
  No test's result depends on the changed text (section 4), so the run
  shows only that the change broke nothing.
- AC-1 and AC-2, by the review, reading `tools/README.md` at the pull
  request's head: the section holds the two paragraphs with the wording
  given, each as one line, and the rest of the first paragraph is as the
  removed line of the diff has it.
- AC-3, by the review, on the list of changed files and the diff the
  scheduler hands it: the list is `tools/README.md` alone, and the diff has
  one hunk, in the section, with one removed line (the paragraph as it is
  on `main`) and three added lines (that paragraph with its first sentence
  as AC-1 gives it, a blank line and the paragraph of AC-2).
- That the new text is true, by the review, reading
  tools/scheduler/src/gates/ui-design.ts at the head: `uiDesignGate` returns
  its pass for a spec whose `uiNoScreens` is true before it looks at the
  design files, and for any other `web-ui` or `widget` spec it asks for a
  story or token prototype and three PNGs for each named screen.
- By the review, a search of `tools/README.md` alone, at the head, for the
  words `without its design artifacts` finds no line. (The scope is that
  one file: this spec quotes the words.)

## 6. Open decisions

None.
