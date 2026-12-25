# 438. The button's wipe fits its task's stack, and the HIL log keeps a panic's text

Status: written 2026-12-24 for issue #1466. It marks as amended these units of
built [235-firmware-provisioning](../235-firmware-provisioning/spec.md):
AC-12 and AC-14 (by AC-3 here) and AC-20 (by AC-4 here); one unit of built
[262-hil-log-keeps-image-under-test-console](../262-hil-log-keeps-image-under-test-console/spec.md):
AC-3 (by AC-5 here); and one unit of built
[280-hil-portal-screen](../280-hil-portal-screen/spec.md): AC-6 (by AC-4
here). All three specs are built (issues #444, #878 and the one that built
280 closed), so the marks are plain and this spec's build carries them out.
Class: bug. Domain: firmware (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
(the firmware's provisioning part),
[spec 235](../235-firmware-provisioning/spec.md) AC-12 and AC-13 (the wipe
and the button), [spec 262](../262-hil-log-keeps-image-under-test-console/spec.md)
AC-3 (the log's cut) and [spec 280](../280-hil-portal-screen/spec.md) (the
HIL test `portal-screen`).

## 1. Goal

A long hold of the reset button wipes the board and prints
`panelator reset source=button ...` every time. Today the wipe overflows
the button task's stack on some runs: the board panics before the line and
boots again, and the HIL tests `reset-button` and `portal-screen` fail on
pull requests that did not cause it. This spec takes the large buffers off
that stack, has the board report how much of the stack the wipe left
unused, has the two tests fail under a floor, and keeps a panic's text in
the HIL result so that the next crash names itself.

### Evidence: the cause

The cause is a stack overflow in the task `button`. It is established from
recorded runs and the history of the sources. No run of this spec stage
reproduced it on the rig: the HIL workflow owns the board, and this stage
may not flash it.

1. **The panic text, recorded.** HIL runs 49135665374 and 49137290989
   (2026-12-13, pull request #1093 for issue #995, closed unmerged) failed
   `reset-button` with the message of this issue, `no reset source=button
   nvs=ok storage=ok line after the long hold`, and their consoles hold the
   panic:

   ```
   ***ERROR*** A stack overflow in task button has been detected.
   Backtrace: 0x4037c5cd:0x3fca74c0 0x4037c599:0x3fca74e0 0x4037cda2:0x3fca7500 0x4037d625:0x3fca7580 0x4037c910:0x3fca75b0 0x4037c906:0x00000000 |<-CORRUPTED
   Rebooting...
   ```

   That branch had raised `PC_LINE_MAX` from 832 to 896 bytes.
2. **The fix was made and lost.** Commit `bb6db8aa` of that pull request
   raised the task's stack to 6144 bytes. The next runs (49139941672 and
   three more) then failed `reset-relay`: after the wipe the board boots
   into the setup portal, and with 2048 bytes less internal RAM it panicked
   in WiFi start (`LoadProhibited` after `phy_init`) on every boot. Commit
   `c74513ef` put the stack back to 4096 and took the wipe's line buffer off
   the stack. Pull request #1093 was closed; the pull request that merged
   for #995 (#1244) carries neither commit.
3. **The buffers grew on `main`.** The button task's stack is 4096 bytes
   (firmware/main/tasks.h). `button_task` and `wipe_all` each hold a
   `char line[PC_LINE_MAX]`, both live while the wipe erases NVS and removes
   the files, and `remove_under` adds a 200-byte path at each level.
   `PC_LINE_MAX` was 832 when the button landed (2026-12-13, #1051), 848
   from #1244 (2026-12-17) and 912 from #1447 (2026-12-20): 1664, 1696 and
   1824 bytes of the 4096 in two buffers whose lines are under 60 bytes.
4. **The failures follow the growth.** Of the 127 failed `hil` runs from
   2026-12-12 to 2026-12-24, the message `no reset source=button` appears in
   the two runs of item 1, in two runs of 2026-12-14 in
   `provision-claim-push` on an unmerged branch of #446 (no panic text in
   their consoles), and then in 27 runs from 2026-12-19, two days after
   #1244, to 2026-12-24, seven of them on `main` (50730019342, 50731570774,
   51161396486, 51320852167, 51370533223, 51606949285, 51634577109). The six
   runs the issue names are among the 27.
5. **What the six named runs show.** After `panelator button state=held`
   and `panelator setup screen=reset` no reset line follows, and the next
   boot prints `identity state=created`, `net config=missing`, `screen
   source=boot state=none` and `storage state=mounted total=4194304
   used=8192`: NVS was erased and the files were removed before the board
   went down. Four of the six next boots say `reset=panic`, one says
   `reset=int_wdt` (50560015675), and in one the boot line is cut. In all
   six the log's cut (`--- hil: log cut ---`) removed the panic's text.
6. **Why it is intermittent, and why one reset was `int_wdt`.** The
   firmware's stack check is FreeRTOS's default: it looks at the last bytes
   of a task's stack when the task is switched out. A wipe a few bytes
   deeper than the stack is caught at the next switch; one whose frame
   steps over those bytes writes into the heap block below and is not
   caught there, and the board then fails some other way. The depth varies
   with what the flash and NVS do in that wipe. The `int_wdt` reset was not
   examined further; AC-5 keeps the text of such a reset for the next
   reading.

## 2. Out of scope

- The internal RAM margin itself, its report and its floor (issue #1249).
  This spec spends none of it: AC-2.
- A larger stack for the button task. Evidence item 2 shows what 2048 more
  bytes cost.
- `PC_LINE_MAX`, and the line buffers of other tasks.
- A HIL test that repeats the wipe in a loop. Every `hil` run already wipes
  by the button twice with a stored screen in storage (`reset-button` and
  `portal-screen`), and AC-4 measures the margin in each, which a count of
  passes does not. The issue's "many times in a row" is then read from the
  runs on `main`: about one run in three fails there today.
- Relaxing, skipping or retrying `reset-button` or `portal-screen`: AC-7.
- The reset reason `int_wdt` as a separate defect, and a board left in the
  ROM's download mode (issue #1602).
- The schema of the HIL result (schemas/scheduler/hil-result.json): no
  field is added.

## 3. Acceptance criteria

- AC-1. **No line buffer of `PC_LINE_MAX` on the button's stack.** Given
  the firmware's sources, then `firmware/main/button.c` and
  `firmware/main/provisioning/wipe.c` do not contain the token
  `PC_LINE_MAX`, in code or in a comment. The lines they print
  (`button state=held`, `button state=released held_ms=<n>` and the reset
  line of AC-3) are formatted in buffers of `PC_RESET_LINE_MAX` bytes, a
  new constant of 96 in the header that declares `pc_format_reset`. Given
  the largest values (`held_ms=4294967295`; `source=button nvs=failed
  storage=failed stack_min=4294967295`), when each of the three formatters
  is called with a buffer of `PC_RESET_LINE_MAX` bytes, then it returns
  the line's length, greater than 0 and less than `PC_RESET_LINE_MAX`. A
  host test holds this.
- AC-2. **The walk holds one path, and the fix costs no internal RAM.**
  Given a wipe, then the removal of the files under `/storage` holds one
  path buffer of `PATH_MAX_BYTES` for the whole walk, whatever the depth:
  a level appends an entry's name to it and cuts it back, and passes its
  length down. What the walk removes, its depth limit and its result are
  as they are (spec 235 AC-12). The entry of `TASK_BUTTON` in
  `firmware/main/tasks.h` keeps `.stack_bytes = 4096`, and neither file of
  AC-1 gains an object of static storage larger than `PATH_MAX_BYTES`
  bytes: internal RAM is what the setup portal starts on (evidence item 2,
  issue #1249).
- AC-3. **The reset line says how much stack the wipe left.** Given a wipe
  from the button or from the relay, then the reset line ends with one more
  field:

  ```
  panelator reset source=<relay|button> nvs=<ok|failed> storage=<ok|failed|none> stack_min=<n>
  ```

  `<n>` is the least number of bytes of the calling task's stack that have
  never been used, as `uxTaskGetStackHighWaterMark(NULL)` gives it, read
  after the NVS erases and the removal and before the line is formatted.
  `pc_format_reset` takes it as a `uint32_t` after `storage`. The HIL
  parser `parseReset` returns it as `stack_min`, a number, and `null` for a
  line without the field (an image built before this spec); a line whose
  `stack_min=` is not a decimal number does not parse.
- AC-4. **The two tests fail under a floor.** Given the HIL tests
  `reset-button` and `portal-screen`, when the reset line after the long
  hold has `source=button nvs=ok storage=ok`, then each also checks its
  `stack_min`: `null` or less than `WIPE_STACK_FLOOR`, a constant of 1024
  exported beside `reset-button`, fails the test with
  `the wipe left stack_min=<n> bytes of the button task's stack, under
  1024` (`stack_min=none` for `null`). The floor is a quarter of the stack:
  the two buffers of AC-1 return about 1630 bytes to a stack that
  overflowed by little, so a wipe on the fixed image leaves more, and a
  later change that takes the margin back fails here with its cause named
  instead of as an intermittent panic. An implementation whose runs print
  less than 1024 takes more off the stack; it does not lower the floor.
- AC-5. **The cut keeps a panic's text.** A **panic block** of a text
  starts at a line that contains `Guru Meditation Error:`,
  `***ERROR*** A stack overflow in task`, `abort() was called at PC` or
  `assert failed:`, and runs through the first later line that contains
  `Rebooting...`, or through 40 lines in all when none comes sooner; a
  start line inside a block starts no new one. `cutLog` changes in case 3
  of spec 262 AC-3 only. Let the head and the tail be what that case gives.
  When no panic block starts in the part between them, the result is
  unchanged. Otherwise the **kept panic text** is the lines of the blocks
  that start in that part, whole lines in the text's order from the first
  block's first line, as many as keep it at most `floor(limit / 8)` bytes
  (4,096 at 32,768); when not even the first line fits, the result is
  unchanged. The result is then the head, the cut line, each kept block
  (the last one may be partial) followed by a cut line, and a tail: the
  text after the last kept line, cut by case 2's rule to at most `limit`
  minus the bytes of the head, of the kept panic text and of every cut
  line. No line of the text appears twice, and the kept lines stay in the
  text's order. Cases 1 and 2, the head's rule and `fitResult` are
  unchanged.
- AC-6. **The evidence of the fix is recorded.** The implementation pull
  request adds a dev-log under `dev-logs/` that gives, for each `hil` run
  of its head that it reports, the run's id and the `stack_min` of the
  reset lines the run's result shows, or says that the result's log did
  not keep them. It is a record: AC-4's check in the two tests, not this
  file, is what holds the margin.
- AC-7. **Nothing is relaxed.** The diff changes no timeout, expected
  value, skip, retry or order of `reset-button` or `portal-screen`, and
  removes none of their checks; it adds AC-4's check to each.

## 4. Interfaces and files

Firmware:

- `firmware/main/provisioning/wipe.c` (sensitive): AC-1, AC-2 and AC-3. The
  signature of `wipe_all` and the header beside it do not change.
- `firmware/main/button.c`: AC-1.
- `firmware/main/tasks.h`: a comment on the button's entry may say what
  runs on that stack; the entry's values stay (AC-2).
- `firmware/components/panelator_core/include/pc_net_lines.h` (sensitive):
  `PC_RESET_LINE_MAX` and the new parameter of `pc_format_reset` (AC-1,
  AC-3).
- `firmware/components/panelator_core/pc_net_lines.c` (sensitive): the
  field `stack_min=` (AC-3).
- `firmware/test/host/test_provisioning.c`: its `pc_format_reset` cases
  take the new parameter and expect the new field (they assert the line of
  spec 235 AC-12, which AC-3 amends), and AC-1's case.
- `firmware/README.md`: the reset line where the document gives it, and a
  sentence on `stack_min`.

HIL harness:

- `tools/hil/src/lines.ts` (sensitive): `parseReset` and `ResetLine`
  (AC-3).
- `tools/hil/src/suite/provisioning.ts` (sensitive): `WIPE_STACK_FLOOR`
  and the check in `reset-button` (AC-4).
- `tools/hil/src/suite/portal-screen.ts` (sensitive): the check in
  `portal-screen` (AC-4).
- `tools/hil/src/result.ts` (sensitive): `cutLog` (AC-5).
- `tools/hil/test/pure.test.ts` (sensitive): AC-5's cases, beside those of
  spec 262 AC-3, which stay as they are and pass.
- `tools/hil/test/provisioning.test.ts` (sensitive): its `parseReset` case
  asserts an object without `stack_min`, which AC-3 makes false; AC-3's
  and AC-4's cases for `reset-button`.
- `tools/hil/test/portal.test.ts` (sensitive): AC-4's cases for
  `portal-screen`; its fake console's reset line gains the field.
- `tools/hil/test/fakes.ts` (sensitive): the reset lines of the fake
  console that `reset-button` reads gain the field.
- `tools/hil/test/firmware-wipe.test.ts` (sensitive, new): the source
  checks of AC-1 and AC-2.
- `tools/hil/test/` (sensitive): any other test file there whose fake
  console feeds `reset-button` or `portal-screen` a button reset line, and
  any that asserts the end of a shared fake reset line of `fakes.ts`.
- `tools/README.md`: where it describes the reset line or the log's cut,
  if a sentence there becomes false.

Other:

- `dev-logs/`: the dev-log of AC-6.

The searches for tests that pin what changes found: the `pc_format_reset`
cases in the host test above; the literal reset lines in the HIL tests
named above and in more files under the test directory (the portal-join,
provision-claim-push and time tests among them), several of which run the
whole suite on a fake console: each whose console feeds a button reset
line to one of the two tests gains the field, and a file that asserts the
end of a shared fake reset line of `fakes.ts` changes too, because that
line gains the field (`provision-claim-push.test.ts` is one: its
assertion on the hold step's line, whose console is the fakes' portal
chunk), both under the directory entry above; the others (the
portal-join and time tests) parse as before and need no change; and the
`cutLog` cases of spec 262
AC-3 in the pure test and one in the run test, which hold no panic text
and stay true.

## 5. Verification

Tests that `pnpm test` runs (CI's required `test` check carries them):

1. `tools/hil/test/firmware-wipe.test.ts` reads three files and nothing
   else. It asserts that the text of `firmware/main/button.c` and the text
   of `firmware/main/provisioning/wipe.c` each do not contain
   `PC_LINE_MAX` and each contain `PC_RESET_LINE_MAX`; that the line of
   `firmware/main/tasks.h` that contains `[TASK_BUTTON]` contains
   `.stack_bytes = 4096`; and that the text of the wipe's source contains
   `uxTaskGetStackHighWaterMark(NULL)`. On `main` before the change the
   first assertion fails for both files and the `tasks.h` assertion passes.
2. The host test (AC-1, AC-3): the three formatters with the largest
   values fit `PC_RESET_LINE_MAX`; `pc_format_reset` gives
   `panelator reset source=relay nvs=ok storage=ok stack_min=1536` for
   1536, and refuses the sources and storages it refuses today.
3. `parseReset` (AC-3): the line with `stack_min=1536` gives
   `stack_min: 1536`; the line without the field gives `stack_min: null`;
   `stack_min=x` gives `null` for the whole line.
4. `reset-button` and `portal-screen` on their fake consoles (AC-4): with
   `stack_min=1536` in the button's reset line each passes; with
   `stack_min=1023`, and with the field absent, each fails with AC-4's
   message; with `stack_min=1024` each passes.
5. `cutLog` (AC-5), on a text over the limit with a console marker:
   - with the three lines of evidence item 1 in the part the cut drops,
     the result contains each of the three exactly once, starts with the
     marker line, ends with the text's last line, is at most 32,768 bytes,
     and `split(CUT_LINE)` gives 3 parts;
   - with, in the part the cut drops, a `Guru Meditation Error:` line
     followed by 99 numbered lines of at most 60 bytes and no
     `Rebooting...`, the result contains that line and the 39 lines after
     it, and not the line that follows those;
   - with panic blocks of more than 4,096 bytes together, the kept panic
     text is at most 4,096 bytes and whole lines;
   - with a panic block only inside the head or only inside the tail, and
     with none, the result equals what spec 262 AC-3's case 3 gives
     (`split(CUT_LINE)` gives 2 parts).

On the rig (the verify stage's `hil` result of the implementation pull
request): `reset-button` and `portal-screen` pass with AC-4's check, on the
image under test.

The review, by reading: the diff against AC-2 (one path buffer for the
walk, no new static object over `PATH_MAX_BYTES`, the stack's size
unchanged) and AC-7 (nothing relaxed), the list of changed files against
section 4, and the dev-log of AC-6 as a claim.

## 6. Open decisions

None.
