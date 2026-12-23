# 289. The window plan keeps a margin against the smallest recent capacity

Status: written 2026-12-18 for issue #1193, part 3 of the strong-tier spend
per merged issue design. A spec derived from its parent needs no maintainer
approval (delivery-system design section 11). Amends
[013-quota-planning](../013-quota-planning/spec.md) AC-8 and
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-2 (capacity, sample count and estimates, AC-1 and AC-2 here) and AC-4
(planning after the first new sample, AC-3 here). Both are built: issues
#24 and #519 are closed, so the marks are plain. This is not a correction:
it changes the earlier criteria's median and two-sample rules.
Class: tooling. Domain: automation.
Parent: docs/designs/strong-tier-spend-per-merged-issue.md
Derives from: [strong-tier spend per merged issue](../../docs/designs/strong-tier-spend-per-merged-issue.md)
section 2 (window planning) and section 4 part 3;
[delivery-system design](../../docs/delivery-system-design.md) section 8
(token spend is bounded by the maintainer's subscriptions);
[013-quota-planning](../013-quota-planning/spec.md) AC-8 (the window plan);
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-1 to AC-4 and AC-9 (in-flight accounting, sample maintenance and events).

## 1. Goal

A strong-tier launch plans against the smallest credible recent window,
from the first sample, with a reservation large enough for the most expensive
of its stage and model's last ten successful runs. The same estimate applies
to the runs in flight. A second, larger sample must not make a launch that
would overfill the smaller window permissible.

The [four-window replay](replay.md) records the source events, decisions,
margin cost and limits of the counterfactual. With a valid $40.607648 sample
available, the changed rule leaves the recorded admitted work below that
capacity in all four windows; the six-run replay has no capacity crossing
at the two historical session limits. This is a replay of recorded costs,
not proof of the unobserved completion costs of failed runs.

**Cold start is not retrospectively protected.** The actual book discarded
its samples at 2026-12-14T05:58:55.825Z. The first three cuts supplied the
first new sample; planning from one sample cannot prevent those cuts.
The cold replay prevents the second group from launching, not the first.
The issue's unqualified request that none of the six would have been cut
cannot hold for that actual empty book while preserving the sample reset.
No capacity is invented, no future sample is used in production, and no
historical failure is relabelled to make the measure pass.

### Estimate decision *(agent's call)*

Use the **maximum**, not the median, of the existing last ten `ok` costs
per stage and decided model. A median reserves too little for about half
the runs; multiple simultaneous runs can all exceed it. In the replay,
minimum capacity with median estimates still admits $42.398445 against
$40.607648 in the 22:40 window. Maximum estimates reduce that to
$38.087252. The 03:40 window's first deferral moves from the historical
04:24:47 at $40.448026 spent to the replay opportunity at 04:08:21 at
$33.596706 spent. This costs $7.010942 of headroom at that first deferral
instead of $0.159622. Those differences are headroom, not all wasted quota:
admitted runs still spend from it.

This is a small, reversible local policy, not a model or tier decision.
There is no new quantile, multiplier, parameter, cost history or book
schema. The maximum falls when the outlier leaves the last ten successful
runs. It is an empirical reservation, not an upper bound on a future run;
newly expensive runs, unknown histories, the maintainer's concurrent use,
standard-tier work and launches exempt from planning can still meet a limit.

## 2. Out of scope

- Changing the cost, context, model, tier or number of stages, slots, reviews,
  plans or rescues. The parent's other children own reductions in run cost.
- Weekly limits (they state no session window to plan), model-limit fallback,
  resume eligibility, cut-session resumption and conversation-turn gating.
  Existing routing, including newer non-Claude fallbacks, stays unchanged.
- Planning standard-tier launches, inventing estimates for stages or models
  with no successful costs, retaining pre-spec-260 invalid capacity samples,
  or deriving capacity from a provider API or tokens instead of dollars.
- Changing the five-sample retention, window attribution, locking,
  in-flight entry lifecycle, or the rule that a window closed without a
  session limit replaces only the lowest capacity sample when above it.
- A new metric definition, event kind, console UI or parameter.

## 3. Acceptance criteria

- AC-1. Superseded by [363-window-capacity-keeps-its-evidence](../363-window-capacity-keeps-its-evidence/spec.md) AC-2: **One credible sample, lowest capacity.** Given a strong-tier launch
  whose decided harness is Claude, planning enabled, a live book window,
  a nonempty cost history for its stage and decided model, and its
  `<what>|<stage>` not already deferred in that window, when `decide`
  evaluates it, then it first computes the estimate of AC-2, discards
  capacity samples strictly below twice that estimate, and, if at least
  **one** sample remains, uses the **minimum** of those remaining samples
  as `capacity`. The comparison is still
  `window.spent_usd + in_flight + estimate > capacity` (strictly greater;
  equality starts). Given no remaining sample, then this window plan does
  not defer the launch. For example, with estimate $4, samples $7, $40.61
  and $49.13 give capacity $40.61, not $44.87; a sample of exactly $8
  survives the filter. With $35 spent, no other runs and estimate $6,
  a lone $40.61 sample defers, whereas the old two-sample rule did not.

- AC-2. Amended by [370-pipeline-stop-runs-first](../370-pipeline-stop-runs-first/spec.md) AC-4 and AC-5: the same estimates also protect outstanding stopper invocations not already counted in flight. **Reserve a recent high cost for each run.** Given the existing
  `costs[stage|model]` list of at most the last ten successful numeric costs,
  when a launch estimate or an in-flight estimate is needed for AC-1, then
  its estimate is the maximum of that list. Failed runs are not added;
  histories for different stages or models are not combined. The candidate
  with no history remains unplanned; an in-flight entry with no history
  contributes 0, as before. Every other Claude in-flight entry counts,
  standard tier included; the request's own key is excluded. Given a
  history with nine $1 runs and one $4 run, then its estimate is $4, not
  $1; after ten later $1 successes it is $1. Given $32 spent, capacity
  $40.61, another entry estimated at $4 and a candidate estimated at $5,
  then $41 > $40.61 defers; using their $1 medians would have launched.
  Seeding and normal observation retain the existing last-ten list and
  its ordering, not a stored maximum that could fail to age out.

- AC-3. Superseded by [363-window-capacity-keeps-its-evidence](../363-window-capacity-keeps-its-evidence/spec.md) AC-4: **No second learning blackout.** Given a book written under spec
  260's `capacity_rule: 2`, when this change first updates it, then all
  valid capacity samples, costs and other book state are retained and no
  capacity reset is logged. Given a pre-rule-2 book, then spec 260 AC-4
  still drops its old samples once and writes rule 2; given the first new
  eligible sample after that reset, then AC-1 can defer immediately without
  waiting for a second. Given no sample, then it does not defer. Neither
  reading rule-2 books nor adopting the new comparison bumps the book's
  rule version or clears samples again.

- AC-4. Amended by [380-claude-window-plan-measures-reported-utilisation](../380-claude-window-plan-measures-reported-utilisation/spec.md) AC-5, AC-6 and AC-8: under the utilisation measure the deferral waits to the reported reset of the five-hour window or of the week, keeps its once-per-window key in the book's `claude_usage`, and its decision, log line and event carry the projection's figures. Amended by [370-pipeline-stop-runs-first](../370-pipeline-stop-runs-first/spec.md) AC-6: the additional stopper-reservation hold is separate from ordinary window deferral and consumes no deferred key or quota event. Amended by [363-window-capacity-keeps-its-evidence](../363-window-capacity-keeps-its-evidence/spec.md) AC-2: unhit windows remain separate lower-bound observations and raise a hit guard only with later mix-compatible corroboration. Amended by [306-deferred-stage-runs-on-its-fallback](../306-deferred-stage-runs-on-its-fallback/spec.md) AC-1: a launch the plan would defer runs on the model a known session limit would move it to, and is deferred as below only when that routing gives none (AC-3 there).
  **Preserve the launch contract and recovery from low samples.**
  Given a launch eligible under AC-1 and AC-2 whose total exceeds capacity,
  when it is deferred, then it waits to the existing window end and records
  the same deferred key once per stage of an issue or agent per window.
  Given that key is checked again in the same window, planning off through
  `quota.plan_windows`, a standard-tier candidate, or a decided non-Claude
  harness, then this plan does not defer it. Known blocking limits still
  apply before this check. `quota.session_window` and both parameters'
  defaults and locked/auto semantics stay unchanged. `LaunchDecision`,
  the reason and `quota-defer` log retain their shape; `estimate`,
  `in_flight` and `capacity` contain AC-1/AC-2's numbers. Each wait still
  emits exactly one `quota.deferred` with the existing issue or agent
  envelope and payload fields `key`, `scope`, `resets_at`, `stage`, `model`,
  `cause`, and, for cause `window`, `estimate`, `spent`, `in_flight`,
  `capacity`; no fields are added or removed. Given a window closed without
  a session limit above the lowest sample, then spec 260 AC-3 still replaces
  just that sample, preserving chronological retention. With a lone $20
  sample and such a window at $25, the next window uses $25, not $20.

- AC-5. **Pin the measured margin, without claiming future knowledge.**
  Given the event-derived snapshots and launch opportunities described in
  [the replay](replay.md), when the changed launch comparison is tested,
  then it reproduces the first-deferral figures for the learned 22:40 and
  03:40 windows and the warm 17:40 window. The tests distinguish the warm
  $40.607648 sample scenario from the actual empty-book scenario, in which
  the 17:40 window has no planned deferral. No test pretends that the first
  sample existed before the three runs that supplied it. The once-per-key
  exception is not exercised as an early retry by this replay: a deferred
  chain waits to reset, so its later same-window runs are not launched.

## 4. Interfaces and files

Implementation may change only:

- `tools/scheduler/src/quota/book.ts`: `decide` and its estimate helper or
  constants for AC-1/AC-2; retain the persisted rule-2 book and migration
  semantics of AC-3. No driver, runner or event-schema change is needed.
- `tools/scheduler/test/quota.test.ts`: AC-1 to AC-5. Amend the spec-013
  sampling/deferral tests and the spec-260 in-flight, old-sample migration
  and deferred-event tests. The shared `plannedBook` fixture currently
  creates a successful review costing $45 to build window spend; under a
  maximum estimate that disables its own $45 sample via the twice-estimate
  filter. Separate spend-building histories from the stage/model under
  test (or provide its full controlled ten-run history), so these tests
  still exercise in-flight comparison rather than accidentally bypass it.
  Add explicit min-versus-median capacity, one/zero eligible sample, filter
  boundary, strict comparison boundary, maximum-versus-median candidate and
  in-flight, failed-cost exclusion, model separation, rolling-ten age-out,
  rule-2 preservation and first-post-reset sample assertions. Inline compact
  replay snapshots here; tests need no live state or credentials.
- `tools/scheduler/test/driver-1.test.ts`: AC-1, AC-3, AC-4 and AC-5. Extend
  the existing spec-013 AC-8 deferral test to demonstrate one eligible sample
  and unequal successful plan costs; assert no harness launch, the same
  postponed window end, new numeric estimates, exactly one window-cause
  `quota.deferred` with unchanged fields, and the once-per-window exception.
  Add a `quota.plan_windows: false` launch assertion through the parameter
  store with an otherwise defer-worthy book. Retain the standard-tier and
  cut-resume tests' existing contracts.

Test search covered spec 013 and spec 260 references, AC-8, AC-2 and AC-4,
quota/book imports, capacity-rule and deferral literals, both test/spec
filename patterns and other packages' tests. The other importing tests in
tools/scheduler/test/e2e-8.test.ts exercise blocked launches/fallbacks, not
capacity planning; their expectations remain valid. Event-kind, runner,
standing-run and reflection tests assert unchanged accounting or event
contracts and need no changes. All three listed implementation files are
sensitive under tools/scheduler/; no broader sensitive directory is listed.

## 5. Verification

- Run the two named test files while implementing, then the repository's
  required test command (`pnpm test:affected`, which prints the selected
  mode and reason). For a documentation-only spec PR run `pnpm test:docs`.
  The scope of the build is the three section-4 files.
- Mutation checks: the new tests must fail if capacity returns to the
  median, the minimum count returns to two, either estimate returns to the
  median, rule-2 samples are reset, or equality at either boundary changes.
  Existing once-per-window, standard-tier, parameter-off, sample-replacement
  and event-payload assertions still pass.
- After deploy, record a week with Fable available: for every session-scope
  `quota.limit`, join `run.ended` with outcome `failed` in the following
  inclusive five minutes, excluding the limit event's own `run_id`.
  Deduplicate affected run ids across overlapping limit events. The target
  is zero other failed runs. Weekly/model limits are not session limits.
  Count bootstrap and unknown-history collisions rather than hiding them;
  report the available samples and cost histories when any occur. This is
  the parent's measure, not a new metric or a guarantee about unseen costs.
- Inspect `quota.deferred` window events: their capacity is the lowest
  eligible sample and their three cost terms satisfy the strict comparison.
  Record `capacity - spent` at each window's first planned deferral beside
  final window spend to distinguish reserved headroom from quota left
  unused. The replay's learned-window first-deferral headroom is $14.246175
  (22:40) and $7.010942 (03:40); the warm 17:40 case is $4.625422.

## 6. Open decisions

None.
