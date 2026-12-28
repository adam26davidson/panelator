# 360. A change to a landed design is a new spec with its own design, and the prompts and criteria say so

Status: written 2026-12-21 for issue #881. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks three units: [098-web-ui-profile](../098-web-ui-profile/spec.md)
AC-2 (by AC-2) and AC-3 (by AC-1), and
[109-firmware-and-widget-profiles](../109-firmware-and-widget-profiles/spec.md)
AC-3 (by AC-3). Both specs are built (issues #206 and #459), so the marks are
plain and this spec's build carries out the amendments.
Not a correction of a landed spec (spec 200): it changes what landed criteria
ask of the profile texts.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md)
(the decision this spec carries out);
[delivery-system design](../../docs/delivery-system-design.md) section 3 (UI
and UX detail is decided by the design stage and its visual review) and
section 9 ("Design first"); [charter](../../docs/charter.md) (UI design goes
through a dedicated design stage with visual review);
[029-design-stage](../029-design-stage/spec.md) AC-1 and AC-2 (when the stage
runs, and the design PR's scope);
[298-design-stories-are-type-checked](../298-design-stories-are-type-checked/spec.md)
section 2 (the PR that breaks a story's types fixes it, which stays true);
[215-console-colours-come-from-tokens](../215-console-colours-come-from-tokens/spec.md)
section 4 (the source edit that changes no render);
[273-ui-domain-spec-declares-no-screens](../273-ui-domain-spec-declares-no-screens/spec.md)
AC-5 to AC-7 (the texts that AC-5 to AC-7 below extend);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
(the marks).

## 1. Goal

Web-ui review criterion 8 says a UI or UX change is a design PR. The design
stage opens a design PR only for the `design/` of the issue's own spec, and
only while that design is incomplete. Nothing says how a design already on
`main` is changed, so issue #881 and spec 215 both read this as a gap.

There is a working way. Specs 115, 221, 249 and 314 each changed screens of a
landed design as a new spec with a `design/` of its own, made by the design
stage. ADR 0037 makes that the rule and allows one exception: an
implementation PR may edit another design's sources when no render changes.

After this spec, the author of a spec, the design stage and each reviewer
read that rule where they work.

## 2. Out of scope

- **The scheduler's code.** The UI-design gate, the design PR's scope gate,
  the tracks and the renderer do what the rule needs already. ADR 0037 says
  why no revision route is added.
- **Designs already on `main`.** No file under any `design/` changes. The
  stale renders of spec 230's `boards` empty state are a finding of this run.
- **The correction track** (spec 200). Its rule keeps its text. On that track
  the corrected spec is the spec being implemented, so criterion 8 keeps the
  PR out of its `design/`, as before.
- **The design review's criteria.** They judge a revising design as they
  judge any other. The design reviewer also reads the instructions of AC-4.
- **What enforces security criteria 6 to 9**: the sensitive-path list, the
  security review's criteria and instructions, the scope gates and the
  two-review rule.

## 3. Acceptance criteria

*A landed design* is a `design/` directory already on `main` that belongs to
another spec than the one at hand. A spec *revises* a landed design when
something that design draws will look different once the spec is built. Text
given in a block quote is word for word; its line breaks may differ.

- AC-1. Amended by [364-console-breakpoints-and-measurements](../364-console-breakpoints-and-measurements/spec.md) AC-1: criterion 5 alone gains exact named measurement membership and literal named media-query bounds. **The web-ui review criteria.** Given
  `agents/profiles/web-ui/review-criteria.md`, then:
  - its opening paragraph is followed by this paragraph:

    > When the spec's design revises one already on `main`, read the two
    > together: the spec's own `design/` governs what it draws, and everything
    > it does not draw, tokens included, is as the earlier design has it.

  - criterion 5 reads:

    > 5. The design's tokens are used throughout: the package's stylesheet
    >    carries the token set of `design/tokens.html`, with that of the
    >    design it revises when it revises one (or the base
    >    `tools/design-stage/src/tokens.css` when neither added any), as the
    >    same custom properties, and no component uses a literal colour, size,
    >    radius or breakpoint outside it.

  - criterion 8 reads:

    > 8. The PR edits nothing outside the plan's file scope (lockfiles and
    >    `schemas/` excepted) and changes nothing under the spec's own
    >    `design/`. It changes a file under another spec's `design/` only when
    >    the spec names that file, or when the plan lists it for a type-only
    >    fix that the design type check needs (spec 298); in both cases no PNG
    >    there changes, and every render there still shows what its story
    >    draws. A change to what a design on `main` draws is a new spec with
    >    its own `design/`, made by the design stage (ADR 0037).

  Every other line of the file is unchanged.
- AC-2. **The web-ui instructions.** Given
  `agents/profiles/web-ui/instructions.md`, then the sentence "UI and UX
  detail was decided by the design stage: a change to it is a design PR, not
  an implementation choice." is replaced by the text below, and nothing else
  in the file changes:

  > When the design revises one already on `main`, what it does not draw,
  > tokens included, is as that earlier design has it. UI and UX detail was
  > decided by the design stage: a change to it is a new spec with its own
  > `design/` (ADR 0037), not an implementation choice.

- AC-3. **The widget review criteria.** Given
  `agents/profiles/widget/review-criteria.md`, then criterion 8 has the text
  of AC-1's criterion 8, and nothing else in the file changes.
- AC-4. Amended by [577-revising-design-tailwind-source](../577-revising-design-tailwind-source/spec.md) AC-1: a Tailwind revision also loads its own stylesheet importing the landed stylesheet and declaring its own directory as a source. **The design stage.** Given `agents/profiles/design/instructions.md`,
  then its list has this item directly after the item that starts
  "Artifacts:", and nothing else in the file changes:

  > - Revising a design already on `main` (the spec's UI design section names
  >   it; ADR 0037): read that design first, import its kit and use its
  >   tokens. When the change is to something the kit itself draws, copy the
  >   kit file into your `design/` and change the copy. `tokens.html` lists
  >   only the tokens you add or change, and is left out when there are none.
  >   `flow.md` names the design you revise and says what you replace and what
  >   you add. Never edit a file of the landed design.

- AC-5. **The spec stage.** Given `agents/stages/spec.md`, then the paragraph
  headed `**The spec's field set.**` keeps its text and ends with:

  > A spec that changes what a `design/` already on `main` draws needs a design
  > decision, and that landed design is not edited (ADR 0037). The spec's own
  > `Screens:` line names each changed screen, under a name no design on `main`
  > uses; its UI design section names the landed design it revises; and it marks
  > the landed spec's UI design section. A spec may have its implementation edit
  > the sources of a landed design only when no render changes: it names each
  > file in the interfaces and files section, says why every render there stays
  > true, and changes no PNG there. A type-only fix that the design type check
  > needs (spec 298) need not be named by the spec: the plan lists the file, and
  > no render changes.

  The rest of the file is unchanged, front matter included.
- AC-6. **`specs/README.md`.** Given the file, then directly after the
  sentence that ends "never another domain because the spec has no screen to
  name." it holds this text:

  > A design already on `main` is not edited to change what it draws: that
  > change is a new spec, which names the changed screens on its own `Screens:`
  > line, gets its own `design/` from the design stage, and marks the landed
  > spec's UI design section (ADR 0037). An implementation may edit a landed
  > design's sources only when no render changes and the spec names each file; a
  > type-only fix that the design type check needs (spec 298) may instead be
  > listed by the plan alone.

- AC-7. **The spec review.** Given `agents/profiles/spec/review-criteria.md`,
  then criteria 1 to 12 are unchanged and a criterion 13 follows them:

  > 13. A spec that changes what a `design/` already on `main` draws names the
  >     changed screens on its own `Screens:` line, names the landed design it
  >     revises, and marks that spec's UI design section; a plan to edit the
  >     landed design instead is a finding (ADR 0037). A spec that has its
  >     implementation edit a landed design's sources names each file, says why
  >     every render there stays true, and changes no PNG there. A type-only fix
  >     that the design type check needs (spec 298), listed by the plan alone,
  >     is not a finding.

- AC-8. **Tests hold the texts.** Given `pnpm test`, then, with every run of
  whitespace collapsed to one space:
  1. a test in `tools/scheduler/test/profiles.test.ts` asserts that the
     web-ui and widget review criteria each contain "changes nothing under the
     spec's own `design/`", "no PNG there changes", "a type-only
     fix that the design type check needs" and "is a new spec with its own
     `design/`", and that neither contains "is a design PR"; that the
     web-ui review criteria contain "the spec's own `design/` governs what it
     draws" and "with that of the design it revises"; that the web-ui
     instructions contain "is a new spec with its own `design/`" and not "is a
     design PR"; and that the design instructions contain "Never edit a file
     of the landed design";
  2. a test in `tools/scheduler/test/stages.test.ts` asserts that
     `agents/stages/spec.md`, `specs/README.md` and the spec review criteria
     each contain "ADR 0037" and "type-only fix that the design type check
     needs"; that the first two contain "only when no render changes"; that
     the review criteria contain "says why every render there stays true"; and that the review criteria, read with their line breaks,
     have a line starting `13. `.

  Both titles name spec 360. Both tests fail on the files as they are before
  this spec's implementation.

## 4. Interfaces and files

The implementation changes these files:

- `agents/profiles/web-ui/review-criteria.md` (AC-1)
- `agents/profiles/web-ui/instructions.md` (AC-2)
- `agents/profiles/widget/review-criteria.md` (AC-3)
- `agents/profiles/design/instructions.md` (AC-4)
- `agents/stages/spec.md` (AC-5)
- `specs/README.md` (AC-6)
- `agents/profiles/spec/review-criteria.md` (AC-7)
- `tools/scheduler/test/profiles.test.ts` (AC-8, item 1)
- `tools/scheduler/test/stages.test.ts` (AC-8, item 2)

The tests were searched for specs 098 and 109, for each file above and for the
replaced sentences. No existing assertion becomes false; the two test files
only gain tests.

All of these but the README are sensitive paths, so the security review runs
on the implementation PR. The change is to prompt and criteria text, with
tests. It weakens no gate, bound or label rule, and touches nothing that
security criterion 5 names. Criterion 8 of the two profiles becomes more
precise: the spec's own `design/` stays closed to an implementation, and a
file of another spec's design, which the old text did not mention, may now be
edited only under stated conditions.

## 5. Verification

- The implement stage runs `pnpm test:affected`. It passes, with the two tests
  of AC-8 among those run.
- AC-1 to AC-7: the review reads each changed file against the quoted text,
  and reads in the diff that no other line of those files changes.
- AC-8: the review reads the assertions of both tests against the criterion.

## 6. Open decisions

None.
