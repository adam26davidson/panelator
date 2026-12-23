# 398. A spec or design PR's failed required check re-tests main first when main's last result for that check is old

Status: written 2026-12-23 from the delivery-system design for issue #1011;
specs derived from that design need no maintainer approval (design section 11).
It marks two units of
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md):
AC-1 (by AC-1) and AC-3 (by AC-3 and AC-4). Spec 060 is built (issue #115
is closed), so the marks are plain.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 ("What happens while it waits": an issue that waits on something
outside the chain releases its slot), section 4 (the bounds count failures
of the work) and section 10 ("Small work skips layers": a bug spec hangs
directly off a top design);
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-1 (the read of main's checks, amended here), AC-2 (the block on
`main_green`, which this spec reaches sooner and does not change), AC-3 (the
one re-run of the PR's failed jobs, which now comes after main's re-test)
and AC-7 (how a `main_green` block ends, unchanged);
[101-out-of-scope-check-failure-costs-nothing](../101-out-of-scope-check-failure-costs-nothing/spec.md)
AC-2 and AC-3 (how the PR's re-run is made, and that `checkRerun` is cleared
by a new head only; `mainRetest` here is cleared with it);
[126-main-red-block-bound-and-pending-main-read](../126-main-red-block-bound-and-pending-main-read/spec.md)
AC-1 (at `MAX_BLOCKS` the chain does not block, which is why AC-5 here asks
for no re-test at that bound);
[220-yanked-crate-warns-in-pr-checks](../220-yanked-crate-warns-in-pr-checks/spec.md)
(the fix for the one outside change that showed the gap; this spec is the
general case);
[244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md)
(`test` is a gate job, which is why AC-6 re-runs the whole workflow run);
[250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md)
(a documentation-only PR runs the docs checks alone, which narrows the
exposure and leaves the design track and every other spec diff).

## 1. Goal

When a spec- or design-track PR fails a required check, the chain compares
the failure with main's result for the same check (spec 060 AC-2). That
comparison is only as good as main's result is recent. This spec makes the
chain test main again before it trusts a result more than 24 hours old: it
re-runs main's workflow run once, waits for it, and then either blocks on
`main_green` with no fix run (main fails too) or goes on as today (main is
green, so the failure is the PR's or a flake).

### What is wrong today (spec agent's reading of the code and the issue's record, 2026-12-23, main at 750377c3)

`mainChecks` in `tools/scheduler/src/chain/driver.ts` (lines 2284 to 2294)
reads `gh.checks` on `origin/main`'s head and returns the names of the
required checks failed there. `verifyEvent` (line 2344) puts that on the
`checks` event of a spec- or design-track PR. `verifyChecks` in
`tools/scheduler/src/chain/machine.ts` (lines 1157 to 1177) blocks when the
PR's failed check is in that list; otherwise it re-runs the PR's failed jobs
once and then runs the fix. Nothing reads when main's check run completed
(`CheckRun` in `tools/scheduler/src/github/types.ts` carries no time), and
nothing re-runs a check on main.

A check's result on main's head is the result of the day it ran. A cause
outside the repository (a crate yanked upstream, a runner image, a registry)
can break the check afterwards without any commit: every PR's run then
fails while main's old run still reads green. The issue's record: on
2026-12-03 six spec PRs (#549, #550, #551, #553, #554, #555) failed `test`
in `sdk/rust/check.sh` on two crates yanked upstream, main's last push run
(b6abde74) was green from 2026-11-24, each chain re-ran the PR's failed jobs,
spent a fix run to return `out_of_scope`, and blocked on paths until PR #552
changed `Cargo.lock`. Spec 220 made a yank a warning; any other outside
change behaves the same way.

### The fix

On the spec and design tracks, when the PR's failed required check is not
failed on main's head:

1. **Main's result is old.** The driver's read of main's checks also says
   which checks have a result on main's head more than 24 hours old. For
   such a check the chain asks GitHub, once per PR head and head of main, to
   re-run main's workflow run, and waits. The PR's failed jobs are not
   re-run yet.
2. **Main's result is on its way.** While the check has a run on main's
   head that has not completed, the chain waits for it, for at most two
   hours.
3. **Main's result is in.** Failed: spec 060 AC-2 blocks the chain on
   `main_green` at once, with no re-run of the PR's jobs and no fix run.
   Green: spec 060 AC-3 follows as today (one re-run of the PR's failed
   jobs, then the fix).

*(agent's call)* The bound is 24 hours, the issue's example. It matches the
daily `yanked` workflow, the other place the repository admits that a result
on main ages without a commit, and it limits the cost to one whole-suite run
on main per day, paid only on a day when a spec or design PR fails.

*(agent's call)* The wait of step 2 applies to any run of the check that is
in progress on main's head, not only to one this chain asked for. The
2026-12-03 record has six chains failing together: the first asks for the
re-run, and the other five find main's check in progress. The check-run
listing does not say who asked for a run, and a chain that did not wait
would re-run its own jobs and spend its fix while the answer was minutes
away. The same holds for a push run on a new head of main: its result
decides between the block and the fix, and waiting for it costs no agent
run. The wait holds the chain's slot, as a PR's own pending checks do, so
it is bounded at two hours, the longest job timeout in
`.github/workflows/ci.yml` (120 minutes); after that the chain goes on
without main's result, as today.

*(agent's call)* The re-test is a re-run of the whole workflow run, not of
its failed jobs and not of one job: main's run succeeded, so it has no
failed jobs, and `test` is a gate job (spec 244) whose own steps test
nothing. The App holds `actions: write` (ADR 0006) and
`GitHubClient.rerunWorkflowRun` already makes this request for the HIL
workflow. The decision is cheap to reverse (one action kind, one state
field, two constants); no ADR (design section 3, item 2).

## 2. Out of scope

- The issue track. An implementation PR's fix may change any file in the
  plan's scope; `verifyEvent` reads main for it no more than today.
- The HIL check and the board gate (spec 070): its failure carries no
  `main` on the event, and nothing here applies to it.
- What a `main_green` block is and how it ends (spec 060 AC-4, AC-7, spec
  126 AC-3). A failed re-test on main is seen by the main-check watcher
  (`watchMainChecks`), which emits `ci_failure_main` as for any failure on
  main; that path is unchanged.
- Whether main's failure and the PR's failure have the same cause. Spec 060
  AC-2 compares by the check's name, and this spec keeps that. A
  documentation-only PR (spec 250) runs only the docs job under `test`,
  while main's `test` is the whole suite; the comparison by name is as
  spec 060 has it.
- A result on main less than 24 hours old that an outside change has since
  made untrue. The chain goes on as today: the PR's re-run, the fix's
  `out_of_scope` verdict and the paths block of spec 060 AC-6.
- A run on main that GitHub refuses to re-run (older than its re-run
  window, or with no workflow run behind the check). The refusal is logged
  and the chain goes on as today. Adding a `workflow_dispatch` trigger to
  the `ci` workflow to cover it is not part of this spec.
- Re-testing main on a schedule, with no PR failing.
- `agents/scheduler.yaml`: the two constants are fixed in code.

## 3. Acceptance criteria

"Given" states use the fake harness, the mocked GitHub API and the recorded
worlds of the scheduler's tests. *Main's head* is the SHA of `origin/main`
as `mainChecks` reads it. *The runs of `<n>`* are the check runs named `<n>`
in the summary `gh.checks` returns for main's head. *The failed check*,
`<name>`, is the one spec 060 AC-2 names: the first line of the event's
`log`. *Stale* and *pending* are the lists of AC-1.

- AC-1. Amended by [404-main-red-blocks-implementation-pr](../404-main-red-blocks-implementation-pr/spec.md) AC-1, applying once 404 is built: on the issue track the event carries main, with pending and stale, unless the issue carries the stops-pipeline label or its labels cannot be read. **The read of main's checks also says what is pending and what is
  stale.** Given verify on a spec- or design-track PR finds a required check
  failed, when `mainChecks` reads main's head, then it returns, and the
  `checks` event carries, `main: { sha, failed, pending, stale }`, where
  `failed` is as in spec 060 AC-1 and, for each name `<n>` of the
  configured `required_checks`:
  - `<n>` is in `pending` when it has at least one run and at least one of
    its runs is not `completed`;
  - `<n>` is in `stale` when it is not in `failed`, it has at least one run,
    every one of its runs is `completed`, and the latest `completed_at`
    among them is more than `MAIN_CHECK_STALE_S` (86400) seconds before
    `deps.now()`. A name none of whose runs carries a `completed_at` that
    parses as a time is not stale.

  A name with no run on main's head is in neither list. With
  `required_checks` empty the names are those of the runs on main's head,
  the case `gh.checks` already treats so. Given the read fails, then `main`
  is `{ sha, failed: [], pending: [], stale: [] }` and the failure is
  logged as spec 060 AC-1 says. On the `checks` event type, `pending` and
  `stale` are optional, and an event without them is read as both empty.
  Given the issue track, or a green or pending summary of the PR, then the
  event has no `main`, as today.
- AC-2. **A check run carries when it completed.** `CheckRun` gains
  `completed_at?: string | null`, and `GitHubClient.checks` sets it on every
  run from the API's `completed_at` (`null` when the API gives none). The
  field is optional in the type so that the check-run literals the firmware
  gate and the existing tests build stay as they are. `recordChecks` and the
  `ci.check` event are unchanged.
- AC-3. Amended by [404-main-red-blocks-implementation-pr](../404-main-red-blocks-implementation-pr/spec.md) AC-6, applying once 404 is built: the re-test applies on the issue track too. **A stale result on main is re-tested before the PR's jobs are
  re-run.** Given a `checks` event with `status: "failed"` on the spec or
  design track, with `<name>` not in `main.failed`, `<name>` in
  `main.stale`, `state.blocked?.blocks ?? 0` below `MAX_BLOCKS`, and
  `state.mainRetest?.asked` not equal to `main.sha`, when the machine
  processes it, then:
  - `mainRetest` becomes `{ asked: main.sha, since }`, where `since` is the
    earlier `mainRetest.since` when there is one and the event's `at`
    otherwise;
  - the history gains `check <name> failed; its last result on origin/main
    <sha> is more than 24 hours old, re-run of main's run requested once`;
  - the actions are `{ type: "retest_main", check: <name>, sha: main.sha }`
    then a `wait` of `PENDING_WAIT_S`;
  - the stage stays `verify`, `checkRerun` is unchanged, no `rerun_check`
    is emitted, no fix runs, and no counter changes.
- AC-4. Amended by [404-main-red-blocks-implementation-pr](../404-main-red-blocks-implementation-pr/spec.md) AC-6, applying once 404 is built: the wait applies on the issue track too. **A run in progress on main is waited for.** Given the event of
  AC-3's first clause (failed, spec or design track, `<name>` not in
  `main.failed`, blocks below `MAX_BLOCKS`) to which AC-3 does not apply,
  with `<name>` in `main.pending`, and the event's `at` less than
  `MAIN_WAIT_MAX_S` (7200) seconds after `since` (`state.mainRetest.since`,
  or the event's `at` when `mainRetest` is null), then the only action is a
  `wait` of `PENDING_WAIT_S`, the stage stays `verify`, `checkRerun` is
  unchanged, no fix runs and no counter changes. Given `mainRetest` was
  null, then it becomes `{ asked: null, since: <at> }` and the history gains
  `check <name> failed; waiting for its run on origin/main <sha>`; given it
  was set, then it is kept as it is and the history gains nothing. Given
  the event's `at` is `MAIN_WAIT_MAX_S` seconds or more after `since`, then
  the chain does not wait: spec 060 AC-3 and the fix follow as today, and
  `mainRetest` is kept, so the same head does not wait again.
- AC-5. Amended by [404-main-red-blocks-implementation-pr](../404-main-red-blocks-implementation-pr/spec.md) AC-6, applying once 404 is built: an issue-track event may carry main, and where this criterion gives spec 060 AC-3 the issue track takes the fix at once. **Main's result then decides, and every other path is as today.**
  - Given a later `checks` event of the same verify with `<name>` in
    `main.failed`, then spec 060 AC-2 applies unchanged: the chain blocks on
    `{ kind: "main_green", check: <name>, main_sha }`, with `checkRerun`
    still unset for this head, so the PR's jobs were not re-run and no fix
    ran.
  - Given one with `<name>` in none of `main.failed`, `main.stale` and
    `main.pending` (main's re-run was green), then spec 060 AC-3 applies
    unchanged: one `rerun_check` for this head, then the fix.
  - Given one with `<name>` in `main.stale` and `mainRetest.asked` equal to
    `main.sha` (the re-run was refused, or has not started), then no second
    `retest_main` is emitted for it and spec 060 AC-3 applies.
  - Given `blocks` at `MAX_BLOCKS`, then neither AC-3 nor AC-4 applies,
    whatever `main` holds: no block could follow (spec 126 AC-1), so the
    event is processed as today.
  - Given an event with no `main` (the issue track, the HIL check's failure
    of spec 070), or with `<name>` in neither `stale` nor `pending`, then the
    event is processed as today.
  - `mainRetest` is null in the initial state and is set to null wherever
    `checkRerun` is (a new head of the PR, the resume of spec 060 AC-8); a
    state without the field, written before the change, is read as null.
- AC-6. **The driver applies `retest_main`.** Given the action `{ type:
  "retest_main", check, sha }`, when the driver applies it, then, in this
  order:
  - given `origin/main` is no longer `sha`, it makes no request and logs
    `{ kind: "main-retest-refused", issue, sha, check, reason: "main
    moved" }`;
  - it reads `gh.checks(sha, required_checks)`; given a run of `check` is
    not `completed`, it makes no request and logs the refusal with `reason:
    "already running"`;
  - it takes, among the runs of `check`, the one with the latest
    `completed_at` whose `details_url` names a workflow run (as
    `workflowRunId` reads it); given there is none, it logs the refusal
    with `reason: "no workflow run in details_url"`;
  - it calls `gh.rerunWorkflowRun(<run id>)` once and logs `{ kind:
    "main-retest", issue, sha, check, run_id }`; given the call throws with
    status 403, 404, 409 or 422, it logs the refusal with `run_id` and
    `reason: "not re-runnable"`; given any other error, here or in the
    read, it logs `{ kind: "main-retest-error", issue, sha, check, error }`.

  Nothing is thrown: a refusal or an error is not an error of the step, and
  the `wait` that follows runs. The driver never calls `rerunFailedJobs`
  for a run on main.
- AC-7. **The live case end to end.** Tests that drive the machine and the
  driver together against the mocked GitHub API show, on a spec-track chain
  whose PR's `test` check failed while the one `test` run on main's head is
  `completed`, `success`, with `completed_at` 48 hours before the test's
  clock:
  - the first verify step makes exactly one `POST` to
    `/repos/o/r/actions/runs/<main's run>/rerun` and none to a
    `rerun-failed-jobs` URL, and leaves the claim at `verify` with
    `mainRetest.asked` equal to main's head;
  - with main's run then reported `in_progress`, the next step makes no
    `POST` to either URL and waits;
  - with main's run then reported `failure`, the chain blocks: a
    `blocked/<issue>.json` record with condition `main_green` on `test`, no
    fix run (the adapter ran no `fix`), `fixes` 0, and still no `POST` to a
    `rerun-failed-jobs` URL;
  - in a second world, with main's run instead reported `success` and
    completed at the test's clock, the next step makes one `POST` to the
    PR run's `rerun-failed-jobs` URL (spec 060 AC-3) and none to a `rerun`
    URL;
  - in a third world, where the mock answers main's `rerun` with 403, the
    log holds `main-retest-refused` with `reason: "not re-runnable"`, the
    next step makes the PR's `rerun-failed-jobs` request, and main's
    `rerun` URL is requested once in all.
- AC-8. **The constants, and what does not change.** `MAIN_CHECK_STALE_S`
  (86400) and `MAIN_WAIT_MAX_S` (7200) are exported constants of
  `tools/scheduler/src/chain/machine.ts`, and a test asserts both values.
  They are timing constants like `PENDING_WAIT_S`, not escalation bounds of
  spec 006 AC-6: reaching either counts nothing against the issue, so that
  criterion and its test of the bounds are not changed. A mocked check run
  without `completed_at` is never stale, so a test whose mocked runs on
  main carry none and are all `completed` behaves as before the change.

## 4. Amendments to earlier specs

- Spec 060 AC-1 is marked `Amended by
  [398-stale-main-result-is-retested](../398-stale-main-result-is-retested/spec.md)
  AC-1: the event's main also carries pending and stale, the required
  checks with a run in progress on main's head and those whose last result
  there is more than 24 hours old.`
- Spec 060 AC-3 is marked `Amended by
  [398-stale-main-result-is-retested](../398-stale-main-result-is-retested/spec.md)
  AC-3 and AC-4: while main's result for the check is stale and not yet
  re-tested for this head, or its run on main's head is in progress, main's
  run is re-run once or waited for before this re-run.`

Spec 060 AC-2 is not amended: it blocks when the failed check is failed on
main's head, and this spec only makes main's result recent before that
question is put. Spec 126 AC-1 is not amended: at `MAX_BLOCKS` the re-run
and the fix follow, and AC-5 here asks for the same. Spec 001 AC-14 carries
spec 060's mark for these two tracks already, and that mark's criterion now
points here. Spec 006 AC-6 is not amended (AC-8).

## 5. Interfaces and files

- `tools/scheduler/src/github/types.ts`: `CheckRun.completed_at?: string |
  null` (AC-2).
- `tools/scheduler/src/github/client.ts`: `checks` sets `completed_at`
  (AC-2).
- `tools/scheduler/src/chain/types.ts`: the `checks` event's `main` gains
  `pending?: string[]` and `stale?: string[]` (AC-1); `ChainState` gains
  `mainRetest: { asked: string | null; since: string } | null` (AC-3 to
  AC-5); the new action `{ type: "retest_main"; check: string; sha: string }`
  (AC-3, AC-6).
- `tools/scheduler/src/chain/machine.ts`: `MAIN_CHECK_STALE_S` and
  `MAIN_WAIT_MAX_S` (AC-8); `verifyChecks` applies AC-3, AC-4 and AC-5
  between the main-red block and the one re-run; `mainRetest` in the initial
  state and cleared wherever `checkRerun` is (AC-5).
- `tools/scheduler/src/chain/driver.ts`: `mainChecks` returns `pending` and
  `stale` (AC-1); `retest_main` in `applyActions`, applied by a function
  beside `rerunCheck` (AC-6).
- `schemas/scheduler/claim.json`: the chain state's `mainRetest`, not
  required (AC-5).
- Tests, in `tools/scheduler/test/`: `tools/scheduler/test/chain.test.ts`
  (AC-3, AC-4, AC-5 and the two values of AC-8);
  `tools/scheduler/test/driver-2.test.ts` (AC-1's two lists, its failed
  read, and AC-6's request, refusals and error);
  `tools/scheduler/test/client.test.ts` (AC-2);
  `tools/scheduler/test/schema.test.ts` (a claim whose state carries
  `mainRetest`, and one without it, both validate);
  `tools/scheduler/test/helpers/e2e-routes.ts` (a `completed_at` and a
  status for main's run, and a record of the `rerun` requests made) and
  `tools/scheduler/test/e2e-7.test.ts` (AC-7). The implementation may put
  new cases in a new file under `tools/scheduler/test/` instead, as the
  numbered test files there are split by size.
- Written in this spec's PR, and not changed by the implementation: the
  marks of section 4 on spec 060's AC-1 and AC-3, and this spec's bullet
  under the Children heading of docs/delivery-system-design.md.

The tests that pin what changes. The spec stage searched the test files of
the whole repository for "spec 060" (six files, all among the scheduler's
tests) and, in them, for AC-1 and AC-3; for the names mainChecks and
main-checks-unknown and for events built with a main object; and for a
check run reported in progress or queued on main's head beside a failed PR
check on the spec or design track. It found no assertion the change makes
false: the machine's tests build events whose main object has neither new
list (read as empty), and the mocked runs of the driver's tests and of the
recorded worlds carry no completion time (never stale) and are completed
on main's head. The files listed above gain assertions.
Should the implementation find an existing assertion the change makes
false, it changes it in the same PR and names it in the PR's description;
the directory listed above covers the file.

Everything under tools/scheduler/ is a sensitive path, so the security
review applies to the implementation PR (spec 006 AC-9). The change adds a
request the App may already make (`actions: write`, ADR 0006; the same
endpoint the HIL re-run uses), sent only for a workflow run of main's head
that the check-run listing names, at most once per PR head and head of
main. It skips no check: the PR's required checks are read and judged as
before, and the only new outcomes are a wait and an earlier block of a
kind spec 060 already has. It does not change the sensitive-path list, the
security review criteria or instructions, what routes a sensitive diff to
the security review, that both reviews must approve, or that a sensitive
path must be listed in the spec.

## 6. Verification

- The tests of section 5 are part of `pnpm test`, so CI's required `test`
  check on the implementation PR carries AC-1 to AC-8. The package's
  typecheck runs in the same check and carries AC-2's claim that the
  optional field breaks no existing check-run literal.
- The implement stage runs the first world of AC-7 on `main` before the
  change and reports in the PR's description that it fails there (the
  machine emits `rerun_check`, so the driver posts to the PR run's
  `rerun-failed-jobs` URL and never to main's `rerun` URL). The review
  reads that report as a claim; AC-7's assertions hold it.
- The review, by reading the PR's head and diff: `verifyChecks` tests the
  main-red block before AC-3 and AC-4 and the one re-run after them; the
  function that applies `retest_main` calls `rerunWorkflowRun` and not
  `rerunFailedJobs`, and catches every error; `mainRetest` is set to null
  at each place the diff's base sets `checkRerun` to null; and the list of
  changed files holds no path outside section 5 and no file under
  .github/ or agents/.
- Live check after deploy, by whoever reads the service log: the next spec
  or design PR whose `test` fails while main's last `test` run is more than
  a day old shows one `main-retest` line with main's run id, no
  `rerun-check` line before main's run completes, and then either a
  `block.started` event with `reason: "main_red"` and no fix run, or one
  `rerun-check` line.

## 7. Open decisions

None.
