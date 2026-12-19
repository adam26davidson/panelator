# 330. A conversation turn keeps the asking stage's attempt

Status: written for issue #723. Amends [139-question-check-keeps-asking-attempt](../139-question-check-keeps-asking-attempt/spec.md) section 2, only its exclusion of the check's `send` verdict and paused state.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md) sections 3 (resume the work that asked after an answer) and 4 (stage-local failure accounting); [139-question-check-keeps-asking-attempt](../139-question-check-keeps-asking-attempt/spec.md) AC-1 (save the asking stage's attempt independently of the question check).

## 1. Goal

A conversation turn after a checked question is answered, and its one retry, carry the asking stage's attempt in their `run_stage` actions and running state, not the question check's attempt. This repairs run-id and stage-log attribution without changing what happens to the answer or any failure budget.

The current `send` path in tools/scheduler/src/chain/machine.ts pauses with the question check's state. The conversation wrapper uses that paused state's attempt for its initial action, but builds the running state from the deferred answer route, which can reset the attempt to 1. Restoring the attempt only before pausing therefore does not suffice for an asking stage at attempt 2: the conversation's retry can still run at attempt 1.

*(agent's call)* Restore the saved asking attempt on the non-verify `send` exit and explicitly retain the paused state's attempt when entering a conversation. Keep the deferred work-mode state and actions separate and unchanged. This uses the existing `askingAttempt` field; no new state field, schema migration or driver-side relabelling is needed. This is new coverage of a path spec 139 explicitly excluded, not a correction of one of its existing acceptance criteria.

## 2. Out of scope

- Changing the question check's own attempt numbering or retry rule.
- Changing the `incomplete`, `decide_yourself` or failed-twice exits covered by spec 139.
- Changing answer recording, protected-change handling, question wording or requests, session selection, held work, or the choice between a conversation and a direct work-mode resume.
- Changing conversation retry counts, postponement rules, rescue or other failure budgets, or work-mode attempt numbering after the conversation settles.
- Retrofitting already-paused or in-flight conversations written before this implementation; they retain their stored attempt. No attempt is reconstructed from logs.
- Changes to prompts, the driver, schemas, security policy or review routing.

## 3. Acceptance criteria

- AC-1. **Restore the asking attempt on send.** Given the question check is judging a question from plan, implement, review, fix, spec or design with saved `askingAttempt` `n`, when it returns `send`, then the paused state's `attempt` is `n`, regardless of whether the check completed at attempt 1 or 2. If `askingAttempt` is null (including a normalized older claim missing the field), retain the current state's attempt rather than inventing the missing asking attempt. The pause action, question content, protected-change mark, history, held work and saved session are otherwise unchanged. A question asked by verify continues to pause as before, including the special handling of a check-supplied protected-change mark; it has no asking-stage conversation.

- AC-2. **The conversation action and state agree.** Given a paused asking stage with stored attempt `n` and a resumable session, when an answer takes the existing conversation route, then its first action is `run_stage` for that asking stage with `attempt: n` and `conversation: true`, and the running conversation state's `attempt` is also `n`. This holds even when the answer's deferred work route starts a different stage at attempt 1, such as plan's product answer being recorded by spec or an issue-track review's technical answer being recorded by fix. The deferred state in `conversation.next` and deferred actions retain their original work-mode attempts and routing; they are not overwritten with `n`. Read the attempt from the paused state, not an `askingAttempt` potentially left from an older question.

- AC-3. **Keep the label through the conversation without spending work budgets.** Given a conversation running at attempt `n`, when a failed or invalid turn takes its existing one-retry route, then both the retried state's attempt and its `run_stage` action remain `n`. A postponement and subsequent start also retain `n` and do not spend that retry. A valid follow-up pauses with attempt `n`, and an answer that enters another conversation retains it, even when `askingAttempt` is stale. Settlement or exhaustion of the conversation retry executes the previously deferred actions and state with their own original attempts. Apart from correcting the attempt label, history, thread replies, retry bounds, rescue counts, failure counts and answer recording follow the existing rules. An answer that resumes work directly, without a conversation, keeps its existing work-mode attempt, normally 1.

- AC-4. **Regression coverage.** Given the chain transition tests, when the implementation is built, then tools/scheduler/test/chain.test.ts contains tests that assert:
  1. Each of the six asking stages at attempt 1 and at attempt 2 sends its question to the check, which completes at attempt 1 or after one failure at attempt 2; `send` pauses with the saved asking attempt for every combination. Drive these cases through transition events, not by manufacturing `askingAttempt` alone. Existing question-wording and protected-mark assertions remain intact.
  2. At least plan/product and issue-track review/technical routes, with a resumable session and asking attempt 2, enter a conversation whose state and first action both have attempt 2; an ordinary failed turn retries at attempt 2, and settlement or a second failure runs the deferred work at its original attempt 1. Also cover asking attempt 1 with a check that retried at attempt 2, to detect leakage of the check's label.
  3. A conversation at attempt 2 preserves that label through postponement/start and through a valid follow-up/answer exchange; the follow-up case uses a stale, different `askingAttempt` and still uses the paused attempt. Existing assertions that these exchanges spend no work budgets remain.
  4. A non-verify `send` with null `askingAttempt` preserves the check state's attempt; verify's send/answer route is unchanged even if a stale asking attempt is present; a direct work-mode resume still starts at its existing attempt 1. The pre-existing spec 139 tests continue to pass without weakening their assertions.

## 4. Interfaces and files

Implementation changes are confined to:

- `tools/scheduler/src/chain/machine.ts`: the non-verify question-check `send` exit restores the saved attempt before pausing (AC-1); conversation entry preserves the paused attempt in its running state as well as its initial action, leaving the deferred work route untouched (AC-2). Retry, follow-up and waiting/start paths must retain that state as specified in AC-3; no separate attempt reconstruction is added there.
- `tools/scheduler/test/chain.test.ts`: extend the asking-session conversation tests and add send-path coverage for the existing saved attempt (AC-4). The spec 139 tests, question-wording/request tests and verify protected-mark tests in this file provide unchanged-behaviour coverage.

Repository-wide searches for machine imports, spec 139, `askingAttempt`, and conversation/attempt assertions found the transition assertions that need additions in this test file. Other importing tests do not need an assertion changed for the specified label fix. Existing assertions are retained; add the missing cases rather than loosen them. Both implementation paths are under the sensitive tools/scheduler/ directory and require the existing security review; no security policy changes are planned.

The spec PR adds this spec, lists it in the parent's Children section, and marks spec 139 section 2 to remove only its send-path exclusion. These documentation edits are not implementation scope.

## 5. Verification

- CI's required `test` check runs the chain regression tests through the repository suite. The tests in AC-4 assert both emitted actions and stored state, including the deferred state, so checking only the first conversation action cannot satisfy the spec.
- The implement stage may run the new focused tests before changing the machine to confirm that the mismatched asking/check attempts and the attempt-2 retry fail on the old code. Any reported output is a claim for review to read, not the sole evidence of an acceptance criterion.
- Review reads the supplied diff and tests to check the AC-1 fallback, the separation of conversation attempt from deferred work attempt, preservation of direct-resume/verify behaviour, and that no budget or security-policy change is included. Review reads the required check conclusions; it need not run a command.

## 6. Open decisions

None.
