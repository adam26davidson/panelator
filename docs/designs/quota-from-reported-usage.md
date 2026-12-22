# Quota is planned from the usage the providers report

Status: written 2026-12-23 for issue #1529, when spec 377 was split. The
issue asks for three pieces of work that share no code path: the Claude
window plan measured in reported utilisation, a probe that refreshes
Claude's figures while a limit is recorded, and OpenAI's usage read through
Codex. The issue says itself that this may be more than one PR and that the
OpenAI part does not depend on the Claude part, so the work is three
children here. This design adds no product decision.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../delivery-system-design.md)
sections 7 (raw events and derived measurements) and 8 ("Token spend is
bounded by the maintainer's Anthropic and OpenAI" subscriptions);
[spec 013](../../specs/013-quota-planning/spec.md) (the quota book, its
limits and its window plan);
[spec 373](../../specs/373-quota-book-checks-reported-utilisation/spec.md)
(the utilisation each Claude run reports, on its usage record);
[spec 344](../../specs/344-limited-or-unstarted-run-costs-nothing/spec.md)
AC-2 and AC-3 (ChatGPT's subscription limit, key `pi:openai`);
[ADR 0041](../decisions/0041-window-capacity-is-evidence-not-an-unhit-ceiling.md).

## 1. Intent

The scheduler plans Claude's session window from dollars: the costs its own
runs report, summed, against a capacity learned from earlier windows (specs
013, 289 and 363). The sum knows nothing of the account. On 2026-12-12 the
book held 74.72 USD against a capacity of 54.41 USD and deferred three
stages while the account's five-hour window was 22% used (issue #1040), and
on 2026-12-22 the maintainer turned `quota.plan_windows` off because the
guessed spend was deferring work the account had room for. For OpenAI the
scheduler knows less still: a `pi` run reports no usage, a limit is seen
only when a run fails on it, and its reset is guessed by backoff. On the
evening of 2026-12-22 three OpenAI runs failed on the limit between 21:56Z
and 22:02Z, and each only set another backoff guess.

Both providers state the account's real position. Every Claude run's stream
carries the utilisation and the reset of the five-hour and seven-day
windows, which spec 373 records on the usage record as `rate_limits`.
`codex app-server` answers `account/rateLimits/read` with the same two
windows of the OpenAI account, without a model call.

After the three children:

1. the Claude launch decision starts from the reported utilisation of the
   five-hour window and of the week, and uses dollars only to look ahead;
2. while a Claude limit is recorded and no run is reporting, a minimal probe
   run keeps the figures and the limit's reset current;
3. the scheduler reads OpenAI's usage through Codex every few minutes and
   before an OpenAI launch, plans from it, and takes a limit's reset from it
   instead of a backoff guess;
4. when a source is missing, stale or changes format, that provider is
   planned as it is today, and the service log says so.

## 2. What is decided, and by whom

**The maintainer's direction.** Given on 2026-12-22 in
[a comment on issue #1040](https://github.com/adam26davidson/panelator/issues/1040#issuecomment-7962590235)
and confirmed on 2026-12-23 (issue #1529). These points are not this
design's to change:

- Claude's reported utilisation is the measure the window plan uses, not
  only a correction to it. Dollar estimates stay for looking ahead only:
  will the next stage fit in what is left?
- The figures cover the whole account, use outside the pipeline included.
- The seven-day utilisation counts too.
- While a limit is recorded and no Claude run is producing reports, a
  minimal probe run refreshes them at a modest interval (about 30 minutes;
  the spec decides).
- OpenAI's real usage is read through Codex and used for planning and for
  reset times, every few minutes and before an OpenAI launch. `pi` and
  `codex` are signed in to the same account on the pipeline host.
- The scheduler never redeems a rate-limit reset credit. That is the
  maintainer's choice.
- A failed usage read never stops the pipeline and is never taken as "no
  quota left". The provider falls back to today's estimate, and it is logged.

This replaces the first decision of spec 373 section 1 ("The reported
utilisation corrects the book; it does not replace the dollar measure"),
which that spec made as an agent's call on the reading that issue #1040 left
it open. The comment had settled it. The first child marks that text.

**This design's calls** *(agent's call)*, each cheap to reverse, so none
needs an ADR:

- **The dollar book stays, as the fallback and as evidence.** The window's
  `spent_usd`, the capacity observations of spec 363 and the drift
  correction of spec 373 AC-3 to AC-6 go on as they are. They are "today's
  estimate" for Claude, which the direction asks to fall back to, and the
  maintainer's comment still asks for the `quota-drift` record and for a
  wrong spend not to be learned as capacity. While the utilisation measure
  is in use, the launch decision does not consult `selectCapacity`.
- **Each provider's figures have their own key in the book.** The Claude
  children and the OpenAI child then share no field, and the OpenAI child
  waits for nothing.
- **A reset taken from a provider's figures is a stated reset.** A limit
  whose `resets_at` comes from a report or a Codex read has
  `source: "stated"`: the provider stated it, in figures instead of a
  message. No new source value is added, so the `quota.limit` events, the
  rule-3 reconstruction (`reconstructEvidence`) and the summaries read it
  unchanged, and the backoff count of its key is not raised.
- **Planning from figures changes the book, not waits already given.** A
  limit that the figures show lifted is dropped from the book, so the next
  launch decision is right. Ending the waits already given to claims and
  standing agents is issue #1514.
- **Nothing here turns `quota.plan_windows` on.** With it off there is no
  window plan under either measure. The setting is the maintainer's to turn
  back on; the pull request that builds the first child says that it is
  ready.

## 3. Claude: the launch decision in points of utilisation

Covered by the child `claude-window-plan-measures-reported-utilisation`.

**The latest report.** The book keeps the newest report it has seen (newest
by the report's time, since runs end out of order): for each of `five_hour`
and `seven_day` the `utilization` and `resets_at`, and the report's time
and run. Every Claude completion with `rate_limits` updates it, under the
book's lock, in `observeRun`.

**The projection.** For each of the two windows, with `U` the latest
reported utilisation when the report is of the window now running (its
`resets_at` is still ahead), and 0 from the passed reset otherwise:

```
projection = U + rate × (dollars since the report + dollars in flight + the candidate's estimate)
```

- *Dollars since the report* are the costs of the Claude runs that ended
  after the report's time (or after the passed reset). A run that ended
  after the report but began before it is counted whole. That can only
  overstate, and the next report replaces it.
- *Dollars in flight* and *the candidate's estimate* are the reservations
  and estimates the plan has today (specs 260 and 289), unchanged.
- *rate* is points of utilisation per dollar, below.

A launch the window plan covers today (a strong-tier stage on Claude, with
`quota.plan_windows` on) is deferred when the five-hour projection passes
the full window, or the seven-day projection passes the full week. The
spec decides whether either keeps a margin below 1. A deferral for the
five-hour window does what a deferral does today (spec 306: the session
route, else a wait, at most once per stage per window), and the wait goes to
the reported reset. A deferral for the week is a forecast weekly limit: the
launch takes the route a `claude` limit would give it, else waits to the
reported seven-day reset, at most once per stage per week. The
`quota.deferred` event says which window deferred the launch and gives the
figures of the projection, so the rule can be judged from the event store.

**The rate.** The `rate_limits` on the usage records are the evidence. Two
reports of the same real window (equal `resets_at`) differ by the
utilisation the account used between them, and the book knows the pipeline's
dollars of that interval. The spec chooses the estimator, within these
constraints:

- Only pairs of reports of the same real window, with pipeline dollars
  above zero between them, are evidence.
- Use outside the pipeline is in the account's figures and not in the
  book's dollars, so it can only raise a pair's ratio. The estimator
  therefore takes a central or low figure over a recent set of pairs or
  windows, never the highest, and a single interval with heavy outside use
  must not move it far.
- The account weighs models differently (ADR 0041), so the rate is kept by
  model where the evidence carries it and is one rate otherwise.
- The five-hour and the seven-day rate are learned separately, each from its
  own window's figures.
- Below a stated minimum of evidence there is no rate, and section 6 applies.

An error in the rate touches only the slice since the last report, which is
small while runs report. That is the reason the measure is safe to start
from little evidence.

**Spec 370.** [Spec 370](../../specs/370-pipeline-stop-runs-first/spec.md)
is written and not yet built (issue #965 is open), and amends the same
criteria of specs 013, 289 and 363 to protect a stopper's remaining work in
dollars. The child's spec says how that protection reads in the projection
(the protected dollars are one more term multiplied by the rate) and writes
its marks in the form for a spec not yet built where they apply.

## 4. Claude: a probe while a limit is recorded

Covered by the child `claude-usage-probe-while-limited`.

Reports arrive only with a run, and a recorded limit stops the runs. So the
figures go stale exactly when the plan next needs them, and a limit whose
reset was guessed, or which lifted early, stays in the book until its time.

While the book holds an unexpired limit whose key covers Claude models, no
Claude run is in flight, and the latest report is older than the probe
interval, the tick starts one probe: the smallest Claude run that yields a
`rate_limit_event` (the cheapest Claude model the pipeline configures, one
turn, no tools, a fixed prompt, a short timeout), outside any chain and any
standing agent. The interval is a parameter with a default of 30 minutes.

A probe is not a stage run and does not pass through `observeRun`:

- its report, when it has one, becomes the book's latest report (section 3);
- when it succeeds, the limits that cover its model are dropped, as a
  successful run drops them today;
- when it reports and the account is still limited, a recorded `claude`
  limit of session scope takes the reported five-hour reset and one of
  weekly scope the reported seven-day reset (section 2: stated);
- it never records a limit, raises a backoff count, adds to the window's
  spend or estimates, or records a capacity observation, whatever its
  outcome;
- it is recorded in the event store with its cost and outcome, so what the
  probes cost can be counted.

A model-scope limit (`claude:<family>`) is neither moved nor dropped by a
probe on another model. The spec first reads the usage records of runs that
failed on a limit since spec 373 was built, to learn whether a limited run
still carries a report. If it does not, the probe still tells limited from
lifted, which is the second bullet.

## 5. OpenAI: usage read through Codex

Covered by the child `openai-usage-read-through-codex`.

**The read.** A reader starts `codex app-server`, speaks newline-delimited
JSON-RPC on its standard input and output, sends `initialize`, the
`initialized` notification and `account/rateLimits/read`, takes the answer,
and ends the process, all within a timeout of a few seconds. On the
pipeline host (codex-cli 0.171.0, checked on 2026-12-23) the result holds
`rateLimits.primary` (5 hours) and `rateLimits.secondary` (7 days), each
with `usedPercent`, `windowDurationMins` and `resetsAt` (seconds since the
epoch), beside `rateLimits.rateLimitReachedType`, `rateLimitsByLimitId`,
`rateLimitResetCredits` (`availableCount`, `credits`) and `accountId`.

- Those three methods are the only ones the reader can send: the list is
  closed in the code and held by a test. Nothing in the scheduler sends a
  method that redeems a reset credit. The reader may log how many credits
  are available; it does nothing else with them.
- A window is taken as the five-hour or the seven-day one by its
  `windowDurationMins`, not by its position. Any other shape is a format
  change (section 6).
- The reader keeps `usedPercent`, `windowDurationMins` and `resetsAt` of the
  two windows and the time of the read. The account id and the plan type are
  neither stored nor logged.
- Tests use a stand-in for the `codex` command, never the real one and never
  the host's sign-in.

**When.** On the tick when the stored reading is older than a parameter
(a default of a few minutes), and before a launch decision for an OpenAI
model on `pi` when the stored reading is older than a short freshness
bound. The read happens outside the book's lock and can never fail or delay
a tick or a launch beyond its timeout.

**Planning.** The figures apply to the models `pi` runs on the ChatGPT
subscription, the ones key `pi:openai` covers (spec 344 AC-3).

- A window at or above 100% is a limit: the launch decision records a
  `pi:openai` limit to that window's `resetsAt` (the later one when both are
  full) with no run spent on finding it, and the routing of specs 013 and
  306 then treats it as any limit.
- Below that, the decision looks ahead as section 3 does: the reported
  percentage plus the candidate's estimate times a rate of percent per
  dollar, learned from pairs of reads of the same window and the costs of
  the `pi` runs that ended between them, under the constraints of section 3.
  A read before each launch already holds what the runs in flight have used
  so far; the spec decides whether they are also reserved. With no rate
  there is no look-ahead, only the limit above.

**Reset times.** When a `pi` run fails on the subscription's limit, the
scheduler reads at once. A full window gives the limit its `resets_at`
(section 2: stated, no backoff count). When the read shows neither window
full, the figures and the run disagree: the limit backs off as today, and
the disagreement is logged, since it is also what a sign-in to two
different accounts would look like. A limit whose reset the figures gave is
dropped when a later read shows that window no longer full (the window
reset, or the maintainer redeemed a credit).

## 6. When a source fails

Covered by each child for its own source.

- **Claude.** The utilisation measure is used only when a rate exists and
  the figures are current: the last Claude completion carried a usable
  report, or none has completed since the latest report's reset. Otherwise
  the launch decision is today's dollar comparison against `selectCapacity`.
  A probe that fails, times out or carries no report changes nothing.
- **OpenAI.** A read that fails (no `codex` command, not signed in, a
  timeout, an error answer, an unexpected shape) leaves the stored reading
  as it is, and a reading older than a stated bound is not used. Without a
  usable reading there is no forecast and no reported reset: limits are
  found by a failing run and backed off as today.
- **Both.** A failed or missing source never records a limit, never defers a
  launch and never throws into the tick or the launch. The service log gets
  one line when a provider moves to its fallback and one when it returns,
  with the reason, not one per tick.

## 7. The split

| Order | Child | Delivers | Landed specs it is likely to mark |
|---|---|---|---|
| 1 | `claude-window-plan-measures-reported-utilisation` | the book's latest Claude report, the rate, the projection for both windows, the deferral for the week, the Claude fallback | 373 (section 1's first decision, section 2), 013 AC-8, and the criteria of 289, 306, 363 and 370 that state the launch comparison |
| 2 | `claude-usage-probe-while-limited` | the probe run, its interval parameter, what its result does to the book | 013 (how a limit's reset is set and lifted) |
| 3 | `openai-usage-read-through-codex` | the Codex reader, the stored reading, the read on the tick and before a launch, the limit and the look-ahead from it, the reported reset, the OpenAI fallback | 013 AC-3, 344 AC-3 |

The second child is built after the first: a probe's report is written to
the latest-report record that the first child adds to the book, and has no
use before the launch decision reads that record. The third child touches
neither and is built whenever a slot is free. Each child's spec finds the
criteria it amends by its own searches; the last column is a guide.

## Children

- planned: claude-window-plan-measures-reported-utilisation
  title: The Claude window plan measures the five-hour window and the week in reported utilisation, with dollars only to look ahead
  brief: Sections 2, 3 and 6 (Claude) of this design. The quota book (`tools/scheduler/src/quota/book.ts`) gains its own key for the latest Claude report: the newest by report time of the `rate_limits` on Claude completions (spec 373 AC-1 and AC-2), written in `observeRun` under the book's lock. `decide` then judges a launch the window plan covers today (strong tier, Claude, `quota.plan_windows` on) by a projection for each of `five_hour` and `seven_day`: the reported utilisation of the window now running (0 from a reset that has passed), plus a rate in points per dollar times the costs of Claude runs that ended after the report, the in-flight reservations and the candidate's estimate (the estimates and reservations of specs 260 and 289, unchanged). A five-hour projection past the full window defers as today (spec 306's session route, else a wait to the reported reset, once per stage per window); a seven-day projection past the full week is a forecast weekly limit (the route a `claude` limit gives, else a wait to the reported seven-day reset, once per stage per week). The spec decides any margin, the estimator of the rate within section 3's constraints (same-window pairs of reports only; a central or low figure, since use outside the pipeline only raises a ratio; by model where the evidence carries it; separate five-hour and seven-day rates; a minimum of evidence), where the pairs are kept, and the fields the `quota.deferred` event gains. The dollar window, the capacity observations and spec 373 AC-3 to AC-6 stay as they are and are the fallback: with no rate, or when the last Claude completion carried no usable report, the decision is today's comparison against `selectCapacity`, with one service-log line on each change between the two measures. The spec marks spec 373's first decision in section 1 and the out-of-scope items it ends, spec 013 AC-8, and the criteria of specs 289, 306, 363 and 370 that state the launch comparison (spec 370 is not yet built, issue #965), and names the quota, driver, standing and replay tests that pin the comparison. Its implementation pull request says that `quota.plan_windows` is ready to be turned back on and changes no parameter value. It leaves the probe to `claude-usage-probe-while-limited`, everything about OpenAI to `openai-usage-read-through-codex`, and waits already given to issue #1514.
  class: class:tooling
- planned: claude-usage-probe-while-limited
  title: While a Claude limit is recorded and no run reports, a minimal probe run refreshes the reported utilisation and the limit's reset
  brief: Section 4 and the probe's part of section 6 of this design. On a tick, when the book holds an unexpired limit whose key covers Claude models, no Claude run is in flight and the latest report (the record the sibling adds) is older than a new parameter (`quota.probe_interval` in `agents/parameters.yaml`, default 30 minutes), the scheduler starts one probe: the smallest Claude run that yields a `rate_limit_event` (the cheapest Claude model the pipeline configures, one turn, no tools, a fixed prompt, a short timeout), outside any chain or standing agent, never two at once. A probe does not pass through `observeRun`: its report becomes the book's latest report; a probe that succeeds drops the limits covering its model as a successful run does; a probe that reports while still limited moves a recorded `claude` session limit to the reported five-hour reset and a weekly one to the reported seven-day reset, as a stated reset with no backoff count; and whatever its outcome it records no limit, raises no backoff count, adds nothing to the window's spend, estimates or capacity observations, and neither moves nor drops a model-scope limit of another model. It is recorded in the event store with its cost and outcome; the spec decides the event's kind and whether it also writes a usage record. A probe that fails, times out or carries no report changes nothing, is logged, and never stops the tick. The spec first reads the usage records of runs that failed on a limit since spec 373 was built, to learn whether a limited run carries a report, and says what the probe does when it does not. It changes only the book: ending waits already given to claims and standing agents is issue #1514. It leaves the launch decision to `claude-window-plan-measures-reported-utilisation` and OpenAI to `openai-usage-read-through-codex`.
  after: claude-window-plan-measures-reported-utilisation
  class: class:tooling
- planned: openai-usage-read-through-codex
  title: The scheduler reads OpenAI's usage through `codex app-server`, plans OpenAI launches from it and takes a limit's reset from it
  brief: Section 5 and the OpenAI part of section 6 of this design. A reader under `tools/scheduler/src/quota/` starts `codex app-server`, sends over newline-delimited JSON-RPC on stdio exactly `initialize`, the `initialized` notification and `account/rateLimits/read`, and ends the process within a timeout of a few seconds; the list of methods is closed in the code and held by a test, nothing in the scheduler can send a method that redeems a rate-limit reset credit, and the reader may log the count of available credits and does nothing else with them. From `rateLimits.primary` and `rateLimits.secondary` it keeps `usedPercent`, `windowDurationMins` and `resetsAt` (seconds since the epoch), taking a window as the five-hour or seven-day one by its duration; the account id and plan type are neither stored nor logged; any other shape is a failed read. The reading is kept with its time under its own key in the quota book. It is read on the tick when older than a new parameter (a default of a few minutes) and before the launch decision of an OpenAI model on `pi` when older than a short freshness bound, outside the book's lock. A window at or above 100% records a `pi:openai` limit (spec 344 AC-3) to that window's `resetsAt` (the later when both are full) as a stated reset, with no run spent, and routing treats it as any limit; below that the decision looks ahead with the reported percentage plus the candidate's estimate times a rate of percent per dollar, learned from pairs of reads of the same window and the costs of the `pi` runs that ended between them (section 3's constraints), and with no rate there is no look-ahead. When a `pi` run fails on the subscription's limit the scheduler reads at once: a full window gives the limit its `resets_at` with no backoff count; neither window full is a logged disagreement, and the limit backs off as today. A limit whose reset the figures gave is dropped when a later read shows that window no longer full. A failed read, or a reading older than a stated bound, leaves today's behaviour (limits found by a failing run and backed off), never records a limit, never defers or delays a launch beyond the timeout, never throws into the tick, and is logged once per change of state. Tests use a stand-in for the `codex` command. The spec marks spec 013 AC-3 and spec 344 AC-3 where the reported reset replaces the backoff. It needs nothing from the Claude children and leaves waits already given to issue #1514.
  class: class:tooling
