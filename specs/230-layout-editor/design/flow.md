# Boards and the layout editor: flow and interaction notes (spec 230)

The two screens of spec 230 section 7, as Storybook stories in this directory, each rendered at
mobile (390 × 844), tablet (820 × 1180) and desktop (1440 × 900) by spec 029's renderer. The token
set is the app's (spec 112's with spec 115's additions) with five additions; `tokens.html` lists
every token used, its contrast and the breakpoints.

`@panelator/web` is on `main`, so the stories import the app's `Frame`, `PageHeading` and `Button`
from `web/src/shared/ui` and style the new pieces with the app's Tailwind utilities (`design.css`
loads `web/src/app/styles.css`). The engine does not run in the stories: each clock placement is
the golden frame `sdk/conformance/golden/clock-default/tick-0.png` cropped to the clock's ground
(the opaque block at x 0, y 3, 64 × 26 of its layer, spec 216), enlarged without smoothing and
stacked in draw order, which is what the engine composes for those placements. The LED look in the
renders is a CSS still (a disc mask and a blurred copy); the app draws it with the shader below.
The shared pieces are in `editor-kit.tsx`; "Component mapping" says where each goes in the app.

## Screens and their stories

| Screen | State | Story | Renders (desktop; `.mobile`, `.tablet` beside each) | Address |
|---|---|---|---|---|
| Boards | `list` | `boards--default` | `boards.png` | `/boards` |
| Boards | `loading` | `boards--loading` | `boards--loading.png` | `/boards` |
| Boards | `empty` | `boards--empty` | `boards--empty.png` | `/boards` |
| Boards | `failed` | `boards--failed` | `boards--failed.png` | `/boards` |
| Editor | `editing` | `editor--default` | `editor.png` | `/boards/<id>?screen=<id>` |
| Editor | `loading` | `editor--loading` | `editor--loading.png` | the same |
| Editor | `empty` | `editor--empty` | `editor--empty.png` | `/boards/<id>` |
| Editor | `raw` | `editor--raw` | `editor--raw.png` | the same |
| Editor | `json` | `editor--json` | `editor--json.png` | the same |
| Editor | `problems` | `editor--problems` | `editor--problems.png` | the same |
| Editor | `stale` | `editor--stale` | `editor--stale.png` | the same |
| Editor | `applied` | `editor--applied` | `editor--applied.png` | the same |
| Editor | `offline-applied` | `editor--offline-applied` | `editor--offline-applied.png` | the same |
| Editor | `missing` | `editor--missing` | `editor--missing.png` | the same |
| Editor | `other-panel` | `editor--other-panel` | `editor--other-panel.png` | the same |
| Editor | `not-found` | `editor--not-found` | `editor--not-found.png` | an unknown id |
| Editor | `failed` | `editor--failed` | `editor--failed.png` | the same |

Document titles: `Boards · panelator`; the editor `<screen name> · <board name> · panelator`
(`Not found · panelator`, `Editor · panelator` while loading and on failure).

## Flow

```
Home ──"Edit a board's screen"──▶ boards ──board name──▶ editor
                                    ▲                       │
                                    └──── "‹ <board>" ──────┘
```

| From | Action | To |
|---|---|---|
| Home | the link `Edit a board's screen` | `boards` (`/boards`) |
| `boards` `list` | a board's name | `editor` (`/boards/<id>`), screen chosen by AC-6 |
| `boards` `failed` | `Load again` | `boards` `loading`, then `list`, `empty` or `failed` |
| `boards` `empty` | a board is claimed into this account (the 15 s refresh) | `boards` `list` |
| `editor` (every state but `not-found` and `failed`) | the board's name, `‹ <board>` | `boards` (asks first when there are unsaved changes) |
| `editor` `not-found` | `All boards` | `boards` |
| `editor` `failed` | `Load again` | `editor` `loading` |
| `editor` `loading` | the board, screens, applied screen and catalogue arrive | `editing` (or `empty` for a board with no screen) |
| `editor` `empty` | `Add` beside a widget | `editing` with the new placement selected |
| `editing` | the look toggle | `raw` and back |
| `editing` | the `JSON` tab | the raw editor; `Use this JSON` with text that does not parse | `json` |
| `editing` | Save, answered with a `Screen` | `Saved, not applied` (the status changes in place) |
| `editing` | Save, answered `invalid` | `problems` |
| `editing` | Save, answered `stale` | `stale` |
| `stale` | `Load the saved screen`, confirmed | `editing` of the saved screen, status `Saved, not applied` or `Applied` |
| `editing` | Apply, answered `pushed: true` | `applied` (the switch moves to `Applied`) |
| `editing` | Apply, answered `pushed: false` | `offline-applied` (the switch stays on `Draft`) |
| `editing` | Apply, the save or the apply answered `invalid` / `stale` | `problems` / `stale` |
| `applied` | the switch to `Draft` | `editing`, status `Applied`, the sent message kept until the next edit |
| `editing` | the screen select | `editor` of that screen (`?screen=<id>`; asks first when there are unsaved changes) |
| `empty` | the first Save or Apply (POST) | `editing`; the URL gains `?screen=<id>` (replace, not push) |

`applied` shows the switch on `Applied` because a successful apply with `pushed: true` turns the
panel to what the board now runs: the user sees the result. `pushed: false` leaves `Draft` shown,
as the board has not received anything yet. In both, the status becomes `Applied`.

## Home (AC-20)

Home keeps spec 115's layout. The note's box becomes:

> **Under construction.** The editor is here: lay out a board's screen, preview it, and apply it
> to the board. Board control (brightness, sleep, switching screens) is not in this app yet. The
> simulator page runs the runtime spike's three widgets.

Under it, in this order, side by side from 720px and stacked full width on mobile, 12px apart:
the primary `ButtonLink` **`Edit a board's screen`** to `/boards`, then the secondary `ButtonLink`
**`Open the simulator`** to `/simulator` (it becomes secondary: the editor is the main way in).
These are the two links of AC-20 and the new copy its test requires.

## Boards: layout and copy

The main region is the wide column (spec 115). From the top:

1. **Heading** (`PageHeading`, held to the reading width): eyebrow `Your panels`, `h1` `Boards`,
   lead `The boards that have connected to this backend. Open one to lay out its screen and send it
   to the board.`
2. **The list**, a `section` named by its heading: the group heading `2 boards` (`1 board`; the
   number of boards) and, at the right end, `Checked every 15 seconds` (14px muted). From 720px a
   header row `Board`, `Panel`, `Connection`, `Last applied` and one row per board, in the API's
   order (by name), as a `ul` of four cells (1.4fr, 1fr, 1fr, 1.4fr, 24px gaps); on mobile each
   board is a stacked card: name, `Panel 128 × 64 LEDs`, the connection, the applied time.
   - **Name**: the board's name (the name it dials the relay under), 20px mono semibold, an accent
     underlined link to `/boards/<id>`, at least 44px tall. The only link of the row.
   - **Panel**: `<width> × <height> LEDs`, tabular figures.
   - **Connection**: a 12px dot and the word: filled `--color-ok` dot and `Connected`, or a hollow
     `--color-border-strong` ring and `Offline` (muted). The word carries it.
   - **Last applied**: `Applied` (14px muted) then the time as the browser's locale writes it with
     `dateStyle: "medium", timeStyle: "short"` (`12 Dec 2026, 09:14`), or `Nothing applied` (muted).

States:

- `loading`: the group heading reads `Loading boards…`, two placeholder rows (`--color-raised`
  bars), `aria-busy` on the section.
- `empty`: in place of the list, a surface box: **`No boards yet`** / `A board appears here once it
  is claimed into this account, not once it connects. Switch the board on, claim it with its code,
  and this list checks again every 15 seconds.` (`role="status"`).
- `failed` (`role="alert"`): eyebrow `Backend unreachable` (danger), title `The boards could not be
  loaded`, `The app could not reach the backend. Check that it is running, then load the list
  again.`, `What the app was told` over the error's code and message in a mono box
  (`unreachable: 502 Bad Gateway …`), and the primary button `Load again`.
- A refresh that fails while a list is shown keeps the list and adds, under the group heading, the
  line `Could not check for changes: <message>` (14px danger); the next refresh that succeeds
  removes it. A refresh never moves focus or scroll.

## Editor: layout

The main region is the wide column. From the top, 24px apart:

1. **Head.** Line 1: the back link, `‹` and the board's name (16px mono semibold accent,
   underlined, 44px tall; accessible name `<board>, all boards`), then 16px after it the
   connection (as on `boards`). Line 2: the `h1`, the screen's name; for a new draft the tag
   `new, not saved yet` beside it. When the board has two or more screens, the select `Screen`
   (label above, 44px, 240px wide from 720px, full width on mobile under the `h1`; options in name
   order; the current one chosen) sits at the head's right end, bottom-aligned with the `h1`.
2. **Status bar** (surface box): the status (dot and word, 16px semibold, `role="status"`) and
   under it one sentence (14px muted); Save (secondary) and Apply (primary) at the right end from
   720px, a full-width row of two under the text on mobile.
3. **Messages**, when any (see "Save and apply").
4. **Body.** Desktop: the panel column (the rest) beside a 384px column (`--size-inspector`), 32px
   apart; the side column holds Layers above the Inspector, 32px apart. Tablet: the panel column
   full width; under it Layers (280px, `--size-side`) beside the Inspector. Mobile: everything in
   one column: panel column, Layers, Inspector.

The panel column, 12px apart: the view controls; the other-panel notice (AC-7) when it applies; the
panel view; its caption; the add control.

| | Mobile | Tablet | Desktop |
|---|---|---|---|
| View controls | `Draft`/`Applied` then `LED look`/`Raw pixels`, each full width, 12px apart | on one row, the first at the left, the second at the right | the same |
| The well | edge to edge, 12px above and below | the column, 16px padding, 12px corners | the panel column, same look |
| Scale for 128 × 64 | 3 CSS px per LED (384 × 192) | 5 (640 × 320) | 7 (896 × 448) |

The scale is spec 115's rule (the largest whole number at which the panel fits the well's content
width less 2px, at least 1), measured, not looked up. Nothing in the editor is sticky: the page
scrolls as one.

## The panel view

**Two looks** (AC-15), chosen by the segmented switch `LED look` / `Raw pixels` (a radio group
named `Look`; `LED look` by default; the choice is kept in `localStorage` under
`panelator.look`).

- *Raw pixels*: spec 115's view. One square per LED, exactly its colour, no gaps, no glow.
- *LED look*: a WebGL2 canvas whose backing size is the drawn size times `devicePixelRatio`. The
  frame (panel width × height, RGB) is uploaded each frame as an `RGBA8` texture with `NEAREST`
  filtering. The fragment shader, for a fragment at `p` (in LED units, `p = fragCoord / (scale ×
  dpr)`): `cell = floor(p)`, `d = length(p − (cell + 0.5))`; the disc is `c(cell) × (1 −
  smoothstep(0.375 − e, 0.375 + e, d))` with `e` half a backing pixel in LED units; the glow sums
  over the 3 × 3 neighbourhood `n` of `cell`: `c(n) × 0.35 × max(0, 1 − length(p − (n + 0.5)) / 1.0)²`,
  which is zero at one cell from each centre and beyond; the output is `min(disc + glow, 1)`,
  alpha 1. Outside discs and glow the cell is black (`--color-panel-off`).
- Given the scale is below 3, or `getContext("webgl2")` returns null, then raw pixels are drawn,
  the `LED look` segment is disabled (muted label, `aria-disabled`), and under the switches one
  14px muted line says why: `LED look needs at least 3 screen pixels per LED; this panel has 2.`
  or `LED look is unavailable: this browser cannot create WebGL2.` The stored choice is kept for
  when room returns. The panel view exposes `data-look="led" | "raw"` and, when WebGL2 failed,
  `data-webgl="unavailable"` (the Playwright test reads it, AC-23).

**What the panel runs** (AC-14): the segmented switch `Draft` / `Applied` (a radio group named
`Show on the panel`). With no applied screen, `Applied` is disabled and the line under the switches
reads `Applied is unavailable: nothing has been applied to this board yet.` With `Applied` chosen,
that line reads **`What the board was last sent`**`, applied <time>. Read-only: switch to Draft to
edit.`; outlines, handle and selection are not drawn; the layers list is shown without selection;
the inspector's place says `The applied screen is read-only. Switch to Draft to select and edit a
widget.`; the add control is disabled with `Switch to Draft to add widgets.`

**The overlay** (Draft only), drawn over the canvas in CSS pixels and never into the frame:
every placement but the selection has a 1px dashed `--color-placement` outline with a 1px black
line outside it; the selection has a 2px `--color-select` outline with black lines outside and
inside, and, when it can be resized, the handle: a 14px `--color-select` square with a 1px black
edge, centred on the outline's bottom-right corner. The handle's hit area is 44 × 44 CSS pixels
centred on that corner at every viewport (it may reach outside the panel into the well; the well's
padding and the overlay are not clipped). A `missing` placement (no module row, AC-4; this includes
a widget not in the catalogue) is filled with the hatch and the centred label `no preview`; the rest
of the panel runs. Outlines are drawn in draw order, the selection last.

**The caption** under the well (14px muted): `<w> × <h> LEDs.` and, in Draft, `Drag a widget to
move it, drag its corner handle to resize. On the panel: arrow keys move by 1 LED, Shift + arrow
by 8; Alt + arrow resizes.`

**Engine failure** (AC-13): the panel keeps the last frame it drew, dimmed by nothing; under the
caption a danger message region (`role="alert"`): title `The preview stopped`, the line `Editing
still works; the preview runs again on your next change.`, `What the engine reported` over the
engine's message in a mono box, and the secondary button `Run again`. The next change of the draft
or `Run again` removes the region and rebuilds the preview.

**Loading** (`editor--loading`): the board is known first, so the head shows its name and
connection, the `h1` reads `Loading screen…` (muted), the status bar's place is held empty at its
height, the panel's place is held at the board's size, unlit, with the caption `Loading the screen
and its widgets…`, and the side column holds placeholder bars. Before the board itself is known the
panel's place is held at 128 × 64.

## Pointer and keys (AC-9)

- **Press** on the panel selects the topmost placement under the point in draw order (pressing
  empty panel clears the selection). Pressing a placement and **dragging** moves it: on each
  pointer move, `x = start.x + round(dx / scale)`, likewise `y`, clamped into the panel. Pressing
  the handle and dragging resizes: `width = start.width + round(dx / scale)`, likewise `height`,
  clamped to the manifest's `min`/`max` and to the panel. The pointer is captured on press; the
  cursor is `move` over a placement and `nwse-resize` over the handle. Touch uses the same pointer
  events; the panel view sets `touch-action: none` so a drag on the panel does not scroll the page
  (scrolling the page on a phone is done outside the panel). A press without movement of at least
  one LED only selects.
- **Keys**, with the panel view focused and a selection: arrows move by 1 LED, Shift + arrow by 8;
  Alt + arrow changes width (left/right) or height (up/down) by 1, Alt + Shift by 8; Delete or
  Backspace deletes the selection; Escape clears the selection. Every way clamps as AC-9 says.
- **Fields**: X, Y, Width, Height in the inspector (number inputs, step 1). A value is clamped
  when the field commits (blur or Enter), and the field shows the clamped value. A widget that is
  not resizable, or not in the catalogue, shows Width and Height read-only (surface fill, muted
  value), shows no handle, and ignores Alt + arrows.
- The line under the fields states the bounds from the manifest: `Width 25 to 128, height 8 to 32
  (the widget's sizes).`; for a non-resizable widget `This widget has one size.`; for a widget not
  in the catalogue `Its size is kept as stored; it is not in the catalogue.`

## Adding a widget (AC-8)

`+ Add widget` (secondary, 44px; `aria-expanded`) opens a list under it; beside the button,
`<n> of 16 widgets` (14px muted). The list (surface box) has one row per catalogue entry in the
catalogue's order: the name (mono semibold) and version (mono 14px muted), under them
`<namespace> · <w> × <h> LEDs by default`, and the secondary button `Add` at the row's right end
(accessible name `Add <name> <version>`). An unavailable entry has its name muted, the line `No
preview in this web app`, and `Add` disabled. Adding closes the list, selects the new placement
and moves focus to the panel view. In `empty` the list is open on arrival and starts with
**`This screen is empty.`**` Add a widget to place it on the panel; then move it, resize it and set
it up.`

The add button itself is disabled, with the reason in place of the count, when:
`This screen holds 16 widgets, the most a board shows.`; while `Applied` is shown (above). An
entry whose `min` does not fit the panel has `Add` disabled and the line
`Needs at least <w> × <h> LEDs; this panel is <W> × <H>.`

## Layers (AC-10)

Group heading `Layers`, at its right end `Front first` (14px muted). A listbox, front first in draw
order; each row (at least 44px) shows the id (mono semibold), the tags, and under them
`<name> <version> · <w> × <h>` (14px muted). Tags: `no preview` (warn) for a `missing` placement,
`not in catalogue` (warn) as well when the widget is not in the catalogue, `1 problem` /
`<n> problems` (danger) after an `invalid` save. The selected row has the `--color-accent-soft`
fill and a 4px `--color-select` bar at its start, and `aria-selected`. Clicking a row selects its
placement (so a covered one can be reached); the listbox takes arrow keys to move between rows. An
empty screen shows `No widgets yet.`

## Inspector

Group heading `Selected widget`; without a selection: `Select a widget on the panel or in the
layers to move it, resize it and set it up.` With one, from the top, 24px apart:

1. The id (20px mono semibold) and `<namespace>/<name> <version>` (14px mono muted).
2. **Position and size, in LEDs** (fieldset): X, Y, Width, Height in one row of four, the bounds
   line under it.
3. **Order** (fieldset): `To front`, `Forward` / `Backward`, `To back`, a 2 × 2 grid of secondary
   buttons; `To front` and `Forward` disabled when the selection is in front, the other two when it
   is at the back.
4. `Delete <id>` (danger outline button, full width). No confirmation: the draft is not saved, and
   leaving asks first.
5. **Config**: group heading, then the tabs `Form` and `JSON` (a tablist, two equal tabs, the chosen
   one with a 2px accent underline). For a widget not in the catalogue, or a schema whose root is
   not an object with properties, only `JSON` is shown, with the line `This widget's config has no
   form here; edit it as JSON.`

**The form** (AC-11): one field per property in the schema's order, each with a divider under it.
A field: its label (the title, else the key; 16px semibold) and at the right end either the tag
`default` (the key is absent; the control shows the default) or the link button
`Use default` (the key is written; removes it). The control: a select (enum of strings), a 24px
checkbox before the label (boolean; the label wraps the box and its text and fills the field's
44px row, so the whole row up to `Use default` is the tap target), a number input (integer, number; `step="1"` for integers), a
text input (string). Help text, the description, under it (14px muted). An invalid entry shows its
message under the help in danger (`Must be at least 1.`, `Must be a whole number.`, `Must match
<pattern>.`, `At most <n> characters.`), sets `aria-invalid`, and leaves the config as it was. A
property the form cannot edit appears as a row with its title and `Edited as JSON` (14px muted) and
a link button `Open JSON`. For the clock, Timezone's help adds: `In this preview, board time is
your browser's timezone.` (AC-13).

**JSON** (AC-12): label `Config as JSON`, a mono 14px textarea (6 rows, grows to 16) holding the
config indented by two spaces; under it `Use this JSON` (secondary; never `Apply`, which means the
board) and `Revert` (back to the config's text; disabled while the text equals it); then the line
`Keys the form cannot show are edited here. The backend checks the whole config when you save.`
A text that does not parse shows `Not valid JSON: <the parser's message with line and column>`
(danger) and `The config is unchanged.`; a text that parses but breaks a keyword shows one line per
property: `<key>: <message>` and the same `The config is unchanged.` The textarea gets a danger
border and `aria-invalid`.

## Save and apply (AC-16 to AC-18)

**Status** (the bar's first line) and its sentence:

| Status | Dot | Sentence |
|---|---|---|
| `Unsaved changes` | filled `--color-warn` | `Only this tab has these changes. Save keeps them; Apply also sends them to the board.` (new draft: `This screen is not saved yet. Save creates it; Apply also sends it to the board.`) |
| `Saved, not applied` | hollow `--color-border-strong` ring | `Saved. The board still shows the screen last applied.` |
| `Applied` | filled `--color-ok` | `The board shows this screen.` |

Save is disabled unless there are unsaved changes; Apply is disabled when the status is `Applied`.
While a call is in flight the pressed button reads `Saving…` or `Applying…`, both buttons are
disabled, and a second press sends nothing.

**Messages** appear between the status bar and the body (a surface region with a 4px bar in its
tone), replace one another, and are removed by the next edit of the draft:

- Sent (`pushed: true`, ok): **`Sent to the board`** / `<board> was sent this screen at <time> on
  <date>.`
- Offline (`pushed: false`, info): **`Applied; the board is offline`** / `<board> is not connected.
  It will receive this screen when it next connects.`
- `invalid` (danger, `role="alert"`): **`Not saved: <n> problems`** (or `Not applied: …` when the
  apply itself answered it) / `The problem at a widget is shown at its layer and in its config. Your
  draft is kept. The other:` and a list of the problems not under `/config/placements/<i>/`, each
  as a plain name for its pointer where one exists (`Screen name (/name)`, `Panel (/config/panel)`)
  else the pointer, then the message. A problem under a placement is shown at its layer row (the
  count tag) and, when selected, at the top of its config: under `/config/placements/<i>/config/<key>`
  at that key's field when the form has one, else in a danger box `Not saved: the backend refused
  this config` listing `<key>: <message>. It has no field here; edit it in JSON.`; under
  `/x`, `/y`, `/width`, `/height` at that number field.
- `stale` (warn, `role="alert"`): **`This screen was changed elsewhere`** / `It was saved from
  another tab or browser after you opened it, so your changes were not saved. Your draft is kept.
  Loading the saved screen shows that version and discards your draft (you are asked first).` and
  the secondary button `Load the saved screen`, which asks `Discard your changes and load the saved
  screen?` (the browser's `confirm`).
- `name_taken`: **`Not saved: the name is taken`** / `Another screen of this board is called
  <name>.`; `too_many`: **`Not saved: too many screens`** / `This board has the most screens it can
  hold.`; `payload_too_large`: **`Not saved: the screen is too large`** / `The board accepts a screen
  of at most 64 KiB once encoded; remove a widget or shorten its config.`; `unreachable`:
  **`Not saved: the backend is unreachable`** / `<message>. Your draft is kept; try again.` All
  danger, `role="alert"`, and each says `Your draft is kept.`

**Leaving with unsaved changes** (AC-16): a link inside the app (the back link, the band's home
link, the screen select) asks `Leave this screen? Your unsaved changes will be lost.` with the
browser's `confirm`; closing or reloading the tab uses `beforeunload` (the browser's own wording).

## Other states of the editor

- `other-panel` (AC-7): above the panel a warn region (`role="alert"`): **`This screen is for
  another panel size`** / `It is laid out for a 64 × 32 panel; kitchen is 128 × 64. Apply will be
  refused until they match. You are editing it at its own size.` The panel is drawn at the
  screen's size; Apply stays enabled (the backend refuses it, and its problem is shown as above).
- `missing`: as "The overlay" above; the selection of a `missing` placement whose widget is in the
  catalogue keeps its handle and form; one not in the catalogue has no handle, read-only size, and
  only the JSON tab.
- `not-found`: `PageHeading` with eyebrow `Not found`, `h1` `There is no such board or screen`,
  lead `This backend does not know the board or the screen this address names. It may have been
  deleted, or the link may be incomplete.`, and the primary link button `All boards` to `/boards`.
- `failed`: the region of `boards` `failed` with the title `The editor could not be loaded`, the
  line `The app could not reach the backend, so it cannot show this board's screen. Check that the
  backend is running, then load again.`, the error and `Load again`. A 15-second refresh of the
  board that fails while editing shows no region: the connection reads `Connection unknown` (ring,
  muted) until a refresh succeeds.

## Focus order and screen readers

Focus order of the editor: the band's home link; the back link; the screen select; Save; Apply;
any message's action; `Draft`/`Applied`; `LED look`/`Raw pixels`; **the panel view (one stop,
`tabindex="0"`)**; `Add widget` and, when open, each `Add`; the layers listbox (one stop, arrows
inside); the inspector's fields and buttons in reading order; the tabs; the form's fields.

- The panel view is a focusable `div` with `role="application"` and `aria-roledescription="panel
  editor"`, named `<Draft|Applied screen> of <screen>, <w> by <h> LEDs, <n> widgets`, described by
  the caption's keys sentence. The canvas inside it has `role="img"` and the same name without the
  role description. Its focus ring is the app's, drawn around the panel's edge line.
- A polite live region (visually hidden) announces: on selection, `<id> selected, <name> at x <x>,
  y <y>, <w> by <h>.`; at the end of a move or resize (pointer up, or 500 ms after the last key of
  a run, or a field's commit), `<id> moved to x <x>, y <y>.` / `<id> resized to <w> by <h>.` (once,
  not on every step); on reorder, `<id> is now <k> of <n> from the front.`; on delete,
  `<id> deleted.`; on add, `<id> added at x <x>, y <y>.`
- The status bar's status is a `role="status"` region: a change of status is announced. The
  messages of save and apply are `role="status"` (sent, offline) or `role="alert"` (failures).
- After `not-found` or a route change, focus moves to the `h1` (spec 112's rule).

## Component mapping

| Piece (stories) | Slice in the app (spec 230 section 4) |
|---|---|
| `Screen`, `WideColumn`, `GroupHeading` | `shared/ui` (`Frame`, and new `WideColumn` and `GroupHeading` for the two new pages; `/simulator` keeps its own, as spec 230 section 2 leaves it unchanged) |
| `Dot`, `Connection`, `Tag`, `Message`, `DangerButton`, `Segmented`, the disabled look of `ActionButton` | `shared/ui` (`Button` gains `variant: "danger"` and a disabled look) |
| `LedPanel`'s well, scale and two looks | `shared/ui/led-panel` (reuses `panel-view`'s scale rule; the shader) |
| `LedPanel`'s overlay (outlines, handle, hatch), pointer and keys, `PanelCaption`, `ViewControls` | `widgets/screen-editor` |
| `Layers`, `Inspector` (fields, order, delete) | `widgets/screen-editor` |
| `ClockForm` / `Field`, `JsonEditor` | `features/config-form` (generated from the schema, not clock-specific) |
| `StatusBar`, the save/apply messages | `features/save-apply` |
| `AddControl` | `widgets/screen-editor`, reading `entities/widget` (catalogue, module table) |
| `Head` (back link, connection, screen select) | `pages/editor` with `entities/board`, `entities/screen` |
| `BoardsView`, `Row` | `pages/boards` with `entities/board` |
| `EditorView` states | `pages/editor` |
