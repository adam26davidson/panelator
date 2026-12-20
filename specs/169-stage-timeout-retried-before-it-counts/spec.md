# 169. A stage timeout runs the stage once more before it counts

Status: written 2026-12-07 from the delivery-system design for issue #369;
specs derived from that design need no maintainer approval (design section 11).
Amends [006-no-human-stops](../006-no-human-stops/spec.md) AC-1 and AC-6,
each marked in this spec's PR as section 4 records (spec 039). Spec 006 is
built, so the marks are plain and this spec's build carries out the amended
behaviour.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the bounds count per issue and are fixed in code) and section 10
("Small work skips layers": a bug spec hangs directly off a top design);
[ADR 0015](../../docs/decisions/0015-host-outage-pauses-scheduler.md) (the
maintainer's two kinds of failure, issue #251: a failure of the host spends no
bound, only a failure of one issue's work goes down the escalation path);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-1, AC-5 and AC-6 (the
bounds and the spec track's rescues);
[024-rebase-respects-merged-main](../024-rebase-respects-merged-main/spec.md)
AC-3 and AC-4 as amended 2026-11-22 (conflict rounds have their own budget);
[001-scheduler-core](../001-scheduler-core/spec.md) AC-23 and section 7 (a run
that passes its `timeout_min` is killed and its outcome is `timeout`).

## 1. Goal

A stage run that hits its wall-clock budget (`timeout_min`) is run again once
without spending anything. Only a second timeout in a row counts, as that
attempt's failure, the way every failure counts today. Two stage timeouts can
then no longer spend a rescue on their own: a stage needs four timeouts in a row
(two per attempt) before the escalation path starts.

### What is wrong today

Issue #369 names two things that spend the escalation bounds without saying
anything about whether the work is good.

1. **A stage timeout counts like any other failure.** The adapters report a run
   killed at `timeout_min` as outcome `timeout`, reason `stage timeout`
   (`tools/scheduler/src/adapters/claude.ts`, `pi.ts`). The driver turns it into
   a plain `stage_failed` (`tools/scheduler/src/chain/driver.ts`), and the
   machine's `stage_failed` rule counts it like every other failure: plan,
   implement, review, spec, design and the question check get one more attempt,
   then escalate with `failed twice`, and a fix escalates at once. Issue #199
   (spec 095, a spec-only change) lost both spec attempts to `stage timeout` and
   spent its spec-track rescue on them. Issue #360 gives the cause: the full
   `pnpm test` runs past the spec stage's budget when two worktrees run it at
   the same time. That is load on the host, not anything wrong with the issue.
   Issue #190 lost two spec attempts the same way.
2. **A conflict round spent a fix.** This is already fixed on `main`. Since the
   maintainer's direction of 2026-11-22 (PR #485), every conflict round counts
   in `conflictRounds` against `MAX_CONFLICT_ROUNDS` (20) per PR, and never in
   `fixes`. That covers a conflict fix that returns a new head, one that returns
   its starting head unchanged, one that fails, `conflict_gone`, the owed work
   that runs after it, and a PR reported not mergeable. Spec 024 AC-3 and AC-4
   and spec 006 AC-6 record it ("Conflict fixes are bounded apart, by
   `MAX_CONFLICT_ROUNDS` (20) per PR"), and the tests in
   `tools/scheduler/test/chain.test.ts` pin it. Both of the fix loop's rounds
   are already left for review findings and check failures. AC-6 restates this
   so that the issue's second half has a criterion. It adds no code.

### The fix

The `stage_failed` event carries `timeout: true` when the run that ended the
step was killed at its wall-clock budget. When the machine gets such an event
for a run that has not yet been retried for a timeout, it starts the same stage
again: the same attempt number, the same input, the same rescue flags. It
counts nothing (no attempt, no failure counter, no fix, no conflict round, no
rescue). The rerun is marked with `timeoutRetries: 1`. If the rerun also times
out, the failure counts exactly as it does today. Every other start of a stage
run sets `timeoutRetries` back to 0. Each attempt therefore gets one uncounted
rerun after a timeout.

*(agent's call)* The issue asked the spec stage to choose between this, a
separate bound for timeouts, and excusing a timeout only where there is evidence
the host caused it. One rerun per run is chosen for these reasons:

- **Excusing a timeout on evidence is rejected.** It would mean reading one
  run's event stream to decide that the host was loaded, for example "the last
  command was a test still making progress". ADR 0015's Context names exactly
  this as the pattern that went wrong: inferring a host-level condition from
  one issue's record. It would also need a parser per harness, and an agent
  that wanders by running the suite again and again looks the same as a loaded
  host.
- **Never counting timeouts is rejected.** A spec too large for its budget, or
  an agent that wanders (issue #106), would then time out forever. That is
  failing work, and it has to reach the escalation path.
- **One uncounted rerun, then the ordinary count, needs no new terminal path.**
  It uses no extra ledger counter and gives no host-versus-work verdict. A
  timeout caused by a moment of load (another worktree's test run) usually
  clears on the rerun, so the stage goes on with nothing spent. A run that
  times out because of its work times out again, and that counts. The cost is
  at most one extra run per attempt, each within the stage's own `timeout_min`,
  `max_turns` and `max_cost_usd`.

Only a wall-clock timeout gets the rerun. Outcome `bounds` (the run's own turns
or cost) measures the agent's work, not the host, and counts as today. So do
`failed` and an invalid result.

The change is one more rule in one transition, plus a flag on one event. It is
easy to reverse, so it does not need an ADR (design section 3, item 2). It is
recorded in the design through this spec's `## Children` entry, which names
ADR 0015's model. The delivery design's own text is not edited, because a spec
PR may edit it only while recording a maintainer answer (spec 006 AC-21).

## 2. Out of scope

- The cause of the spec stage's timeouts (issue #360): the stage budgets, how
  much of `pnpm test` a spec run runs, and running suites concurrently.
- Preventing conflicts with `main`, and anything about conflict rounds beyond
  restating spec 024 (AC-6).
- Outcomes other than `timeout`: `bounds`, `failed`, an invalid result, a host
  refusal (spec 059), a transient or harness-auth failure (specs 092, 118), a
  quota postponement (spec 013), and the host probe's pause (spec 100). Each is
  handled as it is today.
- Conversation turns (spec 124): their `stage_failed` goes through the
  conversation rule before the stage rules, and that rule does not change.
- The escalation ladder itself: rescues, re-plan, spec revision, abandonment,
  `MAX_SPEC_RESCUES`, the fix bounds and `MAX_CONFLICT_ROUNDS` do not change,
  and neither does the abandonment comment's list of bounds.
- The stage definitions, prompts and bounds under `agents/`, and the schemas
  under `schemas/`.

## 3. Acceptance criteria

"Given" states use the fake harness and a mocked GitHub API, as in spec 001.
A *timeout* is a `stage_failed` event with `timeout: true` (AC-5). *The stage
rules* are the machine's `stage_failed` rules after the postponement rule (spec
013) and the conversation rule (spec 124): the held-work updates of specs 011
and 053, the conflict-fix rule of spec 024 AC-3, the rescue-run rule of spec 006
AC-1, and the per-stage attempt rules. *Counts as today* means those rules apply
unchanged to the event.

- AC-1. **A first timeout runs the stage again and spends nothing.** Given a
  chain in stage `plan`, `implement`, `review`, `fix`, `spec`, `design` or
  `question-check`, with `timeoutRetries` 0, when a timeout of that stage
  arrives, then:
  - the history gets the failure entry it gets today
    (`<stage> attempt <n> failed: stage timeout`), followed by
    `<stage> attempt <n>: stage timeout, run again without counting it`;
  - the held work is what the stage rules would leave for this failure (spec
    053's carried entry for a stopped implement run included);
  - the same stage runs again with the same attempt number and the input it
    would get after a counted failure of this attempt: the review profile for
    a review, `pendingFixInput` for a fix, the spec mode for a spec run, and the
    rescue model while `rescueRun` is set;
  - the new state has `timeoutRetries` 1. `attempt`, `planFailures`,
    `implementFailures`, `fixes`, `conflictRounds`, `rescues`, `specRescues`,
    `replans`, `specRevisions`, `rescueRun`, `rescueFirstRun`, `rescueOn`,
    `conflictPending` and `conflictRound` are what they were before the event;
  - no `escalate` runs and no PR action is taken.

  This also holds for a rescue run, and for a conflict fix (`conflictPending`
  or `conflictRound` set).
- AC-2. **A second timeout in a row counts as today.** Given a chain whose
  current run is a timeout rerun (`timeoutRetries` 1), when a timeout of that
  stage arrives, then the event counts as today. Plan, implement, review,
  spec, design and the question check run their next attempt or escalate with
  `failed twice: stage timeout`. A fix escalates. A conflict fix spends a
  conflict round. A rescue run escalates with `rescue run failed`. A
  `stage_failed` without `timeout`, arriving in any state, counts as today
  whatever `timeoutRetries` is.
- AC-3. **Every other start of a run resets the retry.** Given any state, when
  a transition starts a stage run (a `run_stage` action) other than the rerun
  of AC-1, then the new state has `timeoutRetries` 0. In particular, the next
  attempt after a counted failure, the run after a `stage_ok`, a rescue, a
  re-plan, a spec revision, a fix round and a conflict fix all start with
  `timeoutRetries` 0. A stage that times out on every run therefore escalates
  after four timeouts where today it takes two (attempt 1 twice, attempt 2
  twice). A fix, which has one attempt, escalates after two timeouts where
  today it takes one.
- AC-4. **The retry bound is fixed in code.** The chain module exports
  `MAX_TIMEOUT_RETRIES = 1`, the uncounted reruns per stage run, and AC-1's
  rule compares `timeoutRetries` with it. `ChainState` gains
  `timeoutRetries: number`, 0 in `initialChainState`, so a claim written
  before this change reads as 0 through `normalizeChainState`. It is chain
  state, not escalation ledger: `ledgerOf` does not carry it, and a release
  and re-claim starts from 0. The bound-values test of spec 006 AC-6 also
  asserts `MAX_TIMEOUT_RETRIES` is 1. No stage definition, prompt or
  configuration changes it.
- AC-5. **The driver marks a wall-clock timeout.** Given a stage run (not a
  conversation turn) whose final outcome, after any quota fallback run, is
  `timeout`, when the driver returns the failure, then the event is
  `{ type: "stage_failed", stage, reason, timeout: true }`, with `head` as
  well when spec 053 AC-1 holds the stopped implement run's commits. Given a
  final outcome of `failed` or `bounds`, or a result that does not validate,
  then the event carries no `timeout` key. The postponed, transient,
  host-refused and harness-auth paths are unchanged and carry no `timeout`.
  The event type in `chain/types.ts` gains `timeout?: true`.
- AC-6. Amended by [352-unchanged-head-merge-refusals](../352-unchanged-head-merge-refusals/spec.md) AC-2 to AC-4: only the refused-merge path with a clean unmoved rebase leaves the conflict budget for a separate bounded wait, and its route and termination tests change accordingly. **Conflict rounds stay off the fix bound.** No change is made, and
  the existing tests still pass. Given a rebase conflict on a PR, the fix that
  resolves it, an unchanged-head or failed conflict fix, `conflict_gone`, the
  owed-work run after it and a PR reported not mergeable each spend a conflict
  round (`conflictRounds`, bound `MAX_CONFLICT_ROUNDS` = 20 per PR), and
  `fixes` is unchanged by all of them (spec 024 AC-3 and AC-4 as amended
  2026-11-22, spec 006 AC-6). In `chain.test.ts` the tests "a rebase conflict
  marks the fix as conflict-pending, and a successful fix clears it (C1)",
  "conflict_gone ends the conflict with no agent run: a conflict round, not a
  fix, is spent and verify runs (AC-4)" and "not mergeable is rebased, pushed
  and verified again, spending a conflict round and no fix (2026-11-22)" pass
  unchanged.
- AC-7. **Issue #199's history no longer spends the rescue.** These machine
  cases are in `chain.test.ts`. Each starts from a chain in `spec` (write
  mode, attempt 1, `specRescues` 0):
  1. a timeout, then `stage_ok` with a valid `revised` result: the spec PR is
     bound with `fixes` 0, `specRescues` stays 0, and the history shows the
     uncounted rerun;
  2. four timeouts in a row: after the first and the third, the spec stage
     runs again with `specRescues` 0 and the same attempt (1, then 2); after
     the second, it runs at attempt 2; after the fourth, the spec-track rescue
     runs (`specRescues` 1, `rescueRun` true) with
     `spec: failed twice: stage timeout` in the history;
  3. a timeout, then a `stage_failed` without `timeout`, then a timeout: the
     second event counts (attempt 2, `timeoutRetries` 0), and the third is
     rerun without counting.

  A case for a fix: one timeout reruns the fix with `fixes` and
  `pendingFixInput` unchanged; a second escalates (on the issue track, a
  rescue). A case for a conflict fix: one timeout leaves `conflictRounds`
  unchanged and reruns the conflict fix; a second spends a conflict round
  (AC-2). A case for a rescue run: one timeout reruns it on the rescue model
  with `rescueRun` and `rescueFirstRun` kept; a second escalates. A case for a
  `bounds` outcome: no rerun, counted as today. The table-driven tests of spec
  006 AC-27 and spec 040 AC-4 pass with `timeoutRetries` in the state. A
  `stage_failed` pair with `timeout: true` is a valid pair in every stage
  where `stage_failed` is.
- AC-8. **The driver test.** The driver test in `driver-2.test.ts` that kills
  a plan run at its timeout ("persists the real run id and stops the stage
  scope after a timeout (I2, AC-23)", with `timeout_min: 1 / 60`) also asserts that the step's event has
  `timeout: true`, and that the claim's next state is in `plan` at attempt 1
  with `timeoutRetries` 1 and `planFailures` 0. A driver case with the fake
  adapter exiting non-zero asserts that the event has no `timeout` key.

## 4. Amendments to earlier specs

Each is marked in its `spec.md` in this spec's PR (spec 039, ADR 0009), and
the marks point here. Spec 006 is built, so its marks are plain, and this
spec's build carries out the amended behaviour.

- **Spec 006 AC-1.** "plan has failed twice", "a fix run has failed" and the
  other failure bullets count a stage timeout only once it has been run again
  once without counting and timed out again (AC-1 to AC-3).
- **Spec 006 AC-6.** `MAX_TIMEOUT_RETRIES` (1) is a bound fixed in code like
  the others, but it is counted per stage run, not per issue (AC-4).

Spec 024 needs no mark: its AC-3 and AC-4 as amended on 2026-11-22 already say
what issue #369's second half asks for (AC-6).

## 5. Interfaces and files

- `tools/scheduler/src/chain/types.ts`: `ChainState` gains
  `timeoutRetries: number`, and the `stage_failed` event gains
  `timeout?: true`.
- `tools/scheduler/src/chain/machine.ts`:
  - `MAX_TIMEOUT_RETRIES = 1`, exported;
  - `timeoutRetries: 0` in `initialChainState`;
  - `run` sets `timeoutRetries` to `patch.timeoutRetries ?? 0`, so only the
    rerun sets it (AC-3);
  - in the `stage_failed` rule, after the history note and before the
    conflict-fix rule, a timeout with `timeoutRetries < MAX_TIMEOUT_RETRIES`
    notes the rerun and reruns the stage through the existing `rerun` helper.
    The helper is passed the failed stage, `pendingFixInput` (or the reason),
    and the patch `{ attempt: s.attempt, timeoutRetries: s.timeoutRetries + 1 }`.
    The helper already routes spec through `toSpec` with its mode, design
    through `toDesign`, review with its profile, and the question check and
    the other stages through `run`.

  Comments on these lines name this spec.
- `tools/scheduler/src/chain/driver.ts`: the final failure return (both the
  plain one and the spec 053 one with `head`) adds `timeout: true` when
  `out.outcome === "timeout"`. The conversation return does not change.
- `tools/scheduler/test/chain.test.ts`: the cases of AC-7, and
  `MAX_TIMEOUT_RETRIES` in the bound-values test (AC-4).
- `tools/scheduler/test/driver-2.test.ts`: the assertions of AC-8.

`tools/scheduler/` is a sensitive path, so the security review applies (spec
006 AC-9). The implementation creates and modifies no file under `agents/`,
`docs/` or `schemas/`. The spec PR itself adds this file, marks spec 006 AC-1
and AC-6 as section 4 says, and lists this spec under `## Children` in
`docs/delivery-system-design.md`. `specs/006-no-human-stops/spec.md` is itself
a sensitive path, so the spec PR also gets the security review.

## 6. Verification

- Run `pnpm install --frozen-lockfile`, then `pnpm test` from the repository
  root: it passes in the worktree, and
  `pnpm -F @panelator/scheduler typecheck` is clean.
- AC-7's second case fails on `main` before the machine change (the second
  timeout escalates to the spec-track rescue) and passes after it. AC-8's
  `timeout: true` assertion fails on `main` before the driver change.
- Live check after deploy, recorded in the PR: the next live `stage timeout`
  in the service log is followed by a run of the same stage at the same
  attempt, and the claim's history shows
  `<stage> attempt <n>: stage timeout, run again without counting it`. The
  claim's ledger is unchanged by it. If no timeout happens before the PR is
  reviewed, the machine cases of AC-7 stand in for this check, and the PR says
  so.

## 7. Open decisions

None.
