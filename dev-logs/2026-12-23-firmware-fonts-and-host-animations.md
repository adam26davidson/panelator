# Firmware fonts and host animations: the measurement (issue #907)

Status: **incomplete.** The implementation is on branch `issue-907` (PR #1528).
The three dispatched runs of spec 375 (`hil-interp-host-still`,
`hil-interp-host-scroll` and `hil-aot`) were dispatched on commit
c5ff9ed9aa94459ea44dada9df888249a518135b through the `hil` workflow, in the default
mode with no budget input for the two measurement runs:

- `host-still`: https://github.com/adam26davidson/panelator/actions/runs/51224351672
- `host-scroll`: https://github.com/adam26davidson/panelator/actions/runs/51224361697
- `aot`, scene `spike`: https://github.com/adam26davidson/panelator/actions/runs/51224371003

The board runs one job at a time and other pull requests' runs were ahead of
them. When this file was written, the checks that had reported on that commit
were: `hil-interp-host-scroll`. Not reported yet:
`hil`, `hil-interp-host-still`, `hil-aot`. A run that has not reported is
not described below, and no table below holds a number from it. Until both
measurement runs and the `hil` check of the same commit have passed, AC-13's
tables are not complete and AC-14's gates are not decided.

No panel was attached (hardware/status.yaml). Every run reads the console and
the frame hashes; nobody saw a panel, and nothing here is an optical check.

## The run `hil-interp-host-scroll` (AC-13)

URL: https://github.com/adam26davidson/panelator/runs/158233309001, check `hil-interp-host-scroll`, commit c5ff9ed9aa94459ea44dada9df888249a518135b, conclusion `failure`.

23 of 30 tests passed; not passed: `reset-button` fail, `time-set` skip, `time-rule` skip, `time-cert-dates` skip, `portal-screen` skip, `portal-join` skip, `provision-claim-push` skip.

Failure message (start): `reset-button: fail (no reset source=button nvs=ok storage=ok line after the long hold within 60 s lines: panelator claim state=claimed | panelator setup screen=none | panelator screen source=push state=applied placements=1 bytes=161 sha256=57d99bb18396200715e0eef8ffa2083a9ac54e0ba20b6ad9a6e584a97440f7cd stored=1 | panelator button state=held | panelator setup screen=reset | panelator button state=`

```text
panelator runtime wamr=2.4.6 mode=interp mem=psram budget_us=5500 placements=10
panelator conformance scenes=11 frames=62 errors=0 ms=5713
```

The `spike-load` message:

```text
spike-load: pass (spike-load mode=interp scene=host-scroll budget_us=5500 window_s=124 pass=true fps min=59.84 max=60.08 rise late=0 overruns=0 rx=2464 tx=619 max frame_us_max=20048 frame_us_avg=10349 widgets_us_max=11497 compose_us_max=6377 present_us_max=11636 min free_heap=5855327 free_psram=5833604 i=0 module=spike-image hz=30 calls=3715 us_avg_max=3075 us_max=4588 i=1 module=spike-clock hz=1 calls=124 us_avg_max=2586 us_max=3235 i=2 module=spike-scroll hz=60 calls=7428 us_avg_max=776 us_max=1610 i=3 module=text-cost hz=1 calls=124 us_avg_max=151 us_max=317 i=4 module=text-cost hz=1 calls=124 us_avg_max=429 us_max=673 i=5 module=text-cost hz=1 calls=124 us_avg_max=630 us_max=880 i=6 module=text-cost hz=1 calls=124 us_avg_max=576 us_max=983 i=7 module=text-cost hz=1 calls=124 us_avg_max=463 us_max=595 i=8 module=text-cost hz=1 calls=124 us_avg_max=543 us_max=667 i=9 module=conf-motion hz=1 calls=124 us_avg_max=125 us_max=194
```

Three status lines with their calls lines:

```text
panelator status sha=c5ff9ed9aa94459ea44dada9df888249a518135b uptime_s=113 resets=0 free_heap=5855335 free_psram=5833604 frames=6411 late=20 fps=60.00 frame_us_max=16405 frame_us_avg=10133 widgets_us_max=8911 compose_us_max=6200 overruns=0 stopped=0 present_us_max=9360 flip_us_max=15476 net=up connects=3 rx=374 rx_bytes=384098 rx_malformed=0 tx=245 tx_bytes=16170 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=374 setup=none msg_refused=0 clock=unset unix_s=113 utc_offset_s=0 relay_send_us_max=6155 relay_read_us_max=6752
panelator calls i=0 module=spike-image hz=30 calls=3208 us_avg=3008 us_max=4343 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=108 us_avg=2409 us_max=2433 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=6417 us_avg=749 us_max=1335 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=text-cost hz=1 calls=108 us_avg=111 us_max=122 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=text-cost hz=1 calls=108 us_avg=357 us_max=359 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=text-cost hz=1 calls=108 us_avg=554 us_max=563 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=text-cost hz=1 calls=108 us_avg=469 us_max=471 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=text-cost hz=1 calls=108 us_avg=430 us_max=433 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=8 module=text-cost hz=1 calls=108 us_avg=505 us_max=509 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=9 module=conf-motion hz=1 calls=108 us_avg=120 us_max=176 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=c5ff9ed9aa94459ea44dada9df888249a518135b uptime_s=175 resets=0 free_heap=5858883 free_psram=5837188 frames=10127 late=20 fps=59.84 frame_us_max=17511 frame_us_avg=10131 widgets_us_max=9473 compose_us_max=6088 overruns=0 stopped=0 present_us_max=11636 flip_us_max=15604 net=up connects=3 rx=1619 rx_bytes=1662713 rx_malformed=0 tx=555 tx_bytes=36630 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=1619 setup=none msg_refused=0 clock=unset unix_s=175 utc_offset_s=0 relay_send_us_max=6543 relay_read_us_max=6766
panelator calls i=0 module=spike-image hz=30 calls=5066 us_avg=3071 us_max=4353 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=170 us_avg=2482 us_max=2780 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=10131 us_avg=743 us_max=1448 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=text-cost hz=1 calls=170 us_avg=110 us_max=115 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=text-cost hz=1 calls=170 us_avg=356 us_max=358 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=text-cost hz=1 calls=170 us_avg=552 us_max=562 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=text-cost hz=1 calls=170 us_avg=477 us_max=518 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=text-cost hz=1 calls=170 us_avg=455 us_max=481 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=8 module=text-cost hz=1 calls=170 us_avg=511 us_max=523 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=9 module=conf-motion hz=1 calls=170 us_avg=106 us_max=112 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=c5ff9ed9aa94459ea44dada9df888249a518135b uptime_s=237 resets=0 free_heap=5858883 free_psram=5837188 frames=13841 late=20 fps=60.00 frame_us_max=17365 frame_us_avg=10067 widgets_us_max=9415 compose_us_max=6131 overruns=0 stopped=0 present_us_max=10279 flip_us_max=15511 net=up connects=3 rx=2838 rx_bytes=2914626 rx_malformed=0 tx=864 tx_bytes=57024 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=2838 setup=none msg_refused=0 clock=unset unix_s=237 utc_offset_s=0 relay_send_us_max=6813 relay_read_us_max=7383
panelator calls i=0 module=spike-image hz=30 calls=6923 us_avg=3049 us_max=4482 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=232 us_avg=2464 us_max=2729 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=13845 us_avg=753 us_max=1604 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=text-cost hz=1 calls=232 us_avg=119 us_max=165 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=text-cost hz=1 calls=232 us_avg=372 us_max=417 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=text-cost hz=1 calls=232 us_avg=569 us_max=606 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=text-cost hz=1 calls=232 us_avg=479 us_max=521 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=text-cost hz=1 calls=232 us_avg=435 us_max=461 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=8 module=text-cost hz=1 calls=232 us_avg=512 us_max=556 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=9 module=conf-motion hz=1 calls=232 us_avg=106 us_max=110 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
```

## The `hil` run of the earlier head e965d710 (default scene `spike`, interp)

URL: https://github.com/adam26davidson/panelator/runs/158202543017, check `hil`, commit e965d71072a68dc18cc4471a221769f3f80331fc, conclusion `success`.

30 of 30 tests passed.

```text
panelator runtime wamr=2.4.6 mode=interp mem=psram budget_us=5500 placements=3
panelator conformance scenes=11 frames=62 errors=0 ms=5673
```

The `spike-load` message:

```text
spike-load: pass (spike-load mode=interp scene=spike budget_us=5500 window_s=121 pass=true fps min=59.94 max=60.18 rise late=0 overruns=0 rx=2433 tx=608 max frame_us_max=12911 frame_us_avg=7003 widgets_us_max=7914 compose_us_max=2424 present_us_max=10576 min free_heap=6867067 free_psram=6843348 i=0 module=spike-image hz=30 calls=3650 us_avg_max=2995 us_max=4565 i=1 module=spike-clock hz=1 calls=122 us_avg_max=2927 us_max=3880 i=2 module=spike-scroll hz=60 calls=7301 us_avg_max=762 us_max=1555
```

Three status lines with their calls lines:

```text
panelator status sha=e965d71072a68dc18cc4471a221769f3f80331fc uptime_s=112 resets=0 free_heap=6868627 free_psram=6844908 frames=6318 late=20 fps=59.96 frame_us_max=12039 frame_us_avg=7082 widgets_us_max=7404 compose_us_max=2220 overruns=0 stopped=0 present_us_max=9821 flip_us_max=15611 net=up connects=3 rx=372 rx_bytes=382044 rx_malformed=0 tx=243 tx_bytes=16038 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=372 setup=none msg_refused=0 clock=unset unix_s=112 utc_offset_s=0 relay_send_us_max=5063 relay_read_us_max=6613
panelator calls i=0 module=spike-image hz=30 calls=3162 us_avg=2984 us_max=4328 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=106 us_avg=2907 us_max=3326 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=6322 us_avg=779 us_max=1404 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=e965d71072a68dc18cc4471a221769f3f80331fc uptime_s=173 resets=0 free_heap=6867307 free_psram=6843588 frames=9969 late=20 fps=59.96 frame_us_max=10422 frame_us_avg=6860 widgets_us_max=6519 compose_us_max=2257 overruns=0 stopped=0 present_us_max=8246 flip_us_max=15534 net=up connects=3 rx=1588 rx_bytes=1630876 rx_malformed=0 tx=547 tx_bytes=36102 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=1588 setup=none msg_refused=0 clock=unset unix_s=173 utc_offset_s=0 relay_send_us_max=3448 relay_read_us_max=6978
panelator calls i=0 module=spike-image hz=30 calls=4987 us_avg=2954 us_max=4285 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=167 us_avg=2647 us_max=2775 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=9973 us_avg=742 us_max=1422 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=e965d71072a68dc18cc4471a221769f3f80331fc uptime_s=233 resets=0 free_heap=6870467 free_psram=6846712 frames=13619 late=20 fps=59.96 frame_us_max=10243 frame_us_avg=6834 widgets_us_max=6477 compose_us_max=2419 overruns=0 stopped=0 present_us_max=7933 flip_us_max=15524 net=up connects=3 rx=2805 rx_bytes=2880735 rx_malformed=0 tx=851 tx_bytes=56166 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=2805 setup=none msg_refused=0 clock=unset unix_s=233 utc_offset_s=0 relay_send_us_max=4256 relay_read_us_max=6635
panelator calls i=0 module=spike-image hz=30 calls=6812 us_avg=2970 us_max=4235 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=228 us_avg=2607 us_max=2777 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=13623 us_avg=732 us_max=1480 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
```

This run is of the head before the branch was rebased onto `main`; it holds
the same firmware changes as c5ff9ed9, which differs from its rebase
(e3f7deee) only in `firmware/README.md` and one comment. It is quoted because
the `hil` check of c5ff9ed9 had not reported.
An earlier head, b9040aed, composed every tick of the conformance run and
printed `ms=9193`; composing only the captured ticks gives `ms=5673` here,
against the 120 s `conformance` timeout of `tools/hil/board.json` (AC-10).

## A text call in each font: `host-scroll` only (AC-13, partial)

From the `spike-load` message of `hil-interp-host-scroll` above. AC-13's table
takes the most of each value over both runs; `host-still` had not reported, so
these are one run's values and not yet the numbers of record.

| z | font and text | mean call (most `us_avg`) | longest call (`us_max`) | mean less z 3 | cell pixels | µs a cell pixel |
|---|---|---|---|---|---|---|
| 3 | Spleen 5x8, empty text | 151 µs | 317 µs | 0 | 0 | |
| 4 | Spleen 5x8, `panelator 60 Hz` | 429 µs | 673 µs | 278 µs | 600 | 0.463 |
| 5 | Spleen 8x16, `panelator 60 Hz` | 630 µs | 880 µs | 479 µs | 1,920 | 0.249 |
| 6 | Unifont, `panelator 60 Hz` | 576 µs | 983 µs | 425 µs | 1,920 | 0.221 |
| 7 | Unscii-8, `panelator 60 Hz` | 463 µs | 595 µs | 312 µs | 960 | 0.325 |
| 8 | Unifont, `Grüße, 東京 12:34` | 543 µs | 667 µs | 392 µs | 2,176 | 0.180 |

The gates of AC-14 in this one run: the longest `text-cost` call was 983 µs
(at most 5500: met); z 6 (Unifont) over z 5 (Spleen 8x16) is 576/630 =
0.91 (at most 1.5: met); `spike-load` passed with `overruns=0`.

The frame in `host-scroll` (the scrolled 512 by 64 content on a full-panel
layer at opacity 128, with the nine other placements): the most
`frame_us_avg` 10349 µs, `compose_us_max` 6377 µs, `frame_us_max` 20048 µs; the least
`free_heap` 5855327 and `free_psram` 5833604. What moving the layer costs a frame is
`host-scroll` less `host-still`, which needs the other run.

## Memory: constants in flash (AC-4)

The least `free_heap` and `free_psram` of the `spike-load` window, in the
default scene `spike`, interp:

| run | commit | constants | least `free_heap` | least `free_psram` |
|---|---|---|---|---|
| `hil` of `main`, https://github.com/adam26davidson/panelator/runs/158014282463 | 2a4d71fb | `CONFIG_SPIRAM_RODATA=y` (copied into PSRAM), `CONFIG_SPIRAM_FETCH_INSTRUCTIONS=y` | 6,459,991 | 6,435,892 |
| `hil` of this branch, https://github.com/adam26davidson/panelator/runs/158202543017 | e965d710 | `CONFIG_SPIRAM_RODATA=n` (read in flash), `CONFIG_SPIRAM_FETCH_INSTRUCTIONS=y` | 6,867,067 | 6,843,348 |

The `hil` check of the head c5ff9ed9 had not reported when this was written
(its run waits for the board behind the dispatched runs), so the branch's row
is the run of e965d710, the head before the rebase onto `main`.

The run of `main` is the latest flashing `hil` run of `main` before this
branch's runs (a push run of 2026-12-22; it concluded `failure` in
`portal-screen`, after `spike-load` had passed; the `hil` run of `main` before
it, of 5c6d10b9, concluded `success` with 6,459,779 and 6,435,680). The later
scheduled run of `main` does not flash and has no `spike-load` window.

The branch has 407,076 bytes more heap and 407,456 bytes more PSRAM free at
the least, although its image holds about 1.75 MB more of fonts. The font
bytes are in the image's `.flash.rodata` and are read in place from flash; no
PSRAM page is reserved for them at boot, and with `CONFIG_SPIRAM_RODATA=n` the
rest of the image's read-only data is no longer copied into PSRAM either. The
difference is not the size of anything in particular: it also holds the other
changes of the runtime (the 0.2 state of each layer, three more embedded
modules), so it is not asserted to equal a byte count. The build checks the
placement itself: `scripts/check_font_storage.py` printed, in the builds of
the dispatched runs,

```text
check_font_storage: sdkconfig: constants in flash; build/panelator.elf: k_bitmap_3 and k_bitmap_4 in .flash.rodata
check_font_storage: build/sdkconfig.aot: constants in flash; build/panelator.elf: k_bitmap_3 and k_bitmap_4 in .flash.rodata
```

One cost of reading constants in flash shows in the default scene: the
`spike-image` call, which reads its image asset from the image's read-only
data, took a mean of at most 2995 µs and at longest 4565 µs in the run of
e965d710, against 1623 µs and 2723 µs in the run of `main` (2a4d71fb). Both
are under the 5500 µs budget and `spike-load` passed with no overrun; the
frame's mean rose from 5703 µs to 7003 µs. `sdk/widget-budget.md` records it.

## The image's size (AC-5)

From the build jobs of the dispatched runs on c5ff9ed9 (the HIL test image,
which also holds the frame dump and the portal's diagnostic lines), against
the 5 MB (0x500000 bytes) `factory` partition:

| mode | live scene | `panelator.bin` | left of the partition |
|---|---|---|---|
| interp | `host-scroll` | 0x34ad10 = 3,452,176 bytes | 0x1b52f0 = 1,790,704 bytes (34%) |
| aot | `spike` | 0x36dbb0 = 3,595,184 bytes | 0x192450 = 1,647,696 bytes (31%) |

Quoted from the build logs: `panelator.bin binary size 0x34ad10 bytes.
Smallest app partition is 0x500000 bytes. 0x1b52f0 bytes (34%) free.` and
`panelator.bin binary size 0x36dbb0 bytes. Smallest app partition is 0x500000
bytes. 0x192450 bytes (31%) free.`

## Changes under AC-14

None so far. The gates (every `text-cost` placement's `us_max` at most 5500,
the `us_avg` of z 6 at most 1.5 times that of z 5, `spike-load` passed in both
measurement runs and in the `hil` run of the same commit) are decided only by
the runs named at the top; a gate whose run has not reported is not decided.
The budget is unchanged: `PANELATOR_WIDGET_BUDGET_US` and `board.json`'s
`budget_us` are 5500 and `budget_slack_us` is 1000.
