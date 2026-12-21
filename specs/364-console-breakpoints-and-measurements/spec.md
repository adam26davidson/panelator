# 364. The console's breakpoint metadata and measurement tokens agree with its landed design

Status: written 2026-12-21 for issue #882. This spec's build carries out
all amendments. It marks [051-console](../051-console/spec.md) section 7
(by AC-2 and AC-3), [098-web-ui-profile](../098-web-ui-profile/spec.md)
AC-2 and AC-3 (by AC-1), and
[360-landed-design-changes-through-a-new-spec](../360-landed-design-changes-through-a-new-spec/spec.md)
AC-1, its criterion 5 only (by AC-1). All three specs are built (issues
#101, #206 and #881 are closed); the marks are plain. Spec 215's colour
repair is also built (issue #479 is closed) and stays in force.
Class: tooling. Domain: web-ui.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 3 and 9 (agents resolve technical inconsistencies, and the console
follows its reviewed design); [ADR 0042](../../docs/decisions/0042-console-token-values-and-media-queries.md)
(the decision this spec implements);
[ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md)
(render-preserving edits to named landed design sources);
[051-console](../051-console/spec.md) sections 5 and 7 (the console's token
set and design); [098-web-ui-profile](../098-web-ui-profile/spec.md)
AC-2 and AC-3 (implementation and review use the same rule);
[215-console-colours-come-from-tokens](../215-console-colours-come-from-tokens/spec.md)
AC-1 to AC-5 (colours continue to use token references).

## 1. Goal

Reconcile the console's token metadata with what its landed design already
draws, and make web-ui criterion 5 implementable in ordinary CSS. The
console's stories, breakpoint table and viewport tests agree on transitions
at 720px and 1200px; 820px and 1440px are the tablet and desktop render
widths, not the console's layout thresholds. CSS custom properties do not
substitute into media-query conditions.

Keep the layout at every width, not just the three render widths. Record
existing fixed measurements under names and define when literal values are
inside the token set, without weakening the colour-token repair or allowing
arbitrary numbers found somewhere on a tokens page to count as tokens.

This is not the correction track: the fix changes the profile's contract
and adds tokens no landed acceptance criterion names.

## 2. Out of scope

- Changing any screen, state, copy, interaction, layout threshold or computed
  visual value; replacing or regenerating any landed PNG.
- Changing the base tokens in tools/design-stage/src/tokens.css, the render
  viewports, another UI package's token set, or the widget/design profiles.
- Introducing Sass, custom-media expansion, another CSS preprocessor or a
  token generation pipeline. No dependency or package-script change.
- Converting every equal-valued size literal into a variable reference.
  AC-1 deliberately permits exact token-value literals for measurements,
  including existing inline React sizes; colours retain their stricter rule.
- Changing the charter, recorded maintainer decisions, security review,
  sensitive-path list, scope gates or which reviews must approve.

## 3. Acceptance criteria

The *kit CSS* is the CSS template string in
`specs/051-console/design/console-kit.tsx`. The *app CSS* is
`console/src/app/styles.css`. A *measurement token* is a custom property
whose entire value is a single length or percentage and whose name and
value the design's token record explicitly declares and names; a number
occurring only in sample markup, prose, a colour, a shadow or a render's
width is not such a token. Existing base tokens remain available unless a
design explicitly overrides them. Text quoted below is word for word, with
line wrapping allowed.

- AC-1. **One implementable rule for builders and reviewers.** Given the
  web-ui profile, when an implementation is planned, built or reviewed,
  then criterion 5 in `agents/profiles/web-ui/review-criteria.md` reads:

  > 5. The design's tokens are used throughout: the package's stylesheet
  >    carries the token set of `design/tokens.html`, with that of the
  >    design it revises when it revises one (or the base
  >    `tools/design-stage/src/tokens.css` when neither added any), as the
  >    same custom properties. Colours use token references. A fixed size
  >    or radius uses a token reference or a literal exactly equal in value
  >    and unit to a named measurement token; a negative offset may use the
  >    negative of that token's value. Zero, CSS layout keywords, relative
  >    percentage geometry, full-viewport sizing, grid fractions and unitless
  >    ratios are structural values, not missing measurement tokens;
  >    percentage radii still need a named radius token. In media-query
  >    conditions, use literal thresholds matching the design's named
  >    breakpoint tokens and documented bounds, not `var()`: CSS custom
  >    properties cannot be substituted there. Review query direction and
  >    bounds as well as numbers; render viewport widths are not breakpoints.
  >    An unnamed measurement or a value outside this set is a defect.

  Directly after that paragraph, before criterion 6 and as part of 5,
  include this clarification:

  > Full-viewport sizing means 100vh/100vw, not arbitrary viewport-unit
  > measurements. Relative percentage geometry includes chart positions,
  > widths and transforms and skeleton widths; it does not exempt fixed
  > lengths. Unitless ratios include line-height and flex/grid proportions,
  > not React numbers that mean pixel dimensions. SVG viewBox coordinates,
  > paths and drawing-space geometry are not CSS measurements, but the
  > displayed width and height of an icon are. Colour keywords such as
  > `transparent` and `currentColor` retain their CSS meaning; a literal
  > colour is not allowed merely because it has a token's value.

  Other criteria, including inheritance from a revised design and the
  landed-design rule, remain unchanged.

  The sentence in `agents/profiles/web-ui/instructions.md` beginning
  "Put the tokens into the package's stylesheet" and ending "is a defect."
  is replaced with the following; all other instructions stay:

  > Put the tokens into the package's stylesheet as the same custom
  > properties and use them throughout. Colours use token references.
  > Fixed sizes and radii may also use literals exactly equal in value and
  > unit to named measurement tokens, with negative offsets allowed;
  > media-query conditions use literal thresholds matching named breakpoint
  > tokens and documented bounds, never `var()`. Render widths are not
  > breakpoints. Criterion 5 defines structural values and SVG geometry;
  > a measurement outside the named set is a defect.

- AC-2. **Console thresholds, not render widths.** Given the three console
  token records after implementation, then each declares these values:

  | Token | Value | Meaning |
  | --- | --- | --- |
  | `--bp-tablet` | `720px` | inclusive tablet lower bound |
  | `--bp-desktop` | `1200px` | inclusive desktop lower bound |
  | `--bp-tablet-max` | `1199px` | existing inclusive upper bound of narrow/tablet-only rules |

  The app CSS replaces its two stale base-copy breakpoint declarations
  with the console values and adds the third. The kit CSS declares all
  three in `.c-root`, overriding the inherited base breakpoint metadata;
  `tokens.html` declares them in `:root` and names them in its Breakpoints
  table. Comments distinguish console overrides from the unchanged base
  defaults. A mapping comment in each stylesheet records which token each
  of `min-width: 720px`, `min-width: 1200px` and `max-width: 1199px`
  corresponds to. Every existing media condition is unchanged, with the
  same direction, conjunctions and inclusive bounds. No `var()` occurs in
  a condition. In particular, do not silently replace 1199px with an
  exclusive 1200px condition: that would change fractional-width behavior.

  The table keeps its existing ranges and Rendered at column, explicitly
  distinguishing 820 × 1180 and 1440 × 900 render sizes from thresholds.
  It documents 1199px as the retained CSS upper bound, not a new inference
  from render sizes. The base stylesheet's 820px/1440px defaults and the
  renderer's viewports are untouched.

- AC-3. **Every existing fixed measurement has a name.** Given the
  console's token record, then `tokens.html` adds these custom properties
  in `:root`, with one named row per property recording its value and
  existing uses:

  | Names | Values |
  | --- | --- |
  | `--size-N`, for N in `1, 2, 3, 5, 10, 18, 22, 30, 36, 38, 40, 44, 48, 50, 52, 56, 60, 72, 120, 128, 132, 140, 148, 150, 168, 180, 200, 224, 230, 300, 420, 440, 480, 880, 1160` | exactly `Npx` |
  | `--text-page-mobile` | `24px` (the existing mobile page-title size) |
  | `--radius-2`, `--radius-3`, `--radius-5` | `2px`, `3px`, `5px` respectively |
  | `--radius-pill` | `999px` |
  | `--radius-circle` | `50%` |
  | `--rail-w` | `208px` by default, with the existing `240px` desktop override documented |

  The fixed scale names are intentional *(agent's call)*: they inventory
  measurements already present rather than inventing new component
  semantics or changing their values. Existing space, text and radius
  tokens already cover 4, 6, 8, 12, 14, 16, 20, 24, 28 and 32px. The new
  scale includes inline sizes and loading placeholders (30, 50, 72, 180
  and 300px), not only the stylesheet's lengths. The 224px blocked-row
  column and 480px waiting-message limit are already in the app; their
  rows identify those later console additions, not new design choices.

  The app CSS and kit CSS each declare the same new size, text and radius
  properties with the same values. Their existing rail-width declarations
  and responsive override remain as they are; the token record gains their
  missing documentation. The existing "page title (mobile)", "pill" and
  "tap target" table entries explicitly name their corresponding tokens
  (`--text-page-mobile`, `--radius-pill` and `--size-44`), so
  unnamed prose is not the basis for admitting them. Rows explain that
  literals are admitted by exact value membership under AC-1; a radius
  literal matches a radius token, not an unrelated width percentage.

  Under this rule all nonzero fixed CSS lengths in app CSS and kit CSS,
  and fixed inline sizes in the app and spec 051's stories, belong to the
  recorded set. No source measurement needs replacement: `.c-dot` keeps
  8px (the value of `--space-2`), counts keep 22px, controls keep 44px,
  icons keep 48px where used, and pills keep 999px. The colour declarations
  and references of spec 215 are unchanged.

- AC-4. **No rendered UI changes.** Given any console screen, state or
  viewport, then the computed styling, contents, layout, navigation and
  behavior are unchanged. Only declarations of unused measurement metadata
  and documentation are added or corrected: no selector, ordinary CSS
  declaration, query condition, JSX markup, fixture or interaction changes.
  Under `specs/051-console/design/` the implementation edits only
  `console-kit.tsx` and `tokens.html`, and in the kit only its CSS token
  declarations and comments. The token-page tables are a record of the
  existing design, not screen renders. No story, flow file or PNG changes
  there or in the later console designs of specs 221 and 314. Every landed
  render remains true because none of the changed custom properties was
  referenced by a rendered declaration before this repair, and no existing
  visual token value changes. The breakpoint metadata had no `var()` use.

- AC-5. **Regression tests pin the contract.** Given the normal test suite,
  then `console/test/tokens.test.ts` keeps all colour assertions of spec
  215 and additionally asserts:
  1. AC-2's three breakpoint declarations have exactly their required
     values in each console record, and the global defaults still have
     their original values. Every width condition in app CSS and kit CSS
     is one of the three named direction/value pairs of AC-2; there is no
     variable in a condition. The token page records the same names,
     values, ranges and distinction from render widths.
  2. AC-3's new properties occur with the required values in all three
     records. The record includes the default rail width and its desktop
     override, and app and kit retain both scoped rail-width values.
     Base measurement definitions agree with the base stylesheet; the
     only overridden base tokens are AC-2's breakpoints. Do not compare
     a flattened list of responsive rail-width declarations to a single
     default, or mistake the kit's inherited base tokens for omissions.
  3. All fixed measurements in ordinary declarations of the two CSS
     sources are in the named measurement set, including shorthand
     components, signed offsets, font sizes, borders, outlines and shadow
     lengths. Radius values are checked against radius tokens. Comments,
     token definitions and media conditions are handled separately, not
     counted as ordinary measurement uses.
  4. All literal fixed dimensions in inline styles under `console/src/`
     and in spec 051's TSX design sources are in that same set. React
     numbers in dimension properties mean px; string shorthands are
     checked by length and unit. Also check the numeric `h`, `w`, `r`
     arguments/defaults of `Skel` and displayed icon sizes, including
     helper defaults, rather than misclassifying them as unitless ratios.
     Do not treat metric data, timestamps, font weights, SVG path/viewBox
     coordinates or structural relative geometry as pixel dimensions.
     Existing TypeScript compiler APIs can inspect TSX without adding a
     dependency; tests need not render or execute design sources.
  5. Table-driven negative cases prove an unrecorded 23px length, a 23px
     React dimension, an unrecorded percentage radius, a changed 820px
     tablet threshold, a reversed query direction and a `var()` media
     condition are rejected. Positive cases cover a named 8px dimension,
     named 999px/50% radii, a named negative offset, zero, a chart
     percentage and a unitless line-height. Diagnostics name the source
     and value/condition. The same checker is used on cases and sources;
     it is not merely an assertion of a hard-coded list of known examples.

  Given `tools/scheduler/test/profiles.test.ts`, then new assertions read
  criterion 5 and the instructions through `resolveProfile`, normalize
  whitespace and pin AC-1's replacement texts and clarifications. They
  also retain the existing checks for render viewports, revised-design
  inheritance and criterion 8. No existing profile or colour test is
  removed or narrowed.

  Given `console/test/viewport.test.ts`, then the three-render-width
  checks remain and boundary cases additionally check the shell at 719
  and 720px and table headers at 1199 and 1200px. The shell switches to
  its rail at 720px; Actions, Agents and Parameters show table headers
  only from 1200px. These expectations are independent of metadata
  extraction, so changing a token and a query together does not silently
  move the console's agreed transitions.

## 4. Interfaces and files

The implementation changes only:

- `agents/profiles/web-ui/review-criteria.md`: criterion 5 (AC-1).
- `agents/profiles/web-ui/instructions.md`: the token-use sentences (AC-1).
- `tools/scheduler/test/profiles.test.ts`: profile text assertions (AC-5).
- `console/src/app/styles.css`: token declarations and mapping comments
  only (AC-2 to AC-4).
- `specs/051-console/design/console-kit.tsx`: CSS token declarations and
  mapping comments only (AC-2 to AC-4). The named edit is render-preserving:
  added measurement tokens are not referenced, breakpoint properties are
  unused in declarations, and no ordinary styling or markup changes.
- `specs/051-console/design/tokens.html`: breakpoint metadata, measurement
  declarations and their table rows/documentation (AC-2 and AC-3). It is
  not a story or a rendered screen; the new names document the same
  measurements, so every screen render stays true.
- `console/test/tokens.test.ts`: retain colour tests and add membership,
  metadata and checker cases (AC-5).
- `console/test/viewport.test.ts`: boundary-width regressions (AC-5).

The first three paths match the supplied sensitive-path list. The
implementation retains security review and the existing scope rules; it
changes neither their enforcement nor a protected decision. No schema,
endpoint, state file, dependency, render tool or viewport definition changes.

Test searches for specs 051/098/215, their amended units, all changed file
names, token names, profile wording and breakpoint/size literals found the
existing token, viewport and profile tests above. Those tests must gain
assertions, not relax their existing ones. The renderer test and the
scheduler's console-package bridge need no change: neither asserts the
stale metadata, and the bridge already runs the console test, typecheck
and lint scripts. There is no existing test of the missing size-membership
rule to update elsewhere.

## 5. Verification

- CI's required test check runs the tests of AC-5 through the existing root
  suite and console-package bridge, together with the existing viewport,
  colour, typecheck and lint checks. No test script or workflow is changed.
- The implement stage runs the focused token/profile/viewport test files
  while working, and the repository-required final test command with the
  shell condition. Reports in the PR description are claims, not a
  substitute for the assertions and the required checks' conclusions.
- The review stage reads the head and diff: compare AC-1's exact text,
  token names/values and breakpoint table with AC-2/AC-3; verify that no
  non-token declaration, query, JSX or landed PNG changes (AC-4); read the
  checker and its negative cases, boundary assertions and retained colour
  assertions (AC-5). It runs no command. The source restrictions and
  same-value additions establish render preservation without re-rendering.

## 6. UI design

Screens: none

Reason: all screens, states and viewports stay as
`specs/051-console/design/`, with the additions already landed in
`specs/221-console-running-stage-and-first-snapshot/design/` and
`specs/314-home-lists-blocked-prs/design/`, draw them. This is a
render-preserving metadata/token-record repair under ADR 0037, not a new
layout or UX choice. The two landed design sources the implementation may
edit and the reason each keeps every render true are named in section 4.
No design stage or new render is needed.

## 7. Open decisions

None.
