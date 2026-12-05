# 2026-12-05: WAMR on the board (spec 128, issue #431)

The runs below were read from the console. **No one saw the panel.**

## Release and build

- WAMR 2.4.6 (commit `0fa421193212b3fb45c7f59ec53662cc2851fcc7`) builds with ESP-IDF 5.5.6 and runs on the board; no other release was needed.
- `panelator.bin`: `interp` 0x88810 = 559,120 bytes (the CI build of the `hil` run below); `aot` 0x8e080 = 581,760 bytes (a local build). The large single-app table leaves 64% and 62% free.
- The AOT modules: spike-clock 17,548, spike-image 32,080, spike-scroll 34,064, the overrun fixture 1,680 bytes.
- `build-wamrc.sh` from an empty cache: **2666 s**, in an `ubuntu:24.04` container on an 8-core machine that was also running other builds. GCC 16 on the host does not compile LLVM 18 (`SmallVector` errors in `STLExtras.h`). Espressif releases no LLVM libraries to link against (its `libs-clang` archives are libclang), so CI builds LLVM from source.
- WAMR 2.4.6's `wamrc` emits the suspend check only for a module with shared memory, so AOT code of an ABI module would never notice termination. `build-wamrc.sh` removes that condition. With the changed `wamrc` compiling for x86-64, all nine widget-host tests passed in AOT mode on Linux (golden frames and the overrun among them); that was a one-off run, CI runs the host tests in `interp` only.
- WAMR's ESP-IDF port calls `pthread_self`, so the render task is a pthread (by its code; the failure of a plain task was not tried).

## `interp` on the board

`hil` on commit 66c199c: success, all seven tests passed. <https://github.com/adam26davidson/panelator/actions/runs/47556660019>

```
panelator runtime wamr=2.4.6 mode=interp mem=psram budget_us=4000 placements=3
panelator conformance scenes=4 frames=31 errors=0 ms=9472
panelator budget budget_us=4000 ended_us=4523 result=overrun
panelator status sha=66c199c584fd02981591eb5610068de313202ebf uptime_s=10 resets=0 free_heap=8072411 free_psram=7947520 frames=11 late=11 fps=2.20 frame_us_max=38620 frame_us_avg=31670 widgets_us_max=18433 compose_us_max=2400 overruns=11 stopped=0
panelator status sha=66c199c584fd02981591eb5610068de313202ebf uptime_s=15 resets=0 free_heap=8159311 free_psram=8034108 frames=158 late=164 fps=29.34 frame_us_max=38626 frame_us_avg=33754 widgets_us_max=23781 compose_us_max=2687 overruns=150 stopped=0
panelator status sha=66c199c584fd02981591eb5610068de313202ebf uptime_s=20 resets=0 free_heap=8072411 free_psram=7947520 frames=302 late=321 fps=28.74 frame_us_max=38629 frame_us_avg=34570 widgets_us_max=23744 compose_us_max=2747 overruns=288 stopped=0
```

(The first of the three covers start-up and is set aside by the tests.)

| | |
|---|---|
| `fps` | 29.34, 28.74 |
| `late` | 164, then 321 |
| `frame_us_max` | 38,626 and 38,629 |
| `frame_us_avg` | 33,754 and 34,570 |
| `widgets_us_max` / `compose_us_max` | 23,781 / 2,747 |
| `overruns` / `stopped` | 150 then 288 / 0 |
| spec 123 AC-14's rule | **not met** |

No conclusion about the choice of mode is drawn here.

**Where a frame goes.** Widgets up to 23.8 ms, composition up to 2.7 ms. Present is not measured on its own; the mean frame less those two maxima leaves at least about 8 ms for present and the loop's own work (an estimate, since the maxima need not fall in one frame).

**Overruns.** Overruns rose by 138 over 144 frames: about one call a frame ran over the draft 4 ms budget, so at least one live widget's layer is updated rarely or never. The status line does not say which placement. An overrun also costs a fresh instance and its `pn_init` at the next update, inside the widgets' time.

## `aot` on the board

Dispatched on commit 66c199c at 19:56 UTC+1: <https://github.com/adam26davidson/panelator/actions/runs/47556662025> (check `hil-aot`). Its build job had to build `wamrc` from an empty cache and **had not reported when this was written. No board result is claimed for `aot`.** The AOT image builds; whether it runs on the board is not yet known.

## After the first board run

One loader change followed (an initial memory over four pages is now refused before instantiation, by its own token). `hil` on that head, d881343: success, all seven tests passed. <https://github.com/adam26davidson/panelator/actions/runs/47556804219>

```
panelator conformance scenes=4 frames=31 errors=0 ms=9472
panelator budget budget_us=4000 ended_us=4518 result=overrun
panelator status sha=d881343512dcd6368a0e552b193d477aae8b4add uptime_s=15 resets=0 free_heap=8072411 free_psram=7947520 frames=158 late=164 fps=29.34 frame_us_max=38676 frame_us_avg=33810 widgets_us_max=23814 compose_us_max=2687 overruns=151 stopped=0
panelator status sha=d881343512dcd6368a0e552b193d477aae8b4add uptime_s=20 resets=0 free_heap=8159311 free_psram=8034108 frames=301 late=321 fps=28.54 frame_us_max=38675 frame_us_avg=34598 widgets_us_max=24025 compose_us_max=2688 overruns=289 stopped=0
```
