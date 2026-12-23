# 210. Screen config and relay message types in Rust, emitted as JSON Schema, TypeScript types and CBOR fixtures

Status: written 2026-12-10 for issue #437, the planned child
`screen-config-and-type-sharing` of the v0 build design; a spec derived from
its parent design needs no maintainer approval (delivery-system design
section 11). It marks no other spec. Its wire-format choices are recorded in
[ADR 0027](../../docs/decisions/0027-wire-types-and-cbor-shape.md).
Class: product. Domain: backend (no sensitive path: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Rust types are the source of the wire format" from this
child on; "Geometry is configuration"; "Checks arrive with the layer") and
its planned child `screen-config-and-type-sharing`;
[product spec](../../docs/product-spec.md) sections 4 (CBOR messages; the
hello with firmware version and panel geometry; config push), 6 (type
sharing), 7.2 (free placement at LED granularity, z-order, config stored per
placement), 7.4 (the manifest's JSON Schema; the reserved custom UI field),
10 (the manifest's fields) and 13 (relay round-trips against fixtures from
`schemas/`; clippy pedantic, cargo-deny, nextest);
[design-tree](../../docs/design-tree.md) R3.Q4 (free placement, the LED is
the snap), R3.Q5 (manifest with JSON Schema config, config per placement,
reserved custom UI field), R4.Q10 (WebSocket over TLS, CBOR, hello with
firmware version and geometry), R5.Q3 (Rust source of truth with schemars,
CI checks committed schemas) and R9.Q3 (the manifest declares the ABI
version); [spec 107](../107-widget-abi-and-rust-sdk/spec.md) AC-2 (how the
ABI version is written), AC-4 (update rate 0 to 60) and AC-5 (z ties broken
by order); [ADR 0018](../../docs/decisions/0018-widget-abi-config-bytes-and-memory-ranges.md)
(a config's bytes are its RFC 8785 form; layer and panel limits);
[spec 111](../111-backend-workspace-and-relay-stub/spec.md) (the backend
workspace, `backend/check.sh`, milestone 1's traffic fixes no shape);
[ADR 0027](../../docs/decisions/0027-wire-types-and-cbor-shape.md).

## 1. Goal

Every value that crosses a boundary in milestone 2 gets one definition, in
Rust, from which everything else is produced and checked:

- A new backend crate, `backend/crates/wire/` (package `panelator-wire`),
  holds the types, annotated with `schemars`: the **screen config** (the
  JSON the web app edits and the backend stores), the **widget manifest**
  of product spec 10, and the two **relay message** families milestone 2
  needs: the board's **hello** (firmware version and panel geometry) and the
  backend's **config push** (the screen as the board runs it). It also holds
  the rules a type alone cannot state (unique placement ids, a placement
  inside its panel, a manifest's size constraints in order), the CBOR
  encoding and decoding of the relay messages, and the conversion of a
  screen config into a config push.
- An emitter writes the JSON Schema of each type, and a set of fixtures
  (JSON, and CBOR for the relay messages, accepted and rejected), into
  `schemas/product/`. Everything in that directory is the emitter's output,
  and a test in the crate fails `backend/check.sh`, and so CI's `test` job,
  when the committed files differ from what Rust emits.
- A small Node package, `tools/schema-types/`, generates the TypeScript
  types of `web/` from the committed schemas, and its test, run by
  `pnpm test`, fails when the committed TypeScript differs from what the
  schemas generate or when a fixture does not validate against its schema.
- Round-trip tests in the crate decode and re-encode every fixture.

The firmware's hand-written decoders, the screen store and the relay service
are siblings' work and build on what this spec commits.

## 2. Out of scope

- **The firmware's CBOR decoders and hello encoder**, LittleFS, applying a
  config, and what the board does with a config whose panel differs from its
  own: `firmware-screen-config`. This spec gives it the fixtures and the
  index it tests against (AC-9).
- **Storage, the HTTP API and the relay service** (Postgres, boards and
  their screens, sending a config push on apply and on reconnect, reading a
  hello): `backend-screen-store-and-relay`. The relay stub of spec 111 is
  not changed. Checking a placement's config against its widget's config
  schema needs a JSON Schema validator in the backend and the widget's
  manifest from the store, so it is that child's too; this spec checks a
  placement's size against a manifest (AC-5), which needs neither.
- **The clock's manifest and config schema**: `first-builtin-widget`, which
  writes them to the format defined here. The fixtures here use invented
  widgets and fix no namespace for built-in widgets.
- **The editor's use of the types** (forms, the simulator showing a draft):
  `layout-editor`. Nothing in `web/` uses the generated types yet beyond the
  re-export (AC-11).
- **The other relay families** of product spec 4 (asset push, feed update,
  live-edit patch, override, command, telemetry), an acknowledgement of a
  config push, board identity and claiming messages: `rest-of-v0` and
  `board-identity-and-claiming`, each adding its variants to the enums of
  AC-6 with schemas and fixtures by the rules here.
- **Data feeds, events and the key-value store themselves.** The manifest
  declares feed and event names and a storage size (product spec 10); what
  a feed is and how storage is capped are `rest-of-v0`.
- **Validating a manifest for the marketplace** (valid WASM, the module's
  own declarations agreeing with the manifest, an OSI-approved licence, the
  config schema being a valid JSON Schema; product spec 9.1) and ABI range
  enforcement (product spec 3.4): `rest-of-v0`.
- **Per-placement opacity, screen switching, rotation and transitions**
  (product spec 3.2, 8): a placement here is drawn opaque; a later spec adds
  fields by the rules of AC-1.

## 3. Acceptance criteria

Terms. *The crate* is `backend/crates/wire/`. *The emitter* is its binary
`panelator-emit-schemas`. *The product schema directory* is
`schemas/product/`. *The regenerate command* is
`pnpm -F @panelator/schema-types generate`, which runs the emitter and then
the TypeScript generator (AC-11). *A problem* is one entry of a list of
validation failures, each with a JSON Pointer (RFC 6901) to the offending
value and a message naming the rule; a validation that fails returns every
problem it finds, not only the first.

- AC-1. **The crate and its types.** Given the backend workspace, when it
  is built, then it has a member `backend/crates/wire/` named
  `panelator-wire`, whose dependencies are `serde`, `serde_json` (with
  `float_roundtrip`), `schemars` 1.x and `ciborium`, and no runtime,
  network or database crate. Every public type that crosses a boundary
  derives `Serialize`, `Deserialize` and `JsonSchema`; its field names are
  `snake_case` on the wire; a field that is not optional is required by the
  schema; an unknown field is refused on decoding (`deny_unknown_fields`, so
  `additionalProperties: false` in the schema). Each limit of AC-2 to AC-6
  that a JSON Schema can express (lengths, ranges, patterns, item counts)
  is in the emitted schema, and the type's `validate` checks every limit
  of AC-2 to AC-6, those the schema also expresses and the rules it cannot
  state, so a value that passes `validate` also validates against its
  schema.
  No directory of the crate is named `relay`, so the crate is not a
  sensitive path (`agents/sensitive-paths.txt`).

- AC-2. Amended by [316-config-nesting-depth](../316-config-nesting-depth/spec.md) AC-6: screen validation also refuses a config past the ABI's explicit depth bound at its config JSON Pointer. Amended by [227-wire-limits-are-the-boards](../227-wire-limits-are-the-boards/spec.md) AC-1: a screen config holds at most 16 placements, and its encoded config push is at most 65536 bytes by AC-2 there. **The screen config.** The JSON value the web app edits and the
  backend stores is:

  | Field | Type and limits |
  |---|---|
  | `panel` | `{ width, height }`, each an integer 1 to 16384: the geometry the screen is laid out for (ADR 0018's panel limit) |
  | `placements` | an array of at most 64 placements, in order |

  A placement is:

  | Field | Type and limits |
  |---|---|
  | `id` | text matching `^[a-z0-9][a-z0-9-]{0,31}$`, unique within the screen: the placement's identity across edits |
  | `widget` | a widget reference: `namespace` and `name`, each matching `^[a-z0-9][a-z0-9-]{0,38}$`, and `version`, a version (AC-4) |
  | `x`, `y` | integers 0 to 16383, the top-left LED |
  | `width`, `height` | integers 1 to 4096 (ADR 0018's layer limit) |
  | `z` | an integer -32768 to 32767; a higher `z` draws over a lower one, and equal `z` draw in array order, the later over the earlier (spec 107 AC-5) |
  | `config` | a JSON object, the placement's config values |

  `ScreenConfig::validate` checks every limit of the two tables (an
  integer out of its range, text that does not match its pattern, more
  than 64 placements) and adds the rules a schema cannot state: placement
  ids are unique, `x + width <= panel.width` and `y + height <=
  panel.height`, and each placement's config has an RFC 8785 form (AC-7) of
  at most 8192 bytes. Given the accepted screen-config fixtures (AC-9), when
  each is parsed and validated, then it passes; given a screen config with
  two placements of id `a`, when it is validated, then the problems name
  `/placements/1/id`; given one whose only placement has `x` 100 and
  `width` 40 on a panel 128 wide, then the problem names `/placements/0`
  and the panel's width.

- AC-3. **The widget manifest.** The JSON value is:

  | Field | Type and limits |
  |---|---|
  | `namespace`, `name` | as in a widget reference (AC-2) |
  | `version` | a version (AC-4) |
  | `license` | text, 1 to 64 bytes: the licence's SPDX expression |
  | `abi` | text matching `^(0\|[1-9][0-9]{0,4})\.(0\|[1-9][0-9]{0,4})$`, the ABI version as spec 107 AC-2 writes it (`0.1`) |
  | `size` | `{ min, max, default, resizable }`: `min`, `max` and `default` each `{ width, height }` with each 1 to 4096, `resizable` a boolean |
  | `update_hz` | an integer 0 to 60: 0 for "on data change only", as spec 107 AC-4 |
  | `feeds` | an array of at most 16 `{ name }`, the data feeds the widget declares |
  | `events` | an array of at most 16 `{ name }`, the events it emits; empty when it emits none |
  | `storage_bytes` | an integer 0 to 4294967295, the key-value storage it uses |
  | `config_schema` | a JSON object: the JSON Schema of its config |
  | `config_ui` | reserved for custom config UI (product spec 7.4): absent or `null` in v0; any other value is refused |

  A feed or event `name` matches `^[a-z0-9][a-z0-9-]{0,31}$`.
  `WidgetManifest::validate` checks every limit of the table, of the feed
  and event names and of AC-4, and adds: feed names are unique, event names are
  unique, `min <= default <= max` in each dimension, and a manifest that is
  not `resizable` has `min`, `default` and `max` equal. Given the accepted
  manifest fixtures, when each is parsed and validated, then it passes;
  given a manifest whose `default.width` is above `max.width`, then the
  problem names `/size/default/width`; given one with `config_ui` set to an
  object, then parsing fails naming `config_ui`.

- AC-4. **Versions.** A version is text of at most 64 bytes matching
  `^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$`
  (semantic versioning's core with an optional pre-release, no build
  metadata). Given `1.2.3` and `0.1.0-beta.2`, then each is accepted; given
  `1.2`, `01.2.3` and `1.2.3+abc`, then each is refused naming the field.

- AC-5. **A placement's size against its manifest.** Given a placement and
  the manifest of the widget it references, when
  `check_placement_size(placement, manifest)` runs, then it returns no
  problem when the placement's size lies within `min` and `max` in each
  dimension and, for a widget that is not `resizable`, equals `default`;
  otherwise a problem naming the placement's `width` or `height` and the
  bound. It does not compare the reference's namespace, name or version
  with the manifest's; finding the manifest is the caller's.

- AC-6. Amended by [349-backend-assets](../349-backend-assets/spec.md) AC-3: the hello may list the assets the board holds, `BoardMessage` also has `asset_result`, and `BackendMessage` also has `asset_begin`, `asset_chunk` and `asset_drop`. Amended by [348-backend-widget-reports](../348-backend-widget-reports/spec.md) AC-1: `BoardMessage` also has `widget_logs` and `widget_error`. Amended by [316-config-nesting-depth](../316-config-nesting-depth/spec.md) AC-6: board-screen config text past the explicit depth bound is a limit problem naming the config JSON Pointer. Amended by [233-backend-board-time](../233-backend-board-time/spec.md) AC-1: `BackendMessage` also has `time`. Amended by [232-board-identity-and-claiming](../232-board-identity-and-claiming/spec.md) AC-1: `BoardMessage` also has `auth`, and `BackendMessage` also has `challenge`, `claim_code`, `claimed` and `factory_reset`. Amended by [227-wire-limits-are-the-boards](../227-wire-limits-are-the-boards/spec.md) AC-1: a config push holds at most 16 placements and encodes to at most 65536 bytes by AC-2 there, and `limit` covers both. **The relay messages.** There are two enums, one per direction,
  each internally tagged by a text member `type` (ADR 0027):

  - `BoardMessage` (board to backend) has one variant, `hello`:
    `firmware_version`, text of 1 to 64 bytes each 0x20 to 0x7e, and
    `panel`, `{ width, height }` as in AC-2.
  - `BackendMessage` (backend to board) has one variant, `config_push`:
    `screen`, a board screen: `panel` as in AC-2 and `placements`, at most
    64, each with `id`, `widget`, `x`, `y`, `width`, `height` and `z` as in
    AC-2 and `config`, the text of the placement's config in its RFC 8785
    form (AC-7), at most 8192 bytes. `BoardScreen::validate` checks every
    limit listed here and in AC-2 (counts, ranges, patterns, byte lengths)
    and the rules of AC-2 that a schema cannot state; `decode_board_message`
    checks the limits of a `hello` the same way.

  The encoding is one CBOR data item (RFC 8949): a map with text keys equal
  to the JSON names, `type` first, then the fields in the order the Rust
  type declares them; definite lengths; every head in its shortest form;
  no tags and no floating-point values. `encode` writes exactly this.
  `decode_board_message` and `decode_backend_message` take bytes and return
  the message, or an error of one of these kinds, which the error names:
  `malformed` (not one well-formed data item), `trailing-bytes` (bytes after
  the item), `unknown-type` (a `type` the enum lacks; the error carries the
  name, so a receiver can skip a family it does not know), `shape` (a
  missing, unknown or mistyped field, naming it) and `limit` (a value of
  the right type that breaks a limit or rule `validate` checks, such as an
  integer out of range, text that does not match its pattern or is too
  long, or more than 64 placements, with its problems; an integer too
  large for its field's Rust type may be `shape` instead). A decoder
  accepts map members in any order.

- AC-7. Amended by [316-config-nesting-depth](../316-config-nesting-depth/spec.md) AC-6: canonicalisation and conversion also refuse configs past the explicit depth bound. **A config's text and the config push.** Given a screen config,
  when `BoardScreen::from_screen_config` converts it, then the result has
  the same panel and the placements in the same order with the same fields,
  and each `config` is the RFC 8785 form of the placement's config object:
  the bytes a widget reads through `config_read` (ADR 0018). The crate's
  `canonical_json` gives that form and agrees with the test host's
  `config::canonical` (`sdk/rust/test-host/src/config.rs`): given the
  configs of every scene under `sdk/conformance/scenes/` and the examples of
  RFC 8785 Appendix B and section 3.2.3, when each is canonicalised, then
  the text equals the expected text written in the crate's test. Given a
  screen config that fails `ScreenConfig::validate`, then the conversion
  returns its problems and no board screen.

- AC-8. Amended by [217-backend-screen-store-and-relay](../217-backend-screen-store-and-relay/spec.md) AC-13: the product schema directory also holds the schemas of the API types. **The schemas.** Given the emitter, when it runs, then the product
  schema directory holds exactly these schemas, each the `schemars` 1.x
  schema of its root type in JSON Schema draft 2020-12, written as
  `serde_json`'s pretty form with a final newline: `screen-config.schema.json`
  (`ScreenConfig`), `widget-manifest.schema.json` (`WidgetManifest`),
  `board-message.schema.json` (`BoardMessage`) and
  `backend-message.schema.json` (`BackendMessage`). Each schema's `title`
  is its root type's name. Given two runs of the emitter, then the bytes of
  every file are identical.

- AC-9. Amended by [410-type-directed-firmware-fixtures](../410-type-directed-firmware-fixtures/spec.md) AC-1: every relay fixture index entry carries explicit message-type metadata, including rejected fixtures without twins. Amended by [227-wire-limits-are-the-boards](../227-wire-limits-are-the-boards/spec.md) AC-3: the rejected fixture of too many placements is a config push of 17 placements. **The fixtures.** Given the emitter, when it runs, then
  `schemas/product/fixtures/` holds the values the crate's `fixtures`
  module defines, and an `index.json` that lists every fixture file with
  its schema's file name and either `"expect": "accept"` or
  `"expect": "reject"` with the error kind of AC-6 (or `"validate"` for a
  JSON fixture refused by a type's `validate`). At least:

  - accepted screen configs (`.json`): an empty screen; one placement; three
    placements that overlap, two with equal `z`, a negative `z`, and a
    config with nested objects, arrays, non-ASCII text and integer and
    fractional numbers;
  - accepted manifests (`.json`): one fixed-size widget with no feeds or
    events; one resizable widget with feeds, events, storage and a config
    schema with nested properties;
  - accepted relay messages, each as `.cbor` with a `.json` twin of the
    same value: a hello; a config push converted from each accepted screen
    config; and one `.cbor` variant of the three-placement config push with
    its map members in another order, which the index marks as accepted
    with the file of the value it decodes to;
  - rejected: a CBOR hello without `panel` (`shape`), a config push with a
    text `x` (`shape`), a message of `type` `telemetry` (`unknown-type`), a
    config push with one byte after the item (`trailing-bytes`), a
    truncated config push (`malformed`), a config push of 65 placements
    (`limit`); and JSON screen configs with a duplicate placement id and with
    a placement outside its panel, and a manifest whose default exceeds its
    max (`validate`).

  The emitter writes every file of the product schema directory and
  removes any file there it did not write.

- AC-10. **The committed output is what Rust emits.** Given the crate's
  test `committed`, when it runs under `backend/check.sh`, then it builds
  every file of AC-8 and AC-9 in memory and compares it, byte for byte, with
  the product schema directory on disk; given a file that differs, one
  missing or one there the emitter would not write, then the test fails
  naming each such file and the regenerate command. CI's `test` job runs
  `backend/check.sh` (spec 111), so a committed schema or fixture that
  differs from what Rust emits fails CI.

- AC-11. Amended by [217-backend-screen-store-and-relay](../217-backend-screen-store-and-relay/spec.md) AC-13: the TypeScript is generated from every committed schema of the directory, the API schemas included. **The TypeScript types.** Given `tools/schema-types/`
  (`@panelator/schema-types`), when its `generate` script runs from any
  directory, then it runs the emitter (`cargo run --locked` in `backend/`),
  then writes `web/src/shared/api/wire.gen.ts` from the four committed
  schemas with `json-schema-to-typescript`: one exported type per root type
  (`ScreenConfig`, `WidgetManifest`, `BoardMessage`, `BackendMessage`) and
  per named definition, a header line saying the file is generated and the
  regenerate command, and nothing that depends on the machine or the time.
  Where the generator cannot read a construct `schemars` emits, the script
  transforms the schema in memory before generating; the committed schema
  is never changed. `web/src/shared/api/index.ts` re-exports the types.
  The web package's `typecheck`, `lint`, `fsd` and `knip` scripts pass with
  the file in place: Biome does not format or lint the generated file, and
  knip does not report its exports while nothing in `web/` imports them,
  with no other check of either tool switched off.

- AC-12. Amended by [410-type-directed-firmware-fixtures](../410-type-directed-firmware-fixtures/spec.md) AC-4: the shared index tests also validate message-type metadata and accepted-entry relationships. **The TypeScript and the fixtures are checked by `pnpm test`.**
  Given the test `tools/schema-types/test/schema-types.test.ts`, which the
  root Vitest config already includes (`tools/**/*.test.ts`), when it runs,
  then (a) it generates the TypeScript from the committed schemas in memory
  and fails, naming the regenerate command, when it differs from the
  committed `web/src/shared/api/wire.gen.ts`; (b) it compiles each schema
  with Ajv's draft 2020-12 validator and validates every JSON fixture and
  every `.json` twin the index marks accepted against its schema, failing
  with Ajv's errors for any that does not validate; and (c) it fails when a
  file under `schemas/product/fixtures/` is missing from the index or an
  index entry names a missing file. It does not run `cargo`.

- AC-13. **Round trips.** Given the crate's test `round_trip`, when it
  runs, then for every entry of the index: an accepted `.cbor` fixture
  decodes to the value of its `.json` twin (or, for a variant, of the file
  the index names) and the value encodes to the bytes of the canonical
  `.cbor` fixture; an accepted `.json` fixture parses, validates and
  serialises back to its own bytes; a rejected fixture fails with the kind
  the index names. These are the relay round-trip tests of product spec 13.

- AC-14. **The checks of the layer.** Given the crate, when
  `backend/check.sh` runs, then `cargo fmt --check`, clippy pedantic as
  errors, `cargo deny check` (with every new dependency's licence on the
  allow list of `deny.toml`, which is not changed) and `cargo nextest` pass
  for it as for the relay crate, and the workspace's lints apply to it
  (`[lints] workspace = true`). `backend/README.md` lists the crate in its
  table, and the crate's `README.md` says what it holds, the regenerate
  command, and that `schemas/product/` is generated.

## 4. Interfaces and files

No file this spec has the implementation change or add matches
`agents/sensitive-paths.txt`: the crate has no `relay` directory (AC-1),
the new Node package has no Vitest config of its own (the root config
includes its test), and neither the root `package.json`,
`pnpm-workspace.yaml` (whose `tools/*` already takes the package) nor
`.github/` is changed.

New:

- `backend/crates/wire/` — the crate `panelator-wire`: `Cargo.toml`,
  `README.md`, `src/lib.rs`, `src/screen.rs` (AC-2, AC-5),
  `src/manifest.rs` (AC-3), `src/version.rs` (AC-4), `src/message.rs`
  (AC-6), `src/canonical.rs` (AC-7), `src/problem.rs` (the problem type),
  `src/emit.rs` (builds every file of AC-8 and AC-9 in memory),
  `src/fixtures.rs` (AC-9), `src/bin/panelator-emit-schemas.rs`,
  `tests/committed.rs` (AC-10), `tests/round_trip.rs` (AC-13) and the unit
  tests of AC-2 to AC-7 beside their modules or under `tests/`.
- `schemas/product/` — generated: the four schemas of AC-8 and
  `schemas/product/fixtures/` with its `index.json` (AC-9).
- `schemas/README.md` — what `schemas/scheduler/` and `schemas/product/`
  hold, and that the latter is generated by the regenerate command.
- `tools/schema-types/` — `package.json` (`@panelator/schema-types`,
  scripts `generate` and `typecheck`; dev dependencies
  `json-schema-to-typescript`, `ajv`, `@types/node`, `typescript`),
  `tsconfig.json`, `src/generate.ts` (the generation as a function the test
  calls, and the script's entry), `test/schema-types.test.ts` (AC-12).
- `web/src/shared/api/wire.gen.ts` (generated) and
  `web/src/shared/api/index.ts` (AC-11).

Changed:

- `backend/Cargo.toml` — `schemars` and `ciborium` in
  `[workspace.dependencies]`; `serde_json` gains `float_roundtrip` there or
  in the crate.
- `backend/Cargo.lock`, `pnpm-lock.yaml`.
- `backend/README.md` — the crate's row (AC-14).
- `web/biome.json` — the generated file excluded from Biome (AC-11).
- `web/knip.json` — the generated file's exports not reported (AC-11).

Public Rust interface of `panelator_wire` (names fixed; signatures as the
implementation needs, each returning problems or a decode error as AC-2 to
AC-7 say): `ScreenConfig`, `Panel`, `Placement`, `WidgetRef`,
`ScreenConfig::validate`; `WidgetManifest`, `SizeConstraints`, `Size`,
`FeedDeclaration`, `EventDeclaration`, `WidgetManifest::validate`;
`check_placement_size`; `BoardMessage`, `Hello`, `BackendMessage`,
`ConfigPush`, `BoardScreen`, `BoardPlacement`, `BoardScreen::validate`,
`BoardScreen::from_screen_config`; `encode`, `decode_board_message`,
`decode_backend_message`, `DecodeError` and its kinds; `canonical_json`;
`Problem`; `emit::files`; `fixtures`.

## 5. Design notes *(agent's calls)*

The wire-format choices (one crate; everything in `schemas/product/`
generated and checked; draft 2020-12; text-keyed, internally tagged CBOR
maps in declaration order; a placement's config as RFC 8785 text on the
board's wire and as an object in the screen config; unknown fields refused;
the limits) are [ADR 0027](../../docs/decisions/0027-wire-types-and-cbor-shape.md)
with their reasons and alternatives. Smaller calls:

- **Placement ids.** A placement carries a short id from the start, because
  the layout editor needs to tell placements apart across edits, and the
  per-placement key-value store and event rules of product spec 3.3 and 8.2
  name a placement; adding it later would change every stored screen.
- **Placements lie inside the panel.** Free placement is at LED
  granularity (R3.Q4) within the panel; a layer hanging off the edge has no
  use in v0 and would make the board clip.
- **The screen config carries its panel geometry** so that validation needs
  nothing else and the board can tell a config laid out for another panel
  from its own (what it then does is `firmware-screen-config`'s).
- **The TypeScript lives in `web/`'s shared layer** rather than in a
  package of its own: a package `web/` depends on but does not import yet
  would be an unused dependency to knip, and the shared `api` segment is
  where Feature-Sliced Design puts what talks to the backend.
- **The fixtures are Rust values**, emitted with the schemas, so that every
  file in `schemas/product/` is the emitter's output and one comparison
  (AC-10) covers them all; they are checked against the schemas by AC-12.

## 6. Verification

- `backend/check.sh` passes, including the crate's unit tests, `committed`
  (AC-10) and `round_trip` (AC-13). Breaking a committed schema by hand
  (one changed character) makes `committed` fail naming the file; restoring
  it passes.
- `pnpm test` passes, including `tools/schema-types/test/schema-types.test.ts`
  (AC-12) and `web/checks.test.ts` (the web package's typecheck, lint, fsd
  and knip with the generated file, AC-11). Editing the generated
  TypeScript by hand makes AC-12's test fail naming the regenerate command.
- Running the regenerate command twice on a clean tree leaves `git status`
  clean (AC-8, AC-11).
- The implementation PR's description lists the fixture index (file,
  schema, expectation) so that `firmware-screen-config` can read what its
  decoders will be tested against.

## 7. Open decisions

None.
