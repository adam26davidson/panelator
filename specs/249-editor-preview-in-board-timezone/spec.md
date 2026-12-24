# 249. Web app: the layout editor's preview shows a clock in the board's timezone, not the browser's

Status: written 2026-12-13 for issue #1091, a finding that spec 230's preview
was left on the browser's timezone with no child to change it. A spec derived
from its parent design needs no maintainer approval (delivery-system design
section 11). It marks as amended [spec 230](../230-layout-editor/spec.md)
section 2 (the paragraph on a board's timezone setting) and AC-13 (the
preview's environment); spec 230 is built (issue #441 closed), so those marks
are plain. It marks as amended [spec 248](../248-web-board-timezone/spec.md)
section 2 (the out-of-scope paragraph on the editor's preview); spec 248 is
not yet built (issue #996 open) and this spec's own build carries out the
amended text, so that mark applies once 249 is built.
Class: product. Domain: web-ui (no sensitive path; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 7 (the board's time: the timezone is a board setting, an IANA zone
name, `UTC` until the owner sets another);
[ADR 0028](../../docs/decisions/0028-board-time-from-its-relay.md) decision 2
(the board computes the offset in effect at any time from its zone's rule;
the ABI's `time_utc_offset_s` is "the offset in effect");
[design-tree](../../docs/design-tree.md) R3.Q8 (timezone is a board setting);
[product spec](../../docs/product-spec.md) sections 7.1 (the simulator runs
the identical modules the board runs) and 11 (the clock);
[spec 230](../230-layout-editor/spec.md) AC-4, AC-13, AC-14, AC-19, AC-22
and AC-23 (the preview, the applied view and their tests);
[spec 248](../248-web-board-timezone/spec.md) AC-1, AC-6 and section 4
(`useBoardTimezone`, `useTimezones`, the query key `["timezone", <id>]`);
[spec 233](../233-backend-board-time/spec.md) AC-6 and AC-8 (the board's
timezone and the zone list); [spec 115](../115-simulator-engine/spec.md) (the
engine's `Environment` and `liveEnvironment`); [spec 216](../216-first-builtin-widget/spec.md)
(the clock: `timezone` `board` takes the host's offset, a named zone its own
data).

## 1. Goal

The clock's `timezone` is `board` by default, and on the board it then shows
the time in the board's timezone: the backend keeps that zone as a board
setting and sends the board its rule, from which the board computes the
offset in effect at every moment (ADR 0028). The layout editor's preview
(spec 230 AC-13) runs the same module with the browser's offset instead, so a
board set to `Europe/Berlin` and edited from New York previews New York's
time. Product spec 7.1 promises a simulator that shows what the board shows.

After this spec, the editor's preview, of the draft and of the applied
screen alike, gives every placement the browser's current time and the
offset of the board's timezone in effect at that time, so a `board` clock
shows the time the board shows. The editor names the zone beside the panel,
and says plainly when it could not use the board's zone.

## 2. Out of scope

- **Any backend change.** Nothing under `backend/` or `schemas/` changes.
  The board's POSIX rule is not offered over HTTP (spec 233), and the preview
  does not need it: the browser's `Intl` gives the offset of an IANA zone at
  any time from the same tz database the rule comes from (section 5).
- **Any engine, ABI or widget change.** Nothing under `web/simulator/`,
  `sdk/` or `widgets/` changes; the editor builds its environment from the
  engine's exported `Environment` type. The `/simulator` page keeps spec
  115's `liveEnvironment` (the browser's offset), and the parity test of
  spec 230 AC-21 keeps its fixed `utc_offset_s`.
- **A board that has not been told the time.** Before its first time
  message the board counts from 1970 (ADR 0028 decision 3); the preview
  always shows the current time.
- **A simulated time other than now** (stepping the preview to another date
  or hour): no criterion asks for it.
- **The timezone setting itself**, its picker and its save: spec 248. The
  editor only reads the setting.
- Any change to `AGENTS.md`, the root `package.json`, `pnpm-workspace.yaml`,
  a Vitest config, `.github/`, the sensitive-path list or the security
  review. No dependency is added.

## 3. Acceptance criteria

Terms. *The board's zone* is the `timezone` of the board's
`BoardTimezone` (`GET /api/v0/boards/<id>/timezone`, spec 233 AC-6), read
through spec 248's `useBoardTimezone(id)` under the query key
`["timezone", <id>]`. *The zone list* is spec 233 AC-8's, read through spec
248's `useTimezones()`. *The browser's zone* is
`Intl.DateTimeFormat().resolvedOptions().timeZone`. *The offset of a zone at
a time* is the offset east of UTC, in whole seconds, in effect in that zone
at that instant as the browser's `Intl` gives it (the zone's wall-clock time
at that instant, as `Intl.DateTimeFormat` with `timeZone` set formats it in
parts, minus the instant), or *unknown* when `Intl` refuses the name (a
`RangeError`). *The preview* is spec 230 AC-13's panel view running `Draft`
or, by AC-14's switch, `Applied`. *A tick's time* is the browser's
`Date.now()` read for that tick, as spec 115's live environment reads it.

**The preview's environment**

- AC-1. **The board's zone in the preview.** Given the board's zone has been
  read as `Z` and the offset of `Z` is known, when the preview runs the draft
  or the applied screen, then on every tick each placement reads
  `time_unix_ms` as the tick's time and `time_utc_offset_s` as the offset of
  `Z` at the tick's time; random numbers stay spec 115's. A clock whose
  `timezone` is `board` therefore shows the same time as a clock whose
  `timezone` is `Z`, whatever the browser's zone. A daylight-saving change
  of `Z` while the editor is open takes effect at its instant, as it does on
  the board, without rebuilding the scene. Both views use this environment;
  nothing else of spec 230 AC-13 or AC-14 changes.

- AC-2. **Reading the board's zone.** The editor page reads the board's zone
  with `useBoardTimezone(<board id>)`, beside its reads of spec 230 AC-6,
  once per opening of the page (no interval; a value already cached, as the
  settings page leaves it, is used). The read does not hold the editor's
  `loading` state, and its failure never yields the editor's `failed` or
  `not-found` region: the editor edits as before. The preview is built only
  once the read has answered or failed; until then the panel view shows its
  unlit panel, as it does while modules load. When the cached value of
  `["timezone", <id>]` changes while the editor is open (spec 248 AC-6 sets
  it on a save in this app), the next tick uses the new zone, without
  rebuilding the scene, and the time shown continues.

- AC-3. **When the browser does not know the zone.** Given the board's zone
  `Z` has been read and its offset is unknown, then the editor reads the
  zone list (`useTimezones()`, read only in this case), and once it has
  answered the preview uses the `utc_offset_s` of the entry named `Z`
  exactly as the offset on every tick (the backend's offset of `Z` now;
  a daylight-saving change while the page is open is followed only when it
  is opened again). Given `Z` is not in the zone list or the list read
  fails, then the preview uses offset 0 on every tick, and the note of AC-5
  says so.

- AC-4. **When the board's zone cannot be read.** Given the board's zone read
  fails (any failure other than `unauthenticated`, which the editor handles
  as it handles that answer to its other reads), then the preview runs with spec 115's
  live environment (the browser's offset at the tick's time), and the note
  of AC-5 says so. The read is made again when the page is opened again.

**What the editor shows**

- AC-5. **The zone beside the panel.** Beside the `Draft`/`Applied` switch the
  editor shows one line about the preview's timezone, in both views:
  - with the board's zone in use (AC-1, or AC-3 from the zone list):
    `Board timezone: <Z>`;
  - with the board's zone unknown to both (AC-3): `<Z> is not known to this
    browser or the backend, so the preview shows it as UTC.`;
  - with the read failed (AC-4): `The board's timezone could not be read, so
    the preview shows your browser's (<browser's zone>).`;
  - while the read is pending, nothing (no placeholder text).
  The line is plain text, not announced as it appears, and is not a control.
  The wording is the design's (section 7) where it improves on these.

**Tests and checks**

- AC-6. **Unit and story tests.** Vitest (jsdom, `fetch` mocked, the clock and
  the browser's zone set by the test) covers:
  - the offset of a zone at a time: `UTC` gives 0; `Europe/Berlin` gives
    3600 at 2026-01-15T12:00:00Z and 7200 at 2026-07-15T12:00:00Z, 3600 at
    2026-03-29T00:59:59.999Z and 7200 at 2026-03-29T01:00:00Z (the change to
    summer time); `America/New_York` gives −18000 and −14400 at the January
    and July instants; `Asia/Kolkata` 19800; `Australia/Adelaide` 37800 in
    January; a name `Intl` refuses (`Nowhere/Atlantis`) gives unknown;
  - the editor's environment: with the board's zone `Europe/Berlin` and the
    browser's zone `America/New_York`, a tick at each of the instants above
    reads Berlin's offset and the tick's time; after the cached zone is set
    to `Asia/Tokyo`, the next tick reads 32400 with no rebuild of the scene;
    with the offset unknown, the zone list's `utc_offset_s` for the name,
    and 0 when the list lacks it or its read fails; with the zone read
    failed, the browser's offset;
  - AC-2: the editor loads, edits and saves with the zone read pending and
    with it failed, and shows no `failed` or `not-found` region for it; the
    zone list is not read while the offset of the board's zone is known;
  - AC-5's four lines;
  - spec 230 AC-19's test, whose mocked `fetch` now also answers the zone
    read, still finds no `…/apply` request and keeps each assertion.
  The editor's stories gain one per state of section 7, and spec 112's story
  test renders them (`web/src/app/stories.test.tsx` lists any new story
  file).

- AC-7. **Browser test.** Playwright, against the built app with the API
  mocked by `page.route`, in the three viewports of spec 112, in
  `web/e2e/editor-board-zone.spec.ts`, with the browser's zone set to
  `America/New_York` (Playwright's `timezoneId`) and the time fixed with
  `page.clock.setFixedTime` at 2026-07-15T12:00:00Z:
  - the board's zone answered as `Europe/Berlin`, and the screen read
    answering three clocks of equal size and config except `timezone`
    (`board`, `Europe/Berlin`, `America/New_York`) at three positions that
    do not overlap, with the look set to raw pixels: within 5 seconds of
    opening the editor, the LEDs of the `board` clock's area equal those of
    the `Europe/Berlin` clock's area, LED for LED, and differ from those of
    the `America/New_York` clock's area; the line `Board timezone:
    Europe/Berlin` is shown; the same holds after switching to `Applied`,
    whose applied screen holds the same three clocks;
  - the board's zone read answering 503: the `board` clock's area equals
    the `America/New_York` clock's, and AC-5's failed-read line names
    `America/New_York`.
  The test fails, rather than passes, when an area has no lit LED.
  `web/e2e/editor.spec.ts` mocks the zone read (`UTC`) and keeps every
  assertion it has.

- AC-8. **The app's checks stay green.** Biome, `tsc` strict, steiger
  (Feature-Sliced Design), knip, Vitest, the story test and Playwright, as
  `web/checks.test.ts` runs them, pass; the new code respects the layer
  rules (section 4).

## 4. Interfaces and files

No path this spec changes or adds matches `agents/sensitive-paths.txt`: none
is under `backend/`, `firmware/`, `tools/`, `agents/` or `.github/`, and no
`vitest.config.*`, root `package.json`, `pnpm-workspace.yaml` or `AGENTS.md`
changes.

This spec builds on spec 248's `useBoardTimezone(id)` and `useTimezones()`
(`web/src/entities/board/api/timezone.ts`, exported from
`web/src/entities/board/index.ts`). Given spec 248 is not yet on `main` when
this spec is built, the build adds those two reads at that path, with those
names, query keys (`["timezone", <id>]`, `["timezones"]`), `retry: false` as
the other board reads, and answers as spec 248 AC-1 describes them, and
spec 248's build then uses them as they are. `useTimezones()` may gain an
optional `enabled` argument so that AC-3 reads the list only when needed.

Added (a slice's internal names may differ where the implementation finds
better ones, its layer may not):

- `web/src/shared/lib/zone-offset.ts`: `zoneOffsetSeconds(zone, unixMs)`,
  the offset of a zone at a time or `null` when unknown, one
  `Intl.DateTimeFormat` kept per zone name; exported from
  `web/src/shared/lib/index.ts`; with its test (AC-6).
- `web/src/widgets/screen-editor/model/boardEnvironment.ts`: the editor's
  `Environment` of AC-1 to AC-4, reading the zone and the fallbacks from a
  ref so that a change takes effect on the next tick; with its test.
- `web/e2e/editor-board-zone.spec.ts` (AC-7).
- `web/src/pages/editor/ui/EditorZone.test.tsx`: the test of AC-6 that the
  zone read reaches the running environment through the page (the engine's
  `createScene` replaced by a recorder): a zone set in the cache of
  `["timezone", <id>]` is read on the next tick with no rebuild of the scene,
  the zone list's `utc_offset_s` is used for a name the browser lacks, and
  offset 0 with AC-5's unknown-zone line when the list read fails.

Changed:

- `web/src/widgets/screen-editor/model/usePreview.ts`: the scene is created
  with the editor's environment instead of `liveEnvironment()`, and is built
  only once the zone read has settled (AC-2).
- `web/src/widgets/screen-editor/ui/ScreenEditor.tsx` (and
  `PanelEditor.tsx` if the line sits there), with
  `ScreenEditor.test.tsx`: the zone's state as a prop and AC-5's line.
- `web/src/widgets/screen-editor/index.ts`: exports the type `ZoneState` of
  `model/boardEnvironment.ts`, which the editor page files and stories
  import for the zone's state prop.
- `web/src/pages/editor/ui/EditorPage.tsx`, `EditorScreen.tsx`,
  `Editor.stories.tsx`: the read of AC-2 (and AC-3's list read) passed to the
  screen editor; the stories of section 7.
- The editor's existing unit tests whose mocked `fetch` must answer the zone
  read (among them spec 230 AC-19's), each keeping its assertions.
- `web/src/features/config-form/ui/ConfigForm.tsx`: the clock's Timezone
  help loses the sentence `In this preview, board time is your browser's
  timezone.` (spec 230 AC-13's help text, false once the preview uses the
  board's zone, AC-1); the help is the manifest's description alone, as the
  design's `flow.md` ("The Timezone field" and its component mapping) asks.
- `web/src/features/config-form/ui/ConfigEditor.test.tsx`: the test of the
  clock's generated form asserts that the sentence is absent.
- `web/e2e/editor.spec.ts`: the zone read mocked (AC-7).
- `web/src/app/stories.test.tsx`: any new story file.
- `web/knip.json`, `web/steiger.config.ts` only if needed.
- `specs/230-layout-editor/spec.md`: the marks on section 2 and AC-13.
- `specs/248-web-board-timezone/spec.md`: the mark on section 2.

Used as they are: `@panelator/simulator` (`createScene`, `runLive`,
`liveEnvironment` for its `random` and for AC-4, the type `Environment`);
the generated types `BoardTimezone`, `TimezoneList`, `TimezoneZone` of
`web/src/shared/api/index.ts`; `apiRequest` and `ApiFailure`.

## 5. Design notes *(agent's calls)*

- **`Intl` at each tick's time, not a fixed offset.** The board evaluates
  its zone's POSIX rule at every moment, so its clock changes at a
  daylight-saving change. `Intl.DateTimeFormat` with `timeZone` does the same
  from the browser's copy of the tz database, which is the database the
  backend's rule comes from. The two differ only when one copy is older than
  a change to that zone's rules, which is rare and is also what spec 248's
  settings page already accepts for its local times. The zone list's
  `utc_offset_s` alone would be one constant read when the page opened, wrong
  across a change while editing; it is kept as the fallback for a name the
  browser lacks (AC-3), where it is the backend's own value now.
- **No new backend route for the rule.** Serving the POSIX rule and
  evaluating it in the browser would match the board exactly even across
  differing tz copies, at the cost of a backend change, a rule evaluator in
  TypeScript and its tests. The gain is the rare case above; `Intl` gives
  the same offsets for every current zone.
- **The time stays the browser's.** The board takes the backend's time; a
  browser clock some seconds off shows a clock some seconds off, which the
  preview has always done and which no one laying out a screen notices.
- **Fallback to the browser's zone on a failed read.** Spec 230 already
  previewed with the browser's zone; a failed read keeps that behaviour and
  says so, rather than guessing `UTC` or holding the preview back, so the
  editor stays usable when only this read fails.
- **A line naming the zone.** `board` in the clock's form says nothing of
  which zone it means; naming the board's zone beside the panel tells the
  user why the preview's clock shows the time it does.
- **No scene rebuild on a zone change.** The environment reads the zone
  from a ref each tick, as the live environment reads the wall clock, so a
  zone saved in another part of the app takes effect at once and the
  widgets keep their state.

## 6. Verification

- `pnpm test` passes at the repository root, with the web app's checks of
  `web/checks.test.ts` (Biome, `tsc`, steiger, knip, Vitest, the story test
  and the `e2e` run holding AC-7 and spec 230's tests); its output is in the
  implementation's final message.
- The PR's description records one deliberate break made locally and
  reverted (the preview given the browser's offset again), with the
  assertion of AC-7 that failed.
- The review compares source and stories with the design's renders at the
  three viewports (spec 098).

## 7. UI design

> Amended by [382-web-widget-logs-and-errors](../382-web-widget-logs-and-errors/spec.md) section 7: the editor also has a placement's log panel, the summary and marks of a widget the board stopped, and `Apply` enabled at the status `Applied` while the board reports one, drawn in that spec's own design (`editor-widget-log`, `editor-widget-errors`); this design is not edited.

> Amended by [378-simulator-fonts-animations-storage-and-logs](../378-simulator-fonts-animations-storage-and-logs/spec.md) section 7: the editor also shows a static line saying that the preview does not apply the board's per-call time budget, drawn in that spec's own design (`editor-preview-budget`); this design is not edited.

Screens: editor-board-zone

The design is spec 230's `editor` screen (its frame, regions and tokens)
with AC-5's line beside the `Draft`/`Applied` switch; it adds no token
unless the line needs one. The engine does not run in the design's stories:
the panel draws the golden clock frame as spec 230's stories do. Only the
line and the panel's caption area vary between states.

- `editor-board-zone`: states, each rendered: `default` (the `editing` state
  of spec 230 with `Board timezone: Europe/Berlin`), `applied` (the switch on
  `Applied`, read-only panel, the same line), `zone-unknown` (the line of
  AC-3's case), `zone-unread` (the failed-read line naming the browser's
  zone).

On mobile the line wraps under the switch at the column's width; from
tablet up it sits on the switch's row when it fits. `flow.md` records the
copy of every state, that the line is static text read in order after the
switch (no live region), and the component mapping onto section 4's files.
The thresholds are the design stage's own: text at least 14 CSS pixels,
WCAG AA contrast.

## 8. Open decisions

None.
