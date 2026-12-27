# 553. The landed web designs and the web app name the sizes they draw

Status: written 2026-12-27 for issue #1700. It marks no other spec: no
acceptance criterion of a landed spec changes. Its build edits three files
of two landed designs (specs 230 and 248, both built: issues #441 and #996
are closed) in ways that change no render (section 4).
Class: debt. Domain: web-ui.
Parent: docs/designs/product-v0-build.md
Derives from:
[412-design-review-holds-web-designs-to-the-token-set](../412-design-review-holds-web-designs-to-the-token-set/spec.md)
sections 1 and 2 (the model this spec follows, and the gap it left for
its own issue);
[ADR 0042](../../docs/decisions/0042-console-token-values-and-media-queries.md)
(a fixed size may be a literal equal in value and unit to a named
measurement token; a colour is a reference);
[ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md)
(render-preserving edits to named files of a landed design);
[230-layout-editor](../230-layout-editor/spec.md) and
[248-web-board-timezone](../248-web-board-timezone/spec.md) section 7
(the landed designs whose token records gain names);
[249-editor-preview-in-board-timezone](../249-editor-preview-in-board-timezone/spec.md),
[378-simulator-fonts-animations-storage-and-logs](../378-simulator-fonts-animations-storage-and-logs/spec.md),
[379-web-assets-and-pickers](../379-web-assets-and-pickers/spec.md) and
[382-web-widget-logs-and-errors](../382-web-widget-logs-and-errors/spec.md)
(the landed designs that repeat those sizes).

## 1. Goal

Web-ui review criterion 5 (`agents/profiles/web-ui/review-criteria.md`)
admits a fixed size only as a token reference or as a literal equal in
value and unit to a named measurement token, a negative offset as the
negative of one. The landed designs of specs 230, 248, 249, 378, 379 and
382 draw lengths that no token record and no declaration of the web app's
stylesheet name, and the web app copies them. A later pull request that
touches one of those lines can be refused for a value an approved design
drew. Spec 412 closed the gap for new designs and for spec 241's design,
and left these for this issue.

The issue asked that the token records be checked first. They were: the
records of specs 112, 115, 230, 241, 248, 249, 379 and 382 (spec 378's
design has none) declare no custom property of 240px, 160px or 9px, and
neither does `web/src/app/styles.css`. The same reading of the square
bracketed values in the six designs' `.tsx` sources and in the web app's
`.tsx` files found five more lengths of the same kind, in the same designs
and, for three of them, on the lines next to the ones the issue cites:
200px (spec 230's editor while loading, spec 248's timezone section while
loading, and `web/src/features/board-timezone/ui/TimezoneSectionView.tsx`),
168px and 248px (spec 248's design, the same view and
`web/src/features/board-timezone/ui/ZonePicker.tsx`), and 86px and 78px
(spec 230's editor while loading). The issue's defect is the unnamed
length of these designs, which a later pull request on the same lines
meets the same way, so this spec names them too. Every other bracketed
length in those sources already equals a measurement token the app's
stylesheet declares. Spec 230's design also writes the literal colour
`#000000` in two shadows, where the later kits and the app write
`var(--color-panel-off)`.

As spec 412 did for spec 241's design, this spec gives each unnamed length
a named token, in the record of the design that first drew it and in the
app's stylesheet with the same value; makes the literal colour a token
reference; rewrites no size in any markup; and changes no render. Once it
is built, every length in a square-bracketed value of a `.tsx` file of the
six designs or of the web app (tests aside) is zero or equals a named
measurement token, and a test keeps it so.

This is not the correction track: it adds tokens no landed acceptance
criterion names.

**The decisions, and why** *(agent's call)*:

- *The record of the design that first drew the value takes the name.*
  The six designs' records list what each design adds; the set a later
  design and the app use is the sum, which is what
  `web/src/app/styles.css` carries and what every one of these designs'
  stylesheets imports. A value introduced by spec 230 and repeated by
  specs 249, 378, 379 and 382 is spec 230's: a name in spec 230's record
  and in the app's stylesheet covers every copy, as a name in spec 241's
  record covered that design's. So spec 230's record takes 240px, 160px,
  200px, 86px, 78px and 9px, and spec 248's record takes 248px and 168px,
  the two its design introduced. Repeating a name in the later records
  would only make several records declare one token.
- *One name for one value.* A literal is admitted by equality of value, so
  each length needs one name. Where a value has several uses, the name is
  that of the use that introduced it and the record's row lists the rest.
- *Literals stay.* ADR 0042 admits a literal equal to a named token, so no
  class is rewritten and no `@theme inline` entry or utility is added; the
  app's `.tsx` files do not change.
- *The colour becomes a reference.* A literal colour is not admitted even
  when it has a token's value (criterion 5), so spec 230's kit writes
  `var(--color-panel-off)`, the class the app's
  `web/src/widgets/screen-editor/ui/PanelEditor.tsx` already uses there.

## 2. Out of scope

- Any change to a screen, state, copy, layout, breakpoint or computed
  value of the web app or of a design; replacing or regenerating a PNG.
- Any `.tsx` file of the web app: their size literals stay as written and
  no colour there is a literal (a reading of web/src found none in a
  square-bracketed value).
- The designs of specs 249, 378, 379 and 382: their sources and records
  are not changed. The names their lengths need come from the records of
  specs 230, 241 and 248 and from the app's stylesheet.
- The disc mask of the LED look's still, written inline in the kits of
  specs 230, 249, 379 and 382 as a `radial-gradient` with `#000`: a mask's
  colour sets only its opacity and draws no colour, and the app draws the
  LED look with its WebGL shader, so no implementation copies it.
- The colour values spec 379's design draws as content (the pixels of its
  sample images, a colour field's value, the presets a person picks): they
  are data a person chooses or uploads, not styling.
- Inline style values and the rules of the designs' and the app's own
  stylesheets: the test reads square-bracketed class values, as spec
  412's did. A reading of web/src found pixel lengths outside a bracketed
  value only in comments.
- Web-ui and design review criteria and instructions, and every profile:
  not changed.
- The console's design and stylesheet, and spec 241's design (spec 412
  named its literals).
- The charter, recorded maintainer decisions, the security review, the
  sensitive-path list, the scope gates and which reviews must approve.

## 3. Acceptance criteria

The *app stylesheet* is `web/src/app/styles.css`. *Spec 230's record* is
`specs/230-layout-editor/design/tokens.html` and *spec 248's record* is
`specs/248-web-board-timezone/design/tokens.html`. The *six designs* are
the `design/` directories of specs 230, 248, 249, 378, 379 and 382, and
their *design sources* are the `.tsx` files directly under them. The *app
sources* are the `.tsx` files under `web/src` whose names do not contain
`.test.`. A *measurement token* of the app stylesheet is a custom property
it declares whose entire value is a single length in px. Text quoted
below is word for word, with line wrapping allowed.

- AC-1. **Spec 230's record names six lengths its design draws.** Given
  spec 230's record after the implementation, then its `:root` block
  declares these six custom properties with these values, beside the
  tokens it has, under a comment that names spec 553, and the table
  "Spacing, sizes, radii, lines" has a row for each that gives the name
  in a `<code>` element, the value and the use:

  | Token | Value | Used for |
  | --- | --- | --- |
  | `--size-screen-select` | `240px` | the editor's `Screen` selector from 720px; the same length is a loading placeholder's width in the designs of specs 248 and 379 and the top padding of spec 379's plain confirmation from 720px |
  | `--size-placeholder-xl` | `160px` | a loading placeholder of the boards list, and of a board's settings while they load |
  | `--size-placeholder-2xl` | `200px` | a loading placeholder of the editor while it loads, and of the timezone section in spec 248's design |
  | `--size-loading-bar` | `86px` | the height of the editor's loading placeholder under its heading, below 720px |
  | `--size-loading-bar-wide` | `78px` | the height of the same placeholder from 720px |
  | `--size-handle-offset` | `9px` | how far the resize handle's 14px square reaches past the selected placement's corner, written as its negative: half the square and the 2px selection outline |

  The record's opening paragraph says, after its existing text, that spec
  553 added these six names for values the design already drew, and that
  no value changed. The existing rows, values and tokens, the five tokens
  spec 230 added and the paragraph under the table are unchanged.

- AC-2. **Spec 248's record names the two lengths its design introduced.**
  Given spec 248's record after the implementation, then its `:root` block
  declares these two custom properties with these values, beside the
  tokens it has, under a comment that names spec 553, and the table
  "Spacing, sizes and radii" has a row for each that gives the name in a
  `<code>` element, the value and the use:

  | Token | Value | Used for |
  | --- | --- | --- |
  | `--size-zone-choice` | `248px` | the choice box (`Once saved, the clock shows`) from 720px |
  | `--size-button-placeholder` | `168px` | the loading placeholder of the section's button from 720px |

  The paragraph under that table, which reads "The choice box is 248px
  wide from 720px (a fixed width of the component, not a token).", reads
  instead:

  > The choice box is 248px wide from 720px: spec 553 named the width
  > `--size-zone-choice`; the markup keeps the literal, which equals it.

  The record's opening paragraph says, after its existing text, that spec
  553 added these two names for values the design already drew, and that
  no value changed. Every other row, value and token is unchanged.

- AC-3. **The app's stylesheet carries the same eight tokens.** Given the
  app stylesheet after the implementation, then its `:root` block
  declares the eight custom properties of AC-1 and AC-2 with the same
  names and values, with the other sizes and after spec 412's, under a
  comment that names spec 553 and says what the tokens are for. No
  existing declaration changes, and no `@theme static` or `@theme inline`
  entry is added.

- AC-4. **Spec 230's literal colour becomes a reference; nothing else in
  the markup changes.** Given the sources after the implementation, then
  in `specs/230-layout-editor/design/editor-kit.tsx` the class
  `shadow-[0_0_0_1px_#000000]` reads
  `shadow-[0_0_0_1px_var(--color-panel-off)]`, and the class
  `shadow-[0_0_0_1px_#000000,inset_0_0_0_1px_#000000]` reads
  `shadow-[0_0_0_1px_var(--color-panel-off),inset_0_0_0_1px_var(--color-panel-off)]`,
  the classes the app's
  `web/src/widgets/screen-editor/ui/PanelEditor.tsx` uses for the same
  outlines. These are the only changes to a `.tsx` file that is not a
  test. Every size literal stays as written, in the six designs and in
  the app (`tablet:w-[240px]`, `w-[240px]`, `tablet:pt-[240px]`,
  `w-[160px]`, `w-[200px]`, `h-[86px]`, `tablet:h-[78px]`,
  `tablet:w-[168px]`, `tablet:w-[248px]`, `right-[-9px]` and
  `bottom-[-9px]`): each now equals a named measurement token, or its
  negative, which web-ui criterion 5 admits.

  Every render of spec 230's and spec 248's designs stays true, and no PNG
  under any of the six designs is changed, added or removed: spec 230's
  design stylesheet (design.css there, unchanged) imports the app
  stylesheet, whose `@theme static` block declares `--color-panel-off` as
  `#000000`, the colour the outlines were rendered with, and neither that
  design stylesheet nor the design stage's base tokens redeclare it. The
  records are not rendered.

- AC-5. **A test pins the names and the membership.** Given the normal
  test suite, then `web/src/app/tokens.test.ts` keeps its spec 412 tests
  unchanged, its header comment also names spec 553, and it gains tests
  that read the two records, the app stylesheet, the design sources and
  the app sources from disk and assert:

  - *parity:* each of the six names of AC-1 is declared in spec 230's
    record's `:root` block and each of the two names of AC-2 in spec
    248's record's `:root` block, with the value AC-1 or AC-2 gives, and
    appears in that record inside a `<code>` element; and each of the
    eight is declared in the app stylesheet with the same value;
  - *membership:* in the design sources and in the app sources, every
    length written as a number followed by `px` inside a square-bracketed
    arbitrary value of a class (the sign before it set aside) is `0px` or
    equals the value of a measurement token of the app stylesheet; the
    assertion names the file and the bracketed value that fails, and
    asserts that it met at least one length in each of the two sets;
  - *no literal colour in a class:* no square-bracketed arbitrary value
    in the design sources or the app sources holds a `#` followed by
    three to eight hexadecimal digits.

## 4. Interfaces and files

No interface, schema, dependency or package script changes, and no path
here is a sensitive path. The implementation changes exactly these files:

- `specs/230-layout-editor/design/tokens.html`: the six declarations,
  their rows and the sentence in the opening paragraph (AC-1). A file of
  a landed design; it is not rendered, so every render there stays true.
- `specs/230-layout-editor/design/editor-kit.tsx`: the two shadow classes
  (AC-4). A file of a landed design; the reference resolves to the
  literal's value, `#000000`, so every render there stays true.
- `specs/248-web-board-timezone/design/tokens.html`: the two
  declarations, their rows, the sentence under the table and the sentence
  in the opening paragraph (AC-2). A file of a landed design; it is not
  rendered, so every render there stays true.
- `web/src/app/styles.css`: the eight declarations (AC-3).
- `web/src/app/tokens.test.ts`: the new tests and the header comment
  (AC-5).

No PNG changes. No other file of the six designs changes: their design
stylesheets import the app stylesheet, which gains the tokens. No `.tsx`
file under web/src changes.

The tests that pin what changes were searched for. The only test files
that read `web/src/app/styles.css` or a design's `tokens.html` are
`web/src/app/tokens.test.ts`, which gains AC-5's tests and keeps its own,
whose assertions stay true (spec 241's record and design are untouched,
and no `.tsx` under web/src gains `#000000a0`), and
`web/src/app/styles.test.ts` (spec 266), which compiles the stylesheet
against the classes the sources use: it needs no change, because the
added declarations are plain custom properties in `:root` that add or
remove no utility, and the two shadow classes AC-4 writes are the ones
the app already serves. The scheduler's profile and gate tests name
tokens.html only as a word in a profile's text. No test, story or
end-to-end file asserts the shadow classes of spec 230's kit or a size
literal this spec names.

## 5. Verification

- CI's required `test` check runs `pnpm test`, which carries AC-5's tests:
  parity holds AC-1's and AC-2's declarations and AC-3's, membership holds
  that every bracketed length is named, and the colour assertion holds
  AC-4. On the completed tree the membership assertion meets these
  lengths in the design sources: 0px, 1px, 2px, 3px, 4px, 9px, 14px,
  28px, 48px, 78px, 86px, 96px, 112px, 128px, 144px, 160px, 168px, 200px,
  240px, 248px and 280px; and these in the app sources: 0px, 1px, 3px,
  4px, 9px, 12px, 14px, 20px, 24px, 28px, 48px, 64px, 88px, 96px, 112px,
  128px, 144px, 160px, 168px, 176px, 200px, 240px, 248px, 280px, 320px
  and 1040px. Each is 0px, one of the eight lengths this spec names, or
  the value of a measurement token the app stylesheet declared before
  (`--line`, `--line-focus`, `--size-mark-drop`, `--space-1`,
  `--space-3`, `--space-6`, `--space-12`, `--space-16`, `--text-sm`,
  `--text-lg`, `--text-xl`, `--size-placeholder-xs`, `--size-thumb`,
  `--size-placeholder-md`, `--size-placeholder-lg`, `--size-term`,
  `--size-fact-term`, `--size-side`, `--size-code-panel` and
  `--size-claim`).
- The implement stage runs the new tests before it changes the records,
  the stylesheet and the kit, and reports in the pull request's
  description that parity, membership (naming a file and one unnamed length
  from this list: 240px, 160px, 200px, 168px, 248px, 9px, 86px or 78px;
  the assertion may stop at the first such length and may reach only one
  of the two sets, so it need not name them all) and the colour assertion (naming spec 230's
  editor-kit.tsx) fail on that tree. This is a claim the review reads; the
  tests on the completed tree are the evidence.
- The review stage checks by reading: the records' rows and declarations
  and the stylesheet's declarations against AC-1, AC-2 and AC-3; the
  sentence under spec 248's table word for word; that the list of changed
  files it is handed holds only the five files of section 4 and no PNG;
  and that the diff of `specs/230-layout-editor/design/editor-kit.tsx`
  changes only the two classes AC-4 names, so no computed value differs
  from what the landed renders show.

## 6. UI design

Screens: none

Everything a person sees once this is built is as the landed designs show
it: `specs/230-layout-editor/design/` and
`specs/248-web-board-timezone/design/` (whose sources change without a
render changing), and the designs of specs 249, 378, 379 and 382 (not
changed). Spec 230's outlines keep their computed colour, every size keeps
its value, and no screen, state or viewport of the web app changes: no
`.tsx` file of the app changes. The spec adds token names to two records
and the app's stylesheet and one colour notation to a kit, and needs no
design decision.

## 7. Open decisions

None.
