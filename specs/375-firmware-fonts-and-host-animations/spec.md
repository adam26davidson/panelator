# 375. Firmware: the three host fonts and the compositor's scroll and fade

Status: written 2026-12-22 for issue #907 from the v0 build design; specs
derived from it need no maintainer approval (delivery-system design section
11). It amends [128-firmware-wasm-runtime](../128-firmware-wasm-runtime/spec.md)
AC-4, AC-5, AC-6, AC-7, AC-8, AC-10, AC-12 and AC-14,
[224-firmware-screen-config](../224-firmware-screen-config/spec.md) AC-1 and
[347-abi-fonts-and-host-animations](../347-abi-fonts-and-host-animations/spec.md)
AC-10, which carry marks. It also amends
[182-firmware-relay-client](../182-firmware-relay-client/spec.md) section 5's
paragraph **The relay margin is 1.5 fps, measured**: instructions still run
from PSRAM, but read-only data now stays in flash (AC-4); the earlier
measurements remain historical, and the rendering rule and its margin stay
unchanged. All four specs are built (issues #431, #440, #905 and #433
closed), so the marks are plain and this spec's build carries out the amended
text. Revised 2026-12-22 in answer to the plan stage: AC-4's effective
constant placement and same-container post-link check, their test fixtures,
and the new configuration's measurement gates. Revised 2026-12-23 after
implementation review: preserve the measurement gates, define the measured
commit and the evidence-only follow-up, require terminal run results before
handoff, make the scene epoch explicit, and account for spec 384's landed
scenes and the fake-console timing assertions. The issue's text names
truffle-shuffle; the third font is Unscii-8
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
*The measurement commit*, C, is the code-complete implementation commit,
already integrated with the current `main`, on which the default-scene
`hil`, both measurement checks and `hil-aot` must all succeed. The runs
record C's full SHA, not a branch name that may later move.

Recording results necessarily makes a later commit. After C, only the
AC-15 record in dev-logs/, the AC-15 edits to sdk/widget-budget.md and the
single link sentence in docs/widget-abi.md may change without replacing C;
PR-description updates are metadata, not code. The implement stage records
C and the later evidence commit relationship, including the list of paths
changed after C, in the PR description. The review reads that report as a
claim and checks it against the supplied diff and run records: all firmware,
modules, scenes, build inputs, dependencies, configuration, workflow and
harness files must be unchanged after C. A rebase or merge that
changes any of those inputs, or any optimisation or test/harness fix,
requires a new C and a new complete run set. The commit-identity string
embedded in an otherwise unchanged image is not a new performance input.
The final PR head must still pass its required checks; an evidence-only
follow-up does not excuse a failing head check. In AC-4 and the board
measurement record, “head” means this identified code-complete firmware
revision, not the later commit that transcribes its results.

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
  in place from flash. Neither the firmware nor ESP-IDF copies a font table
  into RAM at boot or in a draw; there is no font allocation. In
  `firmware/sdkconfig.defaults`, `CONFIG_SPIRAM_RODATA=n` replaces `y`,
  while `CONFIG_SPIRAM_FETCH_INSTRUCTIONS=y`, 80 MHz PSRAM and the 64-byte
  data cache lines stay. This applies in both modes: the image's read-only
  data stays in flash, not only the new fonts; instruction fetching from
  PSRAM is kept. No separate font partition or flashing step is added.
  *(agent's call)* This is a reversible configuration change that meets the
  issue's "in flash, not in heap" without a new partition, image format or
  OTA obligation. Keeping `SPIRAM_RODATA` would copy about 1.75 MB of fonts
  into PSRAM and reserve those pages from its heap, even though no widget
  host allocation made the copy. A virtual address in 0x3C000000 to
  0x3DFFFFFF distinguishes neither case: the flash and PSRAM mappings use
  the same addresses. Spec 182 section 5's measurements describe its old
  configuration, not evidence that the new configuration is fast enough;
  AC-13 and AC-14 supply that evidence without changing its relay rule.

  Given a linked image in either mode, then `firmware/scripts/build.sh`
  runs `python3 scripts/check_font_storage.py` after `idf.py reconfigure
  build`, in the **same** container call, whose final arguments become
  `bash -euc 'idf.py reconfigure build; python3 scripts/check_font_storage.py'`.
  The outer script keeps `exec docker run`, the pinned image, calling user,
  mount, working directory and environment. There is no second Docker call
  and no host toolchain requirement. The helper uses the image's Python 3
  standard library and the IDF image's cross-toolchain `objdump`, selected
  by `CMAKE_OBJDUMP` in `firmware/build/CMakeCache.txt`, with arguments
  `-h -t build/panelator.elf`. It does not guess a toolchain prefix or use
  the host's objdump. It reads the generated `firmware/sdkconfig` in
  `interp`, or `firmware/build/sdkconfig.aot` in `aot`, selected by
  `PANELATOR_WASM_MODE`; paths used inside the container are relative to its
  firmware working directory. It requires `SPIRAM_RODATA` disabled and
  `SPIRAM_FETCH_INSTRUCTIONS` enabled in that built configuration, not just
  in defaults. The generator names the two bitmap symbols `k_bitmap_3` and
  `k_bitmap_4`. The helper requires each to be present, nonempty and wholly
  within the ELF's `.flash.rodata` section, whose flags must include
  `ALLOC`, `LOAD`, `READONLY` and `DATA`. Missing inputs, symbols or tools,
  malformed output, a failed tool or a failed assertion make the build fail
  with the file and setting or symbol/section that failed. A failed `idf.py`
  does not run the helper; a failed helper fails the container and build.
  *(agent's call)* The section plus the effective configuration establishes
  flash residence; the symbol's address alone cannot. Unit tests cover the
  helper (including a PSRAM-copy configuration with identical virtual
  addresses), and build-script tests cover the ordering and exit status.

  The dev-log gives the least `free_heap` and `free_psram` of the `hil` run
  on C beside those of the latest completed default-scene `hil` run of
  `main` preceding C's default-scene run, with both full commits, run URLs,
  times, conclusions and their effective constant-placement settings. A
  baseline that failed or omitted these measurements is identified as such,
  not silently replaced by an older successful run. A stale branch run,
  a measurement-scene run or the last-good image's restored console is not
  C's default-scene run. The same comparison and deltas appear in the budget
  document. It explains that the new font bytes occupy flash, not PSRAM
  pages reserved at boot;
  the measured memory delta also includes the other runtime changes, so it
  is not asserted to equal the font byte count.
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
  call ran (0 in the `pn_init` of a scene's start). Scene ticks have one
  epoch: given a new scene installed before boot-loop render tick B, its
  first step and composition are at scene tick 0, and a later render tick
  B + d steps and composes it at scene tick d, including skipped ticks.
  This applies to the boot live scene, a stored screen and a pushed screen;
  the boot-loop counter itself need not reset. Given a replacement at render
  tick 600 whose `pn_init` requests scroll (-30, 0) and fade (0, 45), then
  its first frame has position 0 and level 255, its frame at render tick 622
  has scene tick 22 and level 131, and at render tick 660 it has moved 30
  pixels left with level 0. Replacing an instance after an overrun does not
  start a new scene epoch (AC-9). The arithmetic is
  portable code in `firmware/components/panelator_core/wasm/`, which knows
  nothing of WAMR. Host tests give the document's worked values: `vx = -30`
  moves 0, 0, 1 and 30 pixels at ticks 0, 1, 2 and 60; `(30, 7)` then
  `(-30, 7)` at tick 10 gives 1 right and 2 down at tick 18; `layer_fade(0,
  45)` gives 255, 250, 131, 6 and 0 at ticks 0, 1, 22, 44 and 45. A
  device-glue host regression compiles the production runtime over its
  stubs, replaces a scene at a nonzero render tick, and checks the ticks
  passed to the host for both ordinary and skipped frames. The arithmetic
  tests establish the position and level at those same scene ticks.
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
  more; the frames of the ten earlier scenes do not change.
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

- AC-10. Amended by [536-hil-unit-tests-independent-of-boot-length](../536-hil-unit-tests-independent-of-boot-length/spec.md) AC-3, applying once 536 is built: frame lines then take no fake time, the settled-link test counts from the first sample and the sampling test reads the Wi-Fi-up line first, so this build moves neither the test's `D` nor the sampling window. Amended by [384-builtin-image-widget](../384-builtin-image-widget/spec.md) AC-10, applying once 384 is built: `SCENES` and `tools/hil/board.json` then hold ten scenes (the eight, then `image-default` and `image-minimum`), so the counts here (eleven, 62 ticks, `scenes=11 frames=62`) are those of the scenes found plus the three, and the `conformance` timeout is the one 384 leaves. **The scenes found plus three.** Spec 384 is now built: the applicable
  totals are thirteen scenes and 72 captured ticks, not the earlier eleven
  and 62. `SCENES` of `firmware/scripts/gen_tables.py` and
  `expected.runtime.scenes` of `tools/hil/board.json` retain the ten scenes
  now on `main`, in their order (the original eight, then `image-default`
  and `image-minimum`), and append `conf-fonts`, `conf-scroll` and
  `conf-fade`. No scene or module added by spec 384 or another landed child
  is dropped when integrating this work. The generator accepts a scene
  whose `abi` is `"0.1"` or `"0.2"` and refuses any other value, naming the
  field. The image embeds the modules `conf-text` and `conf-motion` in both
  modes (in `aot`, compiled as the others are). Given a boot with
  `PANELATOR_CONFORMANCE`, then the board prints a frame line for each of the
  72 captured ticks of the thirteen scenes, each with the hash of
  `sdk/conformance/golden/<scene>/frames.json`, and
  `panelator conformance scenes=13 frames=72 errors=0 ms=<n>` within
  `board.json`'s `conformance` timeout, which stays 120 s; the dev-log gives
  `ms`. The host tests of spec 128 AC-14 item 1 run the thirteen scenes through
  the widget host and compare all 72 hashes (thirteen scenes); their
  collector holds at least the 72 frame lines and the summary, rather than
  overflowing its old 64-line array. The HIL test `golden-frames` passes
  in the default `hil` check and the separately dispatched `hil-aot` run
  of C: together these are the board evidence for both modes. A failed
  `hil-aot` run is not supplied by a successful interpreter run.

  The longer fake boot must not weaken unrelated harness assertions.
  FakeSerial advances its clock by 50 ms per line. The settled-link test
  retains its bounds `D + 3000` and `D + 6000`; its scripted retransmission
  transition moves with the added frame lines, as spec 384 AC-10 already
  requires (from D = 20500 for 50 frames to 21600 for 72). Deriving that
  offset from the frame count is allowed. The link-summary sampling test
  explicitly consumes the scripted Wi-Fi-up line before starting its
  3500 ms sampling window, rather than relying on a real-time yield or
  assuming that the longer boot fits inside that window. It still requires
  four samples spaced by 1000 ms, the host kind and RSSI -51. These are
  fixture changes, not permission to change the link-settling rule, sample
  interval, RSSI behaviour or any production networking threshold.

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
- AC-13. Amended by [406-chain-waits-for-board-runs](../406-chain-waits-for-board-runs/spec.md) AC-11, applying once 406 is built: the stage returns C with a `board_runs` request, the scheduler dispatches and awaits the three additional runs, a later evidence-only fix run records them, and the set is repeated only when a measured input differs between C and the head. **Two measurement runs.** On the implementation's branch, once
  AC-1 to AC-12 are in place and the `hil` check has passed on that commit,
  the implement stage freezes C and dispatches two flashing runs of the
  `hil` workflow in the default mode with no budget input, one with scene
  `host-still` and one
  with `host-scroll` (checks `hil-interp-host-still` and
  `hil-interp-host-scroll`). Each must conclude with `spike-load` passed:
  60 Hz held for the 120 s window with the relay's traffic flowing, no
  overrun at the published budget, every placement drawing at its rate.
  Both runs and the same commit's default-scene `hil` run use AC-4's
  constants-in-flash setting. Their `spike-load` and relay-test passes,
  with the existing thresholds unchanged, establish that this configuration
  holds 60 Hz under the required traffic; the older PSRAM-constant
  measurements do not establish that. A run that does not report within
  30 minutes is dispatched once more; a run that
  fails for a reason that is not the rule is fixed and dispatched again;
  neither counts. A successful `spike-load` subtest in an otherwise failed
  measurement check is diagnostic evidence, not a passing run of record.

  The implement stage waits for each dispatched run to finish, including
  its build and board jobs and the named check's terminal conclusion, and
  retrieves its result and console before handing the work to review.
  Queued, in-progress, timed-out, failed or merely dispatched runs do not
  satisfy this criterion. The 30-minute repeat is made at most once for an
  unreported run; a queue is not evidence that the load passed, and repeated
  queue-only dispatches must not create an unbounded backlog. Track both
  run IDs and wait for an eligible terminal success. Serial dispatch and
  collection of the three additional runs is allowed; the workflow and
  its board lock own all flashing and serial access. If a repair changes
  code or harness inputs, choose a new C and repeat the complete set.
  All firmware work and integration finish before selecting C; only the
  evidence recording remains afterward. From the two passing `spike-load`
  messages:
  - *a text call in each font*: for the placements of z 4 to 8, the most of
    `us_avg` and of `us_max`. For each run, subtract that run's z 3
    `us_avg` from the placement's `us_avg` (what the glyphs cost), then
    take the larger of those two differences; do not subtract extrema
    belonging to different runs. That difference divided by the string's
    glyph cell pixels (600 in Spleen 5x8, 1,920 in Spleen 8x16 and in
    Unifont, 960 in Unscii-8, 2,176 for the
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
  scene `spike`, with `spike-load` passed there too). The default-scene
  `hil` run must also pass the existing relay tests and their rendering
  rule. If reading constants from flash fails any of these requirements,
  optimise and repeat the default-scene run and both measurement runs; a
  failure blocks completion. Restoring `SPIRAM_RODATA`, copying the fonts
  into RAM, adding a font partition, relaxing a relay or frame-rate
  threshold, or raising the budget is not an optimisation within this spec.
  *(agent's call)* These measured gates, not an assumption that flash is as
  fast as PSRAM, decide whether the implementation is ready. The dev-log
  explicitly evaluates each gate from the passing run set of C: both
  `spike-load` results; every measured text placement's longest call against
  5500 µs in each run; z 6's mean divided by z 5's mean against 1.5 in each
  run; and the default-scene rendering and relay results. An absent run is
  an undecided gate, not a pass. Older firmware's numbers, a passing
  default-scene run alone and an otherwise failed measurement check cannot
  replace this evidence. Incomplete evidence blocks completion rather than
  authorising a provisional budget table.
- AC-15. **The record.** `dev-logs/<date>-firmware-fonts-and-host-animations.md`
  holds, for each run of AC-13 and for the `hil` run of the same commit, its
  URL, check name and conclusion, the runtime and conformance lines, the
  `spike-load` message and three status lines with their calls lines; the two
  tables of AC-13; what AC-4, AC-5 and AC-10 ask of it; every change under
  AC-14; and that the runs read the console and no panel was attached.
  Its opening identifies this implementation PR, C and a four-row manifest
  (`hil`, `hil-interp-host-still`, `hil-interp-host-scroll`, `hil-aot`), with
  each run ID, full tested SHA, inputs, URL and terminal conclusion. The AOT
  row includes its runtime/conformance lines and the mode's image size;
  the other three rows have all the raw samples just listed. Image sizes,
  partition headroom and conformance timings belong to these builds, not
  an abandoned branch. The current record's two AC-13 tables and AC-4
  comparison must be filled, and the PR description gives all four URLs
  with conclusions. Earlier attempts, unfinished runs and failed-run
  numbers may remain in an explicitly historical section, never as the
  tables of record or as the published current costs. Writing “pending” or
  “not a completion claim” describes unfinished work; it does not meet
  AC-13 to AC-15 or permit handoff as complete.
  `sdk/widget-budget.md` gains a section "Text and host animations": the
  table of a text call in each font (mean and longest call, and the cost of a
  cell pixel), that a Unifont line costs what a Spleen 8x16 line of its width
  costs or what it measured instead, what a scrolled full-panel layer adds to
  a frame, the memory of a content (two buffers of 4 bytes a pixel, 256 KiB
  for the largest content of a layer of at most 32,768 pixels), that a scrolled or
  fading layer costs no call, and a link to the dev-log; its opening
  paragraph names both dev-logs. The new section also records that fonts
  stay in flash, instructions still run from PSRAM, and the measured memory
  comparison of AC-4. The earlier spike tables and numbers stay unchanged;
  a note identifies them as measurements with read-only data in PSRAM, not
  measurements of the new default. Its budget is unchanged. In the document,
  the paragraph "What text costs" gains one sentence that links
  `sdk/widget-budget.md` for the measured
  numbers; nothing else in the document changes.
- AC-16. **`firmware/README.md`.** "Widgets" says the board is a host of 0.2
  with nineteen imports; "The image carries Spleen" becomes the three fonts,
  each with its release, licence and licence file under
  `sdk/conformance/fonts/`; the partition paragraph says 5 MB and why;
  "Conformance at boot" names the thirteen scenes; the lines section gains the
  import line of AC-1; "The budget" says what AC-9 says; and the measurement
  section names the two scenes and `text-cost`. "What traffic costs the
  picture" and the networking settings table distinguish instructions
  fetched from PSRAM from constants read in flash (`SPIRAM_RODATA` off),
  retain the earlier numbers as historical measurements of the prior
  configuration, and link the new dev-log for the current configuration.
  The defaults' comments also describe that distinction and the 5 MB app
  partition.

## 4. Interfaces and files

- `firmware/components/wasm/` (sensitive): the version and the import check
  (AC-1), the three imports and the nineteen registrations, the content's
  buffers and the state a call commits or discards (AC-6, AC-7, AC-9), the
  conformance run.
- `firmware/components/panelator_core/wasm/` (sensitive): fonts 3 and 4 in
  the text code, the content in the layer code, and the scroll and fade
  arithmetic (AC-2, AC-3, AC-6, AC-7).
- `firmware/main/wasm/` (sensitive): the device's glue, where the scene, the
  platform table or the runtime's lines need the change; in particular,
  `firmware/main/wasm/pn_runtime.c` gives every newly installed scene its
  epoch, used by all later steps and compositions (AC-7, AC-8).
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
- `firmware/scripts/check_font_storage.py` and
  `firmware/scripts/test_check_font_storage.py` (new): AC-4's post-link
  check and its unit tests. The host CMake test list registers the latter
  with CTest, as it does the generator tests.
- `firmware/sdkconfig.defaults`: AC-4 disables read-only-data copying,
  keeps instruction fetching from PSRAM, and corrects the placement and
  partition comments (AC-16).
- `firmware/partitions.csv`: AC-5.
- `firmware/scenes/host-still.json` and `firmware/scenes/host-scroll.json`
  (new): AC-12.
- `firmware/test/host/`: `firmware/test/host/fixtures/text-cost.wat` (new,
  AC-11) and the host tests of AC-1 to AC-11. In particular,
  `firmware/test/host/test_runtime_start.c` and
  `firmware/test/host/runtime_stubs/` gain the device-glue scene-replacement
  regression (AC-7), recording the ticks the production runtime passes to
  the host. `firmware/test/host/test_widget_host.c` updates the golden count,
  summary and collector capacity for all 72 frames plus the summary
  (AC-10), and tests content reset and overrun rollback separately (AC-6,
  AC-9): after an in-budget content reset, dimensions, transparent pixels,
  zero position/speed and unchanged fade must all hold; an overrun must
  instead preserve every previously committed part of that state.
- `firmware/README.md`: AC-16.
- `tools/hil/board.json` (sensitive): the thirteen scenes (AC-10); the
  budget, slack and timeouts do not change.
- `tools/hil/test/` (sensitive). Existing assertions that change:
  `tools/hil/test/firmware-wasm.test.ts` (sixteen imports at `Since` 0.1
  become nineteen at 0.2, AC-1; `3M` and the test's title become 5 MB,
  AC-5), `tools/hil/test/runtime-suite.test.ts` (its `toEqual` on
  the config's expected runtime, read from `tools/hil/board.json`, lists the
  thirteen scenes of AC-10 in place of the ten; its frame-line assertion
  changes from 50 to 72, since `frameLines()` reads every frames.json of the
  listed scenes, AC-10) and `tools/hil/test/fakes.ts`
  (the fake conformance line says `scenes=13 frames=72`, AC-10).
  `tools/hil/test/firmware-wasm.test.ts` also gains assertions that the
  common defaults disable read-only-data copying, keep instruction fetching
  from PSRAM, and neither mode's later defaults override those settings
  (AC-4).
- `tools/hil/test/network.test.ts` (sensitive): only the settled-link
  test's scripted transition D follows the longer fake boot (AC-10);
  its bounds and the production relay rule stay unchanged. This is the
  timing dependency already described by spec 384 AC-10, not a relaxation
  of the wait for a settled link.
- `tools/hil/test/run.test.ts` (sensitive): the link-summary sampling
  fixture waits explicitly for its scripted Wi-Fi-up line before sampling
  (AC-10). Its four samples, spacing, host and RSSI assertions stay.
- `tools/hil/test/firmware-build.test.ts` (sensitive): its widget-build
  stub keeps image.wasm and also emits conf-text.wasm and conf-motion.wasm
  (AC-10), and its fixture-assembly stub also emits text-cost.wasm (AC-11). Its final-command
  assertions change from the bare idf.py arguments to AC-4's exact
  `bash -euc` command. The Docker stub still records the pre-build boundary
  (the generated configurations have been removed), then executes the shell
  tail in the temporary firmware directory with stub idf.py and checker,
  not real Docker. It checks one container call, idf.py before the checker,
  both modes, success, a build failure that skips the checker, and a checker
  failure that fails the script. It preserves the fresh-configuration,
  overrides, commit, calling-user, mount and cache assertions.
- `tools/hil/test/workflows.test.ts` (sensitive): keeps the
  `exec docker run` and host-preparation-before-container assertions, and
  adds the same-container post-link command and fail-fast ordering of AC-4.
  The workflow files themselves do not change.
- `tools/hil/test/host-scenes.test.ts` (new, sensitive): AC-12's static
  scene assertions.
- `tools/hil/src/` (sensitive): only if `spike-load`'s message or a line
  parser needs a change to carry AC-13's numbers; none is expected, since the
  message already gives them and the import line is read by no test.
- `sdk/widget-budget.md` and `docs/widget-abi.md`: AC-15.
- `dev-logs/`: AC-15's file.

The workflows under .github/ are not changed: the `hil` workflow's `scene`
input already takes any scene name. Nothing changes in sdk/conformance/,
sdk/rust/, widgets/, web/ or backend/.

The searches for the tests that pin the amended criteria (spec 128, 182,
224 and 347 by number; the implementation file names; and the literals
`3M`, `scenes=8`, `scenes=10`, `frames=50`, `toHaveLength(16)`,
`toHaveLength(40)`, `toHaveLength(50)`, the scene list, `SPIRAM_RODATA`,
`SPIRAM_FETCH_INSTRUCTIONS` and `exec docker run`) found the configuration,
count and build assertions in firmware-wasm.test.ts, runtime-suite.test.ts,
fakes.ts, firmware-build.test.ts and workflows.test.ts. Reading the fake
clock and serial source and the cited link-test failures also found the
boot-length-dependent scripts in network.test.ts and run.test.ts; those
files must be in the implementation plan, not only in the spec's scope.
The search for pn_runtime.c and scene installation found the production
runtime's host target and its stubs listed above; it currently tests startup,
not the frame epoch, so AC-7 adds that regression. The widget-host golden
collector is only 64 lines on main: 72 frame lines plus the summary cannot
fit without AC-10's capacity change. In the firmware scripts,
`firmware/scripts/test_gen_tables.py` must also keep the image module and
supply the added modules in its stub module maps for the thirteen-scene
generator (AC-10, AC-11).
The test_check_generator_targets.py test names the generated font file; it
needs no edit if that file's name stays. The host tests of
`firmware/test/host/` cover the runtime criteria. The searches for the new
constant-placement settings found no existing assertion that pins them;
the new assertions are in firmware-wasm.test.ts and the helper's tests.
The spec 182 hits in network.test.ts hold the unchanged relay rule; only
its synthetic boot-timing dependency changes, as specified above.
firmware-net.test.ts holds affinities, allocation and trust settings that
this spec does not change. The scheduler profile tests name
files but do not assert their build command or these settings, so they
need no edit. The other hosts' version and import assertions remain governed
by their own specs; nothing in backend/, sdk/ or widgets/ needs a test change for
these firmware settings.

## 5. Verification

- **Host tests** (`firmware/scripts/check-host.sh`, the `firmware-host` job
  of CI): AC-1's version bounds, the refusal of a 0.1 module that imports a
  0.2 function with its line, and fonts 3 and 4 unknown to a 0.1 module;
  AC-2's and AC-3's widths, missing glyphs and counts; AC-6's bounds, the
  reset and the refused allocation (a platform table that gives no memory),
  including transparent reset pixels, stopped scroll and unchanged fade;
  AC-7's worked values, both signs, the clamps, a wrap, a change of speed, a
  repeated call and a fade begun during another, plus the production
  device-glue regression replacing a scene at render tick 600 and checking
  scene ticks 0, 22 and 60 without dropping the skipped interval;
  AC-8's call count over 600
  ticks; AC-9 with a module that sets a content, a scroll and a fade and then
  overruns, and with one that returns in time; AC-10's 72 hashes and
  sufficiently sized collector; AC-11's
  six layers. The generator tests cover AC-2's refusals and size and AC-10's
  `abi` values. CTest also runs the new font-generator tests and
  `firmware/scripts/test_check_font_storage.py`. The storage-check tests
  use generated-config fixtures for both modes and a stub tool producing
  objdump output: flash read-only storage passes; enabled read-only-data
  copying fails even with the same virtual addresses; disabled instruction
  fetching, missing configuration, CMake tool selection or ELF,
  absent/empty symbols, a writable or wrong section, a symbol outside its
  section, malformed output, and a missing or failing tool fail with the
  diagnostic AC-4 asks for. These tests need no ESP-IDF installation or
  hardware.
- **`pnpm test`** (CI's required `test` check) runs
  `tools/hil/test/firmware-wasm.test.ts` (nineteen imports, AC-1; `5M`,
  AC-5; the common and per-mode storage settings, AC-4),
  `tools/hil/test/runtime-suite.test.ts` (the thirteen scenes and 72 frames,
  AC-10), the harness tests with the fake line of AC-10,
  `tools/hil/test/network.test.ts` (unchanged settling bounds with a
  boot-aligned script) and `tools/hil/test/run.test.ts` (deterministic
  Wi-Fi-before-sampling, the unchanged four-sample/RSSI expectations),
  and the static test of AC-12. `tools/hil/test/firmware-build.test.ts` runs the real build
  script with the expanded module stubs and exercises the same-container
  post-link command's ordering and exit statuses in both modes (AC-4,
  AC-10, AC-11); `tools/hil/test/workflows.test.ts` holds its invocation
  shape and unchanged host preparation (AC-4).
- **The build** (the `build` job of the `hil` workflow and CI's
  `firmware-build` job, both modes): AC-4's check of the built configuration
  and ELF section/symbols, inside the same container after linking, and
  AC-5's fit; ESP-IDF's own size check fails an image larger than the
  partition.
- **On the board**: Amended by [406-chain-waits-for-board-runs](../406-chain-waits-for-board-runs/spec.md) AC-11, applying once 406 is built: the scheduler, not the implement or fix stage, dispatches and awaits the two runs of AC-13 and the `aot` run, and the evidence run records them. the `hil` check of the pull request's head concludes
  `success` with `golden-frames`, `spike-load` and the existing relay tests
  passed with constants in flash (AC-4, AC-10, AC-14); it is among the
  conclusions the review is handed. Before that final evidence-only head,
  the implement stage freezes C, verifies the default-scene `hil` on C,
  dispatches and awaits the two runs of AC-13 and one `aot` run of scene
  `spike` (check `hil-aot`, for AC-10 in that mode), with `soak=false` and
  no budget override. It retrieves each terminal check conclusion and
  result/console and records their URLs, tested SHA and conclusions in
  the dev-log and PR description. All four checks on C must succeed;
  `hil-aot` must include `golden-frames` passed in AOT mode. An interpreter
  default-scene success does not stand in for any of the other three runs.
  The implement or fix stage repeats ineligible failures as AC-13 says,
  and repeats the whole set after any change to measured inputs. It does
  not hand queued runs or empty tables to review as finished work.
  The review reads the report as a claim and judges the record against
  AC-4 and AC-13 to AC-15; it has no command to dispatch or poll runs.
  What it judges by reading: that the dev-log holds what AC-15 lists and that its tables follow from the messages it quotes; that
  `sdk/widget-budget.md` still says 5500 µs and that the Kconfig default and
  `board.json`'s `budget_us` are unchanged in the diff (AC-14); that the
  list of changed files holds no file under sdk/conformance/, sdk/rust/,
  widgets/, web/ or backend/; and that the only change to the document is
  AC-15's sentence. The review also reads AC-4's configuration and section
  assertions, the build-test failure cases, and the dev-log's distinction
  between the earlier PSRAM-constant measurements and these runs; it does
  not infer flash residence from a virtual address or from a heap number.

## 6. Open decisions

None.
