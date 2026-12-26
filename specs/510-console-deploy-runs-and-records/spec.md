# 510. The console deploys from main on the earlier reservation, every deploy records its commit, and a failed one is reported once

Status: written 2026-12-26 from the delivery-system design for issue #2005;
specs derived from that design need no maintainer approval (design section
11). The re-booking of the earlier reservation is
[ADR 0054](../../docs/decisions/0054-console-deploy-rebooks-the-earlier-reservation.md).
Amends [367-console-deploys-itself-from-main](../367-console-deploys-itself-from-main/spec.md)
section 2, AC-1, AC-2, AC-4 and AC-5,
[140-console-reserves-scalable-parts](../140-console-reserves-scalable-parts/spec.md)
AC-3 and AC-4 and [324-reflection-sees-the-deployed-console](../324-reflection-sees-the-deployed-console/spec.md)
AC-1 and AC-6, each marked in this spec's PR. All three are built.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("AWS for the delivery system": a stated cost that fits before a
launch; acting early when the forecast exceeds the cap) and section 9 ("The
console"); [charter](../../docs/charter.md) (the interface kept up to date as
the system improves; no human action outside product direction and design
decisions; problems reported so that they can be resolved autonomously);
[ADR 0043](../../docs/decisions/0043-scheduler-deploys-the-console-from-main.md);
[ADR 0054](../../docs/decisions/0054-console-deploy-rebooks-the-earlier-reservation.md);
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-6 (the
ledger and `reserveSpend`);
[322-console-deploy-releases-before-launch](../322-console-deploy-releases-before-launch/spec.md)
AC-1 and AC-2.

## 1. Goal

The charter reflection's input has `deployed_commit` and `behind_main` `null`,
so nobody can tell whether the online console shows what was merged after
2026-12-19, such as spec 446's Hardware screen. The investigation on the
pipeline host, on 2026-12-26, found the following:

- `deployConsole` writes the deploy record whenever it runs to its end with
  a known source (spec 324 AC-1, tested in `tools/scheduler/test/console.test.ts`).
  It has not run since spec 324 was built. The console running today was
  deployed on 2026-12-05.
- That deploy booked the console as the one reservation of spec 051's first
  layout, `maintainer console (CloudFront, Lambda, DynamoDB)`, at 2 USD. The
  ledger still holds it and none of the three parts of spec 140.
- Spec 367's decision waits, reason `not deployed`, while any part lacks an
  open reservation. So every tick since spec 367 was built has logged
  `{ kind: "console-deploy", status: "waiting", reason: "not deployed" }` for
  each new commit of `main`. No attempt was ever made, so there is no
  `console/auto-deploy.json` and no finding. Spec 367's own design note
  expected the first tick after it was built to deploy. Its case 8 prevented
  that.
- The hand-run `console deploy` would reserve the parts beside the earlier
  reservation through `reserveSpend`. This month's forecast is over the
  5 USD cap (issue #1671), so it would be refused and sent as a funds request.

After this spec:

- the earlier reservation counts as the console being reserved, and a deploy
  re-books it as the parts at the same expected cost (ADR 0054). So the next
  tick deploys `main`'s console and writes the record, and every later change
  under console/ on `main` is deployed within a tick;
- a deploy whose commit and console tree cannot be known is refused, so every
  deploy that runs to its end, by hand or by the service, writes the record;
- an automatic deploy that fails is reported in one finding, on its first
  attempt, and that finding says what the service will do next. Any retries
  that follow are then known.

## 2. Out of scope

- The console's cost, and the forecast over the cap: issue #1671. This spec
  changes no expected figure, no cap and no cap check. Once the parts are
  re-booked, infra health can scale them down (spec 140), and an automatic
  deploy then waits `scaled down` as spec 367 AC-1 gives.
- The first launch of a console that has no reservation at all. That stays
  with the hand-run command (ADR 0043).
- A wait of the automatic deploy (`parameter off`, `aws off`, `scaled down`,
  `restart pending`, `retry later`) stays a service log line. The off and
  scaled-down states have their own notices (spec 022, spec 140).
- The console's screens, API, stack and check. Nothing under console/
  changes.
- `console check`, `console destroy` and `console state` as commands.
- The record's shape, the charter reflection's input and its prompt
  (spec 324 AC-2 to AC-5): they already read the record this spec has written.

## 3. Acceptance criteria

Terms are those of spec 367: *deploy record*, *the state*, *the parts*
(`CONSOLE_PARTS`), *main's commit* and *main's tree*. *The earlier
reservation* is an open reservation in the AWS ledger whose `what` is
`EARLIER_CONSOLE_WHAT` (`maintainer console (CloudFront, Lambda, DynamoDB)`).
A part's *figure* is its `up.expected_monthly_usd`.

- AC-1. **The earlier reservation counts as the console reserved.**
  `DecisionFacts` gains `earlier: boolean`, true when the ledger holds the
  earlier reservation and its `expected_monthly_usd` covers the figures of
  the parts with no open reservation (their sum, rounded to the cent, is at
  most it: AC-2's re-booking condition). With the earlier reservation open
  but smaller than those figures, `earlier` is `false`. The service's tick reads it from the same ledger read
  as `parts`. Case 8 of spec 367 AC-1 becomes:
  - given any part has no open reservation and `earlier` is `false`, then
    wait, reason `not deployed`;
  - otherwise, given any part's open reservation is in the scale state
    `down`, then wait, reason `scaled down`.

  So, given a ledger whose only console reservation is the earlier one and
  the other facts of case 11, the decision is a deploy. Every other case, and
  the order of the cases, is as spec 367 AC-1 gives it.
- AC-2. **A deploy re-books the earlier reservation.** A new function
  `rebookSpend(ctx, fromId, requests)` in `tools/scheduler/src/aws/ledger.ts`
  takes the id of an open reservation and a list of `ReserveRequest`s. Under
  the ledger's lock:
  - given the reservation `fromId` is not open, or a request fails
    `reserveSpend`'s validation, or the requests' `expected_monthly_usd` sum,
    rounded to the cent, is more than the reservation's `expected_monthly_usd`,
    then it returns `{ ok: false, reason }` and writes nothing;
  - otherwise it makes one ledger write. The write sets the reservation's
    `released_at` to now and appends one reservation for each request, as
    `reserveSpend` writes one (a fresh id, `at` now, a `scale` at state `up`
    when the request has one). It returns `{ ok: true, ids }` in the
    requests' order.

  After a successful write it records the `aws.reserve` events
  `releaseSpend` and `reserveSpend` record (outcome `released` for `fromId`,
  `reserved` for each new id). It then refreshes the forecast as they do.
  It never checks the cap, records no `refused` event and sends no funds
  request: it creates no resource and leaves the reserved total as it was.

  `deployConsole` uses it. Given the earlier reservation is open at the start
  and the parts with no open reservation have figures summing, rounded to the
  cent, to at most the earlier reservation's `expected_monthly_usd`:
  - it calls `reserveSpend` for none of them;
  - at the point where it releases the earlier reservation today (just before
    `cloudformation deploy`, spec 322 AC-2), it calls `rebookSpend` with the
    earlier reservation's id and those parts' requests (what, figure, `why`,
    `by: "console deploy"` and, for a part with a fixed id, its scale
    descriptor, as the reserving loop builds them). With no part missing it
    releases the earlier reservation as today;
  - given `rebookSpend` refuses or throws, the deploy throws before the
    launch, with the ledger as it was;
  - the re-booked parts count as reserved by this run for `deployStack`'s
    rule (a first create that leaves no stack or a `ROLLBACK_COMPLETE` one
    releases them). The distribution's descriptor is attached after the
    launch, as today.

  Given no earlier reservation is open, or the missing parts cost more than
  it, the deploy reserves as today (spec 140 AC-3 and AC-4, spec 322).
- AC-3. **Every deploy writes the deploy record.** `deployConsole` reads its
  source first, before the secret check and before any `aws` call or
  reservation. Given the source is `null`, it throws. The message says that
  the deploy is refused because the checkout has uncommitted changes under
  console/, or no git commit, and that committing them and deploying again
  records the deploy. Nothing is reserved or released, no `aws` command
  runs, and the deploy record is left as it was. Given a source, the deploy
  runs on as spec 324 AC-1 gives (the earlier record removed once
  `cloudformation deploy` has succeeded, the record written at the end). So
  every deploy that runs to its end, from `console deploy` or from the
  service, writes `{ commit, console_tree, deployed_at }`. The line "the
  deployed commit is not recorded" is no longer printed.
- AC-4. **A failed automatic deploy is reported once.** Given an attempt ends
  with outcome `failed`, `rolled-back` or `check-failed`, then:
  - given its `attempts` is 1, the service appends one finding, under spec
    367 AC-4's envelope, with that criterion's `what`, `where` and
    `noticed_how`. Its `evidence` is the state's `reason` and then one
    sentence on what follows. For `failed` with fewer than 3 attempts, it
    says that the service tries the same console tree again 30 minutes after
    the attempt started, at most 3 attempts in all, that every attempt is in
    the service log as `kind: console-deploy`, and that no further finding is
    appended for this tree. For `rolled-back` and `check-failed`, it says
    that this tree is not taken up again and that the next change to `main`'s
    console/ is;
  - given its `attempts` is 2 or more, no finding is appended, because the
    first attempt's finding has reported this tree.

  A state found `running` by a new process (spec 367 AC-5, reason
  `interrupted`) follows the same rule. No notification is sent, as before.
  The API key is in no finding.
- AC-5. **The README says so.** The console section of `tools/README.md`
  says that a deploy which finds the earlier single reservation re-books it
  as the three parts at the same expected cost, without a cap check, and
  that the service deploys on such a ledger too. It says that a deploy with
  uncommitted changes under console/ is refused, so every deploy records its
  commit. It says that a failed automatic deploy is one finding, on its
  first attempt, naming the retries that follow. The sentences these replace
  go: "one made with uncommitted changes under console/ records none", "a
  part of the console is not reserved", and the account of the finding
  after 3 failures.

## 4. Design notes (agent's calls)

**Why the record was missing** *(investigation)*. The issue offers two
causes: `console deploy` never ran since spec 324, or it does not write the
record. It is the first. `deployConsole` writes the record, and spec 324's
test of that passes on `main`. But nothing ran it: the hand command was
never run after 2026-12-05, and the service's step was blocked by case 8
(section 1). The fix is therefore AC-1 and AC-2, which let the existing
step run. AC-3 closes the remaining gap, a deploy that completes without a
record.

**Re-book, do not reserve twice** *(agent's call, ADR 0054)*. Treating the
earlier reservation as reserved while still reserving the parts beside it
would call `reserveSpend` from an automatic deploy (ADR 0043 rules that
out). Near the cap it would also send a funds request on every console
change. The re-booking moves one figure to three lines summing to the same
figure, in one write, so the console is never unreserved (spec 322 AC-2) and
never counted twice.

**Refuse an unrecorded deploy** *(agent's call)*. Spec 324 let a deploy from
a dirty checkout complete without a record, and an honest record cannot be
written for it: its files are at no commit. The issue asks that every deploy
record its commit and tree. A refusal is the one way to have both: the
person deploying commits first, on any branch, and the record names that
commit (spec 324's note "trees, not ancestry" handles an unmerged branch as
behind). The service's own deploys are from a clean detached worktree, so
for them a `null` source means git failed, and the attempt fails with the
message and is reported by AC-4.

**Report the first failure** *(agent's call)*. Spec 367 appended a finding
only after the third failure. The first two retries were silent outside the
service log, which no one reads (this issue's cause stayed hidden there for
days). With the first failure reported, the filer opens an issue at once.
The finding names the retries, so none of them is silent, and later
attempts add nothing, so the failure is reported once. A rollback or a
failed check after an earlier failed attempt is in the state and the service
log, and the issue the first finding produced covers the tree.

**The first deploy after this spec.** No deploy record exists, so the first
tick after the scheduler restarts into this code deploys `main`'s console.
It has no earlier commit to roll back to, so a check that fails twice ends
as `check-failed` (spec 367's note), and AC-4 reports it.

**Marks.** In this spec's PR:
- [367-console-deploys-itself-from-main](../367-console-deploys-itself-from-main/spec.md)
  section 2 and AC-2: the re-booking (AC-2 here); AC-1: case 8 (AC-1 here);
  AC-4 and AC-5: the finding's rule (AC-4 here).
- [140-console-reserves-scalable-parts](../140-console-reserves-scalable-parts/spec.md)
  AC-3: a part missing while the earlier reservation covers it is not
  reserved with `reserveSpend` (AC-2 here); AC-4: the earlier reservation is re-booked rather than replaced after the
  parts are reserved (AC-2 here).
- [324-reflection-sees-the-deployed-console](../324-reflection-sees-the-deployed-console/spec.md)
  AC-1: a `null` source refuses the deploy (AC-3 here); AC-6: the README
  no longer says a deploy with uncommitted changes records none, it says the
  deploy is refused (AC-5 here).

## 5. Interfaces and files

- `tools/scheduler/src/aws/ledger.ts`: `rebookSpend` (AC-2).
- `tools/scheduler/src/console/deploy.ts`: the source read first and the
  refusal (AC-3); the re-booking path (AC-2).
- `tools/scheduler/src/console/auto-deploy.ts`: the `earlier` fact and case 8
  (AC-1); the finding's rule and its evidence sentence, also for the
  interrupted state (AC-4).
- `tools/README.md`: AC-5.
- `tools/scheduler/test/aws.test.ts`: the cases of `rebookSpend` (AC-2).
- `tools/scheduler/test/console.test.ts`: the test "removes the earlier record
  and says why when the source is unknown (spec 324 AC-1)" becomes the
  refusal of AC-3. The test "replaces the earlier reservation by the parts,
  and keeps it when a part is refused" changes: an earlier reservation of
  2 USD under a tight cap is now re-booked, and the refusal case keeps an
  earlier reservation smaller than the parts. The module mock of the ledger
  passes `rebookSpend` through, and the new cases of AC-2 and AC-3 are added
  (AC-2, AC-3).
- `tools/scheduler/test/console-auto-deploy.test.ts`: `base()` gains
  `earlier`, and case 8 gains its earlier-reservation cases. The tests "a
  throw gives failed ...", "two failures with an earlier record ... give
  rolled-back", "a secret passed as the API key is in no state, log line or
  finding", "none after the first and second failure, one after the third,
  none more on the same tree" and "a state found running on the first tick
  becomes failed/interrupted; a finding only at 3 attempts" assert spec
  367's finding rule and change to AC-4's. A tick on a ledger holding only
  the earlier reservation is added (AC-1, AC-4).

The searches for specs 367, 140 and 324, for the changed files and for
`not deployed` found these other tests, which need no change:
tools/scheduler/test/loop-console-auto-deploy.test.ts seeds the three parts
and asserts no finding; the tests of spec 324 AC-2 to AC-5 in
tools/scheduler/test/reflection.test.ts,
tools/scheduler/test/reflection-e2e.test.ts and
tools/scheduler/test/standing.test.ts read the record and not the deploy;
tools/scheduler/test/e2e-aws.test.ts calls `reserveSpend` and not the
deploy.

Commands, outbound calls and listeners (the security review's list):

- Commands: none added. `deployConsole` makes the `aws` calls it makes today,
  and now makes none at all when its source is `null`. The service's
  automatic deploy runs on the host from the first tick after this is built,
  because the ledger there holds the earlier reservation (ADR 0054,
  consequences). Its commands are those of spec 367 section 5.
- Outbound calls: none added. The first automatic deploy updates the running
  `panelator-console` stack with `main`'s console/, which includes the changes
  merged under console/ since 2026-12-05.
- Listeners: none added.

- Money: `rebookSpend` writes the ledger without the cap's check. It refuses
  any write that would raise the reserved total, and it is called only by
  `deployConsole`, for the console's own parts against the earlier console
  reservation.

Everything under tools/scheduler/ is a sensitive path, so the security review
runs on the implementation PR. The scheduler's configuration file and the
AWS ledger's format are read and not changed. No persistent data store is
added, moved or reclassified: the deploy record, the state and the ledger
keep their paths and classification.

## 6. Verification

`pnpm test` runs these, so CI's required `test` check carries them:

- AC-1, in `tools/scheduler/test/console-auto-deploy.test.ts`. The
  decision: `earlier: true` with no part open is a deploy; `earlier: true`
  with an open part `down` is `scaled down`; `earlier: false` with a part
  missing is `not deployed`, as is a ledger whose only console reservation is
  an earlier one smaller than the missing parts' figures (0.8 USD against 2 USD); `earlier: true` with AWS off is still `aws off`.
  A tick on a ledger holding only the earlier reservation starts one deploy
  and writes no waiting line.
- AC-2, in `tools/scheduler/test/aws.test.ts`, on the real ledger.
  `rebookSpend` of a 2 USD reservation into the three parts' requests, under
  a cap the forecast is over, gives three open reservations with their
  figures and descriptors and the earlier one released at one instant, the
  reserved total unchanged. It records one `released` and three `reserved`
  events, no `refused` event and no funds notification. It refuses, writing
  nothing, for a released or unknown id, for requests summing to more, and
  for an invalid request.
- AC-2, in `tools/scheduler/test/console.test.ts`, with the fake `aws`
  command. With the earlier reservation of 2 USD under a cap that refuses
  any new reservation, a deploy succeeds, leaves the three parts open (the
  distribution's descriptor attached) and the earlier one released, and
  writes the deploy record. A refused `describe-stacks` leaves the earlier
  reservation open and no part. A failed `cloudformation deploy` of the
  existing stack keeps the parts open. An earlier reservation smaller than
  the parts keeps spec 140's path and its refusal message.
- AC-3, in the same file. A deploy with a `null` source throws the refusal,
  makes no `aws` call (the fake records none), leaves the ledger and an
  existing deploy record as they were, and writes no credentials file.
- AC-4, in `tools/scheduler/test/console-auto-deploy.test.ts`. A first
  attempt that ends `failed` appends one finding whose evidence names the
  retry, 30 minutes and the 3 attempts. Attempts 2 and 3 failing append
  none. A `check-failed` at attempt 1 appends one that says the tree is not
  taken up again. A `rolled-back` at attempt 2 appends none. A `running`
  state with `attempts` 1 found on the first tick appends one, and with 2 or
  3 none. The API key is in no finding.

The review reads the diff for AC-5, and for `rebookSpend` being called only
from `deployConsole`.

## 7. Open decisions

None.
