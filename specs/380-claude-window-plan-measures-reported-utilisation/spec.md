# 380. The Claude window plan measures the five-hour window and the week in reported utilisation

Status: written 2026-12-23 for issue #1535.
Amends [373-quota-book-checks-reported-utilisation](../373-quota-book-checks-reported-utilisation/spec.md)
section 1 (its first decision) and section 2;
[013-quota-planning](../013-quota-planning/spec.md) AC-8;
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-2 and AC-9;
[289-window-plan-keeps-a-margin](../289-window-plan-keeps-a-margin/spec.md) AC-4;
[306-deferred-stage-runs-on-its-fallback](../306-deferred-stage-runs-on-its-fallback/spec.md)
AC-1, AC-3, AC-4, AC-5 and AC-6;
[363-window-capacity-keeps-its-evidence](../363-window-capacity-keeps-its-evidence/spec.md)
AC-2 and AC-5; and
[370-pipeline-stop-runs-first](../370-pipeline-stop-runs-first/spec.md) AC-5
and AC-8. All seven are built: issues #1040, #24, #519, #1193, #1309 and
#1465 are closed, and issue #965 (spec 370) closed on 2026-12-23 with pull
request #1518, after the parent design and this issue's text were written,
so the marks on spec 370 are plain marks.
Class: tooling. Domain: automation.
Parent: docs/designs/quota-from-reported-usage.md
Derives from: [quota from reported usage](../../docs/designs/quota-from-reported-usage.md)
sections 2, 3 and 6 (Claude);
[delivery-system design](../../docs/delivery-system-design.md) section 8
("Token spend is bounded by the maintainer's Anthropic and OpenAI"
subscriptions);
[ADR 0041](../../docs/decisions/0041-window-capacity-is-evidence-not-an-unhit-ceiling.md).

## 1. Goal

The window plan defers a strong-tier Claude launch by comparing dollars the
pipeline's own runs reported with a capacity learned from earlier windows.
That sum knows nothing of the account, and the maintainer turned
`quota.plan_windows` off on 2026-12-22 because it deferred work the account
had room for. Every Claude run already reports the account's position
(spec 373: `rate_limits` on the usage record).

After this spec the launch decision of a stage the window plan covers
starts from the reported utilisation of the five-hour window and of the
week, and uses dollars only to look ahead from the last report:

```
projection = reported utilisation + rate × (dollars since the report + dollars in flight + the candidate's estimate)
```

A five-hour projection above the full window defers the launch as a
deferral does today. A seven-day projection above the full week is a
forecast weekly limit. The rate, in points of utilisation per dollar, is
learned from pairs of reports of the same real window. Without a rate, or
when the figures are not current, the decision is today's dollar
comparison, and the service log says which measure is in use.

### Decisions *(agent's call)*

The parent design leaves these to this spec. All are local constants or
local shapes, cheap to change.

- **No margin below the full window or the full week.** A launch is
  deferred when a projection is strictly above 1. The projection already
  leans high: an estimate is the highest of a stage's last ten costs
  (spec 289 AC-2), every run in flight is reserved whole, and a run that
  ended after the report is counted whole though part of it is already in
  the reported figure. A further margin would hold back part of the
  subscription for use outside the pipeline, which nobody has asked for.
- **A sample is a span of pairs, not one pair.** The utilisation is
  reported in whole points. One point of the week is several dollars, so
  the ratio of a single pair a few dollars wide is mostly 0 or far too
  high. Consecutive pairs of one real window are summed into a span until
  it holds 10 USD (five-hour) or 40 USD (seven-day), and the span's points
  over its dollars is one sample.
- **The rate is the lower median of the samples.** Use outside the
  pipeline can only raise a sample, so the estimator takes a central
  figure and, of two middle ones, the lower. A single span with heavy
  outside use moves a median by at most one rank.
- **By model where a span is one model's.** A span with at least 90% of
  its dollars on one model is that model's sample. A model with four such
  samples has its own rate; every other dollar is converted at the general
  rate over all samples. A regression over mixed spans would need more
  evidence than the plan can wait for.
- **Four samples make a rate.** An error in the rate touches only the
  slice since the last report (design section 3), so the measure may start
  from little evidence.
- **Both rates or neither.** The utilisation measure is in use only when
  the five-hour and the seven-day window both have a general rate. One
  launch is then never judged by two measures.
- **The evidence and the samples live in the book, under the key
  `claude_usage`,** beside the latest report. They are written under the
  book's lock, in the same update as the completion that produced them.
- **The existing usage records seed the evidence once.** Records written
  since spec 373 was built already hold reports, so the rate does not wait
  for new runs.
- **A deferral keeps `cause: "window"`.** The driver, the standing runner
  and the `quota_hours` metric read that value. The event says which
  window in a new field.

## 2. Out of scope

- The probe that refreshes the report while a limit is recorded (the
  sibling `claude-usage-probe-while-limited`), everything about OpenAI (the
  sibling `openai-usage-read-through-codex`), and ending waits already
  given (issue #1514).
- The dollar window, the capacity observations, `selectCapacity`,
  `exceedsCapacity`, and spec 373 AC-1 to AC-6: unchanged. They are the
  fallback and the evidence the maintainer's comment still asks for.
- The estimates and the in-flight reservations (specs 260 and 289):
  unchanged, in dollars.
- Which launches the plan covers: a strong-tier stage decided on Claude,
  with `quota.plan_windows` on and a cost history, as today. A
  standard-tier stage is not deferred.
- Any parameter value or new parameter. `quota.plan_windows` stays as the
  maintainer set it.
- A limit the book holds: it is still judged before the plan, as today.
- The stages' prompts, the metrics definitions and the console.

## 3. Acceptance criteria

In these criteria a **Claude completion** is an `observeRun` call whose
usage has `harness: "claude"`, and its `cost` is its `cost_usd` when that
is a number and 0 otherwise. The **time of a report**, `t`, is what spec
373 AC-3 defines: `rate_limits.at` when it lies from the run's
`started_at` to its `ended_at` inclusive, and the run's `started_at`
otherwise. A **usable report** is a `rate_limits` whose `five_hour` and
`seven_day` are both non-null and whose two `resets_at` are both later
than `t`. The two **windows** are `five_hour` and `seven_day`. Times are
compared as instants, not as strings.

- AC-1. **The book keeps the latest report.** The book gains the key
  `claude_usage`:

  ```
  { report: { at, run_id, five_hour: { utilization, resets_at }, seven_day: { utilization, resets_at } } | null,
    unreported_at: string | null,
    since: { run_id, model, cost_usd, ended_at }[],
    open: { five_hour: Span | null, seven_day: Span | null },
    samples: { five_hour: Sample[], seven_day: Sample[] },
    deferred: { five_hour: Record<string, string>, seven_day: Record<string, string> },
    measure: "utilisation" | "dollars" }
  Span = { resets_at, points, usd, model_usd: Record<string, number> }
  Sample = Span & { closed_at, bucket }
  ```

  Given a Claude completion, when `observeRun` has done what it does today
  for the window (the completion added, spec 373 AC-3 and AC-4 applied),
  then in the same locked update:
  1. When the completion has a usable report and the book has no `report`
     or `t` is later than `report.at`: AC-2 is applied to the two reports;
     then `report` becomes `{ at: t, run_id, five_hour, seven_day }` with
     the figures as reported, and `since` keeps only its entries whose
     `ended_at` is later than `t`.
  2. When the completion has a usable report, `unreported_at` becomes
     `null`, also when the report is not later than `report.at` (runs end
     out of order; such a report replaces nothing and forms no pair).
     Otherwise `unreported_at` becomes the run's `ended_at`.
  3. When the book has a `report`, the entry
     `{ run_id, model, cost_usd: cost, ended_at }` is appended to `since`
     when the run carried that report or its `ended_at` is later than
     `report.at`. With no `report`, `since` stays empty.
  4. When `report.seven_day.resets_at` is at or before `now`, the entries
     of `since` that ended at or before it are dropped.

  This does not depend on `quota.plan_windows`, on the run's outcome or on
  its tier. Given a book whose report is of 17:01Z and a completion whose
  usable report is of 16:55Z, then `report` is unchanged, `unreported_at`
  is `null`, and the run's entry is in `since` when it ended after 17:01Z.

- AC-2. **Pairs of reports of the same real window are the evidence.**
  Given step 1 of AC-1 with an earlier `report` (the old) and the usable
  report that replaces it (the new, at `t`). Let the **dollars between
  them** be the entries of `since` whose `ended_at` is at or before `t`,
  with `D` their summed `cost_usd` and their sums by `model`. For each
  window separately:
  1. When the old and the new `resets_at` of that window differ, the
     window's `open` span becomes `null` (a span never crosses a reset)
     and there is no pair.
  2. When they are equal, `D` is above 0 and the new `utilization` less
     the old is 0 or more, that is a pair: the window's `open` span (a new
     one with that `resets_at`, zero points and zero dollars, when it is
     `null`) gains the difference in `points`, `D` in `usd` and the sums
     by model in `model_usd`. Equal resets with `D` of 0, or with a
     utilisation that fell, are no pair and change nothing.
  3. When the `open` span's `usd` has reached 10 (five-hour) or 40
     (seven-day), it is closed: it is appended to the window's `samples`
     with `closed_at: t` and its `bucket`, and `open` becomes `null`. The
     `bucket` is the model whose share of `model_usd` is at least 0.9, or
     `mixed` when there is none. Each window keeps the 12 samples of each
     bucket with the latest `closed_at`.

  Given reports at 17:01Z and 17:20Z with the same two resets, a five-hour
  utilisation of 0.31 then 0.37, a seven-day one of 0.09 then 0.10, and
  one run on `claude-fable-5-2` costing 3 USD that ended at 17:10Z, then
  the five-hour span gains 0.06 points and 3 USD and the seven-day span
  0.01 points and 3 USD, and neither closes. Given the next pair adds
  8 USD to each, then the five-hour span (11 USD) closes as a sample of
  bucket `claude-fable-5-2` and the seven-day span (11 USD) stays open.

- AC-3. **The rate is the lower median of the samples.** The ratio of a
  sample is `points / usd`. The lower median of `n` values is the value
  at 0-based position `floor((n - 1) / 2)` of their ascending order. For
  a window:
  - its **general rate** is the lower median of the ratios of its 12
    samples with the latest `closed_at` over all buckets, and exists when
    it has at least 4 samples;
  - the **rate of a model** is the lower median of the ratios of that
    model's bucket when the bucket has at least 4 samples, and the
    general rate otherwise.

  A rate of 0 is a rate. Given five-hour samples with ratios 0.05, 0.018,
  0.02 and 0.02, then the general rate is 0.02. Given three samples, then
  there is no rate. Given a fifth sample of ratio 0.5 (a span with heavy
  outside use), then the rate is still 0.02.

- AC-4. **Which measure decides, and the log line on each change.** The
  measure at `now` is `utilisation` when all of these hold, and `dollars`
  otherwise, with the first reason that fails:
  1. the book has a `report` (`no-report`);
  2. both windows have a general rate (`no-rate`);
  3. the figures are current: `unreported_at` is `null`, or
     `report.five_hour.resets_at` is at or before `now` and later than
     `unreported_at` (no Claude run has completed since the latest
     report's reset) (`stale-report`).

  Given a locked update of `observeRun` for a Claude completion or of
  `planLaunch`, when its work is done and the measure at `now` differs
  from `claude_usage.measure` (a book without the field counts as
  `dollars`), then `claude_usage.measure` is set and one service-log line
  `{ kind: "quota-measure", measure, reason, report_at, five_hour_rate, seven_day_rate }`
  is written through the log the caller passed, or the service log file
  when it passed none, as the `quota-capacity-migrated` line is. `reason`
  is present only for `dollars`; `report_at` and the two general rates are
  `null` when there is none. No line is written while the measure stays
  the same, whatever the reason, and none per tick. The line does not
  depend on `quota.plan_windows`, so the log shows that the utilisation
  measure is ready before the setting is turned on. A failure to write
  the line never fails the update.

  Given the measure is `dollars`, then `decide`, `reservationHold` and
  everything they return are what they are today: the comparison against
  `selectCapacity`, the once-per-window key in `window.deferred`, the
  routes, the reasons and the payloads. Given the measure is
  `utilisation`, then AC-5 to AC-7 apply and neither function calls
  `selectCapacity` or reads `window.spent_usd` or `window.deferred`. A
  launch may therefore be deferred once under each measure when the
  measure changes inside a window.

- AC-5. **The projection.** Given the measure is `utilisation` and a
  launch for which `decide`, after the limits of the book as today, has
  `quota.plan_windows` on, a `strong` tier, a decided harness of Claude
  and a cost history for `<stage>|<decided model>`. A live dollar window
  is not required. For a window `K`:
  - `U` is `report[K].utilization` when `report[K].resets_at` is later
    than `now`, with every entry of `since` counted. Otherwise `U` is 0
    and only the entries of `since` that ended after that reset count.
  - The dollars by model are: the counted entries' `cost_usd` by their
    `model`; the reservation of every other Claude entry in flight, by
    the entry's model, computed as today (the highest of the last ten
    costs of its `<stage>|<model>`, 0 without a history, the request's
    own key left out); and the candidate's estimate, the highest of its
    last ten costs, on the decided model.
  - `projection = U + Σ over models of rate of the model (AC-3, window K) × its dollars`.
  - The window is **over** when `projection > 1`. Equality launches.
  - The window's **end** is `report[K].resets_at` when it is later than
    `now`; otherwise `now` plus `quota.session_window` for `five_hour`
    and `now` plus seven days for `seven_day`, the latest a window that
    began after the passed reset can end.
  - The key `<what>|<stage>` is **already deferred** for `K` while
    `deferred[K]` holds it with a time later than `now`. Entries with a
    time at or before `now` are dropped when the book is next updated.

  `decide` judges `seven_day` first and then `five_hour`, skipping a
  window whose key is already deferred, and defers on the first window
  that is over (AC-6). With neither over it returns the `run` it returns
  today, and `planLaunch` writes the in-flight entry as today.

  Given a five-hour rate of 0.02, a report of 0.62 whose reset is ahead,
  6 USD since the report, 4 USD in flight, a week that is not over and an
  estimate of 5 USD, then the projection is 0.92 and the launch runs.
  Given an estimate of 10 USD, then it is 1.02 and the launch is
  deferred. Given a report whose five-hour reset has passed, with 6 USD
  of `since` ended before the reset and 2 USD after it, then `U` is 0 and
  2 USD count. Given a rate of 1/32, a utilisation of 0.5 and 16 USD in
  all, then the projection is exactly 1 and the launch runs.

- AC-6. **A deferral for the five-hour window is a forecast session
  limit; one for the week is a forecast weekly limit.** Given AC-5 finds
  window `K` over, then the launch's route is the one `limitRoute` gives
  for the same request and a copy of the book with one forecast limit on
  key `claude` added, of scope `session` for `five_hour` and `weekly` for
  `seven_day`, ending at the window's end: the function spec 306 AC-2
  names, given the scope. A request with `noSessionRoute` has no route
  for either window (spec 306 AC-4).
  - With a route, the decision is `run` on that model and its harness
    with the note
    `{ kind: "quota-fallback", from: <the request's model>, key: "claude", cause: "window", defer }`.
    No event is recorded, no key is added to `deferred[K]`, and no
    in-flight entry is written, as in spec 306 AC-1.
  - Without one, the decision is
    `{ kind: "wait", until, key: "claude", scope, reason, defer }` with
    `scope` `session` or `weekly`. `until` is the earlier of the window's
    end and the earliest reset among the route's limited candidates, as
    spec 306 AC-3 computes it. Only when `until` is the window's end is
    `deferred[K][<what>|<stage>]` set to it: once per stage per window,
    and once per stage per week.
  - `defer` is
    `{ measure: "utilisation", window: K, estimate, in_flight, since_usd, utilization, ahead, projection, report_at }`:
    the candidate's estimate, the summed reservations in flight, the
    summed counted entries of `since`, `U`, `projection - U`, the
    projection, and `report.at`. It has no `spent` and no `capacity`.
  - `reason` is
    `deferred to the five-hour window's reset: reported P% + ahead A% (since the report S + in flight F + estimate E USD) > 100%`,
    or the same with `the week's reset`, where `P` and `A` are `U` and
    `ahead` times 100, rounded to whole numbers, and `S`, `F` and `E`
    have two decimals.

  Given the deferred launch of AC-5 on a spec request whose fallback is
  `openai/gpt-6.1-sol` with nothing limited, then it runs on
  `openai/gpt-6.1-sol`. Given a rescue, which has no route, and a
  reported five-hour reset at 18:00Z, then it waits until 18:00Z with
  scope `session`, and a second decision for the same key before 18:00Z
  is not deferred for the five-hour window again. Given a week that is
  over with its reported reset at 2026-12-24T10:00Z, then a rescue waits
  until then with scope `weekly`, a review request runs on its peer, and
  the five-hour window is not judged for that decision. Given the week's
  key is already deferred and the five-hour window is over, then the
  launch is deferred for the five-hour window.

- AC-7. **A stopper's protected dollars are one more term.** Given the
  measure is `utilisation` and the conditions of spec 370 AC-5 other than
  a live dollar window and a capacity (planning on, a strong tier, a
  candidate decided on Claude with an estimate, at least one stopper
  ahead of it with known remaining work), when `reservationHold` judges
  the candidate, then for each window the protected dollars of spec 370
  AC-4, grouped by their decided models, are added to the dollars of
  AC-5, and the launch is held when either window's projection is above
  1, `seven_day` judged first. The already-deferred keys are neither read
  nor written by a hold. Equality admits. The hold's `detail` is
  `{ measure: "utilisation", window, window_end, utilization, since_usd, in_flight, estimate, reserved, projection, known, unknown, stoppers }`,
  where `window_end` is the window's end of AC-5 and the rest are as in
  AC-6 and spec 370 AC-8; it has no `spent` and no `capacity`. With no
  protected dollars there is no hold. Everything else of spec 370 AC-5
  and AC-6 holds as written, for `planLaunch`, `admitPinnedRun` and
  `headroomHeldNow` alike. Given a rate of 1/32 for every model, a
  utilisation of 0.5, nothing since the report or in flight, 8 USD
  protected and a candidate of 8 USD, then the projection is 1 and the
  launch is admitted; given a candidate of 9 USD, then it is held.

- AC-8. **The event and the log lines say which window and give the
  figures.** Given a `wait` of AC-6, then `planLaunch` records one
  `quota.deferred` event as today, whose payload is
  `{ key: "claude", scope, resets_at: until, stage, model, cause: "window" }`
  with every field of `defer` beside them, so it gains `measure`,
  `window`, `since_usd`, `utilization`, `ahead`, `projection` and
  `report_at` and has no `spent` or `capacity`. The `quota-defer` and
  `quota-fallback` log lines of the driver and the standing runner carry
  the same `defer` fields, since both spread it. A deferral under the
  `dollars` measure has exactly today's payload, with no `measure` field.
  The driver and the standing runner treat the `wait`, the routed `run`
  and the hold as they treat today's.

- AC-9. **The usage records seed the evidence once.** Given a locked
  update of `observeRun` or `planLaunch` on a book without the key
  `claude_usage`, then before anything else of this spec the key is
  created with `report: null`, `unreported_at: null`, empty `since`,
  `open`, `samples` and `deferred`, and `measure: "dollars"`, and every
  usage record in the state's usage directory with `harness: "claude"`
  (the run `observeRun` is observing left out, a record that does not
  parse skipped) is applied to it in ascending `ended_at` as steps 1 to
  3 of AC-1 with AC-2 would apply a completion. Step 4 and AC-4 then run
  once at `now`. A book that has the key is never seeded again. Given
  records that yield four samples for each window, then the first update
  after this spec is built writes the `quota-measure` line for
  `utilisation`. Given a usage directory with no report, then the key is
  created with no report and the measure stays `dollars` without a line.

- AC-10. **Nothing else changes, and the operator's text says the new
  rule.** `agents/parameters.yaml` is unchanged, values and descriptions.
  The kinds of the event store, the usage record and its schema, the
  claim, `quota.limit` events, `quotaSummary`, the limit routing of a
  limit the book holds, and the window's dollar bookkeeping are
  unchanged. `tools/README.md`, where it describes what a full window
  does (spec 306 AC-7), gains the sentences that say: the plan measures
  the five-hour window and the week in the utilisation Claude reports,
  with dollars only from the last report on; a week forecast full routes
  a stage as a weekly limit does and otherwise waits to the reported
  weekly reset; and with no rate or no current report the plan compares
  dollars as before, the `quota-measure` line saying which. No existing
  sentence there is removed. The implementation pull request's
  description says that `quota.plan_windows` is ready to be turned back
  on, that the pull request changes no parameter value, and that with the
  setting on the plan compares dollars until a `quota-measure` line
  reports `utilisation`.

## 4. Interfaces and files

The implementation may change or add only these. Every path under
tools/scheduler/ is sensitive; the ones the implementation may touch are
listed here, tests included.

- `tools/scheduler/src/quota/book.ts`: the `claude_usage` key and its
  types; the calls in `observeRun` and `planLaunch` (AC-1, AC-4, AC-9);
  the two measures in `decide` and `reservationHold` (AC-4 to AC-7); the
  scope given to the route of a forecast limit (AC-6); the `Defer` and
  `HeadroomHold` types (AC-6, AC-7).
- `tools/scheduler/src/quota/utilisation.ts`: new. The functions without
  input or output that AC-1 to AC-5 describe: applying a completion, the
  pairs, spans and samples, the rates, the measure and the projection.
- `tools/scheduler/test/quota-utilisation.test.ts`: new. AC-1 to AC-9.
- `tools/scheduler/test/quota.test.ts`: only where an assertion compares
  a whole book, which now has the key `claude_usage`.
- `tools/scheduler/test/driver-1.test.ts`: a chain stage deferred for the
  week and one routed for it (AC-6, AC-8).
- `tools/scheduler/test/standing.test.ts`: a standing agent that waits to
  the reported weekly reset (AC-6, AC-8).
- `tools/scheduler/test/pipeline-priority-integration.test.ts`: the hold
  of AC-7 at its boundary.
- `tools/README.md`: AC-10.

The chain driver, the standing runner, the loop, the capacity helpers and
the event kinds under tools/scheduler/src/ need no change: the driver and
the standing runner spread `defer` and the hold's `detail` into their log
lines and pass `until` on.

The searches for the tests of the criteria this spec marks (specs 013,
260, 289, 306, 363, 370 and 373, by spec number and then by criterion),
for the importers of the quota book, and for `quota.deferred`,
`quota-defer`, `cause: "window"` and the deferral's reason found the
quota, driver, standing, priority, replay, reflection, filer and
end-to-end tests under tools/scheduler/test/. None of them holds an
assertion this spec makes false, apart from a comparison of a whole book:
no run in them carries enough reports to make a rate, so the measure in
them is `dollars`, every decision, payload, reason and log line is as it
was, and no `quota-measure` line is written. The replay test of spec 363
AC-6 (quota-capacity-replay.test.ts) pins the dollar comparison, which
stays as the fallback, and is not changed. The files above gain
assertions.

## 5. Verification

- Every criterion is held by tests that `pnpm test` runs, so CI's required
  `test` check carries them. They use fixed clocks and temporary state
  directories, never the host's book or usage records.
  - AC-1: a first report; a later one replacing it; an earlier one
    replacing nothing and clearing `unreported_at`; a completion with one
    window `null` setting `unreported_at`; `since` across a replacement;
    the drop after a passed seven-day reset.
  - AC-2: the worked example with its numbers; a changed reset dropping
    the open span; zero dollars and a fallen utilisation forming no pair;
    the close at 10 and at 40 USD; a `mixed` bucket; the thirteenth sample
    of a bucket dropping the oldest.
  - AC-3: the worked examples; a model with four samples of its own and
    one with three; an even and an odd count.
  - AC-4: each of the three reasons; the passed-reset case of condition 3;
    one line on each change and none while the measure stays; no
    `selectCapacity` consulted under `utilisation` (a book whose dollar
    comparison would defer launches when the projection is under 1, and a
    book whose dollar comparison would launch defers when it is over).
  - AC-5 and AC-6: the worked examples with their numbers, the exact
    boundary in binary-exact figures, the order of the two windows, each
    route and wait, `noSessionRoute`, the already-deferred key and its
    expiry, the earliest-peer-reset wait that sets no key, and the reason
    string.
  - AC-7: the boundary example through `planLaunch`, `admitPinnedRun` and
    `headroomHeldNow`, and no hold without protected dollars.
  - AC-8: the event's payload under each measure, read from the event
    store, and the driver's and the standing runner's log lines.
  - AC-9: a seeded book equal to the one the same completions build when
    observed in order; the observed run left out; no second seed.
- AC-10's unchanged files are checked by the review on the list of
  changed files it is handed, and the pull request's statements on its
  description. The README's sentences are read by the review.
- The implement stage runs `pnpm test:affected` and reports its output in
  the pull request's description.
- The review reads the diff and the tests. It checks that the changed
  files are those of section 4, that under the `dollars` measure `decide`
  and `reservationHold` are today's code paths unchanged, that nothing
  under the `utilisation` measure reads `selectCapacity`, and that no
  failure in the new code can throw out of `observeRun` or `planLaunch`
  other than as the book's own read and write fail today.

## 6. Open decisions

None.
