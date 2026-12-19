# 2026-12-19: `provision-claim-push` on the rig (spec 309, issue #1222)

## The first full run of this pull request: not yet recorded (AC-12 unmet)

This pull request had no `hil` run when this was written: the stage that opened it does not wait for the checks of its own
push. AC-12 takes only a run of this pull request whose test result says `pass`, so **AC-12 is unmet** until a later stage
on it records one: the run's id, the tested head, every step's time, the `step <name>:` lines of its message (the hold's
and the reset's among them), and the compared frame's size, `unix_ms`, `offset_s` and `sha256`.

The rig has no panel: the frame compared is the one the firmware composed, read over USB by the frame dump. Nothing is
checked by eye.

## History: runs of earlier pull requests (not this one's proof)

The code was first built in pull requests #1336 and #1371, both closed by the scheduler. Their runs are history only.
Since then the harness changed (the per-step lines of the message, the certificate files' modes, what a failure quotes),
so none of them ran this code.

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
