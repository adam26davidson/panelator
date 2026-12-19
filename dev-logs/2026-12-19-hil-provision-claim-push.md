# 2026-12-19: `provision-claim-push` on the rig (spec 309, issue #1222)

## The full run recorded: run 50534669330

`hil` run 50534669330, head `2812d79899dfa1856a181ee5cd56e5b2e39d2e54`: passed, all 30 tests, `provision-claim-push` among them (not
skipped). The run is of pull request #1336, the earlier pull request of this branch, which the scheduler closed. Its
commits were then applied to a newer `main` for the pull request that carries this log; the code this spec changes is
the same, and `tools/README.md` alone also holds what `main` added.

The first runs that passed the test were 50501898163 and 50503639251, on heads before the review's fixes.

### The time of each step

| Step | ms | Step | ms |
| --- | --- | --- | --- |
| `rig-ca` | 55 | `page` | 16 |
| `backend` | 4075 | `redirect` | 20 |
| `boot` | 19113 | `submit` | 8356 |
| `hold` | 11012 | `connect` | 341 |
| `dump` | 4730 | `code` | 3856 |
| `qr` | 78 | `login` | 27 |
| `not-tried` | 34 | `claim` | 158 |
| `scan` | 83 | `screen` | 2285 |
| `join` | 6317 | `frame` | 5810 |
| `address` | 40 | `secret` | 1 |
| | | `cleanup` | 755 |

### The board's lines

From the run's published console. Its middle is cut there, so no line of this test's hold (the BOOT button and the reset
it makes) is published; the lines begin with the boot the hold led to. `address`, `page` and `redirect` make the board
print no line. Frame dumps are withheld, and the portal's heap diagnostics are left out here.

`boot`, `hold`:

```
panelator identity state=created key=cee40b26b18e1223
panelator net config=missing
```

`dump`, `qr`:

```
panelator portal state=up ssid=panelator-9ccd
panelator setup screen=portal
panelator frame-dump id=1 (withheld)
```

`scan`, `join`:

```
panelator portal-diag client=joined aid=1 stations=1
```

`submit`:

```
panelator portal state=done
panelator net config=ok host=<host> port=8443 path=/relay up_rate=0 up_size=64 max_down=65536 trust=bundle
panelator setup screen=none
```

`connect`:

```
panelator relay state=connected attempt=1 ms=945
panelator auth key=cee40b26b18e1223 bytes=209
panelator claim state=code
panelator setup screen=code
```

`code`, `login` (the board prints nothing for the login):

```
panelator frame-dump id=2 (withheld)
```

`claim`:

```
panelator claim state=claimed
panelator setup screen=claimed
```

`screen`:

```
panelator setup screen=none
panelator screen source=push state=applied placements=1 bytes=161 sha256=57d99bb18396200715e0eef8ffa2083a9ac54e0ba20b6ad9a6e584a97440f7cd stored=1
panelator status sha=2812d79899dfa1856a181ee5cd56e5b2e39d2e54 uptime_s=36 resets=0 free_heap=6730107 free_psram=6705168 frames=1759 late=39 fps=59.53 frame_us_max=58717 frame_us_avg=1358 widgets_us_max=956 compose_us_max=219 overruns=0 stopped=0 present_us_max=15910 flip_us_max=15572 net=up connects=1 rx=5 rx_bytes=340 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0 screen=config pushes=1 push_refused=0 rx_unknown=0 setup=none msg_refused=0 clock=set unix_s=1797713665 utc_offset_s=0
```

`frame`:

```
panelator frame-dump id=3 (withheld)
```

### The frame compared

The board's frame equalled the test host's (`frame=equal`): 128x64, `unix_ms=1797713667849`, `offset_s=0`, `sha256`
`02a8aac62b8c890cc3fdf60cd23e83ac4f71655e2a754cb29d7386b61ab62849`.

The rig has no panel: this is the frame the firmware composed, read over USB by the frame dump. Nothing is checked by eye.

## Checked on the runner's host without the board

- `rig-ca`: the key in `~/.config/panelator-hil/rig-ca/` is the committed certificate's.
- The backend runner with the real `panelator-backend` and Postgres in Docker, on loopback: `serve` listened with the
  checkout's `widgets/`, the email login signed in, a claim of an unknown code was refused as `not_found`, the account had
  no board, and nothing was left behind.
- `panelator-test-host run` drew a 128x64 frame of `tools/hil/screens/clock.json` with the `clock.wasm` of the firmware build.

The board's side (the form, the join, the claim, the push and the frame) is checked by the `hil` run only.

Runs 50501898163 (head `41231311500f7a07c64f02fd8fdf9a87d86c97f3`), 50503639251, 50513050917 (head
`770020c54f2ceb550bff73fe010931f7cd40b552`), 50525929293 (head `283f26eaba6763406865f85121812e420b8ddf8f`) and 50534669330
passed, each with `provision-claim-push` passing. The three failed runs are below; the review's findings on the harness and `build.sh` came from
reading the code, not from a run.

## Defects found

### Run 50500509760 (head `04589ef9c9997e43be8572b275b3818616c5ac84`): `boot-banner` failed, a finding on the runner's host

`boot-banner: no boot banner within 30 s`. Every later test was skipped, `provision-claim-push` among them, and the
last-good image was flashed back, so this run says nothing about any criterion of spec 309's test.

The image did boot. The run's log holds its banner and, later in the same boot:

```
panelator identity state=loaded key=b8303ca14fd0341e
panelator net config=ok host=<host> port=8443 path=/relay-stub up_rate=5 up_size=64 max_down=65536 trust=ca
```

The harness did not have the banner within its 30 s, which start when it starts the serial reader's container. `boot-banner`
took 7.1 s in run 50466158295 (`main`) and 7.8 s in run 50439551124. The likely cause is that the reader's container was
slow to start on the runner's host; the log carries no times that would show it. It is not this spec's code, and no spec
owns it (AC-10, the rig's state): nothing is changed for it, and a later run of the unchanged check is the one that counts.

### Run 50526812863 (head `aa65e5331ea95e35eeabd575b813ed79faf07b92`): `submit` got no answer, a finding for spec 235 (AC-8)

`provision-claim-push: submit: the answer is not the connected page; answer=none done=yes client=left x0`. Every test before it
passed, `portal-join` among them. The harness had waited 45 s for the answer. Its step times:

`rig-ca` 32 ms, `backend` 2493, `boot` 18406, `hold` 11011, `dump` 4725, `qr` 39, `not-tried` 25, `scan` 54, `join` 6344, `address` 68,
`page` 32, `redirect` 69, `submit` 45024, `cleanup` 2461.

The board took the form, joined the rig's network, saved, and went on as far as the claim code:

```
panelator portal state=done
panelator net config=ok host=<host> port=8443 path=/relay up_rate=0 up_size=64 max_down=65536 trust=bundle
panelator relay state=connected attempt=1 ms=860
panelator auth key=352f5bf41a81d1e3 bytes=209
panelator claim state=code
panelator setup screen=code
```

So the submission worked and its answer was lost. The laptop's own log (`wpa_supplicant`, local time) shows where:

| | Passing run 50525929293 | Failed run 50526812863 |
| --- | --- | --- |
| joined the access point, channel 1 | 20:31:00.45 | 20:59:55.33 |
| after the form was sent | 20:31:01.68 `STARTED-CHANNEL-SWITCH freq=2427` | 20:59:57.51 `BEACON-LOSS` |
| | 20:31:02.14 `CHANNEL-SWITCH freq=2427` | 20:59:59.49 and 21:00:01.54 `BEACON-LOSS` |
| end of the connection | 20:31:06.59, the harness leaves | 21:00:01.65 `DISCONNECTED reason=4 locally_generated=1` |
| the access point seen again | | 21:00:05.90 on 2427 MHz (channel 4); it no longer answers |

The other three passing runs show the same two channel-switch events. In the failed run there is none: the access point moved
from channel 1 to channel 4 with the board's station, and the laptop stayed behind. The board sent its page to a client that
no longer heard it and stopped the access point 3 seconds later, as spec 235 AC-8 has it, before the laptop had found it
again. It is the case section 5 of spec 309 describes, a client that was lost. The board printed no `client=left`, because it
had not noticed either. The logs do not show whether the board did not announce the move or the laptop's adapter missed the
announcement.

A person's phone can lose the page the same way: the board is set up, and the phone shows no answer. The firmware and the
harness's code for the submission are the same in run 50525929293, which passed, so this happens now and then: once in the seven
runs that have reached `submit`. By AC-10 nothing is corrected here, and the step is not relaxed, retried or skipped. AC-7 (a) is
not met in that run, and the correction is an issue against spec 235.

### Run 50533595775 (head `7d7af4fb8c9d4e7453798a66769e80916fcb67d0`): `time-set` failed, a finding for spec 247

`time-set: no screen source=push state=applied line within 65 s`; `time-rule` and `time-cert-dates` were skipped after it.
Every other test passed, `provision-claim-push` among them.

The boot the harness read already had the test's screen stored (`screen source=boot state=applied ... stored=1`), so the
push was answered `screen source=push state=unchanged`, which the test does not accept. The likely cause is that the
board, still up, reached the stub `time-set` had just started and stored the screen before the harness's reset. The
screen is the same bytes as the one `provision-claim-push` applies, but `time-set` runs before that test and after the
run's factory reset. The test is spec 247's and this spec's pull request does not change what it does: nothing is
corrected here.
