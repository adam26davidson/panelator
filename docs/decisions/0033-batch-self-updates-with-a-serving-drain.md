# ADR 0033: Batch self-updates and keep a serving lane while writing stages finish

Status: accepted 2026-12-20, agent's call for issue #1409.
Parent: docs/delivery-system-design.md
Applies through: [spec 345](../../specs/345-batched-scheduler-self-restarts/spec.md).

## Context

The scheduler fast-forwards its own checkout and currently treats every change
under tools/scheduler/ or agents/ as an immediate global admission stop. Spec
170 made each chain stop after one step, but one long implement or fix step
still holds every other chain's ready review or merge. Issue #1409 reports
28 restarts and about 200 minutes between first handoff and restart in a day.

The loader audit in spec 345 finds both startup snapshots and per-use readers
under agents/. Stage/standing prompts are startup snapshots, while profile
instructions and review criteria are resolved per run, but profiles also take
part in startup credential checks. Broadly excluding profiles from restart
based on the per-run reader would miss that second role.

## Decision

Use a small, reversible coordinator admission policy, not runner takeover:

1. Exclude only tools/scheduler/test/ from the existing restart predicate.
   All agents/ and unknown scheduler paths remain relevant.
2. An ordinary batch first becomes eligible for a naturally idle restart
   after four hours. Until then keep serving normally, even if briefly idle.
   Its fixed six-hour deadline cannot be moved by another merge.
3. At six hours, fence new writing/model-preparation steps and standing wakes.
   Continue existing claims' verify, normal/security review and merge while
   already admitted non-serving steps finish. Then fully drain the remaining
   serving steps and restart once.
4. A relevant stops-pipeline update, or unknown urgency, begins full graceful
   drain immediately. No update kills an admitted run.
5. Downtime starts at the first admission fence, not at update detection.
   Log selective handoffs as well as full handoffs so the observed interval
   is not made smaller by a reporting change.

Four hours caps ordinary restart frequency at about six per day even if idle
boundaries are frequent. Six hours allows another two hours to find a natural
idle boundary without indefinitely deferring a busy scheduler's update. These
are operational scheduling constants, not a new product promise or maintainer
parameter. Total retirement also includes the finite already-admitted work at
the two fences, existing I/O/cleanup and process restart. Spec 345 makes that
bound explicit rather than promising a completed restart within six hours.

## Alternatives weighed

- **Only exclude tests.** Safe and useful, but most scheduler/agent merges
  still drain immediately; it does not address the long-stage coupling.
- **Batch then use the old all-or-nothing drain.** Smallest change, but a
  deadline would still freeze ready reviews behind another implement. The
  serving lane removes that coupling without letting new writing stages
  extend retirement forever.
- **Restart at natural idle with no deadline.** Can run old code indefinitely
  on a busy pipeline. Restarting at every brief idle boundary also fails to
  batch a steady stream of small merges; hence the minimum window.
- **New process adopts live stages.** A transient scope is not a durable
  worker protocol. The parent still owns pipes, watchdogs, adapter judgement,
  quota/findings writes and the transition. Correct adoption needs durable
  completion publication, ownership fencing and crash recovery for both chain
  and standing runs. That major runner redesign is unnecessary for this local
  bottleneck and would add risk to the no-duplicate/no-kill protections.
- **Hot-reload all agents files.** Requires transactional validation across
  stages, profiles, credentials, actions and parameters. Keep the existing
  startup/per-use distinction instead of changing authority as a side effect.

## Consequences

Ordinary ready reviews and merges are not held behind writing stages solely
for a self-update. Full drain may still wait for a bounded review, and urgent
fixes deliberately retain the immediate full drain. Fenced writing work may
wait while the serving lane finishes; it loses no attempt or failure budget.
The existing global restart-downtime interval conservatively discounts some
useful serving work, just as spec 104 already discounts active work.

This policy reduces restart frequency and global holds, but cannot guarantee
less than 30 aggregate handoff minutes for every possible workload without
killing or migrating live runs. The production target remains visible and
unchanged; both selective and full drain intervals are recorded for judgement.
No protected design statement, review requirement or metric definition changes.
