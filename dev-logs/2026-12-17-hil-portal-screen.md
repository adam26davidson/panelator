# 2026-12-17: hil-portal-screen (spec 280, issue #1220): the run of the implementation PR in which portal-screen passed

Status: complete for AC-11 as far as that run shows. One part of it is marked as read with a defect that the fix commit after it corrects; the next `hil` run on the PR's head repeats it with the correction (see "What the run does not settle").

## The run

Workflow run 50104173322, head `33cb87ccee3b901a1d3b97dd9ce5293cc8849fe6` (PR #1234, whose test image carries both options, `PANELATOR_FRAME_DUMP=1` and `PANELATOR_PORTAL_DIAG=1`). The check's result is `pass`: all 25 tests pass, `portal-screen` last (78 s). Two earlier runs on a previous head (50098746358, `identity-created` and `identity-kept` failing with the stub's `auth_failed`, `portal-screen` skipped) are not repeated here; this run's `identity-created` and `identity-kept` pass.

## Each step of AC-6, with the board's lines

Dump lines are withheld, as the check's text withholds them. The identity key is left out.

- (a) The boot after `reset-button`'s write-back printed its `net config=ok` line (`panelator net config=ok host=<host> port=8443 path=/relay-stub up_rate=5 up_size=64 max_down=65536 trust=ca`).
- (b) The hold: `panelator reset source=button nvs=ok storage=ok`, then the boot's `panelator screen source=boot state=none`, `panelator identity state=created key=<key>`, `panelator net config=missing`, `panelator portal-diag heap internal=5615 dma=5615 largest=5376` and `panelator portal state=up ssid=panelator-9ccd`, then `panelator setup screen=portal`.
- (c) The frame dump (`panelator frame-dump id=1 (withheld)`) had `setup=portal` at the panel's width and height; its QR code decoded to `WIFI:T:WPA;S:panelator-9ccd;P:<p>;;` with the printed name and 8 symbols of the Crockford alphabet (the password is not recorded).
- (d) A `portal-diag heap` line followed `portal state=up` (above); `diag` is on.
- (e) No secret in a line: the test passed.

## The attempt, as the check printed it

```
portal ssid=panelator-9ccd qr=ok; adapter=joined chan=4; join=failed step=join (join: nmcli connection up exited 4: Error: Connection activation failed: The Wi-Fi network could not be found Hint: use 'journalctl -xe NM_CONNECTION=<id> + NM_DEVICE=wlan1' to get more details.; seen signal=85 chan=1; kernel: wlan1: send auth to <mac> (try 1/3) | wlan1: send auth to <mac> (try 2/3) | wlan1: send auth to <mac> (try 3/3) | wlan1: authentication with <mac> timed out); board: client=joined x0 client=left x0; driver lines 0; lowest internal=19 dma=19 largest=0; cause=board reason=silent: the adapter is heard on 2.4 GHz (channel 4) and the board's access point did not take it; the access point printed nothing while the client tried
```

So the portal was listed (signal 85, channel 1), the adapter had joined the rig's network on 2.4 GHz a moment before, and the kernel sent three authentications to the board's access point and got none answered.

## The cause, in README section 2's terms

`cause=board`: README section 2's cause (a), the adapter, is excluded by the probe (`adapter=joined chan=4`: the same adapter, in the same room, authenticated and associated on 2.4 GHz). The cause is on the board's side, (b) the frame dump's memory or (c) the firmware's portal, and what shows it is the memory line: **free internal RAM is 5615 bytes when the diagnostic window opens, and 19 bytes (largest DMA-capable block 0) at the first status line after it**, while `free_psram` is over 6.5 MB. An access point with no internal RAM left to allocate in cannot answer an authentication; that matches a client whose three attempts time out.

## D, the options' share of internal RAM

*D* is `free_heap` less `free_psram` of the first status line of a boot before WiFi starts, in a `hil` run on `main` from before this spec's merge, less the same of this run:

- main, run 50060762955 (head `6c98418c458a394b7bb890cd092087c6276a15ac`): 7136187 − 7060700 = 75487;
- this run (50104173322): 7128727 − 7053880 = 74847;
- *D* = **640 bytes** for both options.

*M*, the lowest `largest` of the run, is 0 (lowest `internal` and `dma` 19).

## (b) or (c)

*D* is 640 bytes; the image without either option would, at the same moment, have had 659 bytes of internal RAM free, not a working margin either. The frame dump's memory is therefore not what takes the internal RAM: the portal's own image is nearly out of it by the time its access point is up, which indicates (c), the firmware's portal.

By AC-11's own rule the decision is **undecided**: it turns on the driver's lines that report a request for memory it could not serve, and the check's console log for this run ends at the status line of `uptime_s=15`, before the join, so no driver line of the join is on record (see below). The rule's undecided clause then holds: (b) and (c) both remain with *D* = 640 and *M* = 0, and `portal-accepts-a-client` separates them first, as its brief provides; its first measurement can be the memory line with `PANELATOR_FRAME_DUMP` and the diagnostics' memory in mind, since *D* says that removing the dump frees at most 640 bytes of internal RAM.

## What the run does not settle

The attempt's "board:" part of this run was produced by the harness as it was at head `33cb87c`, which had two defects found by review afterwards and corrected in the next commit:

- it read the board's lines only when a test waited for one, so the lines printed while the probe and the join ran (the clients' and the driver's, and the heap lines of the join) were not in the count: `client=joined x0`, `driver lines 0` and `reason=silent` are **not evidence** that the access point printed nothing; the `lowest` values are those that had been read, the heap lines at the window's opening and at the first status line. The corrected harness drains the board's lines before the join's start and after its end;
- the kernel's lines came from `journalctl -k` bounded in time; the fallback to `dmesg` was not bounded, and is now.

The `cause=board` itself does not depend on either defect (the join failed at its `join` step and the probe joined). The reason inside it (`saw-client`, `driver` or `silent`) and the lowest heap values over the join are what the next run on the corrected harness reads; the `hil` run on the PR's newest head records them in its check, and the dev-log is to be updated from it if its reason differs from `silent`.

## Findings

- The firmware's internal RAM is nearly exhausted while the portal is up (19 bytes free, no DMA-capable block); this is a defect outside this spec's code, for `portal-accepts-a-client`, with the lines above.
- The check run's console log ends at the status line of `uptime_s=15`; the join's lines are not in it. A later test that needs them must read them from the harness's message, as this spec's does.
