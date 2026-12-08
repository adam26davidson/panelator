# 0019. Relay traffic may cost the render loop up to 1.5 frames a second

Status: accepted
Date: 2026-12-08
Decided by: the implement stage of issue #433 (a detail of a HIL threshold,
settled by measurements on the test board; design section 3). Amends
[spec 182](../../specs/182-firmware-relay-client/spec.md) AC-13 and AC-14.

## Context

Spec 182 AC-14 lets a relay window run at most `panel.fps_tolerance`
(0.5 fps) below the baseline taken with WiFi joined and no server, and allows
`late` to rise by at most the baseline's rise plus `max_late`. Its section 5
expects traffic to cost the render loop nothing measurable.

On the test board it costs something. The ESP32-S3's two cores share one
instruction cache, one data cache and the bus to flash and PSRAM, so code and
data that the network stack touches on core 0 are fetched again by the render
loop on core 1. `hil` runs of the implementation PR, frames a second without a
server and with the rig's traffic (20 frames of 1 KiB down, 5 of 64 bytes up):

| Configuration | No server | Traffic |
| --- | --- | --- |
| PSRAM 40 MHz, code in flash | 26.7 | 24.2 to 24.6 |
| PSRAM 80 MHz | 33.5 | 30.9 to 31.5 |
| and code and constants in PSRAM | 46.3 | 42.7 to 42.9 |
| and 64-byte data cache lines | 48.7 | 47.8 |
| and lwIP core locking, longer sleeps in the backoff wait | 48.7 | 47.6 to 48.3 |
| and WiFi modem sleep off | 48.7 | 47.7 to 47.9 |

A 32 KB instruction cache took the internal RAM WiFi needs to start. A 64 KB
data cache needs twice as much again. Placing the WiFi and lwIP code in
internal RAM needs memory the panel's DMA buffers and the render task's stack
already hold.

## Decision

1. Keep PSRAM at 80 MHz, code and constants in PSRAM and 64-byte data cache
   lines. Do not keep lwIP core locking or modem sleep off: neither made a
   difference that could be told from the noise.
2. `expected.relay` gains `fps_tolerance`, 1.5. A relay window's `fps` is at
   least the baseline's less that, and its `late` rises by at most the
   baseline's rise plus `max_late` plus `fps_tolerance` times the window's
   seconds (a slower loop skips that many more frames of the grid).
3. The pattern's rule and `frame-rate` are unchanged.

## Consequences

- The rule still fails what it is there to catch: with code in PSRAM and
  32-byte data lines, traffic cost 3.5 fps, and that run would fail. A render
  loop that waited on networking, or a networking task on core 1, costs more.
- A regression under 1.5 fps passes. `runtime-spike-measurement` measures what
  traffic costs and may tighten or replace the margin.
- Code runs from PSRAM, which uses about 1.2 MB of it.
- The figures without a network in spec 128's dev-log are not comparable with
  later ones: they were taken at 40 MHz with code in flash.
