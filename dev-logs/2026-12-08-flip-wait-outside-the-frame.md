# 2026-12-08: the buffer flip waits beside the content loop (spec 183, issue #659)

The runs below were read from the console. **No one saw the panel.**

Both are of the firmware sources of 446f760; the second adds a temporary commit selecting the pattern.

## The widgets, `interp`, on 446f760

`hil`: success, all seven tests passed. Run <https://github.com/adam26davidson/panelator/actions/runs/48063499208>, check <https://github.com/adam26davidson/panelator/runs/147469734440>.

```
panelator runtime wamr=2.4.6 mode=interp mem=psram budget_us=4000 placements=3
panelator conformance scenes=4 frames=31 errors=0 ms=9352
panelator budget budget_us=4000 ended_us=4543 result=overrun
panelator status sha=446f760e7eba16dc6251cc64045623d4afaf7e4e uptime_s=10 resets=0 free_heap=8086683 free_psram=7964464 frames=31 late=1 fps=6.19 frame_us_max=24420 frame_us_avg=16346 widgets_us_max=18463 compose_us_max=2409 overruns=16 stopped=0 present_us_max=12547 flip_us_max=15380
panelator status sha=446f760e7eba16dc6251cc64045623d4afaf7e4e uptime_s=15 resets=0 free_heap=8069415 free_psram=7947520 frames=300 late=32 fps=53.69 frame_us_max=27518 frame_us_avg=18231 widgets_us_max=23943 compose_us_max=2417 overruns=166 stopped=0 present_us_max=12781 flip_us_max=15590
panelator status sha=446f760e7eba16dc6251cc64045623d4afaf7e4e uptime_s=20 resets=0 free_heap=8069415 free_psram=7947520 frames=561 late=71 fps=52.10 frame_us_max=27518 frame_us_avg=18840 widgets_us_max=23968 compose_us_max=2726 overruns=316 stopped=0 present_us_max=12631 flip_us_max=15354
```

The first of the three status lines covers start-up and is set aside by the tests. The other two, beside spec 128's last `interp` run (f15a150, [its log](2026-12-05-firmware-wasm-runtime.md)):

| | spec 128, f15a150 | spec 183, 446f760 |
|---|---|---|
| `fps` | 29.34, 28.54 | 53.69, 52.10 |
| `late` | 165, then 323 | 32, then 71 |
| `frame_us_max` | 38,629 and 38,624 | 27,518 and 27,518 |
| `frame_us_avg` | 33,807 and 34,813 | 18,231 and 18,840 |
| `widgets_us_max` | 23,911 and 23,941 | 23,943 and 23,968 |
| `compose_us_max` | 2,406 and 2,686 | 2,417 and 2,726 |
| `present_us_max` | not measured | 12,781 and 12,631 |
| `flip_us_max` | not measured | 15,590 and 15,354 |
| spec 123 AC-14's rule | not met | **not met** |

The widgets' own time is unchanged; what left the frame is the wait for its own flip. `present_us_max` includes any wait for the previous handover, so it does not say what the copy alone costs here. `frame-rate` judges no speed with the widgets (spec 128 AC-17), and no conclusion about the choice of mode is drawn here.

## The pattern build, on 5f0012b

A temporary commit, 5f0012b, added `CONFIG_PANELATOR_CONTENT_PATTERN=y` to `sdkconfig.defaults`; it is reverted in the PR. Run <https://github.com/adam26davidson/panelator/actions/runs/48064537142>, check <https://github.com/adam26davidson/panelator/runs/147473468501>.

The check concluded **failure**: `runtime-boot` (`placements 0, expected 3`) and `runtime-steady` (no running placement lines) expect the widgets, which a pattern build does not run. The other five tests passed, `frame-rate` with its full rule among them.

```
panelator runtime wamr=2.4.6 mode=interp mem=psram budget_us=4000 placements=0
panelator conformance scenes=4 frames=31 errors=0 ms=9377
panelator budget budget_us=4000 ended_us=4544 result=overrun
panelator status sha=5f0012bd1a719fc3fd076a57b44ed20f00ea61be uptime_s=10 resets=0 free_heap=8508819 free_psram=8385976 frames=37 late=0 fps=7.39 frame_us_max=16059 frame_us_avg=0 widgets_us_max=0 compose_us_max=0 overruns=0 stopped=0 present_us_max=15935 flip_us_max=14708
panelator status sha=5f0012bd1a719fc3fd076a57b44ed20f00ea61be uptime_s=15 resets=0 free_heap=8508819 free_psram=8385976 frames=337 late=0 fps=59.88 frame_us_max=1004 frame_us_avg=0 widgets_us_max=0 compose_us_max=0 overruns=0 stopped=0 present_us_max=880 flip_us_max=15548
panelator status sha=5f0012bd1a719fc3fd076a57b44ed20f00ea61be uptime_s=20 resets=0 free_heap=8508819 free_psram=8385976 frames=638 late=0 fps=60.08 frame_us_max=1176 frame_us_avg=0 widgets_us_max=0 compose_us_max=0 overruns=0 stopped=0 present_us_max=1043 flip_us_max=15570
```

AC-3's figures, over the two lines after the one set aside: **all met**.

| | required | measured |
|---|---|---|
| `frame_us_max` | at most 4,166 | 1,004 and 1,176 |
| `flip_us_max` | below 16,666 | 15,548 and 15,570 |
| `late` | rises by at most 3 | 0, then 0 |
| `fps` | 60 within 0.5 | 59.88 and 60.08 |

Spec 123's log had `frame_us_max` at 16,576 to 16,592 µs for the same content. `present_us_max` (880 and 1,043 µs) is close to the margin section 4 of the spec leaves for the copy: a handover of about 15.6 ms and a copy of about 1 ms nearly fill the 16.67 ms period. A copy much larger than the pattern's would make the next handover start later, which `present_us_max`, `late` and `fps` would show.

The line set aside has `present_us_max=15935`: the loop's first two frames follow each other at once, so the second present waits for the first one's whole handover.
