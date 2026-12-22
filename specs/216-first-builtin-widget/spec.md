# 216. The built-in clock widget, with its manifest, config schema and golden frames

Status: written 2026-12-10 for issue #438, the planned child
`first-builtin-widget` of the v0 build design; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks five units of
[107-widget-abi-and-rust-sdk](../107-widget-abi-and-rust-sdk/spec.md): AC-1
and AC-4 (by AC-11), AC-11 and AC-12 (by AC-12) and AC-13 (by AC-10); and one
unit of [115-simulator-engine](../115-simulator-engine/spec.md): AC-11 (by
AC-13); and one unit of
[116-widget-abi-host-rules](../116-widget-abi-host-rules/spec.md): AC-10 (by
AC-13). The three specs are built (issues #430, #435 and #522 closed), so the marks are plain and this spec's
build carries out the amended text.
Class: product. Domain: widget (no sensitive path: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3, 4 ("One ABI, three hosts"; "Geometry is configuration"; "Checks
arrive with the layer") and 5 (the built-in widget of milestone 2 is the
clock), and its planned child `first-builtin-widget`;
[product spec](../../docs/product-spec.md) sections 3.2 (retained layers,
declared update rate), 3.3 (read config; current time and timezone), 7.2
(min, max and default size, resizable), 7.4 (forms generated from the
manifest's JSON Schema; the reserved custom UI field), 9.2 (Rust is the
language of the built-in widgets), 10 (the manifest's fields), 11 (clock,
configurable format and timezone) and 13 (identical frames in every host);
[design-tree](../../docs/design-tree.md) R3.Q5 (manifest with JSON Schema
config, config per placement) and R3.Q8 (the board has a timezone);
[spec 107](../107-widget-abi-and-rust-sdk/spec.md) (the ABI document, the
SDK, the test host, the conformance suite and the spike clock this widget
grows from); [spec 210](../210-screen-config-and-type-sharing/spec.md) AC-3
and AC-5 (the manifest's format and the placement-size check, which this spec
uses and does not define);
[spec 115](../115-simulator-engine/spec.md) AC-11 (the browser engine's
golden test); [ADR 0017](../../docs/decisions/0017-widget-abi-v0-shape.md)
and [ADR 0018](../../docs/decisions/0018-widget-abi-config-bytes-and-memory-ranges.md).

## 1. Goal

Milestone 2 needs one built-in widget a user can place, size and configure.
This spec adds it: the clock, a new crate `widgets/clock/` on the Rust SDK,
grown from the spike's clock.

- The clock shows the time and, when asked, the date, in a configurable
  format and timezone. It draws for whatever layer size it is given, from 25
  by 8 LEDs to 128 by 32, choosing a font and leaving out parts that do not
  fit by one fixed rule.
- It has a manifest, `widgets/clock/manifest.json`, with the fields of
  product spec 10, written to the format spec 210's Rust types own and
  checked against the schema they emit. The manifest carries the JSON Schema
  of the clock's config.
- A timezone other than the board's is named by its IANA name. The widget
  carries the rules of the listed zones itself, so every host shows the same
  frame and no host import is added.
- The ABI document gains what the manifest means for a module, and the test
  host gains a command that checks a module against its manifest.
- Four conformance scenes with golden frames fix what the clock draws, and
  the Rust test host and the browser engine are tested against them.

The spike clock (`widgets/spike-clock/`) stays as it is: the firmware's and
the simulator's tests and the spike's measurements are built on its frames.

## 2. Out of scope

- **The manifest's format, its schema and `WidgetManifest::validate`**: spec
  210. Nothing under `schemas/` changes, and the manifest's types and
  `WidgetManifest::validate` in `backend/crates/wire/src/` are as before; the
  wire crate's only source change is the expected text that its existing test
  of the conformance scenes' configs gains for the clock's scenes (AC-12).
- **The clock on the board.** Shipping the module in the firmware image and
  checking its frames on the device is `firmware-screen-config`; no file
  under `firmware/` changes, and the firmware's scene list keeps the spike
  scenes. The per-call budget on the board (`sdk/widget-budget.md`) is
  measured there; AC-8 keeps the clock's work per call low.
- **The editor.** Generating the config form from the schema, resizing
  within the manifest's sizes and showing the clock in the simulator page
  are `layout-editor`. The page `/simulator` and the Chromium conformance
  test (spec 115 AC-12, AC-14) are not changed.
- **Checking a placement's config against the config schema** in the backend
  (`backend-screen-store-and-relay`, as spec 210 section 2 says) and
  **marketplace validation** of a manifest against its module
  (`rest-of-v0`). The namespace `panelator` that the clock's manifest uses
  (AC-9) is to be reserved by whichever child builds namespaces.
- **A new host import, and a new ABI version.** The clock uses the imports of
  ABI 0.1 only. A host-side timezone database, a `timezone` picker type
  (product spec 7.4 names the picker types and has none for timezones) and a
  board timezone setting are not added.
- **Colours, fonts beyond the two of ABI 0.1, weekday or month names, and
  any locale.** The config is format and timezone (product spec 11).
- **The other four built-in widgets**: `rest-of-v0`.

## 3. Acceptance criteria

Terms. *The clock* is the crate `widgets/clock/` and its module `clock.wasm`.
*Font 1* and *font 2* are the ABI's Spleen 5x8 and Spleen 8x16; a *cell* is
5 by 8 or 8 by 16 LEDs. *The layer* is the placement's layer, whose size the
module reads through `layer_width` and `layer_height`. *The instant* is
`time_unix_ms` at the call. *The zone table* is AC-5's.

**The config**

- AC-1. **The config's members.** The clock reads its config once, in
  `pn_init`, as top-level members of the config document:

  | Member | Values | Default | Meaning |
  |---|---|---|---|
  | `hour_format` | `"24h"`, `"12h"` | `"24h"` | 24-hour time, or 12-hour time with an `AM` or `PM` marker |
  | `show_seconds` | boolean | `true` | whether the time shows seconds |
  | `show_date` | boolean | `true` | whether a date line is shown |
  | `date_format` | `"iso"`, `"dmy"`, `"mdy"` | `"iso"` | `2026-12-31`, `31.12.2026` or `12/31/2026` |
  | `timezone` | `"board"` or a zone name of the zone table | `"board"` | whose local time is shown |

  Given the config `{}`, then every member has its default. Given a member
  that is missing, of another type, or a value the table does not list (an
  unknown zone name included), then that member has its default and the
  others are read as written. Given a config longer than 256 bytes, or one
  the SDK's reader cannot read, then every member has its default. No config
  makes the clock trap.

- AC-2. **The texts.** With `local` the local date and time of the instant
  (AC-4):

  - the 24-hour time is `HH:MM`, or `HH:MM:SS` with seconds, each number two
    digits;
  - the 12-hour time is the hour 12, 1 to 11 (00:xx is `12:xx AM`, 12:xx is
    `12:xx PM`), written in two characters with a space before a one-digit
    hour, then `:MM` or `:MM:SS`, then a space and `AM` or `PM`: ` 9:05 PM`,
    `11:59:58 PM`. So a time text's width does not change with the time;
  - the date is ten characters: `YYYY-MM-DD`, `DD.MM.YYYY` or `MM/DD/YYYY`.

  Given the instant 2026-12-31T22:59:58Z and an offset of 3600 s, then the
  texts are `23:59:58`, `11:59:58 PM`, `2026-12-31`, `31.12.2026` and
  `12/31/2026`; two seconds later `00:00:00`, `12:00:00 AM` and `2027-01-01`;
  given 2027-01-01T20:05:00Z and offset 3600, the 12-hour time without
  seconds is ` 9:05 PM`.

- AC-3. **What is drawn at a given size.** The clock draws a *block*: the
  time on one line and, when shown, the date on a line below it in font 1.
  With `W` and `H` the layer's width and height, a block *fits* when `W` is
  at least the time's characters times the cell width of the time's font,
  and at least 50 when the date is shown, and `H` is at least the cell
  height of the time's font, plus 8 when the date is shown. The clock tries
  these contents in order, each with the time in font 2 and then in font 1,
  and draws the first that fits:

  1. everything the config asks for;
  2. the same without the date;
  3. the same without the date and the seconds;
  4. the same without the date, the seconds and the `AM` or `PM` marker
     (and its space).

  Given a layer in which nothing fits (smaller than 25 by 8), then content 4
  is drawn in font 1, clipped. The choice depends only on the config and the
  layer's size, never on the instant. Given these configs and layers, then:

  | Config | Layer | Time | Date |
  |---|---|---|---|
  | `{}` | 64 by 32 | font 2, `HH:MM:SS` | shown |
  | `{}` | 64 by 16 | font 1, `HH:MM:SS` | shown |
  | `{}` | 25 by 8 | font 1, `HH:MM` | not shown |
  | `{"hour_format":"12h"}` | 64 by 32 | font 1, with seconds and marker | shown |
  | `{"hour_format":"12h","show_seconds":false}` | 64 by 32 | font 2, with marker | shown |
  | `{"hour_format":"12h","show_date":false}` | 88 by 16 | font 2, with seconds and marker | not shown |
  | `{"hour_format":"12h"}` | 25 by 8 | font 1, `HH:MM`, no marker | not shown |
  | `{"show_seconds":false,"show_date":false}` | 40 by 16 | font 2, `HH:MM` | not shown |

  Where the block sits in the layer, and every colour, is the UI design's
  (section 6); in every layer where a block fits, all of the block's cells
  lie inside the layer.

**The timezone**

- AC-4. **Local time.** With `timezone` `"board"`, local time is the instant
  plus `time_utc_offset_s`, as the ABI document says. With a zone name, it
  is the instant plus the offset the zone table's rule for that zone gives
  at the instant; `time_utc_offset_s` is not used. Given the zone `UTC`,
  then the offset is 0.

- AC-5. **The zone table.** The clock carries, as generated Rust source
  `widgets/clock/src/zones.rs`, a table of zones in ascending order of
  name: `UTC`, and every zone name of the IANA tz database's `zone1970.tab`
  whose current rule describes it. A zone's *rule* is the POSIX TZ string
  in the footer of its TZif file (a standard offset, and where the zone has
  daylight saving time the second offset and the two `Mm.w.d/time`
  transitions), and the offset it gives at an instant is the one POSIX
  defines for that string, a transition time below 0 or above 24 hours
  included. A zone is left out when, at any full hour UTC from 2027-01-01 to
  2036-12-31, its rule gives another offset than its TZif data does (a zone
  whose changes the database tabulates year by year, as Gaza's). The
  file's header comment names the tz database release (2026a or later), the
  command that regenerates it, and the zones left out. Given the table,
  then:

  | Zone | Instant (UTC) | Offset in seconds |
  |---|---|---|
  | `Europe/Berlin` | 2027-03-28T00:59:59Z, then 01:00:00Z | 3600, then 7200 |
  | `Europe/Berlin` | 2027-10-31T00:59:59Z, then 01:00:00Z | 7200, then 3600 |
  | `America/New_York` | 2027-03-14T06:59:59Z, then 07:00:00Z | -18000, then -14400 |
  | `America/New_York` | 2027-11-07T05:59:59Z, then 06:00:00Z | -14400, then -18000 |
  | `Asia/Kolkata` | 2027-07-01T00:00:00Z | 19800 |
  | `Australia/Lord_Howe` | 2027-04-03T14:59:59Z, then 15:00:00Z | 39600, then 37800 |
  | `America/Nuuk` | 2027-03-28T00:59:59Z, then 01:00:00Z | -7200, then -3600 |
  | `Asia/Jerusalem` | 2027-03-25T23:59:59Z, then 2027-03-26T00:00:00Z | 7200, then 10800 |

  The table costs the module no host call: finding the config's zone
  happens once, in `pn_init`.

- AC-6. **The generator.** `widgets/clock/zonegen/` is a host-only member of
  the root workspace (package `clock-zonegen`) that depends on the clock
  crate. Given a zoneinfo directory (default `/usr/share/zoneinfo`) holding
  `zone1970.tab`, `tzdata.zi` and the zones' TZif files, when
  `cargo run -p clock-zonegen` runs, then it writes `zones.rs` as AC-5
  describes and prints the zones it left out. It evaluates each rule with
  the clock crate's own function for AC-5's comparison, so the table is
  checked by the code that reads it. Given two runs on the same directory,
  then the bytes are identical. No test and no check runs the generator
  against the machine's zoneinfo, whose release differs between machines:
  the committed table is the contract, and AC-5's vectors and AC-9's
  agreement test are what guard it.

**The module**

- AC-7. **Declarations.** The clock is a `no_std` crate on `panelator-widget`
  with `#![forbid(unsafe_code)]`, under the workspace's lints, and depends on
  no other crate outside its tests. Its module declares ABI 0.1, an update
  rate of 1 Hz and the size 64 by 32, imports only functions of the ABI's
  import table, passes the test host's load checks with the memory limits of
  `.cargo/config.toml`, and is at most 64 KiB.

- AC-8. **Drawing.** `pn_init` reads the config, chooses the content
  (AC-3) and draws the block for the instant. `pn_update` draws when a text
  it shows differs from the one it last drew, and otherwise makes no draw
  call: a clock without seconds draws once a minute. A draw sets the whole
  layer: every pixel the design does not colour is `0x00000000`, so the
  clock is readable over whatever lies under it only by what the design
  draws. A unit test of the crate checks, through the function that decides
  it, that an update with unchanged texts draws nothing.

**The manifest**

- AC-9. **The clock's manifest.** `widgets/clock/manifest.json` is:

  | Field | Value |
  |---|---|
  | `namespace`, `name` | `panelator`, `clock` |
  | `version` | the crate's version (`0.1.0`) |
  | `license` | the crate's licence (`Apache-2.0`) |
  | `abi` | `0.1` |
  | `size` | `min` 25 by 8, `default` 64 by 32, `max` 128 by 32, `resizable` true |
  | `update_hz` | 1 |
  | `feeds`, `events` | empty |
  | `storage_bytes` | 0 |
  | `config_schema` | AC-1 as a JSON Schema (below) |
  | `config_ui` | absent |

  `config_schema` is a draft 2020-12 schema of an object with
  `additionalProperties: false`, no `required`, and one property per member
  of AC-1 with its `type`, its `enum` (for `timezone`: `board`, then the
  zone table's names in the table's order), its `default`, a `title` and a
  `description` a form can show. Given the manifest, then:

  - (a) it validates against `schemas/product/widget-manifest.schema.json`,
    and its `config_schema` compiles as a draft 2020-12 schema against which
    `{}` and the config of every placement of the clock's scenes (AC-12)
    validate, bar the one written to be invalid: a new test,
    `tools/schema-types/test/builtin-manifests.test.ts`, run by `pnpm test`,
    checks this for every `widgets/*/manifest.json` with the Ajv validator
    that package already has;
  - (b) it parses as `panelator_wire::WidgetManifest` and
    `WidgetManifest::validate` returns no problem: a new test of the wire
    crate, `backend/crates/wire/tests/builtin_manifests.rs`, checks this for
    every `widgets/*/manifest.json`, and fails when there is none;
  - (c) its `timezone` enum equals `board` followed by the zone table's
    names, its `version` and `license` equal the crate's, and each
    property's `default` equals the default the widget uses: a test of the
    clock crate checks this.

- AC-10. Amended by [374-abi-widget-storage-and-logs](../374-abi-widget-storage-and-logs/spec.md) AC-9: the command also checks `storage_bytes`. **A module against its manifest.** The test host gains
  `panelator-test-host manifest <manifest.json> <module.wasm>`. Given a
  module that loads, when it runs, then it exits 0 when the manifest's `abi`
  is the version `pn_abi_version` states, its `update_hz` equals
  `pn_update_hz` and its `size.default` equals `pn_width` by `pn_height`,
  and otherwise exits 1 naming each field that differs with both values. It
  reads only those fields and does not validate the manifest (AC-9 does). A
  test of the test host runs the check on the clock's manifest and module,
  and on a manifest with a changed `update_hz`, which fails naming it.
  `sdk/rust/build-widgets.sh` also builds the clock, to
  `target/widgets/clock.wasm`, with the same size check as the spike
  modules, and `sdk/rust/check.sh` lints the clock crate for
  `wasm32-unknown-unknown` beside them. The spike modules get no manifest.

- AC-11. **The ABI document.** `docs/widget-abi.md` stays version 0.1: no
  import, export or rule of loading, stepping, drawing or composition
  changes, so no module and no host stops conforming and no host changes.
  It gains a heading "The manifest" that says:

  - a widget's manifest is a JSON file in the format of
    `schemas/product/widget-manifest.schema.json`, kept beside the module;
    a host of 0.1 does not read it;
  - a module and its manifest agree as AC-10 checks: the ABI version, the
    update rate, and the declared size, which is the manifest's default
    size;
  - a placement's layer may have any size the manifest's `size` allows (for
    a widget that is not resizable, the default size only); the module
    learns it from `layer_width` and `layer_height`, it does not change
    during the placement's life, and the module draws for the size it has;
  - the manifest's `config_schema` describes the config document; a host
    hands the config over without checking it against the schema, so a
    module treats a member that is missing or does not fit as its default
    and never traps on a config.

  The sentence of "Exports" that makes the four declarations the only
  declaration of rate and size points to that heading instead, and "Not in
  0.1" no longer lists the manifest file or placements of another size than
  the declared one. `sdk/rust/README.md` and the SDK's `README.md` say how a
  widget gets a manifest, reads its size and checks the two with AC-10's
  command.

**The frames**

- AC-12. **The clock's scenes.** `sdk/conformance/scenes/` gains four
  scenes whose placements name the module `clock` (the ABI document's
  conformance profile and the suite's `README.md` say a placement's module
  is any module's name and list the scenes), each with `utc_offset_s` 3600:

  | Scene | Panel | Start | Ticks | Placements (position, size, config) and what they show at the first tick |
  |---|---|---|---|---|
  | `clock-default` | 64 by 32 | 1798757998000 | 0, 60, 120 | (0, 0), 64 by 32, `{}`: `23:59:58`, `2026-12-31`; at tick 120 `00:00:00`, `2027-01-01` |
  | `clock-minimum` | 25 by 8 | 1798757998000 | 0, 120 | (0, 0), 25 by 8, `{}`: `23:59`; at tick 120 `00:00` |
  | `clock-formats` | 128 by 64 | 1798757998000 | 0, 120 | (0, 0), 64 by 32, `{"date_format":"mdy","hour_format":"12h","show_seconds":false}`: `11:59 PM` in font 2, `12/31/2026`; (64, 0), 64 by 32, `{"date_format":"dmy","hour_format":"12h"}`: `11:59:58 PM` in font 1, `31.12.2026`; (0, 32), 88 by 16, `{"hour_format":"12h","show_date":false}`: `11:59:58 PM` in font 2; (88, 32), 40 by 8, `{"show_date":false}`: `23:59:58` in font 1; (0, 48), 64 by 16, `{}`: `23:59:58` in font 1, `2026-12-31`; (64, 48), 40 by 16, `{"show_date":false,"show_seconds":false}`: `23:59` in font 2 |
  | `clock-zones` | 128 by 64 | 1805007598000 (2027-03-14T06:59:58Z) | 0, 120 | six placements of 64 by 16, at (0, 0), (64, 0), (0, 16), (64, 16), (0, 32) and (64, 32), each with only `timezone` set, to `board`: `07:59:58`; `UTC`: `06:59:58`; `America/New_York`: `01:59:58`, at tick 120 `03:00:00`; `Asia/Kolkata`: `12:29:58`; `Australia/Lord_Howe`: `17:59:58`; `Mars/Olympus` (the invalid one): as `board`. Each shows `2027-03-14` |

  Every placement has `z` 0, opacity 255 and a seed of its own from 1. A
  unit test of the clock crate checks, for each placement above and each
  captured tick, the content AC-3 chooses and the texts of AC-2 and AC-4,
  so that the frames rest on tested text and not only on a blessed image.
  The wire crate's test `conformance_scene_configs`
  (`backend/crates/wire/src/canonical.rs`, spec 210 AC-7), which reads every
  scene under `sdk/conformance/scenes/`, gains the expected canonical text of
  the config of each clock placement above, keyed so that the clock's
  placements with different configs each have their own text (for example
  by scene file and placement index, or by module and config), and passes
  over the eight scenes; the spike modules' expected texts are unchanged.

- AC-13. **Golden frames in two hosts.** `sdk/conformance/golden/` holds the
  frames of the four scenes in the suite's form (spec 107 AC-12), written
  with `PANELATOR_BLESS=1` as the suite's `README.md` says. That README's
  "Regenerating frames" section says the command writes `golden/<scene>/`
  for the eight scenes, the four spike scenes and the four clock scenes, and
  nothing else, in place of "the four scenes" that
  [spec 116](../116-widget-abi-host-rules/spec.md) AC-10 asks; the rest of
  that section, and the command itself, are unchanged. Given the built
  modules, when the test host's tests run, then one golden test per clock
  scene compares every frame with its PNG and hash, and the suite's
  consistency test covers the four scenes. Given the browser engine's Node
  test (`web/simulator/src/conformance.test.ts`), then it runs the four
  clock scenes with `clock.wasm` as it runs the spike scenes, and the frames
  are identical to the same golden files. The implementation PR's
  description shows each golden PNG enlarged and says what it shows.

- AC-14. **The checks.** Given the change, then `sdk/rust/check.sh`
  (rustfmt, clippy pedantic as errors on the host and for
  `wasm32-unknown-unknown`, cargo-deny, the widget build, nextest, with the
  clock and `clock-zonegen` as workspace members), `backend/check.sh` (with
  the wire crate's `conformance_scene_configs` over the clock's scenes,
  AC-12) and `pnpm test` pass, with no change under `.github/`. The spike widgets, their
  scenes and their golden frames are byte for byte as before.

## 4. Interfaces and files

No file this spec has the implementation change or add matches
`agents/sensitive-paths.txt`: nothing under `.github/`, `agents/`,
`tools/scheduler/`, `firmware/` or a `relay` directory changes, no Vitest
config is added or changed (the root config already includes
`tools/**/*.test.ts`, and the engine's own config already includes
`web/simulator/src/**/*.test.ts`), and neither the root `package.json` nor
`pnpm-workspace.yaml` changes.

New:

- `widgets/clock/` — the crate `clock` (`cdylib` and `rlib`): `Cargo.toml`,
  `manifest.json` (AC-9), `src/lib.rs` (the widget and its drawing),
  `src/settings.rs` (AC-1), `src/format.rs` (AC-2), `src/layout.rs` (AC-3),
  `src/zone.rs` (evaluating a rule, AC-4 and AC-5), `src/zones.rs`
  (generated, AC-5), and the unit tests of AC-1 to AC-5, AC-8, AC-9 (c) and
  AC-12 beside their modules or under `tests/`, with `serde_json` as a
  dev-dependency only.
- `widgets/clock/zonegen/` — the generator (AC-6): `Cargo.toml`,
  `src/main.rs`.
- `sdk/conformance/scenes/clock-default.json`, `clock-minimum.json`,
  `clock-formats.json`, `clock-zones.json` and
  `sdk/conformance/golden/clock-default/`, `clock-minimum/`,
  `clock-formats/`, `clock-zones/` (AC-12, AC-13).
- `sdk/rust/test-host/tests/manifest.rs` (AC-10).
- `tools/schema-types/test/builtin-manifests.test.ts` (AC-9 a).
- `backend/crates/wire/tests/builtin_manifests.rs` (AC-9 b).

Changed:

- `Cargo.toml` (the two members), `Cargo.lock`.
- `sdk/rust/build-widgets.sh`, `sdk/rust/check.sh` (AC-10).
- `sdk/rust/test-host/src/main.rs`, `sdk/rust/test-host/src/tool.rs` (the
  `manifest` command), `sdk/rust/test-host/tests/golden.rs` (the clock's
  scenes and module in its lists).
- `docs/widget-abi.md` (AC-11, AC-12).
- `sdk/rust/README.md`, `sdk/rust/panelator-widget/README.md`,
  `sdk/conformance/README.md` (AC-11, AC-12).
- `web/simulator/src/conformance.test.ts` (AC-13).
- `backend/crates/wire/src/canonical.rs` (the test
  `conformance_scene_configs` gains the clock placements' expected config
  text, AC-12; spec 210 AC-7 already asks for every scene's configs, so no
  unit of spec 210 is marked).

Public Rust interface of the crate `clock` (names fixed, signatures as the
implementation needs): `Settings` and `Settings::parse` (a config document's
bytes to the members of AC-1); `Content` and `layout::choose` (settings and a
layer size to the font and the parts shown); `format::time` and
`format::date`; `zone::Rule` and `zone::offset_at` (a rule and an instant in
seconds to an offset in seconds); `zones::ZONES` (name and rule, in order)
and `zones::find`.

## 5. Design notes *(agent's calls)*

- **A new crate beside the spike clock.** The spike's frames are what the
  firmware, the browser engine and the spike's measurements are tested
  against; changing that module would move all of them. The built-in clock
  takes its code as a start and gets a name without `spike`.
- **A timezone is an IANA name, and the widget holds the rules.** The
  config value a user's screen stores should be the thing they mean
  (`America/New_York`), so that it stays right when the way it is resolved
  changes. A fixed offset in the config would be wrong for half the year
  wherever clocks change, and a POSIX TZ string is not something a form can
  ask a person for. Resolving the name in the host instead would need a new
  import and a timezone database in three hosts (the board has none, the
  browser has its own, the test host would need a third), and the three
  would disagree whenever their releases differ, against product spec 13's
  identical frames. Inside the module the table is the same bytes in every
  host. It costs about 5 KiB of names and 61 distinct rules (tz database
  2026f has 312 zones in `zone1970.tab`), well inside the module's 64 KiB.
  The price is that a zone's rule changes only with a new version of the
  widget, which for a built-in widget arrives with a firmware update.
  `zone1970.tab` is the database's own list for choosing a zone, one name
  per region that has kept the same time since 1970; aliases are left out.
- **Zones whose rule is not one rule are left out** rather than shown
  wrongly: a clock that is an hour off for a month is worse than a zone
  missing from the list, and the board's own timezone (`board`) still
  serves people there.
- **The enum is in the schema**, so the generated form of `layout-editor`
  needs no new picker type to offer the zones, and a config that validates
  names a zone the widget knows.
- **Content before size.** When the configured block does not fit in the
  large font, the clock first tries the small font and only then leaves
  parts out, so a user who asks for seconds gets them wherever they can be
  drawn; the date goes first because the time is what a clock is for.
- **Sizes.** The minimum, 25 by 8, is `HH:MM` in font 1, the least that is
  still a clock. The default, 64 by 32, is the spike clock's size and holds
  the default config in font 2. The maximum, 128 by 32, holds the widest
  block (88 by 24) with room to centre it; a larger layer would only add
  transparent pixels, and every layer costs memory and composition time on
  the board (`sdk/widget-budget.md`). None of the three is a panel's
  geometry.
- **The version stays 0.1.** The ABI document's rule bumps the minor for an
  addition to what a module may call or a host must do; the manifest is a
  file beside the module that no host of 0.1 reads, and layers of another
  size than the declared one were already what `layer_width` and
  `layer_height` report. A bump would make three hosts change for nothing.
- **The SDK crate needs no new function.** `config::read`, `config::str`
  and `config::bool` read every member of AC-1, and `layer::size` and
  `time::local` give the rest; what was missing for a manifest is the check
  of AC-10 and the documentation, and those are what this spec adds.
- **Two validations of the manifest.** Ajv checks it against the committed
  schema, which is what the issue asks; the wire crate's `validate` checks
  the rules a schema cannot state (sizes in order). Each test lives where
  its validator already is, so no workspace gains a dependency on the other.

## 6. Verification

- `sdk/rust/check.sh` passes, with the clock's unit tests, the four golden
  tests, the consistency test and `tests/manifest.rs`.
- `backend/check.sh` passes, with `builtin_manifests` and the wire crate's
  `conformance_scene_configs` reading the clock's four scenes (AC-12).
- `pnpm test` passes, with `builtin-manifests.test.ts` and the engine's
  conformance test over eight scenes. Changing `update_hz` in the manifest
  by hand makes AC-10's test fail; removing a zone from the manifest's enum
  makes AC-9 (c) fail; setting `size.default.width` above `size.max.width`
  makes AC-9 (b) fail; each is restored.
- `git diff --stat origin/main -- widgets/spike-clock widgets/spike-scroll
  widgets/spike-image sdk/conformance/golden/spike* sdk/conformance/scenes/spike*
  firmware .github` is empty (AC-14).
- The implementation PR's description shows the golden frames (AC-13) and
  names the tz database release of the committed table and the zones left
  out.

## 7. UI design

Screens: clock-default, clock-minimum

The design fixes how the clock looks on the layer; AC-3 fixes what it shows.
Each screen shows layers as raw pixels, one square per LED, enlarged, with
no emulated LED look (that is `layout-editor`), once on black and once over
a busy image, since a layer's undrawn pixels are transparent.

- `clock-default`: the 64 by 32 layer. States: `default` (config `{}`:
  `23:59:58` in font 2 over `2026-12-31`), `twelve-hour` (`11:59 PM` in font
  2 over `12/31/2026`) and `twelve-hour-seconds` (`11:59:58 PM` in font 1
  over `31.12.2026`, the block AC-3 gives when the large font does not fit).
- `clock-minimum`: the 25 by 8 layer showing `23:59`, the cells filling the
  layer exactly. States: `minimum`, and `one-line` (a 40 by 8 layer showing
  `23:59:58`), so the smallest sizes are judged for legibility.

`design/flow.md` gives the rule that places the block in a layer of any
size AC-3 accepts (which way spare width and height go, and the space
between the two lines when the height allows one), and every colour as
`0xRRGGBBAA`; the implementation takes those values. Bounds the design
keeps:

- only the two fonts of ABI 0.1 and the draw calls of its import table;
- at the exact fit (25 by 8, 64 by 24) every cell of the block is inside
  the layer, so nothing the design adds around the glyphs may be needed for
  the text to be read there;
- the time and the date are readable on black and over an image; what makes
  them so (an outline, a ground) is the design's, within at most ten
  `draw_text` calls a draw, the spike clock's count, since each costs the
  board time (`sdk/widget-budget.md`);
- no animation and no element that changes more often than the texts
  (AC-8), and no decoration that depends on the instant other than the
  texts.

The stories may approximate glyph shapes; cells, positions and colours are
binding, and the glyphs are the BDF files'. There is no interaction and no
flow between screens.

## 8. Open decisions

None.
