# 535. A stage whose resume session cannot be resumed gets the launch decision

Status: written 2026-12-27 for issue #1615 (a finding of the standing
findings filer, from the spec stage of #1514). Amends
[386-quota-wait-follows-the-book](../386-quota-wait-follows-the-book/spec.md)
AC-2 and section 2 (a resume session that the run would not resume counts as
none for the outlook, and the case is no longer out of scope; AC-5 here) and
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-6 (a cut session of another harness takes none of its three cases; AC-2
here). Both are built (issues #1514 and #519 are closed), so the marks are
plain. This is not a correction: it changes what spec 386 AC-2 asks and adds
a launch decision that no landed criterion asks for.
Class: bug. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 (token spend is bounded by the maintainer's Anthropic and OpenAI
subscriptions);
[013-quota-planning](../013-quota-planning/spec.md) AC-6 and AC-9 (the quota
book decides, before a stage starts, whether it starts now and on which
model) and section 4 (a resumed session keeps its model and is not gated);
[007-telegram-channel](../007-telegram-channel/spec.md) AC-14 (a session whose
harness is not the stage's runs fresh without trying, and every quota
fallback run of an answered run is fresh, never a resume);
[124-refused-or-postponed-resume-keeps-asking-session](../124-refused-or-postponed-resume-keeps-asking-session/spec.md)
AC-2 and AC-5 (a postponed run keeps the asking session);
[386-quota-wait-follows-the-book](../386-quota-wait-follows-the-book/spec.md)
AC-2 and AC-3 (the outlook shares the launch step's branch; the mark of a
limit wait).

## 1. Goal

A claim that carries a resume session (an asking session after a maintainer
answer, or a session a limit cut) skips the launch decision, because a
resumed session keeps its model and meets a limit as a 429 (spec 013
section 4). When the session's harness is not the harness of the run the
step would start, the run does not resume it: the adapter gets no `resume`
and the stage runs fresh on the stage's own model (spec 007 AC-14). That run
is no resumed session, but it still skips the launch decision, so it starts
on a model the quota book holds a limit on, with no `quota-wait` and no
`quota-fallback` line.

After this spec a resume session that the step's run would not resume counts
as no session for the launch step: the stage gets the launch decision as any
fresh run does, as a cut session whose model is limited already gets it
(spec 260 AC-6). The session itself stays on the claim, as spec 124 asks, and
the worktree preparation and prompt of the answered step are as before.

**The case on record.** Issue #1385 resumed after a maintainer answer at
2026-12-21T22:19:55Z. Its spec stage runs on `claude-fable-5-2` (harness
`claude`, fallback `openai/gpt-6.1-sol` on `pi`); the asking session was of
the `pi` harness. The service log has `resume-fresh` with reason `harness
changed`, and run `1385-spec-1-20261221T222005` started on `claude-fable-5-2`
at 22:20:05Z while the book held `claude` (weekly) and `claude:fable`
(model), both with stated reset 2026-12-24T10:00Z (spec 386 section 1). No
`quota-fallback` or `quota-wait` line precedes it. The run happened to end
`ok`, which lifted both limits; had the limits been real, it would have been
cut and its wait counted against the chain. With this spec the launch
decision would have found Fable blocked and moved the run to
`openai/gpt-6.1-sol`, fresh, with a `quota-fallback` line.

**Where it lies on `main`** (`tools/scheduler/src/chain/driver.ts`):
`runAgentStageBody` logs `resume-fresh` (`harness changed`) when
`resumeSession.harness` differs from the stage definition's harness and
leaves `state.resumeSession` set. Its launch step calls `planLaunch` for the
stage's request only in the branch `!state.conversation &&
!state.resumeSession`; the branch before it, for a conversation or a resume
session, applies only the reserved-headroom gate and only when a stopper is
ahead. `exec` passes a `resume` to the adapter only when `sameHarness(h)`
(from `launchBasis`), so the run is fresh. `launchOutlook` takes the same
branch for the outlook (spec 386 AC-2, third case).

**Why the session is kept, not dropped.** The cut-session case drops the
session (`state.resumeSession = null`) before the launch step. Doing the same
here would also change what the session governs besides the launch: the
answered step's worktree preparation (`prepareResumedTree` instead of
`syncWorktree`, spec 205), the plan stage's held-work push, and spec 124's
rule that a postponed or host-refused run keeps the asking session, which
`tools/scheduler/test/driver-1.test.ts` pins for this very case ("a run that
is fresh because the harness changed keeps the session when it is postponed
or host-refused (AC-5)"). The launch step is the only place the issue finds
wrong, so only the launch step's choice changes. *(agent's call)*

## 2. Out of scope

- A conversation turn (`state.conversation`), with or without a session of
  another harness: it keeps getting no launch decision (spec 313, spec 386
  AC-2's third case for a conversation turn).
- A resume session the run does resume: it keeps its model, takes no launch
  decision and passes the reserved-headroom gate as today (spec 013
  section 4, spec 370 AC-5).
- An owed fallback (`pending_invocation` of kind `fallback` or
  `rescue-fallback`): its branch comes first and is unchanged.
- Which models a stage may run on, the routing of the launch decision, its
  `until`, the window plan, and the 429 retry inside a run.
- The prompt of the run, the worktree preparation and what the claim keeps
  of the session after the run: as specs 007, 124, 205 and 260 say.
- A new event kind, log kind, parameter or console view.

## 3. Acceptance criteria

A resume session is **resumable** when the run the launch step would start
resumes it: its harness, or the harness of the adapter for it, is the
harness of that run, which is the stage definition's harness, or for a
rescue the harness of the rescue model (the `sameHarness` test of
`launchBasis`, applied to that harness). A resume session that is not
resumable is **unresumable**.

- AC-1. **An unresumable session gets the launch decision.** Given a claim
  that is not a conversation turn, owes no fallback, and carries an
  unresumable resume session, when the launch step of its stage runs, then it
  makes the launch decision for the stage's request exactly as for the same
  claim with no resume session (the stage's model, harness, tier, fallback
  and flags, a rescue's on the rescue model with no fallback):
  - a `wait` logs `quota-wait` (or `quota-defer` for a window-plan wait) with
    `model` the stage's own, and postpones the claim with `quota: true`, so
    that spec 386 AC-3 marks it a limit wait unless the window plan caused
    it; no run starts;
  - a `run` on another model logs `quota-fallback` from the stage's model to
    that model and starts the run there;
  - a `run` on the stage's own model starts it there, with the in-flight
    entry of the decision as for any launch;
  - with a stopper ahead, the decision is made with the priority context, so
    that the reserved-headroom hold of spec 370 is the decision's `hold`, not
    the pinned-run gate of a resumed session;
  - with `fallbackWrongKind`, a decision on another model is the wait for
    the stage's own model (spec 013 section 4, amended for issue #467).

  For example: the book holds `claude` (weekly) and `claude:fable` (model);
  the plan stage (`claude-fable-5-2`, fallback `openai/gpt-6.3-astra`) is
  answered with an asking session of harness `pi`; the step logs
  `resume-fresh` (`harness changed`) and `quota-fallback` from
  `claude-fable-5-2` to `openai/gpt-6.3-astra`, and the only run is
  `plan:openai/gpt-6.3-astra`. Without the stage's fallback, the step logs
  `quota-wait`, starts no run, and leaves the claim `waiting` with
  `limit_wait: true` and the asking session.

- AC-2. **A cut session that is unresumable is no cut session for the
  launch.** Given a claim whose resume session has `cut_run_id`, is
  unresumable and is not a conversation turn, then none of spec 260 AC-6's
  three cases applies: no wait on the session's model, no `resume-fresh`
  line with reason `model limited`, and the stage launches as AC-1 says.
  Given a resumable cut session, then spec 260 AC-6 applies as before.

- AC-3. **No run of the step resumes an unresumable session, and the claim
  keeps it.** Given AC-1 applies, then every run of the step is given no
  `resume`, whatever model and harness the decision chose, also when the
  decision moved it to a model on the session's own harness (spec 007
  AC-14: every quota fallback run of an answered run is fresh). The claim
  keeps the session as before: a postponement by the launch decision, a
  postponed or host-refused run, and every other case spec 124 AC-2 and AC-5
  name leave `resumeSession` on the claim as it was, and the worktree
  preparation and the prompt are as they are for that claim on `main`.

- AC-4. **The `resume-fresh` line names the same test.** Given a claim with
  a resume session, then the step logs `resume-fresh` with reason `harness
  changed` once when, and only when, the session is unresumable. Given a
  resumable session whose recorded harness is the adapter's harness rather
  than the stage definition's (as in the tests' fake adapter), then no such
  line is logged.

- AC-5. **The outlook follows.** Given a limit wait (spec 386) whose resume
  session is unresumable and which is not a conversation turn, then its
  outlook is the launch decision for the stage's request, as in spec 386
  AC-2's fourth case, and a cut one is not judged by AC-2's second case. The
  outlook and the launch step take the resumable test from the same code, as
  they take their branch and request (spec 386 AC-2). For example: a waiting
  plan claim with an asking session of harness `pi`, under a `claude:fable`
  model limit, has the outlook `{ kind: "run" }` while the stage's fallback
  is free, where on `main` it is a wait on `claude:fable`.

- AC-6. **The other claims are as before.** Given a claim with no resume
  session, with a resumable one, or in a conversation turn, then the launch
  step and the outlook decide, log, record and run exactly as on `main`.

## 4. Interfaces and files

The implementation may change only:

- `tools/scheduler/src/chain/driver.ts`: the resumable test, shared by
  `launchBasis` (or a helper beside it), `launchOutlook` and
  `runAgentStageBody`; the launch step's choice of branch (AC-1, AC-6); the
  cut-session check limited to a resumable session in both the launch step
  and the outlook (AC-2, AC-5); the run on the decided model given no
  `resume` for an unresumable session (AC-3); the `resume-fresh` line's
  condition (AC-4).
- `tools/scheduler/test/driver-1.test.ts`: new tests, beside "a run that is
  fresh because the harness changed keeps the session when it is postponed
  or host-refused (AC-5)" and in the `launchOutlook (spec 386 AC-2)` block,
  for AC-1 to AC-5, using the block's `world`, `answeredPlan(claim, "pi")`
  and `withoutPlanFallback`.

The test search covered spec 386 by number with AC-2, spec 260 by number
with AC-6, the literals `resume-fresh`, `harness changed`, `launchOutlook`
and `sameHarness`, and every test that builds a resume session of another
harness (`harness: "pi"` or `"claude"` beside a `session_id`). No existing
assertion becomes false: in tools/scheduler/test/driver-1.test.ts the
harness-changed test runs on an empty book, so the launch decision is a run
on `claude-fable-5-2` and its assertions hold (one fresh run, a
`resume-fresh` line, the session kept); the conversation-turn tests with a
`pi` session are conversation turns (AC-6); the cut sessions of the spec 260
block and the outlook test's `claude` session are resumable through the
fake adapter. In tools/scheduler/test/loop-quota-wake.test.ts the cut
session of harness `claude` is resumable for the `claude` plan stage, so its
judgement still reaches the adapter lookup that the test makes throw. The
chain tests' sessions are state-machine fixtures that no launch step reads.
tools/scheduler/ is a sensitive path; the two files under it are listed
above.

## 5. Verification

- The implement stage runs tools/scheduler/test/driver-1.test.ts while it
  works and `pnpm test:affected` once at the end, and reports in the pull
  request's description that the new AC-1, AC-2 and AC-5 tests fail on
  `main` (the first because the run starts on `claude-fable-5-2` with no
  `quota-fallback` line). This spec PR is documentation only and runs
  `pnpm test:docs`.
- Tests of section 4, which `pnpm test` runs:
  - AC-1: with `claude` and `claude:fable` limits in the book and an asking
    session of harness `pi`, the answered plan step runs only
    `plan:openai/gpt-6.3-astra`, with `resumes` `[undefined]`, and logs
    `quota-fallback`; without the stage's fallback it runs nothing, logs
    `quota-wait`, and leaves the claim `waiting` with `limit_wait: true` and
    the asking session on disk; with a stopper ahead and the headroom
    reserved, it is held with reason `reserved-headroom`.
  - AC-2: an unresumable cut session under a `claude` limit is not waited on
    for the session's model and launches through the decision.
  - AC-3: a launch-decision run on a model of the session's own harness is
    given no `resume`.
  - AC-4: a resumable `fake` session of a `claude` stage logs no
    `resume-fresh` line; a `pi` session logs one.
  - AC-5: the outlook of a waiting claim with a `pi` session under a
    `claude:fable` limit is a run while the fallback is free, and the book,
    events and logs are as before the call.
- The review checks by reading that the launch step and `launchOutlook` take
  the resumable test from the same code, that a resumable session's and a
  conversation turn's branches are unchanged (AC-6), and that the list of
  changed files holds only the paths of section 4.
- After deploy, from the service log: no run of a claim that logged
  `resume-fresh` (`harness changed`) starts on a model the book blocks
  without a `quota-fallback` or `quota-wait` line before it.

## 6. Open decisions

None.
