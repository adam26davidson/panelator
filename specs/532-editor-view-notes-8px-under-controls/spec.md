# 532. The editor's view notes sit 8px under the view controls, as the landed designs draw them

Status: written 2026-12-27 for issue #1608; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks no spec: no criterion or design of a landed spec is superseded or
amended, since the app is brought to what the landed designs already draw.
Not a correction of a landed spec (spec 200): no landed acceptance criterion
gives the gap between the view controls and the notes under them (spec 230
AC-14 and AC-15 ask for the lines and their text, not their place), so the
code change does not make `main` do what a criterion already asks, and the
test of AC-4 here checks what no landed criterion asks.
Class: bug. Domain: web-ui (no screen changes against the landed designs:
section 7). No sensitive path.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Checks arrive with the layer");
[spec 230](../230-layout-editor/spec.md) AC-14 (the `Draft`/`Applied` switch,
the line that the board was last sent, `Applied` disabled with the reason),
AC-15 (the look toggle disabled with the reason) and its design
([design/editor.stories.tsx](../230-layout-editor/design/editor.stories.tsx),
`ViewControls`; [design/flow.md](../230-layout-editor/design/flow.md), "The
panel column, 12px apart" and "under the switches one 14px muted line says
why");
[spec 249](../249-editor-preview-in-board-timezone/spec.md) section 7 and its
design `editor-board-zone`;
[spec 378](../378-simulator-fonts-animations-storage-and-logs/spec.md)
section 7 and its design `editor-preview-budget` (its flow.md, "Place in the
reading order": after the block, the notes of the view, `What the board was
last sent…`, `Applied is unavailable…` and the LED look's reason);
[spec 382](../382-web-widget-logs-and-errors/spec.md) section 7 and its
design's `ViewControls` (`design/kit.tsx`).

## 1. Goal

Every landed design that draws the editor's view controls (specs 230, 249,
378 and 382) wraps the controls' block (the `Show on the panel` switch, the
board's timezone line, the `Look` switch and the budget line) and the view's
notes under it in one element, `flex flex-col gap-2`: a note sits 8px under
the block. Spec 230's design draws both notes it has there, `What the board
was last sent…` in `Applied` and `Applied is unavailable…` with no applied
screen, and its flow.md puts the LED look's reason in the same place, "under
the switches", as one 14px muted line. Spec 378's flow.md lists all three as
the notes of the view that follow the block.

The app (`web/src/widgets/screen-editor/ui/ScreenEditor.tsx`) puts the block
and the three notes side by side as children of the panel column, which is
`flex min-w-[0px] flex-col gap-3`, so each note sits 12px under the block (or
under the note before it). This spec makes the app draw what the designs
draw: the block and the notes in one `flex flex-col gap-2` element, which
stays the first child of the panel column, at 12px from what follows it.

What each note says, when it is shown, the DOM order, the block's own
layout and everything else in the panel column are unchanged.

## 2. Out of scope

- Any change to the designs of specs 230, 249, 378, 379 or 382, or to any
  PNG under them: the app is brought to them (ADR 0037 needs no new design,
  since nothing a design draws changes).
- The text of any note, the conditions under which it is shown, and the
  order of the notes.
- The inner layout of the controls' block (its `gap-3` on mobile and its
  three-column grid from 720px, spec 249 and spec 378), the budget line's
  place inside it, and the timezone line.
- The other-panel notice (spec 230 AC-7), the panel, its caption, the
  preview's error, the add control and the log panel: they stay children of
  the panel column, 12px apart, as spec 230's flow.md says ("The panel
  column, 12px apart: the view controls; the other-panel notice (AC-7) when
  it applies; the panel view; its caption; the add control").
- The loading state (`web/src/pages/editor/ui/EditorStates.tsx`), which has
  no view controls.

## 3. Acceptance criteria

- AC-1. **One element holds the block and the notes.** Given the editor is
  rendered (`ScreenEditor`, in `Draft` or `Applied`, with or without an
  applied screen), when the panel column is read, then its first child is
  one element whose class list holds `flex`, `flex-col` and `gap-2`, and
  that element's first child is the view controls' block (the nearest
  element holding both the `Draft` radio and the `LED look` radio), with
  that block's classes unchanged. The panel column keeps its classes
  (`flex min-w-[0px] flex-col gap-3 desktop:col-start-1 desktop:row-start-1`).

- AC-2. **Each note is in that element.** Given the editor shows any of its
  three view notes, then the note is a child of the element of AC-1, after
  the block:
  - `Applied is unavailable: nothing has been applied to this board yet.`,
    shown with no applied screen (spec 230 AC-14);
  - `What the board was last sent, applied <time>. Read-only: switch to Draft
    to edit.`, shown in `Applied` (spec 230 AC-14);
  - the LED look's reason (`LED look needs at least 3 screen pixels per LED;
    this panel has <n>.` or `LED look is unavailable: this browser cannot
    create WebGL2.`), shown while the look toggle is disabled (spec 230
    AC-15).

  Their order among themselves is as on `main`: the `Applied is
  unavailable…` line or the `What the board was last sent…` note (never
  both, since one needs no applied screen and the other one), then the LED
  look's reason. Each keeps its element (`p`), its classes
  (`text-sm text-muted`) and its text.

- AC-3. **The rest of the column is unchanged.** Given the editor is
  rendered, then the other-panel notice (when the screen's panel differs
  from the board's), the panel view, its caption, the preview's error, the
  add control and every other child the panel column has on `main` are
  still children of the panel column, in the same order, after the element
  of AC-1, and none of them is inside that element. The document order of
  every element of the editor is as on `main`: only the wrapping element is
  added, so the reading order, the focus order, the live region and the
  budget line's place after the timezone line (spec 378 AC-19) are
  unchanged.

- AC-4. **A test holds it.** `web/src/widgets/screen-editor/ui/ScreenEditor.test.tsx`
  gains a `describe` block titled
  `the view notes sit 8px under the view controls (spec 532)` that, for each
  of these renders:
  1. `Draft` with no applied screen (the `Applied is unavailable…` line);
  2. `Applied` with an applied screen (the `What the board was last sent…`
     note);
  3. `Draft` with an applied screen and a board panel (`boardPanel`) of
     64 × 32 against the draft's 128 × 64 (no `Applied` line, the LED look's
     reason, and the other-panel notice);

  finds the block as AC-1 gives it and asserts that its parent's class list
  holds `gap-2` and not `gap-3`, that this parent's parent's class list
  holds `gap-3`, and that each view note shown (found by its text; the LED
  look's reason as the `p` whose text starts with `LED look `, which jsdom
  shows since it creates no WebGL2 context) has the block's parent as its
  own parent. In render 3 it also asserts that the alert titled
  `This screen is for another panel size` is not inside the block's parent
  and lies inside the panel column. In each render it asserts that the
  block's parent is the panel column's first element child.

## 4. Interfaces and files

Changed:

- `web/src/widgets/screen-editor/ui/ScreenEditor.tsx`: the controls' block
  and the three notes (the `Applied is unavailable…` line, the `What the
  board was last sent…` note, the LED look's reason) are wrapped in one
  `<div className="flex flex-col gap-2">`, the first child of the panel
  column (AC-1 to AC-3). No other line changes.
- `web/src/widgets/screen-editor/ui/ScreenEditor.test.tsx`: the `describe`
  block of AC-4.

No exported name, prop or type changes, and no new file.

The tests that pin what this spec changes: the searches of the test files
and of `web/e2e/` for the notes' texts, for `data-budget-line`, for `gap-3`
and for `ScreenEditor` find assertions of the notes' text, of the budget
line's text and of its order after the timezone line (the budget line tests
of `web/src/widgets/screen-editor/ui/ScreenEditor.test.tsx` and the budget
test of web/e2e/editor.spec.ts), none of which this change makes false,
since no text, element or document order changes; no test asserts the gap,
so no existing test changes, and the e2e file is not changed.

No sensitive path is changed or added.

## 5. Design notes *(agent's calls)*

- **The notes move into the designs' wrapper rather than the column's gap
  shrinking.** Making the panel column `gap-2` would also pull the
  other-panel notice, the panel, its caption and the add control to 8px,
  against spec 230's flow.md, which keeps them 12px apart. Only the wrapper
  the four designs draw changes what the issue names and nothing else.
- **The LED look's reason goes with the other two notes.** Spec 230's
  stories render no state with the look toggle disabled, but its flow.md
  draws the reason "under the switches" as the same kind of 14px muted line
  as the `Applied` lines, which its `ViewControls` puts in the `gap-2`
  wrapper, and spec 378's flow.md names the reason among the notes that
  follow the block. So the issue's open question (where the `Applied is
  unavailable…` line and the look's reason sit against the designs) is
  answered by the designs: both sit in the wrapper, 8px under the block.
- **Two notes shown together are 8px apart.** With no applied screen and the
  look toggle disabled, the `Applied is unavailable…` line and the reason are
  both shown; inside the wrapper they are 8px apart, the gap the designs
  give between the lines of that block.

## 6. Verification

- `pnpm test` passes at the repository root (`pnpm test:affected` chooses
  its mode as `AGENTS.md` says), with the web app's checks of
  `web/checks.test.ts` running Vitest over
  `web/src/widgets/screen-editor/ui/ScreenEditor.test.tsx`, whose block of
  AC-4 holds AC-1 to AC-3; CI's required `test` check carries it.
- The implement stage runs the block of AC-4 once against `main`'s
  `ScreenEditor.tsx` before the change and reports in the pull request's
  description that it fails there (on `main` the block's parent is the panel
  column, whose classes hold `gap-3`). The review reads that report as a
  claim; the test itself is what holds the criteria.
- The review checks by reading that the diff changes only the two files of
  section 4, that the only change to `ScreenEditor.tsx` is the added wrapper
  with the three notes moved inside it (their text, conditions and classes
  unchanged, the other children of the panel column untouched), and that no
  file under `specs/` changes, so no design source or PNG does.
- The review compares the panel column of `ScreenEditor.tsx` with the
  `ViewControls` of spec 230's `design/editor.stories.tsx` and of
  `design/kit.tsx` of spec 382: the block and the notes in one
  `flex flex-col gap-2`, the rest of the column at `gap-3` (web-ui review
  criterion 1).

## 7. UI design

Screens: none

The reason: nothing a person sees becomes other than a `design/` on `main`
draws it. The change brings the editor's panel column to the view controls
of the landed designs, which put the notes 8px under the controls' block:
spec 230's `design/` (`editor`, its `ViewControls` in
`specs/230-layout-editor/design/editor.stories.tsx`, the `applied` state and
the disabled `Applied`, and its `design/flow.md` for the LED look's reason
"under the switches"), spec 249's `design/` (`editor-board-zone`), spec 378's
`design/` (`editor-preview-budget`) and spec 382's `design/`
(`editor-widget-log`, `editor-widget-errors`). No design is edited and no
PNG changes.

## 8. Open decisions

None.
