# Plan the product week, not a full set of slots

Status: delivery design proposed for review on 2026-12-28. The maintainer chose product-first delivery and Anthropic as the initial planning clock in the interactive discussion. This is not a scheduler-logged answer or an amendment to a protected decision. No live setting changes on merge.
Parent: docs/delivery-system-design.md
Derives from: [charter](../charter.md), [delivery design](../delivery-system-design.md) §§3–10, [product milestones](../product-spec.md#12-milestones), [ordered v0 work](product-v0-build.md), [reported quota](quota-from-reported-usage.md), [metrics and reflection](metrics-reflection.md) and [design filing](../../specs/031-design-files-children/spec.md).

## 1. What a good week looks like

A person can do something with Panelator that they could not do last week, and we can show it. A useful answer to “where are we?” names the capability, what proved it, what is still missing, and the next decision. A merge, closed issue, written spec or busy slot alone proves none of these.

The delivery system started by building itself. Now favour product work, including its integration, reliability, accessibility, security and verification. Keep the existing safety, review, authority, hardware, quota and recovery gates. No deadline, cost saving or goal grants an exception. The maintainer owns direction, milestone order, major trade-offs, overrides and pauses. Planners choose execution order and scope **within** that direction. Apply §3 for new decisions and §5 for protected changes; never infer approval from a forecast. A change to a protected rule needs its own logged answer before implementation.

Keep one design so dependencies between the five parts below are enforceable by sibling `after:` links. This is delivery work, not a new product milestone. No new issue queue, scheduler, model provider or long-running planning service. Use existing issue, standing-agent, parameter, event, metric, quota and console paths. The current scheduler must keep delivering the product without waiting for any child here.

### First product plan: prove the milestone 4 screen

Snapshot at `1c8c1f90`, GitHub issues checked 2026-12-28. Recheck before selection. [Delivery report #2175](https://github.com/adam26davidson/panelator/issues/2175) counted 51 product and 185 system merges against a system share setting of 0.5. That is neither measured spend nor evidence that a parameter change alone will help. There is a blocked dependency chain.

| Order | User outcome and proof | Starting point |
| --- | --- | --- |
| First commitment candidate | Text in the three fonts scrolls and fades on the board as specified. Require implementation and the applicable [spec 375](../../specs/375-firmware-fonts-and-host-animations/spec.md) checks, not just a retry. | [#907](https://github.com/adam26davidson/panelator/issues/907) open, abandoned; PR #1634 closed. The findings filer owns re-triage. [Spec 545](../../specs/545-filer-retry-waits-for-issues/spec.md) records deferral on 2026-12-23 for #1644 and #1627. At the next eligible review (2026-12-30 on that record), check both fixes against the last board-run failure. If justified and within bounds, retry #907 itself, with `blocked_by` for any remaining named open prerequisites. |
| Next independent branches once #907 lands | Configure plain text with font, colour, alignment and scrolling; separately demonstrate storage, logs and overrun handling. Require widget goldens and firmware checks respectively. | #915 waits on #907, #910, #914; #909 on #906, #908, #907. All those predecessors other than #907 were closed. Check overlap before running together. |
| Integration target | Apply a clock, scrolling text and animated image together. Verify the editor-to-device journey separately from the automated backend push. | #917 waits on #915, #909, #916 and #911; the last two were closed. Require the authorised HIL run, reference frames, interpreter load with five extra layers, published widget costs and dev-log evidence specified in the v0 design. |

Do not commit all three rows just because they fit on a page. Before the first weekly cut, refresh issue/PR and gate evidence, estimate remaining work against available windows, commit only the feasible prefix and mark the rest forecast or blocked. If #907 cannot move, select an independent verified gap from the same milestone or report the gap in eligible work. Do not spend the difference creating process work. No marketplace, feeds or change of release order in this goal. [Rig status](../../hardware/status.yaml) last records USB only. Software frame evidence is not optical validation; keep the latter unverified. Only the HIL workflow touches the device.

## 2. A rolling product plan

Maintain a versioned 12-week view over the existing product spec and design tree, not a competing list of requirements. Start with milestone 4 above, then milestone 5 release prerequisites (including safe updates, hosted operation and onboarding) in the established order. Forecast later milestones only when evidence puts them in range. Leave unknown dates unknown. Map milestone → user capability → four-week objective → weekly goal → existing work and evidence. Many issues can support one goal and a shared prerequisite can support several. Count work and evidence once.

For each capability keep a stable ID, parent, user-visible outcome, current gaps, source revision, acceptance checks and evidence pointers (commit, run, artefact or documented observation, scope and date). Distinguish planned, implemented, verified, regressed, blocked and unknown. Show conflicting or stale evidence. A failed later check reopens the gap without rewriting historical reports. Separate simulator, firmware frame and optical claims. Do not infer completion from a directory, closed-as-not-planned issue, or a spec-only merge.

A plan revision records its predecessor, as-of time, input revisions, horizon, clock and window, ranked goals, reason and explicit exclusions. Each goal has an owner, priority (must/should/could), commitment or forecast, immutable original checks, dependencies, work links, capacity range by pool, confidence with reasons, blocker and next action. Revisions append a scope/priority diff with author and reason. A cut, split or deferral is not a success against the original. Carry unfinished work under the same identity with remaining scope and cost. At close report verified, partial, missed, cancelled and unevaluable separately; preserve the original denominator and record late evidence separately. A verifier checks evidence, not the planner's assertion. Qualitative judgements identify their source.

An abandoned critical-path dependency stays in the plan even when independent work replaces it for the week. Carry its owner, last failure and triage evidence, retries used, next action and re-evaluation condition or due date across cuts. For #907 keep #915 and #909 visibly dependent on the missing capability. Refresh on changed evidence; respect the filer's seven-day re-offer rule and two-retry limit (a waiting retry counts). Follow a recorded replacement; a label change or closure alone is not proof.

If the next eligible review passes without progress or retries are exhausted, flag the blocker once for the next delivery reflection with the evidence and decision needed. Keep that escalation visible; do not repeat it for unchanged evidence. The filer retains re-triage authority; a suspected design flaw takes the existing spec and question-check path. Only decisions under §3 of the parent design reach the maintainer for action. No planner retry, duplicate issue, label change or reset of bounds.

### Who plans when

| Trigger | Inputs and decision | Output and limits |
| --- | --- | --- |
| Every four completed planning weeks, including an initial seed | Review direction, capabilities, delivery history, forecast errors, hardware and external dependencies. | Refresh 12 weeks; detail the first four, ranges and risks further out. Surface decisions early. Never reorder protected milestones. |
| Primary weekly boundary | Close the old report first. Consider work in progress, historical end-to-end costs including failures, future resets, quality gates and capacity uncertainty. | A small feasible set of commitments, ranked stretch work, exclusions and evidence needed. Reduce scope rather than assume perfect throughput. |
| Every 24 hours | Compare new evidence, critical path, eligible work, blocking time and remaining spend with commitments. | A 24–72 hour order, yesterday's result, risks, next action and changes. No change is a valid result. Do not regenerate the roadmap. |
| Material change | Primary goal achieved early, critical dependency changes, hardware becomes available, material capacity or failure shock, no relevant eligible work, or maintainer direction. | Coalesce by goal and cause, rate-limit and replan affected scope only. Record before/after, reason and displaced work. Never trigger on the planner's own housekeeping. |
| Each scheduler tick | Last accepted plan and current eligibility. | Deterministic work selection, no LLM. Evidence updates need not wait for a planning call. |

Use standing profiles or shared prompts with distinct bounded responsibilities. At coincident boundaries close, refresh strategy if due, then plan once; suppress redundant daily work. Skip an unchanged daily model call after a cheap input comparison. Reuse an existing issue before proposing a missing one through normal validated intake. No self-assignment, direct label bypass, new authority, or automatic issue per plan item. Plans cannot modify their own budget or cadence. Validate structured output against known IDs and allowed actions; reject stale writes, cycles and invented evidence. On failure retain the last accepted plan with its age, fall back to normal scheduling on expiry and never block delivery for a planner outage.

### One calendar, independent balances

`planning.week_provider` is a maintainer-selectable parameter, initially `anthropic`, also `openai`. Select the subscription's reported **weekly** reset, not a five-hour or model-only reset, the current stage's vendor, local Monday or a hard-coded weekday. Use UTC instants and half-open intervals. Changing the parameter requires no code, migration or model-routing change. Display current and pending choices, effective boundary and data freshness.

* A first valid observation seeds a partial week ending at the reported next reset. Freeze that boundary for the accepted plan. A later report of the next reset is not itself a second trigger. Identify a cut by the persisted plan generation and boundary, not the number of polls. Handle restarts, duplicate events, late reports and clock corrections idempotently; audit corrections. Reconcile missed cuts once, recording unobserved gaps rather than replaying obsolete model calls.
* A switch takes effect after the current committed interval ends. Start a labelled bridge to the new provider's first confirmed reset **strictly after** that boundary. Prorate scope; a normal full-length interval counts normally, a short bridge does not count as a full week for strategy or comparisons. A tiny bridge may carry only existing work. No double commitments or retroactive scoring. Switching back before the cut cancels the pending switch.
* Example: Anthropic resets Wednesday 12:00 UTC, OpenAI Friday 18:00. Switching on Monday closes Wednesday as promised, then bridges 54 hours to Friday. An intervening OpenAI reset under an Anthropic plan changes available OpenAI capacity only. Simultaneous resets create one planning cut, never two.
* If the selected source is missing, stale or contradictory, keep the known end, mark the next cut uncertain, close elapsed commitments from available evidence and carry a provisional order without promising fresh capacity. No silent provider switch, guessed replenishment or repeated planning. Resume on trustworthy evidence. Neither a plan cut nor a provider switch resets any quota ledger, reservation or hard limit.

## 3. Budget-aware execution

A week with 100 affordable independent jobs still buys 100 if four slots finish them on day two instead of one slot on day five. Extra rebases, repeated context and retries may buy fewer. Earlier feedback, expiring short-window capacity or useful work during external waits may justify a burst. Measure both latency and total outcomes. Slots are a ceiling, not a utilisation target.

### Account before controlling

Extend the existing usage readers, window book and reservations, not a parallel balance. Keep separate provider, subscription, shared and model-specific constraints; apply every applicable limit. A provider observation covers all activity in its scope, including work outside the scheduler. Never add overlapping five-hour and weekly consumption, sum percentages across vendors, or assume a fallback is free. Attribute observed changes with uncertainty using existing run and model estimates. Show external/unattributed use and missing intervals rather than forcing allocations to sum to reported spend. Split intervals at actual reset boundaries; never infer negative spend from a reset.

The read-only baseline reports historical coverage by pool and window. The latest reading, bounded rate samples and limit events are not a usage history. Mark gaps unknown, including external-only consumption and unused capacity at reset when not observed. From the clock child onward, record sanitised observations prospectively in the existing event store (§6), including below-limit readings and intervals with no scheduler spend. Keep provider, scope, window, utilisation, reset, observation time, time available to the scheduler and validity, not raw responses. Missing readings remain gaps.

Existing hard limits always apply. `quota.plan_windows=false` takes precedence over every new policy for both providers, in auto or locked mode. While off, window forecasts are read-only: no forecast-based deferral, reservation hold, admission reduction or fallback change. Recheck at every launch, including standing work and fallback. Enabling window planning does not itself enable any trial.

For each candidate and constrained pool/window, in that window's own units:

1. Start with trustworthy remaining capacity. Deduct only **unreflected** completed use, unreported portions of in-flight commitments and unreleased reserve, once. Reconcile reservations on completion, cutoff, restart, expiry and provider reports. Record estimates separately from observations. A stopped run still costs what it consumed.
2. Forecast remaining chain cost, including review, likely fixes and verification, from comparable stages, work types and model histories. Show ranges, sample size and uncertainty. Use conservative existing bounds on sparse data. Protect finishing work before starting speculative chains; do not deduct the same forecast again as a reservation.
3. Divide usable remaining capacity by remaining useful time to that window's reset. Compare forecast launch demand with each constraint in consistent units. For comparable units the tightest rate governs. Project successive short windows only within their own weekly envelopes, including resets inside the planning week. An allowance that might renew is a forecast, not current permission.
4. Pace softly around that trajectory. Initially hold 10% of weekly capacity as a configurable timing reserve for failures, urgent requests and finishing work. Release surplus progressively as reset approaches when valuable work is ready. A justified burst borrows against the future trajectory, never a hard cap. Record the reason, expected benefit and recovery point. Do not drain capacity just to hit a target.
5. Missing telemetry never relaxes existing admission or provider fallback rules. Retain the current conservative path. Re-evaluate on relevant samples, completions, waits and resets. Bound adjustment frequency and require sustained evidence before increasing concurrency; honour a hard block immediately.

### Choose useful concurrency

Separate active AI consumption, issues in progress, and external waits (CI, builds, review queues, HIL, maintainer). Preserve existing slot-release behaviour and the host's test queue, disk, hardware and conflict constraints. Bound outstanding work as well as running models. Consider shared dependencies, touched interfaces/files, stale branches, host pressure and expected feedback value. Prefer resolving an interface before parallelising its consumers.

Choose the smallest concurrency forecast to meet commitments and use otherwise expiring useful capacity. Normal starting hypothesis: one or two active AI runs. Three or four require independent valuable work and measured headroom or a justified time benefit. Never exceed four or a lower configured ceiling. Zero new admissions is valid without setting the existing `slots` parameter to zero. A reduction drains rather than killing healthy runs. Recheck reservations atomically at launch, including standing work and fallback. Output which alternatives were rejected, the binding constraint and next evaluation. No model on this path.

## 4. Measure delivery, not activity

Classify **resource use**, not issue counts. Use mutually exclusive primary categories with separate tags for goal, provider, stage, rework, waiting and reason. Attribute feature verification to product, machinery that serves many future features to system, planning and routine reflections to planning. Keep unknown separate. Use per-pool shares and a clearly labelled common cost estimate for cross-provider comparisons where supported; never present estimates as subscription charges. Count failed, abandoned, retry, rescue and conflict work, not just merged chains. Report samples and coverage. A zero denominator is unavailable, not zero cost.

| Period | Initial allocation targets, tunable after evidence |
| --- | --- |
| Transition | 70% product including verification, 20% this programme (including its planning), 10% other maintenance. |
| Steady state | 80% product including verification, 10% delivery maintenance, 5% planning and reflection, 5% operational contingency. |

Target at most 5% for routine planning and reflection initially, **inside** the programme share during transition. Bound the new planner's own calls from its first run; on exhaustion skip optional calls and retain the last valid order subject to expiry. Until a gated investment trial, measure the combined allocation in shadow only. Only that trial may change existing reflection admission. Preserve required delivery, charter and meta-reflections and their actionable outputs even when the allocation is spent. Cut optional planning first and record exceptional spend and its reason; existing hard limits still apply.

The separate 10% pacing reserve delays availability; it is not another spending category. Charge released use once to its actual purpose. Report unused contingency separately. Exit transition when the first complete measured plan and review work reliably and the observation report is available; do not wait for console polish. Show target versus actual and why they differ. Do not reinterpret `system_work_share` (recent merges in `rankIssues`) as spend or silently overwrite locked parameters.

Prefer work that unlocks or verifies the current goal among otherwise eligible peers. Preserve existing mandates, urgency, authority, anti-starvation and dependency rules. Record exclusions, ageing and overrides. If no product work is eligible, identify the blocking edge and try bounded recovery via the existing owner. Allow necessary independent work; idle rather than generate low-value tasks. A security, integrity or delivery outage can pre-empt plans under existing rules; explain exceptional spend. Otherwise a system proposal needs evidence of recurrence, estimated cost, expected saved capacity or reduced risk, displaced product work, a review date and a success test. Defer speculative improvements. Review realised benefit before expanding automation. No issue merely because a metric moved.

### Scorecard and rollout gates

* Per week show original goals met, partial and missed with reasons, verified capabilities and regressions, time to usable outcome, blocked time, release forecast range and calibration. Show cost per verified outcome with goal mix and coverage; do not reward splitting a goal. Quality gates and regressions guard against cheap but broken delivery.
* Show remaining capacity, time exhausted before reset, **usable** surplus at reset while valuable work waited, forecast error, failed/repeated spend and coordination cost. Merges and slot occupancy diagnose, not score. Report provider windows and planning weeks separately.
* Baseline first. Replay 1–4 slots and pacing against identical historical arrivals and window evidence. At each simulated decision use only inputs available by then, never a later reading, correction or fitted estimate. Vary estimated costs and coordination penalties. Mark unknown counterfactuals: replay cannot prove a different branch would merge or a user would respond sooner. No real launches or state changes. Cover staggered and coincident resets, sparse telemetry, switches, overdraw, waits, contention and restarts.
* The replay PR ships the shadow collector and deterministic report generator, tested on fixtures. After merge, collect shadow decisions alongside unchanged selection and admission for at least one complete planning week with relevant provider resets. At weekly close generate the dated observation report from the recorded inputs. Compare predicted and actual exhaustion, eligible idle time, outcomes, quality and rework. Publish coverage, uncertainty and reasons for disagreements. Do not force four slots to collect a sample.
* Ranking, investment limits, pacing and concurrency ship independently disabled. Activation of each trial requires its actual complete-window observation report and a recorded comparison period, comparable work and provider mix, expected benefit, stop thresholds and rollback. A merged PR or closed predecessor issue is not evidence. Missing or incomplete evidence keeps the policy off.
* Run bounded trials; revert on hard-rule conflict, stale inputs, material quality or efficiency regression, or maintainer disable. Restore prior selection and admission without losing plans, balances or in-flight work. After activation compare actual outcomes over comparable complete windows before widening, not as a condition of merging the implementation. Keep the simpler policy if benefit is inconclusive.

## 5. What the maintainer sees

Use the existing console and access model. Start with a readable weekly report, not a new dashboard project. Show current milestone, next release range and confidence (or why unavailable), 12-week roadmap, this week's original and revised commitments, evidence links, today's order and blockers, next action and decisions required. Label forecasts, unknowns, partial intervals, stale snapshots and actuals. No invented percentages.

Show Anthropic and OpenAI independently: short and weekly reset times, remaining allowance, trend versus sustainable rate, reserve, exhaustion forecast, planning clock and pending change. Show AI runs versus work in progress and external waits, allocation, rework and unused opportunity. For a planning or scheduling change show timestamp, inputs, previous and new decision, binding reason, displaced work, expected effect and next review. Keep aggregate counts for unchanged ticks. No prompts, secrets or private register data in public reports.

Reuse authenticated pause, undo and parameter paths for clock, cadence, allocation, reserve, slot ceiling and policy modes with validation, preview and audit. The console lists registered parameters automatically. Starting with the clock child, before exposing a new control, carry the revision seen by the client through snapshot, request and application. Check it atomically with the write, including value, mode and undo. Refuse missing or stale revisions without mutation even for a fresh change ID; retain duplicate-ID handling. Respect locks and maintainer controls.

The console child adds a maintainer-only priority override through the authenticated change path. Preview the effect on eligible work, apply the same revision checks and record actor, reason, before/after and outcome. Undo restores the prior priority only if the override is still current. No override bypasses §4's rules. Reports and control failures must not stop product execution.

## 6. Handoff and containment

Only the first child is initially eligible; the scanner can file the rest blocked. These are tooling issues, not product work. No blanket priority. Preserve sibling references as specs land. Split an oversized child through the normal design process and keep its successors blocked on the split. Product work above proceeds independently. Use a single spec-sized change where possible. Defer new machinery when an existing report or parameter suffices.

Every child that adds, moves or changes persistent delivery data must name `tools/recovery/catalog.yaml` and `tools/recovery/stores.yaml` in its spec's interfaces and files, require explicit classification and recovery or justified exclusion in acceptance criteria, and update both in the implementing PR. Prefer derived read-only views. Keep historical inputs readable and test restart, replay, permissions, failure and rollback. No private scheduler data in the repository.

## Children

- planned: delivery-capability-baseline
  title: Report verified product capabilities and their first blocking dependency
  brief: Build the read-only capability and evidence view in sections 1–2 from the ordered v0 tree, issue states, PRs and existing checks. Start with the milestone 4 example. Show owner, next action, re-evaluation condition and escalation status for abandoned blockers. Test #907 at deferral and retry exhaustion, split dependencies, a spec without implementation, conflicting evidence and optical versus frame claims. Print sources, age and unknowns. No issue or scheduling writes.
  class: class:tooling
- planned: delivery-resource-baseline
  title: Account for product, system, planning and repeated spend across independent quota windows
  brief: Use existing events and quota readers for the read-only baseline in sections 3–4. Link work to capabilities once, include failed and unmerged work, report historical coverage gaps, actual versus estimated cost, utilisation, waits and reset waste. Test overlapping scopes, external-only consumption, retries and unobserved resets; never fill missing history with zero. Do not change admission or ranking.
  after: delivery-capability-baseline
  class: class:tooling
- planned: product-planning-clock
  title: Cut product weeks on a selectable provider's reported weekly reset
  brief: Implement section 2's versioned intervals and parameter with Anthropic initially and OpenAI selectable. Start sanitised provider observation capture per sections 3 and 6. Implement section 5's revision checks before exposing the parameter; test that when two clients edit one revision with distinct change IDs, the second write is refused. Test partial weeks, the Wednesday to Friday example, simultaneous and staggered resets, missing or corrected reports, switch cancellation, downtime and idempotent restart. Emit a single due decision per cut without invoking a model, moving quotas or changing routing.
  after: delivery-resource-baseline
  class: class:tooling
- planned: weekly-product-outcomes
  title: Close evidenced product goals and propose the next feasible week
  brief: Use the existing standing path and sections 1–2 and 4 for the versioned goal contract, evidence verifier, first roadmap seed, weekly planning and readable report. Bound planner calls only. Reuse known work and show remaining capacity by pool. Preserve original scoring, partial carry, supersession and exclusions. Test carrying #907 across cuts and flagging a stalled blocker once for delivery reflection without changing re-triage. Test stale or invented evidence, duplicate triggers and bounded failures. Advisory only; no scheduler writes from plan output.
  after: product-planning-clock
  class: class:tooling
- planned: product-plan-revisions
  title: Refresh the 12-week roadmap and daily order only when warranted
  brief: Add the four-week strategic review, 24-hour tactical comparison and debounced material exceptions in section 2 using the weekly contract. Bound only the new planner's calls; measure the combined planning and reflection allocation in shadow. Test coalescing, no-op days, own-event suppression, planner budget exhaustion with required reflections due, authority, overrides and planner outage. Explain shadow ordering; no change to live ranking or reflection admission.
  after: weekly-product-outcomes
  class: class:tooling
- planned: delivery-pacing-replay
  title: Replay and shadow sustainable pacing and one to four AI slots
  brief: Implement the deterministic estimates, remaining-chain reservations forecast, independent constraints, waits and overlap decisions in section 3 without changing launches. Extend existing replay tooling using only evidence available at decision time. Ship section 4's shadow collector and deterministic report generator for post-merge weekly close. Distinguish simulated and actual latency, spend and usable surplus; test late observations, incomplete windows, in-flight reconciliation, drift, burst and reserve release.
  after: product-plan-revisions
  class: class:tooling
- planned: bounded-product-delivery-policy
  title: Trial goal ranking, investment limits and adaptive admission behind separate gates
  brief: Wire the shadow policies into the existing shortlist, reflection and launch paths per sections 3–4. Gate each default-off control on its complete observation report and explicit trial thresholds, never issue closure. Only the investment trial may change reflection admission; test required reflections and actionable outputs with exceptional spend recorded. Test `quota.plan_windows` off/on and locked/auto for both providers, including standing and fallback launches. Test priority, eligibility, locks, simultaneous launches, starvation, urgent exceptions, missing inputs, safe drain and rollback. Support post-activation comparison at complete-window close.
  after: delivery-pacing-replay
  class: class:tooling
- planned: product-delivery-console
  title: Show product goals, independent provider clocks and explained decisions in the console
  brief: Write a `web-ui` spec naming the roadmap, goal evidence and control screens. Before implementation require the dedicated design stage with design tools and visual model review of each screen at mobile, tablet and desktop sizes. Present section 5 through existing snapshots and authenticated controls. Add the maintainer-only priority override; test authorisation, preview, stale writes, audit, locks and undo. Test evidence links, partial goals, unknown and stale states, separate quota clocks, pending provider switch and policy preview. No new inbound access or parallel planning store.
  after: bounded-product-delivery-policy
  class: class:tooling
