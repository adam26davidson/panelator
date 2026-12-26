# 258. A `hil` check run is completed even when the completing request fails

Status: written 2026-12-14 from the delivery-system design for issue #512 (a
finding from the review of PR #492). Amends
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md)
AC-10 (the completing request is retried, and the output is cut to GitHub's
limits) and AC-11 (the last step acts while the check is not recorded as
completed, not only when no `hil-result.json` was written). Spec 106 is
built (issue #428 is closed), so the marks are plain and apply when this
spec is built. *(agent's call)*
Class: tooling. Domain: automation (sensitive paths `tools/hil/` and
`.github/workflows/hil.yml`, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": firmware PRs wait on the board's
tests); [spec 106](../106-firmware-project-and-hil/spec.md) AC-10 and AC-11
(the check run and the always-completed check); [spec
070](../070-test-board/spec.md) AC-2 (a check never reported holds the PR
six hours, then goes to the maintainer) and section 8 (the HIL job
contract); [ADR 0013](../../docs/decisions/0013-test-board-gate-before-firmware.md)
(the harness is the firmware's own verification, meeting spec 070 section 8,
which it may tighten).

## 1. Goal

Spec 106 AC-11 promises that only an offline runner or a cancelled job leaves
a commit without a completed `hil` check. Today one more case does: the
harness's `run` command writes `hil-result.json` and then completes the check
run with one `PATCH`, with no retry. When that request fails (a GitHub 5xx, a
dropped connection, or a 422 because `output.text` is over the API's 65,535
characters) the command exits 1, and the workflow's last step,
`complete-failed`, does nothing because the result file exists
(`tools/hil/src/cli.ts`, `if (existsSync(values.result)) return 0;`). The
check stays `in_progress` for good; under spec 070 AC-2 the PR then waits six
hours and goes to the maintainer for a failure that was GitHub's, not the
firmware's.

This spec closes the gap in three ways:

1. **The completing request is retried** on a failure that can pass (a
   network error, a 5xx, a 429).
2. **The output always fits** GitHub's limits: the log in the result is cut
   further when the JSON would be over 65,535 characters, and the file and
   `output.text` stay the same JSON.
3. **The last step acts on the check's state, not on the file.** The harness
   records in its state file that the check was completed; `complete-failed`
   does nothing only then, and otherwise completes the check from the
   written result, or with a harness failure when there is none or GitHub
   refuses it.

## 2. Out of scope

- **Creating the check run** (`start`, and `run` without a state file):
  a failed `POST` leaves no check at all, which spec 070 AC-2 already treats
  as never reported. Its retry is not asked for by the issue.
- **The scheduler's gate** (spec 070 AC-1 to AC-3) and how it reads the
  check: unchanged. `output.text` stays one JSON object validating against
  `schemas/scheduler/hil-result.json`.
- **What a run tests and what each outcome means** (spec 106 AC-12 to
  AC-15): unchanged.
- **A cancelled job or an offline runner**: still the two cases that leave
  the check uncompleted, as AC-11 says.

## 3. Acceptance criteria

Definitions. *The state file* is the file of `--state` (default
`check-run.json`), today `{ id, name, sha }`. *The result file* is the file
of `--result` (default `hil-result.json`). *The completing request* is the
`PATCH /repos/{repo}/check-runs/{id}` of `completeCheck` in
`tools/hil/src/check.ts`. *A passing failure* is a `fetch` that throws, or a
response with status 429 or 500 to 599. *GitHub's limit* is 65,535
characters, measured as the JavaScript string length (UTF-16 code units,
never fewer than the characters GitHub counts). All criteria are tested in
vitest with spec 106's fakes (fake `fetch`, fake clock), no network.

- AC-1. **The completing request is retried.** Given the completing request
  ends in a passing failure, when `completeCheck` runs, then it sends the
  same request again after waiting 5, 15 and 45 seconds on the clock it is
  given, at most four requests in all, and returns as soon as one gets a
  2xx response. Given a response with any other non-2xx status, or a fourth
  passing failure, then it throws an error naming the status (or the
  `fetch` error) and the response's first 300 characters, as `call` does
  today, without a further request. A 4xx other than 429 is not retried: it
  would be refused the same way.
- AC-2. Amended by [262-hil-log-keeps-image-under-test-console](../262-hil-log-keeps-image-under-test-console/spec.md) AC-3, applying once 262 is built: `cutLog` keeps the head of the image under test's console as well as the tail. **The output fits GitHub's limits.** Given a result whose
  `JSON.stringify` is longer than GitHub's limit, when the harness writes
  the result file, then it first cuts the result's `log` with `cutLog`
  (`tools/hil/src/result.ts`, the tail at a line boundary) to a limit
  lowered from 32,768 bytes in steps of 1,024 bytes, until the JSON is at
  most GitHub's limit. Given the JSON is still over it with an empty log,
  then the result becomes the harness failure of spec 106 AC-11 (`outcome:
  fail`, one test `harness` failed, the board fields of the result kept,
  `log: ""`), its message `the result is <n> characters, over the check
  run's 65,535`. In every case the result file and the completing request's
  `output.text` are the same JSON, which validates against the schema. Given
  `output.summary` (one line per test) is longer than GitHub's limit, then
  it is cut to its longest prefix of whole lines at most 65,535 characters
  long, minus the length of a last line `… <k> more tests` that names how
  many lines were cut, and that line is added.
- AC-3. **The state file records the completion.** Given the completing
  request succeeds, in `run` or in `complete-failed`, then the harness
  rewrites the state file as `{ id, name, sha, completed: true }` before it
  prints its outcome line. Given it fails (AC-1), then `run` leaves the state
  file without `completed`, prints `hil: the check run was not completed:
  <error>`, and exits 1; the result file stays as written.
- AC-4. **`complete-failed` does nothing once the check is completed.**
  Given the state file exists with `completed: true`, when `complete-failed`
  runs, then it sends no request, changes no file, and exits 0, whatever
  the result file holds.
- AC-5. **`complete-failed` completes the check from a written result.**
  Given the state file does not record the check as completed and the result
  file holds one JSON object that validates against the schema, when
  `complete-failed` runs, then it completes the check run (the state file's
  `id`, or a check run it creates as `run` does when there is no state
  file) with that result exactly as AC-10 of spec 106 says for `run`: the
  conclusion from its `outcome`, `output.text` the file's JSON (cut first as
  AC-2 says when it is over GitHub's limit, the file rewritten to match),
  `output.title` `hil: <outcome>`. It prints `hil: <outcome> (completed by
  the last step)` and exits 0.
- AC-6. **`complete-failed` completes with a harness failure otherwise.**
  Given the state file does not record the check as completed and the
  result file is missing, is not JSON, or does not validate, when
  `complete-failed` runs, then it writes and posts the harness failure of
  spec 106 AC-11, its message `the harness wrote no hil-result.json` for a
  missing file and `hil-result.json is not a valid result: <error>`
  otherwise, and exits 1, as it does today for a missing file.
- AC-7. **A result GitHub refuses still completes the check.** Given
  `complete-failed` posts a written result (AC-5) and the completing request
  is refused with a 4xx other than 429, then it writes and posts instead the
  harness failure with the message `GitHub refused the result: <status>
  <the response's first 300 characters>`, and exits 1. Given that request,
  or any completing request of `complete-failed` after AC-1's retries, also
  fails, then it prints `hil: the check run was not completed: <error>`,
  leaves the state file without `completed`, and exits 1.
- AC-8. **The workflow's last harness step.** Given `.github/workflows/hil.yml`,
  then the `board` job's step that runs `cli.ts complete-failed` keeps
  `if: always()`, comes after the step that runs `cli.ts run`, and is named
  `Complete the check unless the harness did`; the order test of
  `tools/hil/test/workflows.test.ts` also checks that name. No other step,
  permission or trigger of the file changes.
- AC-9. Amended by [513-hil-check-completed-when-runner-dies](../513-hil-check-completed-when-runner-dies/spec.md) AC-4: the check is left in progress only when GitHub also fails every completing request of the close-check job. **What is left uncompleted.** Given the runner was online and the
  job was not cancelled, then the `hil` check of the commit is left
  `in_progress` only when GitHub fails every request of both the `run`
  step and the last step (eight completing requests over at least two
  minutes, or a refusal of the harness failure itself). Spec 106 AC-11's
  last sentence is read with this case added; it remains spec 070 AC-2's
  "never reported" case.

## 4. Interfaces and files

- `tools/hil/src/check.ts`: `CheckApi` gains `sleep: (ms: number) =>
  Promise<void>`; `completeCheck` retries as AC-1 says and cuts
  `output.summary` as AC-2 says; its thrown error carries the response
  status so `complete-failed` can tell a 4xx refusal (AC-7).
- `tools/hil/src/result.ts`: a new `fitResult(result: HilResult): HilResult`
  (AC-2) and the constant `OUTPUT_LIMIT = 65535`.
- `tools/hil/src/cli.ts`: `api(deps)` passes `deps.clock.sleep`; every result
  written by `run` and `complete-failed` goes through `fitResult`, and the
  object posted is the object written; `run` and `complete-failed` write
  `completed: true` into the state file after a completed request (AC-3);
  `complete-failed` follows AC-4 to AC-7.
- `.github/workflows/hil.yml`: the last harness step's name only (AC-8).
- `tools/hil/test/cli.test.ts`, `tools/hil/test/pure.test.ts`,
  `tools/hil/test/workflows.test.ts` and, where a fake needs it,
  `tools/hil/test/fakes.ts`: the tests of section 6. Any new test file goes
  under `tools/hil/test/`.
- `dev-logs/`: the implementation's log.

Every file above under `tools/hil/` and `.github/` is a sensitive path; the
security review checks that the `board` job's permissions and the check's
completion are not weakened.

## 5. Design notes (agent's calls)

- **Why both a retry and a state-based fallback.** A retry alone leaves the
  422 of an oversized output, and any outage longer than the retries, with
  the check open. The fallback alone would run within seconds of the failed
  request, often into the same outage. Together they cover a passing
  failure twice, and a refusal by GitHub through AC-2 and AC-7.
- **Why the state file, not a read of the check run.** `complete-failed` could
  `GET` the check run and act when it is not `completed`, but that is one more
  request that can fail in the same outage, and a failed read would leave the
  step unable to decide. The state file is local and written by the same
  process that made the request. The check run is the job's own, so no other
  writer can complete it in between.
- **Why cut the log, not drop `output.text`.** The scheduler's gate reads the
  result from `output.text` (spec 070 section 8, `parseHil` in
  `tools/scheduler/src/firmware/hil.ts`); a check without it is read as
  invalid. The log is the only part of the result that grows with the board's
  output, and the gate's failure lines use only its last 200 lines, so a
  shorter tail loses nothing the gate reads. The 32 KB cut of spec 106 AC-10
  is in bytes of the raw log; JSON escaping (a serial line's control and
  colour codes become `\u001b` and the like) can make it more than twice as
  long, which is how the 422 arises.
- **The waits** (5, 15, 45 s, about one minute in all) fit well inside the
  job's 20-minute timeout and are long enough for a brief GitHub error to
  pass. `complete-failed` repeats them, so a commit's check is given eight
  requests over at least two minutes.
- **The exit codes.** `complete-failed` exits 0 when it completed the check
  from the harness's own result (AC-5): the `run` step has already failed
  the job, and the conclusion the check carries is the result's. It exits 1
  whenever it had to make up a failure or could not complete the check.

## 6. Verification

- `pnpm test` passes, including new tests with the fake `fetch` and the fake
  clock for:
  - AC-1: a 502 then a 200 completes after one wait of 5 s; four 503s throw
    after waits of 5, 15 and 45 s and four requests; a thrown `fetch` is
    retried; a 422 throws after one request.
  - AC-2: a result whose log, escaped, is over the limit is cut so the JSON
    is at most 65,535 characters, still validates, and the file equals
    `output.text`; a result over the limit with an empty log becomes the
    harness failure; a summary over the limit is cut at a line with the
    `more tests` line.
  - AC-3 and AC-4: after a completed `run`, the state file has
    `completed: true` and `complete-failed` sends nothing and exits 0; after a
    `run` whose request failed four times, `run` exits 1 with the message and
    the state file has no `completed`.
  - AC-5: `complete-failed` after that failed `run` sends one `PATCH` whose
    `output.text` equals the result file and whose conclusion follows the
    outcome, marks the state completed, and exits 0.
  - AC-6: a missing file, a file that is not JSON, and the `{}` of today's
    test each give the harness failure and exit 1 (the existing test "does
    nothing when a result was written" changes to this case, since its state
    file records no completion).
  - AC-7: a 422 on the file's result is followed by a `PATCH` of the harness
    failure naming the 422; a refusal of that too exits 1 with the state file
    unmarked.
  - AC-8: the workflow test checks the step's name, `if: always()` and order.
- The implementation's dev-log in `dev-logs/` records the output of
  `pnpm test`.

## 7. Open decisions

None.
