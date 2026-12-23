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

**Where the fonts are.** The glyphs of the three fonts (Spleen, Unifont and
Unscii-8, about 1.75 MB of them Unifont's) are in the image's read-only
data and are read in place from flash. Read-only data is no longer copied
into PSRAM at boot (`CONFIG_SPIRAM_RODATA=n`); instructions still run from
PSRAM (`CONFIG_SPIRAM_FETCH_INSTRUCTIONS=y`). A font takes no heap.

In the default scene (`spike`, interp) the least free memory of the
`spike-load` window was 6,866,831 bytes of heap and 6,843,112 bytes of PSRAM
in the `hil` run of this work's measurement commit (3500c978), against 6,459,991 and 6,435,892 in
the latest run of `main` before it (2a4d71fb, read-only data in PSRAM):
406,840 and 407,220 bytes more. The
fonts took no PSRAM. The difference also holds the runtime's other changes,
so it is not the size of any one thing. Reading constants in flash has a
cost: the `spike-image` call, which reads its image from the image's
read-only data, took a mean of at most 3115 µs and at longest 4512 µs in
the `spike-load` window of that run, against the 1621-1680 µs and 2629-2708 µs
of the table above; the longest in the status lines the dev-log quotes was 5036 µs.

**A text call in each font.** Measured in the two runs (`host-still` and
`host-scroll`, ten placements, the relay's traffic flowing; the most over both
runs) of an earlier head of this work, c5ff9ed9. `spike-load` passed in both, but
both checks concluded `failure` in a later test (`reset-button`), so they are not
yet the numbers of record: the runs were dispatched again on the measurement
commit and had not reported when this was written (the dev-log says which).
Each call fills a 128 by 16 layer and draws one line:

| z | font and text | mean call (most `us_avg`) | longest call (`us_max`) | mean less z 3 | cell pixels | µs a cell pixel |
|---|---|---|---|---|---|---|
| 3 | Spleen 5x8, empty text | 154 µs | 323 µs | 0 µs | 0 |  |
| 4 | Spleen 5x8, `panelator 60 Hz` | 429 µs | 673 µs | 275 µs | 600 | 0.458 |
| 5 | Spleen 8x16, `panelator 60 Hz` | 631 µs | 968 µs | 477 µs | 1,920 | 0.248 |
| 6 | Unifont, `panelator 60 Hz` | 592 µs | 1030 µs | 438 µs | 1,920 | 0.228 |
| 7 | Unscii-8, `panelator 60 Hz` | 490 µs | 660 µs | 336 µs | 960 | 0.350 |
| 8 | Unifont, `Grüße, 東京 12:34` | 592 µs | 910 µs | 438 µs | 2,176 | 0.201 |

A Unifont line cost 0.94 times the Spleen 8x16 line of the same width and
cells (592 µs against 631 µs).

**A scrolled full-panel layer.** `host-still` and `host-scroll` differ only in
the speed of their last layer: a full panel at opacity 128 with a 512 by 64
content, still or moving at (-30, 7), beside nine other placements (the same runs of c5ff9ed9).

| | layer still | layer scrolled | what the motion adds |
|---|---|---|---|
| mean frame (most `frame_us_avg`) | 10,453 µs | 10,349 µs | -104 µs |
| longest composition (`compose_us_max`) | 6,325 µs | 6,377 µs | +52 µs |
| longest frame (`frame_us_max`) | 22,103 µs | 20,048 µs | -2,055 µs |
| least free PSRAM | 5,833,824 | 5,833,604 | -220 |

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
