# 543. A month whose Cost Explorer total is negative is recorded as 0, and every failure of a pull after its paid call is counted

Status: written 2026-12-27 for issue #1656. It amends, each marked in this
PR: [022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-4 (a
failure of the pull after its Cost Explorer call, up to the write of
`aws/cost.json`, is kept, logged and counted as a failed call is) and
[396-aws-cost-pull-records-services](../396-aws-cost-pull-records-services/spec.md)
AC-2 (`actual_usd` is the rounded sum of the groups, or 0 when that sum is
below zero). Both specs are built (issues #37 and #1008 are closed), so the
marks are plain and this spec's build carries out what they point to.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("AWS for the delivery system": a running estimate and a daily
forecast that acts early);
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-4 (the
daily pull, its retries after one hour and at most six a day, about one cent a
call), AC-5 (the forecast from the last pulled `actual_usd`) and its design
note "A ledger, not an estimate from prices" (taking the larger view errs
toward stopping early);
[396-aws-cost-pull-records-services](../396-aws-cost-pull-records-services/spec.md)
AC-2 (the total is the sum of the groups) and AC-4 (a service's amount may be
negative, a refund).

## 1. Goal

Cost Explorer's `UnblendedCost` nets refunds and credits against usage, and
spec 396 AC-4 already expects a service whose amount is negative. When the
credits of a month outweigh its usage, the summed total is negative too. The
pull then makes its paid call, `figures` writes `actual_usd: round(actual)`
below zero, `forecastUsd` of that actual with nothing reserved is below zero as
well, and `writeCost` throws `invalid aws cost: ...`, because
`schemas/scheduler/aws-cost.json` gives both fields `minimum: 0`. The throw is
outside the `try` of `pull`, which covers `fetchCost` alone, so nothing writes
`pull_failures`: the old `cost.json` keeps its `as_of`, `pullDue` stays true,
and every tick pays for the call again, past the limits of spec 022 AC-4, for
as long as the month stays negative. The throw reaches the loop's catch around
`awsTick` and is only one more entry of the tick's errors.

After this spec:

- **A negative month is recorded as 0.** The record's `actual_usd`, the
  month's spend counted against the cap, never goes below zero. The negative
  amounts stay visible in `by_service` as Cost Explorer gave them. The schemas,
  the forecast, `daysToCap`, the thresholds, the console tile and the infra
  health prompt see a figure of the kind they already take, so none of them
  changes.
- **A pull that paid for its call and then failed is counted.** Whatever
  fails between the first Cost Explorer call and the completed write of
  `aws/cost.json` keeps the previous file, logs `aws-pull-failed` and counts
  under the retry limits of spec 022 AC-4, as a failed call already does. No
  later fault of the same kind can make the pull pay on every tick.

*(agent's call: floor the counted total at 0 rather than record a negative
figure or refuse the month.)* Three ways were open. Refusing a negative month
(a failed pull) would cost six calls a day and leave the record stale for the
rest of the month. Recording the negative figure would change two schemas, the
console's meter (whose width would go below zero) and every reader that takes
the figure as a spend, and it would let a credit make room for launches beyond
the cap. Flooring at 0 keeps every reader as it is and errs toward stopping
early, as spec 022's forecast already does: a credit can bring the month's
counted spend down to nothing, never below. As usage grows later in the month
and the net total turns positive, `actual_usd` is Cost Explorer's figure again.
The choice is cheap to reverse: one line of `figures` and this spec.

## 2. Out of scope

- **The schemas.** `schemas/scheduler/aws-cost.json` and the `aws.cost`
  payload of `schemas/scheduler/event.json` are unchanged, `minimum: 0` on
  `actual_usd` and `forecast_usd` included; the record now meets them by
  construction.
- **The forecast's formula, `daysToCap`, the thresholds of spec 022 AC-8, the
  forecast alarm of AC-9 and their notices.** They read `actual_usd` as before.
- **`panelator-scheduler aws-check`.** Its `month-to-date cost:` line keeps
  printing the sum of spec 396 AC-2 from `fetchCost`, which is Cost Explorer's
  net figure and may be negative: it is a setup check that shows what the
  account reports, and it writes no record.
- **Failures after the record is written.** When `cost.json` has been written
  and the `aws.cost` event or the judging of spec 022 AC-8 and AC-9 then
  throws, the throw reaches the tick's errors as today. The pull has
  succeeded, its `as_of` is the new time, and `pullDue` waits for
  `pull_interval_h`, so no call is repeated early.
- **The retry limits themselves** (one hour, six a day), the identity check,
  the skipped pull at cap 0 (spec 050), the pages of spec 396 AC-3 and the
  order and rounding of `by_service` (spec 396 AC-4).
- **The console and `agents/standing/infra-health.md`.** No screen changes;
  the infra health rule for a cost the ledger cannot explain reads a counted
  spend of 0 as nothing to explain, as it would read a negative one.
- **Earlier records and events.** Nothing is rewritten or backfilled.

## 3. Acceptance criteria

"A pull" is `pull` in `tools/scheduler/src/aws/cost.ts`: the scheduled pull of
a tick and the forced pull of `panelator-scheduler aws pull`. "The sum" is the
unrounded sum of every group's amount over every page (spec 396 AC-2), as
`fetchCost` returns it.

- AC-1. **A negative sum is counted as 0.** Given a pull whose answer is valid
  under spec 396 AC-2 and whose sum is below zero, then the pull succeeds: the
  record written to `aws/cost.json` has `actual_usd` 0 (never `-0`), its
  `forecast_usd` is spec 022 AC-5's forecast computed from that 0, the open
  reservations, `days_elapsed` and `days_in_month`, and its `by_service` is
  spec 396 AC-4's, negative amounts included. The record validates against
  `aws-cost`, one `aws.cost` event with the record as its payload is recorded,
  `pull_failures` is cleared as on any successful pull, and the next tick
  inside `pull_interval_h` makes no Cost Explorer call. Given a sum of zero or
  above, then `actual_usd` is the sum rounded to the cent, as before. For
  example, the groups `Amazon CloudFront` `-1.5` and `AWS Cost Explorer` `0.3`,
  pulled on 2026-11-10 with a cap of 100 and one open reservation of 3 USD a
  month, give `actual_usd` 0, `forecast_usd` 2 (the ledger view, `0 + 3 × 20 /
  30`; the trend is 0) and `by_service` `[{ "service": "AWS Cost Explorer",
  "usd": 0.3 }, { "service": "Amazon CloudFront", "usd": -1.5 }]`.
- AC-2. **Every failure after the paid call, up to the write, is a failed
  pull.** Given a pull whose identity check passed, when any step from the
  first Cost Explorer call through the completed write of `aws/cost.json`
  throws (the call or its answer, reading the cap, reading the ledger,
  computing the record, validating it, or writing it), then the pull fails as
  a failed call does in spec 022 AC-4: the previous `cost.json` is kept byte
  for byte, one `aws-pull-failed` line is logged with the error and
  `failures_today`, `pull_failures` in `aws/notices.json` counts it, no
  `aws.cost` event is recorded, and `pull` returns `{ ok: false, reason }`
  with the error's message instead of throwing. So `awsTick` does not throw
  for it, the next tick within the hour makes no Cost Explorer call, and the
  ticks of one UTC day make at most six such failed pulls.

## 4. Interfaces and files

The implementation changes these files. The scheduler's sources and tests are
sensitive paths, so the security review runs on the implementation PR.

- `tools/scheduler/src/aws/cost.ts`: `figures` counts a sum below zero as 0
  for `actual_usd` and for the forecast's input (AC-1); `pull`'s `try` covers
  every step from `fetchCost` through `writeCost`, and its `catch` is the one
  that keeps, logs and counts a failure (AC-2).

Tests, fixtures and helpers:

- `tools/scheduler/test/aws.test.ts`: the new tests of section 5 (AC-1,
  AC-2).
- `tools/scheduler/test/helpers/aws.ts`: only if a test of section 5 needs a
  setter or a hook the helper lacks (its `setPages` already takes amounts as
  strings, negative ones included).

No existing test asserts what this spec changes: the searches of the scheduler's
tests for `invalid aws cost`, for a negative Cost Explorer amount and for spec
022 AC-4 and spec 396 AC-2 find the test "keeps the old file on a failure and
retries after an hour, at most six times a day" and the tests of spec 396's
breakdown, which stay true unchanged. schemas/scheduler/aws-cost.json,
schemas/scheduler/event.json, tools/scheduler/src/aws/book.ts and
tools/scheduler/src/aws/check.ts are read and not changed. No file under
console/ or agents/ changes.

## 5. Verification

Tests that `pnpm test` runs, so CI's required `test` check carries them, in
`tools/scheduler/test/aws.test.ts`:

- the example of AC-1: a pull on 2026-11-10 with a cap of 100, one open
  reservation of 3 USD a month and the groups `Amazon CloudFront` `-1.5` and
  `AWS Cost Explorer` `0.3` returns `ok: true` and writes a record with
  `actual_usd` 0, `forecast_usd` 2 and the `by_service` of AC-1; the record
  validates against `aws-cost`; one `aws.cost` event is recorded whose payload
  equals the record; no `aws-pull-failed` line is logged; and an `awsTick`
  one hour later makes no further `ce` call (AC-1);
- a sum just below zero (the groups `0.3` and `-0.304`) gives a successful
  pull whose returned `cost.actual_usd` is 0 and not `-0` (`Object.is` with
  `-0` is false) (AC-1);
- a failed write: after a successful pull, a tick 25 hours later with a
  directory standing at the path of `cost.json`'s temporary file (the
  record's path followed by `.tmp`) makes one `ce` call, resolves without
  throwing, leaves `cost.json` byte for byte as it was, logs one
  `aws-pull-failed` with `failures_today` 1, records no further `aws.cost`
  event, and writes `pull_failures` with `count` 1; a tick 30 minutes after
  that makes no `ce` call; ticks every hour and a minute after it make
  failed calls until `failures_today` reaches 6 and then no more that UTC
  day; once the directory is removed, the next due pull writes the record
  (AC-2);
- a failure of the ledger's read inside the pull: after a successful pull,
  `aws/ledger.json` holding text that is not JSON, a forced `pull` 25 hours
  later makes its `ce` call, returns `ok: false` without throwing, keeps the
  old `cost.json` byte for byte, logs `aws-pull-failed` with `failures_today`
  1 and records no further `aws.cost` event (AC-2).

The existing tests of the pull, its retries, the breakdown of spec 396, the
forecast, the thresholds, `aws-check`, the loop and the end-to-end AWS runs
pass unchanged.

Checks the review makes by reading the pull request's diff:

- in `pull`, every statement from the call of `fetchCost` through the call of
  `writeCost` is inside the one `try` whose `catch` counts the failure, and
  the `aws.cost` event and `judge` follow that `try` (AC-2, section 2);
- the floor is applied once, in `figures`, to the sum before the record and
  the forecast are computed (AC-1);
- the list of changed files holds nothing outside section 4.

Nothing here needs a call to the real account.

## 6. Open decisions

None.
