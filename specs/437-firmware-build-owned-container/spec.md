# 437. Stop only the firmware build container this stage started

Status: written 2026-12-24 for issue #1235. Amends built
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md)
AC-1 (build-container identity) and built
[109-firmware-and-widget-profiles](../109-firmware-and-widget-profiles/spec.md)
AC-2 (the firmware instructions' cancellation procedure).
Class: bug. Domain: firmware.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 2 and 4 (agents resolve operational problems without disrupting
other work), [spec 106](../106-firmware-project-and-hil/spec.md) AC-1 (the
one pinned build container), and
[spec 109](../109-firmware-and-widget-profiles/spec.md) AC-2 (firmware
stages' operating instructions).

## 1. Goal

A stage can identify and stop exactly the container of a firmware build it
started, without affecting another worktree's build, a development database
or the HIL harness. The firmware profile states both the safe procedure and
the ban on host-wide container cleanup. The reported host-wide kill cannot
be undone; this work prevents its identified cause from recurring, without
claiming that another container was killed in that event.

*(agent's call)* Use a unique per-invocation Docker CID file under the
worktree's ignored build output, plus purpose and canonical-worktree labels.
An explicit stop helper checks both before stopping one full container ID.
A label for the image or worktree alone would still select multiple builds;
a shared latest-CID file could be overwritten by a later invocation. A
per-invocation file keeps the caller's handle stable and preserves the
existing `exec docker run` lifecycle without adding a supervisor. This is
a reversible local tooling choice, not a scheduler or product decision.

## 2. Out of scope

- A host-wide Docker policy engine, sandbox, permission restriction or
  scheduler container registry; these instructions are not an OS boundary.
- Cancelling the host-side widget, fixture or AOT preparation processes.
  The helper stops only the Docker container after Docker has created it.
- Making simultaneous builds in one worktree safe for their shared build
  outputs; distinct cancellation handles do not isolate those outputs.
- Automatic cleanup of old CID directories, recovery of the reported event,
  or guessing which containers a previous stage started.
- Changes to database or compose scripts, the HIL harness or workflows,
  board access, firmware behaviour, image pins, build checks or review gates.

## 3. Acceptance criteria

- AC-1. **Every container has an invocation-specific handle.** Given a
  valid invocation of `firmware/scripts/build.sh` in either mode, when it
  reaches the Docker launch, then it creates a fresh, private run directory
  beneath `firmware/build/container-runs/` in that checkout and passes its
  initially nonexistent `container.cid` to Docker's `--cidfile` option.
  Docker, not the shell, writes the full container ID into that file. The
  run directory is unique for each invocation, including successive calls
  in the same checkout; no existing run directory or CID file is reused,
  overwritten or removed to make a new launch possible. Failure to allocate
  it aborts before Docker starts. Immediately before Docker starts, stderr
  identifies the absolute CID-file path for this invocation and explains
  that it is usable only after Docker has written the ID. The path remains
  available after the invoking shell becomes Docker. No global or latest
  handle substitutes for it.

  Given that launch, when Docker creates the container, then the invocation
  supplies exactly one value for each ownership label:
  `panelator.firmware-build=1` and `panelator.worktree=<canonical absolute
  repository root>`. Canonical means the physical checkout path, resolving
  directory symlinks, not a branch name, issue number, commit or shared Git
  common directory. Linked worktrees therefore have different ownership
  values. Labels and the CID file contain no credentials.

- AC-2. **The build contract is otherwise preserved.** Given a normal build,
  when identity arguments are added, then the outer script still ends in
  `exec docker run`, with `--rm`, the pinned image, calling UID/GID, existing
  mount and working directory, environment, host preparation and container
  build command preserved. There is no second container, broad Docker
  discovery, pre-launch removal or cleanup trap that stops other
  containers. A build/container failure still propagates as a failing
  build. This adds identity to spec 106 AC-1; it does not replace the build
  behaviour described there or in later build specs. In particular it
  preserves any same-container post-build check already present when this
  work is implemented, rather than restoring an older command suffix.

- AC-3. **Stopping is explicit and fails closed.** Given the exact CID-file
  path printed by a build the caller started, when the caller runs
  `firmware/scripts/stop-build.sh <absolute-cid-file-path>` from any working
  directory, then the helper derives its own checkout root from its script
  location, resolves physical paths, and accepts exactly one existing CID
  file in one of that checkout's run directories under
  `firmware/build/container-runs/`. A path or symlink that resolves outside
  that tree is refused. The file must contain one full 64-character
  lowercase hexadecimal container ID, with an optional terminating newline,
  not a container name, option, truncated ID, blank value or list of IDs.

  Given a valid file, when the helper inspects exactly that ID, then it
  requires both labels of AC-1 to match its own checkout and purpose before
  issuing `docker stop` with a 10-second grace period and that one full ID
  as its only container operand. Missing or malformed files, missing or
  mismatching labels, an absent container, an inspection failure or an
  unreadable inspection response produce a diagnostic and nonzero exit
  without any stop, kill, removal or prune. A failed stop is reported as a
  failure, with no fallback target. If the container disappears between
  inspection and stop, the failed stop likewise never falls back to
  another container. The helper never enumerates containers and never
  selects a target by worktree label, image, age or newest file. Completed
  `--rm` builds may leave stale handles; those are not authority to touch
  any other container, and the helper need not delete them.

- AC-4. **Stages are told how to cancel safely.** Given the firmware profile
  or firmware build documentation is read, when a reader needs to cancel
  their own container build, then both explain the handle printed by AC-1,
  retaining the handle of the invocation they started, and the exact helper
  syntax of AC-3 using a quoted absolute path. They explain that a missing
  or not-yet-written CID file, an already exited container or a failed
  ownership check is no reason to widen the target. Stopping a container
  is cancellation, not a passing build check.

  The firmware profile explicitly forbids host-wide `docker kill`,
  `docker stop`, `docker rm` and Docker prune operations (container or
  system prune included), and forbids feeding an unscoped `docker ps`
  listing into a destructive command. Container mutations may target only
  explicit containers the stage itself started and whose ownership it has
  established; firmware build cancellation uses the checked helper, not a
  worktree-wide selection. The stage must not stop another chain's build,
  database, compose project or HIL/board-tool container. If ownership
  cannot be established, leave it alone and report the blocker rather than
  use a host-wide fallback. Existing board, eFuse, pinned-toolchain and
  required-test instructions remain intact. This amends only the firmware
  instructions in spec 109 AC-2, not the widget profile.

- AC-5. **Regression coverage exercises the real scripts.** Given the
  normal test suite with isolated checkout fixtures and stubbed Docker and
  host build dependencies, when it runs the real build and stop scripts,
  then tests cover both modes' identity arguments, physical-root labels
  in linked worktrees and through a symlinked path, paths containing spaces,
  the announced handle, distinct handles on repeated invocations, and
  propagation of a failed Docker run. The fake Docker writes the CID file
  as Docker does; the test does not substitute a copy of the scripts'
  identity or validation logic.

  Keep a fake inventory with two worktrees' builds and unrelated database
  and HIL containers present. Assert that stopping the first build sends
  one stop with only its full ID and the 10-second grace period and leaves
  every other entry untouched. Cover a second invocation in the same
  checkout retaining a distinct handle, refusal of another checkout's CID
  file, a foreign ID copied into a local handle, wrong/missing ownership
  labels, a symlink escape, absent/empty/malformed/multiple-ID files, a
  not-yet-written file, an absent container, failed/malformed inspection
  and stop failure. Assert the complete Docker call log: rejected targets
  never cause a mutating call; no case lists or bulk-mutates containers.
  Include allocation failure before Docker launch. Existing build-input,
  environment, host-preparation and pinned-container assertions remain.

  A profile regression test reads the resolved firmware instructions and
  pins the helper syntax, invocation ownership requirement, named forbidden
  operations, unscoped-listing prohibition and no-fallback rule. Tests run
  under `pnpm test` with no Docker daemon, firmware compilation, board,
  database or serial access.

## 4. Interfaces and files

- `firmware/scripts/build.sh` (AC-1, AC-2): allocate and announce the unique
  CID-file path and add Docker ownership arguments, preserving the build.
- `firmware/scripts/stop-build.sh` (new executable, AC-3): explicit local
  CID-file validation, ownership inspection and single-ID bounded stop.
- `firmware/README.md` (AC-4): add the safe cancellation procedure beside
  the build instructions; no change to hardware advice or build inputs.
- `agents/profiles/firmware/instructions.md` (AC-4): safe cancellation and
  shared-host prohibitions. This is a sensitive implementation path.
- `tools/hil/test/firmware-build.test.ts` (AC-1 to AC-3, AC-5): extend the
  real-script fixtures and Docker stub for ownership/CID behaviour and
  cover the helper, with fixtures/helpers kept in this test file. This is
  a sensitive implementation path.
- `tools/scheduler/test/profiles.test.ts` (AC-4, AC-5): add the resolved
  firmware instruction regression assertions. This is a sensitive
  implementation path.

Repository-wide searches of test files, test directories and Rust test
modules for the changed existing file names, Docker invocation literals
and spec 106/spec 109 references found the two tests listed above.
The build test already exercises the real entry point; its Docker stub
must learn to write CID files and its assertions must gain the ownership
checks. The profile test must gain the new instruction assertions.
The existing tools/hil/test/workflows.test.ts assertions about
`exec docker run`, the image pin and host steps remain true and need no
change. Searches for the README found no assertion of its build-section
text that must change. No workflow, sensitive-path list, review criterion
or scheduler production source changes are authorized by this spec.

## 5. Verification

- Implementation stage: add the AC-5 tests to the normal test suite; run
  the changed test files during development. Their fake inventory and
  complete call-log assertions carry the safety claims without operating
  on any real host container. CI's required `test` check runs them through
  `pnpm test` for the non-documentation implementation PR.
- Implementation stage: run the repository-prescribed final verification
  (`pnpm test:affected` for this implementation diff, selecting the whole
  suite because it changes firmware). Report its selected mode and output.
  No manual Docker stop or firmware/HIL cancellation experiment is required.
- Review stage, by reading: check the diff's changed paths against section
  4; trace the real build arguments and helper's fail-closed paths; read
  the tests' assertions and fake Docker call log expectations; compare the
  profile and README procedures with the implemented interface; and read
  the required checks' conclusions. The review runs no commands and does
  not treat an implementation report alone as proof of host isolation.

## 6. Open decisions

None.
