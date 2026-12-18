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

`hil` run 50297465649, head `148be1e4ece5dcffaf989241f179415ec4d7ec5f`: the first push of the implementation of
spec 294 (the `alloc` line and `portal-join`, nothing of AC-3). Every test before `portal-join` passed as before.
`portal-screen` passed with `join=failed step=join` and `cause=board reason=driver` (adapter joined on channel 4,
12 driver warnings `wifi:m f auth`, lowest `internal=19 dma=19 largest=0`), as in the runs above.
`portal-join` failed at step `join`, as the push expected, with the refusals in its message:
`refused=20 min=128 max=336 caps=0000080c`, lowest `internal=19 dma=19 largest=0`, `client=joined x0 client=left x0`,
`driver lines 8`.

The `alloc` lines of the portal's boot (the lines the failure quotes, each directly after a heap line, all
`internal=19 dma=19 largest=0`):

- `refused=5 min=132 max=336 caps=0000080c`
- `refused=4 min=336 max=336 caps=0000080c`
- `refused=1 min=336 max=336 caps=0000080c`
- `refused=4 min=128 max=336 caps=0000080c`

`caps=0000080c` is `MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT | MALLOC_CAP_32BIT`: requests that name internal RAM
themselves (the WiFi driver's), so no PSRAM fallback met them. The message quotes only the last lines of the test, so
whether one `alloc` line was printed between the window's opening and its first status line (AC-3 (d)) is not read
from this run; `portal-join` judges it from now on.

Reading by spec 280 AC-11's rule: *M* (the lowest `largest` of the window) = 0; *X* (the largest `max` of the `alloc`
lines printed while the client tried) = 336; *D* = 672. *X* ≤ *M* + *D*, so the reading is **(b)**, the frame dump's
memory: with the two test options' 672 bytes back, the 336-byte requests would have fitted. It does not follow that the
default image answers a client: its internal RAM is as full as the test image's, the same 19 bytes less what the options
took, and everything that is small and plain is taken from internal RAM first (`SPIRAM_MALLOC_ALWAYSINTERNAL=4096`).
Whichever the reading the correction is AC-3's. This plan takes no internal RAM from the frame dump (its stack is in
PSRAM and *D* is the cost of its task block), so *D* stays 672.

The correction (AC-3, one setting): `SPIRAM_MALLOC_ALWAYSINTERNAL` from 4096 to 0, so plain allocations go to PSRAM
first and the internal RAM is left to what asks for it by capability. Its result, `portal-join`'s message and the
numbers AC-9 asks for are written here once the `hil` run of the head that carries it has reported.

## Spec 294: the run with `SPIRAM_MALLOC_ALWAYSINTERNAL=0` (head `d2006569`)

The first run on the head that carries the setting. `portal-join` failed at step `page` (`GET / failed: error`) with
`join=ok`, `client=joined x1 client=left x1`, `refused=0`, lowest `internal=9203 dma=9203 largest=8704`. The setting
freed about 9 KiB of internal RAM: the access point now answers, associates, completes the handshake and the DHCP
server gives the client an address (AC-3 (a), (c) hold; the floor of 2048 has a margin of 6656 bytes; no `alloc` line
was printed, so (d) holds). AC-3 (b) does not hold yet: the board logged, for each of the two requests,
`httpd: httpd_accept_conn: session creation failed`, with no refusal recorded and 8704 bytes free in one block, so the
cause is not memory. The page's own `open_fn` (`on_open` in firmware/main/provisioning/portal.c) is the only place the
HTTP server's session creation can fail here besides a full socket table; it is not read as the cause without a
measurement, and AC-3's means do not reach it. This is recorded as a finding of the fix run, and AC-9's write-up
waits for a run that passes.

## Spec 294: why the page did not answer, and its correction (ADR 0023)

The runs on heads `d2006569`, `d007fc75` and `2acce8c1` all failed `portal-join` at step `page` in the same way:
`join=ok`, `refused=0`, lowest `internal=9203 dma=9203 largest=8704`, and `httpd_accept_conn: session creation failed`
once for each request. Read against the pinned ESP-IDF's sources (nothing was run on the board): the HTTP server listens
on a dual-stack IPv6 socket when lwIP has IPv6, which the image keeps; `getsockname` on a connection it accepts gives the
IPv4-mapped form of the local address; `on_open` in firmware/main/provisioning/portal.c read it as a plain IPv4 address,
found the zero flow label where it looked for the address, and refused every connection. It is a defect of spec 235's
build that no run reached before the memory setting let a client join. AC-3's last paragraph makes any defect other than
memory a finding; docs/decisions/0023-portal-join-carries-the-open-hook-correction.md records why this one is corrected
in this pull request all the same: `on_open` now reads both forms of the address and still serves only a connection to
the access point's own address. The run of the head that carries it had not reported when this was written; AC-9's
write-up waits for a run that passes.
