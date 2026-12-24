# panelator-wire: the wire types

Every value that crosses a boundary in milestone 2 is defined once, here, in Rust (spec 210,
[ADR 0027](../../../docs/decisions/0027-wire-types-and-cbor-shape.md)). Everything else is produced from
these types and checked against them.

| Module | What it holds |
|---|---|
| `screen` | `ScreenConfig`, `Panel`, `Placement`, `WidgetRef`: the screen config the web app edits and the backend stores; `check_placement_size` (a placement's size against its widget's manifest). |
| `manifest` | `WidgetManifest` and its parts: the widget manifest of product spec 10. |
| `version` | Versions: semantic versioning's core with an optional pre-release. |
| `message` | `BoardMessage` (`hello`, from spec 232 `auth`, and from spec 348 `widget_logs` and `widget_error`), `BackendMessage` (`config_push`, and from spec 232 `challenge`, `claim_code`, `claimed` and `factory_reset`, and from spec 233 `time`: `unix_ms`, a zone name `timezone` and that zone's POSIX TZ rule `rule`, limits `MAX_UNIX_MS`, `MAX_TIMEZONE_BYTES`, `MAX_TZ_RULE_BYTES`; the key, signature and nonce are canonical base64url text, `board_name_problems` is the rule of a board name), `BoardScreen`, `BoardPlacement`; `encode`, `decode_board_message`, `decode_backend_message` and `DecodeError`: the relay messages and their CBOR form. |
| `report` | The board's reports (spec 348 AC-1): `WidgetLogs` (1 to `MAX_LOG_LINES` `LogLine`s: `placement`, `level`, `text` of at most `MAX_LOG_TEXT_BYTES` bytes) and `WidgetError` (`placement`, `error`: `overruns`, `trap`, `load` or `missing`, and `detail` of at most `MAX_ERROR_DETAIL_BYTES` printable bytes), each naming its screen by the SHA-256 of the config push frame; `LogLevel` and `WidgetErrorKind`. Their problems never quote a text or a detail. |
| `canonical` | `canonical_json`: a config's RFC 8785 form, the bytes a widget reads through `config_read`. |
| `api` | The bodies of the backend's HTTP API (spec 217 AC-13): `BoardList`, `Board`, `BoardApplied`, `ScreenList`, `ScreenSummary`, `Screen`, `ScreenWrite`, `ApplyRequest`, `ApplyResult`, `AppliedScreen`, `WidgetList`, `ApiError`, and (spec 231) `EmailLoginRequest`, `EmailVerifyRequest`, `LoginMethods`, `LoginKind` and `Account`, and (spec 232) `ClaimRequest` and `FactoryResetResult`, and (spec 233) `BoardTimezone`, `TimezoneResult`, `TimezoneList` and `TimezoneZone`, and (spec 348) `BoardReports`, `WidgetErrorReport`, `WidgetLogLine` and `BoardLiveEvent` (tagged by `type`: `reports`, `widget_logs`, `widget_errors`). Ids and times are strings (a UUID, RFC 3339 in UTC), so the crate needs no other dependency. |
| `problem` | `Problem`: one validation failure, a JSON Pointer and a message. |
| `fixtures`, `emit` | The fixtures as Rust values, and every file of `schemas/product/` built in memory. |

Each type's `validate` checks every limit its JSON Schema states (ranges, patterns, lengths, item counts)
and the rules a schema cannot state (unique ids, a placement inside its panel, a manifest's sizes in
order), so a value that passes `validate` validates against its schema. The decoders run `validate`
after reading the shape, so a value that breaks a limit is a `limit` error.

## `schemas/product/` is generated

The binary `panelator-emit-schemas` writes the schemas of the four wire types and of the API bodies and `fixtures/` (with `index.json`) to
`schemas/product/` and removes any other file there. Never edit that directory by hand: change the types
or `src/fixtures.rs` and run, from any directory,

```
pnpm -F @panelator/schema-types generate
```

which runs the emitter and then writes `web/src/shared/api/wire.gen.ts` from the schemas. The test
`committed` (run by `backend/check.sh`, so by CI's `test` job) fails when a file of `schemas/product/`
differs from what Rust emits, and `tools/schema-types/test/schema-types.test.ts` (run by `pnpm test`)
fails when the TypeScript differs from what the schemas generate or a fixture does not validate.

## Relay fixture classification (spec 410)

Every index entry for `backend-message.schema.json` or `board-message.schema.json` has a
nonempty `message_type`: the exact wire tag, not a filename stem. Accepted JSON, canonical CBOR
and reordered CBOR entries share the tag derived from the serialized message's `type`.
Rejected relay definitions use `reject_message` with an explicit intended tag, even for malformed
bytes or messages without `type`; the deliberate unknown board fixture names `telemetry`.
Non-relay entries omit the field, including API bodies with their own `type` member. The field
is index metadata only, not part of a payload or schema.

A backend child adds its variants and fixtures here and regenerates; it needs no firmware
filename carve-out. Rust's round-trip tests still check **every** index entry and its original
expectation. Firmware's table generator uses a positive `(schema, message_type)` mapping for
codecs it implements, reporting unsupported CBOR entries on stderr in filename order without
making them decoder failures. A later firmware child adds the mapping, handler and tests with
its codec. New fixtures for an already supported type need no generator edit. Metadata tests
check the definitions, accepted values, twins and canonical encoding relationships independently
of firmware coverage.

## Tests

- `tests/round_trip.rs`: every entry of the fixture index decodes, re-encodes and is refused as the index
  says (the relay round trips of product spec 13).
- `tests/committed.rs`: the committed output is what Rust emits.
- `tests/rules.rs`, `tests/messages.rs`, `tests/reports.rs` and the unit tests in `src/`: the rules, the CBOR form and the
  RFC 8785 form.

## Assets (spec 349)

`src/assets.rs` holds the limits (3 000 000 bytes a file, 3 500 000 held by a board, 512 frames, 32
assets a screen, 64 held, 16 KiB chunks), the `ImageAsset` property value (`fit` defaults to
`contain` and null is refused), `frames_name` (`<asset>-<width>x<height>-<fit>`) and
`shortest_delays`. `Hello.assets`, `asset_result` (board to backend) and `asset_begin`,
`asset_chunk`, `asset_drop` (backend to board) are in `src/message.rs`; the contract is documented
on `AssetBegin`. The `asset-*` and `hello-assets*` fixtures are read by
`firmware/scripts/gen_fixture_tables.py`.
