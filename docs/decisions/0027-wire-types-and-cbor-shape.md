# 0027. Wire types: one Rust crate, generated `schemas/product/`, text-keyed CBOR maps, a config as its RFC 8785 text on the board's wire

Status: accepted
Date: 2026-12-10
Decided by: the spec stage of issue #437 (delivery-system design section 3:
large decisions with one clearly right answer under what the product spec,
design-tree R5.Q3 and [ADR 0018](0018-widget-abi-config-bytes-and-memory-ranges.md)
already fix, recorded with their reasoning). Carried by
[specs/210-screen-config-and-type-sharing/spec.md](../../specs/210-screen-config-and-type-sharing/spec.md).

## Context

The product spec (section 6) and design-tree R5.Q3 decided that Rust types
are the source of truth, annotated with `schemars` to emit JSON Schema into
`schemas/`, that TypeScript types are generated from those schemas, that the
firmware's hand-written CBOR decoders are tested against fixtures generated
from the same schemas, and that CI fails when the committed schemas differ
from what Rust emits. Section 4 decided CBOR messages over a WebSocket. Spec
111 kept milestone 1's traffic shapeless on purpose. Milestone 2 needs the
first shapes: the screen config, the widget manifest, the hello and the
config push. Three hosts (backend, web, firmware) and two later families of
messages will be written against whatever is chosen, so the shape is costly
to change once boards run it.

## Decision

1. **One crate owns the types**: `backend/crates/wire/` (`panelator-wire`),
   depending only on `serde`, `serde_json`, `schemars` and `ciborium`. Later
   families (identity, claiming, telemetry and the rest) add variants and
   types there. Its directory has no `relay` component: the crate defines
   values, it runs no relay, and the security review's sensitive path
   `backend/**/relay/**` stays the relay service's.
2. **Everything in `schemas/product/` is generated**, the schemas and the
   fixtures alike, by the crate's emitter, and one test compares the whole
   directory with what Rust emits. The fixtures are Rust values written by
   the emitter as JSON and, for relay messages, CBOR; they are checked
   against the emitted schemas with Ajv, which is how they are "generated
   from the same schemas". A hand-edited fixture would be a second source of
   truth.
3. **JSON Schema draft 2020-12**, as `schemars` 1.x emits it and as the
   repository's Ajv already validates (`schemas/scheduler/`).
4. Amended by [ADR 0036](0036-image-assets-on-the-wire.md): an asset chunk's bytes are a CBOR byte string, base64url in the JSON form. **A relay message is one CBOR map with text keys equal to the JSON
   names**, internally tagged by a text member `type`, written with
   definite lengths, shortest heads, `type` first and then the fields in
   declaration order, and no tags or floats. A decoder accepts the members
   in any order and refuses trailing bytes. An unknown `type` is its own
   error, so a receiver can skip a family it does not know yet.
5. Amended by [ADR 0036](0036-image-assets-on-the-wire.md): an image reference in the config is replaced by the name, size and timing of its frames before the text is made. **A placement's config travels to the board as text, its RFC 8785
   form**, computed by the backend; in the screen config the web app edits
   it is a JSON object. ADR 0018 made those bytes what a widget reads, and
   producing them needs ECMAScript's number formatting, which the backend
   already has (the test host's `config::canonical`) and the firmware would
   otherwise have to write in C.
6. Amended by [ADR 0036](0036-image-assets-on-the-wire.md): the hello has an optional field, absent from firmware that knows no asset message. **Unknown fields are refused** in every type (`additionalProperties:
   false`). The fixtures and the hand-written decoders then agree on exactly
   one accepted shape; a later field is added by a spec that also says how
   older firmware, which states its version in the hello, is treated.
7. Amended by [ADR 0029](0029-wire-limits-are-the-boards.md): the limits are the board's, at most 16 placements and an encoded config push of at most 65536 bytes. **Limits are part of the types**: panel sides 1 to 16384 and layer sides
   1 to 4096 (ADR 0018), at most 64 placements, a placement's config text at
   most 8192 bytes, short ids by pattern. A decoder on a board with fixed
   memory needs bounds, and stating them once in Rust puts them in the
   schemas, the TypeScript and the fixtures alike.

## Alternatives considered

- **Integer map keys** (smaller frames): the schemas would no longer
  describe the CBOR directly, every host would need a key table, and the
  frames are small beside the 60 Hz rendering budget either way.
- **Externally tagged or adjacently tagged enums** (serde's default
  `{ "hello": { ... } }`): one more level of nesting in every decoder and in
  the TypeScript for no gain; a `type` member reads the same in JSON, CBOR
  and TypeScript.
- **A config as a nested CBOR map**: the board would have to produce the
  RFC 8785 bytes itself, including ECMAScript's shortest round-trip number
  formatting, in C on the render path's neighbour core.
- **Hand-written schemas or protobuf**: rejected by design-tree R5.Q3.
- **Fixtures as hand-written JSON beside the generated schemas**: a second
  source of truth that the committed-output check could not cover.
- **The TypeScript as its own workspace package**: `web/` would depend on a
  package it does not import yet, which knip reports.
- **Tolerating unknown fields**: kinder to old firmware, but there is no
  deployed firmware to be kind to before OTA exists, and it lets a misspelled
  field pass silently through every host.

## Consequences

- `backend/check.sh`, and so CI's `test` job, fails when the committed
  schemas or fixtures differ from what Rust emits; `pnpm test` fails when
  the committed TypeScript differs from what the schemas generate.
- `firmware-screen-config` writes its decoders to decision 4 and tests them
  against `schemas/product/fixtures/index.json`; it never formats JSON
  numbers.
- `backend-screen-store-and-relay` stores the screen config as JSON and
  converts it with `BoardScreen::from_screen_config` before pushing.
