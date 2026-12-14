# 259. The HIL flasher takes its timeouts from `tools/hil/board.json`

Status: written 2026-12-14 from the delivery-system design for issue #513 (a
finding from the review of PR #492). Amends
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md)
AC-17 (the real flasher's chip query and flashes are bounded by the
configured `download_mode` and `flash` timeouts). Spec 106 is built (issue
#428 is closed), so the mark is plain and applies when this spec is built.
*(agent's call)*
Class: tooling. Domain: automation (sensitive path `tools/hil/`,
process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": firmware PRs wait on the board's
tests); [spec 106](../106-firmware-project-and-hil/spec.md) AC-12 (step 2,
download mode is the flasher's chip query), AC-17 (the real flasher runs
`esptool` from the pinned image) and section 7 (`board.json` holds the
harness's timeouts); [ADR 0013](../../docs/decisions/0013-test-board-gate-before-firmware.md)
(the harness is the firmware's own verification).

## 1. Goal

`tools/hil/board.json` holds the harness's timeouts (spec 106 section 7;
`tools/README.md`: "Expectations and timeouts live in `tools/hil/board.json`").
Two of them have no effect today. `timeouts_s.download_mode` (60) and
`timeouts_s.flash` (300) are declared in `BoardConfig` (`tools/hil/src/config.ts`)
and read by nothing: `dockerFlasher` in `tools/hil/src/docker.ts` takes its
timeouts from a default argument `{ query: 60, flash: 300 }`, and
`dockerHardware` calls it with none. The values happen to match, so the
harness behaves as configured until someone edits the file; then a longer
flash (a bigger image, a slower bridge) is still killed at 300 s, and a
shorter chip query bound is silently ignored.

The issue offers two fixes: pass the configuration in, or remove the two keys.
This spec passes it in *(agent's call)*: the file is documented as the place
the timeouts live, every other harness timeout is read from it, and the flash
time is the one most likely to need changing on the rig (it grows with the
image and with the USB bridge's speed). Removing the keys would leave the
flasher the only part of the harness with timeouts outside the configuration.

After this spec, the real flasher bounds its chip query by
`timeouts_s.download_mode` seconds and each of its flashing commands (the
image flash, the `storage` erase, and the single-image write of `net-config`
and of the network configuration) by `timeouts_s.flash` seconds, and the
flasher has no timeout constants of its own.

## 2. Out of scope

- Any other timeout of `board.json`, or any value in it: both stay as they
  are (60 and 300).
- Validating `board.json` (types, ranges): `loadConfig` stays a plain parse.
- The serial reader's own bound (`dockerSerial`'s `maxSeconds`) and the NVS
  generator's timeout (`dockerNvs`): neither has a `board.json` key, and the
  issue does not name them.
- What the harness does when a chip query or flash times out (spec 106
  AC-12, AC-13): a killed command is a failed one, as today.
- The workflow file `.github/workflows/hil.yml`: nothing in it changes.

## 3. Acceptance criteria

- AC-1. **The flasher is given its timeouts.** Given
  `dockerFlasher(image, timeouts, exec, resolveDevice)` with `timeouts`
  `{ download_mode: D, flash: F }` (the two keys of `timeouts_s`, in seconds),
  when `chipQuery` runs, then the `exec` it calls is given `D * 1000` ms; when
  `flash` runs, then the `storage` erase (when the image's partition table
  has a `storage` partition) and the flash are each given `F * 1000` ms; when
  `writeImage` runs, then its `exec` is given `F * 1000` ms. `timeouts` is a
  required parameter, the second; `exec` and `resolveDevice` keep their
  defaults (`dockerExec`, the by-id link's real path) and follow it. The
  function has no default timeouts and no numeric timeout literal.
- AC-2. **The hardware passes them on.** Given
  `dockerHardware(env, timeouts, exec)` with `timeouts` as in AC-1 and `exec`
  defaulting to `dockerExec`, then the `flasher` it returns is
  `dockerFlasher(imageName(), timeouts, exec)`: its chip query and flashes
  are bounded as AC-1 says. `exec` is used for the flasher only; the serial
  reader and the NVS generator are built as today.
- AC-3. **The command reads them from `board.json`.** Given `cli.ts` run as
  the entry point (`node tools/hil/src/cli.ts ...`), then it builds its
  hardware with `dockerHardware(process.env, loadConfig().timeouts_s)`, so an
  edit to `timeouts_s.download_mode` or `timeouts_s.flash` in
  `tools/hil/board.json` changes the bound of the next run's chip query or
  flashes, for every command that uses the flasher (`run`, `restore`,
  `net-config`). Given `board.json` cannot be read or parsed there, then the
  command prints the error's message on stdout and exits 2, as `main` does
  for a configuration it cannot load, and runs nothing.
- AC-4. **No flasher bound outside `board.json`.** Given
  `tools/hil/src/docker.ts` after this spec, then no expression in
  `dockerFlasher` or `dockerHardware` gives a timeout other than one derived
  from the `timeouts` parameter (no `60`, `300`, `60_000` or `300_000` bound
  of a chip query or flash remains). `BoardConfig.timeouts_s` keeps both keys
  with their types, and `board.json` keeps both values.

## 4. Interfaces and files

- `tools/hil/src/docker.ts`: `dockerFlasher(image: string, timeouts:
  FlasherTimeouts, exec?: Exec, resolveDevice?: (p: string) => string)` and
  `dockerHardware(env, timeouts: FlasherTimeouts, exec?: Exec)`, where
  `FlasherTimeouts` is `Pick<BoardConfig["timeouts_s"], "download_mode" |
  "flash">` (exported from `docker.ts` or written inline).
- `tools/hil/src/cli.ts`: the entry block loads `board.json` with
  `loadConfig()` inside a `try` and passes `timeouts_s` to `dockerHardware`
  (AC-3).
- `tools/hil/test/docker.test.ts`: the existing calls of `dockerFlasher` gain
  the `timeouts` argument; the tests of section 5.
- The whole change lies under `tools/hil/`, a sensitive path: `tools/hil/`.
  No other file changes; `tools/hil/board.json` and
  `tools/hil/src/config.ts` keep their contents.

## 5. Verification

- `pnpm test` passes, with these tests in `tools/hil/test/docker.test.ts`,
  each with a recording `exec` that keeps the `timeoutMs` of every call and
  timeouts unlike the old constants (`{ download_mode: 7, flash: 11 }`):
  - AC-1: `chipQuery` is called with 7000; `flash` of a build whose partition
    table has a `storage` partition (the file's existing `tableWithStorage`)
    calls `exec` twice, the erase and the flash, both with 11000; `flash` of
    a build without one calls it once with 11000; `writeImage` is called with
    11000.
  - AC-2: `dockerHardware({}, { download_mode: 7, flash: 11 }, exec)` with the
    recording `exec`, whose `chipQuery` on a path that exists (`/dev/null`)
    calls `exec` with 7000.
  - AC-4: the AC-1 and AC-2 tests, whose 7 and 11 differ from every old
    constant, fail while any chip query or flash is still bounded by one.
    The typecheck (`pnpm -F @panelator/hil typecheck`) passes, so no caller
    is left without the new argument.
- AC-3 is checked by reading `cli.ts`'s entry block in the review; it runs
  only with Docker and a board.

## 6. Open decisions

None.
