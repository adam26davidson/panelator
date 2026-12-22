# 375. Firmware: the three host fonts and the compositor's scroll and fade

Status: written 2026-12-22 for issue #907 from the v0 build design; specs
derived from it need no maintainer approval (delivery-system design section
11). It amends [128-firmware-wasm-runtime](../128-firmware-wasm-runtime/spec.md)
AC-4, AC-5, AC-6, AC-7, AC-8, AC-10, AC-12 and AC-14,
[224-firmware-screen-config](../224-firmware-screen-config/spec.md) AC-1 and
[347-abi-fonts-and-host-animations](../347-abi-fonts-and-host-animations/spec.md)
AC-10, which carry marks. The three are built (issues #431, #440 and #905
closed), so the marks are plain and this spec's build carries out the amended
text. The issue's text names truffle-shuffle; the third font is Unscii-8
(spec 347 AC-3, product spec 3.3).
Class: product. Domain: firmware (sensitive paths: the widget host and the
HIL harness, section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [product spec](../../docs/product-spec.md) 3.2 (host
animations, the per-call budget) and 3.3 (the three host fonts); design-tree
R3.Q1 (retained layers plus host animations) and R3.Q3 (fonts);
[ADR 0019](../../docs/decisions/0019-wasm-execution-mode.md) (the interpreter
and the budget);
[ADR 0035](../../docs/decisions/0035-host-animations-move-a-content-buffer.md);
[spec 347](../347-abi-fonts-and-host-animations/spec.md) (what the board
implements here); [spec 191](../191-runtime-spike-measurement/spec.md) (the
load test, the measurement runs and the budget).

## 1. Goal

The board becomes a host of widget ABI 0.2. Its image holds the glyphs of
Unifont and Unscii-8 beside Spleen, in flash and read in place. Its widget
host implements the layer's content, the scroll and the fade, and its
compositor applies the position and the level of each tick, so a scrolled or
fading layer costs no widget call. The three scenes of 0.2 give their golden
frames on the board in the HIL suite. A text call in each font and a scrolled
full-panel layer are measured on the board under the conditions of
`spike-load`, and the numbers are in a dev-log and in `sdk/widget-budget.md`.
The per-call budget stays 5500 µs.

Definitions. *The document* is `docs/widget-abi.md`; *content*, *position*,
*speed* and *level* are its terms. *The published budget* is 5500 µs
(`sdk/widget-budget.md`). *The default mode* is `interp` (ADR 0019).

## 2. Out of scope

- **The ABI, the SDK, the test host and the golden frames**: spec 347, which
  is built. This spec changes no scene, golden file, font file or widget
  crate, and nothing of the document but one sentence (AC-15).
- **The browser engine**: `simulator-fonts-animations-storage-and-logs`
  (issue #910).
- **Use by a built-in widget**: `builtin-text-widget`. The clock and the
  spike widgets are unchanged and still state 0.1.
- **Disabling a placement after repeated overruns, the key-value store and
  logs**: `firmware-widget-storage-logs-and-overruns`. AC-9 says only what an
  overrunning call leaves of the layer's 0.2 state.
- **OTA and its partition layout**: `firmware-ota`. AC-5 keeps what that
  child needs.
- **Any optical check.** hardware/status.yaml reports no panel attached. The
  runs read the console and the frame hashes; nobody sees a panel, and the
  dev-log says so.
- **Raising the budget, or a second budget** (AC-14).
- **Any design decision.** The domain is firmware, so the spec has no UI
  design section and gets no design stage. The board draws the three scenes
  of 0.2 exactly as the design of
  [spec 347](../347-abi-fonts-and-host-animations/spec.md) on `main`
  (`specs/347-abi-fonts-and-host-animations/design/`, screens `conf-fonts`,
  `conf-scroll` and `conf-fade`) and that spec's golden frames show them;
  AC-10 holds the board to those hashes. The two scenes of AC-12 are
  measurement loads made of test modules, run on a rig with no panel; no
  product widget, no page of the web app and no frame a user's board draws
  changes.

## 3. Acceptance criteria

**The version**

- AC-1. **The board is a host of 0.2.** Given a module that states 0.1 or
  0.2, then it is loaded; given a minor of 3 or more, or another major, then
  the placement is in error `version` as before. The host registers the
  nineteen functions of the document's import table, the three of 0.2 with
  the signatures `layer_content (ii)i`, `layer_scroll (ii)` and
  `layer_fade (ii)`. Given a module that states 0.1 and imports one of the
  three, then the load fails after the declarations and before `pn_init`: the
  placement is in error `import`, and before its placement line the board
  prints `panelator import scene=<name> i=<n> function=<name> states=0.1
  since=0.2` (the document's "an error that names the function, the version
  the module states and the version the function is since"). Given a module
  that states 0.1, then fonts 3 and 4 are unknown to it: `draw_text` draws
  nothing and returns -1, and `text_width` and `font_height` return -1. The
  static test of spec 128 AC-5 compares the rows whose `Since` is at most
  0.2 and requires nineteen. Comments and documents that call the board a
  host of 0.1 say 0.2.

**The fonts**

- AC-2. **Unifont is font 3**, generated at build time by
  `firmware/scripts/gen_fonts.py` from
  `sdk/conformance/fonts/unifont-18.0.02.bdf.gz`, read with the standard
  library's `gzip`; nothing generated is committed (spec 128 AC-6). The
  generator fails, naming the file, unless the file has 57,086 glyphs, every
  glyph has `BBX` 8 or 16 wide, 16 high, at offset 0, -2 with `DWIDTH` equal
  to its width, and the code points are exactly U+0000 to U+D7FF and U+F900
  to U+FFFD (49,777 glyphs are 16 wide and 7,309 are 8 wide; the bitmaps are
  1,709,808 bytes). So a glyph is found by arithmetic on the two ranges, in a
  number of steps that does not depend on the code point, with no search
  *(agent's call: the uniform cell needs no per-glyph metrics, and a lookup
  that costs the same for every code point keeps a line of Han no dearer than
  a line of Latin)*. Everything the image holds for font 3, the bitmaps and
  the index together, is at most 2,000,000 bytes; the generator's test checks
  the size it writes. The document's rules draw it: ascent 14, cell height
  16, advance 8 or 16, and 16 for a code point with no glyph. Given
  `Grüße, 東京 12:34`, then `text_width` is 136. Given U+1F600, then nothing
  is drawn and the advance is 16.
- AC-3. **Unscii-8 is font 4**, generated by the same script from
  `sdk/conformance/fonts/unscii-8.hex` in the document's format: 3,191
  glyphs (3,190 are 8 wide, one is 16 wide), cell height 8, the glyph's
  top-left at the pen and `y`, the advance its width, and 8 for a code point
  with no glyph or a byte that is not well-formed UTF-8. A search is allowed
  here: the code points are sparse. Given `panelator 60 Hz`, then
  `text_width` is 120 and `font_height` is 8. Given `Grüße, 東京 12:34`, then
  the two Han characters draw nothing and the width is 120. Fonts 1 and 2 and
  every frame drawn with them are unchanged.
- AC-4. **In flash, not in heap.** The tables of fonts 3 and 4 are `const`
  objects of static storage, linked into the image's read-only data and read
  where they lie. The firmware allocates nothing for a font and copies no
  table, at boot or in a draw. After linking, `firmware/scripts/build.sh`
  reads the address of font 3's bitmap table from the ELF with the
  toolchain's `nm` and fails, naming the symbol and the address, unless it
  lies in the flash-mapped data range of the ESP32-S3 (0x3C000000 to
  0x3DFFFFFF) *(agent's call: the address is the one fact that separates
  flash from RAM, and the build that the HIL workflow runs is where it is
  known)*. The dev-log gives the least `free_heap` and `free_psram` of the
  `hil` run on this spec's head beside those of the latest `hil` run of
  `main` before it.
- AC-5. **A 5 MB app partition.** In `firmware/partitions.csv` the `factory`
  partition's size is `5M`; `nvs`, `phy_init` and `storage` keep their
  offsets and sizes, so nothing a board holds moves. Font 3 adds about
  1.75 MB to an image that 3 MB no longer holds. `firmware-ota` can still lay
  `otadata` and two slots of 5 MB before `storage` (0x10000 + 0x10000 +
  2 × 0x500000 = 0xA20000, below 0xC00000); the file's comment says so. The
  static test of spec 224 AC-1 asserts `5M`. The dev-log gives the size of
  `panelator.bin` in both modes and the share of the partition left.

**The content, the scroll and the fade**

- AC-6. **The content.** `layer_content(width, height)` follows the
  document: it returns -1 and changes nothing unless each side is at least
  the layer's and at most 4096 and the product is at most the larger of 32768
  and the layer's pixels; otherwise the layer gets a content of that size,
  transparent, at position (0, 0) with speed (0, 0), and the level is not
  changed. The buffers come from the platform table's memory, as a layer's do
  (PSRAM by default). Given the platform cannot give them, then the call
  returns -1 and changes nothing *(agent's call: -1 is the document's
  "refused, nothing changed", and a module already has to handle it)*. Every
  draw call writes the content, clips to it and has a cost bounded by its
  size; `layer_width` and `layer_height` return the layer's. Given a 128 by
  16 layer, then 2048 by 16 is accepted and 2049 by 16, 127 by 16 and 4097 by
  16 are refused; given a 256 by 256 layer, then 256 by 256 is accepted and
  257 by 256 refused.
- AC-7. **The scroll and the fade.** `layer_scroll` and `layer_fade` keep,
  for each layer, the document's state (for each axis the speed, `P` and `T`;
  for the level `F`, the target, `ticks` and `T`) and give the document's
  position and level at every tick, with 64-bit intermediates and its clamps,
  including that a repeated call changes nothing and that one axis's change
  leaves the other's anchor. `T` is the true tick of the frame in which the
  call ran (0 in the `pn_init` of a scene's start). The arithmetic is
  portable code in `firmware/components/panelator_core/wasm/`, which knows
  nothing of WAMR. Host tests give the document's worked values: `vx = -30`
  moves 0, 0, 1 and 30 pixels at ticks 0, 1, 2 and 60; `(30, 7)` then
  `(-30, 7)` at tick 10 gives 1 right and 2 down at tick 18; `layer_fade(0,
  45)` gives 255, 250, 131, 6 and 0 at ticks 0, 1, 22, 44 and 45.
- AC-8. **Composition.** The compositor shows, for each layer, the window of
  its content at the frame's tick: layer pixel `(i, j)` is content pixel
  `((i - px) mod cw, (j - py) mod ch)`, and `o = (opacity * level + 127) /
  255` takes the place of `opacity`. The position and the level are those of
  the frame's true tick, also in a frame for which no update is due and after
  ticks the pacing skipped (spec 128 AC-7), so a late frame does not slow a
  scroll. Given a module of rate 0 that asks for a scroll and a fade in
  `pn_init`, when 600 ticks run, then `pn_update` was called once. A layer
  whose level is 255 and whose content is the layer's size at position (0, 0)
  is composed exactly as before, by the same code path or one that costs no
  more; the frames of the eight earlier scenes do not change.
- AC-9. **A call over its budget leaves the whole layer as it was.** Spec 128
  AC-8 discards what such a call drew. It also discards what the call did
  through the three functions of 0.2: the content's size, the speeds and
  their anchors, and the fade. The layer shows the content it showed, and
  keeps moving and fading as it was, while the instance is replaced. The
  fresh instance's `pn_init` then runs on that layer as it stands (content,
  position, speeds and level kept, as its pixels are kept), with the tick of
  its update as `T` *(agent's call, the decision spec 347 left here: the
  layer is what is retained and the instance is what is replaced, so one rule
  covers pixels and motion; a `pn_init` that sets its content and its scroll
  gets what it asks for either way, and one that asks for the speed already
  in force does not make the line jump)*. A call that returns in time has all
  its changes applied together at its tick. A placement whose instance an
  overrun replaced is not in error and keeps its layer composed by AC-8; a
  placement in error stays as spec 128 AC-7 has it, its layer no longer
  composed. A new scene (a pushed screen, spec 224) starts
  every layer in the document's first state.

**Conformance on the board**

- AC-10. **The eleven scenes.** `SCENES` of `firmware/scripts/gen_tables.py`
  and `expected.runtime.scenes` of `tools/hil/board.json` name the eleven
  scenes of the suite: the eight they hold, in their order, then
  `conf-fonts`, `conf-scroll` and `conf-fade`. The generator accepts a scene
  whose `abi` is `"0.1"` or `"0.2"` and refuses any other value, naming the
  field. The image embeds the modules `conf-text` and `conf-motion` in both
  modes (in `aot`, compiled as the others are). Given a boot with
  `PANELATOR_CONFORMANCE`, then the board prints a frame line for each of the
  62 captured ticks of the eleven scenes, each with the hash of
  `sdk/conformance/golden/<scene>/frames.json`, and
  `panelator conformance scenes=11 frames=62 errors=0 ms=<n>` within
  `board.json`'s `conformance` timeout, which stays 120 s; the dev-log gives
  `ms`. The host tests of spec 128 AC-14 item 1 run the eleven scenes through
  the widget host and compare all 62 hashes. The HIL test `golden-frames`
  passes in the `hil` check of the implementation's pull request: that check
  is the evidence that the scenes pass on the board.

**The measurement** (the issue: a text call in each font, a scrolled
full-panel layer, under `spike-load`'s conditions)

- AC-11. **The module `text-cost`.** A fixture,
  `firmware/test/host/fixtures/text-cost.wat`, assembled and embedded as
  `overrun` is: it states 0.2, declares the memory `1 4`, has rate 1, and in
  every `pn_update` fills its layer with `0x00000000` and draws its config's
  `text` in the font of id `font` at (0, 0) in `0xFFFFFFFF`. Its config is
  `{"font": <1 to 4>, "text": "<string without a character JSON escapes>"}`;
  it may read the two values at their fixed places in the canonical form. A
  host test runs it in each of the six configs of AC-12 and finds the layer
  equal to the one the text function draws directly. It is no product widget
  and is in no conformance scene.
- AC-12. **Two live scenes**, `firmware/scenes/host-still.json` and
  `firmware/scenes/host-scroll.json`, in the suite's format with `abi`
  `"0.2"`, `ticks` `[0]` and the panel, start time, offset and assets of
  `sdk/conformance/scenes/spike.json`. Each holds that scene's three
  placements unchanged, in order, then seven more, seeds 4 to 10, z 3 to 9:

  | z | Module | Layer | Opacity | Config |
  |---|---|---|---|---|
  | 3 | `text-cost` | 128 × 16 at (0, 0) | 255 | `{"font": 1, "text": ""}` |
  | 4 | `text-cost` | 128 × 16 at (0, 16) | 255 | `{"font": 1, "text": "panelator 60 Hz"}` |
  | 5 | `text-cost` | 128 × 16 at (0, 32) | 255 | `{"font": 2, "text": "panelator 60 Hz"}` |
  | 6 | `text-cost` | 128 × 16 at (0, 48) | 255 | `{"font": 3, "text": "panelator 60 Hz"}` |
  | 7 | `text-cost` | 128 × 16 at (0, 0) | 255 | `{"font": 4, "text": "panelator 60 Hz"}` |
  | 8 | `text-cost` | 128 × 16 at (0, 16) | 255 | `{"font": 3, "text": "Grüße, 東京 12:34"}` |
  | 9 | `conf-motion` | 128 × 64 at (0, 0) | 128 | `{"text": "Grüße, 東京 12:34", "content": [512, 64], "scroll": S}` |

  `S` is `[0, 0]` in `host-still` and `[-30, 7]` in `host-scroll`; the two
  files differ in nothing else. The last layer is the dearest kind: a full
  panel, blended at every pixel, with the largest content a full-panel layer
  may have (32,768 pixels). The empty text of z 3 is the cost of a call that
  draws no glyph. A static test asserts each of these facts against
  `spike.json`, as spec 191 AC-1's does.
- AC-13. **Two measurement runs.** On the implementation's branch, once
  AC-1 to AC-12 are in place and the `hil` check has passed on that commit,
  the implement stage dispatches two flashing runs of the `hil` workflow in
  the default mode with no budget input, one with scene `host-still` and one
  with `host-scroll` (checks `hil-interp-host-still` and
  `hil-interp-host-scroll`). Each must conclude with `spike-load` passed:
  60 Hz held for the 120 s window with the relay's traffic flowing, no
  overrun at the published budget, every placement drawing at its rate. A run
  that does not report within 30 minutes is dispatched once more; a run that
  fails for a reason that is not the rule is fixed and dispatched again;
  neither counts. From the two `spike-load` messages:
  - *a text call in each font*: for the placements of z 4 to 8, the most of
    `us_avg` and of `us_max`, and `us_avg` less that of z 3 (what the glyphs
    cost), which divided by the string's glyph cell pixels (600 in Spleen
    5x8, 1,920 in Spleen 8x16 and in Unifont, 960 in Unscii-8, 2,176 for the
    Unifont line with Han) is the measured cost of a cell pixel;
  - *a scrolled full-panel layer*: the most of `frame_us_avg`,
    `compose_us_max` and `frame_us_max` and the least of `free_heap` and
    `free_psram` in each run, and `host-scroll` less `host-still` for each,
    which is what moving the layer costs a frame.
- AC-14. **Faster, not a higher budget.** Given a run of AC-13 fails
  `spike-load`, or a `text-cost` placement's `us_max` is over 5500, or the
  `us_avg` of z 6 (Unifont) is more than 1.5 times that of z 5 (Spleen 8x16,
  the same string and cells), then the implementation makes the firmware
  faster within the limits of spec 191 AC-10 (the ABI, the golden frames, the
  scenes, the content rate and the panel's configuration kept; rendering on
  the render core) and repeats both runs; the dev-log gives each such change
  with the numbers before and after. The default of
  `PANELATOR_WIDGET_BUDGET_US` and `board.json`'s `budget_us` stay 5500 and
  `budget_slack_us` stays as it is. The numbers of record are those of two
  passing runs on the commit that also passes the `hil` check (the default
  scene `spike`, with `spike-load` passed there too).
- AC-15. **The record.** `dev-logs/<date>-firmware-fonts-and-host-animations.md`
  holds, for each run of AC-13 and for the `hil` run of the same commit, its
  URL, check name and conclusion, the runtime and conformance lines, the
  `spike-load` message and three status lines with their calls lines; the two
  tables of AC-13; what AC-4, AC-5 and AC-10 ask of it; every change under
  AC-14; and that the runs read the console and no panel was attached.
  `sdk/widget-budget.md` gains a section "Text and host animations": the
  table of a text call in each font (mean and longest call, and the cost of a
  cell pixel), that a Unifont line costs what a Spleen 8x16 line of its width
  costs or what it measured instead, what a scrolled full-panel layer adds to
  a frame, the memory of a content (two buffers of 4 bytes a pixel, 256 KiB
  for the largest content of a layer of at most 32,768 pixels), that a scrolled or
  fading layer costs no call, and a link to the dev-log; its opening
  paragraph names both dev-logs. Its budget, its other numbers and the spike's
  tables are unchanged. In the document, the paragraph "What text costs"
  gains one sentence that links `sdk/widget-budget.md` for the measured
  numbers; nothing else in the document changes.
- AC-16. **`firmware/README.md`.** "Widgets" says the board is a host of 0.2
  with nineteen imports; "The image carries Spleen" becomes the three fonts,
  each with its release, licence and licence file under
  `sdk/conformance/fonts/`; the partition paragraph says 5 MB and why;
  "Conformance at boot" names the eleven scenes; the lines section gains the
  import line of AC-1; "The budget" says what AC-9 says; and the measurement
  section names the two scenes and `text-cost`.

## 4. Interfaces and files

- `firmware/components/wasm/` (sensitive): the version and the import check
  (AC-1), the three imports and the nineteen registrations, the content's
  buffers and the state a call commits or discards (AC-6, AC-7, AC-9), the
  conformance run.
- `firmware/components/panelator_core/wasm/` (sensitive): fonts 3 and 4 in
  the text code, the content in the layer code, and the scroll and fade
  arithmetic (AC-2, AC-3, AC-6, AC-7).
- `firmware/main/wasm/` (sensitive): the device's glue, where the scene, the
  platform table or the runtime's lines need the change.
- `firmware/components/panelator_core/pc_compose.c`,
  `firmware/components/panelator_core/include/pc_compose.h`,
  `firmware/components/panelator_core/pc_lines.c` and
  `firmware/components/panelator_core/include/pc_lines.h`: the window, the
  level and the import line (AC-8, AC-1).
- `firmware/components/panelator_core/CMakeLists.txt`, `firmware/main/CMakeLists.txt`,
  `firmware/main/render.c` and `firmware/test/host/CMakeLists.txt`: the font
  generator's inputs, the embedded modules and the tick the compositor is
  given.
- `firmware/scripts/gen_fonts.py`, `firmware/scripts/test_gen_fonts.py`
  (new), `firmware/scripts/gen_tables.py`, `firmware/scripts/test_gen_tables.py`
  and `firmware/scripts/build.sh`: AC-2, AC-3, AC-4, AC-10.
- `firmware/partitions.csv`: AC-5.
- `firmware/scenes/host-still.json` and `firmware/scenes/host-scroll.json`
  (new): AC-12.
- `firmware/test/host/`: `firmware/test/host/fixtures/text-cost.wat` (new,
  AC-11) and the host tests of AC-1 to AC-11.
- `firmware/README.md`: AC-16.
- `tools/hil/board.json` (sensitive): the eleven scenes (AC-10).
- `tools/hil/test/` (sensitive). Existing assertions that change:
  `tools/hil/test/firmware-wasm.test.ts` (sixteen imports at `Since` 0.1
  become nineteen at 0.2, AC-1; `3M` and the test's title become 5 MB,
  AC-5), `tools/hil/test/runtime-suite.test.ts` (its `toEqual` on
  the config's expected runtime, read from `tools/hil/board.json`, lists the
  eleven scenes of AC-10 in place of the eight; its
  `expect(frameLines()).toHaveLength(40)` becomes 62, since `frameLines()`
  reads every frames.json of the listed scenes, AC-10) and `tools/hil/test/fakes.ts`
  (the fake conformance line says `scenes=11 frames=62`, AC-10). New: the static test of AC-12,
  `tools/hil/test/host-scenes.test.ts`.
- `tools/hil/src/` (sensitive): only if `spike-load`'s message or a line
  parser needs a change to carry AC-13's numbers; none is expected, since the
  message already gives them and the import line is read by no test.
- `sdk/widget-budget.md` and `docs/widget-abi.md`: AC-15.
- `dev-logs/`: AC-15's file.

The workflows under .github/ are not changed: the `hil` workflow's `scene`
input already takes any scene name. Nothing changes in sdk/conformance/,
sdk/rust/, widgets/, web/ or backend/.

The searches for the tests that pin the amended criteria (spec 128, 224 and
347 by number, the file names above, and the literals `3M`, `scenes=8`,
`toHaveLength(16)`, `toHaveLength(40)` and the scene list) found the three files named under
`tools/hil/test/`, the generator tests `firmware/scripts/test_gen_tables.py`
and `firmware/scripts/test_check_generator_targets.py` (it names the
generated font file, and changes only if that file's name does) and the host
tests of `firmware/test/host/`. The hits in web/, backend/, sdk/ and
widgets/ are the lists of the other two hosts and of the suite, which this
spec does not change.

## 5. Verification

- **Host tests** (`firmware/scripts/check-host.sh`, the `firmware-host` job
  of CI): AC-1's version bounds, the refusal of a 0.1 module that imports a
  0.2 function with its line, and fonts 3 and 4 unknown to a 0.1 module;
  AC-2's and AC-3's widths, missing glyphs and counts; AC-6's bounds, the
  reset and the refused allocation (a platform table that gives no memory);
  AC-7's worked values, both signs, the clamps, a wrap, a change of speed, a
  repeated call and a fade begun during another; AC-8's call count over 600
  ticks; AC-9 with a module that sets a content, a scroll and a fade and then
  overruns, and with one that returns in time; AC-10's 62 hashes; AC-11's
  six layers. The generator tests cover AC-2's refusals and size and AC-10's
  `abi` values.
- **`pnpm test`** (CI's required `test` check) runs
  `tools/hil/test/firmware-wasm.test.ts` (nineteen imports, AC-1; `5M`,
  AC-5), `tools/hil/test/runtime-suite.test.ts` (the eleven scenes and 62 frames, AC-10),
  the harness tests with the fake line of AC-10, and the static test
  of AC-12.
- **The build** (the `build` job of the `hil` workflow, both modes when
  dispatched): AC-4's address check and AC-5's fit; ESP-IDF's own size check
  fails an image larger than the partition.
- **On the board**: the `hil` check of the pull request's head concludes
  `success` with `golden-frames` and `spike-load` passed (AC-10, AC-14); it
  is among the conclusions the review is handed. The implement stage
  dispatches the two runs of AC-13 and one `aot` run of scene `spike` (check
  `hil-aot`, for AC-10 in that mode), and reports their URLs and conclusions
  in the dev-log and the pull request's description. The review reads that
  report as a claim. What it judges by reading: that the dev-log holds what
  AC-15 lists and that its tables follow from the messages it quotes; that
  `sdk/widget-budget.md` still says 5500 µs and that the Kconfig default and
  `board.json`'s `budget_us` are unchanged in the diff (AC-14); that the
  list of changed files holds no file under sdk/conformance/, sdk/rust/,
  widgets/, web/ or backend/; and that the only change to the document is
  AC-15's sentence.

## 6. Open decisions

None.
