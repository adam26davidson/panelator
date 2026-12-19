# Firmware panel driver — spec 123, issue #429

## Implementation

Continued the earlier attempt on PR #566, which had committed T1–T5. Added the board/panel/task/console documentation (T6), completed verification and recorded the measurements below (T7). All fourteen HUB75 pins are checked against the carrier README. Panel dimensions and settings come from Kconfig through one function. The portable component owns configuration validation, RGB888 framebuffer operations, the test pattern, pacing and console formatting; host tests exercise the three specified geometries and tiny buffers under ASan/UBSan. The driver glue and task creation each have one entry point.

The library is **ESP32-HUB75-MatrixPanel-DMA release 3.1.3**, pinned to tag commit `4f0cb20b727cc5780857be44a80a8e2b379a0e45` (confirmed with `git ls-remote`). No fallback release was needed. `dependencies.lock` is the component manager's output from the pinned build container, not a hand-written lock. The library is built without Adafruit GFX. Reading its `begin()` confirmed that it resets both buffers before starting DMA; the glue applies brightness 15 before any lit frame is presented.

## The failed measurements and their fixes

The previous attempt's HIL on `b03a145ea56660e1a6cd0dcb2123dddf4c985d92` passed boot and panel configuration but failed frame rate at about 42.8 fps and 23,127 µs maximum draw/present time. The glue waited a full DMA sweep after each flip even though the pinned S3 backend already blocks on a semaphore until the new chain's EOF proves the old buffer is no longer read. Removed that redundant wait, without weakening HIL or changing the configured clock, brightness, depth or refresh request.

That restored 60 Hz, but worst draw/present time was 17,229 µs, above one content period. Temporary draw/present diagnostics (subsequently removed) identified the hot path. Replaced per-pixel three-byte libc comparisons/copies with explicit bytes, clipped pattern rectangles once rather than per pixel, used memset for equal-channel fills, and constructed ramp rows once then copied them vertically. The RGB framebuffer now prefers internal RAM (with PSRAM fallback), like the driver's two RGB shadow buffers. It still allocates only once, and content still draws exclusively into that framebuffer. Existing host pixel, determinism, power-bound and tiny-size sanitizer tests continued to pass after each optimization. HIL's configured limits were not changed.

These measurements leave little worst-frame headroom: the compositor/runtime child must measure its actual workload rather than assuming a generous remaining budget. The driver handover wait is included in `frame_us_max`, as required.

## Local verification in this resumed run

Commands actually run:

- `pnpm test`, most recent complete run:
  ```text
  Test Files  106 passed (106)
       Tests  2149 passed (2149)
    Duration  473.68s
  ```
  An initial attempt was stopped by a 120-second command timeout; subsequent complete runs passed. Earlier complete runs also reported 106 files / 2149 tests passed.
- `firmware/scripts/check-host.sh`, after the final source change:
  ```text
  100% tests passed out of 2
  Total Test time (real) =   0.29 sec
  check-host: ok
  ```
  This includes clang-format-18, clang-tidy-18, and host Unity tests under address/undefined-behaviour sanitizers. The existing user-local clang 18 tools and system CMake were available; no installation or alternative ESP-IDF was used.
- `PANELATOR_COMMIT=$(git rev-parse HEAD) firmware/scripts/build.sh`:
  ```text
  Project build complete. To flash, run:
  ```
  Docker used the image already pinned in `firmware/idf-image.txt`. A first invocation without `PANELATOR_COMMIT` failed because the worktree's external `.git` is not mounted into the container (`Cannot tell which commit this is`); subsequent invocations supplied the commit as documented and passed. No flash command printed by the build was executed locally.
- `pnpm -F @panelator/hil typecheck`: `tsc --noEmit -p tsconfig.json`, exit 0.

## HIL measurement on the implementation PR's head

At collection, PR #566's head was **`e95a6f64a057ad964ec8ff8802f7877d954791fc`**. The `hil` check concluded **success**:

- Check: https://github.com/adam26davidson/panelator/runs/144878465363
- Workflow: https://github.com/adam26davidson/panelator/actions/runs/47284324171
- `boot-banner: pass`, `panel-boot: pass`, `frame-rate: pass`.

The check's result JSON (`output.text`, including the serial log) supplied these exact lines. The first status line covers start-up and is set aside; the following two are the lines judged by `frame-rate`:

```text
panelator panel board=devkit_carrier_a1 w=128 h=64 chain=1 scan=32 driver=fm6126a clk_hz=8000000 depth=8 refresh_hz=102 brightness=15 content_hz=60 render_core=1 net_core=0
panelator status sha=e95a6f64a057ad964ec8ff8802f7877d954791fc uptime_s=0 resets=0 free_heap=8537715 free_psram=8386156 frames=0 late=0 fps=0.00 frame_us_max=0
panelator status sha=e95a6f64a057ad964ec8ff8802f7877d954791fc uptime_s=5 resets=0 free_heap=8542163 free_psram=8386156 frames=302 late=0 fps=60.19 frame_us_max=16576
panelator status sha=e95a6f64a057ad964ec8ff8802f7877d954791fc uptime_s=10 resets=0 free_heap=8542163 free_psram=8386156 frames=601 late=0 fps=59.80 frame_us_max=16591
```

*Note added 2026-12-19 (issue #660, spec 312):* in the panel line above, `clk_hz=8000000` was the requested clock and `refresh_hz=102` was computed from it. The panel ran at 10 MHz and about 128 Hz.

This documentation commit follows that measured source head; the final-head checks are linked in the PR description. The CI `test` check is also awaited there, not inferred from a local build.

**The run read the console and no one saw the panel.** Only the workflow touched the board; this session did not flash it, reset it or open its serial port. These checks establish that the driver started with the configured values, that the picture handed to it is the pattern (on the host), and that the loop holds its rate (on the board); they do not establish that the LEDs show the pattern. No camera, framebuffer readback or human visual result is claimed.
