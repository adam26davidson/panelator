# Runtime spike measurement (spec 191, issue #436)

Partial log, committed under AC-14. The runs read the console; no one saw the
panel. Firmware: head `a75fca7` (the machinery of AC-1 to AC-8), no speed-up
made under AC-10.

## Runs (budget 16000 µs unless noted)

| Run (check) | mode | scene | fps | late rise | frame_us_avg | widgets_us_max | compose_us_max | min free_heap | min free_psram | pass |
|---|---|---|---|---|---|---|---|---|---|---|
| hil (pull_request, budget 4000, URL https://github.com/adam26davidson/panelator/runs/148419756164) | interp | spike | 59.72-60.12 | 0 | 11734 | 16971 | 2225 | 6748255 | 6735130 | no: overruns rose 3627, spike-image 0 calls (every call over 4000 µs) |
| hil-interp-spike-plus5-b16000 (https://github.com/adam26davidson/panelator/runs/148435961727) | interp | spike-plus5 | 27.15-27.37 | 3988 | 36525 | 37166 | 11701 | 5860559 | 5849096 | no |
| hil-aot-spike-plus5-b16000 (https://github.com/adam26davidson/panelator/runs/148428444423) | aot | spike-plus5 | 27.56-27.96 | 3931 | 35975 | 35972 | 11605 | 5566027 | 5555340 | no |

The `spike` runs at budget 16000 (both modes) did not report before this
stage ended (`hil-interp-b16000` was still running); they are not counted.

## Per-placement call times, spike-plus5 (us_avg_max / us_max)

| i | module | interp | aot |
|---|---|---|---|
| 0 | spike-image | 5696 / 7850 | 5523 / 7311 |
| 1 | spike-clock | 3269 / 4559 | 2674 / 3050 |
| 2 | spike-scroll | 1068 / 1909 | 985 / 1652 |
| 3 | spike-clock | 5493 / 7151 | 4740 / 6343 |
| 4 | spike-scroll | 2911 / 4410 | 2826 / 4075 |
| 5 | spike-image | 5926 / 8087 | 5803 / 7713 |
| 6 | spike-clock | 5859 / 7416 | 4894 / 6233 |
| 7 | spike-scroll | 2969 / 4430 | 2843 / 4133 |

## Findings

- Neither mode holds 60 Hz with eight layers: both run at about 27-28 fps,
  `late` rises about 3900 in the window, and the scrolls get 3327 calls where
  6534 are needed.
- AOT is only 3-15 % faster than the interpreter per call, and frames are
  36 ms in both. The time is therefore not mostly bytecode execution: the
  cost is in the host side (host calls, PSRAM-resident linear memory and
  framebuffers, composition at 11.6 ms for eight full-panel half-transparent
  layers). Choosing the mode would not fix it.
- Even the three-widget scene in the interpreter spends 11.7 ms average per
  frame; spike-image alone takes over 4 ms a call (and 5.5 ms with eight layers).
- Composition alone is 11.6 ms of the 16.7 ms frame with eight layers.

## AC-16: profiling and speed-ups (maintainer answer, question #7557316957)

The maintainer chose to "Continue WASM profiling and optimization, retaining
the existing pass rule". The rule, the scenes and the budgets are unchanged.

### What the first numbers already locate

Before any on-board profile, the code read against the numbers points at the
host side:

- `spike-image` makes two `draw_image` calls and nothing else, so its 4 ms
  (interp, `spike`) to 5.5 ms (`spike-plus5`) a call is almost all host code,
  and AOT barely changes it (5523 vs 5696 µs mean). `pc_layer_image` walked
  every pixel of the layer for each blit, with 64-bit bounds checks and a
  per-pixel `pc_layer_pixel` call (64-bit compares again), on a 32-bit core.
- `draw_fill` (every `spike-scroll` and `spike-clock` call starts with one)
  wrote the layer's 8192 pixels the same way, one checked pixel at a time.
- The compositor did two integer divisions by 255 for every pixel of every
  half-transparent layer (one for the alpha, one a channel, three channels):
  with eight full-panel layers at opacity 128, about 260,000 divisions a
  frame, in the 11.6 ms of composition.

### Changes (each its own commit)

1. **Fill, spans and the image blit clip once and copy runs** (`pc_layer.c`):
   a fill or span writes one pixel and doubles it with `memcpy`; a blit
   computes the covered rows and columns once and copies RGB to RGBA with no
   per-pixel check. Output is bit-identical: a new host test compares the blit
   at every clipping offset with a pixel-by-pixel reference, and the
   conformance golden frames pass on the host.
2. **The compositor's division by 255** (`pc_compose.c`): `(v + 1 + (v >> 8))
   >> 8`, exact for every value below 65535 (a host test checks all of them;
   the composition test now covers every alpha with every opacity), and the
   layer's opacity applied through a 256-entry table built once per layer.

Before: the numbers above (hil, interp, `spike`, budget 4000, run
https://github.com/adam26davidson/panelator/runs/148419756164, and the two
`spike-plus5` runs at 16000). After: the `hil` check on the head that carries
both commits, and the dispatched `spike-plus5` runs at 16000, are recorded
here when they report; this stage did not wait for the board.

Not yet changed, and next by the numbers: the present path
(`panel_present` converts each changed pixel through the HUB75 library's
`drawPixelRGB888`, `present_us_max` about 12-13 ms with three layers) and the
32 KiB copy of a layer into its scratch buffer before every call, both in
PSRAM. The per-part profile of AC-16 item 3 is not yet taken.

## Choice

None: no mode passes. No AC-12 change, no `sdk/widget-budget.md`; the
question goes to the maintainer (AC-14). AC-11's hashes were not taken.
