# 2026-12-05: WAMR on the board (spec 128, issue #431)

The runs below were read from the console. **No one saw the panel.**

## Release and build

- WAMR 2.4.6 (commit `0fa421193212b3fb45c7f59ec53662cc2851fcc7`) builds with ESP-IDF 5.5.6 and runs on the board; no other release was needed.
- `panelator.bin` at ae7cc8f (the CI builds of the two board runs below): `interp` 0x88820 = 559,136 bytes, `aot` 0x8e990 = 584,080 bytes. Both fit ESP-IDF's default single-app table (1 MB app partition), with 47% and 44% free, so the image uses it. The first board runs (66c199c, d881343) were of images with the large single-app table, which AC-11 gave no reason to select.
- The AOT modules: spike-clock 17,548, spike-image 32,080, spike-scroll 34,064, the overrun fixture 1,680 bytes.
- `build-wamrc.sh` from an empty cache: **1851 s** on CI's `ubuntu-24.04` runner (the `build` job of the first dispatched `aot` run), and 2666 s in an `ubuntu:24.04` container on an 8-core machine that was also running other builds. GCC 16 on the host does not compile LLVM 18 (`SmallVector` errors in `STLExtras.h`). Espressif releases no LLVM libraries to link against (its `libs-clang` archives are libclang), so CI builds LLVM from source.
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

## `aot` on the board: two failures, then a pass

1. 66c199c, <https://github.com/adam26davidson/panelator/actions/runs/47556662025>: `hil-aot` **failed**. The board panicked ("Cache error" on core 0) while loading the first AOT module, and rebooted in a loop. Two defects of WAMR 2.4.6's ESP-IDF port: the instruction-bus address of PSRAM was computed as `IROM_LOW - IROM_HIGH` from the data-bus one (the compiled constant is `0xfe000000`; the right distance is `IROM_LOW - DROM_LOW`), and `os_dcache_flush` disables the instruction cache, which core 0 was running from. `firmware/main/wasm/pn_aot_memory.c` replaces the four functions at link time.
2. 1dec600, <https://github.com/adam26davidson/panelator/actions/runs/47565730616>: **failed**, `LoadProhibited` on core 1 in `pn_abi_version`, the first call into AOT code. The faulting `l32r` was unrelocated: in the built ELF, WAMR's `put_imm16_to_addr` had lost its write for every address but 3 mod 4 (GCC, strict aliasing). `aot` builds now compile WAMR with `-fno-strict-aliasing`.
3. ae7cc8f, <https://github.com/adam26davidson/panelator/actions/runs/47567074660>: `hil-aot` **success**, all seven tests passed, check <https://github.com/adam26davidson/panelator/runs/145822737318>.

```
panelator runtime wamr=2.4.6 mode=aot mem=psram budget_us=4000 placements=3
panelator conformance scenes=4 frames=31 errors=0 ms=9050
panelator budget budget_us=4000 ended_us=4476 result=overrun
panelator status sha=ae7cc8f0c68ebdb60530a0bca30d35903405756c uptime_s=10 resets=0 free_heap=8001123 free_psram=7878320 frames=28 late=22 fps=5.60 frame_us_max=38623 frame_us_avg=29349 widgets_us_max=17834 compose_us_max=2416 overruns=25 stopped=0
panelator status sha=ae7cc8f0c68ebdb60530a0bca30d35903405756c uptime_s=15 resets=0 free_heap=8069855 free_psram=7947052 frames=197 late=154 fps=33.73 frame_us_max=38632 frame_us_avg=29427 widgets_us_max=22618 compose_us_max=2691 overruns=176 stopped=0
panelator status sha=ae7cc8f0c68ebdb60530a0bca30d35903405756c uptime_s=20 resets=0 free_heap=7983603 free_psram=7861112 frames=366 late=286 fps=33.73 frame_us_max=38687 frame_us_avg=29335 widgets_us_max=22731 compose_us_max=2448 overruns=326 stopped=0
```

| | |
|---|---|
| `fps` | 33.73, 33.73 |
| `late` | 154, then 286 |
| `frame_us_max` | 38,632 and 38,687 |
| `frame_us_avg` | 29,427 and 29,335 |
| `widgets_us_max` / `compose_us_max` | 22,731 / 2,691 |
| `overruns` / `stopped` | 176 then 326 / 0 |
| spec 123 AC-14's rule | **not met** |

**Where a frame goes.** Widgets up to 22.7 ms, composition up to 2.7 ms; present is not measured on its own (the mean frame less those two maxima leaves at least about 4 ms for present and the loop, the same kind of estimate as above). About one call a frame still overran (150 more over 169 frames). No conclusion about the choice of mode is drawn here.

## `interp` on the final firmware

`hil` on ae7cc8f (default partition table): success, all seven tests passed. <https://github.com/adam26davidson/panelator/actions/runs/47567078904>, check <https://github.com/adam26davidson/panelator/runs/145822260093>

```
panelator runtime wamr=2.4.6 mode=interp mem=psram budget_us=4000 placements=3
panelator conformance scenes=4 frames=31 errors=0 ms=9472
panelator budget budget_us=4000 ended_us=4518 result=overrun
panelator status sha=ae7cc8f0c68ebdb60530a0bca30d35903405756c uptime_s=10 resets=0 free_heap=8072411 free_psram=7947520 frames=11 late=11 fps=2.20 frame_us_max=38626 frame_us_avg=31675 widgets_us_max=18444 compose_us_max=2399 overruns=11 stopped=0
panelator status sha=ae7cc8f0c68ebdb60530a0bca30d35903405756c uptime_s=15 resets=0 free_heap=8072411 free_psram=7947520 frames=158 late=164 fps=29.34 frame_us_max=38676 frame_us_avg=33810 widgets_us_max=23818 compose_us_max=2686 overruns=151 stopped=0
panelator status sha=ae7cc8f0c68ebdb60530a0bca30d35903405756c uptime_s=20 resets=0 free_heap=8159311 free_psram=8034108 frames=301 late=321 fps=28.54 frame_us_max=38675 frame_us_avg=34598 widgets_us_max=24028 compose_us_max=2688 overruns=289 stopped=0
```

`fps` 29.34 and 28.54, `late` 164 then 321, `frame_us_max` 38,676 and 38,675: spec 123 AC-14's rule **not met**.

## After review: the native stack floor and memory protection

Two defects the review of the PR found, both in `aot`. The sections above are of images without these changes.

- **Native stack.** AOT code keeps its frames on the render task's stack and compares the stack pointer with a floor WAMR takes from its ESP-IDF port, which returns none unless `CONFIG_FREERTOS_USE_TRACE_FACILITY` is set. So nothing stopped a module that recursed too deep. The platform table now gives the floor (8 KB above the end of the task's stack), and the widget host sets it on every instance. The host tests gained a recursion fixture; they run `interp`, where the wasm stack catches it anyway, and a second test shows the floor reaches WAMR.
- **Memory protection.** `sdkconfig.defaults.aot` turned `CONFIG_ESP_SYSTEM_MEMPROT_FEATURE` off. It is not needed, since AOT code is loaded into PSRAM: the line is removed, and `aot` runs on the board with the protection on (below).
- A build directory with an old `build/sdkconfig.aot` keeps the old setting; delete it.

`panelator.bin` built locally from 0020151 (the same firmware sources as 72b4c12): `interp` 0x88880 = 559,232 bytes, `aot` 0x910d0 = 594,128 bytes.

### Recursion on the board, `aot`

A temporary commit, b6f074d (reverted by 72b4c12), ran a scene of the `recursion` fixture beside the live clock placement after the conformance run, with a 100 ms budget so that an overrun could not be mistaken for the trap, and printed the first three ticks it stepped. Dispatched `aot` run: `hil-aot` success, all seven tests passed. <https://github.com/adam26davidson/panelator/actions/runs/47581098557>

```
panelator runtime wamr=2.4.6 mode=aot mem=psram budget_us=4000 placements=3
panelator conformance scenes=4 frames=31 errors=0 ms=8970
panelator probe recursion tick=0 state=trap overruns=0 other=ok us=8981
panelator probe recursion tick=60 state=trap overruns=0 other=ok us=8662
panelator probe recursion tick=120 state=trap overruns=0 other=ok us=8761
panelator budget budget_us=4000 ended_us=4493 result=overrun
panelator status sha=b6f074de6be830615196ae640abe4ed245fd64ad uptime_s=20 resets=0 free_heap=8069727 free_psram=7947052 frames=366 late=286 fps=33.73 frame_us_max=38678 frame_us_avg=29333 widgets_us_max=22670 compose_us_max=2447 overruns=326 stopped=0
```

The call ended in a trap at tick 0, the board did not reset, and the other placement ran on. The later two lines show the placement staying in error.

### `aot` on 72b4c12

`hil-aot` success, all seven tests passed. <https://github.com/adam26davidson/panelator/actions/runs/47581841328>

```
panelator runtime wamr=2.4.6 mode=aot mem=psram budget_us=4000 placements=3
panelator conformance scenes=4 frames=31 errors=0 ms=9070
panelator budget budget_us=4000 ended_us=4487 result=overrun
panelator status sha=72b4c12ff87b82cc5439bfc74fdea8c83810eff1 uptime_s=10 resets=0 free_heap=7983587 free_psram=7861112 frames=27 late=23 fps=5.40 frame_us_max=38617 frame_us_avg=29988 widgets_us_max=17655 compose_us_max=2448 overruns=25 stopped=0
panelator status sha=72b4c12ff87b82cc5439bfc74fdea8c83810eff1 uptime_s=15 resets=0 free_heap=7983587 free_psram=7861112 frames=196 late=154 fps=33.73 frame_us_max=38634 frame_us_avg=29335 widgets_us_max=22712 compose_us_max=2560 overruns=175 stopped=0
panelator status sha=72b4c12ff87b82cc5439bfc74fdea8c83810eff1 uptime_s=20 resets=0 free_heap=8069839 free_psram=7947052 frames=365 late=285 fps=33.73 frame_us_max=38635 frame_us_avg=29335 widgets_us_max=22724 compose_us_max=2702 overruns=325 stopped=0
```

`fps` 33.73, `late` 154 then 285, spec 123 AC-14's rule **not met**, as before. The runs read the console; no one saw the panel.

### `interp` on 72b4c12

`hil` success, all seven tests passed. <https://github.com/adam26davidson/panelator/actions/runs/47581846857>

```
panelator runtime wamr=2.4.6 mode=interp mem=psram budget_us=4000 placements=3
panelator conformance scenes=4 frames=31 errors=0 ms=9492
panelator budget budget_us=4000 ended_us=4515 result=overrun
panelator status sha=72b4c12ff87b82cc5439bfc74fdea8c83810eff1 uptime_s=10 resets=0 free_heap=8159311 free_psram=8034108 frames=10 late=10 fps=2.00 frame_us_max=38613 frame_us_avg=32092 widgets_us_max=18430 compose_us_max=2395 overruns=10 stopped=0
panelator status sha=72b4c12ff87b82cc5439bfc74fdea8c83810eff1 uptime_s=15 resets=0 free_heap=8159311 free_psram=8034108 frames=157 late=163 fps=29.34 frame_us_max=38634 frame_us_avg=33756 widgets_us_max=23850 compose_us_max=2407 overruns=150 stopped=0
panelator status sha=72b4c12ff87b82cc5439bfc74fdea8c83810eff1 uptime_s=20 resets=0 free_heap=8072411 free_psram=7947520 frames=300 late=321 fps=28.54 frame_us_max=38629 frame_us_avg=34815 widgets_us_max=24002 compose_us_max=2403 overruns=289 stopped=0
```

`fps` 29.34 and 28.54, spec 123 AC-14's rule **not met**.
