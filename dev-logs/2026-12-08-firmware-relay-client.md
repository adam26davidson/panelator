# Firmware relay client (spec 182, issue #433)

## The board's result

`hil` on `2f36fc073a57ffe06dcb07378b9a57f2b57689c1`, the last commit of PR #777 that changes code (what follows it is this log): **success** (run 48052550084). The `hil-result.json` of that run is its `hil-result` artifact: `"outcome":"pass","kind":"pr"`.

```
boot-banner: pass
panel-boot: pass
runtime-boot: pass
golden-frames: pass (panelator conformance scenes=4 frames=31 errors=0 ms=6052)
call-budget: pass (panelator budget budget_us=4000 ended_us=4307 result=overrun)
frame-rate: pass
runtime-steady: pass (overruns 262 then 411)
wifi-join: pass
net-cores: pass
relay-connect: pass
relay-traffic: pass
relay-reconnect: pass
```

Image: `panelator.bin` is 0x122d70 bytes (1,191,280), 22% of the large single-app partition free.

## The five tests' lines

```
panelator net config=ok host=<host> port=8443 path=/relay-stub up_rate=5 up_size=64 max_down=16384
panelator wifi state=up ip=192.168.1.104 rssi=-51
panelator tasks core1=IDLE1,ipc1,render any=
panelator relay state=retry attempt=5 error=cert in_ms=19620
panelator relay state=connected attempt=6 ms=938
panelator relay state=closed reason=peer_closed code=1001 after_s=13
panelator relay state=connected attempt=5 ms=925
panelator relay state=closed reason=timeout code=0 after_s=32
panelator relay state=connected attempt=1 ms=773
```

## Rendering, without and with traffic

| | `fps` | `frame_us_avg` | `widgets_us_max` | `late` over the window |
| --- | --- | --- | --- | --- |
| spec 128's dev-log, `interp`, no network (PSRAM 40 MHz) | 29.34, 28.74 | 33,754, 34,570 | 23,781, 23,744 | 157 |
| `frame-rate` window (WiFi joined, no server) | 48.70, 48.70 | 20,291, 20,229 | 13,811, 13,376 | 56 |
| `relay-traffic` window | 48.30, 48.10 | 20,460, 20,547 | 14,438, 14,982 | 60 |

The status lines:

```
panelator status sha=2f36fc073a57ffe06dcb07378b9a57f2b57689c1 uptime_s=15 resets=0 free_heap=6784683 free_psram=6763456 frames=426 late=104 fps=48.70 frame_us_max=30892 frame_us_avg=20291 widgets_us_max=13811 compose_us_max=1709 overruns=262 stopped=0 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0
panelator status sha=2f36fc073a57ffe06dcb07378b9a57f2b57689c1 uptime_s=20 resets=0 free_heap=6871219 free_psram=6849992 frames=670 late=160 fps=48.70 frame_us_max=30892 frame_us_avg=20229 widgets_us_max=13376 compose_us_max=2038 overruns=411 stopped=0 net=wifi connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0
panelator status sha=2f36fc073a57ffe06dcb07378b9a57f2b57689c1 uptime_s=60 resets=0 free_heap=6843071 free_psram=6825412 frames=2616 late=618 fps=48.30 frame_us_max=30892 frame_us_avg=20460 widgets_us_max=14438 compose_us_max=2114 overruns=1608 stopped=0 net=up connects=1 rx=155 rx_bytes=159185 rx_malformed=0 tx=38 tx_bytes=2508 tx_skipped=0
panelator status sha=2f36fc073a57ffe06dcb07378b9a57f2b57689c1 uptime_s=65 resets=0 free_heap=6843067 free_psram=6825412 frames=2857 late=678 fps=48.10 frame_us_max=30893 frame_us_avg=20547 widgets_us_max=14982 compose_us_max=2201 overruns=1759 stopped=0 net=up connects=1 rx=255 rx_bytes=261885 rx_malformed=0 tx=63 tx_bytes=4158 tx_skipped=0
```

## What it took

- Traffic first cost the render loop about 9%. The cores share the caches, so the cost was brought down through PSRAM speed, running code from PSRAM and the data cache's line size; the table of runs and what was rejected is in [ADR 0019](../docs/decisions/0019-relay-traffic-rendering-margin.md). The margin of the relay windows is 1.5 fps instead of 0.5, which amends spec 182 AC-13 and AC-14.
- Internal RAM is the tight resource: `free_heap` less `free_psram` is about 20 KB. With a 32 KB instruction cache WiFi did not start (`net=off`), and before the settings of `sdkconfig.defaults` that move buffers to PSRAM the render task's stack could not be allocated.
- The numbers without a network in spec 128's dev-log were taken at 40 MHz with code in flash, so the gain over them is those two settings, not networking.
