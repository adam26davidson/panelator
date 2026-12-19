# The panel line reports the real clock and refresh rate (spec 312, issue #660)

## The defect

The default build asked the HUB75 library for an 8 MHz pixel clock, and the
panel line printed `clk_hz=8000000 refresh_hz=102`. The library's ESP32-S3
backend (pinned commit `4f0cb20`, `gdma_lcd_parallel16.cpp`) divides 160 MHz
by a whole number and runs any request of 10 MHz or less at 10 MHz. The
refresh figure was computed from the requested clock too. The panel ran at
10 MHz with a 7,783 µs sweep, about 128 Hz.

## A correction to the issue

The issue says that the 8 MHz and 10 MHz choices build the same image. They
share the divider, but not the schedule: the library raises the transition bit
until the rate it computes from the *requested* clock reaches the minimum. With
the minimum of 60 Hz, an 8 MHz request stopped at bit 4 (7,783 µs, 128 Hz) and
a 10 MHz request at bit 3 (13,927 µs, 71 Hz), whose two sweeps per flip do not
fit a 60 Hz content period. So the 8 MHz choice could not be dropped alone: the
minimum went from 60 to 75 with it (60 × 10/8), which keeps bit 4.

## The change

`clk_hz` is read from the LCD peripheral's divider register, `refresh_hz` is
`pc_panel_refresh_hz` of the schedule the library built, and the defaults are
10 MHz and 75 Hz. How the panel is driven by default is unchanged.

## The board's panel line

From the `hil` check of pull request #1341 on the source head
`76be18e990a6b5f56b522213189a4e7e97dc2abf`, workflow run 50501833483
(https://github.com/adam26davidson/panelator/runs/155828230732), conclusion
`success`:

```text
panelator panel board=devkit_carrier_a1 w=128 h=64 chain=1 scan=32 driver=fm6126a clk_hz=10000000 depth=8 refresh_hz=128 brightness=15 content_hz=60 render_core=1 net_core=0
```

`panel-boot` and `frame-rate` passed. The two status lines `frame-rate` quotes
have `fps=60.08`, `late=19` in both, and `flip_us_max` 15604 and 15553, two
sweeps of 7,783 µs. The default content is widgets, where `frame-rate` does not
enforce speed limits, so its pass alone would not show that the schedule is
unchanged; the figures above do agree with it.

This is evidence from the console. The rig is USB only and no one looked at a
panel.

## Local checks

`firmware/scripts/check-host.sh` ended `check-host: ok` (ctest: 18 of 18), and
`firmware/scripts/build.sh` built the image with `sdkconfig` holding
`CONFIG_PANELATOR_PANEL_CLOCK_HZ=10000000` and
`CONFIG_PANELATOR_PANEL_MIN_REFRESH_HZ=75`.
