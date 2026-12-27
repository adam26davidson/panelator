# 526. A `main-checks.json` that is not a JSON object is read as no previous state, logged, and rewritten

Status: written 2026-12-27 from the delivery-system design for issue #1597;
specs derived from that design need no maintainer approval (design section
11). It marks no earlier spec: it adds what the watcher does with a file
whose contents are not a JSON object, which no criterion of spec 008, 036,
220 or 366 describes.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 (a bug spec hangs directly off a top design) and section 4
(agents resolve their own blockers; a flaw the filer records is fixed
through an ordinary spec); [008-agent-registry](../008-agent-registry/spec.md)
AC-4 (`ci_failure_main`, whose last seen state is kept in the state
directory so a restart does not repeat it);
[036-main-checks-watcher-needs-subscriber](../036-main-checks-watcher-needs-subscriber/spec.md)
(the watcher runs only when an agent subscribes);
[366-rerun-workflow-run-id-and-failed-requests](../366-rerun-workflow-run-id-and-failed-requests/spec.md)
AC-4 (the infra health input already reads such a file as `null`);
[178-unreadable-agent-state-skips-the-agent](../178-unreadable-agent-state-skips-the-agent/spec.md)
(the `state-file-unreadable` record of an unreadable state file).

## 1. Goal

`watchMainChecks` (`tools/scheduler/src/standing/events.ts`) reads
`main-checks.json`, the last state it saw of the checks on `main`'s head, and
rewrites it at the end of every call. Today it treats only a missing file as
an empty previous state: `JSON.parse` of a file that is empty, all NUL, cut
off or otherwise not JSON throws a `SyntaxError`, which has no `code`, so it is
rethrown before the rewrite. `JSON.parse` of the text `null` succeeds and the
next line's `previous.$sha` throws a `TypeError`, also before the rewrite. The
caller in `tools/scheduler/src/service/loop.ts` records `main checks: ...` in
the tick's errors and goes on, so every later tick fails the same way: no
check is recorded, no `ci_failure_main` is emitted, and nothing but removing
the file by hand repairs it. The file is written to `.tmp` and renamed with
no fsync, so a crash or power loss can leave it empty.

The fix: a `main-checks.json` whose contents are not a JSON object is read
as an empty previous state, the watcher writes one `state-file-unreadable`
record naming the file to the service log, and the call goes on and rewrites
the file, so the next tick finds a good file. A check that was already failing
on the head may then be reported once more as `ci_failure_main`; this is the
same thing that happens when the file is missing, and is the price of
recovering without a person.

## 2. Out of scope

- A read that fails at the file-system level (any error of reading other
  than `ENOENT`, such as `EACCES`, `EIO` or `EISDIR`): unchanged, the call
  rejects and the tick records `main checks: ...`. Treating such a file as
  empty would re-emit every failing check on every tick while the error
  lasts, and the rewrite might not replace it.
- An fsync of the write, or any other change to how the file is written: the
  rewrite on the next tick is the repair, so the write stays as it is.
- A notification to the maintainer: the file repairs itself, so the
  service-log record is the whole report.
- Values inside a JSON object that are not the strings the watcher writes
  (`{"$sha": 5}`, a check whose value is a number): unchanged. They compare
  unequal to what the watcher reads and at most repeat one event, and the
  rewrite replaces them.
- The infra health input's reading of the same file (spec 366 AC-4), the
  driver's own read of main's checks (spec 060), the file's path and the
  shape of what is written: unchanged.
- The recovery catalog: `main-checks.json` is an existing store, and this
  spec adds, moves and reclassifies no store.

## 3. Acceptance criteria

- AC-1. **Contents that are not a JSON object are no previous state.**
  Given `main-checks.json` exists and its contents are empty, whitespace only,
  start with NUL bytes, are not JSON, or are JSON but not an object (`null`,
  an array, a number or a string), when `watchMainChecks` runs for a head
  `sha`, then it reads the previous state as empty, calls `gh.checks` and
  `recordChecks` as for a missing file, emits `ci_failure_main` for each
  watched check that failed on `sha`, and resolves; and the file afterwards
  holds the state it read for `sha` (`{"$sha": sha, <check>: "failed" | "passing" | "pending", ...}`),
  as after a call with no file.
- AC-2. **The next call reads the rewritten file.** Given the call of AC-1
  has rewritten the file, when `watchMainChecks` runs again for the same
  `sha` with the same checks, then it emits no further `ci_failure_main` and
  writes no `state-file-unreadable` record.
- AC-3. **The reading is logged once per call.** Given the case of AC-1,
  when `watchMainChecks` is called with a logger (a new optional last
  parameter `log?: (rec: Record<string, unknown>) => void`), then it calls
  the logger exactly once for that read, with
  `{ kind: "state-file-unreadable", file: <the path of main-checks.json>, error: <a non-empty string saying why> }`.
  A call without a logger behaves as AC-1 and logs nothing. A call that reads
  a missing file or a JSON object logs nothing.
- AC-4. **The tick passes its service log.** Given a tick on which an agent
  subscribes to `ci_failure_main` (spec 036) and `main-checks.json` holds
  contents of AC-1, when the tick runs, then its errors hold no entry
  starting `main checks:`, the service log holds one `state-file-unreadable`
  record whose `file` is the path of `main-checks.json`, the file afterwards
  parses as the object the watcher wrote for `origin/main`'s head, and a
  second tick on the same head writes no further such record.
- AC-5. **A file-system read error still rejects.** Given reading
  `main-checks.json` fails with an error whose `code` is not `ENOENT` (for
  example the path is a directory, `EISDIR`), when `watchMainChecks` runs,
  then it rejects as today, emits no event, calls the logger with nothing,
  and the tick records the error as `main checks: ...`.

## 4. Interfaces and files

- `tools/scheduler/src/standing/events.ts`: `watchMainChecks` gains the
  optional last parameter `log`; a missing file and contents that are not a
  JSON object (AC-1) are both an empty previous state, the second logged
  once (AC-3); any other read error is rethrown (AC-5). The implementation
  may use `readJsonFile` from tools/scheduler/src/state/json-file.ts (read
  only, unchanged) provided a `StateFileError` caused by a file-system error
  other than `ENOENT` still rejects.
- `tools/scheduler/src/service/loop.ts`: the call of `watchMainChecks` in the
  tick passes `(rec) => d.serviceLog.write(rec)` as its logger (AC-4). The
  `state-file-unreadable` kind is one the infra health input already counts
  (`LOG_KINDS` in tools/scheduler/src/standing/infra-health-input.ts, read
  only, unchanged).
- `tools/scheduler/test/standing.test.ts`: gains the tests of AC-1, AC-2,
  AC-3 and AC-5 beside the existing `watchMainChecks` tests.
- `tools/scheduler/test/loop-6.test.ts`: gains the test of AC-4 in the
  `Scheduler.tick: main check watcher (spec 036)` block.

Every file above is under tools/scheduler/, a sensitive path, so the
implementation gets the security review. No existing assertion changes: the
searches for `watchMainChecks` and `mainChecks` across `tools/` find the two
`watchMainChecks` tests in the standing test file, the spec 036 and spec 220
tick tests in the loop test file and the spec 366 AC-4 tests in
tools/scheduler/test/infra-health-input.test.ts, and each of them writes a
valid file or none, which this spec leaves as it is. This spec adds no
persistent data store and changes no classification, so the recovery files
are not changed.

## 5. Verification

- Tests that `pnpm test` runs, carried by CI's required `test` check:
  - In `tools/scheduler/test/standing.test.ts`, one test over the contents
    `""`, `"  \n"`, twenty NUL bytes, `'{"$sha":'`, `"null"`, `"[]"` and
    `"7"`: with a subscriber to `ci_failure_main` and a `gh.checks` stub
    reporting check `test` failed, `watchMainChecks` resolves, the
    subscriber has one pending `ci_failure_main` event, the file parses as
    `{ $sha: "sha", test: "failed" }`, and the logger was called once with a
    record whose `kind` is `state-file-unreadable`, whose `file` is
    `paths.mainChecks` and whose `error` is a non-empty string (AC-1, AC-3);
    a second call on the same `sha` leaves one pending event and no second
    logger call (AC-2). The same test also runs one case without a logger
    and finds the same file and event (AC-3).
  - In the same file, a call over a valid file and one over no file call the
    logger with nothing (AC-3), and a call where `paths.mainChecks` is a
    directory rejects, adds no pending event and calls the logger with
    nothing (AC-5).
  - In `tools/scheduler/test/loop-6.test.ts`, a tick with the subscribed
    registry and an empty `main-checks.json` has no error starting
    `main checks:`, the service log (`serviceRecords` of the loop harness)
    holds one `state-file-unreadable` record for `h.paths.mainChecks`, the
    file parses as an object whose `$sha` is `origin/main`'s head, and a
    second tick adds no such record (AC-4).
- The implement stage runs the new tests against `main`'s
  `tools/scheduler/src/standing/events.ts` before the change and reports in
  the pull request's description that the AC-1 cases and the AC-4 test fail
  there; that report is a claim, and the tests above hold what it says.
- The review checks, on the list of changed files it is handed, that the
  implementation pull request changes only the four files of section 4.

## 6. Open decisions

None.
