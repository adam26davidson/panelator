# 0019. The firmware runs widgets in WAMR's interpreter

Status: accepted
Date: 2026-12-10
Decided by: the implement stage of issue #436, applying the rule of the
[product spec](../product-spec.md) sections 3.1 and 12.1 (the interpreter
if it holds a stable 60 Hz with headroom for at least five more layers;
AOT if only AOT does) as
[spec 191](../../specs/191-runtime-spike-measurement/spec.md) makes it
checkable (AC-8, AC-9). This is an application of the maintainer's rule,
not a new decision. The numbers are in
[the dev-log](../../dev-logs/2026-12-09-runtime-spike-measurement.md).

## Context

Spec 128 built both of WAMR's execution modes into the firmware: the fast
interpreter (`interp`), which loads the `.wasm` itself, and ahead-of-time
compilation (`aot`), where `wamrc` compiles each module at build time. The
product spec leaves the choice to the runtime spike: the interpreter is
preferred, AOT is chosen only if it alone holds 60 Hz.

Spec 191 makes the rule checkable. The HIL test `spike-load` reads a
two-minute window of the board's status lines while the relay stub's
traffic flows. A window passes when every line holds 60 ± 0.5 fps, `late`
rises by at most 3, no call overruns, every widget draws at its declared
rate, and the relay stays connected with the traffic flowing. A mode passes
when its run of `spike-plus5` (the three spike widgets and five more
full-panel, half-transparent layers) at a per-call budget of 16000 µs
passes.

## Options

- **The interpreter** (`interp`): no compile step, the `.wasm` the browser
  runs is the code the board runs.
- **AOT** (`aot`): faster bytecode, at the cost of `wamrc` (built from LLVM
  in CI), a compile step before every image, and the two WAMR port defects
  spec 128's log records.

## The measurements

The first measurement, on `a75fca7`, passed no mode (both near 27 fps with
eight layers):

- interp, `spike-plus5` at 16000: failed conditions 2, 3 and 5, at
  27.15-27.37 fps, https://github.com/adam26davidson/panelator/runs/148435961727
- aot, `spike-plus5` at 16000: failed conditions 2, 3 and 5, at
  27.56-27.96 fps, https://github.com/adam26davidson/panelator/runs/148428444423

The maintainer chose to continue profiling and optimising the firmware,
keeping the rule (question #7557316957). The firmware was profiled and
changed under spec 191 AC-10 and AC-16. The ABI, the widgets, the scenes,
the golden frames, the content rate and the panel's configuration were not
changed, and all render work stayed on the render core. The dev-log lists
each change with its numbers.

The four runs of AC-10 on the firmware that judges (`17c608e`; the `spike`
runs are from `e727eda`, which builds the same firmware), each at budget
16000:

| mode | scene | `spike-load` | run |
|---|---|---|---|
| interp | spike-plus5 | `spike-load mode=interp scene=spike-plus5 budget_us=16000 window_s=123 pass=true` | https://github.com/adam26davidson/panelator/runs/148862718278 |
| aot | spike-plus5 | `spike-load mode=aot scene=spike-plus5 budget_us=16000 window_s=122 pass=true` | https://github.com/adam26davidson/panelator/runs/148868072048 |
| interp | spike | `spike-load mode=interp scene=spike budget_us=16000 window_s=121 pass=true` | https://github.com/adam26davidson/panelator/runs/148865511708 |
| aot | spike | `spike-load mode=aot scene=spike budget_us=16000 window_s=121 pass=true` | https://github.com/adam26davidson/panelator/runs/148870338337 |

Interp with `spike-plus5`: 59.91-60.16 fps, `late` rose 0, no overruns,
mean frame 13757 µs. The longest call was 4235 µs, a spike-clock call. AOT
passed too (mean frame 13579 µs), but the rule prefers the interpreter
whenever it passes.

## Decision

The interpreter passes, so by the rule it is the execution mode. The
default of `PANELATOR_WASM_MODE` stays `interp`.

## Consequences

- The default mode is `interp` in Kconfig, in `build.sh` and in `hil.yml`
  (its `mode` input and every other trigger). Every `hil` check judges it
  with `spike-load`. `aot` still builds in CI and can still be dispatched.
- The published per-call budget *B* is 5500 µs: the smallest multiple of
  500 µs that is at least 1.25 times the longest call in interp's passing
  `spike-plus5` window (1.25 × 4235 = 5293.75). `PANELATOR_WIDGET_BUDGET_US`
  and `board.json`'s `runtime.budget_us` are 5500, and the SDK publishes it
  in [`sdk/widget-budget.md`](../../sdk/widget-budget.md).
- AOT's costs are not taken on: no `wamrc` in the default image's build, no
  compile step before the default image, and the two WAMR port defects in
  the AOT path stay off the default path.
- The browser runs the bytes the board runs. Each module's SHA-256 embedded
  in the judging image equals the hash of the file the browser's golden
  tests ran (spec 191 AC-11).
- `pn_init`'s budget stays the unmeasured draft of 100 ms, and the memory
  limit stays the ABI's 4 pages.
