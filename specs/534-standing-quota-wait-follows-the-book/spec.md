# 534. A standing agent waiting on a limit follows the quota book, not the reset it was given

Status: written 2026-12-27 for issue #1614 (a finding of the spec stage of
#1514, recorded by spec 386 section 2). Amends
[013-quota-planning](../013-quota-planning/spec.md) AC-7 (a standing agent
postponed on a limit no longer waits to the reset it was given when the book
stops blocking its launch sooner, AC-1 here). Spec 013 is built (issue #24 is
closed), so the mark is plain. This is not a correction: it changes what that
criterion asks.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 (token spend is bounded by the maintainer's Anthropic and OpenAI
subscriptions);
[013-quota-planning](../013-quota-planning/spec.md) AC-3 (a run that worked
proves the limits covering its model have lifted) and AC-7 (a standing agent
postponed on a limit is skipped until `postponed_until`);
[386-quota-wait-follows-the-book](../386-quota-wait-follows-the-book/spec.md)
AC-1 to AC-5 (the same rule for a chain's claim, which this spec carries over
to the standing agents) and section 2 (which left the agents out and named
this finding);
[306-deferred-stage-runs-on-its-fallback](../306-deferred-stage-runs-on-its-fallback/spec.md)
AC-3 (a plan deferral's wait, which this spec leaves alone).

## 1. Goal

A standing agent that cannot start because of a limit gets `postponed_until`
from the quota book at that moment: the launch decision's `until` when its
model is blocked when it comes due (`tools/scheduler/src/standing/run.ts`, the
`launch.kind === 'wait'` branch), and `waitAfterLimit` (or the OpenAI gate's
`until`) when a limit cuts its run (the `postpone` helper). After that the tick
compares the time with the clock only (`tools/scheduler/src/service/loop.ts`,
the standing step: "skipped until then, whatever events arrive"). The book
meanwhile changes: a run that ends `ok` deletes the limits covering its model,
a probe of spec 383 does the same, and a short backoff lapses. Spec 386 ended
this for the claims; the agents still wait to the old time.

The issue's evidence: the maintainer's copy of the agent states in
manual-backup-waits-20261222T175957 held `postponed_until`
2026-12-24T10:00:00.000Z for credential-check, findings-filer and
infra-health (the `quota-wait` lines at 2026-12-21T19:04:03Z). The book
dropped both Claude limits at 2026-12-21T22:27:07Z, when run
1385-spec-1-20261221T222005 ended `ok`, and Claude runs succeeded from then on.
Left alone, the three agents would have stayed out for about 60 more hours.
Two of them, infra-health and credential-check, are the pipeline's own watch.

After this spec a standing agent waiting on a limit is judged on every tick
against the current book, by the launch decision its own run would make, and
it is due again as soon as that decision would run. The rule is spec 386's,
applied to the agent state: a mark on the state names a limit wait (AC-3), so
a wait the window plan caused, an outage backoff and a hand-written
postponement keep their time; the outlook is the launch decision on a copy of
the book (AC-2); a time is moved earlier, never later (AC-1).

An agent's case is simpler than a claim's. An agent has no resume session, no
conversation turn, no owed fallback and no rescue: every run of a standing
agent starts with one launch decision, on the request built from its
definition. So the outlook is that one decision. *(agent's call)*

## 2. Out of scope

- The claims (spec 386, unchanged) and the outlook of a claim.
- Which models a standing agent may run on, the routing of the launch
  decision, the `until` it returns and the `quota.deferred` event.
- A wait the window plan caused (a launch decision's `wait`, or the OpenAI
  gate's, that carries `defer` or `openai` figures). It ends at the latest with
  its window, and waking it early would run the agent through the
  once-per-window key, as spec 386 section 2 says for the claims.
- An outage backoff (spec 045), a host pause, the pipeline-priority hold of
  spec 370 (which writes no `postponed_until`), and a `postponed_until`
  written by hand or before this spec.
- A new event kind, parameter or console view. The tick's `quota.waiting`
  summary (spec 013 AC-10) reads `postponed_until` as before.

## 3. Acceptance criteria

An agent's **limit wait** is an agent state that carries the mark of AC-3 and
a `postponed_until` in the future. Its **outlook** is what the launch decision
of the agent's next run would decide at this moment, computed without changing
anything (AC-2).

- AC-1. **A limit wait follows the book on every tick.** Given a tick that
  reaches the standing step (it is neither stopping, draining for a restart
  nor host-paused, as today), and an agent of the registry whose state is a
  limit wait, that is not paused and that has no run in flight in this
  process, when the standing step runs, then before it judges which agents
  are due it computes the agent's outlook from one read of the book for the
  step, and:
  - given the outlook is a run, or a wait that the window plan causes (it
    carries `defer` or `openai` figures), then the agent's `postponed_until`
    is set to the tick's time and the state is written. The same tick judges
    the agent as any agent whose `postponed_until` has passed: it is due when
    its schedule or its pending events make it due (unchanged rules), it
    starts when a slot is free, and its launch decision then makes and records
    the real decision;
  - given the outlook is a wait on a limit whose `until` is earlier than the
    agent's `postponed_until`, then `postponed_until` is set to that `until`
    and the state is written. It is never moved later;
  - otherwise the state is unchanged and not written.

  The write goes through `updateAgentState` and changes `postponed_until`
  only, and only while the state on disk still carries the mark and the same
  `postponed_until` the step read; otherwise it leaves the state as it is.
  Each change writes one service-log line `quota-wake` with `agent` (the
  agent's name), `was` (the earlier `postponed_until`), `until` (the new one)
  and `because` (`run`, `plan` or `earlier-reset`). Given an agent whose
  `postponed_until` lies in the future without the mark (a plan deferral, an
  outage backoff, a state written before this spec or by hand), then it keeps
  its time and the book is not read for it. Given no agent state is a limit
  wait, then the step reads no book. The step makes no GitHub request, starts
  no process and reads no OpenAI usage. An error in it for one agent is added
  to the tick's `errors`, leaves that agent's state as it was and stops
  nothing else.

  For example: the book holds `claude` (weekly, reset three days on); the
  agent infra-health (model `claude-opus-5-5`, no OpenAI fallback) came due
  and is a limit wait to that reset; a chain's run on `claude-opus-5-5` ends
  `ok` through `observeRun`, which deletes the limit; the next tick logs
  `quota-wake` with `agent: "infra-health"` and `because: "run"`, and
  infra-health starts on that tick when it is due and a slot is free.

- AC-2. **The outlook is the agent's own launch decision, made without
  effects.** Given an agent's limit wait, then its outlook is `peekDecision`
  (in `tools/scheduler/src/quota/book.ts`) applied to the book the step read,
  the quota parameters and the tick's time, for the launch request that
  `runStandingAgentBody` passes to `planLaunch` (what, stage, tier, harness,
  model, fallback and independent from the agent's definition). That request
  is built by one function that both the launch step and the outlook call, so
  that a change to one changes the other. Given any outlook, then the book
  file, its in-flight entries, its deferral keys, its trials and its backoff
  counts are byte for byte as before, no event is recorded, no `quota-wait`,
  `quota-defer`, `quota-fallback` or `quota-trial` line is logged, and the
  pipeline-priority hold is not consulted (the run's own start applies it).

- AC-3. **The mark.** The agent state gains the optional boolean
  `limit_wait`. Every write of the standing run that sets `postponed_until`
  sets the mark, or removes it, by this rule:
  - given the launch decision when the agent comes due is a `wait` without
    `defer` or `openai` figures, then the state carries `limit_wait: true`;
  - given a run that a limit cut is postponed to the time `waitAfterLimit`
    gives, or to the OpenAI gate's `until` where that gate's `wait` carries
    neither `defer` nor `openai` figures, then the state carries
    `limit_wait: true`;
  - given a plan-caused wait (a launch decision's or the gate's `wait` with
    `defer` or `openai` figures), the postponement to the run's own time after
    the retry cost cap (spec 190 AC-3), or an outage backoff (spec 045), then
    the state carries no `limit_wait`.

  The run's start removes `limit_wait` with `postponed_until`. A run held by
  the pipeline priority before its child started (spec 370 AC-6) restores the
  mark as it was, as it restores `postponed_until`. AC-1's wake leaves the
  mark in place, so a woken agent that the launch decision postpones again is
  marked by this rule afresh. *(agent's call: the mark describes the wait, as
  `outage` does, and lives beside `postponed_until` on the state; the
  `agent-state` schema stays closed)*

- AC-4. **The incident's shape ends as soon as the book allows.** Tested end
  to end through `tick`, with the book written by `observeRun` and the clock
  moved by the harness:
  - given three agents, each on a Claude model with no OpenAI fallback (the
    shape of infra-health, credential-check and the findings filer), that
    came due while the book held `claude` weekly with a stated reset
    three days on, then each is a limit wait to that reset and no run starts;
    a tick an hour later changes nothing; after a chain's run on a Claude
    model ends `ok` through `observeRun`, the next tick logs three
    `quota-wake` lines with `because: "run"` and starts each agent that is due
    as slots allow;
  - given an agent with fallback `openai/gpt-6.1-sol` whose run on its fallback
    was cut by a `pi:openai` backoff limit of fifteen minutes while `claude`
    weekly stands, then the agent is a limit wait; a tick fourteen minutes
    later changes nothing; a tick sixteen minutes later starts it, and it runs
    on `openai/gpt-6.1-sol`;
  - given an agent whose `postponed_until` is a plan deferral (no mark), then
    the deletion of the Claude limits does not move its time.

- AC-5. **A wake does not repeat on an unchanged book.** Given an agent that
  AC-1 woke and whose launch decision then postpones it again, then its next
  outlook, on the book that launch left, is not a run: a limit wait the
  launch wrote is a wait on that limit, and a plan deferral leaves no mark. No
  sequence of ticks on an unchanged book takes an agent from a limit wait to
  its launch decision and back more than once.

## 4. Interfaces and files

The implementation may change only:

- `tools/scheduler/src/standing/run.ts`: the launch request of
  `runStandingAgentBody` built by an exported function the outlook shares; an
  exported outlook function for an agent (AC-2); the mark set and removed with
  every write of `postponed_until` (AC-3). What the launch step decides, logs
  and records is as before.
- `tools/scheduler/src/standing/state.ts`: the optional `limit_wait` field of
  `AgentState`.
- `schemas/scheduler/agent-state.json`: the optional boolean `limit_wait`
  beside `postponed_until`, with the closed object validation
  (`additionalProperties: false`) kept, because `updateAgentState` validates
  every state against it.
- `tools/scheduler/src/service/loop.ts`: the step of AC-1 in the standing
  step of `tick`, after the agent states are read and before the loop that
  skips an agent whose `postponed_until` is in the future.
- `tools/scheduler/test/standing-quota-wake.test.ts` (new): AC-1, AC-4 and
  AC-5 through `tick`, and AC-2's no-effect assertions (the book file, the
  event store and the service log unchanged by the outlook).
- `tools/scheduler/test/standing.test.ts`: AC-3 through `runStandingAgent`
  (the mark on a blocked launch and on a run a limit cut; none on the plan
  deferrals of the existing "waits for the window's end without a fallback"
  and "waits to the reported weekly reset when the week is forecast full"
  tests, on the cost-cap postponement or on an outage backoff; gone after the
  start; kept through a priority hold).
- `tools/scheduler/test/schema.test.ts`: the test "accepts a full agent state
  (AC-6)" gains `limit_wait: true`.

`quotaSummary`, `peekDecision`, `planLaunch` and `waitAfterLimit` are
unchanged, and so are the claims' step and its test file.

The test search covered spec 013 by number with AC-7, every use of
`postponed_until` in the test directories, and the literals `quota-wait` and
`quota-wake`. The tests of spec 013 AC-7 in tools/scheduler/test/e2e-8.test.ts
keep their assertions: each moves its clock while the limit that set the wait
still stands, so the outlook is a wait to the same time and the state is not
written, and their `toMatchObject` assertions allow the new field. The
postponed filer of "a paused filer and a postponed filer start no run" in
tools/scheduler/test/standing-wakes.test.ts carries no mark and keeps its
time; the outage tests in tools/scheduler/test/standing.test.ts and
tools/scheduler/test/e2e-sweep.test.ts carry no mark either; the claims' tests
in tools/scheduler/test/loop-quota-wake.test.ts are untouched. tools/scheduler/
is a sensitive path; the files under it are listed above.

## 5. Verification

- The implement stage runs the named test files while it works, then
  `pnpm test:affected` once. This spec PR is documentation only and runs
  `pnpm test:docs`.
- Mutation checks, each held by a test of section 4: the tests fail if a
  limit wait keeps its time after an `ok` run deleted its limit; if an agent
  without the mark is woken; if the outlook writes the book, an event or an
  in-flight entry; if a plan-caused wait or an outage backoff gets the mark;
  if `postponed_until` is moved later; if a paused agent is woken; and if a
  woken agent that waits again is woken on the next tick with the book
  unchanged.
- The review checks by reading that the launch step and the outlook take their
  request from the same function (AC-2), that every write of `postponed_until`
  in `tools/scheduler/src/standing/run.ts` follows AC-3's rule, and that the
  list of changed files holds only the paths of section 4.
- After deploy, from the service log of the first week in which a Claude limit
  is recorded: no standing agent keeps a `postponed_until` with `limit_wait`
  for more than one tick interval after a `run.ended` with outcome `ok` on its
  model, and each such wake has its `quota-wake` line.

## 6. Open decisions

None.
