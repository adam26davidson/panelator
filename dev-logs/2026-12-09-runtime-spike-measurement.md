# Runtime spike measurement (spec 191, issue #436)

**State: a mode is chosen: interp (AC-9), on the firmware of `17c608e`.**
The first measurement (below, on `a75fca7`) passed no mode; the maintainer
chose to "Continue WASM profiling and optimization, retaining the existing
pass rule" (maintainer answer, question #7557316957), which spec 191 AC-16
records. This log holds that first measurement, the `spike` runs, AC-11's
evidence, every change tried under AC-10 and AC-16 with its numbers, the
profile, the four runs of AC-10 on the firmware that judges, and the
choice. The published per-call budget *B* is 5500 µs
([ADR 0019](../docs/decisions/0019-wasm-execution-mode.md),
[`sdk/widget-budget.md`](../sdk/widget-budget.md)).

Every run read the board's console; no one saw the panel. Every row names
the commit whose firmware it measured.

**The branch was rebuilt on 2026-12-10.** The scheduler started this chain
again from `main` (`11b0055`); the earlier branch's work was restored from
PR #809's head (`434c4c8`) by cherry-picking its commits after `60158cd`
without the merge `c2fea4c` (`main` had changed nothing under `firmware/`,
`tools/hil/`, `sdk/` or `widgets/` since `60158cd`, so every pick applied
cleanly). The runs before that date name the old commits; on the rebuilt
branch they are:

| old | new | | old | new | | old | new |
|---|---|---|---|---|---|---|---|
| `65d560c` | `b3e9ed7` | | `df7ada5` | `b160dd4` | | `d9090e4` | `529acd8` |
| `de2dda7` | `002d11c` | | `fd0b967` | `797eba4` | | `0d89384` | `8926b32` |
| `8994b51` | `bb89fd1` | | `711be6b` | `9de6d22` | | `aefdaed` | `7581ad6` |
| `dc033e4` | `bfabc2e` | | `7cf9809` | `b493f0c` | | `1015fa4` | `6a91f1b` |
| `cdbac9d` | `7d2d141` | | `6b343b8` | `7257009` | | `cd94a86` | `7eda044` |
| `183ca8b` | `08793cf` | | `3d8daa2` | `63ecdbc` | | `49933a0` | `05eab4e` |
| `4d794b8` | `b35a28a` | | `92cc443` | `c5062b6` | | `434c4c8` | `4927966` |
| `84955a9` | `72b903e` | | | | | | |

`4927966` builds the same firmware as `49933a0` and `cd94a86` (only the
dev-log differs); it is the firmware that judges until a later change below
replaces it.

## Firmware measured

| Commit | What it adds to the firmware |
|---|---|
| `a75fca7` | the machinery of AC-1 to AC-8, no speed-up (the first measurement) |
| `dc033e4` | AOT code blocks aligned to the 64-byte data cache line (was 32): with 64-byte lines the cache sync rejected the 32-byte alignment once eight placements loaded; a fix, not a speed-up |
| `df7ada5` | AC-16 change 1 (`4d794b8`, layer fill, spans and image blit) and change 2 (`84955a9`, compositor's division by 255) |
| `fd0b967` | AC-16 change 3, the compositor's packed red/blue mix (reverted in `6b343b8`) |
| `6b343b8` | the profile fields (`711be6b`), AC-16 change 4 (`7cf9809`, the layer copied by a call's first drawing), change 3 reverted |
| `3d8daa2` | the same firmware as `6b343b8` (dev-log only) |
| `92cc443` | AC-16 change 5, the data cache's autoload over PSRAM |
| `d9090e4` | change 5 and AC-16 change 6 (image draws that cover one rectangle copy only the layer outside it) |
| `0d89384` | change 5 reverted (`0d89384`): change 4 and change 6 on `6b343b8`'s firmware |
| `1015fa4` | the profile of `711be6b` built only with `PANELATOR_WASM_PROFILE`, off by default: `0d89384`'s firmware without the profile's clock reads |
| `cd94a86` | mbedTLS's software AES and SHA instead of the DMA accelerators, which failed for want of internal DMA memory under `spike-plus5` (the relay failure); a fix of a failure that is not the rule, not a speed-up |
| `499878b` | the profile's per-layer composition and the present's wait and conversion (behind `PANELATOR_WASM_PROFILE`) |
| `41e64de` | AC-16 change 7, the present path converts a changed row pair at once |
| `b1f96c2` | change 8 (`ae85462`, a glyph clipped once) and change 9 (the image blit's staged rows) |
| `6c5fcd3` | change 10 (`a4b05a2`, superseded) and change 11 (a fill writes no pixel) |
| `ae64609` | change 12, the conversion writes two columns' words at once |
| `7922c06` | change 13, the compositor's rows preloaded into the data cache |
| `f7178df` | change 14, the conversion at depth 8 with constant shifts |
| `4a3579a` | change 15, the image blit's asset rows preloaded (never measured) |
| `17c608e` | **the firmware that judges**: `f7178df` without changes 9 (`82a5265`), 13 and 15 |
| `1dd1ab8` | the published budget, 5500 µs, as the Kconfig default (AC-12); otherwise `17c608e`'s firmware |

## The first measurement (`a75fca7`, budget 16000 µs unless noted)

| Run (check) | mode | scene | fps | late rise | frame_us_avg | widgets_us_max | compose_us_max | min free_heap | min free_psram | pass |
|---|---|---|---|---|---|---|---|---|---|---|
| hil (pull_request, budget 4000, https://github.com/adam26davidson/panelator/runs/148419756164) | interp | spike | 59.72-60.12 | 0 | 11734 | 16971 | 2225 | 6748255 | 6735130 | no: overruns rose 3627, spike-image 0 calls (every call over 4000 µs) |
| hil-interp-spike-plus5-b16000 (https://github.com/adam26davidson/panelator/runs/148435961727) | interp | spike-plus5 | 27.15-27.37 | 3988 | 36525 | 37166 | 11701 | 5860559 | 5849096 | no (conditions 2, 3, 5) |
| hil-aot-spike-plus5-b16000 (https://github.com/adam26davidson/panelator/runs/148428444423) | aot | spike-plus5 | 27.56-27.96 | 3931 | 35975 | 35972 | 11605 | 5566027 | 5555340 | no (conditions 2, 3, 5) |

The two `spike` runs at 16000 on `a75fca7` did not report before that stage
ended; they were dispatched again on `df7ada5` (next section).

Per-placement calls, spike-plus5 (us_avg max / us_max):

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

What it showed: both modes near 27-28 fps with eight layers, `late` rising
about 3900 in the window, the scrolls drawing 3327 calls where 6534 are
needed; AOT only 3-15 % faster per call, so the cost was mostly on the host
side; composition 11.6 ms of the 16.7 ms frame.

## AC-16 item 2: the `spike` runs and AC-11

Both `spike` runs at 16000, on `df7ada5`, passed `spike-load`:

- hil-interp-b16000, https://github.com/adam26davidson/panelator/runs/148601500204, success:
  `spike-load mode=interp scene=spike budget_us=16000 window_s=121 pass=true`;
  fps 59.88-60.12, late 0, overruns 0, rx 2419, tx 600, frame_us_max 19244,
  frame_us_avg 12849, widgets_us_max 8136, compose_us_max 2012,
  present_us_max 17106, min free_heap 6748303, free_psram 6735152;
  spike-image 3629 calls 2585/4079 µs, spike-clock 121 calls 2738/3485,
  spike-scroll 7258 calls 761/1574.
- hil-aot-b16000, https://github.com/adam26davidson/panelator/runs/148613626359, success:
  `spike-load mode=aot scene=spike budget_us=16000 window_s=121 pass=true`;
  fps 59.85-60.17, late 0, overruns 0, rx 2419, tx 604, frame_us_max 19011,
  frame_us_avg 12731, widgets_us_max 6859, compose_us_max 2014,
  present_us_max 16965, min free_heap 6594791, free_psram 6582440;
  spike-image 3630 calls 2503/3843 µs, spike-clock 121 calls 2361/2918,
  spike-scroll 7259 calls 653/1280.

These are not yet the judging runs (AC-16 item 5 repeats all four on the
firmware that judges).

**AC-11, the browser runs the identical modules.** `sdk/rust/build-widgets.sh`
in this worktree wrote:

| module | SHA-256 of `target/widgets/<module>.wasm` |
|---|---|
| spike-clock | `62c2b5dd66b1ea0a41576993a9bdb7ecb28524e4eebd759be7036ac19305efcc` |
| spike-scroll | `57f072638f1e905909a7c6f95a45ce5b1e76a9a2166af076a56c5a622d7490bd` |
| spike-image | `a8c475fc659e6768297a62dda469102ca395b0b5f4ced38885776dcd67497ade` |

On those files, in the same run, spec 115's golden tests passed under Node
(`pnpm --filter @panelator/simulator test`: 8 files, 114 tests, the four
scenes' "every captured frame equals its golden frame") and in Chromium
(`playwright test e2e/conformance.spec.ts --project=desktop`: 4 passed). The
same three hashes are the module hashes embedded in the board image CI built
for `fd0b967` (the `firmware-fd0b967…` artifact of run 48387303457, read
with `strings`): the board runs the bytes the browser ran. The board's own
`panelator module` lines were not captured by the runs up to `fd02862`: the
harness's stored log is of the last-good image it flashes back after a
non-`hil` run (AC-6), not of the image under test. Since `95adf8d`,
`runtime-boot`'s message keeps the runtime line and the module lines that
follow it, and the four runs repeated on the judging firmware (section
"The four runs again, with their lines") quote them and compare them with
this table name by name.

## AC-16 items 3 and 4: what the numbers locate, the changes, the profile

The frame with eight layers, from the status fields (`spike-plus5`,
interp, `df7ada5`): `frame_us_avg` 25818 µs, of which the widgets' calls up
to 26466 µs at the worst frame, composition 10998 µs max, the present path
8783 µs max (`present_us_max`, which includes the wait for the previous
flip).

### Change 1: fill, spans and the image blit clip once and copy runs (`4d794b8`, `pc_layer.c`)

`spike-image` makes two `draw_image` calls and nothing else, and its cost
barely moved with AOT, so it was host code: the blit walked every pixel
with 64-bit bounds checks and a per-pixel call. A fill or span now writes
one pixel and doubles it with `memcpy`; a blit computes the covered rows
and columns once and copies RGB to RGBA with no per-pixel check. Output is
bit-identical (a host test compares the blit at every clipping offset with
a pixel-by-pixel reference; the golden frames pass on the host and on the
board).

### Change 2: the compositor's division by 255 (`84955a9`, `pc_compose.c`)

`(v + 1 + (v >> 8)) >> 8`, exact below 65535 (a host test checks every
value), and the layer's opacity through a 256-entry table per layer.

Changes 1 and 2 were measured together on `df7ada5`, against `a75fca7`:

| | interp before | interp after | aot before | aot after |
|---|---|---|---|---|
| run | 148435961727 | https://github.com/adam26davidson/panelator/runs/148585558711 | 148428444423 | https://github.com/adam26davidson/panelator/runs/148593345821 |
| fps | 27.15-27.37 | 38.19-39.17 | 27.56-27.96 | 39.57-40.16 |
| late rise | 3988 | 2600 | 3931 | 2464 |
| frame_us_avg | 36525 | 25818 | 35975 | 24994 |
| frame_us_max | | 45602 | | 40616 |
| widgets_us_max | 37166 | 26466 | 35972 | 23073 |
| compose_us_max | 11701 | 10998 | 11605 | 11140 |
| present_us_max | | 8783 | | 8906 |
| spike-image us_avg (i=0 / i=5) | 5696 / 5926 | 2634 / 2884 | 5523 / 5803 | 2436 / 2741 |
| spike-clock us_avg (i=3 / i=6) | 5493 / 5859 | 4209 / 4242 | 4740 / 4894 | 3977 / 4026 |
| spike-scroll us_avg (i=4 / i=7) | 2911 / 2969 | 2117 / 2181 | 2826 / 2843 | 1954 / 2097 |
| scroll calls in the window | 3327 | 4715 | | 4855 |
| min free_heap / free_psram | 5860559 / 5849096 | 5860763 / 5849264 | 5566027 / 5555340 | 5566219 / 5555556 |

Both modes still fail conditions 2, 3 and 5 (`spike-load ... pass=false`),
but each about 11 ms a frame faster: change 1 more than halved
`spike-image` and cut the fills; composition barely moved (11.7 to 11.0
ms), so change 2 is kept for its exactness test and small gain only.

The `hil` check on `df7ada5` (interp, `spike`, budget 4000,
https://github.com/adam26davidson/panelator/runs/148589396583) passed
`spike-load` (fps 59.92-60.12, late 0, overruns 0, frame_us_avg 13025,
spike-image us_max 4104), where on `a75fca7` every spike-image call had
been over 4000 µs.

### Change 3: the compositor mixes red and blue in one word (`fd0b967`), reverted

Two 16-bit lanes of one word take red and blue through the same exact sum
and division, two multiplications fewer per blended pixel (a host test
compared every channel value on every value under it at every opacity).
On the board it made no mode faster, so it is reverted (`6b343b8`), as AC-16
item 4 says:

| | interp `df7ada5` | interp `fd0b967` | aot `df7ada5` | aot `fd0b967` |
|---|---|---|---|---|
| run | 148585558711 | https://github.com/adam26davidson/panelator/runs/148605328347 | 148593345821 | https://github.com/adam26davidson/panelator/runs/148617339972 |
| fps | 38.19-39.17 | 38.19-38.98 | 39.57-40.16 | 39.37-40.16 |
| late rise | 2600 | 2614 | 2464 | 2461 |
| frame_us_avg | 25818 | 25896 | 24994 | 25042 |
| compose_us_max | 10998 | 11290 | 11140 | 11292 |

The composition is therefore not bound by its arithmetic: eight layers of
32 KiB each are read from PSRAM every frame (the layers live in PSRAM, see
below), which is the next thing to move or avoid.

The `hil` check on `fd0b967` (https://github.com/adam26davidson/panelator/runs/148609160529)
passed `spike-load` (interp, `spike`, budget 4000: fps 59.91-60.13, late 0,
overruns 0).

### Change 4: a call's layer is copied by its first drawing, not before a fill (`7cf9809`, `wh_scene.c`, `wh_imports.c`)

Every call began with a 32 KiB PSRAM-to-PSRAM copy of the layer into the
buffer it draws in, so that an ended call leaves the composed layer as it
was. Now the first drawing import of a call makes the copy, and a fill,
which writes every pixel, makes none; a call that draws nothing keeps the
layer. `spike-clock` and `spike-scroll` start every call with a fill. The
bound on every call and every check on a module's memory are unchanged.

### The profile (`711be6b`)

Each calls line now ends with `copy_us`, `draw_us`, `text_us` and
`image_us`: the per-call means, over the same calls as `us_avg`, of the
layer's copy and of the time inside the drawing (fill, pixel, line, rect,
circle), text (draw and width) and image imports. The other imports return
a value at once and are not timed. `us_avg` less those is the module's own
code and the call's overhead. The profile reads the clock twice around each
timed import and the copy; `spike-load` does not read it. As `711be6b` built
it, it was always on, and its cost was never measured, so the runs from
`6b343b8` to `0d89384` (the profile above, changes 4 and 6) had it on.
Since the change "The profile behind a Kconfig option" below, it is built
only with `PANELATOR_WASM_PROFILE` (off by default), and no run that judges
a mode has it on. Composition, the present path (with the flip wait) and the whole
frame are the status line's `compose_us_max`, `present_us_max`,
`flip_us_max` and `frame_us_avg`; the rest of the render loop is the frame
less those.

Where the large buffers live (from the code and the runtime line
`mem=psram`): each instance's linear memory, each layer's two buffers
(2 × 32 KiB for a full-panel layer) and WAMR's heap are allocated from
PSRAM (`MEMORY_CAPS`, `firmware/main/wasm/pn_platform.c`); in `aot` the
loaded code and its memory are in PSRAM too (`pn_aot_memory.c`). The
composed framebuffer and the present path's two shadow buffers prefer
internal RAM (`heap_caps_calloc_prefer`, `main.c`, `panel_hub75.cpp`); the
panel driver's 128 KiB of DMA buffers are the HUB75 library's. Eight
full-panel layers need 512 KiB for their buffers, more than the internal
RAM left beside the DMA buffers and networking (about 300 KiB at boot), so
moving all layers to internal RAM is not possible as they are.

The profile runs on `6b343b8`, which also measure change 4 against
`fd0b967` / `df7ada5`:

- interp, https://github.com/adam26davidson/panelator/runs/148627715997, failure:
  `spike-load mode=interp scene=spike-plus5 budget_us=16000 window_s=122 pass=false`;
  fps 42.86-43.64, late rose 2065, overruns 0, rx 2449, tx 597,
  frame_us_max 37337, frame_us_avg 23086, widgets_us_max 21696,
  compose_us_max 10993, present_us_max 10534, min free_heap 5858747,
  free_psram 5847752; scroll calls 5297 to 5298 where 6534 are needed
  (conditions 2, 3 and 5 failed). A status line from the run:
  `panelator status sha=6b343b8742864425e5f5fe03e5d5f2dfc7493b2e uptime_s=219 resets=0 free_heap=5860523 free_psram=5849548 frames=9328 late=3568 fps=43.25 frame_us_max=33894 frame_us_avg=22920 widgets_us_max=17167 compose_us_max=10857 overruns=0 stopped=0 present_us_max=10341 flip_us_max=15614 net=up connects=3 rx=2722 rx_bytes=2795494 rx_malformed=0 tx=808 tx_bytes=53328 tx_skipped=23`
- aot, https://github.com/adam26davidson/panelator/runs/148634706590, failure for
  a reason that is not the rule: `relay-traffic` and `relay-reconnect`
  failed (the relay stub saw the board connect and then lose the peer,
  `peer_lost`, and the board's TLS attempt before that ended in
  `UnknownCA`), so `spike-load` was skipped; it is not counted (AC-10) and
  was dispatched again as run 48397270989, whose result was not in when
  this stage ended. Its calls lines before the relay test failed still give
  the aot profile (below).

Change 4 against `fd0b967` (interp): fps 38.19-38.98 to 42.86-43.64,
late rise 2614 to 2065, frame_us_avg 25896 to 23086, the full-panel
scrolls' us_avg max 2096 / 2195 to 1090 / 1163, the clocks' 5026 / 5555 to
3174 / 3144. Kept.

The profile, one interval of the calls lines (µs per call, means):

| i | module | layer | interp us_avg | copy | draw | text | image | own code | aot us_avg | copy | draw | text | image | own code |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 0 | spike-image | 128 × 64 | 2667 | 960 | 0 | 0 | 1255 | 452 | 2345 | 906 | 0 | 0 | 1175 | 264 |
| 1 | spike-clock | 64 × 32 | 2438 | 0 | 481 | 1144 | 0 | 813 | 2111 | 0 | 483 | 1098 | 0 | 530 |
| 2 | spike-scroll | 128 × 16 | 630 | 0 | 132 | 170 | 0 | 328 | 521 | 0 | 129 | 167 | 0 | 225 |
| 3 | spike-clock | 128 × 64 | 2994 | 0 | 885 | 1188 | 0 | 921 | 2645 | 0 | 945 | 1127 | 0 | 573 |
| 4 | spike-scroll | 128 × 64 | 1047 | 0 | 520 | 169 | 0 | 358 | 926 | 0 | 520 | 167 | 0 | 239 |
| 5 | spike-image | 128 × 64 | 2775 | 1113 | 0 | 0 | 1271 | 391 | 2625 | 1149 | 0 | 0 | 1225 | 251 |
| 6 | spike-clock | 128 × 64 | 2897 | 0 | 891 | 1125 | 0 | 881 | 2653 | 0 | 931 | 1113 | 0 | 609 |
| 7 | spike-scroll | 128 × 64 | 1092 | 0 | 545 | 173 | 0 | 374 | 998 | 0 | 577 | 170 | 0 | 251 |

("own code" is `us_avg` less the four profile fields: the module's
bytecode or AOT code and the call's overhead. The layer sizes are the
scenes': `spike.json`'s three, then the five full-panel layers.)

Read per frame at 60 Hz (the scrolls every frame, the images every second
frame, the clocks once a second), the widgets cost about 2.9 ms (the three
scrolls) plus 2.7 ms (one image, on average) a frame in interp, about
5.6 ms; with composition (about 11 ms) and the present path (about 8.8 to
10.5 ms with its wait for the flip) the frame needs about 23 ms
(`frame_us_avg` 23086), against 16.7 ms. The costs above 1000 µs of the
eight-layer frame are therefore composition, the present path, the images'
layer copy (about 1 ms each) and blit (about 1.25 ms each), and the
clocks' text (about 1.1 ms, once a second). Bytecode is not one of them:
AOT saves 100 to 350 µs a call.

### Change 5: the data cache's autoload over PSRAM (`92cc443`), reverted

The profile puts composition (about 11 ms) on reads of eight 32 KiB layers
in PSRAM, which the arithmetic did not move (change 3). The ESP32-S3's data
cache can fetch the blocks after a miss by itself (autoload); ESP-IDF leaves
it off. `92cc443` turned it on at boot over the external data range
(`0x3C000000` to `0x3E000000`, on a miss, ascending). The image did not
boot: the ROM refused the region ("cache preload parameter configuration
error") and the core stopped with a Cache error before the banner, five
times in a row (`hil-interp-spike-plus5-b16000`,
https://github.com/adam26davidson/panelator/runs/148658534332; the
harness restored the last-good image). It is reverted (`0d89384`); the
other dispatched runs of `92cc443` and `d9090e4` were cancelled, since
both images held it. A narrower region (the heap's PSRAM only) is not yet
tried.

### Change 6: image draws that cover one rectangle copy only the rest of the layer (`d9090e4`, `pc_layer.c`, `wh_imports.c`, `wh_scene.c`)

The profile's largest per-call host cost after change 4 is `spike-image`'s
copy of its 32 KiB layer, about 1 ms a call, though its two blits, side by
side, write every pixel of the layer. A call's copy is now deferred while
its image imports draw into one rectangle (`pc_layer_image_area`, merged
by `pc_layer_area_merge` when two areas make one rectangle); the pixels
outside it are copied (`pc_layer_copy_outside`) when another drawing needs
them or the call returns in time. `spike-image` then copies nothing. An
ended call still leaves the composed layer as it was, and every import
still checks the module's memory first. A host test checks the area
against the pixels the blit changes at every clipping offset, the copy
outside several areas, and the merge rule; the golden frames are run on the
host by `check-host.sh`. Its numbers are those of `0d89384` (next section).

### Change 6's numbers (`0d89384`)

- interp, https://github.com/adam26davidson/panelator/runs/148667209013, failure:
  `spike-load mode=interp scene=spike-plus5 budget_us=16000 window_s=122 pass=false`;
  fps 46.97-47.95, late rose 1546, overruns 0, rx 2451, tx 601,
  frame_us_max 39139, frame_us_avg 21048, widgets_us_max 21948,
  compose_us_max 10977, present_us_max 10432, min free_heap 5858547,
  free_psram 5847572; per placement `us_avg` max / `us_max`: spike-image
  1609 / 2743 and 1692 / 2791, spike-clock 2861 / 4191, 3270 / 4840,
  3558 / 4849, spike-scroll 661 / 1355, 1102 / 2049, 1171 / 2117; scroll
  calls 5814 where 6534 are needed (conditions 2, 3 and 5 failed).
- aot, https://github.com/adam26davidson/panelator/runs/148673761796,
  failure not by the rule, the third in a row for aot with `spike-plus5`:
  `relay-connect` passed, then `panelator relay state=closed reason=peer_lost code=0 after_s=0`,
  `relay-traffic` and `relay-reconnect` failed and `spike-load` was skipped.
  Not counted (AC-10). Its frame before that: fps 47.75-48.73,
  frame_us_avg 20302-20727, compose_us_max about 10.8 ms,
  present_us_max about 9.8 ms.

Against change 4 (interp, `6b343b8`): fps 42.86-43.64 to 46.97-47.95,
late rise 2065 to 1546, frame_us_avg 23086 to 21048, spike-image `us_avg`
2667 / 2775 to 1609 / 1692 (its copy gone). Kept.

The `hil` check on `0d89384` (interp, `spike`, budget 4000,
https://github.com/adam26davidson/panelator/runs/148665640108) failed
before `spike-load`, not by the rule: `relay-reconnect` saw no
`peer_closed` line (the relay had retried with `error=cert` and later
closed with `peer_lost after_s=12`); its frame held 59.95-60.13 fps with
`late` 4 from boot.

**The aot relay failure.** With aot and `spike-plus5` the board connects
and loses the peer at once in every run since `6b343b8` (three runs); with
interp, and with aot on `df7ada5`, it connected. The networking core runs
from the same PSRAM and caches (code and constants are fetched from PSRAM,
`sdkconfig.defaults`), and in aot the widgets' code is in PSRAM too, so the
suspicion is that the render core's PSRAM traffic starves the networking
core during the TLS handshake. Not yet confirmed; until it is fixed no aot
`spike-plus5` run can reach `spike-load`, so AC-16 item 3's aot profile and
item 5's aot run wait on it (AC-10: a failure not by the rule is fixed and
dispatched again).

### The profile behind a Kconfig option (`wh_imports.c`, `Kconfig.projbuild`)

AC-16 item 3 asks that profiling which costs frame time be off by default
and off in every run that judges. The clock reads of `711be6b` are now
compiled only with `WH_PROFILE`, which the widget host's component defines
when `PANELATOR_WASM_PROFILE` (new, default `n`) is set; without it the
calls line's `copy_us`, `draw_us`, `text_us` and `image_us` print 0 (the
line's fields are unchanged). The host tests build the profile in, so its
code still runs under the sanitizers. A profiling run is a commit that sets
the option in `sdkconfig.defaults`, dispatched and then reverted, and is
named as such here; it never judges.

Every run from `6b343b8` to `0d89384` had the profile on. Its cost,
measured on `1015fa4` (the profile off, otherwise the firmware of
`0d89384`) against `0d89384` with `spike-plus5` at budget 16000:

| mode | firmware | profile | fps | frame_us_avg | compose_us_max | present_us_max |
|---|---|---|---|---|---|---|
| interp | `0d89384` (run 148667209013, window) | on | 46.97-47.95 | 21048 (most) | 10977 | 10432 |
| interp | `1015fa4` (run 148738078950, status lines of uptime 10-30 s) | off | 48.33-48.54 | 20309-20483 | 10730-11159 | 9080-9512 |
| aot | `0d89384` (run 148673761796, status lines before the relay tests) | on | 47.75-48.73 | 20302-20727 | about 10800 | about 9800 |
| aot | `1015fa4` (run 148733615031, status lines of uptime 10-51 s) | off | 47.95-48.73 | 20297-20608 | 10733-10982 | 9701-10467 |

(`1015fa4`'s spike-plus5 runs failed before `spike-load`, below, so their
figures are status lines, not a window.) The profile cost at most about
0.6 ms of the interp frame and nothing measurable in aot. It is off in every
run from `1015fa4` on. The relay failure below persisted with it off in both
modes, so the two are not related.

### The runs of `1015fa4`

- `hil` (interp, `spike`, budget 4000),
  https://github.com/adam26davidson/panelator/runs/148724077758, success:
  `spike-load mode=interp scene=spike budget_us=4000 window_s=121 pass=true`;
  fps 59.93-60.09, late rose 0, overruns 0, rx 2425, tx 600, frame_us_max
  20285, frame_us_avg 11833, widgets_us_max 7394, compose_us_max 2037,
  present_us_max 18085, min free_heap 6746151, free_psram 6733608;
  spike-image calls 3637, us_avg max 1595, us_max 2655; spike-clock 122,
  3160, 3942; spike-scroll 7275, 658, 1278.
- `hil-interp-b16000` (interp, `spike`, budget 16000; one of AC-10's four),
  https://github.com/adam26davidson/panelator/runs/148727733420, success:
  `spike-load mode=interp scene=spike budget_us=16000 window_s=121 pass=true`;
  fps 59.8-60.16, late rose 0, overruns 0, rx 2425, tx 599, frame_us_max
  19070, frame_us_avg 11606, widgets_us_max 6868, compose_us_max 2077,
  present_us_max 17002, min free_heap 6746067, free_psram 6733420;
  spike-image calls 3637, us_avg max 1583, us_max 2576; spike-clock 121,
  2810, 3917; spike-scroll 7274, 661, 1323.
- `hil-interp-spike-plus5-b16000`,
  https://github.com/adam26davidson/panelator/runs/148738078950, failure
  not by the rule: `relay-reconnect` failed and `spike-load` was skipped.
  Not counted (AC-10).
- `hil-aot-spike-plus5-b16000`,
  https://github.com/adam26davidson/panelator/runs/148733615031, failure
  not by the rule: `relay-traffic` and `relay-reconnect` failed and
  `spike-load` was skipped. Not counted (AC-10).

The `aot` `spike` run at budget 16000 was dispatched on `1015fa4` but
cancelled, so it has no result on this firmware.

### The relay failure under `spike-plus5`: internal DMA memory (`cd94a86`, `sdkconfig.defaults`)

With the profile off the relay failure showed up in interp too, so it was
not aot's. The console of both `1015fa4` runs shows the cause. The aot run
printed `E esp-aes: Failed to allocate memory` right after each
`panelator relay state=connected` (three times), then
`esp-tls-mbedtls: read error` and `state=closed reason=peer_lost after_s=0`.
The interp run's TLS handshakes ended in
`mbedtls_ssl_handshake returned -0x2700` (certificate verification
failed, the `UnknownCA` the stub saw earlier) and `error=cert` retries.
The `spike` run of the same firmware printed none of these. The status
lines give the internal RAM left (`free_heap` less `free_psram`): about
13.6-14.6 KiB with `spike-plus5` in both modes, before the relay
connects. ESP-IDF's AES and SHA accelerators move data by DMA and take a
bounce buffer and descriptors from internal DMA memory for each
operation. When that allocation fails, a record cannot be decrypted (AES),
or a certificate's hash cannot be taken and its signature is reported as
untrusted (SHA). That matches both failures. The `spike` runs, with a
little more internal RAM left (about 16 KiB), had the same failure once
(the `hil` check on `0d89384`, `error=cert`).

The fix turns off `CONFIG_MBEDTLS_HARDWARE_AES` and
`CONFIG_MBEDTLS_HARDWARE_SHA`: mbedTLS's software AES and SHA run on the
networking core and allocate only from its heap, which may be PSRAM
(`CONFIG_MBEDTLS_EXTERNAL_MEM_ALLOC`). At the relay's traffic, about
20 KiB/s down, their cost on that core is negligible. The render core, the
panel's configuration and the scenes are unchanged, so this does not change
the rule.

Its result on the board (`49933a0`, the firmware of `cd94a86`):

- `hil-interp-spike-plus5-b16000`,
  https://github.com/adam26davidson/panelator/runs/148772280938, failure
  **by the rule**. Every relay test passed and the console shows no TLS
  error, so the fix holds in interp:
  `spike-load mode=interp scene=spike-plus5 budget_us=16000 window_s=122 pass=false`;
  fps 46.97-47.55, late rose 1561, overruns 0, rx 2456, tx 608,
  frame_us_max 37699, frame_us_avg 21020, widgets_us_max 18238,
  compose_us_max 11009, present_us_max 10538, min free_heap 5786815,
  free_psram 5774028; per placement `us_avg` max / `us_max`: spike-image
  1574 / 2545 and 1715 / 2828, spike-clock 2589 / 3597, 3079 / 4290,
  3276 / 4424, spike-scroll 655 / 1345, 1097 / 2026, 1158 / 2076; calls
  3683 (images), 123 (clocks), 5804 (scrolls, where 6534 are needed).
  Conditions 2, 3 and 5 failed. This is interp's first `spike-plus5`
  window on firmware without the profile, so it is one of the four runs of
  AC-10 on this firmware. The frame is about 4.4 ms over its 16.7 ms, as on
  `0d89384`.
- `hil` (interp, `spike`, budget 4000),
  https://github.com/adam26davidson/panelator/runs/148768845132, success:
  `spike-load mode=interp scene=spike budget_us=4000 window_s=121 pass=true`;
  fps 59.91-60.08, late rose 0, overruns 0, frame_us_max 18532,
  frame_us_avg 11618, compose_us_max 2046, present_us_max 16377.
- `hil-aot-spike-plus5-b16000` (run 48433816918),
  https://github.com/adam26davidson/panelator/runs/148776968555, failure
  **by the rule**. Every relay test passed, so the relay fix holds in aot
  too:
  `spike-load mode=aot scene=spike-plus5 budget_us=16000 window_s=123 pass=false`;
  fps 47.55-48.33, late rose 1471, overruns 0, rx 2457, tx 605,
  frame_us_max 34350, frame_us_avg 20707, widgets_us_max 17377,
  compose_us_max 11301, present_us_max 10757, min free_heap 5555847,
  free_psram 5545428; per placement `us_avg` max / `us_max`: spike-image
  1440 / 2313 and 1651 / 2522, spike-clock 2398 / 2878, 2884 / 3770,
  2918 / 3809, spike-scroll 562 / 1035, 1007 / 1743, 1077 / 1857; calls
  3681 and 3682 (images), 122 (clocks), 5891 and 5892 (scrolls, where 6588
  are needed). Conditions 2 (fps outside 60 ± 0.5 in 24 lines), 3 (late
  1471, at most 3) and 5 failed. aot's first `spike-plus5` window since
  `a75fca7`: about 0.3 ms a frame faster than interp's on the same firmware.
- The two `spike` runs at 16000 on this firmware were cancelled by the
  workflow's concurrency group (one waiting run per commit) and were
  dispatched again on `4927966` (the same firmware), below.

## 2026-12-10: the firmware of `4927966` (= `cd94a86`), the profile, and the next changes

### The `spike` runs at 16000 on the judging firmware

- `hil-interp-b16000` (run 48443031514),
  https://github.com/adam26davidson/panelator/runs/148801478582, success:
  `spike-load mode=interp scene=spike budget_us=16000 window_s=121 pass=true`;
  fps 59.87-60.12, late rose 0, overruns 0, rx 2428, tx 597, frame_us_max
  19143, frame_us_avg 11792, widgets_us_max 6988, compose_us_max 2053,
  present_us_max 17014, min free_heap 6674331, free_psram 6659848;
  spike-image calls 3637, us_avg max 1560, us_max 2613; spike-clock 122,
  3055, 3758; spike-scroll 7276, 649, 1318. Its conformance line:
  `panelator conformance scenes=4 frames=31 errors=0 ms=3982`.
- `hil-aot-b16000` (run 48443046806),
  https://github.com/adam26davidson/panelator/runs/148808152241, success:
  `spike-load mode=aot scene=spike budget_us=16000 window_s=121 pass=true`;
  fps 59.8-60.13, late rose 0, overruns 0, rx 2426, tx 597, frame_us_max
  18104, frame_us_avg 11576, widgets_us_max 5682, compose_us_max 2014,
  present_us_max 16129, min free_heap 6584387, free_psram 6572484;
  spike-image calls 3637, us_avg max 1448, us_max 2302; spike-clock 121,
  2256, 3018; spike-scroll 7275, 549, 1101. Conformance:
  `panelator conformance scenes=4 frames=31 errors=0 ms=3710`.

With the `spike-plus5` windows of `05eab4e` (= this firmware) above, the
four runs of AC-10 on this firmware are complete: both `spike` runs pass,
both `spike-plus5` runs fail by the rule (interp 46.97-47.55 fps, aot
47.55-48.33 fps).

### The PSRAM speed

The boot log quoted in the issue's history prints `esp_psram: Speed: 40MHz`,
although `sdkconfig.defaults` asks for 80 MHz. That log is not of the image
under test: after a non-`hil` run the harness flashes the stored last-good
image back and keeps its console (AC-6), and every such log in these runs is
of `982194e` (`App version: 982194e`, compiled 2026-12-08). `982194e` is
older than `0dfee2f` (spec 182, 2026-12-09), the commit that set
`CONFIG_SPIRAM_SPEED_80M`; it ran its PSRAM at 40 MHz because it was built
before that line existed. The images measured here are built from
`sdkconfig.defaults` alone (`build.sh` reconfigures every build, and the
interp build's `sdkconfig` and the aot build's `build/sdkconfig.aot` both
resolve to `CONFIG_SPIRAM_SPEED_80M=y`, `CONFIG_SPIRAM_SPEED=80`, checked in
local builds with the pinned image on 2026-12-10). So every image measured
in this log ran its PSRAM at 80 MHz, and the speed is not a candidate for a
speed-up. (The board's own boot line for an image under test is not kept by
the harness, so this rests on the build configuration, not on a console
line.)

### Pacing: what "late" measures

`pc_pace_next` (spec 123) starts frame *k* at the deadline of frame *k − 1*
and counts it late only when it ends after the deadline of frame *k + 1*.
One long frame is absorbed if the next is short (the `spike` runs pass with
`frame_us_max` near 19 ms); what fails `spike-plus5` is the mean frame,
about 20.7 ms against 16.7 ms. So a change that lowers the mean counts, even
when it does not touch the longest frame.

### The profile, extended (`499878b`)

AC-16 item 3 asks for the composition per layer and the present path split
from the rest. The calls line now ends with `compose_us`, that layer's
composition per frame, and a profiling build prints after the calls lines
`panelator profile frames=… widgets_us_avg=… compose_us_avg=… wait_us_avg=…
wait_us_max=… convert_us_avg=… convert_us_max=… rest_us_avg=…`: per frame,
the widget calls, the composition, the present's wait for the previous
flip, the present's conversion into the driver's buffer, and the rest of the
frame. `tools/hil/src/lines.ts` parses both; `spike-load` reads neither.

Profiling runs (commit `22711e5` sets `PANELATOR_WASM_PROFILE=y` over
`499878b`, whose firmware is `4927966`'s plus the profile's own fields;
`2e6de7f` reverts it; these runs never judge):

- interp `spike-plus5` b16000, run 48444072209,
  https://github.com/adam26davidson/panelator/runs/148805163456 (failure by
  the rule, `spike-load ... pass=false`, fps 46.69-47.47, frame_us_avg
  21107).
- aot `spike-plus5` b16000, run 48444086525,
  https://github.com/adam26davidson/panelator/runs/148814390740 (failure by
  the rule, fps 47.67-48.29, frame_us_avg 20724).

The frame, per frame over one five-second interval (`panelator profile`):

| µs per frame | interp | aot |
|---|---|---|
| widget calls (`widgets_us_avg`) | 5260 | 4766 |
| composition (`compose_us_avg`) | 8720 | 8700 |
| present: wait for the previous flip (`wait_us_avg`, max) | 214 (3542) | 448 (3873) |
| present: conversion into the driver's buffer (`convert_us_avg`, max) | 6822 (8651) | 6766 (8662) |
| rest of the render loop (`rest_us_avg`) | 41 | 42 |
| sum (≈ `frame_us_avg`) | 21057 | 20722 |

Each placement, µs per call (means over the interval) and its layer's
composition per frame:

| i | module | layer | interp us_avg | copy | draw | text | image | compose | aot us_avg | copy | draw | text | image | compose |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 0 | spike-image | 128 × 64, opacity 255 | 1578 | 3 | 0 | 0 | 1153 | 822 | 1432 | 4 | 0 | 0 | 1136 | 828 |
| 1 | spike-clock | 64 × 32, opacity 200 | 2348 | 0 | 468 | 1101 | 0 | 393 | 2275 | 0 | 506 | 1175 | 0 | 396 |
| 2 | spike-scroll | 128 × 16, opacity 255 | 647 | 0 | 129 | 183 | 0 | 208 | 554 | 0 | 131 | 183 | 0 | 208 |
| 3 | spike-clock | 128 × 64, opacity 128 | 2879 | 0 | 866 | 1140 | 0 | 911 | 2896 | 0 | 1011 | 1205 | 0 | 914 |
| 4 | spike-scroll | 128 × 64, opacity 128 | 1075 | 0 | 519 | 188 | 0 | 1794 | 997 | 0 | 555 | 182 | 0 | 1802 |
| 5 | spike-image | 128 × 64, opacity 128 | 1707 | 1 | 0 | 0 | 1298 | 1793 | 1625 | 3 | 0 | 0 | 1337 | 1794 |
| 6 | spike-clock | 128 × 64, opacity 128 | 2867 | 0 | 865 | 1121 | 0 | 914 | 2829 | 0 | 952 | 1197 | 0 | 921 |
| 7 | spike-scroll | 128 × 64, opacity 128 | 1130 | 0 | 560 | 190 | 0 | 1799 | 1066 | 0 | 600 | 188 | 0 | 1789 |

What it says. The conversion into the driver's buffer (about 6.8 ms) and
the composition (about 8.7 ms) are three quarters of the frame; the
widgets' own code is small (AOT saves about 0.5 ms a frame in all). A
full-panel layer costs about 1.8 ms to compose when it is blended (8192
pixels at about 220 ns), about 0.8 ms when it is copied (opacity 255), and
about 0.9 ms when most of it is transparent (the clocks), where only the
alpha byte is read: so about half of a blended layer's cost is reading
PSRAM, at roughly 35 MB/s, and half the blend itself. The clocks' text
(about 1.1-1.2 ms a call), the images' blit (about 1.15-1.34 ms a call)
and the fills of the full-panel scrolls and clocks (about 0.5-1.0 ms) are
the widget-side costs above or near 1 ms.

Where the large buffers live (unchanged by these changes, from the code):
every instance's linear memory, WAMR's heap, each layer's two buffers
(2 × 32 KiB a full-panel layer) and, in aot, the loaded code are in PSRAM;
the composed framebuffer (24 KiB), the present path's two shadows
(2 × 24 KiB) and the driver's DMA buffers (128 KiB) are in internal RAM; the
conversion's table of change 7 (2 KiB) is static internal RAM.

### Change 7: the present path converts a changed row pair at once (`41e64de`, `pc_hub75.c`, `panel_hub75.cpp`)

`panel_present` called the HUB75 library's `drawPixelRGB888` for every
changed pixel: one out-of-line call, three brightness-table reads and eight
read-modify-writes of the driver's words a pixel. With eight layers, three
of them scrolling over the whole panel, nearly every pixel changes every
frame. Rows *y* and *y* + 32 share the driver's words, so `pc_hub75`
(portable) writes both rows of a pair from a 2 KiB table that spreads each
colour's brightness value over the eight planes, keeping every other bit of
each word; a pair whose two rows equal the buffer's shadow is skipped. A
host test compares it with the library's per-pixel algorithm, word for
word, at every depth from 1 to 8. On the board it is used only after the
library's own path has been seen to leave exactly its bits in 16 lit pairs
of each of the two buffers; one mismatch keeps the library's path for good,
so the panel shows what the library would show either way. The library's
draw buffer and brightness table are private; the glue reaches them by the
explicit instantiation of member pointers, and nothing of the library
changes.

Its numbers (no profile), against the same firmware without it (`4927966`
/ `05eab4e`, the four runs above):

- interp, run 48445187318,
  https://github.com/adam26davidson/panelator/runs/148810920332, failure by
  the rule:
  `spike-load mode=interp scene=spike-plus5 budget_us=16000 window_s=123 pass=false`;
  fps 53.62-54.49 (was 46.97-47.55), late rose 711 (was 1561),
  frame_us_avg 18359 (was 21020), frame_us_max 33089, widgets_us_max 19452,
  compose_us_max 10945, present_us_max 9621 (was 10538), overruns 0; scroll
  calls 6667-6668 where 6588 are needed, so condition 5 now holds;
  conditions 2 and 3 failed.
- aot, run 48445202069,
  https://github.com/adam26davidson/panelator/runs/148820224223, failure by
  the rule:
  `spike-load mode=aot scene=spike-plus5 budget_us=16000 window_s=123 pass=false`;
  fps 54.49-55.27 (was 47.55-48.33), late rose 635 (was 1471),
  frame_us_avg 18092 (was 20707), frame_us_max 31703, widgets_us_max
  17090, compose_us_max 10882, present_us_max 9344 (was 10757), overruns 0;
  scroll calls 6744-6745 (condition 5 holds); conditions 2 and 3 failed.

Kept: the frame is 2.7 ms shorter in interp and 2.6 ms in aot. The conversion should have
dropped by more than that; the next profile (below) shows how much of the
present is now the wait for the previous flip.

### Change 8: a glyph is clipped once (`ae85462`, `pc_text.c`) and change 9: the image blit stages its rows (`b1f96c2`, `pc_layer.c`)

`draw_glyph` called `pc_layer_pixel`, with its bounds checks, for each set
bit; it now clips the glyph to the layer once (a host test compares it with
the old drawing for both fonts at every clipping offset). The image blit
wrote four bytes a pixel into the PSRAM layer; it now builds each run of up
to 128 pixels in a stack buffer and writes it with one block copy. Measured
together on `b1f96c2` against change 7 (`41e64de`):

- interp, https://github.com/adam26davidson/panelator/runs/148817318442
  (run 48445992790), failure by the rule: fps 53.91-54.69 (was
  53.62-54.49), late rose 707 (711), frame_us_avg 18284 (18359); spike-image
  `us_avg` max 1570 / 1674 (1589 / 1675), spike-clock 2809 / 3402 / 3642
  (2697 / 3183 / 3263).
- aot, run 48446006331,
  https://github.com/adam26davidson/panelator/runs/148828831395, failure by
  the rule:
  `spike-load mode=aot scene=spike-plus5 budget_us=16000 window_s=123 pass=false`;
  fps 54.63-55.47 (was 54.49-55.27), late rose 621 (635), frame_us_avg
  18031 (18092), frame_us_max 30497; spike-image `us_avg` max 1457 / 1623,
  spike-clock 2198 / 2699 / 2886, spike-scroll 541 / 980 / 1075; failed
  conditions 2 and 3.

Neither moved the frame beyond noise in either mode, and the images' calls
are unchanged, so the blit is bound by PSRAM, not by its stores. Change 9
is therefore reverted (`82a5265`, by hand, because change 11 rewrote the
lines around it); its numbers stay here. Change 8 is kept: change 11's
drawing of text makes a glyph's rows held once per glyph, on change 8's
clipped loop, where the loop it replaced asked per set bit; reverting it
would undo part of change 11, which is measured faster.

### Change 10: lit rows (`a4b05a2`), superseded

Each layer recorded the rows that could hold anything but alpha 0 and the
compositor skipped the others. Its runs (48447639906, 48447654440) and the
profiling runs of `30ece84` over it were cancelled before they started,
because change 11 replaces it and is measured instead (a transparent row
is a lazy row of alpha 0).

### Change 11: a fill writes no pixel (`6c5fcd3`, `pc_layer.c`, `pc_compose.c`, `wh_scene.c`, `wh_imports.c`)

The profile shows two costs that a fill causes: writing 32 KiB into PSRAM
(the scrolls' and clocks' `draw_us`, 0.5-1.0 ms a call) and the
compositor reading those bytes back every frame (about 0.9-1.8 ms a
full-panel layer). A fill now records its colour and writes nothing; a
drawing first writes the colour into the rows it touches that are not yet
held, then draws. The compositor blends a row that is not held as one
colour, from three 256-entry tables made once per layer, reading nothing
of the layer. The widget host carries the record with the committed layer,
copies only the held rows when a call needs the layer as composed, and
defers an image's copy (change 6) only for a layer that holds every row.
For the full-panel scrolls (a fill, then 16 rows of text) 48 of 64 rows
are never written or read; for the clocks (a transparent fill, then their
top half) the transparent rows cost nothing. A host test runs random
sequences of every drawing call and fill on a lazy layer and on one written
out after every fill, and checks that the composed frames and the written
out bytes are equal; the golden frames pass on the host.

Runs (no profile): interp run 48449139453, aot run 48449153919. Profiling
runs over it (commit `8509122`, reverted by `f07a95c`; never judging):
interp 48449226415, aot 48449239311.

The interp profiling run (48449226415,
https://github.com/adam26davidson/panelator/runs/148831977218; profile on,
so it does not judge):
`spike-load mode=interp scene=spike-plus5 budget_us=16000 window_s=123 pass=false`;
fps 59.53-60.12, late rose 14, overruns 0, rx 2452, tx 604, frame_us_max
31183, frame_us_avg 15861, widgets_us_max 18392, compose_us_max 8681,
present_us_max 11634, min free_heap 5782847, free_psram 5773296; scroll
calls 7388 (condition 5 holds). Only condition 3 failed: `late rose by 14,
at most 3`. Its profile (µs per frame, one interval): widgets 3528,
composition 6802, present wait 1067 (max 6965), conversion 4200 (max 5227),
rest 40. Per layer, call / draw / text / image / composition: scroll i=4
526 / 1 / 243 / 0 / 1119 and i=7 574 / 1 / 280 / 0 / 1128 (were 1075 / 519 /
188 / 0 / 1794 and 1130 / 560 / 190 / 0 / 1799); clock i=3 2799 / 450 /
1390 / 0 / 582 and i=6 2820 / 464 / 1371 / 0 / 588 (were 2879 / 866 / 1140 /
0 / 911 and 2867 / 865 / 1121 / 0 / 914); images unchanged (1595 and 1608 a
call, composition 823 and 1792). So the fills' writes are gone (draw_us
about 0 for the scrolls, halved for the clocks), and composition fell by
about 1.9 ms a frame. The conversion, at about 4.2 ms, is now the largest
cost after composition.

The aot profiling run over change 11 (48449239311,
https://github.com/adam26davidson/panelator/runs/148837046114; profile on,
never judging):
`spike-load mode=aot scene=spike-plus5 budget_us=16000 window_s=123 pass=false`;
fps 59.72-60.12, late rose 10, overruns 0, rx 2468, tx 604, frame_us_max
28849, frame_us_avg 15560, compose_us_max 8794, present_us_max 12397;
only condition 3 failed (`late rose by 10, at most 3`). Its profile (µs
per frame, one interval at uptime 165 s): widgets 3272, composition 6731,
present wait 1200 (max 6537), conversion 4222 (max 5132), rest 39. Per
layer, call / draw / text / image / composition: image i=0 1420 / 0 / 0 /
1131 / 839; clock i=1 2399 / 422 / 1280 / 0 / 402; scroll i=2 524 / 2 / 280
/ 0 / 211; clock i=3 2490 / 454 / 1375 / 0 / 586; scroll i=4 470 / 1 / 248
/ 0 / 1124; image i=5 1560 / 0 / 0 / 1283 / 1792; clock i=6 2401 / 447 /
1360 / 0 / 585; scroll i=7 522 / 1 / 285 / 0 / 1124.

| µs per frame, over change 11 | interp | aot |
|---|---|---|
| widget calls | 3528 | 3272 |
| composition | 6802 | 6731 |
| present: wait for the previous flip (max) | 1067 (6965) | 1200 (6537) |
| present: conversion (max) | 4200 (5227) | 4222 (5132) |
| rest of the render loop | 40 | 39 |

### Change 12: the conversion writes two columns' words at once (`ae64609`, `pc_hub75.c`)

When the driver's words are 4-byte aligned and the stride even, columns
x and x + 1 of a plane are one 32-bit load and store instead of two 16-bit
ones; otherwise one word at a time. The host test runs both paths and an odd
width against the driver's per-pixel algorithm.

- interp, run 48452496304,
  https://github.com/adam26davidson/panelator/runs/148834514969 (no
  profile), failure by the rule:
  `spike-load mode=interp scene=spike-plus5 budget_us=16000 window_s=123 pass=false`;
  fps 59.57-60.16, late rose 16, overruns 0, rx 2455, tx 596,
  frame_us_max 30016, frame_us_avg 15961, widgets_us_max 17392,
  compose_us_max 8671, present_us_max 12041, min free_heap 5782943,
  free_psram 5773248; spike-image calls 3689, us_avg max 1604 / 1635,
  us_max 2624 / 2731; spike-clock 123, 2865 / 2904 / 3236, 3907 / 4370 /
  4160; spike-scroll 7362 (condition 5 holds), 645 / 543 / 599, 1294 /
  1213 / 1281. Only condition 3 failed: `late rose by 16, at most 3`.
- aot, run 48452509114,
  https://github.com/adam26davidson/panelator/runs/148841132955 (no
  profile), failure by the rule:
  `spike-load mode=aot scene=spike-plus5 budget_us=16000 window_s=123 pass=false`;
  fps 59.73-60.16, late rose 9, overruns 0, rx 2457, tx 614,
  frame_us_max 25515, frame_us_avg 15621, widgets_us_max 12704,
  compose_us_max 8522, present_us_max 12349, min free_heap 5551871,
  free_psram 5544632; spike-image calls 3688, us_avg max 1467 / 1550,
  us_max 2284 / 2403; spike-clock 123, 2172 / 2259 / 2347, 2645 / 2504 /
  2711; spike-scroll 7368 (condition 5 holds), 565 / 504 / 558, 1033 /
  1010 / 1054. Its conformance line: `panelator conformance scenes=4
  frames=31 errors=0 ms=3730`. Only condition 3 failed: `late rose by 9,
  at most 3`.

Against change 11 alone (the interp profiling run over `6c5fcd3`, late 14,
frame_us_avg 15861) the frame did not move beyond noise. The plain run of
`6c5fcd3` in interp (48449139453,
https://github.com/adam26davidson/panelator/runs/148839507675) did not
reach `spike-load`: `relay-reconnect` saw `relay state=closed
reason=peer_lost` and then `error=cert` retries instead of the stub's
`peer_closed code=1001` (a failure that is not the rule, not counted under
AC-10); its frame before then: fps 58.98-60.16, frame_us_avg 15241-15914.
Its aot run (48449153919) was cancelled while queued, because `ae64609`'s
aot run measures the same firmware plus change 12.

What the numbers now say. Both modes hold 60 fps with eight layers, every
widget draws at its rate, and only `late` fails, by 10 to 16 in two
minutes. By the pacing rule above a frame is late only when it ends a
whole period after its own deadline, so these are single long frames, not
the mean: `frame_us_max` is 28-31 ms in every interval. The three clocks
are due on the same tick once a second (`pc_due`, 1 Hz each, at ticks that
are multiples of 60, which are also the images' ticks), so that frame
carries three clock calls of about 2.8-3.2 ms besides both images: about
9 ms above an image frame. With a mean frame of 15.6-16 ms the pacing
absorbs that long frame most seconds and not in about one second of
eight. What shortens every frame shortens that one too.

### Change 13: the compositor's rows are preloaded into the data cache (`pc_compose.c`, `render.c`)

The profile puts composition at about 6.8 ms a frame, and its per-layer
costs say about half of a blended layer is reading PSRAM (an opaque
full-panel layer, which only copies, costs about 0.8 ms for 32 KiB, about
40 MB/s). The compositor read each row as a run of cache misses, each a
stall. The ESP32-S3's data cache has a manual preload engine
(`Cache_Start_DCache_Preload` in ROM, `esp32s3/rom/cache.h`), separate from
the autoload that change 5 tried. The compositor (portable) now gives a
hint while it blends a row: the next row it will read, as the visible part
of that row, and `(NULL, 0)` once a layer is done. The render task's hook
waits for the previous preload, starts one for that row if it lies in
PSRAM, and at a layer's end waits for the last and ends it, so no preload
runs outside the compositor. A preload only fills the cache. A host test
checks the hints (each read row after the first, lazy rows excluded, the
visible columns, the end mark, none for a layer off the panel) and that the
frame is the same with and without them. Runs (no profile), on `1083eb0`
(the dev-log commit over `7922c06`, the same firmware):

- interp, run 48458096239,
  https://github.com/adam26davidson/panelator/runs/148853074035, failure by
  the rule:
  `spike-load mode=interp scene=spike-plus5 budget_us=16000 window_s=123 pass=false`;
  fps 59.38-60.14, late rose 32 (was 16 on change 12), overruns 0,
  frame_us_max 30477, frame_us_avg 16154 (15961), widgets_us_max 17963,
  compose_us_max 9035 (8671), present_us_max 11707; spike-clock `us_avg`
  max 3585 / 3848 / 3200 (2865 / 2904 / 3236); failed conditions 2 (two
  lines at 59.38) and 3.
- aot, run 48458113117: see below.

Slower, not faster: the preload engine suspends the cache's own work while
it runs and each hint waits for the last, so a row's preload costs about
what its misses did, and the clocks, drawing while no preload runs, got
slower too. Change 13 is reverted with change 15 (below) in `17c608e`.

Why the wait for the flip matters under lag. `flipDMABuffer` returns only
once the DMA has read the new buffer's chain to its end (`flip_us_max` is
about 15.6 ms with the panel refreshing at about 102 Hz), and the next
present converts into the other buffer only after that. A frame that
starts on time draws for 8-12 ms first and seldom waits; a frame that
starts late, straight after a long one, waits for the flip and then
converts, so while the pacing is behind, a frame costs about the flip's
latency plus the conversion, close to a whole period, and a lag is worked
off slowly. A shorter conversion therefore counts twice.

*Note added 2026-12-19 (issue #660, spec 312):* 8 MHz was the requested clock and the 102 Hz above was computed from it. The panel ran at 10 MHz and about 128 Hz.

### Change 14: the conversion at depth 8 with constant shifts (`f7178df`, `pc_hub75.c`)

The word-pair path looped over the planes with the depth known only at run
time: each plane's bits were a shift by a count and a branch on which half
of the spread bits it is in. At the panel's depth of 8 the eight planes are
now written out with constant shifts (one bit-field extract each on the
Xtensa). Other depths and the one-word path are unchanged; the host test
compares every depth and both paths with the driver's per-pixel algorithm.
Runs (no profile), on `f7178df`, measuring changes 13 and 14 together
against change 13's runs above:

- interp, run 48458680623,
  https://github.com/adam26davidson/panelator/runs/148855568995,
  **success**:
  `spike-load mode=interp scene=spike-plus5 budget_us=16000 window_s=123 pass=true`;
  fps 59.84-60.17, late rose 0, overruns 0, rx 2459, tx 615,
  frame_us_max 25409, frame_us_avg 14376 (was 16154), widgets_us_max
  14280, compose_us_max 9114, present_us_max 9221 (was 11707), min
  free_heap 5783143, free_psram 5773448; spike-image calls 3687, `us_avg`
  max 1736 / 1764, `us_max` 2560 / 2843; spike-clock 123, 2497 / 2501 /
  2657, 3255 / 2821 / 3381; spike-scroll 7375-7376, 684 / 583 / 635, 1318
  / 1240 / 1320.
- aot, run 48458697636: see below.

The present's longest fell by about 2.5 ms and the mean frame by about
1.8 ms: the conversion at depth 8 is the gain (change 13 alone was slower).
So change 14 is kept, and change 13 is reverted.

### Change 15: the image blit's asset rows preloaded (`4a3579a`), reverted unmeasured

The same hint from the image blit for its asset's next row. It used change
13's hook and is reverted with it in `17c608e`, before any run.

### The firmware that judges: `17c608e`

`17c608e` is `f7178df` without changes 9 and 13: the kept changes 1, 2, 4,
6, 7, 8, 11, 12 and 14 (and `dc033e4`, the relay fix `7eda044`, the profile
behind its option, off). The four runs of AC-10 at budget 16000 on it:
interp `spike-plus5` 48460763212, aot `spike-plus5` 48460779718, and the
two `spike` runs dispatched from the dev-log commit after it.

### Runs pending at the end of this stage's dispatching

No board run was dispatched after these; each is to be read with
`gh run view <id>` and its check run on the commit:

| run | commit | mode | what it measures |
|---|---|---|---|
| 48458113117 | `1083eb0` (`7922c06`) | aot | change 13 |
| 48458697636 | `f7178df` | aot | changes 13 and 14 |
| 48460763212 | `17c608e` | interp | judging, `spike-plus5` |
| 48460779718 | `17c608e` | aot | judging, `spike-plus5` |

## AC-16 item 5: the four runs of AC-10 on the firmware that judges (`17c608e`)

All four at budget 16000, no profile. The two `spike` runs were dispatched
from `e727eda`, a dev-log commit over `17c608e` (the same firmware). What
each check's output keeps: the `spike-load` message, the golden-frames
line, and two status lines of the first seconds (the `frame-rate` test's;
the harness keeps no other console line of the image under test, and no
calls line, because after a non-`hil` run it flashes the last-good image
back and its stored log is that image's). The per-placement numbers below
are the `spike-load` message's, which aggregates the window's calls lines.
The runtime and module lines, and three status lines of each window with
their calls lines, are in the four runs repeated on `95adf8d` (section "The
four runs again, with their lines"), after the harness was made to keep
them.

**interp, `spike-plus5`** — run 48460763212, check
`hil-interp-spike-plus5-b16000`,
https://github.com/adam26davidson/panelator/runs/148862718278, success:

```
spike-load mode=interp scene=spike-plus5 budget_us=16000 window_s=123 pass=true
fps min=59.91 max=60.16 rise late=0 overruns=0 rx=2459 tx=615
max frame_us_max=28283 frame_us_avg=13757 widgets_us_max=17674 compose_us_max=8623 present_us_max=9552
min free_heap=5782927 free_psram=5773248
i=0 module=spike-image hz=30 calls=3687 us_avg_max=1621 us_max=2629
i=1 module=spike-clock hz=1 calls=123 us_avg_max=2780 us_max=3661
i=2 module=spike-scroll hz=60 calls=7376 us_avg_max=689 us_max=1279
i=3 module=spike-clock hz=1 calls=123 us_avg_max=2961 us_max=3844
i=4 module=spike-scroll hz=60 calls=7375 us_avg_max=584 us_max=1214
i=5 module=spike-image hz=30 calls=3687 us_avg_max=1680 us_max=2708
i=6 module=spike-clock hz=1 calls=123 us_avg_max=3117 us_max=4235
i=7 module=spike-scroll hz=60 calls=7376 us_avg_max=640 us_max=1335
```

Conformance: `panelator conformance scenes=4 frames=31 errors=0 ms=3992`.
Status lines:
`panelator status sha=17c608eda5a27b8c4892eb34f9077a583d2aaca0 uptime_s=10 resets=0 free_heap=5815023 free_psram=5801520 frames=332 late=22 fps=59.99 frame_us_max=21753 frame_us_avg=13041 widgets_us_max=12904 compose_us_max=8420 overruns=0 stopped=0 present_us_max=9430 flip_us_max=15613 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0`,
`panelator status sha=17c608eda5a27b8c4892eb34f9077a583d2aaca0 uptime_s=15 resets=0 free_heap=5815019 free_psram=5801516 frames=639 late=22 fps=59.96 frame_us_max=24970 frame_us_avg=13041 widgets_us_max=14552 compose_us_max=8043 overruns=0 stopped=0 present_us_max=7460 flip_us_max=15539 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0`
(the `late` of 22 is the boot's, before the loop settles; the window's
rise is 0).

**aot, `spike-plus5`** — run 48460779718, check
`hil-aot-spike-plus5-b16000`,
https://github.com/adam26davidson/panelator/runs/148868072048, success:

```
spike-load mode=aot scene=spike-plus5 budget_us=16000 window_s=122 pass=true
fps min=59.77 max=60.23 rise late=0 overruns=0 rx=2458 tx=615
max frame_us_max=26388 frame_us_avg=13579 widgets_us_max=15896 compose_us_max=8537 present_us_max=9406
min free_heap=5551871 free_psram=5544632
i=0 module=spike-image hz=30 calls=3688 us_avg_max=1421 us_max=2358
i=1 module=spike-clock hz=1 calls=123 us_avg_max=2944 us_max=3226
i=2 module=spike-scroll hz=60 calls=7376 us_avg_max=555 us_max=1053
i=3 module=spike-clock hz=1 calls=123 us_avg_max=3367 us_max=3657
i=4 module=spike-scroll hz=60 calls=7376 us_avg_max=501 us_max=998
i=5 module=spike-image hz=30 calls=3688 us_avg_max=1625 us_max=2514
i=6 module=spike-clock hz=1 calls=122 us_avg_max=2931 us_max=3380
i=7 module=spike-scroll hz=60 calls=7377 us_avg_max=556 us_max=1088
```

Conformance: `panelator conformance scenes=4 frames=31 errors=0 ms=3740`.
Status lines:
`panelator status sha=17c608eda5a27b8c4892eb34f9077a583d2aaca0 uptime_s=10 resets=0 free_heap=5584003 free_psram=5572928 frames=349 late=21 fps=60.16 frame_us_max=21328 frame_us_avg=12811 widgets_us_max=12530 compose_us_max=8023 overruns=0 stopped=0 present_us_max=9648 flip_us_max=15612 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0`,
`panelator status sha=17c608eda5a27b8c4892eb34f9077a583d2aaca0 uptime_s=15 resets=0 free_heap=5584003 free_psram=5572928 frames=656 late=21 fps=59.96 frame_us_max=20519 frame_us_avg=12682 widgets_us_max=11608 compose_us_max=8037 overruns=0 stopped=0 present_us_max=7620 flip_us_max=15605 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0`.

**interp, `spike`** — run 48460838874, check `hil-interp-b16000`,
https://github.com/adam26davidson/panelator/runs/148865511708, success:

```
spike-load mode=interp scene=spike budget_us=16000 window_s=121 pass=true
fps min=59.85 max=60.14 rise late=0 overruns=0 rx=2429 tx=607
max frame_us_max=10999 frame_us_avg=5786 widgets_us_max=6615 compose_us_max=2087 present_us_max=8378
min free_heap=6670419 free_psram=6659072
i=0 module=spike-image hz=30 calls=3642 us_avg_max=1628 us_max=2718
i=1 module=spike-clock hz=1 calls=122 us_avg_max=2916 us_max=3615
i=2 module=spike-scroll hz=60 calls=7283 us_avg_max=681 us_max=1347
```

Conformance: `panelator conformance scenes=4 frames=31 errors=0 ms=4002`.
Status lines:
`panelator status sha=e727eda34d667fa5778264615124e192b71abe0e uptime_s=10 resets=0 free_heap=6702547 free_psram=6687372 frames=334 late=19 fps=60.00 frame_us_max=10750 frame_us_avg=5416 widgets_us_max=4534 compose_us_max=1885 overruns=0 stopped=0 present_us_max=7253 flip_us_max=15544 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0`,
`panelator status sha=e727eda34d667fa5778264615124e192b71abe0e uptime_s=15 resets=0 free_heap=6702503 free_psram=6687364 frames=637 late=19 fps=60.00 frame_us_max=8589 frame_us_avg=5367 widgets_us_max=4838 compose_us_max=1911 overruns=0 stopped=0 present_us_max=4781 flip_us_max=15528 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0`.

**aot, `spike`** — run 48460854350, check `hil-aot-b16000`:
https://github.com/adam26davidson/panelator/runs/148870338337, success:

```
spike-load mode=aot scene=spike budget_us=16000 window_s=121 pass=true
fps min=59.87 max=60.2 rise late=0 overruns=0 rx=2425 tx=606
max frame_us_max=9133 frame_us_avg=5442 widgets_us_max=5308 compose_us_max=2025 present_us_max=7151
min free_heap=6580631 free_psram=6571684
i=0 module=spike-image hz=30 calls=3640 us_avg_max=1454 us_max=2309
i=1 module=spike-clock hz=1 calls=121 us_avg_max=2209 us_max=2729
i=2 module=spike-scroll hz=60 calls=7280 us_avg_max=542 us_max=1003
```

Conformance: `panelator conformance scenes=4 frames=31 errors=0 ms=3730`.
Status lines:
`panelator status sha=e727eda34d667fa5778264615124e192b71abe0e uptime_s=10 resets=0 free_heap=6612763 free_psram=6599984 frames=352 late=20 fps=60.00 frame_us_max=8846 frame_us_avg=5223 widgets_us_max=4066 compose_us_max=2039 overruns=0 stopped=0 present_us_max=6758 flip_us_max=15548 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0`,
`panelator status sha=e727eda34d667fa5778264615124e192b71abe0e uptime_s=15 resets=0 free_heap=6612727 free_psram=6599984 frames=655 late=20 fps=60.00 frame_us_max=7772 frame_us_avg=5177 widgets_us_max=4058 compose_us_max=1932 overruns=0 stopped=0 present_us_max=4885 flip_us_max=15611 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0`.

### The four runs side by side

| | interp `spike` | aot `spike` | interp `spike-plus5` | aot `spike-plus5` |
|---|---|---|---|---|
| `spike-load` | pass | pass | **pass** | pass |
| fps | 59.85-60.14 | 59.87-60.2 | 59.91-60.16 | 59.77-60.23 |
| late rise | 0 | 0 | 0 | 0 |
| overruns rise | 0 | 0 | 0 | 0 |
| frame_us_avg (most) | 5786 | 5442 | 13757 | 13579 |
| frame_us_max | 10999 | 9133 | 28283 | 26388 |
| widgets_us_max | 6615 | 5308 | 17674 | 15896 |
| compose_us_max | 2087 | 2025 | 8623 | 8537 |
| present_us_max | 8378 | 7151 | 9552 | 9406 |
| least free_heap | 6670419 | 6580631 | 5782927 | 5551871 |
| least free_psram | 6659072 | 6571684 | 5773248 | 5544632 |

Memory per added layer (the `spike` run's least free value less the
`spike-plus5` run's, divided by 5): interp, heap (6670419 − 5782927) / 5 =
177498 bytes and PSRAM (6659072 − 5773248) / 5 = 177165 bytes, about
173 KiB a layer; aot, heap (6580631 − 5551871) / 5 = 205752 bytes and PSRAM (6571684 − 5544632) / 5 = 205410 bytes (rounded down), about 201 KiB a layer (the AOT code of each instance is in PSRAM too). Nearly all of it is PSRAM: each
instance's linear memory, WAMR's state for it and the layer's two buffers
(2 × 32 KiB for a full-panel layer).

**AC-11 on the judging firmware.** The image CI built for these runs (the
`firmware-17c608eda5a27b8c4892eb34f9077a583d2aaca0` artifact of run
48460763212) embeds the three module hashes of the table above
(`62c2b5dd…`, `57f07263…`, `a8c475fc…`, each found once in
`panelator.bin` with `grep -a`). They are the hashes of the files the
browser's golden tests ran, so the board's modules are the browser's bytes.
No widget or SDK source has changed since those tests (only two SDK documents, `sdk/widget-budget.md` and `sdk/rust/README.md`).

## The four runs again, with their lines (AC-11, AC-13)

The four runs above were made before the harness kept any console line of
the image under test besides the `spike-load` message. Review asked for
each run's runtime and module lines and three status lines of the measured
window with their calls lines (AC-13), and for the board's module lines
beside the browser's hashes (AC-11). `95adf8d` changes only the harness
(`tools/hil/src/suite/runtime-boot.ts`: its message is the runtime line and
the module lines after it; `tools/hil/src/suite/spike-load.ts`: after the
numbers, the window's first, middle and last status lines, each with its
calls lines; the rule is unchanged). The firmware of `95adf8d` is that of
`fd02862`, which differs from the judging `17c608e` only in the Kconfig
default of the budget, which the `budget_us` input overrides; so these four
runs at budget 16000 measure the judging firmware again. They do not
replace the runs above in the choice or in *B*; they are its record with
the lines, and each says below whether it agrees. The two `spike-plus5`
runs were dispatched from `95adf8d`, the two `spike` runs from `06c6be1`, a
dev-log commit over it (the same firmware).

The calls lines' trailing `copy_us` to `compose_us` fields are the
profile's (`PANELATOR_WASM_PROFILE`), 0 because the profile is off.

**interp, `spike-plus5`** — workflow run 48474098717, check `hil-interp-spike-plus5-b16000`, https://github.com/adam26davidson/panelator/runs/148907032137, success:

```
== runtime-boot pass
panelator runtime wamr=2.4.6 mode=interp mem=psram budget_us=16000 placements=8
panelator module name=spike-clock sha256=62c2b5dd66b1ea0a41576993a9bdb7ecb28524e4eebd759be7036ac19305efcc
panelator module name=spike-scroll sha256=57f072638f1e905909a7c6f95a45ce5b1e76a9a2166af076a56c5a622d7490bd
panelator module name=spike-image sha256=a8c475fc659e6768297a62dda469102ca395b0b5f4ced38885776dcd67497ade
panelator module name=overrun sha256=8801e2584f879a7bc42a9cc487a44a08270c698d3e88c8ba01e072512565ce32
== golden-frames pass
panelator conformance scenes=4 frames=31 errors=0 ms=3992
== call-budget pass
panelator budget budget_us=16000 ended_us=16318 result=overrun
== spike-load pass
spike-load mode=interp scene=spike-plus5 budget_us=16000 window_s=123 pass=true
fps min=59.84 max=60.16
rise late=0 overruns=0 rx=2459 tx=598
max frame_us_max=28419 frame_us_avg=13766 widgets_us_max=18616 compose_us_max=8669 present_us_max=9437
min free_heap=5782923 free_psram=5773228
i=0 module=spike-image hz=30 calls=3687 us_avg_max=1568 us_max=2623
i=1 module=spike-clock hz=1 calls=123 us_avg_max=2928 us_max=3896
i=2 module=spike-scroll hz=60 calls=7376 us_avg_max=658 us_max=1194
i=3 module=spike-clock hz=1 calls=123 us_avg_max=3052 us_max=4191
i=4 module=spike-scroll hz=60 calls=7376 us_avg_max=565 us_max=1218
i=5 module=spike-image hz=30 calls=3688 us_avg_max=1689 us_max=2783
i=6 module=spike-clock hz=1 calls=123 us_avg_max=2996 us_max=4357
i=7 module=spike-scroll hz=60 calls=7376 us_avg_max=644 us_max=1341
lines:
panelator status sha=95adf8d5c354db5bfbee96e8db2d96039a9a7d10 uptime_s=107 resets=0 free_heap=5786047 free_psram=5776352 frames=6169 late=22 fps=59.96 frame_us_max=23712 frame_us_avg=13776 widgets_us_max=12715 compose_us_max=8559 overruns=0 stopped=0 present_us_max=8618 flip_us_max=15555 net=up connects=3 rx=359 rx_bytes=368693 rx_malformed=0 tx=238 tx_bytes=15708 tx_skipped=0
panelator calls i=0 module=spike-image hz=30 calls=3089 us_avg=1595 us_max=2589 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=104 us_avg=2298 us_max=2302 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=6172 us_avg=648 us_max=1214 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=spike-clock hz=1 calls=104 us_avg=2414 us_max=2454 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=spike-scroll hz=60 calls=6174 us_avg=557 us_max=1162 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=spike-image hz=30 calls=3090 us_avg=1655 us_max=2593 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=spike-clock hz=1 calls=104 us_avg=2454 us_max=2504 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=spike-scroll hz=60 calls=6176 us_avg=627 us_max=1214 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=95adf8d5c354db5bfbee96e8db2d96039a9a7d10 uptime_s=169 resets=0 free_heap=5786291 free_psram=5776596 frames=9857 late=22 fps=59.91 frame_us_max=27352 frame_us_avg=13672 widgets_us_max=16482 compose_us_max=8442 overruns=0 stopped=0 present_us_max=8224 flip_us_max=15576 net=up connects=3 rx=1589 rx_bytes=1631903 rx_malformed=0 tx=542 tx_bytes=35772 tx_skipped=4
panelator calls i=0 module=spike-image hz=30 calls=4932 us_avg=1520 us_max=1976 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=165 us_avg=2546 us_max=3496 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=9860 us_avg=637 us_max=1167 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=spike-clock hz=1 calls=165 us_avg=2874 us_max=3499 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=spike-scroll hz=60 calls=9862 us_avg=537 us_max=1097 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=spike-image hz=30 calls=4934 us_avg=1651 us_max=2661 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=spike-clock hz=1 calls=165 us_avg=2944 us_max=3816 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=spike-scroll hz=60 calls=9864 us_avg=605 us_max=1165 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=95adf8d5c354db5bfbee96e8db2d96039a9a7d10 uptime_s=230 resets=0 free_heap=5786291 free_psram=5776596 frames=13545 late=22 fps=60.04 frame_us_max=25718 frame_us_avg=13727 widgets_us_max=14762 compose_us_max=8552 overruns=0 stopped=0 present_us_max=9017 flip_us_max=15512 net=up connects=3 rx=2818 rx_bytes=2894086 rx_malformed=0 tx=836 tx_bytes=55176 tx_skipped=17
panelator calls i=0 module=spike-image hz=30 calls=6776 us_avg=1517 us_max=2434 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=227 us_avg=2303 us_max=2311 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=13548 us_avg=643 us_max=1178 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=spike-clock hz=1 calls=227 us_avg=2411 us_max=2486 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=spike-scroll hz=60 calls=13550 us_avg=545 us_max=1203 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=spike-image hz=30 calls=6778 us_avg=1654 us_max=2677 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=spike-clock hz=1 calls=227 us_avg=2462 us_max=2481 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=spike-scroll hz=60 calls=13552 us_avg=625 us_max=1235 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
```

**aot, `spike-plus5`** — workflow run 48474113122, check `hil-aot-spike-plus5-b16000`, https://github.com/adam26davidson/panelator/runs/148911829388, success:

```
== runtime-boot pass
panelator runtime wamr=2.4.6 mode=aot mem=psram budget_us=16000 placements=8
panelator module name=spike-clock sha256=62c2b5dd66b1ea0a41576993a9bdb7ecb28524e4eebd759be7036ac19305efcc
panelator module name=spike-scroll sha256=57f072638f1e905909a7c6f95a45ce5b1e76a9a2166af076a56c5a622d7490bd
panelator module name=spike-image sha256=a8c475fc659e6768297a62dda469102ca395b0b5f4ced38885776dcd67497ade
panelator module name=overrun sha256=8801e2584f879a7bc42a9cc487a44a08270c698d3e88c8ba01e072512565ce32
== golden-frames pass
panelator conformance scenes=4 frames=31 errors=0 ms=3740
== call-budget pass
panelator budget budget_us=16000 ended_us=16307 result=overrun
== spike-load pass
spike-load mode=aot scene=spike-plus5 budget_us=16000 window_s=123 pass=true
fps min=59.85 max=60.16
rise late=0 overruns=0 rx=2460 tx=615
max frame_us_max=23080 frame_us_avg=13450 widgets_us_max=13340 compose_us_max=8612 present_us_max=9531
min free_heap=5552123 free_psram=5544884
i=0 module=spike-image hz=30 calls=3688 us_avg_max=1481 us_max=2342
i=1 module=spike-clock hz=1 calls=123 us_avg_max=2145 us_max=2559
i=2 module=spike-scroll hz=60 calls=7376 us_avg_max=551 us_max=1050
i=3 module=spike-clock hz=1 calls=123 us_avg_max=2330 us_max=2813
i=4 module=spike-scroll hz=60 calls=7377 us_avg_max=497 us_max=1005
i=5 module=spike-image hz=30 calls=3688 us_avg_max=1639 us_max=2491
i=6 module=spike-clock hz=1 calls=123 us_avg_max=2326 us_max=2593
i=7 module=spike-scroll hz=60 calls=7376 us_avg_max=570 us_max=1057
lines:
panelator status sha=95adf8d5c354db5bfbee96e8db2d96039a9a7d10 uptime_s=108 resets=0 free_heap=5555011 free_psram=5547772 frames=6223 late=21 fps=59.92 frame_us_max=23052 frame_us_avg=13426 widgets_us_max=12811 compose_us_max=8609 overruns=0 stopped=0 present_us_max=8916 flip_us_max=15608 net=up connects=3 rx=414 rx_bytes=425178 rx_malformed=0 tx=253 tx_bytes=16698 tx_skipped=0
panelator calls i=0 module=spike-image hz=30 calls=3115 us_avg=1486 us_max=2157 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=105 us_avg=2117 us_max=2470 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=6227 us_avg=519 us_max=885 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=spike-clock hz=1 calls=105 us_avg=2276 us_max=2576 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=spike-scroll hz=60 calls=6228 us_avg=468 us_max=874 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=spike-image hz=30 calls=3117 us_avg=1638 us_max=2259 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=spike-clock hz=1 calls=105 us_avg=2327 us_max=2710 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=spike-scroll hz=60 calls=6231 us_avg=532 us_max=959 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=95adf8d5c354db5bfbee96e8db2d96039a9a7d10 uptime_s=169 resets=0 free_heap=5553687 free_psram=5546448 frames=9911 late=21 fps=59.95 frame_us_max=20243 frame_us_avg=13211 widgets_us_max=11396 compose_us_max=8281 overruns=0 stopped=0 present_us_max=9039 flip_us_max=15435 net=up connects=3 rx=1645 rx_bytes=1689415 rx_malformed=0 tx=561 tx_bytes=37026 tx_skipped=0
panelator calls i=0 module=spike-image hz=30 calls=4959 us_avg=1448 us_max=2194 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=166 us_avg=2049 us_max=2060 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=9915 us_avg=515 us_max=922 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=spike-clock hz=1 calls=166 us_avg=2194 us_max=2213 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=spike-scroll hz=60 calls=9916 us_avg=457 us_max=948 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=spike-image hz=30 calls=4961 us_avg=1589 us_max=2491 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=spike-clock hz=1 calls=166 us_avg=2241 us_max=2254 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=spike-scroll hz=60 calls=9918 us_avg=528 us_max=969 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=95adf8d5c354db5bfbee96e8db2d96039a9a7d10 uptime_s=231 resets=0 free_heap=5555247 free_psram=5548008 frames=13600 late=21 fps=59.96 frame_us_max=23080 frame_us_avg=13188 widgets_us_max=12378 compose_us_max=8269 overruns=0 stopped=0 present_us_max=8743 flip_us_max=15567 net=up connects=3 rx=2874 rx_bytes=2951598 rx_malformed=0 tx=868 tx_bytes=57288 tx_skipped=0
panelator calls i=0 module=spike-image hz=30 calls=6803 us_avg=1461 us_max=2078 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=228 us_avg=2132 us_max=2315 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=13603 us_avg=522 us_max=893 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=spike-clock hz=1 calls=228 us_avg=2267 us_max=2482 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=spike-scroll hz=60 calls=13605 us_avg=466 us_max=800 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=spike-image hz=30 calls=6805 us_avg=1569 us_max=2390 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=spike-clock hz=1 calls=228 us_avg=2308 us_max=2593 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=spike-scroll hz=60 calls=13607 us_avg=533 us_max=959 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
```

**interp, `spike`** — workflow run 48475424776, check `hil-interp-b16000`, https://github.com/adam26davidson/panelator/runs/148914297875, success:

```
== runtime-boot pass
panelator runtime wamr=2.4.6 mode=interp mem=psram budget_us=16000 placements=3
panelator module name=spike-clock sha256=62c2b5dd66b1ea0a41576993a9bdb7ecb28524e4eebd759be7036ac19305efcc
panelator module name=spike-scroll sha256=57f072638f1e905909a7c6f95a45ce5b1e76a9a2166af076a56c5a622d7490bd
panelator module name=spike-image sha256=a8c475fc659e6768297a62dda469102ca395b0b5f4ced38885776dcd67497ade
panelator module name=overrun sha256=8801e2584f879a7bc42a9cc487a44a08270c698d3e88c8ba01e072512565ce32
== golden-frames pass
panelator conformance scenes=4 frames=31 errors=0 ms=4002
== call-budget pass
panelator budget budget_us=16000 ended_us=16320 result=overrun
== spike-load pass
spike-load mode=interp scene=spike budget_us=16000 window_s=121 pass=true
fps min=59.88 max=60.12
rise late=0 overruns=0 rx=2428 tx=605
max frame_us_max=11207 frame_us_avg=5630 widgets_us_max=6705 compose_us_max=2082 present_us_max=8628
min free_heap=6670639 free_psram=6659300
i=0 module=spike-image hz=30 calls=3642 us_avg_max=1587 us_max=2589
i=1 module=spike-clock hz=1 calls=122 us_avg_max=2625 us_max=3696
i=2 module=spike-scroll hz=60 calls=7284 us_avg_max=675 us_max=1308
lines:
panelator status sha=06c6be1af1554e6ae5e477d672c8470ebcbcef92 uptime_s=106 resets=0 free_heap=6670639 free_psram=6659300 frames=6092 late=18 fps=59.95 frame_us_max=9021 frame_us_avg=5640 widgets_us_max=4761 compose_us_max=2077 overruns=0 stopped=0 present_us_max=6289 flip_us_max=15622 net=up connects=3 rx=396 rx_bytes=406692 rx_malformed=0 tx=249 tx_bytes=16434 tx_skipped=0
panelator calls i=0 module=spike-image hz=30 calls=3048 us_avg=1564 us_max=2313 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=102 us_avg=2348 us_max=2517 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=6095 us_avg=678 us_max=1148 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=06c6be1af1554e6ae5e477d672c8470ebcbcef92 uptime_s=166 resets=0 free_heap=6673783 free_psram=6662444 frames=9733 late=18 fps=60.00 frame_us_max=10800 frame_us_avg=5609 widgets_us_max=6295 compose_us_max=1994 overruns=0 stopped=0 present_us_max=6298 flip_us_max=15525 net=up connects=3 rx=1610 rx_bytes=1653470 rx_malformed=0 tx=552 tx_bytes=36432 tx_skipped=0
panelator calls i=0 module=spike-image hz=30 calls=4868 us_avg=1549 us_max=2349 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=163 us_avg=2560 us_max=3536 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=9736 us_avg=656 us_max=1133 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=06c6be1af1554e6ae5e477d672c8470ebcbcef92 uptime_s=227 resets=0 free_heap=6673655 free_psram=6662444 frames=13376 late=18 fps=60.08 frame_us_max=8377 frame_us_avg=5552 widgets_us_max=4664 compose_us_max=2014 overruns=0 stopped=0 present_us_max=5685 flip_us_max=15557 net=up connects=3 rx=2824 rx_bytes=2900248 rx_malformed=0 tx=854 tx_bytes=56364 tx_skipped=1
panelator calls i=0 module=spike-image hz=30 calls=6690 us_avg=1572 us_max=2442 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=224 us_avg=2327 us_max=2359 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=13379 us_avg=630 us_max=1114 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
```

**aot, `spike`** — workflow run 48475450382, check `hil-aot-b16000`, https://github.com/adam26davidson/panelator/runs/148919302950, success:

```
== runtime-boot pass
panelator runtime wamr=2.4.6 mode=aot mem=psram budget_us=16000 placements=3
panelator module name=spike-clock sha256=62c2b5dd66b1ea0a41576993a9bdb7ecb28524e4eebd759be7036ac19305efcc
panelator module name=spike-scroll sha256=57f072638f1e905909a7c6f95a45ce5b1e76a9a2166af076a56c5a622d7490bd
panelator module name=spike-image sha256=a8c475fc659e6768297a62dda469102ca395b0b5f4ced38885776dcd67497ade
panelator module name=overrun sha256=8801e2584f879a7bc42a9cc487a44a08270c698d3e88c8ba01e072512565ce32
== golden-frames pass
panelator conformance scenes=4 frames=31 errors=0 ms=3730
== call-budget pass
panelator budget budget_us=16000 ended_us=16325 result=overrun
== spike-load pass
spike-load mode=aot scene=spike budget_us=16000 window_s=121 pass=true
fps min=59.8 max=60.13
rise late=0 overruns=0 rx=2426 tx=607
max frame_us_max=10425 frame_us_avg=5415 widgets_us_max=5835 compose_us_max=2087 present_us_max=7369
min free_heap=6580711 free_psram=6571728
i=0 module=spike-image hz=30 calls=3640 us_avg_max=1394 us_max=2202
i=1 module=spike-clock hz=1 calls=121 us_avg_max=2328 us_max=2954
i=2 module=spike-scroll hz=60 calls=7282 us_avg_max=531 us_max=1050
lines:
panelator status sha=06c6be1af1554e6ae5e477d672c8470ebcbcef92 uptime_s=101 resets=0 free_heap=6583775 free_psram=6574828 frames=5810 late=18 fps=60.20 frame_us_max=8826 frame_us_avg=5489 widgets_us_max=4931 compose_us_max=2081 overruns=0 stopped=0 present_us_max=6218 flip_us_max=15602 net=up connects=3 rx=286 rx_bytes=293722 rx_malformed=0 tx=221 tx_bytes=14586 tx_skipped=0
panelator calls i=0 module=spike-image hz=30 calls=2907 us_avg=1394 us_max=2056 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=98 us_avg=2108 us_max=2216 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=5812 us_avg=540 us_max=957 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=06c6be1af1554e6ae5e477d672c8470ebcbcef92 uptime_s=161 resets=0 free_heap=6584047 free_psram=6575064 frames=9448 late=18 fps=60.08 frame_us_max=8282 frame_us_avg=5321 widgets_us_max=4573 compose_us_max=2003 overruns=0 stopped=0 present_us_max=5256 flip_us_max=15605 net=up connects=3 rx=1497 rx_bytes=1537419 rx_malformed=0 tx=524 tx_bytes=34584 tx_skipped=0
panelator calls i=0 module=spike-image hz=30 calls=4726 us_avg=1373 us_max=1963 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=158 us_avg=2294 us_max=2437 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=9452 us_avg=497 us_max=949 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=06c6be1af1554e6ae5e477d672c8470ebcbcef92 uptime_s=222 resets=0 free_heap=6580879 free_psram=6571932 frames=13091 late=18 fps=59.91 frame_us_max=8004 frame_us_avg=5335 widgets_us_max=4052 compose_us_max=1899 overruns=0 stopped=0 present_us_max=5646 flip_us_max=15601 net=up connects=3 rx=2712 rx_bytes=2785224 rx_malformed=0 tx=828 tx_bytes=54648 tx_skipped=0
panelator calls i=0 module=spike-image hz=30 calls=6547 us_avg=1382 us_max=2148 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=219 us_avg=2051 us_max=2057 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=13094 us_avg=519 us_max=873 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
```

Each window's status lines say `net=up connects=3`: the relay was connected
through the window, after `relay-reconnect`'s three connections.

**The board's module lines against the browser's files (AC-11).** All four
runs printed the same module lines, which equal, name by name, the SHA-256
of each file `sdk/rust/build-widgets.sh` wrote to `target/widgets/` in the
run whose golden tests passed under Node and in Chromium (the table in
"AC-11"):

| module | board, `panelator module` (all four runs) | `target/widgets/<module>.wasm` | equal |
|---|---|---|---|
| spike-clock | `62c2b5dd66b1ea0a41576993a9bdb7ecb28524e4eebd759be7036ac19305efcc` | `62c2b5dd66b1ea0a41576993a9bdb7ecb28524e4eebd759be7036ac19305efcc` | yes |
| spike-scroll | `57f072638f1e905909a7c6f95a45ce5b1e76a9a2166af076a56c5a622d7490bd` | `57f072638f1e905909a7c6f95a45ce5b1e76a9a2166af076a56c5a622d7490bd` | yes |
| spike-image | `a8c475fc659e6768297a62dda469102ca395b0b5f4ced38885776dcd67497ade` | `a8c475fc659e6768297a62dda469102ca395b0b5f4ced38885776dcd67497ade` | yes |

The fourth module line, `overrun`, is the never-returning fixture of spec
128 AC-14 that `call-budget` runs; it is not a widget and the browser does
not run it. In `aot` the line is the hash of the `.wasm` that `wamrc`
compiled (AC-4), so both modes print the same hashes.

**Agreement with the runs that judged.** All four pass `spike-load` again,
as on `17c608e`. The largest `us_max` of interp's `spike-plus5` window is
4357 µs (spike-clock, i=6) against 4235 µs on `17c608e`: 1.25 × 4357 =
5446.25 gives the same *B*, 5500 µs. Memory per added layer: interp, heap
(6670639 − 5782923) / 5 = 177543 bytes, PSRAM (6659300 − 5773228) / 5 =
177214 bytes; aot, heap (6580711 − 5552123) / 5 = 205717 bytes, PSRAM
(6571728 − 5544884) / 5 = 205368 bytes (rounded down), within 0.1 % of the
figures above.

| | interp `spike` | aot `spike` | interp `spike-plus5` | aot `spike-plus5` |
|---|---|---|---|---|
| workflow run | 48475424776 | 48475450382 | 48474098717 | 48474113122 |
| `spike-load` | pass | pass | pass | pass |
| fps | 59.88-60.12 | 59.8-60.13 | 59.84-60.16 | 59.85-60.16 |
| frame_us_avg (most) | 5630 | 5415 | 13766 | 13450 |
| frame_us_max | 11207 | 10425 | 28419 | 23080 |
| largest `us_max` | 3696 | 2954 | 4357 | 2813 |
| least free_heap | 6670639 | 6580711 | 5782923 | 5552123 |
| least free_psram | 6659300 | 6571728 | 5773228 | 5544884 |

## AC-10's confirmation runs

On the pull request's head, with the published budget: the `hil` check
(interp, `spike`, 5500 µs) and one dispatched run of interp with
`spike-plus5` and no budget input (so at 5500 µs). Both ran on `fd02862`
(the firmware of `17c608e` with B = 5500 as the default) and concluded
`success`:

- `hil`, https://github.com/adam26davidson/panelator/runs/148882073099
  (workflow run 48466687921), `call-budget: pass (panelator budget budget_us=5500 ended_us=5821 result=overrun)`:

  ```
  spike-load mode=interp scene=spike budget_us=5500 window_s=121 pass=true fps min=59.8 max=60.2 rise late=0 overruns=0 rx=2427 tx=607 max frame_us_max=10292 frame_us_avg=5747 widgets_us_max=6589 compose_us_max=2107 present_us_max=7813 min free_heap=6670659 free_psram=6659320 i=0 module=spike-image hz=30 calls=3641 us_avg_max=1637 us_max=2648 i=1 module=spike-clock hz=1 calls=122 us_avg_max=2544 us_max=3426 i=2 module=spike-scroll hz=60 calls=7282 us_avg_max=666 us_max=1304
  ```

- `hil-interp-spike-plus5`,
  https://github.com/adam26davidson/panelator/runs/148884369474 (workflow
  run 48466691288), `call-budget: pass (panelator budget budget_us=5500 ended_us=5819 result=overrun)`:

  ```
  spike-load mode=interp scene=spike-plus5 budget_us=5500 window_s=123 pass=true fps min=59.84 max=60.16 rise late=0 overruns=0 rx=2459 tx=614 max frame_us_max=26128 frame_us_avg=13809 widgets_us_max=16617 compose_us_max=8593 present_us_max=9500 min free_heap=5783143 free_psram=5773448 i=0 module=spike-image hz=30 calls=3690 us_avg_max=1569 us_max=2620 i=1 module=spike-clock hz=1 calls=123 us_avg_max=2554 us_max=3387 i=2 module=spike-scroll hz=60 calls=7379 us_avg_max=657 us_max=1291 i=3 module=spike-clock hz=1 calls=123 us_avg_max=2673 us_max=3653 i=4 module=spike-scroll hz=60 calls=7379 us_avg_max=565 us_max=1242 i=5 module=spike-image hz=30 calls=3689 us_avg_max=1735 us_max=2847 i=6 module=spike-clock hz=1 calls=123 us_avg_max=2774 us_max=3324 i=7 module=spike-scroll hz=60 calls=7379 us_avg_max=618 us_max=1315
  ```

  No call reached the published budget: the longest was 3653 µs, under
  5500 µs, and `overruns` stayed 0.

## Earlier `hil` checks and failures that are not the rule

The `hil` check on `6b343b8` (interp, `spike`, budget 4000,
https://github.com/adam26davidson/panelator/runs/148623626467) failed
`spike-load` on condition 4 only: `overruns` rose by 10, all spike-clock
calls over the draft 4000 µs budget (its `us_max` 4054; it was 3949 on
`df7ada5` and 3935 on `fd0b967`, so the clock sits at the draft budget's
edge). By AC-16 item 1 that is the measurement's result: the budget, the
scenes and `spike-load` are not changed for it. The `hil` check on
`3d8daa2` (the same firmware,
https://github.com/adam26davidson/panelator/runs/148642824647) failed the
same way: `spike-load mode=interp scene=spike budget_us=4000 window_s=121 pass=false`,
fps 59.88-60.2, late 0, `failed: 4: overruns rose by 2` (spike-image
`us_max` 4051, spike-clock 4003).

The aot redispatch on `6b343b8` (run 48397270989,
https://github.com/adam26davidson/panelator/runs/148639768031) failed as
the first did, not by the rule: `relay-traffic` found no window with
`net=up` (`panelator relay state=connected attempt=6`, then
`state=closed reason=peer_lost after_s=0`), `relay-reconnect` failed and
`spike-load` was skipped. It is not counted (AC-10). Its frame before the
relay tests: fps 45.40, frame_us_avg 21741, compose_us_max 10799,
present_us_max 10703. The interp runs on the same firmware connected; the
cause is not yet found.

## Choice

**interp.** On the firmware that judges (`17c608e`), interp's run of
`spike-plus5` at budget 16000 passed `spike-load`, so by AC-9 interp is the
chosen mode, whatever aot did (aot's runs are recorded above). The default
of `PANELATOR_WASM_MODE` stays `interp`
([ADR 0019](../docs/decisions/0019-wasm-execution-mode.md)).

*B*, by AC-12: the largest `us_max` of any placement in interp's passing
`spike-plus5` window is 4235 µs (spike-clock, i=6); 1.25 × 4235 = 5293.75;
the smallest multiple of 500 µs at least that, and at least 1000, is
**5500 µs**. `PANELATOR_WIDGET_BUDGET_US` and `board.json`'s
`runtime.budget_us` are 5500, and `sdk/widget-budget.md` publishes it.
