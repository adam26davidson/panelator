# 191. Runtime spike: measure interpreter and AOT on the board, record the numbers and the execution mode

Status: written 2026-12-09 for issue #436, the planned child
`runtime-spike-measurement` of the v0 build design; a spec derived from its
parent design needs no maintainer approval (delivery-system design section
11). It marks as amended
[spec 128](../128-firmware-wasm-runtime/spec.md) AC-2 (the default mode is
the measured one), AC-8 (the default budget is the published one), AC-9 (a
live scene may come from `firmware/scenes/`), AC-11 (two more kinds of
line), AC-13 (two more dispatch inputs, the check names, which run stores
the last-good image) and AC-15 (`--scene` and `--budget-us`), and
[spec 106](../106-firmware-project-and-hil/spec.md) AC-8 and AC-12 (the
dispatch inputs; which run stores the last-good image); AC-3, AC-4, AC-5 and
AC-12 here. Specs 106 and 128 are built; their marks are plain, and this
spec's build carries them out. Revised 2026-12-09 to record the
maintainer's answer to question #7557316957 (the first measurement passed
no mode: continue WASM profiling and optimization, keeping the pass rule),
in AC-16, with AC-10 and AC-14 brought in line.
Class: product. Domain: firmware (sensitive paths:
`.github/workflows/hil.yml`, under `.github/`, and the WASM sandbox host,
`firmware/components/wasm/`, under `firmware/**/wasm/**`; process-spec
section 5).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 2, 3, 4 ("One ABI, three hosts", "Firmware is tested on the
board") and 5 ("A failed spike") and its planned child
`runtime-spike-measurement`; [product spec](../../docs/product-spec.md)
sections 3.1 (the execution mode is decided by the spike; the interpreter is
preferred if it hits 60 Hz with headroom), 3.2 (a call over its budget has
that frame skipped) and 12.1 (milestone 1: the three widgets, relay traffic
running concurrently, frame time, free heap and PSRAM, interpreter vs. AOT;
pass: stable 60 Hz with headroom for at least five more layers; the
identical modules in the browser; the numbers in `dev-logs/` become the
published widget budget); [design-tree](../../docs/design-tree.md) R2.Q4
(60 Hz content is a requirement), R2.Q8 (runtime spike first; if WASM cannot
hit 60 Hz the runtime decision changes), R4.Q7 (the spike measures both
modes; the interpreter is preferred) and R4.Q8 (spike criteria);
[spec 128](../128-firmware-wasm-runtime/spec.md) (the two modes, the widget
host, the budget, the status fields, the `mode` input);
[spec 182](../182-firmware-relay-client/spec.md) (the relay traffic and the
rig's stub); [spec 183](../183-flip-wait-outside-the-frame/spec.md) (the
render path as it is measured); [spec 115](../115-simulator-engine/spec.md)
(the browser engine and its golden tests);
[spec 106](../106-firmware-project-and-hil/spec.md) (the HIL workflow and
harness).

## 1. Goal

Milestone 1 ends here. The firmware runs the three spike widgets in either
execution mode, the relay traffic flows beside them, and the board reports
frame time and memory, but nothing yet says whether a mode is good enough,
and every child of milestones 2 and 3 waits for that answer.

After this spec:

- a HIL test, `spike-load`, applies one written rule for "a stable 60 Hz"
  to a two-minute window of the board's status lines while relay traffic
  flows, and reports the window's numbers, including each widget's own call
  time;
- dispatched HIL runs measure both modes with the three spike widgets and
  with five more layers added, and the numbers are in `dev-logs/`;
- a mode passes when its run with five more layers holds the rule. If the
  interpreter passes, it is the mode; if only AOT passes, AOT is. The choice,
  with its numbers, is an ADR, the firmware's default becomes that mode, and
  the per-call budget the firmware enforces becomes the published one;
- the widget budget is published in the SDK documentation;
- the dev-log shows that the browser engine runs the same module bytes the
  board runs;
- if neither mode passes, the firmware is profiled and made faster within
  the same rule and the modes are measured again (AC-16); if neither passes
  then, nothing downstream changes and the implementation asks the
  maintainer (R2.Q8).

## 2. Out of scope

- **Choosing a mode by any other rule.** The rule is product spec 12.1 and
  3.1's; this spec only makes it checkable (AC-7). If neither mode passes,
  what changes is the maintainer's decision (AC-14).
- **Changing a widget, the SDK, the ABI, the scenes of the conformance
  suite or the golden frames.** The spike measures the spike widgets as
  spec 107 built them, so that the budget describes ordinary SDK code. The
  one exception is making the widget build reproducible (AC-11), which does
  not change a frame. A slow widget or SDK function the measurement finds is
  a finding, named in the escalation of AC-14 when it matters there.
- **The memory limit of the ABI** (4 pages). The budget document reports
  what the widgets use; changing the limit is a change to the ABI document
  and is not made here.
- **The `pn_init` budget.** It stays the draft of spec 128 AC-8 (100 ms);
  the budget document says the spike did not measure it.
- **Removing a mode.** The mode that is not chosen still builds (CI keeps
  building both, spec 128 AC-13) and can still be dispatched; it is only no
  longer the default.
- **Repeated overruns disabling a widget, the error in the web app, the
  rest of the host API**: `rest-of-v0`, as spec 128 left them.
- **Heavier relay traffic.** The spike runs the rig's traffic as
  `board.json` sets it (20 frames of 1 KiB down and 5 of 64 bytes up a
  second, spec 182), which is more than milestone 2's config pushes will
  send.
- **The milestones after 3**: `rest-of-v0` asks for them once the numbers
  exist.

## 3. Acceptance criteria

Definitions. *The rig's traffic* is the stub of spec 182 at `board.json`'s
`relay` rates. *The default mode* is the default of the Kconfig choice
`PANELATOR_WASM_MODE`. *A window* is the status lines from one status line
to the status line at least `spike.window_s` seconds of `uptime_s` later,
both included. *Load* is the live scene: `spike` (the three widgets, spec
107 AC-17) or `spike-plus5` (AC-1). *The measurement budget* is 16000 µs
(AC-6). Static tests and harness tests are vitest tests under
`tools/hil/test/`.

**The load** (product spec 12.1: five more layers)

- AC-1. **`spike-plus5`, five more layers.** The scene file
  `firmware/scenes/spike-plus5.json` has the format of the suite's scenes
  and holds the placements of `sdk/conformance/scenes/spike.json`
  unchanged, in the same order, followed by five more: `spike-clock`,
  `spike-scroll`, `spike-image`, `spike-clock`, `spike-scroll`, each at
  x 0, y 0, the full 128 × 64 panel, opacity 128, z 3 to 7 in that order,
  seeds 4 to 8, configs `{}` except the scrolls'
  `{ "text": "panelator 60 Hz" }`. Its panel, start time, offset and assets
  are `spike.json`'s; its `ticks` is `[0]` (a live scene captures nothing).
  A static test asserts each of these facts against `spike.json`.
- AC-2. **The live scene can come from `firmware/scenes/`.** Amending spec
  128 AC-9: the table generator resolves the name in `PANELATOR_LIVE_SCENE`
  to `firmware/scenes/<name>.json` when that file exists and to the suite's
  `scenes/<name>.json` otherwise, and refuses, naming both paths, a name
  that both directories hold. Assets are always the suite's. The four
  conformance scenes are unchanged. The Kconfig option's help says so. The
  generator's own test covers both directories and the refusal.

**What the board reports** (frame time, free heap and PSRAM, each widget's
cost)

- AC-3. **A calls line for each live placement.** Amending spec 128 AC-11:
  right after each status line the render task prints, for each live
  placement in table order,
  `panelator calls i=<n> module=<name> hz=<n> calls=<n> us_avg=<n> us_max=<n> overruns=<n>`:
  `calls` is the number of `pn_update` calls of that placement that
  returned within the budget, since boot; `us_avg` and `us_max` are the
  mean and the longest of those calls' times since the previous status line
  (0 when there were none); `overruns` is that placement's count of spec
  128 AC-8, since boot. The widget host times the calls it already bounds
  and keeps the counts per placement; the sum of the placements' `overruns`
  is the status line's `overruns`. With the pattern no calls line is
  printed. The status line itself is unchanged. The text is a portable
  function with a host test for fixed inputs, and the counting is covered
  by a host test with a module that returns at once and the never-returning
  fixture of spec 128 AC-14.
- AC-4. **A module line for each embedded module.** Amending spec 128
  AC-11: after the runtime line and before the conformance run, the firmware
  prints for each embedded module, in the generator's order,
  `panelator module name=<name> sha256=<64 hex>`, the SHA-256 of the `.wasm`
  file the module was built from, computed by the table generator at build
  time (in `aot` mode, of the `.wasm` that `wamrc` compiled, not of the AOT
  file). The generator's test checks the hash for a known file.
  `tools/hil/src/lines.ts` parses both new lines; lines of an older image
  parse as before.

**The HIL workflow runs the load, the mode and the budget it is given**

- AC-5. **Two more dispatch inputs and the check names.** Amending spec 128
  AC-13 and spec 106 AC-8: `hil.yml`'s `workflow_dispatch` gains the inputs
  `scene` (string, default `spike`) and `budget_us` (string, default
  empty). The `build` job passes them, with the mode, to `build.sh` as the
  environment variables `PANELATOR_LIVE_SCENE` and
  `PANELATOR_WIDGET_BUDGET_US` (through `env:`, never written into a
  `run:` line); `build.sh` fails with a message on a scene that is not
  `[a-z0-9][a-z0-9-]*` or a budget that is not a decimal integer in
  Kconfig's range, and applies the values to the build's sdkconfig; unset
  or empty, the Kconfig defaults hold. The `board` job passes `--scene` and,
  when given, `--budget-us` to the harness. The input `mode`'s default and
  the mode every other trigger builds are the default mode; a static test
  asserts they equal the Kconfig default. A flashing run posts its check as
  `hil` when its mode is the default mode, its scene is `spike` and no
  budget is given, and otherwise as `hil-<mode>`, followed by `-<scene>`
  when the scene is not `spike` and by `-b<budget_us>` when a budget is
  given (so a dispatched `aot` run of `spike` is `hil-aot`, as spec 128
  named it, and the measurement's runs are, for example,
  `hil-interp-spike-plus5-b16000`). A soak run ignores the three inputs and
  posts `hil`. The static workflow tests assert these facts and keep the
  old ones.
- AC-6. **Only a `hil` run stores the last-good image.** Amending spec 128
  AC-13 and spec 106 AC-12 step 6: a flashing run whose check is not `hil`
  never stores a last-good image, whatever its kind, and flashes the stored
  one back as a `pr` run does (spec 128's rule for `aot`, applied to every
  run of a non-default mode, scene or budget). A harness test asserts it
  for a passed `main` run of each of the three kinds of name.
- AC-7. **What the harness expects follows the run.** Amending spec 128
  AC-15: the harness takes `--scene` (default `board.json`'s
  `runtime.live_scene`) and `--budget-us` (default `runtime.budget_us`).
  `runtime-boot` expects as `placements` the number of placements of that
  scene's file, read from the checkout under test by AC-2's rule, and
  `call-budget` expects that budget. `board.json` gains
  `"spike": { "window_s": 120 }`.

**The rule** (product spec 12.1: stable 60 Hz, relay traffic running)

- AC-8. Amended by [432-spike-load-rate-faults-by-the-link](../432-spike-load-rate-faults-by-the-link/spec.md) AC-1: a window whose only failed conditions are the rises of `rx` and `tx`, over a link-degraded span, fails with `cause: "link"`, and a window with such a fault gains one line on the link. Amended by [224-firmware-screen-config](../224-firmware-screen-config/spec.md) AC-19: the five screen tests run after it. **HIL test `spike-load`,** last in the suite, after
  `relay-reconnect`. It starts from the first status line that says
  `net=up` after `relay-reconnect` ends and takes the first window from
  there, with the rig's traffic flowing throughout. It is skipped with a
  message when `relay-reconnect` did not pass or no placement line was seen
  (the pattern). Within a window, *Δs* is the rise of `uptime_s`, and a
  rise is last line minus first line. The window **passes** when all of
  these hold:
  1. traffic flowed: every line says `net=up` and `connects` does not
     change; `rx` rose by at least
     `(1 - relay.rate_tolerance) × relay.down_rate × (Δs - 1)` and `tx` by
     at least `(1 - relay.rate_tolerance) × relay.up_rate × (Δs - 1)`;
  2. every line after the first has
     `panel.content_hz - panel.fps_tolerance <= fps <= panel.content_hz + panel.fps_tolerance`;
  3. `late` rose by at most `panel.max_late` over the whole window;
  4. `overruns` did not rise and `stopped` is 0 in every line;
  5. every live placement with `hz > 0` has a calls line after the first
     and after the last status line, and its `calls` rose by at least
     `(1 - relay.rate_tolerance) × hz × (Δs - 1)` (each widget drew at its
     declared rate, not only the compositor);
  6. `resets` does not change and no banner line is seen.

  Whether it passes or fails, its message starts with one line
  `spike-load mode=<mode> scene=<name> budget_us=<n> window_s=<Δs> pass=<true|false>`
  followed by the window's numbers: `fps` least and most; the rise of
  `late`, `overruns`, `rx` and `tx`; the most of `frame_us_max`,
  `frame_us_avg`, `widgets_us_max`, `compose_us_max` and `present_us_max`;
  the least of `free_heap` and `free_psram`; and for each placement its
  module, `hz`, the rise of `calls`, the most of `us_avg` and of `us_max`.
  A failing window's message then names each condition that failed with
  the values. The harness tests cover a pass, each of the six conditions
  failing, both skips, and a window cut short by the `status` timeout,
  with the fake serial source and the fake relay rig of spec 182.
- AC-9. **A mode passes** when a dispatched flashing run of that mode, with
  scene `spike-plus5` and budget 16000 (the measurement budget, chosen so
  that a call is ended only when it alone would take nearly a whole frame,
  and each widget's true cost is seen), concludes with `spike-load` passed.
  *The chosen mode* is `interp` if `interp` passes, else `aot` if `aot`
  passes; otherwise there is none (AC-14).

**The measurement and the record**

- AC-10. **Four measurement runs, then two confirmation runs.** On the
  implementation's branch, after the machinery of AC-1 to AC-8 is in place
  and its `hil` check has run, dispatch four flashing runs at budget 16000:
  each mode with scene `spike` and with `spike-plus5`. Given a run did not
  report within 30 minutes, it is dispatched once more; given it fails for
  a reason that is not the rule (a test before `spike-load` failed, the
  board did not boot), the implementation fixes the cause and dispatches
  again; neither is counted as the mode's result. Before judging, the
  implementation may change the firmware to make a mode faster (the widget
  host, the compositor, the present path, sdkconfig, WAMR's build options,
  where memory lives) when the change keeps the ABI, the golden frames,
  the scenes, the content rate and the panel's configuration, and every
  test passing; each such change is in the dev-log with the numbers before
  and after it, and the four runs are repeated on the firmware that judges.
  *The panel's configuration* is the panel's size, chain, scan, driver,
  clock, colour depth, refresh rate and brightness, as `board.json` and the
  panel line give them; all render work stays on the render core (product spec
  section 3: rendering pinned to one core, networking to the other); work
  may be rearranged only within the render core and the render task, and
  splitting rendering across cores is not allowed here (AC-14's escalation
  may offer it to the maintainer). Given the first
  measurement chooses no mode, the profiling and optimization of AC-16 come
  before judging. Once a mode is chosen and AC-12 is applied, two confirmation runs on the
  PR's head: the `hil` check (the chosen mode, `spike`, the published
  budget) and one dispatched run of the chosen mode with `spike-plus5` and
  no budget input (so at the published budget); both conclude `success`
  with `spike-load` passed.
- AC-11. **The browser runs the identical modules.** The dev-log records
  the module lines of AC-4 from the measurement runs and, from one run of
  the implementation, the SHA-256 of each file `sdk/rust/build-widgets.sh`
  wrote to `target/widgets/` together with the result of spec 115's golden
  tests (under Node and in Chromium) run on those files in the same run.
  The hashes of each module are equal on the board and in that run; with
  the golden tests passing on both, the browser engine is shown to run the
  bytes the board runs. Given they differ, the dev-log says which, the
  implementation finds why (an absolute build path in a module, for one)
  and makes the widget build reproducible in `sdk/rust/build-widgets.sh` or
  `.cargo/config.toml`, with no change to a widget's source or frames, and
  records the matching hashes after the change.
- AC-12. **The chosen mode, recorded.** Given a chosen mode:
  - **The ADR.** The implementation adds
    `docs/decisions/<the ADR number reserved for its run>-wasm-execution-mode.md`:
    status accepted; decided by the rule of product spec 3.1 and 12.1 as
    this spec makes it checkable (an application of the maintainer's rule,
    not a new decision); the options (interpreter, AOT); for each mode the
    four runs' `spike-load` lines and whether it passed, with the run
    URLs; the decision; and its consequences (the default, the published
    budget, what AOT costs where it is chosen: `wamrc` built from LLVM in
    CI, a compile step before every image, the two WAMR port defects spec
    128's log records).
  - **The default.** Amending spec 128 AC-2 and AC-13: given the chosen
    mode is `aot`, the default of `PANELATOR_WASM_MODE` in Kconfig and in
    `build.sh` (unset: the default mode), the default of `hil.yml`'s `mode`
    input and the mode its other triggers build all become `aot`, and spec
    128's tests that assert `interp` as the default assert the default
    mode instead. Given `interp`, the default stays as it is. Either way the
    other mode still builds in CI.
  - **The budget.** Amending spec 128 AC-8: *B*, the published per-call
    budget, is the smallest multiple of 500 µs that is at least 1.25 times
    the largest `us_max` of any placement in the chosen mode's passing
    `spike-plus5` window, and at least 1000. `PANELATOR_WIDGET_BUDGET_US`'s
    default and `board.json`'s `runtime.budget_us` become *B*, and the
    Kconfig option's text no longer says "draft".
- AC-13. **The numbers, in `dev-logs/` and in the SDK documentation.**
  - The implementation's dev-log, `dev-logs/<date>-runtime-spike-measurement.md`,
    records for each run of AC-10 its URL, check name and conclusion, the
    runtime, module and conformance lines, the `spike-load` message, and
    three status lines with their calls lines; a table of the four runs
    side by side; the free heap and PSRAM each mode costs per added layer
    (the difference between its `spike` and `spike-plus5` least values,
    divided by 5); the per-call budget *B* and how it follows from AC-12;
    every change made under AC-10 with its numbers; AC-11's hashes; and the
    choice, or that there is none. It says that the runs read the console
    and that no one saw the panel.
  - Given a chosen mode, `sdk/widget-budget.md` (new) publishes the widget
    budget, under a page: the chosen mode and a link to the ADR; *B*, and
    that a call over it has its frame skipped and its instance replaced
    (spec 128 AC-8); the time left in a frame with the eight layers of
    `spike-plus5` (16,666 µs less the window's most `frame_us_max`); each
    spike widget's mean and longest call in the chosen mode, as examples of
    what a call costs; the composition's cost; the memory per layer; that
    the memory limit is the ABI's 4 pages; that `pn_init`'s budget is the
    unmeasured draft; and that every number comes from the dev-log, which
    it links. `sdk/rust/README.md` links it, and the sentence of
    `docs/widget-abi.md` that says the published budget "comes from the
    runtime measurement" links it instead; nothing else in the ABI document
    changes.
- AC-14. **If neither mode passes, nothing downstream changes.** Given no
  chosen mode after AC-10 (both modes' `spike-plus5` windows fail on the
  firmware the implementation judges with) and, since the maintainer's
  answer recorded in AC-16, after the work of AC-16 is done (its
  condition for escalating again holds), the implementation commits the
  machinery of AC-1 to AC-8 and the dev-log of AC-13, makes no change of
  AC-12 and no `sdk/widget-budget.md`, opens no pull request, and escalates
  a `technical` question to the maintainer: R2.Q8 says the runtime decision
  changes when WASM cannot hit 60 Hz, and that decision, like changing the
  rule, is the maintainer's. The question quotes each mode's `spike-load`
  lines and says which conditions failed and by how much, and its options
  include at least: a different runtime (R2.Q3's other options), a changed
  pass rule (fewer layers, a lower content rate), and further work on WASM
  with what the numbers say it would need (a slow widget or SDK function
  found, more memory moved, the second core), each with its cost.
- AC-15. **Documents.** `firmware/README.md` gains the live scenes'
  directories, the calls and module lines, the `scene` and `budget_us`
  inputs with the check names, and, given a chosen mode, the default mode
  and *B*. `tools/README.md` names `spike-load`, `--scene`, `--budget-us`
  and `spike.window_s`.
- AC-16. **When the first measurement passes no mode: profile and optimize
  the firmware, keeping the rule.** The first measurement (dev-log of
  2026-12-09, runs
  https://github.com/adam26davidson/panelator/runs/148435961727 and
  https://github.com/adam26davidson/panelator/runs/148428444423) failed
  conditions 2, 3 and 5 of AC-8 in both modes with `spike-plus5`, at about
  27 fps, with AOT 3 to 15 % faster per call than the interpreter and
  composition about 11.6 ms of the frame. The maintainer chose to continue
  WASM profiling and optimization and to keep the existing pass rule
  (maintainer answer, question #7557316957): "1. Continue WASM profiling and
  optimization, retaining the existing pass rule". So:
  1. **The rule is unchanged.** AC-8 and AC-9 hold as written: `spike-load`
     with `spike-plus5` at budget 16000, a stable 60 Hz with five more
     layers; `spike` and `spike-plus5` are not changed, and no change of
     AC-10 is a change of the rule. Until a mode is chosen, a `hil` check
     on the implementation's branch that fails at `spike-load` is the
     measurement's result; a fix of that check changes the firmware under
     AC-10 or this criterion, never `spike-load`, the scenes, `board.json`'s
     tolerances or the budget the `hil` run uses.
  2. **The missing evidence first.** The two `spike` runs at budget 16000
     that did not report are dispatched again and recorded, and AC-11's
     hashes and golden-test results are taken.
  3. **The profile.** The implementation measures on the board, in both
     modes with `spike-plus5`, where the eight-layer frame's time goes: the
     time inside host functions during `pn_update` (by host function, or
     grouped where one is negligible), the time to move each layer's pixels
     out of linear memory, composition per layer, the present path, and the
     rest of the render loop; and it records where each large buffer lives
     (each instance's linear memory, the layer buffers, the compositor's
     buffers, WAMR's heap and, in `aot`, the loaded code), in internal RAM
     or PSRAM. Profiling output is either fields appended at the end of the
     status or calls line or a line of its own starting `panelator profile `,
     which `tools/hil/src/lines.ts` parses and `spike-load`'s rule does not
     read; profiling that costs frame time is behind a Kconfig option that
     is off by default, and no run that judges a mode has it on
     *(agent's call)*. The dev-log gives the profile as a table per mode,
     with the run URLs.
  4. **The speed-ups.** From the profile, the implementation makes firmware
     changes within AC-10's limits (the widget host and its host functions,
     the layer copy, the compositor, the present path, sdkconfig, WAMR's
     build options, where memory lives, the order of work within the render
     task on the render core), each
     committed separately and logged with the numbers before and after it
     from a dispatched run, as AC-10 says. A change that makes no mode
     faster is reverted, and the dev-log keeps its numbers.
  5. **Judging again.** After the speed-ups, the four runs of AC-10 are
     repeated on the firmware that judges, and AC-9 decides: a chosen mode
     goes on to AC-10's confirmation runs and AC-12 to AC-13.
  6. **When to escalate again** *(agent's call)*. Given still no chosen
     mode, the implementation escalates under AC-14 only when the dev-log
     holds the profile of item 3 for both modes on the firmware that
     judges, every cost that profile shows above 1000 µs of the eight-layer
     frame has had at least one change tried under item 4 or the dev-log
     says why no change within AC-10's limits can reduce it, and the four
     runs of item 5 are recorded. The question then quotes the first and
     the last measurement side by side, the profile, and each change tried
     with its numbers, besides what AC-14 asks.

## 4. Design notes *(agent's calls)*

- **"Headroom for five more layers" is run, not extrapolated.** The rule
  could be read as "60 Hz with three, and enough spare time that five more
  would fit"; estimating that from spare time assumes a layer's cost, which
  is what is uncertain. Running eight layers measures it. The five added
  layers cycle the three widgets, so each kind of work is repeated, and they
  are full-panel and half-transparent, so composition is at its dearest
  (blending on every pixel). A real screen of eight layers is lighter; the
  test is meant to err that way.
- **"Stable 60 Hz" is the panel's own tolerances, held for two minutes,
  with every widget drawing.** `fps` within the panel's tolerance and
  `late` within `max_late` are spec 123's rules for the pattern, now held
  by the widgets. A compositor at 60 Hz with a widget cut off every call
  would pass a frame-rate rule while a widget never draws: spec 128's runs
  had about one overrun a frame. Requiring no overruns and each widget's
  calls at its declared rate closes that. Two minutes, not one window of
  ten seconds, because the status line is a five-second summary and a
  stall that recurs every minute would slip through one pair. The relay
  must be connected throughout, because the rule's "relay traffic running
  concurrently" is what a disconnected window would skip.
- **The measurement budget is 16000 µs.** At spec 128's draft of 4000 µs a
  call that needs 6 ms is ended every time, and its cost is never seen. At
  16000 µs only a call that would take the frame by itself is ended. The
  published budget then follows from what the chosen mode's widgets took
  (AC-12) with a quarter of margin, so the confirmation run shows the
  widgets drawing under it.
- **`spike-load` stays in the suite.** After this child every flashing
  `hil` run judges the default mode with the three widgets by the same
  rule, so a later firmware change that loses 60 Hz fails its own check.
  Before the decision it may fail the implementation's own `hil` check in
  `interp`; that is the measurement working, and AC-12 changes the default
  before the PR is ready.
- **The load scene is the firmware's, not the suite's.** The conformance
  suite holds the scenes every host is checked against with golden frames;
  `spike-plus5` has no golden frames and is a load for one host, so it
  lives in `firmware/scenes/`.
- **Identity by hash, not by a new channel.** The board prints what it
  embeds; the browser tests read files whose hash is printed beside them.
  Equal hashes and golden frames passing on both is the whole claim. Making
  the widget build reproducible is allowed because a build that is not
  would make the claim false for reasons unrelated to the runtime.
- **The ADR is the implementation's.** The decision is a measurement's
  result, so the spec cannot record it; the implement stage has an ADR
  number reserved for its run (ADR 0011), and the ADR records an
  application of the maintainer's rule, not a choice of the agent's.
- **Optimising before judging is allowed, on the firmware only.** The
  question is whether WASM on this board can do it, and the firmware's
  host is part of the answer; the widgets and the SDK are the measured
  subject, so changing them would measure something users will not write.
- **After a failed first measurement, profile before changing.** The first
  measurement put both modes near 27 fps with AOT barely faster, so the
  cost is mostly outside bytecode execution; a speed-up chosen without a
  profile would be a guess. AC-16 therefore asks for the frame's time split
  by where it goes before any speed-up, and bounds the work by the profile
  (every cost above 1 ms tried or shown irreducible) rather than by a count
  of attempts, so that a second escalation says what was tried and why the
  rest cannot move, which is what the maintainer would need to choose
  between the remaining options.

## 5. Interfaces and files

The implementation's file scope:

- `firmware/`: `scenes/spike-plus5.json` (new); `scripts/gen_tables.py`
  and `scripts/test_gen_tables.py` (AC-2, AC-4); `scripts/build.sh` (AC-5);
  `main/` (`render.c`, `Kconfig.projbuild`, `CMakeLists.txt`);
  `components/panelator_core/` (the calls and module line texts);
  `components/wasm/` (per-placement timing and counts, AC-3);
  `test/host/` (the host tests of AC-3 and AC-4); `README.md`. Under AC-10
  and AC-16, any firmware source (`firmware/components/wasm/`,
  `firmware/main/wasm/`, `firmware/components/panelator_core/wasm/` and
  `firmware/scripts/wasm/` among them),
  `firmware/main/Kconfig.projbuild` (the profiling option),
  `sdkconfig.defaults` and `sdkconfig.defaults.aot`.
  Given `aot` is chosen, the files that set the default mode (AC-12).
- `tools/hil/`: `board.json`, `src/lines.ts`, `src/cli.ts`, `src/run.ts`,
  `src/suite/spike-load.ts` (new), `src/suite/runtime-boot.ts`,
  `src/suite/call-budget.ts`, `src/suite/index.ts`, `src/last-good.ts`;
  `test/` (the harness and static tests).
- `.github/workflows/hil.yml` (AC-5, AC-6, AC-12), a sensitive path: the
  security review checks that the new inputs reach shell only through
  `env:` and are validated before use, that only a `hil` run stores a
  last-good image, and that triggers, permissions, the fork rule and
  concurrency are unchanged.
- `firmware/main/wasm/` and `firmware/components/panelator_core/wasm/`,
  sensitive paths (`firmware/**/wasm/**`; the live render loop, where
  linear memory and AOT code live, the drawing primitives and the layer
  copy): the security review checks that every bounds check on a module's
  memory is kept and that every call is still bounded by the budget.
- `firmware/scripts/wasm/`, a sensitive path (`firmware/**/wasm/**`; it
  holds `compile-aot.sh`, where wamrc's flags, the "WAMR build options" of
  AC-10 and AC-16 in `aot` mode, are set): the security review checks that
  `--bounds-checks=1` and `--stack-bounds-checks=1` are kept, that
  `check_memory.py` still runs before wamrc, and that the flags still emit
  the terminate check the budget relies on; other flags (such as
  `--opt-level`) may change.
- `firmware/components/wasm/`, a sensitive path (`firmware/**/wasm/**`):
  the security review checks that timing and counting add no path by which
  a module's call is not bounded, and that a call over its budget is still
  ended and its instance never called again. Under AC-16 it also checks
  that a speed-up there (host functions, the layer copy, where linear
  memory lives) keeps every bounds check on a module's memory and the
  budget's bound on every call.
- `sdk/widget-budget.md` (new), `sdk/rust/README.md`, and one sentence of
  `docs/widget-abi.md` (AC-13), given a chosen mode.
- `docs/decisions/<reserved>-wasm-execution-mode.md` (new), given a chosen
  mode.
- `sdk/rust/build-widgets.sh` or `.cargo/config.toml`, only under AC-11.
- `tools/README.md`; `dev-logs/` (the implementation's log).

Interfaces other work builds on: the calls and module lines (later children
may add fields at the end, never reorder or remove); the `panelator profile`
line of AC-16, if the implementation adds one (fields at the end only);
`spike-load` and its
rule (a later child that adds work to the render task keeps it passing);
the `scene` and `budget_us` inputs; the ADR and `sdk/widget-budget.md`
(`rest-of-v0` and the widget children cite the budget).

## 6. Verification

- `pnpm test` passes, with the harness tests of AC-6 and AC-8 and the
  static tests of AC-1, AC-5 and AC-12.
- CI's `test` job passes on the implementation PR, with `check-host.sh`
  running the host tests of AC-3 and AC-4 and both firmware builds.
- On the board, given a chosen mode: the four measurement runs and the two
  confirmation runs of AC-10, each with its URL and `spike-load` line in the
  dev-log; the `hil` check on the PR's head concludes `success`. The PR's
  description quotes the four `spike-load` lines, the choice and *B*.
- Given the first measurement chooses no mode: the profile and the
  speed-ups of AC-16 in the dev-log, each with its numbers and run URL, then
  the four runs repeated on the firmware that judges.
- Given none after AC-16: the escalation of AC-14, with the dev-log
  committed on the branch.

## 7. Open decisions

None.
