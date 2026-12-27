# 260. A run cut off by the session limit is not paid for twice, and quota waits are recorded: the window plan counts runs in flight, a cut run's session is resumed after the reset, and limit hits and deferrals are events

Status: written 2026-12-14 from the delivery-system design for issue #519 (a
`bottleneck` item of delivery reflection plan #518); specs derived from that
design need no maintainer approval (design section 11). It marks
[013-quota-planning](../013-quota-planning/spec.md) AC-4, AC-5, AC-6, AC-7
and AC-8, [026-event-store](../026-event-store/spec.md) AC-2 and
[252-where-the-waiting-is-metrics](../252-where-the-waiting-is-metrics/spec.md)
AC-1. All three are built (their building issues are closed), so the marks
are plain and apply when this spec is built.
Class: bug. Domain: automation (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("Token spend is bounded by the maintainer's Anthropic and OpenAI
subscriptions"), section 6.1 (the delivery reflection names bottlenecks),
section 7 (raw events, derived metrics) and section 10 ("Small work skips
layers": a bug spec hangs directly off a top design);
[charter](../../docs/charter.md) clause on bottlenecks ("all the data
necessary for this task must be available");
[013-quota-planning](../013-quota-planning/spec.md) AC-4 to AC-8 (the quota
book, the window plan, waits to a limit's reset) and its section 4 ("Not
gated": a resumed session keeps its model and meets a limit as a 429);
[124-refused-or-postponed-resume-keeps-asking-session](../124-refused-or-postponed-resume-keeps-asking-session/spec.md) AC-3 and
AC-4 (a resumed session, and only a taken run ends it);
[205-resumed-run-sees-moved-main](../205-resumed-run-sees-moved-main/spec.md) AC-1 to AC-4 (a
resumed run's tree is prepared and noted);
[026-event-store](../026-event-store/spec.md) AC-2 (the event kinds);
[252-where-the-waiting-is-metrics](../252-where-the-waiting-is-metrics/spec.md)
AC-6 (`postponed_hours`).

## 1. Goal

In the 19.3 hours from 2026-11-23T06:13Z five runs were cut off by the Claude
session limit and their $9.44 was lost: each stage was started again from
nothing after the reset (the #430 review cost $3.66 cut and $4.05 again).
The window allowance (about $34 to $46 a window) is what bounds throughput,
so a quarter of a window spent twice is a quarter of a window of work lost.
The reflection that found it had to infer every limit hit from
`stage_failed` transitions into `waiting`, because no event records one.

This spec does three things.

**Why the window plan did not defer them, and the fix.** Read from the
scheduler's usage records, its service log and today's `quota.json`:

1. *Runs in flight are not counted.* `window.spent_usd` grows only when a
   run ends (`observeRun`). The #430 review was launched at 06:14:39 and the
   #429 spec at 06:14:40; both launch decisions read the same window spend,
   $40.88, so neither counted the other. Both were cut, at $44.54 and $46.74
   of window spend. This is the issue's suspect, confirmed.
2. *A window that closed without a limit raised every capacity sample to
   its spend.* Spec 013 AC-8 raises every sample below such a window's
   spend to it. The book's window and the provider's do not line up
   exactly, and the dollar capacity varies with the model mix, so one window
   that spent more than usual sets all five samples. On 2026-11-22 a window
   closed at $45.68 without a limit while the samples were near $40 to $41
   (the 18:33 deferrals logged a capacity of $40.11); the #430 review at
   06:14:39 then passed with spend plus estimate at about $43.8, so the
   capacity it was compared with was at least that, above what the window
   held (the limit came at $44.54). The 10:58:30 #434 plan passed the same
   way at about $43.5 and was cut at $43.69. Today all five samples are
   $91.86, set by the window of 2026-12-12 that reached $91.82 while Fable
   was model-limited and Opus did the work; since then no launch can be
   deferred (the last `quota-defer` line is 2026-12-12T19:43Z).
3. *Standard-tier stages are never planned* (spec 013 AC-8, by design: they
   have the OpenAI fallback). The #432 implement and the #256 fix ran on
   Sonnet at standard tier and were cut ($1.50 and $0.09). This stays as it
   is; the in-flight count of point 1 does count their estimates, since
   their cost draws on the same window.

The fix counts every Claude run in flight in the launch comparison, keeps a
limited window's sample as its whole spend, lets a window closed without a
limit replace only the lowest sample, and drops the samples of a book
written under the old rule once (AC-1 to AC-4).

**Resume a cut run's session.** A chain stage postponed because its run hit
a session-scope limit keeps that run's session, and the run after the reset
resumes it with a short "continue" prompt instead of starting the stage over
(AC-5 to AC-7). A session that cannot be resumed falls back to a fresh run,
as an answered resume does today.

**Record the waits.** Every limit a run hits becomes a `quota.limit` event,
every launch that waits on quota a `quota.deferred` event, and a transition
into `waiting` for a quota carries `quota: true`, from which a new metric
`quota_hours` gives the hours a merged issue waited on quota (AC-8 to AC-12).

## 2. Out of scope

- Planning standard-tier stages or standing agents of standard tier (spec
  013 AC-8 keeps them unplanned; only their in-flight estimates are counted,
  AC-2).
- Resuming a cut standing agent's session: a standing agent starts each run
  in a new worktree (`standing/run.ts` removes the old one), so its session
  would not match its tree. Standing agents get the events of AC-8 and AC-9.
- Resuming a session after a weekly or model-scope limit, or after a 429 the
  book could not classify: the issue asks for the session limit; the others
  wait days or move the stage to another model.
- A capacity measured in anything other than reported dollars (tokens per
  model, the provider's own usage API).
- Changing `postponed_hours` (spec 252 AC-6): it still counts every wait;
  `quota_hours` is the quota part of it.
- The repeated Fable model-limit hits of issue #970 on 2026-12-12 (70
  `quota-limit` lines on one key and stage); recorded as a finding of this
  run, not fixed here.

## 3. Acceptance criteria

**The window plan (part 1)**

- AC-1. **Runs in flight are in the book.** The book (`quota.json`) gains
  `in_flight: Record<string, { model: string; started_at: string;
  confirmed?: true }>`, keyed
  `<what>|<stage>`, where `<what>` is `issue:<n>` or `agent:<name>` as in
  `LaunchRequest` and `<stage>` is the stage or agent name. Given a launch
  decision of kind `run` whose harness is Claude, when `planLaunch` returns
  it, then under the same book lock it writes the entry for the request with
  the decided model and `started_at` now and no `confirmed`. Given any run whose quota harness
  (`adapter.quotaHarness ?? harness`) is Claude, when the runner
  (`runStage`) starts it, then it writes the same key with the run's model
  and start and `confirmed: true`, replacing an entry already there (so a resumed run, a 429
  fallback retry, a rescue and a conversation turn are counted although no
  launch decision preceded them). Given a run that ends, when `observeRun`
  records it, then the entry of its key is removed. Given any update of the
  book, then entries whose `started_at` is before the current window's
  `start` are removed (their cost belongs to an earlier window, and an entry
  left by a run that never ended does not outlive its window). Given a `run`
  decision in `runAgentStageOnce` (`chain/driver.ts`) or `runStandingAgent`
  (`standing/run.ts`), when the function exits by any path after that
  decision, a return or a thrown error alike, then the caller calls
  `releaseInFlight` for the decision's key, once, from a `finally` that
  wraps everything after the decision (so a path that starts no run, such as
  the wrong-kind fallback wait, `rebase_conflict`, `conflict_gone`, a number
  reservation or PR-description postponement, or a throw from the host-space
  check, the worktree sync or add, `pushRebased`, `fetchIssue`, `ciSummary`,
  the answers read, the input build, `prepareReReview` or
  `updateAgentState`, releases the entry without being listed). The function
  runs under the book lock and removes the key only when its entry has no
  `confirmed` (a runner write sets it, so a started run's entry is never
  removed by the caller's exit, and calling it after a run that started and
  ended is harmless: `observeRun` has already removed the entry). A failure
  of `releaseInFlight` itself is logged and does not replace the exit's own
  result or error. An entry without `confirmed` whose `started_at` is more than ten
  minutes old is also removed at any update of the book, so a
  crash between the decision and the start does not hold the estimate for the
  window; an entry with `confirmed` is never pruned this way, whatever its age.
- AC-2. Amended by [380-claude-window-plan-measures-reported-utilisation](../380-claude-window-plan-measures-reported-utilisation/spec.md) AC-5: under the utilisation measure the in-flight estimates are multiplied by a rate and added to the reported utilisation, and the launch is deferred when that projection passes the full window or week. Amended by [289-window-plan-keeps-a-margin](../289-window-plan-keeps-a-margin/spec.md) AC-1: the comparison needs only one eligible sample and uses the lowest eligible capacity with the maximum-cost candidate and in-flight estimates of AC-2. **The comparison counts them.** Given the conditions of spec 013
  AC-8 for a deferral check (a strong-tier Claude stage, planning on, an
  estimate, at least two remaining samples, not yet deferred in this
  window), when the launch is decided, then the stage is deferred when
  `spend + in_flight + estimate > capacity`, where `in_flight` is the sum,
  over the book's in-flight entries other than the request's own key, of
  the median of the last ten `ok` costs of the entry's `<stage>|<model>`
  (0 for an entry with no costs). Every Claude run counts, whatever its
  tier. The `quota-defer` log line and the decision's `defer` carry
  `in_flight` beside `estimate`, `spent` and `capacity`, and the reason reads
  `deferred to the window's end: spent S + in flight F + estimate E >
  capacity C`. Example: spend $40.88, capacity $45.00, the entry
  `issue:430|review` on `claude-fable-5-2` with a median of $2.90 in flight,
  and the #429 spec with an estimate of $3.60: $47.38 > $45.00 and the spec
  is deferred; without the entry it is $44.48 and it would start.
- AC-3. Superseded by [363-window-capacity-keeps-its-evidence](../363-window-capacity-keeps-its-evidence/spec.md) AC-1: **Capacity samples.** Given a session limit hit in a window that
  already gave its sample (spec 013 AC-8), when a later run started in the
  same window ends on a session-scope 429, then that window's sample is
  raised to the window's spend then, so a sample includes the cost of every
  run the limit cut, not only the first. Given a window that closes without
  a session limit, when the next window starts, then its spend replaces the
  lowest sample if it is above it, and no other sample changes (the old
  rule raised every sample below it). Example: samples $40, $41, $42, $44,
  $45 and a window closed without a limit at $91.86 give $41, $42, $44,
  $45, $91.86 (median $44; the old rule gave five times $91.86).
- AC-4. Superseded by [363-window-capacity-keeps-its-evidence](../363-window-capacity-keeps-its-evidence/spec.md) AC-4: Amended by [289-window-plan-keeps-a-margin](../289-window-plan-keeps-a-margin/spec.md) AC-3: planning starts with the first new eligible sample while rule-2 books retain their samples without another reset. **Old samples are dropped once.** The book gains
  `capacity_rule: 2`. Given a book on disk without it, when it is first
  updated after this spec is built, then its `capacity` is emptied, the
  field is written, and one `quota-capacity-reset` line is logged with the
  dropped samples. Until two new samples exist no stage is deferred (spec
  013 AC-8's two-sample rule, unchanged).

**Resuming a cut run (part 2)**

- AC-5. **The cut run's session is kept.** Given a chain stage run (in
  `runAgentStageOnce`, not a conversation turn) on Claude that ends with a
  429 whose recorded limit has scope `session`, when the stage is postponed
  to the reset (spec 013 AC-5: the retry rules return `postpone`, or
  `afterFallback` does), then the claim's `state.resumeSession` is
  `{ harness, model, session_id, worktree, cut_run_id }` with the cut run's
  harness, model (the one it ran on, a quota fallback's included), session
  id and run id and the claim's worktree, and a `quota-cut-kept` line is
  logged with issue, stage, run id and session id. A run that itself resumed
  a session (an answered one or a cut one) keeps that session, with
  `cut_run_id` set to the new run's id. Given any other end (the stage
  relaunched at the next tick under spec 190, retried on a fallback, failed
  or ok), then nothing is kept by this criterion and the existing rules for
  `resumeSession` apply.
- AC-6. Amended by [544-cut-session-gives-way-to-free-fallback](../544-cut-session-gives-way-to-free-fallback/spec.md) AC-1: a cut session whose model the book blocks under key `claude` waits only while a fresh launch of its stage could not run now, and otherwise is dropped and the stage launches fresh through the launch decision. Amended by [535-unresumable-session-gets-launch-decision](../535-unresumable-session-gets-launch-decision/spec.md) AC-2: a cut session whose harness is not the harness its run would start on takes none of the three cases below and launches through the launch decision, with the session kept. Amended by [300-read-only-stages-have-no-shell](../300-read-only-stages-have-no-shell/spec.md) AC-7: a review's cut-resume prompt also carries one line naming the file that holds the pull request's diff. **It is resumed after the reset.** Given a claim whose
  `resumeSession` has `cut_run_id`, when the stage next starts:
  - if the book blocks the session's model with a limit of key `claude`
    (session or weekly), then no run starts and the stage waits to that
    limit's reset as in spec 013 AC-6, with the session kept, and the wait
    records a `quota.deferred` event as AC-9 says;
  - if the book blocks it with any other key (a model-scope limit, an
    unknown one), then the session is dropped, a `resume-fresh` line is
    logged with reason `model limited`, and the stage launches through the
    launch decision as a fresh run (so spec 013 AC-9's fallback can move it);
  - otherwise the run resumes the session on its model, as an answered
    resume does: the worktree is not synced or rebased, the tree is
    prepared and noted as in spec 205, the window plan does not gate it
    (spec 013 section 4), and its prompt is `renderCutResumePrompt`'s: one
    paragraph saying that the earlier run of this stage was stopped by a
    usage limit that has now reset and that the session continues from
    where it stopped; the tree note when there is one; `Continue <stage> in
    <mode> mode.`; and `Write the result to <result path>. If you have no
    write tool return the JSON as your final response.` It carries no
    answer and no conversation instruction.
  The resumed run's usage record names the resumed session
  (`resumed_session_id`) and its cost is what the run itself spent (the
  existing accounting of resumed sessions, issue #1033).
- AC-7. **A session that cannot be resumed runs fresh.** Given the resumed
  run is one the runner falls back from (`resume_fallback`: no init event,
  or the session unavailable), then the stage runs fresh with its ordinary
  prompt under the run id `<id>-fresh`, as for an answered resume today, and
  its result is judged as any run's. Given the resumed run, or that fresh
  run, ends, then `resumeSession` is cleared as for any taken run (spec 124
  AC-4), unless AC-5 keeps it again because it too was cut.

**Recording the waits (part 3)**

- AC-8. Amended by [490-one-backoff-step-per-limit-observation](../490-one-backoff-step-per-limit-observation/spec.md) AC-2: a 429 that is the same observation as the limit standing under its key records its event with that limit's key, scope, reset and source. **A limit hit is an event.** Given any run (chain stage, rescue,
  fallback, question check, conversation turn or standing agent) whose 429
  `observeRun` records as a limit, when the runner has recorded it, then one
  `quota.limit` event is recorded with payload `{ key, scope, resets_at,
  source, stage, model }`, `run_id` the run's id, and `issue` the issue
  (for a chain run) or `agent` the agent's name (for a standing agent). The
  `quota-limit` log lines stay.
- AC-9. Amended by [492-wrong-kind-fallback-wait-records-quota-deferred](../492-wrong-kind-fallback-wait-records-quota-deferred/spec.md) AC-1: the driver also records the event, with `cause: limit`, for a launch it postpones because the claim has `fallbackWrongKind` and the launch decision is a run on another model. Amended by [380-claude-window-plan-measures-reported-utilisation](../380-claude-window-plan-measures-reported-utilisation/spec.md) AC-8: a window deferral under the utilisation measure has scope `session` or `weekly` and carries `measure`, `window`, `since_usd`, `utilization`, `ahead`, `projection` and `report_at` in place of `spent` and `capacity`. **A deferred launch is an event.** Given a launch decision of kind
  `wait` (`planLaunch`, for a chain stage or a standing agent), when it is
  returned, then one `quota.deferred` event is recorded with payload
  `{ key, scope, resets_at, stage, model, cause }`, where `resets_at` is the
  decision's `until`, `cause` is `window` for a window-plan deferral (scope
  `session`, and the payload also carries `estimate`, `spent`, `in_flight`
  and `capacity`) and `limit` for a limit the book holds (scope that limit's
  scope), and `issue` or `agent` as in AC-8. A wait the driver decides after
  a run (spec 013 AC-5) is covered by that run's `quota.limit` and is not a
  `quota.deferred`. Given the AC-6 wait of a cut session that the book blocks
  under key `claude` (a wait no `planLaunch` decides), when the driver
  returns it, then it records the same event with `cause: limit`, the
  limit's key, scope and reset, and `issue` and `stage`.
- AC-10. **A wait for quota is marked on the transition.** Given a chain
  stage postponed for a quota (every `stage_failed` with `postpone: true`
  the driver returns: a launch wait, a wait after a 429, the over-cost
  relaunch of spec 190, the wait after a fallback returned a conversation
  turn), then the event carries `quota: true` and the `chain.transition`
  into `waiting` it causes carries `quota: true` in its payload. Any other
  transition carries no `quota` field.
- AC-11. **The metric.** A new definition `agents/metrics/quota_hours.yaml`
  loads with `name: quota_hours`, `goal: speed`, `unit: hours`,
  `direction: lower`, `description: Mean hours a merged issue spent waiting
  for a usage limit`, `introduced` the date the implementation writes it,
  the rationale of section 4 and the query of section 4. For each issue
  merged in the week (the merges `postponed_hours` reads), it sums the hours
  from each `chain.transition` into `waiting` that carries `quota: true` to
  the issue's next transition (or the merge), and averages over all the
  week's merged issues, those that never waited on quota counting zero.
  Example: in one week issue 7 waits 4 h after a quota transition and 1 h
  after a transition without `quota`, and issue 8 never waits: `quota_hours`
  is 2 with n 2 and `postponed_hours` is 2.5 with n 2. The registry test in
  `tools/scheduler/test/metrics.test.ts` lists twenty-two definitions, and
  every count of twenty-one metrics in that file becomes twenty-two.
- AC-12. **The reflection sees them.** Given events of kinds `quota.limit`
  and `quota.deferred` in the reflection's period, when the reflection input
  is built, then `events_summary.by_kind` counts both kinds (no new code:
  `by_kind` counts every kind; a test shows it), and the metrics report
  carries `quota_hours`.

## 4. Interfaces and files

All of `tools/scheduler/` is sensitive; the implementation changes files in
`tools/scheduler/` only where listed here, with tests under
`tools/scheduler/test/`.

- `tools/scheduler/src/quota/book.ts`: `Book.in_flight`,
  `Book.capacity_rule`; the in-flight entry on a `run` decision, its
  removal in `observeRun` and the pruning (AC-1); exported
  `noteRunStarted(paths, { what, stage, model, started_at })` for the
  runner, which sets `confirmed: true`, and exported
  `releaseInFlight(paths, { what, stage })` for the callers' exits, which
  removes an unconfirmed entry only (AC-1); the comparison and the `defer.in_flight` field (AC-2);
  sampling and `closeWindow` (AC-3); the one-time reset (AC-4); the
  `wait` decision gains `scope` and `planLaunch` records `quota.deferred`
  (AC-9). `LaunchDecision`'s `defer` becomes `{ estimate, in_flight,
  spent, capacity }`.
- `tools/scheduler/src/runner/run.ts`: `noteRunStarted` before a Claude
  run starts (AC-1); the `quota.limit` event after `observeRun` (AC-8); the
  `resume` request gains `cut?: boolean`, and with it the prompt is
  `renderCutResumePrompt`'s (AC-6); the existing resume fallback is
  unchanged (AC-7). The runner derives `<what>` from the request
  (`agent:<def.name>` for a standing definition, else `issue:<n>`).
- `tools/scheduler/src/stages/prompt.ts`: `renderCutResumePrompt({ stage,
  mode, result_path, resume_tree })` (AC-6).
- `tools/scheduler/src/state/paused.ts`: `AskingSession` gains
  `cut_run_id?: string` (AC-5).
- `tools/scheduler/src/chain/driver.ts`: keeping the session on a
  session-scope postponement (AC-5); the launch path for a cut session
  (AC-6); `quota: true` on its postponing `stage_failed` events and in
  `recordTransition`'s payload (AC-10); `in_flight` on the `quota-defer`
  line (AC-2); `releaseInFlight` in a `finally` around everything in
  `runAgentStageOnce` after a `run` decision, so every exit, returns and
  thrown errors alike, calls it (AC-1).
- `tools/scheduler/src/chain/types.ts`: the `stage_failed` event gains
  `quota?: true` (AC-10).
- `tools/scheduler/src/standing/run.ts`: the `quota-defer`/`quota-wait`
  lines carry `in_flight` where present; `releaseInFlight` in a `finally`
  around everything in `runStandingAgent` after a `run` decision, so every
  exit, returns and thrown errors alike, calls it (AC-1); no other change (its
  `quota.deferred` comes from `planLaunch`, its `quota.limit` from the
  runner).
- `tools/scheduler/src/events/kinds.ts`: `quota.limit` and `quota.deferred`
  in `EVENT_KINDS` (AC-8, AC-9).
- `schemas/scheduler/event.json`: the two kinds in the `kind` enum.
- `schemas/scheduler/claim.json`: `cut_run_id` (string) on
  `resumeSession`.
- `agents/metrics/quota_hours.yaml` (sensitive, under `agents/`): AC-11.
  Rationale: "postponed_hours counts every wait in the waiting stage, a
  usage limit's and a network failure's alike, so a rise in it does not say
  whether the quota is the cause. This counts only the waits the scheduler
  marked as quota waits: for each issue merged in the week, the hours from
  each transition into waiting that carries quota true to the issue's next
  transition, averaged over the week's merged issues, those that never
  waited on quota counting zero. It drives the slot count, the model tiers,
  the window plan and the quota fallbacks: a rise says the runs outgrow the
  subscription's windows." Query:

  ```sql
  WITH m AS (
      SELECT e.issue, e.at AS merged_at, date(e.at, 'weekday 0', '-6 days') AS bucket FROM events e
      WHERE e.kind = 'merge' AND json_extract(e.payload, '$.pr_type') IS NULL AND e.issue IS NOT NULL AND e.at >= :from AND e.at < :to
        AND NOT EXISTS (SELECT 1 FROM events x WHERE x.kind = 'merge' AND json_extract(x.payload, '$.pr_type') IS NULL AND x.issue = e.issue AND x.at > e.at AND x.at < :to)),
    t AS (
      SELECT m.issue, json_extract(e.payload, '$.to') AS stage, json_extract(e.payload, '$.quota') AS quota, e.at,
             coalesce(lead(e.at) OVER (PARTITION BY e.issue ORDER BY e.at, e.id), m.merged_at) AS until
      FROM m JOIN events e ON e.kind = 'chain.transition' AND e.issue = m.issue AND e.at <= m.merged_at),
    w AS (SELECT issue, sum((julianday(until) - julianday(at)) * 24) AS v FROM t WHERE stage = 'waiting' AND quota = 1 GROUP BY issue)
    SELECT m.bucket AS bucket, avg(coalesce(w.v, 0)) AS value, count(*) AS n FROM m LEFT JOIN w ON w.issue = m.issue GROUP BY m.bucket
  ```

- Tests (all under `tools/scheduler/test/`):
  - `tools/scheduler/test/quota.test.ts`: AC-1 (entry on a `run` decision,
    the runner's replacement, removal by `observeRun`, pruning at a new
    window; `releaseInFlight` removes an unconfirmed entry and keeps a
    confirmed one; an unconfirmed entry ten minutes old is pruned at the
    next update and a confirmed one of the same age is kept, so the #430
    review stays counted when the #429 spec launches at 06:30), AC-2 (the worked example, both ways, and a standard-tier entry
    counted), AC-3 (a second session 429 in the window raises its sample;
    the worked example of a window closed without a limit), AC-4 (a book
    without `capacity_rule` loses its samples once, and a second read keeps
    new ones), AC-9 (one `quota.deferred` per `wait` decision, both causes).
  - `tools/scheduler/test/driver-1.test.ts`, `driver-2.test.ts` or
    `driver-3.test.ts`: AC-1 (a `rebase_conflict` return after a `run`
    decision leaves no `in_flight` entry in `quota.json`; so does a throw
    after the rebase, from a `fetchIssue` that fails; a stage that started
    and ended leaves none either; in `tools/scheduler/test/standing.test.ts`,
    the standing run's host-space throw and a throw from its input build
    likewise), AC-5 (a strong-tier stage cut by a session 429 is
    postponed with `resumeSession.cut_run_id` set; a standard-tier stage
    moved to its fallback keeps nothing), AC-6 (after the reset the stage
    resumes the session with the cut prompt and no worktree sync; a `claude`
    limit makes it wait with the session kept; a model-scope limit drops the
    session and the launch decision moves the stage), AC-7 (a resume the
    fake harness refuses runs fresh with the ordinary prompt, and the
    session is cleared after), AC-10 (`quota: true` on the transition into
    `waiting` after a launch wait and after a 429; absent on another
    transition).
  - `tools/scheduler/test/stage-prompts-time.test.ts` or `tools/scheduler/test/run.test.ts`: the cut
    prompt's text and that it holds no answer (AC-6).
  - `tools/scheduler/test/e2e-event-kinds.test.ts`: `quota.limit` and
    `quota.deferred` are found in the recorded chains, or are listed in
    `RESERVED` with the test that asserts them named beside the list
    (AC-8, AC-9).
  - `tools/scheduler/test/metrics.test.ts`: the twenty-two definitions and
    the AC-11 example (AC-11).
  - `tools/scheduler/test/reflection-e2e.test.ts` or
    `tools/scheduler/test/reflection.test.ts`: `events_summary.by_kind` counts the two kinds (AC-12).
- Marks: `specs/013-quota-planning/spec.md` AC-4, AC-5, AC-6, AC-7, AC-8;
  `specs/026-event-store/spec.md` AC-2;
  `specs/252-where-the-waiting-is-metrics/spec.md` AC-1.

## 5. Reasoning (agent's calls)

- **Every Claude run in flight, not only strong-tier ones.** The window's
  spend counts every Claude run's cost, standard tier included, so the
  in-flight term counts the same runs; counting only strong-tier ones would
  compare a spend that includes Sonnet runs with an in-flight sum that
  leaves them out. *(agent's call)*
- **The entry is written by the launch decision and again by the runner.**
  Between a `run` decision and the harness's start the driver syncs and
  rebases the worktree, which takes seconds; the two cut launches were one
  second apart. Only an entry written under the book lock by the decision
  itself closes that gap. The runner's write covers the runs no decision
  precedes. Keying by `<what>|<stage>` lets both writes and the removal meet
  without a run id the decision does not know. *(agent's call)*
- **The raise rule replaced, not removed.** A window that spent more than
  every sample without a limit does say the capacity can be higher; one
  such window now moves one sample, and repeated ones move the median, so a
  real change of capacity (a model mix that costs less of the limit per
  dollar) is still learnt, while one outlier no longer disables the plan.
  *(agent's call)*
- **Dropping the old samples.** The samples on disk were made under the old
  rule (today all five are $91.86) and cannot be told apart from good ones.
  Session limits are hit most days, so the plan comes back within about a
  day of the build. *(agent's call)*
- **The cut session reuses `resumeSession`.** The answered resume already
  keeps a session across a wait, keeps its model, skips the worktree sync,
  notes the tree, falls back to a fresh run, and ends the session only when
  a run is taken (specs 124 and 205, issue #1033). A cut session needs all
  of that and only a different prompt, so it is the same field with a
  marker, not a second mechanism. *(agent's call)*
- **A model-limited session is dropped.** A resumed session keeps its model
  and meets a limit as a 429 (spec 013 section 4). Under a model-scope limit
  that lasts days (the Fable limit of 2026-12-12 lasted five), keeping the
  session would hold the stage until it lifts, where a fresh run moves to
  Opus at once; the cost of the cut run is smaller than days of waiting.
  Under the `claude` key no Claude model can run, so nothing is lost by
  keeping the session. *(agent's call)*
- **The events are written where the decisions are.** `planLaunch` is the
  one place every launch wait (chain and standing) is decided, and the
  runner the one place every 429 is observed, so each event is written once
  there instead of beside every log line. *(agent's call)*
- **A transition field, not a join on time.** `quota_hours` could match
  each transition into `waiting` with a nearby quota event, but a field the
  driver sets on the event it already returns is exact and needs no window
  of seconds. *(agent's call)*

## 6. Verification

- `pnpm test` from the repository root passes, including the tests of
  section 4; each fails without its part of the change.
- Live check after deploy, recorded in the PR of the build or a dev-log: the
  first read of `quota.json` logs one `quota-capacity-reset`; at the next
  session limit `events/` holds a `quota.limit` event for each cut run and,
  for a cut strong-tier chain stage, the run after the reset has a
  `resumed_session_id` equal to the cut run's session and a cost below the
  stage's estimate; `scheduler quota` shows `in_flight` entries while runs
  are going; once two samples exist, a launch whose spend plus in-flight
  plus estimate passes the capacity logs a `quota-defer` with `in_flight`
  and records a `quota.deferred` event.

## 7. Open decisions

None.
