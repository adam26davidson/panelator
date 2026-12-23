# The editor's preview and the board's per-call budget: flow and interaction notes (spec 378)

The one screen of spec 378 section 7, `editor-preview-budget`, as Storybook stories in
`editor-preview-budget.stories.tsx`, each state rendered at mobile (390 × 844), tablet
(820 × 1180) and desktop (1440 × 900) by spec 029's renderer.

## What this design revises

It revises the editor as `specs/249-editor-preview-in-board-timezone/design/` draws it
(`editor-board-zone`), which is spec 230's `editor` screen
(`specs/230-layout-editor/design/`) with the timezone line. Neither landed directory is edited
(ADR 0037).

- **Added:** one line of static text, the *budget line* (spec 378 AC-19), as the last item of
  the view controls' block, on its own row under the switches and the timezone line.
- **Replaced:** nothing. The switches' row, the timezone line in each of its forms, the notes
  under the switches, the panel, the caption and everything else are as the two landed designs
  have them, and those designs still govern them.
- **Tokens:** none added or changed, so this directory has no `tokens.html`. The line uses
  `--color-muted` on `--color-bg`, `--text-sm` (14px), `--leading-normal`, `--font-sans` and the
  spacing the block already has; spec 249's `tokens.html` lists them with their values.

The stories import spec 249's kit (`kit.tsx`: the app's frame, the panel's still, the fixtures)
and, through it, spec 249's stylesheet, which is the app's token set. The app's `Segmented`,
`Dot`, `Button` and the other shared components come from `web/src/shared/ui`. The rest of the
editor's markup is restated from spec 249's story file, which exports only its stories; the only
new markup is `BudgetLine` and its place in `ViewControls`. The engine does not run in the
stories: the panel is the clock's golden frame, as in the two landed designs.

## States and their stories

| State | Story | Renders (desktop; `.mobile`, `.tablet` beside each) | What it shows |
|---|---|---|---|
| `default` | `editor-preview-budget--default` | `editor-preview-budget.png` | spec 249's `default` (`Draft`, `Board timezone: Europe/Berlin`) plus the line |
| `applied` | `editor-preview-budget--applied` | `editor-preview-budget--applied.png` | the switch on `Applied`: the same line in the same place, above the view's own note |
| `zone-unread` | `editor-preview-budget--zone-unread` | `editor-preview-budget--zone-unread.png` | spec 249's longest timezone line (the read failed) with the budget line under it |

## The copy

One sentence, the same in every state:

> The preview does not apply the board's per-call time budget, so a widget that is too slow for the board still runs here.

It states both facts of AC-19: the preview does not apply the budget, and a widget too slow for
the board still runs in it. `so` joins them because the second follows from the first, as in
spec 249's fallback sentences. `per-call time budget` is the term of `sdk/widget-budget.md`,
which a widget's author meets there. The sentence does not say what the board does with such a
widget: that report is `web-widget-logs-and-errors`, and the line must stay true without it. The
unit test and the browser test of AC-19 match this copy exactly.

## How it is drawn

A paragraph in the muted 14px style of `Board timezone:` and of the editor's other notes under
the switches: `--color-muted` (#a7b1be) on `--color-bg` (#0e1116), 8.7:1, line height 1.55. No
dot, no icon, no box. The warn dot of spec 249's fallback lines says that the preview shows
something other than the board because something went wrong; the budget line is a standing fact
that is true of every preview, so it is quiet, and in `zone-unread` the two read apart: the
fallback in full text colour after its dot, the budget line muted under it.

## Place in the reading order

DOM order in the view controls' block: the `Draft`/`Applied` switch, the timezone line, the
`Look` switch, **the budget line**. Then, as today, the notes of the view (`What the board was
last sent…` in `Applied`, `Applied is unavailable…`, the LED look's reason, the other-panel
message), the panel and its caption.

- The line is read after spec 249's timezone line in every state that has one, and after the
  `Show on the panel` and `Look` groups. It is the last thing in the block that says what the
  panel shows and how; the panel follows.
- It sits after the `Look` switch, not between the timezone line and that switch, so that the
  two controls are not parted by a second paragraph on mobile, and so that from 720px its place
  on screen is its place in the DOM.
- It comes before the view's notes so that it does not move when the switch changes:
  `What the board was last sent…` appears and goes under it.

## Layout and wrapping at each viewport

| Viewport | The block | The budget line |
|---|---|---|
| mobile, 390 (under 720px) | one column, 12px apart: the switch at full width, the timezone line, the look switch at full width, the budget line | the column's width, 358px: three rows of text |
| tablet, 820 (from 720px) | spec 249's grid `auto 1fr auto`, 24px between columns, 8px between rows: row 1 the switch, `Board timezone: <Z>`, the look switch | the next row, across all three columns, 772px: one row of text that fills it (about 770px in the renderer's font) |
| desktop, 1440 (from 1200px) | the same grid in the panel's column, 960px wide | the next row, across all three columns: one row of text, about 770px of the 960px |

- With a fallback timezone line (`zone-unknown`, `zone-unread`), which spec 249 puts on row 2
  across the three columns, the budget line is on row 3, 8px under it. With no timezone line
  (spec 249's `pending`) it is on row 2.
- The line never shares the switches' row. At every width from 720px that row is exactly as
  spec 249 draws it, so the line cannot push the `Draft`/`Applied` switch, the timezone line or
  the look switch off it.
- It wraps as any paragraph does and is never truncated: two rows of text in a column narrower
  than the sentence, about 770px (viewports from 720px to about 820px, and from 1200px to about
  1250px, where the inspector's column first takes its 384px; with a wider system font, a
  little further). Two rows are as good as one: nothing depends on the count.
- It is above the panel, in the flow of the column: it covers nothing, and the panel moves down
  by the line's height (22px in one row, 65px in three on mobile) plus the gap.
- The gap from the block to the view's notes and to the panel is the one the editor has today;
  this design does not change it.

## When the line is shown

Whenever the screen editor is drawn: `Draft` and `Applied`, with placements and with none, with
a placement whose module is missing, on a screen for another panel size, while the panel is
unlit (the modules or the timezone are still loading, spec 249's `pending`), and while the
preview has stopped with an error. It does not wait for the preview and does not go when the
preview fails, so nothing appears or shifts as the preview starts. It is not part of the
editor's `loading`, `failed` and `not-found` regions, which draw no panel.

The app renders it when the engine's constant `OVERRUNS` is `"not-emulated"` (AC-19). That is a
build-time fact, not a state of the screen: there is no state of this design without the line.

## Interaction notes

- Static text: no `role="status"`, no `aria-live`, no `role="note"`. It is never announced; a
  screen reader reaches it in reading order after the `Look` group.
- It is not a control: no link, no button, no tooltip, no dismissal, and it is not remembered as
  read. It is not focusable, so the focus order of the editor is unchanged.
- It does not describe the panel (`aria-describedby` of the panel stays the caption alone), so
  the panel's announcement is not lengthened on every focus.
- Text is 14 CSS pixels at 8.7:1 at every viewport. The line adds no tap target.

## Flow

```text
open the editor of a board
  -> the screen editor is drawn (Draft or Applied, any placements, the panel lit or not)
     -> the budget line is shown under the switches, after the timezone line
  -> switch Draft/Applied, change the look, select, edit, add, remove, save, apply,
     a preview that stops or runs again: the line does not change or move
  -> the timezone read settles: the timezone line appears above the budget line
     (beside the switches from 720px, or on its own row for a fallback sentence)
```

| From | Event | To |
|---|---|---|
| spec 230's `editor` `loading` | the editor's data arrives | `default` (or spec 249's `pending`, `zone-unknown`, `zone-unread`), each with the line |
| `default` | `Applied` on the switch | `applied`: the same line, the view's note under it |
| `applied` | `Draft` on the switch | `default` |
| `zone-unread` | the editor is opened again and the read answers | `default` |
| any state with the line | an edit, Save, Apply, a look change, a preview failure or `Run again` | the same state; the line is unchanged |

The screen has no new transition and the line starts none.

## Component mapping (spec 378 section 4)

| Piece in the stories | In the app |
|---|---|
| `BudgetLine` | `web/src/widgets/screen-editor/ui/ScreenEditor.tsx`: `<p data-budget-line="" className="text-sm text-muted tablet:col-span-3">`, the last child of the view controls' grid (after the look switch's cell), rendered when `OVERRUNS` of `@panelator/simulator` is `"not-emulated"` |
| `BUDGET_COPY` | the paragraph's text there, and the expected text of the tests in `ScreenEditor.test.tsx` and `web/e2e/editor.spec.ts` |
| `ViewControls` (the grid with the two lines) | the view controls' block in `ScreenEditor.tsx`; its grid classes are unchanged |
| `ZoneLine`, `Head`, `StatusBar`, `Caption`, `AddControl`, `Layers`, `Inspector` | as landed (specs 230 and 249); not changed by this design |
| the stories `default`, `applied`, `zone-unread` | the editor's stories in `web/src/pages/editor/ui/`, which show the line wherever they draw the screen editor; no story is added for it |
| `Screen`, the panel's still, the stylesheet | story only, from spec 249's `kit.tsx` |
