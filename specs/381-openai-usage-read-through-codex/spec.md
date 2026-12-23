# 381. OpenAI usage is read through Codex before the scheduler plans a launch or guesses a reset

Status: written 2026-12-23 for issue #1537. Amends
[013-quota-planning](../013-quota-planning/spec.md) AC-3 and
[344-limited-or-unstarted-run-costs-nothing](../344-limited-or-unstarted-run-costs-nothing/spec.md)
AC-3: a usable Codex reading supplies ChatGPT's subscription reset instead
of backoff (AC-5 and AC-8 here). Both specs are built (issues #24 and #1408
are closed); these are plain marks. This spec's implementation carries out
the amendments.
Class: tooling. Domain: automation.
Parent: docs/designs/quota-from-reported-usage.md
Derives from: [parent design](../../docs/designs/quota-from-reported-usage.md)
sections 2, 3's rate constraints, 5 and the OpenAI part of section 6;
[ADR 0041](../../docs/decisions/0041-window-capacity-is-evidence-not-an-unhit-ceiling.md)
(dollars are not quota units, and model attribution matters).

## 1. Goal

Read the ChatGPT subscription's two usage windows without a model run,
plan OpenAI launches from those figures, and use the reported reset rather
than an exponential guess when the subscription is full. A missing command,
missing sign-in or changed response format must leave the pipeline able to
run under its existing limit-message/backoff behavior.

The parent records that Codex and pi use the same account on the pipeline
host. This work neither checks that by reading account identities nor
changes authentication. A run reporting a subscription limit while Codex
reports room is a diagnostic disagreement, not permission to ignore the
run's limit.

The constants and estimator below are local, reversible scheduling choices
*(agent's call)*. No new product or large architectural decision is needed.

## 2. Out of scope

- Claude's reports, projections, dollar-capacity evidence and limited-state
  probe; this child neither depends on nor implements either Claude sibling.
- Redeeming reset credits, buying usage, using an API key, signing in or
  changing accounts. No new credential, external service or network client.
- Changing stage models, tiers, fallback order, independence, cost caps,
  slots, retries, failure accounting or priority/headroom policy.
- Changing the pinned-session/conversation exemption in spec 013 section 4:
  those runs keep their session's model and meet a limit as a 429. The
  pre-decision gate here covers quota-routed launches, not a new rerouting
  policy for pinned sessions. Their subscription-limit failures still get
  AC-8's immediate read.
- Ending or shortening a wait already written to a claim or standing-agent
  state. Updating the quota book affects subsequent decisions only; issue
  #1514 owns waking those waits.
- Turning on `quota.plan_windows`, changing its stored value or mode, or
  adding screens, CLI commands or a new event kind.

## 3. Acceptance criteria

- AC-1. **A closed, read-only protocol.** Given a usage read is requested,
  when the reader runs, then it starts `codex app-server` directly, without
  a shell, with piped stdio and no model prompt, and sends newline-delimited
  JSON-RPC in this order: the `initialize` request (fixed scheduler client
  information), the `initialized` notification after initialization succeeds,
  and the `account/rateLimits/read` request. Exactly those three outbound
  methods are possible. The writer accepts no caller-supplied method,
  generic RPC request or executable instructions from a reply. The method
  list is closed in source and held by a test of the actual outbound
  transcript, including an error path. No scheduler path sends a reset-credit
  redemption method. The reader ignores credits entirely, including the
  optional available count: it neither stores credits nor acts on them.
  Server notifications cannot cause another outbound request. Requests are
  correlated by id; well-formed unrelated notifications can be ignored.

- AC-2. **A bounded process and a small, validated result.** Given the
  reader starts, when it succeeds or any part fails, then the whole attempt,
  including termination and pipe cleanup, has a three-second deadline.
  Terminate the child after the answer or an error; escalate to forced
  termination within the deadline if it will not exit. Close pipes, timers
  and listeners on every path. Bound combined stdout/stderr buffering to
  1 MiB and fail on overflow. A missing binary, spawn error, unavailable
  account, JSON-RPC error, malformed JSON/protocol, premature exit, timeout
  or unexpected result is a failed read, not an exception escaping the
  reader. Never log or persist the raw stdout, stderr or RPC error text.

  Given the `account/rateLimits/read` response, when validating it, then
  require an object with `rateLimits.primary` and `rateLimits.secondary`,
  containing exactly one window of duration 300 minutes and one of duration
  10080 minutes, in either position. Each must have finite numeric
  `usedPercent >= 0`, integer `windowDurationMins` of the appropriate
  duration and integer `resetsAt` in epoch seconds representable as a date.
  Require both resets to be in the future at completion of the read and no
  more than their respective window durations ahead. A percentage above
  100 is valid and means full. Missing, null, duplicate or unknown-duration
  windows, strings in place of numbers, and invalid or passed resets fail
  the read as a whole; do not keep half a report. Extra response fields are
  ignored, not a reason to serialize the response object. Retain only the
  three window fields and the local completion time, normalized by duration
  as `five_hour` and `seven_day`. In particular `accountId`, plan type,
  credits and alternate limit maps are neither stored nor logged, even on
  failure. Convert epoch seconds to the existing ISO reset representation
  only at the quota-book boundary, never interpreting seconds as milliseconds.

- AC-3. **Independent, restart-safe book state.** Given an old quota book
  without OpenAI figures, when it is read or first updated, then it remains
  valid and starts with no OpenAI reading or rate. Given a successful read,
  when the book accepts it, then it keeps the sanitized reading with its
  completion time under a new `openai_usage` key, independent of all Claude
  fields, plus the bounded learning evidence of AC-6 and the source state
  needed by AC-10. Updates and any derived limits use the existing book
  lock and atomic write. The subprocess and collecting usage evidence from
  disk happen outside that lock; merge their results against the current
  book under the lock. A late older read cannot overwrite a newer reading,
  move a reset backwards from newer evidence or teach the same pair twice.
  Re-reading after a restart preserves figures, evidence and provenance;
  it does not reconstruct OpenAI usage from Claude dollar spend. A failed
  read leaves the last successful reading and learned samples unchanged,
  but records that the source is currently unusable as AC-9 requires.

- AC-4. **Tick and pre-decision freshness.** Given an ordinary writable
  tick, when no read has been attempted or the last attempt is at least
  `quota.openai_usage_interval` ago, and the successful reading is absent
  or older than that interval, then the tick attempts a read before its
  quota-routed launch work. Define that new duration parameter in auto
  mode, default `5m`, minimum `1m`, maximum `30m`; an older parameter store
  uses the default. Keep the attempt time separately so a failure does not
  retry on every tick. Existing host/write-floor pauses retain precedence.

  Given a quota launch decision could select a `pi` model whose id starts
  with `openai/`, when the reading is absent, source-unusable or more than
  30 seconds old, then attempt a refresh before deciding whether that
  candidate may run. This includes primary models, candidates reached by
  Claude's actual-limit or window-plan route, and fresh in-step fallback
  or retry candidates in chains and standing agents. A route must not use
  a stale book to skip or launch its OpenAI candidate without this check.
  An unrelated provider's ordinary launch does not initiate a pre-decision
  read. A failed refresh falls through to AC-9, not another refresh loop in
  the same decision. Concurrent callers for the same book share an ongoing
  attempt, not multiple Codex processes; each caller's wait is bounded by
  the attempt's deadline. No book lock is held while awaiting the process.
  Re-evaluate the route against the resulting book before launch, without
  changing the existing fallback order or repeatedly revisiting a candidate.

- AC-5. **Full figures record an actual subscription limit without a run.**
  Given a successful reading still usable under AC-9, when either window
  has `usedPercent >= 100`, then record/update the book's `pi:openai` limit,
  scope `unknown`, source `stated`, to that window's `resetsAt`, or the later
  reset if both are full. Do this even with `quota.plan_windows` off and
  without launching a model run, writing a usage record or incrementing
  any run/failure counter. Do not increment the key's backoff count. Retain
  structured provenance identifying the full window durations and reset
  instants used, so AC-8 can distinguish this limit from a message/backoff
  limit. A synthetic observation has no run id (`run_id: ""`), rather than
  inventing a run.

  The limit covers precisely the subscription models already covered by
  spec 344 AC-3. Actual-limit routing, `blocking`, the quota summary and
  subsequent waits see it as an ordinary limit. A route that cannot run an
  OpenAI candidate takes the remaining allowed route or waits as today;
  another OpenAI model is not a way around an actual `pi:openai` limit.
  A changed recorded limit emits one existing `quota.limit` event and one
  `quota-limit` service-log record, with key, scope, source, reset, read time
  and triggering window(s). Repeated identical readings do not duplicate
  those records. Do not expose an account identity or raw reply in either.

- AC-6. **Learn percentage points per dollar, never a quota capacity.**
  Given two consecutive successful readings ordered by completion time,
  when a particular duration has equal `resetsAt`, nondecreasing
  `usedPercent` and positive known pipeline dollars between the readings,
  then its eligible sample is the change in percentage points divided by
  those dollars. The interval is `(earlier completion, later completion]`
  on usage records' `ended_at`. Include the actual costs of all runs on
  `pi` with `openai/` model ids that ended there, regardless of outcome,
  once by run id; include a run whole even if it started before the first
  read. A missing/invalid cost on any such run makes the pair ineligible;
  zero costs are known but the total must be positive. Never substitute
  a bound, token-price estimate or zero for missing usage. Claude runs and
  runs on other providers cannot teach this rate.

  Keep the rate separately for the five-hour and seven-day durations.
  A pair with one exact OpenAI model id supplies that model's evidence; a
  mixed-model pair supplies only aggregate evidence. All eligible pairs
  can also supply the aggregate pool. Prefer the candidate's model-specific
  rate once eligible; otherwise use the aggregate rate. Each pool retains
  at most its nine newest samples, ages them out seven days after the later
  read, requires at least five samples, and uses their median (the mean of
  the middle two for an even count). Zero percentage change is eligible;
  negative change, changed reset, zero total dollars, unknown costs,
  duplicate or out-of-order reads are not. Windows learn independently.
  These choices use a recent central figure, never the maximum, so one
  high outside-use interval cannot dominate five otherwise equal samples.
  Without enough eligible evidence there is no rate, not an invented one.
  Keep only the bounded samples and sanitized pair provenance necessary
  for deduplication and explanation, not a second unbounded run ledger.

- AC-7. **Look ahead only from usable figures and learned rates.** Given
  neither window is full, `quota.plan_windows` is on, and an OpenAI quota
  candidate has a positive estimate, when its launch is considered, then
  for each duration with an eligible rate calculate
  `projection = usedPercent + rate * candidate_estimate_usd`. The estimate
  is the existing maximum of the last ten successful costs for that
  `stage|model`; do not change how those costs are collected or seeded.
  There is no extra margin: forecast full means projection strictly above
  100, with equality allowed. Reserve no additional OpenAI in-flight
  dollars and add no dollars since the reading: the frequent account read
  is the baseline; this deliberate local choice avoids double counting
  partial concurrent use and does not change Claude reservations.

  If either projection is above 100, treat the subscription as forecast
  limited for this decision, using a temporary `pi:openai` limit in the
  routing view, to the offending window's reset (the later of both if both
  project full). Follow the same allowed route as for an actual limit,
  testing any chosen candidate under its own applicable rules. When there
  is no route, wait to the reset the existing routing rules select. Do not
  persist a forecast as an actual limit, increment backoff or write a
  `quota.limit` event. A forecast wait emits the existing `quota.deferred`
  event and `quota-defer` log with cause `window`, key `pi:openai`, read
  time, offending duration(s), percentages, rates, estimate, projections
  and selected reset. A forecast fallback carries the corresponding
  explanation on the existing fallback record. With planning off, a
  missing estimate or no eligible rate there is no corresponding look-ahead
  deferral; AC-5 still applies. This applies to OpenAI quota candidates of
  either tier, not only Claude's strong tier. Do not use Claude capacity
  samples or `selectCapacity` for OpenAI.

- AC-8. **A failed run's reset is read at once, and later figures can lift it.**
  Given a `pi` run ends on the ChatGPT subscription-limit message recognized
  by spec 344 AC-2 (including its separate limit message on a truncated
  stream), when its quota observation is processed, then attempt a fresh
  read immediately, even if the cached reading is young or the tick
  interval has not elapsed. The read happens after the usage record is
  written and outside the book lock. Use a read initiated after that run
  ended; concurrent observations can share one such read. A usable full
  result records the run's one `pi:openai` limit with AC-5's stated reset,
  provenance and actual run id, without first incrementing backoff or
  emitting an intermediate guessed limit. The runner's existing event and
  caller's log remain single records for that run's limit. If this also
  updates an already recorded identical full limit, it still produces no
  second synthetic event for the same observation.

  Given that immediate read succeeds with neither window full, then log a
  disagreement and record the failing run's subscription limit with the
  existing consecutive 15-minute, doubling, four-hour-capped backoff. A
  failed read does the same backoff without asserting that the figures
  disagree. Other pi 429 messages keep their existing per-model parsing
  and backoff and do not initiate this subscription-specific read. An ok
  run retains spec 344's existing clearing behavior.

  Given a later successful read, when it shows the window(s) whose figures
  supplied a recorded reset no longer full, then remove that reported
  limit and clear its key's backoff count. A new reset with usage below
  100 also proves the old window lifted. If another window is full, replace
  the old reported limit with AC-5's current full-window limit instead of
  leaving the subscription unblocked. Refresh provenance even when the
  chosen reset stays equal. Neither a below-full reading nor the loss of
  its old provenance clears a message/backoff-only limit; that still lifts
  by time or an ok run as today. Never change claim or agent waits here.

- AC-9. **Fail open to today's behavior, not to manufactured quota.** Given
  the source failed, was never read, or its reading is older than 60 seconds
  at the decision (or either reported reset has passed), when using figures
  is considered, then it is unusable: no new reported limit, reported-reset
  override or projection comes from it. Retaining an earlier successful
  reading does not let a failed refresh use that old reading for its
  decision; another success restores usability. Existing recorded limits
  still route and expire normally; source failure neither erases nor extends
  them. Without a usable reading the existing failing-run detection and
  backoff remain, and launches with no blocking limit proceed. The new
  reader, evidence collection and integration catch their own errors and
  never throw into a tick, launch decision or run completion. A failed
  attempt adds at most the three-second deadline to its caller, and no
  postponement or repeated read in that same decision. Failed reads do not
  teach a rate, record a limit or impersonate zero usage.

- AC-10. **State-transition diagnostics and hermetic regressions.** Given
  the source becomes missing, stale or failed, when its usable/fallback
  state or sanitized failure reason changes, then write one
  `quota-openai-source` service-log record with provider, state and a bounded
  reason code. Write one recovery record on the next usable read, not one
  record per tick or per repeated failure. The first fallback occurrence is
  a transition too. Disagreement in AC-8 has its own
  `quota-openai-disagreement` record on entry, suppressed while repeated,
  and is cleared by an agreeing full read or an ok OpenAI run. Reasons must
  not interpolate provider output, account/plan fields or sign-in details.
  Learning and projection diagnostics contain only sanitized figures,
  times, model ids and pipeline cost evidence.

  Given the test suite runs, when any existing or new test reaches these
  paths, then it uses an injected reader or a stand-in executable, never
  the host's real Codex command, credentials, sign-in or network. The
  subprocess tests exercise the real protocol reader against the stand-in,
  not only a mock of its result. Tests hold the outbound-method boundary,
  deadline and cleanup, strict shape/units/privacy, independent persistence,
  refresh cadence and concurrency outside the lock, full-window routing,
  robust rate learning, forecast behavior, immediate failed-run refresh,
  disagreement/backoff, lifting provenance and fail-open/log transitions.

## 4. Interfaces and files

Implementation scope (tools/scheduler/ and agents/ are sensitive):

- `tools/scheduler/src/quota/book.ts`: optional `openai_usage` state and
  limit provenance; locked merging, parameter access, reported limits,
  rate-backed decisions and immediate-read integration in `observeRun`
  (AC-3 to AC-9). Keep `source` as `stated | backoff`.
- `tools/scheduler/src/quota/`: add the bounded Codex reader, its closed
  protocol encoder, sanitized types, refresh coordinator and learning
  helpers (AC-1 to AC-10). This directory entry covers new helper names;
  it does not require changing Claude capacity or reservation helpers.
- `tools/scheduler/src/service/loop.ts`: tick refresh after host/write-floor
  admission and before launch work (AC-4, AC-9, AC-10).
- `tools/scheduler/src/chain/driver.ts` and
  `tools/scheduler/src/standing/run.ts`: pass the clock, logging and reader
  dependency as needed, and check possible OpenAI fallback/retry candidates
  before routing/execution without changing pinned-session rules or waits
  already assigned (AC-4, AC-5, AC-7).
- `tools/scheduler/src/runner/run.ts`: carry the reader/clock/logging context
  to completion observation, preserve the separate subscription-limit
  message and one event per failed run (AC-8 to AC-10).
- `agents/parameters.yaml`: add only `quota.openai_usage_interval` with
  AC-4's type/default/range/mode. No existing parameter value, default,
  mode or definition changes.
- `tools/scheduler/test/quota.test.ts`: qualify the existing spec 344
  subscription-backoff regression with an unavailable stand-in source;
  add reported-reset and lifting cases beside it, retaining all unrelated
  parsing, routing and backoff assertions (AC-5, AC-8, AC-9).
- `tools/scheduler/test/driver-1.test.ts`: retain the no-source spec 344
  regressions and add full figures on a primary and a routed/in-step
  OpenAI fallback, with no wasted run or changed failure accounting
  (AC-4, AC-5, AC-7, AC-8).
- `tools/scheduler/test/run.test.ts`: extend the existing truncated pi
  subscription-limit case to cover the forced read's stated reset and
  single event, and its failed-read backoff alternative (AC-8, AC-9).
- `tools/scheduler/test/standing.test.ts`: pre-decision and retry routing
  for a standing OpenAI candidate, preserving pending events/failure counts
  on a wait (AC-4, AC-5, AC-7).
- `tools/scheduler/test/parameters.test.ts`: the new parameter's definition,
  range, persisted override and older-store default (AC-4).
- `tools/scheduler/test/quota-openai.test.ts` and
  `tools/scheduler/test/loop-openai-usage.test.ts`: new focused reader/book
  and tick integration tests for AC-1 to AC-10.
- `tools/scheduler/test/helpers/` and
  `tools/scheduler/test/fixtures/openai-usage/`: new fake Codex executable,
  synthetic RPC cases and isolated reader setup, plus dependency wiring
  in shared driver/loop/e2e harnesses so existing tests never invoke the
  real command (AC-10). Existing helper assertions remain enforced.
- `tools/scheduler/test/bin.test.ts`: the real scheduler-process tests need
  the stand-in command in their child environment too (AC-10).

Searches for specs 013 and 344, AC-3, `pi:openai`, the changed source
imports and agents/parameters.yaml found the tests above. The existing
adapter tests only recognize the unchanged message; they assert no reset
and need no change. The spec 344 e2e-7 backoff scenario remains an
unavailable-source regression through the shared stand-in setup, not a new
required e2e scenario. Existing Claude quota and spec 013 standing-limit
e2e assertions remain unchanged. No other test assertion found by those
searches is made false by this spec.

## 5. Verification

CI's required `test` check runs the tests below through `pnpm test`. The
implement stage runs the repository-required affected/full verification
and reports its output; review reads the tests, changed-file list, whole
diff and required-check conclusions rather than running commands.

- Reader transcript tests assert exactly the three AC-1 methods in order,
  initialization failure sending no later method, and server notifications
  or extra credit fields never eliciting a request. Reading review checks
  that production has no generic outbound method seam or alternate
  reset-credit sender; test injection cannot enlarge the method vocabulary.
- The fake command supplies success, swapped positions, percentages over
  100, milliseconds mistaken for seconds, wrong duration, duplicate/null
  windows, bad numeric types, error replies, malformed/oversized output,
  absent command, unavailable sign-in, early exit, hang and refusal to exit
  on termination. Assert bounded completion and no surviving child or open
  pipe/timer. Use synthetic account/plan/error sentinels and assert their
  absence from serialized book, service logs and quota events.
- Fake-clock tests hold the 5-minute/default/override tick cadence and
  failed-attempt throttling, 30-second pre-decision refresh and 60-second
  usability boundary; a stale successful reading, failed refresh and passed
  reset cannot defer an otherwise runnable launch. A blocked reader test
  permits an independent book update before the read resolves, proves
  concurrent callers share one attempt and proves a late older result
  cannot undo newer state. Test old-book loading and restart retention.
- Full-window cases cover either window, both full with different resets,
  planning off, all covered OpenAI models, unrelated providers, no model
  run/usage record, unchanged backoff and deduplicated synthetic events.
  Chain and standing integration assertions cover a direct candidate, a
  candidate reached only by Claude routing and a fresh in-step fallback.
- Synthetic usage intervals prove interval boundaries, run-id deduplication,
  null/zero costs, mixed versus single-model attribution, independent
  durations, same-reset pairing, negative deltas, rollover, the five-sample
  minimum, nine-sample retention and seven-day aging. Five ratios of
  2 points/USD retain median 2 with one later 200-point/USD outside-use
  outlier. A candidate with 98% used, rate 2 and estimate 1 is allowed at
  100%; estimate 2 forecasts 102% and routes/waits. Assert no look-ahead
  with insufficient evidence, missing estimate or planning off, and no
  actual-limit event from a forecast.
- Completion tests show a young cache does not suppress a subscription
  failure's read, a full read yields one stated event/log and no backoff
  increment, below-full yields disagreement plus ordinary backoff, and a
  failed read keeps ordinary backoff. Keep the original truncated-stream
  reason and message recognition. Later readings clear only figures-derived
  limits, replace one with a different still-full window when necessary,
  and never mutate existing claim/agent waits. Repeated failures and
  disagreements log only the specified state transitions and recovery.
- Reading review checks the independent OpenAI key, all process waits
  outside the lock, no raw response/error serialization, unchanged Claude
  behavior and absence of any reset-credit action. No verification needs
  the real provider, a live account or a manual host experiment.

## 6. Open decisions

None.
