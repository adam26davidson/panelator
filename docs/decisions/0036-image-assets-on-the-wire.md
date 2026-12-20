# 0036. Image assets on the wire: frames pushed by name, what the board holds said in its hello, the timing in the resolved config

Status: accepted
Date: 2026-12-20
Decided by: the spec stage of issue #912 (delivery-system design section 3: a
large decision with one clearly right answer under what the product spec,
[ADR 0017](0017-widget-abi-v0-shape.md) and
[ADR 0027](0027-wire-types-and-cbor-shape.md) already fix, recorded with its
reasoning). Amends ADR 0027 decisions 4, 5 and 6. Carried by
[specs/349-backend-assets/spec.md](../../specs/349-backend-assets/spec.md).

## Context

Product spec 5.3 has the backend transcode an upload to raw RGB frames at the
placement's size, and the board only blit. The ABI's `draw_image` takes a
name and a frame number; it gives a widget neither an asset's frame count nor
its timing, and no child of the build design plans an import for them. Two
placements may show one upload at two sizes. A board keeps its assets across
reconnects, and the backend must not send megabytes it already has. Boards
in use run firmware that knows no asset message.

## Decision

1. **What a board holds is the transcoded frames, under a name that says what
   they are**: `<asset id>-<width>x<height>-<fit>`. An upload never changes,
   so the name stands for the same frames for ever, can be written before
   anything is transcoded, and tells a board it lacks them after a resize.
2. **The backend resolves a screen when it is applied.** A stored config
   holds a reference, `{ "asset", "fit" }`; the config pushed to the board
   holds in its place `{ "name", "width", "height", "frames", "delays_ms" }`.
   The widget reads all it needs from its config and calls `draw_image` with
   the name. The ABI gains nothing.
3. **The board says what it holds in its hello**, in an optional field
   `assets`. A hello without it is from firmware that knows no asset message,
   and the backend then sends none.
4. **The backend decides what is sent and dropped**: a begin with the size
   and the SHA-256, chunks, the config push after them, and a drop list. The
   board answers each asset with one result.
5. **A chunk's bytes are a CBOR byte string**, the first in the protocol. In
   the JSON form, which fixtures and schemas describe, they are base64url.

## Alternatives considered

- **An ABI import for frame count and timing.** It needs the document, the
  SDK, the test host and two more hosts, each a child the design does not
  have, to give a widget numbers the backend knew when it built the config.
- **The host resolves a name by the placement's size**, so the stored config
  goes to the board unchanged. The host would hold the fit rule and the
  widget still would not know the timing.
- **Names that are a hash of the frames.** The same frames would be sent
  once, but a name could be known only after transcoding, so a check of the
  cap or a list of what is missing would have to do the work first. The hash
  is still sent, to check what arrived.
- **The board asks for what it lacks after the config push.** The screen
  would show without its images, and the push could no longer mean "the board
  can now draw this". It also needs a timeout for firmware that never asks.
- **A separate inventory message after the challenge.** The backend would
  have to wait for it before each first push, and guess when it will not come.
- **base64url text in CBOR too**, as the keys and nonces are: a third more
  bytes over a slow radio and a decode step on the board, for megabytes.

## Consequences

- The hello keeps its bytes for firmware that does not send the field, so no
  board in use is affected; new firmware needs a backend with this spec.
- A change to how frames are computed must change the name, or boards keep
  the old frames. The spec that makes it adds a part to the name.
- The editor's simulator must resolve a draft the same way. The API gives it
  the frame count, the timing and the frames (spec 349).
- A later family that pushes files (a widget module) adds its own begin and
  can use the same chunks.
