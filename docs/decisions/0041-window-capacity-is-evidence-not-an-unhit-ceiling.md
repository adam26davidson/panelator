# ADR 0041: Window capacity is evidence, not an unhit ceiling

Date: 2026-12-21
Status: accepted *(agent's call)*
Issue: #1465
Carried by: [spec 363](../../specs/363-window-capacity-keeps-its-evidence/spec.md)
Parent: [delivery-system design](../delivery-system-design.md), sections 7 and 8

## Context

The numeric `capacity` array in tools/scheduler/src/quota/book.ts no longer
records just limits. A window that closes without a limit overwrites the
lowest number. Spec 289 then uses the minimum of these five numbers. Dates,
provenance and model mix are lost, so an old demonstrated lower bound acts
as today's ceiling. On December 20 this delayed six reviews despite no
Claude session hit since December 18. This is a local scheduling policy,
not a decision about subscription spend, model choice, slots or review.

Dollars are not provider quota units. Fable-heavy and Opus-heavy windows
cannot safely be equated by token price. Nor is an unhit window proof that
the next window can reach the same spend. The earlier guard exists because
cut runs consume work; it must not be discarded just to remove waits.

## Decision

Keep typed, timestamped hits and closed-window lower bounds, five windows
of each kind, independently. Retain model-dollar attribution and a
seven-day observation horizon. Rebuild attributable evidence on migration
from the local run and limit records rather than pretending anonymous
numbers have a kind or a date.

For each real recent hit, keep its original spend as a precautionary guard.
Raise it to a higher observed safe spend only after two distinct later
closed windows above it, both matching the launch's projected mix within
20 percentage points of total variation in model-dollar shares. Use the
largest of those corroborating lower bounds, then the minimum effective
hit guard passing the existing twice-estimate filter. A newer hit cannot
be overridden by an older close. Closed windows alone supply no ceiling.

The original hit guard stays across a model change for at most seven days:
it is a protective heuristic, not a conversion between models or a promise
that the new mix has that allowance. Only corroborating closed evidence
that matches the current projected mix raises it. Projected mix includes
the decided candidate and every other Claude run in flight. Unknown
attribution never supports a promotion. This chooses a bounded,
conservative fallback over immediately switching planning off whenever a
model becomes unavailable or returns.

Keep the maximum of the existing last ten successful costs for both
candidate and flights. There is no reliable partial-spend/progress signal
in the in-flight book. Leave actual-limit routing, fallbacks and waits to
spec 306 unchanged.

## Evidence and alternatives

The [week snapshot replay](../../specs/363-window-capacity-keeps-its-evidence/replay.md)
contains all 77 historical window waits and 19 session-cut runs of December
14–20, plus normalized inputs checked into the spec directory.

- **Keep the numeric minimum:** retains the defect: an unhit window is
  treated as an upper bound and no evidence explains which number to age.
- **Immediately raise each old hit from one later higher unhit window:**
  removes more waits, but loses the comparison's protection for both Opus
  reviews actually cut at 04:45Z on December 18. The December 17 unhit
  $48.84 window is not sufficient evidence to dismiss the older low hit.
- **Require two corroborating windows (chosen):** with maximum estimates,
  gates 43 of the historical wait snapshots versus 74 under the old
  capacity rule, and nine historically cut launch snapshots versus seven.
  None of the seven protections is lost. All 13 recorded waits in December
  20's 14:44–19:44 window cease to be plan-gated, including #862 at its
  unchanged $53.36 total. The effective guard there is $55.53: the $58.32
  close is safe evidence, not an unconditional new ceiling.
- **Discard every hit on a mix change:** leaves a learning blackout just
  when the provider's effective dollar allowance is least known. Prefer
  retaining a dated protective guard while new compatible evidence grows.
- **Median or estimated residual in flight:** unnecessary for the six
  reviews; weaker protection against simultaneous costly runs. The
  eventual $3.81 cost of the $11.13 reservation is hindsight, not progress
  available at launch.

## Consequences

The two-window check deliberately leaves some waits and can delay learning
a larger allowance. Hits and lower bounds expire; a genuinely cold book
still cannot prevent its first cuts, and standard-tier candidates remain
unplanned. Exact model identifiers and explicit constants keep the policy
reversible without changing stage definitions or adding parameters.

The replay is of independent recorded decisions, not a causal simulation
of chains. It does not show that the other ten historically cut runs would
finish or that `quota_hours < 2` is already met. Keep the observed cuts,
unknown completion costs, host sleep and fallback limits visible, and judge
the operational targets after deployment. No protected maintainer decision
is changed.
