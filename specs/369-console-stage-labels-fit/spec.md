# 369. Home's stage labels fit without wrapping

Status: written 2026-12-22 for issue #897. This spec's build carries out
all amendments. It amends [051-console](../051-console/spec.md) AC-8
(by AC-1) and section 7 (by section 6), and
[221-console-running-stage-and-first-snapshot](../221-console-running-stage-and-first-snapshot/spec.md)
section 6 (by section 6). Both specs are built (issues #101 and #489 are
closed); the marks are plain.
Class: bug. Domain: web-ui.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 9 (Home's stage progress at mobile, tablet and desktop);
[ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md)
(a changed drawing belongs to a new spec's own design);
[051-console](../051-console/spec.md) AC-8 and section 7 (Home and its
reviewed design);
[221-console-running-stage-and-first-snapshot](../221-console-running-stage-and-first-snapshot/spec.md)
AC-4, AC-5 and section 6 (running-stage meaning and the later Home stories).

## 1. Goal

Keep Home's stage labels readable on one line when implement is finished,
including at tablet width and at the narrow end of the side-rail layout.
The status mark must not occupy a line of its own, and preventing a wrap
must not merely trade it for clipping, overlapping labels or sideways
scrolling.

The app currently gives the six segments and six labels equal
`minmax(0, 1fr)` columns. A done label is a check mark, a space and its
stage name. The tablet render in spec 221's
`design/stage-progress.tablet.png` visibly puts the check above
`implement`. The app and spec 051's kit have the same label-grid rule and
no no-wrap or content-fit provision. The browser test covers visibility
at the three render widths, not line layout.

This is not a correction of a landed criterion: the earlier criteria do
not require labels to fit on one line, and the fix revises the landed
label drawing. It needs a new design, not an edit to the old kit that
would leave the old renders untrue.

## 2. Out of scope

- Changing stage names, their order, statuses or the scheduler's snapshot,
  API, schema, chain accounting or determination of the running stage.
- Shortening or eliding names, dropping status marks, reducing text below
  14px, or hiding the label row at widths where it currently appears.
- Changing the shell's 720px side-rail or 1200px desktop transitions,
  navigation, Home's overall card arrangement, other screens, or compact
  rows for additional claims.
- Editing or regenerating any landed design under specs 051, 221 or 314.
  The old drawings remain historical evidence; this spec owns the revised
  stage-label drawing.
- Fixing token metadata or auditing measurements across the console.
  [364-console-breakpoints-and-measurements](../364-console-breakpoints-and-measurements/spec.md)
  covers issue #882 separately, preserving existing layouts. This change
  uses those existing layout thresholds, not the 820px render width as a
  new breakpoint.
- New dependencies, package scripts, runtime services, deployment work,
  sensitive-path changes or changes to recorded maintainer decisions.

## 3. Acceptance criteria

The six-stage claim has stages in this order: plan, implement, verify,
review, fix, merge. The fixture `fixAfterRedVerify` supplies done plan and
implement, failed verify, pending review, running fix and pending merge.
The requirements also apply when implement is running, failed or pending,
and to the one-stage spec/design claims already supported by Home.

- AC-1. **Every displayed label fits.** Given Home's large current-claim
  card at any supported viewport, when its per-stage label row is visible,
  then each full stage name and its status mark, when present, occupy one
  line together. No name or mark is clipped, ellipsized, obscured or
  painted over another label, and the row remains inside the card without
  horizontal scrolling. Every label remains visibly associated with its
  own segment, in snapshot order. The design may change column allocation
  or the placement of a mark relative to the stage-name column; equal
  columns are not a requirement. Merely adding no-wrap while permitting
  overflow does not satisfy this criterion.

- AC-2. **Existing meaning and responsive modes remain.** Given the
  current card, then below 720px it retains the compact caption with no
  per-stage labels; from 720px it displays the full label row. Text remains
  at least 14px. Done stages retain ✓, failed stages retain ✕, running
  stages retain their non-colour emphasis, and pending stages have no
  status mark. The four segment statuses remain distinguishable as in the
  earlier designs. The running-stage selection, accessible bar name,
  caption wording, position and next-stage rule remain spec 221 AC-4's.
  With no running stage, spec 221 AC-5's claim-stage-only caption remains
  visible at every width, regardless of the labels. A one-stage claim
  still fills the available stage-progress width and names its one stage.
  No shell breakpoint or unrelated card content changes.

  *(agent's call)* Keep the existing responsive modes and full names rather
  than introduce a second label-visibility threshold or abbreviations.
  Equal shares waste room beside short names such as `fix`, while the
  longest marked name needs more. The design stage decides the fitting
  geometry and visual association, including whether marks sit outside a
  name's column; it must show that its choice works at the narrow widths,
  not just the standard tablet render.

- AC-3. **Boundary and state regressions are browser-tested.** Given the
  normal test suite, then real-browser tests of the built app cover the
  six-stage card at viewport widths 390, 719, 720, 760, 819, 820, 1199,
  1200 and 1440px. At every width from 720px they assert one-line label
  content including each displayed mark, non-overlap between adjacent
  label contents, containment within the card, and no document or card
  horizontal overflow. They also assert the label/caption visibility of
  AC-2. At 820px and at each layout transition (720px and 1200px), include
  implement running, done and failed variants, so that the longest name
  is tested both with and without a mark and with running emphasis.
  Include a pending implement variant and a one-stage claim at 720px and
  820px, and retain the no-running-stage caption checks at all three
  standard render widths. The status/label association follows the
  approved design; geometry assertions inspect rendered text/mark boxes,
  not just the presence of a no-wrap CSS declaration or a fixed row height.

- AC-4. **Semantic tests do not depend on incidental label markup.** Given
  the Home screen tests, then they continue to assert stage order, full
  names, statuses, done/failed marks, and spec 221's accessible name and
  caption cases. If the design separates marks from names or changes
  wrappers, assertions select each logical stage label rather than every
  descendant span. Existing fixtures are reused and extended without
  weakening the earlier meaning assertions. The design and implementation
  use the same label arrangement and fitting rule.

## 4. Interfaces and files

- `console/src/pages/home/Home.tsx`: the stage-progress markup and layout
  inputs for AC-1 and AC-2; no change to the running-stage selection or
  snapshot data contract.
- `console/src/app/styles.css`: stage-progress styles for AC-1 and AC-2,
  using the existing token set and existing responsive thresholds.
- `console/test/viewport.test.ts`: extend the existing real-browser
  stage-progress tests with AC-3's geometry, boundary and state coverage;
  keep the shell, typography, overflow and no-running-stage checks.
- `console/test/screens.test.tsx`: preserve and, where markup changes,
  adapt the stage-label assertions under Home's stage progress for AC-4.
- `console/test/fixtures.ts`: reuse the existing stage-progress snapshots
  and add only the variants needed for AC-3 and AC-4.
- `specs/369-console-stage-labels-fit/design/`: this spec's new stories,
  renders, token record and flow notes, produced by the design stage as
  section 6 describes. The implementation reads the approved artifacts;
  the implementation PR does not edit them.

Repository-wide searches for specs 051 and 221, the stage-label class,
StageProgress, the changed source filenames and the marked label text
found the relevant assertions in the two console test files above.
The current screen test collects every descendant span and compares
strings such as `done:✓ implement`; it must retain the semantic assertion
without assuming that markup shape. The viewport test currently checks
visibility and document overflow only; it must gain the geometry checks.
The colour tests in console/test/tokens.test.ts and the package-script
bridge in tools/scheduler/test/console-package.test.ts need no change:
no colour contract or test script changes, and the bridge already runs the
console tests. No sensitive implementation path is needed.

## 5. Verification

- **CI's required test check:** the normal root suite reaches the console's
  own test, typecheck and lint scripts through its existing package bridge.
  The extended browser tests implement AC-3; the screen tests implement
  AC-4 and retain spec 221's accessible-name and caption assertions. Tests
  wait for the loaded card and fonts before measuring text. Line checks
  inspect the rendered name and mark together, with a small documented
  subpixel tolerance, and do not assume one text node or one span.
- **Design stage and visual review:** render the states and viewports in
  section 6, inspect the actual narrow-width artifacts for detached marks,
  wrap, overlap, clipping and ambiguous segment association, and check that
  all other Home content and shell geometry stay unchanged. Record the
  chosen geometry and boundary evidence in this spec's flow notes.
- **Implementation review, by reading:** compare the changed-file list and
  diff with section 4, the implementation with the approved new design,
  and the browser assertions with AC-3's complete matrix. Check that the
  fitting rule handles the current card's available width on both sides
  of 1200px, where Home changes columns, rather than assuming a wider
  viewport always means a wider card. Read the required checks' conclusions.
  No reviewer command, physical display check or live console access is
  required, and no criterion rests solely on an implementer's report.

## 6. UI design

Screens: home-stage-label-fit

This design revises only the current card's stage-progress label layout in
`specs/051-console/design/` (Home and the shared kit) and
`specs/221-console-running-stage-and-first-snapshot/design/`
(stage-progress, including its done-implement tablet story). It does not
edit either landed directory. Its drawing governs the changed stage
progress; earlier designs, including spec 314's blocked-PR addition,
continue to govern everything else.

Flow:

```text
Home with a current claim
  -> render stages in snapshot order
     -> viewport below 720px: existing compact caption
     -> viewport from 720px: fitted full labels and status marks
  -> snapshot changes stage/status: update the same progress view
  -> viewport crosses a layout boundary: refit without user action
```

Artifacts, produced by the design stage in this spec's own `design/`:

- A catalogue story for `home-stage-label-fit`, defaulting to
  `fixAfterRedVerify`, with implement done and a failed verify before a
  running fix. Additional states show implement running, implement failed,
  implement pending, a running merge, no running stage, and a one-stage
  spec/design claim. Reuse the earlier shell and tokens by importing its
  kit without editing it; if local overrides or a local stage-progress
  component are needed, they belong in this design directory.
- Mobile (390 × 844), tablet (820 × 1180) and desktop (1440 × 900) renders
  of these states. Supplementary narrow-boundary renders show the
  done-implement state at 719, 720, 760, 819, 1199 and 1200px widths. The
  flow notes identify which artifact covers each boundary and state.
- A token record inheriting the earlier console tokens. Reuse existing
  measurements and thresholds; do not change the token set or text size
  to squeeze labels into equal columns.
- `design/flow.md` with the final column/mark geometry, how a label stays
  associated with its segment, the responsive rule and component mapping.

Component mapping: the new story's progress view maps to StageProgress in
Home; the large card maps to CurrentCard; the labels, marks and segments
map to that component's corresponding stage entries and stylesheet rules.
No new control, route, tooltip or interaction is introduced. Status updates
and resizing require no click, hover or reload. Preserve spec 221's
accessible progress name and no-running-stage caption. The design stage
owns exact visual geometry within AC-1 and AC-2, not the spec stage.

## 7. Open decisions

None.
