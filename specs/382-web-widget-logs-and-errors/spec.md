# 382. Web app: a placement's log, and a visible error when the board stopped a widget

Status: written 2026-12-23 for issue #911, the planned child
`web-widget-logs-and-errors` of the v0 build design; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended
[spec 241](../241-web-login-and-boards/spec.md) AC-9 (a board's entry also
says that the board stopped a widget; AC-14 here) and AC-12 (the board's
cached reports are dropped with it; AC-15 here), and
[spec 230](../230-layout-editor/spec.md) AC-14 (in the `Applied` view a
placement the board stopped is drawn with its mark; AC-12 here), and the UI design sections
(section 7) of [spec 230](../230-layout-editor/spec.md),
[spec 241](../241-web-login-and-boards/spec.md),
[spec 249](../249-editor-preview-in-board-timezone/spec.md),
[spec 378](../378-simulator-fonts-animations-storage-and-logs/spec.md) and
[spec 379](../379-web-assets-and-pickers/spec.md), whose landed designs draw
the editor and the boards list that section 7 here draws again. The five
specs are built (issues #441, #445, #1091, #910 and #914 closed), so the
marks are plain and this spec's build carries out the amended text.
Class: product. Domain: web-ui (no sensitive path; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 6 (milestone 4) and its planned child `web-widget-logs-and-errors`;
[product spec](../../docs/product-spec.md) sections 3.2 (repeated overruns
disable the widget and raise a visible error in the web app), 3.3 (log to
the web app) and 7.1 (the simulator);
[spec 348](../348-backend-widget-reports/spec.md) (the two routes, the
types and what the backend keeps);
[spec 378](../378-simulator-fonts-animations-storage-and-logs/spec.md) AC-9
and AC-18 (the engine's `onLog`, the draft's stores);
[ADR 0034](../../docs/decisions/0034-browser-live-channel-is-an-event-stream-per-board.md)
(the live channel);
[ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md)
(a landed design is revised by a new spec's design).

## 1. Goal

A widget can write log lines, and a board can stop a widget, and today the
web app shows neither: the engine's lines go nowhere, and nothing reads the
backend's two report routes. When this is built:

- in the editor, the selected placement has a log panel with two sources
  kept apart: the lines the widget wrote in the preview, and the lines the
  board sent for that placement, which appear as they arrive;
- when the board reports a widget stopped (after overruns, a trap, a failed
  load, or a widget its firmware lacks), the editor says so in a summary
  that no view or selection hides, marks the placement, and says what the
  owner can do, which includes applying the same screen again;
- the board's entry in the list of boards says that the board stopped a
  widget.

Definitions. *A report*, *an error*, *a line* and their fields are spec
348's `BoardReports`, `WidgetErrorReport` and `WidgetLogLine`. *The live
route* is `GET /api/v0/boards/<id>/live` and *the reports route*
`GET /api/v0/boards/<id>/reports` (spec 348 AC-7, AC-8). *The applied
screen* is what `GET …/applied` gives the editor (spec 230). A draft's
placement *is on the board* when the applied screen has a placement of the
same `id` whose widget has the same namespace, name and version. *Stopped*
is this spec's word, in the app's copy, for a widget the board reports an
error for.

## 2. Out of scope

- **The backend and the board.** The routes, the types and the caps are
  spec 348's and are not changed; sending the reports is
  `firmware-widget-storage-logs-and-overruns`.
- **Selecting a placement in the `Applied` view.** Spec 230 has no selection
  there, and this spec adds none: the log panel is the `Draft` view's.
- **Searching, filtering, clearing, copying or exporting lines**, and
  keeping any line across a reload of the page.
- **Emulating overruns in the preview**: spec 378 AC-12 and AC-19 stand.
- **The board's settings page**, and a firmware update from the web app
  (`web-firmware-updates`). The copy for a missing widget names no control
  that does not exist yet.
- **Telemetry, control and feeds** on the live channel (milestones 6 and 7).

## 3. Acceptance criteria

**Reading the board's reports**

- AC-1. **The state.** A module of the board entity holds, for one board,
  `{ errors, logs }` and a pure function that applies one `BoardLiveEvent`
  to it: `reports` replaces both lists; `widget_logs` adds its lines at the
  end and keeps the newest 200; `widget_errors` replaces `errors`. Given
  data that is not JSON, or an object whose `type` is none of the three,
  then the state is unchanged and nothing is thrown: other families will
  join the channel (ADR 0034).
- AC-2. **Following.** `useBoardReports(board)` follows the live route. Each
  event's data is applied by AC-1. A stream that ended or failed is opened
  again: after 1 second when it had delivered an event, else after a wait
  that starts at 1 second and doubles with each such attempt to at most 30
  seconds; an event sets the wait back to 1 second. An open stream that has
  delivered no event after 5 seconds counts as failed and is closed. What
  the state holds stays shown until the next stream's `reports` replaces
  it. While the document is hidden the stream is closed and none is
  attempted; when it is visible again one is opened at once. Unmounting
  closes the stream and cancels every timer. One use of the hook holds at
  most one stream at any time. Given an environment that has no way to read
  an event stream, then every attempt counts as failed.
- AC-3. **When the stream cannot be followed.** The hook is *not following*
  from an attempt that failed or ended before its first event until a
  stream's first event. While not following and visible, it reads the
  reports route at once and then every 15 seconds, and a read's answer
  replaces the state only if no stream event arrived after the read was
  sent. Given a read that fails, then the state keeps what it held and the
  hook gives the failure's code and message until a read or an event
  succeeds. The hook returns the state (`undefined` before the first event
  or answer), whether it is following, and that failure.
- AC-4. **Who reads what.** The editor page of a board uses the hook once,
  whatever the board's connection, and hands what it returns down; nothing
  below the page opens a stream. The boards page opens no stream (AC-14).
  No other page reads either route.

**The preview's lines**

- AC-5. **Kept by placement.** The preview hook passes the engine an `onLog`
  for every scene it builds of the draft, and none for a scene of the
  `Applied` view. A new module of the screen editor keeps the lines by the
  draft placement's `id` (the engine's index mapped as the stores' ids are),
  each with the browser's time when it was handed over: the newest 200 of
  each placement. Each new scene adds a *restart* entry to every placement
  it holds, except where the placement's last entry is already one. A
  placement's entries are dropped when spec 378 AC-18 drops its store
  (removed, another widget under the `id`, another draft opened, the draft
  cleared). The callback never throws. No entry is persisted or part of any
  request.

**The log panel**

- AC-6. **Where it is.** The editor has one log panel, a labelled region
  read after the inspector. Given the `Draft` view and a selected placement,
  then it is headed with the placement's `id` and shows two named sources,
  `Preview` and `Board`, never merged into one list. Given no selected
  placement, or the `Applied` view, then it shows no lines and one sentence
  saying that selecting a widget in `Draft` shows its log.
- AC-7. **A line.** Each line shows its level as the word (`debug`, `info`,
  `warn`, `error`; never by colour alone), its time (`received_at` for the
  board, the browser's for the preview, in the browser's locale with
  seconds) and its text in the monospaced face, wrapped inside the panel
  and never widening the page. Each character from U+0000 to U+001F, and
  U+007F, is shown as a space; the text is rendered as text, never as
  markup. A line of empty text still shows its level and time. Lines are
  oldest first. A source's list has a bounded height, scrolls on its own
  and can be scrolled from the keyboard. Given the list is at its end when
  a line arrives, then it stays at its end; given the reader has scrolled
  away, then what they read does not move, and a control returns to the
  newest line. Neither list is a live region: a widget may write a line
  every second.
- AC-8. **The `Board` source** shows, for the selected placement, the first
  of these that holds:
  1. the state is `undefined` and nothing failed: that the board's lines are
     being read;
  2. the state is `undefined` and a read failed: that the board's lines
     could not be read, with the failure's code and message, and that the
     app tries again;
  3. the placement is not on the board: that this widget is not on the
     board yet and that applying the screen puts it there, and no line;
  4. otherwise the lines whose `placement` is the `id` and whose
     `received_at` is not before the applied screen's `applied_at`, or, when
     there are none, that the widget has written no line since the screen
     was applied.

  With 4 it also says, in words: when the board is not connected, that it is
  offline and that the lines are those received before; when the hook is
  not following, that the lines are checked every 15 seconds; and, when a
  read failed after the state was held, case 2's sentence above the lines
  it still has. Given an error for the placement (AC-12's match), then the
  source shows that error, as AC-11 words it, above the lines.
- AC-9. **The `Preview` source** shows the placement's entries of AC-5: a
  restart entry as a line of its own saying the preview started again, and,
  when there is no line, that the widget has written none in the preview.
  Given the preview has stopped (spec 230 AC-13), then the lines stay.

**The errors**

- AC-10. **The summary.** Given the state holds at least one error, then in
  both views and whatever is selected the editor shows, before the panel in
  reading order, one message that says how many widgets the board stopped
  and, for each error in the state's order: the placement's `id`; the
  widget's name from the catalogue when the applied screen has that
  placement; what happened and what the owner can do (AC-11); `detail`,
  when not empty, as the board's own word in the monospaced face; and
  `reported_at`. The message stays for as long as the state holds an error
  and has no dismissal. Given an error is added that the page had not
  shown, then the editor's polite live region says once that the board
  stopped that placement; a stream opening again with the same errors says
  nothing.
- AC-11. **What each error says.** One module holds the copy for both pages.
  For each `error` it states the fact and the remedy below, in the final
  words of section 7's `flow.md`:

  | `error` | What happened | What the owner can do |
  |---|---|---|
  | `overruns` | the widget kept taking longer than the board allows for one update, so the board stopped it; its layer is blank and the other widgets keep running | apply the screen again to start it again; if it is stopped again, give it lighter settings or remove it |
  | `trap` | the widget's code failed and the board stopped it | apply again to start it again; if it fails again, remove it: the fault is in the widget, not in the layout |
  | `load` | the board could not load or start the widget | apply again to try again; if it fails again, remove it |
  | `missing` | the board's firmware, named by its version, does not hold this widget at this version | remove the widget, or update the board's firmware; applying again does not help until then |

  Given an `error` that is none of the four, then the copy says that the
  board stopped the widget and gives the value as the board's own word.
- AC-12. **On the placement.** Given an error whose placement is shown, then
  its row in the layers list and its outline on the panel carry a mark that
  says, in text or in an accessible name and not by colour alone, that the
  board stopped it. A placement is shown, in the `Applied` view, when it
  has the error's `id`; in the `Draft` view, when it has that `id` and is on
  the board. An error whose placement is not shown is in the summary only,
  which then says that the placement is on the board and not in this draft.
- AC-13. **Applying again.** Given the status `Applied` and at least one
  error in the state, then `Apply` is enabled, and pressing it sends the
  apply of spec 230 AC-18 as it stands; with no error, `Apply` is disabled
  at that status as the landed design of spec 230 has it. Given an apply
  that succeeded while the hook is not following, then the reports route is
  read at once. The app removes no error on its own: the errors go when the
  backend's list no longer holds them (spec 348 AC-5).

**The list of boards**

- AC-14. **A board's entry.** The boards page reads the reports route of
  each listed board when the list is first shown and with each of its
  15-second refreshes. Given a board with one or more errors, then its
  entry says how many widgets the board stopped, with a mark that is not
  colour alone, whether or not the board is connected; the entry's link to
  the editor is as it was. Given no error, a read not yet answered or a
  read that failed, then the entry is as it was, the list is not failed,
  and the read is made again with the next refresh.
- AC-15. **Forgotten with the board.** Given a factory reset that succeeds,
  or answers `not_found`, then what the app holds of the board's reports is
  dropped with the caches spec 241 AC-12 names.

**Tests**

- AC-16. **Unit tests**, beside the code, with timers of the test's own and
  a stream the test feeds:
  - AC-1: each event type, the 201st line, bad data and an unknown `type`;
  - AC-2 and AC-3: the first event; an end after an event reopening after 1
    second with the state kept; three failed attempts waiting 1, 2 and 4
    seconds; a silent stream failing after 5 seconds; hidden and visible
    again; unmounting; no stream reader at all; the read at once and every
    15 seconds while not following and none while following; a read's
    answer that arrives after an event being left out; a failed read
    keeping the state;
  - AC-5: 201 lines of one placement, two scenes in a row adding one
    restart entry, each rule that drops entries, and a line of the
    `Applied` view not kept;
  - AC-6 to AC-9: each case of AC-8 in its order, the `received_at` rule on
    both sides of `applied_at`, a control character shown as a space, the
    empty states, and the panel with nothing selected and in `Applied`;
  - AC-10 to AC-13: the summary for each `error` and for an unknown one, the
    detail present and empty, the live region speaking once, the mark in
    both views and its absence for a placement that is not on the board,
    and `Apply` enabled at `Applied` only with an error;
  - AC-14 and AC-15: an entry with one error, with three, with none and
    with a failed read, and the reports dropped by a factory reset.
- AC-17. **A browser test**, `web/e2e/widget-reports.spec.ts`, against the
  built app with the API mocked by `page.route`, in the three viewports.
  The live route is answered with a complete event-stream body, so each
  stream ends at once and the app asks again. Given a first stream whose
  `reports` holds one `overruns` error and two lines of an applied
  placement, then the summary, the mark and the two lines are shown; given
  the next stream adds a line, then it appears with no reload; given
  `Apply` is pressed at the status `Applied`, then one apply is sent, and
  when the next `reports` holds no error the summary and the mark are gone.
  Given the live route answers 429 and the reports route answers, then the
  panel says the lines are checked every 15 seconds. On the boards page,
  the entry of the board with the error says so and the other does not.
- AC-18. **Stories.** The app's catalogue has a story for each state section
  7 names, built from the app's own components with fixed reports and
  entries; no story opens a stream or runs the engine.

## 4. Interfaces and files

No sensitive path is changed or added. No dependency is added, and
web/package.json, web/vitest.config.ts and the generated types of
web/src/shared/api/ are not changed.

New:

- `web/src/entities/board/model/` — the state and its function (AC-1) and
  the copy for the errors (AC-11), with their tests.
- `web/src/entities/board/api/reports.ts` and a test beside it —
  `useBoardReports` (AC-2, AC-3), the reading for the list of boards
  (AC-14) and, in `web/src/entities/board/api/boards.ts`, the reports
  dropped by a factory reset (AC-15). `web/src/entities/board/index.ts`
  exports them.
- A module under `web/src/widgets/screen-editor/model/` that keeps the
  preview's entries, with its tests (AC-5). It is not
  web/src/widgets/screen-editor/model/draftStores.ts, which stays imported
  by the preview hook alone (spec 378 AC-18).
- The log panel and the summary under `web/src/widgets/screen-editor/ui/`
  (AC-6 to AC-12).
- `web/e2e/widget-reports.spec.ts` (AC-17).
- `specs/382-web-widget-logs-and-errors/design/` — the design stage's
  artifacts (section 7).

Changed:

- `web/src/widgets/screen-editor/model/usePreview.ts` — passes `onLog`
  (AC-5).
- `web/src/widgets/screen-editor/ui/ScreenEditor.tsx`,
  `web/src/widgets/screen-editor/ui/Layers.tsx`,
  `web/src/widgets/screen-editor/ui/PanelEditor.tsx` and
  `web/src/widgets/screen-editor/index.ts` — the panel, the summary and the
  marks. What `ScreenEditor` is newly given (the reports state, whether it
  is followed, the failure, the board's connection and firmware version) is
  optional, and without it the editor shows no error and an unread `Board`
  source, so that every present caller and story still compiles.
  `web/src/widgets/screen-editor/ui/ScreenEditor.test.tsx` gains the cases
  of AC-16.
- `web/src/pages/editor/ui/` — `web/src/pages/editor/ui/EditorScreen.tsx`
  uses the hook and enables `Apply` (AC-4, AC-13), and the stories of AC-18;
  `web/src/pages/editor/ui/EditorZone.test.tsx` renders the editor page with
  a stubbed `fetch` and answers the reports route where it needs to.
- `web/src/features/save-apply/` — `Apply` at the status `Applied` (AC-13);
  `web/src/features/save-apply/save-apply.test.tsx` gains its case.
- `web/src/pages/boards/ui/BoardsPage.tsx`,
  `web/src/pages/boards/ui/BoardsView.tsx` and
  `web/src/pages/boards/ui/Boards.stories.tsx` (AC-14, AC-18).
- `web/src/app/app.test.tsx` — its mocked `fetch` lists every request but
  the account's, and the boards page and the editor now also ask for the
  reports route: the mock leaves those reads out of the list as it does the
  account's, or the assertions on the list take them in; it gains the
  cases of AC-14 and AC-15.
- `web/src/app/styles.css` — gains `--size-log: 264px` and
  `--spacing-log: var(--size-log)` for the log list's bounded height via
  `max-h-log` (AC-7).
- `web/src/app/stories.test.tsx` — gains `EditorLog.stories.tsx` and
  `EditorErrors.stories.tsx` in its expected story filenames (AC-18).
- `web/src/shared/ui/` — only if section 7's design needs a shared part the
  kit lacks.

The searches for tests that pin what changes (the numbers of specs 230, 241,
348 and 378 in test files, `onLog`, the two routes, the `Apply` button's
disabled state, and the importers of the changed sources) found the files
above. No test asserts that `Apply` is disabled at the status `Applied`.
The browser tests web/e2e/editor.spec.ts, web/e2e/login-and-boards.spec.ts,
web/e2e/editor-board-zone.spec.ts and web/e2e/assets.spec.ts answer an
unknown API path with 404 and assert only the requests that write, so they
stay true as they are: a failed read changes nothing on the boards page
(AC-14) and only the `Board` source in the editor (AC-8).

Not changed: backend/, firmware/, schemas/, tools/, sdk/, widgets/,
web/simulator/, and the landed designs of specs 230, 241, 249, 378 and 379.

What the hook returns (names fixed, the rest the plan's):

```ts
type BoardReportsState = {
  reports: BoardReports | undefined;
  following: boolean;
  failure: { code: string; message: string } | null;
};
```

## 5. Design notes *(agent's calls)*

- **The transport is the plan's**: the browser's `EventSource`, or `fetch`
  reading the body. Both send the session's cookie to the same origin.
  AC-2 and AC-3 are written so that either meets them: with `EventSource`
  the app closes it on an error and opens its own next one, since
  `EventSource` gives up for good on an answer that is not 200 and does not
  tell 429 from 401. The reports route then says why, in the API's error
  body.
- **Polling beside the stream** costs one small rule and covers three real
  cases: the 17th stream of a board (429), a proxy in front of a self-hosted
  backend that buffers event streams (spec 348 AC-11 warns of it), and a
  test environment with no stream reader.
- **Closed while hidden.** A tab left open would otherwise hold one of a
  board's 16 streams and reopen it every 5 minutes for nothing. The first
  event of the next stream is the whole state, so nothing is missed.
- **The board's lines since the last apply.** The backend keeps lines
  through an apply and a line carries no screen, while a placement `id` is
  reused from one screen to the next and may have named another widget. The
  backend's own times settle it: a line received before `applied_at` is of
  an earlier screen. A line of the old screen accepted in the instant
  between the apply's time and its announcement to the relay would be
  shown; it is one line, of the same `id`, and is gone at the next apply.
- **The log panel is the `Draft` view's.** Selection exists only there. A
  placement that is on the board and no longer in the draft has no panel;
  its error is still in the summary, and the `Applied` view shows its mark.
- **The mark needs the same widget, the summary does not.** A draft
  placement that reuses the `id` for another widget did not fail; the
  summary still tells the owner what the board stopped.
- **`Apply` at `Applied`.** The board enables a stopped widget on an apply,
  and the backend clears the errors on one (spec 348 AC-5), but the editor
  disables `Apply` when nothing differs. Without AC-13 the owner would have
  to change the screen to start a widget again.
- **Restart entries.** Every edit builds a new scene, whose `pn_init` may
  log again; without the entry a widget that logs once at its start would
  read as one that floods.
- **No live region for lines; one sentence for a new error.** An error is
  rare and matters; a line is neither.
- **The list of boards reads each board's reports**, as spec 348 section 5
  planned: an account has few boards and the answer is small.

## 6. Verification

Tests that `pnpm test` runs (CI's required `test` check carries them):

- the app's unit tests (AC-16), through the `test` check of
  web/checks.test.ts;
- the browser test of AC-17 and the browser tests the app has, through the
  `e2e` check there;
- the app's `typecheck`, `lint`, `fsd`, `knip` and `build` checks, and the
  story tests with the stories of AC-18.

The review, by reading the pull request's head, its list of changed files
and its diff:

- the list of changed files holds no path under backend/, firmware/,
  schemas/, tools/, sdk/, widgets/ or web/simulator/, no web/package.json,
  and no file under the `design/` directory of spec 230, 241, 249, 378 or
  379;
- only the editor page calls `useBoardReports`, and the boards page opens
  no stream (AC-4);
- no request's body or path holds a preview entry, and nothing writes one
  to storage (AC-5);
- a line's text and an error's `detail` reach the page as text nodes only
  (AC-7, AC-10);
- the copy of AC-11 is in one module and equals `flow.md`'s.

The design stage and its visual review: each screen and state of section 7
at the three viewports.

The implement stage runs `pnpm test:affected` once and reports its output.
No criterion rests on that report alone.

## 7. UI design

Screens: editor-widget-log, editor-widget-errors, boards-widget-errors

This design revises the editor as
`specs/378-simulator-fonts-animations-storage-and-logs/design/`
(`editor-preview-budget`) and `specs/379-web-assets-and-pickers/design/`
(`editor-image-preview`) draw it, which are themselves the `editor` screen
of `specs/230-layout-editor/design/` with the timezone line of
`specs/249-editor-preview-in-board-timezone/design/`; and the boards list
as `specs/379-web-assets-and-pickers/design/` (`boards-images-link`) draws
it, which is the `boards` screen of `specs/241-web-login-and-boards/design/`
with the images link. No landed directory is edited. This design governs
the log panel, the summary, the marks, when `Apply` is enabled at the
status `Applied` (where it differs from the `flow.md` of spec 230's design)
and the entry's line; the earlier designs govern everything else.

Flow:

```text
/boards
  -> a board that stopped a widget says so on its entry
     -> its name opens the editor
/boards/<id> (the editor)
  -> the board reports a stopped widget
     -> the summary above the panel, the mark on the row and the outline
     -> Apply (enabled also at Applied) -> the errors go when the backend
        drops them
  -> Draft, select a widget -> the log panel: Preview | Board
     -> lines arrive; the list stays at its end, or stays where the reader
        is, with a control back to the newest
  -> Applied, or nothing selected -> the panel says how to see a log
```

Artifacts, produced by the design stage in this spec's own `design/`, each
state rendered at mobile, tablet and desktop:

- a catalogue story for `editor-widget-log` with the states `default` (a
  selected placement; `Preview` with lines of the four levels and a restart
  entry, `Board` followed live with lines), `none-selected`, `not-on-board`
  (AC-8 case 3), `board-offline` (lines received before, the offline
  sentence), `unread` (AC-8 case 2) and `long-lines` (a line of 256
  characters without a space, a full list scrolled away from its end with
  the control back to the newest);
- a catalogue story for `editor-widget-errors` with the states `default`
  (one `overruns` error: the summary, the mark on the row and the outline,
  the selected placement's `Board` source headed by the error, the status
  `Applied` with `Apply` enabled), `each-kind` (four errors, one of each
  `error`, one with a `detail`), `not-in-draft` (an error whose placement
  the draft no longer has) and `applied-view`;
- a catalogue story for `boards-widget-errors` with the state `default`
  (three boards: a connected one with one stopped widget, an offline one
  with three, one with none);
- `design/flow.md` with the final copy of AC-6, AC-8 to AC-11 and AC-14,
  the reading order, how the two sources share the panel at each viewport
  (side by side, stacked or switched is this design's to choose), the
  panel's bounded height, and the component mapping.

Component mapping: the log panel and the summary are parts of the screen
editor (`web/src/widgets/screen-editor/ui/`), the summary on the kit's
`Message` in its danger tone unless the design finds it must differ; the
marks use the kit's `Dot` with text; the entry's line sits in the boards
list's row (`web/src/pages/boards/ui/BoardsView.tsx`). The design reuses
the kit and tokens of the landed designs by import and adds a token only
where it must. Neither the engine nor a stream runs in the stories.

Interaction notes: the panel is a labelled region and each list a
focusable, scrollable area with a visible focus ring; the lists are not
live regions and the summary is not an alert that speaks again on every
stream; text of at least 14 CSS pixels at WCAG AA contrast, the level and
every mark readable without colour; every control at least the kit's tap
size; on mobile the panel is in the page's flow, never an overlay, and
never covers the LED panel; a long line wraps and never scrolls the page
sideways.

## 8. Open decisions

None.
