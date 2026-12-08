# Firmware relay client (spec 182, issue #433)

The code is that of the closed PR #777, brought to the revised spec: a `ca` of at most 3999 bytes (in the firmware and the harness), a disallowed close code ending the connection as `protocol`, and the references to the dropped ADR replaced by the spec's section 5.

## The board's result

`hil` on `0ba396bf1cd3cd16cfd938d5bf65225e8ee7ae79`, the head of PR #785 before this log: **success** (run 48065569572). Its `hil-result.json` (the artifact `hil-result`), without the `log` field:

```
{
  "outcome": "pass",
  "kind": "pr",
  "sha": "0ba396bf1cd3cd16cfd938d5bf65225e8ee7ae79",
  "run_id": 48065569572,
  "board": {"status": "ok", "firmware_sha": "c94edb562c3ec077b50292ade0d5b8703dadb1ee", "uptime_s": 0, "resets": 0, "free_heap": 8508647, "free_psram": 8386156},
  "tests": [
    {"name": "boot-banner", "status": "pass", "duration_ms": 6323},
    {"name": "panel-boot", "status": "pass", "duration_ms": 2},
    {"name": "runtime-boot", "status": "pass", "duration_ms": 90},
    {"name": "golden-frames", "status": "pass", "duration_ms": 6085, "message": "panelator conformance scenes=4 frames=31 errors=0 ms=6042"},
    {"name": "call-budget", "status": "pass", "duration_ms": 1, "message": "panelator budget budget_us=4000 ended_us=4322 result=overrun"},
    {"name": "frame-rate", "status": "pass", "duration_ms": 14060, "message": "not judged with the widgets running: fps 48.7, expected 60 within 0.5; frame_us_max 30893, not below 16666; fps 48.7, expected 60 within 0.5; frame_us_max 30892, not below 16666; late rose by 56, at most 3: panelator status sha=0ba396bf1cd3cd16cfd938d5bf65225e8ee7ae79 uptime_s=15 resets=0 free_heap=6871227 free_psram=6849996 frames=426 late=104 fps=48.70 frame_us_max=30893 frame_us_avg=20261 widgets_us_max=13740 compose_us_max=1886 overruns=265 stopped=0 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0 | panelator status sha=0ba396bf1cd3cd16cfd938d5bf65225e8ee7ae79 uptime_s=20 resets=0 free_heap=6871227 free_psram=6849996 frames=670 late=160 fps=48.70 frame_us_max=30892 frame_us_avg=20263 widgets_us_max=13176 compose_us_max=1892 overruns=415 stopped=0 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0"},
    {"name": "runtime-steady", "status": "pass", "duration_ms": 2, "message": "overruns 265 then 415"},
    {"name": "wifi-join", "status": "pass", "duration_ms": 1},
    {"name": "net-cores", "status": "pass", "duration_ms": 1},
    {"name": "relay-connect", "status": "pass", "duration_ms": 16217},
    {"name": "relay-traffic", "status": "pass", "duration_ms": 13853},
    {"name": "relay-reconnect", "status": "pass", "duration_ms": 57728}
  ]
}
```

(`board.firmware_sha` is that of the last-good image flashed back after a pull request's run.)

Image: `panelator.bin` (`interp`) is 0x122dc0 bytes (1,191,360), 22% of the large single-app partition free.

## The five tests' lines

```
panelator net config=ok host=<host> port=8443 path=/relay-stub up_rate=5 up_size=64 max_down=16384
panelator wifi state=up ip=192.168.1.104 rssi=-50
panelator tasks core1=render,IDLE1,ipc1 any=
panelator relay state=retry attempt=1 error=tcp in_ms=1699
panelator relay state=retry attempt=2 error=tcp in_ms=3109
panelator relay state=retry attempt=3 error=tcp in_ms=4533
panelator relay state=retry attempt=4 error=cert in_ms=14185
panelator relay state=connected attempt=5 ms=745
panelator relay state=closed reason=peer_closed code=1001 after_s=13
panelator relay state=retry attempt=1 error=tcp in_ms=1680
panelator relay state=retry attempt=2 error=tcp in_ms=3890
panelator relay state=retry attempt=3 error=tcp in_ms=4365
panelator relay state=retry attempt=4 error=tcp in_ms=10168
panelator relay state=connected attempt=5 ms=818
panelator relay state=closed reason=timeout code=0 after_s=33
panelator relay state=connected attempt=1 ms=1590
```

## Rendering, without and with traffic

| | `fps` | `frame_us_avg` | `widgets_us_max` | `late` over the window |
| --- | --- | --- | --- | --- |
| spec 128's dev-log, `interp`, no network (PSRAM 40 MHz) | 29.34, 28.74 | 33,754, 34,570 | 23,781, 23,744 | 157 |
| `frame-rate` window (WiFi joined, no server) | 48.70, 48.70 | 20,261, 20,263 | 13,740, 13,176 | 56 |
| `relay-traffic` window | 48.28, 48.70 | 20,523, 20,291 | 14,542, 13,568 | 57 |

The status lines:

```
panelator status sha=0ba396bf1cd3cd16cfd938d5bf65225e8ee7ae79 uptime_s=15 resets=0 free_heap=6871227 free_psram=6849996 frames=426 late=104 fps=48.70 frame_us_max=30893 frame_us_avg=20261 widgets_us_max=13740 compose_us_max=1886 overruns=265 stopped=0 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0
panelator status sha=0ba396bf1cd3cd16cfd938d5bf65225e8ee7ae79 uptime_s=20 resets=0 free_heap=6871227 free_psram=6849996 frames=670 late=160 fps=48.70 frame_us_max=30892 frame_us_avg=20263 widgets_us_max=13176 compose_us_max=1892 overruns=415 stopped=0 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0
panelator status sha=0ba396bf1cd3cd16cfd938d5bf65225e8ee7ae79 uptime_s=45 resets=0 free_heap=6841511 free_psram=6823848 frames=1885 late=450 fps=48.28 frame_us_max=30894 frame_us_avg=20523 widgets_us_max=14542 compose_us_max=2175 overruns=1168 stopped=0 net=up connects=1 rx=173 rx_bytes=177671 rx_malformed=0 tx=42 tx_bytes=2772 tx_skipped=1
panelator status sha=0ba396bf1cd3cd16cfd938d5bf65225e8ee7ae79 uptime_s=50 resets=0 free_heap=6774983 free_psram=6757320 frames=2129 late=507 fps=48.70 frame_us_max=30892 frame_us_avg=20291 widgets_us_max=13568 compose_us_max=2103 overruns=1318 stopped=0 net=up connects=1 rx=273 rx_bytes=280371 rx_malformed=0 tx=67 tx_bytes=4422 tx_skipped=1
```

## Notes

- The `relay-traffic` rows are the two status lines at 45 and 50 s, the first window with `net=up` after the first status line following `connected`. One up frame was skipped (`tx_skipped=1`).
- The numbers without a network in spec 128's dev-log were taken at 40 MHz with code in flash, so the gain over them is those two settings, not networking. What was measured and rejected on the way to the settings is in spec 182 section 5.
- Internal RAM is the tight resource: `free_heap` less `free_psram` is about 20 KB with networking up.
