# 2026-12-18 hil portal-screen (spec 280, issue #1220)

Run: `hil` run 50243855017, head `75f16816e3bbbccac64747d7f0c03ef4c67133af`
(the PR's head), conclusion success. `hil-result.json` of that run: all tests
pass, `portal-screen` passes with the attempt made (`join=failed`, not
`not-tried`). Every earlier test passes as before, including the three time
tests. Nothing below holds a password, code, link or address; the rig has no
panel, so the frame dump is the only evidence of the screen (no optical check).

## AC-6 steps (board lines, dump data withheld)

- (a) wait for the boot after `reset-button`'s write-back: `panelator net config=ok host=<ip> port=8443 path=/relay-stub up_rate=5 up_size=64 max_down=65536 trust=ca`.
- (b) hold: `panelator button state=held`, `panelator reset source=button nvs=ok storage=ok`, then the fresh boot `panelator boot sha=75f16816e3bbbccac64747d7f0c03ef4c67133af idf=v5.5.6 flash_mb=16 psram_mb=8 reset=sw`, `panelator identity state=created key=<key>`, `panelator screen source=boot state=none`, `panelator net config=missing`, `panelator portal state=up ssid=panelator-9ccd`.
- (c) frame dump: `setup=portal width=128 height=64 qr=ok` (name matches the printed one, password 8 Crockford symbols).
- (d) `panelator portal-diag heap internal=19 dma=19 largest=0` follows `portal state=up` (so `diag=on`).
- (e) `secret-check=ok`: no board line held the portal password or the rig's `psk`, no driver line held the rig's `ssid`.

## The attempt's message

```
portal ssid=panelator-9ccd qr=ok; adapter=joined chan=4; join=failed step=join (join: nmcli connection up exited 4: Error: Connection activation failed: The Wi-Fi network could not be found ...; seen signal=94 chan=1; kernel: wlan1: send auth to <mac> (try 1/3) | wlan1: send auth to <mac> (try 2/3) | wlan1: send auth to <mac> (try 3/3) | wlan1: authentication with <mac> timed out); board: client=joined x0 client=left x0; driver lines 12 (W (20591) wifi:m f auth | W (20701) wifi:m f auth | W (20811) wifi:m f auth); lowest internal=19 dma=19 largest=0; cause=board reason=driver: the adapter is heard on 2.4 GHz (channel 4) and the board's access point did not take it; the driver warned while the client tried
```

## Cause (README section 2's terms)

`cause=board`. The adapter joined the rig's network on 2.4 GHz (channel 4), so
cause (a) is excluded. The board's access point (listed at signal 94, channel 1)
never answered the three authentications, saw no client (`client=joined x0`), and
the WiFi driver warned `wifi:m f auth` twelve times while the client tried.
The memory lines show the cause: from the window's opening, and at every status
line after it, `internal=19 dma=19 largest=0`: the internal RAM the driver
needs is exhausted while the portal is up.

## AC-11 figures

- **D** (internal RAM the two test options take): first status line of the boot before WiFi (`uptime_s=0`, `net=off`): this run `free_heap=7127919 free_psram=7053448`, so 74471; `hil` run 50235245405 on `main` (head `387e42025ab508d27e749f46e93ff7524d22d541`, before this spec's merge): `free_heap=7135411 free_psram=7060268`, so 75143. **D = 75143 − 74471 = 672 bytes.** (At the `uptime_s=5` status: 73555 − 72787 = 768.)
- **M** (lowest `largest` of the run) = 0; lowest `internal` = 19, `dma` = 19.
- **(b) or (c)**: the driver's only lines are `wifi:m f auth` (and twelve of them): they report a shortage and give **no size** of a request. Per AC-11, (b) the frame dump's memory and (c) the firmware's portal both remain. D (672 bytes) is small beside what is missing only if the portal needs more than its 19 bytes, which the lines cannot decide. `portal-accepts-a-client` separates them first, as its brief provides (for example, by measuring the same boot's heap with the dump task's internal RAM accounted for, since D = 672 and M = 0 are the inputs).

## Findings outside this spec's code

- The portal's access point answers nothing and holds 19 bytes of internal RAM (largest block 0) from the opening of the portal on, in the test image; this is the join defect that `portal-accepts-a-client` corrects. This PR does not correct it.
- The first run's log lines `esp_littlefs: Corrupted dir pair ... mount failed (-84)` appear in the same boot; not caused by this spec.

## Spec 294: the reading before the correction (AC-2)

`hil` run 50297465649, head `148be1e4ece5dcffaf989241f179415ec4d7ec5f` of pull request #1288 (closed unmerged): the
diagnostic and `portal-join`, nothing of AC-3. Every test before `portal-join` passed as before. `portal-join` failed at
step `join` with `refused=20 min=128 max=336 caps=0000080c; lowest internal=19 dma=19 largest=0`, no `client=joined`
line, and `cause=board reason=driver`. Over the run's two portal boots the image printed fifteen `alloc` lines, each
after a heap line `internal=19 dma=19 largest=0`: `refused` from 1 to 5 a line, `min` from 128 to 336, `max` 336 in every
line but one (132), `caps=0000080c` in all.

Reading by spec 280 AC-11's rule: *M* = 0, *X* = 336, *D* = 672, so *X* ≤ *M* + *D* and **the reading is (b)**, the
frame dump's memory. It does not follow that the default image answers a client: its internal RAM is as full, and the
correction is AC-3's whichever the reading. The dump's memory is not touched, so *D* stays 672. No diagnostic-only push
was made and no reading repeated.

## Spec 294: what was corrected

- **AC-3, one setting.** `CONFIG_SPIRAM_MALLOC_ALWAYSINTERNAL` from 4096 to 0 in `firmware/sdkconfig.defaults`: plain
  allocations go to PSRAM first, and internal RAM is left to what asks for it by capability. In the runs of pull request
  #1288 the heap lines went from `internal=19 dma=19 largest=0` to `internal=9203 dma=9203 largest=8704`, with no
  refused allocation, and the client joined and was given an address. No other setting and nothing in `net.c` or the
  frame dump changed.
- **AC-11, the HTTP server's open hook.** With the setting alone, each of the two requests ended in the board's line
  `httpd: httpd_accept_conn: session creation failed` (with 8704 bytes free in one block): `on_open` read the dual-stack
  socket's local address, `::ffff:192.168.4.1`, as a plain IPv4 address and refused every connection. It now hands the
  family and the address bytes to `pc_ap_serves`, which serves the access point's address in either form and nothing
  else.

## Spec 294: the run (AC-9)

**Not yet written up.** No `hil` run of a head of this pull request had reported when this was written, so the passing
run's id and head, `portal-join`'s message, the lowest `internal` and `largest` of the window and the "after" memory
numbers are still to be added by a later stage run.

Before, from run 50257844366 on `main` (head `49f4c99f`), `free_heap` less `free_psram`: 16835 bytes in the `frame-rate`
baseline (6494547 − 6477712) and 12991 bytes at `spike-load`'s lowest (6462623 − 6449632).

For orientation only, and not the run AC-9 asks for: the closed pull request #1288's last run (50359485657, head
`461af471`, the same setting and an open hook reading both forms) passed, with `portal-join` reporting `join=ok; page=200
redirect=302; refused=0; lowest internal=9203 dma=9203 largest=8704`, and the same two differences at 24463 and 23991
bytes (7628 and 11000 bytes more internal RAM free than before). `portal-screen`'s own attempt in that run reported
`adapter=joined chan=4; join=ok; board: client=joined x1 client=left x1; driver lines 0; lowest internal=9203 dma=9203
largest=8704`: the one attempt it makes now succeeds, where on `main` it failed with `cause=board reason=driver`.
