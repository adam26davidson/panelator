# 378. Simulator: the browser engine implements ABI 0.3 (fonts, host animations, the store and the log)

Status: written 2026-12-23 for issue #910 from the v0 build design; specs
derived from it need no maintainer approval (delivery-system design section
11). It amends [115-simulator-engine](../115-simulator-engine/spec.md) AC-3,
AC-4, AC-5, AC-7, AC-8, AC-11, AC-12, AC-13 and AC-19,
[347-abi-fonts-and-host-animations](../347-abi-fonts-and-host-animations/spec.md)
AC-10 and
[374-abi-widget-storage-and-logs](../374-abi-widget-storage-and-logs/spec.md)
AC-10, and the UI design sections (section 7) of
[230-layout-editor](../230-layout-editor/spec.md) and
[249-editor-preview-in-board-timezone](../249-editor-preview-in-board-timezone/spec.md),
which carry marks. The five specs are built (issues #435, #905, #906, #441
and #1091 closed), so the marks are plain and this spec's build carries out
the amended text.
Class: product. Domain: web-ui.
Parent: docs/designs/product-v0-build.md
Derives from: [product spec](../../docs/product-spec.md) 7.1 (the simulator
runs the identical modules), 3.2 (host animations, the overrun policy), 3.3
(fonts, the store, the log) and 13 (milestone 4); design-tree R3.Q1 and
R3.Q3; [ADR 0017](../../docs/decisions/0017-widget-abi-v0-shape.md);
[ADR 0035](../../docs/decisions/0035-host-animations-move-a-content-buffer.md);
[ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md).

## 1. Goal

The browser engine (`web/simulator/`) is a host of widget ABI 0.3. A module
that states 0.2 or 0.3 draws in Unifont and Unscii-8, has its layer scrolled
and faded by the engine, keeps values in its placement's store and writes
lines to the log, and every frame and every line equals what the Rust test
host produces: the engine passes the six conformance scenes of 0.2 and 0.3
under Node and in Chromium against the same golden files. In the editor the
store of each placement of the draft is kept in the browser and never sent
to the board, and the engine hands a placement's lines to the page that
embeds it. The browser does not emulate overruns, and the editor says so.

Definitions. *The document* is `docs/widget-abi.md`; where this spec and the
document differ, the document is right. *Tick*, *layer*, *content*,
*placement*, *trap*, *the range rule*, *store* and *allowance* are the
document's. *The engine* is the package `@panelator/simulator`. *The suite*
is `sdk/conformance/`.

## 2. Out of scope

- **Showing the lines**, and collecting them in the editor:
  `web-widget-logs-and-errors`. Here the editor passes no log callback.
- **The device**: specs 375 and `firmware-widget-storage-logs-and-overruns`.
- **The document, the SDK, the test host, the scenes and the golden
  files**: specs 347 and 374 wrote them. This spec changes none of them; a
  difference the engine's tests find in them is a finding.
- **Emulating overruns** (AC-12), fuel, and running the engine in a worker.
- **A built-in widget that uses any of this**: `builtin-text-widget` and
  `builtin-image-widget`. The module table and the `/simulator` page are not
  changed; every module the app ships today states 0.1.
- **Keeping the draft's stores across a reload of the page.** The draft
  itself is not kept across one.

## 3. Acceptance criteria

**The version**

- AC-1. **The engine is 0.3.** The engine's import table holds the
  twenty-three rows of the document's table, each with its `Since`, and its
  minor is 3. `loadModule` loads a module that states 0.1, 0.2 or 0.3.
  Given a module that states 0.4, or major 1, then the load fails with rule
  `version`, naming both versions. Given a module that states 0.1 and
  imports `layer_content`, or one that states 0.2 and imports `kv_get`,
  then the load fails with rule `version` and a message that names the
  function, the version the module states and the version the function is
  since; the four declarations have been called and `pn_init` has not. The
  same holds for every function whose `Since` is later than the stated
  version. An import that is in no row still fails with rule `imports`.

**Fonts**

- AC-2. **The two new fonts are data the engine is given.** `parseFont`
  parses the Unifont BDF by the rules it has. `parseHexFont(text)` parses
  the Unscii-8 file as the document's "Font 4" says (sixteen hex digits a
  glyph 8 wide, thirty-two one 16 wide, eight rows, cell height 8, an
  advance of 8 for a missing glyph) and returns the same `Font` type; a
  line of another form fails with rule `font`, naming its line number.
  `fontText(bytes)` resolves to a font file's text: bytes that start with
  `0x1f 0x8b` are gunzipped with `DecompressionStream` first, any others
  are decoded as they are. It runs unchanged under Node and in a page. The
  engine still holds no font data.
- AC-3. **Who is served which font.** `SceneInit.fonts` is
  `{ 1, 2, 3?, 4? }`. Given a placement whose module states 0.2 or later
  and a scene without font 3 or without font 4, then `createScene` fails
  with rule `fonts`, naming the missing font id and the placement, before
  any placement is instantiated. For a placement whose module states 0.1,
  fonts 3 and 4 are unknown ids whether or not the scene has them:
  `draw_text` draws nothing and returns -1, `text_width` and `font_height`
  return -1. For a module that states 0.2 or later the three functions
  follow the document for fonts 1 to 4: `Grüße, 東京 12:34` is 136 wide in
  font 3 and `panelator 60 Hz` 120 wide in font 4, `font_height` is 16 and
  8, U+1F600 draws nothing and advances 16 in font 3, and a malformed byte
  advances 16 in font 3 and 8 in font 4.

**The content, the scroll and the fade**

- AC-4. **The content.** Every draw call writes and clips to the
  placement's content, at first the layer's size. `layer_content` follows
  the document: given a 128 by 16 layer, then 2048 by 16 returns 0 and
  2049 by 16, 127 by 16 and 4097 by 16 return -1 and change nothing; a 256
  by 256 layer accepts 256 by 256 and refuses 257 by 256. A call that
  returns 0 clears the content and resets its position and speed, and
  leaves the level. `layer_width` and `layer_height` return the layer's.
- AC-5. **The scroll.** `layer_scroll` follows the document's formula with
  64-bit intermediates (`BigInt`, or numbers proven below 2^53), each axis
  with its own speed, anchor position and anchor tick, the speed clamped to
  -4096 to 4096, a call with the speed in force changing nothing on that
  axis. Given `vx = -30` set in `pn_init`, then the content has moved 0
  pixels at ticks 0 and 1, 1 at tick 2 and 30 at tick 60. Given
  `layer_scroll(30, 7)` in `pn_init` and `layer_scroll(-30, 7)` at tick 10,
  then at tick 18 the content is 1 pixel right and 2 down.
- AC-6. **The fade and the composition.** `layer_fade` follows the
  document: given `layer_fade(0, 45)` in `pn_init`, then the levels at
  ticks 0, 1, 22, 44 and 45 are 255, 250, 131, 6 and 0; a call with the
  same clamped level and the same `ticks` as the last changes nothing. The
  composition of a tick shows the content's window at that tick's
  position, wrapped at the content's edges, with
  `o = (opacity * level + 127) / 255` in the place of `opacity`. Position
  and level are functions of the tick: given a module of rate 0 that asks
  for a scroll and a fade in `pn_init`, then its frames change with no
  further call, and `scene.step(tick)` to a later tick gives the frame that
  stepping every tick between gives. A module that calls none of the three
  functions composes as before.

**The store**

- AC-7. **The three functions.** `kv_get`, `kv_set` and `kv_delete` follow
  the document's "The key-value store": the range rule for every range
  first (a negative `cap` of `kv_get` is a trap), then the returns in the
  document's order with its caps (a key of 1 to 32 bytes from `0x21` to
  `0x7E`, a value of at most 1024 bytes, 64 entries, 4096 bytes). Given a
  value `panelator` and `cap` 4, then `kv_get` returns 9 and the buffer
  holds `pane`. Given a store of exactly 4096 bytes, then a set that
  replaces a value with one of the same length returns 0 and one a byte
  longer returns -4 and changes nothing. A value of 0 bytes is an entry.
- AC-8. **Whose store it is.** The engine exports `createStore(entries?)`,
  which returns a `Store`: `entries()` gives a copy of its keys and values,
  and entries that break a cap fail with rule `store`. `PlacementSpec.store`
  is optional: the placement uses the `Store` it is given, changing it in
  place, or an empty one of its own. Given two placements of one module
  with a store each, when the first sets a key, then the second's `kv_get`
  of it returns -1. Given one `Store` for two placements of a scene, then
  `createScene` fails with rule `store`, naming both placements. Given a
  `Store` a first scene's placement wrote, when a second scene is created
  with it, then the placement's `kv_get` in `pn_init` returns what was
  written: for this host a restart is a new scene, and keeping the `Store`
  is the embedding page's (AC-18). A scene whose placements are given no
  store, and whose modules never call the three functions, behaves as
  before.

**The log**

- AC-9. **`log` and the page.** `log` follows the document's "The log":
  the range rule, then -2 for a level outside 0 to 3, -3 for a text over
  256 bytes or not well-formed UTF-8 (the engine's own decoder, as for
  text), -1 for an allowance of 0, else 0. `SceneInit.onLog` is optional.
  For each line taken the engine hands it one
  `{ tick, placement, level, text }`: the tick (0 for `pn_init`), the
  placement's index, the level's name (`debug`, `info`, `warn`, `error`)
  and the text with each byte from `0x00` to `0x1F` and each `0x7F` as a
  space. The lines of a call are handed over in order after that call of
  `pn_init` or `pn_update` has returned or trapped, never inside it; what
  the callback throws reaches the caller of `createScene` or `step`.
  Without a callback the returns and the allowance are the same.
- AC-10. **The rate.** Each placement's allowance is 16 at first; a line
  taken takes 1; at every tick `t > 0` that is a multiple of 60, before
  the tick's updates, an allowance below 16 gains 1. Given a module of rate
  60 that calls `log` four times in every update, then the lines taken and
  the calls that returned -1 after ticks 0, 3, 4, 59, 60, 61 and 600 are
  those of the document's table (4 and 0, 16 and 0, 16 and 4, 16 and 224,
  17 and 227, 17 and 231, 26 and 2378). One placement's lines take nothing
  from another's allowance. `scene.step(tick)` past several multiples of
  60 gains one for each, up to 16.

**The profile**

- AC-11. **Scenes of 0.2 and 0.3.** `readScene` accepts `abi` `"0.1"`,
  `"0.2"` and `"0.3"` and refuses any other value with rule `scene field`,
  naming `abi`. In a scene whose `abi` is `"0.3"` every placement has the
  field `store`, an object of strings; a missing one is refused naming it.
  In a scene of an earlier `abi` the field is unknown and refused, naming
  it. A `store` with a member that is not a string, or that breaks a cap of
  AC-7, is refused naming the placement. `ConformanceFiles.fonts` is
  `{ 1, 2, 3?, 4? }`, the text of each file. `runConformance(scene, files,
  options?)` gives each placement of a 0.3 scene a `Store` holding its
  `store`, passes `options.onLog` to the scene and returns the frames as
  before, so its present callers are not changed.

**Overruns**

- AC-12. **The browser does not emulate overruns** *(agent's call, section
  5)*. The engine neither counts nor times a call: a call that would be
  over the board's budget completes, and a call that never returns blocks
  its thread, as today. The engine exports the constant
  `OVERRUNS = "not-emulated"`, its README says so under the known limits,
  and the editor shows AC-19's line because of it. The document is not
  changed.

**The tests**

- AC-13. Amended by [384-builtin-image-widget](../384-builtin-image-widget/spec.md) AC-10: the test also runs the two scenes of the image widget. **Golden frames and logs under Node.** The golden test of
  `web/simulator/src/conformance.test.ts` runs the fourteen scenes of the
  suite: the eight it has, `conf-fonts`, `conf-scroll`, `conf-fade`,
  `conf-store-full`, `conf-store-oversize` and `conf-log-flood`, with the
  frame checks it has. For each of the three scenes of 0.3 it also requires
  the lines handed to `onLog`, in order, to equal `lines` of
  `golden/<scene>/log.json`; given a difference, then the test fails naming
  the scene and the index of the first differing line. Its output states
  the SHA-256 of the eight modules (`conf-text`, `conf-motion`,
  `conf-store` and `conf-log` besides today's four).
- AC-14. **Golden frames and logs in Chromium.** The test of
  `web/e2e/conformance.spec.ts` runs ten scenes in the page: the four spike
  scenes it has and the six scenes of 0.2 and 0.3, with the checks it has.
  The page is given the Unifont file's gzip bytes and reads them with
  `fontText`. For the three scenes of 0.3 the lines, collected in the page,
  equal `log.json`'s.
- AC-15. **Unit tests of the host**, beside the code, with modules
  assembled as bytes by the test helper. They cover: the import table test
  comparing every row of the document's table, with its `Since`, and
  requiring twenty-three; each case of AC-1; `parseHexFont` against rows
  of the file, a 16-wide glyph and a malformed line; `fontText` on gzip
  and plain bytes; each case and example of AC-3 to AC-10, including a
  range outside the memory for each of the four new functions that take a
  pointer, the order of the checks of `kv_set` and `log`, and every return
  value of the four store and log functions; and each refusal of AC-11.

**The web app**

- AC-16. **The files.** The app serves, in dev and in the build, byte for
  byte as on disk: `/sim/fonts/unifont-18.0.02.bdf.gz`,
  `/sim/fonts/unscii-8.hex`, `/sim/fonts/LICENSE-unifont` and
  `/sim/fonts/LICENSE-unscii`, from `sdk/conformance/fonts/`. A browser
  test fetches the four and requires each body's SHA-256 to equal the
  file's.
- AC-17. **Fonts by need.** `loadFonts` of the app takes the loaded modules
  of a scene. Given modules that all state 0.1, then it fetches the two
  Spleen files only, as today. Given one that states 0.2 or later, then it
  also fetches the Unifont and Unscii-8 files, once per page load, reads
  them with `fontText`, `parseFont` and `parseHexFont`, and the scene is
  created with the four. A failed fetch rejects naming the file, is shown
  as a preview failure is today, and is tried again on the next build. A
  unit test with a stubbed `fetch` covers the three cases.
- AC-18. **The draft's stores.** The editor keeps one `Store` per placement
  of the draft, by the placement's `id`, for as long as that draft is open,
  and creates every scene of the draft with them: a rebuild after a change
  of a placement's config, size, position or order gives the placement the
  same `Store`. When a placement is removed, or the `id` names another
  widget (namespace, name or version), its `Store` is dropped, and a
  placement of that `id` later starts empty. Opening another draft, and
  clearing the draft, drop them all. The `Applied` view does not use the
  draft's stores: each of its placements gets an empty store with every
  scene built. No `Store` is persisted, and none is part of any request:
  the module that keeps them is imported only by the preview hook, which a
  test reading the app's sources checks, and the screen config type has no
  store member. Unit tests cover each rule on the keeping module.
- AC-19. **The editor says that overruns are not emulated.** Wherever the
  editor shows the panel's preview (`Draft` and `Applied`, with and without
  placements), it shows one line of static text, marked `data-budget-line`,
  that says the preview does not apply the board's per-call time budget and
  that a widget too slow for the board still runs here. It is no live
  region and no control, is read after spec 249's timezone line, and is
  drawn as section 7's design gives it at the three viewports. The line is
  rendered when the engine's `OVERRUNS` is `"not-emulated"`. A unit test
  and a browser test of the editor require it with the copy of the
  design's `flow.md`.
- AC-20. **The READMEs.** `web/simulator/README.md` describes a host of ABI
  0.3: the twenty-three imports, the four fonts and who is served which,
  `parseHexFont`, `fontText`, `createStore`, `onLog`, the fourteen scenes,
  and, under the known limits, that overruns are not emulated.
  `web/simulator/package.json`'s description names 0.3. In
  `sdk/conformance/README.md` the sentence on the hosts' own scene lists
  says that the browser engine runs all fourteen scenes; nothing else there
  changes.

## 4. Interfaces and files

- `web/simulator/src/`: the engine. `web/simulator/src/abi.ts` (the table
  with `Since`, the minor), `web/simulator/src/module.ts` (AC-1),
  `web/simulator/src/font.ts` (AC-2), `web/simulator/src/draw.ts` and
  `web/simulator/src/scene.ts` (AC-3 to AC-10),
  `web/simulator/src/conformance.ts` (AC-11), `web/simulator/src/index.ts`
  (the new exports `parseHexFont`, `fontText`, `createStore`, `Store`,
  `LogLine`, `OVERRUNS`), and new files for the store, the log and the
  motion as the plan divides them.
- Tests and helpers that change, each in full:
  `web/simulator/src/abi.test.ts` (sixteen rows becomes twenty-three, the
  `Since` filter goes: AC-15), `web/simulator/src/module.test.ts` (a module
  stating 0.2 was refused and now loads: AC-1),
  `web/simulator/src/conformance.test.ts` (AC-13),
  `web/simulator/src/scene.test.ts` and
  `web/simulator/src/imports.test.ts` (their counts of sixteen imports, and
  the new cases of AC-11 and AC-15), `web/simulator/src/testwasm.ts`,
  `web/simulator/src/files.ts` and `web/simulator/src/scenehelp.ts` (the
  helpers: the new imports and fonts 3 and 4), and new test files under
  `web/simulator/src/`.
- `web/simulator/README.md`, `web/simulator/package.json` (its description
  only: AC-20), `sdk/conformance/README.md` (one sentence: AC-20).
- `web/e2e/conformance.spec.ts` (AC-14, AC-16).
- `web/vite.config.ts`: the four files of AC-16 in the simulator's inputs.
- `web/src/entities/widget/model/engine.ts` and a test beside it (AC-17).
- `web/src/widgets/screen-editor/model/`:
  `web/src/widgets/screen-editor/model/usePreview.ts` passes the fonts and
  the stores; a new module there keeps the stores, with its tests (AC-18).
- `web/src/widgets/screen-editor/ui/ScreenEditor.tsx` and
  `web/src/widgets/screen-editor/ui/ScreenEditor.test.tsx` (AC-19);
  `web/src/pages/editor/ui/` where the editor's stories need the line;
  `web/e2e/editor.spec.ts` (AC-19).
- `specs/378-simulator-fonts-animations-storage-and-logs/design/`: the
  design stage's artifacts (section 7).

Not changed: docs/widget-abi.md, sdk/rust/, widgets/, the scenes and golden
files of the suite, firmware/, backend/, tools/, the app's module table,
the simulator page and its hook, `screenScene` and its shared vectors
(the ids of a scene's placements are the config's placements that are not
in `missing`, in order), web/e2e/parity.spec.ts and the landed designs of
specs 230 and 249. Of the sensitive paths the implementation changes none
but the package description named above, should the list's root
package.json pattern be read to cover it.

The searches for tests that pin what changes (the numbers of specs 115,
347 and 374 in test files, the literals `"0.1"`, `16`, the font file names
and `runConformance`, and the importers of the changed sources) found the
files listed above. tools/hil/test/firmware-wasm.test.ts holds the board's
copy of the import test and is the board's (spec 375); it is not changed.

## 5. Design notes *(agent's calls)*

**Overruns are not emulated.** The design leaves the choice to this spec.
The board's rule is a time, 5500 µs of the ESP32-S3's interpreter
(`sdk/widget-budget.md`). A browser's WebAssembly engine has no fuel and no
instruction count, so a count the engine could evaluate deterministically
is either a rewrite of the module's code to count its own instructions,
which ends "the identical modules" of product spec 7.1 and needs a mapping
from instructions to board time that nothing has measured, or a count of
the host's own work per call (pixels, glyph cells), which misses a module
that only computes and would tell an author that such a module is fine. A
wall-clock limit is not deterministic and says nothing about the board. A
plain statement is honest and costs one line; the board's own report of a
disabled widget is `web-widget-logs-and-errors`.

**Fonts 3 and 4 are required up front, by the stated version.** An import
cannot wait for a fetch, so a font has to be there before `pn_init`. A
module that states 0.1 cannot see the two fonts (the document's "Version"),
so the stated version tells exactly which scenes may need them, and the
1.3 MB Unifont file is fetched only then. The gzip is read by its first
two bytes because a static host may or may not have undone it already.

**Lines are handed over after the call.** A callback that throws inside an
import would unwind through the module's frames and read as its trap.

**The store is an object the page keeps.** The document makes a restart
keep the store and leaves the placement's name to the host. In the browser
every edit builds a new scene, so the page holds the `Store` and the engine
changes it in place; nothing is copied back. The `Applied` view starts
empty because the browser cannot know the board's store, and must not
write the draft's.

**`runConformance` keeps its result.** The lines come through the same
`onLog` a page uses, so the parity test and the other callers stay as they
are.

## 6. Verification

Tests that `pnpm test` runs (CI's required `test` check carries them):

- the engine's Node tests (AC-13, AC-15), through the `simulator test`
  check of web/checks.test.ts;
- the app's unit tests (AC-17, AC-18, AC-19) and its browser tests (AC-14,
  AC-16, AC-19), through the `test` and `e2e` checks there;
- the app's `typecheck`, `lint`, `fsd`, `knip` and `build` checks.

The review, by reading the pull request's head, its list of changed files
and its diff:

- the list of changed files holds no path under docs/, sdk/rust/, widgets/,
  sdk/conformance/scenes/, sdk/conformance/golden/, firmware/, backend/ or
  tools/, and no PNG under specs/230-layout-editor/design/ or
  specs/249-editor-preview-in-board-timezone/design/;
- the scene list of `web/simulator/src/conformance.test.ts` names fourteen
  scenes and that of `web/e2e/conformance.spec.ts` ten, each the names of
  AC-13 and AC-14;
- no test compares a golden frame or log through a copy of it, and the
  engine writes no golden file;
- the editor's line matches the design's renders and `flow.md` (AC-19).

The implement stage runs `pnpm test:affected` once and reports its output.
No criterion rests on that report alone.

## 7. UI design

> Amended by [382-web-widget-logs-and-errors](../382-web-widget-logs-and-errors/spec.md) section 7: the editor also has a placement's log panel, the summary and marks of a widget the board stopped, and `Apply` enabled at the status `Applied` while the board reports one, drawn in that spec's own design (`editor-widget-log`, `editor-widget-errors`); this design is not edited.

Screens: editor-preview-budget

This design revises the editor as
`specs/249-editor-preview-in-board-timezone/design/` (`editor-board-zone`)
draws it, which is itself the `editor` screen of
`specs/230-layout-editor/design/` with the timezone line. Neither landed
directory is edited. This design governs AC-19's line and where it sits;
the earlier designs govern everything else.

Flow:

```text
open the editor of a board
  -> the panel's preview is shown (Draft or Applied, any placements)
     -> the budget line is shown, static, after the timezone line
  -> switch Draft/Applied, edit, apply: the line does not change
```

Artifacts, produced by the design stage in this spec's own `design/`:

- a catalogue story for `editor-preview-budget`, reusing the kit and
  tokens of the two landed designs by import, with the states `default`
  (spec 249's `default` plus the line), `applied` (the switch on `Applied`,
  the same line) and `zone-unread` (spec 249's longest timezone line
  together with the budget line), each rendered at mobile, tablet and
  desktop;
- `design/flow.md` with the line's final copy, which states both facts of
  AC-19 in one or two sentences, its place in the reading order, how it
  wraps at each viewport beside the switch and the timezone line, and the
  component mapping.

Component mapping: the line is a paragraph of the screen editor
(`web/src/widgets/screen-editor/ui/ScreenEditor.tsx`), in the muted text
style of the timezone line unless the design finds it must differ; it adds
no token unless the line needs one. The engine does not run in the stories.

Interaction notes: static text, no live region, no control, no dismissal;
text of at least 14 CSS pixels at WCAG AA contrast; it never covers the
panel or pushes the `Draft`/`Applied` switch off its row on desktop.

## 8. Open decisions

None.
