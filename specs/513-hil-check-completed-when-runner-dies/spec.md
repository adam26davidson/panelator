# 513. A `hil` check run that a dead self-hosted runner left in progress is completed by a job on a GitHub-hosted runner

Status: written 2026-12-26 for issue #1583; a bug spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md) AC-8
(by AC-3) and AC-11 (by AC-4), and
[258-hil-check-completed-when-patch-fails](../258-hil-check-completed-when-patch-fails/spec.md)
AC-9 (by AC-4). Both specs are built (issues #428 and #512 are closed), so the
marks are plain; this spec's build carries out the amended text.
Class: bug. Domain: automation (sensitive paths `.github/` and `tools/hil/`).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (agents resolve every blocker that is not a section 3 question) and
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design);
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md) AC-10
and AC-11 (the check run the harness creates, and the promise that it is
always completed);
[258-hil-check-completed-when-patch-fails](../258-hil-check-completed-when-patch-fails/spec.md)
(the completing request's retries and the state file of the last step);
[424-no-fix-or-rescue-for-a-check-failing-on-main](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md)
AC-4 (a failed HIL check is re-run once per head before any fix);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-17 and
[192-pending-check-rerun-cancels-then-reruns](../192-pending-check-rerun-cancels-then-reruns/spec.md)
(the six-hour pending remedy this spec keeps a dead runner from reaching).

## 1. Goal

The `hil` check run is not a job's own check run: the harness creates it
through the REST API (`createCheck` in `tools/hil/src/check.ts`, called by
`node tools/hil/src/cli.ts start`), so GitHub does not end it when the job
ends. Only two steps complete it, the harness's `run` and the last step
`Complete the check unless the harness did` (`complete-failed`), and both run
in the `board` job on the self-hosted runner. When that runner dies after the
start step (out of disk space, a host restart), GitHub ends the `board` job,
but nothing completes the check run, and it stays `in_progress` on the commit
for good. The board gate (`boardGate` in
`tools/scheduler/src/firmware/gate.ts`) reads the latest `hil` check run, sees
it not completed and reports `hil: "pending"`; after `VERIFY_PENDING_MAX_H`
(6) hours spec 006 AC-17 and spec 192 cancel and re-run the workflow run and
start a fix run that has nothing to fix. Issue #1583 records one such case
(workflow run 50542328633, check run 155958110660 on commit 320668e0, PR
#1370, 2026-12-19).

After this spec the workflow has a third job, `close-check`, on a
GitHub-hosted runner. It needs `board`, runs whenever `board` ran and did not
succeed, and completes, as a harness failure, every `hil` check run that this
workflow run created and that is still in progress. The scheduler then reads
a completed failed `hil` check within minutes of the runner's death, and spec
424 AC-4 re-runs the workflow run once before any fix, as it does for any
other harness failure. No scheduler code changes.

### The remedy *(agent's call)*

The issue names two directions, weighed:

- **A job off the self-hosted runner completes the check.** The check run is
  orphaned because its only completers live on the machine that died; a job
  on a GitHub-hosted runner, which needs `board` and runs always, survives
  that machine. It is the only change that leaves no in-progress check run
  behind, so every reader of the check (the board gate, spec 424 AC-1's read
  of main's HIL result, the console, a person on the PR page) sees the
  outcome. It lives in the workflow and the harness, beside the code that
  creates the check.
- **The scheduler treats a pending check whose workflow run has completed as
  failed.** It needs a workflow-run read for each pending check at every
  verify, leaves the check run itself in progress on GitHub (so a later
  re-run's check and the old one coexist, and every other reader still sees
  a pending check), and changes the pending rules of spec 006 AC-17, a
  sensitive spec, for a fault that only the harness's own check runs have: a
  job's own check run is ended by GitHub with its job.

The first is chosen. It is small and reversible (one job, one command and one
field on the check run), so no ADR is needed.

**How the job finds the check.** The state file that `complete-failed` reads
(`check-run.json`) is on the dead runner, so `close-check` finds the check
run through the API. It must not complete another workflow run's check: a
dispatch on the same commit, or a later run that the restarted runner has
already started, can have a `hil` check in progress on that commit. So
`createCheck` also sets the check run's `external_id` to the workflow run's
id (AC-1), a field GitHub stores as the integrator gives it, and
`close-check` completes only check runs whose `external_id` is its own run's
id (AC-2). It does not rely on `details_url` for this, since spec 424 AC-4
only reads that field where it is present.

**The result it posts.** The same harness failure that `complete-failed`
posts when no `hil-result.json` was written (spec 106 AC-11, spec 258 AC-3):
`outcome: fail`, one test `harness` failed with a message naming the `board`
job's result. The board fields are `harnessFailure`'s defaults, as they are
for that step today: the job has not read the board, and spec 106 AC-10's
schema has no status for "unknown". The conclusion is `failure`, never
`neutral` or `skipped`, which a reader would count as passing.

## 2. Out of scope

- The scheduler: the board gate, spec 006 AC-17's six-hour window, spec 192's
  cancel and re-run, spec 424 AC-4's one re-run per head and spec 405's
  judged result are unchanged. Spec 006's text is not changed.
- A runner that is offline before the `board` job starts: the job stays
  queued and no `hil` check run exists, which is spec 070 AC-2's "never
  reported" case and stays the six-hour remedy's.
- A `board` job that GitHub never ends (it waits for a runner that holds the
  job): `close-check` waits for it as `needs` does. GitHub ends a job whose
  runner stops reporting, and the job's `timeout-minutes: 20` bounds it.
- What killed the runner: the disk space is spec 362's.
- The `board` job's steps, permissions, time limit and runner, the `build`
  job, the triggers and the concurrency group.
- Check runs created before this spec's build, which carry no `external_id`:
  `close-check` leaves them alone.
- `docs/charter.md`; `docs/delivery-system-design.md` beyond its
  `## Children` section; the sensitive-path list and the security review.

## 3. Acceptance criteria

"Given" states use the fakes of `tools/hil/test/cli.test.ts` (its `setup`, a
recorded fetch answering the check-run API, with `GITHUB_REPOSITORY` `o/r`
and `GITHUB_RUN_ID` `77`) and the parsed workflow of
`tools/hil/test/workflows.test.ts`. *A HIL check name* is `hil` or a name
starting `hil-` (spec 191 AC-5).

- AC-1. **The check run carries its workflow run's id.** Given
  `GITHUB_RUN_ID` is set, when `cli.ts start` (or `run` or `complete-failed`
  without a state file) creates the check run, then the `POST
  /repos/{owner}/{repo}/check-runs` body has `external_id` equal to
  `GITHUB_RUN_ID` as a string (`"77"`), beside `name`, `head_sha`, `status:
  "in_progress"` and, as spec 424 AC-4 has it, `details_url`. Given
  `GITHUB_RUN_ID` is unset or empty, then the body has no `external_id`.
  `createCheck` takes the id as an optional argument; `cli.ts` passes it at
  both of its calls.
- AC-2. **`complete-abandoned` completes this run's HIL check runs left in
  progress, and no other.** Given `node tools/hil/src/cli.ts
  complete-abandoned --sha S --board-result R [--soak]`, then it reads every
  check run on `S` with `GET
  /repos/{owner}/{repo}/commits/S/check-runs?filter=all&per_page=100`, page
  by page until it has `total_count` of them, and selects those whose
  `status` is not `completed`, whose name is a HIL check name and whose
  `external_id` equals `GITHUB_RUN_ID`. For each, in the order read, it
  completes the check run through `completeCheck` (with its retries, spec 258
  AC-1) with the result `fitResult(harnessFailure(S, kind, runId, message))`,
  where `kind` is derived as for the other commands (`deriveKind`), `runId`
  is `GITHUB_RUN_ID`, and `message` is `the board job ended (R) without
  completing this check run: its runner stopped or lost the job`; and it
  prints `hil: completed abandoned check run <id> (<name>)`. Given a check
  run in progress whose `external_id` is another run's id or absent, or whose
  name is not a HIL check name, or a HIL check run of this run already
  completed, then it makes no request for it. Given none is selected, then it
  prints `hil: no check run of this workflow run was left in progress` and
  exits 0. Given every selected completion succeeded, then it exits 0. Given
  a completion fails after its retries, then it prints `hil: check run <id>
  was not completed: <error>`, goes on with the next, and exits 1; given the
  read fails, then it prints `hil: the check runs of S could not be read:
  <error>` and exits 1. Given `GITHUB_RUN_ID` is unset or empty, then it
  prints `GITHUB_RUN_ID is not set` and exits 2 with no request made. It
  reads no state file and writes no `hil-result.json`.
- AC-3. **The `close-check` job.** Given `.github/workflows/hil.yml`, then it
  has three jobs, in the order `build`, `board`, `close-check`, none named
  `hil` and none whose `name` (or, without one, id) is a HIL check name. The
  job `close-check` has `needs: board`, `runs-on: ubuntu-24.04`,
  `timeout-minutes: 10`, permissions `checks: write` and `contents: read` and
  no other, and `if: ${{ always() && needs.board.result != 'success' &&
  needs.board.result != 'skipped' && (github.event_name != 'pull_request' ||
  github.event.pull_request.head.repo.full_name == github.repository) }}`.
  Its env has `SHA` (`${{ github.event.pull_request.head.sha || github.sha
  }}`), `GITHUB_TOKEN` (`${{ github.token }}`), `BOARD_RESULT` (`${{
  needs.board.result }}`) and `SOAK` (`${{ inputs.soak }}`). Its steps, in
  order, are `actions/checkout@v4` with `ref` the same expression as `SHA`,
  `pnpm/action-setup@v4`, `actions/setup-node@v4` with `node-version: 26`,
  `pnpm install --frozen-lockfile --filter @panelator/hil`, and a step named
  `Complete a check run the board job left in progress` that runs
  `node tools/hil/src/cli.ts complete-abandoned --sha "$SHA" --board-result
  "$BOARD_RESULT"`, adding `--soak` when `SOAK` is `true`. It names no
  secret. The `build` and `board` jobs are unchanged. A test in
  `tools/hil/test/workflows.test.ts` asserts each fact of this criterion.
- AC-4. **What is left in progress.** Given the `board` job created a `hil`
  check run and then ended without success for any reason, its runner's
  death and a cancel of the workflow run among them, then `close-check`
  completes that check run unless one of the board job's own steps already
  did; the check is left `in_progress` only when the `board` job never ends,
  when `close-check` itself cannot run, or when GitHub fails every completing
  request of the `run` step, the last step and `close-check`. Given the
  scheduler cancels the workflow run (spec 192), then `close-check` runs after
  `board` as an `always()` job does, so the cancel completes later; the
  re-run, by spec 192 or, when the cancel outlasts spec 192 AC-3's 120 s, by
  spec 424 AC-4 on the failed check, creates a new check run either way.
  This criterion is held by AC-2's and AC-3's tests together and by the
  marks of section 4.
- AC-5. **The result is a valid HIL result.** Given AC-2 completes a check
  run, then the `PATCH /repos/{owner}/{repo}/check-runs/<id>` body has
  `status: "completed"`, `conclusion: "failure"`, `output.title` `hil:
  fail`, and `output.text` a JSON object that validates against
  `schemas/scheduler/hil-result.json` with `outcome: "fail"`, `sha` `S`,
  `run_id` 77 and one test `harness` with status `fail` and the message of
  AC-2. A test asserts it, in `tools/hil/test/cli.test.ts` or a new
  `tools/hil/test/complete-abandoned.test.ts`.

## 4. Amendments to earlier specs

- Spec 106 AC-8 is marked, after `AC-8.` and before its earlier marks: `Amended by
  [513-hil-check-completed-when-runner-dies](../513-hil-check-completed-when-runner-dies/spec.md)
  AC-3: the workflow has a third job, close-check, on ubuntu-24.04, which
  completes a hil check run the board job left in progress.`
- Spec 106 AC-11 is marked, after `AC-11.` and before its earlier marks: `Amended by
  [513-hil-check-completed-when-runner-dies](../513-hil-check-completed-when-runner-dies/spec.md)
  AC-4: a runner that dies after the check is created no longer leaves it in
  progress once GitHub has ended the board job.`
- Spec 258 AC-9 is marked: `Amended by
  [513-hil-check-completed-when-runner-dies](../513-hil-check-completed-when-runner-dies/spec.md)
  AC-4: the check is left in progress only when GitHub also fails every
  completing request of the close-check job.`

Spec 006 AC-17 and spec 192 are not amended: their remedy is unchanged and
is no longer reached by a runner that died after creating the check. Spec 424
AC-4 is not amended: the completed check is a HIL failure of the kind it
already re-runs.

## 5. Interfaces and files

- `.github/workflows/hil.yml`: the job `close-check` (AC-3); the jobs
  `build` and `board` unchanged.
- `tools/hil/src/check.ts`: `createCheck` takes an optional `externalId` and
  sends it as `external_id` (AC-1); a function that reads every check run on
  a commit with `filter=all`, page by page, and returns each one's `id`,
  `name`, `status` and `external_id` (AC-2).
- `tools/hil/src/cli.ts`: `GITHUB_RUN_ID` passed to both `createCheck` calls
  (AC-1); the command `complete-abandoned` and the option `--board-result`
  (AC-2), and the usage line naming them.
- `tools/hil/test/cli.test.ts`: AC-1's `external_id` set and omitted; AC-2's
  selection (this run's in-progress `hil` and `hil-aot` check runs completed;
  another run's, one without `external_id`, a completed one and a job's
  check run not named as a HIL check left alone), the pages read, the exit
  codes and printed lines; AC-5's body. The existing tests that match the
  `POST` body with `toMatchObject` or assert only on `details_url` hold as
  they are.
- `tools/hil/test/complete-abandoned.test.ts`: optional, for AC-2 and AC-5
  instead of `cli.test.ts`.
- `tools/hil/test/workflows.test.ts`: the test "has two jobs, neither named
  hil", which asserts the job ids are exactly `["build", "board"]`, becomes
  AC-3's three jobs; a new test asserts AC-3's facts of `close-check`. The
  test of the self-hosted runner's reused checkout holds unchanged, since
  `close-check` is not on that runner.
- `specs/106-firmware-project-and-hil/spec.md` and
  `specs/258-hil-check-completed-when-patch-fails/spec.md`: the marks of
  section 4 (this PR).
- The parent design's `## Children` lists this spec (this PR).

The test searches for the changed files found no other test to change:
the scheduler's tests under tools/scheduler/test/ name hil.yml only as configuration, and no other
test parses the workflow's jobs. The paths of this section under .github/
and tools/hil/ are sensitive, so the implementation gets the security
review. The change adds a job that runs, for same-repository pull requests
and for main only (the fork rule of the `board` job), with the job's own
token limited to `checks: write` and `contents: read`, on a GitHub-hosted
runner; it changes nothing in the sensitive-path list, the security review's
criteria or instructions, what routes a sensitive diff to the security
review, that both reviews must approve, or that a sensitive path must be
listed in the spec. It adds no persistent data store.

## 6. Verification

- `pnpm test` from the repository root passes (CI's required `test` check),
  including `tools/hil/test/cli.test.ts` and
  `tools/hil/test/workflows.test.ts` with the tests of AC-1 to AC-5 and the
  design-tree check for this spec's `Parent:` line and its `## Children`
  bullet.
- AC-1, AC-2, AC-5: the cli tests named in section 5, with a recorded fetch;
  no test reaches GitHub.
- AC-3: the workflow test parses `.github/workflows/hil.yml` and asserts the
  job order, the `close-check` job's condition, runner, limit, permissions,
  env and steps, and that `board` keeps its runner, `needs`, limit and
  permissions (the existing tests).
- AC-4: the review judges by reading that AC-3's condition holds for a
  `board` result of `failure` and of `cancelled`, and that AC-2 selects by
  `external_id`, so no other run's check is completed.
- After the implementation merges, the next `board` job that ends without
  success on a dead runner leaves a `close-check` job whose log prints `hil:
  completed abandoned check run <id> (hil)`, and the scheduler's verify of
  that commit reads the `hil` check as failed, not pending. Nobody can cause
  this on purpose; it is observed when it happens.

## 7. Open decisions

None.
