# 0035. Host animations move a content buffer that may be larger than the layer, and a module is served the version it states

Status: accepted
Date: 2026-12-20
Decided by: the spec stage of issue #905 (delivery-system design section 3:
decisions of structure with one clearly right answer under what the product
spec and ADR 0017 already fix, recorded with their reasoning). Carried by
[specs/347-abi-fonts-and-host-animations/spec.md](../../specs/347-abi-fonts-and-host-animations/spec.md).

## Context

Product spec 3.2: "The host provides animations (scroll, fade) so widgets
rarely need per-frame code." ADR 0017 fixes the rest of the model: retained
layers, draw calls that set pixels, time in ticks, and integer rules that
three hosts in three languages must reproduce pixel for pixel. Open were what
a scroll moves, how its speed is stated, what a repeated request does, and
how a second minor version lives beside hosts that implement only the first.

## Decision

1. **A scroll moves the layer's content, and the content may be larger than
   the layer.** The line most in need of a scroll is the one wider than its
   layer. A widget may therefore ask for a content buffer larger than the
   layer. The layer keeps its place and size on the panel and shows a window
   of the content, which wraps at its edges.
2. **The buffer is capped**: 32768 pixels, or the layer's own size when that
   is larger. At the board's 4 bytes a pixel and two buffers a layer this is
   256 KiB a placement, so 16 placements (ADR 0029) need at most 4 MiB for
   layers of up to 32768 pixels, under the 5.7 MB of PSRAM the eight-layer
   run left free.
3. **Speed is whole pixels a second, position is an integer function of the
   tick.** `(speed * ticks) / 60` is the form of the rule that says when an
   update is due. A host that drops a frame still shows the right position at
   the next one.
4. **Asking again for what is already in force changes nothing.** A widget
   that repeats its request in every update would otherwise restart the
   movement each time, and a slow scroll would never move.
5. **A fade is one level for the whole layer**, multiplied into the
   placement's opacity once a frame, so the compositor's work per pixel is
   unchanged.
6. **A module is served the version it states.** A host of 0.2 refuses a 0.1
   module that imports a 0.2 function and treats the new font ids as unknown
   for it, so a module behaves the same on every host that loads it. The SDK
   states 0.1 unless the widget asks for 0.2, so the built-in clock keeps
   running on boards and in browsers that have only 0.1.

## Alternatives considered

- **Scroll only a layer-sized buffer**: a line wider than its layer would
  need the widget to redraw the incoming edge on time, which is the per-frame
  code the product spec wants to avoid.
- **A host call that scrolls a string**: no second buffer, but it scrolls
  text only, and the host would draw glyphs in every frame.
- **Fractions of a pixel per tick**: finer speeds, and a fixed-point
  convention to keep identical in three languages. Whole pixels a second
  already goes down to one pixel in 60 ticks.
- **Easing curves, loops and key frames**: none is in the product spec.
- **One SDK version for all widgets**: simpler, but the first rebuild of the
  clock would be refused by every board in use.

## Consequences

- A layer's memory on the board depends on what its widget asks for, up to
  the cap.
- Content larger than the cap is refused with a result the widget can act on.
- The compositor reads a window that wraps, so one layer row may come from
  two pieces of a content row.
