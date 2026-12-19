# 313. A conversation turn that meets a rate limit waits for the reset and keeps its retry

Status: written 2026-12-19 from the delivery-system design for issue #661;
specs derived from that design need no maintainer approval (design section 11).
Amends [007-telegram-channel](../007-telegram-channel/spec.md) AC-13 and
[124-refused-or-postponed-resume-keeps-asking-session](../124-refused-or-postponed-resume-keeps-asking-session/spec.md)
section 2 (marked as section 4 records).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (an answered issue "resumes where it stopped"), section 8 ("The
reply resumes the agent session that asked, with its context") and section 10
("Small work skips layers": a bug spec hangs directly off a top design);
[007-telegram-channel](../007-telegram-channel/spec.md) AC-10 and AC-13, the
conversation turn, its one retry and the thread's replies;
[013-quota-planning](../013-quota-planning/spec.md) AC-4, AC-5 and section 4
("Not gated"), the limit a 429 records, the wait for its reset, and that a
turn meets a limit as a 429;
[006-no-human-stops](../006-no-human-stops/spec.md) AC-27, a postponed failure
is handled before every other failure rule;
[092-chain-stage-waits-out-network-outage](../092-chain-stage-waits-out-network-outage/spec.md)
AC-2, the order of the checks on a turn, and that a turn that lost the API
does not spend the conversation's retry;
[124-refused-or-postponed-resume-keeps-asking-session](../124-refused-or-postponed-resume-keeps-asking-session/spec.md)
AC-2, a postponed run keeps the asking session; and
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-5 and AC-10, the kept cut session (not for a turn) and the `quota` mark on
the transition.

## 1. Goal

A conversation turn (spec 007 AC-13) that ends on a 429 is no failure of the
conversation: the model was not available. The chain waits for the reset, as it
does for a run in work mode that a limit postpones, and then runs the same turn
again, in the asking session when the claim still has one. The wait spends
neither the turn's one retry nor anything else, sends nothing to the thread,
and never settles the conversation, so the decision the maintainer and the
agent reach is not recorded as "no decision" because of a limit.

### What is wrong today (spec agent's reading of the code, 2026-12-19)

- In `tools/scheduler/src/chain/driver.ts`, `runAgentStageBody` returns from
  its `if(state.conversation)` branch before the rate-limit handling
  (`retryDecision`, `afterFallback`, `postponed`). A turn that ended on a 429
  returns `stage_failed` without `postpone`, and its asking session is cleared.
- In `tools/scheduler/src/chain/machine.ts`, `transition` takes every
  `stage_failed` of a state with a `conversation` as a failed turn. The first
  sends "The <stage> run failed; the chain retries" and runs the turn again at
  once, inside the same limit and as a fresh session; the second settles with
  `decision: null` and "Settled: continuing with your answer".
- The machine's rule does not look at `postpone` at all. So the one
  postponement the driver already returns for a turn (a review's pull request
  description could not be read, spec 080) is also counted as a failed turn.

### The fix

The driver returns a postponement for a rate-limited turn, and the machine's
conversation rule leaves every postponed event to the ordinary rule, which
moves the chain to `waiting`. The state keeps `conversation` through `waiting`
and back: nothing new is stored. *(agent's call)* A separate waiting state
inside `conversation`, or a count of postponed turns, would add state that
`waiting`, `resumeStage` and `postponedUntil` already hold.

## 2. Out of scope

- Moving a turn to another model. A turn keeps its session's model and is not
  gated by the quota book (spec 013 section 4), so it takes no quota fallback,
  whatever the stage's tier and `fallback`; the retry rules of specs 013, 190
  and 260 do not judge it. *(agent's call)* The cost: a turn that meets a
  weekly limit waits until that limit resets, where today the chain went on
  without the decision. The wait keeps the conversation's context and its
  decision, which is what the issue asks for; a run in work mode with no
  fallback free waits the same way.
- A gate before a turn starts. A turn launched while the book holds a limit
  still meets it as a 429; it then waits.
- What a failed turn is in every other case (an invalid result, a changed
  worktree, a timeout, a bound, a crash), its one retry, and the settlement
  after the second: spec 007 AC-13, unchanged.
- Host-refused, transient and unauthenticated turns (specs 059, 092, 118): they
  reject the step and spend no retry already.
- Runs in work mode, the quota book, what a 429 records in it, and how long a
  limit with no stated reset holds.
- No new log kind, event, parameter, stage prompt, schema or state field, and
  no message to the thread about the wait (as for every postponed run of an
  answered stage, issue #663).

## 3. Acceptance criteria

Definitions:

- A *turn* is a run of the asking stage while `state.conversation` is set.
- A *rate-limited turn* is a turn whose judgement `rateLimited`
  (`tools/scheduler/src/runner/retry.ts`) accepts: outcome `failed` with
  `apiErrorStatus` 429.
- `S` is the asking session on the claim (`state.resumeSession`) before the
  step; it is `null` for a turn that already runs fresh.

- AC-1. **The driver postpones a rate-limited turn.** Given a turn that is not
  host-refused, left the worktree, the tree and the index as they were, and is
  rate-limited, when the driver judges it, then:
  - the step runs no second run, whatever the stage's `tier`, `fallback` and
    `independent`;
  - the event is `stage_failed` with the stage, the run's reason,
    `postpone: true`, `quota: true`, and `until` the time `waitAfterLimit`
    gives for the harness and model the turn ran on (the blocking limit's
    reset, else the book's short backoff), as for a postponed work-mode run;
  - `state.resumeSession` equals `S`, in the state the machine receives and in
    the claim on disk after the step, with no `cut_run_id` added (spec 260
    AC-5 does not cover a turn), so that the next turn gets the reply prompt
    and not the cut-resume prompt.

  The checks keep their order (spec 092 AC-2): host refusal, changed worktree,
  transient run, then this one. So a rate-limited turn that changed the
  worktree is restored and fails with `conversation: worktree changed`, as
  today.
- AC-2. **A postponed turn waits and spends nothing.** Given a state with
  `conversation` set and a `stage_failed` of its stage with `postpone: true`,
  whatever its reason, when the machine takes the event, then the state is
  `waiting` with `resumeStage` the asking stage (and `postponedUntil` set by the
  `wait` action, as for any wait) and is otherwise the state before the event:
  `conversation` with its `asking`, `retried`, `next` and
  `actions`, `resumeSession`, `answer`, `attempt`, `rescueRun`, every counter
  and `history`. The only action is the `wait` with the event's `until` (or the
  default wait when it has none): no `thread_reply`, no `run_stage`, and none
  of the conversation's stored `actions`. This holds for `retried` false and
  true alike, and for any number of postponements in a row.
- AC-3. **The same turn runs after the wait.** Given the `waiting` state of
  AC-2, when `start` arrives, then the stage is `resumeStage`, and
  `conversation`, `resumeSession`, `attempt`, `track` and `pr` are as before
  the postponed turn. No run starts before `postponedUntil`. The run that then
  starts is a turn (`conversation: true`, read-only): with `S` not null it
  resumes `S` with the reply prompt of spec 007 AC-13; with `S` null, or of
  another harness than the stage's (spec 124 AC-5), it is a fresh turn whose prompt carries the question and the reply. What it returns
  is taken by the rules of spec 007 AC-13 as if it had been the first try:
  - `settled` applies the stored `next` with the returned decision and the
    stored `actions`, and the thread gets the "Settled: ..." line;
  - a follow-up pauses the issue;
  - a failed turn with `retried` false sets `retried` and runs the turn once
    more; with `retried` true it settles with no decision text.
- AC-4. **End to end.** A recorded world with Telegram on, in which a review
  asks a technical question, the maintainer answers, the first turn is
  `RATE_LIMITED` and the second settles with a decision, shows:
  - after the tick of the answer: exactly one turn has run; the claim is
    `waiting` with `resumeStage: "review"`, `conversation.retried` false and
    the asking session kept; the thread got neither "The review run failed;
    the chain retries" nor a "Settled: ..." line;
  - a tick before the wait ends starts no run;
  - after the wait: the second turn is given `resume` with the asking
    session's id, the fix run's input carries the decision, and the chain goes
    on to its merge.

  On `main` before the change this test fails, since the second turn runs in
  the same tick as the first.

## 4. Amendments to earlier specs

Each is marked on the earlier text in this spec's PR (spec 039, ADR 0009); the
earlier text stays as the record.

- [007-telegram-channel](../007-telegram-channel/spec.md) AC-13: "a turn that
  returns anything else [...] is a failed run" no longer covers a turn that was
  postponed. AC-1 to AC-3 say what happens to it.
- [124-refused-or-postponed-resume-keeps-asking-session](../124-refused-or-postponed-resume-keeps-asking-session/spec.md)
  section 2 put a rate-limited turn out of that spec's scope as a failed turn.
  It is now a postponed run, so that spec's AC-2 covers it too.

Spec 013 section 4 ("a Telegram conversation turn keeps its session's model and
meets a limit as a 429") and spec 092 AC-2 ("a run with `apiErrorStatus` 429
takes the rate-limit rules") stay true as written and get no mark.

## 5. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`, the conversation branch of
  `runAgentStageBody`: after `rejectTransient` and before the asking session is
  cleared, a turn that `rateLimited` accepts returns
  `postponed(out.reason ?? out.outcome)` (AC-1). `postponed` already computes
  `until` from the model the run used and does not touch `resumeSession`.
- `tools/scheduler/src/chain/machine.ts`, `transition`: the conversation rule
  does not take a `stage_failed` with `postpone` (AC-2); `baseTransition`
  handles it and the `start` after it (AC-2, AC-3). No type changes.
- `tools/scheduler/test/chain.test.ts`, in "asking session conversation": AC-2
  and AC-3 for `retried` false and true, two postponements in a row, the
  return on `start`, and each of the three outcomes after the wait.
- `tools/scheduler/test/driver-1.test.ts`, in "driver: quota (spec 013)": AC-1
  and AC-3 for a strong-tier asking stage (plan) and a standard-tier one with a
  `fallback` (implement), each with one run in the step, the `until` of the
  stated reset, `S` kept without `cut_run_id` and resumed after the reset with
  the reply prompt; and a fresh turn (`S` null, `retried` true) that is
  postponed instead of settled.
- `tools/scheduler/test/driver-2.test.ts`, in "a conversation turn (AC-2)":
  AC-1's order, a rate-limited turn that changed the worktree.
- `tools/scheduler/test/e2e-3.test.ts`, beside the spec 124 AC-6 worlds: AC-4.

The searches for the tests of spec 007 AC-13 and of the two source files found
no assertion that the change makes false: the tests of a failed turn fail it
with an invalid result, a crash or a changed worktree, and none runs a turn
into a 429. The four files above only gain tests.

The scheduler's directory is a sensitive path, so the implementation PR gets
the security review (spec 006 AC-9). Nothing here changes the sensitive-path
list, the security criteria, or what routes a sensitive diff to that review.

## 6. Verification

- The tests of section 5 run in CI's required `test` check.
- For the implement stage, once, before the source change: the AC-4 test fails
  on `main`'s code. Its output goes in the pull request's description; the
  criterion itself is held by the test.
- By reading, in the review: in the driver's conversation branch the
  rate-limit return comes after `rejectTransient` and before
  `state.resumeSession=null`, and the machine's conversation rule excludes
  every event with `postpone`, not only those with `quota`.

## 7. Open decisions

None.
