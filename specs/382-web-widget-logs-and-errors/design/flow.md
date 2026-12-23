# Spec 382 design: a placement's log, and the board's stopped widgets

This design revises two landed designs (ADR 0037) and edits neither:

- the editor as `specs/379-web-assets-and-pickers/design/` (`editor-image-preview`) and
  `specs/378-simulator-fonts-animations-storage-and-logs/design/` (`editor-preview-budget`) draw it,
  which is the `editor` screen of `specs/230-layout-editor/design/` with the timezone line of
  `specs/249-editor-preview-in-board-timezone/design/`;
- the boards list as `specs/379-web-assets-and-pickers/design/` (`boards-images-link`) draws it, which
  is the `boards` screen of `specs/241-web-login-and-boards/design/`.

**Added:** the log panel (a new region of the editor), the summary of stopped widgets, the mark on a
stopped placement's row and outline, and the line on a board's entry.
**Replaced:** in the `flow.md` of spec 230's design, `Apply` disabled at the status `Applied` and the
sentence under that status, when the board reports a stopped widget ("Apply at Applied" below); and
"no outlines in the `Applied` view", for a stopped placement only. Everything else on both screens is
as the earlier designs have it. The kit is spec 379's by import; `kit.tsx` here copies the editor's
regions that change. One token is added (`tokens.html`).

Screens: `editor-widget-log`, `editor-widget-errors`, `boards-widget-errors`. Fixtures: board
`kitchen` (128 × 64, firmware `0.4.1`), screen `Morning` applied 12 Dec 2026, 09:14; today is 13 Dec
2026; `image-1` shows the gif `aurora`.

## Flow

```text
/boards                                             boards-widget-errors
  an entry whose board stopped a widget says `Stopped <n> widget(s)` under the name
  -> the name (the link is as it was) -> /boards/<id>
/boards/<id> (the editor)
  the board reports a stopped widget                editor-widget-errors
    -> the summary appears under the status bar; the row and the outline get the mark;
       the live region says `The board stopped <id>.` once
    -> Apply (enabled also at Applied) -> spec 230's apply, unchanged
       -> the backend drops the errors -> the summary and the marks go, with no reload
       -> the board stops it again -> the summary and the marks come back
    -> switch to Applied                             editor-widget-errors--applied-view
  Draft, select a widget                             editor-widget-log
    -> the log panel is headed with its id: Preview | Board
    -> a line arrives: the list stays at its end; or, when the reader has scrolled away,
       stays where it is and `Newest line` appears  editor-widget-log--long-lines
    -> `Newest line` -> the list is at its end, the control goes, focus moves to the list
  Applied, or nothing selected                       editor-widget-log--none-selected
    -> the panel is one sentence
```

| From | Event | To |
|---|---|---|
| boards list | the reports of a board hold an error (first show, or a 15-second refresh) | the entry with its line |
| boards list | the reports hold none, the read failed or has not answered | the entry as it was |
| boards list | the board's name | the editor |
| editor, any state | an error the page had not shown | summary, marks, one sentence in the live region |
| editor, status `Applied`, with an error | `Apply` | spec 230's apply; the errors go when the backend's list drops them |
| editor, `Draft` | select a placement | the log panel of that placement |
| editor, `Draft` | deselect, or switch to `Applied` | the log panel's sentence |
| log panel, a list at its end | a line arrives | the list still at its end |
| log panel, a list scrolled away | a line arrives | nothing moves; `Newest line` shown |
| log panel | `Newest line` | that list at its end |

## Reading order of the editor

Head; status bar (`Save`, `Apply`); the save or apply message of spec 230, when there is one; **the
summary**; the view controls and their lines; the LED panel, its caption, `Add widget`; the layers;
the inspector; **the log panel**. The editor's polite live region (empty in the stories) stands after
the summary. The DOM has this order at every viewport.

| | mobile (below 720px) | tablet (720 to 1199px) | desktop (from 1200px) |
|---|---|---|---|
| Summary | full width, the errors one under another | the same | full width; one error is a column of at most 680px, two or more are two columns |
| Log panel | in the page's flow after the inspector, full width; never an overlay, never over the LED panel | full width under the layers and the inspector | under the LED panel's column, beside the layers and the inspector (grid placement; the DOM order is unchanged, so it is still read and focused after the inspector) |
| The two sources | stacked, `Preview` then `Board`, 24px apart | side by side, two equal columns, `Preview` first | the same as tablet |

The sources are never merged and never switched: both are in view together from 720px, which is what
comparing the preview with the board needs, and below it each is whole under the other.

## The log panel (AC-6 to AC-9)

A `section` named by its group heading `Log`. With a selected placement in `Draft`, the placement's
`id` stands under the heading (monospaced, 20px, as the inspector shows it), then the two sources.
Otherwise the panel is the heading and one sentence, in the look of the inspector's empty sentence:

> Select a widget in Draft to see its log.

**A source** is a `section` named by its `h3` (`Preview`, `Board`). Its head is a 44px row: the name
at the start and, only while its list is scrolled away from its end, the control `Newest line` (the
kit's secondary `Button`, a down arrow before the words, accessible name `Newest line of Preview` or
`of Board`) at the end. The row is 44px with or without the control, so nothing moves when it comes
and goes. Under the head: the source's sentences (14px), then the list or the sentence that stands
for it.

**The list** (`Lines` in `kit.tsx`): a box on the page's background with the 1px border, at most
`--size-log` (264px: eleven lines) tall, `overflow-y: auto`, never scrolling sideways. It is
`tabindex="0"` with `role="group"` and the name `Preview lines of <id>` or `Board lines of <id>`, so
the arrow keys, Page Up/Down, Home and End scroll it, and it shows the app's focus ring. It is not
`role="log"` and has no `aria-live`. Inside, an `ol`, oldest first.

**A line** is one paragraph in the monospaced face at 14px: the time (muted, `HH:MM:SS` as the
browser's locale writes a time with seconds, in a `time` element whose `datetime` is the full
instant), the level as its word in a column five characters wide, then the text. The text wraps
anywhere at the list's width and the wrapped rows start at the list's edge, as in a terminal. The
level's word is always there; its look only adds to it: `debug` muted, `info` in the text colour,
`warn` semibold in `--color-warn`, `error` semibold in `--color-danger`. A line of empty text is its
time and level. Each character from U+0000 to U+001F, and U+007F, is drawn as a space; the text is a
text node.

**Rows that are not lines**, drawn as words in the muted colour between two rules:

- the preview's restart entry: `Preview started again, <time>`;
- a day: the date as the browser's locale writes it (`12 Dec 2026`), before the first entry of the
  list when that entry is not of today, and wherever an entry's day differs from the one before it.
  A list of today's lines alone has no such row.

**Scrolling.** A list that is at its end (within 4px) when an entry arrives is scrolled to its new
end. Otherwise its scroll position is kept and `Newest line` is shown; pressing it scrolls the list
to its end, removes the control and moves focus to the list. Scrolling back to the end by hand
removes the control too. A list that is taller than its box cuts its oldest rows at the box's top
edge: that is the list scrolling, not the page.

**`Preview`**, final copy:

| When | Copy |
|---|---|
| always, under the head | `What the widget wrote in this page's preview.` |
| no entry | `This widget has written no line in the preview.` |

When the preview has stopped (spec 230 AC-13) the entries stay and nothing is added.

**`Board`**, final copy, the first case that holds (AC-8):

| Case | Copy |
|---|---|
| 1, nothing read yet | `Reading the board's lines…` |
| 2, nothing read and a read failed | **`The board's lines could not be read.`** after a warn dot; the failure as `<code>: <message>` in the monospaced face; `The app tries again every 15 seconds.` |
| 3, not on the board | `This widget is not on the board yet. Apply the screen to put it there.` |
| 4, connected and followed | `What the board sent since the screen was applied. New lines appear as they arrive.` |
| 4, connected and not following | `What the board sent since the screen was applied. The lines are checked every 15 seconds.` |
| 4, the board not connected and followed | `The board is offline. These lines were received before.` |
| 4, the board not connected and not following | `The board is offline. These lines were received before. The lines are checked every 15 seconds.` |
| 4, no line | after the sentence above: `This widget has written no line since the screen was applied.` |

In case 4 the order under the head is: the error of this placement, when there is one (a box with
the 1px danger border: **`The board stopped this widget`** after a danger dot, then the fact, the
remedy, the board's own word and `Reported <time>` exactly as the summary words them); case 2's
block, when a read failed after the state was held; the sentence; the list.

## The errors (AC-10 to AC-13)

**The summary** stands under the status bar (and under spec 230's save or apply message), above the
view controls, in both views and whatever is selected. It has the box of the kit's `Message` in its
danger tone (the bordered surface with the 4px danger bar) but is not that component: `Message`'s
root is always a live region, and the summary must not speak on every stream. It is a `section`
named by its `h2`, with no dismissal. The heading, after a danger dot:

> The board stopped 1 widget / The board stopped `<n>` widgets

Then one item for each error, in the state's order: the placement's `id` (monospaced, semibold) and,
when the applied screen has that placement, the widget's name and version as the layers list writes
them (`image 0.1.0`, monospaced, muted); the fact; the remedy; when the placement is not shown
(AC-12), `This placement is on the board and not in this draft.`; when `detail` is not empty,
`The board's own word: <detail>` with the detail in the monospaced face; `Reported <reported_at>` in
the browser's locale with seconds. The fact and the remedy are 16px in the text colour; the last two
are 14px, muted.

**The copy of AC-11**, final, one module for both pages:

| `error` | The fact | The remedy |
|---|---|---|
| `overruns` | `This widget kept taking longer than the board allows for one update, so the board stopped it. Its layer is blank; the other widgets keep running.` | `Apply the screen again to start it again. If the board stops it again, give it lighter settings or remove it.` |
| `trap` | `This widget's code failed, so the board stopped it.` | `Apply the screen again to start it again. If it fails again, remove it: the fault is in the widget, not in your layout.` |
| `load` | `The board could not load or start this widget.` | `Apply the screen again to try again. If it fails again, remove it.` |
| `missing` | `The board's firmware, version <version>, does not hold this widget at this version.` (without the version when the app does not have it: `The board's firmware does not hold this widget at this version.`) | `Remove the widget, or update the board's firmware. Applying again does not help until then.` |
| any other | `The board stopped this widget. The board's own word for why: <error>` (the value in the monospaced face) | none |

**The live region** (the editor's polite one, once for each error the page had not shown):
`The board stopped <id>.`

**The marks** (AC-12), the kit's danger `Dot` with words:

- the layers row: `Stopped by the board` (14px, semibold, text colour) after the placement's `id`, in
  both views; it wraps under the `id` when the row is narrow;
- the outline on the panel: a solid 2px outline in `--color-danger` (a selected placement keeps the
  selection's colour and handle) and a chip, `stopped` after the dot, in the look of spec 379's note
  chip, at the outline's top left corner, 4px in. The chip is not clipped by a small placement. The
  panel's accessible name ends with `, stopped by the board: <ids>`;
- in the `Applied` view only the stopped placements are outlined; the view is otherwise spec 230's.

**Apply at Applied** (AC-13). While the state holds an error and the status is `Applied`, `Apply` is
enabled and the sentence under the status reads:

> The board has this screen and stopped 1 widget. Apply sends the screen again.

(`<n> widgets` for more than one.) The status word, its dot and `Save` are as spec 230 has them, and
with no error the bar is spec 230's: `The board shows this screen.` with `Apply` disabled.

## The boards list (AC-14)

Under a board's name, on a row of its own in the entry: the danger `Dot` and `Stopped 1 widget` or
`Stopped <n> widgets` (14px, semibold, text colour), whether or not the board is connected. Below
1200px the row is under the name and the two links, above the entry's facts; from 1200px it is a
second row of the entry's grid, under the name's column. In the DOM it follows the name's link. An
entry with no error, an unanswered read or a failed read has no such row and is as spec 379's design
draws it. The name's link, `Images` and `Settings` are unchanged.

## States and stories

| Screen | Story | Shows |
|---|---|---|
| `editor-widget-log` | `Default` | image-1 selected; `Preview` with the four levels and a restart entry; `Board` followed live, lines of two days |
| | `NoneSelected` | the panel's sentence (the same in `Applied`) |
| | `NotOnBoard` | AC-8 case 3 |
| | `BoardOffline` | the lines received before and the offline sentence |
| | `Unread` | AC-8 case 2 |
| | `LongLines` | a line of 256 characters with no space, both lists full and scrolled away, `Newest line` on each |
| `editor-widget-errors` | `Default` | one `overruns` error: summary, row mark, outline mark, `Board` headed by the error, `Applied` with `Apply` enabled |
| | `EachKind` | four errors, one of each `error`; the `load` one with a `detail` |
| | `NotInDraft` | the error's placement is not in the draft: the summary says so, no mark |
| | `AppliedView` | the switch on `Applied`: the stopped placement outlined with its mark |
| `boards-widget-errors` | `Default` | an offline board with three stopped widgets, a connected one with one, one with none |

No story opens a stream or runs the engine: lines and reports are fixed, and a list's scroll position
is set once by the story.

## Component mapping

| Part | Where | Built from |
|---|---|---|
| Log panel, its sources and list | `web/src/widgets/screen-editor/ui/` (new) | `GroupHeading`, `Button`, `Dot`; `--size-log` (new token) |
| Summary | `web/src/widgets/screen-editor/ui/` (new) | the classes of `Message`'s box, `Dot`; a `section`, not `Message` |
| The errors' copy | `web/src/entities/board/model/` (new) | text only |
| Row mark | `web/src/widgets/screen-editor/ui/Layers.tsx` | `Dot` with text |
| Outline mark | `web/src/widgets/screen-editor/ui/PanelEditor.tsx` | the outline in `--color-danger`, the chip of spec 379's note |
| `Apply` at `Applied` and its sentence | `web/src/features/save-apply/`, `web/src/pages/editor/ui/EditorScreen.tsx` | `Button` |
| Entry line | `web/src/pages/boards/ui/BoardsView.tsx` | `Dot` with text |

`web/src/shared/ui/` needs no new part.

## Interaction notes

- The panel and each source are labelled regions; each list is focusable and scrolls from the
  keyboard with the app's focus ring. Tab order: the summary has no control; in the log panel,
  `Newest line` of `Preview` (when shown), the `Preview` list, `Newest line` of `Board`, the `Board`
  list.
- Neither list is a live region, and the summary is not an alert. Only the one sentence for a new
  error is spoken.
- All text is at least 14px in the app's colours on `--color-bg` or `--color-surface`, which meet
  WCAG AA. The level is a word, and every mark is a dot with words.
- `Newest line`, `Apply` and every other control is at least 44px tall.
- On mobile the panel is in the page's flow; nothing is an overlay and nothing covers the LED panel.
  A long line wraps inside its list; the page never scrolls sideways.
- Nothing here is persisted: a reload starts both sources again, `Preview` empty.
