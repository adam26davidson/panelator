# 312. Firmware: the panel line reports the clock and refresh rate the panel really runs at

Status: written 2026-12-19 for issue #660, a bug found in the review of PR
#565 (issue #429); a spec derived from its parent design needs no maintainer
approval (delivery-system design section 11). It marks, as amended, units of
one earlier spec, [spec 123](../123-firmware-panel-driver/spec.md), which is
built: AC-2 (two defaults and the clock's choices), AC-4 (what `panel_start`
reports), AC-6 (what `clk_hz` and `refresh_hz` mean) and section 4 (the
defaults it derives from the predecessor's values).
Class: bug. Domain: firmware.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Geometry is configuration", "Firmware is tested on the board");
[product spec](../../docs/product-spec.md) sections 2 and 3 (the panel driver
settings carry over; the DMA library refreshes the panel independently of
content); [spec 123](../123-firmware-panel-driver/spec.md) (the panel
configuration, the glue, the panel line);
[spec 183](../183-flip-wait-outside-the-frame/spec.md) (a flip costs up to
two sweeps, so the real sweep decides whether 60 Hz holds);
[ADR 0009](../../docs/decisions/0009-spec-pr-marks-superseded-text.md) (the
marks).

## 1. Goal

The boot line of the default build says `clk_hz=8000000 refresh_hz=102`. The
panel runs at 10 MHz and about 128 Hz. Both printed numbers come from the
requested clock, and the pinned library does not run the requested clock.

What the library does was read on 2026-12-19 in its source at the pinned
commit `4f0cb20b727cc5780857be44a80a8e2b379a0e45`:

- **The clock.** `src/platforms/esp32s3/gdma_lcd_parallel16.cpp` divides a
  160 MHz source by a whole number: 16 for a request of 10 MHz or less, 10
  for one above that and below 20 MHz, 7 from 20 MHz up. So the Kconfig choices run so:

  | Requested | Divider | Really runs at |
  |---|---|---|
  | 8 MHz | 16 | 10 MHz |
  | 10 MHz | 16 | 10 MHz |
  | 16 MHz | 10 | 16 MHz |
  | 20 MHz | 7 | 22,857,142 Hz |

- **The refresh rate.** `calculateRefreshRateAndTransitionBit()` in
  `src/ESP32-HUB75-MatrixPanel-I2S-DMA.cpp` computes it from the *requested*
  clock, and uses the result for more than the report: it raises the
  transition bit (fewer repeated sweeps, a shorter frame) until the computed
  rate reaches the configured minimum.

The second point corrects the issue, which says the 8 MHz and 10 MHz choices
build the same image. The clock is the same; the schedule is not. At 128×64,
chain 1, depth 8 and the minimum of 60 Hz:

| Requested clock, minimum | Transition bit | Library's figure | Real sweep | Real refresh |
|---|---|---|---|---|
| 8 MHz, 60 Hz (today) | 4 | 102 Hz | 7,783 µs | 128 Hz |
| 10 MHz, 60 Hz | 3 | 71 Hz | 13,927 µs | 71 Hz |
| 10 MHz, 75 Hz (AC-4) | 4 | 128 Hz | 7,783 µs | 128 Hz |

Dropping the 8 MHz choice alone would therefore slow the panel to 71 Hz, and
the two sweeps a flip can cost (spec 183) would take 27.9 ms, more than a
60 Hz content period of 16.7 ms.

After this spec:

- `clk_hz` and `refresh_hz` in the panel line are the clock the peripheral is
  set to and the refresh rate that follows from it;
- `pc_panel_sweep_us`, which no firmware code calls today, is how the refresh
  rate is computed;
- no Kconfig choice names a clock the board does not run without saying so;
- the default build drives the panel exactly as it does today.

## 2. Out of scope

- Changing how the panel is driven by default: the clock, the bit schedule,
  the latch blanking, the colour depth and the brightness stay as they are.
- Running the panel at a true 8 MHz (section 4).
- Changing or patching the library, or its pin.
- The panel line's fields, their names and their order; the HIL suite and its
  expectations (section 4 says why they hold as they are).
- Measuring the refresh rate on the panel with an instrument. The figure is
  computed from the clock the peripheral is set to and the schedule the
  library built.

## 3. Acceptance criteria

- AC-1. **The clock is read from the peripheral.** Given the library's
  `begin()` succeeded, when `panel_start` fills `info`, then its new field
  `clock_hz` is the pixel clock the LCD peripheral is set to, derived from
  the peripheral's divider register (`LCD_CAM.lcd_clock.lcd_clkm_div_num`)
  and not from `config->clock_hz`. The arithmetic is a portable function
  `pc_panel_pclk_hz(divider)`: 160,000,000 divided by the divider, rounded
  down, and 0 for a divider of 0. The glue passes the register's divider only
  when the other fields of `lcd_clock` are as that arithmetic assumes (source
  `lcd_clk_sel` 3, the 160 MHz PLL; `lcd_clk_equ_sysclk` 1; fraction
  `lcd_clkm_div_b` 0), and passes 0 otherwise. Host tests hold the function
  at dividers 16 (10,000,000), 10 (16,000,000), 7 (22,857,142) and 0 (0).
- AC-2. **The refresh rate is the real sweep's.** When `panel_start` fills
  `info`, then `refresh_hz` is the result of a portable function
  `pc_panel_refresh_hz(const pc_sweep_t*)`: 1,000,000 divided by
  `pc_panel_sweep_us` of the same sweep, rounded down, and 0 when the sweep
  is 0. The sweep it is given holds the framebuffer's width as the clocks per
  row, the configuration's scan, the colour depth the driver reports, the
  transition bit the driver reports (`get_lsbMsbTransitionBit()`) and the
  clock of AC-1. The glue no longer reads `calculated_refresh_rate`. Host
  tests hold the function for 128 clocks, 32 rows and depth 8: transition bit
  4 at 10 MHz gives 128, bit 3 at 10 MHz gives 71, bit 4 at 22,857,142 Hz
  gives 293, and a clock of 0 gives 0. `pc_panel_sweep_us` keeps its
  behaviour and its existing tests. A static test fails when
  `panel_hub75.cpp` names `calculated_refresh_rate` or does not call
  `pc_panel_refresh_hz`.
- AC-3. **The panel line prints both.** Given the panel started, then the
  panel line of spec 123 AC-6 has the same fields in the same order, with
  `clk_hz` the clock of AC-1 and `refresh_hz` the rate of AC-2. `clk_hz`
  reaches the formatter as a field of `pc_panel_line_t`, filled from `info`,
  and no longer from the configuration. A host test formats a line whose
  configuration requests 20,000,000 and whose reported clock is 22,857,142,
  and expects `clk_hz=22857142`. On the default build the line reads
  `clk_hz=10000000` and `refresh_hz=128`.
- AC-4. **The choice without effect is gone, and the panel is driven as
  before.** In the Kconfig menu of the `panel` component:
  - the choice "Pixel clock" no longer offers 8 MHz; it offers 10 MHz (the
    default), 16 MHz and 20 MHz, and the prompt of the last says that the
    S3 runs it at about 22.9 MHz;
  - `PANELATOR_PANEL_CLOCK_HZ` defaults to 10000000;
  - `PANELATOR_PANEL_MIN_REFRESH_HZ` defaults to 75, with a help text that
    says the library lowers the repeated sweeps until this rate is reached,
    and that at the default geometry, colour depth and clock a value from 38
    to 71 gives a 71 Hz refresh, whose flips do not fit a 60 Hz content
    period, a value of 37 or less gives 37 Hz or less, and a value from 72 to
    128 gives 128 Hz.

  75 is today's 60 scaled by 10/8, the ratio of the real clock to the
  requested one, so the library chooses the same transition bit for every
  geometry and depth as it does today with the two old defaults. This is
  exact: the library stops at the first bit whose figure, rounded down, is at
  least the minimum (`>=`), its time for one clock is a whole number of
  nanoseconds at both clocks (125 and 100), and it adds no clocks for the
  latch (`CLKS_DURING_LATCH` is 0), so 60 at 8 MHz and 75 at 10 MHz hold for
  the same bits. A static
  test fails when the menu holds `PANELATOR_PANEL_CLOCK_8M` or `8000000`, or
  when either default differs from the value above. A host test computes,
  with `pc_panel_refresh_hz` at 10 MHz, that at 128×64 (chain 1, depth 8) 75
  lies above the rate of transition bit 3 and not above that of bit 4.
- AC-5. Amended by [326-firmware-build-fresh-sdkconfig](../326-firmware-build-fresh-sdkconfig/spec.md) AC-4: the README explains automatic regeneration from current defaults instead of asking developers to edit or delete generated sdkconfig. **Documents.** Given the change, then:
  - `firmware/README.md`'s configuration table has the two new defaults; it
    says that the clock is a request, and gives what the S3 runs for each
    choice (the table of section 1 without its first row); it says what
    `clk_hz` and `refresh_hz` in the panel line mean; and it tells a
    developer with an existing `firmware/sdkconfig` to take both new defaults
    together, because an old minimum of 60 kept beside the new clock gives
    the 71 Hz schedule;
  - the implementation's dev-log records the defect, the correction to the
    issue in section 1, and the panel line of the `hil` check on the
    implementation's pull request;
  - the dev-logs of 2026-12-04 (the panel line it quotes) and of 2026-12-09
    (the sentence that gives a refresh of about 102 Hz) each gain a note
    directly after that passage, saying that 8 MHz was the requested clock and
    102 Hz was computed from it, and that the panel ran at 10 MHz and about
    128 Hz. Their existing text stays.

## 4. Design notes (agent's calls)

- **Read the register, not a copy of the library's table.** A table from
  requested to real clock in this repository would be right today and wrong
  after a library update or with the library's `S3_LCD_DIV_NUM` build flag,
  and nothing would show it. The register is what the peripheral runs on.
  Where the glue's assumptions stop holding, it reports 0, and the HIL test
  `panel-boot` then fails on `refresh_hz`, so the case is seen.
- **Drop 8 MHz instead of relabelling it.** An entry "8 MHz (runs at 10 MHz)"
  would be honest about the clock, yet would still differ from the 10 MHz
  entry through the schedule, which no label explains well. With the request
  equal to the real clock, the minimum refresh rate also means what it says
  at 10 and 16 MHz. At 20 MHz the real rate is above the library's figure, so
  the minimum is still met.
- **The predecessor's settings still carry over.** Spec 123 took 8 MHz as a
  setting found by trial on the panel. In this firmware, with the pinned library, that
  request has always meant a 10 MHz clock and the schedule of AC-4, and both stay.
- **Not a true 8 MHz.** The library's build flag `S3_LCD_DIV_NUM=20` would
  give one. The sweep would become 9,728 µs and two of them 19.5 ms, so the
  content loop could not hold 60 Hz with the present path of spec 183.
- **The HIL suite needs no change.** `panel-boot` compares `refresh_hz` with a
  minimum of 60 and does not judge `clk_hz`; 128 passes as 102 did, and 71
  passes it too, since it is above 60. `frame-rate` judges the strict speed
  limits only when no placement line is on the console; with the default
  widget content it does not judge them, and a fall to the 71 Hz schedule is
  not caught by it. The panel lines in the harness's fixtures are
  sample input, and no assertion depends on their clock.

## 5. Interfaces and files

The implementation's file scope:

- `firmware/components/panelator_core/include/pc_panel.h` and
  `firmware/components/panelator_core/pc_panel.c`: `pc_panel_pclk_hz`
  (AC-1), `pc_panel_refresh_hz` (AC-2), the `clock_hz` field of
  `pc_panel_line_t` and its use in `pc_format_panel` (AC-3), and the comments
  that say where each value comes from.
- `firmware/components/panel/include/panel.h`: `panel_info_t` gains
  `clock_hz`; the comment on `refresh_hz` says what it is (AC-1, AC-2).
- `firmware/components/panel/panel_hub75.cpp`: reads the register and the
  transition bit and fills `info` (AC-1, AC-2).
- `firmware/components/panel/CMakeLists.txt`: only if the register's header
  needs a component requirement.
- `firmware/components/panel/Kconfig` (AC-4).
- `firmware/main/main.c`: passes `info.clock_hz` into the panel line (AC-3).
- `firmware/test/host/test_panelator_panel.c`: the new cases of AC-1 to AC-4;
  the configuration it calls v0's takes the new defaults, and
  `test_panel_line`, which expects `clk_hz` from the configuration, changes
  with AC-3.
- `tools/hil/test/firmware-panel.test.ts`: the static tests of AC-2 and AC-4.
  This is the only sensitive path the implementation changes.
- `firmware/README.md`, `dev-logs/2026-12-04-firmware-panel-driver.md`,
  `dev-logs/2026-12-09-runtime-spike-measurement.md` and a new dev-log under
  `dev-logs/` (AC-5).

## 6. Verification

- AC-1 to AC-4, arithmetic and text: the host tests in
  `firmware/test/host/test_panelator_panel.c`, run by the firmware host check
  in CI.
- AC-2 and AC-4, sources: the static tests in
  `tools/hil/test/firmware-panel.test.ts`, run by `pnpm test` and so by CI's
  required `test` check.
- AC-1 and AC-2, the glue: the review reads in `panel_hub75.cpp` that the
  divider comes from the register after `begin()`, that the three conditions
  of AC-1 guard it, and that the sweep is filled as AC-2 says. The firmware
  build compiles it with `-Werror`.
- On the board: the `hil` check runs `panel-boot`, which fails if the
  reported rate is 0 or below 60 (so it does not catch 71 Hz), and
  `frame-rate`, which judges the strict speed limits only when no placement
  line is on the console; with the default widget content it fails only for
  missing fields, frames that did not rise or fps above the content rate, so
  it does not catch a fall to the 71 Hz schedule. The implement stage
  copies the panel line of that run into its dev-log; the expected values are
  those of AC-3. This is evidence from the console. No one looks at the
  panel, and nothing here claims that they did.
- AC-5: the review reads the documents against the criterion.

## 7. Open decisions

None.
