# 451. The web-ui profile says what a spec with no `design/` is built and judged against

Status: written 2026-12-25 from the delivery-system design for issue #1253;
specs derived from that design need no maintainer approval (design section
11). This spec's build carries out the amendments. It marks
[098-web-ui-profile](../098-web-ui-profile/spec.md) AC-2 (by AC-1) and AC-3
(by AC-2), and
[273-ui-domain-spec-declares-no-screens](../273-ui-domain-spec-declares-no-screens/spec.md)
section 2 (by AC-2). Specs 098 and 273 are built (issues #206 and #542 are
closed), so the marks are plain.
Class: tooling. Domain: backend *(agent's call, as in
[360-landed-design-changes-through-a-new-spec](../360-landed-design-changes-through-a-new-spec/spec.md):
the work is two profile texts under `agents/` and a test of the scheduler,
none of it in `web/`, `widgets/` or `sdk/`)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain has no human stops: a stage is told every rule it is
held to, because nobody answers while it runs) and section 9 ("Design
first");
[098-web-ui-profile](../098-web-ui-profile/spec.md) AC-2 and AC-3 (the two
texts this spec adds to);
[273-ui-domain-spec-declares-no-screens](../273-ui-domain-spec-declares-no-screens/spec.md)
section 2 (the reading this spec moves into the profile), its definitions
in section 3 and AC-7 (spec review criterion 11);
[360-landed-design-changes-through-a-new-spec](../360-landed-design-changes-through-a-new-spec/spec.md)
AC-1 and AC-2 and
[ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md)
(a design on `main` is not edited; a paragraph in each text already says how
a design that revises another is read);
[364-console-breakpoints-and-measurements](../364-console-breakpoints-and-measurements/spec.md)
AC-1 (criterion 5, whose rules for values AC-2 reuses unchanged);
[109-firmware-and-widget-profiles](../109-firmware-and-widget-profiles/spec.md)
AC-2 and AC-3 (the widget profile, which already words the case).

## 1. Goal

The web-ui implementation profile calls the spec's merged `design/` "the
reference the implementation follows", and its review criteria 1 to 6 judge
against that design: its renders and stories, the screens and states the
spec names, its tokens and its `flow.md`. Neither text says what holds for a
spec that has no `design/`.

Such specs run under the profile. The plan picks `web-ui` by where the work
lies, so specs 266, 270 and 272 (work in `web/`, no design run) were
implemented and reviewed under it. Since spec 273 a `web-ui` spec that needs
no design decision says `Screens: none` and gets no `design/` and no design
stage; spec 450 is one. Spec 273 gives the reading ("their criteria that
refer to a design apply to nothing there") only in its out-of-scope
section, which no implement, fix or review run is handed. A review that
reads criteria 1 to 6 literally can ask such a PR for a design, for renders
or for viewport tests, and an implement run can report the missing `design/`
as a gap. The widget profile already words the case ("when the spec has a
merged `design/`").

After this spec both texts say it themselves:

- the instructions gain one paragraph: with no `design/`, the
  implementation builds what the spec's acceptance criteria ask on what is
  on `main`, changes nothing else a person sees, and keeps the token rules
  against the token set the package's stylesheet already has (AC-1);
- the review criteria gain one paragraph and one criterion: with no
  `design/`, the criteria that need the spec's own design are recorded
  `not_applicable`, and criterion 9 is judged in their place (AC-2).

Three choices in the two texts are the agent's, with their reasons:

- **The case is keyed on the directory, not on the `Screens:` line.**
  *(agent's call)* "The spec has no `design/` directory" is one fact a stage
  checks with one lookup, and it covers both forms on `main`: a spec that
  says `Screens: none` and an earlier spec with no UI design section (266,
  270, 272). A spec that names screens never reaches the implement stage
  without a `design/`, because the UI design gate starts the design stage
  first (spec 029 AC-1).
- **A numbered criterion 9, not only a paragraph.** *(agent's call)* A
  review finding cites an acceptance criterion or a numbered criterion
  (`rule:agents/profiles/web-ui/review-criteria.md criterion N`). What a PR
  for a spec with no `design/` can get wrong (it changes how something looks
  although no design decision was made, or adds a value outside the token
  set) needs a number to be cited under. It is appended as 9, so criteria 1
  to 8 keep their numbers and text, which other specs and a test cite.
- **The token rules still hold; the rest of the design-bound criteria apply
  to nothing.** *(agent's call)* Spec 273's reading and the issue say the
  criteria that refer to a design apply to nothing. That is exact for
  criteria 1, 2 and 6 and for the half of criterion 5 that names
  `design/tokens.html`: there is no render, screen, state, flow or token
  page of the spec's own. It is not what `main` needs for three things, and
  criterion 9 and the paragraph keep them:
  1. Criterion 5's rules for values (colours as token references, fixed
     sizes and radii from the named set, literal media-query bounds) are
     rules about the package's stylesheet, whose token set is on `main`
     whatever spec is being built. Were they dropped, a PR for a spec with
     no `design/` could add a literal colour, and the next PR with a design
     in the same package would be held to "throughout" for it. So they
     apply to what the PR adds or changes, against the set the stylesheet
     carries.
  2. A `Screens: none` spec may change something a person sees when a
     `design/` already on `main`, named in its UI design section, shows the
     result (spec 273 section 3; spec 450 names spec 241's design). That
     named design is then the reference for the change.
  3. The thresholds of criteria 3 and 4 (tap targets, text size, contrast)
     name no file of a design. They stay, limited to what the PR changes of
     what a person sees.

**Why this does not weaken the charter's rule or the review.** The charter
requires a dedicated design stage for any UI design of the system's own
interface. This spec lets no spec skip that stage: which specs get no
`design/` is decided by spec 273 and spec review criterion 11, unchanged
here. For those specs the review today has no criterion that fits; after
this spec it has one that makes a look changed without a design decision a
finding. A spec with a `design/` is judged exactly as before, criteria 1 to
8 unchanged.

## 2. Out of scope

- **The widget profile** (`agents/profiles/widget/`). Its instructions and
  its criterion 3 already say "when the spec has a merged `design/`", and
  the rest of its criteria name no design.
- **Criteria 1 to 8 of the web-ui review criteria and the existing
  paragraphs of both texts.** They keep their text and their numbers. In
  particular criterion 5 stays word for word as spec 364 AC-1 has it.
- **Which specs may have no `design/`**: the `Screens: none` declaration,
  the parser, the UI design gate, spec review criterion 11 and the spec
  stage's prompt (spec 273), all unchanged.
- **The design profile and the design stage**, which never run for a spec
  with no `design/`.
- **The stage prompts** (`agents/stages/`) and the review result's schema.
  `not_applicable` is already a value of a criterion's `judged`.
- **The `Domain:` lines of specs on `main`** and the plan stage's choice of
  profile.
- **The security review's criteria and instructions**, the sensitive-path
  list, the scope gate and everything else that decides that a sensitive
  diff gets the security review, that both reviews must approve, and that a
  sensitive path must be listed in the spec.

## 3. Acceptance criteria

Definitions. *The instructions* are `agents/profiles/web-ui/instructions.md`
and *the criteria* are `agents/profiles/web-ui/review-criteria.md`. A text
compared *flat* is compared after every run of whitespace is replaced by one
space, so line breaks may differ from those printed here.

- AC-1. **The instructions say what a spec with no `design/` is built
  against.** Given the instructions after this change, when they are read,
  then they hold four paragraphs: the three they hold on `main`, each
  unchanged word for word and in the same order, and, between the second
  (which begins "The spec's merged `design/` directory") and the last
  (which begins "When your stage has a shell"), this paragraph, flat:

  > When the spec has no `design/` directory (its UI design section says
  > `Screens: none`, or it has no such section), no design was made for it,
  > and its absence is neither a gap nor a finding: the paragraph above has
  > no design to apply to. Build what the spec's acceptance criteria ask on
  > what is on `main`. Everything a person sees stays as it is on `main`,
  > except what an acceptance criterion changes; where the spec's UI design
  > section names a `design/` on `main` that shows the result, that design
  > is the reference for the change, read as the paragraph above reads a
  > spec's own. The package's stylesheet keeps its token set, and every
  > value you add or change follows the rules above for colours, fixed
  > sizes, radii and media-query conditions against that set. Write the
  > tests the spec's acceptance criteria and verification ask; no other
  > screen, state or viewport test is owed. Where building it would mean
  > deciding how something looks that neither `main` nor that design shows,
  > follow the nearest thing they show and record the gap as a finding; do
  > not design.

  The paragraph does not contain `pnpm test`, so the guard of spec 017 AC-3
  holds, and it does not contain "Put the tokens into the", so the slice
  that the test of spec 364 AC-1 compares is the one it compares on `main`.

- AC-2. **The criteria say what a spec with no `design/` is judged
  against.** Given the criteria after this change, when they are read, then
  they are the text on `main` with exactly two additions and no other
  change: the heading, the two opening paragraphs, criteria 1 to 8 with
  their numbers, and the closing paragraph ("Judge only against these
  criteria …") are unchanged word for word.

  1. Between the paragraph that begins "When the spec's design revises one
     already on `main`" and criterion 1, this paragraph, flat:

     > When the spec has no `design/` directory (its UI design section says
     > `Screens: none`, or it has no such section), no design was made for
     > it, and its absence is not a finding. The reference is then what is
     > on `main` and the spec's own text. Record criteria 1, 2, 5 and 6 as
     > `not_applicable` and judge criterion 9 in their place. Criteria 3
     > and 4 are judged on what the PR changes of what a person sees, with
     > the token set of the package's stylesheet in place of the design's,
     > and are `not_applicable` when it changes nothing a person sees.
     > Criteria 7 and 8 apply as they stand. When the spec has a `design/`,
     > record criterion 9 as `not_applicable`.

     No line of this paragraph in the file starts with a number followed
     by a full stop and a space, because the tests of specs 364 and 412
     find criteria 5 and 6 by the first line that starts so.

  2. After criterion 8 and before the closing paragraph, as the last item
     of the numbered list and indented as the others are, this criterion,
     flat:

     > 9. For a spec with no `design/`: the PR changes nothing a person
     >    sees beyond what the spec's acceptance criteria ask, so every
     >    page, state and viewport they leave alone is as it is on `main`.
     >    Where the spec's UI design section names a `design/` on `main`
     >    that shows the result, read that design's stories, renders and
     >    `flow.md`: what the PR changes of what a person sees corresponds
     >    to them, as criteria 1 and 6 ask of a spec's own design. Every
     >    colour, fixed size, radius and media-query condition the PR adds
     >    or changes passes the rules of criterion 5 against the token set
     >    the package's stylesheet carries, and the PR adds, removes or
     >    changes a token there only where an acceptance criterion asks.
     >    The tests owed are those the spec's acceptance criteria and
     >    verification name.

  So a review of a PR whose spec has no `design/` records `not_applicable`
  for criteria 1, 2, 5 and 6, judges criteria 7, 8 and 9 (and 3 and 4 where
  the PR changes something a person sees), and raises no finding for the
  missing `design/`, a missing render or a missing viewport test; a look,
  copy, layout or token changed without an acceptance criterion asking for
  it, a change that does not correspond to the design the spec names, and a
  value outside criterion 5's rules are each a finding under criterion 9. A
  review of a PR whose spec has a `design/` judges criteria 1 to 8 as on
  `main` and records `not_applicable` for criterion 9.

- AC-3. **A test holds both texts.** Given `pnpm test`, then
  `tools/scheduler/test/profiles.test.ts` has a test titled
  `says what a spec with no design/ is built and judged against (spec 451 AC-1, AC-2)`
  inside the `describe("profiles", …)` block, which resolves the `web-ui`
  profile with `resolveProfile(agentsDir, "web-ui")` and asserts, each text
  flat:
  - the instructions contain the whole paragraph of AC-1, and in the flat
    instructions that paragraph's first words ("When the spec has no
    `design/` directory") occur once, after "Product questions go through
    the question rules of the stage prompt." and before "When your stage
    has a shell";
  - the criteria contain the whole paragraph of AC-2 item 1, and in the
    flat criteria its first words (the same seven) occur once, after "When
    the spec's design revises one" and before "1. The implementation
    matches the design's renders";
  - in the unflattened criteria the index of `"\n9. "` is greater than the
    index of `"\n8. "`, and the text from `"\n9. "` up to
    `"\n\nJudge only against these criteria"`, flat, equals the criterion of
    AC-2 item 2, flat;
  - the unflattened criteria have no line matching `/^10\. /m`.

  Every other test of that file passes unchanged; none of its existing
  expectations is edited. In particular these four keep passing as they are
  written on `main`: `resolves web-ui with the UI review criteria (spec 098
  AC-3)`, `pins the implementable measurement contract for builders and
  reviewers (spec 364 AC-1)`, `holds a web design to the token set its
  implementation is held to (spec 412 AC-1, AC-2)` and `states that a change
  to a landed design is a new spec with its own design (spec 360 AC-8)`.

- AC-4. **Nothing else changes.** Given the implementation PR, then the
  files it changes are exactly the three of section 4. The widget, design,
  spec, security, backend and firmware profiles, `profile.yaml` of the
  web-ui profile, every stage prompt, the parser, the gates, the
  sensitive-path list and every schema are unchanged.

## 4. Interfaces and files

No schema, config key, state file, event or persistent data store changes.
The implementation PR edits three files and adds none:

- `agents/profiles/web-ui/instructions.md`: the paragraph of AC-1.
- `agents/profiles/web-ui/review-criteria.md`: the paragraph and the
  criterion of AC-2.
- `tools/scheduler/test/profiles.test.ts`: the new test of AC-3. It is the
  only test file that reads either text (found by searching the test files
  of the whole repository for the two file names, for the profile's name and
  for the phrases that name the merged design, its token page and its flow
  file). Its four existing tests that read the web-ui profile
  assert phrases and slices that AC-1 and AC-2 leave as they are, so no
  existing assertion changes; no other test file needs a change.

The spec PR itself adds this file, adds its bullet under `## Children` of
the delivery-system design, and writes the three marks its status line
names.

All three files lie under sensitive paths (agents/ and tools/scheduler/ on
the sensitive-path list), so the security review applies to the
implementation PR (spec 006 AC-9); they are named above so the scope gate
accepts the diff. The change adds text to an implementation profile and one
test. It adds no tool, hook, credential, network call or shell execution;
it does not touch `pickProfile`, `isSensitive`, `securityPass`, the
sensitive-path list, the two-review rule, the listed-in-the-spec rule, any
gate, bound or label rule; and it drops, skips or narrows nothing that
`pnpm test` runs. For a spec that has a design the review criteria are as
they were. For a spec with none, the criteria recorded `not_applicable` are
those that had nothing to be judged against, and criterion 9 adds a
judgement that was not there. This spec plans no change to the charter, to
a protected maintainer decision, to the security review criteria or
instructions, or to what decides that a sensitive diff gets the security
review, that both reviews must approve, or that a sensitive path must be
listed in the spec.

## 5. Verification

- AC-1, AC-2: the test of AC-3, which `pnpm test` runs, so CI's required
  `test` check carries it. The review also reads the two files at the pull
  request's head and compares them with this spec's quoted text, and reads
  in the pull request's diff that each file has additions only: one inserted
  paragraph in the instructions; one inserted paragraph and one appended
  criterion in the criteria; no removed or changed line in either.
- AC-3: `pnpm test` passes with the new test and with the file's other
  tests unedited; the review reads in the diff that
  `tools/scheduler/test/profiles.test.ts` has additions only. For the
  implement stage, before it edits the two profile texts: with only the new
  test added, a run of that one test file fails in the new test (its first
  assertion, that the instructions contain the paragraph of AC-1, is false
  on `main`) and in no other; after the edits the whole file passes. The implement stage
  reports both runs in the pull request's description; the review reads that
  report as a claim, and AC-3 rests on CI's `test` check, not on the report.
- AC-4: the review checks, on the list of changed files it is handed, that
  it holds the three paths of section 4 and no other.

## 6. Open decisions

None.
