# 128. Firmware: WAMR runs the spike widgets on retained layers under a native 60 Hz compositor

Status: written 2026-12-05 for issue #431, the planned child
`firmware-wasm-runtime` of the v0 build design; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended
[spec 106](../106-firmware-project-and-hil/spec.md) AC-1, AC-6, AC-7, AC-8
and AC-12 (what `build.sh` does before the container, what `check-host.sh`
needs, builds and checks, the two builds in CI, one
more dispatch input and two more steps in `hil.yml`, no last-good image from
an `aot` run; AC-12 and AC-13 here) and
[spec 123](../123-firmware-panel-driver/spec.md) AC-14 (the status lines
`frame-rate` takes and what it judges when the widgets run; AC-17 here).
Class: product. Domain: firmware (sensitive paths:
`.github/workflows/ci.yml` and `.github/workflows/hil.yml`, under `.github/`,
and the WASM sandbox host, `firmware/components/wasm/`,
`firmware/components/panelator_core/wasm/` and `firmware/main/wasm/`, under
`firmware/**/wasm/**`; process-spec section 5).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Geometry is configuration", "One ABI, three hosts",
"Firmware is tested on the board", "Checks arrive with the layer") and its
planned child `firmware-wasm-runtime`;
[product spec](../../docs/product-spec.md) sections 3 (rendering pinned to
one core, 60 Hz content), 3.1 (WAMR; the interpreter is preferred), 3.2
(retained layers, declared rates, the compositor, a call over budget has
that frame skipped), 3.3 (the host API), 12 (milestone 1) and 13 (the same
module gives identical frames on the board; host-side tests for the
compositor); [design-tree](../../docs/design-tree.md) R2.Q3 (widget
runtime), R2.Q8 (runtime spike first), R3.Q1 (retained layers), R4.Q7 (the
execution mode is decided from the spike), R4.Q8 (spike criteria) and R5.Q6
(ABI conformance and golden pixel tests);
[widget ABI 0.1](../../docs/widget-abi.md) with
[ADR 0017](../../docs/decisions/0017-widget-abi-v0-shape.md) and
[ADR 0018](../../docs/decisions/0018-widget-abi-config-bytes-and-memory-ranges.md);
[spec 107](../107-widget-abi-and-rust-sdk/spec.md) (the document, the spike
widgets, the conformance suite) and
[spec 116](../116-widget-abi-host-rules/spec.md) (the host rules the document
gains); [spec 106](../106-firmware-project-and-hil/spec.md) (the project, the
host checks, the HIL workflow) and
[spec 123](../123-firmware-panel-driver/spec.md) (the framebuffer, the render
task, the pacing, the status fields).

## 1. Goal

The firmware of spec 123 draws a native test pattern. After this spec it is
the third host of the widget ABI: WAMR, embedded and pinned, runs the three
spike modules, each placement drawing into a layer of its own, and a native
compositor blends the layers into the framebuffer on every one of the 60
content frames a second. The firmware builds in two execution modes, the
fast interpreter and AOT with the modules compiled by `wamrc` at build time,
and each mode is shown to run on the board. A call that runs over its budget
is ended and its frame skipped, so one slow widget cannot stop the
compositor. The board proves it is the same host as the other two by
printing the SHA-256 of the conformance scenes' frames, which a HIL test
compares with the golden frames; the same scenes run in CI through the same
code on the host. The status line reports what
`runtime-spike-measurement` will measure.

## 2. Out of scope

- **Measuring, comparing the modes, five more layers, relay traffic, the
  published budget and the choice of mode**: `runtime-spike-measurement`.
  This spec makes both modes run and reports the numbers; it judges none.
- **Stored screen configs, LittleFS, config push**: `firmware-screen-config`.
  Placements here come from a table compiled into the image (AC-9).
- **Repeated overruns disabling a widget, the error shown in the web app, the
  inactive-screen tick, the rest of the host API (feeds, events, the
  key-value store, logging, host animations, more fonts), ABI range
  enforcement**: `rest-of-v0`. This spec implements ABI 0.1's import table
  and adds no import (design section 4).
- **A change to `docs/widget-abi.md`, the SDK, the widgets, the scenes or the
  golden frames.** The document says what a board does on an overrun "is a
  later part of the ABI"; AC-8 is this firmware's behaviour until
  `rest-of-v0` writes that part.
- **A time source.** Without a network the board does not know the time;
  AC-9 says what `time_unix_ms` returns until a later child sets the clock.
- **WiFi and the relay** (`firmware-relay-client`), OTA, signing, the
  product's partition table.
- **Canonicalising a config on the board.** Configs here are fixed at build
  time and canonicalised by the build (AC-9).

## 3. Acceptance criteria

Definitions. *The document* is `docs/widget-abi.md`, read with the rules of
spec 116 AC-1 to AC-4 whether or not that spec's implementation has merged.
*Portable* is spec 123's word: no ESP-IDF header, compiled, linted and tested
by the host project of spec 106 AC-5 and AC-6. *The widget host* is the new
portable component of AC-3. *The mode* is `interp` or `aot`. *The suite* is
`sdk/conformance/`. Static tests are vitest tests under `tools/hil/test/`.

**WAMR and the two modes** (product spec 3.1)

- AC-1. **WAMR, pinned once.** WAMR is `bytecodealliance/wasm-micro-runtime`
  at release WAMR-2.4.6, commit
  `0fa421193212b3fb45c7f59ec53662cc2851fcc7` (the newest release on
  2026-12-05). The file `firmware/wamr-commit.txt` holds that hash; the
  device build fetches the repository's own ESP-IDF component at that hash
  through the component manager (as spec 123 AC-4 fetches the panel
  library, `dependencies.lock` committed), and the host project and the
  `wamrc` build of AC-2 fetch the same hash. A static test fails when the
  three places name different commits. Given 2.4.6 does not build with the
  pinned ESP-IDF or does not run on the board, the implementation takes the
  nearest release that does and says which and why in its dev-log; the pin
  is still one commit. WAMR is built with the features the document's
  "Module form and limits" names and no others: no WASI, no built-in libc,
  no threads or shared memory, no SIMD, no multi-module, no GC, no
  exception handling, no memory64, no tail calls. WAMR's sources are not the
  project's: they are not formatted, linted or held to the project's
  warnings.
- AC-2. Amended by [191-runtime-spike-measurement](../191-runtime-spike-measurement/spec.md) AC-12: the default mode is the one the spike chooses, `aot` only when the interpreter fails its rule and AOT passes it. Amended by [130-widget-abi-declared-memory-maximum](../130-widget-abi-declared-memory-maximum/spec.md) AC-6: before `wamrc` compiles a module, the AOT compile script checks the memory limits its `.wasm` declares and fails the build on one that breaks the rule. **Two modes, chosen at build time.** The Kconfig choice
  `PANELATOR_WASM_MODE` is `interp` (default: product spec 3.1 prefers the
  interpreter until the measurement says otherwise) or `aot`. `build.sh`
  takes it from the environment variable `PANELATOR_WASM_MODE` (unset:
  `interp`; any other value fails with a message). In `interp` the image
  holds WAMR's fast interpreter, no AOT loader, and the modules as `.wasm`.
  In `aot` it holds the AOT runtime, no interpreter, and each module as the
  file `wamrc` made from that same `.wasm` for the ESP32-S3
  (`--target=xtensa --cpu=esp32s3`, plus what AC-8 needs); the flags are in
  one script. `wamrc` is built by `firmware/scripts/build-wamrc.sh` from the
  pinned commit with WAMR's own `wamr-compiler/build_llvm_xtensa.sh` (the
  `wamrc` binaries WAMR releases have no Xtensa backend: their LLVM is built
  for `AArch64 ARM Mips RISCV X86`), installed under
  `${PANELATOR_WAMRC_DIR:-$HOME/.cache/panelator-wamrc}/<commit>/` and built
  only when it is not already there. Espressif's prebuilt LLVM libraries may
  stand in for the LLVM build when the `wamrc` they give passes every test
  of this spec. An sdkconfig setting only AOT needs (executable heap memory,
  for one) is in `firmware/sdkconfig.defaults.aot`, applied in `aot` builds
  only, each line with its reason.

**The widget host** (the document; design section 4, "One ABI, three hosts")

- AC-3. **A portable component.** The widget host is the component
  `firmware/components/wasm/`. It includes WAMR's embedding header and no
  ESP-IDF header. It is the sandbox boundary, so every call into WAMR and
  every read or write of a module's memory is in it, the loader's checks
  (AC-4), the import glue and the range rule (AC-5) and the budget (AC-8)
  among them; a static test fails when a file of `firmware/main/` or
  `firmware/components/` outside this directory includes a WAMR header. The
  device's implementation of the platform table is in `firmware/main/wasm/`. What it needs from the
  platform it is given as a table of functions: allocate and free memory for
  layers and for WAMR, the monotonic clock in microseconds, the wall clock
  and offset, 32 random bits, and arm and cancel the budget alarm of AC-8.
  The host project builds it with WAMR for Linux in interpreter mode, under
  the sanitizers and clang-tidy as spec 106 AC-5 and AC-6 hold portable
  code; the device builds the same sources.
- AC-4. Amended by [579-firmware-refuses-imports-during-declarations](../579-firmware-refuses-imports-during-declarations/spec.md) AC-2: a declaration's attempted import fails with `trap` before any import work. Amended by [375-firmware-fonts-and-host-animations](../375-firmware-fonts-and-host-animations/spec.md) AC-1: the host loads a module whose minor is at most 2, and refuses a module that states 0.1 and imports a function of 0.2. Amended by [130-widget-abi-declared-memory-maximum](../130-widget-abi-declared-memory-maximum/spec.md) AC-6: the host also refuses, with the token `memory`, a module whose memory declares no maximum or one over 4 pages (in `aot` mode the build refuses it before compiling it). **Loading follows the document.** Given a module, the host loads it
  only when: `pn_abi_version` has the host's major (0) and a minor of at
  most 1; every import is a function of the import table, from `panelator`,
  with the table's signature; the exports are exactly `memory` and the six
  functions with their signatures; there is no start function; the initial
  memory is at most 4 pages; `pn_update_hz` is 0 to 60 and `pn_width` and
  `pn_height` are 1 to 4096. The checks are made through WAMR's inspection
  of the loaded module, so they are the same code in both modes. A feature
  the document excludes fails WAMR's own load. `memory.grow` past 4 pages
  returns -1. A refused module leaves its placement in the state `error`
  with a token naming the rule (`version`, `import`, `export`, `start`,
  `memory`, `declaration`, `load`), and no export other than the four
  declarations has been called.
- AC-5. Amended by [579-firmware-refuses-imports-during-declarations](../579-firmware-refuses-imports-during-declarations/spec.md) AC-1: the declaration-phase refusal precedes the ordinary pointer/range check and all other import work. Amended by [375-firmware-fonts-and-host-animations](../375-firmware-fonts-and-host-animations/spec.md) AC-1: the host registers the nineteen imports of 0.2 and draws text in fonts 1 to 4, and the static test compares the rows up to 0.2. Amended by [347-abi-fonts-and-host-animations](../347-abi-fonts-and-host-animations/spec.md) AC-10: the static test compares the rows whose `Since` is at most the board's version. **The sixteen imports.** The host registers exactly the functions of
  the document's import table and implements each as the document says: the
  layer of RGBA, 8 bits a channel, transparent black at start, retained
  between calls; fill, pixel, line, rectangle and circle setting exactly
  the document's pixels, clipped, at a cost bounded by the layer's size for
  any `i32` arguments; text in fonts 1 and 2 with the document's advance,
  missing-glyph and malformed-UTF-8 rules and -1 for an unknown font; the
  image blit with its -1 and -2 results; `config_len` and `config_read`
  with the negative-`cap` rule; time, offset and random. A string or buffer
  argument is checked by one function, before anything else the import
  does, by spec 116 AC-2's rule (`n >= 0` and `ptr + n <= size`, `ptr`
  unsigned, no wrapping); outside the memory the call traps. A static test
  reads the document's import table and the host's registration table and
  fails on any difference in name or signature. The drawing, text and
  composition code is in `panelator_core` and knows nothing of WAMR; the
  part of it that an import calls with a module's arguments (the layer's
  drawing, text and image blit) is in
  `firmware/components/panelator_core/wasm/`.
- AC-6. Amended by [375-firmware-fonts-and-host-animations](../375-firmware-fonts-and-host-animations/spec.md) AC-2: the glyphs of fonts 3 and 4 are generated from the suite's Unifont and Unscii-8 files as well (AC-3). **Fonts and assets come from the suite's files.** The glyphs of
  fonts 1 and 2 are generated at build time from
  `sdk/conformance/fonts/spleen-5x8.bdf` and `spleen-8x16.bdf` by a
  generator in `firmware/scripts/` (Python's standard library only: the
  build container and the host both have it), and the asset
  `spike-image` is the bytes of `sdk/conformance/assets/spike-image.rgb`.
  Nothing generated is committed. `firmware/README.md` names Spleen and its
  licence, which the image now carries.
- AC-7. Amended by [375-firmware-fonts-and-host-animations](../375-firmware-fonts-and-host-animations/spec.md) AC-8: the compositor shows the window of each layer's content at the position and the level of the frame's tick. **Stepping and composition.** The host steps a scene tick by tick.
  At tick `t`, a placement that last ran at tick `p` is due when it has not
  run yet, or when `hz > 0` and `(t * hz) / 60 != (p * hz) / 60`; for
  consecutive ticks that is the document's rule, and after ticks skipped by
  spec 123 AC-9 the widget is called once, with the true tick. Due
  placements are called in ascending z, ties in table order, all before the
  composition. The compositor then writes the whole frame: black, then each
  running placement's layer in the same order at its position, clipped,
  with the document's integer formula and the placement's opacity. It
  composes every tick whether or not a layer changed. A trap ends that
  placement only: state `error`, token `trap`, its layer no longer
  composed; the others run on.
- AC-8. Amended by [445-firmware-declarations-on-the-fresh-instance](../445-firmware-declarations-on-the-fresh-instance/spec.md) AC-1: the fresh instance has the four declarations called on it, in the order of the export table, before its `pn_init`, and a declaration that fails or answers otherwise than on the first instance ends the placement in error. Amended by [375-firmware-fonts-and-host-animations](../375-firmware-fonts-and-host-animations/spec.md) AC-9: a call over its budget also has its changes to the content's size, the scroll and the fade discarded, and the fresh instance starts on the layer as it stands. Amended by [191-runtime-spike-measurement](../191-runtime-spike-measurement/spec.md) AC-12: the default of `PANELATOR_WIDGET_BUDGET_US` becomes the published per-call budget, no longer a draft. **A call over its budget has that frame skipped** (product spec
  3.2). In the live scene every call of `pn_update` has a budget of
  `PANELATOR_WIDGET_BUDGET_US` microseconds (default 4000) and every call of
  `pn_init`, which runs once for an instance, one of
  `PANELATOR_WIDGET_INIT_BUDGET_US` (default 100000); both are drafts: the
  published budget is the measurement's. A call draws into a copy of the
  placement's layer; when it returns in time the copy becomes the layer.
  Given the call is still running when the budget ends, then the host ends
  it from outside the module (WAMR's termination of a running instance, with
  whatever build and `wamrc` options make running code notice it in that
  mode), the copy is discarded so the layer shows what it showed before, the
  placement's `overruns` count rises by one, and the instance is replaced by
  a fresh one of the same module, whose `pn_init` is called before its next
  due update. The interrupted instance is never called again: its memory and
  stack pointer stopped mid-call. Given `pn_init` overruns, the placement's
  state is `error`, token `budget`. The other placements and the compositor
  are not delayed by more than the budget plus the time ending takes (AC-16
  bounds it on the board).
- AC-9. Amended by [583-table-generator-scene-validation](../583-table-generator-scene-validation/spec.md) AC-4: the generator validates every scene's field sets, types, supported ABI and scalar values before asset I/O or table emission, with scene-and-field diagnostics. Amended by [452-table-generator-scene-size-bounds](../452-table-generator-scene-size-bounds/spec.md) AC-1: the generator refuses, naming the scene and the field, a scene whose panel's, asset's or placement's sizes are outside the ranges of `docs/widget-abi.md`. Amended by [316-config-nesting-depth](../316-config-nesting-depth/spec.md) AC-4: scene text and the generator's canonical writer enforce the explicit config-depth bound and name the scene and placement on refusal. Amended by [247-firmware-board-time](../247-firmware-board-time/spec.md) AC-6: outside the conformance run the live scene reads the board's clock and the stored rule's offset, and its `start_unix_ms` and `utc_offset_s` apply only in the conformance run. Amended by [224-firmware-screen-config](../224-firmware-screen-config/spec.md) AC-10: the content loop draws the live scene only while no screen config is stored or pushed. Amended by [191-runtime-spike-measurement](../191-runtime-spike-measurement/spec.md) AC-2: the live scene is `firmware/scenes/<name>.json` when that file exists and the suite's otherwise, and a name both hold is refused. **The compiled-in table.** A generator in `firmware/scripts/` turns
  scene files of the suite into C tables at build time: the four scenes
  for AC-10, and the live scene, named by `PANELATOR_LIVE_SCENE` (default
  `spike`: the three widgets "as the board will run them", spec 107 AC-17).
  Of the live scene the firmware takes the placements, their configs and
  the assets; the panel's size is the panel configuration's (spec 123
  AC-2), and a placement beyond it is clipped, not refused. A config is
  written into the table in the document's canonical form (spec 116 AC-1);
  the generator handles objects, arrays, strings, booleans, null and
  integers of magnitude below 2^53, and refuses any other number by naming
  the scene and placement. Given `sdk/conformance/config/vectors.json`
  exists, a test runs the generator's canonical form against every vector
  it can express. In the live scene `time_unix_ms` is the scene's
  `start_unix_ms` plus the milliseconds since the content loop started,
  `time_utc_offset_s` is the scene's, and `random_u32` is the chip's random
  number generator. The modules are those `sdk/rust/build-widgets.sh`
  writes to `target/widgets/`, embedded unchanged (or their AOT files);
  none is committed.
- AC-10. Amended by [375-firmware-fonts-and-host-animations](../375-firmware-fonts-and-host-animations/spec.md) AC-10: the run covers the eleven scenes of the suite, the three of 0.2 included. Amended by [224-firmware-screen-config](../224-firmware-screen-config/spec.md) AC-13: the run also covers the clock's four scenes. Amended by [384-builtin-image-widget](../384-builtin-image-widget/spec.md) AC-10: the run also covers the two scenes of the image widget. **The conformance run.** Given `PANELATOR_CONFORMANCE` is on
  (default on; a child that ships images to users decides its default then),
  when the render task has printed the panel line and before the content
  loop starts, then it runs each of the four scenes as the document's
  "conformance profile" says (the scene's own panel size, clock and seeds),
  in an off-screen frame. The budgets of AC-8 do not apply here: golden
  frames check what is drawn, not how fast, so each call of a scene has only
  a guard of 1 s (a call still running then is ended and its placement is in
  error, token `budget`), in either mode and in the host tests of AC-14. It
  prints for every captured tick `panelator frame scene=<name> tick=<n>
  sha256=<64 hex>`, the hash of the frame's raw RGB bytes. A placement that
  ends in error prints its placement line (AC-11) and the scene's remaining
  frames are still printed. It ends with one line `panelator conformance
  scenes=<n> frames=<n> errors=<n> ms=<n>`. Then, on the same task, the
  budget check: a fixture module whose `pn_update` never returns is called
  once, and the firmware prints `panelator budget budget_us=<n> ended_us=<n>
  result=<overrun|returned|error>`, `ended_us` the time from the call's
  start to control being back. The SHA-256 is a portable function tested
  against the standard's vectors.

**On the device** (product spec 3, 3.2)

- AC-11. Amended by [327-runtime-startup-single-outcome](../327-runtime-startup-single-outcome/spec.md) AC-1 and AC-2: startup prints exactly one runtime outcome, and widget-content success requires live-scene creation before the success line while retaining the diagnostic order. Amended by [224-firmware-screen-config](../224-firmware-screen-config/spec.md) AC-1: the build uses the custom partition table `firmware/partitions.csv`, which replaces the stock large single-app table. Amended by [191-runtime-spike-measurement](../191-runtime-spike-measurement/spec.md) AC-3 and AC-4: a calls line for each live placement follows each status line, and a module line for each embedded module follows the runtime line. Amended by [183-flip-wait-outside-the-frame](../183-flip-wait-outside-the-frame/spec.md) AC-2: the panel's `present` task, which only waits for the flip, is also on core 1. **The render task runs the widgets.** The Kconfig choice
  `PANELATOR_CONTENT` is `widgets` (default) or `pattern` (spec 123's test
  pattern, kept for bringing up a panel). With `widgets`, each frame of
  spec 123 AC-9's loop is: step the live scene at the frame's number
  (AC-7), compose into the framebuffer, present. WAMR is initialised and
  called on the render task only, with one exception: the request that
  terminates a running instance whose budget (AC-8) or guard (AC-10) has
  ended is made from the alarm's context, which is not the render task. No
  module code runs anywhere but on the render task. The render task's stack in the task
  table grows to what WAMR needs, and nothing else is put on core 1. Layers
  and WAMR's memory come from PSRAM by default
  (`PANELATOR_WASM_MEM`: `psram` or `internal`, one allocator function), so
  the measurement can compare. Before the conformance run the firmware
  prints `panelator runtime wamr=<version> mode=<mode> mem=<psram|internal> budget_us=<n> placements=<n>`,
  and, when the live scene is loaded, one line per placement
  `panelator placement scene=<name> i=<n> module=<name> x=<n> y=<n> w=<n> h=<n> z=<n> opacity=<n> hz=<n> state=<running|error> detail=<token>`
  (`detail=ok` when running). With `pattern` no live scene is loaded and no
  placement line is printed. A placement that later ends in error prints
  the line again with its token and `tick=<n>` at the end. Given WAMR cannot
  start, the line is `panelator runtime error=<token>`, the pattern is drawn
  instead and the firmware keeps running. All texts are portable functions.
  Given the image does not fit ESP-IDF's default partition table, then
  `sdkconfig.defaults` selects ESP-IDF's stock large single-app table; no
  custom table is added.
- AC-12. Amended by [375-firmware-fonts-and-host-animations](../375-firmware-fonts-and-host-animations/spec.md) AC-10: the image also embeds `conf-text`, `conf-motion` and the fixture `text-cost` (AC-11). Amended by [224-firmware-screen-config](../224-firmware-screen-config/spec.md) AC-12: the image also embeds the built-in clock, and `build.sh` passes `PANELATOR_RELAY_UP_RATE` to the build. **`build.sh` builds what the image embeds.** Amending spec 106
  AC-1: before the container runs, `build.sh` runs
  `sdk/rust/build-widgets.sh` on the host (the toolchain of
  `rust-toolchain.toml`), assembles the fixture modules, and in `aot` mode
  runs `build-wamrc.sh` and compiles every embedded module. The container
  step, the image file and the rule that no other script names
  `espressif/idf` are unchanged. Amending spec 106 AC-6: `check-host.sh`
  likewise builds the widgets first, covers the new portable sources with
  clang-tidy, and runs the host tests of AC-14.
- AC-13. Amended by [191-runtime-spike-measurement](../191-runtime-spike-measurement/spec.md) AC-5, AC-6 and AC-12: `hil.yml` gains the dispatch inputs `scene` and `budget_us`, a run is named `hil` only in the default mode with `spike` and no budget, only a `hil` run stores the last-good image, and the default mode is the chosen one. **CI and the HIL workflow.** Amending spec 106 AC-7: the `test`
  job's firmware build step, under the condition it has today, builds both
  modes (two runs of `build.sh`), after a step that restores
  `~/.cache/panelator-wamrc` with `actions/cache` keyed by the hash of
  `firmware/wamr-commit.txt` and `build-wamrc.sh`; no existing step is
  removed, reordered or weakened, and the order test of spec 115 AC-18
  still passes. Amending spec 106 AC-8: `hil.yml` gains the
  `workflow_dispatch` input `mode` (`interp` or `aot`, default `interp`);
  its `build` job gains a step that installs the Rust toolchain
  (`rustup toolchain install`, as `ci.yml` has it) and the same cache step,
  and passes the mode to `build.sh`; the `board` job passes the mode to the
  harness. Every other trigger builds `interp`. A dispatched flashing `aot`
  run posts its check under the name `hil-aot` (the `--check-name` of spec
  106 AC-10, passed to every harness step that takes it), so no `aot` run
  writes the `hil` check. Amending spec 106 AC-12 step 6: a run with mode
  `aot` never stores a last-good image, whatever its kind; as a `pr` run
  does, it flashes the last-good image back when the board booted and one
  exists. So the stored image is always an `interp` one, and it is what
  later runs restore and soak runs read. (With no last-good image at all,
  the `aot` image stays on the board until the next flashing run.) A
  dispatch with `soak` flashes nothing, ignores `mode` and posts `hil`. A
  harness test asserts that an `aot` run of kind `main` that passed leaves
  the stored image unchanged and flashes it back. Triggers, permissions, the fork rule and concurrency are
  unchanged. The static workflow tests assert the new facts and keep the
  old ones.

**Tests**

- AC-14. Amended by [445-firmware-declarations-on-the-fresh-instance](../445-firmware-declarations-on-the-fresh-instance/spec.md) AC-4: item 8 gains the fixtures `redeclare-order` and `redeclare` and the tests that a fresh instance gets the four declarations before its `pn_init` and that one whose declaration fails or answers otherwise ends the placement. Amended by [375-firmware-fonts-and-host-animations](../375-firmware-fonts-and-host-animations/spec.md) AC-10: item 1 covers the eleven scenes and their 62 frames. Amended by [286-declarations-called-in-table-order](../286-declarations-called-in-table-order/spec.md) AC-4: item 7 gains the fixture `declaration-order` and the test that the four declarations are called in the order of the export table before `pn_init`. Amended by [130-widget-abi-declared-memory-maximum](../130-widget-abi-declared-memory-maximum/spec.md) AC-6: item 7 gains the fixtures listed there, and every fixture that is to load declares a maximum of at most 4 pages. **On the host, in CI.** Under `ctest` with the sanitizers:
  1. the four scenes of the suite, run by the widget host with the built
     modules, give for every captured tick the hash in
     `golden/<scene>/frames.json` (31 frames);
  2. the drawing rules' worked examples from the document (the radius 3
     outline's 16 pixels, the radius 4 filled rows, rectangles of width 1
     and 2, a line's two ends), clipping at each edge, and calls with
     extreme `i32` arguments that finish in time bounded by the layer;
  3. text: the advance, a missing glyph, each kind of malformed UTF-8 the
     document names, an unknown font; the image blit's three results;
  4. the composition formula at alpha and opacity 0, 1, 127, 128, 254 and
     255, z-order with ties, clipping at the panel's edge;
  5. the due rule of AC-7 for 0, 1, 30 and 60 Hz over 600 ticks, and after
     skipped ticks;
  6. the range rule as a table (the rows of spec 116 AC-2 and AC-3);
  7. fixture modules, one per token of AC-4, each refused with its token;
     a fixture that grows its memory past 4 pages and gets -1; a fixture
     whose out-of-range `draw_text` and one whose out-of-range
     `config_read` end in `trap` with the layer not composed;
  8. the overrun of AC-8 with the never-returning fixture: the call ends,
     the layer's bytes equal those before the call, `overruns` is 1, a
     fresh instance's `pn_init` runs before the next update, and a second
     placement in the same scene is called on every tick;
  9. the line texts of AC-10 and AC-11 for fixed inputs.
  The fixtures are WAT files in `firmware/test/host/fixtures/`, a few
  hundred bytes each, assembled at build time by a small binary of the
  Rust workspace using the `wat` crate the test host already depends on;
  their bytes are not committed.
- AC-15. Amended by [191-runtime-spike-measurement](../191-runtime-spike-measurement/spec.md) AC-7: the harness takes `--scene` and `--budget-us`, `runtime-boot` expects the scene file's number of placements, and `board.json` gains `spike.window_s`. **What the HIL suite expects is configuration.**
  `tools/hil/board.json` gains `expected.runtime`:
  `{ "placements": 3, "live_scene": "spike", "budget_us": 4000, "budget_slack_us": 1000, "scenes": ["spike-clock", "spike-scroll", "spike-image", "spike"] }`
  and the timeouts `runtime` (15 s) and `conformance` (120 s). `lines.ts`
  gains parsers for the lines of AC-10 and AC-11 and reads the status
  fields of AC-18 when present; lines of an older image parse as before.
  The harness takes the mode it expects from `--mode` (default `interp`).
- AC-16. **Three HIL tests.** After `panel-boot`, in this order:
  - `runtime-boot`: a runtime line arrives within the `runtime` timeout of
    the panel line, with the expected mode and `placements`; an `error=`
    line fails it.
  - `golden-frames`: the conformance line arrives within the `conformance`
    timeout with `errors=0`, and for each expected scene and each tick of
    its `frames.json` (read from the checkout under test) a frame line was
    printed with that file's hash. A missing, extra or different frame
    fails the test, naming the scene, the tick and both hashes.
  - `call-budget`: the budget line says `result=overrun`, `budget_us` is
    the expected budget and `ended_us` is at most the budget plus
    `budget_slack_us`.
  Each is skipped with a message when the line it starts from never came.
  The harness tests cover every outcome with the fake serial source.
- AC-17. **`frame-rate` and `runtime-steady`.** Amending spec 123 AC-14:
  given a conformance line was seen, `frame-rate` sets aside the first
  status line after it instead of the first after the banner, and waits
  for its lines until the `frame_rate` timeout counted from the
  conformance line. Given no placement line was seen (the pattern, in a
  pattern build or after `runtime error=`), the pass rule is spec 123's,
  unchanged. Given a placement line was seen (the widgets run), the test
  judges no speed: it passes when both lines carry the status fields of
  spec 123 AC-11 and of AC-18, `frames` rose from the first to the second,
  and `fps` in neither line is above `content_hz` plus `fps_tolerance` (the
  loop never runs ahead of its rate). `fps` below `content_hz`,
  `frame_us_max` of a period or more and any rise of `late` do not fail
  it: whether a mode holds 60 Hz with headroom is
  `runtime-spike-measurement`'s judgment. The pass carries a message with
  the two lines, led, when spec 123's rule would have failed them, by what
  it would have said. The new test `runtime-steady`, last in the suite,
  takes the same two status lines and passes when `stopped` is 0 in both
  and one placement line for each live placement was seen with
  `state=running` and none with `state=error`. A rise of `overruns`
  between the lines does not fail it; its pass message gives both counts.
- AC-18. **The numbers** (the issue: frame time, fps, free heap and free
  PSRAM where a HIL test can read them). The status line keeps every field
  it has, in order, and gains at its end
  `frame_us_avg=<n> widgets_us_max=<n> compose_us_max=<n> overruns=<n> stopped=<n>`:
  the mean time of a frame (drawing start to end of present) since the
  previous status line; the longest time one tick's widget calls took
  together; the longest composition, present not included; overruns since
  boot over all live placements; live placements in state `error`. With
  the pattern, or before the loop starts, they are 0.
- AC-19. **Documents and the record.** `firmware/README.md` gains: the two
  modes and how each is built, `wamrc` and its cache, what
  `sdkconfig.defaults.aot` changes and why, the widget host and the platform
  table, the live scene and how to change it, the budget and what an overrun
  does, the new lines and status fields, the conformance run and how to turn
  it off. `tools/README.md` names the new tests and `--mode`. The
  implementation's dev-log records, with the check runs' URLs: the `hil`
  check on the PR's head (`interp`) and one dispatched `aot` run of the PR's
  branch (`hil-aot`), each with its runtime, conformance and budget lines
  and three status lines; for each mode, from those lines, `fps`, `late`,
  `frame_us_max`, the AC-18 fields and whether the mode met spec 123 AC-14's
  rule (a mode that did not is recorded as such, with no conclusion drawn
  about the choice of mode); the size of `panelator.bin` in each mode; how
  long `build-wamrc.sh` took from an empty cache; and where the time of a
  frame goes (widgets, composition, present), since spec 123's log shows
  `frame_us_max` near one period with the pattern alone. It says that the
  runs read the console and that no one saw the panel. Given a run did not
  report within 30 minutes, the log and the PR say so and claim no board
  result for it.

## 4. Design notes *(agent's calls)*

- **One spec, not a split.** The work is large, but its risky half is made
  checkable without the board: the widget host is portable and runs the
  suite in CI (AC-14), so the board run confirms a host that already
  conforms. A flat split would also need the scheduler to rewrite
  `runtime-spike-measurement`'s `after:` across new siblings (ADR 0016).
- **WAMR on the host too.** Product spec 13 asks for host-side tests of the
  compositor; running the modules there as well costs one CMake target and
  puts the import glue, the range rule and the overrun path under the
  sanitizers on every PR, where a board run takes minutes and one board.
- **`wamrc` is built, and cached.** The released binaries cannot target the
  ESP32-S3 (AC-2). The LLVM build is long from an empty cache; it runs only
  when the pin changes or the cache was evicted, and only on changes that
  already build the firmware. CI builds both modes so that AOT cannot rot
  between this child and the measurement.
- **Time is the budget's unit.** The compositor's deadline is in time, and
  one mechanism (an alarm that ends the call) serves both modes; fuel is
  the test host's own device. Instruction metering may replace the alarm in
  a mode where termination proves unreliable, if AC-14 item 8 and
  `call-budget` pass.
- **A fresh instance after an overrun.** An instance stopped mid-call has a
  moved stack pointer and half-updated state; calling it again would give
  frames no other host can reproduce. Replacing it is cheap and exact. The
  layer is kept, so the panel shows the last good frame meanwhile.
- **Conformance at boot.** The firmware reads no console input (spec 106),
  so a self-run at boot is how a HIL test reaches it; it delays the first
  live frame by the run's length, which `ms=` reports, and is one Kconfig
  option to turn off.
- **Speed is reported here and judged later.** The pattern alone used
  nearly the whole period (spec 123's log), so the one-period rule on the
  widgets would make this child's merge depend on the result that
  `runtime-spike-measurement` exists to find, and a failed spike could
  never reach it. The pattern build keeps the strict rule. For the same
  reason a live overrun is counted and not failed, and the conformance run
  is not held to the draft budget.
- **Every tick is composed.** Skipping unchanged frames would hide the cost
  the spike exists to measure.
- **Imports check their own ranges.** WAMR's automatic pointer checks follow
  its own rules for lengths; the document's rule is one portable function.

## 5. Interfaces and files

The implementation's file scope:

- `firmware/`: `wamr-commit.txt`; `components/wasm/` (new, the widget
  host: its `idf_component.yml` with the WAMR dependency, the loader and
  checks, the import glue and range rule, the placement and scene stepping,
  the budget); `components/panelator_core/` (new portable sources:
  composition, the due rule, SHA-256, the new line texts and status fields,
  and under `wasm/` the layer, raster, font and image blit); `main/`
  (`render.c`, `tasks.h`, the Kconfig options of AC-2, AC-8, AC-9, AC-10
  and AC-11, and under `wasm/` the platform table); `scripts/build.sh`,
  `scripts/check-host.sh`, `scripts/build-wamrc.sh`, the AOT compile
  script and the generators (new); `sdkconfig.defaults`,
  `sdkconfig.defaults.aot` (new); `dependencies.lock`; `test/host/` (the
  CMake project with WAMR, the tests of AC-14, `fixtures/*.wat`);
  `README.md`.
- The Rust workspace: one small binary crate that assembles the fixtures
  (AC-14), with its `Cargo.lock` entries. Nothing under `sdk/rust/`,
  `sdk/conformance/`, `widgets/` or `docs/widget-abi.md` changes.
- `tools/hil/`: `board.json`, `src/lines.ts`, `src/cli.ts` and `src/run.ts`
  (`--mode`), `src/suite/` (`runtime-boot.ts`, `golden-frames.ts`,
  `call-budget.ts`, `runtime-steady.ts`, `frame-rate.ts`, `index.ts`),
  `test/` (the harness tests, the static tests of AC-1, AC-3, AC-5 and
  AC-13).
- `.github/workflows/ci.yml` and `.github/workflows/hil.yml` (AC-13), both
  sensitive paths: the security review checks that no step of `test` is
  removed or weakened and that the `board` job's permissions and fork rule
  are as before.
- The WASM sandbox host, `firmware/components/wasm/`,
  `firmware/components/panelator_core/wasm/` and `firmware/main/wasm/`, all
  sensitive paths (`firmware/**/wasm/**`): the security review checks that
  no module is run before it passes AC-4's checks; that no import beyond
  the document's table is registered; that every pointer and length from a
  module is range-checked before use, with no wrapping; that no argument of
  a module makes drawing read or write outside its layer, font or asset;
  and that a call over its budget or guard is ended and its instance never
  called again. A later change keeps code with these jobs under these
  paths.
- `tools/README.md`; `dev-logs/` (the implementation's log).

Interfaces other work builds on: the widget host's functions to load a
module, create a placement and step and compose a scene
(`firmware-screen-config` builds placements from a stored config with
them); the platform table (`firmware-relay-client` and later children set
the clock through it); the lines of AC-10 and AC-11 and the status fields
of AC-18 (`runtime-spike-measurement` reads them; fields are added at the
end, never reordered); `PANELATOR_WASM_MODE`, `build-wamrc.sh` and the
`mode` input (the measurement runs both modes with them).

## 6. Verification

- `pnpm test` passes, with the harness tests and static tests of AC-1,
  AC-3, AC-5, AC-13 and AC-15 to AC-17.
- CI's `test` job passes on the implementation PR with `check-host.sh`
  (AC-14) and both firmware builds (AC-13); the PR's description quotes the
  log lines that show the 31 host frames matching and both builds
  succeeding, and the output of `pnpm test`.
- On the board: the `hil` check on the PR's head concludes `success` with
  `golden-frames`, `call-budget`, `frame-rate` and `runtime-steady` passed
  (the last two by AC-17's rules, which judge no speed) in `interp`, and a dispatched `aot` run concludes `success` under
  `hil-aot`; the dev-log of AC-19 records both. Given the `aot` run fails
  on the board after the implementation's own attempts, the PR is not
  ready: both modes running is this child's result (running, not holding 60 Hz:
  a mode that is slow passes and is recorded, AC-17 and AC-19), and
  `runtime-spike-measurement` cannot start without it.

## 7. Open decisions

None.
