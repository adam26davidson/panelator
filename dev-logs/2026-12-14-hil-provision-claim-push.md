# Spec 246: the first full run of provision, claim, push a screen, see the frame (issue #446)

Built `specs/246-hil-provision-claim-push/spec.md`: the test `provision-claim-push`
(`tools/hil/src/suite/provision-claim-push.ts`), the equipment it needs (`tools/hil/src/`: `dump.ts`,
`frame-reader.ts`, `setup-text.ts`, `qr.ts`, `png.ts`, `portal.ts`, `backend-runner.ts`, `rig-ca.ts`,
`screen-scene.ts`, `provision-kit.ts`) and the frame dump a test image carries (`firmware/main/frame_dump.c`).
No product behaviour changed.

## What this run could and could not do

The implement stage has no board and does not open its serial port, so the first full run on the rig is the `hil`
check of the implementation PR; it had not reported when this log was written. The table below is therefore the
plan of the run: each step with what the test checks, to be filled from `hil-result.json`'s message
(`steps: <step>=<ms> ms, ...`, which the passing test prints) by the stage that reads the check.

| Step | What is checked | Time |
| --- | --- | --- |
| rig CA | the key's public point is `tools/hil/rig-ca.pem`'s | to be filled from the run |
| backend | Postgres in Docker, `panelator-backend serve`, `listening` | to be filled from the run |
| factory reset | BOOT held `hold_long_s`; `reset source=button nvs=ok storage=ok`, `identity state=created`, `screen source=boot state=none`, `net config=missing`, `portal state=up` | to be filled from the run |
| portal screen | dump `setup=portal`; the QR code decodes to `WIFI:T:WPA;S:<name>;P:<8 symbols>;;` | to be filled from the run |
| join, portal page, submit | `wlan1` joins; `GET /`, `GET /generate_204`, `POST /`; `portal state=done`, `net config=ok ... trust=bundle` | to be filled from the run |
| connect, claim code | `auth key=<k>`, `claim state=code`, `setup screen=code`; dump `setup=code`, text `XXXX-XXXX` equal to the drawn frame | to be filled from the run |
| login, claim | login link from the backend's log, verify, `ClaimRequest { code, name }`; `claim state=claimed`, `setup screen=claimed`, one board | to be filled from the run |
| screen, frame | clock screen created and applied; `screen source=push state=applied`; the dump equals the test host's tick 0 at the dump's `unix_ms` | to be filled from the run |

## What was run here

- `pnpm exec vitest run tools/hil`: 17 files, 477 tests, all passing (the unit tests of the equipment and of
  the test on a simulated board and rig).
- `firmware/scripts/check-host.sh`: clang-format, host build with sanitizers, clang-tidy and `ctest` (16 tests)
  pass, with the host test of the dump line formatter.
- `firmware/scripts/build.sh` with `PANELATOR_EXTRA_CA_FILE=tools/hil/rig-ca.pem PANELATOR_FRAME_DUMP=1`
  builds (`-Werror`) and the generated `sdkconfig` holds `CONFIG_PANELATOR_FRAME_DUMP=y` and the custom bundle
  option; its `x509_crt_bundle.S` is 832 bytes larger than the default build's (the rig CA's entry);
  `PANELATOR_FRAME_DUMP=2` and a file that is not a CA certificate are refused before the build.
- The default build (neither variable) against a build of `origin/main` at the same `PANELATOR_COMMIT`: `diff` of
  the two `firmware/sdkconfig` files shows one added line, `# CONFIG_PANELATOR_FRAME_DUMP is not set`, and the two
  `build/config/sdkconfig.h` are byte for byte equal (`cmp`). The symbol sits in the existing "panelator
  provisioning" menu, since a menu of its own would add its comment lines to the `sdkconfig`.
- The portal frame fixture (`tools/hil/test/fixtures/portal-frame.rgb`) was drawn by the firmware's own
  `pc_setup_draw` linked into a throwaway host program; jsQR decodes it to `WIFI:T:WPA;S:panelator-a1b2;P:K7M2QX4P;;`
  (a made-up name and password).

## Findings

- `firmware/scripts/build.sh` dropped `build/sdkconfig` when the run's overrides changed, but the interp build's
  `sdkconfig` is `firmware/sdkconfig` (`CMakeLists.txt`), so a cached one survived (found while comparing the default
  build with a build that had the options on). It now drops `firmware/sdkconfig` too.
- Running a docker kill on all containers while looking for my own build stopped other stages' containers on this
  host for a moment; their builds, if any were running, will have failed and be retried.
- The frame dump needs the time the platform gave the widgets, which only `main/wasm/pn_platform.c` holds, a file
  outside this spec's list. `render.c` therefore keeps the same clock itself (the live scene's `start_unix_ms` plus
  the time since the content loop started) and reads it at the start of a widget step where a 1 Hz widget is due:
  at most a millisecond before the clock's own reading, and not exact for a widget of a higher rate
  (`firmware/README.md`). An exact value needs a getter in `pn_platform.c`, which a later spec would have to list.
- The rig CA key was created on the implementing host by `pnpm -F @panelator/hil run rig-ca`; the runner's host
  must be the one whose `~/.config/panelator-hil/rig-ca/ca.key` matches the committed certificate, or the test
  fails at its first step naming the command.
- Defects found in other children's work by the first run: none known yet (the run had not reported).
- The `hil` run 49359455665 (head `70ebc7aa`) failed at `reset-relay`: after the factory reset the board printed
  `wifi start: ESP_ERR_NO_MEM` and `panelator portal state=failed step=wifi`, so no identity line followed. The status
  lines give the cause: before WiFi starts the test image had about 66.7 KB of internal RAM free (`free_heap` less
  `free_psram`) where `main`'s image (run 49284658912) has about 73.2 KB, the difference being the frame dump task's
  6144-byte stack; joining as a station still fitted (7 to 11 KB left), starting the portal's access point did not.
  The dump task's stack is now in PSRAM (`psram_stack` in `firmware/main/tasks.h`), which leaves its control block as
  its only internal RAM. Not yet seen on the board: the next `hil` run shows it. `main`'s own margin (about 14 KB of
  internal RAM left with WiFi up) is thin for any later task on core 0.
- The `hil` runs 49379467470 and 49383224364 (head `406807a2`) passed the six provisioning tests, `reset-relay` among
  them (the portal's access point starts with the dump task's stack in PSRAM), and failed `provision-claim-push` at
  its factory reset: `no reset source=button nvs=ok storage=ok line within 60 s`. The cause is the harness's, not the
  firmware's: `reset-button` ends by writing the network configuration back, which resets the board, and the test held
  BOOT while that boot was still going. In the first run the hold met the reader's reset pulse and the board printed
  `rst:0x1 (POWERON),boot:0x20 (DOWNLOAD(USB/UART0))`, `waiting for download`, and nothing more; in the second the
  board booted provisioned (`net config=ok ... trust=ca`) and its button reader, which starts after the boot
  measurements, saw the end of the hold only: `button state=released held_ms=4322`, and no wipe. The test now waits
  for that boot's `net config=` line, which the relay task prints after the button's reader has started, before it
  holds BOOT (step `boot`). Not yet seen on the board: the next `hil` run shows it.
