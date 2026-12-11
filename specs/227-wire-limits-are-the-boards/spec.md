# 227. The wire's limits are the board's: a screen holds at most 16 placements and its config push encodes to at most 65536 bytes

Status: written 2026-12-11 for issue #986 (a possible design flaw, settled
by this stage's own investigation and recorded in
[ADR 0029](../../docs/decisions/0029-wire-limits-are-the-boards.md)); a
spec derived from its parent design needs no maintainer approval
(delivery-system design section 11). It marks as amended
[spec 210](../210-screen-config-and-type-sharing/spec.md) AC-2 (the
placement limit and the encoded size; AC-1 and AC-2 here), AC-6 (the same
limits on the config push and in the decoder's `limit`; AC-1 and AC-2 here)
and AC-9 (the rejected fixture of too many placements; AC-3 here). Spec 210
is built (issue #437 closed). It also marks as amended
[spec 224](../224-firmware-screen-config/spec.md) AC-3 (the decoder's 64
placements become 16; AC-1 here), with the clause "applying once 227 is
built": spec 224 is unbuilt (issue #440 open) and its own build carries
the amendment out, so this spec changes no firmware file. It amends
[ADR 0027](../../docs/decisions/0027-wire-types-and-cbor-shape.md)
decision 7, marked in this PR.
Class: product. Domain: backend (no sensitive path: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Rust types are the source of the wire format") and its child
[spec 210](../210-screen-config-and-type-sharing/spec.md) (the wire crate,
its schemas and fixtures);
[ADR 0027](../../docs/decisions/0027-wire-types-and-cbor-shape.md)
decision 7 (limits are part of the types, because a board's decoder needs
bounds); [spec 128](../128-firmware-wasm-runtime/spec.md) (the widget host
and its `WH_MAX_PLACEMENTS`); [spec 182](../182-firmware-relay-client/spec.md)
AC-7 (the board's `max_down`);
[spec 217](../217-backend-screen-store-and-relay/spec.md) AC-11 (b) (the
relay's 65536-byte frame), AC-16 and AC-17 (the write and apply checks,
which run `ScreenConfig::validate`), and section 5 (no acknowledgement of a
push, so the backend cannot know what a board holds);
[product spec](../../docs/product-spec.md) section 7.3 (an applied screen is
what the board runs).

## 1. Goal

A screen the backend accepts is one the board can run. The wire crate
states the board's limits, so the backend's write and apply checks (spec
217 AC-16, AC-17), which run `ScreenConfig::validate`, refuse a screen of
more placements than the widget host runs or whose config push is larger
than the board receives, instead of storing it, reporting it applied and
pushed, and leaving the board on its earlier screen.

### What the issue found

ADR 0027 decision 7 set the wire's limits at 64 placements and 8192 bytes
of RFC 8785 config text per placement. The board runs 16 placements
(`WH_MAX_PLACEMENTS` in `firmware/components/wasm/include/wh_host.h`;
`wh_scene.c` refuses a scene with more) and receives a downlink frame of at
most `max_down` bytes, whose range in `firmware/main/Kconfig.projbuild`
ends at 65536. 64 configs of 8192 bytes are 524288 bytes. The wire has no
acknowledgement of a push (spec 210 section 2), so a screen over either
limit passes every check, is marked applied, is reported `pushed`, and
never shows. Over 65536 bytes it is worse: the board closes on the frame,
reconnects, is sent the same push after its hello (spec 217 AC-10), and
closes again.

### The decision *(agent's call, [ADR 0029](../../docs/decisions/0029-wire-limits-are-the-boards.md))*

The wire's limits become the board's: at most 16 placements, and the
encoded config push at most 65536 bytes. A test keeps the firmware's two
numbers equal to the wire's. The board's 16 is what the runtime spike
measured; raising it needs measurement on the board, while lowering the
wire's costs a constant, two schemas, one fixture and a regeneration, with
no deployed firmware, stored screen or editor yet. A hello carrying the
board's limits and an acknowledgement of a push were weighed in the ADR:
the first adds a field to report numbers every v0 board shares, the second
reports a refusal only after the apply and cannot arrive for a frame the
board closed on.

## 2. Out of scope

- **An acknowledgement of a config push**, for refusals no limit predicts
  (a flash write that fails, a widget the firmware lacks): `rest-of-v0`,
  as spec 210 section 2 and spec 217 section 2 leave it.
- **Raising the widget host's 16 placements** or changing the firmware in
  any way. This spec reads two firmware files and changes none.
- **The hello carrying a board's limits.** Every v0 board shares them; a
  later spec adds such a field once boards differ (ADR 0029).
- **The default of `PANELATOR_RELAY_MAX_DOWN`.** It is 16384 on `main`, and
  `firmware-screen-config` (issue #440, spec 224) sets
  it to the range's top, 65536, with the receive buffer that needs. This
  spec holds the range's top equal to the wire's limit (AC-4); a board
  built with a smaller value is a build choice outside the default image.
- **The relay's own frame cap.** Spec 217 AC-11 (b) caps an incoming frame
  at 65536 bytes, the same number; whether its implementation names the
  wire's constant is spec 217's.
- **A limit on the decoders' input length.** `decode_backend_message`
  refuses an over-size push through `BoardScreen::validate` (AC-2); the
  transports cap frames before any decoder runs.
- Any other limit of spec 210 (panel and layer sides, the 8192 bytes of
  one config, ids, versions), the manifest, the hello, spec 217's API and
  the web app beyond regenerating `web/src/shared/api/wire.gen.ts`.

## 3. Acceptance criteria

Terms. *The crate* is `backend/crates/wire/` (`panelator-wire`). *The
encoded push* of a board screen is the byte length of `encode` of
`BackendMessage::ConfigPush` carrying it. *The encoded push* of a screen
config is that of the board screen `BoardScreen::from_screen_config` would
make of it: the same panel and placements, each config as its RFC 8785
text. *The regenerate command* is `pnpm -F @panelator/schema-types
generate` (spec 210).

- AC-1. **At most 16 placements.** The crate's `MAX_PLACEMENTS` is 16.
  Given a screen config or a board screen of 16 placements otherwise
  valid, when it is validated, then it passes; given 17, then
  `ScreenConfig::validate` and `BoardScreen::validate` return a problem at
  `/placements` naming 16, and `decode_backend_message` of a config push
  of 17 placements returns `limit`. The emitted schemas give
  `placements` `"maxItems": 16` in `screen-config.schema.json` and in
  `backend-message.schema.json`, and every doc comment that said 64
  placements says 16.

- AC-2. **The encoded push is at most 65536 bytes.** The crate has a
  public constant `MAX_MESSAGE_BYTES`, 65536, documented as the largest
  encoded relay message a board receives. Given a screen config every one
  of whose configs has an RFC 8785 form, when `ScreenConfig::validate`
  runs, then given its encoded push is at most `MAX_MESSAGE_BYTES` no
  problem is added for it, and given it is longer, a problem at
  `/placements` names the encoded length and 65536; every other problem is
  still returned beside it. `BoardScreen::validate` checks its own encoded
  push the same way, so `decode_backend_message` returns `limit` for such
  a push and `BoardScreen::from_screen_config` returns the problem and no
  board screen. Given a screen config whose encoded push is exactly 65536
  bytes, then it passes; given one of 65537, then it fails with that
  problem (the test sizes one placement's config text to reach each
  length). Given 16 placements each with a config whose RFC 8785 form is
  8000 bytes, then validation fails with that problem and with no problem
  under any `/placements/<i>/config`. A config of at most 8192 bytes
  stays the per-placement limit (spec 210 AC-2).

- AC-3. **The fixtures.** Given the emitter, when it runs, then the
  rejected fixture `config-push-65-placements.cbor` is gone and
  `schemas/product/fixtures/config-push-17-placements.cbor`, a config push
  of 17 one-LED placements otherwise valid, is in `index.json` as rejected
  with `limit`. Every other fixture is unchanged. The committed schemas,
  fixtures and `web/src/shared/api/wire.gen.ts` are what the regenerate
  command writes, so spec 210 AC-10 and AC-12 pass.

- AC-4. **The firmware's numbers equal the wire's.** Given the crate's
  test `board_limits`, when it runs under `backend/check.sh`, then it
  reads `firmware/components/wasm/include/wh_host.h` and finds the line
  defining `WH_MAX_PLACEMENTS`, and reads `firmware/main/Kconfig.projbuild`
  and finds the `range` line of `config PANELATOR_RELAY_MAX_DOWN`, and
  asserts that `WH_MAX_PLACEMENTS` equals `MAX_PLACEMENTS` and that the
  range's top equals `MAX_MESSAGE_BYTES`. Given either line missing or
  unparsable, or either number different, then the test fails naming the
  file, the number found and the wire's constant. The paths are relative
  to `CARGO_MANIFEST_DIR`, as the crate's other tests read
  `schemas/product/` and `widgets/`.

- AC-5. **The records.** ADR 0027 decision 7 carries a mark naming ADR
  0029 (written in this spec's PR), and the crate's doc comments on
  `MAX_PLACEMENTS` and `MAX_MESSAGE_BYTES` name the firmware constant each
  equals and AC-4's test.

## 4. Interfaces and files

No file this spec has the implementation change or add matches
`agents/sensitive-paths.txt`: the crate has no `relay` directory (spec 210
AC-1), and the two firmware files AC-4's test reads are read, not changed.

Changed:

- `backend/crates/wire/src/screen.rs` — `MAX_PLACEMENTS` 16, the schema
  attribute and doc comment of `ScreenConfig::placements`, the new
  `MAX_MESSAGE_BYTES`, the encoded-push check in `ScreenConfig::validate`
  (AC-1, AC-2, AC-5).
- `backend/crates/wire/src/message.rs` — the schema attribute and doc
  comment of `BoardScreen::placements`, the encoded-push check in
  `BoardScreen::validate` (AC-1, AC-2).
- `backend/crates/wire/src/lib.rs` — re-exports `MAX_MESSAGE_BYTES` if the
  crate re-exports its constants there.
- `backend/crates/wire/src/fixtures.rs` — the 17-placement rejected
  fixture in place of the 65-placement one (AC-3).
- `backend/crates/wire/tests/rules.rs` — the placement tests at 16 and 17
  and the encoded-push tests of AC-2.
- `backend/crates/wire/README.md` — the limits, if it states them.
- `schemas/product/screen-config.schema.json`,
  `schemas/product/backend-message.schema.json`,
  `schemas/product/fixtures/index.json`, and
  `schemas/product/fixtures/config-push-17-placements.cbor` in place of
  `schemas/product/fixtures/config-push-65-placements.cbor` — regenerated
  (AC-3).
- `web/src/shared/api/wire.gen.ts` — regenerated (AC-3).

New:

- `backend/crates/wire/tests/board_limits.rs` — AC-4's test.

Read, not changed: `firmware/components/wasm/include/wh_host.h`,
`firmware/main/Kconfig.projbuild`.

Public Rust interface added to `panelator_wire`: `MAX_MESSAGE_BYTES:
usize`. `MAX_PLACEMENTS` keeps its name and type.

## 5. Design notes *(agent's calls)*

- **Check the encoded length, not a smaller per-config limit.** Sixteen
  configs of about 3500 bytes fit one frame; a per-config limit that
  guarantees it would refuse one large config on a screen with room for
  it. The encoded length is exactly what the board's frame limit bounds.
  It is computed by encoding, so it cannot drift from what the backend
  sends.
- **The problem is at `/placements`.** No one placement is at fault; the
  editor shows it beside the list, and spec 217 AC-16 reports it under
  `/config/placements`.
- **The test reads the firmware's files** rather than the firmware reading
  the wire's numbers, because the wire crate is the source of the types
  (ADR 0027) and `backend/check.sh` runs on every pull request in CI's
  `test` job; the crate's tests already read `sdk/`, `schemas/` and
  `widgets/` the same way.
- **Spec 224's decoder.** Spec 224 (issue #440, on `main`, unbuilt) has
  its hand-written decoder hold at most 64 placements (its AC-3) and test
  every rejected fixture of `schemas/product/fixtures/index.json` against
  the kind the index names (its AC-4). Spec 224 AC-3 carries the mark
  "Amended by spec 227 AC-1, applying once 227 is built": the decoder
  holds at most 16 placements and returns `limit` for more, so the index's
  17-placement push expects `limit` there too. Spec 224's own build carries
  this out; the plain amendment is right because that spec is unbuilt, and
  this spec's build changes no firmware file. The board's refusal of more
  than `WH_MAX_PLACEMENTS` (spec 224 AC-7, reason `placements`) remains for
  a decoder that lets it through, and a push the backend sends never
  reaches it.

## 6. Verification

- `backend/check.sh` passes, including `rules` (AC-1, AC-2), `committed`
  and `round_trip` (spec 210 AC-10, AC-13, with the new fixture) and
  `board_limits` (AC-4). Changing `WH_MAX_PLACEMENTS` to 17 in a scratch
  copy, or the `range` top to 32768, makes `board_limits` fail naming the
  file and both numbers; restoring it passes.
- `pnpm test` passes, including `tools/schema-types/test/schema-types.test.ts`
  (spec 210 AC-12) with the regenerated TypeScript.
- Running the regenerate command on the implementation's tree leaves
  `git status` clean.

## 7. Open decisions

None.
