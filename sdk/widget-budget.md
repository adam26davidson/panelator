# The widget budget

What a widget may spend on the board, from the runtime spike
([spec 191](../specs/191-runtime-spike-measurement/spec.md)). Every number
here comes from
[the dev-log](../dev-logs/2026-12-09-runtime-spike-measurement.md) of the
runtime spike or from
[the dev-log](../dev-logs/2026-12-23-firmware-fonts-and-host-animations.md)
of the fonts and host animations
([spec 375](../specs/375-firmware-fonts-and-host-animations/spec.md)), from
runs on the ESP32-S3 board with the relay's traffic flowing.

The spike's tables and numbers below (the sections up to "Memory") were
measured with the image's read-only data copied into PSRAM
(`CONFIG_SPIRAM_RODATA=y`). They are not measurements of the present
default, in which read-only data stays in flash; "Text and host animations"
holds what was measured in the present configuration.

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

## Text and host animations

From widget ABI 0.2 the board draws text in four fonts and moves and fades a
layer itself ([spec 375](../specs/375-firmware-fonts-and-host-animations/spec.md)).
The budget is unchanged: 5500 µs a call.

**Historical measurements, not current-head verification.** The text, scrolling
and memory numbers below predate the integration of the built-in image module
and its two conformance scenes. They describe the explicitly named older
commits, not the current firmware. A new same-commit run set is still required;
see the [measurement record](../dev-logs/2026-12-23-firmware-fonts-and-host-animations.md).

**Where the fonts are.** The glyphs of the three fonts (Spleen, Unifont and
Unscii-8, about 1.75 MB of them Unifont's) are in the image's read-only
data and are read in place from flash. Read-only data is no longer copied
into PSRAM at boot (`CONFIG_SPIRAM_RODATA=n`); instructions still run from
PSRAM (`CONFIG_SPIRAM_FETCH_INSTRUCTIONS=y`). A font takes no heap.

In the default scene (`spike`, interp) the least free memory of the
`spike-load` window was 6,857,007 bytes of heap and 6,833,880 bytes of PSRAM
in the `hil` run of the earlier head 991f15e5, against 6,459,991 and 6,435,892 in
the latest run of `main` before it (2a4d71fb, read-only data in PSRAM):
397,016 and 397,988 bytes more. The
fonts took no PSRAM. The difference also holds the runtime's other changes,
so it is not the size of any one thing. Reading constants in flash has a
cost: the `spike-image` call, which reads its image from the image's
read-only data, took a mean of at most 3075 µs and at longest 4614 µs in
the `spike-load` window of that run, against the 1621-1680 µs and 2629-2708 µs
of the table above.

**A text call in each font.** Measured in the two runs (`host-still` and
`host-scroll`, ten placements, the relay's traffic flowing; the most over both
runs) on the earlier commit 0be207cf. `spike-load`
passed in both. The `host-still` check concluded `failure` in a later rig test
(`provision-claim-push`), so it is dispatched again and the numbers are not yet
those of a complete set (the dev-log says which runs are missing).
Each call fills a 128 by 16 layer and draws one line:

| z | font and text | mean call (most `us_avg`) | longest call (`us_max`) | mean less z 3 | cell pixels | µs a cell pixel |
|---|---|---|---|---|---|---|
| 3 | Spleen 5x8, empty text | 151 µs | 344 µs | 0 µs | 0 |  |
| 4 | Spleen 5x8, `panelator 60 Hz` | 431 µs | 811 µs | 280 µs | 600 | 0.467 |
| 5 | Spleen 8x16, `panelator 60 Hz` | 639 µs | 1038 µs | 488 µs | 1,920 | 0.254 |
| 6 | Unifont, `panelator 60 Hz` | 627 µs | 1020 µs | 476 µs | 1,920 | 0.248 |
| 7 | Unscii-8, `panelator 60 Hz` | 542 µs | 957 µs | 391 µs | 960 | 0.407 |
| 8 | Unifont, `Grüße, 東京 12:34` | 621 µs | 953 µs | 470 µs | 2,176 | 0.216 |

A Unifont line cost 0.98 times the Spleen 8x16 line of the same width and
cells (627 µs against 639 µs).

**A scrolled full-panel layer.** `host-still` and `host-scroll` differ only in
the speed of their last layer: a full panel at opacity 128 with a 512 by 64
content, still or moving at (-30, 7), beside nine other placements (the same runs).

| | layer still | layer scrolled | what the motion adds |
|---|---|---|---|
| mean frame (most `frame_us_avg`) | 10,479 µs | 10,391 µs | -88 µs |
| longest composition (`compose_us_max`) | 6,240 µs | 6,220 µs | -20 µs |
| longest frame (`frame_us_max`) | 20,266 µs | 19,983 µs | -283 µs |
| least free PSRAM | 5,824,592 | 5,824,576 | -16 |

Moving the layer added nothing that the two runs can tell from the difference
between any two runs: the frame's cost is that of the full-panel blended layer
itself, which the still scene pays too.

**The memory of a content.** A layer has two buffers of 4 bytes a pixel. A
content larger than its layer (`layer_content`) makes both buffers that
size: the largest content of a layer of at most 32,768 pixels is 32,768
pixels, 2 × 128 KiB = 256 KiB, from PSRAM.

**A scrolled or fading layer costs no call.** The host computes the
position and the level at every tick and the compositor applies them; the
widget is not called for it. What remains is the composition every layer
pays.
