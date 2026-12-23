# 0046. Keep screen configs in PostgreSQL JSON rather than narrow the widget ABI

Status: accepted
Date: 2026-12-23
Decided by: the spec stage of issue #984, an agent's technical call under
delivery-system design section 3; no product or recorded maintainer
decision changes. Carried by
[spec 392](../../specs/392-screen-config-json-storage/spec.md).

## Context

The config contract in [ADR 0018](0018-widget-abi-config-bytes-and-memory-ranges.md)
and the widget ABI's Config section permits U+0000 in JSON strings and
member names, with `\u0000` in the canonical bytes. The wire canonicalizer,
Rust test host and browser agree. The backend catalogue checks a placement's
config against its manifest, so an open object or unrestricted string can
admit the character.

[Spec 217](../../specs/217-backend-screen-store-and-relay/spec.md) AC-2
requires JSONB for saved configs and raw applied snapshots. PostgreSQL
JSONB rejects U+0000, even when escaped in JSON input. The implementation
binds a typed JSON config, and the resulting database error becomes 500
`internal`. [Spec 349](../../specs/349-backend-assets/spec.md) added a
resolved applied snapshot; its implementation also uses JSONB, so changing
only the first two columns would leave apply broken.

The current queries store, copy and decode whole configs. They neither
query config subfields nor use JSONB indexes or equality. PostgreSQL `json`
can retain the escaped character without converting it to PostgreSQL text.
Rust can decode the full JSON document and canonicalize it as before.

## Decision

Use PostgreSQL `json` for `screens.config`, `boards.applied_config` and
`boards.applied_resolved`. Add a forward migration casting the existing
JSONB values to JSON, preserving nullability, constraints and all other
state, and regenerate sqlx offline query metadata. Do not send the config
through JSONB in any store query.

Keep the accepted config values and canonicalization rules unchanged. A
schema-valid config containing U+0000 succeeds on write and apply; it does
not gain an `invalid` problem solely for that character. Existing schema
and wire validation still return their normal problems for invalid input.
This selects the storage alternative in issue #984 without changing the
contract that hosts already implement.

## Alternatives considered

- **Forbid U+0000 everywhere.** Possible, but changes the accepted ABI and
  wire config set to accommodate a database representation. It would need
  coordinated document, validator and host changes, and could make the
  same otherwise-valid scene depend on the host's entry path. No product
  requirement calls for that restriction.
- **Reject U+0000 only in backend writes.** Gives 422 instead of 500, but
  keeps the backend's accepted character set narrower than the hosts'.
- **Keep escaped JSON in a text or byte column.** Can preserve U+0000, but
  loses the database's JSON syntax check and needs another typed adapter.
  The existing sqlx JSON adapter supports PostgreSQL JSON.
- **Strip, replace or double-escape the character.** Changes the parsed
  config and potentially a widget's output; not a lossless store.
- **Map this database error to `invalid`.** Leaves the representation
  mismatch and relies on a late database error instead of preserving the
  already-accepted config.

## Consequences

The column conversion takes table locks and may rewrite stored values; it
runs through the existing startup migration mechanism. The store no longer
has JSONB indexing/equality on these columns, neither of which it currently
uses. Any future SQL inspection must account for JSON functions that
materialize strings as PostgreSQL text and therefore cannot handle U+0000.
Keep config decoding and canonicalization in Rust for the current paths.

Tests cover both fresh and populated databases, strings and keys at nested
positions, all three columns, raw applied fallback, and apply/reconnect with
and without image resolution. No ABI version, host implementation, wire
schema, frame or product promise changes.
