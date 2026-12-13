# The editor's preview in the board's timezone: flow and interaction notes (spec 249)

The one screen of spec 249 section 7, `editor-board-zone`, as Storybook stories in
`editor-board-zone.stories.tsx`, each state rendered at mobile (390 × 844), tablet (820 × 1180)
and desktop (1440 × 900) by spec 029's renderer. It is spec 230's `editor` screen, unchanged in
frame, regions and tokens, with one line about the preview's timezone beside the
`Draft`/`Applied` switch (spec 249 AC-5). This design adds no token; `tokens.html` lists the
tokens the line uses and their contrast.

`@panelator/web` is on `main`, so the stories import the app's `Frame`, `WideColumn`,
`GroupHeading`, `Segmented`, `Connection`, `Dot`, `Tag`, `SettingsLink` and `Button` from
`web/src/shared/ui`, and style the rest with the app's Tailwind utilities (`design.css` loads
`web/src/app/styles.css`). The engine does not run in the stories: as in spec 230's design, the
panel draws the clock's golden frame (`sdk/conformance/golden/clock-default/tick-0.png`) per
placement, in a CSS still of the LED look (`kit.tsx`). So the clock's digits in the renders are
the golden frame's, not a time in Berlin or New York; the line is what this design is about.

## States and their stories

| State | Story | Renders (desktop; `.mobile`, `.tablet` beside each) | When |
|---|---|---|---|
| `default` | `editor-board-zone--default` | `editor-board-zone.png` | the board's zone read and in use (AC-1, or AC-3 with the zone list's offset) |
| `applied` | `editor-board-zone--applied` | `editor-board-zone--applied.png` | the same, the switch on `Applied` (AC-14's read-only view) |
| `zone-unknown` | `editor-board-zone--zone-unknown` | `editor-board-zone--zone-unknown.png` | the zone is refused by `Intl` and is not in the zone list, or the list read failed (AC-3) |
| `zone-unread` | `editor-board-zone--zone-unread` | `editor-board-zone--zone-unread.png` | the zone read failed (AC-4) |
| `pending` | `editor-board-zone--pending` | `editor-board-zone--pending.png` | the zone read has not answered (AC-2); not named by section 7, drawn because it is visible |

Every state but `applied` is spec 230's `editing` state: two overlapping clocks, `clock-2`
selected, `Unsaved changes`. `applied` is the switch on `Applied` with the status `Applied`.
Only the line and the panel (lit or unlit) differ between them.

## The copy of every state

The line is one paragraph, 14px. The zone names are IANA names as the API answers them, set in
the mono face, semibold, in `--color-text`.

| State | The line |
|---|---|
| `default`, `applied` | `Board timezone: Europe/Berlin` (`Board timezone:` in `--color-muted`, the name in `--color-text`) |
| `zone-unknown` | warn dot, then `America/Ciudad_Juarez is not known to this browser or the backend, so the preview shows it as UTC.` in `--color-text` |
| `zone-unread` | warn dot, then `The board's timezone could not be read, so the preview shows your browser's timezone, America/New_York. Open the editor again to retry.` in `--color-text` |
| `pending` | no line, no placeholder text, no reserved space |

Wording against AC-5: `default` and `zone-unknown` are AC-5's exact text. `zone-unread` improves
on AC-5's `…shows your browser's (<zone>).`: `your browser's timezone, <zone>.` reads as a
sentence, and `Open the editor again to retry.` says what AC-4 does (the read is made again on
the next opening), since the line itself is not a control. The tests of AC-6 and AC-7 match this
copy; AC-7's assertion that the line names `America/New_York` holds.

The two fallbacks use the warn dot and full text colour, because the preview then shows
something other than what the board shows; the board's zone in use is a quiet fact, in the
muted tone of the editor's other notes under the switches.

## Layout

DOM order in the switches' block: the `Draft`/`Applied` switch, the line, the `Look` switch,
then the existing notes (`What the board was last sent…` in `Applied`; `Applied is
unavailable…` on a board with nothing applied).

- **Mobile (under 720px).** One column, 12px apart: the switch at full width, the line at the
  column's width (wrapping as it needs), the look switch at full width.
- **From 720px.** The row is a grid of three columns, `auto 1fr auto`, 24px apart, items
  centred: the switch, the middle cell, the look switch at the row's end. `Board timezone: <Z>`
  sits in the middle cell and wraps inside it when a long name does not fit (it fits at 820 and
  1440 for every name up to about 30 characters). A fallback sentence is longer than the middle
  cell at every width, so it takes the row under the switches, across all three columns, 8px
  below them. Its visual place then follows the look switch while its DOM place precedes it;
  the line is not focusable, so focus order is unchanged, and a screen reader meets it right
  after the switch it qualifies.

## Interaction notes

- The line is static text: no `role="status"`, no `aria-live`. It appears once the zone read
  settles, which is at most moments after the page shows, and it is not announced (AC-5). A
  screen reader reaches it in reading order after the `Show on the panel` radio group.
- It is not a control and holds no link; changing the board's timezone stays on the board's
  settings page (spec 248), reached by the head's `Settings` link.
- When the cached zone changes while the editor is open (a save on the settings page, spec 248
  AC-6), the line shows the new name at the same re-render that the next tick uses it (AC-2).
  The line does not flash or announce the change.
- `pending`: until the zone read answers or fails, the panel is unlit at its size (as while
  modules load) and there is no line. Everything else of the editor works: selecting, moving,
  the inspector, Save and Apply (AC-2). The read never holds the editor's `loading` state and
  never produces its `failed` or `not-found` regions.
- The panel's label (`Draft of Morning, 128 by 64 LEDs, 2 widgets`) and caption are spec 230's,
  unchanged.

### The Timezone field

Spec 230's form adds to the clock's Timezone help the sentence `In this preview, board time is
your browser's timezone.` (spec 230's flow.md, "The form"; `ConfigForm.tsx` in
`web/src/features/config-form/ui/`). After spec 249 the sentence is false. The design removes it:
the help is the manifest's description alone, `The board's timezone, or a zone by its IANA
name.`, which is now true in the preview, and the line beside the switch names the zone. No
sentence replaces it, because the right one would differ by state and the form does not know
the state. The implementation removes the sentence and updates the test that asserts it
(`web/src/features/config-form/ui/ConfigEditor.test.tsx`).

## Flow

The screen has no new transition. Its states follow the zone read:

| From | Event | To |
|---|---|---|
| spec 230's `editor` `loading` | the editor's data arrives, the zone read still pending | `pending` |
| spec 230's `editor` `loading` | the editor's data and the zone read (or its cached value) arrive | `default` |
| `pending` | the zone read answers and the browser or the zone list knows the zone | `default` |
| `pending` | the zone read answers; neither knows the zone (or the list read fails) | `zone-unknown` |
| `pending` | the zone read fails (not `unauthenticated`) | `zone-unread` |
| `pending` | the zone read answers `unauthenticated` | the editor's signed-out handling, as for its other reads |
| `default` | `Applied` on the switch | `applied` |
| `applied` | `Draft` on the switch | `default` |
| `default`, `zone-unknown` | the cached zone changes (a save on the settings page) | `default` or `zone-unknown` for the new zone, without rebuilding the scene |
| `zone-unread` | the editor is opened again | `pending`, then as above |

`zone-unknown` and `zone-unread` switch to `Applied` the same way `default` does, keeping their
line.

## Component mapping (spec 249 section 4)

| Piece in the stories | In the app |
|---|---|
| `ZoneLine` | `web/src/widgets/screen-editor/ui/ScreenEditor.tsx`, from a `zone` prop of the shape `pending` / `board` / `unknown` / `unread` (the stories' `Zone` type) |
| `ViewControls` (the grid with the line) | the view controls' block in `ScreenEditor.tsx` (lines 91 to 115 today) |
| the unlit panel of `pending` | `usePreview.ts` building the scene only once the zone read has settled; `LedPanel` as it is |
| the zone read and, for AC-3, the list read | `web/src/pages/editor/ui/EditorPage.tsx`, passed through `EditorScreen.tsx` |
| the stories `default`, `applied`, `zone-unknown`, `zone-unread`, `pending` | `web/src/pages/editor/ui/Editor.stories.tsx`, one story each |
| the Timezone help without the preview sentence | `web/src/features/config-form/ui/ConfigForm.tsx` |
| `Screen`, `LedPanel` still, `design.css` | story only |
