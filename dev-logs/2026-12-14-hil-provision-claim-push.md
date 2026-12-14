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
  option; `PANELATOR_FRAME_DUMP=2` and a file that is not a CA certificate are refused before the build.
- The portal frame fixture (`tools/hil/test/fixtures/portal-frame.rgb`) was drawn by the firmware's own
  `pc_setup_draw` linked into a throwaway host program; jsQR decodes it to `WIFI:T:WPA;S:panelator-a1b2;P:K7M2QX4P;;`
  (a made-up name and password).

## Findings

- The frame dump needed the time the platform gave the widgets, which only `pn_platform.c` holds: it gained
  `pn_platform_last_time` (a file outside the plan's list, three lines).
- The rig CA key was created on the implementing host by `pnpm -F @panelator/hil run rig-ca`; the runner's host
  must be the one whose `~/.config/panelator-hil/rig-ca/ca.key` matches the committed certificate, or the test
  fails at its first step naming the command.
- Defects found in other children's work by the first run: none known yet (the run had not reported).
