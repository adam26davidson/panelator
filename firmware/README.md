# Firmware

The ESP-IDF project for the ESP32-S3-N16R8 (16 MB flash, 8 MB octal PSRAM), and the way it is built, checked and tested on the board (spec 106). The image drives the configured HUB75 panel with a native RGB test pattern at 60 content frames per second (spec 123). DMA refreshes the last presented frame independently of the content task.

## Build

`firmware/scripts/build.sh` is the only way firmware is built. It runs `idf.py reconfigure build` inside the container image of `firmware/idf-image.txt` (ESP-IDF v5.5.6, pinned by tag and digest), with the repository mounted and as the calling user. It needs Docker.

```sh
firmware/scripts/build.sh
```

`PANELATOR_COMMIT` (40 hex digits) is the commit the image carries; set, it is used as given. Unset or empty, `build.sh` reads `HEAD` with git on the host, in an ordinary checkout and in a linked worktree alike, and the image's commit ends in `-dirty` when tracked files differ from it. Where the host cannot read it (no git, or no `.git` at the repository root), CMake asks git inside the container and, failing that, stops with a message naming `PANELATOR_COMMIT`. The result is in `firmware/build/`: `panelator.bin`, `bootloader/bootloader.bin`, `partition_table/partition-table.bin` and `flasher_args.json`. To change the ESP-IDF version, change the one line of `idf-image.txt` in its own PR.

The generated sdkconfig (`firmware/sdkconfig` in `interp`, `firmware/build/sdkconfig.aot` in `aot`) is a disposable output. `build.sh` removes it and regenerates it on every build, in both modes, from the current `sdkconfig.defaults` (in `aot` also `sdkconfig.defaults.aot`), the Kconfig definitions and this run's overrides (the `PANELATOR_*` variables this file describes), so a local build configures as a fresh checkout does. Do not edit it: an edit, `menuconfig`'s included, is lost at the next build. Compiler and dependency caches are kept.

### Cancel only your own build container

Immediately before Docker starts, `build.sh` prints the absolute path of that
invocation's private CID file under `firmware/build/container-runs/` to stderr.
Retain that exact handle for the invocation you started, not the newest file or
all files in the worktree. It is usable only after Docker has written the full
container ID; host-side widget, fixture and AOT preparation happens before this
and is not cancelled by the helper. The helper also needs Python 3.

To stop that invocation's container, use this checkout's helper with the quoted
absolute CID-file path (from another working directory use the absolute path to
the helper too):

```sh
firmware/scripts/stop-build.sh "<absolute-cid-file-path>"
```

The helper accepts only a local run's CID file and inspects that one full ID,
checking its firmware-build purpose and physical-checkout ownership labels,
before `docker stop` with a 10-second grace period. A missing or not-yet-written
CID file, an already exited container, a failed ownership check or any other
failure is no reason to widen the target: leave it alone and report the blocker.
Completed `--rm` builds can leave stale handles; they do not authorize any other
target. Stopping is cancellation, **not a passing build check**.

The Docker host is shared: never use host-wide `docker kill`, `docker stop`,
`docker rm` or Docker prune operations, or feed an unscoped `docker ps` listing
into a destructive command. Mutate only explicit containers you started whose
ownership you have established; firmware build cancellation uses the checked
helper, never a worktree-wide selection. Do not stop another chain's build,
database, compose project or HIL/board-tool container. There is no host-wide
fallback when ownership or cancellation fails.

## Board and panel configuration

`components/board/include/board.h` selects the one board definition through the Kconfig choice `PANELATOR_BOARD`. `boards/devkit_carrier_a1.h` holds all fourteen HUB75 pins and the console UART pins of the ESP32-S3-N16R8 in carriers A1 and A2 (the board ID remains `devkit_carrier_a1`). Before panel initialization the shared profile waits 500 ms for A2's U5 to release the translators. This does not detect later brownouts. **For A2 USB flashing: switch the panel supply off, unplug J4, use only one USB port, then remove USB before reconnecting J4.** See the [power rules](../hardware/carrier/electrical-review.md). Its HUB75 pins are checked against `hardware/README.md`. GPIO48 (B) also drives the devkit RGB LED: do not use that LED. GPIO45 (A) is a strapping pin: configure no pull and drive it only after boot.

To add a board, add a header under `components/board/boards/`, a Kconfig choice entry, and the selection in `board.h`; keep every pin there. Adapt the board static test and HIL expectations for the selected hardware. Other firmware includes `board.h`, never a GPIO number.

The **Panelator panel** Kconfig menu holds the build configuration. Only `panel_config_from_build()` reads it; the portable `pc_panel_config_t` carries it everywhere else.

| Option (prefix `PANELATOR_`) | Default | Meaning |
| --- | --- | --- |
| `PANEL_WIDTH` | 128 | LEDs across one panel |
| `PANEL_HEIGHT` | 64 | LEDs down one panel |
| `PANEL_CHAIN` | 1 | panels side by side |
| `PANEL_SCAN` | 32 | 1/32 scan; must be half the height |
| `PANEL_DRIVER` | fm6126a | shiftreg, fm6124, fm6126a, icn2038s, mbi5124 or dp3246 |
| `PANEL_CLOCK_HZ` | 10000000 | requested pixel clock: 10, 16 or 20 MHz (see below) |
| `PANEL_CLKPHASE` | n | clock edge |
| `PANEL_LATCH_BLANKING` | 3 | clocks blanked around latch |
| `PANEL_COLOR_DEPTH` | 8 | driver bits per channel |
| `PANEL_MIN_REFRESH_HZ` | 75 | requested minimum DMA refresh |
| `BOOT_BRIGHTNESS` | 15 | brightness, 0 to 255 |
| `CONTENT_HZ` | 60 | content frames per second, 1 to 120 |

The clock is a request. The library's S3 backend divides 160 MHz by a whole number, so the board runs:

| Requested | Divider | Really runs at |
|---|---|---|
| 10 MHz | 16 | 10 MHz |
| 16 MHz | 10 | 16 MHz |
| 20 MHz | 7 | 22,857,142 Hz |

The library repeats the sweeps of the higher bit planes less often until its own figure for the refresh rate reaches the minimum. At the default geometry, colour depth and clock, a minimum from 38 to 71 gives a 71 Hz refresh, whose flips do not fit a 60 Hz content period, 37 or less gives 37 Hz or less, and 72 to 128 gives 128 Hz.

**The clock and the minimum belong together:** `sdkconfig.defaults` sets `CONFIG_PANELATOR_PANEL_CLOCK_10M=y` and `CONFIG_PANELATOR_PANEL_MIN_REFRESH_HZ=75`, and every build takes both current defaults. An old minimum of 60 beside the 10 MHz clock gives the 71 Hz schedule.

For example, to build for 64×32 chain 1 as a local experiment, set `CONFIG_PANELATOR_PANEL_WIDTH=64`, `CONFIG_PANELATOR_PANEL_HEIGHT=32`, `CONFIG_PANELATOR_PANEL_CHAIN=1` and `CONFIG_PANELATOR_PANEL_SCAN=16` in `firmware/sdkconfig.defaults`, then use `build.sh`. These edits change the build's inputs: for CI to reproduce the image, they must be part of the source under test. Change the HIL `board.json` expectations to match hardware actually attached. Zero dimensions, more than 65,536 framebuffer LEDs, unsupported scan, invalid brightness and content rate are refused by name, not silently misdriven. Other geometries must check their own power budget.

The component manager fetches `mrfaptastic/ESP32-HUB75-MatrixPanel-DMA`, release **3.1.3**, commit `4f0cb20b727cc5780857be44a80a8e2b379a0e45`, from the panel component's `idf_component.yml`. `dependencies.lock` is committed; fetched `managed_components/` is git-ignored. Adafruit GFX is disabled. `panel_hub75.cpp` alone knows the library: it copies RGB888 pixels into its back buffer and flips (see "The present path"); the library's S3 flip waits for safe DMA handover before returning the old front buffer for drawing. Two shadow buffers avoid re-encoding unchanged pixels. No content task is involved in DMA refresh; if rendering stalls, the last frame stays on the panel.

### Brightness and the test pattern

Both DMA buffers are black before the library enables output. `panel_start` then applies boot brightness through `panel_set_brightness` before any lit frame is presented. Nothing here raises it afterwards. A board cannot know whether USB alone or a panel supply powers it: **15 of 255** is the predecessor's USB-safe boot value; only a later deliberate command may raise it. This pattern stays mostly dark (at most 20% of all-white channel sum over every frame at the three tested geometries), rather than using power-hungry full colour bars.

Content draws only into a full, row-major RGB888 framebuffer, allocated once, with three bytes per LED (24,576 bytes at the default geometry). The portable test pattern depends only on framebuffer size and frame number:

- One-LED white outer border shows geometry, offset and missing edges.
- Inside it, corner squares (side height/8) are red, green, blue and white, clockwise positions top-left, top-right, bottom-left and bottom-right: rotation, mirroring and swapped channels are apparent.
- Three central horizontal ramps, red then green then blue, show colour depth and stuck data lines.
- A white vertical line moves one LED right per frame, wrapping inside the border, to expose tearing and uneven motion (it overlays corners and ramps as it passes).
- Everything else is black. Below 16×8 the appearance is unspecified, but writes remain bounded.

### Tasks and timing

`main/tasks.h` is the task table: `status` runs on core 0 at priority 1 with a 4096-byte stack; `render` runs on core 1 at priority 5 with a 32768-byte stack; `present` runs on core 1 at priority 6 with a 3072-byte stack. `tasks.c` is the sole pinned-task creation wrapper. ESP-IDF's main task and future networking belong on core 0. No other firmware task goes on core 1: `present` is there because handing a buffer to the panel is part of rendering. Rendering blocks on an `esp_timer` notification between frames; idle-task watchdog checks stay enabled on both cores.

Deadlines are `t0 + floor(n * 1000000 / content_hz)` in monotonic microseconds, not a repeatedly rounded period. Missed deadlines are skipped and counted in `late`, never caught up in a burst. Counter snapshots across cores use a short critical section.

### The present path (spec 183)

The library's `flipDMABuffer()` links the old DMA chain to the new one and then blocks until the new chain's end of frame: up to two sweeps of the panel (about 15.6 ms at 128×64, chain 1, at the 10 MHz the S3 backend really runs). That wait runs beside the content loop, so the next frame is drawn while the handover completes. `panel_present`:

1. blocks only when the handover of the previous frame is not yet complete;
2. copies the framebuffer into the driver's back buffer, which the DMA no longer reads;
3. hands the flip to the `present` task and returns.

The `present` task only blocks: for a frame to flip, then inside `flipDMABuffer()`, after which it signals that the back buffer is free. It is on core 1 with the rest of rendering, and above `render` in priority, so the buffer is freed as soon as the DMA lets go of it, even while the widgets are running. The panel shows a frame from the end of the sweep that is running when it is handed over, and never a half-drawn one.

The status line's `present_us_max` is the longest `panel_present` call in the window: the copy plus any wait for the previous handover, so an upper bound on the copy. `flip_us_max` is the longest handover, from the start of `flipDMABuffer()` to its return. **The limit:** handovers follow each other no faster than one handover plus one copy, so two sweeps and the copy must fit in one content period. When they do not, the loop cannot hold its rate with two buffers: the levers are a cheaper copy or a third buffer, and a geometry whose two sweeps alone exceed a period (chain 2 at this clock) cannot hold 60 Hz this way.

Once after the banner, when the render task actually runs, it prints:

```text
panelator panel board=<name> w=<n> h=<n> chain=<n> scan=<n> driver=<name> clk_hz=<n> depth=<n> refresh_hz=<n> brightness=<n> content_hz=<n> render_core=<n> net_core=<n>
```

In this line `clk_hz` is the pixel clock the LCD peripheral is set to, read from its divider register, not the requested one (0 if the clock registers are not set as the firmware assumes). `refresh_hz` is the whole sweeps a second that follow from that clock and the bit schedule the library built (0 when `clk_hz` is 0). It is computed, not measured on the panel.

Width and height describe one panel. Depth and refresh are reported by the driver; `render_core` is measured on the running task. On configuration, allocation or start failure, no render task starts and the line is instead:

```text
panelator panel error=<config|alloc|driver> detail=<token>
```

The board keeps printing its banner and health/status lines on these failures, so HIL can report a failed test rather than a missing board. HIL reads the console only: it does not establish that the LEDs show the pattern, and no agent sees the panel. Host tests establish the pixels handed to the driver; a person looking at the panel can check its physical picture.

## Widgets (spec 128)

The board is a host of widget ABI 0.1 (`docs/widget-abi.md`). WAMR 2.4.6, pinned by the commit in `wamr-commit.txt` (the component manifest with `dependencies.lock`, the host project and `build-wamrc.sh` all use that commit), runs the modules; it is built with the features the document names and no others. The thread manager is compiled in only so that a running instance can be terminated.

### The two execution modes

`firmware/scripts/build.sh` takes `PANELATOR_WASM_MODE` (`interp`, the default, or `aot`; anything else fails) and builds on the host, before the container, the spike widgets and the fixture modules.

- `interp`: WAMR's fast interpreter, no AOT loader, the modules embedded as `.wasm`.
- `aot`: the AOT runtime, no interpreter, each module compiled from the same `.wasm` by `wamrc` (`scripts/wasm/compile-aot.sh` holds all its flags; before `wamrc` runs on a module, `scripts/wasm/check_memory.py` reads the memory limits its `.wasm` declares and fails the build, naming the file, `memory` and the limits, on one with no maximum or more than 4 pages: the device holds only the AOT file, which need not carry them). `sdkconfig.defaults.aot` is applied only here: it selects the mode and the runtime. The chip's memory protection stays on, as in `interp`: AOT code is loaded into PSRAM, not into executable internal RAM. The aot build keeps its sdkconfig in `build/sdkconfig.aot`.

`wamrc` is built by `scripts/build-wamrc.sh` from the pinned commit with WAMR's `wamr-compiler/build_llvm_xtensa.sh` (the released binaries have no Xtensa backend, and Espressif releases no LLVM libraries to link against), into `${PANELATOR_WAMRC_DIR:-$HOME/.cache/panelator-wamrc}/<commit>/`, only when it is not there. It needs git, CMake, a C++ compiler that builds LLVM 18, Python 3 with `venv` and zlib; CI's `ubuntu-24.04` has them. GCC 16 does not build LLVM 18: on such a machine run the script in an `ubuntu:24.04` container. CI and the HIL build job cache the directory, keyed by the pin and the script. The script changes one thing in WAMR's compiler: 2.4.6 emits the check that lets AOT code notice termination only for a module with a shared memory, which the ABI excludes, so the condition is removed. The change is in the script itself.

In `aot` the compiled code lies in PSRAM and runs through the instruction bus, whatever `PANELATOR_WASM_MEM` says. WAMR 2.4.6's ESP-IDF port does not do this correctly for the ESP32-S3 with ESP-IDF 5 (a wrong instruction-bus address, and a cache flush that disables the instruction cache the other core is running from), so `main/wasm/pn_aot_memory.c` replaces four of its functions at link time (`-Wl,--wrap`). A change of the WAMR pin must check whether the replacement is still needed. `aot` builds also compile WAMR with `-fno-strict-aliasing` (`CMakeLists.txt`): without it GCC drops most of the writes by which WAMR relocates the code's literal loads.

Both images use the table of `firmware/partitions.csv` (spec 224 AC-1): `nvs` and `phy_init` where ESP-IDF's tables put them, one 3 MB `factory` app, and `storage` (LittleFS) as the last 4 MB of the 16 MB flash. `storage` sits last so that `firmware-ota` can lay two app slots and `otadata` in the 12 MB before it without moving what boards hold.

### The widget host and the platform table

`components/wasm/` is the widget host and the sandbox boundary: every call into WAMR and every access to a module's memory is in it (the loader's checks, the sixteen imports, the one range check of `wh_range.h`, stepping, the budget). The drawing and text an import calls are in `components/panelator_core/wasm/`; composition and the due rule are beside them in `panelator_core`. The host is portable. What it needs from the platform it takes from `wh_platform_t`: memory, the monotonic and wall clocks, the timezone offset, random numbers, the budget alarm and the native stack floor. The device's table is `main/wasm/pn_platform.c`; layers and WAMR's memory come from PSRAM, or internal RAM with `PANELATOR_WASM_MEM=internal`. Two facts the loader needs that WAMR's embedding API does not give, whether a module has a start function and its initial memory, are read from WAMR's module structure (`wh_inspect.c`). The memory's declared limits are read from the module's own bytes (`wh_load.c`): a `.wasm` whose memory declares no maximum, or an initial size or maximum over 4 pages, is refused with `memory`, because WAMR's loader puts a default in place of a missing maximum and rewrites the limits of a module that holds no `memory.grow`. An AOT file has no memory section, so in `aot` the build makes this check on the `.wasm` before compiling it, and every fixture that is to load declares `1 4`.

The render task initialises and calls WAMR; it is a pthread, because WAMR's ESP-IDF port asks for `pthread_self`. The one call from elsewhere is the termination request, from the `esp_timer` task.

### The live scene

The live scene is what the board draws when it holds no screen (below): milestone 1's tests judge it unchanged. `PANELATOR_LIVE_SCENE` (default `spike`) names a scene file without `.json`: `firmware/scenes/<name>.json` when that file exists and the conformance suite's `sdk/conformance/scenes/<name>.json` otherwise (a name both directories hold is refused at build time); its placements, configs and assets are compiled in by `scripts/gen_tables.py` (configs in canonical form). The generator refuses at build time, naming the scene and the field, a scene whose panel's, asset's or placement's sizes are outside the ranges of `docs/widget-abi.md`. To change what the board shows, change the option, or the scene file. The panel's size is the panel configuration's. The live scene reads the board's clock like every scene ("The board's time" below); its `start_unix_ms` and `utc_offset_s` are read only in the conformance run. `PANELATOR_CONTENT=pattern` draws the test pattern instead, for bringing up a panel.

### The budget

Each live `pn_update` has `PANELATOR_WIDGET_BUDGET_US` (5500, the published budget *B* of spec 191 AC-12, [`sdk/widget-budget.md`](../sdk/widget-budget.md)) and each `pn_init` `PANELATOR_WIDGET_INIT_BUDGET_US` (100000, a draft the runtime spike did not measure). The default execution mode is `interp`, the mode the runtime spike chose ([ADR 0019](../docs/decisions/0019-wasm-execution-mode.md)); `aot` still builds and can be dispatched. A call draws into a copy of its layer. When it overruns, the host terminates it, discards the copy (the layer keeps what it showed), counts the overrun and destroys the instance; a fresh one has the four declarations (`pn_abi_version`, `pn_update_hz`, `pn_width`, `pn_height`) called on it and then runs `pn_init` before the next due update. A fresh instance whose declaration fails, or answers otherwise than the first instance did, leaves the placement in error (`trap`, `budget` or `declaration`). A `pn_init` that overruns leaves the placement in error `budget`.

Every import attempted by any of the four declarations fails with firmware token `trap` before doing its work, both at initial load and on a replacement instance (spec 579). The check is placement-local and runs before guest range checks, drawing, config/assets, environment providers and profiling. Imports work normally in `pn_init` and `pn_update`. A successful declaration with an invalid value or a changed replacement answer still uses the existing value/error handling (`version` or `declaration`); a declaration over its budget still reports `budget`. The browser refuses declaration imports with rule `declarations`, not the firmware's token `trap`: the refusal behavior agrees, not the error strings. This makes no claim about enforcement in the reference host.

WAMR's code notices a termination request at branches and calls (read in its sources for both modes).

### The stack

A module that recurses too deep traps, and its placement is in error `trap`. In `interp` its frames are on the 16 KB wasm stack of its instance. In `aot` they are on the render task's own stack, and the code compares the stack pointer with a floor the platform table gives: 8 KB above the end of the task's stack (`STACK_RESERVE_BYTES`, `main/wasm/pn_platform.c`), kept for imports, WAMR's functions and interrupt frames. Without that floor WAMR's ESP-IDF port checks nothing in its default configuration. The host tests run `interp` only: they cover the recursion and that the floor reaches WAMR, not the compiled check.

### Conformance at boot

With `PANELATOR_CONFORMANCE` (default on; to turn it off, set `CONFIG_PANELATOR_CONFORMANCE=n` in `sdkconfig.defaults`) the board runs the ten scenes of the suite (the spike's four, the clock's four, `clock-default`, `clock-formats`, `clock-minimum` and `clock-zones`, and the image widget's two, `image-default` and `image-minimum`) off-screen before the content loop, with a 1 s guard on each call, prints the SHA-256 of every captured frame, then calls a module whose `pn_update` never returns and prints how soon it was ended. The reported `ms=` measures the ordinary conformance scenes, not the following budget and declaration checks; all run before the first live frame.

After the budget check, an off-screen declaration-import check runs in both interpreter and AOT modes. It embeds only eight rejection fixtures (one `random_u32` and one `draw_pixel` attempt from each declaration, including an indirect guest call) and a healthy control; the exhaustive import matrix stays host-test-only. Each two-placement scene puts the rejected placement first at pixel 0 and the healthy one at pixel 1. At load and after ticks 0 and 1 it requires `trap`, zero overruns and black composition for the rejected placement, while the healthy placement stays error-free and draws distinct init/update colors. A subsequent standalone healthy scene must work too. Missing modules, allocation failures or failed assertions fail the check. It prints eight case lines and one summary:

```text
panelator declaration-check export=<export> import=<import> token=<token> result=<pass|fail>
panelator declaration-check cases=8 result=<pass|fail>
```

These are additive test-equipment lines; ordinary conformance frame counts, hashes and production diagnostic formats are unchanged. HIL's `declaration-imports` test requires all eight distinct passing `trap` pairs followed by the passing summary within its runtime timeout after the budget line. It fails missing, malformed, duplicate or failing evidence after successful runtime startup, rather than silently skipping. This is software-state and framebuffer evidence, not panel output or proof of wiring; no panel or physical action is required. It does not force a fresh-instance declaration failure: accepted modules start from the same guest state without declaration imports. The valid replacement-order witness and shared guarded wrapper cover the fresh path, with the defensive comparison/error branches retained.

### Spec 579 board verification record (2026-12-28)

Both completed workflows measured implementation commit
`339421c2deb4a0fecf58c8052ecfa13dd4163643`, scene `spike`, with the default
budget (no override). The subsequent evidence-only commit changes no measured
input. Retrieved each run's `hil-result` and `hil-console` artifacts:

- Interpreter: [run 52280675700](https://github.com/adam26davidson/panelator/actions/runs/52280675700),
  workflow and `hil` check conclusion `success`, result `outcome=pass`,
  `declaration-imports` status `pass` (149 ms).
- AOT: [run 52284341228](https://github.com/adam26davidson/panelator/actions/runs/52284341228),
  workflow and `hil-aot` check conclusion `success`, result `outcome=pass`,
  `declaration-imports` status `pass` (161 ms).

The interpreter result retained these lines, also present in its console after
`panelator budget budget_us=5500 ended_us=5813 result=overrun`:

```text
panelator declaration-check export=pn_abi_version import=random_u32 token=trap result=pass
panelator declaration-check export=pn_abi_version import=draw_pixel token=trap result=pass
panelator declaration-check export=pn_update_hz import=random_u32 token=trap result=pass
panelator declaration-check export=pn_update_hz import=draw_pixel token=trap result=pass
panelator declaration-check export=pn_width import=random_u32 token=trap result=pass
panelator declaration-check export=pn_width import=draw_pixel token=trap result=pass
panelator declaration-check export=pn_height import=random_u32 token=trap result=pass
panelator declaration-check export=pn_height import=draw_pixel token=trap result=pass
panelator declaration-check cases=8 result=pass
```

The AOT result retained these lines, also present in its console after
`panelator budget budget_us=5500 ended_us=5831 result=overrun`:

```text
panelator declaration-check export=pn_abi_version import=random_u32 token=trap result=pass
panelator declaration-check export=pn_abi_version import=draw_pixel token=trap result=pass
panelator declaration-check export=pn_update_hz import=random_u32 token=trap result=pass
panelator declaration-check export=pn_update_hz import=draw_pixel token=trap result=pass
panelator declaration-check export=pn_width import=random_u32 token=trap result=pass
panelator declaration-check export=pn_width import=draw_pixel token=trap result=pass
panelator declaration-check export=pn_height import=random_u32 token=trap result=pass
panelator declaration-check export=pn_height import=draw_pixel token=trap result=pass
panelator declaration-check cases=8 result=pass
```

This records non-optical software-state and off-screen framebuffer checks only.
`hardware/status.yaml` records the maintainer's 2026-12-15 USB-only report, with
no carrier or panel attached; it is not a live wiring probe. No optical output,
changed wiring or forced fresh-instance declaration failure is established.

## Networking (spec 182)

On core 0 the board joins one WiFi network and holds one WebSocket over TLS to one URL. The render task has no part in it and shares no lock with it. Networking starts when the content loop has started, after the conformance run and the budget check.

### The network configuration

It is read from NVS, namespace `net` of the default `nvs` partition. Nothing of it is in the image. It is written at flash time (below) or by the portal (spec 235).

| Key | Value |
| --- | --- |
| `ssid` | the network's name, 1 to 32 bytes |
| `pass` | empty for an open network, else 8 to 63 bytes (WPA2-Personal or stronger) |
| `url` | `wss://<host>[:<port>]/<path>`, at most 256 bytes |
| `ca` | optional: one or more PEM certificates, at most 3999 bytes (the most an NVS string holds beside its terminating NUL) |

`<host>` is an IPv4 literal or a DNS name, the port is 443 when left out, and the path is at least `/`. Any other scheme (`ws://` included), user information, a query, a fragment or an IPv6 literal is refused. With `ssid`, `pass` or `url` missing or invalid the board says so on its net line (`config=missing` or `config=invalid key=<...>`) and starts the portal (below); it renders as before.

The HIL harness writes it before it flashes. For a developer's board:

```sh
pnpm -F @panelator/hil run net-config -- --url wss://192.168.1.10:8443/relay-stub --ca /path/to/ca.pem
```

It takes the network's name and passphrase from the rig's network file (`tools/README.md`), and the partition's place from `firmware/build/` (or `--build-dir`), so build first.

### The certificate

With `ca` the server's chain is verified against `ca` only. Without it, against ESP-IDF's certificate bundle of common CAs (`esp_crt_bundle_attach`; `sdkconfig.defaults` selects the common list), which is what a hosted backend with a public certificate needs. Either way the URL's host must be among the certificate's subject alternative names, as a DNS name or an IP address; a certificate without alternative names is refused. There is no plaintext mode and no option that skips the check. Validity dates are checked once the board's clock is set (spec 247 AC-9): after the first `time` message of a boot, every later connection attempt refuses a chain in which any certificate the verification is given, the server's and the anchor's included, has the clock's time outside `notBefore` to `notAfter` (both included), as the `cert` error. The first connection of a boot is verified without dates and stays up when the clock is set on it: before a `time` message the clock counts from 1970, and against 1970 every certificate would be refused. The check is the board's own, in the verification callbacks of `main/relay.c`; `MBEDTLS_HAVE_TIME_DATE` stays off. The net line says which applies: `config=ok ... trust=<ca|bundle>`. The portal writes no `ca` and erases an old one.

### Identity and the challenge (spec 235)

When networking starts, after the WiFi driver has started (the random number generator then has the radio's entropy), the board reads the blob `p256` of NVS namespace `identity`: the private scalar of a P-256 key, 32 bytes. With none, or a blob that is no valid scalar, it makes a key with mbedTLS and keeps it (`identity state=created|replaced key=<fingerprint>`); with a valid one, `state=loaded`. The fingerprint is 16 hex characters of the public key's hash. With NVS unusable the line is `identity state=failed`, no challenge is answered and the board renders as before. The private key is in no line, message or file.

After its hello, the board answers each `challenge` of the backend with one `auth` frame: the 65-byte public point and an ECDSA P-256 signature over SHA-256 of the challenge's signed bytes (deterministic, RFC 6979; `r` then `s`), signed on the relay task on core 0. Line: `panelator auth key=<fp> bytes=<n>`, or `auth state=no-key`. The portable codec (`components/panelator_core/`) decodes `challenge`, `claim_code`, `claimed` and `factory_reset` and encodes `auth`, tested against the fixtures of `schemas/`; a frame of those types that fails to decode is counted in `msg_refused`, printed as `message type=<t> state=refused reason=<kind>` and dropped, and never closes the connection.

### The portal

When the net line is `config=missing` or `config=invalid`, the board runs WiFi as access point and station: an access point `panelator-<4 hex>` (the last two bytes of its MAC), WPA2-Personal with a password of 8 symbols of the Crockford alphabet drawn at each start, at most 4 stations, at `192.168.4.1/24` with DHCP, one scan, made before the access point starts, whose names (at most 20) feed the page. The access point is on the channel of the strongest network that scan heard on channels 1 to 11 (channel 1 when there is none, or the scan fails): the board has one radio, so its station joining the home network moves the access point to that network's channel, and a client that misses the move loses the page; on the strongest network's channel, which is usually the home network's, the access point does not move at all (spec 499 AC-1). The line is `panelator portal state=up ssid=<name>`, or `state=failed step=<wifi|ap|dns|http>` after which the board renders as before. The password is only on the panel.

- DNS (UDP 53) answers every standard query with one question: `A 192.168.4.1` with TTL 0, an empty answer for other types; malformed or oversized queries are dropped.
- HTTP (TCP 80): `GET /` is the page (no script, at most 8192 bytes, everything repeated is HTML-escaped, the password never repeated); `POST /` with a form of at most 1024 bytes (larger is 413) is the submission; any other path or method is a 302 to `http://192.168.4.1/`, which opens the page on a phone's captive-portal check. Only a connection made to the access point's own address is served. The socket reports that address either as IPv4 or, since the image keeps lwIP's IPv6 and the server therefore listens on one dual-stack socket, as the IPv4-mapped `::ffff:192.168.4.1`; the open hook hands the family and the address bytes to the portable `pc_ap_serves` (`provisioning/pc_ap_addr.c`, spec 294 AC-11), which accepts both forms and refuses anything else.
- The page asks for `ssid` (the scan's names offered), `pass` and `backend`. `backend` is `https://<host>[:<port>][<path>]` (the scheme may be left out); the board's relay URL is `wss://<host>[:<port>]<path>/relay`. It sits under `Advanced` and holds the image's default backend; with no default in the image it stands open, empty and required.
- A valid submission is joined for at most 20 s while the access point stays up. On success `ssid`, `pass` and `url` are written to `net`, `ca` is erased and the page says so. From the write until the HTTP server stops, every `GET /` and every form `POST /` of at most 1024 bytes is answered 200 with that connected page (the body of such a `POST` is dropped: nothing is joined, written or printed, and the answer is never 503). Then the servers and the access point stop (`portal state=done`) and networking goes on with `config=ok` without a restart. The wait between the answer and the stop is 3 s when the access point was on the same channel before the join and once the station had its address (the driver read both times), and 20 s when it moved or a channel could not be read (spec 499 AC-3): a client that lost the access point when it moved has time to find it again. A loss of the joined network during that wait is reported and rejoined as any loss once the portal has stopped. Otherwise nothing is written: `portal state=join-failed reason=<wrong-password|not-found|timeout|other>` (the page says the same with the form again), or `state=save-failed`. A submission while one is joined answers 503. No line holds the entered network, password or address.
- The image's default backend is the Kconfig string `PANELATOR_DEFAULT_BACKEND_URL` (empty by default; a public address, never a secret). `firmware/scripts/build.sh` takes it from the environment variable of the same name and refuses, before building, a value the page's rule refuses.

### The setup screens (spec 235)

A portable function chooses, before each frame, the first of: `reset` (the button is held), `code` (a claim code received on the open connection is valid, until the connection ends or `claimed` arrives), the running screen of spec 224, `portal` (the portal runs), `claimed` (`claimed` has arrived in this boot; the name is kept in memory only), the live scene or pattern. With `PANELATOR_CONTENT=pattern` the pattern is drawn and the portal still runs. A setup screen is drawn into the framebuffer when it or its text changes, on black, in Spleen 8x16 when a text fits on one line, else 5x8; while one is drawn the live scene's widgets are not stepped. The relay task, the portal and the button hand their state to the render task through one mailbox (`main/provisioning/setup_state.c`) the render task never waits on.

- `portal`: a QR code of `WIFI:T:WPA;S:<name>;P:<password>;;` (vendored qrcodegen v1.8.0, MIT, with its licence beside it in `components/panelator_core/third_party/qrcodegen/`), at the largest whole scale that fits with a 4-module quiet zone, at the left, and the name and password in 5x8 beside it; where no scale fits only the two texts.
- `code`: the code as received, centred. `claimed`: the name and a green tick below it. `reset`: `Reset in <n>` while the hold counts down, then `Release`.

### Factory reset (spec 235)

A `factory_reset` from the relay, or the button's hold, erases NVS namespaces `identity`, `net` and `time` and every file under `/storage` (the stored screen too), prints `panelator reset source=<relay|button> nvs=<ok|failed> storage=<ok|failed|none> stack_min=<n>` and restarts: at once from the relay, once the button is released from the button. `stack_min` is the least number of bytes of the wiping task's stack that were never used, read after the wipe; the HIL tests `reset-button` and `portal-screen` fail when the button's wipe leaves under 1024 (spec 438). A wipe that fails in part still restarts. `diag` and the rest of NVS are kept. The next boot makes a new key, has no stored screen and runs the portal.

The button is `BOARD_RESET_BUTTON_GPIO` of the board definition (GPIO 0, the devkit's BOOT button, pressed low, internal pull-up for `devkit_carrier_a1`). It is read every 50 ms from when the content loop has started (not at boot, where BOOT held enters the ROM's download mode). Held 2 s: `button state=held` and the `reset` screen. Released before 10 s: `button state=released held_ms=<n>`, nothing wiped. Held 10 s: the wipe at once, `Release` on the panel, the restart on release.

### Reconnecting and liveness

The wait before attempt `n` is uniform in `[c/2, c]`, with `c = min(30 s, 1 s * 2^(n-1))`. The first attempt after boot and after WiFi comes up waits nothing. The count restarts after a connection that stayed up 10 s. Attempts never stop and never restart the board; a lost WiFi network is rejoined with the same backoff. After 10 s with nothing received the board pings, and after 30 s it closes the connection, as the stub does.

### The traffic

Up: the first frame of every connection is the hello (below). After it, filler: one binary frame, a CBOR byte string, `PANELATOR_RELAY_UP_RATE` times a second (0 to 100; default 0, so the default image sends nothing but messages, since the backend closes a connection on a frame that is no message; the rig's build sets 5, to keep judging rendering under milestone 1's load) with `PANELATOR_RELAY_UP_SIZE` bytes (0 to 4096, default 64). The filler is sent only to a backend verified against a written `ca` (the rig's stub): on a connection trusted by the certificate bundle the rate in force is 0, whatever was built, and `up_rate` in the net line is the rate in force (spec 309 AC-14). Down: a binary message of at most `PANELATOR_RELAY_MAX_DOWN` bytes (256 to 65536, default 65536; the receive buffer is allocated once from PSRAM) is counted, counted as malformed when it is not well-formed CBOR, and decoded (below). A larger one closes the connection with 1009, a text frame with 1003.

### Lines and status fields

```
panelator net config=ok host=<host> port=<n> path=<path> up_rate=<n> up_size=<n> max_down=<n> trust=<ca|bundle>
panelator net config=missing
panelator net config=invalid key=<ssid|pass|url|ca>
panelator wifi state=up ip=<a.b.c.d> rssi=<dBm>
panelator wifi state=down reason=<n>
panelator tasks core1=<name>,... any=<name>,...
panelator relay state=connected attempt=<n> ms=<n>
panelator relay state=retry attempt=<n> error=<dns|tcp|cert|tls|upgrade|timeout|wifi> in_ms=<n>
panelator relay state=closed reason=<peer_closed|peer_lost|timeout|too_big|text_frame|protocol|wifi> code=<n> after_s=<n>
panelator identity state=<created|loaded|replaced> key=<16 hex>
panelator identity state=failed
panelator auth key=<16 hex> bytes=<n>
panelator auth state=no-key
panelator message type=<challenge|claim_code|claimed|factory_reset|time> state=refused reason=<kind>
panelator time unix_ms=<n> zone=<timezone> first=<1|0>
panelator tz source=relay state=<stored|unchanged|store-failed|refused> zone=<timezone> utc_offset_s=<n>
panelator tz source=boot state=<loaded|none|refused|failed> zone=<name|-> utc_offset_s=<n>
panelator claim state=<code|claimed>
panelator portal state=up ssid=<name>
panelator portal state=failed step=<wifi|ap|dns|http>
panelator portal state=<done|save-failed>
panelator portal state=join-failed reason=<wrong-password|not-found|timeout|other>
panelator setup screen=<none|portal|code|claimed|reset>
panelator button state=held
panelator button state=released held_ms=<n>
panelator reset source=<relay|button> nvs=<ok|failed> storage=<ok|failed|none> stack_min=<n>
```

The status line gains at its end `setup=<none|portal|code|claimed|reset>` and `msg_refused=<n>`, then `clock=<unset|set> unix_s=<n> utc_offset_s=<n>` (spec 247 AC-10): the clock's state, its time in whole seconds and `time_utc_offset_s`'s value at that time. `claim state=code` is printed for each `claim_code` and `claim state=claimed` for each `claimed`; `setup screen=` on every change of the choice, from one setup screen to another included. No line holds a private key, a nonce, a signature, a claim code, a board name, the portal's password or a network name, password or address entered in the portal.

The status line carries `net=<off|down|wifi|up> connects=<n> rx=<n> rx_bytes=<n> rx_malformed=<n> tx=<n> tx_bytes=<n> tx_skipped=<n>`, all counted since boot (followed by the fields of spec 224 and spec 235). No line holds the network's name, the passphrase, the CA or a frame's content; the WiFi driver's own log lines, which name the network, are off.

The line ends with `relay_send_us_max=<n> relay_read_us_max=<n>` (spec 356 AC-3), in microseconds, each the longest since the previous status line and 0 when there was none (at most 4294967295; both 0 with networking off). A call still running when a line is printed counts in the next one. `relay_send_us_max` is one WebSocket frame handed to the transport, from the call to its return, whatever the frame (hello, auth, up, ping, pong, close). `relay_read_us_max` is one receive step, from the moment the socket is readable (or bytes are held) until the relay task has its bytes or knows there are none yet. It leaves out the wait for the socket to become readable and the handling of a whole message (the CBOR check, a config push, the write to flash).

The relay task takes only whole TLS records. mbedTLS gives no byte of a record before all of it has arrived, so a blocking read that began on a record whose next TCP segment was late would hold the up frames, the pings and pongs and the notice of a lost WiFi for as long as the segment took (up to 10 seconds). Between the TLS and the WebSocket transport therefore sits a read-ahead (`pc_read_ahead`): it reads the socket without waiting and keeps what a whole record gave, and a record still incomplete is taken in a later round. One exception: ESP-IDF's WebSocket transport reads a frame's header, and a control frame's payload, in one piece and loses its place when such a read ends early, so if either is split over two records, that read waits for the second, for at most 10 seconds. A message that stops arriving part way is ended by the liveness rule alone (spec 182 AC-7). While a session runs, the log tag `transport_base` is silenced, because ESP-IDF logs an error there for every read that finds only part of a record.

`reason=protocol` covers the violations of RFC 6455 by the server that ESP-IDF's WebSocket transport reports or its opcode, length and FIN readers show: a reserved opcode or bit, a control frame that is fragmented or over 125 bytes, a continuation out of place, and a close frame of 1 byte or with a status code that may not be sent. One known deviation: the transport unmasks a masked frame from the server, which section 5.1 forbids, and gives no mask bit, so the board accepts it like any other. Such a frame is only counted and checked, as all are. The transport also restarts the mask at each piece it reads, so the content of a masked frame that arrives in several pieces can come out wrong.

### What traffic costs the picture

Core 0 and core 1 share the ESP32-S3's instruction cache, data cache and the bus behind them, so what the network stack runs, the render loop fetches again. `sdkconfig.defaults` keeps that small: PSRAM at 80 MHz, code and constants run from it, and 64-byte data cache lines. A larger instruction cache would leave WiFi no internal RAM to start. What remains, measured on the test board, is about 1 frame a second of 49 while the rig's traffic flows, so the relay tests allow `expected.relay.fps_tolerance` (1.5 fps) below the baseline (spec 182 section 5). That is a regression allowance for these tests, not a frame rate the product holds.

### The settings of `sdkconfig.defaults` for networking

| Setting | Reason |
| --- | --- |
| `PARTITION_TABLE_SINGLE_APP_LARGE` | with WiFi and TLS the image does not fit the default table's 1 MB |
| `SPIRAM_SPEED_80M` | a cache miss to PSRAM costs half as long as at 40 MHz |
| `SPIRAM_FETCH_INSTRUCTIONS`, `SPIRAM_RODATA` | code and constants run from PSRAM, which is faster than flash |
| `ESP32S3_DATA_CACHE_LINE_64B` | fewer misses for the layers' sequential reads, at no internal RAM |
| `ESP_WIFI_TASK_PINNED_TO_CORE_0`, `LWIP_TCPIP_TASK_AFFINITY_CPU0`, `FREERTOS_TIMER_TASK_AFFINITY_CPU0` | nothing of networking, and no unpinned task, on core 1 |
| `FREERTOS_USE_TRACE_FACILITY` | the task list of the tasks line |
| `MBEDTLS_CERTIFICATE_BUNDLE` | `esp-tls` calls the trust hook that sets the one configured CA only with this on; with no `ca` configured the bundle of common CAs is attached (spec 235) |
| `ESP_WIFI_NVS_ENABLED=n`, `ESP_PHY_CALIBRATION_AND_DATA_STORAGE=n` | joining writes no flash while the picture runs; the radio is calibrated at each boot |
| `ESP_SYSTEM_EVENT_TASK_STACK_SIZE`, `ESP_MAIN_TASK_STACK_SIZE` | the long network lines |
| `ESP_WIFI_IRAM_OPT=n`, `ESP_WIFI_RX_IRAM_OPT=n`, `HEAP_PLACE_FUNCTION_INTO_FLASH`, `FREERTOS_PLACE_FUNCTIONS_INTO_FLASH` | internal RAM is needed by the panel's DMA buffers and the render task's stack |
| `ESP_WIFI_STATIC_RX_BUFFER_NUM`, `ESP_WIFI_RX_BA_WIN`, `ESP_WIFI_STATIC_TX_BUFFER_NUM`, `SPIRAM_TRY_ALLOCATE_WIFI_LWIP`, `MBEDTLS_EXTERNAL_MEM_ALLOC` | fewer or PSRAM buffers for WiFi, lwIP and mbedTLS, for the same reason |
| `SPIRAM_MALLOC_ALWAYSINTERNAL=0` (spec 294 AC-3) | a plain `malloc()` is taken from PSRAM first and from internal RAM only when PSRAM refuses. At 4096 every small allocation took internal RAM until it was full (19 bytes free with the portal up), and the WiFi driver's own requests for internal RAM, 128 to 336 bytes, were refused, so the access point answered no client. Requests that need internal RAM name it by capability and do not depend on the threshold |

### The tasks of core 1

The tasks line, printed once after WiFi first comes up, names every task pinned to core 1 and every task with no affinity. `tools/hil/board.json` lists what may be there:

| List | Task | Why it is on core 1 |
| --- | --- | --- |
| `core1_tasks` | `render` | the content loop |
| `core1_tasks` | `present` | the panel's flip task (spec 183), which waits for the DMA buffer flip beside the content loop |
| `core1_tasks` | `IDLE1` | FreeRTOS's idle task of core 1; every core has one |
| `core1_tasks` | `ipc1` | ESP-IDF's inter-processor call task of core 1; every core has one |
| `unpinned_tasks` | none | `sdkconfig.defaults` pins FreeRTOS's timer task, which would have no affinity, to core 0 |

The relay task (`main/tasks.h`), ESP-IDF's WiFi, `tcpip`, event loop and timer tasks are on core 0.

## Internal RAM with WiFi up (spec 444)

The panel's DMA buffers, the render task's stack (32768 bytes) and the WiFi driver take most of the ESP32-S3's internal RAM; what is left once WiFi is up is a few kilobytes. A task stack of 6144 bytes in internal RAM once stopped the portal's access point (`wifi start: ESP_ERR_NO_MEM`).

**Reading the margin.** Every status line carries `free_internal` and `min_internal` (above). The rig test `internal-ram` is the suite's last test: it reads the lowest `min_internal` of every boot of the run that had WiFi up, as a station (`net=wifi` or `net=up`) and as the portal's access point (`setup=portal`; a boot that showed the portal and then joined counts as a portal boot), and fails with `internal RAM under the floor: ...` when a mode's figure is under its floor. The floors are `expected.memory.station_min_internal` and `expected.memory.portal_min_internal` in `tools/hil/board.json`, 8192 bytes each: one more ordinary task stack must still leave WiFi starting. A floor is never lowered to make a run pass. The message of `internal-ram` in each `hil` result (`<mode> min_internal=<n> free_internal=<m> floor=<f> boots=<k>`) is where the current margin is read.

**Which stack may be in PSRAM** (`psram_stack` in `main/tasks.h`): a task whose stack never needs the cache off, that is (a) it never calls a flash API, reading or writing (NVS, the LittleFS volume, a partition), since the cache is off during a flash operation; (b) it is not on the render core; (c) it is not a pthread (`posix`); and (d) it never deletes itself. The control block stays in internal RAM.

**How such a task ends.** A plain `vTaskDelete` leaves the PSRAM stack and the control block allocated for the rest of the boot, and `vTaskDeleteWithCaps` called by the task on itself starts a helper task with an internal stack (and aborts when it cannot). So a task of the table with a PSRAM stack that ends signals that it is done and parks, and another task deletes it with `task_delete(spec, handle)`, which chooses the call from the table's entry. The DNS task works so: the task that ran the portal deletes it after taking its exit semaphore.

| Task | Stack bytes | Stack lives | Why |
|---|---|---|---|
| `status` | 5120 | PSRAM | formats and prints counters, no flash API, networking core, runs for the whole boot |
| `render` | 32768 | internal RAM | render core, and a pthread |
| `present` | 3072 | internal RAM | render core |
| `relay` | 12288 | internal RAM | stores what the backend sends in NVS (the timezone rule), and TLS handshakes run on it |
| `dns` | 4096 | PSRAM | only a socket, no flash API, deleted by the portal's task |
| `button` | 4096 | internal RAM | the factory reset's wipe runs on it |
| `dump` (test image) | 6144 | PSRAM | prints only, runs for the whole boot (spec 246) |

**A later change that needs internal RAM** reads the margin first (the last `internal-ram` message), and takes PSRAM by capability where the rule above allows.

## Sensitive paths

Code on a sensitive path (`agents/sensitive-paths.txt`) gets the security review after the firmware review, and a spec that changes it names the path in its interfaces and files section. New firmware code that uses WiFi, sockets, TLS, HTTP or the crypto library sits under a directory named `net`, `relay` or `provisioning`, which the list matches. The flat files `main/net.*` and `main/relay.*`, and the portable `pc_net*` and `pc_cbor*` of `components/panelator_core/`, are matched by name. The HIL harness, `tools/hil/`, is sensitive as a whole, since it handles the rig's WiFi passphrase and the stub's TLS key. A test (`tools/scheduler/test/profiles.test.ts`) fails when a source under `firmware/` that includes a network or TLS header is on no listed path.

## Host checks

`firmware/scripts/check-host.sh` needs `cmake`, a C compiler, `clang-tidy-18`, the Rust toolchain of `rust-toolchain.toml` (it builds the widgets and fixtures), Python 3 with venv support, and `clang-format` at exactly the release in `firmware/clang-format-version.txt`.

Install that release into a virtual environment outside the tracked sources. From the repository root:

```sh
python3 -m venv "$HOME/.cache/panelator-clang-format"
"$HOME/.cache/panelator-clang-format/bin/python" -m pip install "clang-format==$(cat firmware/clang-format-version.txt)"
export PATH="$HOME/.cache/panelator-clang-format/bin:$PATH"
firmware/scripts/check-host.sh
```

To format a file on purpose, in a shell with the same `PATH`:

```sh
firmware/scripts/clang-format.sh -i firmware/main/main.c
```

Two releases of the same major version, such as two 18.x patch releases, can format one file differently, so a local check could pass and CI fail. `firmware/scripts/clang-format.sh`, which the host check uses, therefore refuses any other release, including a system `clang-format-18`. On that error, run the commands above (they also replace a stale release in the environment) and check that `command -v clang-format` names the environment's binary. The check never downloads anything; installation is always this explicit step. CI installs from the same file. To move to another release, change `firmware/clang-format-version.txt`, reinstall, and let CI's `firmware-host` job validate the firmware's formatting with it.

It runs clang-format over every `.c`, `.h`, `.cpp` and `.hpp` (outside `build/`, `third_party/` and `managed_components/`), checks the generators of `test/host/CMakeLists.txt` (every generated file is carried by at most one target, or by one custom target that every other target naming it depends on, so that a parallel build runs each generator once; spec 287), builds `test/host/` with `-Wall -Wextra -Werror` and the address and undefined-behaviour sanitizers, runs clang-tidy over the portable components and their tests, and runs `ctest` (Unity, vendored under `test/host/third_party/unity/`). Logic goes in components that include no ESP-IDF header (`components/panelator_core/`), where this covers it; `main/` stays thin glue.

### Shared relay fixture coverage (spec 410)

`scripts/gen_fixture_tables.py` dispatches CBOR entries by `(schema, message_type)`, never by
filename prefix or a fallback codec. The generated index's `message_type` is the exact wire
tag: derived from accepted messages' serialized `type`, explicitly supplied by rejected
fixture definitions even when invalid bytes cannot be decoded. Non-relay entries omit it.
Missing, empty or non-string relay classification is an error; accepted metadata is checked
against its JSON twin's `type` before any type-specific fields, even for unsupported types.

The positive mapping covers backend `config_push`; `challenge`, `claim_code`, `claimed` and
`factory_reset`; `time`; `asset_begin`, `asset_chunk` and `asset_drop`; and board `hello`, `auth`
and `asset_result`. Every accepted and rejected backend CBOR entry of a supported type gets
one decoder row with its original expected error, and every accepted board CBOR entry of a
supported type gets one encoder row. Reordered entries are included. Rejected board entries
are not encoder inputs. Existing truncation, mutation, unknown-type and sanitizer tests remain.

Unmapped schema/type pairs get no row, accepted or rejected. The generator reports each
excluded CBOR filename, direction and tag on stderr in deterministic filename order, outside
the generated C; this currently includes widget reports and the deliberate unknown `telemetry`
fixture. Unsupported codecs cannot be expected to reproduce Rust's shape or limit errors.
Rust still checks every entry and the original expectations, without consulting this mapping.

A backend child adds its Rust variant and fixtures and regenerates the index without editing
firmware. A firmware child implementing a codec adds its mapping, table handler and tests at
the same time. Adding fixtures of a supported type needs no generator edit. Fixture payload
bytes, wire schemas and runtime unknown-type behaviour are unchanged by this classification.

## What the board prints

Once per boot, before any status line:

```
panelator boot sha=<commit> idf=<IDF version> flash_mb=<n> psram_mb=<n> reset=<reason>
```

then every 5 seconds:

```
panelator status sha=<commit> uptime_s=<n> resets=<n> free_heap=<bytes> free_psram=<bytes> frames=<n> late=<n> fps=<n.nn> frame_us_max=<n>
```

The line's last two fields (spec 444 AC-1) are ` free_internal=<bytes> min_internal=<bytes>`, after `relay_read_us_max`. `free_internal` is `heap_caps_get_free_size(MALLOC_CAP_INTERNAL)` less that of `MALLOC_CAP_RTCRAM`, 0 where the second is larger: the RTC heap is internal but not DMA-capable, and this is the quantity the portal's diagnostic line calls `internal`. `min_internal` is the same difference of `heap_caps_get_minimum_free_size`, the low-water mark since boot (the sum of each heap's own mark, so never above the lowest total free at one moment); it never rises within a boot. The status line's bound is `PC_STATUS_LINE_MAX` in `panelator_core.h` (960); `PC_LINE_MAX` (912) bounds every other line. A later field of the status line raises `PC_STATUS_LINE_MAX` and no other buffer.

`reset` is `poweron`, `ext`, `sw`, `panic`, `int_wdt`, `task_wdt`, `wdt`, `deepsleep`, `brownout`, `sdio`, `usb`, `jtag` or `unknown`. `resets` counts the unexpected resets (`panic`, `int_wdt`, `task_wdt`, `wdt`, `brownout`, `unknown`) since this image was flashed, kept in NVS (`diag`/`sha`, `diag`/`resets`); it is `-1` when NVS fails. `frames` counts presented frames since boot; `late` counts skipped deadlines since boot. `fps` is the frames presented in the status window divided by its monotonic duration, to two decimals using integer arithmetic. `frame_us_max` is the longest draw-through-present duration in microseconds in that window (not including the wait between frames; a present ends when `panel_present` returns, so a frame does not pay for its own flip). The first window starts at boot. If the panel did not start, these fields are `0`, `0`, `0.00`, `0`. The console is UART0 with USB Serial/JTAG as secondary output; the firmware reads no console input. Later work may add fields at the end of the status line, never reorder or remove one.

### The runtime's lines and status fields (spec 128)

```
panelator runtime wamr=<version> mode=<interp|aot> mem=<psram|internal> budget_us=<n> placements=<n>
panelator runtime error=<token>
panelator placement scene=<name> i=<n> module=<name> x=<n> y=<n> w=<n> h=<n> z=<n> opacity=<n> hz=<n> state=<running|error> detail=<token> [tick=<n>]
panelator frame scene=<name> tick=<n> sha256=<64 hex>
panelator conformance scenes=<n> frames=<n> errors=<n> ms=<n>
panelator budget budget_us=<n> ended_us=<n> result=<overrun|returned|error>
```

A placement's error tokens are `version`, `import`, `export`, `start`, `memory`, `declaration`, `load`, `trap` and `budget`. The status line ends with `frame_us_avg` (mean draw plus present since the previous line), `widgets_us_max` (longest one tick's widget calls), `compose_us_max` (longest composition), `overruns` (since boot) and `stopped` (live placements in error); all 0 with the pattern or before the loop. After them come `present_us_max=<n> flip_us_max=<n>` (spec 183, "The present path"), measured with the pattern and the widgets alike, and 0 when the panel did not start or before the first frame.

## The image carries Spleen

The image embeds the glyphs of Spleen 5x8 and 8x16 (release 2.3.0, Copyright (c) 2018-2026 Frederic Cambus, BSD 2-Clause; the licence is `sdk/conformance/fonts/LICENSE-spleen`), generated at build time from the BDF files there.

## The HIL workflow

`.github/workflows/hil.yml` tests the image on the board attached to the laptop's self-hosted runner. Its `build` job builds with `build.sh`; its `board` job runs the harness of `tools/hil/` and posts the check run `hil` with one `hil-result.json` (uploaded as the artifact `hil-result`).

- **On a pull request** that changes a path of the `paths` filter of `.github/workflows/hil.yml`, from this repository (the list names the sources of the image, of the relay stub and of the harness with its golden frames: besides `firmware/`, the harness's sources under `tools/hil/` other than its tests under `tools/hil/test/`, and the workflow, the relay and wire crates, the widgets, the widget SDK crate, the conformance suite and the Cargo and toolchain files listed there) (a fork's run never reaches the laptop): the build is flashed, the board is reset and the suite runs (`boot-banner`: the banner with the commit under test, 16 MB flash and 8 MB PSRAM, then a status line; `panel-boot`: the driver started with the expected board, geometry, settings, brightness and cores; `frame-rate`: two steady-state status windows at the configured content rate, with bounded draw/present time and skipped frames). The last-good image is then flashed back, so between runs the board runs `main`'s last passing image.
- **On a push to `main`**: the same; a passing run stores the flashed image as the last-good image.
- **On a schedule** (every six hours, and by `workflow_dispatch` with `soak`): a soak run reads one status line from the board without flashing, resetting or touching download mode. A run that reads no status line within 20 seconds fails and names the last-good image's commit as `board.firmware_sha`, so that the failure counts against that build's soak and the scheduler does not promote it (spec 421).
- **`workflow_dispatch` without `soak`** flashes the dispatched ref like a pull request (like `main` when the ref is `main`).

Outcomes: `pass` (the suite passed on a board that boots), `fail` (a test failed, or the image did not boot and the last-good image was restored, or no last-good image exists yet and download mode still answers), `absent` (no board found; nothing flashed), `bricked` (download mode could not be entered, or the image did not boot and the restore did not either).

Runs go one at a time: the one runner labelled `panelator-hil` runs one job at a time, and the harness holds `<cache>/board.lock` while it touches the port.

## The last-good image and the restore

The last-good image is in `$PANELATOR_HIL_CACHE/last-good/` (default `~/.cache/panelator-hil/last-good/`): the flashed files, their `flasher_args.json` and `commit.txt`. To put it back on the board by hand:

```sh
pnpm -F @panelator/hil run restore
```

It finds the board, takes the board lock (`<cache>/board.lock`) as a run does, reads the board's status line (up to 20 s), flashes the image, waits for the banner, prints the banner's commit and exits 0; otherwise it prints one line saying what failed (or that the lock was not free within its timeout, with nothing flashed) and exits 1. The same function is the harness's own restore.

### The soak reset count across flashes (spec 255)

Every flash writes over the board's `nvs` partition, where the firmware keeps its reset count, so the harness keeps the count of the last-good image off the board, in `<cache>/soak-count.json` (`$PANELATOR_HIL_CACHE`, default `~/.cache/panelator-hil`). A flashing run reads the board's status line before it flashes (up to 20 s, no reset), reports it in the result as `before: { firmware_sha, resets }`, and closes the count of the image on the board with what that line showed (-1 when no line arrived or it was of another commit). A passing `main` run of the `hil` check opens a new count at 0 for the image it stores, and every flash-back of the last-good image opens it again. A result's `resets` is then the unexpected resets since the image became the last-good image, across the flash-backs, and is -1 when not known. The restore command reads first as a run does, and `net-config` (which also erases the count) takes the lock and reads first when `soak-count.json` exists. Deleting `soak-count.json` by hand is safe: the count restarts at the next flash-back, and the scheduler keeps the largest count it has already read.

## What the runner and the board need

- The runner `adam-t480-hil`, registered for `adam26davidson/panelator` with the labels `self-hosted` and `panelator-hil`, running as a user that can run `docker` and open the serial device (group `uucp`), with Node on it. Nothing else: `esptool` and the serial reader run from the pinned image.
- The test board attached by its UART bridge port (labelled TTL, a CH34x bridge), `/dev/serial/by-id/usb-1a86_USB_Serial-if00-port0`, and left attached. **Do not attach an externally powered A2 to this rig.** With A2 on USB leave J4 disconnected and panel power off; firmware telemetry does not establish visible display operation. The harness reaches the board through the bridge only: reset and download mode are its DTR and RTS lines. `PANELATOR_HIL_PORT` overrides the port.
- The repository's fork pull request approval policy `all_external_contributors`, beside the workflow's own fork rule.

## Live scenes, calls and module lines, measurement runs (spec 191)

- The live scene (`PANELATOR_LIVE_SCENE`) is `firmware/scenes/<name>.json` when that file exists and the conformance suite's `sdk/conformance/scenes/<name>.json` otherwise; a name both directories hold is refused. Assets are always the suite's. `spike-plus5` (the three spike widgets and five more full-panel layers) lives in `firmware/scenes/`.
- After each status line the firmware prints, for each live placement, `panelator calls i=<n> module=<name> hz=<n> calls=<n> us_avg=<n> us_max=<n> overruns=<n> copy_us=<n> draw_us=<n> text_us=<n> image_us=<n>` (`us_avg` and `us_max` since the previous status line). The last four are spec 191 AC-16's profile, per-call means over the same calls as `us_avg`: the layer's copy, made by a call's first drawing import and not before a fill, and the time inside the drawing (fill, pixel, line, rect, circle), text and image imports. After the runtime line it prints `panelator module name=<name> sha256=<64 hex>` for each embedded module: the SHA-256 of the `.wasm` file the module was built from.
- The `hil` workflow's dispatch takes `scene` (default `spike`) and `budget_us` (default empty: the Kconfig default); `build.sh` reads them as `PANELATOR_LIVE_SCENE` and `PANELATOR_WIDGET_BUDGET_US`. The check is `hil` for the default mode, `spike` and no budget, else `hil-<mode>[-<scene>][-b<budget_us>]`, for example `hil-interp-spike-plus5-b16000`. Only a `hil` run stores a last-good image.

## Screens (spec 224)

The board runs the screen the backend sends it, and keeps running it with no backend.

- **The partition table** is `partitions.csv` (above). `storage` is mounted by `components/storage` at `/storage` in the main task before the render task starts (formatted and mounted once more when it does not mount); the line is `panelator storage state=<mounted|formatted> total=<bytes> used=<bytes>`, or `state=failed`. A failed storage never restarts the board: it runs as with no stored screen and stores nothing.
- **The store** (`pc_store.c`, portable) keeps the last applied screen as `screen.cbor`: the config push message, unchanged. A save writes `screen.tmp`, flushes, closes and renames it over `screen.cbor`, so a failure at any step leaves the old file; a leftover `screen.tmp` is removed by the next load or save. A file over 65536 bytes is invalid and left. Nothing else is written under `/storage` yet (`firmware-assets` adds files beside it).
- **The hello** is the first frame of every connection: `{"type", "firmware_version", "panel": {"width", "height"}}` by `pc_msg_encode_hello`, `firmware_version` being `0.0.0-dev+g<sha>` (the commit of the boot banner cut to 40 characters, until `firmware-release-workflow-and-signing`) and the panel the panel configuration's total width and height. A hello that cannot be sent closes the connection, which is retried as before.
- **The decoder** (`pc_cbor_msg.c`, portable, hand-written) reads a config push into a fixed `pc_screen_t` (at most 16 placements, as spec 227 has the wire hold, and `limit` for more; texts are pointers into the message) or returns a kind of spec 210 AC-6: `malformed`, `trailing-bytes`, `unknown-type`, `shape` or `limit`. It is tested against every applicable fixture of its supported message types in `schemas/product/fixtures/` (`scripts/gen_fixture_tables.py` writes the tables at host-build time) and under the sanitizers with every truncation, every single-byte change and 100,000 random inputs.
- **What the board refuses** is counted in `push_refused` and printed as `panelator screen source=push state=refused reason=<malformed|trailing-bytes|shape|limit|panel|placements|config-depth|pattern>`: a decode error, a screen laid out for another panel (the board neither clips nor scales), more than 16 placements (what the widget host runs), a placement whose config nests more than 64 objects and arrays deep (the config's root object counted as the first; the Config section of `docs/widget-abi.md` gives the counting), or any push with `PANELATOR_CONTENT=pattern`. A refusal never closes the connection, restarts the board or stops the picture: the backend sends the applied screen again after every hello. A refusal with `config-depth` prints, after its screen line, one more line, `panelator config scene=<scene> i=<index> error=config-depth max=64`: `scene` is `screen` for a pushed or a stored screen, as in the placement lines of an applied screen, `i` is the index, from 0, of the first placement whose config is too deep, and `max` is the bound. The line holds nothing of the config's content, and the refusal is counted once in `push_refused`, as every other. Frames that are no config push (a family this firmware does not know, and the relay stub's filler, a CBOR byte string) are counted in `rx_unknown` and printed nowhere.
- **Apply, then store.** The relay task hands the message to the render task through a one-place mailbox; the render task takes it between frames, destroys the running scene, creates the scene of the screen with the live scene's budgets and prints the placement lines (`scene=screen`). The relay task then saves the message and prints `panelator screen source=push state=applied placements=<n> bytes=<n> sha256=<hex> stored=<0|1>`; the screen runs either way. The same message again (same SHA-256) changes nothing (`state=unchanged`), and saves it when the running screen was not stored. When the scene cannot be created the line is `state=failed reason=memory` and the screen that ran before (from its kept bytes), else the live scene, runs again. After the content loop has started the render task opens no file.
- **Boot.** After the conformance run and before the content loop the board loads the store, decodes and checks it as a push and shows its scene first: `panelator screen source=boot state=<applied|none|refused>`. It needs no WiFi, no relay and no network configuration: a board with a stored screen renders it for as long as it is powered (the offline rule). With no file, an invalid one or `storage state=failed` it draws the live scene. A stored screen whose config is too deep is refused as a push is, with the line `panelator screen source=boot state=refused reason=config-depth` followed by the same config line, and the board then draws the live scene, as with every other stored screen it refuses.
- **The built-in widgets** are the rows of `pn_builtins`, written by `scripts/gen_tables.py` from each widget's `manifest.json` (today `panelator/clock` 0.1.0 and `panelator/image` 0.1.0): a placement names a widget by namespace, name and version, all of which must match. A placement no row matches is in error `missing`, draws nothing and the others run; its placement line says `detail=missing`. The build prints `panelator widget namespace=<ns> name=<name> version=<version> module=<name>` for each row.
- **The lines:** `panelator hello bytes=<n> version=<v> w=<n> h=<n>` (once per connection, after the frame is sent), the storage, screen, config and widget lines above, and the status line's new last fields, in this order: `screen=<live|config|pattern>`, `pushes=<n>`, `push_refused=<n>`, `rx_unknown=<n>`.
- **The time of day** is the board's clock ("The board's time" below), set from the relay's `time` message; there is no SNTP.
- **The tests:** host tests `messages`, `screen_store` and `screen_scene` (decoder and encoder against the fixtures, the store with injected failures, the screen as a scene, the compositor and the clock's golden frames); on the rig `screen-hello`, `screen-apply`, `screen-repush`, `screen-refused` and `screen-offline` after `spike-load` (`tools/README.md`). The harness erases `storage` wherever it flashes, so every run starts with no stored screen.
- **The provisioning tests (spec 235):** host tests `provisioning` (DNS reply, form reader, relay URL, page, the lines), `setup` (the choice, the screens, the button's state machine) and the codec's new variants in `messages`/`codec` against the fixtures; on the rig `identity-created`, `identity-kept`, `claim-code`, `reset-relay`, `claim-claimed` and `reset-button` after the screen tests (`tools/README.md`). The stub's `--challenge` options (`backend/crates/relay/README.md`) drive them.

## The test image: build options, the frame dump and the portal's diagnostic lines (spec 280)

Two variables of `build.sh`, read as `PANELATOR_RELAY_UP_RATE` is and refused before the build, naming the variable and the value, when they are neither unset, `0` nor `1`. `hil.yml`'s build job sets both to `1`; the default build sets neither, and its `sdkconfig` differs from before only by the lines `# CONFIG_PANELATOR_FRAME_DUMP is not set` and `# CONFIG_PANELATOR_PORTAL_DIAG is not set`.

- `PANELATOR_FRAME_DUMP` turns on the Kconfig option `PANELATOR_FRAME_DUMP`.
- `PANELATOR_PORTAL_DIAG` turns on the Kconfig option `PANELATOR_PORTAL_DIAG`.
- `PANELATOR_EXTRA_CA_FILE` (spec 309 AC-1) is a path to one PEM CA certificate (`basicConstraints` CA true, at most 2048 bytes), refused before the build otherwise. The image's certificate bundle then holds ESP-IDF's common list and that certificate. `hil.yml` sets it to `tools/hil/rig-ca.pem`, so the test image (and the rig's last-good image) trusts the rig's own CA; no release is built with it. Unset or empty, the `sdkconfig` is unchanged.

**The frame dump.** With the first option a task on core 0 (`main/frame_dump.c`) reads console lines. Given `panelator dump-frame`, the render task copies the next frame it presents into a PSRAM buffer (a copy only: no other call, no wait) and the task prints `panelator frame-dump id=<n> width=<w> height=<h> unix_ms=<ms> offset_s=<s> setup=<none|portal|code|claimed|reset> sha256=<64 hex> parts=<k>`, then `parts` lines `panelator frame-dump id=<n> part=<i> data=<base64>` of at most 192 characters (144 bytes of RGB, rows top to bottom). `unix_ms` and `offset_s` name the time the copied frame was drawn from, not the time of the copy: with the option, `wasm/pn_platform.c` records the last value its `time_unix_ms` and `time_utc_offset_s` functions returned to any placement since boot, and the render task reads the record in the frame it copies. A value no widget has asked for since boot is the platform's current one; both are 0 under a setup screen. A request while a dump prints is answered `panelator frame-dump state=busy`, a buffer that cannot be had `state=no-memory`; any other console line is ignored. The lines are formatted by `pc_format_frame_dump*` in `pc_lines.c` (host-tested). The task's stack and the dump's buffer are in PSRAM: with the stack in internal RAM the portal's access point had no memory to start. A dump may show the portal's password, the claim code and the board's name, as the panel does, which is why only the test image has it; without the option the image reads no console input and prints no such line.

**The portal's diagnostic lines.** With the second option, and only while the board's access point is up in a boot that started the portal, the image prints, inside a window that opens when the portal's one scan has returned and closes when the board leaves access point mode (`main/portal_diag.c`, `main/net.c`):

- `panelator portal-diag heap internal=<n> dma=<n> largest=<n>`, once when the window opens and once directly after every status line while it is open. `internal` is `heap_caps_get_free_size(MALLOC_CAP_INTERNAL)` less `heap_caps_get_free_size(MALLOC_CAP_RTCRAM)`, `dma` is `heap_caps_get_free_size(MALLOC_CAP_DMA)` and `largest` is `heap_caps_get_largest_free_block(MALLOC_CAP_DMA)`.
- `panelator portal-diag alloc refused=<n> min=<bytes> max=<bytes> caps=<8 hex>`, directly after a heap line, given the heap refused at least one allocation since the previous such line (since boot, for the first); otherwise nothing. The record starts in the first statement of `app_main` and is fed by ESP-IDF's failed-allocation callback (`heap_caps_register_failed_alloc_callback`), so it holds requests the heap refused altogether: a request met from PSRAM after internal RAM refused is not one. It keeps four static words (count, smallest and largest size asked for, the capability flags or-ed together), touched under one lock by whatever asked (the callback prints, allocates and waits for nothing), and the printing task takes and clears them together. Nothing is registered without the option.
- `panelator portal-diag client=<joined|left> aid=<n> stations=<n>` for each station the access point sees associate or leave (from the event handler `net.c` already registers; no address is printed).
- The WiFi driver's own warning and error lines (`W (<ms>) wifi:…`, `E (<ms>) wifi:…`): the log level of the tag `wifi`, which `net.c` sets to none at start, is warning from the window's opening until the first time the station is given a network to try (the portal's form is submitted), and none for the rest of the boot. It is never raised in a boot whose net line is `config=ok` and never to info, so spec 182 AC-3 holds.

The diagnostics create no task and no timer and allocate nothing from the heap. Both opening and periodic heap samples are printed by the existing status task: a task notification wakes its delay for the opening sample without moving the next periodic status deadline. The lines are formatted by `pc_format_portal_diag_*` in `pc_lines.c` (host-tested) and hold numbers and the two words only.

## Image assets (spec 376)

**Files under `/storage`.** `screen.cbor` is the stored screen. Each asset is one file `assets/<name>` (no extension; the
name is 1 to 64 bytes of `[a-z0-9-]`, so LittleFS's 64-byte file names hold it). The file is a 16-byte header (the magic `PNA1`, then width,
height and frame count as little-endian 32-bit values) and then the raw RGB888 frames. A file is written under
`assets/../asset.tmp`, flushed, closed and renamed, so a failure at any step leaves no file of that name. Everything is
at most one directory deep, so the factory reset's wipe removes it with the rest.

**Limits** (`pc_asset_store.h`, equal to the wire crate's constants, checked by `backend/crates/wire/tests/board_limits.rs`):
3000000 bytes an asset, 3500000 bytes in all (the budget), 512 frames, 64 assets held, chunks of 16384 bytes.

**Boot.** Before the stored screen's scene is created the board removes a leftover `asset.tmp` and every entry of `assets/`
that is not a whole asset (bad name, bad header, or a length that is not the header's), keeps the rest in byte order of
their names while they are at most 64 and within the budget, and removes the others. It prints
`panelator assets source=boot count=<n> bytes=<n> removed=<n>`, or `panelator assets source=boot state=off` when storage
failed. Frames are loaded into PSRAM, so the render task opens no file once it draws and a reboot with no network draws the
same picture.

**Receiving.** With storage mounted, widget content and `PANELATOR_RELAY_MAX_DOWN` at least 16448 the hello has `assets`
(`name`, `bytes`, by byte order of name; an empty list when none is held), and the backend then sends `asset_begin`,
`asset_chunk` and `asset_drop`. A begin discards an incomplete asset and removes a held asset of the same name; it is refused
with `no_space` at once when the budget, the count of 64 or memory has no room. Memory that a dropped or replaced asset
held is free only after the render task has let go of its table, at its next frame; a begin whose memory cannot be had
waits for that hand-back, for at most 250 ms, and tries once more before it refuses. A chunk is taken only at the offset of the
bytes received so far and within `bytes`; any other chunk of an open asset discards it with `corrupt`. A chunk with no asset open is
ignored and counted. When `bytes` have arrived the SHA-256 is compared: unequal is `corrupt`, equal is stored and the result
is `stored` (`failed` when a file step fails). A drop removes each held name. The end of the connection discards an incomplete
asset with no result. Exactly one `asset_result` (`stored`, `no_space`, `corrupt` or `failed`) is sent for each begin the board
refuses and each asset it completes or finds corrupt. No asset message closes the connection or stops the picture.

**Lines.** `panelator asset name=<name> result=<result> bytes=<n>`, `panelator asset-drop names=<n> removed=<n>`; a message
that does not decode is counted in `msg_refused` and printed as a refused message (no result).

**Drawing.** The relay task publishes an immutable table of the held assets; the render task takes it between two frames and gives it to
the running screen's placements without creating the scene again, so `draw_image` of a name returns 0, -1 or -2 by the ABI
document for that frame's table, also when the next config push is `unchanged`. A screen that names a missing asset still applies.
The image built with `CONFIG_PANELATOR_FRAME_DUMP` alone has the built-in row `panelator-test` / `spike-image` / `0.1.0`, whose
config `{"asset":"<name>"}` names the asset it blits.

**Tests.** Host tests: `test_asset_store.c`, `test_asset_receiver.c`, the decoder and encoder cases of `test_codec.c` and
`test_messages.c` against the asset fixtures, and `test_screen_scene.c` (an asset table changing between frames). On the rig:
`asset-store`, `asset-offline`, `asset-no-space` and `asset-drop` (`tools/README.md`).

## The board's time (spec 247)

- **The clock.** `components/panelator_core/pc_clock.c`: until a `time` message arrives the board's wall clock is the monotonic timer (`esp_timer_get_time()`) divided by 1000, so `time_unix_ms` counts from 0 at boot; the clock is *unset*. A `time` message sets it to its `unix_ms` at the instant the relay task decoded it, and it runs on from there on the monotonic timer, through a lost connection, and is *set* for the rest of the boot. Each later `time` sets it again, forward or back. Every scene the board shows (a stored or pushed screen or the live scene) reads it; only the conformance run keeps its scenes' fixed values. Setting the clock never makes a widget call due or skips one, which stay on the monotonic timer and the tick. The clock is written by the relay task and read by the render and status tasks under a critical section that holds no call (`main/board_time.c`).
- **The rule.** `time` carries the board's IANA zone name and its POSIX TZ rule (RFC 9636 section 3.3 form: `std offset [dst [offset] ,start[/time],end[/time]]`, `Jn`, `n` and `Mm.w.d` dates, times up to 167 hours). A portable parser and evaluator (`pc_tz.c`) give the offset in effect at any UTC time, tested on the host against the tz database's offsets for ten zones across their 2026 to 2028 transitions (`test/host/fixtures/tz-offsets.json`, which the backend's tests also check against its own tz module). A `dst` without transition rules is refused. `time_utc_offset_s` is the stored rule's offset at the clock's time (0 with no stored rule).
- **The stored rule.** The relay task parses the rule of each `time` and keeps it, with its zone name, in NVS namespace `time` (keys `rule`, `zone`, written together and committed once). A rule that parses and equals the stored one with the same zone writes nothing (`tz source=relay state=unchanged`); a new one is stored (`stored`, or `store-failed` when NVS failed, the rule still in force until reset); one that does not parse leaves the stored rule in RAM and in NVS as it is (`refused`), and the time is still taken. At boot, before the content loop draws its first frame, the rule is read: `tz source=boot state=loaded|none|refused|failed`. The wipe erases namespace `time`.
- **The lines** are `time unix_ms=<n> zone=<name> first=<1|0>` (`first=1` when the message set the clock for the first time in this boot), the two `tz` lines and the status fields above, all written by portable formatters (`pc_time_lines.c`) into the relay task's own line buffer; a `time` that does not decode is counted in `msg_refused` and printed as `message type=time state=refused reason=<kind>`, changes neither clock nor rule and never closes the connection.
- **The tests.** On the rig, after `reset-button`: `time-set` (the board takes the time the stub sends with `--push-screen` and `--time`, the clock screen runs on it with the rule's offset), `time-rule` (a rule whose daylight time starts a minute ahead: the offset follows it, and the rule is loaded again after a reset with the clock unset) and `time-cert-dates` (with the clock set past the stub's certificate's `notAfter` every attempt is refused as `cert`; a reset makes the first connection acceptable; a valid certificate is accepted again). The stub's `--time` options are in `backend/crates/relay/README.md`; in milestone 2 the rig's peer is the stub.
