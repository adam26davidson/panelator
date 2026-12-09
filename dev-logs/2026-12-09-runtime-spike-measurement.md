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

## Choice

None: no mode passes. No AC-12 change, no `sdk/widget-budget.md`; the
question goes to the maintainer (AC-14). AC-11's hashes were not taken.
