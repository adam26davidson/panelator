# 384. The built-in image widget: a still or a gif from the asset library

Status: written 2026-12-23 for issue #916, the planned child
`builtin-image-widget` of the v0 build design; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks four units:
[378-simulator-fonts-animations-storage-and-logs](../378-simulator-fonts-animations-storage-and-logs/spec.md)
AC-13, [374-abi-widget-storage-and-logs](../374-abi-widget-storage-and-logs/spec.md)
AC-14 and [128-firmware-wasm-runtime](../128-firmware-wasm-runtime/spec.md)
AC-10 (each by AC-10), and
[375-firmware-fonts-and-host-animations](../375-firmware-fonts-and-host-animations/spec.md)
AC-10 (by AC-10, applying once 384 is built). Specs 378, 374 and 128 are
built, so their marks are plain and this spec's build carries out the amended
text. Spec 375 is not built: this spec's build adds the two scenes to `SCENES`
and `tools/hil/board.json`, and 375's build then counts the scenes it finds
(the ten of 384 plus its three) and updates the counts its AC-10 states.
Class: product. Domain: widget (five sensitive paths, all under `tools/hil/`:
`tools/hil/board.json` and four test files of `tools/hil/test/`; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 4 ("One ABI, three hosts"; "Geometry is configuration"; "Checks
arrive with the layer") and 6 (no built-in widget uses an ABI addition until
both hosts have merged), and its planned child `builtin-image-widget`;
[product spec](../../docs/product-spec.md) sections 3.2 (retained layers, the
declared update rate, the per-call budget), 5.3 (the backend transcodes at the
placement's size, the board only blits), 7.4 (the `image-asset` picker), 10
(the manifest's fields), 11 (image or gif) and 13 (identical frames in every
host); [design-tree](../../docs/design-tree.md) R3.Q5 (manifest with JSON
Schema config, config per placement);
[spec 216](../216-first-builtin-widget/spec.md) (the first built-in widget:
the manifest's checks, the `manifest` command and the form of a built-in
widget's scenes, which this spec uses and does not change);
[spec 349](../349-backend-assets/spec.md) AC-2, AC-11, AC-14 and AC-15 (the
`ImageAsset` a stored config holds, the `ImageFrames` the board's config holds
in its place, the three fits, and the keyword `x-picker`);
[spec 376](../376-firmware-assets/spec.md) (the board keeps the frames and
`draw_image` blits them by name);
[spec 379](../379-web-assets-and-pickers/spec.md) AC-8 and AC-14 (the picker's
field, and the preview's scene given the frames the board would get);
[ADR 0017](../../docs/decisions/0017-widget-abi-v0-shape.md) and
[ADR 0019](../../docs/decisions/0019-wasm-execution-mode.md).

## 1. Goal

Milestone 4 gives a user pictures on the panel. The backend already keeps
uploads and transcodes them to raw frames at a placement's size and fit, the
board already stores those frames and blits them by name, and the web app
already has the `image-asset` picker. What is missing is the widget that a
user places. This spec adds it: the crate `widgets/image/` on the Rust SDK.

- The widget shows the image its config names. A still is drawn once. A gif
  is played in a loop at its own frame delays, as closely as updates at 30 Hz
  allow.
- It scales nothing and holds no pixels. The frames it is given are already
  the layer's size, cut or padded by the fit the user chose in the picker, so
  a draw is one `draw_image` call.
- It has a manifest, `widgets/image/manifest.json`, whose config schema has
  one property, the image, with the `image-asset` picker.
- Two conformance scenes with golden frames fix what it draws, and the Rust
  test host, the browser engine and the firmware's host build are tested
  against them.
- Its module is in the firmware image and in the web app's module table
  beside the clock, so a screen that places it runs on the board and in the
  editor's preview.

The spike's image module (`widgets/spike-image/`) stays the test module it is.

## 2. Out of scope

- **Uploading, transcoding, the fits, the cap and the budget**: spec 349.
  **Storing frames on the board and `draw_image`**: spec 376. **The asset
  library, the picker's field and resolving a draft for the preview**: spec
  379. None of their code or criteria changes.
- **A new host import and a new ABI version.** The widget uses imports of ABI
  0.1 only, and `docs/widget-abi.md` keeps its version.
- **A rate that depends on the config.** The ABI's declarations are constant
  (section 5), so the module declares one rate. Changing that is an ABI
  addition, three children by the design's section 6, and no part of this
  issue.
- **More config than the image**: a background colour, a playback speed, a
  play-once switch, a position inside the layer. The fit is part of the
  picker's value, not a member of its own.
- **The gif on the rig, and the load check on the built-in widgets**:
  `hil-text-and-image-screen`. This spec adds no HIL test. Under
  `tools/hil/` it changes the scene list of `tools/hil/board.json` (AC-10)
  and the four unit-test files there that pin what AC-10 and AC-11 change
  (section 4).
- **The plain text widget**: `builtin-text-widget`.
- **The AssemblyScript SDK** (`sdk-assemblyscript`): AC-7's function is added
  to the Rust SDK only.

## 3. Acceptance criteria

Terms. *The widget* is the crate in `widgets/image/` and its module
`image.wasm`. *The layer* is the placement's layer, `W` by `H`. *The value* is
the member `image` of the placement's config. *`ImageAsset`* and
*`ImageFrames`* are spec 349 AC-2's types. *The no-image state* is AC-4's.

**The config**

- AC-1. **The value the widget reads.** The widget reads its config once, in
  `pn_init`. Its one member is `image`, and what a host gives a placement for
  it is an `ImageFrames` (spec 349 AC-2, spec 379 AC-14). The widget reads
  three of its members:

  | Member | Accepted | Otherwise |
  |---|---|---|
  | `name` | a string of 1 to 64 bytes | the widget has no image |
  | `frames` | an integer 1 to 512 | 1 |
  | `delays_ms` | an array of 1 to `frames` integers, each 20 to 60000 | the image is a still showing frame 0 |

  It does not read `width` or `height`: the frames are the layer's size by
  how they were made, and a blit clips. Given the config `{}`, a config
  without `image`, an `image` that is not an object, or an `ImageAsset` that
  no host resolved (it has `asset` and no `name`), then the widget has no
  image. Given a config longer than 4096 bytes, or one the SDK's reader
  cannot read, then the widget has no image. No config makes the widget trap.
  A unit test of the crate checks each row and each of these cases through
  the function that parses the config.

- AC-2. **Which frame is shown.** With `n` the frame count, `L` the length of
  `delays_ms`, and frame `i` shown for `d(i) = delays_ms[i mod L]`
  milliseconds (spec 349 AC-2), the loop lasts `D`, the sum of `d(0)` to
  `d(n - 1)`. At tick `t` the elapsed time is `e = (t * 50 / 3) mod D`, the
  division an integer division (a tick is a sixtieth of a second), and the
  frame is the least `i` for which `d(0) + … + d(i)` is greater than `e`.
  The frame is a function of the tick alone: it depends on no wall clock, no
  random number and no state of the instance, so two placements of one gif
  show the same frame, and an instance the board replaced (spec 128 AC-8)
  continues where the tick is. A still's frame is 0 at every tick. Given
  these values, then:

  | `frames` | `delays_ms` | Tick: frame |
  |---|---|---|
  | 3 | `[100, 200]` | 0: 0; 4: 0; 6: 1; 16: 1; 18: 2; 22: 2; 24: 0; 30: 1 |
  | 5 | `[20]` | 0: 0; 2: 1; 4: 3; 6: 0; 8: 1 |
  | 2 | `[60000]` | 0: 0; 3598: 0; 3600: 1; 7200: 0 |
  | 1 | `[]` | every tick: 0 |

  The second row is a gif faster than the widget is updated: frames 2 and 4
  are never drawn, and the loop keeps its length. A unit test checks the
  table through the function that computes the frame, and that the function
  gives no arithmetic overflow at tick `2^53`.

**The module**

- AC-3. **Drawing.** `pn_init` reads the config and draws frame 0. A draw of
  frame `f` is the one call `draw_image(name, f, 0, 0)`; the widget makes no
  other draw call for an image, so every pixel of the layer the frame does
  not cover keeps the layer's initial value. `pn_update(t)` draws the frame
  AC-2 gives for `t` when it differs from the frame the instance last drew,
  and otherwise calls no import. So a still is drawn when its data changes
  and never again: its `pn_update` calls no import at any tick. An update
  does at most one pass over the delays and at most one draw. Unit tests of
  the crate check, through the function that decides it, that a still's
  update draws nothing, that a gif's update with an unchanged frame draws
  nothing, and that a gif's update at each tick of AC-2's first two rows
  draws the frame the table gives or nothing.

- AC-4. **The no-image state.** Given a widget with no image (AC-1), then
  `pn_init` draws the no-image state and no update draws. Given a
  `draw_image` call that returns another value than 0 (the host has no asset
  of that name, or not that frame), then the widget draws the no-image state
  in its place, and goes on as AC-3 says, so a later frame that the host has
  is drawn over it. What the no-image state shows is the UI design's (section
  7): it is drawn with draw calls of ABI 0.1 alone, sets every pixel of the
  layer, and depends only on the layer's size.

- AC-5. **Declarations.** The widget is a `no_std` crate on
  `panelator-widget` with `#![forbid(unsafe_code)]`, under the workspace's
  lints, and depends on no other crate outside its tests. Its package is
  named `image-widget` and its module is built to
  `target/widgets/image.wasm`. The module declares ABI 0.1, an update rate
  of 30 Hz and the size 64 by 32, imports only functions the ABI's import
  table marks 0.1, passes the test host's load checks with the memory limits
  of `.cargo/config.toml`, and is at most 64 KiB.

**The manifest**

- AC-6. **The widget's manifest.** `widgets/image/manifest.json` is:

  | Field | Value |
  |---|---|
  | `namespace`, `name` | `panelator`, `image` |
  | `version` | the crate's version (`0.1.0`) |
  | `license` | the crate's licence (`Apache-2.0`) |
  | `abi` | `0.1` |
  | `size` | `min` 8 by 8, `default` 64 by 32, `max` 4096 by 4096, `resizable` true |
  | `update_hz` | 30 |
  | `feeds`, `events` | empty |
  | `storage_bytes` | 0 |
  | `config_schema` | below |
  | `config_ui` | absent |

  `config_schema` is a draft 2020-12 schema of an object with
  `additionalProperties: false`, no `required`, a `title` and a
  `description`, and the one property `image`: `"type": "object"`,
  `"x-picker": "image-asset"`, a `title` and a `description` a form can
  show, and no other keyword, so that the form of spec 379 AC-8 gives it the
  picker's field, and both an `ImageAsset` and an `ImageFrames` validate.
  Given the manifest, then:

  - (a) the tests spec 216 AC-9 added for every built-in manifest pass over
    it: it validates against `schemas/product/widget-manifest.schema.json`
    and its `config_schema` compiles
    (`tools/schema-types/test/builtin-manifests.test.ts`), and it parses as
    `panelator_wire::WidgetManifest` with no problem from
    `WidgetManifest::validate`
    (`backend/crates/wire/tests/builtin_manifests.rs`). `{}`, an
    `ImageAsset` under `image` and the config of every placement of AC-9's
    scenes validate against `config_schema`; the first test gains what it
    needs for that, the keyword `x-picker` allowed as the annotation it is;
  - (b) `panelator-test-host manifest` (spec 216 AC-10) exits 0 on the
    manifest and the module, and a test of the test host runs it;
  - (c) its `version` and `license` equal the crate's, and its
    `size.default` and `update_hz` equal what the crate declares: a test of
    the crate checks this.

**The SDK**

- AC-7. **A member that is an object.** `panelator-widget`'s `config` module
  gains `object(doc, key)`, which returns the bytes of the member `key` of
  the object `doc` when that member is an object, from its `{` to its
  matching `}`, and `None` when the key is missing, the member is of another
  type or the document is malformed. The bytes are a document the module's
  other readers take, so `config::str(config::object(doc, "image")?, "name",
  …)` reads a member of a member. A brace inside a string does not end the
  object. It allocates nothing and adds no import. Unit tests beside it
  cover a member that is an object, an object holding objects and arrays, a
  string holding `}` and an escaped quote, a member of another type, a
  missing key and a truncated document. `sdk/rust/panelator-widget/README.md`
  names the function where it lists the config readers.

**The frames**

- AC-8. **The suite's assets.** `sdk/conformance/assets/` gains four files of
  raw RGB in the form of the ABI document's "Assets", each pixel given by its
  column `x`, its row `y` and its frame `f`, from 0:

  | File | Width, height, frames | Pixel `(R, G, B)` |
  |---|---|---|
  | `image-still-64x32.rgb` | 64, 32, 1 | `(x * 4, y * 8, 255 - x * 4)` |
  | `image-gif-64x32.rgb` | 64, 32, 3 | the still's pixel with its channels rotated left `f` places: `(R, G, B)`, `(G, B, R)`, `(B, R, G)` |
  | `image-still-8x8.rgb` | 8, 8, 1 | `(x * 32, y * 32, 255 - x * 32)` |
  | `image-gif-8x8.rgb` | 8, 8, 5 | `(f * 60, 255 - f * 60, (x + y) * 16)` |

  A test of the crate computes each file from its row and compares the
  bytes, so the frames rest on a stated picture and not only on a blessed
  image.

- AC-9. **The widget's scenes.** `sdk/conformance/scenes/` gains two scenes
  of `abi` `"0.1"` whose placements name the module `image`, each with start
  1798757998000 and `utc_offset_s` 3600, every placement with `z` 0, opacity
  255 and a seed of its own from 1:

  | Scene | Panel | Ticks | Assets (name, file) | Placements (position, size, `image`) and what they show |
  |---|---|---|---|---|
  | `image-default` | 128 by 64 | 0, 5, 6, 17, 18, 24 | `image-still-64x32-contain`, `image-still-64x32.rgb`; `image-gif-64x32-cover`, `image-gif-64x32.rgb` | (0, 0), 64 by 32, the `ImageFrames` of the still (`frames` 1, `delays_ms` `[]`): the still at every tick; (64, 0), 64 by 32, the `ImageFrames` of the gif (`frames` 3, `delays_ms` `[100, 200]`): frame 0 at ticks 0 and 5, frame 1 at 6 and 17, frame 2 at 18, frame 0 at 24; (0, 32), 64 by 32, no config: the no-image state; (64, 32), 64 by 32, `{"asset":"6f1c1c2e-5a0b-4f0e-9d52-0c7a4f7f2b11","fit":"cover"}`: the no-image state |
  | `image-minimum` | 32 by 8 | 0, 2, 4, 6 | `image-still-8x8-stretch`, `image-still-8x8.rgb`; `image-gif-8x8-contain`, `image-gif-8x8.rgb` | (0, 0), 8 by 8, the `ImageFrames` of the still: the still; (8, 0), 8 by 8, the `ImageFrames` of the gif (`frames` 5, `delays_ms` `[20]`): frames 0, 1, 3 and 0 at the four ticks; (16, 0), 8 by 8, no config: the no-image state; (24, 0), 8 by 8, an `ImageFrames` named `image-missing-8x8-contain` with `frames` 1, an asset the scene does not have: the no-image state |

  An `ImageFrames` here has all five members of spec 349 AC-2, its `width`
  and `height` the placement's. The suite's `README.md` lists the two scenes
  and the four files, and its count of scenes is two more than before. The
  wire crate's test `conformance_scene_configs`
  (`backend/crates/wire/src/canonical.rs`), which reads every scene, gains
  the expected canonical text of each of these placements' configs. A unit
  test of the crate checks, for each placement above and each captured
  tick, what AC-1 reads and the frame AC-2 gives.

- AC-10. Amended by [536-hil-unit-tests-independent-of-boot-length](../536-hil-unit-tests-independent-of-boot-length/spec.md) AC-3: the settled-link test counts its `D` (15 000) and its bounds from the link's first sample, so its `D` no longer follows the fake boot's frame lines. **Golden frames in three hosts.** `sdk/conformance/golden/` holds
  the frames of the two scenes in the suite's form, written with
  `PANELATOR_BLESS=1` as the suite's `README.md` says. Given the built
  modules, then:

  - the test host has one golden test per scene, its consistency test covers
    both, and its load test's module list has `image`;
  - the browser engine's Node test (`web/simulator/src/conformance.test.ts`)
    runs the two scenes with `image.wasm` as it runs the clock's, against
    the same golden files: it runs every scene of the suite, two more than
    the fourteen that
    [spec 378](../378-simulator-fonts-animations-storage-and-logs/spec.md)
    AC-13 counts. The Chromium test keeps its list, which has no built-in
    widget's scenes;
  - the firmware's scene list (`SCENES` in `firmware/scripts/gen_tables.py`)
    has the two scenes, so the firmware's host build runs them on the device
    runtime against the same golden files, their assets carried in the
    tables as the spike image's is. `expected.runtime.scenes` of
    `tools/hil/board.json` lists the same two scenes after the eight it
    holds, so the HIL test `golden-frames` has a hash for each frame of the
    run. The `conformance` timeout there stays 120 s *(agent's call,
    section 5)*;
  - the tests that pin the scene list follow it. With the eight scenes that
    `main` holds today, the run has ten scenes and 50 captured frames: the
    40 of the eight, and the six and the four of AC-9. Where the build of
    spec 375 has merged first, the counts are those found plus two scenes
    and ten frames. Given the change, then:
    - the firmware's host test `the_suite_gives_the_golden_frames`
      (`firmware/test/host/test_widget_host.c`) expects 50 golden lines and
      a last line that starts
      `panelator conformance scenes=10 frames=50 errors=0 ms=`, and its line
      buffer is longer if the lines no longer fit;
    - the HIL unit test "is configuration"
      (`tools/hil/test/runtime-suite.test.ts`) expects the ten names in
      `expected.runtime.scenes` and, unchanged, `conformance: 120`; the test
      after it expects `frameLines()` to give 50 lines;
    - the fake board's `conformanceLine` (`tools/hil/test/fakes.ts`) reads
      `scenes=10 frames=50` *(agent's call, section 5)*;
    - the HIL unit test "waits for a settled link before the SIGTERM"
      (`tools/hil/test/network.test.ts`) asserts what it asserts today, both
      bounds `D + 3000` and `D + 6000` included, with its `D` later by 50 ms
      for each frame line the fake boot gains: 20 500 for ten *(agent's
      call, section 5)*.

  The implementation PR's description shows each golden PNG enlarged and
  says what it shows.

**Where the module ships**

- AC-11. **The firmware image.** The firmware embeds `image.wasm` beside
  `clock.wasm`, in both execution modes' module lists, and its widget table
  has the row `panelator` / `image` / `0.1.0` from the manifest
  (`--widget image=…` beside the clock's, in `firmware/main/CMakeLists.txt`
  and `firmware/test/host/CMakeLists.txt`). `firmware/scripts/build.sh`
  copies the module where it copies the clock's, and the stub of
  `sdk/rust/build-widgets.sh` in `tools/hil/test/firmware-build.test.ts`,
  whose tests run the real `build.sh`, writes `image.wasm` beside the four
  modules it writes, so that the copy finds it. Given a config push whose
  placement names that widget, then the board creates the placement as it
  creates a clock's. `firmware/scripts/test_gen_tables.py` checks that two
  `--widget` arguments give two rows, each with its manifest's namespace,
  name and version and its module's name and byte length, and its module
  lists gain `image`. The frame-dump image's row
  `panelator-test` / `spike-image` (spec 376 AC-16) and the spike modules
  are unchanged.

- AC-12. **The web app's module table.** `MODULE_TABLE`
  (`web/src/entities/widget/model/modules.ts`) gains the row read from
  `widgets/image/manifest.json` with the file `image.wasm`, after the
  clock's, and `web/vite.config.ts` serves `target/widgets/image.wasm` as
  `sim/modules/image.wasm`. Given a draft with a
  placement of the image widget, then the editor's preview runs the module
  with the frames spec 379 AC-14 resolves. `modules.test.ts` beside the
  table expects both rows. The backend's catalogue needs no change: it
  serves every manifest under `widgets/`.

- AC-13. **The checks.** `sdk/rust/build-widgets.sh` builds the widget to
  `target/widgets/image.wasm` with the size check of the other modules, and
  `sdk/rust/check.sh` lints the crate for `wasm32-unknown-unknown` beside
  them. Given the change, then `sdk/rust/check.sh`, `backend/check.sh`, the
  firmware's host check and `pnpm test` pass, with no change under .github/.
  The spike widgets, the clock, their scenes and their golden frames are
  byte for byte as before.

## 4. Interfaces and files

Five files this spec has the implementation change match the list of
sensitive paths, each by the glob of tools/hil/:

- `tools/hil/board.json` (AC-10): the two scenes in
  `expected.runtime.scenes`. Its `conformance` timeout does not change.
- `tools/hil/test/runtime-suite.test.ts` (AC-10): the `toEqual` of "is
  configuration" on the config's expected runtime, which lists the scenes,
  and `expect(frameLines()).toHaveLength(40)`, which becomes 50. Its
  assertion on `timeouts_s` stays as it is.
- `tools/hil/test/fakes.ts` (AC-10): the counts in `conformanceLine`.
- `tools/hil/test/network.test.ts` (AC-10): the `D` of "waits for a settled
  link before the SIGTERM".
- `tools/hil/test/firmware-build.test.ts` (AC-11): the modules its stub of
  the widget build writes.

Nothing else does: nothing under .github/, agents/ or tools/scheduler/
changes, and nothing else under tools/hil/ (no source of the harness, no
other test, no new test); the firmware files below lie in no wasm, net,
relay or provisioning directory; no Vitest config is added or changed; and
neither the root package.json nor pnpm-workspace.yaml changes.

New:

- `widgets/image/` — the crate (package `image-widget`, `cdylib` and
  `rlib`): its manifest, its sources and its tests (AC-1 to AC-6, AC-8,
  AC-9), with `serde_json` as a dev-dependency only.
- `sdk/conformance/assets/image-still-64x32.rgb`,
  `sdk/conformance/assets/image-gif-64x32.rgb`,
  `sdk/conformance/assets/image-still-8x8.rgb`,
  `sdk/conformance/assets/image-gif-8x8.rgb` (AC-8).
- `sdk/conformance/scenes/image-default.json`,
  `sdk/conformance/scenes/image-minimum.json`,
  `sdk/conformance/golden/image-default/`,
  `sdk/conformance/golden/image-minimum/` (AC-9, AC-10).

Changed:

- `Cargo.toml` (the member), `Cargo.lock`.
- `sdk/rust/panelator-widget/src/config.rs` (AC-7, with its unit tests),
  `sdk/rust/panelator-widget/README.md`.
- `sdk/rust/build-widgets.sh`, `sdk/rust/check.sh` (AC-13).
- `sdk/rust/test-host/tests/golden.rs` (the two scenes and the module in its
  lists and its table of declarations), `sdk/rust/test-host/tests/load.rs`
  (the module list), `sdk/rust/test-host/tests/manifest.rs` (AC-6 b).
- `sdk/conformance/README.md` (AC-9), and `docs/widget-abi.md` only where
  its conformance profile lists the suite's scenes, modules or asset files.
- `backend/crates/wire/src/canonical.rs` (the test
  `conformance_scene_configs`, AC-9).
- `tools/schema-types/test/builtin-manifests.test.ts` (AC-6 a).
- `web/simulator/src/conformance.test.ts` (AC-10).
- `web/src/entities/widget/model/modules.ts`,
  `web/src/entities/widget/model/modules.test.ts`, `web/vite.config.ts`
  (AC-12).
- `firmware/main/CMakeLists.txt`, `firmware/test/host/CMakeLists.txt`,
  `firmware/scripts/build.sh`, `firmware/scripts/gen_tables.py`,
  `firmware/scripts/test_gen_tables.py` (AC-10, AC-11).
- `firmware/test/host/test_screen_scene.c` (AC-11: the host test
  `the_clock_and_the_image_widget_are_in_the_table` checks that
  `pn_builtin_count` is 2 and identifies the clock and image rows; it links
  `pn_tables`, which the host build generates with the second `--widget`
  argument).
- `firmware/test/host/test_widget_host.c` (AC-10: the count of golden lines,
  the conformance line and, if needed, the size of its line buffer).
- `firmware/README.md`, where it counts and names the scenes of the board's
  conformance run ("the eight scenes of the suite", AC-10).
- `tools/hil/board.json`, `tools/hil/test/runtime-suite.test.ts`,
  `tools/hil/test/fakes.ts`, `tools/hil/test/network.test.ts` (AC-10) and
  `tools/hil/test/firmware-build.test.ts` (AC-11), as the list at the head
  of this section says.

The tests that pin what changes, found by searching for the module and scene
lists: the test files above each hold a list of modules or scenes, or the
one-row expectation of the module table, that this spec lengthens. The test
that spec 378 AC-13 describes is the engine's Node conformance test, listed
above. The
backend's catalogue test (`catalogue` in the server crate's API tests) counts
the manifests under `widgets/` itself and needs no change, and the wire
crate's test of the built-in manifests reads every manifest and needs none.

The HIL unit tests read the files this spec changes: `loadConfig()` in the
fakes reads the real board.json, the fake board's frame lines are one for
each golden frame of the scenes it lists, and the build tests run the real
`firmware/scripts/build.sh`. A search of every test for the scene list, for `scenes=8`,
`frames=40`, `toHaveLength(40)` and `conformance: 120`, and for the module
lists that name `clock` found the five files above and
`firmware/test/host/test_widget_host.c`. A later search of the firmware for
`pn_builtin_count` found `firmware/test/host/test_screen_scene.c`, which
AC-11's second row changes. The spec stage also ran the HIL unit
tests on `main`'s tree with the two names added to board.json (over stand-in
golden files of six and four frames) and the build script copying
image.wasm:
tests failed in three files, runtime-suite.test.ts (the two assertions
above), firmware-build.test.ts (every test that runs the build, the copy
finding no image.wasm) and network.test.ts (the one test above, its
SIGTERM at 22 700 ms against a lower bound of 23 000), and the other
twenty-four files passed. With the stub writing image.wasm and `D` at
20 500, only the two assertions of runtime-suite.test.ts failed. That run
is the reason for the list, not evidence about the built tree: `pnpm test`
on the implementation carries it. The other HIL tests that name a module or
a build file need no change: workflows.test.ts pins CI's artifact of the
three spike modules and the workflows' steps, which stay, and
firmware-wasm.test.ts reads other lines of the firmware's CMake files.

Public Rust interface: `panelator_widget::config::object` (AC-7). In the
crate, names fixed and signatures as the implementation needs: `Settings` and
`Settings::parse` (a config document's bytes to what AC-1 reads) and
`frame_at` (the settings and a tick to AC-2's frame).

## 5. Design notes *(agent's calls)*

- **One module, declared at 30 Hz.** The brief asks for a still on data
  change only and a gif at up to 30 Hz. The ABI's declarations are constant
  and call no import, so a module cannot read its config before it states
  its rate, and one widget cannot declare 0 for a still and 30 for a gif.
  Two widgets would split what product spec 11 lists as one, "image or gif",
  and would make a user pick the widget by the file's type. So the module
  declares 30 Hz, and what the brief wants of a still holds for its drawing:
  it is drawn once, when its data arrives, and its updates call no import.
  The cost is an empty call into the module thirty times a second.
- **The frame is a function of the tick.** `pn_init` is given no tick, and
  the board replaces an instance that overran, so a gif that counted its own
  updates would restart from frame 0 after a replacement and would drift
  from a second placement of the same gif. Computing the frame from the tick
  needs no state, and makes the golden frames a statement about the tick.
  The wall clock is not used: it steps when the board's time is set.
- **A fast gif drops frames.** Delays go down to 20 ms and an update comes
  every 33 ms. Showing every frame would slow the gif; taking the frame the
  elapsed time falls in keeps its length, which is what the brief's "up to
  30 Hz" asks.
- **The config schema says only "an object with the picker".** The stored
  config holds an `ImageAsset` and the board's config an `ImageFrames`; the
  backend checks the first itself (spec 349 AC-14) and makes the second.
  Constraining the property to either would refuse the other, and a keyword
  the generated form cannot honour would send the field to the raw editor
  (spec 379 AC-8).
- **Lenient reading.** A host hands the config over unchecked, so each
  member that does not fit falls back by itself: without a name there is
  nothing to draw, without a usable frame count or delays there is still a
  first frame.
- **Sizes.** The minimum, 8 by 8, is the smallest picture that is still an
  icon. The default, 64 by 32, is the clock's, so a new placement is easy to
  see and to grab. The maximum is the ABI's bound on a layer, 4096 by 4096:
  an image is the one built-in widget a user may want over the whole of any
  panel, and a smaller number would be some panel's geometry. What a board
  can hold is checked where it is known, at apply (spec 349 AC-15) and on
  the board.
- **The package is `image-widget`.** A workspace member named `image` would
  share its name with the crates.io crate the backend's transcoder uses,
  which makes `cargo -p image` ambiguous the day a member of the root
  workspace depends on it. The widget's name, its directory and its module
  file are `image`.
- **Formula assets.** The suite's pictures are stated by formula so that a
  test, not only a blessed PNG, says what the frames hold, and each frame of
  a gif differs in every pixel from the one before, so a wrong frame cannot
  pass.
- **The `conformance` timeout stays 120 s** *(agent's call)*. No build
  stage can time the board's run, so the value is fixed here. The two scenes
  run to ticks 24 and 6 and capture ten frames, on four small layers each,
  beside scenes that run to ticks 180, 256, 500 and 599. The dev-logs give
  3.7 s to 9.5 s on the board for the run of the four spike scenes (31
  frames), and the clock's four scenes were added without raising the
  timeout. So the run stays far inside 120 s, the HIL test's assertion on
  `timeouts_s` keeps its values, and spec 375 AC-10's "stays 120 s" holds
  whichever of the two specs is built first.
- **The fake board's conformance line follows the scenes** *(agent's call)*.
  No test compares the counts of `conformanceLine` with the config: the test
  `golden-frames` reads only `errors` there. The fake board's frame lines are
  already derived from board.json, though, so a line that says `frames=40`
  after fifty frame lines would describe a board that does not exist, and
  the next reader of a failing run would be misled. The line changes with
  the list, as spec 375 has it change for its own scenes.
- **The settled-link test moves its `D`, not its bounds** *(agent's call)*.
  The fake serial line advances the fake clock by 50 ms for each line it
  gives, so ten more frame lines make the fake boot 500 ms longer and shift
  the harness's link samples against the instant `D` at which the test's
  probe stops retransmitting. The settle window then falls under the limit a
  sample earlier than the test's lower bound allows. The harness is right
  and its sources do not change; the test's script is tied to the boot's
  length. Moving `D` by the same 500 ms puts the samples where they were, so
  the test says what it said. Loosening the bound would weaken it.
- **No ADR.** Nothing here is costly to reverse: the config's shape is spec
  349's, and the frame rule can change with a new version of the widget.

## 6. Verification

- Tests carry AC-1 to AC-10: the crate's unit tests and the SDK's, the test
  host's golden, consistency, load and manifest tests (all run by
  `sdk/rust/check.sh`, a CI job), the wire crate's tests (run by
  `backend/check.sh`, a CI job), and the manifest test, the engine's
  conformance test and the HIL unit tests of AC-10's last bullet (run by
  `pnpm test`, CI's required `test` check).
- AC-11 is carried by `firmware/scripts/test_gen_tables.py` and by the
  firmware's host build running the two scenes
  (`the_suite_gives_the_golden_frames`, AC-10), both in CI's firmware host
  job, and by `tools/hil/test/firmware-build.test.ts`, which runs the real
  `build.sh` (run by `pnpm test`); the on-device proof is
  `hil-text-and-image-screen`'s.
- AC-12 is carried by `modules.test.ts` (run by `pnpm test`).
- The review checks by reading: that the list of changed files it is handed
  holds no path under .github/ or agents/, no path under tools/hil/ but the
  five that section 4 names, no path under
  `widgets/spike-image/`, `widgets/spike-clock/`, `widgets/spike-scroll/` or
  `widgets/clock/`, and no existing file under `sdk/conformance/golden/`
  (AC-13); that the manifest is AC-6's table; and that the PR's description
  shows the golden frames (AC-10).
- The implement stage, once, before its last commit: it changes `update_hz`
  in the manifest by hand and sees AC-6 (b)'s test fail, and changes one
  delay of a scene and sees that scene's golden test fail, restoring each.
  It reports both in the PR's description; no criterion rests on that report.

## 7. UI design

Screens: image-default, image-minimum

The pictures are the user's; the design fixes what the widget shows when it
has none, and judges that a still and a gif read well at both sizes. Each
screen shows layers as raw pixels, one square per LED, enlarged, with no
emulated LED look, once on black and once over a busy image.

- `image-default`: the 64 by 32 layer. States: `still` (AC-8's 64 by 32
  still), `gif` (the three frames of AC-8's gif side by side, in order, each
  labelled with the ticks at which AC-9 shows it) and `no-image`.
- `image-minimum`: the 8 by 8 layer. States: `still`, `gif` (the frames 0, 1
  and 3 that AC-9's ticks show) and `no-image`.

Flow: there is none between screens. `still` and `gif` are what a placement
shows once the picker has a value and the frames have arrived; `no-image` is
what it shows before that, when the asset was deleted, and when the board
could not store the frames.

Artifacts: one catalogue story per screen and state in the spec's `design/`,
drawn from the files of AC-8, and `design/flow.md`, which gives the rule for
the no-image state at any layer size from 8 by 8 to the largest (what is
drawn, where, and every colour as `0xRRGGBBAA`); the implementation takes
those values.

Component mapping: the stories use the raw-pixel layer view of spec 216's
design; nothing in `web/` is designed here. The picker's field and the
editor's preview are spec 379's design and are not redrawn.

Interaction notes: the widget takes no input. Bounds the design keeps:

- only draw calls of ABI 0.1, at most eight for the no-image state, and no
  text that the 8 by 8 layer cannot hold;
- the no-image state sets every pixel of the layer (transparent counts), is
  the same at every tick, and is told apart from a black picture where the
  layer is large enough to show a mark. It may be wholly transparent at
  sizes where a mark would not read; the design says from which size it is
  not;
- nothing is drawn over or around a picture: a still and a gif are the
  frames alone (AC-3).

## 8. Open decisions

None.
