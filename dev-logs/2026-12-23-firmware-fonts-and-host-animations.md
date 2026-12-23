# Firmware fonts and host animations: the measurement (issue #907)

Status: **historical, partial; not evidence for the current integration head.**
The December 23 integration with `main` adds the built-in image module and its two
conformance scenes: the suite now has thirteen scenes and 72 captured frames.
That changes firmware and `tools/hil/` after all measurements recorded below.
The current integration therefore needs a new same-commit default `hil`,
`host-still`, `host-scroll` and `hil-aot` run set before AC-4 and AC-10 through
AC-15 can be claimed. These older numbers are retained as history, not as the
current head's performance or memory comparison.

The firmware and `tools/hil/` of the earlier commits `991f15e5` and `0be207cf`
were identical. The runs below are on `0be207cf` (the two measurement runs)
and on `991f15e5` (`hil`). What was missing from that earlier set:

| check | scene, mode | run | commit | conclusion | `spike-load` |
|---|---|---|---|---|---|
| `hil` | spike, interp | https://github.com/adam26davidson/panelator/actions/runs/51309160969 | 991f15e5 (firmware identical to 0be207cf) | success | pass |
| `hil-interp-host-still` | host-still, interp | https://github.com/adam26davidson/panelator/actions/runs/51299672204 | 0be207cf | failure (`provision-claim-push`, a portal test after `spike-load`) | pass |
| `hil-interp-host-scroll` | host-scroll, interp | https://github.com/adam26davidson/panelator/actions/runs/51299677504 | 0be207cf | success | pass |
| `hil-aot` | `spike`, aot | https://github.com/adam26davidson/panelator/actions/runs/51299683079 | 0be207cf | `failure` in `reset-button` (a rig test: the long hold on the button produced no reset line within 60 s), after `golden-frames` (`scenes=11 frames=62 errors=0 ms=4651`) and `spike-load` (`pass=true`) passed; the tests after it were skipped | pass |
| `hil-aot` (dispatched again) | `spike`, aot | https://github.com/adam26davidson/panelator/actions/runs/51309256964 | 991f15e5 | queued when this was written | not reported |
| `hil-interp-host-still` (dispatched again) | `host-still`, interp | https://github.com/adam26davidson/panelator/actions/runs/51317338520 | 991f15e5 | queued when this was written | not reported |

`reset-button` and `provision-claim-push` are tests after `spike-load` that read the rig (the button and the portal), not the rule AC-13 measures; per AC-13 a run that fails for a reason that is not the rule is dispatched again and does not count, so the two reruns above are what completes the set. Until they pass, AC-13 is **not complete** and the gate of two passing measurement runs on one commit is not met by a conclusion; the numbers below are of runs whose `spike-load` passed and are the numbers the gates are read from, but they are not claimed as the completed set.

No panel was attached (hardware/status.yaml: USB only, no carrier, no panel). Every run reads the console and the frame hashes; nobody saw a panel, and nothing here is an optical check.

## `hil` (spike, interp), https://github.com/adam26davidson/panelator/actions/runs/51309160969

- commit 991f15e5 (firmware identical to 0be207cf); conclusion success
- runtime line: `panelator runtime wamr=2.4.6 mode=interp mem=psram budget_us=5500 placements=3`
- conformance line: `panelator conformance scenes=11 frames=62 errors=0 ms=5733`

```
spike-load mode=interp scene=spike budget_us=5500 window_s=121 pass=true
fps min=59.8 max=60.16
rise late=0 overruns=0 rx=2435 tx=609
max frame_us_max=13915 frame_us_avg=7211 widgets_us_max=9075 compose_us_max=2533 present_us_max=10666
min free_heap=6857007 free_psram=6833880
i=0 module=spike-image hz=30 calls=3652 us_avg_max=3075 us_max=4614
i=1 module=spike-clock hz=1 calls=122 us_avg_max=2838 us_max=4407
i=2 module=spike-scroll hz=60 calls=7305 us_avg_max=801 us_max=1633
lines:
panelator status sha=991f15e5beeac9cb63a9c35eb5efac95ab6c8a31 uptime_s=112 resets=0 free_heap=6860103 free_psram=6837012 frames=6315 late=20 fps=59.96 frame_us_max=11655 frame_us_avg=7231 widgets_us_max=6236 compose_us_max=2362 overruns=0 stopped=0 present_us_max=9384 flip_us_max=15609 net=up connects=3 rx=423 rx_bytes=434421 rx_malformed=0 tx=255 tx_bytes=16830 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=423 setup=none msg_refused=0 clock=unset unix_s=112 utc_offset_s=0 relay_send_us_max=8085 relay_read_us_max=6785
panelator calls i=0 module=spike-image hz=30 calls=3160 us_avg=3064 us_max=4395 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=106 us_avg=2447 us_max=2483 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=6319 us_avg=810 us_max=1424 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=991f15e5beeac9cb63a9c35eb5efac95ab6c8a31 uptime_s=173 resets=0 free_heap=6858987 free_psram=6835896 frames=9968 late=20 fps=60.16 frame_us_max=10861 frame_us_avg=7147 widgets_us_max=6404 compose_us_max=2366 overruns=0 stopped=0 present_us_max=8631 flip_us_max=15562 net=up connects=3 rx=1640 rx_bytes=1684280 rx_malformed=0 tx=560 tx_bytes=36960 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=1640 setup=none msg_refused=0 clock=unset unix_s=173 utc_offset_s=0 relay_send_us_max=5595 relay_read_us_max=7022
panelator calls i=0 module=spike-image hz=30 calls=4986 us_avg=3021 us_max=4111 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=167 us_avg=2564 us_max=2890 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=9972 us_avg=758 us_max=1407 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=991f15e5beeac9cb63a9c35eb5efac95ab6c8a31 uptime_s=233 resets=0 free_heap=6860551 free_psram=6837460 frames=13619 late=20 fps=59.87 frame_us_max=10902 frame_us_avg=6999 widgets_us_max=6839 compose_us_max=2287 overruns=0 stopped=0 present_us_max=8652 flip_us_max=15617 net=up connects=3 rx=2858 rx_bytes=2935166 rx_malformed=0 tx=864 tx_bytes=57024 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=2858 setup=none msg_refused=0 clock=unset unix_s=233 utc_offset_s=0 relay_send_us_max=6127 relay_read_us_max=7181
panelator calls i=0 module=spike-image hz=30 calls=6812 us_avg=3021 us_max=4427 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=228 us_avg=2505 us_max=2628 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=13624 us_avg=733 us_max=1414 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
```

## `hil-interp-host-still` (host-still, interp), https://github.com/adam26davidson/panelator/actions/runs/51299672204

- commit 0be207cf; conclusion failure (`provision-claim-push`, a portal test after `spike-load`)
- runtime line: `panelator runtime wamr=2.4.6 mode=interp mem=psram budget_us=5500 placements=10`
- conformance line: `panelator conformance scenes=11 frames=62 errors=0 ms=5763`

```
spike-load mode=interp scene=host-still budget_us=5500 window_s=123 pass=true
fps min=59.81 max=60.19
rise late=0 overruns=0 rx=2475 tx=619
max frame_us_max=20266 frame_us_avg=10479 widgets_us_max=13326 compose_us_max=6240 present_us_max=12288
min free_heap=5845655 free_psram=5824592
i=0 module=spike-image hz=30 calls=3713 us_avg_max=3217 us_max=4597
i=1 module=spike-clock hz=1 calls=124 us_avg_max=2863 us_max=4269
i=2 module=spike-scroll hz=60 calls=7425 us_avg_max=787 us_max=1688
i=3 module=text-cost hz=1 calls=124 us_avg_max=138 us_max=283
i=4 module=text-cost hz=1 calls=124 us_avg_max=424 us_max=811
i=5 module=text-cost hz=1 calls=124 us_avg_max=639 us_max=1038
i=6 module=text-cost hz=1 calls=124 us_avg_max=605 us_max=1019
i=7 module=text-cost hz=1 calls=124 us_avg_max=542 us_max=957
i=8 module=text-cost hz=1 calls=124 us_avg_max=621 us_max=953
i=9 module=conf-motion hz=1 calls=124 us_avg_max=162 us_max=341
lines:
panelator status sha=0be207cf28e6fdf69385bfd569663f85fd5ed3db uptime_s=104 resets=0 free_heap=5848779 free_psram=5827716 frames=5825 late=20 fps=59.90 frame_us_max=19325 frame_us_avg=10452 widgets_us_max=11560 compose_us_max=6149 overruns=0 stopped=0 present_us_max=11316 flip_us_max=15621 net=up connects=3 rx=328 rx_bytes=336856 rx_malformed=0 tx=232 tx_bytes=15312 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=328 setup=none msg_refused=0 clock=unset unix_s=104 utc_offset_s=0 relay_send_us_max=4791 relay_read_us_max=6687
panelator calls i=0 module=spike-image hz=30 calls=2915 us_avg=3162 us_max=4416 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=98 us_avg=2724 us_max=3200 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=5829 us_avg=796 us_max=1352 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=text-cost hz=1 calls=98 us_avg=120 us_max=191 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=text-cost hz=1 calls=98 us_avg=395 us_max=626 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=text-cost hz=1 calls=98 us_avg=551 us_max=586 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=text-cost hz=1 calls=98 us_avg=524 us_max=614 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=text-cost hz=1 calls=98 us_avg=451 us_max=482 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=8 module=text-cost hz=1 calls=98 us_avg=509 us_max=512 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=9 module=conf-motion hz=1 calls=98 us_avg=123 us_max=131 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=0be207cf28e6fdf69385bfd569663f85fd5ed3db uptime_s=166 resets=0 free_heap=5849031 free_psram=5827968 frames=9537 late=20 fps=60.00 frame_us_max=16778 frame_us_avg=10260 widgets_us_max=9546 compose_us_max=6052 overruns=0 stopped=0 present_us_max=9630 flip_us_max=15567 net=up connects=3 rx=1565 rx_bytes=1607255 rx_malformed=0 tx=541 tx_bytes=35706 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=1565 setup=none msg_refused=0 clock=unset unix_s=166 utc_offset_s=0 relay_send_us_max=4341 relay_read_us_max=9034
panelator calls i=0 module=spike-image hz=30 calls=4771 us_avg=3217 us_max=4567 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=160 us_avg=2462 us_max=2502 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=9540 us_avg=775 us_max=1569 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=text-cost hz=1 calls=160 us_avg=106 us_max=114 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=text-cost hz=1 calls=160 us_avg=338 us_max=341 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=text-cost hz=1 calls=160 us_avg=532 us_max=537 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=text-cost hz=1 calls=160 us_avg=501 us_max=502 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=text-cost hz=1 calls=160 us_avg=454 us_max=480 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=8 module=text-cost hz=1 calls=160 us_avg=592 us_max=889 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=9 module=conf-motion hz=1 calls=160 us_avg=157 us_max=325 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=0be207cf28e6fdf69385bfd569663f85fd5ed3db uptime_s=227 resets=0 free_heap=5847451 free_psram=5826388 frames=13251 late=20 fps=60.16 frame_us_max=17246 frame_us_avg=10479 widgets_us_max=9489 compose_us_max=6091 overruns=0 stopped=0 present_us_max=11977 flip_us_max=15541 net=up connects=3 rx=2803 rx_bytes=2878681 rx_malformed=0 tx=851 tx_bytes=56166 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=2803 setup=none msg_refused=0 clock=unset unix_s=227 utc_offset_s=0 relay_send_us_max=4292 relay_read_us_max=8822
panelator calls i=0 module=spike-image hz=30 calls=6628 us_avg=3216 us_max=4524 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=222 us_avg=2468 us_max=2508 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=13254 us_avg=773 us_max=1663 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=text-cost hz=1 calls=222 us_avg=105 us_max=108 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=text-cost hz=1 calls=222 us_avg=337 us_max=342 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=text-cost hz=1 calls=222 us_avg=531 us_max=535 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=text-cost hz=1 calls=222 us_avg=510 us_max=545 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=text-cost hz=1 calls=222 us_avg=445 us_max=455 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=8 module=text-cost hz=1 calls=222 us_avg=517 us_max=553 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=9 module=conf-motion hz=1 calls=222 us_avg=119 us_max=135 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
```

## `hil-interp-host-scroll` (host-scroll, interp), https://github.com/adam26davidson/panelator/actions/runs/51299677504

- commit 0be207cf; conclusion success
- runtime line: `panelator runtime wamr=2.4.6 mode=interp mem=psram budget_us=5500 placements=10`
- conformance line: `panelator conformance scenes=11 frames=62 errors=0 ms=5803`

```
spike-load mode=interp scene=host-scroll budget_us=5500 window_s=124 pass=true
fps min=59.81 max=60.15
rise late=0 overruns=0 rx=2474 tx=618
max frame_us_max=19983 frame_us_avg=10391 widgets_us_max=12985 compose_us_max=6220 present_us_max=11910
min free_heap=5845639 free_psram=5824576
i=0 module=spike-image hz=30 calls=3711 us_avg_max=3149 us_max=4585
i=1 module=spike-clock hz=1 calls=123 us_avg_max=2619 us_max=3365
i=2 module=spike-scroll hz=60 calls=7423 us_avg_max=785 us_max=1715
i=3 module=text-cost hz=1 calls=123 us_avg_max=151 us_max=344
i=4 module=text-cost hz=1 calls=123 us_avg_max=431 us_max=799
i=5 module=text-cost hz=1 calls=123 us_avg_max=597 us_max=840
i=6 module=text-cost hz=1 calls=123 us_avg_max=627 us_max=1020
i=7 module=text-cost hz=1 calls=123 us_avg_max=492 us_max=695
i=8 module=text-cost hz=1 calls=123 us_avg_max=568 us_max=768
i=9 module=conf-motion hz=1 calls=123 us_avg_max=150 us_max=275
lines:
panelator status sha=0be207cf28e6fdf69385bfd569663f85fd5ed3db uptime_s=113 resets=0 free_heap=5845639 free_psram=5824576 frames=6402 late=20 fps=60.00 frame_us_max=17302 frame_us_avg=10221 widgets_us_max=9393 compose_us_max=6359 overruns=0 stopped=0 present_us_max=10740 flip_us_max=15583 net=up connects=3 rx=400 rx_bytes=410800 rx_malformed=0 tx=251 tx_bytes=16566 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=400 setup=none msg_refused=0 clock=unset unix_s=113 utc_offset_s=0 relay_send_us_max=5035 relay_read_us_max=6845
panelator calls i=0 module=spike-image hz=30 calls=3204 us_avg=3013 us_max=4182 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=108 us_avg=2486 us_max=2797 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=6406 us_avg=761 us_max=1318 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=text-cost hz=1 calls=108 us_avg=103 us_max=109 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=text-cost hz=1 calls=108 us_avg=361 us_max=390 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=text-cost hz=1 calls=108 us_avg=556 us_max=588 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=text-cost hz=1 calls=108 us_avg=513 us_max=554 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=text-cost hz=1 calls=108 us_avg=449 us_max=477 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=8 module=text-cost hz=1 calls=108 us_avg=516 us_max=518 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=9 module=conf-motion hz=1 calls=108 us_avg=116 us_max=120 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=0be207cf28e6fdf69385bfd569663f85fd5ed3db uptime_s=175 resets=0 free_heap=5847443 free_psram=5826380 frames=10112 late=20 fps=60.00 frame_us_max=15551 frame_us_avg=10123 widgets_us_max=8920 compose_us_max=6220 overruns=0 stopped=0 present_us_max=9233 flip_us_max=15617 net=up connects=3 rx=1636 rx_bytes=1680172 rx_malformed=0 tx=560 tx_bytes=36960 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=1636 setup=none msg_refused=0 clock=unset unix_s=175 utc_offset_s=0 relay_send_us_max=8969 relay_read_us_max=7306
panelator calls i=0 module=spike-image hz=30 calls=5058 us_avg=3118 us_max=4525 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=169 us_avg=2458 us_max=2496 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=10115 us_avg=761 us_max=1418 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=text-cost hz=1 calls=169 us_avg=103 us_max=107 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=text-cost hz=1 calls=169 us_avg=341 us_max=346 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=text-cost hz=1 calls=169 us_avg=532 us_max=534 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=text-cost hz=1 calls=169 us_avg=501 us_max=503 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=text-cost hz=1 calls=169 us_avg=442 us_max=445 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=8 module=text-cost hz=1 calls=169 us_avg=515 us_max=518 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=9 module=conf-motion hz=1 calls=169 us_avg=110 us_max=112 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=0be207cf28e6fdf69385bfd569663f85fd5ed3db uptime_s=237 resets=0 free_heap=5849003 free_psram=5827940 frames=13825 late=20 fps=59.89 frame_us_max=17027 frame_us_avg=10287 widgets_us_max=9350 compose_us_max=6144 overruns=0 stopped=0 present_us_max=11863 flip_us_max=15619 net=up connects=3 rx=2874 rx_bytes=2951598 rx_malformed=0 tx=869 tx_bytes=57354 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=2874 setup=none msg_refused=0 clock=unset unix_s=237 utc_offset_s=0 relay_send_us_max=4466 relay_read_us_max=8066
panelator calls i=0 module=spike-image hz=30 calls=6915 us_avg=3113 us_max=4585 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=231 us_avg=2460 us_max=2479 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=13829 us_avg=768 us_max=1524 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=3 module=text-cost hz=1 calls=231 us_avg=104 us_max=107 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=4 module=text-cost hz=1 calls=231 us_avg=340 us_max=344 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=5 module=text-cost hz=1 calls=231 us_avg=532 us_max=536 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=6 module=text-cost hz=1 calls=231 us_avg=536 us_max=589 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=7 module=text-cost hz=1 calls=231 us_avg=454 us_max=476 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=8 module=text-cost hz=1 calls=231 us_avg=568 us_max=768 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=9 module=conf-motion hz=1 calls=231 us_avg=129 us_max=178 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
```

## The two tables of AC-13 (from the two `spike-load` messages above)

A text call in each font (most over both runs):

| z | font and text | mean call (most `us_avg`) | longest call (`us_max`) | mean less z 3 | cell pixels | µs a cell pixel |
|---|---|---|---|---|---|---|
| 3 | Spleen 5x8, empty text | 151 µs | 344 µs | 0 µs | 0 |  |
| 4 | Spleen 5x8, `panelator 60 Hz` | 431 µs | 811 µs | 280 µs | 600 | 0.467 |
| 5 | Spleen 8x16, `panelator 60 Hz` | 639 µs | 1038 µs | 488 µs | 1920 | 0.254 |
| 6 | Unifont, `panelator 60 Hz` | 627 µs | 1020 µs | 476 µs | 1920 | 0.248 |
| 7 | Unscii-8, `panelator 60 Hz` | 542 µs | 957 µs | 391 µs | 960 | 0.407 |
| 8 | Unifont, `Grüße, 東京 12:34` | 621 µs | 953 µs | 470 µs | 2176 | 0.216 |

The Unifont line (z 6) costs 0.98 times the Spleen 8x16 line of the same width (z 5): 627 µs against 639 µs (still run 605/639, scroll run 627/597).

A scrolled full-panel layer:

| | layer still | layer scrolled | what the motion adds |
|---|---|---|---|
| mean frame (`frame_us_avg`) | 10,479 | 10,391 | -88 |
| longest composition (`compose_us_max`) | 6,240 | 6,220 | -20 |
| longest frame (`frame_us_max`) | 20,266 | 19,983 | -283 |
| least free heap | 5,845,655 | 5,845,639 | -16 |
| least free PSRAM | 5,824,592 | 5,824,576 | -16 |

Moving the layer adds nothing that separates from the difference between two runs of one scene: the frame cost is the full-panel blended layer, which the still scene pays too.

## Faster, not a higher budget (AC-14)

Read from the runs above: every `text-cost` placement's `us_max` is at most 1038 µs (limit 5500); the Unifont/Spleen 8x16 ratio is 0.98 (limit 1.5); `spike-load` passed in both measurement runs and in the head's `hil` run, whose relay tests passed (the run concluded `success`). So no optimisation is required by these numbers, and none was made. The gate "two passing measurement runs on the commit that also passes the default-scene `hil` check" is not formally met until the two reruns above conclude (`host-still` concluded `failure` in a rig test) and `hil-aot` passes. The budget is unchanged: `PANELATOR_WIDGET_BUDGET_US` and `board.json`'s `budget_us` are 5500 and `budget_slack_us` is 1000; `CONFIG_SPIRAM_RODATA=n`, `CONFIG_SPIRAM_FETCH_INSTRUCTIONS=y`.

## Memory: constants in flash (AC-4)

Least `free_heap` and `free_psram` of the `spike-load` window, default scene `spike`, interp:

| run | commit | constants | least `free_heap` | least `free_psram` |
|---|---|---|---|---|
| `hil` of `main`, https://github.com/adam26davidson/panelator/runs/158014282463 | 2a4d71fb | `CONFIG_SPIRAM_RODATA=y` (copied into PSRAM), `CONFIG_SPIRAM_FETCH_INSTRUCTIONS=y` | 6,459,991 | 6,435,892 |
| `hil` of this spec's head, https://github.com/adam26davidson/panelator/actions/runs/51309160969 | 991f15e5 | `CONFIG_SPIRAM_RODATA=n` (read in flash), `CONFIG_SPIRAM_FETCH_INSTRUCTIONS=y` | 6,857,007 | 6,833,880 |

The head has 397,016 bytes more heap and 397,988 more PSRAM free at the least. The font bytes are in the image's `.flash.rodata` and are read in place from flash; no PSRAM page is reserved for them at boot, and with `CONFIG_SPIRAM_RODATA=n` the rest of the read-only data is no longer copied into PSRAM. The delta also holds the runtime's other changes, so it is not asserted to equal the font size. `scripts/check_font_storage.py` checks the placement after the link.

`spike-image` reads its image from read-only data in flash: in the head's `hil` run its mean was at most 3075 µs and its longest call 4614 µs (the main run: 1623 and 2723 µs), under 5500 with no overrun.

## The image's size (AC-5)

Against the 5 MB (0x500000) `factory` partition:

- `hil` of 991f15e5 (`spike`, interp): `panelator.bin binary size 0x34cd20 bytes. Smallest app partition is 0x500000 bytes. 0x1b32e0 bytes (34%) free.` (3,460,384 bytes; 1,782,496 left)
- `hil-aot` of 0be207cf (`spike`, aot): `panelator.bin binary size 0x36fe30 bytes. Smallest app partition is 0x500000 bytes. 0x1901d0 bytes (31%) free.` (3,604,016 bytes; 1,638,864 left)

## The conformance run (AC-10)

- `hil` of 991f15e5: `panelator conformance scenes=11 frames=62 errors=0 ms=5733`, `golden-frames` pass
- `hil-interp-host-still`: `ms=5763`; `hil-interp-host-scroll`: `ms=5803`; `hil-aot` of 0be207cf: `ms=4651`, `golden-frames` pass (the run failed later, in `reset-button`)

The `conformance` timeout of `tools/hil/board.json` is 120 s.

## History: earlier heads

The sections below are the records of earlier heads (3500c978, c5ff9ed9, 1dbdc42), kept as history. None of them is a run of the code-complete firmware: the scene-epoch change in `firmware/main/wasm/pn_runtime.c` came after them. Where they say a run is "to be dispatched" or "not reported", the runs above are the later result.

### The `hil` run of the measurement commit (default scene `spike`, interp)

URL: https://github.com/adam26davidson/panelator/runs/158286376315, check `hil`, commit 3500c978fd63606a79bdcccc9c37641840e1f9e7, conclusion `success`.

30 of 30 tests passed.

```text
panelator runtime wamr=2.4.6 mode=interp mem=psram budget_us=5500 placements=3
panelator conformance scenes=11 frames=62 errors=0 ms=5673
```

The `spike-load` message (test status `pass`):

```text
spike-load: pass (spike-load mode=interp scene=spike budget_us=5500 window_s=121 pass=true fps min=59.92 max=60.19 rise late=0 overruns=0 rx=2435 tx=608 max frame_us_max=13215 frame_us_avg=7290 widgets_us_max=8929 compose_us_max=2513 present_us_max=10929 min free_heap=6866831 free_psram=6843112 i=0 module=spike-image hz=30 calls=3651 us_avg_max=3115 us_max=4512 i=1 module=spike-clock hz=1 calls=122 us_avg_max=3576 us_max=4094 i=2 module=spike-scroll hz=60 calls=7303 us_avg_max=801 us_max=1670
```

Three status lines with their calls lines:

```text
panelator status sha=3500c978fd63606a79bdcccc9c37641840e1f9e7 uptime_s=107 resets=0 free_heap=6866831 free_psram=6843112 frames=6012 late=20 fps=59.96 frame_us_max=11973 frame_us_avg=7251 widgets_us_max=8205 compose_us_max=2378 overruns=0 stopped=0 present_us_max=9106 flip_us_max=15585 net=up connects=3 rx=419 rx_bytes=430313 rx_malformed=0 tx=255 tx_bytes=16830 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=419 setup=none msg_refused=0 clock=unset unix_s=107 utc_offset_s=0 relay_send_us_max=3498 relay_read_us_max=6537
panelator calls i=0 module=spike-image hz=30 calls=3009 us_avg=3105 us_max=5036 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=101 us_avg=3179 us_max=3516 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=6017 us_avg=788 us_max=1438 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=3500c978fd63606a79bdcccc9c37641840e1f9e7 uptime_s=167 resets=0 free_heap=6868883 free_psram=6845128 frames=9664 late=20 fps=59.96 frame_us_max=11848 frame_us_avg=7012 widgets_us_max=8056 compose_us_max=2311 overruns=0 stopped=0 present_us_max=8257 flip_us_max=15556 net=up connects=3 rx=1635 rx_bytes=1679145 rx_malformed=0 tx=559 tx_bytes=36894 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=1635 setup=none msg_refused=0 clock=unset unix_s=167 utc_offset_s=0 relay_send_us_max=3603 relay_read_us_max=6419
panelator calls i=0 module=spike-image hz=30 calls=4834 us_avg=3028 us_max=4246 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=162 us_avg=2818 us_max=3562 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=9668 us_avg=743 us_max=1347 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=3500c978fd63606a79bdcccc9c37641840e1f9e7 uptime_s=228 resets=0 free_heap=6870411 free_psram=6846692 frames=13316 late=20 fps=59.96 frame_us_max=12194 frame_us_avg=6997 widgets_us_max=8325 compose_us_max=2317 overruns=0 stopped=0 present_us_max=8724 flip_us_max=15610 net=up connects=3 rx=2854 rx_bytes=2931058 rx_malformed=0 tx=863 tx_bytes=56958 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=2854 setup=none msg_refused=0 clock=unset unix_s=228 utc_offset_s=0 relay_send_us_max=3628 relay_read_us_max=8671
panelator calls i=0 module=spike-image hz=30 calls=6660 us_avg=3024 us_max=4417 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=223 us_avg=2814 us_max=3658 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=13320 us_avg=755 us_max=1323 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
```

### The run `hil-aot` (scene `spike`, AOT; spec 375 section 5)

URL: https://github.com/adam26davidson/panelator/runs/158293976643, check `hil-aot`, commit 3500c978fd63606a79bdcccc9c37641840e1f9e7, conclusion `success`.

30 of 30 tests passed.

```text
panelator runtime wamr=2.4.6 mode=aot mem=psram budget_us=5500 placements=3
panelator conformance scenes=11 frames=62 errors=0 ms=4651
```

The `spike-load` message (test status `pass`):

```text
spike-load: pass (spike-load mode=aot scene=spike budget_us=5500 window_s=122 pass=true fps min=59.85 max=60.17 rise late=0 overruns=0 rx=2433 tx=608 max frame_us_max=12630 frame_us_avg=6990 widgets_us_max=7364 compose_us_max=2445 present_us_max=10378 min free_heap=6778163 free_psram=6756596 i=0 module=spike-image hz=30 calls=3651 us_avg_max=2890 us_max=4212 i=1 module=spike-clock hz=1 calls=121 us_avg_max=3029 us_max=3674 i=2 module=spike-scroll hz=60 calls=7301 us_avg_max=665 us_max=1344
```

Three status lines with their calls lines:

```text
panelator status sha=3500c978fd63606a79bdcccc9c37641840e1f9e7 uptime_s=117 resets=0 free_heap=6779703 free_psram=6758136 frames=6699 late=20 fps=59.96 frame_us_max=11475 frame_us_avg=6928 widgets_us_max=6982 compose_us_max=2254 overruns=0 stopped=0 present_us_max=7830 flip_us_max=15600 net=up connects=3 rx=441 rx_bytes=452907 rx_malformed=0 tx=261 tx_bytes=17226 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=441 setup=none msg_refused=0 clock=unset unix_s=117 utc_offset_s=0 relay_send_us_max=6147 relay_read_us_max=8388
panelator calls i=0 module=spike-image hz=30 calls=3353 us_avg=2900 us_max=4088 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=113 us_avg=2503 us_max=2942 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=6703 us_avg=641 us_max=1213 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=3500c978fd63606a79bdcccc9c37641840e1f9e7 uptime_s=178 resets=0 free_heap=6781699 free_psram=6760132 frames=10350 late=20 fps=60.00 frame_us_max=12168 frame_us_avg=6840 widgets_us_max=6647 compose_us_max=2283 overruns=0 stopped=0 present_us_max=9960 flip_us_max=15620 net=up connects=3 rx=1658 rx_bytes=1702766 rx_malformed=0 tx=565 tx_bytes=37290 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=1658 setup=none msg_refused=0 clock=unset unix_s=178 utc_offset_s=0 relay_send_us_max=5666 relay_read_us_max=8927
panelator calls i=0 module=spike-image hz=30 calls=5178 us_avg=2868 us_max=4165 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=173 us_avg=2650 us_max=3065 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=10354 us_avg=649 us_max=1312 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator status sha=3500c978fd63606a79bdcccc9c37641840e1f9e7 uptime_s=239 resets=0 free_heap=6781735 free_psram=6760132 frames=14000 late=20 fps=59.97 frame_us_max=11214 frame_us_avg=6940 widgets_us_max=6843 compose_us_max=2316 overruns=0 stopped=0 present_us_max=8564 flip_us_max=15624 net=up connects=3 rx=2874 rx_bytes=2951598 rx_malformed=0 tx=869 tx_bytes=57354 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=2874 setup=none msg_refused=0 clock=unset unix_s=239 utc_offset_s=0 relay_send_us_max=5586 relay_read_us_max=8014
panelator calls i=0 module=spike-image hz=30 calls=7004 us_avg=2869 us_max=4009 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=1 module=spike-clock hz=1 calls=234 us_avg=2891 us_max=3042 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
panelator calls i=2 module=spike-scroll hz=60 calls=14004 us_avg=657 us_max=1233 overruns=0 copy_us=0 draw_us=0 text_us=0 image_us=0 compose_us=0
```

### The two tables of AC-13 (partial)

Neither measurement run had reported.

### Faster, not a higher budget (AC-14)

No change has been made under AC-14. The gates are decided only by the complete run set of one commit: a gate whose run has not reported or has not passed is not decided.
The budget is unchanged: `PANELATOR_WIDGET_BUDGET_US` and `board.json`'s `budget_us` are 5500 and
`budget_slack_us` is 1000. `CONFIG_SPIRAM_RODATA=n` and `CONFIG_SPIRAM_FETCH_INSTRUCTIONS=y` are as AC-4 has them.

### Memory: constants in flash (AC-4)

The least `free_heap` and `free_psram` of the `spike-load` window, in the default scene `spike`, interp:

| run | commit | constants | least `free_heap` | least `free_psram` |
|---|---|---|---|---|
| `hil` of `main`, https://github.com/adam26davidson/panelator/runs/158014282463 | 2a4d71fb | `CONFIG_SPIRAM_RODATA=y` (copied into PSRAM), `CONFIG_SPIRAM_FETCH_INSTRUCTIONS=y` | 6,459,991 | 6,435,892 |
| `hil` of this spec's measurement commit, https://github.com/adam26davidson/panelator/runs/158286376315 | 3500c978 | `CONFIG_SPIRAM_RODATA=n` (read in flash), `CONFIG_SPIRAM_FETCH_INSTRUCTIONS=y` | 6,866,831 | 6,843,112 |

The run of `main` is the latest flashing `hil` run of `main` before this commit's runs (a push run of
2026-12-22; it concluded `failure` in `portal-screen`, after `spike-load` had passed; the `hil` run of `main`
before it, of 5c6d10b9, concluded `success` with 6,459,779 and 6,435,680). The later scheduled run of `main`
does not flash and has no `spike-load` window.

The branch has 406,840 bytes more heap and 407,220 bytes more PSRAM free at
the least, although its image holds about 1.75 MB more of fonts. The font
bytes are in the image's `.flash.rodata` and are read in place from flash; no
PSRAM page is reserved for them at boot, and with `CONFIG_SPIRAM_RODATA=n` the
rest of the image's read-only data is no longer copied into PSRAM either. The
difference is not the size of anything in particular: it also holds the other
changes of the runtime (the 0.2 state of each layer, three more embedded
modules), so it is not asserted to equal a byte count. The build checks the
placement itself: `scripts/check_font_storage.py` runs after the link in the
same container and fails the build unless the built configuration has
constants in flash and `k_bitmap_3` and `k_bitmap_4` lie in `.flash.rodata`.

One cost of reading constants in flash shows in the default scene: the
`spike-image` call, which reads its image asset from the image's read-only
data, took a mean of at most 3115 µs and at longest 4512 µs in this run's `spike-load` window
(the longest in the three calls lines quoted above is 5036 µs),
against 1623 µs and 2723 µs in the run of `main` (2a4d71fb). Both
are under the 5500 µs budget and `spike-load` passed with no overrun; the
frame's mean rose from 5703 µs to 7290 µs. `sdk/widget-budget.md` records it.

### The image's size (AC-5)

From the build jobs of the runs on the measurement commit (the HIL test image, which also holds the frame
dump and the portal's diagnostic lines), against the 5 MB (0x500000 bytes) `factory` partition:

- `hil` (`spike`, interp): `panelator.bin binary size 0x34aab0 bytes. Smallest app partition is 0x500000 bytes. 0x1b5550 bytes (34%) free.` (3,451,568 bytes; 1,791,312 bytes, 34%, left); the storage check printed `check_font_storage: sdkconfig: constants in flash; build/panelator.elf: k_bitmap_3 and k_bitmap_4 in .flash.rodata`
- `hil-interp-host-still` (`host-still`, interp): `panelator.bin binary size 0x34ad00 bytes. Smallest app partition is 0x500000 bytes. 0x1b5300 bytes (34%) free.` (3,452,160 bytes; 1,790,720 bytes, 34%, left); the storage check printed `check_font_storage: sdkconfig: constants in flash; build/panelator.elf: k_bitmap_3 and k_bitmap_4 in .flash.rodata`
- `hil-interp-host-scroll` (`host-scroll`, interp): `panelator.bin binary size 0x34ad10 bytes. Smallest app partition is 0x500000 bytes. 0x1b52f0 bytes (34%) free.` (3,452,176 bytes; 1,790,704 bytes, 34%, left); the storage check printed `check_font_storage: sdkconfig: constants in flash; build/panelator.elf: k_bitmap_3 and k_bitmap_4 in .flash.rodata`
- `hil-aot` (`spike`, aot): `panelator.bin binary size 0x36dbb0 bytes. Smallest app partition is 0x500000 bytes. 0x192450 bytes (31%) free.` (3,595,184 bytes; 1,647,696 bytes, 31%, left); the storage check printed `check_font_storage: build/sdkconfig.aot: constants in flash; build/panelator.elf: k_bitmap_3 and k_bitmap_4 in .flash.rodata`

### The conformance run (AC-10)

- `hil`: `panelator conformance scenes=11 frames=62 errors=0 ms=5673`, `golden-frames` pass
- `hil-aot`: `panelator conformance scenes=11 frames=62 errors=0 ms=4651`, `golden-frames` pass

The `conformance` timeout of `tools/hil/board.json` is 120 s. An earlier head, b9040aed, composed every tick
of the conformance run and printed `ms=9193`; composing only the captured ticks gives the times above.

### History: the run set of the earlier head c5ff9ed9

Before the branch was rebased onto `main`, the same four runs were made on c5ff9ed9aa94459ea44dada9df888249a518135b. They are not the
numbers of record. `spike-load` passed in all four; three of the checks concluded `failure` in `reset-button`
(the board printed no `reset source=button` line after the long hold, the intermittent failure of issue #1466,
which this work does not cause: `reset-relay` and the first hold passed in the same runs, and the `hil` checks
of e965d710 and 63dc058b, with the same firmware, passed). AC-13 does not count a run that fails for such a
reason; the runs were dispatched again on the measurement commit above.

| check | URL | conclusion | `spike-load` message |
|---|---|---|---|
| `hil` | https://github.com/adam26davidson/panelator/runs/158246866664 | `failure` | `spike-load mode=interp scene=spike budget_us=5500 window_s=122 pass=true fps min=59.91 max=60.16 rise late=0 overruns=0 rx=2435 tx=609 max frame_us_max=13767 frame_us_avg=7065 widgets_us_max=8994 compose_us_max=2496 present_us_max=9399 min free_heap=6867059 free_psram=6843340 i=0 module=spike-image hz=30 calls=3652 us_avg_max=3024 us_max=4520 i=1 module=spike-clock hz=1 calls=121 us_avg_max=2746 us_max=3899 i=2 module=spike-scroll hz=60 calls=7304 us_avg_max=786 us_max=1585` |
| `hil-interp-host-still` | https://github.com/adam26davidson/panelator/runs/158252510478 | `failure` | `spike-load mode=interp scene=host-still budget_us=5500 window_s=124 pass=true fps min=59.81 max=60.15 rise late=0 overruns=0 rx=2475 tx=619 max frame_us_max=22103 frame_us_avg=10453 widgets_us_max=13442 compose_us_max=6325 present_us_max=12490 min free_heap=5855519 free_psram=5833824 i=0 module=spike-image hz=30 calls=3712 us_avg_max=3185 us_max=4616 i=1 module=spike-clock hz=1 calls=123 us_avg_max=2783 us_max=3923 i=2 module=spike-scroll hz=60 calls=7425 us_avg_max=769 us_max=1597 i=3 module=text-cost hz=1 calls=123 us_avg_max=154 us_max=323 i=4 module=text-cost hz=1 calls=123 us_avg_max=402 us_max=536 i=5 module=text-cost hz=1 calls=123 us_avg_max=631 us_max=968 i=6 module=text-cost hz=1 calls=123 us_avg_max=592 us_max=1030 i=7 module=text-cost hz=1 calls=123 us_avg_max=490 us_max=660 i=8 module=text-cost hz=1 calls=124 us_avg_max=592 us_max=910 i=9 module=conf-motion hz=1 calls=124 us_avg_max=148 us_max=292` |
| `hil-interp-host-scroll` | https://github.com/adam26davidson/panelator/runs/158233309001 | `failure` | `spike-load mode=interp scene=host-scroll budget_us=5500 window_s=124 pass=true fps min=59.84 max=60.08 rise late=0 overruns=0 rx=2464 tx=619 max frame_us_max=20048 frame_us_avg=10349 widgets_us_max=11497 compose_us_max=6377 present_us_max=11636 min free_heap=5855327 free_psram=5833604 i=0 module=spike-image hz=30 calls=3715 us_avg_max=3075 us_max=4588 i=1 module=spike-clock hz=1 calls=124 us_avg_max=2586 us_max=3235 i=2 module=spike-scroll hz=60 calls=7428 us_avg_max=776 us_max=1610 i=3 module=text-cost hz=1 calls=124 us_avg_max=151 us_max=317 i=4 module=text-cost hz=1 calls=124 us_avg_max=429 us_max=673 i=5 module=text-cost hz=1 calls=124 us_avg_max=630 us_max=880 i=6 module=text-cost hz=1 calls=124 us_avg_max=576 us_max=983 i=7 module=text-cost hz=1 calls=124 us_avg_max=463 us_max=595 i=8 module=text-cost hz=1 calls=124 us_avg_max=543 us_max=667 i=9 module=conf-motion hz=1 calls=124 us_avg_max=125 us_max=194` |
| `hil-aot` | https://github.com/adam26davidson/panelator/runs/158239098169 | `success` | `spike-load mode=aot scene=spike budget_us=5500 window_s=121 pass=true fps min=59.82 max=60.16 rise late=0 overruns=0 rx=2433 tx=609 max frame_us_max=14126 frame_us_avg=6887 widgets_us_max=8233 compose_us_max=2400 present_us_max=11680 min free_heap=6778579 free_psram=6757012 i=0 module=spike-image hz=30 calls=3651 us_avg_max=2892 us_max=4212 i=1 module=spike-clock hz=1 calls=122 us_avg_max=2741 us_max=3617 i=2 module=spike-scroll hz=60 calls=7302 us_avg_max=668 us_max=1377` |

### Earlier head: A text call in each font (both runs)

From the `spike-load` messages: for each placement the most `us_avg` and the most `us_max` over both runs,
the mean less that of z 3 (what the glyphs cost), and that divided by the string's glyph cell pixels.

| z | font and text | mean call (most `us_avg`) | longest call (`us_max`) | mean less z 3 | cell pixels | µs a cell pixel |
|---|---|---|---|---|---|---|
| 3 | Spleen 5x8, empty text | 154 µs | 323 µs | 0 µs | 0 |  |
| 4 | Spleen 5x8, `panelator 60 Hz` | 429 µs | 673 µs | 275 µs | 600 | 0.458 |
| 5 | Spleen 8x16, `panelator 60 Hz` | 631 µs | 968 µs | 477 µs | 1,920 | 0.248 |
| 6 | Unifont, `panelator 60 Hz` | 592 µs | 1030 µs | 438 µs | 1,920 | 0.228 |
| 7 | Unscii-8, `panelator 60 Hz` | 490 µs | 660 µs | 336 µs | 960 | 0.350 |
| 8 | Unifont, `Grüße, 東京 12:34` | 592 µs | 910 µs | 438 µs | 2,176 | 0.201 |

The gates of AC-14 on these numbers: the longest `text-cost` call was 1030 µs (at most 5500: met); z 6 (Unifont) over z 5 (Spleen 8x16) is 592/631 = 0.94 on the table's values, 592/631 = 0.94 in one run, 576/630 = 0.91 in one run (at most 1.5: met).

### Earlier head: A scrolled full-panel layer

The most of `frame_us_avg`, `compose_us_max` and `frame_us_max` and the least of `free_heap` and `free_psram`
of each run's `spike-load` window, and `host-scroll` less `host-still`, which is what moving the layer
costs a frame:

| value | `host-still` | `host-scroll` | `host-scroll` less `host-still` |
|---|---|---|---|
| most `frame_us_avg` | 10,453 µs | 10,349 µs | -104 µs |
| most `compose_us_max` | 6,325 µs | 6,377 µs | +52 µs |
| most `frame_us_max` | 22,103 µs | 20,048 µs | -2,055 µs |
| least `free_heap` | 5,855,519 bytes | 5,855,327 bytes | -192 bytes |
| least `free_psram` | 5,833,824 bytes | 5,833,604 bytes | -220 bytes |

The two scenes differ only in the speed of the last layer (a full panel at opacity 128 over a 512 by 64
content). A negative difference means the scrolled run measured less. For scale, two `hil` runs of the
default scene on the same firmware (e965d710 and c5ff9ed9) differed by 62 µs in `frame_us_avg`, 72 µs in
`compose_us_max` and 856 µs in `frame_us_max`.

### Runs on commit 1dbdc42 (firmware and tools/hil identical to the head after the scheduler's rebase onto newer main)

Partial: written when the stage's time ran out. The rig runs one board, so the
dispatched runs queue; each took about 12 to 17 minutes.

- `hil-interp-host-still`, run 51254934160
  (https://github.com/adam26davidson/panelator/actions/runs/51254934160),
  conclusion `failure`. `spike-load` passed; the failing test was
  `reset-button` ("no reset source=button ... line after the long hold within
  60 s"), the rig failure earlier attempts also met in a host-scroll run, not a
  rule of this spec. Per AC-13 the run does not count and must be dispatched
  again. `golden-frames`: `panelator conformance scenes=11 frames=62 errors=0 ms=5753`.
  `spike-load` message: `fps min=59.85 max=60.13`, `overruns=0`,
  `frame_us_avg=10749 compose_us_max=6261 frame_us_max=17860`,
  `free_heap=5845671 free_psram=5824596`; text-cost `us_max` per placement
  (z 3 to 8): 166, 430, 622, 584, 514, 694; z 5 (Spleen 8x16) `us_avg_max` 568,
  z 6 (Unifont) 545. These meet AC-14's gates for this run (every `us_max`
  under 5500; Unifont under 1.5 times Spleen 8x16).
- The `hil` check of the pull request on 1dbdc42, run 51252750685: `success`.
- `hil-interp-host-scroll` (51254937861) and `hil-aot` (51254942102) were
  still queued or running when the stage ended; their results are not recorded.
- Runs read the console; no panel was attached.

### Scene epoch change after the runs above (fix stage)

A review found that a scene installed at a nonzero render frame ran its
`pn_init` at tick 0 but was then stepped with the loop's frame number, so a
fade or scroll begun in `pn_init` was already far along at its first frame.
`firmware/main/wasm/pn_runtime.c` now counts a scene's ticks from the frame at
which it was installed (host test `test_a_scene_replaced_late_counts_ticks_from_its_start`),
and the boot scene counts from frame 0 as before. This changes firmware code
after every run recorded above, so none of them is a run of the code-complete
commit. The same-commit set of AC-13 (both measurement runs, `hil-aot`, the
`hil` run of the head) is **still to be dispatched** on the head of this
change and the tables of record filled from it; nothing above is claimed as
that set. Host checks of this change: `firmware/scripts/check-host.sh` ok
(27 CTest tests), `firmware/scripts/build.sh` interp build ok with
`check_font_storage: sdkconfig: constants in flash; build/panelator.elf:
k_bitmap_3 and k_bitmap_4 in .flash.rodata`.
