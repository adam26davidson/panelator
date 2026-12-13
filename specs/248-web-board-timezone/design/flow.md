# A board's timezone: flow and interaction notes (spec 248)

The one screen of spec 248 section 7, `board-timezone`, is spec 241's `board-settings` screen
(`/boards/<id>/settings`, state `ready`) with the `Timezone` section in its slot between `Details`
and `Factory reset`. Only the section varies between the states. The stories are in
`board-timezone.stories.tsx`, each rendered at mobile (390 × 844), tablet (820 × 1180) and desktop
(1440 × 900) by spec 029's renderer.

`@panelator/web` is on `main`, so the stories import the app's `Frame`, `ReadingColumn`,
`BackLink`, `PageHeading`, `ButtonLink`, `Button`, `FactList`, `Fact`, `Connection`, `Message` and
`SectionHeading` from `web/src/shared/ui`, and use the app's Tailwind utilities (`design.css` loads
`web/src/app/styles.css`). `kit.tsx` redraws two pieces of spec 241 that read the app's queries
(the band's account control and the closed `Factory reset` section) exactly as the app draws them.
The token set is the app's with one addition (`--size-listbox`); `tokens.html` lists every token
used, its contrast and the breakpoints.

The browser's clock in every story is 2026-12-13 13:05 UTC: `UTC` shows `13:05, Sun 13 Dec`,
`Europe/Berlin` (UTC+01:00) `14:05, Sun 13 Dec`, `America/New_York` (UTC−05:00)
`08:05, Sun 13 Dec`.

## States and their stories

| State | Story | Renders (desktop; `.mobile`, `.tablet` beside each) | What it shows |
|---|---|---|---|
| `default` | `board-timezone--default` | `board-timezone.png` | `kitchen`, connected, on `Europe/Berlin`; the input holds `Europe/Berlin`; `Save timezone` off |
| `utc-hint` | `board-timezone--utc-hint` | `board-timezone--utc-hint.png` | the board on `UTC`, the browser in `Europe/Berlin`: the hint with `Use Europe/Berlin` |
| `searching` | `board-timezone--searching` | `board-timezone--searching.png` | `new` typed; three options; the browser's zone (`America/New_York` in this story) first, marked and active |
| `browsing` | `board-timezone--browsing` | `board-timezone--browsing.png` | the list opened with no text: every zone, the browser's first, the list at its tallest (six options) and scrolling |
| `chosen` | `board-timezone--chosen` | `board-timezone--chosen.png` | `America/New_York` chosen; `Once saved, the clock shows 08:05, Sun 13 Dec` beside the picker; `Save timezone` on, `Cancel` shown |
| `saved` | `board-timezone--saved` | `board-timezone--saved.png` | `Use Europe/Berlin` saved a connected board that was on `UTC`: the section shows `Europe/Berlin` as the board's, the hint is gone, the `sent` notice |
| `saved-offline` | `board-timezone--saved-offline` | `board-timezone--saved-offline.png` | `hallway`, offline, saved on `America/New_York`: the offline notice |
| `save-failed` | `board-timezone--save-failed` | `board-timezone--save-failed.png` | the save answered `unavailable`: the message at the picker, the choice kept |
| `loading` | `board-timezone--loading` | `board-timezone--loading.png` | either read pending: a placeholder of the section's height |
| `load-failed` | `board-timezone--load-failed` | `board-timezone--load-failed.png` | the zone list read failed: its message and `Load again` |
| `not-in-list` | `board-timezone--not-in-list` | `board-timezone--not-in-list.png` | the board on `America/Godthab`, a name this backend's list lacks |

`browsing` is not one of section 7's states: it shows what section 7 asks of mobile, the list
at the column's width with about six options visible and scrolling, which `searching`'s three
matches cannot show. In `searching` the browser is in `America/New_York` rather than
`Europe/Berlin` because AC-4 keeps the browser's zone first only when it matches the text, and
`Europe/Berlin` does not contain `new`.

The rest of the page (the band, `‹ All boards`, the heading, `Open editor`, `Details`, `Factory
reset`) is spec 241's and is not changed. The document title stays spec 241's,
`<board name> settings · panelator`.

## Flow

The section has no screen of its own: every transition stays on the settings page.

```
settings page opened ─▶ loading ─┬─▶ load-failed ──Load again──▶ loading
                                 │
                                 └─▶ default            (board on any zone in the list)
                                     utc-hint           (board on UTC, the browser has another zone)
                                     not-in-list        (board's zone not in the list)

default / utc-hint / not-in-list
   ── type, Down or Up, or the chevron ──▶ searching / browsing (the list open)
   searching ── Enter, click or tap on an option ──▶ chosen (or default, if the board's own zone is chosen)
   searching ── Escape ──▶ the list closes, the text kept; Escape again ──▶ the text cleared
   searching ── Tab or a click outside ──▶ the list closes; a text naming no zone goes back to the last choice

chosen ── Cancel ──▶ default (the choice back to the board's zone; nothing sent)
chosen ── Save timezone ──▶ (Saving…) ─┬─▶ saved           (200, sent true)
                                       ├─▶ saved-offline   (200, sent false)
                                       ├─▶ save-failed     (unavailable, unreachable, any other failure)
                                       ├─▶ invalid at the picker, with Load again for the list
                                       ├─▶ signed out at the picker (spec 241 AC-6's message)
                                       └─▶ not_found: the page's board read again ─▶ spec 241's not-found state
utc-hint ── Use Europe/Berlin ──▶ (Saving…) ─▶ saved / saved-offline / the same failures as Save timezone,
                                               shown at the picker with the choice set to Europe/Berlin (chosen)
save-failed ── Save timezone ──▶ (Saving…) ─▶ as above
saved / saved-offline ── the choice changes ──▶ the notice goes, chosen
any state ── unauthenticated on a read ──▶ /login?notice=expired (spec 241 AC-6)
```

A factory reset of the board (spec 241 AC-12) leaves the page as before; the board's cached
timezone goes with it (AC-8) and the section is not shown again for that id.

## Copy of every state

The section heading is `Timezone` (`h2`, as `Details`).

**The board's timezone** (`default`, `chosen`, `saved`, `saved-offline`, `save-failed`,
`searching`, `browsing`, `utc-hint`). A fact list in the form of `Details`:

- `Board's timezone`: the name, semibold, then its offset in the muted colour
  (`Europe/Berlin   UTC+01:00`). `UTC` is its own offset and is written once.
- `Its clock shows now`: the zone's local time (`14:05, Sun 13 Dec`). It is drawn again on each
  minute of the browser's clock; the region is not live, so a screen reader is not told each
  minute.
- With the board offline, under the list, muted: `This board is offline now, so it takes a new
  timezone when it next connects.`

**`not-in-list`.** `Board's timezone`: the name, then `not in this backend's list` in the warn
colour, and no `Its clock shows now` row. Under it, muted: `The tz database this backend uses has
no zone of that name. Choose one below to set the board's clock.` The input holds the name; it is
not a choice of the list, so `Save timezone` stays off until a zone is chosen.

**`utc-hint`.** An info message (the app's `Message`, tone `info`, `role=status`) between the
facts and the picker. Title `This board shows UTC`; body `Your browser is in Europe/Berlin
(UTC+01:00), where it is 14:05, Sun 13 Dec now. Set the board's clock to it?`, the zone name
semibold; a primary button `Use Europe/Berlin`. While it saves the button reads `Saving…` and is
disabled, and the picker's `Save timezone` is disabled too. A failure of `Use <zone>` is not shown
in the hint: the choice becomes the hint's zone (the input holds `Europe/Berlin` and `Europe/Berlin`
is shown beside the picker as in `chosen`), and the failure is shown at the picker in the form of
the picker's failure below, the same for each answer as a press of `Save timezone` (with
`Load again` for `invalid`). `Save timezone` and `Cancel` are then shown, so pressing
`Save timezone` retries it; the hint stays while the board is on `UTC`.

**The picker.** Label `Timezone` (semibold, the field label of spec 241), hint under it in the
muted colour: `To change it, search by city or region, like new york or berlin.` The input,
44 px tall, holds the board's timezone at first; a chevron at its end (44 × 44, not a tab stop,
`aria-label="Show every zone"`) opens and closes the list by pointer.

**The list.** Opens under the input, in the page's flow (it pushes `Save timezone` and the rest
down rather than covering them), at the input's width, at most `--size-listbox` (296 px: six 48 px
options) tall, scrolling inside. Each option is one row at least 48 px tall: the name at the start
(it breaks only after a `/`), the offset at the end in the muted colour, 14 px, tabular. The
browser's zone, when there is one and it matches, is first, with `Your browser's zone` under its
name in the accent colour, 14 px, and a line under the option separating it from the rest. With no
option kept, the list holds one line, muted: `No zone matches.`

**The active option** has the `--color-accent-soft` background and a 4 px `--color-accent` bar at
its start. Hover on another option shows `--color-raised`. The list scrolls to keep the active
option in view.

**The choice.** Once a zone other than the board's is chosen, a box beside the input from 720 px
(248 px wide, under the input on mobile), `--color-accent-soft` with an accent edge: `Once saved,
the clock shows` (14 px, muted, semibold), the local time (20 px bold, `08:05, Sun 13 Dec`), then
the name and offset (14 px, `America/New_York · UTC−05:00`).

**The actions.** `Save timezone` (primary), off while the choice is the board's timezone;
`Cancel` (secondary) beside it, shown only while they differ. While a save runs, `Save timezone`
reads `Saving…` and is disabled, `Cancel` is disabled.

**`saved`.** An ok message under the actions, `role=status`: title `Timezone saved`, body
`kitchen was sent the time and its new zone. Its clock now shows Europe/Berlin time.`

**`saved-offline`.** An info message in the same place: title `Timezone saved`, body
`hallway is offline now, so it takes America/New_York when it next connects.` The notice
stays until the choice changes again or the page is left; it has no dismiss control.

**Failures at the picker** (under the input, danger, 14 px, the error mark of spec 241's field,
`role=alert`, the input's edge 2 px danger and `aria-invalid`):

- `unavailable`, `unreachable`, any other: `Not saved: <the failure's message>. Press Save
  timezone to try again.` (`save-failed`: `Not saved: the database is not answering. Press Save
  timezone to try again.`)
- `invalid`: `Not saved: <the problem at /timezone>. The list of zones may be out of date.`
  and, beside it from 720 px (under it on mobile), a secondary `Load again` that reads the zone
  list again.
- `unauthenticated`: the app's `SignedOutMessage` (spec 241 AC-6) in place of the line, the choice
  kept.

**`loading`.** The heading `Timezone`, then raised placeholder bars where the two facts, the
label and the input, and `Save timezone` stand, so the section keeps its height when it fills in;
`aria-busy="true"` on the section.

**`load-failed`.** The heading, then a danger message (`role=alert`): title `The list of timezones
could not be loaded` (or `This board's timezone could not be loaded` when that read failed), body
`The board's timezone is kept as it is. Check that the backend is running, then load it again.`,
`What the app was told` over the failure's message in a mono box (as spec 241's failed state),
and a primary `Load again`, which reads again only the read that failed. The rest of the page is
unchanged.

## The keyboard

On the input (WAI-ARIA editable combobox with list autocomplete):

| Key | List closed | List open |
|---|---|---|
| typing | opens the list, filtered, the first option active | filters; the first kept option becomes active |
| Down | opens the list, the first option active | the next option active (stays on the last) |
| Up | opens the list, the last option active | the previous option active (stays on the first) |
| Home / End | caret to the text's start / end | the first / last option active |
| Enter | nothing (no form is submitted) | chooses the active option, closes the list |
| Escape | clears the text (a second press after closing) | closes the list, the text kept |
| Tab | moves on | closes the list without choosing, moves on |

The search keeps the options whose name contains the text, ignoring case, a space in the text
matching `_` or `/` in the name. Choosing puts the chosen name in the input. Leaving the input with
a text that names no zone (or names one not chosen) puts the input back to the last choice.

## Focus order

The input; within it, the list's options by the arrow keys (focus stays on the input, the active
option is `aria-activedescendant`); `Save timezone`; `Cancel`. In `utc-hint` the hint's
`Use <zone>` comes before the input. In `invalid`, `Load again` comes after the failure line,
before `Save timezone`. After a save answers 200, focus moves to the section's notice (a wrapper
with `tabindex="-1"`, its focus ring the app's); after `Use <zone>` answers 200 the same. After
`Cancel`, focus moves to the input. On a failure focus stays on the button pressed.

## What a screen reader is told

- The input: `Timezone, combobox, collapsed`, its value, and the hint by `aria-describedby`
  (and the failure, when there is one). Expanded, `aria-expanded="true"`, `aria-controls` names the
  listbox (`aria-label="Timezones"`).
- The active option, through `aria-activedescendant`: its name, offset and, for the first,
  `Your browser's zone` (all in the option's text, so the option's name carries the mark).
- As the text changes, a visually hidden `role=status` line under the input: `3 zones match.`,
  `1 zone matches.`, `No zone matches.`; it is announced after typing pauses (the line is updated
  250 ms after the last key, not on each key).
- The notice (`role=status`) on save, and a failure at the picker (`role=alert`).
- The hint is `role=status` only in the sense of the app's `Message` default: it is present on load
  and is not announced as a change.

## Layout at each viewport

- **Mobile (390).** The reading column at the width less 16 px each side. The facts stack term over
  value (spec 241's `Fact`). The list opens under the input at the column's width, at most six
  options visible, scrolling. The choice box stacks under the input. `Use <zone>`, `Save timezone`
  and `Cancel` are full width, stacked (`Save timezone` above `Cancel`), as `Load again`.
- **Tablet (820) and desktop (1440).** The settings page's reading column (680 px). The facts put
  the term in a 176 px column. The choice box is beside the input (248 px), its top on the input's
  top. The hint's button, `Save timezone` and `Cancel` sit in a row at their own widths.

## Thresholds

Tap targets: every button, the input, the chevron and every option are at least 44 CSS px tall on
mobile (options 48). Text: at least 14 CSS px (the offset, the browser's mark, the hint, the facts'
terms and failures are 14; the rest 16 and up). Contrast (WCAG AA, see `tokens.html`): every text
pair used is above 4.5:1, among them the muted offset on the active option's
`--color-accent-soft` (6.7:1) and the accent mark on it (6.8:1).

## Component mapping (spec 248 section 4)

| Piece in the stories | Goes to |
|---|---|
| `SettingsScreen` (kit.tsx) | spec 241's `pages/board-settings` (`BoardSettingsView` gains a `timezone` slot between `Details` and the reset section, filled by `BoardSettingsPage`) |
| `AccountControl`, `FactoryReset` (kit.tsx) | unchanged: spec 241's `widgets/account-control` and `features/factory-reset` |
| `TimezoneSection` | `features/board-timezone/ui/TimezoneSection.tsx`: the facts, the offline line, the hint, the picker, the choice, the actions, the notice; the `loading` and `load-failed` forms |
| the hint | `features/board-timezone/ui/` (`TimezoneHint.tsx`), on the app's `Message` and `Button` |
| `Combobox`, `Option`, `ZoneName` | `features/board-timezone/ui/` (`ZonePicker.tsx`) |
| `Choice` | `features/board-timezone/ui/` (inside `ZonePicker.tsx` or beside it) |
| `PickerError` | `features/board-timezone/ui/`, the error mark of the app's `Field` |
| the offset form, the local time, the search, the browser's zone | `features/board-timezone/model/` |
| the reads and the write | `entities/board/api/timezone.ts` |
| `Button`, `Message`, `FactList`, `Fact`, `SectionHeading`, `SignedOutMessage` | `shared/ui`, as they are |
| `--size-listbox` (`max-h-listbox`) | `web/src/app/styles.css`, with the same name and value |
