# 363. The window plan keeps hits separate from demonstrated safe spend

Status: written 2026-12-21 for issue #1465 (delivery plan #1464, bottleneck).
Supersedes [289-window-plan-keeps-a-margin](../289-window-plan-keeps-a-margin/spec.md)
AC-1 and AC-3; amends its AC-4 (capacity maintenance only).
Supersedes [260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-3 and AC-4. Both specs are built (issues #1193 and #519 are closed).
This changes their requirements, not a correction of their implementation.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 7 (raw events and derived measurements), 8 (subscription-bounded
spend) and 10 (small work may hang directly from a top design);
[ADR 0041](../../docs/decisions/0041-window-capacity-is-evidence-not-an-unhit-ceiling.md)
(the local planning policy and its safety experiment);
[289](../289-window-plan-keeps-a-margin/spec.md) AC-2 (maximum-cost reservations);
[306](../306-deferred-stage-runs-on-its-fallback/spec.md) AC-1 to AC-5
(existing routing after the comparison).

## 1. Goal

Stop treating the spend of an unhit window as a measured limit. Record what
an observation proves, its date and its model mix. Keep a recent real hit as
a protective guard, but allow repeated later evidence of higher safe spend
to raise it for the mix being launched. Do not remove the margin against
cutting work already in flight.

The [week replay](replay.md) covers December 14–20, including 25 book windows,
77 recorded window-cause wait decisions and all 19 recorded session-cut
runs. Its checked-in [normalized inputs](replay-input.md) contain no live
state dependency. With maximum reservations held constant, the existing
capacity rule gates 74 of the 77 historical wait snapshots; this rule gates
43. It gates nine historically cut launch opportunities instead of seven,
and loses none of those seven protections. The 13 recorded wait snapshots
in December 20's 14:44–19:44 window all cease to be plan-gated.

These are independent historical decision snapshots, **not** predictions of
completed chains, 34 saved waits, or zero future cuts. Costs and scheduling
of work that never ran at those times are unknown. The replay reports the
unprotected cuts too. The operational targets remain spec 306's
`quota_hours < 2` (12-14 bucket: 3.58) and session cuts at or near zero over
the same seven-day measurement period, without changing models or reviews.

### Policy decisions *(agent's call)*

- A hit remains a precautionary dollar guard for seven days, including
  across a model change; there is no evidence for a price-based conversion
  between Fable and Opus. A guard is not a guarantee of available quota.
  Expired hits no longer gate. A cold book with no usable hit does not
  invent a ceiling from a successful window.
- Raising a hit needs **two distinct later unhit windows**, both above the
  hit and both compatible with the projected current mix. The largest of
  their demonstrated spends is then usable. A single higher unhit window
  is immediately recorded as safe evidence, but is not sufficient to raise
  the planning guard. This safety qualification is intentional: the
  single-window experiment in the replay loses protection for both
  December 18 cut reviews. The two-window rule does not.
- Keep the maximum of the last ten successful costs for **both** the
  candidate and each other in-flight run (289 AC-2). At 15:52Z the $11.13
  reservation covered three runs eventually reporting $3.81; that
  hindsight is not available at launch. There is no trustworthy progress
  cost in `InFlight`, and subtracting spend-so-far from a completed-cost
  estimate would invent one. With this reservation unchanged, #862's
  $53.3628714 projected total fits the new $55.526453 guard. Neither a
  median nor a guessed residual is needed to remove that wait.

## 2. Out of scope

- Stage models, fallbacks, tiers, effort, review requirements, slots and
  subscription settings. Fable's recorded model limit until December 24
  remains a real limit, not a configuration change or a permanent ban.
- Standard-tier planning, resume/conversation exemptions, cost history
  seeding/order, the lifecycle of in-flight entries, window attribution,
  or the strict greater-than launch comparison.
- Known-limit routing, parsing, reset/backoff handling, cut-run resumption,
  weekly quota forecasting, event schemas, metrics definitions or UI.
- Token-price normalization, provider usage APIs, probabilistic guarantees,
  or replacing maximum reservations with a lower quantile.
- Changing the historical spec-289 replay's facts or retroactively granting
  its cold-start book a sample. Its comparison tests retain that scenario
  with explicit typed evidence instead of anonymous numbers.

## 3. Acceptance criteria

- AC-1. Amended by [373-quota-book-checks-reported-utilisation](../373-quota-book-checks-reported-utilisation/spec.md) AC-5: a window whose spend a quota drift corrected records neither a hit nor a closed observation. **Typed, dated evidence, never replacement by value.** Given a
  rule-3 book, when Claude completions update its existing window, then
  the window accumulates reported dollars by exact model identifier as well
  as its existing total. Its capacity observations have `kind: hit | closed`,
  `window_start`, `window_end`, `observed_at`, `spent_usd`, and
  `model_spend_usd: Record<string, number> | null` (null means unknown
  attribution); a hit also names its latest limiting `run_id`. Only an actual limit on key `claude`, scope `session`,
  creates a hit. Model, weekly, unknown-scope and non-Claude limits do not.
  Given later session hits in the same window, then update that window's
  one hit to the spend and mix then, timestamped at the later observation,
  retaining the highest observed total. Equal-valued hits from different
  windows remain different observations. Given an unhit positive-spend
  window closes and the next window starts under the existing attribution
  rule, then append a separate `closed` observation, dated at its window
  end; never rewrite a hit or label this a limit. A hit window creates no
  closed observation. Empty windows create neither kind. Retain the newest
  five windows of **each kind** independently, ordered by observation time
  and window start on ties, so low unhit windows cannot evict real hits.
  Evidence stays separate even when its values are equal.

- AC-2. Amended by [380-claude-window-plan-measures-reported-utilisation](../380-claude-window-plan-measures-reported-utilisation/spec.md) AC-4: the capacity is computed, and the dollar comparison made, only when the plan has no rate or no current report from Claude. Amended by [370-pipeline-stop-runs-first](../370-pipeline-stop-runs-first/spec.md) AC-5: the additional stopper-reservation comparison includes outstanding protected dollars in both its total and projected model mix. **Recent hits, qualified by later safe evidence.** Given a launch
  that meets the existing strong-Claude planning eligibility checks, when
  `decide` computes capacity, then:
  1. Compute the candidate estimate and all other in-flight estimates
     exactly as 289 AC-2 does, excluding the request's own key and counting
     standard-tier Claude entries too. Form the **projected model mix** by
     adding those estimated dollars, grouped by decided model, to the live
     window's reported model dollars. Non-Claude dollars never enter it.
  2. Consider observations no more than seven elapsed days old at `now`,
     inclusive at the boundary, and not dated in the future. A hit is an
     initial guard `h.spent_usd`. Every hit keeps this initial guard across
     model changes; a different model's price is not a conversion factor.
  3. For each hit independently, collect retained closed observations
     from distinct windows, strictly later than that hit's `observed_at`,
     whose spend is strictly greater than the hit and whose mix is
     compatible with the projected mix under AC-3. With at least two such
     windows, its effective guard is the maximum of their spends;
     otherwise it is the original hit. A close older than a newer hit
     never overrides that newer hit, even if it is larger.
  4. Discard effective guards below twice the candidate estimate; use the
     minimum remaining effective guard as capacity. With none, do not
     defer through the window plan. With one, planning is active. Equality
     in `spent + in_flight + estimate <= capacity` launches as before.
  Given a $45 hit and only a later compatible $58 close, then retain the
  $58 evidence but plan at $45. Given a second later compatible $51 close,
  then plan at $58, not $45, $51 or their average. Given a newer $48 hit
  after both closes, then that hit contributes $48, not $58. Given only
  closed observations, then no window plan is made: their totals are lower
  bounds, not independently discovered ceilings.

- AC-3. **Mix compatibility is bounded, explicit and reversible.** Given
  two positive, fully attributed model-spend maps, when comparing them,
  then normalize each to dollar shares and use total variation distance:
  `0.5 * sum(abs(share_a[model] - share_b[model]))` over their union of
  exact model identifiers, missing shares zero. They are compatible at
  distance at most `0.20` (comparison may allow `1e-12` floating-point
  tolerance). Thus moving 20 percentage points of spend between models is
  the inclusive boundary; a pure Opus window and pure Fable window are not
  compatible. Do not merge models by family or translate by price.
  Given missing/unknown attribution, zero totals, nonfinite or negative
  entries, then the mix is not compatible and cannot support raising a
  guard; raw recent hits still protect launches. Given Fable becomes
  usable again, then decide from the launch's decided model, current spend
  and flights, not the calendar or the requested-but-limited model. An
  Opus-heavy safe window is not automatically Fable headroom. Seven days,
  five observations per kind, two corroborating windows and distance 0.20
  are local constants, not new parameters. The replay tests pin them;
  future tuning needs evidence, not a model-selection change.

- AC-4. **Migrate evidence, not guesses about anonymous numbers.** Given
  an existing numeric-capacity book (rule 2 or older), when its first
  state-changing update occurs, then under the existing lock migrate once
  to `capacity_rule: 3`. Preserve limits, backoff, costs, seeded state,
  in-flight entries and the live window's boundaries, spend and deferred
  keys. Preserve the old numeric list separately as `legacy_capacity` for
  diagnosis; never manufacture kinds, dates or mixes from its positions.
  Rebuild typed evidence from available local `run.ended` records joined
  by run id to `quota.limit` events, using the existing completion-order
  window attribution and stated session resets. Read the preceding seven
  days plus one configured session-window of look-behind to establish the
  boundary, then retain only eligible observations. Reconstruct the live
  window's model dollars consistently with that attribution; mark
  attribution unknown if it cannot be reconciled, rather than inventing
  shares. Deduplicate run ids and limit events; distinguish session scope
  from weekly/model scope; skip malformed records with a diagnostic.
  A missing historical file is a partial/empty reconstruction, not a
  reason to stop scheduling. Do not publish historical limit/deferred
  events, seed costs again, alter waiting claims, or re-observe runs into
  live spend during migration. The current update's run is not counted
  twice if its `run.ended` was already persisted before `observeRun`.
  Given an update without an explicit clock, use the wall clock for the
  reconstruction cutoff only; preserve its existing no-prune semantics.
  Log one `quota-capacity-migrated` service line with source rule, legacy
  count, rebuilt hit/closed counts and skipped-record count. Given a
  subsequent update or restart, then do not rebuild, duplicate samples,
  clear evidence or log another migration. A genuinely empty history has
  the documented cold-start limitation, not a fabricated capacity.

- AC-5. Amended by [380-claude-window-plan-measures-reported-utilisation](../380-claude-window-plan-measures-reported-utilisation/spec.md) AC-6 and AC-8: a deferral under the utilisation measure also defers for the week, and its decision, log lines and event carry the projection's figures instead of `spent` and `capacity`. Amended by [370-pipeline-stop-runs-first](../370-pipeline-stop-runs-first/spec.md) AC-5 and AC-6: priority adds a separate launch-admission hold without changing ordinary quota deferral routing or event payloads. **Leave the launch and reservation contracts intact.** Given
  capacity from AC-2, when the comparison exceeds it, then use spec 306's
  existing session route, earliest-peer-reset wait, no-session-route
  behavior, once-per-window exception, logging and event payloads unchanged.
  Given no excess, planning off, a standard-tier candidate or a non-Claude
  decided harness, then this policy does not postpone it. Real blocking
  limits still win before the comparison. The `capacity` in the decision,
  fallback note, log and `quota.deferred` event is the computed guard;
  `estimate`, `spent` and `in_flight` retain their existing meanings. No new
  event fields or kinds, and no new gate in the driver or standing runner.

- AC-6. **Replay waits and cut risk together, with no future knowledge.**
  Given the normalized historical observations and decision snapshots in
  [replay-input.md](replay-input.md), when the implemented capacity function
  and comparison are tested, then reproduce all per-window results in
  [replay.md](replay.md): 77 actual window waits, 74 gated by the prior
  capacity rule with maximum estimates, 43 gated by this rule; 19 actual
  session cuts, seven cut launch snapshots gated by the prior rule, nine
  by this rule, and no formerly protected cut snapshot admitted. Keep the
  actual cold start, standard-tier exemptions and partial-cost limitations
  visible. Pin both December 18 reviews, #862's 15:52Z comparison, the
  13 waits of December 20's 14:44–19:44 window, and the original spec-289
  learned/warm comparison boundaries. The test also demonstrates why
  removing the two-window requirement loses the two December 18 guards.
  The implement PR carries these results and limitations in its description;
  a claimed replay of complete chains or achievement of `quota_hours < 2`
  from these snapshots alone does not satisfy this criterion.

## 4. Interfaces and files

Implementation may change or add only:

- `tools/scheduler/src/quota/book.ts`: AC-1 to AC-5, the persisted book,
  one-time migration and consumption of the evidence-based guard.
- `tools/scheduler/src/quota/capacity.ts`: new shared pure observation,
  compatibility and capacity helpers, plus historical reconstruction for
  AC-1 to AC-4 if factored here. Production and replay tests use the same
  capacity selection, not two copies of the policy.
- `tools/scheduler/test/quota.test.ts`: change the spec-013/260/289 numeric
  sample, chronology, migration and preservation assertions that AC-1,
  AC-2 and AC-4 replace; retain all reservation, strict comparison,
  eligibility, event-shape and spec-306 routing assertions (AC-5).
  Use explicitly dated rule-3 hit/closed fixtures with attributed models,
  including for the historical spec-289 comparisons. Add no-hit/only-close,
  one/two corroborations, multiple and equal-valued hits, newer-hit
  precedence, filtering after promotion, 7-day and 0.20 boundaries,
  unknown mix, future evidence, model return, independent retention,
  malformed/partial-history and idempotent migration tests. Assert a
  history-backed migration plans immediately without waiting for new cuts,
  and that a current already-persisted completion is counted once.
- `tools/scheduler/test/quota-capacity-replay.test.ts`: new AC-6 regression
  and experiment assertions using the production helper.
- `tools/scheduler/test/fixtures/quota-capacity/`: normalized local fixtures
  and any replay-only helpers for AC-4 and AC-6, including a copy of the
  normalized markdown dataset as JSON if convenient. No live state paths,
  credentials or network reads during tests.
- `tools/scheduler/test/driver-1.test.ts`: AC-4/AC-5; adjust the spec-289
  numeric sample assertion and any shared fixtures to typed evidence;
  retain spec-306 routing and waiting tests. Extend with the raised-guard
  launch and the nearer-reset peer wait when the guard really is exceeded.
- `tools/scheduler/test/standing.test.ts`: AC-4/AC-5; replace the literal
  rule-2 numeric deferral fixture with typed evidence so the existing
  deferred-agent and independent-fallback assertions still test planning,
  not migration's unknown-evidence bypass.

Searches for spec 289/260 and imports/literals of book.ts, capacity_rule and
quota-capacity-reset also found runner, metrics, reflection, prompt and
end-to-end event-kind tests. Their assertions concern unchanged lifecycle,
events or routing, or use empty capacity; they require no change. No driver,
runner, event-schema, metric, stage definition or sensitive enforcement
source is to change. All implementation paths above under tools/scheduler/
are sensitive and are enumerated here, tests and fixtures included.

## 5. Verification

- CI's required `test` check runs the scheduler tests through `pnpm test`.
  Unit tests cover every AC, including unchanged maximum estimates for
  candidate and flights and failure-cost exclusion. Migration tests use
  temporary event files and a fixed clock, not the host's book.
- The replay regression is a normal test, requiring no host access. Its
  normalized observations and snapshots are checked-in inputs; expected
  weekly totals alone are not a substitute for asserting every snapshot's
  capacity and gate decision. Synthetic cases independently pin chronology,
  age, mix, two-window corroboration and the unknown-evidence boundaries.
- The implement stage reports its test results and replay table in the PR
  description. Review reads the fixtures, production helper, assertions,
  diff, description and required-check conclusions; it runs no commands.
  It checks that no later observation supports an earlier launch and that
  observed cuts are not renamed as predicted completions.
- After deployment, delivery reflection compares the same seven-day
  `quota_hours` bucket and session-scope Claude cut counts, reports
  host-sleep overlap and fallback limits separately, and checks whether
  `quota_hours < 2` and cuts at or near zero are actually attained. Existing
  event and metric definitions suffice; this spec promises no retrospective
  chain-hours saving or causally established zero-cut week. If cuts grow,
  retain that evidence for the next local policy change rather than lower
  reservations, remove reviews or change models to meet a metric.

## 6. Open decisions

None.
