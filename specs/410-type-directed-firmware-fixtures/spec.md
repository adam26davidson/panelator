# 410. Type-directed firmware fixture tables

Status: written 2026-12-23 for issue #1072. This is new tooling behaviour,
not the correction track: it changes the coverage contract of spec 224 AC-4.
It amends [spec 210](../210-screen-config-and-type-sharing/spec.md) AC-9
(by AC-1 here) and AC-12 (by AC-4 here);
[spec 224](../224-firmware-screen-config/spec.md) AC-4 and section 4
(by AC-2 here); [spec 235](../235-firmware-provisioning/spec.md) AC-4
(by AC-2 here); [spec 247](../247-firmware-board-time/spec.md) AC-2
(by AC-2 here); and [spec 348](../348-backend-widget-reports/spec.md)
AC-2 (by AC-3 here). These specs are built (issues #437, #440, #444,
#995 and #908 closed); this spec's build carries out the amendments.
Class: tooling.
Domain: backend, firmware.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 4 (Rust types are the source of the wire format; checks arrive
with the layer) and 6 (a relay family's types come with its backend child);
[ADR 0027](../../docs/decisions/0027-wire-types-and-cbor-shape.md)
decisions 1, 2 and 4 (one Rust owner, generated fixtures, unknown types);
[ADR 0052](../../docs/decisions/0052-type-directed-firmware-fixtures.md)
(the fixture classification and coverage decision).

## 1. Goal

A backend child can add a relay message and its accepted and rejected
fixtures without editing firmware just to keep the firmware host build
working. A firmware child later adds its codec and fixture-table handler
together. Every fixture of an already supported type remains covered;
adding another fixture of such a type needs no generator edit.

The failure has outlived the original time carve-out: time, identity and
asset handlers now exist, but the backend fallback still assumes every
remaining message has a screen. Board reports similarly need a hand-kept
filename exclusion. Replacing only the accepted-twin lookup would leave
rejected fixtures unclassified and compare the firmware's unknown-type
answer with the Rust index's shape or limit answer.

## 2. Out of scope

- No new relay variants, wire fields, codecs, encoder/decoder semantics,
  validation limits, deployment behaviour or protocol negotiation.
- No changes to the product's type-sharing or testing promises, to ADR
  0027's wire format, or to the backend-first build order.
- No implementation of the board's widget report encoders. Their existing
  exclusion remains until the firmware child builds them, but becomes a
  consequence of the positive dispatcher rather than a filename exception.
- No HIL, serial, flashing, panel or optical checks; this is generated test
  equipment and needs no physical action.
- No changes to CI workflows, root test scripts, scheduler, agents,
  dependencies or generated web types. Fixture payload bytes and product
  schemas stay unchanged; only fixture-index metadata changes.

## 3. Acceptance criteria

- AC-1. **Every relay fixture has an explicit type.** Given the Rust fixture
  definitions and emitter, when they produce the shared fixture index,
  then each entry whose schema is backend-message.schema.json or
  board-message.schema.json has a nonempty string member `message_type`.
  This applies to JSON and CBOR, accepted and rejected, canonical and
  reordered entries. The string is the exact wire tag, such as
  `config_push`, `claim_code`, `time`, `widget_logs` or `asset_chunk`, not a
  filename stem, family name, firmware capability or test-table name.
  Non-relay entries omit it. Existing index fields retain their meaning.

  For accepted entries the metadata comes from the message's serialised
  `type`, not its filename, and agrees between the JSON entry, CBOR entry,
  the named value twin and canonical encoding entry. For a rejected
  fixture its definition explicitly supplies the intended message type,
  even when the bytes are truncated, mistyped or lack `type`; the emitter
  does not need to decode invalid CBOR to classify it. A deliberate
  unknown-type fixture names that unknown tag (the existing rejected board
  fixture telemetry.cbor names `telemetry`), not `config_push`. Metadata is
  test equipment, not another member of the message itself. Regeneration
  is deterministic and changes no fixture payload or schema bytes.

- AC-2. **Positive, direction-aware dispatch.** Given the shared index,
  when the firmware table generator runs, then it dispatches relay CBOR
  entries by the pair (schema, `message_type`), through a positive mapping
  in the generator to its existing table handlers. It has no fallback that
  treats a backend message as a config push or a board message as a hello,
  and no filename-prefix inclusion, exclusion or dispatch rules for relay
  entries. Filename use for table labels, C identifiers, sorting and the
  separate screen-scene vectors is unchanged.

  At this spec's implementation the mapping is:

  | Direction/schema | Message types | Existing table |
  |---|---|---|
  | backend-message | `config_push` | `fx_pushes` |
  | backend-message | `challenge`, `claim_code`, `claimed`, `factory_reset` | `fx_backends` |
  | backend-message | `time` | `fx_times` |
  | backend-message | `asset_begin`, `asset_chunk`, `asset_drop` | `fx_assets` |
  | board-message | `hello` | `fx_hellos` |
  | board-message | `auth` | `fx_auths` |
  | board-message | `asset_result` | `fx_asset_results` |

  The mapping describes codecs already implemented, not all variants the
  backend schema knows. Given any mapped backend type, then every accepted
  and rejected CBOR entry of that type becomes exactly one row in its
  handler's table, including reordered variants. Given any mapped board
  type, then every accepted CBOR entry becomes exactly one encoder row;
  rejected board entries still have no encoder row. Existing host tests
  continue comparing every accepted row's fields/bytes and every backend
  rejection's original error kind, with their non-vacuity, truncation,
  mutation and sanitizer checks unchanged. All currently generated rows
  remain covered, including the hello's optional assets and every asset
  and time row.

  Given a later firmware child implements another codec, then that child
  extends this positive mapping and its handler/tests with the codec;
  adding fixtures of an already mapped type needs no mapping edit. This
  replaces spec 224 section 4's promise of a generator unchanged for every
  later message family: unchanged for new fixtures of supported types,
  deliberately extended when new firmware codecs land. Spec 235 AC-4's
  universal backend-fixture language has the same supported-type boundary.
  Spec 247 AC-2 still requires all time fixtures, now by type, not stem.

- AC-3. **Unsupported is not a failed decoder test.** Given a relay CBOR
  entry whose schema/type pair is not mapped, when tables are generated,
  then it contributes no row, accepted or rejected, regardless of its
  filename and of whether its error is shape, limit, malformed,
  trailing-bytes or unknown-type. It is not sent to another type's handler,
  and its expected error is neither rewritten to unknown-type nor used to
  require unsupported firmware to implement the backend's validation.
  Existing direct C tests for unknown-type handling remain in place.

  The generator reports excluded relay CBOR entries by filename,
  direction and message type, in deterministic filename order, outside the
  generated C (for example on stderr). Its existing generate function's C
  text return and CLI arguments stay usable. The report makes exclusions
  reviewable without treating them as failures. Unsupported board reports
  remain excluded under this rule rather than spec 348 AC-2's widget-logs
  and widget-error prefix exception. The future report-encoder child adds
  their positive handlers when it implements the encoders. No backend-only
  message addition requires a new firmware exclusion or mapping entry.

  The Rust round-trip tests still test every shared index entry against the
  Rust types and original expectation, supported by firmware or not. No
  backend or schema-validation test uses the firmware mapping to skip
  entries.

- AC-4. **Bad classification fails visibly.** Given a relay index entry
  missing `message_type`, with null, a non-string or an empty string, when
  metadata validation runs, then it fails naming the entry and field; it
  is not silently treated as unsupported. Given accepted metadata that
  disagrees with its JSON value's `type`, or a CBOR entry whose metadata
  disagrees with its named twin or encoding entry, then validation fails
  naming the offending entry and mismatch. The generator checks the
  required metadata on relay CBOR entries before dispatch, and checks an
  accepted entry against its value twin before reading type-specific
  fields, including for unsupported types. It never needs a rejected
  fixture's twin.

  The shared schema-types tests validate the metadata on every relay
  entry, its absence on non-relay entries, and the accepted relationships
  above. They accept unfamiliar nonempty tags as metadata: JSON Schema
  and Rust decoding, not a second hand-maintained tag list in TypeScript,
  decide which actual messages are valid. Rust fixture/index tests hold
  emitted metadata to its definitions and accepted values. Missing or bad
  metadata has negative tests; a type mismatch cannot silently remove
  current codec coverage. The existing committed-output and round-trip
  checks remain in force.

- AC-5. **Regression coverage without a new real protocol variant.** Given
  temporary fixture indexes in the generator's Python tests, when they
  contain a made-up backend type with an accepted twin holding `type` but
  no `screen`, and rejected fixtures without twins with shape and limit
  errors, then generation succeeds, reports those exclusions and emits no
  rows for them. The same holds for a made-up board type and an unsupported
  backend type deliberately named with a recognised prefix. These tests
  use only synthetic test inputs, not new committed protocol fixtures.

  Given supported fixtures with neutral or misleading filename prefixes,
  then they still reach exactly their type's table, both accepted and
  rejected backend cases. Tests cover each mapping group in AC-2, the
  direction boundary (a tag supported only in the other direction is not
  enough), malformed metadata and accepted-twin mismatches from AC-4.
  Rejected mapped entries retain their errors without loading a twin.
  Real-index tests preserve the current supported rows, time and assets
  included, and the report exclusions. Existing prefix-based synthetic
  tests are converted to provide metadata and assert type-based behaviour,
  rather than deleted. The Python tests remain registered with CTest and
  run through the existing firmware host check in the required test check.

## 4. Interfaces and files

Implementation may change or add:

- `backend/crates/wire/src/fixtures.rs` — carry type metadata in fixture
  definitions and constructors, including rejected and reordered cases
  (AC-1).
- `backend/crates/wire/src/emit.rs` — emit the metadata in the index (AC-1).
- `backend/crates/wire/tests/round_trip.rs` — add metadata assertions/tests
  while retaining every-entry round trips and original errors (AC-1,
  AC-3, AC-4). The existing committed-output test needs no changed
  assertion; regenerated index bytes must satisfy it.
- `schemas/product/fixtures/index.json` — regenerated metadata only (AC-1).
- `tools/schema-types/test/schema-types.test.ts` — extend the index-entry
  type and metadata/relationship checks, with negative cases (AC-4).
- `firmware/scripts/gen_fixture_tables.py` — positive mapping, dispatch,
  metadata diagnostics and deterministic exclusion report (AC-2 to AC-4).
- `firmware/scripts/test_gen_fixture_tables.py` — update existing synthetic
  indexes and routing assertions and add the regressions (AC-5).
- `backend/crates/wire/README.md`, `schemas/README.md` and
  `firmware/README.md` — explain the index field, invalid-fixture intended
  types, supported-type coverage and how a later backend or firmware child
  adds a family (AC-1 to AC-3). Correct the firmware README's claim of
  testing every fixture to say every supported type's applicable fixtures.

Test searches for specs 210 AC-9/AC-12, 224 AC-4, 235 AC-4, 247 AC-2,
348 AC-2, generator references and the affected literals found the Python
and schema-types tests listed above. The wire committed-output test reads
the entire regenerated index without a fixed field set. Existing C message,
codec and time tests consume the same rows and keep their assertions; no
change to their files, fixture_tables.h or the CMake generator target is
needed. Searches found no other test assertions that these changes make
false. No sensitive implementation path is needed: the production
firmware codec under firmware/components/panelator_core/ is read only.
This spec does not widen scope to the scheduler, CI or HIL.

## 5. Design notes *(agent's calls)*

Use explicit emitter-owned metadata instead of decoding invalid CBOR in
Python or inferring semantics from filenames. Rejected fixtures need a
classification even without a parseable type or a twin. The mapping is
positive capability expressed by the handlers, not a growing exclusion
list or a capability list the backend has to synchronise with firmware.

Unsupported types do not have a same-error oracle on firmware that has no
codec for them. Omitting those rows does not loosen any implemented
codec's acceptance: its complete fixture set and original expected errors
remain tested, as do the direct unknown-type tests. Rust checks the whole
index throughout the backend-before-firmware interval. An exclusion report
and current-mapping regression tests expose unintended coverage loss.

## 6. Verification

- CI's existing required test check carries the Rust fixture/metadata,
  committed-output and every-entry round-trip tests, the schema-types
  metadata/schema tests, and firmware CTest including the generator
  regressions and existing sanitizer tests. Each must pass together with
  the regenerated index; no test is disabled or narrowed for unsupported
  backend fixtures on the Rust side.
- The implement stage may run the focused Python generator tests, wire
  crate tests and schema-types test while building; its normal final
  repository verification remains required. No result depends solely on
  an implement-stage command report.
- Review reads the diff and test assertions to check that payloads, wire
  schemas and runtime codecs are unchanged; every current mapping group
  still has its original fixture comparisons; synthetic unsupported
  accepted/rejected entries are excluded without prefix exceptions; and
  metadata failures cannot be mistaken for unsupported types. Review
  reads the required check conclusions; it needs no shell or hardware.

## 7. Open decisions

None.
