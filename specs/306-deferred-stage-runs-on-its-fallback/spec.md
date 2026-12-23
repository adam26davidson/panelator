# 306. A stage the window plan defers runs on its fallback, as a stage under a known session limit does

Status: written 2026-12-19 for issue #1309 (delivery plan #1308, kind
bottleneck). Amends
[013-quota-planning](../013-quota-planning/spec.md) AC-8 and
[289-window-plan-keeps-a-margin](../289-window-plan-keeps-a-margin/spec.md)
AC-4 (what happens to a launch the plan would defer, AC-1 and AC-3 here).
Both are built: issues #24 and #1193 are closed, so the marks are plain. This
is not a correction: it changes what those criteria ask.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 (token spend is bounded by the maintainer's Anthropic and OpenAI
subscriptions);
[ADR 0023](../../docs/decisions/0023-window-plan-deferral-routed-as-known-session-limit.md)
(the decision this spec carries);
[ADR 0003](../../docs/decisions/0003-opus-fallback-on-model-limit.md) (which
model a strong-tier stage runs on is the maintainer's decision; a rescue
never takes a stage's non-Claude fallback);
[013-quota-planning](../013-quota-planning/spec.md) AC-6 to AC-9 (the launch
decision);
[289-window-plan-keeps-a-margin](../289-window-plan-keeps-a-margin/spec.md)
AC-1, AC-2 and AC-4 (the window plan);
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-9 (every launch wait is an event).

## 1. Goal

The launch decision treats a Claude session window in two ways. When the book
holds a limit on Claude, a strong-tier stage that names an approved OpenAI
peer runs on it. When the window plan predicts that the stage would meet that
same limit, the stage waits for the window's end. After this spec the second
case is routed as the first: the stage runs on the model a known session limit
would have moved it to, under the same conditions, and waits only when that
routing gives no model.

**What the records show.** The issue asked for its reading to be confirmed
from tools/scheduler/src/quota/ and the service log of 2026-12-18. It holds.

- The rule on `main` since PR #1232 (the maintainer's own merge of
  2026-12-17, "fall back to OpenAI on Claude limits"): in `decide`, a launch
  whose model a limit in the book blocks takes
  `modelLimitFallback(...)`, which for a strong-tier Claude stage that is not
  independent returns its `fallback` when that is `openai/gpt-6.3-astra` or
  `openai/gpt-6.1-sol` and not itself limited (an Astra stage falls to Sol
  when Astra is limited). The driver applies the same function as the one
  retry of a run that a limit cut.
- 2026-12-18 04:45:38Z: the reviews of #1191 and #1220 met the session limit
  (`quota-limit`, key `claude`, scope `session`, reset 06:40Z) and were
  retried on `openai/gpt-6.1-sol`. Until 06:02Z sixteen more `quota-fallback`
  lines with key `claude` follow: reviews, plans
  (`openai/gpt-6.3-astra`), specs, and standard-tier fix and implement runs,
  for #1191, #1113, #1251, #1220, #623 and #1193.
- From spec 289's merge at 07:15Z to 2026-12-19 04:08Z the service log
  holds no `quota-limit` and no `quota-fallback`. It holds 18 `quota-defer`
  lines: the plan deferred spec, plan and review stages (and two standing
  agents and one fix run on Fable) at $32.98 to $39.12 spent against a
  capacity of $38.05 and then $39.34, each to the window's end, up to 3.9
  hours later (the issue gives the chains' waits: 2.5 to 4.2 hours). The window
  plan's branch of `decide` returns `wait` without consulting any fallback,
  and no limit is in the book for the blocked branch to act on. That is the
  whole difference.
- The gap is older than spec 289: four `quota-defer` lines stand between
  PR #1232 and 07:15Z. Spec 289 made the plan defer earlier and from the
  first sample, so the limit stopped being met and every strong launch late
  in a window took the waiting branch.

**Why this is not a model choice.** The decision and its reasons are
[ADR 0023](../../docs/decisions/0023-window-plan-deferral-routed-as-known-session-limit.md).
In short: no model, tier or stage definition changes, and the peer each stage
may use is the one its definition names today. A planned deferral is the
scheduler's own forecast of the session limit; with planning off the same
launch would meet the limit and take the same peer. The spec applies the
existing rule to that forecast and nothing wider.

**The quality evidence the issue gives**, weighed: the three fallback runs
it names were all fallback runs of 2026-12-18 in the service log (the spec
of #623 at 06:02Z, the spec of #1193 at 05:53Z, reviews of #1113 at 04:56Z
and 05:59Z). By the issue's account #623's spec took three review rounds
and a rescue, #1193's was approved at once, and a fallback review of #1113
raised two late findings. Three runs do not show the peer to be unfit, and
they are evidence about the rule of PR #1232, which this spec does not
change. What changes is how often the rule applies, and that returns to
what it was before spec 289: a window that fills sends the rest of its
strong launches to the peer. Every review, security review and check still
runs on every pull request, and section 5 watches the two quality figures
the issue names.

## 2. Out of scope

- Any stage's model, tier, `fallback`, effort or bounds, the list of
  approved peers, and `quota.model_limit_fallback_model`. No file under
  agents/stages/ or agents/standing/ changes.
- When the plan defers: the estimate, the capacity, the samples, the
  comparison and the in-flight accounting of specs 260 and 289 stay as they
  are. Only what follows a deferral changes.
- The routing of a launch that a limit in the book blocks, the retry of a
  run that a limit cut, and the judging of a fallback run. This spec reuses
  them unchanged. What it adds beside them: a launch that a model limit
  moved to another Claude model is still subject to the plan (AC-1), and a
  run the plan moved and a limit cut is decided again at the next tick (AC-5).
- A fallback for a rescue or for a standing agent. A rescue passes no
  fallback to the launch decision (ADR 0003, amendment of 2026-11-17) and no
  standing agent names one, so both still wait (AC-3).
- A new parameter, event kind, metric or console view.
- The text of ADR 0003, spec 001 AC-25 and spec 013 AC-9, which still
  describe session limits as they were before PR #1232.

## 3. Acceptance criteria

In these criteria, **the decided model** of a launch is the model `decide`
has after the limits in the book and before the plan: the request's own
model, or the one a limit moved it to (for a model-scope limit on Fable,
usually `quota.model_limit_fallback_model`). **The session route** of a
launch request is the model `decide` returns for the same request and the
same book with one unexpired `session`-scope limit on key `claude` added,
when that decision is a `run`; when it is a `wait`, the request has no
session route. For a request whose own model is Claude this is today
`modelLimitFallback(...)`, or else the request's own `fallback` for an
independent stage (spec 006 AC-26), each only when no limit blocks that
model. A Claude model is never the session route, since it shares the
window.

- AC-1. Amended by [380-claude-window-plan-measures-reported-utilisation](../380-claude-window-plan-measures-reported-utilisation/spec.md) AC-6: under the utilisation measure the plan defers on a projection in points of utilisation, a week forecast full is routed as a weekly limit is, and the note's `defer` carries the projection's figures. **A deferred launch with a route runs on it.** Given a launch for
  which spec 289 AC-1 and AC-2 make the window plan defer
  (`window.spent_usd + in_flight + estimate > capacity`, the key not yet
  deferred in this window, planning on), whether its decided model is the
  request's own or another Claude model that a limit moved it to, when
  `decide` evaluates it and the request has a session route, then the
  decision is `run` on that model and its harness, with the note
  `{ kind: "quota-fallback", from: <the request's model>, key: "claude", cause: "window", defer: { estimate, in_flight, spent, capacity } }`.
  `from` is the request's own model and `key` is `claude` also when a model
  limit had moved the launch first; the numbers are those the deferral would
  have carried, computed for the decided model. Then also: no `wait` is
  returned; no `quota.deferred` event is recorded; `<what>|<stage>` is not
  added to `window.deferred`; no in-flight entry is written (the routed
  harness is not Claude); `window.spent_usd` is unchanged. For example, with
  $35 spent, capacity $40.61, estimate $6 and nothing limited: a spec or
  review request (fallback `openai/gpt-6.1-sol`) runs on
  `openai/gpt-6.1-sol`; a plan or design request (fallback
  `openai/gpt-6.3-astra`) runs on `openai/gpt-6.3-astra`, and on
  `openai/gpt-6.1-sol` when a limit blocks Astra. With the same numbers and
  a limit on `claude:fable`, a spec request on Fable, which the limit alone
  moves to `claude-opus-5-5`, runs on `openai/gpt-6.1-sol`. The note of a
  launch that a limit moved and the plan does not defer keeps its three
  fields and gains none.

- AC-2. **One rule for both cases.** Given any launch request and book for
  which the plan would defer, then AC-1 runs it on the session route, and
  keeps a wait exactly when there is none. The implementation computes the
  route of a deferral and of a known limit from the same function, so a
  later change to the routing of a known limit changes the routing of a
  deferral with it. `quota.model_limit_fallback` changes nothing here: with
  it off, a launch that a model limit blocks already waits before the plan
  is consulted.

- AC-3. Amended by [380-claude-window-plan-measures-reported-utilisation](../380-claude-window-plan-measures-reported-utilisation/spec.md) AC-6: under the utilisation measure the wait goes to the reported reset of the window that deferred the launch, with scope `weekly` for the week, and the key is kept in the book's `claude_usage`. **Without a route the launch waits, and no longer than it must.**
  Given a launch the plan would defer that has no session route, then the
  decision is the `wait` of spec 289 AC-4, with the same `key`, `scope`,
  `reason` form and `defer` numbers, the `quota-defer` log line and exactly
  one `quota.deferred` event with cause `window`.
  - Given there is no non-Claude model the route could name (no `fallback`;
    a rescue, to which the driver passes none, on its own model or moved to
    Opus by a model limit; a standing agent; a fallback that is not an
    approved peer on a stage that is not independent; a request whose own
    model is not Claude, such as a question check that a limit moved to
    Claude), then `until` is the window's end and the key is added to
    `window.deferred`, as today.
  - Given the route's candidate models exist but a limit blocks each of
    them, then `until` is the earlier of the window's end and the earliest
    reset among those candidates (for each, the reset `blocking` reports),
    and the event's `resets_at` is that time. The key is added to
    `window.deferred` only when `until` is the window's end. For example,
    with the window ending at 16:47Z and `openai/gpt-6.1-sol` limited until
    14:10Z, a review request waits until 14:10Z, and its next launch is
    decided afresh: AC-1 when Sol is free and the plan still defers, the
    Claude model when the plan no longer defers.

- AC-4. Amended by [380-claude-window-plan-measures-reported-utilisation](../380-claude-window-plan-measures-reported-utilisation/spec.md) AC-6: under the utilisation measure the key is kept in the book's `claude_usage` for the window that deferred the launch, not in `window.deferred`. **A stage whose fallback returned the wrong kind waits for the
  window.** Given a chain stage whose claim has `fallbackWrongKind` set
  (issue #467: a fallback run returned a conversation turn for this stage),
  when the plan would defer its launch, then the launch is not moved to the
  session route: it waits to the window's end with the key added to
  `window.deferred`, the `quota-defer` line and the `quota.deferred` event,
  exactly as a request without a fallback does under AC-3. It is not
  postponed by the short backoff that `waitAfterLimit` gives when no limit
  is in the book. The handling of `fallbackWrongKind` for a launch a known
  limit moved is unchanged.

- AC-5. Amended by [380-claude-window-plan-measures-reported-utilisation](../380-claude-window-plan-measures-reported-utilisation/spec.md) AC-8: under the utilisation measure the `quota-fallback` line carries `measure`, `window`, `estimate`, `in_flight`, `since_usd`, `utilization`, `ahead`, `projection` and `report_at` in place of `spent` and `capacity`. **The chain runs the routed launch as it runs a limit's fallback.**
  Given the driver receives AC-1's decision for a chain stage, then it logs
  one `quota-fallback` line with `issue`, `stage`, `from`, `to`, `key`
  (`claude`), `cause` (`window`) and the four numbers `estimate`,
  `in_flight`, `spent` and `capacity`, and starts the stage's first run on
  that model and harness by the path a launch moved by a known limit takes:
  the same run id form, usage record, stage log record and judging of the
  fallback run (spec 006 AC-26). The claim does not enter `waiting`. Given
  the standing runner receives such a decision, then it logs the same line
  with `agent` in place of `issue` and `stage`, and runs the agent on that
  model. Given a chain stage's routed run meets its own model's limit, then
  the claim is postponed to now, whatever other limits the book holds, so the
  next tick's launch decision reads the book that has the new limit and
  decides: AC-1 (an Astra stage cut on Astra, with Sol free, runs on Sol),
  AC-3's wait, the wait of a limit that blocks the request's model with no
  route, or a run on Claude when the plan no longer defers. The claim is not
  postponed by `waitAfterLimit` on the request's own model: with a model
  limit on Fable in the book, that is Fable's reset, days away, while Opus
  may run from the window's end. No attempt is spent, as for any quota
  postponement. A run that a known limit moved is postponed as today. A
  standing agent's postponement is unchanged: none names a peer the plan's
  route could change to. A `quota-fallback` line for a launch that a limit
  moved, and the plan did not, keeps its fields and gains none.

- AC-6. Amended by [380-claude-window-plan-measures-reported-utilisation](../380-claude-window-plan-measures-reported-utilisation/spec.md) AC-4: under the utilisation measure the plan does not read the capacity sample or `window.deferred`, so a book with no sample, or a key already in `window.deferred`, still defers on a projection above 1, and AC-1 adds the book key `claude_usage` and AC-8 the `quota.deferred` payload fields. **Everything else about the launch decision is as it was.** Given
  `quota.plan_windows` false, a standard-tier request, a decided harness
  that is not Claude (a launch a limit already moved, or a stage whose
  primary is not Claude), no eligible capacity sample, no cost history, or a
  key already in `window.deferred`, then the plan neither defers nor routes,
  as spec 289 AC-1 and AC-4 say. A blocking limit is still evaluated before
  the plan. A resumed session and a conversation turn still get no launch
  decision. The payload fields of `quota.deferred`, the kinds in
  tools/scheduler/src/events/kinds.ts, the shape of the book and the
  parameters with their defaults and modes are unchanged, and no stage or
  standing definition changes.

- AC-7. **The rule is written where an operator reads it.** Given
  `tools/README.md` after the change, then one passage states, for a
  strong-tier Claude stage, which model it runs on in each case: a
  model-scope limit (the Claude fallback model of spec 013 AC-9, or the
  stage's Astra peer first where it names one; and the stage's approved
  OpenAI peer when that Claude model is the stage's own or is itself
  limited, as for a review, whose model is `claude-opus-5-5`, under an Opus
  limit), a session or weekly limit
  on Claude (the stage's approved OpenAI peer), and a window the plan finds
  full (the same peer, this spec); that a stage with no peer, a rescue and
  a standing agent wait; that an independent stage keeps spec 006 AC-26;
  and that each move is a `quota-fallback` line in the service log, with
  `cause: "window"` when the plan made it. Given `agents/parameters.yaml`,
  then the description of `quota.plan_windows` says that the deferred
  stage runs on its fallback when it has one that is not limited and
  otherwise waits for the window's end, citing spec 013 and this spec; the
  parameter's name, type, default and mode are unchanged.

## 4. Interfaces and files

The implementation may change only:

- `tools/scheduler/src/quota/book.ts`: `decide`, `modelLimitFallback` or a
  helper beside it so that one function gives the route for a known
  session limit and for a deferral (AC-1 to AC-3); the optional `cause` and
  `defer` fields on the `run` decision's note; an optional field on
  `LaunchRequest` by which the driver says the session route may not be
  used (AC-4; its name is the implementation's). `planLaunch` still records
  the event for every `wait` and none for a `run`.
- `tools/scheduler/src/chain/driver.ts`: the launch step of
  `runAgentStageBody` passes AC-4's field when the claim's
  fallbackWrongKind is set and the fields of AC-5 to the `quota-fallback`
  line; and, for a first run that the plan moved, `deferFallback` postpones
  to now when the run recorded a limit (AC-5). Nothing else after the launch
  step changes.
- `tools/scheduler/src/standing/run.ts`: the fields of AC-5 on its
  `quota-fallback` line.
- `tools/scheduler/test/quota.test.ts`: AC-1 to AC-3 and AC-6. Its window
  plan tests use requests without a `fallback` and stay as they are under
  AC-3; it gains the routed cases (Sol, Astra, Astra limited, an independent
  stage, a rescue-shaped request on its own model and under a model limit,
  a launch a model limit moved to Opus, a non-Claude request moved to
  Claude, each peer limited with the earlier and the
  later reset, the once key and the in-flight entry untouched, no event),
  the equality of AC-2 over those requests, and the unchanged limit note.
- `tools/scheduler/test/driver-1.test.ts`: AC-4 to AC-6. The deferral test
  of spec 013 AC-8 and spec 289 (the plan stage of issue 7 waits to
  05:01Z) keeps its assertions only if its stage definition names no
  fallback; where it names one, the test asserts the routed run instead and
  a second test keeps the wait for a stage without one. It gains the
  `quota-fallback` line of AC-5, the absence of a quota.deferred event
  and of a `waiting` claim for a routed launch, AC-4's wait, and AC-5's
  postponement to now of a routed run that meets its peer's limit: an Astra
  run with Sol free, whose next launch runs on Sol; with Sol limited too,
  whose next launch waits as AC-3 says; and a spec run under a Fable model
  limit, routed to Sol and cut on Sol, which does not wait for Fable's
  reset.
- `tools/scheduler/test/standing.test.ts`: AC-3, a strong standing agent
  that the plan defers still waits; and AC-5's line, where the test can give
  an agent a usable fallback (an independent one, since a standing
  definition may name no peer otherwise).
- `agents/parameters.yaml`: the description of the parameter
  quota.plan_windows only (AC-7).
- `tools/README.md`: the passage of AC-7.

The test search covered spec 013 and spec 289 by number with AC-8 and AC-4,
the importers of the quota book, and the literals `quota-defer`,
`quota-fallback`, the event kind quota.deferred and "deferred to the
window's end" in every package's tests. tools/scheduler/test/e2e-8.test.ts exercises launches
that a known limit blocks or moves, and tools/scheduler/test/reflection.test.ts
and tools/scheduler/test/e2e-event-kinds.test.ts read quota.deferred events
whose shape AC-6 keeps; none holds an assertion this spec makes false. No
test reads the description of quota.plan_windows or the new passage of
the README. tools/scheduler/ and agents/ are sensitive paths; the seven files
under them are listed above one by one, and no directory is.

## 5. Verification

- Run the named test files while implementing, then `pnpm test:affected`
  once; it prints the mode it chose and why. This spec PR is documentation
  only and runs `pnpm test:docs`.
- Mutation checks: the new tests fail if a deferral with a free peer
  returns `wait`; if the routed launch marks the once key, writes an
  in-flight entry or records `quota.deferred`; if the route for a deferral
  and for a session limit come from different code and one is changed; if a
  rescue-shaped request or one without a fallback is routed; if a limited
  peer makes the wait end at the window's end when the peer's reset is
  earlier; if a launch that a model limit moved to Opus waits while the
  peer is free; if a routed run cut by its peer's limit is postponed to any
  time but now (the backoff, or Fable's reset under a Fable limit); and if
  `fallbackWrongKind` leads to a run on the fallback.
- After deploy, from the event store and the service log of the first full
  week (the issue's measures):
  - `quota_hours` per merged issue is below 2 (6.07 for the week of
    2026-12-14, n=51).
  - Every `quota.deferred` event with cause `window` belongs to a stage
    with no usable peer at that moment: a rescue, a standing agent, a stage
    whose claim had `fallbackWrongKind`, one whose own model is not Claude,
    or one whose peers the book showed limited. Any other is a defect of this spec's build.
  - The `quota-fallback` lines with `cause: "window"` give the number of
    launches the plan moved, and the usage records of those runs their
    outcomes, beside the Claude runs of the same stages.
  - `post_merge_defects` (5 for the week of 2026-12-14) and the review
    findings per pull request do not rise. If either rises with the moved
    runs' share, that is a question about the peers themselves, which is
    the maintainer's (ADR 0003), with these figures.
  - No session-scope `quota.limit` follows from the moved launches: they
    spend nothing in the Claude window, so spec 289's measure is unaffected.

## 6. Open decisions

None.
