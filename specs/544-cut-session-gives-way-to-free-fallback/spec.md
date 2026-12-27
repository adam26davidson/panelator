# 544. A session cut by the Claude limit does not hold its stage while the stage's fallback is free

Status: written 2026-12-27 for issue #1659 (item 3 of delivery reflection
plan #1657, kind other). Amends
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-6 (a cut session whose model the book blocks under key `claude` waits only
when a fresh launch of its stage could not run now; AC-1 here) and
[386-quota-wait-follows-the-book](../386-quota-wait-follows-the-book/spec.md)
AC-2 (the outlook of such a cut session follows; AC-2 here). Both are built
(issues #519 and #1514 are closed), so the marks are plain. This is not a
correction: it changes what spec 260 AC-6 asks.
Class: bug. Domain: automation (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 (token spend is bounded by the maintainer's Anthropic and OpenAI
subscriptions) and section 10 (a bug spec hangs directly off a top design);
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-5 and AC-6 (a cut run's session is kept and resumed after the reset);
[386-quota-wait-follows-the-book](../386-quota-wait-follows-the-book/spec.md)
AC-1 and AC-2 (a limit wait follows the book on every tick, through the
launch step's own decision);
[535-unresumable-session-gets-launch-decision](../535-unresumable-session-gets-launch-decision/spec.md)
AC-1 and AC-2 (a session the run would not resume gets the launch decision);
[ADR 0003](../../docs/decisions/0003-opus-fallback-on-model-limit.md) (which
models a stage may run on is the maintainer's decision, and this spec leaves
it alone).

## 1. Goal

When the stage's primary meets a Claude session limit and its fallback is
free, the stage runs on the fallback. Today one path does not: once a session
limit has cut a run, the claim keeps the cut session (spec 260 AC-5). From
then on the launch step and the outlook of spec 386 judge the stage only by
the limit on that session's model. They wait for that limit's reset even
after the stage's fallback is free again. After this spec a cut session gives
way to a fresh launch whenever that launch could run now.

**What the records show.** The issue asked which rule held #1011's plan stage
from 16:41:13Z to 19:00:29Z on 2026-12-23. The event store
(`events/2026-12.jsonl`) and the service log (`log/service.jsonl`) under the
scheduler's state directory hold the answer.

- 12:54:10Z to 12:54:24Z: three runs on `openai/gpt-6.1-sol` met the OpenAI
  limit. The book recorded `pi:openai`, scope `unknown`, source `stated`,
  reset 16:44:26Z. No run on an OpenAI model ended between 12:54:24Z and
  16:45Z, so the limit was still standing at 16:41Z.
- 16:41:09Z: #1011's spec PR merged and the chain moved to `plan`. The run
  `1011-plan-1-20261223T164111` started on `claude-fable-5-2` at 16:41:11Z.
  The book held no Claude limit yet, and the last reported utilisation was
  0.99 at 16:40:45Z. So the launch decision ran it on its primary, which was
  right.
- 16:41:12Z: the run failed with "You've hit your 5-hour limit" (429, $0, one
  turn). `quota.limit` recorded `claude`, scope `session`, reset 19:00:00Z.
- The retry rules then judged the run. Plan is a strong-tier stage, not
  independent, with fallback `openai/gpt-6.3-astra`. `modelLimitFallback`
  returned none because `pi:openai` blocked both Astra and its peer Sol, so
  `retryDecision` returned `postpone`. The driver logged `quota-cut-kept` at
  16:41:13Z (spec 260 AC-5) and postponed the claim to the Claude reset,
  19:00Z, with `quota: true`. A postponement by a run's own limit records no
  `quota.deferred`; the run's `quota.limit` covers it (spec 260 AC-9). This
  much was right: no model the stage may use was free.
- 16:44:26Z: `pi:openai` lapsed. #907's fix had waited on it since 16:43:08Z
  through an ordinary launch decision (a `quota-wait` line for
  `openai/gpt-6.1-sol`). It woke and ran on Sol at 16:45:17Z. From 16:50Z on,
  OpenAI runs ended `ok`, plan runs on Astra among them (#1026 17:08Z, #1025
  17:13Z, #1028 17:52Z).
- #1011 logged no `quota-wake` between 16:41Z and 19:00Z. Its claim carried a
  cut session on `claude-fable-5-2`. The outlook of a cut session (spec 386
  AC-2, second case, `launchOutlook` in `tools/scheduler/src/chain/driver.ts`)
  is a wait on the `claude` limit while that limit blocks the session's
  model. So the outlook stayed a wait to 19:00Z, and the claim kept its time.
  Had the claim started, the launch step would have met the same rule (spec
  260 AC-6, first case) and waited again.
- 19:00:29Z: the window reset, and the chain started the plan again on Fable.

So the rule that held the stage is spec 260 AC-6's first case and its copy in
spec 386 AC-2. Neither looks at the stage's fallback. The issue's three
candidates are not the cause:

- #1615 (spec 535) concerns a session of another harness. #1011's session was
  of the `claude` harness, as the plan stage is, so the session was
  resumable.
- #1502 (spec 492) concerns a claim with `fallbackWrongKind`. #1011 had none:
  no `fallback-wrong-kind` line was logged.
- Spec 370's reserve logged no `priority-hold` or
  `priority-reserved-headroom` line for #1011.

No open issue or pull request covers this rule.

**Why give way rather than wait.** *(agent's call)* Spec 260 keeps a cut
session so that the work the cut run did is not paid for twice on Claude. A
fresh run that the launch decision moves to the stage's fallback is paid from
the OpenAI subscription, not the Claude window the cut run drew on. So that
reason does not cover waiting while the fallback is free. The cost of giving
way is the cut run's context: the fallback starts the stage over. In the
incident that context was one turn worth $0. Waiting costs up to a whole
window (five hours for a session limit, days for a weekly one). It also holds
a claim place, and `quota_hours` stands at 2.65 against its target of under
2. The session is dropped, not kept beside the fresh run. Keeping it would
pin the run to the session's model (spec 013 section 4), and a fresh run
beside a kept session needs its own preparation and prompt rules, as spec
535 had to write. Dropping it uses the path spec 260 AC-6 already has for a
cut session that another key blocks.

## 2. Out of scope

- The retry rules at the moment a run is cut (`retryDecision`,
  `modelLimitFallback`, `afterFallback`). When the fallback is free at that
  moment, the same step already runs the stage on it (spec 013 AC-9). When
  it is not, the claim waits, as #1011's did for three minutes.
- Which models a stage, a rescue or a standing agent may run on, the routing
  of the launch decision and the `until` it returns (ADR 0003, spec 013).
- The `quota.deferred` event of a postponement by a run's own limit (spec
  260 AC-9 covers it by the run's `quota.limit`).
- A cut session that a limit of another key blocks (spec 260 AC-6, second
  case), a cut session no limit blocks (third case) and an unresumable cut
  session (spec 535 AC-2). They are as before.
- The reserved-headroom hold of spec 370, the window plan of spec 306, a
  standing agent's postponement, and the definitions of the metrics.
- A new event kind, parameter or console view.

## 3. Acceptance criteria

The **fresh outlook** of a claim for a stage is what `launchOutlook` (spec 386
AC-2) returns for the same claim with `state.resumeSession` set to `null` and
`state.resumeStage` set to that stage, from the same book and at the same
moment. The stage is named explicitly because at the launch step the claim's
`state.resumeStage` is already `null` (`run` clears it when the waiting claim
starts its stage), and `launchOutlook` returns `null` at once when it is unset.
The launch step of AC-1 therefore asks the shared function of AC-2 for the
stage being launched, and never reads `state.resumeStage`. A **Claude-blocked cut session** is a
`resumeSession` that has `cut_run_id`, on a claim that is not a conversation
turn, which is resumable (spec 535) and whose model the book blocks with a
limit of key `claude`.

- AC-1. **A Claude-blocked cut session gives way to a fresh launch that could
  run now.** Given a claim with a Claude-blocked cut session, when the launch
  step of its stage runs (`runAgentStageBody`), then it computes the fresh
  outlook from the book it read for the cut session, and:
  - given the fresh outlook is `{ kind: "run" }`, then the session is
    dropped (`state.resumeSession` is `null`), and one `resume-fresh` line is
    logged with `issue` and reason `fallback free`. No `quota-wait` line for
    the cut session is logged and no `quota.deferred` event is recorded for
    it. The stage then launches through the launch decision as a fresh run,
    exactly as spec 260 AC-6's second case does after it drops a session.
    Where the decision moves the run, `quota-fallback` is logged from the
    stage's model to the fallback. The run resumes no session, takes the
    stage's ordinary prompt and the worktree preparation of a fresh run, and
    is judged as any run is;
  - given the fresh outlook is a wait (window plan or limit), or `null`, then
    spec 260 AC-6's first case applies unchanged. No run starts, the session
    is kept, and the stage waits to the `claude` limit's reset with its
    `quota-wait` line and `quota.deferred` event (spec 260 AC-9).

  Computing the fresh outlook changes nothing: as spec 386 AC-2 says, the
  book file, its in-flight entries, deferral keys and backoff counts stay as
  they were, and no event or line beyond those named above is written. The
  real decision, with its in-flight entry, its `quota-fallback` line and the
  reserved-headroom hold of spec 370, is the launch step's own, made after
  the session is dropped. When that hold stops the launch, the session stays
  dropped and the claim holds as any fresh launch does.

  For example: the book holds `claude` (session, reset 19:00Z), and
  `pi:openai` has lapsed. A plan claim carries a cut session on
  `claude-fable-5-2`. Its plan stage has fallback `openai/gpt-6.3-astra`. The
  step logs `resume-fresh` (`fallback free`) and `quota-fallback` from
  `claude-fable-5-2` to `openai/gpt-6.3-astra`. Its only run is
  `plan:openai/gpt-6.3-astra`, with no resume.

- AC-2. **The outlook follows.** Given a limit wait (spec 386) with a
  Claude-blocked cut session, then its outlook is the fresh outlook when that
  is `{ kind: "run" }`, and otherwise the wait on the `claude` limit to its
  reset (`plan: false`), as before. The launch step of AC-1 and
  `launchOutlook` reach this through one function that both call, so that a
  change to one changes the other (spec 386 AC-2). So spec 386 AC-1 wakes
  such a claim with `because: "run"` on the first tick at which the stage's
  fallback is free.

- AC-3. **The incident, end to end.** Given the plan stage on
  `claude-fable-5-2` with fallback `openai/gpt-6.3-astra`, a book whose
  `pi:openai` limit (scope `unknown`, source `stated`) resets at T+3m, and a
  plan run cut at T by a session 429 that the book records as `claude`
  (scope `session`, reset T+2h), when the step runs at T, then the claim is
  `waiting` with `resumeStage: "plan"`, the cut session, `limit_wait: true`
  and `postponedUntil` T+2h, and the only run is on `claude-fable-5-2` (the
  behaviour before this spec, kept). Then:
  - `launchOutlook` at T+2m is a wait to T+2h, with `plan: false`;
  - `launchOutlook` at T+4m is `{ kind: "run" }`;
  - stepping the claim at T+4m, as the tick's drive does once spec 386 AC-1
    has woken it, runs `plan:openai/gpt-6.3-astra` fresh. The step logs
    `resume-fresh` with reason `fallback free` and `quota-fallback` to
    `openai/gpt-6.3-astra`, and once that run ends `ok` the claim has no
    resume session.

- AC-4. **The other cut sessions are as before.** Given a Claude-blocked cut
  session whose stage has no fallback, or whose fallback the book also
  blocks (a rescue, or a stage with `fallback` removed), then the step starts
  no run, keeps the session and waits to the `claude` limit's reset with
  `quota.deferred`. Its outlook is that wait, and its outlook after the reset
  is `{ kind: "run" }` (spec 260 AC-6 first case, spec 386 AC-2). Given a cut
  session that a limit of another key blocks, then the session is dropped
  with reason `model limited` (spec 260 AC-6 second case). Given a cut
  session that no limit blocks, then it is resumed with the cut-resume
  prompt (third case). Given an unresumable cut session, then spec 535 AC-2
  applies. None of these logs `resume-fresh` with reason `fallback free`.

## 4. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`: one function that the cut-session
  branch of `runAgentStageBody` and the cut-session branch of
  `launchOutlook` both call. It takes the claim, its state, the stage, the
  book and the moment. It returns whether the session waits on its `claude`
  limit, gives way to a fresh launch (AC-1, AC-2) or is dropped for another
  key. It also adds the `resume-fresh` line with reason `fallback free`. The
  `resume-fresh` line's other reasons, `model limited` and `harness
  changed`, are unchanged.
- `tools/scheduler/test/driver-1.test.ts`: in the block "a run cut by the
  session limit (spec 260)", the test "waits with the cut session kept when
  the book blocks under key claude, and records the wait (AC-6, AC-9)" builds
  its world with `world`, whose plan stage keeps its fallback with no OpenAI
  limit. Under AC-1 that stage would run on the fallback, so the test moves
  to `withoutPlanFallback` (or blocks `pi:openai` in its book) and keeps its
  assertions (AC-4). The same file gains the tests of AC-1, AC-2 and AC-3.

The searches for tests of spec 260 AC-6 and spec 386 AC-2 found these other
files with cut sessions: driver-prepared-state.test.ts,
driver-resume-tree.test.ts, pipeline-priority-integration.test.ts and
loop-quota-wake.test.ts under tools/scheduler/test/. Their cut sessions
either meet no `claude` limit when they resume, or are never launched while
one stands. None needs a change. The scheduler's sources and tests are under
the sensitive path tools/scheduler/. The two files listed above are the
ones the implementation changes.

No new store is added, moved or reclassified, so the recovery catalog does
not change.

## 5. Verification

- `pnpm test` runs the tests of AC-1 to AC-4 in
  `tools/scheduler/test/driver-1.test.ts`, and CI's required `test` check
  carries them:
  - AC-1: a plan claim with a Claude-blocked cut session, fallback free. The
    test checks the log lines `resume-fresh` (`fallback free`) and
    `quota-fallback`, the only adapter run `plan:openai/gpt-6.3-astra`, no
    resume in `adapter.resumes`, and no `quota.deferred` event for the cut
    session.
  - AC-2: `launchOutlook` returns `{ kind: "run" }` for that claim. The book
    file's bytes and the event store are unchanged by the call.
  - AC-3: the incident sequence at T, T+2m and T+4m.
  - AC-4: the moved wait test, and the existing tests of the second and
    third cases and of spec 535 AC-2, unchanged.
- The implement stage runs the new AC-1 and AC-3 tests on `main` before the
  change and reports in the pull request's description that they fail there.
  The review takes that as a claim; the tests themselves hold the criteria.
- The review checks by reading that the cut-session branches of
  `runAgentStageBody` and `launchOutlook` call the one shared function
  (AC-2). It also checks that the list of changed files holds only the two
  files of section 4.
- After the merge, the delivery reflection can read the event store for the
  issue's second sign: no chain stays in `waiting` with `quota: true` while a
  run on its stage's fallback model ends `ok` for another chain. No criterion
  rests on that reading.

## 6. Open decisions

None.
