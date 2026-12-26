# 0054. A console deploy re-books the earlier reservation as the three parts

Status: accepted
Date: 2026-12-26
Decided by: the spec stage of issue #2005 (agent's call: a decision with one
clearly right answer, delivery-system design section 3)
Amends: [ADR 0043](0043-scheduler-deploys-the-console-from-main.md) (the bound
"it runs only while the console's three parts are reserved").
Relates to: [spec 510](../../specs/510-console-deploy-runs-and-records/spec.md),
[spec 367](../../specs/367-console-deploys-itself-from-main/spec.md) AC-1 and
AC-2, [spec 140](../../specs/140-console-reserves-scalable-parts/spec.md) AC-4,
[spec 322](../../specs/322-console-deploy-releases-before-launch/spec.md) AC-2
and [spec 022](../../specs/022-delivery-aws-account/spec.md) AC-6.

## Context

The console running today was launched on 2026-12-05 by `console deploy` as
spec 051 first built it. That deploy booked the whole console as one
reservation of 2 USD a month, `maintainer console (CloudFront, Lambda,
DynamoDB)`. Spec 140 later split the console into three parts with scale
descriptors, and has the next `console deploy` replace the single reservation
by the parts. No `console deploy` has run since, so the ledger still holds
the single reservation and none of the parts.

ADR 0043 lets the service deploy `main`'s console only while the three parts
are reserved, so that it never launches and never reserves. With the ledger
in the earlier layout, spec 367's decision returns `wait`, reason `not
deployed`, on every tick. The service log holds that line for every commit of
`main` since spec 367 was built, there is no `console/auto-deploy.json`, and
no deploy record. The charter reflection's input therefore has
`deployed_commit` and `behind_main` `null` (issue #2005).

The hand-run command, the only way out today, does not help either. It
reserves the parts through `reserveSpend` while the earlier reservation is
still open, so for that moment the ledger counts the console twice. Spec 140
named this cost ("near the cap the parts can be refused ... though the total
does not change"). This month the forecast is over the cap (issue #1671), so
every part would be refused and become a funds request. Spec 140's way out,
`console destroy` then `console deploy`, takes the console offline and then
needs a new reservation under the same cap.

## Decision

When the earlier reservation is open and the parts a deploy lacks cost, by
their `up` figures, no more than it does, the deploy re-books it. In one
ledger write, made just before the launch (where spec 322 AC-2 releases the
earlier reservation today), the earlier reservation is released and the
missing parts are added with their scale descriptors. `reserveSpend` is not
called for them, so no cap check is made and no funds request is sent. A new
ledger function, `rebookSpend`, does this. It refuses when the reservation is
not open or when the new figures sum to more than it.

The service's automatic deploy treats an open earlier reservation as the
console being reserved only when it covers the figures of the parts with no
open reservation (the re-booking condition). It runs on such a ledger, and the deploy re-books it
the first time.

## Reasons

- **Nothing new is spent.** The parts' `up` figures sum to
  `CONSOLE_MONTHLY_USD`, the 2 USD of the earlier reservation, for the same
  stack that is already running. The ledger's reserved total, and so the
  forecast and the cap's check, stay the same as before the write.
  `reserveSpend` is the gate for "any code that creates a billable resource"
  (spec 022 AC-6), and a re-booking creates none. The design's rule, "before
  launching anything, an agent states the expected monthly cost; if it does
  not fit under what is left, it becomes a funds request", is about a launch.
  The running console's cost was stated and fitted on 2026-12-05.
- **ADR 0043's bound holds in substance.** It asked that the service never
  launch and change no expected cost. A re-booking launches nothing and
  changes no expected cost. Only the bookkeeping's layout changes, to the one
  spec 140 asked for.
- **One write keeps the console reserved throughout.** Spec 322 AC-2 asks
  that a running stack never be unreserved. Releasing and adding in one write
  under the ledger's lock means no reader sees the console unreserved, or
  counted twice.
- **The parts make the cost guard work.** The earlier reservation has no
  scale descriptor, so infra health cannot scale the console down while the
  forecast is over the cap (issue #1671). After the re-booking it can, as
  spec 140 intended.
- **The other ways need a person or money.** A hand deploy under the cap
  needs headroom for 2 USD twice. `console destroy` and a new deploy take the
  console offline and need a new reservation. Asking the maintainer for funds
  to move a figure from one line of the ledger to three is a funds request
  that no money is needed for.

## Alternatives

- **Treat the earlier reservation as reserved, and keep reserving the parts
  beside it.** Rejected: the automatic deploy would then call `reserveSpend`
  and break ADR 0043's bound. Near the cap it would also fail and send a funds
  request on every console change.
- **A one-off migration of the ledger at the service's start.** Rejected: the
  distribution's descriptor needs the stack's `DistributionId`, which only a
  deploy reads. A second writer of the ledger's layout would then have to
  agree with `deployConsole`. Doing it in the deploy keeps one writer.
- **Ask the maintainer to run `console deploy` by hand.** Rejected: the
  charter asks that no human action be needed outside product direction and
  design decisions. With the forecast over the cap, that deploy would be
  refused anyway.

## Consequences

- The first tick after spec 510 is built deploys `main`'s console. That
  deploy re-books the ledger, writes the deploy record, and updates the
  running stack with every change merged under console/ since 2026-12-05.
- From then on the console's parts are scalable, so infra health may scale
  the table or the API down while the forecast is over the cap. An automatic
  deploy then waits with reason `scaled down` (spec 367 AC-1), as designed.
- A ledger whose earlier reservation is smaller than the parts (none on the
  host today) keeps spec 140's path: the parts are reserved beside it through
  `reserveSpend`.
