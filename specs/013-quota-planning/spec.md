# 013. Subscription quota is a planned resource

Status: written 2026-10-29 from the delivery-system design for issue #24;
specs derived from that design need no maintainer approval (design section 11).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("Token spend is bounded by the maintainer's Anthropic and OpenAI
subscriptions") and section 6.1; [process-spec](../../docs/process-spec.md)
6.5 (model tiering, cost-capped fallback on rate limits);
[ADR 0001](../../docs/decisions/0001-harness-per-model-vendor.md) (OpenAI
models as fallback when Claude quota runs out); research
[05-token-efficiency](../../docs/research/05-token-efficiency.md) findings 8
and 9 and [08-synthesis](../../docs/research/08-synthesis.md) item 16
(quota-aware scheduler state);
[ADR 0003](../../docs/decisions/0003-opus-fallback-on-model-limit.md) (the
maintainer's decision of 2026-10-29: the Opus fallback on a model-only limit,
on by default). Amends
[001-scheduler-core](../001-scheduler-core/spec.md) AC-25 (a strong-tier
stage may move to the next-best Claude model on a model-specific limit, per
ADR 0003; the postponement ends at the stated reset, not after a fixed 30
minutes); [006-no-human-stops](../006-no-human-stops/spec.md) AC-26 and AC-27
(the same end of the postponement); and
[008-agent-registry](../008-agent-registry/spec.md) AC-3 (a standing run that
hits a quota or rate limit is not a failure and is not retried at the next
tick; it is postponed to the reset, AC-7). Each amended criterion carries a
note pointing here.

## 1. Goal

The Claude subscription's limits are a known, recurring constraint, but the
scheduler meets them as surprises. Observed 2026-10-27 to 2026-10-29 in the
live state directory:

- About 1,280 `findings-filer` runs, nearly all failing within 3 seconds
  with 429 and `You've hit your session limit · resets 8:10am
  (Europe/Berlin)` or `You've reached your Fable limit. Switch to another
  model, ...`. The filer retried about every 56 seconds for hours instead of
  waiting for the stated reset (issue #24): a failed standing run leaves its
  pending events, so the next tick runs it again.
- Strong-tier chain stages postponed for a fixed 30 minutes and retried, each
  retry another 3-second 429, about ten times per window.
- Session windows are five hours long and, with the pipeline always busy,
  start at the first run after a reset. Each held about $31 to $48 of
  reported run cost before the limit was hit; the run that was running when
  the limit hit (for example a $3.96 review at 12:59Z, a $3.59 filer run at
  02:58Z) was lost.
- After the Fable limit, every strong-tier stage idled although Claude Opus
  still worked.

After this spec the scheduler keeps a quota book: what each limit message
says, when it resets, how much a window holds, and what each stage usually
costs. Nothing that needs a limited provider or model is launched before the
reset; a strong-tier stage that would likely be cut off near the end of a
window waits for the reset instead of wasting the run; a strong-tier stage
whose model alone is limited runs on the next-best Claude model; and the
book's state is visible in the service log and on the command line.

## 2. Out of scope

> Amended by [344-limited-or-unstarted-run-costs-nothing](../344-limited-or-unstarted-run-costs-nothing/spec.md) AC-3: ChatGPT's subscription limit, met by a pi run, is recorded under one key for every model on that subscription.

- Standing agents starving behind claims (issue #23) and slot counting
  (spec 009, other specs in flight). This spec does not change how many
  runs start in a tick, only whether a given run may start and on which
  model.
- Losing work across a postponed retry (issue #35, patches dropped on a
  postponed retry); a separate change.
- The console's display of the quota book (spec E). Until the console
  exists, the parameters are listed by `scheduler param list` and the book
  by `scheduler quota`; the console spec picks both up from the parameter
  store and `quota.json`.
- Reading quota from a provider API. The book is built only from what runs
  report: limit messages, API status and the cost in each usage record.
- OpenAI limit messages. A pi run's 429 is recorded per model with backoff
  (AC-3); pi reports no reset time today.

## 3. Acceptance criteria

Definitions. A *limit* has a key, a scope, a reset instant, the message it
came from, and a source (`stated` when the message names the reset, else
`backoff`). Keys: `claude` for a Claude session or weekly limit (all Claude
models), `claude:<family>` for a Claude model limit (`fable`, `opus`,
`sonnet`, from the message, matched against model ids containing
`-<family>-`), and `<harness>:<model>` for a 429 whose message is not
recognised. A model is *blocked* while a limit whose key covers it has a
reset instant in the future. The book lives in `quota.json` in the state
directory, written under the state lock.

**Parsing**

- AC-1. Amended by [490-one-backoff-step-per-limit-observation](../490-one-backoff-step-per-limit-observation/spec.md) AC-1: a further just-reset hit escalates only when its run started at or after the reset of the limit standing under its key. Given `You've hit your session limit · resets 8:10am
  (Europe/Berlin)` at 2026-10-29T02:58Z, then the limit is key `claude`,
  scope `session`, reset 2026-10-29T07:10Z (the next 8:10 in that zone
  after now, with the zone's offset on that date), source `stated`. Live
  429s arrive seconds after the reset they name, so a time at most 30
  minutes past is *just reset*: the reset is now plus one minute, never the
  same time tomorrow; a further just-reset hit of the same key escalates
  through the AC-3 backoff (15 minutes, then doubling), so a stale message
  is not probed every minute. A time further past is tomorrow's. Times with no
  minutes (`resets 3am`), 24-hour times (`resets 15:10`) and a leading month
  and day (`resets Nov 3, 9am`) parse the same way. A dated time is this
  year's; when it has passed it is just reset, and it is next year's only
  across the year boundary (more than 300 days past, as a December message
  naming January). A time in a spring-forward gap lands just after the gap.
  `weekly limit` gives scope `weekly`, key `claude`. No recorded wait is
  longer than one `quota.session_window` for a session limit, or 7 days for
  any limit.
- AC-2. Amended by [344-limited-or-unstarted-run-costs-nothing](../344-limited-or-unstarted-run-costs-nothing/spec.md) AC-3: ChatGPT's subscription usage limit is key `pi:openai`, scope `unknown`, source `backoff`. Given `You've reached your Fable limit. Switch to another model,
  ...`, then the limit is key `claude:fable`, scope `model`, source
  `backoff`. Given `You've hit your Opus limit · resets 9pm (UTC)`, then key
  `claude:opus`, scope `model`, source `stated`; `Claude Fable limit` also
  gives `claude:fable`. A limit that names no known family (`fable`, `opus`,
  `sonnet`, `haiku`) and is neither session nor weekly, such as `extra usage
  limit`, is key `<harness>:<model>`, scope `unknown`, as in AC-3.
- AC-3. Amended by [490-one-backoff-step-per-limit-observation](../490-one-backoff-step-per-limit-observation/spec.md) AC-1: a hit by a run that started before the reset of the limit standing under its key is the same observation as that limit and neither moves the reset nor raises the count. Amended by [383-claude-usage-probe-while-limited](../383-claude-usage-probe-while-limited/spec.md) AC-4: a probe run that succeeds also lifts the limits covering its model and clears their backoff counts, and one that is refused with a report gives a `claude` session or weekly limit the reported reset as a stated reset without raising a count. Amended by [381-openai-usage-read-through-codex](../381-openai-usage-read-through-codex/spec.md) AC-8: a usable full-window Codex read gives ChatGPT's subscription limit a stated reset without incrementing backoff; otherwise the existing backoff applies. Given a 429 whose reason is not recognised, an unknown time zone, or
  an unparseable time, then the limit is key `<harness>:<model>` (or the
  recognised key) with source `backoff`: the reset is now plus 15 minutes
  for the first consecutive hit of that key, doubling for each further hit,
  at most 4 hours. A run of a model covered by the key that ends `ok`
  clears the key's backoff count. *(agent's call: 15 minutes to 4 hours;
  a probe that fails costs about 3 seconds and nothing)*

**One wake per limit (issue #24)**

- AC-4. Amended by [260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md) AC-8: the limit is also recorded as one `quota.limit` event. Given any run (chain stage or standing agent) ends with API status
  429, then its limit is recorded in the book and one `quota-limit` line is
  written to the service log with key, scope, reset, source and the run id.
- AC-5. Amended by [386-quota-wait-follows-the-book](../386-quota-wait-follows-the-book/spec.md) AC-1: a claim waiting on a limit starts, or has its `postponedUntil` moved earlier, as soon as the current quota book lets its stage's launch decision run, before the reset it was given. Amended by [344-limited-or-unstarted-run-costs-nothing](../344-limited-or-unstarted-run-costs-nothing/spec.md) AC-4: a standard-tier stage with a fallback, cut off over `retry_cost_limit_usd` by its own run, waits only until the next tick. Amended by [260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md) AC-5 to AC-7: a stage postponed on a session-scope 429 keeps the cut run's session, and the run after the reset resumes it, or runs fresh when it cannot be resumed. Amended by [190-model-limit-cutoff-relaunches-on-fallback](../190-model-limit-cutoff-relaunches-on-fallback/spec.md) AC-1: a strong-tier stage cut off over `retry_cost_limit_usd` by a model-scope limit that AC-9's fallback covers waits only until the next tick. Given a chain stage hits 429 and is postponed (spec 001 AC-25, spec
  006 AC-26/27), then the claim's `postponedUntil` is the reset instant of
  the limit that blocks the stage's model, not the fixed `POSTPONE_WAIT_S`,
  and no run of that stage starts before it. Given a postponed claim whose
  `postponedUntil` is in the future, then the liveness step does not expire
  it (the wait is scheduled, not stalled). *(Amended by spec 023 section 4:
  this holds for any claim in stage `waiting`, whether `postponedUntil` has
  passed or not.)*
- AC-6. Amended by [490-one-backoff-step-per-limit-observation](../490-one-backoff-step-per-limit-observation/spec.md) AC-5: a model is also blocked, for at most two minutes, while another launch's trial of a lapsed backoff limit that covers it settles. Amended by [260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md) AC-9: the wait is also recorded as one `quota.deferred` event. Given a chain stage is about to start and its model is blocked (and
  AC-9 offers no other model), then no run is started, no run directory or
  usage record is created, the chain is postponed to the reset as in AC-5,
  and a `quota-wait` line is logged with issue, stage, model, key and
  reset.
- AC-7. Amended by [534-standing-quota-wait-follows-the-book](../534-standing-quota-wait-follows-the-book/spec.md) AC-1: a standing agent postponed on a limit is due earlier when the current quota book no longer blocks its launch decision, and its `postponed_until` is moved earlier when that decision waits on a limit that resets sooner. Amended by [260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md) AC-8 and AC-9: a standing agent's 429 is also a `quota.limit` event and a blocked agent's wait a `quota.deferred` event. Amended by [190-model-limit-cutoff-relaunches-on-fallback](../190-model-limit-cutoff-relaunches-on-fallback/spec.md) AC-3: a strong-tier standing agent cut off over `retry_cost_limit_usd` by a model-scope limit that AC-9's fallback covers is postponed only until the next tick. Given a standing agent's run (of any tier, after any fallback run)
  still ends with a 429, or its model is blocked when
  it is due, then the agent's state gets `postponed_until` set to the reset,
  its `failures` count is unchanged, its pending events are kept, no
  failure finding or notification is raised, and the tick does not start it
  again before `postponed_until`, whatever events (such as `finding_queued`)
  arrive meanwhile. (The live loop fed itself: each second 429 wrote a
  failure finding, whose `finding_queued` event made the filer due again.)
  A blocked agent starts no run at all.
  Given a tick after `postponed_until`, then it is started as usual and
  `postponed_until` is cleared when it starts.

**Planning around the window**

- AC-8. Amended by [380-claude-window-plan-measures-reported-utilisation](../380-claude-window-plan-measures-reported-utilisation/spec.md) AC-4 to AC-6: when a rate exists and Claude's reports are current, the plan judges the launch by the reported utilisation of the five-hour window and of the week plus a rate times the dollars since the report, in flight and estimated, not by the window's spend against a capacity, and a week forecast full defers it as a weekly limit would. Amended by [373-quota-book-checks-reported-utilisation](../373-quota-book-checks-reported-utilisation/spec.md) AC-3 and AC-4: a reset that a Claude run reports ends the window early, and a window spend more than 25 points above the reported utilisation on two runs in a row is corrected from it. Amended by [370-pipeline-stop-runs-first](../370-pipeline-stop-runs-first/spec.md) AC-4 to AC-6: active pipeline-stopping chains reserve estimated remaining Claude work before competing strong-Claude launches through a separate admission hold. Amended by [306-deferred-stage-runs-on-its-fallback](../306-deferred-stage-runs-on-its-fallback/spec.md) AC-1: a stage the plan would defer runs on the model a known session limit would move it to, and waits for the window's end only when that routing gives none (AC-3 there). Amended by [289-window-plan-keeps-a-margin](../289-window-plan-keeps-a-margin/spec.md) AC-1: the plan uses one eligible sample and the lowest eligible capacity with the maximum-cost estimates of AC-2. Amended by [260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md) AC-1 to AC-4: the comparison adds the estimates of every Claude run in flight, a limited window's sample is its spend after every run the limit cut, a window closed without a limit replaces only the lowest sample, and a book written under the old rule drops its samples once. Window and estimates. The book keeps, for the Claude provider, the
  current session window: it starts at the first Claude run started at or
  after the previous window's end and ends `quota.session_window` (default
  5h) later, or at the stated reset of a session limit hit inside it. Each
  Claude run's reported cost is added to the window it started in. When a
  session limit is hit, the window's spend (including the run that hit it)
  is kept as a capacity sample, at most once per window, last five kept.
  A window that closes without a session limit held at least its spend, so
  when the next window starts every sample below that spend is raised to
  it. A stage's
  *estimate* is the median cost of its last ten `ok` runs on that model
  (stage name and model; seeded from `usage/` the first time the book is
  read). For a stage, samples below twice its estimate are ignored (the
  maintainer's own use shares the subscription, so a window can end early),
  and its *capacity* is the median of the rest. Given a strong-tier stage on
  Claude about to start, planning on (`quota.plan_windows`, default true),
  an estimate, at least two remaining samples, the window's spend plus the
  estimate above the capacity, and the same stage of the same issue or agent
  not yet deferred in this window, then the stage does not start: it waits
  until the window's end
  as in AC-6 and AC-7, and a `quota-defer` line is logged with stage,
  model, estimate, spend, capacity and window end. Otherwise it starts.
  Standard-tier stages are not deferred (they have the cheaper OpenAI
  fallback), so cheaper work keeps using the rest of the window.
  *(agent's call: median, two samples, twice the estimate, once per window,
  strong tier only)*

**Model-specific limits**

- AC-9. Amended by [491-strong-stage-openai-peer-under-claude-limit](../491-strong-stage-openai-peer-under-claude-limit/spec.md) AC-1: under a session or weekly limit a strong-tier stage that is not independent and names an approved OpenAI peer as its `fallback` runs on that peer instead of waiting, and a stage whose peer is `openai/gpt-6.3-astra` takes it before the Claude fallback model under a model limit. Amended by [190-model-limit-cutoff-relaunches-on-fallback](../190-model-limit-cutoff-relaunches-on-fallback/spec.md) AC-1: a run over `retry_cost_limit_usd` cut off by such a limit gets no in-run retry but is relaunched on that model at the next tick through the launch decision. Given a strong-tier Claude stage (an ordinary chain stage, a
  rescue or a standing agent) whose model is blocked by a `model`-scope
  limit only,
  `quota.model_limit_fallback` true (default) and
  `quota.model_limit_fallback_model` (default `claude-opus-5-5`) not
  blocked and not the stage's own model, then the stage runs on that model
  instead of waiting, and a `quota-fallback` line is logged with stage,
  from-model, to-model and the limit key; the run's usage record names the
  model it ran on. Given the same limit hit by a run in progress with cost
  at or below `retry_cost_limit_usd`, then the stage is retried once on that
  model (as spec 001 AC-25's fallback retry). Given a session or weekly
  limit (key `claude`), then no Claude model is used and AC-5 to AC-7
  apply. Given the parameter false, then the stage waits as before. A
  standard-tier stage whose model is blocked runs on its own `fallback`
  when that is not blocked, without a 429 first.
  A rescue takes this fallback too (the design's section 4: "the strongest
  available model"; ADR 0003 amendment 2026-11-17), never its stage's own
  `fallback`, and its run id ends in `-rescue-fallback`. When a standing agent is
  moved before launch, its state's `running.run_id` is the id the run
  actually has (`<run id>-fallback`), so a restart finds the run's unit.
  Default allowed, as the maintainer decided on 2026-10-29
  ([ADR 0003](../../docs/decisions/0003-opus-fallback-on-model-limit.md)).

**Visibility**

- AC-10. Given a tick while the book holds a limit with a future reset or
  something waits on quota, then the tick's service-log line carries
  `quota: { limits: [{key, scope, resets_at, source}], waiting: [{what,
  until}] }`; otherwise the field is absent. `waiting` is read from the
  claims (`issue:<n>`, stage `waiting` with a future `postponedUntil`) and
  the agent states (`agent:<name>`, a future `postponed_until`), not kept
  in the book. `scheduler quota` prints the book (limits, window, capacity
  samples, estimates) and that summary as JSON.

## 4. Interfaces and files

- `tools/scheduler/src/quota/parse.ts`: `parseLimit(reason, harness, model,
  now)` and the zone arithmetic (via `Intl.DateTimeFormat`, no new
  dependency).
- `tools/scheduler/src/quota/book.ts`: the book (`readBook`,
  `observeRun`, `blocking`, `planLaunch`, `waitAfterLimit`,
  `quotaSummary`).
  `planLaunch` returns `{kind: "run", model, harness, note?}` or `{kind:
  "wait", until, key, reason}` and is the single launch decision for chain
  stages and standing agents.
- `tools/scheduler/src/state/paths.ts`: `quota` (`quota.json`).
- `tools/scheduler/src/runner/run.ts`: every run's usage and judgement go to
  `observeRun` when the run ends, with the `quota.session_window` the driver
  and the standing runner pass in the runner context. The usage's harness is
  the adapter's `quotaHarness` when it sets one (a test's fake adapter
  stands in for a vendor that way), else its `harness`.
- `tools/scheduler/src/runner/retry.ts`: `retryDecision` takes the model
  fallback of AC-9.
- `tools/scheduler/src/chain/driver.ts`, `chain/machine.ts`,
  `chain/types.ts`: the launch decision before a stage's run; `stage_failed`
  with `postpone` carries `until`, which the `wait` action carries to
  `postponedUntil`.
- `tools/scheduler/src/standing/run.ts`, `standing/state.ts`
  (`postponed_until`), `service/loop.ts` (skip postponed agents, liveness
  exemption, tick summary).
- `tools/scheduler/bin/scheduler.ts`: `scheduler quota`.
- `agents/parameters.yaml`: `quota.model_limit_fallback` (boolean, true),
  `quota.model_limit_fallback_model` (string, `claude-opus-5-5`),
  `quota.plan_windows` (boolean, true), `quota.session_window` (duration,
  5h, 1h to 24h); all `auto`.
- `docs/decisions/0003-opus-fallback-on-model-limit.md`: the maintainer's
  decision behind AC-9.
- Amendment notes: `specs/001-scheduler-core/spec.md` AC-25,
  `specs/006-no-human-stops/spec.md` AC-26 and AC-27,
  `specs/008-agent-registry/spec.md` AC-3.
- Tests: `test/quota.test.ts` (AC-1 to AC-3, AC-8, AC-9 decisions),
  `test/driver-1.test.ts` (AC-4 to AC-6, AC-8 deferral, AC-9 chain and the
  weekly limit), `test/loop-1.test.ts`
  (AC-5 liveness), `test/e2e-8.test.ts` (AC-7, including an agent already
  blocked when due and the filer not fed by its own findings, and AC-10
  through the real
  runner; replaces the test that counted a rate-limited standing run as a
  failure), `test/retry.test.ts` (AC-9 retry).
- Not gated: a resumed session or a Telegram conversation turn keeps its
  session's model and meets a limit as a 429, as today. Amended for issue
  #467: when a quota fallback run of an answered run (the launch decision of
  AC-9 or the 429 retry) returns a conversation turn instead of the stage's
  result, the stage waits for the primary's reset, and until a run on the
  primary meets no limit the claim takes no quota fallback (spec 007 AC-14).

## 5. Verification

- `pnpm test` from the repository root passes.
- The tests named in section 4 fail without the change.
- Live check after deploy, recorded in the PR or a dev-log: at the next
  session limit the service log shows one `quota-limit` line, the filer's
  `runs/` count does not grow until the stated reset, and the claim's
  `postponedUntil` equals the reset.

## 6. Open decisions

None.
