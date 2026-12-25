# 2026-12-24: the button's wipe fits its task's stack (spec 438, issue #1466)

## The cause

A stack overflow in the task `button`, as spec 438's evidence gives it: `button_task` and `wipe_all` each held a
`char line[PC_LINE_MAX]` (912 bytes each) on the task's 4096-byte stack, and `remove_under` added a 200-byte path at
each level of the walk.

## What left the stack

- `button.c` and `wipe.c` format their lines in `PC_RESET_LINE_MAX` (96) bytes.
- The walk under `/storage` holds one path buffer of `PATH_MAX_BYTES` for the whole walk.
- The stack stays 4096 bytes; the reset line gains `stack_min=<n>`, and `reset-button` and `portal-screen` fail
  under 1024.

## Runs of this pull request

- The `hil` check had not reported when this record was written, so no `hil` run and no `stack_min` is claimed here.
  The `stack_min` of the reset lines is in the `hil` result of the head's run (reset-button's passing message is its
  reset line; portal-screen's `steps:` evidence holds its own); a later commit of this pull request adds the run's id
  and values if a run reports before the merge.

## What the implement stage ran

- `firmware/scripts/build.sh`: succeeded (image 0x15efb0 bytes, 54% free).
- Host build and `ctest` (29 tests): all passed. `check-host.sh` itself stopped at its clang-format step (installed
  18.1.8, pinned 18.1.3), so the changed files were formatted with 18.1.8 and clang-tidy was not run.
- `pnpm test:affected` (full run): the first run failed on two timeouts under load (one in
  `tools/scheduler/test/console.test.ts`, which passes alone); a second whole `vitest run` passed, 242 files, 6429 tests.
