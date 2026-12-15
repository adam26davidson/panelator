# Spec 246: the first runs of provision, claim, push a screen, see the frame (issue #446)

Built `specs/246-hil-provision-claim-push/spec.md` as revised on 2026-12-15: the test `provision-claim-push`
(`tools/hil/src/suite/provision-claim-push.ts`), the equipment it needs (`tools/hil/src/`) and the frame dump a test
image carries (`firmware/main/frame_dump.c`). No product behaviour changed.

**The full run does not pass yet (AC-11 is not met).** The test stops at the join: the board's access point does not
answer the laptop's authentication. That is outside this spec's code (see Findings), so no claim, screen or frame has
been reached on the rig.

## The run

`hil` run 49465387546, head `8a463444ea771a7f0f7981c0d1e5dac001c16561`, outcome `fail`. Every other test of the run
passed, the six provisioning tests among them. `provision-claim-push`:

| Step | Result |
| --- | --- |
| portal interface, rig CA, boot | passed |
| factory reset | passed: `reset source=button nvs=ok storage=ok`, `identity state=created`, `screen source=boot state=none`, `net config=missing`, `portal state=up ssid=panelator-9ccd` |
| portal screen | passed: a dump with `setup=portal` whose QR code gave the printed name and a password |
| backend | passed: Postgres and `panelator-backend serve` started, `login methods on: email` |
| join | the scan listed the access point; `nmcli connection up` failed |
| portal page and later | not reached |

The failure:

```
step join: join: nmcli connection up exited 4: Error: Connection activation failed: The Wi-Fi network could not be found
```

(The doubled `join:` is fixed after this run.) No step times are recorded: the harness prints them for a passing
test only. No frame was compared.

The runner's NetworkManager journal for `wlan1` in that window (local time, addresses left out) shows the laptop
finding the access point on 2412 MHz and the board never replying:

```
05:59:59 wpa_supplicant: wlan1: SME: Trying to authenticate (SSID='panelator-9ccd' freq=2412 MHz)
06:00:00 kernel: wlan1: send auth (try 3/3)
06:00:00 kernel: wlan1: authentication timed out
06:00:06 wpa_supplicant: CTRL-EVENT-SSID-TEMP-DISABLED ssid="panelator-9ccd" auth_failures=1 reason=CONN_FAILED
06:00:21 wpa_supplicant: CTRL-EVENT-SSID-TEMP-DISABLED ssid="panelator-9ccd" auth_failures=2 reason=CONN_FAILED
06:00:24 NetworkManager: device (wlan1): state change: config -> failed (reason 'ssid-not-found')
```

## The second run

`hil` run 49467869818, head `24a46a50178b1c4b026ceff69a45c035d6bb870c`, failed at the same step:

```
step join: nmcli connection up exited 4: Error: Connection activation failed: The Wi-Fi network could not be found
```

The journal shows the same as above: three authentications, each sent three times on 2412 MHz, none answered. The
portal-up status line has the same free internal RAM, 5647 bytes.

## The adapter is not ruled out

`wlan1` had joined no network before these runs that this work knows of. It is an RTL8822BU (`rtw88_8822bu`) on a
USB 3 link (5000 Mb/s), and its driver's `switch_usb_mode` parameter is described as there to avoid interference in
the 2.4 GHz band, where the board's access point is. So the laptop not being heard is a second possible cause. The
run's output cannot tell the two apart. Joining the portal of `main`'s image with another client (a phone) can.

## Free internal RAM

`free_heap` less `free_psram` of the status lines:

| Image | before WiFi | station up | portal up |
| --- | --- | --- | --- |
| `main` (runs 49377271028, 49284658912) | 73227 to 75519 | 14159 to 14867 | no status line |
| this run's test image | 72907 to 74959 | 14143 to 14179 | 5647 |

With the portal up about 5.6 KB is left, and the figure counts RTC fast memory, which the image adds to the heap
(`CONFIG_ESP_SYSTEM_ALLOW_RTC_FAST_MEM_AS_HEAP=y`) and which the WiFi driver's DMA buffers cannot use. The likely
cause is that the driver has no memory for its reply. That is an inference from these numbers, not something a
console line says.

The test image has 320 bytes less than `main` before WiFi starts (the dump task's control block and what reading the
console takes). Whether `main`'s portal accepts a client is not known: no test before this one joined the access
point (the six provisioning tests use the relay stub), and the stage that wrote this cannot flash the board.

## The earlier attempt's runs (pull request #1161)

- 49359455665: the dump task's stack in internal RAM; `wifi start: ESP_ERR_NO_MEM`, `portal state=failed step=wifi`.
  The stack is in PSRAM since.
- 49379467470 and 49383224364: BOOT was held into the boot that follows `reset-button`'s write-back. The test waits
  for that boot's `net config=` line since.
- A later run reached the join, without a scan and with no error text. The driver scans first and reports nmcli's
  error since.

## Checked without the board

- The backend runner against real Docker and Postgres on loopback (with a throwaway CA and a debug build of the
  backend): `listening`, the login link from the log, verify 200 with a session cookie, an empty board list, a claim
  of an unknown code 404, and no container left. The real test host drew the clock scene (128x64).
- Default build against `main`'s `firmware/` at the same `PANELATOR_COMMIT`: the `sdkconfig` differs by the one line
  `# CONFIG_PANELATOR_FRAME_DUMP is not set`, `sdkconfig.h` is equal, and `pn_platform.c.obj` has no symbol of the
  record or its reader.

## Findings

- The board's access point does not answer the laptop's authentication (above). The likely cause is the firmware's
  internal RAM with the portal up (spec 235, issue #444), not this spec's code; the adapter is the other possible
  cause. Reported as a finding of this stage. `provision-claim-push` cannot pass until it is fixed.
