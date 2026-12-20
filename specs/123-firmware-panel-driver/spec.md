# 123. Firmware: board definition, HUB75 panel driver and a full RGB framebuffer showing a test pattern

Status: written 2026-12-04 for issue #429, the planned child
`firmware-panel-driver` of the v0 build design; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). Section 4 records the maintainer's answer to question #7096795056
(where the predecessor's pin mapping, driver settings and brightness notes
are read from). It marks one criterion of an earlier spec,
[spec 106](../106-firmware-project-and-hil/spec.md) AC-6, as amended (AC-4:
the files the format check covers). The status-line fields it adds need no
mark: they are the addition spec 106 section 7 allows.
Class: product. Domain: firmware (no sensitive path: no workflow file
changes).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Geometry is configuration", "Firmware is tested on the
board", "Credentials, the board and outside parties") and its planned child
`firmware-panel-driver`; [product spec](../../docs/product-spec.md) sections
2 (the hardware target; geometry, chain length and driver chip are
configuration; one board definition), 3 (the panel driver settings and the
boot-at-USB-safe-brightness lesson carry over; full RGB framebuffer; content
at 60 Hz; the DMA library refreshes the panel independently of content; two
cores) and 12 (milestone 1); [design-tree](../../docs/design-tree.md) R1.Q7
(v0 is scoped to the current hardware) and R2.Q8 (runtime spike first);
[spec 106](../106-firmware-project-and-hil/spec.md) (the project, the two
console lines, the HIL suite); [spec 119](../119-hardware-carrier-pcb/spec.md)
(`hardware/README.md` holds the pin mapping the board definition takes);
[spec 107](../107-widget-abi-and-rust-sdk/spec.md) (layers are 8 bits a
channel);
[ADR 0016](../../docs/decisions/0016-product-breakdown-is-one-ordered-design.md).

## 1. Goal

The firmware of spec 106 boots, prints a banner and reports its health. It
drives nothing. After this spec it drives the panel:

- one board definition holds every pin of the devkit in the carrier, and no
  other firmware file names a GPIO;
- the panel's geometry, chain length, scan, driver chip and driver settings
  are configuration read in one place, with the predecessor's working values
  as defaults;
- the HUB75 DMA library starts the panel at the USB-safe boot brightness and
  refreshes it from its own DMA buffers, whatever the content does;
- content is drawn into a full RGB framebuffer by a render task pinned to
  one core, at 60 Hz without drift, and what it draws is a test pattern;
- the board says what it started and how fast it runs on its console, and
  two new HIL tests read that on the test board: the panel started as
  configured, and the content loop holds 60 Hz.

`firmware-wasm-runtime` replaces the test pattern with the compositor, and
`firmware-relay-client` puts networking on the other core; both build on the
framebuffer, the task table and the status fields defined here.

## 2. Out of scope

- **WASM, layers, the compositor, fonts and text**: `firmware-wasm-runtime`.
  This spec draws one test pattern with native code and brings no drawing
  library (the HUB75 library is built without Adafruit GFX).
- **WiFi, the relay, any networking task**: `firmware-relay-client`. This
  spec fixes which core networking gets (AC-8) and starts nothing on it
  beyond what spec 106 already runs.
- **Changing brightness at run time**, sleep, on/off, the day/night schedule
  (product spec 7.5): `rest-of-v0`. Here the panel stays at its boot
  brightness.
- **Panel configuration stored on the board or sent in a hello**:
  `firmware-screen-config`. Configuration here is the build's (section 5).
- **Reading a frame back from the board, golden frames on the board, a
  camera**: `firmware-wasm-runtime` adds frame comparison. The HIL tests
  here read the console only; nobody in the pipeline sees the panel (section
  7).
- **The partition table, OTA, signing, LittleFS, NVS beyond spec 106's.**
- **The carrier's design** (`hardware/`) and its open review gates. Nothing
  under `hardware/` changes.
- **Workflow files.** `hil.yml` and `ci.yml` already cover `firmware/**` and
  `tools/hil/**` (spec 106 AC-7, AC-8); neither changes, and
  `required_checks` stays `[test]`.
- Panels the pinned library's standard driver does not drive (a scan other
  than half the panel's height, AC-2). They are not blocked: the scan is
  configuration and such a value is refused by name, not silently misdriven.

## 3. Acceptance criteria

Definitions. *Portable* code includes no ESP-IDF header and is compiled,
linted and tested by the host project of spec 106 AC-5 and AC-6. *The
library* is ESP32-HUB75-MatrixPanel-DMA (AC-4). *The panel configuration* is
the value of AC-2. *The framebuffer's size* is (panel width × chain length)
by panel height. Static tests are vitest tests under `tools/hil/test/`, where
spec 106's static firmware tests are, and run in `pnpm test`.

**The board definition** (product spec 2)

- AC-1. **One board definition holds every pin.** The component
  `firmware/components/board/` holds `include/board.h` and one header per
  board under `boards/`; the first, `boards/devkit_carrier_a1.h`, is the
  ESP32-S3-N16R8 devkit in the carrier of revision A1, which is also the
  devkit wired pin for pin as the predecessor was. It defines `BOARD_NAME`
  (`devkit_carrier_a1`), the console UART, and the fourteen HUB75 signals as
  `BOARD_HUB75_<SIGNAL>_GPIO <n>` for R1, G1, B1, R2, G2, B2, A, B, C, D, E,
  CLK, LAT and OE, with the GPIO numbers of the pin mapping table of
  `hardware/README.md`. Beside the pins it records the two cautions of that
  README: GPIO48 (signal B) also drives the devkit's RGB LED, so the firmware
  uses no onboard LED; GPIO45 (signal A) is a strapping pin, so the firmware
  configures no pull on it and drives it only after boot. Which board is
  built is the Kconfig choice `PANELATOR_BOARD`, with this one entry.
  A static test parses the README's table and the board header and fails
  when any of the fourteen numbers differs or is missing. A second static
  test fails when any `.c`, `.h`, `.cpp` or `.hpp` file under `firmware/main/`
  or `firmware/components/`, outside `components/board/`, contains
  `GPIO_NUM_` followed by a digit or a `BOARD_HUB75_` definition: other code
  reaches pins through `board.h` only.

**The panel configuration** (product spec 2; the design's "Geometry is
configuration")

- AC-2. Amended by [312-panel-line-reports-the-real-clock](../312-panel-line-reports-the-real-clock/spec.md) AC-4: the pixel clock offers 10, 16 and 20 MHz and defaults to 10000000, and the minimum refresh rate defaults to 75. **Every panel value is configuration, read in one place.** The
  component `firmware/components/panel/` has a Kconfig menu, "Panelator
  panel", whose defaults are v0's panel and the predecessor's working
  settings (section 4):

  | Option | Default | Meaning |
  |---|---|---|
  | `PANELATOR_PANEL_WIDTH` | 128 | LEDs across one panel |
  | `PANELATOR_PANEL_HEIGHT` | 64 | LEDs down one panel |
  | `PANELATOR_PANEL_CHAIN` | 1 | panels chained side by side |
  | `PANELATOR_PANEL_SCAN` | 32 | rows per scan group: 1/32 scan |
  | `PANELATOR_PANEL_DRIVER` | `fm6126a` | driver chip, a choice of every chip the pinned library names |
  | `PANELATOR_PANEL_CLOCK_HZ` | 8000000 | pixel clock, a choice of the library's speeds |
  | `PANELATOR_PANEL_CLKPHASE` | n | clock edge (the predecessor's `clkphase = false`) |
  | `PANELATOR_PANEL_LATCH_BLANKING` | 3 | clocks blanked around the latch |
  | `PANELATOR_PANEL_COLOR_DEPTH` | 8 | bits a channel in the driver |
  | `PANELATOR_PANEL_MIN_REFRESH_HZ` | 60 | the refresh rate the driver must reach |
  | `PANELATOR_BOOT_BRIGHTNESS` | 15 | brightness at boot, 0 to 255 (AC-5) |
  | `PANELATOR_CONTENT_HZ` | 60 | content frames per second (AC-9) |

  One function, `panel_config_from_build()`, in one file reads these into a
  `pc_panel_config_t`; a static test fails when `CONFIG_PANELATOR_PANEL_`,
  `CONFIG_PANELATOR_BOOT_BRIGHTNESS` or `CONFIG_PANELATOR_CONTENT_HZ`
  appears in any other source file. Everything else (the driver glue, the
  framebuffer, the pattern, the pacing, the console lines) takes the struct
  or values derived from it. A portable function `pc_panel_config_check`
  returns, for a configuration, either ok or the name of the first field it
  refuses: a width, height or chain of 0; a framebuffer of more than 65,536
  LEDs; a scan that is not half the height (the only scan the library's
  standard driver drives; the field named is `scan`); a brightness above
  255; a content rate of 0 or above 120. The values 128, 64, 1 and 32 are
  defaults of this menu and appear as panel dimensions nowhere else in the
  firmware's sources.
- AC-3. **Nothing assumes 128×64.** The host tests run the configuration
  check, the framebuffer (AC-7), the test pattern (AC-10) and the pacing
  (AC-9) at three configurations: 128×64 chain 1, 64×32 chain 1 (scan 16),
  and 128×64 chain 2 (a 256×64 framebuffer). Under the address sanitizer of
  spec 106 AC-5 a size assumed anywhere in that code is a failing test.

**The driver** (product spec 3)

- AC-4. Amended by [312-panel-line-reports-the-real-clock](../312-panel-line-reports-the-real-clock/spec.md) AC-2: `info` holds the clock the peripheral is set to and the refresh rate computed from it, not the rate the library calculated. **The library, pinned, behind one glue file.** The library is
  `mrfaptastic/ESP32-HUB75-MatrixPanel-DMA` at release 3.1.3, the library the
  predecessor ran, fetched by the ESP-IDF component manager from the `panel`
  component's `idf_component.yml`, pinned by the full commit hash of that
  tag, with `firmware/dependencies.lock` committed and
  `firmware/managed_components/` git-ignored. It is built without Adafruit
  GFX. Given 3.1.3 does not build with the pinned ESP-IDF or does not start
  the panel on the board, the implementation takes the nearest release that
  does and says which and why in its dev-log; the pin is still one commit
  hash. The library is C++; one file, `panel_hub75.cpp`, includes its header
  and gives the rest of the firmware a C interface, `panel.h`:
  `panel_start(config, board pins, info out)`, `panel_present(framebuffer)`
  and `panel_set_brightness(value)`. A static test fails when any other file
  under `firmware/main/` or `firmware/components/` includes a header of the
  library. `panel_start` passes the library every
  value of the panel configuration and the fourteen pins of the board
  definition, and enables the library's double buffering; it fills `info`
  with what the driver then reports: the colour depth it runs at and the
  refresh rate it calculated. `scripts/check-host.sh`'s clang-format check
  covers `.cpp` and `.hpp` files as it covers `.c` and `.h`, and leaves out
  `firmware/managed_components/` (the library's sources are not the
  project's) as it leaves out `build/` and `third_party/`. Its clang-tidy
  run stays on the sources spec 106 AC-6 names, those of the portable
  components and their tests.
- AC-5. **The panel boots at the USB-safe brightness.** Given the firmware
  boots, when the panel is started, then both of the driver's buffers are
  black from the moment its output starts until the brightness has been set
  to `PANELATOR_BOOT_BRIGHTNESS`, and the first lit frame is presented after
  that; so no LED is ever lit at the library's own default brightness.
  Nothing in this spec's firmware raises the brightness afterwards. The
  default, 15 of 255, is the value the predecessor booted at so that a board
  powered from USB alone stays safe (section 4). `panel_set_brightness` is
  the one function that changes it, for the children that add control.
- AC-6. Amended by [312-panel-line-reports-the-real-clock](../312-panel-line-reports-the-real-clock/spec.md) AC-3: `clk_hz` and `refresh_hz` are the clock and refresh rate the panel really runs at. **The panel line.** Given the panel started and the render task
  runs, then the firmware prints, once per boot, after the banner, exactly
  one line
  `panelator panel board=<name> w=<n> h=<n> chain=<n> scan=<n> driver=<name> clk_hz=<n> depth=<n> refresh_hz=<n> brightness=<n> content_hz=<n> render_core=<n> net_core=<n>`,
  where `w` and `h` are one panel's, `depth` and `refresh_hz` are what the
  driver reported (AC-4), `brightness` is the value applied (AC-5), and
  `render_core` is the core the render task finds itself on when it runs
  (measured, not copied from the table of AC-8). Given the configuration
  check refuses, a buffer cannot be allocated, or the library's start fails,
  then the line is instead
  `panelator panel error=<config|alloc|driver> detail=<token>` (`detail`
  the refused field's name, or a short token for the other two), no render
  task starts, and the firmware keeps running: the banner and the status
  lines of spec 106 are printed as before, so a HIL run sees a failed test
  and not a board without an image. Both texts are portable functions.

**The framebuffer and the content loop** (product spec 3)

- AC-7. Amended by [183-flip-wait-outside-the-frame](../183-flip-wait-outside-the-frame/spec.md) AC-1: `panel_present` waits only for the previous flip, copies, and hands its own flip to the present task without waiting for it. **A full RGB framebuffer, refreshed independently of content.** The
  portable type `pc_fb_t` is the framebuffer's size in LEDs and one buffer of
  3 bytes a LED (red, green, blue, 8 bits each), row-major from the top-left
  LED, allocated once at start from the panel configuration. Its portable
  operations are fill, set a pixel (a coordinate outside it is ignored, never
  written) and read a pixel. Content draws into the framebuffer only;
  `panel_present` copies it into the driver's back buffer and flips, so the
  panel never shows a half-drawn frame. The panel's refresh is the DMA
  peripheral repeating the driver's front buffer: no task of the firmware
  takes part in it. Given the render task presents late or stops presenting,
  then the panel keeps showing the last presented frame at the same refresh
  rate.
- AC-8. Amended by [183-flip-wait-outside-the-frame](../183-flip-wait-outside-the-frame/spec.md) AC-2: the panel's `present` task, which only waits for the flip, is on core 1 beside the render task. **Two cores, one task table.** `firmware/main/tasks.h` holds the one
  table of the firmware's tasks: name, core, priority and stack size. The
  render task (`render`) is pinned to core 1; the networking core is core 0,
  where ESP-IDF runs its own main task (pinned there in `sdkconfig.defaults`)
  and where spec 106's status reporting stays. Every task the firmware
  creates is created pinned, through one function that takes a table entry;
  a static test fails when `xTaskCreate` appears in a file under
  `firmware/main/` or `firmware/components/` other than the one that
  implements it. Nothing but the render task is put on core 1. The render
  task blocks between frames and does not spin, so the idle task of its core
  runs and the task watchdog stays enabled on both cores.
  `firmware-relay-client` adds its tasks to this table on core 0.
- AC-9. **60 Hz content, without drift.** The render task draws frame `n`
  and presents it by the deadline `t0 + floor(n × 1,000,000 / content_hz)`
  microseconds on the monotonic clock, `t0` being when the loop started;
  deadlines are computed from `n`, never by adding a rounded period. Given a
  frame is finished after one or more later deadlines have passed, then the
  frames of those deadlines are not drawn in a burst: each is counted in
  `late`, and the loop continues with the first frame whose deadline is
  still ahead, so the frame number stays tied to time. The rule (now, `t0`,
  rate, last frame → next frame, its deadline, frames skipped) is a portable
  function tested with a fake clock: one simulated hour at 60 Hz is exactly
  216,000 deadlines with the last at 3,600 s less one period; a 40 ms stall
  at 60 Hz skips two frames, counts two late, and the following deadlines
  are on the original grid.
- AC-10. **The test pattern.** A portable function draws the pattern for a
  frame number into a framebuffer of any size from 16×8 up:
  1. a border one LED wide on the framebuffer's outer edge, white: a wrong
     width, height or offset shows as a missing or doubled edge;
  2. a square in each corner inside the border, of a side one eighth of the
     height: red top-left, green top-right, blue bottom-left, white
     bottom-right, so a mirrored or rotated picture and swapped colour
     channels are visible at a glance;
  3. three horizontal ramps stacked in the middle, of red, of green and of
     blue, each rising from 0 at the left to 255 at the right: the colour
     depth and a stuck data line show here;
  4. one vertical line, white, inside the border, that moves one LED to the
     right every frame and wraps: at 60 Hz it crosses a 128-wide panel in
     about two seconds, and tearing or an uneven rate is visible in it;
  5. every other LED black.
  The function depends on the framebuffer's size and the frame number only.
  At the three configurations of AC-3, for every frame, the sum of all
  channel values is at most 20% of that of an all-white framebuffer (section
  5, "The pattern is mostly dark"). At other sizes no such bound holds (on a
  small framebuffer the border alone exceeds it) and none is enforced: the
  pattern is drawn all the same and the configuration check of AC-2 refuses
  nothing on its account. Below 16×8 what the picture looks like is not
  specified; the function still writes nothing outside the framebuffer. Host
  tests assert, at the three configurations of AC-3: the border, the four
  corner colours, each ramp's end values and that it never falls from left
  to right, the line's column for frame numbers 0, 1 and one full wrap, that
  two calls with the same inputs give equal buffers, and the 20% bound over
  one full wrap of the line.
- AC-11. Amended by [183-flip-wait-outside-the-frame](../183-flip-wait-outside-the-frame/spec.md) AC-4: a frame's present ends when `panel_present` returns, which no longer includes the wait for that frame's own flip. **The status line reports the content loop.** The status line of
  spec 106 AC-4 gains, at its end and in this order,
  `frames=<n> late=<n> fps=<n.nn> frame_us_max=<n>`: `frames` the frames
  presented since boot; `late` the frames skipped since boot (AC-9); `fps`
  the frames presented since the previous status line divided by the
  monotonic time since then, to two decimals (since boot, for the first
  line); `frame_us_max` the longest time, in microseconds, from the start of
  drawing a frame to the end of its present, since the previous status
  line. Given the panel did not start (AC-6), the four are
  `frames=0 late=0 fps=0.00 frame_us_max=0`. The five fields of spec 106
  keep their names, order and meaning, and the line's text stays a portable
  function computed in integers (no floating-point formatting). Spec 106's
  harness already accepts fields after `free_psram`, so a harness of an
  older commit reads the new line, and the new harness reads the older
  image's line.

**On the board** (the design's "Firmware is tested on the board")

- AC-12. **What the suite expects is configuration.** `tools/hil/board.json`
  gains `expected.panel`:
  `{ "board": "devkit_carrier_a1", "w": 128, "h": 64, "chain": 1, "scan": 32, "driver": "fm6126a", "depth": 8, "min_refresh_hz": 60, "brightness_max": 15, "content_hz": 60, "fps_tolerance": 0.5, "max_late": 3, "render_core": 1, "net_core": 0 }`
  and the timeouts `panel` (10 s) and `frame_rate` (30 s). `lines.ts` gains a
  parser for both forms of the panel line and reads the four new status
  fields when they are present; a status line without them parses as before,
  with the four absent, so the soak run of spec 106 AC-15 and the flash-back
  of its AC-12 are unchanged whichever image is on the board.
- AC-13. **HIL test `panel-boot`.** Given a flashing run in which the banner
  was seen, then a panel line arrives within the `panel` timeout of the
  banner, and: `board`, `w`, `h`, `chain`, `scan`, `driver`, `depth`,
  `content_hz`, `render_core` and `net_core` equal the expected values;
  `brightness` is at most `brightness_max`; `refresh_hz` is at least
  `min_refresh_hz`. Any difference, an `error=` line, or no line fails the
  test with the line seen (or with what was waited for). Given no banner was
  seen, the test is skipped with a message; `boot-banner` already failed.
- AC-14. Amended by [128-firmware-wasm-runtime](../128-firmware-wasm-runtime/spec.md) AC-17: given a conformance line was seen, the status line set aside is the first after it and the timeout counts from it; given a placement line was seen, the test judges no speed. **HIL test `frame-rate`.** Given a flashing run in which the panel
  line was seen, then the test reads status lines until the `frame_rate`
  timeout, sets aside the first one after the banner (it covers start-up),
  and takes the next two. It passes when, in both, `fps` is within
  `fps_tolerance` of `content_hz` and `frame_us_max` is below one content
  period (1,000,000 / `content_hz` microseconds), and from the first of the
  two to the second `frames` rose and `late` rose by at most `max_late`.
  Otherwise it fails with the two lines. Given no panel line was seen, it is
  skipped with a message. The suite's order is `boot-banner`, `panel-boot`,
  `frame-rate`. The harness tests cover each of these outcomes with the fake
  serial source, including a status line of the older image without the new
  fields (a failure that says the fields are missing, not a thrown error).
- AC-15. **Documents.** `firmware/README.md` gains: the board definition and
  how a second board is added; the panel configuration table and how to
  build for another geometry; the brightness rule of AC-5 and why; the task
  table; the panel line and the new status fields; the test pattern and what
  each part of it shows. `tools/README.md` names the two new tests. The
  implementation's dev-log in `dev-logs/` records, from the `hil` check on
  the implementation PR's head, the panel line and the status lines the
  tests read (so `refresh_hz`, `fps`, `frame_us_max`, free heap and free
  PSRAM with the panel running are on record for
  `runtime-spike-measurement`), and says in plain words that the run read
  the console and that no one saw the panel (section 7).

## 4. What the predecessor gives

> Amended by [312-panel-line-reports-the-real-clock](../312-panel-line-reports-the-real-clock/spec.md) AC-4: the defaults request 10 MHz and at least 75 Hz, which drive the panel as the requests for 8 MHz and 60 Hz did.

The pipeline asked on this issue where to read the predecessor's values
(question #7096795056). The maintainer answered on 2026-11-25:

> The App now has read access to the private repo
> adam26davidson/char-matrix-dashboard. Take the HUB75 pin mapping, panel
> driver configuration (library/version, driver chip, clock speed/phase,
> latch blanking, colour depth, refresh, double-buffering) and the USB-safe
> boot brightness notes from its `firmware/` (and `dev-logs/` for the
> brightness history). Read only; make no changes to that repo.

(maintainer answer, question #7096795056)

What was read there on 2026-12-04, at the predecessor's `main` (its
`firmware/src/main.cpp`, `firmware/platformio.ini`, `firmware/README.md` and
`dev-logs/2026-04-19-brightness-over-websocket.md`), and what this spec does
with each *(agent's calls; the values are the predecessor's)*:

- **Pins.** R1 42, G1 41, B1 40, R2 2, G2 1, B2 39, A 45, B 48, C 47, D 21,
  E 14, CLK 12, LAT 11, OE 10. They equal the pin mapping table of
  `hardware/README.md`, which spec 119 wrote from the same source; AC-1
  takes the table, so the carrier and the firmware cannot drift apart
  unnoticed.
- **Library and version.** `mrfaptastic/ESP32 HUB75 LED MATRIX PANEL DMA
  Display` on the Arduino framework, with no version pinned. AC-4 keeps the
  library and pins it.
- **Driver settings.** `driver = FM6126A`, `i2sspeed = HZ_8M`, `clkphase =
  false`, `latch_blanking = 3`, `double_buff = true`; the predecessor's
  README says they "were determined empirically" for this panel, with 8 MHz
  chosen because slower meant less ghosting and the latch blanking to mask
  shift-in flicker. They are the defaults of AC-2. The carrier's notes
  record that the panel's chips appear to be marked SM16208SF while the
  working setting is FM6126A; the setting is carried over as it works, and
  being configuration it can change without a code change.
- **Colour depth and refresh.** The predecessor set neither and ran the
  library's defaults. AC-2 names both so they are configuration: 8 bits a
  channel and a minimum refresh of 60 Hz.
- **Geometry.** 128×64, chain 1, as product spec 2 has it.
- **Brightness.** The predecessor boots at 15 on the library's 0 to 255
  scale (`setBrightness8`). Its README calls the boot value "a USB-safe
  **15**", and its log of 2026-04-19 says the constant "of 15 (USB-safe)"
  stayed the boot value when a command to raise it was added, after "a 5V
  15A PSU was wired up to the panel, making high brightness safe"; the
  README notes "several amps at white-fill". That is the lesson of product spec 3:
  the firmware cannot know how the panel is powered when it boots, so it
  boots at the value that is safe on USB, and only a later, deliberate
  command raises it. AC-5 is that rule; nothing here can raise it.

The implementation needs no access to the predecessor: every value it needs
is in this section, in AC-2 and in `hardware/README.md`.

## 5. Design notes (agent's calls)

- **The same library, wrapped.** Product spec 3 names "the HUB75 DMA
  library" and carries its settings over; those settings are that library's
  own fields, so another driver would mean finding them again by trial on
  the panel. The library ships an ESP-IDF component and drives the S3's
  LCD peripheral with DMA. It is C++ while the firmware is C, hence the one
  glue file of AC-4; it is also the one place to change if the driver is
  ever replaced. The glue stays thin and is held by `-Werror`,
  clang-format and the board, as spec 106 section 5 says of ESP-IDF glue;
  the logic (configuration check, framebuffer, pattern, pacing, line text)
  is portable and tested on the host.
- **Configuration is the build's, for now.** Product spec 2 asks that
  geometry, chain and chip be configuration, never constants; it does not
  ask where the configuration lives. v0 has one hardware target and no
  provisioning yet, so Kconfig is enough: a different panel is a different
  `sdkconfig`, no code changes. Because one function turns it into the
  struct everything else uses (AC-2), a later child that reads it from NVS
  or reports it in the hello changes that function alone.
- **The scan is stated and checked.** The library derives the scan from the
  panel's height. AC-2 still carries the scan as its own value, as the
  product spec lists it, and refuses a combination the standard driver
  would misdrive. Supporting such panels later means choosing the library's
  other panel classes in the glue; the configuration already says what is
  wanted.
- **RGB888.** Layers are RGBA with 8 bits a channel (spec 107), so the
  compositor's output is 8 bits a channel, and the driver's default depth is
  8. A 16-bit framebuffer would throw away what both ends have. At 128×64 it
  is 24,576 bytes.
- **Our framebuffer, and the driver's buffers.** The framebuffer is the
  firmware's own and portable, so the compositor can be written and tested
  on the host against it. The driver keeps its own two DMA buffers in its
  own format; `panel_present` is the only code that knows them.
- **Which core.** ESP-IDF runs WiFi and its network stack on core 0 by
  default, so networking is core 0 and rendering core 1; the next child
  pins nothing against the grain.
- **The pattern is mostly dark.** Brightness 15 was found safe with the
  predecessor's content, which was text and one-bit frames, mostly unlit. A
  conventional colour-bar pattern lights about half of everything and would
  draw several times what that content did at the same brightness. The
  bound of AC-10 keeps the pattern in the predecessor's range, so the
  USB-safe value stays USB-safe for the picture this firmware shows. It is
  stated for the three configurations of AC-3, v0's panel among them; a
  build for another geometry has to look at its own power.
- **Late frames are skipped, not caught up.** Product spec 3.2 skips a
  widget's frame on overrun; the loop does the same with a whole frame, so
  an overrun costs motion once and never a burst that overruns again.
- **The tolerance of `frame-rate`.** `fps` is measured on the board with its
  own microsecond clock over about five seconds, so serial timing does not
  enter it; ±0.5 Hz and three late frames in a window of 300 leave room for
  one disturbance without passing a loop that runs at 59 or 61. The numbers
  are in `board.json`, not in the test.

## 6. Interfaces and files

The implementation's file scope:

- `firmware/components/board/` (new): `CMakeLists.txt`, `Kconfig`,
  `include/board.h`, `boards/devkit_carrier_a1.h`.
- `firmware/components/panel/` (new): `CMakeLists.txt`, `Kconfig`,
  `idf_component.yml`, `include/panel.h`, `panel_config.c`
  (`panel_config_from_build`), `panel_hub75.cpp`.
- `firmware/components/panelator_core/` (portable; new files or a sibling
  portable component, as the plan prefers): `pc_panel_config_t` and its
  check, `pc_fb_t` and its operations, the pacing rule, the test pattern,
  the panel line's two texts, and the status line's four new fields.
- `firmware/main/`: `main.c` (start the panel, print the panel line, pass
  the counters to the status line), `tasks.h` and `tasks.c` (the table and
  the one creating function), `render.c` (the render task), `CMakeLists.txt`.
- `firmware/sdkconfig.defaults` (the main task's core; what the library
  needs), `firmware/dependencies.lock` (new), `firmware/.gitignore`
  (`managed_components/`), `firmware/scripts/check-host.sh` (the format
  check's file types and excluded directory; clang-tidy kept to the portable
  sources), `firmware/test/host/` (the new tests and sources),
  `firmware/README.md`.
- `tools/hil/`: `board.json`, `src/lines.ts`, `src/config.ts` (the new
  expected values and timeouts), `src/suite/panel-boot.ts`,
  `src/suite/frame-rate.ts`, `src/suite/index.ts`, and under `test/` the
  tests of AC-12 to AC-14 and the static tests of AC-1, AC-2, AC-4 and AC-8.
- `tools/README.md`; `dev-logs/` (the implementation's log).

Interfaces other work builds on: `board.h` (every pin, for every later
firmware child); `pc_panel_config_t` (the hello's geometry in
`firmware-screen-config`); `pc_fb_t` and `panel_present` (the compositor of
`firmware-wasm-runtime` draws into the one and calls the other in place of
the test pattern); the pacing rule and the render task (the compositor runs
in it); the task table (`firmware-relay-client`); `panel_set_brightness`
(live control, in `rest-of-v0`); the panel line and the four status fields
(later children may add fields at the end of either, never reorder or
remove; `firmware-wasm-runtime` and `runtime-spike-measurement` read `fps`
and `frame_us_max`).

## 7. Verification

- `pnpm test` passes, including the harness tests of AC-12 to AC-14 and the
  static tests (the pin table against the board header; no GPIO outside the
  board definition; the configuration read in one file; the library
  included in one file; tasks created in one file).
- CI's `test` job passes on the implementation PR: `check-host.sh` builds
  and runs the host tests of AC-2, AC-3, AC-6, AC-7, AC-9, AC-10 and AC-11
  under the sanitizers with clang-format and clang-tidy clean, and
  `build.sh` builds the image with the library in the pinned container. The
  PR's description quotes the log lines showing both, and the output of
  `pnpm test`.
- On the board: the `hil` check on the implementation PR's head concludes
  `success` with `boot-banner`, `panel-boot` and `frame-rate` passed, and
  the dev-log of AC-15 records the lines read. Given the check did not
  report within 30 minutes of the push, the dev-log and the PR say so, as
  spec 106 AC-18 has it, and claim no board result.
- **What no check here sees.** The HIL rig reads the console. Whether a
  panel is attached to the test board is not known to a run, and no agent
  can look at one. So this spec's checks establish that the driver started
  with the configured values, that the picture handed to it is the pattern
  (on the host), and that the loop holds its rate (on the board); they do
  not establish that the LEDs show the pattern. The PR's description says
  so in those words. The pattern is built so that one look at a panel
  settles it (AC-10), and the first comparison of the board's frames with
  golden frames is `firmware-wasm-runtime`'s. A wrong picture someone reports is a finding
  against this spec, and its fix is a configuration value or the glue.

## 8. Open decisions

None.
