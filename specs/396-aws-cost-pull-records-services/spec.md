# 396. The AWS cost pull records the month's cost by service, and infra health names the services in a cost the ledger cannot explain

Status: written 2026-12-23 for issue #1008. It amends, each marked in this
PR: [022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-4 (the
call is grouped by service, the total is the sum of the groups, and the record
and the event gain `by_service`) and
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-8 (the finding for a cost the ledger cannot explain names the services).
Both specs are built (issues #37 and #130 are closed).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("AWS for the delivery system": the scheduler keeps its own running
estimate and the system forecasts the month's spend daily and acts early) and
section 6.1 (the infra health agent);
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-4 (the
daily pull, `aws/cost.json` and the `aws.cost` event);
[050-infra-alarm-kind-and-aws-cap-zero](../050-infra-alarm-kind-and-aws-cap-zero/spec.md)
AC-5 to AC-7 (no paid call at cap 0, which this spec keeps);
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-8 (infra health reads the cost record and files a finding for a cost the
ledger cannot explain).

## 1. Goal

On 2026-12-11 the delivery account had spent 1.72 USD in the month. The only
open reservation, the maintainer console at 2 USD a month, explained 0.71 USD
of it. The infra health sweep filed the gap as spec 068 AC-8 asks, but it
could give only the two figures: the pull of spec 022 AC-4 asks Cost Explorer
for one total, so `aws/cost.json` and the `aws.cost` event hold no more than
`actual_usd`. Nothing in the repository or the state directory can say which
service the money goes to. On 2026-12-22 the record read 3.78 USD with a
forecast of 5.33 USD against the cap of 5 USD, so launches are refused, and
the cause is still unknown.

After this spec, the same daily call asks for the month's cost grouped by
service. The record and the event carry the amount per service beside the
total, and the infra health agent's finding for a cost the ledger cannot
explain lists those services and says which of them no open reservation
names. The next gap is attributed by the sweep, without a person opening the
account's console.

## 2. Out of scope

- **Looking at the account now (the issue's step 1).** Reading this month's
  cost by service in the account's console, and then adding a reservation for
  what is found or removing a resource, needs the account's credentials and is
  the maintainer's (design section 3, what agents cannot do). This spec builds
  nothing for it. Once the spec is built, the next scheduled pull, or
  `panelator-scheduler aws pull` at once, records the breakdown of the current
  month, and the next sweep that finds the gap names the services. A cost that
  recurs (a resource made outside the ledger, a reservation whose estimate is
  too low) shows in whichever month the build lands; a one-off charge of
  December that the build misses stays readable in the console.
- **A reservation for the scheduler's own Cost Explorer calls**, or for
  anything else the breakdown shows. The ledger is unchanged.
- **The rule that decides whether a cost is unexplained.** The threshold of
  spec 068 AC-8 (more than 20 percent and more than 1 USD above the prorated
  reservations) is unchanged; only what the finding says changes.
- **The forecast, the cap, the thresholds and their notices** (spec 022 AC-5,
  AC-8, AC-9), the pull's interval, its retries, the identity check and the
  skipped pull at cap 0 (spec 050 AC-5 to AC-7).
- **A finer breakdown.** No daily granularity, no grouping by usage type,
  resource, region or tag, and no second call.
- **Earlier months and earlier events.** Nothing is backfilled; a record or an
  event written before this spec keeps its shape and stays valid.
- **The console and the `aws` command's text output.** The console tile reads
  the three figures it read before, and no screen changes.
- **The IAM policy.** `ce:GetCostAndUsage` already covers a grouped call.

## 3. Acceptance criteria

"A pull" is `pull` in the scheduler's AWS code: the scheduled pull of a tick
and the forced pull of `panelator-scheduler aws pull`. "The grouped answer" is
what `aws ce get-cost-and-usage` returns when it is given a group: a
`ResultsByTime` array whose entries each hold a `Groups` array, each group
with `Keys` (one string, the service's name, for example `Amazon CloudFront`)
and `Metrics.UnblendedCost.Amount` (a decimal string), and whose `Total` is an
empty object. A fixture of that shape is:

```json
{ "ResultsByTime": [ { "Total": {}, "Groups": [
  { "Keys": ["Amazon CloudFront"], "Metrics": { "UnblendedCost": { "Amount": "1.204", "Unit": "USD" } } },
  { "Keys": ["AWS Cost Explorer"], "Metrics": { "UnblendedCost": { "Amount": "0.22", "Unit": "USD" } } }
] } ] }
```

- AC-1. **The pull's one call is grouped by service.** Given a pull, then its
  `ce get-cost-and-usage` call carries `--group-by` with the value
  `Type=DIMENSION,Key=SERVICE`, beside the arguments of spec 022 AC-4, which
  are unchanged: the month's period, `MONTHLY`, `UnblendedCost` and the filter
  on the configured `account_id`. Given an answer with no `NextPageToken`,
  then the pull makes exactly one `ce` call, as before.
- AC-2. Amended by [543-aws-negative-month-and-failed-record-write](../543-aws-negative-month-and-failed-record-write/spec.md) AC-1: a sum below zero gives `actual_usd` 0. **The total is the sum of the groups.** Given the grouped answer, then
  the pull's actual cost is the sum of `Metrics.UnblendedCost.Amount` over
  every group of every `ResultsByTime` entry of every page (AC-3), and
  `actual_usd` is that sum rounded to the cent as it is today. `Total` is not
  read. An entry whose `Groups` is an empty array adds nothing: a month with
  no cost is `actual_usd` 0 and an empty `by_service`. Given an answer that
  has no `ResultsByTime` array, an entry without a `Groups` array, a group
  whose `Keys[0]` is not a non-empty string, or an amount that is not a finite
  number, then the pull fails as a failed call does in spec 022 AC-4: the
  previous `cost.json` is kept, the failure is logged as `aws-pull-failed`
  and counted, and no event is recorded.
- AC-3. **A further page is followed.** Given an answer whose
  `NextPageToken` is a non-empty string, then the pull repeats the call with
  the same arguments and `--next-page-token` with that token, until an answer
  carries none, and AC-2 and AC-4 read all the pages together (the amounts of
  a service that appears on two pages are added). Given more than 10 pages,
  then the pull fails as in AC-2. Each page is a paid call of about one cent.
  One account's services in one month fit on one page, so the pull stays one
  call a day in practice; following the token is there so that a longer
  answer is never read as a smaller total.
- AC-4. **The record and the event carry the amount per service.** Given a
  successful pull, then the record written to `aws/cost.json` has every field
  of spec 022 AC-4, unchanged in meaning, and `by_service`: an array with one
  `{ "service": <name>, "usd": <amount> }` object per distinct service name of
  the answer, `usd` being the sum of that name's amounts rounded to the cent.
  A service whose rounded amount is 0 is left out. The array is ordered by
  `usd`, largest first, and then by `service` in ascending code-unit order. An
  amount may be negative (a refund). The sum of the `usd` values can differ
  from `actual_usd` by the rounding; neither is computed from the other. The
  one `aws.cost` event of the pull carries the same record, `by_service`
  included, as its payload. The fixture above, pulled on 2026-11-10 with a cap
  of 100 and nothing reserved, gives `actual_usd` 1.42 and `by_service`
  `[{ "service": "Amazon CloudFront", "usd": 1.2 }, { "service": "AWS Cost
  Explorer", "usd": 0.22 }]`.
  **The schemas.** `aws-cost.json` and the `aws.cost` payload of `event.json`
  each gain the property `by_service`: an array of objects with exactly the
  two required properties `service` (a string of at least one character) and
  `usd` (a number, with no minimum). It is not added to `required`, so a
  record or an event written before this spec stays valid; every record a
  pull writes after this spec has it.
- AC-5. **Everything else that reads the pull is as it was.** Given a tick
  that recomputes the record without a pull (spec 022 AC-11, `refresh`), then
  the rewritten record keeps `by_service` exactly as the pull wrote it, and a
  record that has none is rewritten without one. The tick's `aws` field, the
  console's tile, the thresholds, the forecast and their notices are computed
  from `actual_usd` as before. `panelator-scheduler aws-check` prints the same
  `month-to-date cost:` line, its figure being the sum of AC-2 from the same
  grouped call, and makes no `ce` call at cap 0 (spec 050 AC-7). One function
  builds the call and reads its answer for both the pull and `aws-check`.
  `panelator-scheduler aws pull` prints the record, and `panelator-scheduler
  aws --json` prints it under `cost`, so both show `by_service` with no
  change of their own; the text output of `panelator-scheduler aws` is
  unchanged. The planning-failure finding of spec 022 AC-8 quotes the month's
  `aws.cost` payloads as it does today, which now carry `by_service`.
- AC-6. **Infra health gets the breakdown and names the services.** Given a
  cost record with `by_service`, then the infra health input's `aws.cost`
  holds it, since the input carries the record as it is read; the input's
  builder and its schema need no change, and a test holds that the field
  arrives. `agents/standing/infra-health.md` changes in two places and
  nowhere else:
  - where it describes the input's `aws` part, it says that `cost` holds
    `by_service`, the month's cost per service from the last pull (`service`
    and `usd`, largest first), absent from a record written before the
    breakdown existed;
  - the limit for a cost the ledger cannot explain keeps its condition word
    for word (`aws.cost.actual_usd` above what the open reservations' expected
    costs, prorated over `days_elapsed / days_in_month`, account for by more
    than 20 percent and more than 1 USD) and says what the finding then holds:
    the figures; every entry of `aws.cost.by_service` with its amount, largest
    first; for each entry, whether an open reservation's `what` names that
    service, and so which services no reservation names, as the likely source
    of the gap; that an entry named `AWS Cost Explorer` is the scheduler's own
    cost pull (about one cent a call, spec 022 AC-4), which no reservation
    covers and which is not an unknown resource; and, when `aws.cost` has no
    `by_service`, that the record was written before the breakdown existed, so
    the services cannot be named until the next pull.
  The finding stays a finding. The prompt gives no new action, asks for no
  call to the account, and its other limits are unchanged, the over-cap
  finding and the two `aws_scale` limits included.

## 4. Interfaces and files

The implementation changes these files. The scheduler's sources, its tests
and the agents directory are sensitive paths, so the security review runs on
the implementation PR.

- `tools/scheduler/src/aws/cost.ts`: the call's `--group-by`, the pages, the
  sum and the per-service amounts, the record's `by_service` (AC-1 to AC-5).
- `tools/scheduler/src/aws/book.ts`: the cost record's type gains the
  optional `by_service` (AC-4).
- `tools/scheduler/src/aws/check.ts`: `aws-check` takes the total from the
  shared function's new result (AC-5).
- `tools/scheduler/src/aws/`: any other file there that the shared function's
  new result reaches.
- `schemas/scheduler/aws-cost.json` and `schemas/scheduler/event.json`: the
  `by_service` property (AC-4).
- `agents/standing/infra-health.md`: the two changes of AC-6.
- `tools/README.md`: the sentence on the daily pull says that the call is
  grouped by service and that the record and the event carry `by_service`.

Tests, fixtures and helpers:

- `tools/scheduler/test/helpers/aws.ts`: the default Cost Explorer fixture and
  `setCost` write the grouped answer (one group holding the amount), since
  the pull no longer reads `Total`; a new setter writes an answer of several
  services, and of several pages (AC-1 to AC-4).
- `tools/scheduler/test/helpers/fake-aws`: a call that carries
  `--next-page-token` is answered from the fixture of that token (AC-3).
- `tools/scheduler/test/aws.test.ts`: the test "writes cost.json and one
  aws.cost event, filtered to the account, and pulls nothing inside the
  interval" asserts the whole record with `toEqual`, so its expected record
  gains `by_service` and its call gains the group; the new tests of section 5
  are added here (AC-1 to AC-5).
- `tools/scheduler/test/e2e-aws.test.ts`: its two Cost Explorer fixtures are
  written in the ungrouped shape (an amount under `Total`) and change to the
  grouped answer with the same amount (AC-2).
- `tools/scheduler/test/infra-health-input.test.ts`: the test "pins the
  prompt on the AWS alarm and action (spec 068 AC-8)" gains the words of
  AC-6, and the test "carries the AWS account in its input in three states
  (spec 068 AC-8)" writes a record with `by_service` and expects it in the
  input (AC-6).
- `tools/scheduler/test/`: any other test or helper there that turns out to
  write a Cost Explorer answer in the ungrouped shape.

The tests of the scheduler's loop that pull a cost take their fixture from the
helper above and assert figures the change keeps, so they need no edit of
their own. No file under console/ or web/ changes, and the infra health
input's builder and schema do not change.

## 5. Verification

Tests that `pnpm test` runs, so CI's required `test` check carries them:

- In `tools/scheduler/test/aws.test.ts`:
  - a pull's `ce` call contains `--group-by` followed by
    `Type=DIMENSION,Key=SERVICE`, and still contains `MONTHLY`,
    `UnblendedCost`, the period and the account filter; an answer of one page
    makes one `ce` call (AC-1);
  - the fixture of section 3 gives `actual_usd` 1.42 and the `by_service` of
    AC-4, the record validates against `aws-cost`, and the `aws.cost` event's
    payload equals the record (AC-2, AC-4);
  - an answer whose groups are written smallest first, with two services of
    equal amount and one of `0.001`, gives `by_service` largest first, the
    equal two in name order, and without the third (AC-4);
  - an answer with an empty `Groups` gives `actual_usd` 0 and `by_service`
    `[]` (AC-2);
  - each malformed answer of AC-2 (no `ResultsByTime`, an entry without
    `Groups`, a group without a key, an amount that is not a number) leaves
    the earlier `cost.json` byte for byte, logs `aws-pull-failed` and records
    no further `aws.cost` event (AC-2);
  - an answer of two pages, with one service on both, makes two `ce` calls,
    the second carrying `--next-page-token` and the first page's token, and
    gives the sums over both pages; an answer that always carries a token
    fails the pull after 10 pages (AC-3);
  - a record with `by_service`, recomputed after a ledger change without a
    pull, keeps `by_service` unchanged, and a record without it validates and
    is rewritten without it (AC-4, AC-5);
  - a record whose `by_service` entry has a third property, an empty
    `service` or a `usd` that is a string does not validate, and an entry
    with a negative `usd` does (AC-4);
  - `aws-check` prints `month-to-date cost: 12.50 USD` for a grouped answer
    of two services that sum to 12.5 (AC-5).
- In `tools/scheduler/test/infra-health-input.test.ts`: the input built over
  a cost record with `by_service` holds it under `aws.cost` and validates
  against `infra-health-input`; the checked-in prompt contains `by_service`
  and `AWS Cost Explorer` and still contains `20 percent` (AC-6).
- The existing tests of the pull, the forecast, the thresholds, `aws-check`,
  the loop and the end-to-end AWS runs pass with the helper's fixture in the
  grouped shape (AC-5).

Checks the review makes by reading:

- the diff of `agents/standing/infra-health.md` touches only the description
  of the input's `aws` part and the limit for a cost the ledger cannot
  explain, and that limit's condition reads as before (AC-6);
- `by_service` is absent from `required` in both schemas (AC-4);
- no second call site builds a `ce get-cost-and-usage` call (AC-5);
- the list of changed files holds nothing outside section 4.

Nothing here needs a call to the real account. The first real pull after the
scheduler restarts on the merged code shows the breakdown in
`panelator-scheduler aws --json`; that is the maintainer's to read and no
criterion rests on it.

## 6. Open decisions

None.
