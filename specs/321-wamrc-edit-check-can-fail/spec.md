# 321. build-wamrc.sh stops when its edit of WAMR's compiler is incomplete

Status: written 2026-12-19 for issue #704. It marks no other spec: what
[spec 128](../128-firmware-wasm-runtime/spec.md) AC-2 and AC-8 ask is
unchanged.
Class: bug. Domain: firmware (no sensitive path).
Parent: docs/delivery-system-design.md
Derives from: [spec 128](../128-firmware-wasm-runtime/spec.md) AC-2 (the
script that builds `wamrc`) and AC-8 (running code notices that its budget
ended, with whatever `wamrc` options that needs);
[ADR 0019](../../docs/decisions/0019-wasm-execution-mode.md) (the execution
modes); [design-tree](../../docs/design-tree.md) R4.Q7 (the execution mode).

## 1. Goal

`firmware/scripts/build-wamrc.sh` removes one condition from WAMR's
`aot_emit_control.c`, so that AOT code of a module without shared memory
notices `wasm_runtime_terminate`. After the `sed` it checks the edit with
`! grep -q 'is_shared_memory' "$emit"`. Bash's `set -e` ignores a pipeline
inverted with `!`, so the check never stops the script. With the present pin
the edit is complete and nothing is wrong in the `wamrc` it builds. With a
later pin whose file also uses the variable outside the removed lines, the
script would spend the LLVM build (about half an hour) and then fail on a C
compile error or, worse, cache a `wamrc` whose code may not notice the end of
its budget, which only the board's budget test would show.

After this spec the script stops right after the edit, with a message, when
the variable is still there, and a host test holds that.

## 2. Out of scope

- The edit itself, the WAMR pin, and the flags and steps of the LLVM and
  `wamrc` builds.
- The check before the edit (`grep -q 'bool is_shared_memory ='`), which
  already stops the script. It stays as it is, without a message.
- An edit that removes too much because a later pin lacks the closing comment
  (`Offset of suspend_flags`): that cuts the function short, so the C
  compiler refuses the file and no `wamrc` is cached.
- Any check of the compiled `wamrc`: the board's budget test of spec 128
  stays the proof that AOT code can be ended.
- Other scripts: no other shell script or workflow in the repository has a
  line that begins with an inverted command as a check.

## 3. Acceptance criteria

- AC-1. **An incomplete edit stops the script.** Given WAMR's
  `aot_emit_control.c` still contains `is_shared_memory` after the `sed`,
  when `firmware/scripts/build-wamrc.sh` runs, then it exits with status 1
  before it creates the Python virtual environment, so before any LLVM work.
  It prints to stderr
  `build-wamrc: the edit of aot_emit_control.c left is_shared_memory`,
  installs no `wamrc` in the cache directory and leaves no work tree behind.
- AC-2. **A complete edit goes on as before.** Given a file with the pinned
  WAMR's form of the condition, when the script runs, then the check passes
  without a message and the script goes on to create the virtual environment.
  The file it then has lacks the lines from `bool is_shared_memory =` up to,
  and not including, the comment `Offset of suspend_flags`, and is otherwise
  unchanged.
- AC-3. **A missing anchor still stops the script.** Given a file without
  `bool is_shared_memory =`, when the script runs, then it exits with a
  non-zero status before it creates the virtual environment.
- AC-4. **A host test holds all three.** Given the firmware's host checks,
  when `ctest` runs, then a test named `build_wamrc` runs the real
  `build-wamrc.sh` once for each of AC-1, AC-2 and AC-3 and fails when one of
  them does not hold. The test uses no network, builds no LLVM, and reads and
  writes nothing in the user's own `wamrc` cache.

## 4. Interfaces and files

- `firmware/scripts/build-wamrc.sh`: the inverted `grep` becomes an `if` that
  prints the message of AC-1 and runs `exit 1`:

  ```bash
  if grep -q 'is_shared_memory' "$emit"; then
    echo 'build-wamrc: the edit of aot_emit_control.c left is_shared_memory' >&2
    exit 1
  fi
  ```

  Nothing else in the script changes.
- `firmware/test/host/test_build_wamrc.sh` (new, executable): the test of
  AC-4. It takes the path of the script as its argument and follows the
  sibling test of the AOT compile script: `set -euo pipefail`, a temporary
  directory removed on exit, a `fail` function that names the test.
  *(agent's call)* It puts two stand-ins first on `PATH`. The stand-in `git`
  does nothing except on `-C <dir> checkout`, where it writes the case's
  aot_emit_control.c to WAMR's core/iwasm/compilation under that directory. The
  stand-in `python3` records that it was called, copies the edited file out
  of the work tree for AC-2, and exits with a status of its own (7, say),
  which ends the script there. The test sets `PANELATOR_WAMRC_DIR` and
  `PANELATOR_WAMRC_WORK` to directories inside its temporary one. The three
  input files are short texts the test writes itself: the pinned form of the
  function around the condition; the same with one more use of
  `is_shared_memory` after the comment `Offset of suspend_flags`; and one
  without the variable.
- `firmware/test/host/CMakeLists.txt`: registers the test with `add_test`
  under the name `build_wamrc`, beside `compile_aot`, with a comment that
  names this spec.

No existing test has to change. The tests that name the script are
tools/hil/test/firmware-wasm.test.ts (it reads the pin from its file and
holds no other commit hash) and tools/hil/test/workflows.test.ts (the cache
key and the order of steps), and what they assert stays true.

**Cost.** CI's cache key for `wamrc` includes the hash of the script, so the
implementation PR's `firmware-build` job, and the first one on `main` after
the merge, build LLVM again: 1851 s on CI's runner when spec 128 was built,
within the job's limit of 120 minutes. On a developer's machine the cache is
found by the pin alone, so nothing is rebuilt there.

## 5. Verification

- AC-1 to AC-4: the `ctest` test `build_wamrc`, which
  `firmware/scripts/check-host.sh` runs in CI's `firmware-host` job. The
  required `test` check needs that job.
- That the real pinned source still passes the check: CI's `firmware-build`
  job, which builds `wamrc` from an empty cache in the implementation PR
  because the script changed, and then the `aot` image.
- The implement stage runs the new test once with the script as it is on
  `main` and reports in the pull request's description that the case of AC-1
  fails there.
- The review reads that the script has no other change and that the test runs
  the script itself, not a copy of its lines.

## 6. Open decisions

None.
