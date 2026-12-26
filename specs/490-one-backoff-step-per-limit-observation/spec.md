# 490. Runs that meet one limit together take one backoff step, and one launch tries a lapsed backoff first

Status: written 2026-12-26 for issue #1467 (delivery plan #1464, kind other).
Amends [013-quota-planning](../013-quota-planning/spec.md) AC-1 and AC-3 (a
backoff step is taken once per observation of a limit, not once per run that
reports it, AC-1 here) and AC-6 (a model is also blocked while another
launch's trial of a lapsed backoff settles, AC-5 here), and
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-8 (the event of a run that adds nothing to the standing limit carries that
limit, AC-2 here). Specs 013 and 260 are built (issues #24 and #519 are
closed), so the marks are plain. This is not a correction: it changes what
those criteria ask.
Class: bug. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 (token spend is bounded by the maintainer's Anthropic and OpenAI
subscriptions);
[013-quota-planning](../013-quota-planning/spec.md) AC-1 and AC-3 (the
backoff of a limit with no stated reset) and AC-6 (a blocked model starts no
run);
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-8 (a limit hit is an event);
[386-quota-wait-follows-the-book](../386-quota-wait-follows-the-book/spec.md)
AC-1 and AC-2 (a limit wait is judged on every tick by the launch decision,
which this spec changes and that spec then follows);
[381-openai-usage-read-through-codex](../381-openai-usage-read-through-codex/spec.md)
AC-8 (when ChatGPT's limit gets a stated reset, which this spec leaves alone).

## 1. Goal

A limit whose message names no reset is waited out by backoff: fifteen
minutes for the first hit of its key, doubling for each further hit, at most
four hours (spec 013 AC-3). `observeRun` in
tools/scheduler/src/quota/book.ts takes one such step for every run that
reports the limit. Runs that were started together and are refused together
are therefore counted as repeated failures of the wait, although they are one
observation of the limit. From the event store, as delivery plan #1464 reads
it:

- At 07:34:12.852Z, 07:34:12.945Z and 07:34:14.075Z on 2026-12-20 the runs
  of #827, #1409 and #832 met ChatGPT's subscription limit. The reset of
  `pi:openai` went from 08:34Z to 09:34Z to 11:34Z in 1.2 seconds. #905's
  question check, which had no other route, then waited from 10:01:48Z to
  11:34:25Z, and #834's spec from 10:42Z to 11:34Z. Both ran at once after
  that. When the subscription recovered is not known.
- At 13:48Z two runs did the same (15 to 30 minutes), and at 14:19Z two more
  (one to two hours).
- At 16:20Z, when a backoff ended, four reviews were launched together
  against the same limit and all four failed.

After this spec a backoff step is taken once per observation: a run that
started before the reset of the limit already recorded under its key changes
neither that reset nor the count. And when a backoff ends, one launch tries
the limit first. The other launches on the models that limit covers wait, or
take the route a limit would give them, until that run has met the limit
again, has ended `ok`, or has run for two minutes without being refused.

## 2. Out of scope

- The lengths of the backoff (fifteen minutes to four hours, and the one
  minute of a just-reset hit) and every parameter. No parameter is added.
- A limit with a stated reset. When its reset passes, every waiting stage may
  start, as today: the trial of AC-4 is for a lapsed limit of source
  `backoff` only.
- When ChatGPT's limit gets a stated reset from a Codex read (spec 381 AC-8),
  and the Claude usage probe (spec 383). Both are as they are; a 429 that
  spec 381 AC-8 gives a stated reset is no backoff hit.
- A run that starts with no launch decision (a resumed session, a
  conversation turn; spec 013 section 4, "Not gated"). It is not held behind
  a trial and takes no trial mark. When such runs meet a limit together, AC-1
  makes them one step.
- The window plan and its deferrals (issue #1465 and specs 289, 306, 380),
  the in-flight entries, the reserved-headroom hold, and how many runs a tick
  starts.
- A new store. The trial mark is a field of an existing limit entry in the
  quota book (the state directory's quota.json), whose dataset and
  classification in the recovery catalog do not change.

## 3. Acceptance criteria

Definitions.

- A **backoff hit** is a run's 429 for which `observeRun` on `main` takes a
  backoff step: its message gives no reset the parser reads, or gives one
  that is just reset (spec 013 AC-1), and spec 381 AC-8 gave it no stated
  reset.
- The **standing limit** of a key is the entry the book holds under that key,
  whether its reset is ahead or past. (As on `main`, an entry stays in the
  book after its reset until a run the key covers ends `ok`, a later hit
  replaces it or a usage read removes it.)
- A backoff hit is **the same observation** as the standing limit of its key
  when the run's `started_at` is earlier than that limit's `resets_at`. With
  no standing limit under the key, or a run that started at or after its
  reset, the hit is a **new observation**.
- A limit entry may carry a **trial mark**, the field
  `trial: { what, stage, at }`: the request (`issue:<n>` or `agent:<name>`,
  and the stage) whose launch decision took the trial, and the time of that
  decision. The mark **settles** two minutes after `at` (a constant,
  `TRIAL_SETTLE_MS`).
- A key **awaits a trial** at an instant when its standing limit has source
  `backoff`, a reset at or before that instant, and no trial mark.

**One step per observation**

- AC-1. **The same observation changes neither the reset nor the count.**
  Given a standing limit under key K and a backoff hit for K that is the same
  observation, when `observeRun` handles the run, then the book's entry under
  K is deep-equal to what it was (`resets_at`, `source`, `reason`, `hit_at`,
  `run_id` and a trial mark it carries) and the backoff count of K is what it
  was. This holds whatever the standing limit's source, and whether its reset
  is ahead or past when the run ends.

  For example (the incident): no limit stands under `pi:openai`, and no
  usable Codex read gives a reset. Runs A, B and C on OpenAI models started
  at 07:30:00Z, 07:30:01Z and 07:30:02Z. A ends at 07:34:12.852Z on ChatGPT's
  limit message: a new observation, so the book holds `pi:openai` with source
  `backoff`, reset 07:49:12.852Z and count 1. B ends at 07:34:12.945Z and C
  at 07:34:14.075Z on the same message: the entry still has reset
  07:49:12.852Z, `hit_at` 07:34:12.852Z and A's `run_id`, and the count is 1.

  *(agent's call: the rule compares the run's start with the standing reset,
  as the issue words it, so a run cut by a 429 after the standing reset that
  started before it adds no step either; the trial of AC-4 then finds within
  one launch whether the limit still holds)*

- AC-2. **What such a run reports.** Given the case of AC-1, then `observeRun`
  returns the standing limit unchanged, so the `quota.limit` event the runner
  records for the run (spec 260 AC-8) has the run's own `run_id`, `stage` and
  `model` and the standing limit's `key`, `scope`, `resets_at` and `source`,
  and the `quota-limit` log line of the stage or agent carries the same. In
  the example of AC-1 the three events carry one `resets_at`. The stage or
  agent is postponed as spec 013 AC-5 and AC-7 say, by `waitAfterLimit`
  unchanged: to the standing reset while it is ahead, else fifteen minutes
  from now, as for any 429 whose model nothing blocks. Everything else
  `observeRun` does with a run that ends on a 429 is as on `main`: the run's
  in-flight entry is removed, a Claude run's cost and report are booked, and
  a hit under key `claude` with scope `session` leaves the session-hit
  evidence of spec 260 AC-2 as a hit with no stated reset does today.

- AC-3. **A new observation takes the step as before.** Given a backoff hit
  that is a new observation, then spec 013 AC-1 and AC-3 apply as on `main`:
  the wait is the step of the key's count (one minute for the first
  just-reset hit), the count rises by one, and the entry is replaced by one
  that carries no trial mark. Given six runs that each start at the reset the
  previous one left and each end on a hit with no stated reset, then the
  waits are 15, 30, 60, 120, 240 and 240 minutes. A run that starts exactly
  at the standing reset is a new observation. A run of a covered model that
  ends `ok` deletes the entry and the count, as on `main`.

**One launch tries a lapsed backoff**

- AC-4. **The first launch decision takes the trial.** Given `planLaunch`
  decides `run` for a request, on model M (the model the run will start on,
  after any routing), the decision is not turned into a reserved-headroom
  hold, and one or more keys that cover M await a trial at the decision's
  time, then the same locked update that makes the decision writes
  `trial: { what, stage, at }` with the request's `what` and `stage` and the
  decision's time on each of those entries, the decision returned is the one
  it would have been, and one service-log line `quota-trial` is written per
  key with `key`, `issue` or `agent`, `stage`, `model` and `settles_at`.
  Given a decision that is a `wait` or a hold, then no mark is written. Given
  `peekDecision`, then no mark is written and the book file is byte for byte
  as before (spec 386 AC-2 holds). `scheduler quota` prints the mark with the
  entry, as it prints the book.

- AC-5. **The other launches wait, or take their route, while it settles.**
  Given an entry under key K that carries the trial mark of another request
  (another `what` or another `stage`), a time before the mark settles, and a
  launch decision (`planLaunch` or `peekDecision`) for a request whose model,
  or a model its routing considers, K covers, then the decision treats K as a
  limit of the entry's scope whose reset is the settling time. What spec 013
  AC-6 and AC-9, spec 306 and spec 386 AC-2 say of a blocked model holds: the
  request runs on the model a limit under K would move it to, with the
  `quota-fallback` note, or the decision is a `wait` with `until` the
  settling time, `key` K, the entry's scope and a reason that names the
  trial. `planLaunch` records that wait as a `quota.deferred` event with
  cause `limit` and `resets_at` the settling time (spec 260 AC-9). The
  request that holds the mark is not blocked by it. Only the launch decision
  reads the mark: `waitAfterLimit`, the retry decision after a run's 429 and
  the tick's quota summary (spec 013 AC-10, which lists limits with a reset
  ahead) are as on `main`.

- AC-6. **How a trial ends.**
  - Given the trial's run ends `ok`, then the rule of spec 013 AC-3 deletes
    the entry, the mark with it, and the next launch decision meets no limit
    under K.
  - Given the trial's run ends on a backoff hit, then it is a new observation
    (the run started after the reset), the entry is replaced by the next
    step's with no mark (AC-3), and the other requests' next decision is a
    wait on that limit to its reset.
  - Given neither has happened when the mark settles (the run is still going,
    ended another way, or never started), then from the settling time on the
    mark blocks nothing. The entry keeps the mark, so K awaits no further
    trial, and launch decisions run as with no limit under K.

  *(agent's call: the others follow after two minutes and not at the trial's
  end. A run the limit refuses ends within seconds (spec 013 section 1), so
  a trial still going after two minutes has passed the limit, while the
  stage medians of delivery plan #1464 run from 1.4 to 18.5 minutes, so
  waiting for the trial's end would hold the other stages for longer than
  the first backoff step. Two minutes is under three ticks of 45 seconds. A
  trial lost without a run costs the others two minutes, and runs that then
  meet the limit together are one step by AC-1.)*

- AC-7. **Through the tick.** Given `slots` of at least 3, three claims that
  are limit waits (spec 386 AC-3), each for a stage that runs on an OpenAI
  model and has no other route, and a `pi:openai` limit of source `backoff`
  whose reset the tick's time has passed, when the tick runs, then exactly
  one stage run starts, one `quota-trial` line is logged, and the other two
  claims are in `waiting` again with `limit_wait` and `postponedUntil` the
  settling time. Then:
  - given the trial's run ends `ok`, the next tick starts both claims, and no
    second `quota-trial` line is logged;
  - given instead the trial's run ends on a backoff hit, the count of
    `pi:openai` has risen by exactly one, and a tick after the settling time
    starts no run: the launch decision of each claim is a wait on the new
    limit, and its `postponedUntil` is that limit's reset;
  - given instead the trial's run is still going at the settling time, the
    first tick after that time starts both claims.

## 4. Interfaces and files

All of tools/scheduler/ is a sensitive path. The implementation may change
only:

- `tools/scheduler/src/quota/book.ts`: the optional `trial` field of `Limit`;
  the exported constant `TRIAL_SETTLE_MS`; in `observeRun`, the rule of AC-1
  to AC-3 in both backoff branches; in the launch decision (`decide`,
  `planLaunch`, `peekDecision`), the mark of AC-4 and its reading of AC-5 and
  AC-6. How `decide` comes to see a settling mark as a limit (a parameter of
  `blocking`, or an entry in the copy of the book it routes on) is the
  implementation's choice; the signatures other callers use stay.
- `tools/scheduler/test/quota.test.ts`: AC-1 with the example's three runs
  (the entry and the count after each); AC-2's returned limit; AC-3; AC-4 to
  AC-6 by `planLaunch` and `peekDecision` on a book with a lapsed backoff
  limit. Two cases there assert what AC-1 changes and are rewritten: "381
  AC-8: below-full disagreement and unavailable reads retain ordinary
  backoff" ends two runs at one instant and expects a count of 2, which
  becomes 1; "backs off from 15 minutes to 4 hours across models, and an ok
  run of either clears it" repeats hits with runs whose `started_at` is the
  helper's default, months before each standing reset, and gives each run a
  start at the reset the previous one left.
- `tools/scheduler/test/run.test.ts`: AC-2 through the runner: two runs that
  end on the same limit record two limit events (kind quota.limit) with one
  `resets_at`.
- `tools/scheduler/test/loop-quota-wake.test.ts`: AC-7 through `tick`, with
  the book written by `observeRun` and the clock moved by the harness.
- `tools/scheduler/test/`: any other test there that repeats a backoff hit of
  one key with a run that started before the standing reset and expects a
  further step, or that makes a second launch decision within two minutes of
  the first on a lapsed backoff limit. It gives the run a start at or after
  the reset, or asserts the wait.

The test search covered: spec 013 and spec 260 by number with the amended
criteria, in the test files under tools/ and web/; the uses of
`backoff` and of `observeRun` in every test directory; and the event kind
quota.limit. The cases "backs off exponentially on a limit with no reset,
up to 4 hours, and a success clears it (AC-3)" and "escalates repeated
just-reset hits through the backoff (AC-1, AC-3)" start each run at the
previous reset and stay as they are. The cases of spec 386 in
tools/scheduler/test/loop-quota-wake.test.ts and of spec 306 in
tools/scheduler/test/driver-1.test.ts have one claim on a lapsed backoff,
which takes the trial and runs, so their assertions hold. The runner
(tools/scheduler/src/runner/run.ts) records the event from the limit
`observeRun` returns and the driver and the standing runner log the
`quota-trial` line through the log they already pass to `planLaunch`, so
none of the three changes. The book has no JSON Schema. The recovery catalog
and its register (under tools/recovery/) do not change: no store is added,
moved or reclassified.

## 5. Verification

- This spec PR is documentation only and runs `pnpm test:docs`. The implement
  stage runs the named test files while it works, then `pnpm test:affected`
  once; CI's required `test` check runs the whole suite on the
  implementation PR.
- The tests of section 4 are run by `pnpm test`. Mutation checks, each held
  by one of them: the tests fail if a second run that started before the
  standing reset moves the reset or raises the count; if a run that started
  at the standing reset takes no step; if the event of a same-observation run
  carries another reset than the standing one; if two launch decisions of
  different requests within two minutes of a lapsed backoff both run on a
  model it covers; if `peekDecision` writes a mark; if the holder of the mark
  is blocked by it; if a mark still blocks after it settles; and if a second
  trial is taken on an entry that carries a mark.
- The implement stage runs the new cases for AC-1 and AC-7 once on `main`
  before the change and reports in the pull request's description that they
  fail there (on `main` the count is 3 after the three runs, and the tick
  starts three runs). The review reads that report as a claim.
- The review checks by reading that the list of changed files holds only the
  paths of section 4, that `waitAfterLimit` and the lengths of the backoff
  are as before, and that no parameter was added.
- After deploy, from the event store of the first full week, for the next
  delivery plan (the issue's measures): no two `quota.limit` events with key
  `pi:openai` and source `backoff` within one minute carry different
  `resets_at`; after a `pi:openai` backoff ends, one `quota-trial` line
  precedes the other starts on OpenAI models; and `quota_hours` is below the
  3.58 of the week of 12-14.

## 6. Open decisions

None.
