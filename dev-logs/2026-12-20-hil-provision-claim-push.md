# 2026-12-20: `provision-claim-push` on the rig (spec 309, issue #1222)

## The first full run of this pull request (#1390)

Run 50557245359, on this pull request's head `fcb48cdc3ead98eb3d369fd953414f5dfdd0c636`: `hil: pass`, all 30 tests passed,
and the result says `provision-claim-push` is `pass`, not `skip`. Everything here is from that test's message in the run's
`hil-result` artifact. Commits made after that head are not covered by it; the pull request's `hil` check on its final head
judges them.

The frame compared: size 128x64, `unix_ms` 1797726351613, `offset_s` 0, `sha256`
`2976cd7aacd8a033016b4459e4d551cce2e6c6ec8f4917b05198736f14a96f1e`, equal to the test host's. The rig has no panel: the frame is the one the firmware composed, read over USB by
the frame dump. Nothing is checked by eye.

### Time of each step

| Step | ms |
| --- | --- |
| `rig-ca` | 31 |
| `backend` | 1852 |
| `boot` | 18609 |
| `hold` | 11019 |
| `dump` | 4725 |
| `qr` | 46 |
| `not-tried` | 24 |
| `scan` | 59 |
| `join` | 2166 |
| `address` | 32 |
| `page` | 28 |
| `redirect` | 19 |
| `submit` | 6790 |
| `connect` | 252 |
| `code` | 3866 |
| `login` | 22 |
| `claim` | 160 |
| `screen` | 3077 |
| `frame` | 5809 |
| `secret` | 1 |
| `cleanup` | 7209 |

### The board's lines of each step

As the message retained them; `<ip>` is where it withheld an address.

`boot`:

```
panelator net config=ok host=<ip> port=8443 path=/relay-stub up_rate=5 up_size=64 max_down=65536 trust=ca
panelator boot sha=fcb48cdc3ead98eb3d369fd953414f5dfdd0c636 idf=v5.5.6 flash_mb=16 psram_mb=8 reset=sw
panelator identity state=created key=dc0b427ea15de07f
panelator screen source=boot state=none
panelator net config=missing
panelator portal state=up ssid=panelator-9ccd
```

`hold`:

```
panelator button state=held
panelator reset source=button nvs=ok storage=ok
```

`dump`:

```
frame dump setup=portal 128x64 (payload not kept)
```

`join`:

```
panelator portal-diag client=joined aid=1 stations=1
```

`submit`:

```
panelator portal state=done
panelator net config=ok host=<ip> port=8443 path=/relay up_rate=0 up_size=64 max_down=65536 trust=bundle
```

`connect`:

```
panelator auth key=dc0b427ea15de07f bytes=209
panelator claim state=code
panelator setup screen=code
```

`code`:

```
frame dump setup=code 128x64 (payload not kept)
```

`claim`:

```
panelator claim state=claimed
panelator setup screen=claimed
```

`screen`:

```
panelator screen source=push state=applied placements=1 bytes=161 sha256=57d99bb18396200715e0eef8ffa2083a9ac54e0ba20b6ad9a6e584a97440f7cd stored=1
panelator setup screen=none
panelator status sha=fcb48cdc3ead98eb3d369fd953414f5dfdd0c636 uptime_s=31 resets=0 free_heap=6730099 free_psram=6705160 frames=1455 late=39 fps=59.72 frame_us_max=58629 frame_us_avg=1399 widgets_us_max=988 compose_us_max=224 overruns=0 stopped=0 present_us_max=15803 flip_us_max=15606 net=up connects=1 rx=5 rx_bytes=340 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0 screen=config pushes=1 push_refused=0 rx_unknown=0 setup=none msg_refused=0 clock=set unix_s=1797726350 utc_offset_s=0
```

`frame`:

```
frame dump setup=none 128x64 (payload not kept)
```

Steps that read no line of the board: `rig-ca`, `backend`, `qr`, `not-tried`, `scan`, `address`, `page`, `redirect`, `login`, `secret`, `cleanup`.

## History: runs of earlier pull requests (not this one's proof)

The code was first built in pull requests #1336 and #1371, both closed by the scheduler. Their runs are history only.
Since then the harness changed (the per-step lines of the message, the certificate files' modes, what a failure quotes).

- #1371: runs 50542081938 (head `a88a2749e71c86d68d27a9bae9ddd3fffc739fd1`, all 30 tests passed,
  `provision-claim-push` not skipped), 50548845663 (head `01a79190c17faece7fd816c4fd2dcae2b947e355`) and 50551666107 (head
  `b09d269e9ccd8e45bb5abce1010f8850d3811198`); the last two concluded `success`, and their test results were not read here.
- #1336: runs 50501898163, 50503639251, 50513050917, 50525929293 and 50534669330 passed, each with
  `provision-claim-push` passing. The three failed runs are under "Defects found".

## Checked on the runner's host without the board

- `rig-ca`: the key in `~/.config/panelator-hil/rig-ca/` is the committed certificate's.
- The backend runner with the real `panelator-backend` and Postgres in Docker, on loopback: `serve` listened with the
  checkout's `widgets/`, the email login signed in, a claim of an unknown code was refused as `not_found`, the account had
  no board, and nothing was left behind.
- `panelator-test-host run` drew a 128x64 frame of `tools/hil/screens/clock.json` with the `clock.wasm` of the firmware build.

The board's side (the form, the join, the claim, the push and the frame) is checked by the `hil` run only. These checks
were made in #1336's work, not repeated for this pull request.

## Defects found

### Run 50564827325 (head `a91b938e6c947fa66f84007ab1749ce8d5610927`): `submit` got no answer, a finding for spec 235 (AC-8)

A run of this pull request (#1390). `provision-claim-push: submit: the answer is not the connected page; answer=none done=yes
client=left x2`. The harness had waited 45 s for the answer. Its step times:

`rig-ca` 27 ms, `backend` 2371, `boot` 17916, `hold` 11018, `dump` 4724, `qr` 75, `not-tried` 25, `scan` 57, `join` 6312,
`address` 30, `page` 182, `redirect` 509, `submit` 45041, `cleanup` 4418.

The board took the form, joined the rig's network and saved. The run's console log holds, in this order:

```
panelator wifi state=up ip=<ip> rssi=-52
panelator portal-diag client=left aid=1 stations=0
panelator portal-diag client=left aid=1 stations=0
panelator portal-diag client=joined aid=1 stations=1
panelator setup screen=none
panelator portal state=done
panelator net config=ok host=<host> port=8443 path=/relay up_rate=0 up_size=64 max_down=65536 trust=bundle
```

It then connected, authenticated and showed a claim code. The laptop's own log (`wpa_supplicant`, local time):

| Time | Event |
| --- | --- |
| 02:56:29 | joined the access point, channel 1 (2412 MHz) |
| 02:56:31 | `STARTED-CHANNEL-SWITCH freq=2427`, `CHANNEL-SWITCH freq=2427` |
| 02:56:32 | `BEACON-LOSS`, `DISCONNECTED reason=4 locally_generated=1` |
| 02:56:39 | joined again on 2427 MHz (channel 4) |
| 02:56:40 | `BEACON-LOSS`, `DISCONNECTED reason=4 locally_generated=1` |

The laptop followed the announced move and lost the access point's beacons a second later. It was back only shortly before the
board stopped the access point, 3 seconds after answering (spec 235 AC-8), and the answer did not reach it. Why the beacons
were lost after the switch is not known from these logs. It is the lost client of spec 309 section 5, and the owner is spec 235
(AC-8). By AC-10 nothing is corrected here, and the step is not relaxed, retried or skipped. AC-7 (a) is not met in that run.
Earlier heads of this pull request passed `submit` in runs 50557245359, 50560901823 and 50563918646, so this happens now and then.

### Run 50560015675 (head `fab0542c1fdb3e0b0c1d9e9dbb61272f4b611416`): an interrupt watchdog reset during the button's wipe, a finding for spec 235

A run of this pull request (#1390). `portal-screen: no reset source=button nvs=ok storage=ok line within 60 s`; `portal-join`
and `provision-claim-push` were skipped after it, and every earlier test passed.

The board printed `button state=held` and `setup screen=reset`, and came back with a new identity and no network
configuration, so the wipe had begun. The boot after it, and its status line, say what ended it:

```
panelator boot sha=fab0542c1fdb3e0b0c1d9e9dbb61272f4b611416 idf=v5.5.6 flash_mb=16 psram_mb=8 reset=int_wdt
panelator identity state=created key=a83f80db2a8f4820
panelator net config=missing
```

`wipe_all` (`firmware/main/provisioning/wipe.c`) prints the reset line after its erasures, and the watchdog fired before it.
Why the watchdog fired is not known: the run's log is cut before that boot. This pull request changes neither the button
nor the wipe. The owner is spec 235 (AC-12 and AC-13, the reset); nothing is corrected here and no step is relaxed.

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

Three other passing runs of #1336 show the same two channel-switch events. In the failed run there is none: the access point moved
from channel 1 to channel 4 with the board's station, and the laptop stayed behind. The board sent its page to a client that
no longer heard it and stopped the access point 3 seconds later, as spec 235 AC-8 has it, before the laptop had found it
again. It is the case section 5 of spec 309 describes, a client that was lost. The board printed no `client=left`, because it
had not noticed either. The logs do not show whether the board did not announce the move or the laptop's adapter missed the
announcement.

A person's phone can lose the page the same way: the board is set up, and the phone shows no answer. The firmware and the
harness's code for the submission are the same in run 50525929293, which passed, so this happens now and then: once in the eight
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
