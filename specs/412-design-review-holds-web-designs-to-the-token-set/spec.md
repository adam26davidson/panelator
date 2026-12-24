# 412. Design review holds a web design to the token set its implementation is held to

Status: written 2026-12-24 for issue #1087. This spec's build carries out
the amendment. It marks [029-design-stage](../029-design-stage/spec.md)
AC-3 (by AC-1). Spec 029 is built (issue #38 is closed), so the mark is
plain.
Class: tooling. Domain: web-ui.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 3 and 4 (agents resolve a technical inconsistency between two
review rules);
[ADR 0042](../../docs/decisions/0042-console-token-values-and-media-queries.md)
(what "inside the token set" means for a colour, a fixed size, a radius
and a media-query condition; this spec applies the same meaning to design
review and to the web app's existing literals);
[ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md)
(render-preserving edits to named files of a landed design);
[029-design-stage](../029-design-stage/spec.md) AC-3 (the design review's
criteria); [098-web-ui-profile](../098-web-ui-profile/spec.md) AC-3 and
[364-console-breakpoints-and-measurements](../364-console-breakpoints-and-measurements/spec.md)
AC-1 (web-ui review criterion 5, unchanged here);
[241-web-login-and-boards](../241-web-login-and-boards/spec.md) section 7
(the landed design whose token record gains names).

## 1. Goal

A design passes its review on criterion 5, "One set of tokens is used
throughout", while its stories and kit draw colours and sizes that its
`tokens.html` names nowhere. The implementation is then built to match
that design's markup (web-ui review criterion 1) and is judged by web-ui
review criterion 5, which calls an unnamed measurement or a literal colour
a defect. A faithful implementation of an approved design can therefore
fail its own review. Spec 364 met this in the console and repaired the
console; the design review that lets it happen is unchanged, and the web
app carries the same gap from spec 241's design.

This spec closes the gap at its source and repairs the instance the issue
names:

1. Design review criterion 5 holds the design of a `web-ui` spec to the
   same test as web-ui review criterion 5, by pointing at that criterion
   instead of restating it, so the two cannot drift apart again.
2. Every literal of spec 241's landed design that is outside its token
   record gets a named token, in that record and in the web app's
   stylesheet, with the same value. The two literal colours become token
   references. No render changes.

This is not the correction track: the fix changes what the design
profile's criterion asks and adds tokens no landed criterion names.

**The decisions, and why** *(agent's call)*:

- *The same test, by reference.* The design criterion could restate
  web-ui criterion 5's rules in its own words. Two texts for one rule is
  how the gap arose, and spec 364 has already changed the web-ui text
  once. The design criterion names the web-ui criterion and tells the
  reviewer to read and apply it; the design reviewer has Read on the
  whole worktree.
- *Only `web-ui` designs.* A widget design draws the frame of an LED
  panel: its coordinates and colours are the widget's output, not styling
  an implementation copies into a stylesheet. For a widget design the
  criterion stays as it is.
- *Name the existing literals rather than accept them.* An accepted
  exception would have to be written into web-ui criterion 5 as a list of
  values, and each later PR that touches those lines would meet it again.
  ADR 0042 chose names for the console's existing measurements for the
  same reason, and admits a literal equal in value and unit to a named
  measurement token, so the sizes need a record entry and no rewrite of
  the markup. A colour needs a reference (ADR 0042 decision 5), so the
  two lines with a literal colour change.
- *Names go into spec 241's own record.* ADR 0037 lets a spec have its
  implementation edit named files of a landed design when no render
  changes. The token record is not rendered, and the two source edits
  resolve to the values the PNGs were rendered with (AC-5).

## 2. Out of scope

- Any change to a screen, state, copy, layout, breakpoint or computed
  value of the web app or of a design; replacing or regenerating a PNG.
- Web-ui review criterion 5 and the web-ui instructions (spec 364 AC-1):
  their text is not changed. The widget, backend, firmware, spec and
  security profiles are not changed.
- Literals outside the token set that other landed web designs introduced
  and the web app copied (240px, 160px and the 9px handle offset, from
  spec 230's design and the designs that build on it). They are the same
  gap in other designs' records and are reported as a finding of this
  spec's run, for their own issue.
- Rewriting equal-valued size literals as `var()` references or as new
  Tailwind utilities. ADR 0042 admits the literal; no `@theme` entry is
  added for the new size tokens.
- A scan of the whole of `web/src` for values outside the set. The tests
  here cover spec 241's design sources and the tokens this spec adds.
- The console's design and stylesheet (spec 364 repaired them).
- The charter, recorded maintainer decisions, the security review, the
  sensitive-path list, the scope gates and which reviews must approve.

## 3. Acceptance criteria

The *record* is `specs/241-web-login-and-boards/design/tokens.html`. The
*app stylesheet* is `web/src/app/styles.css`. The *design sources* are the
`.tsx` files directly under `specs/241-web-login-and-boards/design/`. A
*measurement token* is, as in spec 364, a custom property whose entire
value is a single length and whose name and value the record declares.
Text quoted below is word for word, with line wrapping allowed.

- AC-1. **Design review applies the implementation's test.** Given the
  design profile, when a design PR is reviewed, then criterion 5 in
  `agents/profiles/design/review-criteria.md` reads:

  > 5. One set of tokens is used throughout. In the design of a `web-ui`
  >    spec, nothing is drawn outside it. The set is what `tokens.html`
  >    declares and names, with that of the design it revises when it
  >    revises one (or the base `tools/design-stage/src/tokens.css` when
  >    neither added any). Every colour, fixed size, radius and
  >    media-query condition in the stories, the kits and the stylesheets
  >    they load under `design/` passes the test the implementation is
  >    later held to, criterion 5 of
  >    `agents/profiles/web-ui/review-criteria.md`: read that criterion
  >    and apply its rules for colours, fixed sizes and radii, structural
  >    values, SVG geometry and media-query conditions to the design's
  >    sources. The declaration of a token under its recorded name and
  >    value is not a use, and `tokens.html`'s own page styling is not
  >    judged. A file of a landed design that the stories import is not
  >    judged here; a copy of one in this `design/` is. A value the
  >    implementation could not copy without failing that criterion is a
  >    defect: the finding names the file, the line and the value.

  The other eight criteria and the heading are unchanged.

- AC-2. **The designer is told the same.** Given the design profile's
  instructions, then in `agents/profiles/design/instructions.md` the
  sentence "Use one token set throughout; the base tokens are
  `tools/design-stage/src/tokens.css`." stays and is directly followed, in
  the same bullet, by:

  > In the design of a `web-ui` spec, draw nothing outside that set:
  > every colour, fixed size and radius a story, a kit or a stylesheet
  > uses has a named token in `tokens.html` (or in the design you revise,
  > or the base tokens), and the sources pass criterion 5 of
  > `agents/profiles/web-ui/review-criteria.md`, which the implementation
  > that copies your markup is held to. Colours are token references; a
  > fixed size or radius is a reference or a literal equal in value and
  > unit to a named measurement token; a media-query threshold equals a
  > named breakpoint token.

  Every other line of the instructions is unchanged.

- AC-3. **Spec 241's record names what its design draws.** Given the
  record after the implementation, then its `:root` block declares these
  nine custom properties with these values, beside the tokens it has, and
  each has a row in the table of its kind (the colour in the Colour
  table; the eight lengths in the "Spacing, sizes and radii" table) that
  gives the name in a `<code>` element, the value and the use:

  | Token | Value | Used for |
  | --- | --- | --- |
  | `--color-drop` | `#000000a0` | the drop shadow of the mobile account menu, black at 63% |
  | `--size-claim` | `1040px` | the claim page's column, before its side padding |
  | `--size-code-panel` | `320px` | the most the drawing of a panel showing its code is wide |
  | `--size-fact-term` | `176px` | the term column of a fact list from 720px |
  | `--size-placeholder-xs` | `88px` | a loading placeholder of the boards list |
  | `--size-placeholder-sm` | `96px` | a loading placeholder of the boards list |
  | `--size-placeholder-md` | `112px` | a loading placeholder of the boards list |
  | `--size-placeholder-lg` | `128px` | a loading placeholder of the boards list |
  | `--size-mark-drop` | `3px` | the top margin that sets a field error's 16px mark on its text's first line |

  The record's opening paragraph says that spec 412 added these nine
  names for values the design already drew, and that no value changed.
  The existing rows, values and the three tokens spec 241 added are
  unchanged, and the note in the `--size-form` row keeps its text.

  The other fixed lengths in the design sources need no new name, because
  each already equals a measurement token of the record: 1px (`--line`),
  12px (`--space-3`), 20px (`--text-lg`), 24px (`--space-6`), 28px
  (`--text-xl`), 64px (`--space-16`), 144px (`--size-term`) and 280px
  (`--size-side`). 0px is a structural zero.

- AC-4. **The app's stylesheet carries the same nine tokens.** Given the
  app stylesheet after the implementation, then it declares the nine
  custom properties of AC-3 with the same names and values:
  `--color-drop` with the other colours in the `@theme static` block, and
  the eight lengths with the other sizes in the `:root` block, each group
  under a comment that names spec 412 and says what the tokens are for.
  No existing declaration changes, and no `@theme inline` entry is added.

- AC-5. **The two literal colours become references; nothing else in the
  markup changes.** Given the sources after the implementation, then:

  - in `web/src/widgets/account-control/ui/AccountControl.tsx` and in
    `specs/241-web-login-and-boards/design/kit.tsx`, the class
    `shadow-[0_12px_24px_#000000a0]` reads
    `shadow-[0_12px_24px_var(--color-drop)]`;
  - in `specs/241-web-login-and-boards/design/claim.stories.tsx`, the
    class `text-[#ffffff]` reads `text-focus`, the class
    `web/src/pages/claim/ui/ClaimView.tsx` already uses for that text.

  These are the only changes to a `.tsx` file that is not a test. Every
  size literal stays as written (`max-w-[320px]`,
  `max-w-[calc(1040px+2*var(--pad-x))]`, `max-w-[280px]`,
  `tablet:w-[176px]`, `mt-[3px]` and the placeholder widths): each now
  equals a named measurement token, which web-ui criterion 5 admits.

  Every render of spec 241's design stays true, and no PNG under
  `specs/241-web-login-and-boards/design/` is changed, added or removed:
  the design's stylesheet (design.css there, unchanged) imports the app
  stylesheet, so `var(--color-drop)` resolves to `#000000a0`, the value
  the shadow was rendered with, and `text-focus` resolves to
  `--color-focus`, `#ffffff`, the value the code's text was rendered
  with. The record is not rendered.

- AC-6. **Tests pin the rule and the record.** Given the normal test
  suite, then:

  1. A test in `tools/scheduler/test/profiles.test.ts`, titled with
     "(spec 412 AC-1, AC-2)", resolves the `design` profile and asserts,
     after collapsing runs of whitespace, that the text of its review
     criteria from the line starting `5. ` up to the line starting `6. `
     equals AC-1's quoted criterion, and that its instructions contain
     AC-2's quoted sentences directly after the sentence they follow. It
     also resolves the `web-ui` profile and asserts that its review
     criteria have a line starting `5. `, so the criterion the design
     review points at exists. The existing design-profile test there
     (spec 029 AC-3) keeps its assertions, which stay true.
  2. A new test file `web/src/app/tokens.test.ts`, whose header comment
     names spec 412, reads the record, the app stylesheet and the design
     sources from disk and asserts:
     - *parity:* each of the nine names of AC-3 is declared in the
       record's `:root` block and in the app stylesheet, with the value
       AC-3 gives in both, and appears in the record inside a `<code>`
       element;
     - *membership:* in the design sources, every length written as a
       number followed by `px` inside a square-bracketed arbitrary value
       of a class is `0px` or equals the value of a custom property the
       record's `:root` block declares with a single length as its whole
       value;
     - *no literal colour in the design sources:* no design source holds
       a `#` followed by three to eight hexadecimal digits;
     - *no literal shadow colour in the app:* no `.tsx` file under
       `web/src` whose name does not contain `.test.` holds the text
       `#000000a0`.

## 4. Interfaces and files

No interface, schema, dependency or package script changes. The
implementation changes or adds exactly these files:

- `agents/profiles/design/review-criteria.md`: criterion 5 (AC-1). A
  sensitive path.
- `agents/profiles/design/instructions.md`: the added sentences (AC-2). A
  sensitive path.
- `tools/scheduler/test/profiles.test.ts`: the new test (AC-6 item 1). A
  sensitive path.
- `specs/241-web-login-and-boards/design/tokens.html`: the nine
  declarations, their rows and the note in the opening paragraph (AC-3).
  A file of a landed design; it is not rendered, so every render there
  stays true.
- `specs/241-web-login-and-boards/design/kit.tsx`: the shadow's colour as
  a reference (AC-5). A file of a landed design; the reference resolves
  to the literal's value, so every render there stays true.
- `specs/241-web-login-and-boards/design/claim.stories.tsx`: the code's
  text colour as the token's utility (AC-5). A file of a landed design;
  the utility resolves to the literal's value, so every render there
  stays true.
- `web/src/app/styles.css`: the nine declarations (AC-4).
- `web/src/widgets/account-control/ui/AccountControl.tsx`: the shadow's
  colour as a reference (AC-5).
- `web/src/app/tokens.test.ts`: new (AC-6 item 2).

No PNG changes. The web-ui profile's review criteria and instructions
under agents/profiles/web-ui are read by the new test and are not
changed. The design's own stylesheet beside the record (design.css) is
not changed: it imports the app stylesheet, which gains the tokens.

The tests that pin what changes were searched for. The design-profile
test in `tools/scheduler/test/profiles.test.ts` asserts that the criteria
and instructions contain certain strings, all of which remain; it gains
the test of AC-6 and loses nothing. No test file names spec 029 AC-3
otherwise for the criteria's text. No test, story or end-to-end file
holds `#000000a0`, `text-[#ffffff]` or the shadow class, and the web
app's theme test (spec 266) serves an arbitrary shadow value with a
`var()` colour already, so no other test file changes.

## 5. Verification

- CI's required `test` check runs `pnpm test`, which carries both tests of
  AC-6: the profile test holds AC-1 and AC-2, and the token test holds
  AC-3's names and values, AC-4's declarations and AC-5's two colour
  changes (through the two absence assertions and the membership
  assertion). On the completed tree the membership assertion meets these
  bracketed lengths in the design sources and no others: 0px, 1px, 3px,
  12px, 20px, 24px, 28px, 64px, 88px, 96px, 112px, 128px, 144px, 176px,
  280px, 320px and 1040px, each of which AC-3 names or maps to a token of
  the record.
- The review stage checks by reading: criterion 5 and the instructions
  against AC-1 and AC-2 word for word; the record's nine rows and the
  stylesheet's nine declarations against AC-3 and AC-4; that the list of
  changed files it is handed holds only the nine files of section 4 and
  no PNG; and that the diff of each `.tsx` file that is not a test
  changes only the one class AC-5 names, so no computed value differs
  from what the landed renders show.
- The security review reads the diff of the two files under
  agents/profiles/design and of the scheduler test, as for every
  sensitive diff.

## 6. UI design

Screens: none

Everything a person sees once this is built is as
`specs/241-web-login-and-boards/design/` already on `main` shows it: the
mobile account menu's shadow and the claim page's code keep their
computed colours, every size keeps its value, and no screen, state or
viewport of the web app changes. The spec changes a review criterion, a
token record and two colour notations, and needs no design decision.

## 7. Open decisions

None.
