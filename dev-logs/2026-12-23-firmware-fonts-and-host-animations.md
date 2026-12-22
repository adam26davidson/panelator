# Firmware fonts and host animations: state of the measurement (issue #907)

Status: **incomplete.** The implementation (T1 to T6) is committed on branch
`issue-907` (PR #1528). The two measurement runs of AC-13 (`hil-interp-host-still`,
`hil-interp-host-scroll`), the `hil-aot` run and the tables of AC-13 were **not**
made: the implement stage reached its time limit first. No number below is a
measurement of a text call or of a scrolled layer, and `sdk/widget-budget.md` is
unchanged. No panel was attached; the runs read the console and the frame hashes.

## The `hil` run of head b9040aed (default scene `spike`, interp)

URL: https://github.com/adam26davidson/panelator/runs/158075118307, check `hil`,
conclusion `failure`.

- `golden-frames`: pass, `panelator conformance scenes=11 frames=62 errors=0 ms=9193`.
- `runtime-boot`: pass, `mode=interp mem=psram budget_us=5500`; the image embeds
  `conf-text`, `conf-motion` and `text-cost`.
- `spike-load`: pass, 60 Hz held for the 122 s window (fps min 59.8, `overruns=0`,
  `late=0`), `max frame_us_max=10995`, `frame_us_avg=7048`, `compose_us_max=2333`,
  `min free_heap=6866831`, `min free_psram=6843112`.
- `call-budget`, `frame-rate`, `runtime-steady`, `relay-connect`, `relay-traffic`,
  `relay-reconnect`: pass.
- `reset-relay`: **fail** ("no status line says setup=portal among the next three");
  the tests after it were skipped. The latest `hil` run of `main` before this one
  (run 51161396486) also failed in the provisioning tests (`portal-screen`), so this
  failure may not be caused by the change; it was not investigated.

Constants now stay in flash (`CONFIG_SPIRAM_RODATA=n`), instructions are still
fetched from PSRAM. The least `free_psram` of this run (6843112) is not compared
with a run of `main` here: that comparison (AC-4) is left.

## Left to do

AC-13 and AC-14 runs and tables, the `aot` run, the image sizes of AC-5, the
`sdk/widget-budget.md` section, the README edits (AC-16).
