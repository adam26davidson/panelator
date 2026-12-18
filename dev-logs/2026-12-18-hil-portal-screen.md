# 2026-12-18: hil-portal-screen (spec 280, issue #1220): the passing run on the corrected harness, with the join's lines read

Status: complete for AC-11. This replaces the record of run 50104173322 (head `33cb87c`), whose harness did not read the board's lines while the probe and the join ran; the run recorded here is on a head that does (`board.drain()` before the join's start and after its end).

## The run

Workflow run 50207010884, head `14dc4527cac60175c3a748040468da5221955149` (PR #1234; the test image carries both options, `PANELATOR_FRAME_DUMP=1` and `PANELATOR_PORTAL_DIAG=1`). The check's result is `hil: pass`: all 28 tests pass, `portal-screen` last (62 s), after spec 235's six tests and spec 247's three time tests. The attempt was made: `join=failed`, not `not-tried`.

## Each step of AC-6, with the board's lines

Lines are quoted from the console log the check publishes. Dump lines are withheld there, and the identity key is left out here. The published log is cut between the first boot's status line and the boot after the hold (`--- hil: log cut ---`), so the two lines marked "in the cut" are not quoted: the harness read them, since the test fails at the step that misses one.

- (a) The `net config=` line of the boot after `reset-button`'s write-back: in the cut. `reset-button` passed before it (`panelator reset source=button nvs=ok storage=ok`), and the three time tests ran on that provisioned boot.
- (b) The hold: the board's `panelator reset source=button nvs=ok storage=ok` is in the cut. The boot that followed it is in the log:

  ```
  panelator boot sha=14dc4527cac60175c3a748040468da5221955149 idf=v5.5.6 flash_mb=16 psram_mb=8 reset=sw
  panelator screen source=boot state=none
  panelator identity state=created key=<key>
  panelator net config=missing
  panelator portal-diag heap internal=5219 dma=5219 largest=4864
  panelator portal state=up ssid=panelator-9ccd
  panelator setup screen=portal
  ```

- (c) The frame dump (`panelator frame-dump id=1 (withheld)`) had `setup=portal` at the panel's width and height, and its QR code decoded to `WIFI:T:WPA;S:panelator-9ccd;P:<p>;;` with the printed name and 8 symbols of the Crockford alphabet: the message says `qr=ok`. The password is not recorded.
- (d) A `portal-diag heap` line came within `status` seconds of `portal state=up`; the message has no `diag=off`.
- (e) No line held a secret: the test passed.

## The attempt, as the check printed it

The connection's id in NetworkManager's hint is replaced by `<id>`; nothing else is changed.

```
portal-screen: pass (portal ssid=panelator-9ccd qr=ok; adapter=joined chan=4; join=failed step=join (join: nmcli connection up exited 4: Error: Connection activation failed: The Wi-Fi network could not be found Hint: use 'journalctl -xe NM_CONNECTION=<id> + NM_DEVICE=wlan1' to get more details.; seen signal=92 chan=1; kernel: wlan1: send auth to <mac> (try 1/3) | wlan1: send auth to <mac> (try 2/3) | wlan1: send auth to <mac> (try 3/3) | wlan1: authentication with <mac> timed out); board: client=joined x0 client=left x0; driver lines 9 (W (20101) wifi:m f auth | W (20101) wifi:m f auth | W (20211) wifi:m f auth); lowest internal=19 dma=19 largest=0; cause=board reason=driver: the adapter is heard on 2.4 GHz (channel 4) and the board's access point did not take it; the driver warned while the client tried)
```

## The board's lines while the client tried

From the console log, from `portal state=up` to the log's end (status lines shortened to their time; `panelator calls` lines left out):

```
panelator portal state=up ssid=panelator-9ccd
panelator setup screen=portal
panelator status ... uptime_s=10 ... free_heap=6540915 free_psram=6535808 ... setup=portal
panelator portal-diag heap internal=19 dma=19 largest=0
panelator frame-dump id=1 (withheld)
panelator status ... uptime_s=15 ...
panelator portal-diag heap internal=19 dma=19 largest=0
W (20101) wifi:m f auth
W (20101) wifi:m f auth
W (20211) wifi:m f auth
W (20321) wifi:m f auth
panelator status ... uptime_s=20 ...
panelator portal-diag heap internal=19 dma=19 largest=0
panelator status ... uptime_s=25 ...
panelator portal-diag heap internal=19 dma=19 largest=0
panelator status ... uptime_s=31 ...
panelator portal-diag heap internal=19 dma=19 largest=0
W (36321) wifi:m f deauth reason:2
W (36321) wifi:rm mis
panelator status ... uptime_s=36 ...
panelator portal-diag heap internal=19 dma=19 largest=0
panelator status ... uptime_s=41 ...
panelator portal-diag heap internal=19 dma=19 largest=0
W (42801) wifi:m f auth
W (42901) wifi:m f auth
W (43001) wifi:m f auth
panelator status ... uptime_s=46 ...
```

So:

- **The access point heard the client.** Nine driver warnings came while the client tried, seven of them `m f auth`, and no `client=joined` line. The first reason of the earlier record (`silent`) was the harness's defect; the reason is `driver`.
- **Internal RAM is gone before any client tries.** It is 5219 bytes (largest DMA-capable block 4864) when the diagnostic window opens and 19 bytes (largest block 0) at the first status line after `portal state=up`, about 3 s later, and stays 19 in every line to the end. That first 19 is printed before the frame dump is asked for, and `free_psram` is over 6.5 MB throughout.
- **The driver's warnings name the frame, not a size.** `m f auth` is the WiFi driver's line for a management frame, here the authentication answer, that it could not allocate; `m f deauth reason:2` is the same for a deauthentication. This reading rests on Espressif's explanation of lines of this form (the driver is a binary library), and on the heap line beside it: no DMA-capable block is free. None of the nine lines gives the size of the request.

## The cause, in README section 2's terms

`cause=board`. README section 2's cause (a), the adapter, is excluded by the probe: `adapter=joined chan=4`, the same adapter in the same room, authenticated and associated on 2.4 GHz moments before. The board's access point was listed (signal 92, channel 1), the kernel sent three authentications, and the board's driver received them and could not allocate the answer. The cause is the board's internal RAM while the portal is up: (b) the frame dump's memory, or (c) the firmware's portal.

## D and M

*D* is `free_heap` less `free_psram` of the first status line of a boot before WiFi starts (`uptime_s=0`, `net=off`), in a `hil` run on `main` from before this spec's merge, less the same of this run:

- main, run 50177577770 (head `6e20282101a0b580b351f2a3812be6522bb12446`, the commit of `main` this head has merged, so the two images differ by this spec alone): 7135411 − 7060268 = 75143;
- this run (50207010884): 7127919 − 7053448 = 74471;
- *D* = **672 bytes** for both options.

*M*, the lowest `largest` of the run, is **0** (lowest `internal` and `dma` 19).

## (b) or (c)

By AC-11's rule: the driver's lines report requests for memory it could not serve (`m f auth`, `m f deauth`), and none gives the request's size. This is the rule's undecided case: **(b) and (c) both remain**, with *D* = 672, *M* = 0 and the lines above, and `portal-accepts-a-client` separates them first, as its brief provides.

What the run adds for that child, short of the rule:

- *M* + *D* is 672 bytes. `main`'s image at the same moment would have about 691 bytes of internal RAM free, if all of *D* came back to it. Whether the driver's request for an authentication answer fits in that is what the missing size would say.
- The frame dump's buffer and its task's stack are in PSRAM, and the 19 bytes are reached before the dump is requested, so asking for a dump is not what takes the memory. The dump's share is the static 672 bytes.
- About 5200 bytes of internal RAM go between the window's opening and the first status line, and only 5219 were free when it opened. Whatever the answer to (b) or (c), the portal's image starts its access point with a few kilobytes of internal RAM. The first measurement that separates the two is the same join against an image with `PANELATOR_PORTAL_DIAG=1` and without the frame dump (the password is then not readable, but a wrong password still needs an authentication answer, and `m f auth` or its absence shows on the console).

## Findings

- The firmware's internal RAM is exhausted while the portal is up (19 bytes free, no DMA-capable block), and its WiFi driver cannot allocate the answer to a client's authentication. This is a defect outside this spec's code, for `portal-accepts-a-client`; the PR does not correct it.
- The check's published console log is cut in its middle, so the `net config=` line of the boot after `reset-button`'s write-back and the `reset` line of the hold are not in it. The join's lines are in it on this head.
- The run after this one, 50215242356 on head `daeae6c3` (this dev-log's own commit), failed in `time-set` (spec 247's test): `no screen source=push state=applied line within 65 s`, the board answering the push with `state=unchanged` after a boot that printed `screen source=boot state=applied … stored=1`, although the boot after `reset-button`'s wipe had printed `screen source=boot state=none`. The cause is the harness's, and is on `main` too: `time-set` wrote the network configuration while the stub `claim-claimed` had left running, which pushes the screen, was still listening. The write resets the board, and the reader's reopening resets it again, so one boot between the two is not read; when the reader's container is slow to start, that boot joins the network, reaches the old stub and stores the screen. `time-set` now stops every stub before the write. `portal-screen` passed in that run too, with the same outcome as above: `adapter=joined chan=4`, `join=failed step=join`, 9 driver lines `wifi:m f auth`, lowest `internal=19 dma=19 largest=0`, `cause=board reason=driver`.
