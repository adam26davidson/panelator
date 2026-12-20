# 139. The question check hands the asking stage back its own attempt

Status: written 2026-12-06 from the delivery-system design for issue #290;
specs derived from that design need no maintainer approval (design section 11).
Marks no earlier spec: the machine is brought in line with
[067-incomplete-request-is-sent-back-for-completion](../067-incomplete-request-is-sent-back-for-completion/spec.md)
AC-2 and AC-3 as written.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (a failed run is retried and bounded by the chain's own counts)
and section 10 ("Small work skips layers": a bug spec hangs directly off a
top design);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-12 (the question
check, run as a stage of its own, retried once and then a bound hit for the
stage that asked) and AC-14 (`decide_yourself` and its bound);
[067-incomplete-request-is-sent-back-for-completion](../067-incomplete-request-is-sent-back-for-completion/spec.md)
AC-2 (an incomplete request writes `<stage> attempt <n>: incomplete
request: <reason>` the first time and is a failed run of the asking stage
under that stage's own rule the second time) and AC-3 (the check's
`incomplete` verdict takes AC-2's path "for the asking stage");
[137-spec-067-matches-its-machine](../137-spec-067-matches-its-machine/spec.md)
AC-1 and AC-4 (the rerun after a first incomplete request starts at attempt
1, so a second incomplete request on a spec question keeps spec's one retry);
[ADR 0012](../../docs/decisions/0012-incomplete-request-is-an-invalid-result.md)
(an incomplete request is an invalid result of the asking stage).

## 1. Goal

When a stage asks a question and the question check returns `incomplete`
or `decide_yourself`, or fails twice, the machine applies the asking
stage's rule with the asking stage's own attempt, not the check's. A
check run that failed once and was retried no longer makes review, spec or
design escalate on a second incomplete request: the asking stage keeps the
one retry spec 006 gives it, as spec 067 AC-2 and spec 137 AC-4 say.

### What is wrong today

Checked on `main` at 2dc7c09 (the issue cites fa92919, where the line
numbers were lower), in `tools/scheduler/src/chain/machine.ts`:

1. `ask()` (line 488) sends a question to the check with `run(...,
   "question-check", {}, { question, askingStage: stage, ... })` (lines 494
   and 499). `run` sets `attempt = patch.attempt ?? 1` (line 187), so the
   state's `attempt` becomes the check's, and the asking stage's attempt is
   kept nowhere.
2. A failed check runs again with `{ attempt: 2 }` (line 1155).
3. On the check's `incomplete` verdict the machine calls
   `incompleteRequest(state, askingStage, reasoning)` (line 725), which
   reads `state.attempt`, the check's:
   - the first incomplete request writes `<stage> attempt <check's
     attempt>: incomplete request: <reason>` (line 444);
   - the second builds `failing` with that attempt (line 447) and hands
     `baseTransition` a `stage_failed` of the asking stage (line 448).
     Review, spec and design retry only when `s.attempt === 1` (lines 1143,
     1148, 1151). After a check that failed once, `s.attempt` is 2, so the
     asking stage escalates (a rescue, or abandonment once rescues are
     spent) instead of getting its one retry.
4. On `decide_yourself` (line 733) and on the check's second failure (line
   1157) the state handed to `decideYourself` and `escalateAsker` carries
   the check's attempt too. Nothing on those paths reads the attempt today:
   `escalate` writes `<stage>: <reason>` (line 269) and its rescue run, like
   `resume`, starts the stage through `run` with no `attempt` in the patch,
   so at attempt 1. The loss has no effect there yet; it is fixed with the
   rest so that any later reader of `attempt` on those paths sees the
   asking stage's.

The review stage of issue #129 noticed this (run
`129-review-1-20261115T081745`); the filer confirmed it from the code.

### The fix

*(agent's call)* `ChainState` gains `askingAttempt: number | null`, the
attempt of the stage whose question the check is judging. `ask()` sets it
to the asking stage's `state.attempt` when it sends the question to the
check. Where the check's run ends and the asking stage's rule applies (its
`incomplete` and `decide_yourself` verdicts, and its second failure), the
machine first puts `askingAttempt` back as the state's `attempt`. The
issue's own suggestion is taken: a field set in `ask()` is the one place
the attempt is known, and restoring it at the check's exits keeps
`incompleteRequest`, `decideYourself` and `escalateAsker` unchanged, since
each already reads `state.attempt`. Restoring inside those functions
instead would be wrong: `incompleteRequest` and `decideYourself` are also
called straight from a stage's result (`ask()`, and kind `other` on a spec
or design question, lines 691 and 710), where `state.attempt` is already
the asking stage's and `askingAttempt` may be left from an earlier
question.

## 2. Out of scope

> Amended by [330-conversation-keeps-asking-attempt](../330-conversation-keeps-asking-attempt/spec.md) AC-1: the send verdict and paused state now restore the saved asking attempt; the first bullet's exclusion no longer applies.

- The check's `send` verdict and the paused state. `pause` keeps the
  check's attempt in the paused state, and a conversation turn after an
  answer runs the asking stage with `attempt: state.attempt` (lines 1077 and
  1084), so its run id and stage log carry the check's attempt. No retry
  rule reads it there (the answered routes resume the stage through `run`
  with no attempt, so at attempt 1). The issue does not name this path; it
  is recorded as a finding of this spec stage for its own issue.
- That the rerun after a first incomplete request starts at attempt 1
  (spec 137 AC-1, decided there, unchanged).
- Verify's question (spec 006 AC-17): its `incomplete` and
  `decide_yourself` escalate at once (spec 137 AC-3, spec 006 AC-14) and
  read no attempt; only `askingAttempt`'s value on entry changes (AC-4).
- The question check's own retry: a failed check still runs again once as
  `question-check` attempt 2 (spec 006 AC-12), unchanged.
- Any change under `agents/`, `.github/`, `docs/` or to another spec, and
  any change to the sensitive-path list, the security review criteria or
  instructions, or what routes a sensitive diff to the security review.

## 3. Acceptance criteria

- AC-1. **The asking stage's attempt is kept while the check runs.** Given
  a state at an asking stage (plan, implement, review, fix, spec or design)
  with `attempt` `n`, when `ask()` sends its question to the question check
  (from plain state or, for a `new_blocker` question, from decide mode),
  then the resulting state has `stage` `question-check`, `attempt` 1 as
  today, and `askingAttempt` `n`. `ChainState` in
  `tools/scheduler/src/chain/types.ts` declares `askingAttempt: number |
  null` beside `askingStage`; `initialChainState` sets it to `null`, so
  `normalizeChainState` gives `null` to a claim written before this spec.
  `schemas/scheduler/claim.json` allows `askingAttempt` in the chain state
  (an integer of at least 1, or null) and does not require it.
- AC-2. **The check's `incomplete` verdict uses the asking stage's
  attempt.** Given a state at `question-check` with `askingStage` one of
  plan, implement, review, fix, spec or design, `askingAttempt` `n` (or
  `null`, read as 1) and any check `attempt`, when the check returns
  verdict `incomplete` with reasoning `r`, then the machine calls
  `incompleteRequest` with the state's `attempt` set to `n` (1 for `null`),
  so that:
  - with `incompleteRequests` below `MAX_INCOMPLETE_REQUESTS`, the history
    gains `<stage> attempt <n>: incomplete request: <r>` and the asking
    stage runs again as today (spec 067 AC-2, at attempt 1 per spec 137
    AC-1);
  - with `incompleteRequests` at `MAX_INCOMPLETE_REQUESTS`, the failed run
    is the asking stage's attempt `n`: the history gains `<stage> attempt
    <n> failed: result: invalid: <r>` and the stage's own rule applies with
    `attempt` `n`. For review, spec and design with `n` = 1 that rule runs
    the stage again as attempt 2, whatever the check's attempt was.
- AC-3. **`decide_yourself` and the check's second failure hand on the
  asking stage's attempt.** Given a state at `question-check` with
  `askingStage` not `verify` and `askingAttempt` `n` (or `null`, read as 1),
  when the check returns `decide_yourself`, then `decideYourself` is called
  with the state's `attempt` set to `n`; and when the check fails at
  attempt 2, then the history entry `question-check attempt 2 failed:
  <reason>` is written as today and `escalateAsker` is called with the
  state's `attempt` set to `n`. What these paths produce is otherwise as
  today: a resume in decide mode, or `<stage>: decide_yourself: <reasoning>`
  or `<stage>: question check failed twice: <reason>` in the history and
  the escalation of spec 006 AC-14 and AC-12.
- AC-4. **Verify's question carries no asking attempt.** Given verify
  sends its scheduler-made capability question to the check (spec 006
  AC-17, `machine.ts` line 859), then `askingAttempt` is `null` in the
  resulting state; an `askingAttempt` left from an earlier question is not
  kept. Verify's `incomplete`, `decide_yourself` and check-failed-twice
  paths are otherwise unchanged (spec 137 AC-3).
- AC-5. **Chain tests.** In `tools/scheduler/test/chain.test.ts`, in the
  `describe` block "an incomplete request is sent back for completion (spec
  067)" or a new block named for this spec:
  - for each of review, spec (`specMode` `write`) and design, starting from
    the stage at `attempt` 1 with `incompleteRequests` 0 and driving
    `transition` with events only: the stage asks a capability question
    (with no `request` or a complete one, so `ask()` routes it to the
    check); the check fails once (`stage_failed`, reason `timeout`), and
    the state is `question-check` attempt 2; the check returns `incomplete`
    with reasoning `r`, and the history gains `<stage> attempt 1:
    incomplete request: r` and the stage runs again; the stage asks again;
    the check fails once more and then returns `incomplete` with `r`. Then
    the last step's history gains `<stage> attempt 1 failed: result:
    invalid: r`, `incompleteRequests` is 2, the state's stage is the asking
    stage (with `specMode` `write` for spec), no rescue is in effect
    (`rescueRun` false, `rescues` and `specRescues` 0), and the actions are
    exactly `[{ type: "run_stage", stage: <stage>, attempt: 2 }]`. This
    test fails on `main` before the change (the stage escalates);
  - a state at `question-check` with `attempt` 2, `askingStage` `review`,
    `askingAttempt` `null` and `incompleteRequests` 1 (a claim written
    before this spec) given `incomplete` produces `review attempt 1 failed:
    result: invalid: <r>` and review runs as attempt 2;
  - a state at `question-check` with `attempt` 2, `askingStage` `review`,
    `askingAttempt` 1 and `decideReturns` at `MAX_DECIDE_RETURNS` given
    `decide_yourself` produces `review: decide_yourself: <reasoning>` in
    the history and a rescue run of review at attempt 1, as today;
  - `ask()` from review at attempt 2 sets `askingAttempt` 2 (AC-1), and
    verify's entry to the check sets `askingAttempt` `null` from a state
    whose `askingAttempt` was 1 (AC-4).
  Every existing test passes unchanged; none is removed, skipped or
  loosened.
- AC-6. **The suite passes.** When `pnpm test` runs from the repository
  root, then it passes (including the schema tests that validate claims
  against `claim.json`), and `pnpm -F @panelator/scheduler typecheck` is
  clean.

## 4. Interfaces and files

The spec PR:

- `specs/139-question-check-keeps-asking-attempt/spec.md` (this file).
- `docs/delivery-system-design.md`: this spec under `## Children`.

The implementation PR:

- `tools/scheduler/src/chain/types.ts`: `ChainState.askingAttempt: number
  | null`, with a doc comment citing this spec.
- `tools/scheduler/src/chain/machine.ts`: `initialChainState` sets
  `askingAttempt: null`; `ask()` adds `askingAttempt: state.attempt` to the
  patch of both its `run(..., "question-check", ...)` calls; verify's entry
  to the check (line 859) adds `askingAttempt: null`; the `question-check`
  case of `stageOk` passes `{ ...state, attempt: state.askingAttempt ?? 1 }`
  to `incompleteRequest` and `decideYourself`; the `question-check` branch
  of `baseTransition`'s failure rule passes `{ ...s, attempt:
  s.askingAttempt ?? 1 }` to `escalateAsker`. `incompleteRequest`,
  `decideYourself`, `escalateAsker`, `resume` and `run` are unchanged.
- `schemas/scheduler/claim.json`: `askingAttempt` under the chain state's
  properties, `{ "type": ["integer", "null"], "minimum": 1 }`, not
  required.
- `tools/scheduler/test/chain.test.ts`: the tests of AC-5.

`tools/scheduler/`, `tools/scheduler/test/chain.test.ts` and
`docs/delivery-system-design.md` are sensitive paths; the security review
applies to this spec PR (for the Children line) and to the implementation
PR. Nothing here changes the sensitive-path list, the security criteria,
what routes a sensitive diff to the security review, that both reviews must
approve, that a sensitive path must be listed in the spec, section 3 of the
design, or any text marked as a maintainer answer. No new network call,
listener or shell execution; no secret is read or written.

## 5. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass, and `pnpm -F @panelator/scheduler typecheck` is clean.
- The first test of AC-5, run against `main`'s `machine.ts`, fails at the
  last step (the stage escalates instead of running attempt 2), and passes
  with the change.
- `grep -n "askingAttempt" tools/scheduler/src/chain/machine.ts` shows it
  set in `ask()` and at verify's entry, and read only in the
  `question-check` case of `stageOk` and the `question-check` branch of the
  failure rule.

## 6. Open decisions

None.
