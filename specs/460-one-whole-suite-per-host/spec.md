# 460. Measure cross-run contention and admit one whole suite per host

Status: written 2026-12-25 for issue #1272. Amends built spec
[167-docs-only-diff-runs-docs-checks](../167-docs-only-diff-runs-docs-checks/spec.md)
AC-1 and AC-6, built spec
[263-stages-run-affected-tests](../263-stages-run-affected-tests/spec.md)
AC-1, AC-6 and AC-16, and built spec
[278-web-checks-run-in-their-own-group](../278-web-checks-run-in-their-own-group/spec.md)
AC-9. Those building issues (#360, #1131 and #545) are closed. This is new
behaviour, not a correction: spec 278 expressly excluded cross-run admission.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design section 2](../../docs/delivery-system-design.md#2-goals-non-goals-anti-goals)
(delivery speed without weakening checks), its
[section 7](../../docs/delivery-system-design.md#7-measurement), and specs
[263](../263-stages-run-affected-tests/spec.md) and
[278](../278-web-checks-run-in-their-own-group/spec.md).

## 1. Goal

Measure the post-278 configuration before attributing current timeouts to
cross-run contention, then keep two ordinary whole-suite invocations from
running together on the Linux pipeline host. A queued invocation has not
started Vitest, so its wait cannot consume a test's 30 s or 60 s timeout.

The four reports in the issue predate spec 278. They justify investigating,
not claiming that the current tree reproduces them. A bounded experiment can
report a reproduction, no reproduction in its observation window, or an
inconclusive observation; it cannot establish a flake rate for complete runs.

**Agent's call:** put admission at the whole-suite command, not at scheduler
stage admission. Scheduler slots also serve agents that are reading, coding
or waiting on other work; lowering slots serializes those unnecessarily and
does not cover a maintainer's shell. Use a kernel-owned Linux abstract Unix
domain socket, held by the process running the Vitest CLI itself. It is
host-local, independent of checkouts, users' temporary directories and the
scheduler state directory, and disappears when its owner exits. This avoids
a persistent lock file, PID-reuse checks, stale-lock expiry and a new daemon.
The current Node 26 runtime supports abstract sockets; CI's Node jobs are on
Ubuntu. This is a small, reversible tooling decision, not a new product or
scheduler architecture decision.

Capacity is one even if the bounded experiment does not reproduce a timeout:
the change establishes the missing admission invariant, not a claim that all
historical failures still occur. It trades overlapping full runs for visible
queue time. Existing stage deadlines still apply to that wait; it does not
promise that every queued stage finishes within its deadline, or eliminate
contention from builds, affected-file runs or other host workloads.

## 2. Out of scope

- Changing scheduler slots, agent admission, stage bounds/deadlines, failure
  accounting, CI job/shard concurrency, or the required check's definition.
- Raising test timeouts, lowering worker counts, skipping/retrying tests,
  weakening assertions, or changing spec 278's project order and temp roots.
- Admission of documentation checks, affected-file checks, package checks,
  standalone builds or the HIL harness; hardware access and optical checks.
- The separate temp-sweep ENOENT issue #625 and fixes to individual timed tests.
- Serializing different machines or network namespaces, or policing arbitrary
  raw Vitest commands. The documented whole-suite commands are covered.
- A persistent queue, telemetry service, recovery dataset or new configurable
  scheduler parameter. Non-Linux test execution retains its existing behaviour.

## 3. Acceptance criteria

- AC-1. **Measure before changing admission.** Given the implementation
  stage on the pipeline host, when it begins this work, then it first adds
  and runs `node tools/test-affected/src/measure-suite-contention.ts` against
  its pre-admission commit. The helper prepares two distinct scratch
  checkouts of that exact commit under the invoking worktree's ignored
  `target/suite-contention/`, installs the locked dependencies, and verifies
  that both have the same head and spec 278's three whole-suite groups.
  It changes no other scheduler worktree and starts no scheduler or hardware
  job. Build output, temporary roots, logs and scratch checkouts stay under
  that directory. It runs these phases in order:
  1. In one scratch checkout, run the issue's existing named scheduler test
     files together with `pnpm exec vitest run --project tests <files>`.
     Record which of bin, loop-3, loop-5, loop-6, loop-spec-195 and
     standing-wakes exist at that commit, using their full paths under
     tools/scheduler/test, and explicitly record missing/renamed files.
  2. In both scratch checkouts, start unfiltered `pnpm exec vitest run`
     together, with `PANELATOR_TEST_PART` unset, using the existing worker
     count and project order. There is no gate yet. Observe for 180 seconds
     per phase at most, ending earlier if all its runners finish. The
     targeted phase has the same 180-second ceiling; preparation time is
     recorded separately. A cutoff is an incomplete run, never a pass or
     a Vitest timeout. Always stop and reap the helper's process groups,
     escalating TERM to KILL after a short bounded grace period, before
     starting the next phase or deleting their temporary files.

  The record includes commit, commands, Node/Vitest versions, core count,
  worker setting, phase and runner start/end times, overlap duration, exits
  or cutoff, load samples during both phases, and completed test timings and
  timeout/assertion messages where emitted (otherwise explicitly unknown).
  Record other visible suite/build load without claiming exclusive use of
  the host. A failed preparation or inability to start two runners is
  inconclusive, with its concrete reason, not a reproduction or a pass.
  Do not repeat this load experiment until it happens to pass. It is not
  the stage's required final test run and does not replace that run.

- AC-2. **An inspectable, bounded measurement.** Given the helper and its
  outputs, when the implementation PR is assembled, then
  `specs/460-one-whole-suite-per-host/measurement.md` records AC-1's setup,
  observed results, limitations, and the conclusion supported by those
  observations. It distinguishes the short targeted phase from the two
  whole-suite observation windows; no reproduction in 180 seconds is not
  evidence that complete concurrent suites cannot time out. Raw output
  remains in the invoking worktree's ignored target directory, with its
  locations reported, not in a new host data store. The report contains no
  credentials or unnecessary host/user identifiers. Tests exercise phase
  ordering, equal-head/distinct-checkout validation, simultaneous launches,
  sampling, preparation failure, nonzero exits, cutoffs and cleanup with
  injected processes and a clock, without running real full suites in CI.

- AC-3. **One entry point for whole-suite execution.** Given root
  `package.json`, when its scripts are read, then `test` is exactly
  `node tools/test-affected/src/full-suite.ts`. The launcher starts Vitest's
  existing CLI in run mode in its own Node process, after AC-4's admission;
  it does not hold a lease in a separate parent that could die while its
  Vitest child continued. It passes through caller arguments unchanged
  after the run subcommand, inherits the environment, cwd and stdio, and
  preserves Vitest's success, failure and signal behaviour. The bound socket
  is unreferenced once acquired so it cannot keep a finished CLI alive;
  it remains bound until that process exits, not merely until its dynamic
  CLI import resolves. It is not a preload inherited by Vitest workers.

  Given `vitestRun` in tools/test-affected/src/command.ts, when selection
  mode is full (normal selection or fail-closed fallback), then it returns
  `cmd: "pnpm"`, `args: ["run", "test"]`, and a copy of the input environment
  without `PANELATOR_TEST_PART`. Thus this path takes the same gate exactly
  once. Affected selections retain their existing direct Vitest command,
  projects and file arguments; docs and empty affected selections retain
  their existing behaviour. Selection output, package-check ordering,
  failure aggregation and exit semantics are unchanged. Dry runs acquire
  nothing and start no suite. Root `test:docs` and `test:affected` scripts
  otherwise stay as they are.

- AC-4. **A host-wide kernel lease, before any tests.** Given an ordinary
  root test invocation on Linux with `PANELATOR_TEST_PART` absent or empty,
  when it starts, then before loading Vitest, its configuration, workers or
  global setup it must bind the abstract Unix socket whose name is a NUL
  byte followed by `panelator-whole-suite-v1`. All production invocations
  use this same constant, regardless of cwd, git common directory, UID,
  TMPDIR, XDG paths, CI, actor or scheduler environment. Only successful
  exclusive binding admits the CLI. EADDRINUSE means wait and retry with a
  bounded polling interval; no other bind error means permission to run.
  A different bind error prints a diagnostic and exits nonzero without
  loading the CLI. There is no age-based stealing, filesystem lock, saved
  PID or queue record, environment bypass, or wait timeout that runs anyway.

  Given a busy gate, then the contender prints a waiting line once, and
  does not start test/build processes. Once admitted, it prints its wait
  duration separately from test runtime. Cancellation while waiting exits
  nonzero and starts no CLI. A live owner's socket cannot be taken over;
  normal exit, failed tests, TERM or KILL releases its kernel binding so
  another contender can run without stale-lock repair. This is a lease on
  a live suite coordinator, not a promise to recover arbitrary orphaned
  subprocesses after an uncatchable kill.

  Given a nonempty `PANELATOR_TEST_PART`, then the launcher preserves it
  and invokes the existing CLI without the gate: CI's existing separate
  parts and shard arguments still work. Invalid values still fail in the
  existing config. Given non-Linux, then the launcher reports that this
  Linux-host admission mechanism is not applied and runs the same CLI.
  In particular `CI=true` alone never bypasses the gate: this host also
  sets it for pipeline stages.

- AC-5. **Contention and lifecycle are tested without contending with the
  outer suite.** Given new gate and launcher tests, when the ordinary
  suite runs them, then subprocess fixtures use unique test-only abstract
  socket names through an injected helper parameter, never the production
  name. With explicit readiness/release handshakes, not timing races, they
  establish that two contenders from different working directories and
  TMPDIRs enter disjoint protected intervals; a waiter enters after the
  owner exits successfully or nonzero; TERM and KILL of an owner permit a
  successor; cancelling a waiter never enters the protected interval; a
  long-lived owner is never displaced; and unexpected bind errors fail
  closed. Clean up all fixture processes and paths in failure cases too.

  Launcher tests pin acquire-before-CLI order, holding through process
  lifetime, CLI argument/environment/cwd forwarding and exit behaviour,
  zero extra worker/preload launchers, the fixed production name, CI=true
  not bypassing, Linux empty/unset part admission, and the part/non-Linux
  branches. Use a tiny CLI stand-in for subprocess lifetime tests, not an
  actual nested full suite. Existing command and wiring tests pin AC-3,
  including full-mode fallback and dry-run routing; the affected-mode
  expectations remain unchanged.

- AC-6. **Instructions and configuration explain the real limit.** Given
  AGENTS.md's manual-work section, then replace the obsolete “Until #359
  and #360 are fixed” suite bullet with the current rule: use `pnpm test`
  or `pnpm test:affected` in full mode for a whole-suite run on this host;
  they queue automatically across worktrees. Do not start an unfiltered
  `pnpm exec vitest run` to bypass the queue. Raw filtered runs and
  `pnpm test:docs` remain available. Explain the scope (Linux whole-suite
  commands, not all host load), waiting output and existing stage deadline.
  The controlled pre-admission experiment of AC-1 is the one exception to
  the prohibition on raw full runs. Keep the existing required test rules.

  Given vitest.config.ts, then its concurrency comment describes the new
  gate rather than saying two pipeline whole suites often run together;
  the 50% worker count, config shape, project groups and global setup do
  not change. Tests pin the manual rule and both script-value assertions
  in the existing wiring and workspace-config tests now expect AC-3's
  launcher, not the old bare command. No stage prompt changes are needed.

## 4. Interfaces and files

- `package.json`: root test entry point, AC-3; no dependencies or other
  script changes.
- `tools/test-affected/src/full-suite.ts` (new): in-process CLI launcher,
  AC-3 and AC-4. Resolve the installed Vitest CLI entry, rather than copying
  its implementation or depending on a particular pnpm store path.
- `tools/test-affected/src/suite-gate.ts` (new): kernel lease and injectable
  test name/clock boundary, AC-4 and AC-5; production uses the fixed name.
- `tools/test-affected/src/command.ts`: full-mode command, AC-3.
- `tools/test-affected/src/measure-suite-contention.ts` (new): bounded
  pre-admission observation and report generation, AC-1 and AC-2.
- `tools/test-affected/test/suite-gate.test.ts`,
  `tools/test-affected/test/full-suite.test.ts`,
  `tools/test-affected/test/measure-suite-contention.test.ts` (new), and
  `tools/test-affected/test/fixtures/suite-gate/` (new subprocess fixtures):
  AC-2 and AC-5. No real full suite is spawned by these tests.
- `tools/test-affected/test/command.test.ts`,
  `tools/test-affected/test/cli.test.ts`, and
  `tools/test-affected/test/wiring.test.ts`: route, dry-run/fallback and
  script/manual-rule assertions, AC-3, AC-5 and AC-6.
- `tools/scheduler/test/workspace-config.test.ts`: update its bare root
  test-script expectation to the launcher, AC-3 and AC-6; keep its
  documentation-file list and all unrelated assertions.
- `AGENTS.md`: only the obsolete manual-work bullet, AC-6.
- `vitest.config.ts`: concurrency comment only, AC-6.
- `specs/460-one-whole-suite-per-host/measurement.md` (new): checked-in
  observation summary, AC-2; this spec's requirements are not rewritten.

Searches for specs 167, 263 and 278, script literals, command.ts, cli.ts,
AGENTS.md and vitest.config.ts in repository test files found the affected
assertions in the test files listed above. The existing suite-projects,
temp-root, selection and CI workflow assertions remain true and need no
change. Individual scheduler timed test files are observation subjects,
not implementation changes. No scheduler runtime, stage prompt, CI
workflow, recovery catalog or store-register change is planned. The gate
has only kernel state; measurements and fixtures stay inside the worktree,
so this adds, moves or reclassifies no persistent delivery store.

This spec PR lists the child in its parent's Children section and marks
spec 167 AC-1/AC-6 and spec 263 AC-1/AC-6/AC-16 at AC-3 here, and spec 278
AC-9 at AC-3 here. The old text follows each mark unchanged.

## 5. Verification

- The implement stage runs the pre-admission observation once, as AC-1
  says, before installing admission. It commits AC-2's summary and reports
  the raw-output paths and any preparation/cutoff limits in its PR body.
  The review reads the helper, its deterministic tests and the summary;
  it treats reported measurements as claims, not proof of a flake rate.
- During implementation the implement stage runs the individual test
  files it changes. New tests are in the root suite through its existing
  tools test glob; no test-selection/config narrowing is introduced.
- At completion the implement stage runs `pnpm test:affected` once in the
  foreground. This implementation changes the root package.json and
  vitest.config.ts, so selection is full and takes the gate. It quotes the
  command's mode, result and output, plus any admission wait separately,
  in the PR description. Package checks selected for the changed tools
  files include that package's existing typecheck. CI's required test
  check still runs all its existing jobs for this non-documentation diff.
- The review reads the changed-file list and diff: no timeouts, worker
  counts, groups, test assertions unrelated to admission, scheduler bounds,
  CI workflow or required checks are weakened. It checks both paths to
  full execution share one gate, docs/affected/CI-parts retain their
  scope, admission precedes any Vitest import, and lifetime tests cover
  termination without a separate lock-holder parent. Required check
  conclusions and test code carry the functional verification, not the
  measurement report alone. The review runs no commands.

## 6. Open decisions

None.
