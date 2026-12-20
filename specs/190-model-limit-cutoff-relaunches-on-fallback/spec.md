# 190. A strong-tier run cut off by a model-only limit over the retry cost cap relaunches on the fallback model at the next tick

Status: written 2026-12-09 for issue #400; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [013-quota-planning](../013-quota-planning/spec.md) AC-5, AC-7 and
AC-9 as amended (spec 013 is built, issue #24 closed, so the marks are
plain and this spec's build carries out the change).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 (token spend is bounded by the subscriptions) and section 10
("Small work skips layers": a bug spec hangs directly off a top design);
[ADR 0003](../../docs/decisions/0003-opus-fallback-on-model-limit.md)
(the maintainer's decision of 2026-10-29 and its amendment of 2026-11-17:
when only a strong-tier stage's own Claude model is limited, the stage
runs on the next-best Claude model "instead of waiting for the reset";
"the move happens up front when the limit is already known, or as one
retry, capped by `retry_cost_limit_usd`, when a run hits it");
[spec 013](../013-quota-planning/spec.md) AC-5, AC-7 and AC-9 (the
quota book, the launch decision and the model-limit fallback);
[spec 001](../001-scheduler-core/spec.md) AC-25 (the cost-capped
in-run retry on 429).

## 1. Goal

On 2026-11-21 the Fable limit (`claude:fable`, scope `model`, stated reset
2026-11-26T10:00Z) cut off two strong-tier runs that had already spent
more than `retry_cost_limit_usd` (1.0): `254-plan-1-20261121T093139`
($2.57) and `253-spec-1-20261121T090024` ($4.52). The model-limit
fallback was on and its model, `claude-opus-5-5`, was not limited. Yet no
`quota-fallback` was logged: both claims went to `waiting` with
`postponedUntil` set to the Fable reset, five days away, and the
scheduler sat idle until the maintainer cleared the state by hand.

The cause is in two places. `runner/retry.ts` `retryDecision` gives a
strong-tier stage the model-limit fallback only when the run's cost is at
or below `retry_cost_limit_usd`, and otherwise returns `postpone`.
`chain/driver.ts` then postpones the claim with `waitAfterLimit`, which is
the primary model's reset. The cost cap is right for the immediate in-run
retry: a second large run straight after the first should not happen
without a fresh launch decision. But the postponement to the reset keeps
the claim from reaching the launch decision (`quota/book.ts` `decide`),
which would have moved the stage to the fallback model, since that move
is not cost-gated. ADR 0003 says the stage runs on the next-best model
"instead of waiting for the reset", up front when the limit is known; a
wait of days contradicts it. `standing/run.ts` has the same shape for a
strong-tier standing agent (the findings filer, the reflections and the
action audit are strong tier).

After this spec, a strong-tier run cut off by a model-only limit that the
fallback covers, with cost over the cap, is not retried in the same step
but postponed only until the next tick, and its next launch goes through
the launch decision, which moves it to `quota.model_limit_fallback_model`
and logs `quota-fallback`. The cost cap keeps governing only the in-run
retry.

## 2. Out of scope

- The in-run retry and its cost cap: a run at or below
  `retry_cost_limit_usd` is still retried at once on the fallback model
  (spec 013 AC-9), and a run over it still gets no in-run retry.
- Session and weekly limits (key `claude`), a fallback that is off, and a
  fallback model that is blocked too: the stage waits for the reset as
  before.
- Standard-tier stages and independent stages with their own `fallback`
  (spec 001 AC-25, spec 006 AC-26): unchanged.
- A run that already ran on a fallback (the launch decision's or the
  in-run retry's) and was limited again: `afterFallback` judges it and it
  waits for the reset, as before.
- A claim holding `fallbackWrongKind` (issue #467, spec 013 section 4):
  it waits for the primary's reset, as before.
- Telegram conversation turns, which keep their session's model and are
  not judged by the retry rules (spec 013 section 4).
- The work a cut-off run leaves in the worktree: a postponed run is
  handled as any postponed run is today (spec 015 AC-1).

## 3. Acceptance criteria

- AC-1. **A chain stage over the cap relaunches at the next tick.** Given
  a strong-tier chain stage (an ordinary stage or a rescue) whose run on
  its primary Claude model ends with 429 and a `model`-scope limit on that
  model, cost above `retry_cost_limit_usd`, `quota.model_limit_fallback`
  true, `quota.model_limit_fallback_model` not blocked and not the
  stage's own model, and no `fallbackWrongKind` on the claim, when the
  driver judges the run, then no second run starts in that step, the step
  returns `stage_failed` with `postpone: true` and `until` equal to the
  driver's current instant (`deps.now()`), so the claim's `postponedUntil`
  is not in the future and the next tick starts the stage again, and a
  `quota-wait` line is logged with issue, stage, the primary model, the
  limit key, that `until`, and a reason naming the run's cost, the cap and
  the fallback model. No attempt is spent and the rescue state is kept,
  as for any postponement (spec 006 AC-27).
  *(agent's call: the next tick rather than a fixed backoff such as
  `BACKOFF_BASE_MS`; the launch decision already waits when the fallback
  has meanwhile become blocked, so nothing is gained by waiting longer.
  The relaunch goes through the tick rather than straight from the step,
  as the issue asks, so the launch decision and the loop's slot and
  ordering rules apply to it as to any launch.)*
- AC-2. **The relaunch runs on the fallback model.** Given the claim of
  AC-1 at the next tick with the limit still in force, when the stage
  starts, then the launch decision (`planLaunch`) moves it to
  `quota.model_limit_fallback_model`, one `quota-fallback` line is logged
  with stage, from-model, to-model and the limit key, and the run's usage
  record names the fallback model. A rescue's run id ends in
  `-rescue-fallback`. Given the claim holds an asking session to resume
  (`resumeSession`), which skips the launch decision (spec 013 section
  4), then the resumed run meets the limit as a 429 at no cost and takes
  the in-run retry of spec 013 AC-9, which also logs `quota-fallback`.
- AC-3. **A standing agent over the cap relaunches at the next tick.**
  Given a strong-tier standing agent whose run on its own Claude model
  ends as in AC-1 (model-scope limit, cost over the cap, fallback on and
  not blocked), when the run is judged, then no second run starts, the
  agent's state gets `postponed_until` equal to the runner's current
  instant (`d.now()`), its `failures` count and pending events are
  unchanged and no failure finding is raised (as spec 013 AC-7 for any
  quota postponement), the `standing-postponed` line names the fallback
  model, and at its next due tick the launch decision moves it to the
  fallback model and logs `quota-fallback` with the agent's name.
- AC-4. **Unchanged where the fallback does not apply.** Given the run of
  AC-1 or AC-3 but `quota.model_limit_fallback` false, or the fallback
  model blocked, or the limit of scope `session` or `weekly`, or a chain
  claim holding `fallbackWrongKind`, then the stage or agent is postponed
  until the blocking limit's reset, as before, and no `quota-fallback` is
  logged. Given the run's cost at or below `retry_cost_limit_usd`, then
  the in-run retry of spec 013 AC-9 runs, as before.
- AC-5. Amended by [344-limited-or-unstarted-run-costs-nothing](../344-limited-or-unstarted-run-costs-nothing/spec.md) AC-4: a limited standard-tier run gives `postpone` without a fallback and `relaunch` above the cap, where it gave `none`. **The decision is one function.** `retryDecision` in
  `runner/retry.ts` returns a new kind `{ kind: "relaunch", model }` for
  a strong-tier, non-independent stage whose 429 is covered by the
  model-limit fallback (`modelLimitFallback` argument non-null) and whose
  cost is above the cap, where it returned `postpone` before; every other
  input gives the same decision as before. The chain driver and the
  standing runner handle `relaunch` as AC-1 and AC-3 say.

## 4. Interfaces and files

All paths below are under `tools/scheduler/`, a sensitive path
(`agents/sensitive-paths.txt`), so the implementation PR gets the
security review as well as the ordinary review.

- `tools/scheduler/src/runner/retry.ts`: `RetryDecision` gains
  `{ kind: "relaunch"; model: string }`; `retryDecision` returns it as in
  AC-5. Its doc comment says the cost cap governs only the in-run retry.
- `tools/scheduler/src/chain/driver.ts`: the `postponed` helper takes an
  optional `until`; in the branch that judges a run on the primary,
  `relaunch` without `fallbackWrongKind` logs the `quota-wait` line of
  AC-1 and returns `postponed(reason, deps.now().toISOString())`;
  `relaunch` with `fallbackWrongKind` returns `postponed(reason)` with
  the `quota-wait` line the issue #467 branch logs today.
- `tools/scheduler/src/standing/run.ts`: `relaunch` sets `postponedUntil`
  to `d.now()` and throws the postponement error naming the fallback
  model (AC-3), through the same path as `postpone`, so the agent state,
  the `agent.run` record and the `standing-postponed` line follow as for
  any quota postponement.
- `specs/013-quota-planning/spec.md`: AC-5, AC-7 and AC-9 carry the
  marks this spec's PR adds. Spec 001 AC-25 and spec 006 AC-26/27 refer
  to spec 013 for when the wait ends, so they are not marked.
- Tests:
  - `tools/scheduler/test/retry.test.ts`: `relaunch` for a strong-tier
    stage with a model-limit fallback and cost above the cap; `postpone`
    with no fallback; `fallback` at or below the cap; an independent
    stage with its own fallback unchanged (AC-5).
  - `tools/scheduler/test/driver-1.test.ts`, beside the AC-9 tests: a
    plan stage whose Fable run reports the Fable limit at cost 2.57
    (above a cap of 1.0) runs only once in the step and ends `waiting`
    with `postponedUntil` equal to the test clock; stepping it again
    runs `plan:claude-opus-5-5`, logs one `quota-fallback` and records
    usage on Opus (AC-1, AC-2); the same with a rescue (run id ending
    in `-rescue-fallback`); with `quota.model_limit_fallback` set false,
    with the Opus model also limited, with a weekly limit, and with
    `fallbackWrongKind` set, `postponedUntil` is the reset (AC-4).
  - `tools/scheduler/test/standing.test.ts` (or the e2e file holding
    spec 013 AC-7's standing tests): a strong-tier agent cut off by the
    Fable limit above the cap gets `postponed_until` equal to the clock,
    unchanged `failures`, and its next run is on Opus with
    `quota-fallback` logged; with the fallback off it waits for the
    reset (AC-3, AC-4).

## 5. Verification

- `pnpm test` from the repository root passes.
- The new tests of section 4 fail on `main` before the change (the
  claim waits until the Fable reset and no `quota-fallback` is logged).
- Live check after deploy, recorded in the PR or a dev-log when it
  happens: the next model-scope limit that cuts off a strong-tier run
  over the cap shows a `quota-wait` line with an `until` at the tick,
  then a `quota-fallback` line for the same issue and stage at the next
  tick, and no claim with `postponedUntil` at the model limit's reset.

## 6. Open decisions

None.
