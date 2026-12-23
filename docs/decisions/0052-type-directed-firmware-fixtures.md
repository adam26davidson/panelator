# 0052. Dispatch firmware fixtures by message type and implemented codec

Status: accepted
Date: 2026-12-23
Decided by: the spec stage of issue #1072 *(agent's call)*. This is a
local test-equipment decision under delivery-system design section 3, not
a change to the product's wire format or testing promises. Carried by
[spec 410](../../specs/410-type-directed-firmware-fixtures/spec.md).

## Context

The [v0 build design](../designs/product-v0-build.md) section 6 deliberately
lands each relay family's Rust types and fixtures with the backend child,
then its firmware codec with a later child. Spec 224 AC-4 originally asked
firmware to test every backend-message fixture; its generator treated
anything not routed by filename as a config push. Identity, time, reports
and assets consequently needed family-specific firmware changes even while
only backend behaviour was being built. Several handlers are now present,
but another backend variant still falls into the screen lookup.

An accepted fixture has a JSON twin with its type. A rejected fixture need
not have a twin or even decodable bytes. Furthermore, firmware without a
family's decoder cannot reproduce that family's shape or limit errors:
[ADR 0027](0027-wire-types-and-cbor-shape.md) decision 4 instead gives an
unknown type its own error. Inferring only accepted types cannot fix both
problems.

## Decision

1. The Rust fixture definitions carry the exact `message_type` for every
   relay entry in the emitted index. Accepted types come from the
   serialised message. Rejected fixtures explicitly state the intended
   tag, even for malformed bytes; deliberate unknown-type fixtures state
   their unknown tag. This metadata changes no message payload.
2. The firmware generator has a positive mapping from (schema, message
   type) to implemented table handler. All fixtures of supported backend
   types, including rejected fixtures, keep their original expectations;
   supported board types keep accepted encoder comparisons. Filenames
   are labels, not routing information. There is no default config-push
   or hello interpretation.
3. An unsupported pair produces no row, accepted or rejected, and appears
   in a deterministic exclusion report. It is not recast as a test of a
   different type or given a rewritten expected error. The Rust tests
   continue checking every index entry against the Rust decoder and its
   original expectation. Direct firmware unknown-type tests remain.
4. Missing or invalid metadata and inconsistent accepted twins are errors,
   not exclusions. Shared index tests check these relationships, and
   generator regressions cover unsupported entries and renamed supported
   fixtures. Later firmware codecs add their positive handler with their
   tests; later backend-only variants need no firmware carve-out.

## Alternatives considered

- **Keep filename exclusions.** Repeats the cross-layer dependency at every
  backend family, and a name is not the protocol type.
- **Read only the accepted twin's type.** Cannot classify rejected fixtures
  and still sends unsupported validation failures to the wrong codec.
- **Decode the raw CBOR in the generator.** A second decoder cannot reliably
  recover intended type from malformed or missing-type fixtures and is
  unnecessary when the emitter already owns their definitions.
- **Require all Rust message types to have firmware codecs immediately.**
  Contradicts the deliberate backend-first child order and couples scopes.
- **Compare every unsupported rejection with unknown-type.** Rewrites the
  shared oracle instead of testing the message's actual validation and
  does not establish support for that family. The existing direct C tests
  already cover the unknown-type contract.

## Consequences

Spec 410 amends the universal coverage language in specs 224 and 235,
the fixture metadata/checks in spec 210, and the active time/report
filename rules in specs 247 and 348. No maintainer decision is changed.
Supported codec coverage does not shrink; unsupported families acquire
firmware fixture comparisons when their firmware child builds them.
The mapping must be extended with a new codec, but is not a list of
backend additions that firmware has to keep excluding by hand.
