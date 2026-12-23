# 383. While a Claude limit is recorded and no run reports, a minimal probe run refreshes the reported utilisation and the limit's reset

Status: written 2026-12-23 for issue #1536.
Amends [013-quota-planning](../013-quota-planning/spec.md) AC-3. Spec 013
is built (issue #24 is closed), so the mark is a plain mark.
Class: tooling. Domain: automation.
Parent: docs/designs/quota-from-reported-usage.md
Derives from: [quota from reported usage](../../docs/designs/quota-from-reported-usage.md)
sections 2, 4 and 6 (Claude);
[delivery-system design](../../docs/delivery-system-design.md) section 8
("Token spend is bounded by the maintainer's Anthropic and OpenAI"
subscriptions);
[013-quota-planning](../013-quota-planning/spec.md) AC-1 and AC-3 (how a
limit's reset is set and lifted);
[373-quota-book-checks-reported-utilisation](../373-quota-book-checks-reported-utilisation/spec.md)
AC-1 (the report on a Claude run's usage);
[380-claude-window-plan-measures-reported-utilisation](../380-claude-window-plan-measures-reported-utilisation/spec.md)
AC-1 (the book's latest report);
[118-expired-harness-login-pauses-scheduler](../118-expired-harness-login-pauses-scheduler/spec.md)
AC-4 (the smallest Claude run).

## 1. Goal

The account's figures reach the book only with a Claude run (spec 373), and
a recorded limit stops the runs. So the latest report (spec 380 AC-1) goes
stale exactly while a limit is recorded, and a limit whose reset was guessed
by backoff, or which lifted early, stays in the book until its time.

After this spec, while the book holds a Claude limit, no Claude run is in
flight and the latest report is older than `quota.probe_interval` (30
minutes by default), a tick starts one probe: the smallest Claude run, on
the cheapest model, outside any chain or standing agent. Its report becomes
the book's latest report. A probe that succeeds drops the limits that cover
its model. A probe that is refused with a report moves a session limit to
the reported five-hour reset and a weekly limit to the reported seven-day
reset. A probe never records a limit, never counts as a run of the window,
and is recorded as one `quota.probe` event with its cost.

### What the usage records show

The issue asks the spec to read first the usage records of the runs that
failed on a limit since spec 373 was built, to learn whether a limited run
carries a report. Read on the pipeline host on 2026-12-23:

- The first usage record with `rate_limits` ended at 2026-12-23T02:05Z.
  From then to 04:31Z there are 31 Claude records, and all 31 carry
  `rate_limits`.
- One of them failed on a limit: run `1537-spec-1-20261223T030401`, cut off
  at 03:09:20Z by `You've hit your 5-hour limit · resets 5am
  (Europe/Berlin)` (API status 429), recorded as a `claude` session limit
  with the stated reset 04:00Z. Its record carries
  `five_hour: { utilization: 1.01, resets_at: "2026-12-23T04:00:00.000Z" }`
  and `seven_day: { utilization: 0.27, resets_at: "2026-12-24T10:00:00.000Z" }`,
  with `at` 0.4 seconds before the run's end. In the stream, the
  `rate_limit_event` of the refused request has `status: "rejected"` and the
  same `unifiedWindows` shape as an allowed one, and its five-hour reset
  equals the reset the message states.

So a run that is refused does carry a report, and the report gives the
reset. The evidence is one run, and that run had started before the limit:
no record yet shows a run whose first request is refused, which is what a
probe under a limit is. The spec therefore does not rest on it. A refused
probe with a usable report moves the reset (AC-4); a refused probe without
one changes nothing, and the probe is still worth its cost, because a probe
that succeeds tells lifted from limited with or without a report.

### Decisions *(agent's call)*

The parent design leaves these to this spec. All are local constants or
local shapes, cheap to change.

- **The probe is the harness probe's command, on `claude-haiku-5-5`.** The
  claude adapter already builds the smallest Claude run for spec 118 AC-4:
  one turn, no tools, the prompt `Reply with the word ok.`. The scheduler
  names one model cheaper than the stage models, `claude-haiku-5-5`, as that
  probe's model, and the quota probe uses the same. The timeout is 60
  seconds, as there.
- **A `quota.probe` event and no usage record.** A usage record is read as
  a stage run by the stage estimates (spec 013 AC-8), by the seed of spec
  380 AC-9, by the rule-3 reconstruction through `run.ended`, and by the
  metrics, and its schema requires an issue, a stage and an attempt. A
  probe is none of these, and each reader would have to learn to leave it
  out. One event of a kind of its own carries the cost, the tokens, the
  outcome and the report, so the probes' cost is the sum of `cost_usd` over
  `quota.probe` events.
- **The probe's cost is counted nowhere in the book.** It adds no entry to
  the `since` list of spec 380 AC-1. A probe costs about a cent, against
  spans of 10 and 40 USD, and the design asks that it add nothing to what
  the plan counts.
- **The time of the last probe is in the book, under `claude_probe`.** A
  probe that fails or carries no report leaves the latest report old, so
  the report's age alone would start a probe on every tick. The start time
  survives a restart, and it is what keeps two probes from running at once:
  the interval is never shorter than five minutes and a probe never runs
  longer than its timeout.
- **A book without `claude_usage` gets no probe.** Spec 380 AC-9 creates
  and seeds that key on the first launch decision or completion after it is
  built, and a key created here would never be seeded. The case is the
  first minutes after the two specs are deployed.
- **The tick does not wait for the probe.** It makes the locked decision
  and goes on; the run and its result are applied in the background.
- **A refused probe moves only a limit whose time has not passed.** Moving
  a limit that has expired would arm it again, which is recording a limit.
  The next run finds that limit itself, as today.
- **Three outcomes.** `lifted` (the run ended `ok`), `limited` (it failed
  with API status 429) and `failed` (anything else, a timeout included).

## 2. Out of scope

- The launch decision, the rate and the measure (spec 380), and everything
  about OpenAI (spec 381).
- Ending waits already given to claims and standing agents (issue #1514).
  The probe changes only the book.
- A probe on the limited model for a model-scope limit, and any probe while
  no Claude limit is recorded.
- A switch that turns the probe off, and any change to a pause of the
  pipeline or to the start gate: neither stops the probe, which costs about
  a cent and keeps the book right for the moment work resumes.
- A notification to the maintainer about a probe, the `quota.limit` event,
  the `quota-limit` log line, `quotaSummary`, the metrics definitions and
  the console.
- The dollar window, its end, the capacity observations and the drift
  comparison (specs 013, 363 and 373 AC-3 to AC-6): a probe's report
  reaches none of them.
- The usage record and its schema, and the harness probe of spec 118.

## 3. Acceptance criteria

In these criteria a **Claude limit** is an entry of the book's `limits`
whose key is `claude` or begins with `claude:` and whose `resets_at` is
later than `now`. A **usable report** and the **time of a report** are what
spec 380 section 3 defines, with the probe's start and end as the run's.
`keyCovers` is the function of spec 013 that says whether a limit key
covers a model on a harness. Times are compared as instants.

- AC-1. **The interval is a parameter.** `agents/parameters.yaml` gains
  `quota.probe_interval`: type `duration`, default `30m`, min `5m`, max
  `24h`, mode `auto`, with a description that says what the probe is and
  names this spec. `quotaParams` returns it in milliseconds as
  `probeIntervalMs`, and 30 minutes when the store does not define it. No
  other parameter changes, values and descriptions.

- AC-2. **When a probe starts.** Given a tick, when the scheduler judges
  the probe in one locked update of the book at `now` (with the pruning of
  `in_flight` every clocked update does), then a probe starts when all of
  these hold, and otherwise nothing in the book changes and nothing is
  logged:
  1. the book holds at least one Claude limit;
  2. `in_flight` is empty;
  3. the book has the key `claude_usage`, and its `report` is `null` or
     `report.at` is at or before `now` less the interval;
  4. the book has no `claude_probe`, or `claude_probe.started_at` is at or
     before `now` less the interval.

  When they hold, the same update sets `claude_probe` to
  `{ started_at: now, run_id }`, where `run_id` is `quota-probe-` followed
  by `now` in UTC as `YYYYMMDDTHHMMSS`, and the probe runs after the lock
  is released. The judgement does not depend on `quota.plan_windows`, on a
  pause or on the start gate. Given a `claude` session limit to 04:00Z, an
  empty `in_flight`, a report of 03:09Z and an interval of 30 minutes, then
  a tick at 03:38Z starts nothing and a tick at 03:39Z starts a probe.
  Given that probe failed, then the ticks until 04:09Z start none, and the
  limit has passed by then. Given a limit only on key `pi:openai`, a Claude
  run in flight, or a book without `claude_usage`, then no probe starts.
  Given only a `claude:fable` limit with the other conditions true, then a
  probe starts.

- AC-3. **The probe run.** The probe runs the command the claude adapter's
  `probeCommand` gives for `claude-haiku-5-5` (spec 118 AC-4: one turn, no
  tools, the fixed prompt on standard input), in a new empty temporary
  directory that is removed afterwards, and is killed 60 seconds after it
  starts. It is not a stage run: it goes through neither `runStage` nor
  `observeRun`, belongs to no claim, chain or standing agent, and writes no
  run directory, no usage record, no `run.ended` event and no `in_flight`
  entry. Its stream is judged by the adapter's `judge` and its usage read
  by the adapter's `usage`, so its report is the `rate_limits` of spec 373
  AC-1. Its outcome is:
  - `lifted` when the judgement's outcome is `ok`;
  - `limited` when the judgement's outcome is `failed` and its API status
    is 429;
  - `failed` otherwise: a timeout (whatever status its retries carried), a
    command that could not be started, a stream with no result, an
    authentication failure, any other error.

- AC-4. **What the result does to the book.** Given a probe that has
  ended, when its result is applied in one locked update at `now`, then:
  1. **`failed`:** the book is not changed.
  2. **The report.** For `lifted` and `limited`, when the probe carries a
     usable report, steps 1 and 2 of spec 380 AC-1, with its AC-2, are
     applied as for a Claude completion with the probe's `run_id`, start
     and end: the report replaces the book's when its time is later, the
     pair it forms with the earlier report is evidence, and `unreported_at`
     becomes `null`. Step 3 is not applied: the probe adds no entry to
     `since`. Step 4 runs at `now`. When the probe carries no usable
     report, `claude_usage` is not changed, `unreported_at` included. The
     stored `measure` and the `quota-measure` line are left to the next
     update spec 380 AC-4 names.
  3. **`lifted`:** every key of `limits` and every key of `backoff` that
     `keyCovers` for harness `claude` and the probe's model is deleted,
     with or without a report, as `observeRun` deletes them for a run that
     ends `ok`. For `claude-haiku-5-5` these are `claude`, `claude:haiku`
     and `claude:claude-haiku-5-5`. A limit on any other key stays as it
     is.
  4. **`limited` with a usable report:** when `limits.claude` is a Claude
     limit of scope `session`, its `resets_at` becomes the report's
     five-hour `resets_at`; when it is one of scope `weekly`, the report's
     seven-day `resets_at`. The new time is capped as spec 013 AC-1 caps
     any reset, the limit's `source` becomes `stated`, and its other
     fields stay. The time may move earlier or later. A `claude` limit
     whose time has passed, a limit of scope `model` or `unknown`, and
     every other key are not changed. `backoff` is not changed.
  5. **`limited` without a usable report:** the book is not changed.
  6. **Whatever the outcome:** no key is added to `limits`; no count of
     `backoff` is added or raised; `window`, `capacity`, `costs` and
     `in_flight` are as they were; no session hit and no capacity
     observation is recorded; and no limit of harness `pi` is touched.

  Given `limits` of `claude` (session, source `backoff`, to 03:45Z),
  `claude:fable` (model) and `pi:openai`, a `backoff` count of 2 for
  `claude`, and a probe at 03:30Z that is `limited` with a report of
  `five_hour: { utilization: 1.01, resets_at: 04:00Z }` and a seven-day
  reset ahead, then `limits.claude` is to 04:00Z with source `stated`, the
  count is still 2, the other two limits are as they were, and the book's
  `report` is the probe's. Given the same book and a `lifted` probe, then
  `limits.claude` and its count are gone and the other two limits stay.
  Given a weekly `claude` limit and a `limited` probe whose seven-day reset
  is 2026-12-24T10:00Z, then the limit is to that time. Given a `limited`
  probe with no `rate_limits`, or a `failed` one whose stream held a
  report, then the book is as it was.

- AC-5. **The event and the log line.** Given a probe that has ended,
  whatever its outcome, then after AC-4 one `quota.probe` event is recorded
  at `now` with the probe's `run_id` on its envelope and neither an issue
  nor an agent, and one service-log line
  `{ kind: "quota-probe", run_id, model, outcome, reason, cost_usd, report_at, dropped, moved, ms }`
  is written. The event's payload is
  `{ run_id, model, outcome, reason, cost_usd, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, started_at, ended_at, wall_seconds, rate_limits, report_applied, dropped, moved }`:
  - `cost_usd` and the token counts are the adapter's usage, `null` where
    it gives none;
  - `reason` is `null` for `lifted`, the judgement's reason for `limited`,
    and for `failed` one of `timeout`, `not started` or the judgement's
    reason, at most 300 characters;
  - `rate_limits` is the usage's, and the key is absent when it has none;
  - `report_applied` is true when AC-4 step 2 applied a usable report;
    `report_at` on the log line is that report's time, else `null`;
  - `dropped` is the keys AC-4 step 3 deleted from `limits`, and `moved`
    is `{ key, scope, from, to }` for the limit AC-4 step 4 changed; both
    are empty arrays otherwise.

  `quota.probe` is a kind of the event store with no payload schema of its
  own, like `quota.limit`: it is in the source's list of kinds and in the
  list of `schemas/scheduler/event.json`. A probe records no `quota.limit`
  event and no `quota-limit` line, and sends no notification. An error
  while recording the event or writing the line is swallowed: the book's
  update stands.

- AC-6. **The tick starts it and is never stopped by it.** Given a tick,
  then it calls the probe once, beside the drift report of spec 373 AC-6,
  and waits only for the judgement of AC-2, not for the run. Given a probe
  of this process has not ended, then the tick starts no other. Given the
  judgement, the run or the result's update throws or rejects, then the
  error is logged as other tick errors are (`quota probe: <message>`), the
  tick and the later ticks go on, and the book is what the last completed
  update left. Given the scheduler stops or restarts while a probe runs,
  then its result is lost and nothing is recorded for it; the next probe
  starts no earlier than one interval after the lost one started.

- AC-7. **The operator's text.** `tools/README.md`, where it describes the
  quota plan, gains the sentences that say: while a Claude limit is
  recorded, no Claude run is in flight and the latest report is older than
  `quota.probe_interval`, the scheduler runs one small probe on
  `claude-haiku-5-5`; a probe that succeeds drops the limit, one that is
  refused moves a session or weekly limit to the reset Claude reports; and
  each probe is a `quota.probe` event with its cost and a `quota-probe`
  line. No existing sentence there is removed.

## 4. Interfaces and files

The implementation may change or add only these. Every path under
tools/scheduler/ and agents/ is sensitive; the ones the implementation may
touch are listed here, tests included.

- `agents/parameters.yaml`: the parameter quota.probe_interval (AC-1).
- `tools/scheduler/src/quota/probe.ts`: new. The probe: the judgement of
  AC-2 through the book, the run of AC-3 with a seam for the spawn, the
  call that applies AC-4, and the event and the line of AC-5.
- `tools/scheduler/src/quota/book.ts`: probeIntervalMs in the quota
  parameters (AC-1); the key claude_probe; the two locked updates, the
  judgement of AC-2 and the result of AC-4.
- `tools/scheduler/src/quota/utilisation.ts`: applying a report without a
  since entry (AC-4 step 2).
- `tools/scheduler/src/service/harness-probe.ts`: only to share the run of
  a probe command and the model's name with the new module; what the
  harness probe does is unchanged.
- `tools/scheduler/src/events/kinds.ts` and `schemas/scheduler/event.json`:
  the kind quota.probe, in both, since a test holds the schema's list
  equal to the source's (AC-5).
- `tools/scheduler/src/service/loop.ts`: the tick's call and its guard
  (AC-6).
- `tools/scheduler/bin/scheduler.ts`: the probe given to the loop with the
  claude adapter, the parameter store and the service log.
- `tools/scheduler/test/quota-probe.test.ts`: new. AC-1 to AC-5.
- `tools/scheduler/test/loop-quota-probe.test.ts`: new. AC-6.
- `tools/scheduler/test/parameters.test.ts`: the definition of AC-1.
- `tools/scheduler/test/e2e-event-kinds.test.ts`: its list of reserved
  kinds gains quota.probe, as it holds the other quota kinds, since no
  end-to-end chain produces a probe.
- `tools/scheduler/test/helpers/`: the loop helpers, where a helper builds
  the loop's dependencies and must give it a probe that does nothing.
- `tools/README.md`: AC-7.

The searches for the tests of spec 013 AC-3 (by spec number and then by
criterion), for the importers of the quota book, the harness probe and the
event kinds, and for the names of the parameters in `agents/parameters.yaml`
found the quota, quota-utilisation, driver, standing, run, harness-probe,
host, parameters, schema and event-kind tests under tools/scheduler/test/.
Apart from the list of reserved kinds named above, none holds an assertion
this spec makes false: no test in them starts a probe, the probe is an
optional dependency of the loop, and a book without claude_probe reads as
before. The files above gain assertions.

## 5. Verification

- Every criterion but AC-7 is held by tests that `pnpm test` runs, so CI's
  required `test` check carries them. They use fixed clocks, temporary
  state directories and a stand-in for the spawned command, never the
  `claude` command, the host's book or its sign-in.
  - AC-1: the definition's type, default, bounds and mode; `quotaParams`
    with the parameter set and with a store that lacks it.
  - AC-2: the worked examples at 03:38Z and 03:39Z; each of the four
    conditions failing alone; a `null` report; an expired limit; a `pi`
    limit; `claude_probe` written with its `run_id`; no second start
    inside the interval after a failed probe.
  - AC-3: the command and its working directory; each outcome from a
    stream fixture (an `ok` result, a result with status 429, a timeout
    whose retries carried 429, a spawn that fails, an empty stream); no
    usage record, run directory or `in_flight` entry after a probe.
  - AC-4: the worked examples with their times; a report earlier than the
    book's (nothing replaced, `unreported_at` cleared); `since` unchanged;
    a pair formed with the earlier report; a `lifted` probe without a
    report; an expired `claude` limit not moved; a reset past the cap of
    spec 013 AC-1; and a whole-book comparison showing `window`,
    `capacity`, `costs`, `backoff` and `in_flight` unchanged for each
    outcome.
  - AC-5: the event's payload and envelope read from the event store for
    each outcome, the log line, no `quota.limit` event, and an event store
    that throws without losing the book's update.
  - AC-6: one call per tick; a probe that never ends not holding the tick
    and stopping a second start; a probe that rejects logged and the next
    tick running.
- AC-7's sentences are read by the review.
- The implement stage runs `pnpm test:affected` and reports its output in
  the pull request's description.
- The review reads the diff and the tests. It checks that the changed
  files are those of section 4, that the probe reaches neither `runStage`
  nor `observeRun`, that nothing in it writes `limits` except the deletion
  of AC-4 step 3 and the move of step 4, that the run happens outside the
  book's lock, and that no error of the probe can throw out of the tick.

## 6. Open decisions

None.
