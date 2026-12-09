# 192. The pending-check re-run of spec 006 AC-17 cancels the check's workflow run and re-runs it, through `actions: write`

Status: written 2026-12-09 for issue #404; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Amends [101-out-of-scope-check-failure-costs-nothing](../101-out-of-scope-check-failure-costs-nothing/spec.md)
section 5 (its note that `rerequestCheckRun` stays for `rerunChecks`), with a
mark on that section in this PR. Spec 101 is built (issue #252 closed).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (agents resolve every blocker that is not a section 3 question) and
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-17 (the re-run, once,
of each pending required check that has a workflow run, after six hours
pending; the criterion this spec makes work);
[ADR 0006](../../docs/decisions/0006-app-actions-write-for-rerun-workflow.md)
and [033-rerun-workflow-permission](../033-rerun-workflow-permission/spec.md)
(the App's `actions: write`, proved on `POST .../actions/runs/{id}/rerun` and
`.../cancel`, the two calls this spec makes);
[101-out-of-scope-check-failure-costs-nothing](../101-out-of-scope-check-failure-costs-nothing/spec.md)
(the same refusal on spec 060's re-run, fixed there by re-running through the
workflow run; its section 2 leaves this path to its own small spec, and its
AC-2 gives the `details_url` resolution and the log kinds this spec reuses).

## 1. Goal

When a PR's required checks have stayed pending for six hours, spec 006 AC-17
has the scheduler re-run, once, each pending required check that has a
workflow run. Today `rerunChecks` (`tools/scheduler/src/chain/driver.ts`) asks
for that through `POST /repos/{owner}/{repo}/check-runs/{id}/rerequest`, which
needs the App permission `checks: write`. The App has `actions: write` and
checks read only (ADR 0006), so GitHub answers "Resource not accessible by
integration", the driver logs `rerun-check-error`, and the remedy never takes
effect. The service log holds three such refusals of the same endpoint (spec
060's path for issue #116, 2026-11-14) and no success.

After this spec the AC-17 re-run works with the permission the App has: for
each workflow run that produced a pending required check, the driver cancels
the run, waits for it to finish, and re-runs it. The check-run rerequest call
is removed from the scheduler.

### The remedy (agent's call)

*(agent's call)* Cancel, then re-run the whole workflow run. The options the
issue names, weighed:

- **Ask for `checks: write`.** A capability question for a permission the
  chain does not need: both calls below are under `actions: write`, which
  ADR 0006 granted and spec 033 proved. Spec 101 section 2 reached the same
  conclusion for the neighbouring path.
- **`rerun-failed-jobs`, as spec 101 does.** GitHub re-runs only a completed
  run's failed jobs; a check pending for six hours is queued or in progress,
  so its run is not completed and this call is refused.
- **Re-run without cancelling.** `POST .../actions/runs/{id}/rerun` is
  refused for a run that has not completed, for the same reason.
- **Keep waiting, drop the re-run.** That changes spec 006 AC-17's behaviour
  (and a sensitive spec) to match a bug, and removes the one cheap step before
  the fix and the capability question.
- **Cancel, wait for the run to complete, re-run it.** Both calls are under
  `actions: write`; the re-run is a new attempt of the same run on the same
  commit, so the check reappears on the PR's head with a fresh run, which is
  what AC-17's "re-runs" asks for. Its cost is that jobs of that run which had
  already succeeded run again, and that a pending job is ended rather than
  given more time: after six hours that is the point (GitHub's own default
  job timeout is six hours).

The last is the only option that is in reach and keeps AC-17 as written. It is
a small, reversible change inside one function and one client class, so no ADR
is needed. Spec 006 AC-17 is not amended: its text ("re-runs, once, each
pending required check that has a workflow run") holds; this spec gives the
mechanism, as spec 101 did for spec 060 without amending AC-17.

## 2. Out of scope

- Spec 060's re-run of a failed check (`rerunCheck`, the `rerun_check`
  action): spec 101 made it work through `rerun-failed-jobs`; unchanged.
- The machine: when `rerun_checks` is emitted, `checksRerun`, the fix input,
  the new six-hour window and the capability question at its end (spec 006
  AC-17, spec 097, spec 100 AC-7) are unchanged. Only how the driver applies
  `rerun_checks` changes.
- The `rerun_workflow` direct action (spec 008 AC-8) and the HIL re-run (spec
  070 AC-6), which already call `rerunWorkflowRun`: unchanged.
- The App's permissions, ADR 0006 and spec 033: unchanged. This is a use of
  the permission they record on the two calls they record, not a new one.
- `POST .../actions/runs/{id}/force-cancel`: not used. A run that does not
  finish cancelling within the bound of AC-3 is logged and left (AC-3).
- A pending required check with no run (spec 097's not-mergeable case and
  `rerun-check-missing`): unchanged.
- `docs/charter.md`; `docs/delivery-system-design.md` beyond its
  `## Children` section; spec 006's text.

## 3. Acceptance criteria

"Given" states use the mocked GitHub API of the driver tests
(`tools/scheduler/test/driver-1.test.ts`'s `ghRoutes`, or a new driver test
file with the same helpers) and `tools/scheduler/test/client.test.ts`. *A
pending check* is a check run of a required name (every name when
`required_checks` is empty, as today) on the PR's head whose `status` is not
`completed`. *Its workflow run* is the run id in its `details_url`
(`/actions/runs/<id>/`), resolved as spec 101 AC-2 resolves it.

- AC-1. **Each workflow run of a pending check is cancelled, then re-run,
  once.** Given the driver applies `{ type: "rerun_checks", sha }` and the
  `checks` read of `sha` returns pending checks whose `details_url` names
  workflow runs, then for each distinct run id, in the order its first pending
  check appears, the driver calls `POST
  /repos/{owner}/{repo}/actions/runs/{run_id}/cancel`
  (`GitHubClient.cancelWorkflowRun`), reads the run with `GET
  /repos/{owner}/{repo}/actions/runs/{run_id}` (`GitHubClient.workflowRun`)
  until its `status` is `completed` (AC-3), then calls `POST
  /repos/{owner}/{repo}/actions/runs/{run_id}/rerun`
  (`GitHubClient.rerunWorkflowRun`), and logs `{ kind: "rerun-check", issue,
  sha, check, id, run_id }` once for each pending check of that run. Given two
  pending checks from one run, then that run is cancelled once and re-run
  once, and both checks are logged. The driver never calls `POST
  /repos/{owner}/{repo}/check-runs/{id}/rerequest`; a test asserts the mocked
  API never receives it on this path.
- AC-2. **A check with no workflow run is refused, not an error.** Given a
  pending check whose `details_url` is null or names no `/actions/runs/<id>/`,
  then no call is made for it and the driver logs `{ kind:
  "rerun-check-refused", issue, sha, check, id, reason: "no workflow run in
  details_url" }`. A required name with no check run at all is logged
  `rerun-check-missing` as today.
- AC-3. **The wait for the cancel is bounded.** Given the run is cancelled,
  then the driver reads it at most 24 times, sleeping 5 s before each read
  (120 s in all) through `DriverDeps.sleep` (AC-6); the first read whose
  `status` is `completed` ends the wait, whatever its `conclusion`. Given the
  24th read is still not `completed`, then no re-run is requested and each of
  the run's pending checks is logged `rerun-check-refused` with its `run_id`
  and `reason: "cancel did not complete within 120 s"`. The run is left to end
  as GitHub ends it; the fix stage that AC-17 runs next is not delayed further.
- AC-4. **A run already completed is re-run without a cancel error.** Given
  `cancel` answers 409 (GitHub's answer for a run that has already completed),
  then that is not an error: the driver goes on to the reads of AC-3 and the
  re-run. Given `cancel` or `rerun` answers 404 or 422, or `rerun` answers
  409, then each of the run's pending checks is logged `rerun-check-refused`
  with its `run_id` and `reason: "not re-runnable"`, and the next run is
  handled. Given any other error from `cancel`, a read or `rerun` (a 403
  "Resource not accessible by integration" among them), then each of the
  run's pending checks is logged `{ kind: "rerun-check-error", issue, sha,
  check, id, run_id, error }`, and the next run is handled.
- AC-5. **Nothing the re-run does fails the step.** Given any refusal or
  error of AC-2 to AC-4, then `rerunChecks` returns normally and the
  `run_stage` fix action that follows `rerun_checks` in the same step runs as
  today, with the same input. (The initial `checks` read is outside this
  criterion: it behaves as today.)
- AC-6. **The wait is injectable.** Given `DriverDeps`, then it has an
  optional `sleep?: (ms: number) => Promise<void>`; absent, the driver uses a
  `setTimeout` promise. The driver tests pass a sleep that records its
  argument and resolves at once, so the AC-3 bound is tested without waiting
  120 s, and a test asserts 24 reads and 24 sleeps of 5000 ms when the run
  never completes.
- AC-7. **The client reads a workflow run and no longer rerequests check
  runs.** Given `GitHubClient`, then it has `workflowRun(runId): Promise<{
  status: string; conclusion: string | null }>` calling `GET
  /repos/{owner}/{repo}/actions/runs/{run_id}` (a read, under the App's
  `actions` permission), and `rerequestCheckRun` is removed with its tests in
  `client.test.ts`; no caller remains (spec 101 moved the other one). The
  mocked e2e route for `check-runs/{id}/rerequest` in
  `tools/scheduler/test/helpers/e2e-routes.ts` stays, so spec 101 AC-2's
  assertion that the chain never calls it keeps its meaning.
- AC-8. **The AC-17 driver test follows the mechanism.** Given the existing
  test "re-runs a check pending six hours, then runs a fix whose input names
  it (AC-17)" in `driver-1.test.ts`, then its pending check carries a
  `details_url` naming a workflow run, its mocked API answers the cancel, the
  read (`status: "completed"`, `conclusion: "cancelled"`) and the re-run, and
  it asserts the writes `POST /repos/o/r/actions/runs/<id>/cancel` then `POST
  /repos/o/r/actions/runs/<id>/rerun`, in that order, and no
  `check-runs/42/rerequest`; the rest of the test (the fix stage,
  `checksRerun`, the fix input) is unchanged.

## 4. Amendments to earlier specs

- Spec 101 section 5 is marked, as a block quote under its heading, `Amended
  by [192-pending-check-rerun-cancels-then-reruns](../192-pending-check-rerun-cancels-then-reruns/spec.md)
  AC-7: rerequestCheckRun is removed once rerunChecks no longer calls it.`
  Spec 101 is built; its section 2's note that this path is "its own small
  spec" is this spec and needs no mark.

Spec 006 AC-17 is not amended (section 1). Spec 033 and ADR 0006 are not
amended: `cancel` and `rerun` are the two calls they record, and `GET
.../actions/runs/{id}` is a read.

## 5. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`: `rerunChecks` rewritten as AC-1 to
  AC-5 say (group the pending checks by the run id from `details_url`, cancel,
  bounded reads, re-run, the three log kinds with `check` and `run_id`);
  `DriverDeps.sleep` optional (AC-6). The HTTP status of an Octokit error is
  read as `(e as { status?: number }).status`, as `client.ts` does.
- `tools/scheduler/src/github/client.ts`: `workflowRun(runId)` added;
  `rerequestCheckRun` removed (AC-7). `cancelWorkflowRun` and
  `rerunWorkflowRun` are unchanged (they throw on any error, with no client
  retry; the driver classifies the status).
- `tools/scheduler/test/driver-1.test.ts` (AC-8) and driver tests for AC-1 to
  AC-6, in that file or a new `tools/scheduler/test/driver-rerun-pending.test.ts`.
- `tools/scheduler/test/client.test.ts`: the `rerequestCheckRun` cases
  removed, a `workflowRun` case added.
- `specs/101-out-of-scope-check-failure-costs-nothing/spec.md`: the mark of
  section 4 (this PR).
- `docs/delivery-system-design.md`: this spec under `## Children` (this PR).

`tools/scheduler/` is a sensitive path; the security review applies to the
implementation PR (spec 006 AC-9). The change spends an existing permission
(`actions: write`) on the two calls ADR 0006 records, adds one read, removes a
call the App was refused, and changes nothing in the sensitive-path list, the
security review's criteria or instructions, what routes a sensitive diff to
the security review, that both reviews must approve, or that a sensitive path
must be listed in the spec. Cancelling a workflow run is limited to the runs
that produced a pending required check on the chain's own PR head, once per
six-hour window (`checksRerun`), as the re-run already was.

## 6. Verification

- `pnpm test` from the repository root passes, including the design-tree
  check for this spec's `Parent:` line and the Children entry.
- AC-1, AC-8: the driver tests show the cancel, read and re-run calls in
  order for one run, one cancel and one re-run for two checks of one run, the
  `rerun-check` log per check, and no `check-runs/{id}/rerequest` call.
- AC-2 to AC-5: driver tests for no `details_url`, a cancel that never
  completes (24 reads, 24 sleeps of 5000 ms, `rerun-check-refused`, no
  re-run), a cancel answering 409 followed by a re-run, a re-run answering
  422 (`rerun-check-refused`), a re-run answering 403 (`rerun-check-error`),
  and in each case the fix stage still runs.
- AC-7: `grep -rn rerequestCheckRun tools/scheduler/src` finds nothing; the
  `workflowRun` client test passes.
- After the implementation merges and the service restarts, the next AC-17
  re-run on a real PR logs `rerun-check` with a `run_id`, or a
  `rerun-check-refused` naming its reason, and no `rerun-check-error` with
  "Resource not accessible by integration".

## 7. Open decisions

None.
