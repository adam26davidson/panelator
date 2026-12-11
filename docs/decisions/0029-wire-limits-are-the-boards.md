# 0029. The wire's limits are the board's: 16 placements, and an encoded config push of at most 65536 bytes

Status: accepted
Date: 2026-12-11
Decided by: the spec stage of issue #986, a possible design flaw settled by
the stage's own investigation (delivery-system design section 3: a large
decision with one clearly right answer, recorded with its reasoning).
Amends [ADR 0027](0027-wire-types-and-cbor-shape.md) decision 7. Carried by
[specs/227-wire-limits-are-the-boards/spec.md](../../specs/227-wire-limits-are-the-boards/spec.md).

## Context

ADR 0027 decision 7 put limits in the wire types "because a decoder on a
board with fixed memory needs bounds", and set them at 64 placements and
8192 bytes of RFC 8785 config text per placement. The board's bounds are
smaller:

- The widget host runs at most 16 placements (`WH_MAX_PLACEMENTS` in
  `firmware/components/wasm/include/wh_host.h`; `wh_scene.c` refuses a
  scene with more). Sixteen is the number the runtime spike's memory and
  time were measured under (specs 128 and 191).
- The board accepts a downlink frame of at most `max_down` bytes
  (`PANELATOR_RELAY_MAX_DOWN` in `firmware/main/Kconfig.projbuild`, whose
  range ends at 65536). Spec 217 AC-11 (b) caps a relay frame at 65536
  bytes on the backend's side too. 64 configs of 8192 bytes are 524288
  bytes before any other field.

The backend learns nothing of what a board does with a push: the wire has
no acknowledgement (spec 210 section 2, spec 217 section 5), and none is
planned before `rest-of-v0`. So a screen inside the wire's limits but
outside the board's passes the backend's write and apply checks (spec 217
AC-16, AC-17), is reported applied and pushed, and is never shown: the
board refuses it (16 placements) or closes the connection on the frame
(65536 bytes), and since the backend pushes the applied screen after every
hello (spec 217 AC-10), the second case reconnects and fails again.

## Decision

1. **The wire's placement limit is the widget host's: at most 16
   placements** in a screen config and in a config push (`MAX_PLACEMENTS`
   becomes 16, and the schemas' `maxItems` with it).
2. **A screen's encoded config push is at most 65536 bytes**
   (`MAX_MESSAGE_BYTES`, a new constant of the wire crate): the length of
   `encode` of the `config_push` that carries it. `ScreenConfig::validate`
   and `BoardScreen::validate` check it, so the backend's write and apply
   checks, which run `ScreenConfig::validate`, refuse such a screen before
   it is stored or applied. A placement's config stays at most 8192 bytes:
   one config may still be large, sixteen large ones together may not.
3. **The firmware's numbers are held equal to the wire's by a test** in the
   wire crate, which reads `WH_MAX_PLACEMENTS` and the top of
   `PANELATOR_RELAY_MAX_DOWN`'s range from the firmware's files. A change
   to either side without the other fails `backend/check.sh`.

The wire crate stays the one place the limits are stated (ADR 0027
decision 7's reason); what changes is that they are the board's.

## Alternatives considered

- **Raise the board to the wire's 64 placements.** Nobody has measured the
  widget host's memory or frame time at 64 placements; the spike measured
  16. Raising it needs measurement on the board, and the board's receive
  limit would still be far below 64 configs of 8192 bytes. Lowering a wire
  limit now costs a constant, two schemas, a fixture and a regeneration:
  there is no deployed firmware, no stored screen and no editor yet. A
  later spec may raise both together, after measuring.
- **The hello carries the board's limits and the backend refuses at
  apply**, as the planned ABI-range check of #921 does with the ABI
  version. It adds a hello field and an older-firmware rule (ADR 0027
  decision 6) to report two numbers every v0 board shares, and a board that
  never connected would have nothing to check against. Worth it only once
  boards differ in these limits; then a later spec adds the field.
- **An acknowledgement of a config push.** It is `rest-of-v0`'s and covers
  refusals the backend cannot predict (flash, a missing widget), but only
  after the apply was reported. It does not stop the backend from storing
  a screen no board can run, and over 65536 bytes it would never arrive,
  since the board closes on the frame.
- **Lower the per-placement config to fit sixteen in one frame** (about
  3500 bytes each). It would refuse one large config on a screen that has
  room for it; checking the encoded total refuses exactly what does not
  fit.
- **Leave it to the rest of v0.** The layout editor (#441) would report
  every screen over the board's limits applied and never show it.

## Consequences

- `ScreenConfig::validate`, `BoardScreen::validate` and
  `decode_backend_message` refuse a screen of 17 placements; the rejected
  fixture of spec 210 AC-9 becomes a config push of 17 placements.
- The backend's write and apply checks (spec 217 AC-16, AC-17) refuse such
  screens through `ScreenConfig::validate` with no change to spec 217's
  text.
- The firmware's hand-written decoder (`firmware-screen-config`, spec 224,
  unbuilt) holds 64 placements in its text; spec 224 AC-3 is marked as
  amended by spec 227, and its own build makes the decoder hold 16 and
  return `limit` for 17, so it passes the same fixture index.
- An acknowledgement of a config push remains `rest-of-v0`'s, for the
  refusals no limit can predict.
