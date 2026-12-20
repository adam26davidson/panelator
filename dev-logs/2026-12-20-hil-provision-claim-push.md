# 2026-12-20: `provision-claim-push` on the rig (spec 309, issue #1222)

## The first full run

- Pull request: #1415.
- Run: `hil` run 50587000128, tested head `d59bb35582933d7c02101db5c963393ae01b2fdd` (an earlier head of this pull request).
- Result: the run's outcome is `pass`; `provision-claim-push` says `pass`, not `skip`, and every earlier test of the
  suite (29 of them) says `pass`.
- Frame compared: 128x64, `unix_ms` 1797746645295, `offset_s` 0, `sha256`
  `14aca5a7ab37ebb7e1ed04dbff44f91a66a5850bac0a2ad1c0d0a1e78b41036f`, equal to the reference host's. The rig has no panel,
  so this is the frame the firmware composed, read over USB by the frame dump.

### Time of each step

| Step | Time |
| --- | --- |
| `rig-ca` | 93 ms |
| `backend` | 6153 ms |
| `boot` | 18539 ms |
| `hold` | 11024 ms |
| `dump` | 4719 ms |
| `qr` | 246 ms |
| `not-tried` | 61 ms |
| `scan` | 177 ms |
| `join` | 6491 ms |
| `address` | 74 ms |
| `page` | 29 ms |
| `redirect` | 27 ms |
| `submit` | 10366 ms |
| `connect` | 78 ms |
| `code` | 3871 ms |
| `login` | 70 ms |
| `claim` | 138 ms |
| `screen` | 5027 ms |
| `frame` | 5851 ms |
| `secret` | 0 ms |
| `cleanup` | 7324 ms |

## The board's lines, by step

These are the lines the test selected while each step ran, from its message in the run's `hil-result.json`. Addresses
are withheld. A frame dump's line stands for the dump, whose payload is not kept.

### `rig-ca`

No board output.

### `backend`

No board output.

### `boot`

```
panelator net config=ok host=<ip> port=8443 path=/relay-stub up_rate=5 up_size=64 max_down=65536 trust=ca
panelator boot sha=d59bb35582933d7c02101db5c963393ae01b2fdd idf=v5.5.6 flash_mb=16 psram_mb=8 reset=sw
panelator identity state=created key=003fd0e5cd8c8973
panelator screen source=boot state=none
panelator net config=missing
panelator portal state=up ssid=panelator-9ccd
```

### `hold`

```
panelator button state=held
panelator reset source=button nvs=ok storage=ok
```

### `dump`

```
frame dump setup=portal 128x64 (payload not kept)
```

### `qr`

No board output.

### `not-tried`

No board output.

### `scan`

No board output.

### `join`

```
panelator portal-diag client=joined aid=1 stations=1
```

### `address`

No board output.

### `page`

No board output.

### `redirect`

No board output.

### `submit`

```
panelator portal state=done
panelator net config=ok host=<ip> port=8443 path=/relay up_rate=0 up_size=64 max_down=65536 trust=bundle
```

### `connect`

```
panelator auth key=003fd0e5cd8c8973 bytes=209
panelator claim state=code
panelator setup screen=code
```

### `code`

```
frame dump setup=code 128x64 (payload not kept)
```

### `login`

No board output.

### `claim`

```
panelator claim state=claimed
panelator setup screen=claimed
```

### `screen`

```
panelator screen source=push state=applied placements=1 bytes=161 sha256=57d99bb18396200715e0eef8ffa2083a9ac54e0ba20b6ad9a6e584a97440f7cd stored=1
panelator setup screen=none
panelator status sha=d59bb35582933d7c02101db5c963393ae01b2fdd uptime_s=41 resets=0 free_heap=6730107 free_psram=6705168 frames=2061 late=39 fps=59.57 frame_us_max=58196 frame_us_avg=1714 widgets_us_max=987 compose_us_max=223 overruns=0 stopped=0 present_us_max=15713 flip_us_max=15593 net=up connects=1 rx=5 rx_bytes=340 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0 screen=config pushes=1 push_refused=0 rx_unknown=0 setup=none msg_refused=0 clock=set unix_s=1797746643 utc_offset_s=0
```

### `frame`

```
frame dump setup=none 128x64 (payload not kept)
```

### `secret`

No board output.

### `cleanup`

No board output.

## History: runs of the closed pull request #1390

The code here was ported from pull request #1390, which was closed unmerged. Its runs are history and are not proof
for this pull request. Two of them found defects outside this spec's code (AC-10); nothing was corrected, relaxed,
retried or skipped for them.

| Run | Head | What failed | Owner |
| --- | --- | --- | --- |
| 50564827325 | `a91b938e6c947fa66f84007ab1749ce8d5610927` | `submit`: no answer to the form. The board printed `portal state=done` and two `client=left` lines; the laptop followed the access point's channel switch and then lost its beacons. | spec 235 (AC-8) |
| 50560015675 | `fab0542c1fdb3e0b0c1d9e9dbb61272f4b611416` | `portal-screen`: no reset line after the button's wipe; the next boot said `reset=int_wdt`. `provision-claim-push` was skipped. | spec 235 (AC-12, AC-13) |

## Defects found by runs of this pull request

Two later runs failed in tests that run before `provision-claim-push`, which was skipped in both. Run 50587000128 above
passed every test. The defect is outside this spec's code (AC-10): nothing was corrected, relaxed, retried or skipped
for it.

**The board did not finish the reset button's wipe.** Owner: spec 235 (AC-12, AC-13).

| Run | Head as the run built it | Test | What the run showed |
| --- | --- | --- | --- |
| 50591611746 | `268b3440133301acb26d585acb54bfaabf655030` | `portal-screen` | `no reset source=button nvs=ok storage=ok line within 60 s`; the next boot said `reset=panic` |
| 50592547142 | `0debc15e290911e382234061725218d02b3019c5` | `reset-button` | `no reset source=button nvs=ok storage=ok line after the long hold within 60 s`; the boot line after the hold is in the part cut from the console, so its reset reason is not known |

The board's lines, the same in both runs from the hold on (the identity's key differs):

```
panelator button state=held
panelator setup screen=reset
panelator screen source=boot state=none
panelator identity state=created key=4524b3292ca699b2
panelator net config=missing
panelator portal state=up ssid=panelator-9ccd
panelator setup screen=portal
```

The wipe's `panelator reset` line is missing between the hold and the next boot's lines. The failure is not new with
this pull request: `hil` run 50513511950 of pull request #1351 (head `f89a087d`) failed `portal-screen` the same way,
with `reset=panic`. The cause is not established. A likely one, read from the source and not tested, is that the button
task's 4096-byte stack overflows: it and `wipe_all` each hold an 848-byte line buffer above the recursive removal of the
storage.
