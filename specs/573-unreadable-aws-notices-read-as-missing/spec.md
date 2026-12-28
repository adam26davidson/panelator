# 573. An unreadable `aws/notices.json` reads as missing and is replaced by the next write

Status: written 2026-12-28 from the delivery-system design for issue #1782;
specs derived from that design need no maintainer approval (design section
11). Amends
[132-unreadable-state-file-is-named-and-reported](../132-unreadable-state-file-is-named-and-reported/spec.md)
AC-2 (its callers of `readNotices` were unchanged) and
[435-unreadable-state-file-notifies-the-maintainer](../435-unreadable-state-file-notifies-the-maintainer/spec.md)
AC-6 (no code writes a state file it found unreadable). Each carries a mark;
both specs are built (issues #274 and #1227 closed), so the marks apply now
and this spec's implementation carries the amendments out.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (infra health and the scheduler's alarms) and section 10 ("Small
work skips layers");
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-4, AC-7,
AC-8 and AC-9 (the cost pull, the funds request, the cap thresholds and the
forecast alarm, whose sent notices `aws/notices.json` remembers);
[132-unreadable-state-file-is-named-and-reported](../132-unreadable-state-file-is-named-and-reported/spec.md)
(`readJsonFile`, `StateFileError`, the `state-file-unreadable` record);
[328-unreadable-disk-sweep-report-is-rebuilt](../328-unreadable-disk-sweep-report-is-rebuilt/spec.md)
(an unreadable derived record read as missing at its call site and replaced
by its normal writer);
[435-unreadable-state-file-notifies-the-maintainer](../435-unreadable-state-file-notifies-the-maintainer/spec.md)
(the files whose repair is by hand, and its out-of-scope line on
`aws/notices.json`);
[543-aws-negative-month-and-failed-record-write](../543-aws-negative-month-and-failed-record-write/spec.md)
AC-2 (a failure inside a due pull, a failed read of the ledger among them,
is a counted failed pull, which AC-5 keeps).

## 1. Goal

An unreadable `aws/notices.json` no longer stops the scheduler's AWS step or
a reservation request. Every caller reads it as a missing file (nothing sent
this month, no forecast alarm standing, no pull failures, no funds requests),
logs one `state-file-unreadable` record per episode, and the next ordinary
write of the notices replaces it. The maintainer needs no repair by hand,
and `panelator-scheduler aws` says the file is unreadable while it is.

### What is wrong today (spec agent's reading of the issue and the code, 2026-12-28)

- `readNotices` (`tools/scheduler/src/aws/book.ts`) reads the file through
  `readJsonFile`, so an empty, cut or NUL-filled file throws a
  `StateFileError` (spec 132 AC-2). Nothing catches it.
- `awsTick` (`tools/scheduler/src/aws/cost.ts`) reads the notices on every
  tick before it decides whether a pull is due, and `pull` reads them before
  it fetches. So while the file is unreadable no cost is pulled, no cap
  threshold is judged and no forecast alarm is raised: the alarms that guard
  the AWS cap are silent. The tick records only an `aws: <path>: <reason>`
  entry in its errors (`tools/scheduler/src/service/loop.ts`, the AWS step).
- `reserveSpend`, `replaceSpend` and `releaseSpend`
  (`tools/scheduler/src/aws/ledger.ts`) write the ledger first and then call
  `afterChange`, which reads the notices for the forecast judgement. A
  reservation is therefore written to the ledger while the call rejects, so
  the launcher that asked sees a failure for a reservation that stands. A
  refused reservation's `fundsRequest` reads the notices and rejects before
  it sends the funds request.
- `awsStatus` (`tools/scheduler/src/aws/check.ts`) reads them too, so
  `panelator-scheduler aws` fails.
- The infra health input does not read the file, so it is never in
  `unreadable_files`, and spec 435 section 2 leaves it out of its
  notification by name. No path tells the maintainer, and no repair is
  named anywhere.

### The decision

*(agent's call)* The issue asks whether an unreadable notices file reads as
missing, as spec 328 did for the disk report, or stays an error that the
maintainer is told of with a named repair, as spec 435 does for the ledger
and the cost record. It reads as missing. The reasons:

1. The only repair by hand there is would be to remove the file. Its
   content cannot be recovered from anywhere the maintainer could reach in
   less time than the next write takes, and removal loses exactly what
   reading it as missing loses. So a by-hand repair buys nothing and adds a
   wait of at least one notification round trip.
2. That wait is costly. While the file stays an error the cost pull, the
   80 % and 100 % cap notices and the forecast alarm do not run, and a
   reservation is written while its call fails. The notices file exists to
   keep those alarms from repeating; letting it silence them inverts its
   purpose. A repeated notice is the lesser fault.
3. The file is bookkeeping of what was sent, not a claim, a spending
   reservation or a maintainer's setting. The ledger (the open reservations
   the cap counts) and the cost record (what the cap check reads) stay
   strict, as spec 435 has them; this spec changes neither.
4. It is a small change inside the scheduler's AWS code, cheap to reverse,
   with one clearly right answer once the cost of each option is read. It
   is neither a product decision nor a large technical decision, so it
   needs no question and no ADR.

**What is lost, and what may come again.** Reading the file as missing
forgets, until the next write records them anew:

- the month's `cap80` and `hit`: the next pull at or over 80 % (or 100 %) of
  the cap sends `aws-cap-80` (or `aws-cap-hit`) once more, and a repeated
  cap hit appends a second finding for the month;
- `forecast_over` and `forecast_notified_at` (which carry over months): if
  the forecast is over the cap, the next judgement treats it as a new
  condition, re-arms and sends `aws-forecast` and an `infra_alarm` once
  more (spec 022 AC-9 as spec 068 amends it); if the forecast had been over and is now under,
  the "back under the cap" notice is not sent. Launches are not held back
  by the loss, since the refusal reads the forecast from `aws/cost.json`;
- `pull_failures`: the day's failure count and the hour's wait after a
  failed pull start again, so a failing pull may be tried up to the day's
  limit once more;
- `funds` (which carry over months): a refused reservation's funds request
  may be sent again within the repeat window.

In the service the notifier's persisted rate limiter
(`tools/scheduler/src/notify/rate-limit.ts`; `aws` is a lasting gate, and a
funds request has its own `aws-funds:<what>` gate) holds back most of these
repeats within its window, but the spec does not rely on it: each repeat
happens at most once per lost item, because the first judgement or request
that sends it writes the notices file anew and so ends the episode.

## 2. Out of scope

- `aws/ledger.json` and `aws/cost.json`: they stay strict and are notified
  as spec 435 has them. `readNotices`, `readCost` and `readLedger`
  themselves stay strict (spec 132 AC-2): the tolerance is in one new
  reader used by the callers, as spec 328 kept it at the sweep's call site.
- Rebuilding the lost notices from the event store (`aws.cost` events,
  `maintainer.contact` events) or from the rate limiter's file.
- The infra health input, its schema and `unreadable_files`; the infra
  health prompt (`agents/standing/infra-health.md`); spec 435's
  notification and its texts; the tick's AWS step in
  `tools/scheduler/src/service/loop.ts`: all unchanged. The file needs no
  repair by hand, so it takes no notification (spec 435 notifies only files
  whose repair is by hand), and the existing prompt sentence already reads a
  `state-file-unreadable` record for a file absent from `unreadable_files`
  as no finding.
- The other whole-file JSON state files spec 435 names as unchanged
  (claims, parameters, the quota book): the issue leaves them out.
- The notices file's format, writer (`writeNotices`, temporary file and
  rename) and month-reset rule; the rate limiter; `--json` output of
  `panelator-scheduler aws`.
- `tools/recovery/catalog.yaml` and `tools/recovery/stores.yaml`: the change
  adds, moves and reclassifies no persistent data store.
- `docs/charter.md`; `docs/delivery-system-design.md` beyond its
  `## Children` section.

## 3. Acceptance criteria

"Given" states use the temporary AWS world of
`tools/scheduler/test/helpers/aws.ts` (its context, its recording notifier,
its `logs` and its Cost Explorer pages), as the tests of
`tools/scheduler/test/aws.test.ts` do. *An unreadable file* is spec 132's: a
file that exists and that `readJsonFile` rejects with a `StateFileError`.
*The fresh notices of a month* are what `readNotices(paths, month)` returns
for a missing file: `{ month, cap80: false, hit: false, forecast_over: false,
forecast_notified_at: null, pull_failures: null, funds: {} }`.

- AC-1. **One tolerant reader, one record per episode.** `book.ts` exports
  `readNoticesTolerant(ctx, month)`, where `ctx` holds an AWS context's
  `paths`, `log` and `state`, returning `Promise<AwsNotices>`. `AwsState`
  (`tools/scheduler/src/aws/context.ts`) gains the optional field
  `noticesUnreadable?: string | null`, the message of the episode under way;
  `newAwsState` leaves it `null`.
  - Given no file, or a readable one, then it returns what
    `readNotices(ctx.paths, month)` returns and sets
    `ctx.state.noticesUnreadable` to `null`.
  - Given an unreadable file, then it returns the fresh notices of `month`,
    sets `ctx.state.noticesUnreadable` to the error's message and, when that
    message differs from the one it held before (the start of an episode),
    calls `ctx.log({ kind: "state-file-unreadable", file, error })` with the
    error's `file` and `message` and no other key. Three reads of the same
    unreadable file log one record; a readable (or missing) read in between
    ends the episode, so the next unreadable read logs again.
  - Given an error that is not a `StateFileError`, then it rejects with it.
  - The read leaves the file unchanged (its bytes and modification time).
    `readNotices` is unchanged and still rejects on an unreadable file.
- AC-2. **Every caller reads through it, and the next write replaces the
  file.** `pull` and `awsTick` in `tools/scheduler/src/aws/cost.ts`,
  `afterChange` and `fundsRequest` in `tools/scheduler/src/aws/ledger.ts`
  and `awsStatus` in `tools/scheduler/src/aws/check.ts` read the notices
  through `readNoticesTolerant(ctx, month)` with their own AWS context. The
  replacement is the existing `writeNotices` (temporary file and rename);
  no code removes or empties the unreadable file first.
  - Given `aws/notices.json` of 64 NUL bytes, a cap over 0 and a pull due
    whose Cost Explorer answer is good, when `awsTick` runs, then it
    resolves with the pulled figures, `aws/cost.json` holds the pull, one
    `aws.cost` event is recorded, and `aws/notices.json` then parses as
    notices of the current month with `pull_failures` null.
  - Given an empty `aws/notices.json`, a pull not due, a current cost record
    whose forecast is under the cap and no ledger change, when `awsTick`
    runs three times, then each resolves with the cost record's figures,
    `logs` holds exactly one `state-file-unreadable` record (for
    `aws/notices.json`), and the file is unchanged.
  - Given an unreadable `aws/notices.json` and a current cost record, when
    `reserveSpend` asks for a reservation within the cap, then it resolves
    `{ ok: true, id }`, the ledger holds the reservation and
    `aws/notices.json` then parses. When `reserveSpend` asks for one whose
    forecast is over the cap (AWS on), then it resolves with the refusal,
    the notifier received one `aws-funds` notification, and
    `aws/notices.json` then parses with that request's `what` in `funds`.
- AC-3. **What was lost comes again at most once.** Given a cost record of
  the month, a recording notifier with no rate limiter (the helper's) and an unreadable
  `aws/notices.json` (as if it had held `cap80: true` for the month), when a
  pull whose actual is 85 % of the cap runs, then the notifier received one
  `aws-cap-80` notification and `aws/notices.json` then holds `cap80: true`;
  when a second pull at 86 % runs, then no second `aws-cap-80` is sent.
  Given an unreadable `aws/notices.json` and a reservation refused over the
  cap, when the same refused request is asked again within `notifyHours`,
  then one `aws-funds` notification was sent in all.
- AC-4. **`panelator-scheduler aws` names the unreadable file.** Given an
  unreadable `aws/notices.json`, when `awsStatus(ctx, false)` runs, then
  its exit code is 0 and one of its lines reads
  `notices: unreadable: <message>; read as missing until the next write replaces it`,
  with `<message>` the `StateFileError`'s message (which begins with the
  path). `awsStatus(ctx, true)` returns exit code 0 and the same keys as
  today, `pull_failures_today` null. Given a readable or missing file, then
  no line begins `notices: `.
- AC-5. **Nothing else changes.** `readNotices`, `readCost` and
  `readLedger` reject on an unreadable file as spec 132 AC-2 has them (its
  test in `tools/scheduler/test/aws.test.ts` passes unchanged). An
  unreadable `aws/ledger.json` or `aws/cost.json` keeps, on each path, the
  outcome it has on `main`, and is notified as spec 435 AC-2 has it.
  *(agent's call: the plan stage found that the earlier wording, "still
  makes `awsTick` and `reserveSpend` reject", was false for a due pull,
  whose failed read of the ledger spec 543 AC-2 counts as a failed pull
  rather than rejecting; this spec changes no ledger or cost handling, so
  the criterion names the outcomes on `main` path by path.)* With a readable
  notices file:
  - an unreadable `aws/cost.json` makes `reserveSpend` reject, and makes
    `awsTick` reject on every tick that reads the cost record (every tick
    whose context has a configuration and a CLI);
  - an unreadable `aws/ledger.json` makes `reserveSpend` reject, and makes
    `awsTick` with AWS on and a cap over 0 reject when no pull is due and
    the cost record is of the current month, since the recompute of spec 022 AC-11 (`refresh`) reads
    the ledger;
  - an unreadable `aws/ledger.json` when AWS is on, the cap is over 0 and a
    pull is due is the pull's failure
    of spec 543 AC-2: `pull` returns `{ ok: false, reason }`, keeps
    `aws/cost.json` as it was, counts the failure in the notices'
    `pull_failures`, logs one `aws-pull-failed` record and records no
    `aws.cost` event, and `awsTick` resolves with the figures of the cost
    record it read (the case "counts a failed read of the ledger inside the
    pull (AC-2)" in `tools/scheduler/test/aws.test.ts` passes unchanged);
  - a tick with a cap of 0, a tick whose identity check failed (AWS off,
    which returns `{ off }` before `pull`), or a tick with no pull due and
    no cost record of the current month, reads no ledger and resolves as it
    does on `main`.

  Given an unreadable `aws/notices.json`, an unreadable `aws/ledger.json`, a
  cost record of the month and a pull due, when `awsTick` runs, then it
  resolves with that cost record's figures, `aws/cost.json` is unchanged,
  one `aws-pull-failed` record is logged with `failures_today` 1, no
  `aws.cost` event is recorded, `logs` holds exactly one
  `state-file-unreadable` record whose `file` is `aws/notices.json`'s path,
  and `aws/notices.json` then parses as notices of the current month whose
  `pull_failures` has `count` 1: the failed-pull accounting writes the
  notices anew, as any other write does.
  `buildInfraHealthInput` returns the same input for the same state, so
  `unreadable_files` never lists `aws/notices.json`.
  `tools/scheduler/src/service/loop.ts`, `tools/scheduler/src/standing/`,
  `agents/` and `schemas/` are unchanged.

## 4. Interfaces and files

- `tools/scheduler/src/aws/book.ts`: `readNoticesTolerant` (AC-1);
  `readNotices` unchanged.
- `tools/scheduler/src/aws/context.ts`: the optional `noticesUnreadable`
  field of `AwsState`, `null` in `newAwsState` (AC-1).
- `tools/scheduler/src/aws/cost.ts`: `pull` and `awsTick` read through the
  tolerant reader (AC-2).
- `tools/scheduler/src/aws/ledger.ts`: `afterChange` and `fundsRequest` read
  through the tolerant reader (AC-2).
- `tools/scheduler/src/aws/check.ts`: `awsStatus` reads through the tolerant
  reader and adds the line of AC-4.
- Tests:
  - `tools/scheduler/test/aws-notices-unreadable.test.ts` (new): AC-1 to
    AC-4 and the case of AC-5 with both files unreadable, over the AWS world of the helper, with the unreadable file written
    as 64 NUL bytes, as an empty file and as a cut document.
  - The searches for the tests that pin the change found no test to change.
    They searched the test files of the whole repository for the numbers of
    specs 132 and 435 with AC-2 and AC-6, for `readNotices`, `awsNotices`,
    `notices.json`, `awsStatus`, `pull_failures_today` and
    `state-file-unreadable`, and for the names of the five changed source
    files. The hits need no change: the readers' test of spec 132 AC-2 in
    the AWS tests still holds, since `readNotices` stays strict; the
    `awsStatus` cases assert with `toContain` and `toMatchObject`, which an
    added line does not break; and the tests of spec 435 read the ledger and
    the cost record, which are unchanged.
- Marks, written by this spec's PR:
  `specs/132-unreadable-state-file-is-named-and-reported/spec.md` AC-2;
  `specs/435-unreadable-state-file-notifies-the-maintainer/spec.md` AC-6.
- The parent design's Children section lists this spec (this spec's PR).

The scheduler's sources and tests are sensitive paths; the security review
applies to the implementation PR (spec 006 AC-9). The change makes one state
file's unreadable content read as missing for its own callers and lets the
existing writer replace it. It changes nothing in the sensitive-path list,
the security review's criteria or instructions, what routes a sensitive diff
to the security review, that both reviews must approve, or that a sensitive
path must be listed in the spec. It sends no new kind of notification, gives
no agent a new action, and its log record carries a path under the
scheduler's state root and an error message only, which the service log
already carries for other files.

## 5. Verification

- `pnpm test` from the repository root passes, including the design-tree
  check for this spec's `Parent:` line and its Children entry and the new
  test file. CI's required `test` check carries it.
- AC-1 to AC-4: the cases of `aws-notices-unreadable.test.ts`. The case of
  AC-2 for `awsTick` with a pull due cannot pass on `main`, where `awsTick`
  rejects with the `StateFileError`; the implement stage reports in the pull
  request's description that it fails there, and the review judges by
  reading `readNotices` and `awsTick` on `main` that it would, so no
  criterion rests on the report.
- AC-2: the review checks by reading that, under tools/scheduler/src/, the
  only calls of `readNotices(` are in `tools/scheduler/src/aws/book.ts`
  (inside `readNoticesTolerant`), and that no added code unlinks, truncates
  or empties `aws/notices.json`.
- AC-5: the readers' test of spec 132 AC-2, the case "counts a failed read
  of the ledger inside the pull (AC-2)" of spec 543 and the tests of spec
  435 pass unchanged; the case of AC-5 with both files unreadable is in
  `aws-notices-unreadable.test.ts`. The review checks on the list of changed files it is handed
  that no file under tools/scheduler/src/service/, tools/scheduler/src/standing/,
  agents/, schemas/ or tools/recovery/ is in it.

## 6. Open decisions

None.
