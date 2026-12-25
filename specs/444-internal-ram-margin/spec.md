# 444. The internal RAM left with WiFi up: reported in the status line, held above a floor by a rig test, and widened by two stacks in PSRAM

Status: written 2026-12-25 for issue #1249 (a finding of a fix run of issue
#446); a spec derived from its parent design needs no maintainer approval
(delivery-system design section 11). It marks as amended two units of
[309-hil-claim-push-frame](../309-hil-claim-push-frame/spec.md): AC-6 (by
AC-6 here) and AC-11 (by AC-7 here), both for the suite's last place. Spec
309 is built (issue #1222 is closed), so the marks are plain and this spec's
build carries them out. It changes no other spec: the status line grows at
its end, as spec 106 provides, and the frame dump's memory (spec 280 AC-2)
stays as it is. Changed 2026-12-25 in answer to the plan stage, which found
two gaps: the buffer the longer status line needs (AC-1, "The line's
buffer") and how a task with its stack in PSRAM ends (AC-5, "How such a
task ends"), with what rests on them in AC-7, AC-8 and sections 4 to 6.
Class: debt. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Firmware is tested on the board");
[spec 106](../106-firmware-project-and-hil/spec.md) (the status line, which a
later spec may extend at its end);
[spec 123](../123-firmware-panel-driver/spec.md) AC-8 (the one table of the
firmware's tasks);
[spec 280](../280-hil-portal-screen/spec.md) AC-2, "The task's memory", and
AC-3 (the stack that stopped the access point, and the `internal` of the
portal's diagnostic line);
[spec 294](../294-portal-accepts-a-client/spec.md) AC-3, AC-6 and AC-9 (what
freed the internal RAM the portal has today, the floor on `largest`, and how
a rig run is written up);
[spec 423](../423-hil-result-read-drops-unknown-properties/spec.md) AC-5 (the
rule for growing the HIL result, which this spec does not need: section 5);
[ADR 0013](../../docs/decisions/0013-test-board-gate-before-firmware.md) (the
board's tests gate a firmware change).

## 1. Goal

The panel's DMA buffers and the render task's stack take most of the
ESP32-S3's internal RAM. What is left once WiFi is up is small: on
2026-12-18, in the test image, the portal's diagnostic lines showed 9203 to
9459 bytes free with the access point up, and `free_heap` less `free_psram`
was 24367 to 24715 bytes as a station
(`dev-logs/2026-12-18-hil-portal-screen.md`). A task stack of 6144 bytes in
internal RAM once stopped the access point (`wifi start: ESP_ERR_NO_MEM`,
pull request #1161). The margin is written down only in comments, the status
line carries no figure for it and no lowest value, and no test fails on a
shrinking margin until WiFi does not start.

After this spec:

1. every status line carries the free internal RAM and its low-water mark
   since boot (AC-1), and the harness reads both (AC-2);
2. a rig test, `internal-ram`, reads the low-water mark of every boot of the
   run that had WiFi up, as a station and as the portal's access point, and
   fails, naming the mode, the figure and the floor, when one is under the
   floor of its mode (AC-3, AC-4, AC-6). Its message carries the figures on
   every run, so the margin left for the next task or buffer is a number in
   each `hil` result;
3. the stacks of two tasks that need no internal RAM move to PSRAM, by a rule
   written beside the task table (AC-5);
4. `firmware/README.md` states the figures' meaning, the floors and the rule,
   and a dev-log states what a rig run measured (AC-8, AC-9).

## 2. Out of scope

- Any other change to what lives in internal RAM: the panel's buffers, the
  render and present tasks, the relay's frame buffers (spec 182 AC-7), the
  stacks ESP-IDF creates for its own tasks, the cache sizes and every setting
  of `firmware/sdkconfig.defaults`. Only a comment changes there (AC-8).
- The portal's diagnostic lines and `portal-join`'s floor on `largest` (spec
  280 AC-3, spec 294 AC-6). They stay as they are; the new fields are in
  every image and need no option.
- The HIL result's contract. No property is added to the result or to
  `schemas/scheduler/hil-result.json`, and the scheduler changes nothing
  (section 5).
- A budget of internal RAM for each milestone still to build (OTA, assets,
  feeds, the key-value store and logs). Their specs read the margin from this
  spec's test and spend it; this spec divides nothing among them.
- A check on the device itself (a refusal to start a task, a warning line)
  when the margin is small. The board only reports.
- The physical rig. The test reads console lines only; it needs no panel and
  asks for no optical check (`hardware/status.yaml`).

## 3. Acceptance criteria

**The board reports**

- AC-1. **Two fields at the end of the status line.** Given any image
  (release or test, `interp` or `aot`), when the status task formats a status
  line, then the line ends with ` free_internal=<bytes> min_internal=<bytes>`
  after `relay_read_us_max=<n>`, both unsigned decimal, and no earlier field
  changes its name, place or meaning.
  - `free_internal` is `heap_caps_get_free_size(MALLOC_CAP_INTERNAL)` less
    `heap_caps_get_free_size(MALLOC_CAP_RTCRAM)`, 0 where the second is the
    larger: the quantity the portal's diagnostic line already calls
    `internal` (spec 280 AC-3), so the two lines agree.
  - `min_internal` is `heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL)`
    less `heap_caps_get_minimum_free_size(MALLOC_CAP_RTCRAM)`, 0 where the
    second is the larger: the low-water mark since boot. ESP-IDF keeps a
    low-water mark for each heap and this is their sum, so it is never above
    the lowest total that was free at one moment. It never rises within a
    boot.
  - Both are read where `free_heap` and `free_psram` are read
    (`status_task`), allocate nothing, and are fields of `pc_status_t`
    printed by `pc_format_status`.
  - **The line's buffer.** *(agent's call)* The status line gets a size of
    its own: `panelator_core.h` gains `#define PC_STATUS_LINE_MAX 960U`, the
    status task's line buffer (`char line[...]` in `status_task`) has that
    size, and the line with every field at its longest fits it, terminator
    included. `PC_LINE_MAX` stays 912; its comment now says that it bounds
    every line but the status line, whose bound is the new constant. No
    other buffer of the firmware changes its size. The count behind 960: the
    host test's longest line is 905 characters at this spec's writing
    (measured by compiling `pc_format_status` with that test's record), the
    two fields at their longest (` free_internal=4294967295
    min_internal=4294967295`) add 49, and the terminator one: 955 bytes.
    Should the count differ on the implementation's head (a field added on
    `main` in between), the value is the smallest multiple of 16 that holds
    the longest line and its terminator, and the pull request's description
    says so. Why not a larger `PC_LINE_MAX`: section 5.
  - The status task's stack stays 5120 bytes; the buffer takes 48 more of
    it. *(agent's call)* Should a `hil` run of the pull request show a stack
    overflow in task `status`, the fix raises that entry's `stack_bytes` in
    steps of 1024, which costs PSRAM only (AC-5), and AC-8's table gives the
    value built.

- AC-2. **The harness reads them.** Given a status line, when
  `parseStatus` of the harness reads it, then the result carries
  `free_internal` and `min_internal` as numbers when the line has both fields
  (in that order, each followed by a space or the end of the line), and
  carries neither key when the line has neither, as an older image's line
  does. Every other key is as before, so a line of an older image parses as
  it did.

**The rig test**

- AC-3. **`internal-ram` judges each boot's low-water mark.** The suite gains
  one test, `internal-ram`. It first reads what the board has printed so far
  (`board.drain()`), then takes every line the run has read. It resets
  nothing, writes nothing to the board and waits for no further line.
  - *A boot* is the lines from one boot banner up to the next. Lines before
    the first banner belong to no boot, and a boot whose banner names
    another image than the commit under test (an image the board held
    before the flash, compared as the harness's banner test compares it) is
    not judged.
  - A boot is *a portal boot* when one of its status lines has
    `setup=portal`. Otherwise it is *a station boot* when one of its status
    lines has `net=wifi` or `net=up`. Any other boot had no WiFi and is not
    judged. *(agent's call)* A boot that showed the portal and then joined a
    network counts as a portal boot only: its low-water mark covers the
    access point, which is the tighter mode.
  - *A boot's figure* is the lowest `min_internal` among its status lines
    that carry the field. *A mode's figure* is the lowest figure of its
    boots.
  - Given no boot banner was seen, the test is skipped with a message, as
    the other tests are. Given no boot of the run is a portal boot or a
    station boot, it is skipped with the message that no boot of the run had
    WiFi up.
  - Given a judged boot none of whose status lines carries `min_internal`,
    it fails, saying that the status lines carry no `min_internal`.
  - Given a mode's figure is under the floor of that mode (AC-4), it fails.
    The message starts `internal RAM under the floor: ` and goes on as the
    passing message does.
  - Otherwise it passes. The message gives, for each mode, in the order
    station, portal: `<mode> min_internal=<n> free_internal=<m> floor=<f>
    boots=<k>`, where `<m>` is the lowest `free_internal` of that mode's
    boots and `<k>` their count, or `<mode> not seen` for a mode with no
    boot. A mode that was not seen does not fail the test: the tests that
    need that mode fail or skip for themselves.
  - The outcome carries no `cause`: a low margin is the image's, not the
    link's.

- AC-4. **The floors.** `tools/hil/board.json` gains
  `expected.memory`, an object with `station_min_internal` and
  `portal_min_internal`, both 8192 (bytes). The harness's configuration
  reader refuses a file in which either is missing or is not an integer of
  0 or more, naming the key as it names the others. *(agent's call)* Why
  8192, and why not a figure taken from a run: section 5. The implementation
  and its fix runs do not lower a floor to make the test pass (AC-5 says
  what they do instead).

**More headroom**

- AC-5. **Two stacks in PSRAM, by a written rule.** The field `psram_stack`
  of `task_spec_t` and the branch of `task_create` that honours it exist in
  every image, no longer only with `CONFIG_PANELATOR_FRAME_DUMP`. The comment
  on the field states the rule: a task's stack may be in PSRAM when (a) the
  task never calls a flash API, reading or writing (NVS, the LittleFS volume,
  a partition), since the cache is off during a flash operation and a stack
  in PSRAM cannot be reached then; (b) the task is not on the render core,
  where a stack behind the cache would cost the picture; (c) it is not a
  pthread (`posix`), which this table creates without that choice; and (d)
  it never deletes itself: it runs for the whole boot, or it ends as "How
  such a task ends" below says. The task's control block stays in internal
  RAM.
  - `status` (5120 bytes) and `dns` (4096 bytes) get `.psram_stack = true`.
    *(agent's call)* On `main` at this spec's writing the status task formats
    and prints lines from counters other tasks keep (`relay_status`,
    `board_time_status`, `render_take_counters`, the calls lines) and the DNS
    task only uses its socket; neither reaches a flash API. The
    implementation checks this again on its own head by reading what each
    task calls, the portal's diagnostics included, and says so in the pull
    request's description.
  - **How such a task ends.** *(agent's call)* ESP-IDF v5.5.6 creates a
    task with a stack of given capabilities from a stack and a control block
    it allocates itself, as a static task
    (`xTaskCreatePinnedToCoreWithCaps`, in the image's
    `components/freertos/esp_additions/idf_additions.c`, read for this
    spec). Only `vTaskDeleteWithCaps` frees the two: after a plain
    `vTaskDelete` both stay allocated for the rest of the boot. And
    `vTaskDeleteWithCaps` called by the task on itself creates a helper task
    with a stack in internal RAM and aborts when that fails. So:
    - `firmware/main/tasks.h` declares, and `firmware/main/tasks.c` defines,
      `void task_delete(const task_spec_t* spec, TaskHandle_t handle)`: it
      calls `vTaskDeleteWithCaps(handle)` when `spec->psram_stack` and
      `vTaskDelete(handle)` otherwise. It is called by another task than the
      one deleted, with that task's handle (never `NULL`, never the
      caller's own), once the task has signalled that it is done; the
      function's comment says so. It is the only place the firmware deletes
      a task of the table by its handle, as `task_create` is the only place
      it creates one.
    - `dns_task` no longer ends with `vTaskDelete(NULL)`. After it has given
      `s_dns_exited` it parks: it blocks for ever and never returns
      (`vTaskSuspend(NULL)` in a loop, or the like). `dns_start` asks
      `task_create` for the task's handle and keeps it. Where the portal
      has taken `s_dns_exited` (in `dns_stop`, and in `dns_start` when the
      socket could not be bound), it then calls
      `task_delete(&k_tasks[TASK_DNS], handle)` and forgets the handle.
      Nothing else in `firmware/main/provisioning/portal.c` changes: the
      socket, the replies, the two semaphores and the order of `portal_run`
      are as they are.
    - So after each portal that ends, in success or in failure, the DNS
      task's stack and control block are free again, as they are today, and
      no helper task is created: the deletion runs on the task that ran the
      portal.
    - `status` and `dump` run for the whole boot and are never deleted.
  - `dump` keeps its PSRAM stack. `render` and `present` (render core),
    `relay` (it stores what the backend sends in NVS, the timezone rule for
    one) and `button` (the factory reset's wipe runs on it) keep theirs in
    internal RAM.
  - When a `hil` run of the pull request shows a mode's figure under its
    floor, the fix is more headroom under this rule or a smaller internal
    allocation in the code this spec already changes, never a lower floor.
    When nothing more qualifies, the stage says so in its result with the
    figures, and the floor is then a matter for this spec's revision.
  - Given either task cannot be created, the firmware behaves as it does
    today for a task that is not created (the status task's error line, the
    portal's failure at its DNS step).

**The suite, the tests, the documents and the run**

- AC-6. **Its place in the suite.** `internal-ram` is the suite's last test,
  after `provision-claim-push`, so that it sees every boot of the run. Every
  earlier test keeps its place and its behaviour. (Spec 309 AC-6 called
  `provision-claim-push` the last test and carries this spec's mark.)

- AC-7. **Unit tests,** run by `pnpm test` except where said:
  - the host test of the status line (`pc_format_status`) asserts the two
    fields at the line's end with given values. Its test of the longest line
    sets both fields to `UINT32_MAX`, formats into a buffer of
    `PC_STATUS_LINE_MAX`, and asserts that the length is under that constant
    and that the line ends ` free_internal=4294967295
    min_internal=4294967295` (one line, a single space between the fields),
    so nothing is cut off. It runs with the firmware's other host tests;
  - `parseStatus`: a line with both fields gives both numbers; a line that
    ends at `relay_read_us_max` gives neither key; the existing assertions on
    older lines hold unchanged;
  - `internal-ram` with the harness's fakes, one case each: both modes at or
    above their floors (pass, with the message of AC-3, both modes and their
    boot counts); the portal's figure one byte under its floor (fail, the
    message starting `internal RAM under the floor: ` and holding
    `portal min_internal=8191`); the same for the station; a figure equal to
    the floor (pass); a boot with `setup=portal` and later `net=up` counted
    as a portal boot only; a run with station boots and no portal boot
    (pass, `portal not seen`); a run with no WiFi boot (skip); a judged boot
    whose lines carry no `min_internal` (fail); a boot of another image,
    with WiFi up and a figure under the floor, not judged; no banner (skip); and a
    figure taken as the lowest of a boot's lines and of a mode's boots, not
    the last one read;
  - the configuration reader refuses a `board.json` without
    `expected.memory`, and one with a negative or fractional floor, and the
    repository's file holds 8192 for both;
  - the suite's order: its last two tests are `provision-claim-push` and
    `internal-ram`, in that order. The existing assertions that find a test
    by counting from the suite's end are changed to count one more, and
    assert the same neighbours as before; the list of a whole healthy run
    gains `internal-ram` with status `pass` at its end, and the fakes' status
    lines of a healthy run carry the two fields above the floors;
  - a source test over `firmware/main/tasks.h`: the entries of `status`,
    `dns` and `dump` hold `.psram_stack = true`; no other entry does; and the
    field is declared outside any `#if`;
  - a source test of how such a task ends (AC-5): `firmware/main/tasks.h`
    declares `task_delete`; `firmware/main/tasks.c` holds
    `vTaskDeleteWithCaps(`, and no other file under `firmware/main/` does;
    `firmware/main/provisioning/portal.c` holds no `vTaskDelete` (which the
    longer name also contains), holds
    `task_delete(&k_tasks[TASK_DNS],`, and no longer passes `NULL` as the
    handle where it creates the DNS task;
  - a source test of the line's buffer (AC-1): `panelator_core.h` defines
    `PC_LINE_MAX` as `912U` and `PC_STATUS_LINE_MAX` as the value built, and
    `status_task` in `firmware/main/main.c` declares its line with
    `PC_STATUS_LINE_MAX`.

- AC-8. **The documents.**
  - `firmware/README.md`: the status line's description gains the two
    fields with AC-1's definitions, and says that the status line's bound is
    `PC_STATUS_LINE_MAX`, so a later field of the line raises that constant
    and no other buffer. A new section, "Internal RAM with WiFi
    up", says what takes internal RAM (the panel's buffers, the render
    task's stack, the WiFi driver), gives the two floors and where they are
    set, says that `internal-ram`'s message in each `hil` result is where
    the current margin is read, gives AC-5's rule, how a task with its
    stack in PSRAM ends and why (`task_delete`), with a table of every task
    of the table (name, stack bytes, where its stack lives and why), and
    says what a later change does when it needs internal RAM: read the
    margin first, and take PSRAM by capability where the rule allows.
  - `firmware/sdkconfig.defaults`: the comment that opens the internal RAM
    settings ("Internal RAM: the panel's DMA buffers and the render task's
    stack need most of it") gains one sentence naming the two status fields,
    the test and this spec. No setting changes.
  - `tools/README.md`: where it describes the harness and its tests, it
    gains `internal-ram` in one or two sentences, with `expected.memory`.

- AC-9. **The run, written up.** The implementation pull request's `hil` run
  on its final head passes with `internal-ram` passing. A dev-log under
  `dev-logs/` gives: the id and head of one passing `hil` run of the pull
  request; `internal-ram`'s message from it; the figures of 2026-12-18 quoted
  in section 1 beside it, with the note that those are sampled values of
  other quantities (`internal` of the diagnostic window; `free_heap` less
  `free_psram`, which includes RTC memory) and so are compared only roughly;
  the bytes each of AC-5's two moves freed, where two runs show it; and the
  margin left above each floor. It holds no password, code, link or address.
  Who writes it and from which run is as spec 294 AC-9 gives it under "Who
  writes the run up, and which run": no stage waits for the checks of its own
  push; a stage run that finds a passing run of the pull request writes it
  up; one that finds none says in the dev-log and its result that the run is
  not yet written up; and a review of a head whose `hil` check has passed and
  whose dev-log names no such run reports that under this criterion.

## 4. Interfaces and files

Firmware:

- `firmware/components/panelator_core/include/panelator_core.h` and
  `firmware/components/panelator_core/panelator_core.c`: the two fields of
  the status record and of the line, `PC_STATUS_LINE_MAX`, and the comment
  on `PC_LINE_MAX` (AC-1).
- `firmware/main/main.c`: the status task reads the two figures, and its
  line buffer has the new size (AC-1).
- `firmware/main/tasks.h` and `firmware/main/tasks.c`: the field and its
  rule in every image, the two entries, and `task_delete` (AC-5).
- `firmware/main/provisioning/portal.c` (a sensitive path): `dns_task`,
  `dns_start` and `dns_stop` only, as AC-5 says under "How such a task
  ends".
- `firmware/test/host/test_panelator_core.c`: its status line assertions
  gain the two fields, and its test of the longest line uses
  `PC_STATUS_LINE_MAX` (AC-7). `firmware/test/host/test_network.c` where it
  builds or asserts a whole status line.
- `firmware/sdkconfig.defaults`: one comment (AC-8).
- `firmware/README.md` (AC-8).

The other sources under firmware/main/provisioning/, and firmware/main/net.c
and firmware/main/relay.c, are sensitive paths and are not changed: the DNS
task's stack is placed by the task table, and the line buffers of those
files keep `PC_LINE_MAX`, which keeps its value.

The harness (tools/hil/ is a sensitive path; these are the files the
implementation changes or adds there):

- `tools/hil/src/lines.ts`: the two optional keys of a status line (AC-2).
- `tools/hil/src/suite/internal-ram.ts`, new: the test (AC-3).
- `tools/hil/src/suite/index.ts`: the test at the suite's end (AC-6).
- `tools/hil/src/config.ts` and `tools/hil/board.json`: the floors (AC-4).
- `tools/hil/test/`: a new test file for `internal-ram`, and the existing
  files that change (AC-7): `tools/hil/test/fakes.ts` (the healthy run's
  status lines); `tools/hil/test/pure.test.ts` (the parser and the
  configuration reader); `tools/hil/test/run.test.ts` (the list of a whole run);
  `tools/hil/test/time.test.ts`, `tools/hil/test/provisioning.test.ts`,
  `tools/hil/test/network.test.ts`, `tools/hil/test/screens.test.ts`,
  `tools/hil/test/portal.test.ts` and `tools/hil/test/portal-join.test.ts`
  (each finds its tests by counting from the suite's end);
  `tools/hil/test/firmware-panel.test.ts` or another of the source tests
  there (the task table, how a task with a PSRAM stack ends, and the line's
  buffer). Any other file of that directory whose fakes run
  the whole suite and so meet the new test.

Documents: `tools/README.md` (AC-8) and one new file under `dev-logs/`
(AC-9).

Not changed: the result's schema and everything under tools/scheduler/; the
workflows under .github/; any spec's text (this spec's marks are written by
its own pull request).

Tests that pin what changes, found by searching the tests for the status
line's last field, the task table, the suite's order and the configuration
file: those listed above. The tests that read `firmware/main/tasks.h` for
the button's stack (firmware-wipe), the relay's entry (firmware-net) and
each entry's name, core and priority (firmware-panel) match text this spec
leaves as it is and need no change. The same holds for the three tests the
searches for `PC_LINE_MAX`, `xTaskCreate` and the portal's source file
found: the button's files still hold no `PC_LINE_MAX` (firmware-wipe);
`xTaskCreate` is still matched in firmware/main/tasks.c only
(firmware-panel), since `task_delete` holds no such text; and the portal's
open hook, which firmware-net reads from the portal's source, is not
touched.

## 5. Design notes (agent's calls)

**Why a low-water mark, and why per boot.** A status line every five seconds
samples the heap; WiFi fails on the lowest moment between two samples (the
start of the access point, a client's join, a handshake). ESP-IDF already
keeps that minimum for each heap, at no cost. It is kept since boot, so one
boot gives one figure, and the suite already boots the board in both modes:
with a stored network (the relay tests) and after a factory reset (the
portal tests). The test therefore needs no step of its own on the board and
runs last.

**Why the floors are 8192 bytes, and absolute.** The floor is not "a little
under today's figure". It says what must still fit: the allocation that
stopped the access point was one task stack of 6144 bytes, and the stacks of
the task table that are not the render or relay task are 3072 to 6144 bytes.
With 8192 bytes never used in a boot, one more such stack would still have
left WiFi starting, so the test fails one ordinary allocation before WiFi
does, which is what the issue asks. The distance between a mode's figure and
its floor, printed on every run, is then what later work may spend. A floor
derived from the pull request's own first run would have no value until that
run exists and would bless whatever the margin happens to be. The low-water
marks are not known at this spec's writing, since no image prints them: the
sampled figures of section 1, plus the 9216 bytes of AC-5 in the portal and
5120 as a station, put the sampled margin near 18 KB and above 20 KB, which
leaves room for a dip of several kilobytes. If a run shows otherwise, AC-5
says what follows. The two modes have a key each so that one can be raised
later without the other.

**Why `internal` less RTC memory.** The RTC heap is internal but is not
DMA-capable (the run of 2026-12-18 printed `internal=19 dma=19`: without it,
the two are the same memory). Spec 280 AC-3 already
reports internal RAM without it, and a figure that included it would hide
several kilobytes the WiFi driver's DMA-capable requests cannot use.

**Why the result's contract does not grow.** The result's `board` object
holds the values of one status line, the run's last, which would be whichever
boot came last. The figures that matter are per mode, and the test's message
carries them in every result's `tests` entry, which the contract already
has. So no property is added, `schemas/scheduler/hil-result.json` and the
scheduler stay as they are, and spec 423's rule for growing the result is
not needed. The failing test names its cause in its name and message; a new
value of `cause` would be a new enum value, which that rule makes a
two-build change, for nothing a reader needs.

**Why the status line gets its own bound, not a larger `PC_LINE_MAX`.**
`PC_LINE_MAX` sizes every line buffer of the firmware: three static ones
(`s_line` of the network, portal and relay sources, which are internal RAM,
since the image keeps `.bss` there) and some eighteen on the stacks of the
render, relay, main, status and dump tasks. Only the status line comes near
it; every other line is far shorter. Raising it to 960 would take 144 bytes
of internal RAM, in a spec whose subject is that margin, and 48 bytes from
every stack frame that holds a line, on stacks whose headroom nothing
reports. That has gone wrong before: the constant grew from 832 to 912 as
the status line grew, and the button task's stack overflowed in the wipe
(spec 438, which took `PC_LINE_MAX` off that stack). With a bound of its
own the status line costs 48 bytes of one stack, the status task's, which
AC-5 moves to PSRAM: no internal RAM at all. A later field of the status
line then raises `PC_STATUS_LINE_MAX` alone. `PC_LINE_MAX` is not lowered
here: what the other lines need was not measured.

**Why another task deletes the DNS task.** The plan stage found that a task
created with a PSRAM stack and deleted with `vTaskDelete(NULL)`, as
`dns_task` deletes itself today, frees nothing; ESP-IDF's source confirms it
(AC-5). Three ways out were weighed. Leaving `dns` in internal RAM gives up
4096 bytes in the portal, the mode whose sampled margin is the smaller
(section 1). `vTaskDeleteWithCaps(NULL)` from the task itself makes ESP-IDF
start a helper task with an internal stack while the access point may still
be up, and abort when it cannot: the failure this spec is about, moved to
the portal's end. Deleting by handle from the task that ran the portal
needs neither: that task already waits for the DNS task's last signal, and
ESP-IDF then suspends the task, waits until it runs on no core, deletes it
and frees both blocks before it returns. `task_delete` chooses the call by
the table's entry, so the portal's source does not know where the stack
lives, and it is right for an entry with an internal stack too.

**Why `status` and `dns`.** They are the two tasks of the table that meet
the rule. The DNS task exists only with the portal, the tighter mode, and the
status task in both. The status task runs once in five seconds, so what its
stack's cache misses cost the render core is far below what `frame-rate` and
the relay tests allow; those tests run in the same `hil` check and would
show it. The stacks ESP-IDF creates for its own tasks (the event loop, the
timers, the TCP/IP task, the WiFi task) are not moved: their stacks are ESP-IDF's to
place, and which of them may leave internal RAM was not looked into here.
The portal's HTTP server already has its stack in PSRAM.

## 6. Verification

- CI's required `test` check runs `pnpm test`, which carries AC-7's tests
  of the harness, the configuration reader, the suite's order and the task
  table. The host test of the status line runs where the firmware's host
  tests run today.
- The required `hil` check of the implementation pull request runs the
  pull request's harness and image on the rig: `internal-ram` passes there
  with both modes seen (AC-3, AC-4), and every earlier test passes as
  before, `frame-rate`, the relay tests, `portal-screen` and `portal-join`
  among them (AC-5).
- The review, by reading the head and the diff it is handed:
  - the status line's two fields and their definitions (AC-1), and that no
    earlier field moved;
  - the test's rules against AC-3, and that it does nothing to the board;
  - both floors are 8192 in `tools/hil/board.json` (AC-4);
  - `status`, `dns` and `dump` are the only entries with a PSRAM stack, the
    rule is in the comment, and neither moved task reaches a flash API
    (AC-5), reading what `status_task` and `dns_task` call;
  - `dns_task` parks after its last signal and never deletes itself, both
    places that take `s_dns_exited` then call `task_delete` with the kept
    handle, and `status_task` never returns (AC-5);
  - `PC_LINE_MAX` is 912 and only the status task's buffer has the new size
    (AC-1);
  - the changed files are those of section 4, with nothing under
    tools/scheduler/, .github/ or `schemas/` and no `spec.md`;
  - the documents say what AC-8 lists;
  - the dev-log of AC-9, as that criterion says a review treats it.
- The implement stage states in the pull request's description the result
  of its reading for AC-5 (what each of the two tasks calls). The review
  takes that as a claim and reads the code itself.

## 7. Open decisions

None.
