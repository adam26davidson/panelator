# 373. The quota book checks its window against the utilisation each Claude run reports

Status: written 2026-12-22 for issue #1040.
Amends [013-quota-planning](../013-quota-planning/spec.md) AC-8 and
[363-window-capacity-keeps-its-evidence](../363-window-capacity-keeps-its-evidence/spec.md)
AC-1. Both specs are built (issues #24 and #1465 are closed).
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 7 (raw events and derived measurements) and 8 ("Token spend is
bounded by the maintainer's Anthropic and OpenAI" subscriptions);
[013-quota-planning](../013-quota-planning/spec.md) AC-8 (the window and its
spend); [363-window-capacity-keeps-its-evidence](../363-window-capacity-keeps-its-evidence/spec.md)
AC-1 and AC-2 (what a window teaches the capacity).

## 1. Goal

The quota book plans each Claude session window from the costs its runs
report, and nothing checks that sum against the account. On 2026-12-12 the
book held 74.72 USD against a capacity of 54.41 USD and deferred three
stages, while the account's five-hour window was 22% used (issue #1040).
The Claude CLI already states the account's real position in every run: a
`rate_limit_event` whose `rate_limit_info.unifiedWindows` gives the
utilisation and the reset time of the five-hour and seven-day windows.

After this spec:

1. every Claude run's usage record carries the last such report;
2. the book ends its window at the reset the account reports, when that is
   earlier than the end the book assumed;
3. the book compares its spend with the reported five-hour utilisation, and
   when the book is more than 25 points above it on two runs in a row, it
   records a `quota.drift` event, corrects the window's spend from the
   reported utilisation, and tells the maintainer once;
4. a window whose spend was corrected teaches the capacity nothing.

### Decisions *(agent's call)*

The issue leaves these to the spec.

- **The reported utilisation corrects the book; it does not replace the
  dollar measure.** Amended by [380-claude-window-plan-measures-reported-utilisation](../380-claude-window-plan-measures-reported-utilisation/spec.md) AC-4: the reported utilisation is the measure of the launch decision whenever a rate exists and the reports are current (the maintainer's direction, recorded in the design `docs/designs/quota-from-reported-usage.md` section 2), and the correction below stays for the dollar book. Inside the margin the book stands as it is. Outside it,
  the window's spend becomes the reported utilisation times the capacity the
  plan is using, so the plan goes on protecting the window on the account's
  own figure instead of deferring against a spend that exists only on paper.
  An alarm alone would leave the deferrals in place until a person acted,
  and the person has no lever but a code change. Replacing the dollar
  measure outright needs a conversion between dollars and points that
  nobody has measured yet (spec 363 asks for evidence before the plan's
  rule changes), and the field is an undocumented part of the CLI's stream
  that may disappear. The usage records this spec adds are that evidence.
- **Only the book above the account is drift.** The reported utilisation is
  the whole account's: it holds the maintainer's interactive sessions, runs
  still in flight, and whatever the real window held before the book's
  window opened. None of these is in the book's spend by design, so the
  account above the book is the expected state and no error of the book.
  The book above the account has no such explanation: either a cost was
  miscounted or the capacity is too low. That is the direction that defers
  work, which is what the issue reports.
- **The reported reset ends the window.** On 2026-12-22 the book's window
  ran 15:48Z to 20:48Z while every run reported a five-hour reset at
  18:00Z. A comparison across two real windows means nothing, a wait "to
  the window's end" waits for an end that is not real, and a closed
  window's spend that spans two real windows is recorded as safe for one.
  The book already takes the stated reset of a session-limit message as the
  window's end; the reported reset is the same statement, made earlier.
- **25 points, two runs, strictly above.** The issue's own example. A
  report is made early in a run and compared with the spend the book held
  at that moment, so one late or odd report cannot flag a window alone.
  These are local constants, like the constants of spec 363 AC-3.
- **One notice per window at most, under one label.** The notice goes
  through the notifier as other operational alerts do, so its rate limit
  for a lasting condition (spec 102 AC-5) applies: a disagreement that
  lasts for days reaches the maintainer at the notifier's repeat interval,
  not at every window. Every window's drift is in the service log and the
  event store.

## 2. Out of scope

> Amended by [380-claude-window-plan-measures-reported-utilisation](../380-claude-window-plan-measures-reported-utilisation/spec.md) AC-5 and AC-6: the launch comparison is measured in points of utilisation, counts the whole account's use, and forecasts the weekly limit from the seven-day utilisation.

- The account above the book (see the decisions), and any plan that counts
  interactive use or runs in flight from the reported utilisation.
- The seven-day utilisation beyond recording it: no weekly forecast, limit
  or notice.
- Measuring estimates, reservations or capacity in points of utilisation,
  and any change to `selectCapacity`, the launch comparison, the routing
  of a deferred stage, or the once-per-window deferral.
- How a run's cost is computed (`runCost`, issue #1033).
- Judging observations already in the book, or windows that closed before
  this spec is built. The one-time rule-3 migration of spec 363 AC-4 and
  its reconstruction stay as they are: they replay no report and produce
  none of the fields this spec adds.
- Repairing a hit whose spend a drift shows to be too low a guard. The
  notice gives the capacity, so the case is visible.
- Runs on the pi harness, new parameters, metrics definitions, and the
  console.

## 3. Acceptance criteria

- AC-1. **The adapter records the last report.** Given the events of a
  Claude run, when the claude adapter computes its usage, then it takes the
  last event with `type: "rate_limit_event"` whose
  `rate_limit_info.unifiedWindows` is an object, and returns
  `rate_limits: { at, five_hour, seven_day }`:
  - `five_hour` and `seven_day` are each `{ utilization, resets_at }` when
    the window of that name under `unifiedWindows` has a finite
    `utilization` of zero or more and a finite `resetsAt` above zero;
    otherwise `null`. `utilization` is the number as reported (`0.22` is
    22%). `resets_at` is `resetsAt`, which is in seconds since the epoch,
    as an ISO 8601 UTC string.
  - `at` is the event's `written_at` when that is a string that parses as a
    time, as an ISO 8601 UTC string; otherwise `null`.

  Given no such event, or one whose two windows are both `null`, then the
  usage has no `rate_limits` key. So the usage of the existing fixture
  stream `claude-success.jsonl`, whose one `rate_limit_event` has no
  `unifiedWindows`, is what it is today. No other field of the event is
  read. Given the event

  ```json
  {"type":"rate_limit_event","rate_limit_info":{"status":"allowed","resetsAt":1797962400,"rateLimitType":"five_hour","unifiedWindows":{"five_hour":{"utilization":0.31,"resetsAt":1797962400,"status":"allowed"},"seven_day":{"utilization":0.09,"resetsAt":1798106400,"status":"allowed"}}},"written_at":"2026-12-22T17:01:22.577Z"}
  ```

  as the last of its kind, then `rate_limits` is
  `{ "at": "2026-12-22T17:01:22.577Z", "five_hour": { "utilization": 0.31, "resets_at": "2026-12-22T18:00:00.000Z" }, "seven_day": { "utilization": 0.09, "resets_at": "2026-12-24T10:00:00.000Z" } }`.

- AC-2. **The usage record and the `run.ended` event carry it.** Given a
  run whose usage has `rate_limits`, when the runner writes the usage
  record, then the record has the same `rate_limits`, and so has the
  payload of its `run.ended` event. The `usage-record` schema admits an
  optional `rate_limits` object with exactly the keys `at` (a string or
  null), `five_hour` and `seven_day` (each null or an object with exactly a
  number `utilization` of zero or more and a string `resets_at`). A record
  without `rate_limits` stays valid, and a `rate_limits` with any other key
  is invalid.

- AC-3. **The reported reset ends the window.** Given `observeRun` for a
  run the book counts as Claude's, whose usage has a non-null
  `rate_limits.five_hour`, after the run's cost is added to the window as
  today. Let `t`, the time of the report, be `rate_limits.at` when it lies
  from the run's `started_at` to its `ended_at` inclusive, and the run's
  `started_at` otherwise (the earliest the report can be, which can only
  understate the book's side of AC-4). The report is **of the book's
  window** when `window.start <= t < resets_at <= window.end`. When it is,
  and `resets_at` is earlier than `window.end`, then `window.end` becomes
  `resets_at`. A report never moves the end later, and a report that is not
  of the book's window changes nothing and is not compared (AC-4). The
  stated reset of a session-limit hit in the same run is applied after
  this, as today. Which window a run's cost goes to, and a wait already
  given to the earlier end, do not change; a later deferral waits to the
  new end. Given a window 15:48Z to 20:48Z and a run started at 16:50Z
  whose report at 17:01Z gives a reset at 18:00Z, then the window ends at
  18:00Z, and the next Claude run that starts at or after 18:00Z opens a
  new window. Given the same window and a run that started at 17:50Z and
  reports at 18:10Z a reset at 23:00Z, then nothing changes.

- AC-4. **A book far above the account is corrected.** A window the book
  opens holds `runs`, one `{ run_id, cost_usd, ended_at }` for each
  completion added to it, with `cost_usd` the dollars added (0 for a null
  cost). Given a report of the book's window (AC-3) on a window that has
  held `runs` since it opened, when `observeRun` has applied AC-3, then:
  1. The capacity `C` is `selectCapacity` of the book's observations at
     `now`, with an estimate of 0 and the window's own model dollars as the
     mix: the guard the plan would use for a launch of no cost. With no
     capacity (`null`), nothing more is done, and the count of step 3 is
     left as it is.
  2. The book's spend at the report is `window.spent_usd` less the
     `cost_usd` of every entry of `runs` whose `ended_at` is later than
     `t`, and not below 0. The observed run's own cost is excluded from
     the spend at the report when its `ended_at` is later than `t`, and
     included when its `ended_at` equals `t`. The report is **over** when that spend divided by
     `C`, less the reported `utilization`, is strictly greater than 0.25.
  3. The window counts consecutive over reports. A report that is not over
     sets the count to 0. A report that is over adds 1.
  4. When the report is over and either the count has reached 2 or the
     window already has `drift`, the window's spend is corrected:
     `spent_usd` becomes `utilization * C` plus the `cost_usd` of the
     entries of `runs` that ended later than `t`, rounded as the book
     rounds a spend. Every entry of `model_spend_usd` is multiplied by the
     new `spent_usd` over the old, so the shares stay; a `null` mix stays
     `null`. `runs` keeps the costs as they were booked.
  5. The first correction of a window sets `window.drift` to
     `{ detected_at: now, run_id, report_at: t, booked_usd, capacity_usd, utilization, resets_at, corrected_usd, reported: false }`,
     where `booked_usd` is the spend of step 2, `capacity_usd` is `C` and
     `corrected_usd` is `utilization * C`, and records one `quota.drift`
     event at `now`. Its payload has those fields except `reported`, and
     `window_start`, `window_end`, and `runs`: the `{ run_id, cost_usd, ended_at }`
     of every entry that ended at or before `t`, which are the runs that
     make up `booked_usd`. Its envelope carries the run's id and its issue
     or agent, as a `quota.limit` event's does. A later correction of the
     same window changes `spent_usd` again and records no event.

  `quota.drift` is a kind of the event store, with no payload schema of
  its own, like `quota.limit`. An error while recording the event is
  swallowed: the book's update and the limit `observeRun` returns stand.
  A window without `runs` (the live window of a book written before this
  spec is built) gets AC-3 and no comparison. The comparison does not
  depend on `quota.plan_windows`.

  Given a capacity of 50 USD, a window whose completed runs sum to 40 USD,
  and a run costing 3 USD whose report, of the book's window, gives 0.22,
  then the spend at the report is 40, the difference is 0.80 - 0.22 = 0.58,
  the count is 1, and `spent_usd` stays 43. Given the next run, costing
  2 USD, reports 0.24 with no completion between its report and its end
  but itself, then the spend at the report is 43, the report is over, the
  count is 2, `spent_usd` becomes 0.24 * 50 + 2 = 14, `drift.booked_usd`
  is 43, `drift.corrected_usd` is 12, and the event's `runs` sum to 43.
  Given instead a second report of 0.70 (0.86 - 0.70 = 0.16), then the
  count returns to 0 and nothing is corrected. Given a difference of
  exactly 0.25, then the report is not over.

- AC-5. **A corrected window teaches the capacity nothing.** Given a
  window with `drift`, when it closes without a session limit, then no
  `closed` observation is recorded for it. Given a session-scope limit on
  key `claude` in a window with `drift`, then the limit is recorded and
  returned as today, the window is marked `sampled` and takes the stated
  reset as today, and no `hit` observation is recorded or updated. A
  window without `drift` records its observations as spec 363 AC-1 says,
  with the end AC-3 gave it. Observations already in the book are not
  changed.

- AC-6. **The drift is logged and the maintainer is told, once per
  window.** Given a tick, when the book's window has `drift` with
  `reported` false, then the tick writes one service-log line
  `{ kind: "quota-drift", window_start, window_end, booked_usd, capacity_usd, utilization, corrected_usd, run_id, runs }`,
  where `runs` is the `{ run_id, cost_usd }` of the window's entries that
  ended at or before `drift.report_at`, and sends one notification
  `{ issue: 0, gate: "infra", label: "quota-drift", text }` through the
  notifier, then sets `reported` to true under the book's lock. The text
  names the window's end, `booked_usd`, `capacity_usd` and their ratio as
  a percentage, the reported utilisation as a percentage, `corrected_usd`,
  the number of runs behind `booked_usd`, and the run id and cost of the
  five with the highest cost. Given `reported` true, or no `drift`, then
  the tick logs and sends nothing for it. `reported` is set whatever
  channel the notifier answers with, the rate limiter's `suppressed`
  included. Given the notifier or the book throws, then the error is
  logged as other tick errors are, the tick goes on, `reported` stays
  false, and the next tick tries again. Nothing clears the notice: a new
  window's drift is a new call under the same label.

## 4. Interfaces and files

The implementation may change or add only these. Every path under
tools/scheduler/ is sensitive; the ones the implementation may touch are
listed here, tests and fixtures included.

- `tools/scheduler/src/adapters/claude.ts`: AC-1, reading the report in
  the adapter's usage.
- `tools/scheduler/src/adapters/types.ts`: the optional rate_limits field
  of the Usage type (AC-1).
- `tools/scheduler/src/state/runs.ts`: the same field on the usage record
  (AC-2).
- `schemas/scheduler/usage-record.json`: the optional rate_limits object
  (AC-2).
- `tools/scheduler/src/runner/run.ts`: only if the record does not already
  take the field from the adapter's usage (AC-2), or to pass observeRun
  what AC-4's envelope needs.
- `tools/scheduler/src/quota/book.ts`: AC-3 to AC-6: the window's end, the
  comparison, the correction, the event, and the function the tick calls
  to log and send a drift not yet reported.
- `tools/scheduler/src/quota/capacity.ts`: the window's new fields (runs,
  the count of over reports, drift), the entry appended on each
  completion, and AC-5's two exclusions.
- `tools/scheduler/src/events/kinds.ts` and `schemas/scheduler/event.json`:
  the kind quota.drift, in both, since a test holds the schema's list equal
  to the source's.
- `tools/scheduler/src/service/loop.ts`: the tick's call for AC-6, beside
  the quota summary of spec 013 AC-10.
- `tools/scheduler/test/adapters-claude.test.ts`: AC-1.
- `tools/scheduler/test/fixtures/streams/`: a new stream fixture with
  reports for AC-1 and AC-2. The existing claude-success.jsonl there is
  not changed.
- `tools/scheduler/test/schema.test.ts` and `tools/scheduler/test/run.test.ts`:
  AC-2.
- `tools/scheduler/test/quota.test.ts`: AC-3 to AC-6.
- `tools/scheduler/test/e2e-event-kinds.test.ts`: its list of reserved
  kinds gains quota.drift, as it holds the other two quota kinds, since no
  end-to-end chain produces a drift.
- `tools/scheduler/test/`: the test of the tick's call (AC-6), in the loop
  test file the plan chooses.

The searches for the tests of spec 013 AC-8 and spec 363 AC-1, for the
importers of the quota book, the capacity helpers and the claude adapter,
and for the literals this spec changes found the quota, driver, standing,
replay, run, adapter, schema and event tests. Apart from the list of
reserved kinds named above, none holds an assertion this spec makes
false: their runs carry no report, so every window, observation, record
and decision in them is as it was. The files above gain assertions.

## 5. Verification

- Every criterion is held by tests that `pnpm test` runs, so CI's required
  `test` check carries them. They use fixed clocks and temporary state
  directories, never the host's book.
  - AC-1: the worked event; a stream with several reports (the last one
    wins); a report with one window missing or malformed (that window is
    `null`); no `unifiedWindows` and both windows `null` (no key); a
    missing or unparsable `written_at` (`at` is `null`); and the existing
    assertion on the usage of `claude-success.jsonl`, unchanged.
  - AC-2: the schema's valid and invalid shapes, and a runner test whose
    stream has a report, reading the usage record and the `run.ended`
    event.
  - AC-3: both worked examples; a report with a reset later than the
    window's end; a report whose `at` is outside the run (taken as the
    run's start); a stated reset in the same run still applied.
  - AC-4: the worked examples with their numbers; the boundary at exactly
    0.25; no capacity; a completion between a report and the run's end
    left out of the spend at the report and added back after the
    correction; the mix scaled and a `null` mix kept; a second correction
    with no second event; a window without `runs`; an event-store error
    that does not lose the returned limit.
  - AC-5: a corrected window that closes and one that is hit, each leaving
    the observations as they were, beside an uncorrected window that
    records as before.
  - AC-6: the log line and the notification of one tick, nothing on the
    next, the text's numbers and run ids, and a notifier that throws once.
- The implement stage runs `pnpm test:affected` and reports its output in
  the pull request's description.
- The review reads the diff, the tests and the fixtures. It checks that
  the changed files are those of section 4, that a window with `drift`
  reaches neither `recordObservation` call, that no report can move a
  window's end later, and that nothing in the comparison reads
  `quota.plan_windows` or changes `selectCapacity` or the launch decision.

## 6. Open decisions

None.
