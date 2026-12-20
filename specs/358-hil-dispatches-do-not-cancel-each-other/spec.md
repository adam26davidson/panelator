# 358. Dispatched HIL runs on one commit do not cancel each other: each dispatch has its own concurrency group

Status: written 2026-12-20 from the delivery-system design for issue #877 (a
finding of the fix stage for #436); a spec derived from its parent design
needs no maintainer approval (delivery-system design section 11). Marks
[spec 106](../106-firmware-project-and-hil/spec.md) AC-8 (amended: the
concurrency group of a `workflow_dispatch` run also carries the run's id;
AC-1 here) and the paragraph "The concurrency group" of its section 4
(amended: the same; AC-1 here). Spec 106 is built (issue #428 closed), so
the marks are plain and this spec's build carries them out. Not a correction
of a landed spec (spec 200): spec 106 AC-8 asks for the group expression
that `main` has, and this spec changes what it asks.
Class: bug. Domain: automation (sensitive paths: `.github/workflows/hil.yml`,
under `.github/`, and `tools/hil/test/workflows.test.ts`, under `tools/hil/`,
named in section 4; process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": firmware is tested on a real board
attached to the laptop) and section 4 (every blocker that is not the
maintainer's is resolved by agents); [spec 106](../106-firmware-project-and-hil/spec.md)
AC-8, AC-9 and section 4 (the HIL workflow, its concurrency group and why the
board's one-at-a-time rule is kept by the runner and the lock);
[spec 191](../191-runtime-spike-measurement/spec.md) AC-5 and AC-10 (the
dispatch inputs `mode`, `scene` and `budget_us`, and the measurement that
needs several dispatched runs on one commit).

## 1. Goal

`.github/workflows/hil.yml` puts every run in the concurrency group
`hil-${{ github.event_name }}-${{ github.event.pull_request.number || github.sha }}`.
A `workflow_dispatch` event has no pull request number, so every dispatch on
one commit lands in `hil-workflow_dispatch-<sha>`, whatever its `soak`,
`mode`, `scene` and `budget_us`. GitHub keeps one running and one pending run
per group and cancels the pending one when a newer run enters the group. On
49933a0 four dispatches for spec 191 AC-10 (two modes by two scenes) gave one
run in progress, one pending and two cancelled, and a fifth dispatch cancelled
the pending one. A cancelled run posts no check, so it looks like a run that
did not report.

Spec 106 section 4 chose a group per pull request or per commit so that "only
a superseded head of the same PR, which no one waits for, loses its queued
run". That reasoning does not hold for dispatches: each dispatch is a run
someone asked for and waits for, and two dispatches on one commit supersede
nothing. The board's one-run-at-a-time rule never rested on the group: it is
kept by the single runner labelled `panelator-hil` and the harness's lock on
`<cache>/board.lock` (spec 106 AC-9).

After this spec, each `workflow_dispatch` run has a concurrency group of its
own, so no dispatch cancels another and dispatched runs queue on the runner.
The groups of `pull_request`, `push` and `schedule` runs are unchanged.

## 2. Out of scope

- The groups of `pull_request`, `push` and `schedule` runs, and
  `cancel-in-progress: false`.
- The board's one-at-a-time rule (spec 106 AC-9): the runner label, the
  harness's lock and its 15-minute wait are unchanged.
- The check names of dispatched runs (spec 191 AC-5) and what two dispatches
  with the same inputs on one commit post: each posts its own check run under
  the same name, as two runs of one name already could.
- The workflow's triggers, inputs, jobs, permissions, fork rule and steps.
- The scheduler: it dispatches no HIL run (it re-runs failed or pending ones,
  which keep their run id and so their group).
- The text of spec 191's interfaces and files section that says its change
  left the workflow's concurrency unchanged: it describes that spec's own
  diff and stays true.

## 3. Acceptance criteria

- AC-1. **A dispatch has its own group.** Given `.github/workflows/hil.yml`,
  then its top-level `concurrency` is exactly
  `group: hil-${{ github.event_name }}-${{ github.event.pull_request.number || github.sha }}${{ github.event_name == 'workflow_dispatch' && format('-{0}', github.run_id) || '' }}`
  with `cancel-in-progress: false`. So a `workflow_dispatch` run's group is
  `hil-workflow_dispatch-<sha>-<run id>`, distinct for every dispatch, soak or
  flashing, whatever its inputs; a `pull_request` run's group stays
  `hil-pull_request-<number>`; and a `push` or `schedule` run's stays
  `hil-<event>-<sha>`. Given several dispatches on one commit, then none of
  them is cancelled by another: each waits for the one runner labelled
  `panelator-hil` and runs in turn. A re-run of a dispatched run keeps its
  run id and so its group.
- AC-2. **The comment says why.** Given the comment above `concurrency` in
  `.github/workflows/hil.yml`, then it says that a pull request's runs share
  one group per pull request (so only a superseded head of the same PR loses
  its queued run), that `push` and `schedule` runs share one per commit, that
  each dispatch has a group of its own (so dispatches on one commit never
  cancel each other), and that one run at a time on the board is kept by the
  single runner labelled panelator-hil and the harness's lock (spec 106
  section 4), naming this spec.
- AC-3. **The test pins the group.** Given `tools/hil/test/workflows.test.ts`,
  then its concurrency test asserts the `concurrency` object of AC-1 exactly
  (the group string and `cancel-in-progress: false`), and its title says the
  group is per pull request or commit, and per run for a dispatch, never
  cancelling. Given the workflow on `main` before this change, then that test
  fails; given the change, it passes.

## 4. Interfaces and files

- `.github/workflows/hil.yml`, a sensitive path (under `.github/`): the
  `concurrency` group expression and the comment above it (AC-1, AC-2).
  Nothing else in the file changes. The security review checks that the
  group adds only `github.run_id` under a `workflow_dispatch` condition, takes
  no dispatch input into the expression, that `cancel-in-progress` stays
  false, and that triggers, permissions, the fork rule and the jobs are
  unchanged.
- `tools/hil/test/workflows.test.ts`, a sensitive path (under `tools/hil/`):
  the test "has the concurrency group per pull request or commit, never
  cancelling" asserts the group string of spec 106 AC-8, which AC-1 makes
  false; it asserts the new object and takes the title of AC-3.
The marks on spec 106's AC-8 and on the paragraph "The concurrency group"
of its section 4 are written in this spec's PR; the implementation changes no
spec.

Searches made for the tests that pin this change: "concurrency" and
"cancel-in-progress" across every test file (names holding .test. or .spec.)
of the repository, the workflow's file name across the same files, and
"spec 106" with "AC-8" in the harness's tests. The only assertion this change
makes false is the one in `tools/hil/test/workflows.test.ts` named above. The
other hits, in the scheduler's tests, name the workflow's path or file name,
or AWS Lambda concurrency, and assert nothing about the group; they need no
change.

## 5. Verification

- `pnpm test` runs `tools/hil/test/workflows.test.ts`, whose concurrency test
  (AC-3) parses `.github/workflows/hil.yml` and asserts the `concurrency`
  object of AC-1 exactly; CI's required `test` check carries it.
- The implement stage runs that test file on the workflow as `main` has it,
  before changing the workflow, and reports in the pull request's description
  that the concurrency test fails there and passes after the change. The
  review reads this report as a claim; AC-1 and AC-3 are held by the test and
  by reading the diff.
- The pull request's own `hil` run (the workflow's `pull_request` trigger
  covers `.github/workflows/hil.yml`) evaluates the new expression; a
  malformed expression would stop the run from starting. The review judges
  the expression by reading it.
- The review checks by reading the list of changed files it is handed that
  the implementation PR changes only `.github/workflows/hil.yml` and
  `tools/hil/test/workflows.test.ts`, and by reading the diff that only the
  `concurrency` group, its comment and the one test change (AC-1 to AC-3).
- No stage dispatches HIL runs to verify this spec: whether a dispatch is
  cancelled turns only on its group (GitHub cancels a pending run only when
  another run enters the same group), and AC-1 gives every dispatch a group
  of its own. No physical check is needed.

## 6. Design notes (agent's calls)

- **The run id, not the inputs.** The issue offers either the dispatch
  inputs or the run id as the distinguishing part. A group built from
  `soak`, `mode`, `scene` and `budget_us` would still let two dispatches with
  the same inputs on one commit (a repeated measurement, for instance) cancel
  each other, and would put dispatch inputs into an expression. The run id is
  unique per run, keeps that unchanged across re-runs, and settles the issue
  in one term.
- **Only dispatches change.** The `format('-{0}', …)` term is empty for every
  other event, so the group names of pull request, push and schedule runs are
  the ones `main` has, character for character, and spec 106's reasoning for
  them stands.
- **No new limit is needed.** Dispatched runs now queue on the runner instead
  of being cancelled. The runner runs one job at a time, the `board` job's
  `timeout-minutes: 20` counts from the job's start, not its wait, and a
  dispatch is made by a stage or the maintainer on purpose, so the queue is
  as long as what was asked for.

## 7. Open decisions

None.
