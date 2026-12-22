# 347. Widget ABI 0.2: Unifont, Unscii-8 and the host's scroll and fade

Status: written 2026-12-20 for issue #905 from the v0 build design; specs
derived from it need no maintainer approval (delivery-system design section
11). It amends [107-widget-abi-and-rust-sdk](../107-widget-abi-and-rust-sdk/spec.md)
AC-1, AC-2, AC-6, AC-7, AC-11, AC-12, AC-13, AC-14 and AC-16,
[115-simulator-engine](../115-simulator-engine/spec.md) AC-13 and
[128-firmware-wasm-runtime](../128-firmware-wasm-runtime/spec.md) AC-5, which
carry marks. The three are built (issues #430, #435 and #431 closed), so the
marks are plain and this spec's build carries out the amended text. The
issue's title and text name truffle-shuffle; the maintainer's answer recorded
in AC-3 replaces it, and product spec 3.3 says so once this spec is built
(section 5).
Class: product. Domain: widget.
Parent: docs/designs/product-v0-build.md
Derives from: [product spec](../../docs/product-spec.md) 3.2 (host
animations), 3.3 (the three host fonts) and 3.4 (versioning); design-tree
R3.Q1 (retained layers plus host animations) and R3.Q3 (fonts);
[ADR 0017](../../docs/decisions/0017-widget-abi-v0-shape.md);
[ADR 0035](../../docs/decisions/0035-host-animations-move-a-content-buffer.md).

## 1. Goal

A widget can draw text in any of three host fonts, Spleen, Unifont and the
replacement for truffle-shuffle (AC-3), and can ask the host to scroll or fade its layer, after which the
compositor moves it in every frame and the widget is not called. The ABI
document fixes the exact pixels of both at every tick, the Rust SDK offers
them, the Rust test host implements them, and scenes with golden frames in
`sdk/conformance/` check them. The version becomes 0.2.

Boards and browsers implement 0.1 until their own children merge. Until then
everything on `main` keeps working: the existing widgets still state 0.1, and
neither of the other two hosts is handed a 0.2 scene (AC-10).

Definitions. *The document* is `docs/widget-abi.md`. *Tick*, *layer* and
*placement* are the document's. *The content* of a layer is the buffer that
draw calls write (AC-4).

## 2. Out of scope

- **The device**: `firmware-fonts-and-host-animations` (issue #907). It puts
  the glyphs in flash, sizes the app partition for them, implements AC-4 to
  AC-7 and the version, and adds the scenes to the board's list. It also
  decides what a replaced instance starts with after an overrun.
- **The browser**: `simulator-fonts-animations-storage-and-logs` (issue
  #910). It does the same for the browser engine, including the `abi` check
  of `readScene`.
- **Use by a built-in widget**: not before both hosts have merged (design
  section 6). The clock and the spike widgets draw as before; the one edit
  among them is the clock's match on `Font`, which AC-9 has to complete.
- **Text shaping.** One code point is one glyph in its own cell: no combining
  of marks, no ligatures, no right-to-left order. Unifont's glyphs beyond the
  Basic Multilingual Plane (emoji among them) are not included.
- **Easing, loops, key frames, transitions between screens** (product spec
  8.4) and uploaded fonts (product spec 3.3, "later").

## 3. Acceptance criteria

**The document**

- AC-1. Amended by [374-abi-widget-storage-and-logs](../374-abi-widget-storage-and-logs/spec.md) AC-1: the version is 0.3, the table has twenty-three functions and the list is "Not in 0.3". **Version 0.2.** Given the document, then it states version 0.2
  (`0x00000002`), and it says under the headings it has: the two fonts
  (AC-2, AC-3), the content (AC-4), the scroll (AC-5), the fade (AC-6), the
  composition (AC-7) and how a module of an older minor is served (AC-8). The
  import table gains a last column `Since`, `0.1` for the sixteen existing
  rows and `0.2` for three new ones:

  | Module | Function | Parameters | Result | Since |
  |---|---|---|---|---|
  | `panelator` | `layer_content` | `width: i32, height: i32` | `i32` | 0.2 |
  | `panelator` | `layer_scroll` | `vx: i32, vy: i32` | | 0.2 |
  | `panelator` | `layer_fade` | `level: i32, ticks: i32` | | 0.2 |

  "Not in 0.1" becomes "Not in 0.2" and no longer names host animations,
  Unifont or truffle-shuffle; uploaded fonts stay in the list. The three-way test of spec 107 AC-1 covers the
  nineteen functions and compares the `Since` column with the host's table.
  The union of the imports of the modules the suite's scenes use is the whole
  list.

**Fonts**

- AC-2. **Unifont is font 3.** Its glyphs are the BDF file of GNU Unifont
  release 18.0.02, committed as the release distributes it:
  `sdk/conformance/fonts/unifont-18.0.02.bdf.gz`, 1,259,280 bytes, SHA-256
  `3d73068bacf35522cd5f6d13bdc7491f933e320a7c04662162b61b05700085aa`. The
  release's `OFL-1.1.txt` is beside it as
  `sdk/conformance/fonts/LICENSE-unifont` (SHA-256
  `869692af094c57fb7258c57fe26820c759319603321d0ffeb278de3651763ded`); the
  font is dual-licensed and panelator uses it under the SIL Open Font License
  1.1. A test checks both hashes. The document's existing rules draw it
  unchanged: ascent 14, cell height 16, advance 8 or 16 by the glyph's
  `DWIDTH`, and an advance of 16 for a code point with no glyph. It has
  57,086 glyphs, U+0000 to U+D7FF and U+F900 to U+FFFD without a gap, so
  control and format characters draw Unifont's picture of them; the document
  says so, and that a widget removes them itself. Given the string
  `Grüße, 東京 12:34`, then `text_width` in font 3 is 136. Given U+1F600, then
  nothing is drawn and the advance is 16. *(agent's call: the file stays
  compressed because it is 9.4 MB of text otherwise, and the compressed form
  is itself the release's file.)*
- AC-3. **Unscii-8 is font 4.** The product spec's third font was
  truffle-shuffle. It is not used: its licence forbids redistributing it as a
  font, which a host font in a public ABI, SDK and firmware does. An openly
  licensed bitmap font of a similar role, a compact display font beside
  Unifont, replaces it, with its source and licence recorded next to it
  (maintainer answer, question #7885949179).
  The font is Unscii-8, version 2.1, by Viznut
  (<https://github.com/viznut/unscii>, commit
  `257b4dfeb50651510fe8b9cf4f151a148a4490e4`) *(agent's call)*. Two files of
  that commit are committed unmodified: `fontfiles/unscii-8.hex` as
  `sdk/conformance/fonts/unscii-8.hex` (73,409 bytes, SHA-256
  `03094f7fbab7085cf6a6b624cee61e47e71ce5d0c2f308c2f4436afdc17f776c`) and
  its `README.md`, which holds the licence statement, as
  `sdk/conformance/fonts/LICENSE-unscii` (SHA-256
  `687095d7e32c466192a81c9b52ddeeaf99036fa2bc9ae4f818f1cb8b96096b3c`). A test
  checks both hashes, and `sdk/conformance/README.md` names the source, the
  commit and the licence.

  *The licence.* The statement reads "You can consider it Public Domain (or
  CC-0) except for the files derived from or containing parts of Roman
  Czyborra's Unifont project (unifont.hex, hex2bdf.pl, unscii-16-full.*)
  which fall under GPL". The release's Makefile builds `unscii-8.hex` from
  the author's own sources alone. None of the excepted files is used, so the
  font is read in its hex form and is not converted with `hex2bdf.pl`.

  *The format*, which the document states: a line for each glyph,
  `<code point>:<bits>`, both in hex. Sixteen digits are a glyph 8 wide and
  thirty-two one 16 wide; either has eight rows, top to bottom, the most
  significant bit leftmost. The glyph's top-left is at the pen and `y`, the
  cell height is 8 and the advance is the glyph's width. A code point with no
  glyph, and a byte that is not well-formed, advances 8.

  The file has 3,191 glyphs: all of ASCII, Latin-1 and Latin Extended-A, box
  drawing and blocks, and part of Greek, Cyrillic, the arrows and the
  symbols; no kana and no Han. Given `panelator 60 Hz`, then `text_width` in
  font 4 is 120 and `font_height` is 8. Given `Grüße, 東京 12:34`, then the two
  Han characters draw nothing and the width is 120.

  *Why this one.* Its letters have strokes two pixels wide in an 8 by 8 cell,
  so it is bolder than Spleen 5x8 and half the height of Unifont, which is
  what the set lacked. Its 25,536 bytes of bitmap are small in flash.
  Weighed against it: Galmuri (OFL 1.1; its small sizes have thin strokes and
  its BDF files are 2 MB or more), Cozette and creep (MIT) and scientifica
  (OFL 1.1), which are terminal text fonts close to Spleen's role, and
  Unscii's `fantasy` variant, whose letters are harder to read.

**Host animations**

- AC-4. **The content.** A layer's content is at first as large as the layer,
  at position (0, 0) with speed (0, 0).
  `layer_content(width, height)` returns 0 and gives the layer a content of
  that size, every pixel `0x00000000`, at position (0, 0) with speed (0, 0),
  also when the size is the one it had. It returns -1 and changes nothing
  unless each side is at least the layer's and at most 4096 and the product
  is at most the larger of 32768 and the layer's own number of pixels. Every
  draw call writes the content, clips to it and has a cost bounded by its
  size. `layer_width` and `layer_height` still return the layer's. Given a
  128 by 16 layer, then 2048 by 16 is accepted, and 2049 by 16, 127 by 16 and
  4097 by 16 are refused. Given a 256 by 256 layer, then 256 by 256 is
  accepted and 257 by 256 is refused.
- AC-5. **The scroll.** `layer_scroll(vx, vy)` sets the speed in pixels a
  second (60 ticks), each clamped to -4096 to 4096. Positive is right and
  down. The two axes are independent: each has its own speed `v`, position
  `P` and tick `T`. At tick `t` the content's position on an axis, with side
  `c`, is

  ```
  n = (abs(v) * (t - T)) / 60
  p = (P + sign(v) * n) mod c        the result in 0 to c - 1
  ```

  where `T` is the tick of the call that last changed that axis's speed (0 in
  `pn_init`) and `P` the position at `T` under the speed before it. The layer's
  pixel
  `(i, j)` shows the content's pixel `((i - px) mod cw, (j - py) mod ch)`, so
  the content wraps at its edges. On an axis whose (clamped) speed is the one
  already in force, a call changes nothing: `T` and `P` stay, also when the
  other axis changes. Given `layer_scroll(30, 7)` in `pn_init` and
  `layer_scroll(-30, 7)` at tick 10, then at tick 18 the content has moved 1
  pixel right and 2 down. `(0, 0)` stops the content where it is. Drawing does
  not move it. The intermediates are 64-bit. Given `vx = -30` set in
  `pn_init`, then the content has moved 0 pixels at ticks 0 and 1, 1 at tick
  2 and 30 at tick 60, and a widget that repeats the call in every update
  gives the same frames.
- AC-6. **The fade.** A layer has a level, 255 at first.
  `layer_fade(level, ticks)` takes it from its value `F` at the call's tick
  `T` to `level`, clamped to 0 to 255. With `k = t - T` the level at tick `t`
  is `level` when `ticks <= 0` or `k >= ticks`, else
  `F + ((level - F) * k) / ticks`. A call with the same (clamped) `level` and
  the same `ticks` as the last one changes nothing. Given
  `layer_fade(0, 45)` in `pn_init`, then the level is 255, 250, 131, 6 and 0
  at ticks 0, 1, 22, 44 and 45. `layer_content` does not change the level.
- AC-7. **Composition.** The composition of a tick uses the position and the
  level of that tick. `o = (opacity * level + 127) / 255` takes the place of
  `opacity` in the document's formula; with level 255 it is `opacity`, so
  every existing golden frame is unchanged. The position and the level advance
  in every tick, also when no update is due. Given a module that returns 0
  from `pn_update_hz` and asks for a scroll and a fade in `pn_init`, when 600
  ticks run, then `pn_update` was called once and the frames follow AC-5 and
  AC-6.

**Versions side by side**

- AC-8. **A module is served the version it states.** Given a module that
  states 0.1 and imports a function whose `Since` is 0.2, when a host of 0.2
  loads it, then the load fails before `pn_init`, naming the function and
  both versions. Given a module that states 0.1, then fonts 3 and 4 are
  unknown to it: they draw nothing and return -1. A module that states 0.1
  otherwise runs as before.
- AC-9. Amended by [374-abi-widget-storage-and-logs](../374-abi-widget-storage-and-logs/spec.md) AC-11: `Abi` has a third value, `Abi::V0_3`. **The SDK.** The `Widget` trait gains `const ABI: Abi`, by default
  `Abi::V0_1`; `Abi::V0_2` is the other value, and `pn_abi_version` returns
  it. So a rebuilt clock still states 0.1. The crate offers
  `layer::set_content_size(w, h)` (a `Result`), `layer::scroll(vx, vy)`,
  `layer::fade(level: u8, ticks: u32)`, `Font::Unifont`,
  `Font::Unscii8` and `Font::from_id(i32) -> Option<Font>`. Each
  item's documentation says that it needs `Abi::V0_2`, and the README shows a
  line wider than its layer that scrolls with no further call.
  The clock's function `cell` (`widgets/clock/src/layout.rs`) matches every
  `Font` by name, so the two new variants would stop it compiling. Its arm
  `Font::Spleen8x16 => (8, 16)` becomes
  `Font::Spleen8x16 | Font::Unifont => (8, 16)`, and it gains the arm
  `Font::Unscii8 => (8, 8)`: each new font has the cell of its ASCII glyphs.
  A separate arm for Unifont would have the body of the one for font 2, which
  `clippy::match_same_arms` refuses under the lints of `sdk/rust/check.sh`.
  Nothing else of the clock changes: it still chooses only fonts 1 and 2,
  states 0.1, and keeps its manifest, its tests and its golden frames
  *(agent's call: patterns that name every font keep the match exhaustive, so
  a later font is again a compile error there, where a wildcard arm or
  `#[non_exhaustive]` would hide it)*.
- AC-10. Amended by [378-simulator-fonts-animations-storage-and-logs](../378-simulator-fonts-animations-storage-and-logs/spec.md) AC-1: the browser engine implements 0.3, its two lists name fourteen and ten scenes (AC-13, AC-14), and its import test requires twenty-three. Amended by [374-abi-widget-storage-and-logs](../374-abi-widget-storage-and-logs/spec.md) AC-10: a scene's `abi` may also be `"0.3"`. Amended by [375-firmware-fonts-and-host-animations](../375-firmware-fonts-and-host-animations/spec.md) AC-10: the board implements 0.2, its two lists name the eleven scenes, and its import test requires nineteen (AC-1). **The other two hosts are left alone.** A scene's `abi` is `"0.1"`
  or `"0.2"`, the lowest version a host needs to run it, and a host refuses a
  scene of a later version. In the suite it equals the highest version its
  modules state, which a test checks. The board and the browser engine name
  their scenes in fixed lists (firmware/scripts/gen_tables.py,
  tools/hil/board.json, web/simulator/src/conformance.test.ts and
  web/e2e/conformance.spec.ts), which this spec does not change, so neither
  runs a 0.2 scene. The two tests that compare a host's imports with the
  document's table compare the rows whose `Since` is at most the version that
  host implements, today 0.1, and still require sixteen.

**The suite**

- AC-11. **Two test modules.** `widgets/conf-text` and `widgets/conf-motion`
  are crates on the SDK that state 0.2, are built by
  `sdk/rust/build-widgets.sh` and are no product widgets (no manifest).
  `conf-text` has rate 0: it draws the config's `text` in the font of id
  `font` at (0, 0), then a one-pixel line of the font's height at the
  returned advance. `conf-motion` has rate 1: in `pn_init` it sets the
  content size, draws the config's `text` in Unifont and a one-pixel border
  around the content, and asks for the config's scroll and fade; in the update
  at tick 60 it asks for the config's second scroll and fade, where given.
- AC-12. Amended by [374-abi-widget-storage-and-logs](../374-abi-widget-storage-and-logs/spec.md) AC-14: the suite and the document's list have fourteen scenes. **Three scenes**, `abi` `"0.2"`, each with golden frames in both
  forms of spec 107 AC-12, on a 128 by 64 panel:

  | Scene | What it shows | Captured ticks |
  |---|---|---|
  | `conf-fonts` | one 128 by 16 row for each: Unifont with Latin, kana and Han; Unifont with a control character, a lone combining mark and an emoji; Unscii-8 with letters, digits, an arrow and box drawing; Spleen 8x16 with the first row's text. Each string is at most 120 pixels wide, so that the line at its advance shows | 0 |
  | `conf-scroll` | the Unifont line `Grüße, 東京 12:34`, wider than its layer, moving left at 30 a second; a content taller than its layer moving up at 7; a layer-sized content moving on both axes, reversed at tick 60 | 0, 1, 2, 3, 59, 60, 61, 90, 119, 600 |
  | `conf-fade` | over `spike-image`: a fade out in 45 ticks and back in 30 from tick 60; a fade in from level 0 at opacity 128; a fade of a scrolling layer | 0, 1, 22, 44, 45, 59, 60, 61, 75, 89, 90 |

  The eleven scenes are in the golden test's list. The frames of the eight
  existing scenes do not change. The document's list under "The conformance
  profile" names the three new scenes and the modules `conf-text` and
  `conf-motion` beside the existing ones, eleven scenes in all.
- AC-13. **The cost, counted.** `panelator-test-host cost <scene> --modules
  <dir>` runs a scene and prints, for each placement, the calls of
  `pn_update`, and the largest fuel, number of glyphs and number of glyph
  cell pixels (each glyph's width times height, summed) of one call of
  `pn_init` or `pn_update`. A test requires
  for `conf-scroll`'s Unifont line that no call after `pn_init` draws a glyph,
  and the cell counts of section 4's table for its strings.
- AC-14. **Unifont is parsed once.** The test host reads Unifont at most once
  in a process, and only when a module first uses font 3, so the other tests
  do not pay for 57,086 glyphs per instance.

## 4. What a line costs against 5500 µs

The counts are of the glyph data; the times are an estimate from the
profile in `dev-logs/2026-12-09-runtime-spike-measurement.md`. There the
spike clock's ten text draws (five of the time in font 2, five of the date in
font 1) cover 7,120 cell pixels in 1,101 to 1,188 µs, so about 0.17 µs a cell
pixel. The table takes 0.2.

| One draw of | Advance | Cell pixels | Estimate |
|---|---|---|---|
| `panelator 60 Hz` in Spleen 8x16 | 120 | 1,920 | 0.4 ms |
| the same in Unifont | 120 | 1,920 | 0.4 ms |
| the same in Unscii-8 | 120 | 960 | 0.2 ms |
| `Grüße, 東京 12:34` in Unifont | 136 | 2,176 | 0.4 ms |
| `東京駅 上り 3番線` in Unifont | 136 | 2,176 | 0.4 ms |
| the widest 16-pixel-high content (2048 pixels) full of Unifont | 2,048 | 32,768 | 6.6 ms |

- **A Unifont line costs what a Spleen 8x16 line of the same width costs**,
  under a tenth of the budget for a full-panel line. The board looks a glyph
  up by binary search, 16 steps instead of 10, in flash; the estimate does
  not count that.
- **Text beyond about 1,700 pixels does not fit one call.** The document
  tells a widget to draw a longer line over several updates.
- **A scrolled line costs no call.** The spike's scroll, which redraws
  itself, takes 584 to 689 µs in each of 60 calls a second. The host's scroll
  takes one draw when the text changes. What remains is the composition that
  every layer already pays: 208 µs a frame measured for an opaque 128 by 16
  layer, about 450 µs when blended (2,048 pixels at 220 ns).
- Issue #907 measures all of this on the board and corrects
  `sdk/widget-budget.md`; the budget is not raised (its brief).

## 5. Interfaces and files

- `docs/widget-abi.md`: AC-1 to AC-8, AC-10, AC-11 and AC-12 (the suite's
  scenes and modules) and section 4's advice.
- `sdk/conformance/fonts/`: AC-2 and AC-3.
- `sdk/conformance/scenes/` and `sdk/conformance/golden/`: the three scenes
  of AC-12. `sdk/conformance/README.md`: the fonts, the scenes, the `cost`
  command and the number of scenes the regeneration command writes.
- `sdk/rust/test-host/`: the version, the import table with `Since`, the
  fonts, the content, the animations, the composition, `cost`, and the tests.
  `sdk/rust/test-host/Cargo.toml` gains `flate2` (already in `Cargo.lock`
  through `png`). Existing assertions that change:
  `sdk/rust/test-host/tests/golden.rs` (sixteen imports, the scene and module
  lists, every module at version 1, the list of font files),
  `sdk/rust/test-host/tests/load.rs` (0.2 as the refused minor),
  `sdk/rust/test-host/tests/scene.rs` (a 0.2 scene refused).
- `sdk/rust/panelator-widget/`: AC-9. `sdk/rust/README.md`,
  `sdk/rust/build-widgets.sh` and `sdk/rust/check.sh`: the two modules.
- `widgets/clock/src/layout.rs`: the change to the match in `cell` (AC-9),
  and nothing else of that crate.
- `widgets/conf-text/` and `widgets/conf-motion/` (new), with `Cargo.toml`
  and `Cargo.lock` at the repository root.
- `backend/crates/wire/src/canonical.rs`: its test `conformance_scene_configs`
  reads every scene and gains the new placements' expected text (AC-12).
- `web/simulator/src/abi.test.ts`: the rows up to the engine's version
  (AC-10).
- `docs/product-spec.md` (sensitive path): the Fonts paragraph of section
  3.3 reads "Fonts: host-provided Spleen, Unifont and a compact display font
  whose licence allows redistribution and modification in this public
  repository, in place of truffle-shuffle, whose licence forbids
  redistributing it as a font (maintainer answer, question #7885949179). That
  font is Unscii-8 *(agent's call, spec 347 AC-3)*. Uploadable bitmap fonts
  as board assets later. Widgets may draw raw pixels for their own glyphs.",
  with "spec 347 AC-3" linking to this spec. The answer is what changes this
  maintainer decision (AC-3).
- `docs/design-tree.md` (sensitive path): the decision of entry R3.Q3 names
  Unscii-8 in place of truffle-shuffle, with the mark
  `(maintainer answer, question #7885949179)`. The entry is a recorded
  maintainer decision, and that answer is what changes it (AC-3).
- `tools/hil/test/firmware-wasm.test.ts` (sensitive path): the rows up to the
  board's version (AC-10).

Nothing else changes in firmware/, web/, tools/ or the existing crates of
widgets/. The searches for the clock's tests find none that the change to
`cell` affects: widgets/clock/tests/scenes.rs and the tests in layout.rs use fonts 1
and 2 only.

## 6. Verification

- Three commands run the tests named here, each behind CI's required `test`
  check: `sdk/rust/check.sh` the test host's and the SDK's (the golden tests,
  the unit tests, the tests of the files and the `cost` test),
  `backend/check.sh` the test `conformance_scene_configs`, and `pnpm test`
  `web/simulator/src/abi.test.ts` and `tools/hil/test/firmware-wasm.test.ts`
  (AC-10). `pnpm test` runs no Rust test.
- Golden tests: the three new scenes (AC-12), and the eight existing ones
  with unchanged files (AC-7).
- Unit tests of the test host, with small WAT modules: the bounds and the
  reset of AC-4; AC-5 at both signs, at the clamp, across a wrap, across a
  change of speed, with a repeated call, and with a change of one axis at a
  tick where the other has a remainder (AC-5's `(30, 7)` to `(-30, 7)`);
  AC-6's five values, the clamps,
  `ticks <= 0`, a fade begun during another and a repeated call; AC-7's call
  count over 600 ticks; both refusals of AC-8.
- Tests of the files: the hashes, the glyph counts and the widths of AC-2 and
  AC-3, the scenes' `abi` against their modules (AC-10), and the counts of
  AC-13.
- The review reads the list of changed files and finds no golden file of an
  existing scene in it and none of the four lists AC-10 names, and finds that
  the diff's only change under widgets/clock/ is in the match of `cell`, as
  AC-9 writes it: `Font::Unifont` joined to the pattern of the arm for
  `Font::Spleen8x16`, and the new arm for `Font::Unscii8`. The clock's own tests, unchanged, run in `sdk/rust/check.sh`.
- The review reads `sdk/conformance/fonts/LICENSE-unscii` and finds the
  statement AC-3 quotes, and product spec 3.3 and the entry R3.Q3 as section 5
  says.
- The implement stage opens the new PNGs and describes in the pull request
  what each shows.

## 7. UI design

Screens: conf-fonts, conf-scroll, conf-fade

Three test scenes as raw pixels, one square per LED, enlarged, on black. The
design stage fixes the strings not given here, the positions and the colours
in `design/flow.md` in the form of spec 107's, and the implementation takes
them from there. Artifacts are stories in `design/`, one for each state.

- `conf-fonts`, state `rows`: the four rows of AC-12.
- `conf-scroll`, states `start` (tick 0), `moving` (tick 90, the line partly
  out on the left) and `wrapped` (tick 600).
- `conf-fade`, states `half` (tick 22, the image showing through) and `gone`
  (tick 45).

Components: none of the web app's. Interaction: none, and no flow between
the screens. Glyph shapes in the stories may be approximate; cells,
positions and colours are binding.

## 8. Open decisions

None.
