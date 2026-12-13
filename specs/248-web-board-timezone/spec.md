# 248. Web app: a board's timezone setting, with the browser's own zone offered first

Status: written 2026-12-13 for issue #996, the planned child
`web-board-timezone` of the v0 build design; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks as amended [spec 241](../241-web-login-and-boards/spec.md) AC-12 (a
factory reset also drops the board's cached timezone; AC-8 here). Spec 241 is
built (issue #445 closed), so the mark is plain.
Class: product. Domain: web-ui (no sensitive path; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 7 (the board's time: the timezone is a board setting, an IANA zone
name, `UTC` until the owner sets another) and section 4 ("Rust types are the
source of the wire format"; "Checks arrive with the layer"), and its planned
child `web-board-timezone`;
[ADR 0028](../../docs/decisions/0028-board-time-from-its-relay.md) decision 2
(the timezone is a board setting kept by the backend and sent with its rule);
[design-tree](../../docs/design-tree.md) R3.Q8 (timezone is a board setting);
[product spec](../../docs/product-spec.md) sections 7 (the web app) and 11
(the clock); [spec 233](../233-backend-board-time/spec.md) AC-6 to AC-8 and
AC-13 (the timezone routes, the zone list and their types);
[spec 241](../241-web-login-and-boards/spec.md) AC-2, AC-6, AC-10 and AC-12
(guarded pages, a session that ends, the board settings page, factory reset);
[spec 230](../230-layout-editor/spec.md) AC-1 and AC-2 (`apiRequest`,
`ApiFailure`, the `/api/` proxy); [spec 112](../112-web-app-skeleton/spec.md)
(the frame, the three viewports, the story test).

## 1. Goal

A board's clock shows the time in the board's timezone, which the backend
keeps as a board setting, `UTC` until the owner sets another (spec 233). Until
now the only way to set it was the backend's API. After this spec, the board
settings page of spec 241 has a `Timezone` section where the owner:

- **sees** the board's timezone and the time its clock shows now;
- **picks** another from a searchable list of the zone names the backend
  accepts, each with its current offset from UTC, with the browser's own zone
  offered first, and sees the local time of the zone picked before saving it;
- **is offered the browser's zone** in a hint while the board is still on
  `UTC`;
- **saves** it, and is told whether a connected board took it at once or an
  offline board takes it when it next connects.

## 2. Out of scope

- **Any backend change.** Nothing under `backend/` or `schemas/` changes; the
  app uses spec 233's routes and the generated types `BoardTimezone`,
  `TimezoneResult`, `TimezoneList` and `TimezoneZone` as they are. Sending
  the time and rule to a connected board on saving is the backend's (spec 233
  AC-7, AC-10).
- **The editor's preview.** Amended by [249-editor-preview-in-board-timezone](../249-editor-preview-in-board-timezone/spec.md) AC-1, applying once 249 is built: the preview runs with the offset of the board's timezone, which spec 249 asks and builds, not this spec. Spec 230 AC-13's preview keeps running with the
  browser's time and offset; showing a clock in the board's zone there is not
  asked by this child's issue.
- **Any other board setting** of R3.Q8 (brightness, schedules, dwell, update
  policy) and renaming a board: later children.
- **The board list** (`/boards`) shows no timezone.
- **A zone list of the browser's own.** The names and offsets offered are
  the backend's (`GET /api/v0/timezones`), never `Intl.supportedValuesOf`,
  so the app offers exactly what `PUT` accepts (spec 233 section 5).
- Any change to `AGENTS.md`, the root `package.json`, `pnpm-workspace.yaml`,
  a Vitest config, `.github/`, the sensitive-path list or the security
  review. No dependency is added.

## 3. Acceptance criteria

Terms. *The settings page*, *a guarded page*, *a session* and *signed out* are
spec 241's. *The API*, `apiRequest` and `ApiFailure` are spec 230's. *The
zone list* is the answer of `GET /api/v0/timezones` (spec 233 AC-8): zones in
byte order, each with `name` and `utc_offset_s`. *The board's timezone* is the
answer of `GET /api/v0/boards/<id>/timezone` (spec 233 AC-6). *The browser's
zone* is `Intl.DateTimeFormat().resolvedOptions().timeZone`, read through one
function of the feature's `model/` so tests can set it, and only when that
name is in the zone list, compared exactly; otherwise the browser has no zone
for this spec. *An offset* is written `UTC`, or `UTC+HH:MM` / `UTC−HH:MM`
(a minus sign, U+2212) from `utc_offset_s`, with seconds dropped (no zone of
today's tz database has a non-zero second). *A zone's local time* is the
browser's current time (`Date.now()`) plus the zone's `utc_offset_s` from the
zone list, written as 24-hour `HH:MM` and the weekday, day and month
(`14:05, Sun 13 Dec`), in English; it is what the board's clock shows, to
within the difference between the browser's clock and the backend's.

**Reading**

- AC-1. **The reads.** The settings page, once its board read has answered
  (spec 241 AC-10), reads the board's timezone through `apiRequest` under the
  query key `["timezone", <id>]`, and the zone list under `["timezones"]`.
  Neither refreshes on an interval; each is read again when the page is
  opened again. A read answering `unauthenticated` is spec 241 AC-6's (the
  app goes to `/login?notice=expired`). Given either read fails otherwise,
  then the `Timezone` section shows the failure's message and `Load again`,
  which reads again the one that failed, and the rest of the page (details,
  factory reset) is unchanged. While either is pending, the section shows a
  placeholder of its height.

- AC-2. **The section.** Given both reads have answered, then the settings
  page shows, between the board's details and `Factory reset`, a section
  `Timezone` that shows the board's timezone by name, its offset, and its
  local time, labelled as what the board's clock shows now; the local time is
  shown again each minute, on the minute of the browser's clock. With the
  board offline, a line says the board takes a new timezone when it next
  connects. Given the board's timezone is not in the zone list (a name a
  newer tz release dropped), then its name is shown with `not in this
  backend's list` in place of the offset and the local time, and the picker
  (AC-4) still works.

**Choosing**

- AC-3. **The hint.** Given the board's timezone is `UTC` and the browser's
  zone is one other than `UTC`, then above the picker a hint says that the
  board shows UTC and offers the browser's zone by name, with its offset and
  local time, and a button `Use <zone>` that saves it at once (AC-6). With no
  browser's zone, or the browser's zone `UTC`, or the board on another zone,
  there is no hint.

- AC-4. **The picker.** The section has a picker of one zone, a combobox in
  the pattern of WAI-ARIA's editable combobox with list autocomplete (an
  input with `role=combobox`, `aria-expanded`, `aria-controls` and
  `aria-activedescendant`, and a popup with `role=listbox`), labelled
  `Timezone`, its value at first the board's timezone:
  - **The options** are every zone of the zone list, each showing its name
    and its offset. The browser's zone, when there is one, is the first
    option, marked `Your browser's zone`, and is not repeated in the rest,
    which keep the zone list's order.
  - **Searching.** Typing in the input opens the list and keeps the options
    whose name contains the text, compared without regard to case and with
    a space in the text matching `_` or `/` in the name (`new york` finds
    `America/New_York`, `berlin` finds `Europe/Berlin`), the browser's zone
    still first when it matches. An empty text keeps every option. With no
    option kept, the list says no zone matches.
  - **The keyboard.** Down and Up move the active option (opening the list
    when closed), Home and End go to the first and last, Enter chooses the
    active option, Escape closes the list and, on a second press, clears the
    text; Tab leaves the input and closes the list without choosing. A click
    or tap chooses an option. Choosing closes the list and shows the chosen
    name in the input.
  - **The choice.** Beside the picker, the zone chosen is shown with its
    offset and its local time (AC-2's form), labelled as what the clock will
    show once saved; while the choice is the board's timezone it is not
    shown again. Leaving the input with a text that names no zone puts the
    input back to the last choice.

**Saving**

- AC-5. **The save button.** `Save timezone` is enabled only while the zone
  chosen differs from the board's timezone; `Cancel` beside it, shown while
  they differ, sets the choice back to the board's timezone and sends nothing.

- AC-6. **Saving.** Pressing `Save timezone` (or `Use <zone>` of AC-3) sends
  `PUT /api/v0/boards/<id>/timezone` with the `BoardTimezone`
  `{ "timezone": <name> }`; while it runs the button reads `Saving…` and
  pressing it again sends no second call. Then:
  - 200 `TimezoneResult`: the query `["timezone", <id>]` is set to
    `{ timezone }` from the answer, so the section shows the new zone as the
    board's and the hint goes; a notice in the section says, with `sent`
    true, that the board was sent the time and its new zone and its clock
    now shows `<zone>` time; with `sent` false, that the timezone is saved and
    the board, offline now, takes it when it next connects. The notice is
    announced (`role=status`) and stays until the choice changes again or
    the page is left;
  - `invalid`: the problem at `/timezone` is shown at the picker, the choice
    kept (the zone list may be out of date: `Load again` beside the message
    reads the list again);
  - `not_found`: the board is no longer in this account; the settings page's
    board read is made again, which shows spec 241's `not-found` state;
  - `unauthenticated`: spec 241 AC-6's message for a write, the choice kept;
  - `unavailable`, `unreachable` and any other failure: the failure's message
    at the picker, the choice kept, and pressing `Save timezone` again
    retries.

- AC-7. **What leaves the page.** The app sends only the routes of section 4
  for this section; it never sends a name that is not in the zone list (a
  text typed but not chosen is never sent).

- AC-8. **Factory reset forgets it.** Amends spec 241 AC-12: on a factory
  reset that answers 200 or `not_found`, the board's cached timezone
  (`["timezone", <id>]`) is dropped with its board, screens and applied
  screen. The zone list is not board data and stays cached.

**Tests and checks**

- AC-9. **Unit and story tests.** Vitest with Testing Library (jsdom),
  `fetch` mocked, the browser's zone and the clock set by the test (fake
  timers), covers: the offset form of the terms (`0`, `3600`, `19800`,
  `-10800`, `20700`, `-34200`); the local time at a fixed `Date.now()` for a
  positive, a negative and a half-hour offset, and across midnight and a
  month's end; the search of AC-4 (case, a space for `_`, a space for `/`, no
  match) and the browser's zone first and not repeated, also when it is
  absent from the list; AC-1's pending and failed states and `Load again`;
  AC-2's shown zone, the minute update and the zone not in the list; AC-3's
  hint shown and each case it is not; AC-4's keyboard (Down, Up, Home, End,
  Enter, Escape twice, Tab) and the `aria-` attributes; AC-5; AC-6 for each
  answer and a double press; AC-8. Each state of section 7 has a story, and
  spec 112's story test renders them (`web/src/app/stories.test.tsx` lists
  the new story files).

- AC-10. **Browser test.** Playwright, against the built app with the API
  mocked by `page.route` and in the three viewports of spec 112, in
  `web/e2e/board-timezone.spec.ts`, with the browser's zone set to
  `Europe/Berlin` (Playwright's `timezoneId`) and the clock fixed
  (`page.clock`): a signed-in board on `UTC` shows the hint with
  `Europe/Berlin`; `Use Europe/Berlin` sends one `PUT` with
  `{"timezone":"Europe/Berlin"}` and the section then shows `Europe/Berlin`
  as the board's with the `sent` notice; typing `new york` in the picker,
  choosing `America/New_York` with the keyboard and saving sends one `PUT`
  with that name and shows the offline notice for an offline board. The
  recorded requests are asserted, so a step that sends nothing or sends twice
  fails. `web/e2e/login-and-boards.spec.ts` mocks the two reads of AC-1 where
  it opens a settings page and keeps every assertion it has.

- AC-11. **The app's checks stay green.** Biome, `tsc` strict, steiger
  (Feature-Sliced Design), knip, Vitest, the story test and Playwright, as
  `web/checks.test.ts` runs them, pass; the new code respects the layer rules
  (section 4).

## 4. Interfaces and files

No path this spec changes or adds matches `agents/sensitive-paths.txt`: none
is under `backend/`, `firmware/`, `tools/`, `agents/` or `.github/`, and no
`vitest.config.*`, root `package.json`, `pnpm-workspace.yaml` or `AGENTS.md`
changes.

Added (Feature-Sliced Design; a slice's internal names may differ where the
implementation finds better ones, its layer may not):

- `web/src/entities/board/api/timezone.ts`: the reads of AC-1
  (`useBoardTimezone(id)`, `useTimezones()`) and the write of AC-6
  (`useSetTimezone()`, one call per press through `useSingleFlight`, setting
  `["timezone", <id>]` on 200), exported from `web/src/entities/board/index.ts`.
- `web/src/features/board-timezone/`: `model/` (the browser's zone, the offset
  form, a zone's local time, the search of AC-4, each with its tests) and
  `ui/` (the `Timezone` section, the hint, the picker, their stories and
  tests).
- `web/e2e/board-timezone.spec.ts` (AC-10).
- Unit tests beside the code they test (`*.test.ts`, `*.test.tsx`): AC-9.

Changed:

- `web/src/entities/board/api/boards.ts`: `forget` drops `["timezone", <id>]`
  (AC-8), with its test.
- `web/src/entities/board/index.ts`: the new exports.
- `web/src/pages/board-settings/` (`BoardSettingsPage.tsx`,
  `BoardSettingsView.tsx`, `BoardSettings.stories.tsx`): a slot for the
  `Timezone` section between the details and `Factory reset`, filled by the
  page with the feature's section (as the reset section is).
- `web/src/app/app.test.tsx`, `web/src/app/stories.test.tsx`: the settings
  route's mocks of the two reads and the new stories; neither loses an
  assertion.
- `web/e2e/login-and-boards.spec.ts`: the mocks of AC-10.
- `web/knip.json`, `web/steiger.config.ts` only if the new slice needs an
  entry.
- `specs/241-web-login-and-boards/spec.md`: the mark on AC-12.

Used as they are: the generated types of `web/src/shared/api/index.ts`
(`BoardTimezone`, `TimezoneResult`, `TimezoneList`, `TimezoneZone`, `Board`,
`ApiError`, `Problem`); `apiRequest`, `ApiFailure` and `useSingleFlight` of
`web/src/shared/lib/`; the shared UI of `web/src/shared/ui/` (`Button`,
`Field`, `Message`, `SectionHeading`, `SignedOutMessage`); spec 241's
settings page, session and `useSessionEnd`.

The routes the section calls, all spec 233's:

```
GET /api/v0/boards/{board}/timezone                 -> 200 BoardTimezone | 404
PUT /api/v0/boards/{board}/timezone  BoardTimezone  -> 200 TimezoneResult | 400 | 404 | 422 | 503
GET /api/v0/timezones                               -> 200 TimezoneList
```

## 5. Design notes *(agent's calls)*

- **The backend's list, not the browser's.** The browser's tz data can be
  older or newer than the backend's release, and `PUT` accepts exactly the
  names of `GET /api/v0/timezones` (spec 233 AC-8). Offering that list, and
  offering the browser's zone only when it is in it, means a choice the app
  offers is never refused.
- **Local time from the backend's offset.** `Intl.DateTimeFormat` with
  `timeZone` would use the browser's tz data and throws on a name it lacks;
  the list's `utc_offset_s` is what the backend's tz data gives now, which is
  what the board's rule gives now. The offset is the one at the time of the
  list read; a daylight-saving change while the page is open is not followed
  until the page is opened again, which no owner choosing a zone notices.
- **A combobox, no dependency.** About 600 names make a plain `<select>`
  unusable without search, and a search field filtering a listbox is the
  WAI-ARIA combobox pattern, small enough to write in the feature without a
  component library. 600 options render without virtualisation.
- **The hint saves at once.** On a board still on `UTC`, the browser's zone
  is almost always what the owner wants; one press setting it is the point of
  the hint. The picker stays for every other case.
- **Search by name only.** Searching by offset text (`+5:30`) adds rules for
  signs and forms without much gain: the zones an owner looks for are named
  by their city.
- **Where the queries live.** The timezone is board data, and the factory
  reset in `entities/board` must forget it, so its reads and write sit beside
  the other board queries; the zone list sits there too so the feature has
  one source for its API calls.

## 6. Verification

- `pnpm test` passes at the repository root, with the web app's checks of
  `web/checks.test.ts` (Biome, `tsc`, steiger, knip, Vitest, the story test
  and the `e2e` run holding AC-10); its output is in the implementation's
  final message.
- Once, by hand: the implementing run starts the backend against a local
  Postgres in local mail mode and the dev server with `PANELATOR_API`
  pointing at it, signs in, and with a throwaway client (not committed)
  playing a claimed board as spec 241's manual run does, opens the board's
  settings: the hint offers the browser's zone; `Use <zone>` saves it and the
  client receives a `time` message with that zone and its rule; a zone picked
  by search is saved and received the same way; with the client disconnected,
  saving says the board takes it when it next connects, and on reconnecting
  the client receives `time` with it. The PR's description records the
  messages received.
- The review compares source and stories with the design's renders at the
  three viewports (spec 098).

## 7. UI design

Screens: board-timezone

The design uses spec 112's frame and token set with spec 230's and spec 241's
additions, and adds tokens only where the picker needs them (the active
option's highlight). The screen is spec 241's `board-settings` screen with the
`Timezone` section in place between the details and `Factory reset`; only the
section's states vary.

- `board-timezone`: states `default` (connected, on `Europe/Berlin`, the
  clock's local time), `utc-hint` (on `UTC`, the browser in `Europe/Berlin`,
  the hint with `Use Europe/Berlin`), `searching` (the list open with `new`
  typed, the browser's zone first and marked, one option active),
  `chosen` (`America/New_York` chosen, its local time beside the picker,
  `Save timezone` and `Cancel`), `saved` (the `sent` notice), `saved-offline`
  (an offline board, the offline notice), `save-failed` (`unavailable` at the
  picker), `loading`, `load-failed` (the zone list read failed, `Load
  again`), `not-in-list` (the board's zone not in the list).

On mobile the list opens below the input at the column's width with at most
about six options visible and scrolls; on tablet and desktop the section keeps
the settings page's reading column. The hint's button, `Save timezone` and
`Cancel` stack full width on mobile and sit in a row from tablet up.

`flow.md` records the copy of every state, the focus order (the input, the
list's options by the arrow keys, `Save timezone`, `Cancel`; after a save,
focus stays on the section's notice), what a screen reader is told (the
number of options kept as the text changes, the active option, the
`Your browser's zone` mark, the notice, a failure at the picker), and the
component mapping onto section 4's slices. The thresholds are the design
stage's own: tap targets at least 44 CSS pixels on mobile, text at least 14
CSS pixels, WCAG AA contrast.

## 8. Open decisions

None.
