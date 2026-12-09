# Firmware relay client (spec 182, issue #433)

The code is that of the closed PR #777, brought to the revised spec: a `ca` of at most 3999 bytes (in the firmware and the harness), a disallowed close code ending the connection as `protocol`, and the references to the dropped ADR replaced by the spec's section 5. The head also carries spec 183 (the flip wait beside the content loop, the `present` task on core 1, `present_us_max` and `flip_us_max` on the status line), merged from `main`.

## The board's result

`hil` on `fa75fd93466869daef8c0046c2215e52ac253d71`, the head of PR #785 at the time of writing (after the merge of spec 183 and the formatting and `core1_tasks` commits): **success** (run 48283404960; the `board` job passed in 4m24s). Its `hil-result.json` (the artifact `hil-result`), without the `log` field:

```
{
  "outcome": "pass",
  "kind": "pr",
  "sha": "fa75fd93466869daef8c0046c2215e52ac253d71",
  "run_id": 48283404960,
  "board": {
    "status": "ok",
    "firmware_sha": "982194e0b14bef0f2bd5127f826bea69c39301a3",
    "uptime_s": 0,
    "resets": 0,
    "free_heap": 8505031,
    "free_psram": 8386156
  },
  "tests": [
    {"name": "boot-banner", "status": "pass", "duration_ms": 6440},
    {"name": "panel-boot", "status": "pass", "duration_ms": 2},
    {"name": "runtime-boot", "status": "pass", "duration_ms": 1},
    {"name": "golden-frames", "status": "pass", "duration_ms": 6197, "message": "panelator conformance scenes=4 frames=31 errors=0 ms=6042"},
    {"name": "call-budget", "status": "pass", "duration_ms": 0, "message": "panelator budget budget_us=4000 ended_us=4307 result=overrun"},
    {"name": "frame-rate", "status": "pass", "duration_ms": 13961, "message": "not judged with the widgets running: frame_us_max 18222, not below 16666: panelator status sha=fa75fd93466869daef8c0046c2215e52ac253d71 uptime_s=15 resets=0 free_heap=6867411 free_psram=6849880 frames=528 late=3 fps=59.96 frame_us_max=18222 frame_us_avg=10992 widgets_us_max=13789 compose_us_max=2003 overruns=264 stopped=0 present_us_max=12249 flip_us_max=15560 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0 | panelator status sha=fa75fd93466869daef8c0046c2215e52ac253d71 uptime_s=20 resets=0 free_heap=6780479 free_psram=6763304 frames=829 late=3 fps=59.96 frame_us_max=16219 frame_us_avg=11053 widgets_us_max=13405 compose_us_max=1806 overruns=414 stopped=0 present_us_max=12522 flip_us_max=15543 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0"},
    {"name": "runtime-steady", "status": "pass", "duration_ms": 4, "message": "overruns 264 then 414"},
    {"name": "wifi-join", "status": "pass", "duration_ms": 1},
    {"name": "net-cores", "status": "pass", "duration_ms": 2},
    {"name": "relay-connect", "status": "pass", "duration_ms": 35308},
    {"name": "relay-traffic", "status": "pass", "duration_ms": 15045},
    {"name": "relay-reconnect", "status": "pass", "duration_ms": 57234}
  ]
}
```

(`board.firmware_sha` is that of the last-good image flashed back after a pull request's run.)

Image: `panelator.bin` (`interp`) is 0x122f60 bytes (1,191,776), 22% of the large single-app partition free.

An earlier run, 48065569572 on `0ba396bf1cd3cd16cfd938d5bf65225e8ee7ae79` (before spec 183), also passed all 12 tests; its rendering was 48.70 fps with the flip wait inside the frame. Its numbers are superseded by the ones below, which are measured on the render path the head has.

## The five tests' lines

```
panelator net config=ok host=<host> port=8443 path=/relay-stub up_rate=5 up_size=64 max_down=16384
panelator wifi state=up ip=192.168.1.104 rssi=-52
panelator tasks core1=render,IDLE1,ipc1,present any=
panelator relay state=retry attempt=1 error=tcp in_ms=1909
panelator relay state=retry attempt=2 error=tcp in_ms=3789
panelator relay state=retry attempt=3 error=tcp in_ms=5115
panelator relay state=retry attempt=4 error=tcp in_ms=12915
panelator relay state=retry attempt=5 error=cert in_ms=21198
panelator relay state=connected attempt=6 ms=772
panelator relay state=closed reason=peer_closed code=1001 after_s=15
panelator relay state=retry attempt=1 error=tcp in_ms=1819
panelator relay state=retry attempt=2 error=tcp in_ms=3183
panelator relay state=retry attempt=3 error=tcp in_ms=4978
panelator relay state=retry attempt=4 error=tcp in_ms=10247
panelator relay state=connected attempt=5 ms=662
panelator relay state=closed reason=timeout code=0 after_s=33
panelator relay state=connected attempt=1 ms=1121
```

The tasks line names `present` under `core1=`, as `expected.relay.core1_tasks` does.

## Rendering, without and with traffic

| | `fps` | `frame_us_avg` | `widgets_us_max` | `present_us_max` | `late` over the window |
| --- | --- | --- | --- | --- | --- |
| spec 128's dev-log, `interp`, no network (PSRAM 40 MHz, flip inside the frame) | 29.34, 28.74 | 33,754, 34,570 | 23,781, 23,744 | n/a | 157 |
| `frame-rate` window (WiFi joined, no server) | 59.96, 59.96 | 10,992, 11,053 | 13,789, 13,405 | 12,249, 12,522 | 0 |
| `relay-traffic` window (uptime 65 s, 70 s) | 59.96, 59.96 | 11,509, 11,690 | 14,183, 13,457 | 12,566, 13,166 | 0 |

The `frame-rate` test's message says "not judged with the widgets running" only because `frame_us_max` (18,222 and 16,219 µs) is not below 16,666; `fps` is 59.96 in both lines and `late` stays 3.

The status lines of the `frame-rate` window:

```
frame_us_max 18222, not below 16666: panelator status sha=fa75fd93466869daef8c0046c2215e52ac253d71 uptime_s=15 resets=0 free_heap=6867411 free_psram=6849880 frames=528 late=3 fps=59.96 frame_us_max=18222 frame_us_avg=10992 widgets_us_max=13789 compose_us_max=2003 overruns=264 stopped=0 present_us_max=12249 flip_us_max=15560 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0
panelator status sha=fa75fd93466869daef8c0046c2215e52ac253d71 uptime_s=20 resets=0 free_heap=6780479 free_psram=6763304 frames=829 late=3 fps=59.96 frame_us_max=16219 frame_us_avg=11053 widgets_us_max=13405 compose_us_max=1806 overruns=414 stopped=0 present_us_max=12522 flip_us_max=15543 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0
```

The status lines from the first with `net=up` after `connected` (the `relay-traffic` window is the second and third):

```
panelator status sha=fa75fd93466869daef8c0046c2215e52ac253d71 uptime_s=60 resets=0 free_heap=6752735 free_psram=6738744 frames=3249 late=3 fps=60.04 frame_us_max=16416 frame_us_avg=11553 widgets_us_max=13959 compose_us_max=2184 overruns=1624 stopped=0 present_us_max=12901 flip_us_max=15522 net=up connects=1 rx=97 rx_bytes=99619 rx_malformed=0 tx=24 tx_bytes=1584 tx_skipped=0
panelator status sha=fa75fd93466869daef8c0046c2215e52ac253d71 uptime_s=65 resets=0 free_heap=6839275 free_psram=6825284 frames=3550 late=3 fps=59.96 frame_us_max=16763 frame_us_avg=11509 widgets_us_max=14183 compose_us_max=2185 overruns=1775 stopped=0 present_us_max=12566 flip_us_max=15572 net=up connects=1 rx=197 rx_bytes=202319 rx_malformed=0 tx=49 tx_bytes=3234 tx_skipped=0
panelator status sha=fa75fd93466869daef8c0046c2215e52ac253d71 uptime_s=70 resets=0 free_heap=6752371 free_psram=6738708 frames=3851 late=3 fps=59.96 frame_us_max=16645 frame_us_avg=11690 widgets_us_max=13457 compose_us_max=2157 overruns=1925 stopped=0 present_us_max=13166 flip_us_max=15567 net=up connects=1 rx=297 rx_bytes=305019 rx_malformed=0 tx=74 tx_bytes=4884 tx_skipped=0
```

## Notes

- The `relay-traffic` rows are the status lines at 65 and 70 s, the first window with `net=up` and `connects` unchanged after the first status line following `connected`. No up frame was skipped (`tx_skipped=0`).
- The numbers without a network in spec 128's dev-log were taken at 40 MHz with code in flash and the flip inside the frame, so the gain over them is those settings and spec 183, not networking. What was measured and rejected on the way to the settings is in spec 182 section 5.
- Internal RAM is the tight resource: `free_heap` less `free_psram` is about 14 KB with networking up.
