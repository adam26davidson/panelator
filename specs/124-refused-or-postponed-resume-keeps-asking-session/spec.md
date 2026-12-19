# 124. A resumed run that is refused or postponed keeps the asking session for its retry

Status: written 2026-12-04 from the delivery-system design for issue #269;
specs derived from that design need no maintainer approval (design section 11).
Amends [059-full-disk-postpones-runs](../059-full-disk-postpones-runs/spec.md)
AC-4 and [007-telegram-channel](../007-telegram-channel/spec.md) AC-14 (marked
as section 4 records).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (an answered issue "resumes where it stopped"), section 4 (the
chain's bounds count failures of the work, not of the host), section 8 ("The
reply resumes the agent session that asked, with its context") and section
10 ("Small work skips layers": a bug spec hangs directly off a top design);
[007-telegram-channel](../007-telegram-channel/spec.md) section 1 and AC-12 to
AC-15, the asking session and its resume, whose AC-14 this spec amends;
[059-full-disk-postpones-runs](../059-full-disk-postpones-runs/spec.md)
AC-2 and AC-4, the host-refused run, whose AC-4 this spec amends;
[092-chain-stage-waits-out-network-outage](../092-chain-stage-waits-out-network-outage/spec.md)
AC-1, which already keeps the asking session for a run that could not reach
the API and whose rule this spec applies to the other runs that are no
result of the work;
[013-quota-planning](../013-quota-planning/spec.md) AC-9 and section 4 ("Not
gated"), the rate-limit retry and postponement of a resumed session, which
this spec leaves as they are;
[015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md) AC-1, AC-5
and AC-10 (the undone rebase, the transient path and the kept result), which
this spec uses unchanged; and
[100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-2 (a host that cannot work pauses the scheduler; the claim keeps what the
driver wrote).

## 1. Goal

When the maintainer answers a question, the stage that asked continues in
the session that asked, with its context (design section 8, spec 007
section 1). That stays
true when the first run after the answer is no result of the work: a run the
host refused (spec 059), or a run postponed on a rate limit (spec 013). The
run that retries after the outage or the reset resumes the same asking
session, in the same worktree, prepared the same way, instead of starting a
fresh session that has only the question and the reply.

### What is wrong today (spec agent's reading of the code, 2026-12-04)

In `tools/scheduler/src/chain/driver.ts`, `runAgentStageOnce` runs a stage
through the inner `exec`. `exec` sets `state.resumeSession = null` as soon as
`runStage` returns, whatever the run's outcome, and its `finally` block then
writes the claim. Only after that does the caller decide what the run was:

- `rejectHostRefused` (spec 059 AC-4) throws the `ENOSPC` error. It does not
  put the session back, so the claim on disk has `resumeSession: null`. The
  loop's `#countTransient` reads the claim from disk and keeps that state
  (and when spec 100 pauses the scheduler, nothing more is written at all).
  The retry is a fresh run. It also takes the fresh run's preparation
  (`syncWorktree`, the rebase, the quota book's launch decision), which a
  resumed run skips. Live case: run `39-fix-1-20261101T090136` was a resumed
  fix run that the host refused (spec 059 section 1).
- A resumed run that meets a limit and is postponed (`retryDecision` returns
  `postpone`, or the quota fallback run that followed it is postponed by
  `afterFallback`) returns `stage_failed` with `postpone: true` while the
  state has `resumeSession: null`. The chain waits, and the run after the
  reset is fresh.
- `rejectTransient` (spec 092 AC-1) and the two issue #467 paths (spec 007
  AC-14: the wrong-kind fallback, and the wait in its place) each set
  `state.resumeSession = resumeBefore` by hand. They are right; they show
  the rule the other paths miss.

So the session is dropped at the wrong moment: when a run ends, not when the
run's result is taken as the stage's result.

### The fix

The asking session leaves the claim only when a run is *taken* (section 3,
definitions): its result is recorded for checking, or it is returned as the
stage's failure. Every run that is no result of the work (host-refused,
transient, postponed) and every step that rejects before the run is taken
leaves `resumeSession` on the claim as it was before the run. A quota
fallback run stays a fresh run (spec 007 AC-14) although the claim still
carries the session while it runs.

*(agent's call)* A postponed resume keeps the session too, as the issue asks
to check. Spec 007 AC-14 already does this for the wrong-kind fallback ("the
run after the reset resumes the asking session with the reply"), and spec
092 AC-1 does it for a run that lost the API mid-session; a plain rate limit
is the same case: nothing about the issue failed and the asking session is
still the best place to continue. A session that cannot be resumed after the
wait falls back to a fresh one by spec 007 AC-14, so keeping it costs at
most one resume attempt.

## 2. Out of scope

> Amended by [313-rate-limited-conversation-turn-waits](../313-rate-limited-conversation-turn-waits/spec.md) AC-1: a conversation turn that meets a rate limit is a postponed run, not a failed turn, and keeps the asking session as AC-2 says.

- What a host-refused, transient or postponed run is, how it is recognised,
  logged, counted and retried (specs 059, 092, 100, 013, 015): unchanged.
  Only what happens to `resumeSession` on those paths changes.
- The session of a run that is taken. A failed attempt's retry, a retried
  conversation turn and every later stage run fresh, as today (spec 007
  AC-13 to AC-15).
- A conversation turn that meets a rate limit. The driver judges a turn
  before its rate-limit handling, so such a turn is a failed turn (spec 007
  AC-13); this spec does not change that (recorded as a finding of the spec
  run).
- The held work of a host-refused implement run (spec 059 AC-4: none), the
  worktree preparation of a resumed run whose harness changed, and the
  runner's fresh-session fallback inside one run (spec 007 AC-14, first
  paragraph).
- The paused record, `claim.asking_session`, the reply prompt, the adapters
  and the chain machine: unchanged.
- No new log kind, parameter, stage prompt, stage definition or schema.

## 3. Acceptance criteria

> Amended by [205-resumed-run-sees-moved-main](../205-resumed-run-sees-moved-main/spec.md) AC-1: the resumed preparation also fetches and fast-forwards the chain's branch to `origin/main` when it holds no commits of its own, no PR is bound and the tree is clean.

"Given" states use the fake harness, the mocked GitHub API and the repo-pair
setup of the driver tests, as specs 059 and 092 do. Definitions:

- The *asking session* is `claim.state.resumeSession` when it is not null
  (spec 007 AC-12, AC-13). `S` names its value before the step.
- A *resumed run* is a run the adapter is given `resume` for, with `S`'s
  session id. A *resumed preparation* is the preparation `runAgentStageOnce`
  gives a claim that carries an asking session: no quota-book launch
  decision, no `syncWorktree`, no rebase.
- A run is *taken* when the driver writes `stageRun` for it (spec 015
  AC-10), or returns its `stage_ok` or `stage_failed` event without
  `postpone`.

- AC-1. **A host-refused run keeps the asking session.** Given a claim with
  asking session `S` and a stage run that spawned and whose
  `StageOutcome.hostRefusal` is not `null` (in work mode or as a conversation
  turn, on the stage's model or on a quota fallback), when the step rejects
  as spec 059 AC-4 says, then the claim on disk carries
  `state.resumeSession` equal to `S`, and so does the claim object the step
  was given. Everything else of spec 059 AC-4 is unchanged (the undone
  rebase, `stage-host-refused`, no `stageRun`, no result applied, the error
  with `code: "ENOSPC"`). Given the next step of that claim runs the stage
  (after the outage's `retry_at`, or after the host pause of spec 100 ends),
  then it has the resumed preparation, the run is a resumed run with the
  reply prompt of spec 007 AC-13 and a new run id, its usage record carries
  `resumed_session_id` equal to `S`'s session id, and `state.attempt`,
  `state.rescueRun`, `state.conversation` and the ledger are as before the
  refused run.
- AC-2. **A postponed run keeps the asking session.** Given a claim with
  asking session `S` and a step in which a run spawned and which returns
  `stage_failed` with `postpone: true`, whatever the reason (the resumed run
  met a limit and `retryDecision` postponed it; its quota fallback run met a
  limit and `afterFallback` postponed it; the two issue #467 cases of spec
  007 AC-14, which keep it today), then the chain state after the event is
  `waiting` with `resumeStage` the stage and `resumeSession` equal to `S`,
  and the claim on disk says the same. The `until`, the undone rebase, and
  that no attempt, rescue or history entry is spent are as today (spec 006
  AC-27, spec 013). Given the stage runs again after the wait, then it has
  the resumed preparation and the run is a resumed run with the reply
  prompt, as in AC-1. A postponement decided before any run spawned (the
  quota book's `wait`) never had the session to lose and is unchanged.
- AC-3. **A quota fallback run is fresh, and the session outlives it unless
  it is taken.** Given a claim with asking session `S` whose resumed run met
  a limit and whose `retryDecision` is `fallback`, then the fallback run is
  given no `resume` (spec 007 AC-14: a quota fallback run is a fresh run,
  whatever its harness), and the claim written before that run still carries
  `S`. Given the fallback run is taken (it ends `ok`, or fails for a reason
  that is its own), then the session is cleared as AC-4 says. Given the
  fallback run is host-refused, transient or postponed, then the claim
  carries `S` afterwards (AC-1, spec 092 AC-1, AC-2).
- AC-4. **A taken run ends the asking session, and nothing else does.** Given
  a claim with asking session `S` and a run that ends `ok` with
  `hostRefusal` `null` and is not a transient run, then the claim write that
  records `stageRun` carries `state.resumeSession: null`; a later step that
  finds the kept result (spec 015 AC-10) checks it without a run. Given the
  run is returned as `stage_failed` without `postpone` (a genuine failure of
  a work-mode run; a conversation turn that failed or changed the worktree),
  then the state the chain machine receives has `resumeSession: null`, so
  the retry of the attempt, the retried turn and the rescue are fresh runs
  with the question and the reply in their input, as today (spec 007 AC-13
  to AC-15). Given a conversation turn is returned as `stage_ok`, then the
  state the machine receives has `resumeSession: null`, as today. Given the
  step rejects for any other reason after the run ended and before it is
  taken (an error thrown by the driver's own work between the run and the
  `stageRun` write or the returned event), then the claim on disk carries
  `S`, and the stage's next run is a resumed run. Given a claim with no
  asking session, then no path of this spec changes anything: `resumeSession`
  stays null.
- AC-5. **The runs these rules do not touch.** Given the recorded session's
  harness is not the stage's harness (`resume-fresh`, spec 007 AC-14), then
  the run is fresh as today, and it is judged by AC-1 to AC-4 like any other
  run of a claim with an asking session. Given the resume fails before any
  agent turn and the runner runs one fresh session in its place (spec 007
  AC-14, `<run id>-fresh`), then the two are one run for AC-1 to AC-4: the
  outcome judged is the fresh session's.
- AC-6. **Live cases end to end.** Recorded worlds with Telegram on drive
  and assert:
  - the case of run `39-fix-1-20261101T090136`: a fix stage asks a technical
    question, the maintainer answers it, the resumed fix run has every shell
    command refused (`ENOSPC`), and the host then works again. Asserted:
    `stage-host-refused` is logged once; the claim after the refused run
    carries the asking session; the next fix run is given `resume` with the
    asking session's id and the reply prompt; no `fix attempt <n> failed`
    note and no change to `fixes`, `attempt` or `rescues` comes from the
    refused run; the second run's result is applied and the chain goes on
    as after any fix;
  - a strong-tier stage asks a capability question (so the answer runs the
    asking stage again in work mode, spec 007 AC-13), the maintainer
    answers, and the resumed run meets the session limit, for which there is
    no model-limit fallback (`retryDecision` returns `postpone`): the claim
    waits with the asking session kept, and after the reset the stage's run
    is given `resume` with the asking session's id and the reply prompt, and
    its result is applied as attempt 1's.
  The first case fails on `main` before the change (the second fix run is
  given no `resume`).

## 4. Amendments to earlier specs

Each is marked on the earlier text in this spec's PR (spec 039, ADR 0009);
the earlier text stays as the record.

- [059-full-disk-postpones-runs](../059-full-disk-postpones-runs/spec.md)
  AC-4 lists what a host-refused run leaves untouched (no `stageRun`, no
  result applied, the rebase undone) and does not name the asking session,
  which the code then dropped. AC-1 adds it: the claim carries
  `resumeSession` as it was before the run.
- [007-telegram-channel](../007-telegram-channel/spec.md) AC-14, as amended
  for issue #467, keeps the asking session through a postponement only for
  the wrong-kind fallback and the wait that replaces it. AC-1 to AC-3 make
  it the rule for every run of an answered stage that is not taken: a
  host-refused run, a postponed resume and a postponed quota fallback run
  keep it, and the run after the wait resumes it. That a quota fallback run
  is itself fresh, and that a session which cannot be resumed falls back to
  a fresh one, stay as AC-14 says.

Spec 092 AC-1 ("leaves `resumeSession` on the claim as it was before the
run") and spec 013 section 4 ("Not gated") are unchanged and need no mark.

## 5. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`, `runAgentStageOnce`: `exec` no
  longer clears `state.resumeSession`; whether a run is given `resume` is
  decided per call (the first run of a claim with an asking session whose
  harness matches is resumed; a quota fallback run is not), not by the state
  having been cleared. The session is cleared where a run is taken: in the
  claim write that records `stageRun`, and on the returns of `stage_ok` and
  of `stage_failed` without `postpone` (the conversation branch's three
  returns and the genuine-failure return). `rejectHostRefused`, `postponed`
  and every other exit leave it. The hand-written `state.resumeSession =
  resumeBefore` restores in `rejectTransient` and the issue #467 branches
  become unnecessary and may go; their behaviour (spec 092 AC-1, spec 007
  AC-14) must hold either way. *(agent's call)* The plan may keep `exec`'s
  clear and restore on each path instead, as long as AC-1 to AC-5 hold,
  including AC-4's "any other reason" case; clearing at the take points is
  the smaller invariant.
- `tools/scheduler/src/chain/machine.ts`, `tools/scheduler/src/service/loop.ts`,
  `tools/scheduler/src/runner/run.ts`, the adapters: no change.
  `transition` already carries `resumeSession` through a postponement into
  `waiting` and back (the issue #467 tests rely on it).
- Tests (the files are the split driver and end-to-end suites):
  - `tools/scheduler/test/driver-2.test.ts`, beside the spec 059 AC-4 tests:
    AC-1 (the claim on disk and in memory after a host-refused resumed run,
    for a work-mode run and a conversation turn; the next step's resumed
    preparation and `resume`), AC-3 (a host-refused quota fallback run of a
    resumed stage keeps the session; the fallback run itself got no
    `resume`), AC-4's rejection case (a `deps.log` that throws on the
    `stage` record after the run: the claim on disk carries `S`) and its
    taken cases (`stageRun` written with `resumeSession: null`; a genuine
    failure's retry is fresh).
  - `tools/scheduler/test/driver-1.test.ts`, in "an answered resume that
    meets a limit": AC-2 (a strong-tier resume that `retryDecision`
    postpones, and a quota fallback run that `afterFallback` postpones, each
    wait with the session and resume it after the reset) and AC-5's harness-changed case. The existing issue
    #467 tests pass unchanged.
  - `tools/scheduler/test/e2e-3.test.ts` (or the end-to-end file that holds
    the spec 059 cases when the plan is made): AC-6.
  A test that today asserts a lost session after a refused or postponed
  resumed run, if the plan finds one, is changed with a comment naming this
  spec.
- `specs/059-full-disk-postpones-runs/spec.md` AC-4 and
  `specs/007-telegram-channel/spec.md` AC-14: the marks of section 4.
- `docs/delivery-system-design.md`: this spec under `## Children`.

`tools/scheduler/` is a sensitive path; the security review applies to the
implementation PR (spec 006 AC-9). Nothing here changes the sensitive-path
list, the security criteria, or what routes a sensitive diff to the security
review.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass, and `pnpm -F @panelator/scheduler typecheck` is clean, with the
  tests of section 5 added.
- The first AC-6 test and the AC-1 driver test fail on `main` before the
  change and pass after it.
- A grep of `tools/scheduler/src/chain/driver.ts` for `resumeSession` shows
  no assignment of `null` inside `exec`, and each assignment of `null`
  sitting at a point where the run is taken (AC-4).
- Live check after deploy: in `log/service.jsonl`, the next
  `stage-host-refused` or postponement of a run whose usage record has
  `resumed_session_id` is followed, after the wait, by a run of the same
  stage and attempt whose usage record has the same `resumed_session_id`.

## 7. Open decisions

None.
