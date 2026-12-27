# 386. A chain waiting on a limit follows the quota book, not the reset it was given

Status: written 2026-12-23 for issue #1514 (delivery plan #1513, kind
bottleneck). Amends [013-quota-planning](../013-quota-planning/spec.md) AC-5
(a postponed claim no longer waits to the reset it was given when the book
stops blocking its stage sooner, AC-1 here). Spec 013 is built (issue #24 is
closed), so the mark is plain. This is not a correction: it changes what that
criterion asks.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 (token spend is bounded by the maintainer's Anthropic and OpenAI
subscriptions);
[013-quota-planning](../013-quota-planning/spec.md) AC-3 (a run that worked
proves the limits covering its model have lifted) and AC-5 (a postponed claim
waits for the reset);
[009-postponed-chain-holds-slot](../009-postponed-chain-holds-slot/spec.md)
(a postponed claim holds its place);
[306-deferred-stage-runs-on-its-fallback](../306-deferred-stage-runs-on-its-fallback/spec.md)
AC-3 and AC-5 (a plan deferral's wait, which this spec leaves alone);
[ADR 0003](../../docs/decisions/0003-opus-fallback-on-model-limit.md) (which
models a stage may run on is the maintainer's decision).

## 1. Goal

When a stage cannot run because of a limit, its claim enters `waiting` with a
`postponedUntil` taken from the quota book at that moment. Nothing reads the
book for that claim again until the time has passed. The book meanwhile
changes: a run that ends `ok` deletes the limits covering its model, a probe
does the same, and a short backoff on the fallback lapses. After this spec a
claim waiting on a limit is judged on every tick against the current book,
and it starts as soon as the launch decision for its stage would run.

**What the records show.** The issue asked for its reading to be confirmed
from the event store and the service log first. It holds, with these facts.

- The limit recorded at 2026-12-21T06:25:08.592Z (run
  `883-review-1-20261221T062507-fallback`) has key `pi:openai`, scope
  `unknown` and source `backoff`. It has no stated reset: the book gave it
  06:40:08.592Z, fifteen minutes on. Runs on the OpenAI models were launched
  after it because it had lapsed, which is right.
- That limit did not set the wait. The limit that did has key `claude`, scope
  `weekly`, source `stated` and reset 2026-12-24T10:00:00.000Z, recorded at
  05:12:17Z by run `1385-spec-1-20261221T051211-fallback` (and again at
  05:21:02Z and 05:21:31Z). Beside it stood `claude:fable`, scope `model`,
  stated reset 2026-12-24T10:00:00.000Z, from 2026-12-20T15:21:27Z.
- #883: its review ran on the fallback and met the `pi:openai` limit. The
  driver postpones a run that a limit cut to `waitAfterLimit` on the stage's
  own model, `claude-opus-5-5`, so the claim got the weekly reset.
- #882, at 06:27:18Z: the launch decision found Opus blocked by `claude` and
  its peer `openai/gpt-6.1-sol` blocked by `pi:openai` for thirteen more
  minutes. With no route, `decideBase` returns the reset of the limit on the
  request's own model. The `quota.deferred` event gives 2026-12-24T10:00Z.
- #905, at 05:21:04Z: a rescue, which may not take a non-Claude fallback
  (ADR 0003). It waited for the same weekly reset.
- The maintainer's copy of the claims, taken at 2026-12-22T16:59:57Z
  (manual-backup-waits-20261222T175957 in the state directory), holds
  `postponedUntil: "2026-12-24T10:00:00.000Z"` for all three. The scheduler
  was stopped at 16:59:56Z and started at 17:00:04Z, and the three chains
  resumed at 17:01Z. They resumed by hand. Left alone they would have waited
  until 12-24T10:00Z.
- A Claude run was launched while both Claude limits stood:
  `1385-spec-1-20261221T222005` on `claude-fable-5-2` at 22:20:05Z. Issue
  #1385 resumed after a maintainer answer with a resume session from the
  other harness. The driver logs `resume-fresh` ("harness changed") and runs
  the stage fresh on its own model, and a claim that carries a resume session
  gets no launch decision. The run ended `ok` at 22:27:07Z and `observeRun`
  deleted both limits. From then on the book held no Claude limit, the launch
  decision ran Claude stages normally (the `quota-fallback` lines from
  2026-12-22T07:54Z carry `cause: "window"`), and the three claims kept their
  time.
- Of the 34.6 hours, the host was paused for 12.1 (06:57:59Z to 19:02:49Z,
  `EAI_AGAIN`), which is not this spec's subject. Sol was usable for #882 and
  #883 from 06:40Z, and Claude for all three from 22:27Z: 18.6 hours each in
  which the book blocked nothing they needed.

So the issue's inference is right in substance: the time was fixed when the
wait began and never revised. The backoff is not the cause.

**Running on the other model.** The launch decision already runs a stage on
its fallback when only the primary is limited, and on its primary when only
the fallback is. What failed is that a waiting claim never reached the launch
decision again. Part 2 of the issue therefore needs no new routing: AC-4 pins
the two shapes of the incident from end to end. Which models a stage may use
stays as the stage definitions and ADR 0003 say.

**The held place (the issue's part 3).** A claim that waits on a limit keeps
its place, however long it waits, and this spec sets no bound. *(agent's
call)* The reasons:

- After this spec a claim waits on a limit only while no model its stage may
  use is usable. An issue claimed in its place starts at the spec stage on
  the same two subscriptions, so in most cases it would be postponed too.
  That is the state spec 009 was written to end (#10, #12, #13 and #15 all
  claimed and all postponed).
- In the incident the held places cost throughput because the waits were
  stale, not because they were held. With AC-1 the three chains would have
  started at 19:03Z and 22:27Z.
- Releasing a place leaves more claims than `slots` when the waiters wake, or
  takes a claim's worktree and pull request state from it. Either changes
  "one issue holds one concurrency slot for its whole chain" (spec 001
  section 3, design-tree R6.Q10), which is not this spec's to change.
- One case remains: a stage with no usable fallback, such as a rescue, waits
  through a long Claude limit while OpenAI serves, and holds a place a new
  issue could have used. Section 5 names the measure that shows it. If it
  shows, that is a question for the maintainer with those figures.

## 2. Out of scope

> Amended by [535-unresumable-session-gets-launch-decision](../535-unresumable-session-gets-launch-decision/spec.md) AC-1: the fresh run of a claim whose resume session is of another harness now gets the launch decision.

- Which models a stage, a rescue or a standing agent may run on, the routing
  of the launch decision, the `until` it returns and the `quota.deferred`
  event. A wait may still record a reset later than the moment the claim
  starts.
- A wait the window plan caused (a launch decision's `wait` that carries
  `defer` or `openai` figures). It ends at the latest with its window, spec
  306 AC-3 already ends it at a peer's earlier reset, and waking it early
  would run it on Claude through the once-per-window key.
- A standing agent's `postponed_until`. It has the same defect (the copy of
  2026-12-22 holds three agents postponed to 12-24T10:00Z) and is recorded
  as a finding of this spec's run.
- The fresh run of a claim whose resume session is of another harness, which
  gets no launch decision. Recorded as a finding too.
- Whether a waiting claim counts as held (spec 009), the reserved-headroom
  hold (spec 370), the host pause, and the metrics' definitions.
- A new event kind, parameter or console view.

## 3. Acceptance criteria

A **limit wait** is a claim in stage `waiting` that carries the mark of AC-3.
The **outlook** of a limit wait is what the launch step of its resume stage
would decide at this moment, computed without changing anything (AC-2).

- AC-1. **A limit wait follows the book on every tick.** Given a tick that is
  neither stopping, draining for a restart nor host-paused, and a limit wait
  that no drive holds, whose issue has no paused record and whose
  `postponedUntil` is in the future, when the tick runs, then before it reads
  which claims are postponed it computes the claim's outlook from one read of
  the book, and:
  - given the outlook is a run, or a wait that the window plan causes (it
    carries `defer` or `openai` figures), then the claim's `postponedUntil`
    is set to the tick's time and the claim is written. The same tick treats
    the claim as any claim whose time has passed: it starts when a running
    slot is free, in listing order (spec 009 AC-5), and the launch step then
    makes and records the real decision;
  - given the outlook is a wait on a limit whose `until` is earlier than the
    claim's `postponedUntil`, then `postponedUntil` is set to that `until`
    and the claim is written. It is never moved later;
  - otherwise the claim is unchanged and not written.

  Each change writes one service-log line `quota-wake` with `issue`, `stage`
  (the resume stage), `was` (the earlier `postponedUntil`), `until` (the new
  one) and `because` (`run`, `plan` or `earlier-reset`). Given a claim in
  `waiting` without the mark (a plan deferral, a build-space or outage
  postponement, a claim written before this spec), then it keeps its time and
  the book is not read for it. Given no claim carries the mark, then the tick
  reads no book for this step. The step makes no GitHub request, starts no
  process and reads no OpenAI usage. An error in it for one claim is added to
  the tick's `errors`, leaves that claim as it was and stops nothing else.

  For example: the book holds `claude` (weekly, reset three days on); a
  review claim is a limit wait to that reset; another issue's run on
  `claude-opus-5-5` ends `ok` through `observeRun`, which deletes the limit;
  the next tick logs `quota-wake` with `because: "run"` and starts the review.

- AC-2. Amended by [544-cut-session-gives-way-to-free-fallback](../544-cut-session-gives-way-to-free-fallback/spec.md) AC-2: the outlook of a cut session that a `claude` limit blocks is a run when the same claim without the session would run now, and otherwise the wait on that limit. Amended by [535-unresumable-session-gets-launch-decision](../535-unresumable-session-gets-launch-decision/spec.md) AC-5: a resume session that the run would not resume (its harness is not the run's) counts as none, so a claim carrying one takes the fourth case, and a cut one is not judged by the second. **The outlook is the launch step's own decision, made without
  effects.** Given a limit wait, then its outlook is computed for the stage in
  `resumeStage` with the definition, tier, model, fallback and flags the
  launch step in `runAgentStageBody` would use for that claim, by code the
  launch step shares, so that a change to one changes the other:
  - an owed fallback on an OpenAI model (the claim's `pending_invocation`):
    the launch decision for that model;
  - a session a limit cut (`resumeSession.cut_run_id`, no conversation): a
    wait on the limit while a limit with key `claude` blocks the session's
    model; when a limit with another key blocks it, the outlook of the fresh
    launch below;
  - any other resume session or a conversation turn, which get no launch
    decision: a run when no limit blocks the model the run would start on,
    else a wait on that limit to its reset;
  - otherwise the launch decision for the stage's request (a rescue's on the
    rescue model with no fallback), and, when the claim has
    `fallbackWrongKind` and that decision is a run on a model other than the
    stage's own, a wait on the limit that blocks the stage's own model.

  The launch decision here is `decide` applied to a copy of the book. Given
  any outlook, then the book file, its in-flight entries, its deferral keys
  and its backoff counts are byte for byte as before, no event is recorded,
  no `quota-wait`, `quota-defer` or `quota-fallback` line is logged, and the
  reserved-headroom hold is not consulted (the launch step applies it).

- AC-3. **The mark.** Given the driver applies a `stage_failed` event with
  `postpone` and `quota` true that puts a claim into `waiting`, and the
  postponement is not a launch decision's `wait` carrying `defer` or `openai`
  figures, then the claim record written with that transition carries
  `limit_wait: true`. Given a plan-caused wait, a postponement without
  `quota`, or any transition that leaves the claim outside `waiting`, then
  the record carries no `limit_wait`. The mark is a field of the claim
  record, not of the chain state: the ledger, the chain's counters and the
  `chain.transition` payload are unchanged. *(agent's call: it describes the
  wait, as `outage` and `priority_hold` do, and the chain's state machine
  needs none of it)*

- AC-4. **The incident's shapes end as soon as one model serves.** No routing
  changes; these follow from AC-1 to AC-3 and are tested end to end.
  - Given a review stage (own model `claude-opus-5-5`, fallback
    `openai/gpt-6.1-sol`), a `claude` weekly limit three days on, and the
    stage's fallback run cut by a `pi:openai` backoff limit of fifteen
    minutes, then the claim is a limit wait to the weekly reset; a tick
    fourteen minutes later changes nothing; a tick sixteen minutes later
    starts the stage, which runs on `openai/gpt-6.1-sol`.
  - Given the same stage whose launch decision found both models blocked,
    then the same holds.
  - Given either claim while both limits stand, when a run on
    `claude-opus-5-5` ends `ok`, then the next tick starts the stage and it
    runs on `claude-opus-5-5`.
  - Given a rescue's limit wait under the `claude` weekly limit, then a
    lapsed or deleted `pi:openai` limit does not wake it, and the deletion of
    the Claude limits does.

- AC-5. **A wake does not repeat on an unchanged book.** Given a limit wait
  that AC-1 woke and whose launch step then postpones it again, then the
  claim's next outlook, on the book that launch step left, is not a run: a
  limit the launch recorded makes it a wait on that limit, and a plan
  deferral leaves no mark. Given a limit wait whose run starts with no launch
  decision and is cut by a limit, then the limit is in the book and the
  outlook is a wait on it (AC-2, third case). No sequence of ticks on an
  unchanged book takes a claim from `waiting` to its stage and back more than
  once.

- AC-6. **A limit wait holds its place.** Given `slots: 1`, a limit wait
  whose outlook is a wait on a limit, and an eligible shortlisted issue, when
  ticks run for any length of time, then that issue is not claimed (spec 009
  AC-1, unchanged), and the tick's `quota.waiting` summary still lists the
  claim with its `postponedUntil` (spec 013 AC-10).

## 4. Interfaces and files

The implementation may change only:

- `tools/scheduler/src/quota/book.ts`: an exported function that applies
  `decide` to a copy of a book and returns the decision, with no write (AC-2).
  `decide`, `planLaunch` and `waitAfterLimit` behave as before.
- `tools/scheduler/src/chain/driver.ts`: the launch step's choice of branch
  and request moves into code the outlook shares; an exported outlook
  function for a claim (AC-2); the mark written and removed with the
  transition (AC-3). What the launch step decides, logs and records is as
  before.
- `tools/scheduler/src/state/claims.ts`: the optional `limit_wait` field of
  the claim record.
- `schemas/scheduler/claim.json`: the optional boolean `limit_wait` beside
  `priority_hold`, with the closed object validation
  (`additionalProperties: false`) kept, because `writeClaim` validates every
  claim against it.
- `tools/scheduler/src/chain/types.ts`: only if the driver needs the
  postponement's cause on the `stage_failed` event to write the mark; the
  chain state gains no field.
- `tools/scheduler/src/service/loop.ts`: the step of AC-1 in `tick`, before
  the priority readiness pass and the listing of claims that use `postponed`.
- `tools/scheduler/test/loop-quota-wake.test.ts` (new): AC-1, AC-4, AC-5 and
  AC-6 through `tick`, with the book written by `observeRun` and the clock
  moved by the harness.
- `tools/scheduler/test/quota.test.ts`: AC-2's function leaves the book file
  unchanged and returns what `decide` returns, for a blocked request, a
  routed one and a plan deferral.
- `tools/scheduler/test/driver-1.test.ts`: AC-3 (the mark on a run a limit
  cut, on a blocked launch, on a cut session's wait; none on a plan deferral
  or a build-space postponement; gone after the start) and AC-2's cases.
- `tools/scheduler/test/`: any other test there whose assertion on a whole
  claim record gains `limit_wait`.

The test search covered spec 013 by number with AC-5, the uses of
`postponedUntil` in every test directory, and the literals `quota-wait` and
`quota-wake`. The test "does not expire or start a chain postponed to a quota
reset still ahead (spec 013 AC-5)" in tools/scheduler/test/loop-1.test.ts
writes a claim without the mark and stays as it is, as do the loop tests of
spec 009. tools/scheduler/test/e2e-5.test.ts moves its clock past each
`postponedUntil` while the limit stands, so its outlook stays a wait and its
assertions hold. The driver's tests call the driver, which AC-1 does not
change. tools/scheduler/ is a sensitive path; the files and the one test
directory under it are listed above.

## 5. Verification

- The implement stage runs the named test files while it works, then
  `pnpm test:affected` once. This spec PR is documentation only and runs
  `pnpm test:docs`.
- Mutation checks, each held by a test of section 4: the tests fail if a
  limit wait keeps its time after an `ok` run deleted its limit; if a claim
  without the mark is woken; if the outlook writes the book, an event or an
  in-flight entry; if a plan-caused wait gets the mark; if a rescue is woken
  by a free OpenAI model; if `postponedUntil` is moved later; and if a woken
  claim that waits again is woken on the next tick with the book unchanged.
- The review checks by reading that the launch step and the outlook take
  their branch and request from the same code (AC-2), and that the list of
  changed files holds only the paths of section 4.
- After deploy, from the event store and the service log of the first full
  week (the issue's measures):
  - no claim stays in `waiting` with `quota: true` for more than one tick
    interval after a `run.ended` with outcome `ok` on a model its stage may
    use, a plan deferral aside;
  - `quota_hours` per merged issue is below 2 (4.61, n=15, when the issue was
    filed);
  - no idle_window lists a quota-waiting claim while other chains' runs on a
    model its stage may use succeed. An idle_window that lists a limit wait
    whose stage has no usable model, while other chains run on the other
    subscription, is the remaining case of section 1: its count and length
    are the figures for a question on the held place.

## 6. Open decisions

None.
