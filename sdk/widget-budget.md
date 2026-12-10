# The widget budget

What a widget may spend on the board, from the runtime spike
([spec 191](../specs/191-runtime-spike-measurement/spec.md)). Every number
here comes from
[the dev-log](../dev-logs/2026-12-09-runtime-spike-measurement.md), from
runs on the ESP32-S3 board with the relay's traffic flowing.

## The execution mode

The board runs modules in WAMR's interpreter
([ADR 0019](../docs/decisions/0019-wasm-execution-mode.md)). It held a
stable 60 Hz with the three spike widgets and five more full-panel,
half-transparent layers.

## The per-call budget: 5500 µs

Each `pn_update` call may take at most **5500 µs**. A call over the budget
is ended. The frame it was drawing is skipped (the layer keeps what it
showed before), and the instance is replaced: a fresh one runs `pn_init`
before its next due update ([spec 128](../specs/128-firmware-wasm-runtime/spec.md)
AC-8). The budget is 1.25 times the longest call in the passing eight-layer
run (4235 µs, a spike-clock call), rounded up to a multiple of 500 µs.

`pn_init`'s budget is 100 ms. That is a draft: the spike did not measure
it.

## What a frame has left

A frame at 60 Hz is 16,666 µs. In the passing eight-layer window
(`spike-plus5`, interp):

- the longest frame took 28,283 µs: 16,666 µs less that is −11,617 µs. That
  frame is the once-a-second one in which the three clocks are all due,
  besides both images; the pacing absorbs it (no frame was late);
- the mean frame took 13,757 µs, which leaves 2,909 µs.

So a scene of eight layers like this one is near the limit. A widget that
draws at 60 Hz should take well under a millisecond a call.

## What calls cost

Each spike widget's calls in that window, in the interpreter (the most of
the five-second means, and the longest call):

| widget | rate | mean call | longest call |
|---|---|---|---|
| spike-clock (time, date and a seconds bar, 1 Hz) | 1 Hz | 2780-3117 µs | 3661-4235 µs |
| spike-scroll (a line of scrolling text) | 60 Hz | 584-689 µs | 1214-1335 µs |
| spike-image (an animated image) | 30 Hz | 1621-1680 µs | 2629-2708 µs |

The host composes every layer in every frame, whether or not its widget
drew. In the same window the longest composition of all eight layers took
8623 µs. A full-panel layer costs about 0.6-1.8 ms a frame to compose
(profile in the dev-log):

- an opaque layer is copied, the cheapest;
- a half-transparent layer is blended at every pixel, the dearest;
- rows a widget only filled cost the least, because the host keeps a fill
  as one colour.

## Memory

Each added full-panel layer cost about 173 KiB in the interpreter: 177,498
bytes of heap and 177,165 bytes of PSRAM. That is the difference between the
`spike` and `spike-plus5` runs' least free values, divided by 5. Nearly all
of it is PSRAM: the instance's linear memory, WAMR's state for it, and the
layer's two buffers (2 × 32 KiB for a full panel). With eight layers the
board still had 5,773,248 bytes of PSRAM free. A
widget's linear memory is at most the ABI's 4 pages (256 KiB,
[widget ABI](../docs/widget-abi.md)).
