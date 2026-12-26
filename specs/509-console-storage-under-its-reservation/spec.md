# 509. The console's table stores the snapshot compressed, and its reservation is replaced by the parts

Status: written 2026-12-26 from the delivery-system design for issue #1671;
specs derived from that design need no maintainer approval (design section
11). Amends [022-delivery-aws-account](../022-delivery-aws-account/spec.md)
AC-6, [140-console-reserves-scalable-parts](../140-console-reserves-scalable-parts/spec.md)
AC-1, AC-3 and AC-4 and the paragraph **The figures** in its section 4, [322-console-deploy-releases-before-launch](../322-console-deploy-releases-before-launch/spec.md)
AC-2 and [367-console-deploys-itself-from-main](../367-console-deploys-itself-from-main/spec.md)
AC-1 and the first bullet of its section 2, each marked in this spec's PR; all four are built.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("AWS for the delivery system": before launching anything an agent
states the expected monthly cost; the system acts early when the forecast
exceeds the cap, shrinking what it does not need) and section 9 (the console);
[spec 051](../051-console/spec.md) AC-3, AC-6 and AC-7;
[spec 140](../140-console-reserves-scalable-parts/spec.md).

## 1. Goal

The delivery account's December 2026 spend reached 4.22 USD on day 23 with a
forecast of 5.69 USD against the 5 USD cap; spec 396's breakdown puts 3.75 USD
of it on Amazon DynamoDB, against a reservation of 2 USD a month for the whole
console. This spec establishes where the table's cost comes from, brings it
under its estimate, and corrects the reservation, including the way the
console deploy is to reach the corrected reservation while the forecast is
over the cap.

**What is written, and how often** (read from `main`):

- The scheduler's tick (`poll_interval_s: 45` in agents/scheduler.yaml) calls
  `ConsolePusher.tick()` (tools/scheduler/src/console/push.ts). It pushes when
  `push_min_s` (default 30) has passed since the last push, or when the
  snapshot differs from the last pushed one apart from `generated_at`. Since
  30 s is shorter than the 45 s tick, every tick pushes: about 1,920 pushes a
  day. The snapshot would differ on most ticks anyway: `next_tick_at`, each
  running chain's `elapsed_s` and the metrics report's `from`, `to` and
  `computed_at` are taken from the tick's clock. A change's outcome adds a push
  (`now()`); `notify()` has no caller.
- Each push is a `PUT /state` whose handler (console/api/handlers.ts) calls
  `DynamoTable.putState` (console/api/table.ts), a `PutItem` of the whole
  snapshot as one JSON string attribute `body`. On-demand DynamoDB bills a
  write by the item's size, one write request unit per KB, and the snapshot is
  up to 300,000 bytes (`SNAPSHOT_MAX_BYTES`, spec 219).
- Reads are small beside it: the held change poll (`GET /changes`) queries
  the table every 2 seconds while held, about 43,000 strongly consistent
  queries a day (about 1.3 million read units a month, 0.16 USD at the list
  price of 0.125 USD a million); the console's `GET /state` every 10 seconds
  while the page is open reads the item, a quarter unit per KB.

The bill fits that: 3.75 USD in 23 days is about 4.96 USD for a 30.4-day
month; less about 0.2 USD of reads, at 0.625 USD a million write units it is
about 7.6 million write units a month, 250,000 a day, or about 130 units
(130 KB) on each of the 1,920 pushes. A snapshot made of this repository's
metric definitions, 200 action records and 50 changes, about 143 KB of JSON,
gzips to about 16 KB (a ratio of about 9).

**The fix.** The table stores the snapshot gzip-compressed (AC-1, AC-2): a
push then writes about 15 units, about 0.88 million a month, about 0.55 USD,
and with the reads the table comes to about 0.75 USD a month. How often the
scheduler pushes is unchanged: the console marks itself stale after three
ticks without a push (spec 221), and a push on each tick keeps that true. The
HTTP API, the snapshot's content and every screen are unchanged.

**The reservation.** Spec 140 replaced the single reservation 'maintainer
console (CloudFront, Lambda, DynamoDB)' by three parts, each `what` naming its
services (the API part names the HTTP API, which is the API Gateway the issue
found unnamed) and the API and table parts carrying a `scale` descriptor. The
ledger still holds the single reservation (7402ec75), with no descriptor,
because two things keep the parts from replacing it:

1. The automatic deploy of spec 367 waits with reason `not deployed`
   whenever a part has no open reservation (its AC-1 case 8), so only a
   `console deploy` run by hand would replace it.
2. `deployConsole` reserves each part with `reserveSpend` beside the earlier
   reservation and releases the earlier one only before the launch (spec 140
   AC-4, spec 322 AC-2). `reserveSpend` refuses while the forecast is over the
   cap, and the month's trend (actual spend per day times the month's days)
   keeps the forecast over the cap for as long as the table costs what it does
   now, January included (about 0.16 USD a day, 5 USD a month). So no deploy
   can reserve the parts, and the deploy that would bring the cost down never
   runs: a deadlock that no forecast on its own clears.

Replacing a reservation by parts that sum to no more adds no spend, so it
needs no headroom: the forecast with the replacement is at most the forecast
without it. A new ledger operation, `replaceSpend` (AC-5), does that in one
ledger write; the console deploy uses it when the earlier reservation is the
console's only one (AC-6), and the automatic deploy goes ahead in that case
(AC-7). The parts' figures are corrected to what the console's services cost
(AC-4): the table 1.00 (about 0.75 after AC-1), the API 0.70 (API Gateway
0.10 USD and Lambda nothing in 23 days), the distribution 0.30 (CloudFront
0.11 USD in 23 days). `CONSOLE_MONTHLY_USD` stays 2, so the replacement
exactly takes the earlier reservation's 2 USD, and the table part's
descriptor lets the infra health agent's `aws_scale` lower it, which it could
not do with the earlier reservation (`cannot scale: no descriptor`). At
provisioned 1 write unit, the table's `down` state, a compressed push of
about 15 units every 45 s fits, where an uncompressed one of about 130 units
did not.

With the table at about 0.75 USD a month, the account's January trend is
about 1.5 USD (the table, API Gateway, CloudFront and the scheduler's Cost
Explorer pull), well under the cap.

## 2. Out of scope

- Raising the cap, or asking for funds: the maintainer's.
- December's forecast: the spend already made stays; the forecast falls as
  the month's trend does once the console is deployed with AC-1.
- How often the scheduler pushes, the snapshot's content and size limits
  (spec 219), and the console's screens and freshness rule (spec 221).
- Compressing the `PUT /state` request body on its way through CloudFront
  and API Gateway (CloudFront's 0.11 USD fits its part).
- Moving the snapshot to S3 or a second table: the compressed item meets the
  estimate in the one table spec 051 AC-6 asks for.
- The scheduler's own Cost Explorer pull (0.23 USD in 23 days), which no
  console reservation covers.
- Renaming the parts' `what`: the ledger matches reservations by `what`, and
  the API part's `HTTP API` already names the API Gateway service.

## 3. Acceptance criteria

- AC-1. **The snapshot is stored compressed.** Given `DynamoTable.putState(snapshot, at)`
  in `console/api/table.ts`, then it writes one item with key `pk` `state`,
  `sk` `0`, holding `gz`, a binary attribute (`{ B: <bytes> }`) whose bytes are
  `gzipSync` (from `node:zlib`) of `JSON.stringify(snapshot)` in UTF-8, and
  `at` as today, and no `body` attribute. Given an item with `gz`, then
  `getState()` returns `{ snapshot, at }` with `snapshot` the `JSON.parse` of
  the gunzipped bytes, equal to the snapshot stored. The table's `Item` type
  admits `B`. `MemoryTable`, the handlers, `STATE_MAX_BYTES` (checked on the
  uncompressed JSON, spec 219 AC-6) and both routes' answers are unchanged.
- AC-2. **The earlier item still reads.** Given the item at `pk` `state`,
  `sk` `0` holds the earlier form (a string `body` and no `gz`), then
  `getState()` returns the `JSON.parse` of `body` and its `at`, as on `main`,
  so the console shows the last snapshot between the deploy and the first push
  after it. Given no item, then `null`.
- AC-3. **A test holds the stored form.** A new test file
  `console/test/table.test.ts` drives `DynamoTable` with a fake `Dynamo` that
  keeps items by key and records each command's input, and command classes
  that keep their input. It asserts AC-1 (the written item has `gz` and no
  `body`; its gunzipped bytes parse to the snapshot; `getState` returns it and
  `at`), AC-2 (an earlier `body` item is read; no item reads `null`), and that
  a snapshot of 100,000 bytes of repeated JSON records is written in fewer
  than 20,000 bytes of `gz`.
- AC-4. **The parts' figures.** `CONSOLE_PARTS` in
  `tools/scheduler/src/console/deploy.ts` keeps its order, `what`s, kinds,
  ids, settings and `down` figures, with the `up` figures 0.70 for the API,
  1.00 for the table and 0.30 for the distribution; `CONSOLE_MONTHLY_USD`
  stays 2 and equals their sum. The comments on `CONSOLE_MONTHLY_USD` and
  `CONSOLE_PARTS` give each figure's derivation from section 1: the pushes a
  day, the compressed write units a push, the change poll's reads, and the
  observed API Gateway, Lambda and CloudFront costs. The test in
  `tools/scheduler/test/console.test.ts` that lists the parts' reservations
  after a deploy expects 0.7, 1.0 and 0.3.
- AC-5. **A reservation is replaced without new spend.**
  `tools/scheduler/src/aws/ledger.ts` exports
  `replaceSpend(ctx, id, reqs: ReserveRequest[]): Promise<{ ok: true; ids: string[] } | { ok: false; reason: string }>`.
  Given AWS on, the cap above 0, `id` an open reservation, every request valid
  as `reserveSpend` judges one (`invalid`), and the requests'
  `expected_monthly_usd` summing to at most the replaced reservation's
  `expected_monthly_usd` (to the cent), then under the ledger's lock, in one
  ledger write, it adds one reservation per request in order (a request's
  `scale` written with `state: "up"`, as `reserveSpend` writes it) and sets
  the replaced reservation's `released_at`; it records an `aws.reserve` event
  `outcome: "reserved"` for each new reservation and `outcome: "released"`
  for the replaced one, in the shapes `reserveSpend` and `releaseSpend`
  record, then runs `afterChange` once, and returns the new ids in order. It
  does not check the forecast against the cap: the reserved total does not
  grow. Otherwise (AWS off, the cap 0, `id` not open, an invalid request, or
  the sum over the replaced figure) it writes nothing, records no event, makes
  no funds request (it asks for no spend) and returns the reason. Tests in
  `tools/scheduler/test/aws.test.ts` cover the replacement over a forecast
  above the cap, each refusal leaving the ledger unchanged, and the events.
- AC-6. **The console deploy replaces its single reservation.** Given an open
  reservation of `EARLIER_CONSOLE_WHAT`, no part with an open reservation and
  the parts' `up` figures summing to at most the earlier reservation's
  `expected_monthly_usd`, when `deployConsole` runs, then it reserves nothing
  in its reservation step, and at the point where it releases the earlier
  reservation today (after the stack is read and a `ROLLBACK_COMPLETE` one
  deleted, spec 322 AC-2) it calls `replaceSpend` with the earlier
  reservation's id and the three parts' requests (each part's `what`, its
  `up` figure, the `why` and `by: "console deploy"` of spec 140 AC-3, the API
  and table parts with their descriptors), then launches with the new ids as
  the reservations this invocation made (spec 129 AC-3). Given `replaceSpend`
  refuses or throws, then nothing is launched, the command fails with
  `reservation refused: <reason>` (or the error) and the earlier reservation
  stays open. Given an error before that point, then the earlier reservation
  stays open and nothing was reserved. Given any other ledger state (a part
  already open, or no earlier reservation), then the deploy reserves and
  releases as spec 140 AC-3 and AC-4 and spec 322 say. Tests in
  `tools/scheduler/test/console.test.ts`: an earlier reservation of 2 with
  the forecast over the cap deploys, leaves the three parts open with the
  table's descriptor and the earlier released; a refused or throwing
  `replaceSpend` launches nothing and keeps the earlier open; the existing
  case of a part refused beside the earlier reservation is given an earlier
  figure below the parts' sum, so it still takes the `reserveSpend` path.
- AC-7. **The automatic deploy goes ahead on the earlier reservation.** In
  `tools/scheduler/src/console/auto-deploy.ts`, the decision facts gain
  `earlier: boolean`, true when the ledger holds an open reservation of
  `EARLIER_CONSOLE_WHAT`. Case 8 of `autoDeployDecision` (spec 367 AC-1)
  waits with reason `not deployed` when any part has no open reservation,
  unless no part has one and `earlier` is true; the `scaled down` wait is
  unchanged. Tests in `tools/scheduler/test/console-auto-deploy.test.ts`: no
  part open with `earlier` true decides `deploy`; no part open with `earlier`
  false, and one part open with `earlier` true, wait `not deployed`.

## 4. Interfaces and files

The implementation changes or adds:

- `console/api/table.ts`: AC-1, AC-2 (the compressed `state` item; the `B`
  attribute in the item type).
- `console/test/table.test.ts`: new, AC-3.
- `tools/scheduler/src/aws/ledger.ts`: AC-5, `replaceSpend`.
- `tools/scheduler/src/console/deploy.ts`: AC-4 (figures and their
  comments), AC-6 (the replacement path).
- `tools/scheduler/src/console/auto-deploy.ts`: AC-7 (the `earlier` fact and
  case 8).
- `tools/scheduler/test/aws.test.ts`: AC-5's tests.
- `tools/scheduler/test/console.test.ts`: AC-4 (the parts' figures,
  expected 0.7, 1.0 and 0.3 where they are 0.8, 0.8 and 0.4), AC-6 (new
  tests; the test "replaces the earlier reservation by the parts, and keeps
  it when a part is refused", whose refused half seeds an earlier
  reservation of 2 under a cap of 2 and would now be replaced, seeds a figure
  below 2). The spec 322 cases there seed an earlier reservation of 0.8,
  below the parts' sum, so they keep the `reserveSpend` path and hold as they
  are.
- `tools/scheduler/test/console-auto-deploy.test.ts`: AC-7 (case 8's test
  and the facts' default).
- `tools/README.md`: AC-7 (the service's waiting reasons no longer include a
  part of the console not being reserved when the earlier reservation is
  open).

Searches made for the tests that pin these changes: `CONSOLE_PARTS`,
`EARLIER_CONSOLE_WHAT`, `not deployed`, `DynamoTable`, `putState`,
`reserveSpend`, `writeLedger` and the spec numbers 140, 322 and 367 across
tools/, console/ and web/. No test drives `DynamoTable` today (console tests
use `MemoryTable`), and the loop test of spec 367 and the e2e AWS test need
no change.

Unchanged and read only: console/api/handlers.ts, console/api/lambda.ts,
console/infra/stack.yaml (the table stays on demand with its ttl; the Lambda
role already has `PutItem` and `GetItem`), console/infra/pipeline-policy.json,
tools/scheduler/src/console/push.ts and tools/scheduler/src/console/state.ts.

No persistent data store is added, moved or reclassified: the state item
stays in the console's table, the `delivery-console-cloud-data` dataset of
the recovery catalog, in a new encoding of the same data; the ledger gains
no new kind of record. So tools/recovery/catalog.yaml and
tools/recovery/stores.yaml are unchanged.

Marks written in this spec's PR: 022 AC-6, 140 AC-1, AC-3 and AC-4 and the
paragraph **The figures**, 322 AC-2, 367 AC-1 and the first bullet of its
section 2.

## 5. Verification

- The tests of AC-3, AC-4, AC-5, AC-6 and AC-7 run in `pnpm test`, so CI's
  required `test` check carries them.
- The implement stage runs `pnpm test:affected`, which runs the whole suite
  since the diff touches console/, and reports its output in the pull
  request's description.
- The review checks by reading that the diff's file list is within section
  4's list, that `console/api/handlers.ts` and `console/infra/stack.yaml`
  are not in it, and that the comment on `CONSOLE_PARTS` carries the
  derivations AC-4 asks for.
- The effect on the bill is not a check of this spec's pull request: after
  the automatic deploy, the infra health sweeps' by-service breakdown
  (spec 396) shows the table's daily cost; nothing here rests on it.

## 6. Open decisions

None.
