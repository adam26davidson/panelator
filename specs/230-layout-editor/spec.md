# 230. Web app: the layout editor with the simulator showing the draft, and apply pushing it to the board

Status: written 2026-12-12 for issue #441, the planned child `layout-editor`
of the v0 build design; a spec derived from its parent design needs no
maintainer approval (delivery-system design section 11). It marks as amended
[spec 115](../115-simulator-engine/spec.md) AC-15 and AC-16 (Home gains the
link to the boards and its note changes; AC-20 here). Spec 115 is built
(issue #435 closed), so the marks are plain.
Class: product. Domain: web-ui (no sensitive path; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Geometry is configuration"; "One ABI, three hosts";
"Rust types are the source of the wire format") and its planned child
`layout-editor`; [product spec](../../docs/product-spec.md) sections 3.2
(z-order), 6 (the generated TypeScript types), 7 (the web app's stack,
Zustand for editor state), 7.1 (the simulator, the LED look and the
raw-pixels toggle), 7.2 (free placement at LED granularity, overlaps with
z-order, declared sizes, config per placement), 7.3 (draft by default,
explicit apply; the live toggle is not this spec), 7.4 (forms generated from
the manifest's JSON Schema, the raw JSON fallback), 10 (the manifest), 12
(milestone 2: "web app edits and pushes it through the relay, simulator
parity") and 13 (the same module gives identical frames in the Rust test
host and the browser); [design-tree](../../docs/design-tree.md) R3.Q4 (free
placement at LED granularity);
[spec 210](../210-screen-config-and-type-sharing/spec.md) and
[spec 227](../227-wire-limits-are-the-boards/spec.md) (the screen config, its
limits, `check_placement_size`);
[spec 217](../217-backend-screen-store-and-relay/spec.md) (the HTTP API this
editor calls, draft and applied screen);
[spec 216](../216-first-builtin-widget/spec.md) (the clock, its manifest and
module); [spec 115](../115-simulator-engine/spec.md) (the browser engine, the
panel view); [spec 112](../112-web-app-skeleton/spec.md) (the app's frame,
routes, tests and stories);
[spec 224](../224-firmware-screen-config/spec.md) AC-8 (how the board turns a
screen into its scene, which the editor's preview mirrors).

## 1. Goal

Milestone 2 ends with a user laying out a screen in the browser and seeing
it on the board. The backend (spec 217) stores screens and pushes the
applied one; the engine (spec 115) runs the identical modules in the
browser. This spec adds the web app's part:

- **A way to a board.** A page listing the boards the backend knows, each
  leading to its editor.
- **The editor.** A board's screen drawn at LED granularity: widgets from the
  catalogue are added, moved and resized by whole LEDs within the sizes their
  manifest declares, overlap freely, and are put in front of or behind one
  another. The state being edited is a draft held in a Zustand store.
- **Config.** Each placement's config is edited in a form generated from the
  widget's JSON Schema, with a raw JSON editor as the fallback.
- **The simulator shows the draft**, with the emulated LED look (round LEDs,
  gaps, glow) by default and a raw-pixels toggle; it can also show the
  applied screen, which is what the board runs.
- **Save and apply.** Save writes the draft as the board's screen; apply
  saves it and applies it, and the backend pushes it over the relay. Nothing
  the editor does short of apply changes what the board shows.
- **Parity.** A test runs an applied screen through the editor's own mapping
  in Chromium and in the Rust test host and requires identical frames.

## 2. Out of scope

- **The live toggle** and debounced patches to the board, a second session
  told of the first: `web-live-editing`. **Live control** (switch screen,
  brightness, sleep, overrides, reboot): `web-live-control` and
  `rest-of-v0`.
- **The named pickers** (`transit-stop`, `calendar-source`, `image-asset`,
  `font`, `color`): their `rest-of-v0` children. A schema property that asks
  for one is edited in the raw JSON editor until then (AC-11, AC-12).
- **A board's screens as a list**: creating more than the first screen,
  renaming, reordering, deleting, duplicating, switching and rotation are
  `web-screens-and-rules-editor`. This editor edits one screen at a time,
  chosen from those the board has (AC-6).
- **Accounts, login, claiming, the account's board list** with firmware
  version and the factory-reset action: `web-login-and-boards`, which takes
  over the board list of AC-5. **A board's timezone setting**: Amended by [249-editor-preview-in-board-timezone](../249-editor-preview-in-board-timezone/spec.md) AC-1: the preview shows a clock set to the board's timezone in the board's own zone, read from the board's setting.
  `web-board-timezone`. Until then the preview shows a clock set to the
  board's timezone in the browser's own (AC-13).
- **Any backend change.** Nothing under `backend/` or `schemas/` changes;
  the editor uses spec 217's API and its generated types as they are.
  Serving widget modules from the backend is `rest-of-v0`: the web app ships
  the modules of the built-in widgets it knows (AC-3).
- **Any engine or ABI change.** Nothing under `web/simulator/`, `sdk/` or
  `widgets/` changes. The `/simulator` page and its tests stay as spec 115
  built them.
- **Undo and redo, copy and paste, multi-select, alignment guides, snapping
  to other placements, per-placement opacity** (spec 210 has none).
- Any change to `AGENTS.md`, the root `package.json`, `pnpm-workspace.yaml`,
  a Vitest config, `.github/`, the sensitive-path list or the security
  review. The one new dependency, `zustand`, is already in the catalogue.

## 3. Acceptance criteria

Terms. *The API* is spec 217's HTTP API under `/api/v0/`, and *a problem*
its `{ pointer, message }`. *The catalogue* is `GET /api/v0/widgets`. *The
module table* is AC-3's. *The draft* is the screen being edited, held in the
editor's store: a name, a `ScreenConfig`, and the revision it was read at
(none for a screen not yet created). *The saved screen* is the `Screen` the
API last returned for it; *the applied screen* is the board's
`AppliedScreen`. *Draw order* is spec 210's: ascending `z`, equal `z` in
array order. *A whole LED* is one integer step of `x`, `y`, `width` or
`height`.

**Reaching the backend**

- AC-1. **One origin.** The app calls the API at the relative path
  `/api/v0/…`. `vite` (dev) and `vite preview` proxy `/api/` to the URL in
  the environment variable `PANELATOR_API`, default
  `http://127.0.0.1:8080` (spec 217's default listen address), so the
  browser sees one origin and no `--allowed-origin` is needed for local use:
  the proxy forwards the request's `Host` header unchanged (no
  `changeOrigin`), so the browser's `Origin` equals it and spec 217 AC-7
  treats the call as the request's own origin.
  `web/README.md` says how to run the backend and the dev server together
  and that a deployment serving the app from another origin passes it to
  the backend's `--allowed-origin`.

- AC-2. **Calls and failures.** One helper, `apiRequest`, sends every call
  with `Content-Type: application/json` for a body, parses a success as the
  generated type and a failure as `ApiError`. A failure whose body is not an
  `ApiError` (a proxy's page, a dropped connection) becomes the code
  `unreachable` with the status or the network error's message. Reads go
  through TanStack Query; writes are mutations that update the cached
  screen, screen list, board and applied screen from their responses.

**The module table and the preview's scene**

- AC-3. **The module table.** The web app ships the module of each built-in
  widget it knows, served and emitted beside the spike modules
  (`/sim/modules/clock.wasm` from `target/widgets/clock.wasm`), and a table,
  one row per module, of namespace, name, version and module file, the
  first three read at build time from the widget's `manifest.json` (for this
  spec one row, from `widgets/clock/manifest.json`). A catalogue widget is
  *available* when a row equals its namespace, name and version exactly; a
  version that differs is not available, so the preview never shows another
  version in its place (as spec 224 AC-8 does on the board). Modules are
  fetched once per page load and kept.

- AC-4. Amended by [242-screen-scene-shared-vectors](../242-screen-scene-shared-vectors/spec.md) AC-2: `screenScene` also meets every case of the shared screen-to-scene vectors `sdk/conformance/screen-scene/vectors.json`, which the board's mapping of spec 224 AC-8 meets too. **The preview's scene.** Given a `ScreenConfig` and the module table, when
  `screenScene(config, table)` runs, then it returns the panel and, for each
  placement in array order whose widget has a row, a scene placement of the
  conformance profile (`sdk/conformance/README.md`): `module` the row's file
  name without `.wasm`, the placement's `x`, `y`, `width`, `height` and `z`,
  `opacity` 255, its `config` as stored, and `seed` its array index plus 1;
  and it lists by placement id each placement with no row as `missing`. The
  editor's preview of the draft and of the applied screen is built from
  exactly this function's output and the browser's environment (AC-13), and
  the parity test (AC-21) from the same function.

**Boards and screens**

- AC-5. Amended by [241-web-login-and-boards](../241-web-login-and-boards/spec.md) AC-9: each board also shows its firmware version, when it last connected while offline, and a link to its settings, the page offers `Claim a board`, and its `empty` state leads to claiming. Amended by [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md) AC-9: the list holds only the account's claimed boards, so the `empty` state says a board appears once it is claimed into this account, not once it connects. **The boards page.** `/boards` lists `GET /api/v0/boards` in its
  order: each board's name, its panel as `<width> × <height> LEDs`, whether
  it is connected, and whether it has an applied screen (with its time).
  Each board's name links to `/boards/<id>`. No board yields the state
  `empty`, which says a board appears once it connects to this backend; a
  failure yields `failed` with the error's message and a control that loads
  again. The list is fetched again every 15 seconds while the page is open.

- AC-6. **Which screen is edited.** `/boards/<id>` reads the board, its
  screens, its applied screen and the catalogue, and edits the screen named
  by the search parameter `screen`, else the board's applied screen when it
  has a `screen_id`, else the first screen by name. A board with no screens
  starts a draft named `Screen 1` with the board's panel and no placements,
  created by the first save or apply (POST); after the POST the URL carries
  its `screen`. Given the board has more than one screen, a select names
  them and changes the `screen` parameter. An unknown board or screen id
  yields `not-found` with a link to `/boards`. The board is read again
  every 15 seconds so its connection state stays current. Given one of
  these reads fails after the editor has loaded, then the editor keeps
  editing, shows no failure region, and shows the connection as unknown
  (not the last known state) until a read succeeds again *(agent's call:
  a cached `connected` would claim a link nobody has seen for minutes)*.

- AC-7. **A screen for another panel.** Given the draft's `panel` differs
  from the board's, then the editor shows both sizes and says that apply
  will be refused until they match; it edits the screen at its own panel.

**Editing the draft**

- AC-8. **Adding a widget.** The add control lists the catalogue by name
  and version, each available widget enabled and each other one disabled
  with the reason (`no preview in this web app`). Adding one appends a
  placement: `id` the widget's name cut to 24 characters, `-`, and the lowest
  positive integer making it unique (matching spec 210's pattern), the
  manifest's default size reduced to fit the panel but not below `min`,
  placed at the first position scanning rows then columns from (0, 0) where
  it lies inside the panel, `z` one above the highest present (0 when none),
  and `config` `{}`; it becomes the selection. Given the screen holds 16
  placements (spec 227), or the widget's `min` does not fit the panel, then
  adding is disabled with the reason.

- AC-9. **Moving and resizing at LED granularity.** On the panel view, a
  placement is drawn as an outline over the preview; pressing on the point
  selects the topmost placement there in draw order. Dragging the selection
  moves it by whole LEDs (the pointer's travel divided by the scale,
  rounded), and dragging its bottom-right handle resizes it by whole LEDs.
  With the panel view focused and a placement selected, arrow keys move it
  by 1 LED and Shift with an arrow by 8; Alt with an arrow changes its width
  or height by 1, and Alt Shift by 8. The inspector edits `x`, `y`, `width`
  and `height` as numbers. Every way clamps the result: the placement stays
  inside the panel (`x + width <= panel.width`, likewise `y`), its width and
  height stay within the manifest's `min` and `max`, and a widget that is
  not `resizable` shows no handle, ignores Alt arrows, and shows its size
  read-only. Overlap is never refused. Given a placement whose widget is
  not in the catalogue, then it can be moved and deleted but not resized,
  and its size is left as stored.

- AC-10. **Order and removal.** The layers list shows every placement,
  front first in draw order, each with its id, the widget's name and
  version, its size, and a mark when it is `missing` (AC-4) or not in the
  catalogue; selecting a row selects the placement, so a covered one can be
  reached. Bring forward, send backward, to front and to back reorder the
  selection, after which every placement's `z` is its position in the new
  draw order counted from 0 at the back; array order is unchanged. Delete
  (the control, or the Delete or Backspace key on the panel view) removes
  the selection.

- AC-11. Amended by [379-web-assets-and-pickers](../379-web-assets-and-pickers/spec.md) AC-8: a root property whose schema names the picker `image-asset`, `font` or `color` with that picker's type gets the picker's field, not the note that it is edited as JSON. **The generated form.** For the selected placement whose widget is
  in the catalogue, the inspector renders a form from its manifest's
  `config_schema` when the root is `type: object` with `properties`. Each
  property becomes a field labelled by its `title` (else its key) with its
  `description` as help text: `enum` of strings → a select of the values;
  `type: boolean` → a checkbox; `type: integer` or `number` → a number
  input honouring `minimum`, `maximum`, `exclusiveMinimum`,
  `exclusiveMaximum` and, for `integer`, whole numbers; `type: string`
  without `enum` → a text input honouring `minLength`, `maxLength` and
  `pattern`. A key absent from the config shows the property's `default`
  (or an empty value) marked as the default; changing a field writes its
  key; each written field has a control that removes the key again. A
  property of any other shape (an object, an array, a composition, a
  `$ref`, a `format` the form cannot honour, a picker type of product spec
  7.4) is listed by its title with the note that it is edited as JSON, and
  any config key the schema does not name is kept untouched. Given the root
  is not an object with properties, then only the raw editor is offered.
  The form never writes a value that breaks a keyword it honours: an
  invalid entry shows its message at the field and leaves the config as it
  was.

- AC-12. Amended by [379-web-assets-and-pickers](../379-web-assets-and-pickers/spec.md) AC-13: the check of the text also covers the value of a picker property. **The raw JSON editor.** A tab beside the form shows the
  placement's config as JSON indented by two spaces. Applying the text
  replaces the config when it parses as a JSON object and passes the
  keywords AC-11 honours for the properties it covers; otherwise the
  config is unchanged and the parse error (with its position) or each
  failed property is shown. The form and the raw editor always show the
  same config. Anything the schema says that the form does not check is
  checked by the API on save (AC-15).

**The simulator**

- AC-13. Amended by [379-web-assets-and-pickers](../379-web-assets-and-pickers/spec.md) AC-14: the config is resolved first, so that an image property holds its `ImageFrames` and the scene has the frames the backend would send the board. Amended by [249-editor-preview-in-board-timezone](../249-editor-preview-in-board-timezone/spec.md) AC-1: the preview's environment gives the browser's time and the offset of the board's timezone at that time, so a clock whose `timezone` is `board` shows the board's zone (with spec 249's fallbacks of AC-3 and AC-4). **The draft runs.** The panel view runs `screenScene` of the draft
  in the engine with spec 115's live environment: the browser's time and
  its timezone offset. A clock whose `timezone` is `board` therefore shows
  the browser's zone in the preview. When the draft changes, the preview is
  rebuilt from the new draft at most every 100 ms, without waiting for a
  save; the time shown continues. A `missing` placement is drawn as its
  outline with a hatched fill and the note `no preview`, and the rest runs.
  Given the engine fails (a trap, a module that does not load), then its
  message is shown beside the panel, editing continues, and the next change
  of the draft or the control `Run again` rebuilds the preview.

- AC-14. Amended by [382-web-widget-logs-and-errors](../382-web-widget-logs-and-errors/spec.md) AC-12: in the `Applied` view a placement the board stopped is drawn with its mark at its place on the panel (still no other outlines, selection or editing). **Draft or applied.** A switch chooses what the panel view runs:
  `Draft` (the default) or `Applied`, the board's applied screen's config
  through the same `screenScene`. While `Applied` is shown, the panel view
  is read-only: no outlines, no selection, no editing, and the switch says
  that this is what the board was last sent. A board with no applied screen
  has `Applied` disabled with the reason.

- AC-15. **The LED look and raw pixels.** The panel view draws the frame
  in one of two looks, chosen by a toggle that defaults to the LED look and
  is remembered in `localStorage`. *Raw pixels*: each LED a square of
  `scale` by `scale` CSS pixels in exactly its colour, no gaps, no glow
  (spec 115's view). *LED look*, a WebGL2 fragment shader over the frame
  uploaded as a texture: each LED a disc of diameter 0.75 of its cell
  centred in it, the cell around it black, and a glow: each lit disc's
  colour spread past its edge with a falloff that is zero beyond one cell
  from its centre, added to the neighbours' light and clamped. The scale is
  the largest whole number of CSS pixels per LED that fits the space (spec
  115 AC-14's rule) times the device pixel ratio for the canvas's backing
  store. Given the scale is below 3 CSS pixels per LED, or WebGL2 cannot be
  created, then raw pixels are drawn and the toggle is disabled with the
  reason. Outlines and handles (AC-9) are drawn over either look and never
  into the frame.

**Save and apply**

- AC-16. **Dirty, saved, applied.** The editor shows one status, from the
  draft, the saved screen and the applied screen, compared by value:
  `Unsaved changes` (the draft differs from the saved screen, or it has
  never been saved), `Saved, not applied` (equal to the saved screen, which
  is not the board's applied screen or differs from the applied config), or
  `Applied` (equal to both). Given unsaved changes, then leaving the page
  through the app's links or the browser asks to confirm (a router blocker
  and `beforeunload`); the draft is held in memory only.

- AC-17. **Save.** Save sends the draft: POST for a screen not yet created,
  else PUT with the draft's revision. On success the draft takes the
  returned revision and the status follows AC-16; the board's applied
  screen and the board are untouched (spec 217 AC-16). Given `invalid`, then
  each problem is shown: one under `/config/placements/<i>/…` at that
  placement (its layer row and, for `/config`, the field of the config it
  names, or the raw editor), and the rest in a list above the inspector;
  the draft is kept. Given `stale`, then the editor says the screen was
  changed elsewhere, keeps the draft, and offers `Load the saved screen`,
  which discards the draft after confirmation. Given `name_taken`,
  `too_many`, `payload_too_large` or `unreachable`, then the message names
  the cause and the draft is kept.

- AC-18. **Apply.** Apply first saves the draft by AC-17 when it has unsaved
  changes, and stops there on any failure; then it sends
  `POST …/screens/<id>/apply` with the saved revision. Given an
  `ApplyResult` with `pushed` true, then the editor says the screen was
  sent to the board at `applied_at`; with `pushed` false, that the board is
  offline and will receive it when it connects. The applied screen is read
  again and the status becomes `Applied`. Given `stale` or `invalid`, then
  as in AC-17, and the applied screen is unchanged. Apply is never sent
  without the user pressing it, and pressing it twice while a call is in
  flight sends one.

- AC-19. **Nothing else changes the board.** Given any sequence of edits,
  saves, switching the view or the screen, and leaving the page, without
  apply, then the app sends no `…/apply` request. A unit test drives the
  editor through each action against a mocked `fetch` and asserts the
  requests made. Its mocked board has two screens and an applied screen,
  so that each action really happens: the test edits the draft, saves it,
  switches the view to `Applied` and back to `Draft`, changes the screen
  select to the other screen and back, and leaves the page. After each
  step it asserts that the view or the URL's `screen` changed as asked,
  so the test fails rather than passes when a step did nothing.

**Home, tests and checks**

- AC-20. **Home leads to the boards.** Home's note says the editor is here
  and board control is not yet, and gains one link, to `/boards`, beside
  the link to `/simulator`; the words and the place are the design's
  (section 7). The Home test of `web/src/app/app.test.tsx` requires exactly
  these two links and the new copy, and the list of story files in
  `web/src/app/stories.test.tsx` gains the new stories; neither loses another
  assertion.

- AC-21. Amended by [462-parity-test-removes-its-temp-directory](../462-parity-test-removes-its-temp-directory/spec.md) AC-1: the test also removes its temporary directory, with the scene and the test host's output in it, when it ends, whatever its outcome. **Parity.** A Playwright test, `web/e2e/parity.spec.ts`, reads the
  fixture `web/e2e/fixtures/applied-screen.json`, an `AppliedScreen` for a
  128 by 64 panel with three clock placements that overlap, have unequal and
  equal `z`, and differ in config (12-hour time, no seconds, no date, a
  named zone, a `dmy` date) and in size (the manifest's `min`, `default` and
  `max`). It builds the editor's `screenScene` and the engine with Vite as
  spec 115's conformance test does, turns the fixture's config into a
  conformance scene with a fixed `start_unix_ms`, `utc_offset_s` 3600 and
  ticks 0, 60 and 120, and writes the scene to a temporary directory. It runs
  `cargo run --release --locked -p panelator-test-host -- run <scene>
  --modules target/widgets --out <dir>`, and in Chromium `runConformance`
  on the same scene with the same module bytes and fonts. Then for each tick
  the SHA-256 of the browser's frame equals the one the test host wrote, and
  the test fails rather than pass when either side yields no frame. A
  second assertion requires that each placement of the fixture appears in
  the scene (none `missing`), so a version bump of the clock that the
  fixture does not follow fails the test instead of comparing an empty
  panel. The fixture's `config` passes the clock's manifest and spec 210's
  rules: a Vitest test checks it with AC-11's keyword checks, the
  placements' sizes against the manifest, and the panel bounds.

- AC-22. **Unit and story tests.** Vitest with Testing Library (jsdom),
  with `fetch` mocked and no engine (the panel view's preview is replaced by
  its unlit canvas, as in spec 115's stories), covers: AC-4 on a config with
  an available and a missing widget; AC-8's id, size and position rules and
  both disabled reasons; AC-9's clamps for each way of moving and resizing
  (pointer, keys, fields), including a non-resizable manifest; AC-10's
  renumbering; AC-11 on the clock's schema and on a schema with each field
  kind and an unsupported property; AC-12's refusals; AC-16's three
  statuses; AC-17 and AC-18 for each response the criteria name; AC-19;
  AC-6's choice of screen; and the boards page's states. Each screen state
  of section 7 has a story, and spec 112's story test renders them.

- AC-23. **Browser tests.** Playwright, against the built app with the API
  mocked by `page.route` and in the three viewports of spec 112: the boards
  page lists two boards and leads to an editor; in the editor a clock is
  added, dragged by a known number of LEDs (the outline's position and the
  inspector's `x` and `y` agree), resized by its handle within the
  manifest's bounds, given a config through the form, and applied, and the
  requests the test records are one PUT (or POST) followed by one apply,
  with the draft's config as body; within 5 seconds of opening the editor
  the canvas has lit pixels in the clock's area. The LED look, drawn by the
  panel view for a fixed frame with one red LED at (1, 1) at scale 8,
  gives: the canvas pixel at that LED's centre has red at least 200; the
  pixel at its cell's corner has less than half that red; the pixel on the
  boundary between that cell and the next to its right, on the LED's row,
  has red above 0 (the glow); a pixel two cells away is black. In raw
  pixels every pixel of that cell equals the LED's colour. Headless
  Chromium creates WebGL2 only on its software renderer, so
  `web/playwright.config.ts` launches it with the flags that enable it
  (`--use-angle=swiftshader` and `--enable-unsafe-swiftshader`), and the
  LED-look test fails, rather than passes on the raw fallback, when the
  panel view reports that WebGL2 could not be created.

- AC-24. **The app's checks stay green.** Biome, `tsc` strict, steiger
  (Feature-Sliced Design), knip, Vitest, the story test and Playwright, as
  `web/checks.test.ts` runs them, pass; the new code respects the layer
  rules (section 4).

## 4. Interfaces and files

No path this spec changes or adds matches `agents/sensitive-paths.txt`: none
is under `backend/`, `firmware/`, `tools/`, `agents/` or `.github/`, and no
`vitest.config.*`, root `package.json` or `pnpm-workspace.yaml` changes.

Changed:

- `web/package.json`: the dependency `zustand` (`catalog:`).
- `web/vite.config.ts`: the clock's module in the simulator's inputs
  (AC-3); the `/api/` proxy for `server` and `preview` (AC-1).
- `web/src/app/router.tsx`: routes `/boards` and `/boards/$board` (search
  parameter `screen`).
- `web/src/pages/home/ui/HomePage.tsx` and its story: AC-20.
- `web/src/app/app.test.tsx`, `web/src/app/stories.test.tsx`: AC-20.
- `web/playwright.config.ts`: Chromium's launch flags for WebGL2 (AC-23).
- `web/README.md`: AC-1, the editor's routes.
- `web/knip.json`, `web/steiger.config.ts` only if the new slices need an
  entry.
- `specs/115-simulator-engine/spec.md`: the marks on AC-15 and AC-16.

Added (Feature-Sliced Design; a slice's internal names may differ where the
implementation finds better ones, its layer may not):

- `web/src/shared/lib/http.ts`: `apiRequest`, `ApiFailure` (AC-2).
- `web/src/shared/ui/led-panel/`: the panel view with the two looks
  (AC-15), its WebGL2 shader and stories; it reuses `panel-view`'s scale
  rule.
- `web/src/entities/widget/`: the catalogue query, the module table
  (AC-3) and a manifest lookup by widget reference.
- `web/src/entities/board/`: the board, board list and applied-screen
  queries.
- `web/src/entities/screen/`: the screen queries and mutations, the draft
  store (Zustand) with its pure operations (add, move, resize, reorder,
  delete, set config: AC-8 to AC-10), the status of AC-16, and
  `screenScene` (AC-4).
- `web/src/features/config-form/`: the generated form, the keyword checks
  and the raw JSON editor (AC-11, AC-12).
- `web/src/features/save-apply/`: save and apply with their messages
  (AC-17, AC-18).
- `web/src/widgets/screen-editor/`: the panel view with outlines, handles,
  pointer and keys (AC-9), the layers list (AC-10), the inspector, the
  draft/applied switch (AC-14) and the live preview (AC-13).
- `web/src/pages/boards/` and `web/src/pages/editor/`: the two pages, their
  states and stories.
- `web/e2e/editor.spec.ts`, `web/e2e/parity.spec.ts`,
  `web/e2e/fixtures/applied-screen.json`: AC-21, AC-23.
- Unit tests beside the code they test (`*.test.ts`, `*.test.tsx`): AC-22.

Used as they are: the generated types of `web/src/shared/api/index.ts`
(`Board`, `BoardList`, `Screen`, `ScreenList`, `ScreenSummary`,
`ScreenWrite`, `ApplyRequest`, `ApplyResult`, `AppliedScreen`, `WidgetList`,
`WidgetManifest`, `ScreenConfig`, `Placement`, `ApiError`, `Problem`);
`@panelator/simulator` (`loadModule`, `parseFont`, `createScene`,
`liveEnvironment`, `runLive`, `readScene`, `runConformance`,
`frameSha256`); `panelator-test-host run`; `target/widgets/clock.wasm` as
`sdk/rust/build-widgets.sh` builds it.

## 5. Design notes *(agent's calls)*

- **The draft lives in the browser until saved, and a saved screen is still
  a draft.** Spec 217 already makes every write a draft until apply, so the
  editor needs no draft table of its own: the store holds the unsaved
  edits, save writes them, apply is the one step that reaches the board.
  The unsaved draft is not persisted (a reload asks first, AC-16); keeping
  it in `localStorage` would raise which of two tabs wins, which
  `web-live-editing` addresses with its second-session notice.
- **Modules ship with the web app.** The backend serves no module in v0
  (spec 217 section 2), and the board likewise runs the built-in modules of
  its image. The exact-version rule (AC-3) is the board's (spec 224 AC-8),
  so the preview and the board refuse the same placements.
- **One mapping, tested by parity.** Amended by [242-screen-scene-shared-vectors](../242-screen-scene-shared-vectors/spec.md) AC-5: parity checks only that the two engines agree on the scene `screenScene` builds; that the editor's mapping and the board's build the same scene is checked by the shared screen-to-scene vectors. The preview, the applied view and the
  parity test all go through `screenScene`, and the board's mapping (spec
  224 AC-8) has the same fields, so a frame difference between hosts cannot
  hide behind two mappings. The parity test drives the engine with fixed
  ticks rather than the live page, whose frames depend on wall time.
- **The form covers a declared subset and checks only what it renders.**
  JSON Schema 2020-12 validation in the browser would need a validator in
  the catalogue (a `pnpm-workspace.yaml` change, a sensitive path); the
  backend already validates each placement's config on every save and
  apply and returns problems by pointer, which the editor shows in place.
  The clock's schema is entirely inside the subset.
- **`z` is renumbered on reorder.** Distinct `z` from 0 makes the layer
  list and the draw order the same thing; a loaded screen keeps its `z`
  values until the user reorders.
- **The LED look needs room.** Below 3 CSS pixels per LED a disc and its
  gap cannot be told apart, so the view falls back to raw pixels rather
  than draw a muddy approximation; on a phone a 128-wide panel lands there.
- **The board list is the minimum to reach an editor.** Without accounts
  there is one local user, and `web-login-and-boards` replaces the page with
  the account's boards.

## 6. Verification

> Amended by [242-screen-scene-shared-vectors](../242-screen-scene-shared-vectors/spec.md) AC-5: the deliberate break the parity test names is one that reaches one engine only (the test host given a different `utc_offset_s`); a break of `screenScene`, such as dropping `z`, reaches both engines alike and is named by the vectors' web test instead.

- `pnpm test` passes at the repository root, with the web app's checks of
  `web/checks.test.ts` (Biome, `tsc`, steiger, knip, Vitest, the story test
  and the `e2e` run holding AC-21 and AC-23); its output is in the
  implementation's final message.
- The PR's description quotes, from the implementing run's own passing
  `pnpm test`, the parity test's lines for the three ticks, and records one
  deliberate break made locally and reverted (for example `screenScene`
  dropping `z`, or the test host given a different `utc_offset_s`), with
  the tick the parity test named.
- Once, by hand: Amended by [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md) AC-4: every path under `/relay/` answers 404 and an unclaimed board is not listed (AC-9 there), so the client dials `GET /relay`, answers the challenge with a P-256 key (AC-5 there), and the board is claimed by its code through `POST /api/v0/boards/claim` (AC-8 there) before it appears on `/boards`. The implementing run starts the backend of spec 217
  against a local Postgres with `--manifests widgets` and no TLS, and the
  dev server with `PANELATOR_API` pointing at it, and opens `/boards`,
  which shows `empty`. A throwaway WebSocket client (not committed) then
  dials `/relay/<name>` and sends the accepted hello fixture
  `schemas/product/fixtures/hello.cbor`; the board appears on `/boards`
  within 15 seconds. Through the editor a clock is added, saved and
  applied. The PR's description records the status codes of the save and
  the apply, `pushed` true, and that the client received a config push
  holding the clock's placement. The review compares source and stories
  with the design's renders at the three viewports (spec 098).
- The implementing machine needs the toolchain of `rust-toolchain.toml`
  with the `wasm32-unknown-unknown` target, and the Chromium that
  `pnpm install` downloads; the parity test builds `panelator-test-host`.

## 7. UI design

> Amended by [249-editor-preview-in-board-timezone](../249-editor-preview-in-board-timezone/spec.md) section 7: the editor also shows the line naming the board's timezone beside the `Draft`/`Applied` switch, drawn in that spec's own design (`editor-board-zone`, in `specs/249-editor-preview-in-board-timezone/design/`); this design is not edited.

> Amended by [241-web-login-and-boards](../241-web-login-and-boards/spec.md) section 7: the `boards` screen is drawn again, with the firmware version, last connected, each board's settings link, `Claim a board` and the states `list`, `claimed`, `loading`, `empty` and `failed`, in that spec's own design (`boards`, in `specs/241-web-login-and-boards/design/`), which governs that screen; this design is not edited.

> Amended by [382-web-widget-logs-and-errors](../382-web-widget-logs-and-errors/spec.md) section 7: the editor also has a placement's log panel, the summary and marks of a widget the board stopped, and `Apply` enabled at the status `Applied` while the board reports one, and each entry of the boards list says when the board has stopped a widget, drawn in that spec's own design (`editor-widget-log`, `editor-widget-errors`, `boards-widget-errors`); this design is not edited.

> Amended by [379-web-assets-and-pickers](../379-web-assets-and-pickers/spec.md) section 7: the inspector's form also has the image, font and colour fields and the panel the notes of an image that is loading or failed, drawn in that spec's own design (`image-picker`, `font-picker`, `color-picker`, `editor-image-preview`); this design is not edited.

> Amended by [378-simulator-fonts-animations-storage-and-logs](../378-simulator-fonts-animations-storage-and-logs/spec.md) section 7: the editor also shows a static line saying that the preview does not apply the board's per-call time budget, drawn in that spec's own design (`editor-preview-budget`); this design is not edited.

Screens: boards, editor

The design uses spec 112's frame and token set and spec 115's panel
surround, and adds tokens only where the editor needs them (the selection
outline and handle, the hatched `missing` fill, the status colours). The
engine does not run in the design's stories: the panel draws a golden frame
of the clock (`sdk/conformance/golden/clock-default/tick-0.png`) enlarged
without smoothing, in raw pixels and in a still of the LED look.

- `boards`: the frame; a heading; the list of AC-5, each board's name, its
  panel size, a connected or offline indicator (not by colour alone) and
  its applied time or `nothing applied`. States, each rendered: `loading`,
  `list` (two boards, one offline), `empty`, `failed`.
- `editor`: the frame; the board's name and connection state; the screen
  select when there are several; the status of AC-16 with the save and apply
  controls; the panel view with the draft/applied switch and the
  look toggle; the add control; the layers list; and the inspector (position
  and size fields, then the config form with its raw JSON tab). The design
  decides how these regions are arranged at the three viewports: on desktop
  the panel beside the layers and inspector, on mobile the panel on top and
  the rest below it (tablet the design's choice). Moving and resizing on a
  phone use the same pointer gestures and the inspector's fields. States,
  each rendered:
  - `loading`: the panel's place held at the board's size;
  - `empty`: a board with no screen, the new draft `Screen 1` and the add
    control's prompt;
  - `editing`: two overlapping clocks, one selected with its outline and
    handle, the form shown, status `Unsaved changes`;
  - `raw`: `editing` with the look toggle on raw pixels;
  - `json`: the raw editor tab with a parse error shown;
  - `problems`: after a save answered `invalid`, a problem at a placement
    and one in the list;
  - `stale`: the changed-elsewhere message with its action;
  - `applied`: status `Applied`, the switch on `Applied` (read-only panel,
    no outlines), the message that the board was sent the screen;
  - `offline-applied`: the message that the board will receive it when it
    connects;
  - `missing`: a placement drawn hatched with `no preview`;
  - `other-panel`: the notice of AC-7;
  - `not-found`: an unknown board or screen, with the link to `boards`;
  - `failed`: the backend unreachable, with the control that loads again.

Flow: Home's new link leads to `boards`; a board leads to `editor`; the
board's name in `editor` leads back to `boards`; save leads from `editing`
to the saved status or to `problems` or `stale`; apply to `applied`,
`offline-applied`, `problems` or `stale`. `flow.md` records these, the focus
order (the panel view is one focus stop; the keys of AC-9 act on it), what a
screen reader is told when the selection, the status or a placement's
position and size change (announced once a move or resize ends, not on
every step), the panel canvas's accessible name, the copy of every state,
and the component mapping onto the slices of section 4. The thresholds are
the design stage's own: tap targets at least 44 CSS pixels on mobile
(handles included), text at least 14 CSS pixels, WCAG AA contrast.

## 8. Open decisions

None.
