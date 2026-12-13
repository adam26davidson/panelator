# 242. The editor's `screenScene` and the board's mapping meet one set of shared screen-to-scene vectors

Status: written 2026-12-13 for issue #1030 (nothing checks that the web
editor's `screenScene` of spec 230 AC-4 maps a screen as the board's
portable function of spec 224 AC-8 does: spec 230's parity test builds the
scene for both engines from `screenScene` itself); a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended
[spec 230](../230-layout-editor/spec.md) AC-4 (AC-2 here), in its section 5
the titled paragraph "One mapping, tested by parity." (AC-5 here) and its
section 6 (AC-5 here), and
[spec 224](../224-firmware-screen-config/spec.md) AC-8 (AC-3 here). Both
specs are built (issues #441 and #440 closed), so the marks are plain, and
this spec's build carries out what they point to: it adds the vectors and
the two tests, and changes neither mapping.
Class: product. Domain: firmware (no sensitive path; section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("One ABI, three hosts"; "Rust types are the source of the
wire format"); [product spec](../../docs/product-spec.md) sections 12
(milestone 2: "web app edits and pushes it through the relay, simulator
parity") and 13 (the same module gives identical frames in every host);
[spec 230](../230-layout-editor/spec.md) AC-4 and AC-21 (the editor's
mapping and the parity test); [spec 224](../224-firmware-screen-config/spec.md)
AC-8 (the board's mapping) and AC-4 (the fixtures of `schemas/product/` as C
tables); [spec 210](../210-screen-config-and-type-sharing/spec.md) (the
screen config, and the fixtures that the wire crate emits in pairs, a
`screen-config-<stem>.json` and the `config-push-<stem>.cbor` the backend
sends for it); [ADR 0018](../../docs/decisions/0018-widget-abi-config-bytes-and-memory-ranges.md)
(the config bytes a widget reads); `sdk/conformance/README.md` (the config
vectors that every host checks its canonical form against, the model for
these vectors).

## 1. Goal

Milestone 2's "simulator parity" (product spec sections 12 and 13) means the
browser shows what the board shows. Two steps stand between a screen and a
frame: the mapping from the screen to a scene, and the engine that runs the
scene. Spec 230's parity test (AC-21) covers the second: it hands the same
scene to the Rust test host and to the browser engine. Both get that scene
from the editor's own `screenScene`, so a change to `screenScene` (`z`
written as 0, a wrong size, another config encoding) changes both sides
alike and passes. The board does not run `screenScene`: it runs
`wh_screen_build` (`firmware/components/wasm/wh_screen.c`, spec 224 AC-8) on
the config push the backend derived from the same screen. Nothing compares
the two mappings. The implement run of issue #441 showed it: `screenScene`
broken to write `z: 0` still passed parity at ticks 0, 60 and 120.

This spec adds one set of vectors, each a screen and a module table with the
scene both mappings must give, and two tests that read it:

- a web unit test runs `screenScene` on the screen as the API holds it
  (`schemas/product/fixtures/screen-config-<stem>.json`);
- a firmware host test decodes the config push the backend sends for that
  same screen (`schemas/product/fixtures/config-push-<stem>.cbor`) with the
  board's decoder and runs `wh_screen_build` on it.

So a change to either mapping, or to the backend's conversion between the
two fixtures, fails a test that names the case and the field. Spec 230's
section 6, whose example break for the parity test (`screenScene` dropping
`z`) is one that test cannot see, is corrected.

## 2. Out of scope

- **Changing either mapping.** `screenScene` and `wh_screen_build` already do
  what spec 230 AC-4 and spec 224 AC-8 ask, as far as reading them shows. If
  a vector the criteria below fix shows otherwise, the implementing run
  fixes `screenScene` (under `web/`) when the web test fails, and files a
  finding, rather than editing `firmware/components/wasm/`, when the
  firmware test fails (section 4).
- **The engines.** Spec 230 AC-21's parity test, its fixture and its ticks
  are unchanged; it keeps checking that the two engines agree on one scene.
- **The seed.** `screenScene` gives each placement a seed (its index plus
  1) for the conformance profile; the board's mapping of spec 224 AC-8 sets
  none, and the board takes its random sequence from its own source. The
  vectors do not compare it.
- **The module tables themselves.** Both the web app's `MODULE_TABLE`
  (spec 230 AC-3) and the board's built-in table (spec 224 AC-8) are read
  from `widgets/clock/manifest.json` at build time and have their own
  tests. Each vector carries its own table, so the cases can name a row
  that matches, one whose version differs and one that is absent.
- **Running both mappings in one process.** The web mapping is TypeScript,
  the board's C; a shared expected output read by a test on each side
  compares them without building either into the other's toolchain.
- **The panel check, the placement limit, the decoder's refusals.** These
  are the board's decision (`wh_screen_decide`, spec 224 AC-7) and the
  decoder's (spec 224 AC-4), tested there. The vectors use accepted screens
  only.

## 3. Acceptance criteria

- AC-1. **The vectors.** Given the file
  `sdk/conformance/screen-scene/vectors.json`, then it is one JSON object
  whose member `cases` is an array of cases, each an object with exactly
  these members:
  - `name`: a string, unique among the cases;
  - `screen`: a stem such that both
    `schemas/product/fixtures/screen-config-<stem>.json` and
    `schemas/product/fixtures/config-push-<stem>.cbor` exist (the wire
    crate emits them from one screen, spec 210);
  - `table`: an array of rows, each with `namespace`, `name`, `version` and
    `module` (a module's name without `.wasm`);
  - `panel`: `width` and `height`;
  - `placements`: the scene placements expected, in the screen's order,
    for the placements whose widget has a row, each with `module`, `x`,
    `y`, `width`, `height`, `z`, `opacity` and `config`, where `config` is
    the text of the config's bytes as a widget reads them (ADR 0018), the
    canonical form of `sdk/conformance/README.md`;
  - `missing`: the ids of the placements whose widget has no row, in the
    screen's order.

  It holds at least these three cases:
  - `every-widget-has-a-row`: screen `three-placements`; a table with one
    row for each of its widgets at its exact version (`example/gradient`
    0.2.0 as `fill-red`, `example/weather-ticker` 0.3.1-beta.1 as
    `fill-green`, `example/digital-clock` 1.0.0 as `fill-blue`); panel 128
    by 64; three placements: `fill-red` at (0, 0), 128 by 64, `z` -5;
    `fill-green` at (8, 4), 96 by 32, `z` 1; `fill-blue` at (64, 32), 64
    by 32, `z` 1; each `opacity` 255 and each `config` the text the
    fixture `config-push-three-placements.json` gives that placement
    (`{}`, the weather ticker's text with its non-ASCII letters, its `null`
    and its numbers `1.25`, `25.5` and `1e-7`, and
    `{"format":"12h","offset_minutes":90}`); `missing` empty.
  - `only-the-exact-version`: screen `three-placements`; a table of
    `example/gradient` 0.2.1 as `fill-red` and `example/weather-ticker`
    0.3.1-beta.1 as `fill-green`; one placement, `fill-green` as above;
    `missing` `["backdrop", "clock-2"]`.
  - `no-placements`: screen `empty`; an empty table; panel 64 by 32; no
    placements; `missing` empty.

  The README of `sdk/conformance/` gains a row for the file saying what it
  is and which two tests read it.

- AC-2. **The editor's mapping meets every case.** Given the vectors, when
  the web app's unit tests run, then a test reads every case and, for each,
  reads `screen-config-<stem>.json`, turns each row of `table` into a module
  table row (`namespace`, `name`, `version`, and `file` the row's `module`
  followed by `.wasm`), and runs `screenScene` (spec 230 AC-4) on the two.
  It requires that the result's `panel` equals the case's; that its
  placements are as many as the case's and, one by one in order, have the
  case's `module`, `x`, `y`, `width`, `height`, `z` and `opacity`, and a
  `config` whose bytes from the simulator's `canonicalConfig`, read as
  UTF-8, equal the case's `config`; and that its `missing` equals the
  case's. The test fails, rather than passes, when the file holds no case,
  when a case's `screen` names no `screen-config-<stem>.json`, or when a
  case's placements and missing ids together are not as many as the
  screen's placements.

- AC-3. **The board's mapping meets every case.** Given the vectors, when
  the firmware's host tests build, then the fixture tables of spec 224 AC-4
  also hold the cases: `firmware/scripts/gen_fixture_tables.py` reads the
  vectors and writes each case's name, its `config-push-<stem>.cbor` file
  name, its table, its panel, its placements (the config as its bytes and
  their length) and its missing ids, declared in
  `firmware/test/host/fixture_tables.h`. The generator exits non-zero and
  names the case when a case lacks a member of AC-1 or its `screen` names
  no `config-push-<stem>.cbor`, and
  `firmware/scripts/test_gen_fixture_tables.py` covers both refusals.
  When `test_screen_scene` runs, then for each case it decodes the push
  with `pc_msg_decode_config_push`, which accepts it, builds the scene with
  `wh_screen_build` and a `wh_builtin_t` table of the case's rows (each
  row's `module_name` the row's `module`, with no module bytes: the test
  builds the scene definition and creates no scene), and requires that the
  decoded panel equals the case's; that the scene's count equals the
  screen's placements; that its placements not marked `missing`, in order,
  are as many as the case's and have the case's `module` as
  `module_name`, its `x`, `y`, `width`, `height`, `z` and `opacity`, and
  config bytes equal, byte for byte and in length, to the case's `config`;
  and that the ids of the decoded placements marked `missing`, in order,
  equal the case's `missing`. The test fails, rather than passes, when the
  tables hold no case.

- AC-4. **A failure names the case and the field.** Given a mapping that
  differs from a case in one field, when either test of AC-2 and AC-3
  runs, then its failure message names the case's `name`, the
  placement's index or id, and the field (for example `z`, `config`,
  `missing`).

- AC-5. **Which test names which break.** Given the tests of this spec and
  spec 230 AC-21, then a change to how a screen becomes a scene on one side
  (`screenScene` writing `z` as 0, a size from the manifest instead of the
  placement, the config passed in another encoding; or the same in
  `wh_screen_build`) is named by the test of AC-2 or AC-3 for that side, in
  the case `every-widget-has-a-row`; and a change that reaches only one
  engine (the Rust test host given a different `utc_offset_s` than the
  browser) is named by the parity test of spec 230 AC-21. The parity test
  checks that the engines agree on one scene; the vectors check that the
  editor and the board build the same scene from one screen.

## 4. Interfaces and files

No path this spec changes or adds matches `agents/sensitive-paths.txt`:
`firmware/test/host/` and `firmware/scripts/` are outside
`firmware/**/wasm/**` and the other firmware globs, nothing is under
`backend/`, `tools/`, `agents/` or `.github/`, and no `vitest.config.*`, root
`package.json` or `pnpm-workspace.yaml` changes. The board's mapping in
`firmware/components/wasm/wh_screen.c` matches `firmware/**/wasm/**` and is
not changed (section 2). The emitted fixtures of `schemas/product/` are
read, not changed: the wire crate's committed-output test refuses any file
there that it does not write, which is why the vectors live under
`sdk/conformance/`.

Added:

- `sdk/conformance/screen-scene/vectors.json`: the vectors (AC-1).
- `web/src/entities/screen/model/scene.test.ts`: the test of AC-2 (the
  existing `screenScene` test in `operations.test.ts` may move here).

Changed:

- `sdk/conformance/README.md`: the row for the vectors (AC-1).
- `firmware/scripts/gen_fixture_tables.py`: reads the vectors (an option
  naming the file) and writes the cases (AC-3).
- `firmware/scripts/test_gen_fixture_tables.py`: the two refusals (AC-3).
- `firmware/test/host/fixture_tables.h`: the case's types and the table of
  cases (AC-3).
- `firmware/test/host/CMakeLists.txt`: the vectors as the generator's input
  and dependency (AC-3).
- `firmware/test/host/test_screen_scene.c`: the test of AC-3.
- `web/src/entities/screen/model/operations.test.ts`: only if its
  `screenScene` test moves to `scene.test.ts`.

Done in this spec's PR: the marks on
`specs/230-layout-editor/spec.md` (AC-4, section 5's titled paragraph "One
mapping, tested by parity.", section 6) and on
`specs/224-firmware-screen-config/spec.md` (AC-8), and this spec's bullet
in the `## Children` of `docs/designs/product-v0-build.md`.

Used as they are: `screenScene` (`web/src/entities/screen/model/scene.ts`),
`canonicalConfig` of `@panelator/simulator` (`web/simulator/src/config.ts`),
`wh_screen_build` and `wh_builtin_t`
(`firmware/components/wasm/include/wh_screen.h`),
`pc_msg_decode_config_push`, and the fixtures
`schemas/product/fixtures/screen-config-three-placements.json`,
`config-push-three-placements.cbor`, `screen-config-empty.json` and
`config-push-empty.cbor`.

## 5. Design notes *(agent's calls)*

- **Shared expected output, not one mapping called from both sides.** The
  board cannot run TypeScript and the browser has no reason to carry the
  firmware's C as WebAssembly for this one step. A file of cases that both
  sides' tests read is the pattern `sdk/conformance/config/vectors.json`
  already sets for the config's canonical form, and it adds no toolchain to
  either side.
- **Each side reads the screen in the form it really receives.** The editor
  holds the screen as the API returns it, configs as JSON values; the board
  receives the config push, configs as their canonical text, which the
  backend's `BoardScreen::from_screen_config` derives. The wire crate emits
  both from one value, so the vectors compare the whole path to the board
  (backend conversion, the board's decoder, `wh_screen_build`) with the
  editor's, and a drift in the conversion fails too.
- **The config is compared as the bytes a widget reads.** The editor's scene
  holds the config as a JSON value, which the engine turns into bytes with
  `canonicalConfig`; the board holds the bytes. Comparing the bytes is the
  only comparison that means the widget reads the same thing, and the
  weather ticker's config (non-ASCII text, `null`, a number in exponent
  form) is the case where two encodings would differ.
- **Negative and equal `z` in the case.** `z` -5, 1 and 1 make writing `z`
  as 0, or dropping a sign, fail on more than one placement, and the equal
  pair keeps the screen's order visible.
- **Under `sdk/conformance/`.** The emitted `schemas/product/` cannot hold a
  hand-written file, `firmware/test/host/fixtures/` is assembled as WAT by
  `firmware/scripts/check-host.sh`, and `web/` is the editor's own tree.
  The conformance suite is already the material shared by the board and the
  browser.

## 6. Verification

- `pnpm test` passes at the repository root (the web app's Vitest run holds
  AC-2), and `firmware/scripts/check-host.sh` passes (the host build,
  `ctest` with `test_screen_scene` and `gen_fixture_tables`: AC-3); their
  output is in the implementation's final message.
- The PR's description records four deliberate breaks, each made locally
  and reverted, with the failure message each gave: `screenScene` writing
  `z: 0` (AC-2 fails in `every-widget-has-a-row`); `screenScene` passing
  the config as its JSON text instead of its value (AC-2 fails on
  `config`); `wh_screen_build` writing `def->z = 0` (AC-3 fails in
  `every-widget-has-a-row`); and a case whose `screen` names a stem with no
  fixture (both tests refuse it). The `wh_screen_build` break is local only
  and not committed.
- The implementing machine needs what spec 224's host tests need (CMake, a
  C compiler, Python 3, the toolchain of `rust-toolchain.toml` with the
  `wasm32-unknown-unknown` target for `target/widgets/`).

## 7. Open decisions

None.
