# 183. Firmware: the DMA buffer flip waits beside the content loop, so the next frame is drawn while the handover completes

Status: written 2026-12-08 for issue #659; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
corrects the present path of [spec 123](../123-firmware-panel-driver/spec.md)
and adds no new part of the design. It marks as amended
[spec 123](../123-firmware-panel-driver/spec.md) AC-7 (what `panel_present`
does; AC-1 here), AC-8 (a second task on core 1; AC-2 here) and AC-11 (where
a frame's present ends; AC-4 here),
[spec 128](../128-firmware-wasm-runtime/spec.md) AC-11 (a second task on
core 1; AC-2 here), and
[spec 182](../182-firmware-relay-client/spec.md) AC-13 (`core1_tasks` names
the new task; AC-2 here). Specs 123 and 128 are built, so their marks are
plain and this spec's build carries them out. Spec 182 is not yet built
(issue #433 open), so its mark applies once 183 is built.
Class: product. Domain: firmware (no sensitive path: nothing under
`.github/` and nothing under `firmware/**/wasm/**` changes).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
sections 3 and 4 ("Firmware is tested on the board", "Checks arrive with the
layer") and its children [spec 123](../123-firmware-panel-driver/spec.md)
(AC-7 to AC-11 and AC-14: the framebuffer, the task table, the pacing rule,
the status line, `frame-rate`),
[spec 128](../128-firmware-wasm-runtime/spec.md) (AC-17 to AC-19: what
`frame-rate` judges when the widgets run, the frame numbers, where frame time
goes) and [spec 182](../182-firmware-relay-client/spec.md) (AC-8, AC-12 and
AC-13: the core-1 task list and the status fields it adds);
[product spec](../../docs/product-spec.md) section 3 (full RGB framebuffer,
content at 60 Hz, the DMA library refreshes the panel independently of
content, rendering pinned to one core);
[design-tree](../../docs/design-tree.md) R2.Q8 (runtime spike first: the
spike needs the frame's time to be the content's, not the panel's);
[ADR 0009](../../docs/decisions/0009-spec-pr-marks-superseded-text.md) (the
marks).

## 1. Goal

The 60 Hz content loop passes spec 123's `frame-rate` test with about 85 µs
to spare: `frame_us_max` is 16,576 to 16,592 µs against a period of
16,666 µs (HIL check 144882490077 on fd6e273; spec 123's dev-log). The cause
is structural. `panel_present` ends in the pinned library's
`flipDMABuffer()`, whose S3 backend links the old DMA chain to the new one
and then blocks until the end of frame (EOF) of the new chain's tail: the
rest of the old chain's sweep plus one whole sweep of the new one, up to two
sweeps (2 × 7,783 µs at the 10 MHz the S3 backend really runs, the figure of
`firmware/test/host/test_panelator_panel.c:340`). The render task draws
nothing during that wait, so one frame costs up to two sweeps plus the draw,
and about 1 ms is left for drawing. Spec 128's runs show the same wait inside
every widget frame, where the dev-log could only estimate it ("present is not
measured on its own").

After this spec:

- the wait for the handover runs on its own task on core 1 while the render
  task draws the next frame, so a frame's time is its draw, its copy into the
  driver's back buffer and, only when the previous handover is not yet done,
  the rest of that wait;
- the panel never shows a half-drawn frame and the copy never writes a buffer
  the DMA still reads, as before;
- the status line reports the present's own time and the handover's time,
  so the runtime spike can see where a frame goes.

## 2. Out of scope

- **A third DMA buffer.** The pinned library has two (spec 123 AC-4); a third
  is a fork of the library. Section 4 says when it would be needed.
- **A faster copy.** The shadow-diff copy into the driver's back buffer is
  spec 123's and stays as it is; this spec only measures it.
- **What `frame-rate` judges.** Spec 123 AC-14's rule for the pattern and
  spec 128 AC-17's rule with the widgets are unchanged. No HIL rule is added
  on the new fields (section 4).
- **The widgets' speed and the choice of execution mode**:
  `runtime-spike-measurement`.
- **Brightness changes while the loop runs.** `panel_set_brightness` is
  called once at start today; live control is `rest-of-v0`'s, which decides
  how it meets the present task.
- **The pacing rule** (spec 123 AC-9), the framebuffer, the pattern, the
  compositor and the panel line, all unchanged.

## 3. Acceptance criteria

**The present path**

- AC-1. **`panel_present` starts the flip and does not wait for it.**
  `panel_present(fb)` does, in this order: (1) when a handover it started
  earlier is not yet complete, blocks until it is; (2) copies the framebuffer
  into the driver's back buffer by spec 123's shadow diff; (3) hands the flip
  to the present task (AC-2) and returns without waiting for the flip.
  The copy of step 2 starts only after the library's `flipDMABuffer()` of the
  previous handover has returned in full, so the driver's back buffer is no
  longer read by the DMA and the library's own back-buffer index has moved
  (the library's state is touched by one task at a time, never by two). The
  first call after `panel_start` waits for nothing. `panel_present` returns
  `panel_present_t { uint32_t flip_us; }`: the time, in microseconds, the
  handover this call waited on (or found complete) took from the present
  task's start of `flipDMABuffer()` to its return, 0 on the first call.
  Given the render task stops presenting, the panel keeps showing the last
  frame handed over at the same refresh rate (spec 123 AC-7, unchanged).
  `panel.h` says this in the function's comment; `panel_hub75.cpp` remains
  the one file that includes the library, and `flipDMABuffer()` is called in
  it only from the present task's function.
- AC-2. **The present task.** `firmware/main/tasks.h` gains the entry
  `present` on `RENDER_CORE`, with a priority above `render`'s and a stack
  the implementation sizes (not a pthread: it never calls WAMR). Its function
  is the panel's (`panel_present_task`, declared in `panel.h`, defined in
  `panel_hub75.cpp`): it blocks until `panel_present` hands it a flip, calls
  `flipDMABuffer()`, records the time the call took, and signals that the
  back buffer is free; then blocks again. It never spins and does no other
  work, so core 1 still runs only rendering (product spec 3). `render_start`
  creates it through `task_create` before the render task; given it cannot be
  created, `render_start` returns false and the firmware prints the panel's
  error line with `error=alloc detail=render_task`, as it does today when the
  render task cannot be created. The signals between the two tasks are FreeRTOS primitives owned by
  the panel component and never the render task's notification value, which
  the frame alarm uses (`render.c`). Spec 123 AC-8's static test still holds
  (`xTaskCreate` appears in `tasks.c` only), and a new static test in
  `tools/hil/test/firmware-panel.test.ts` checks that the table's core-1
  entries are exactly `render` and `present` and that `present`'s priority is
  above `render`'s. Wherever a list of the tasks allowed on core 1 exists in
  `tools/hil/board.json` when this spec is built (spec 182 AC-13's
  `core1_tasks`), it names `present`; `firmware/README.md` gives its reason.
- AC-3. **A frame no longer pays for its own flip.** With the render task
  waiting only for the previous handover, a frame's span (spec 123 AC-11)
  is its draw, its copy and the part of the previous handover still running
  when the draw ends. On the board, in the pattern build
  (`PANELATOR_CONTENT_PATTERN`, at spec 123's configuration), the two status
  lines `frame-rate` takes show `frame_us_max` at most a quarter of a content
  period (4,166 µs), `flip_us_max` below one content period, `late` not rising
  by more than `max_late` and `fps` within `fps_tolerance` of `content_hz`.
  This is recorded in the dev-log (AC-6), not added to `frame-rate`.

**What the board says**

- AC-4. **Two status fields.** The status line keeps every field it has, in
  order, and gains at its end, after the last field present when this spec is
  built (spec 182 AC-12's fields among them if that spec has landed),
  `present_us_max=<n> flip_us_max=<n>`: the longest `panel_present` call
  (from its start to its return, measured by the render task) and the
  longest `flip_us` it returned, both since the previous status line, both
  reset with `frame_us_max`. They are measured in the pattern build and with
  the widgets alike, and are 0 when the panel did not start or before the
  first frame. A frame's present (spec 123 AC-11's "end of its present")
  ends when `panel_present` returns; `frame_us_max` and `frame_us_avg`
  (spec 128 AC-18) keep their definitions with that meaning. The line stays
  a portable function in integers and fits `PC_LINE_MAX` (grown if needed)
  with every field at its largest value; the host tests cover the two new
  fields, their place at the end, the largest values, and the buffer one
  byte short.
- AC-5. **The harness reads them.** `tools/hil/src/lines.ts` reads
  `present_us_max` and `flip_us_max` by name when they appear after the
  fields of spec 128 AC-18, wherever other later fields stand, and a line
  without them parses as before with the two absent. `frame-rate` and
  `runtime-steady` judge nothing new; their messages, which carry the two
  lines, show the fields. The harness tests cover a line with the two fields
  last, a line with them followed by other fields, and an older line without
  them.

**Documents**

- AC-6. **Documents and the record.** `firmware/README.md` describes the
  present path: what `panel_present` waits for, the present task and why it
  is on core 1, what `present_us_max` and `flip_us_max` say, and the limit of
  section 4 (two sweeps and the copy must fit in one period). The
  implementation's dev-log records, with the check runs' URLs: the `hil`
  check on the PR's head (the widgets, `interp`), with three status lines,
  its `frame_us_max`, `frame_us_avg`, `present_us_max` and `flip_us_max`
  beside spec 128's dev-log figures for the same mode; and one run of a
  pattern build (a temporary commit selecting `PANELATOR_CONTENT_PATTERN`,
  reverted before the PR is ready, as spec 128's probe was), with three
  status lines and whether AC-3's figures were met. It says that the runs
  read the console and that no one saw the panel. Given a run did not report
  within 30 minutes, the log and the PR say so and claim no board result for
  it.

## 4. Design notes *(agent's calls)*

- **A task beside the loop, not a third buffer.** The library blocks inside
  `flipDMABuffer()` and offers no flip that returns early; its double
  buffering is a boolean, so a third DMA buffer means forking the pinned
  library (spec 123 AC-4), a large change for a gain only a geometry with a
  longer sweep would need. Moving the wait to a task that only blocks costs
  one small stack and keeps the library as it is. The wait cannot simply be
  moved later in the render task's loop: the task would still spend it
  without drawing, and two sweeps plus the draw would still have to fit in
  one period.
- **On core 1, above the render task.** Product spec 3 pins rendering to one
  core, and the handover is rendering. The task spends its life blocked on a
  semaphore the library gives from its EOF interrupt; its priority above the
  render task's lets it run at once when that happens, even while the widgets
  run for most of a frame, so the back buffer is freed as soon as the DMA has
  let go of it. A task on core 0 would put the panel's pace behind the
  network.
- **What still bounds a frame.** The handovers follow each other no faster
  than one handover plus one copy: from one flip's start, the DMA needs up to
  two sweeps, then the next copy writes the freed buffer. At 128×64 chain 1
  that is about 15.6 ms plus the copy, inside 16.67 ms when the copy is under
  about 1 ms, as it is for the pattern, which changes one column a frame.
  The widgets' copy is measured by `present_us_max` (it includes any wait
  for the previous handover, so it is an upper bound on the copy); when the
  runtime spike finds copy plus handover over a period, the next levers are a
  cheaper copy or a third buffer, and a geometry whose two sweeps alone
  exceed a period (chain 2 at this clock) cannot hold 60 Hz with two buffers
  at all. The status fields make each of these visible on the board.
- **No new HIL rule.** `flip_us_max` is a property of the panel and could be
  judged in every run, but the library notes that an old chain's EOF can come
  late or its next link be prefetched, which can make a rare handover a sweep
  longer; a rule on the window's maximum would then fail a run whose frames
  were on time. The effect that matters is already judged: a late handover
  delays the next present, which shows in `late`, `fps` and, for the
  pattern, `frame_us_max` (spec 123 AC-14).
- **The meaning of "presented".** A frame counts as presented when it is
  handed to the driver. The panel starts showing it at the end of the old
  chain's current sweep, at most one sweep later, which is when it started
  showing before this change too: only the second sweep, which proves the
  old buffer is free, has left the frame's span. AC-9's deadlines and the
  `late` count keep their rule.
- **Order with spec 182.** Spec 182 (issue #433) is being built beside this
  spec. Both append status fields at the end of the line and the harness
  reads this spec's two by name, so either may land first; the later one's
  fields come last. Spec 182 AC-13's `core1_tasks` is marked to name
  `present` once this spec is built: if spec 182 lands first this spec's
  build adds the name, and if this spec lands first spec 182's build lists
  it (its AC-13 sets the list to the tasks the board shows).

## 5. Interfaces and files

The implementation's file scope:

- `firmware/components/panel/`: `include/panel.h` (`panel_present_t`,
  `panel_present`'s return and comment, `panel_present_task`),
  `panel_hub75.cpp` (the handover, the present task's function, its
  semaphores).
- `firmware/main/`: `tasks.h` (the `present` entry and the header comment),
  `render.c` and `render.h` (create the present task; measure
  `present_us_max` and `flip_us_max` in the counters), `main.c` (the two
  fields into the status line).
- `firmware/components/panelator_core/`: `include/panelator_core.h`
  (`pc_status_t` gains the two fields; `PC_LINE_MAX` if needed),
  `panelator_core.c` (`pc_format_status`).
- `firmware/test/host/`: the status line's tests.
- `tools/hil/`: `src/lines.ts`, `board.json` (only `core1_tasks`, when it
  exists), `test/` (the parser's tests and the static test of AC-2).
- `firmware/README.md`; `dev-logs/` (the implementation's log).

Interfaces other work builds on: `panel_present`'s contract of AC-1 (the
compositor and the pattern still draw into `pc_fb_t` and call it once a
frame); the `present` task in the table (spec 182's core-1 list); the two
status fields (`runtime-spike-measurement` reads them with `frame_us_max`,
`frame_us_avg`, `widgets_us_max` and `compose_us_max` to say where a frame
goes).

## 6. Verification

- `pnpm test` passes, including the parser tests of AC-5 and the static test
  of AC-2.
- CI's `test` job passes: `check-host.sh` builds and runs the host tests
  (the status line of AC-4) and builds the firmware.
- The `hil` check on the implementation PR's head concludes `success` with
  every test passed, and the pattern-build run of AC-6 meets AC-3's figures;
  both are recorded in the dev-log with their URLs.

## 7. Open decisions

None.
