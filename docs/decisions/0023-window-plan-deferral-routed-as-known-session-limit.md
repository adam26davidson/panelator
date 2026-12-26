# 0023. A stage the window plan defers is routed as a stage under a known session limit

Status: accepted
Date: 2026-12-19
Decided by: the spec stage of issue #1309 (delivery-system design section 3:
a decision with one clearly right answer, recorded with its reasoning).
Amends nothing in [ADR 0003](0003-opus-fallback-on-model-limit.md). Carried by
[specs/306-deferred-stage-runs-on-its-fallback/spec.md](../../specs/306-deferred-stage-runs-on-its-fallback/spec.md).

## Context

Which model a strong-tier stage runs on is the maintainer's decision
(ADR 0003). On 2026-12-17 the maintainer merged PR #1232, "Use Opus 5.5 for
reviews and fall back to OpenAI on Claude limits". Since then, on `main`, a
strong-tier Claude stage that is not independent and names
`openai/gpt-6.3-astra` or `openai/gpt-6.1-sol` as its `fallback` runs on that
peer when a limit in the quota book blocks its model, whatever the limit's
scope, and a run that a limit cuts is retried there. The driver's comment in
that PR gives the purpose: the next tick launches "the next available model
instead of waiting for Fable to reset". No document records this rule; it is
in tools/scheduler/src/quota/book.ts (`modelLimitFallback`) and the stage
definitions.

The window plan (spec 013 AC-8, tightened by specs 260 and 289) is the
scheduler's forecast of the session limit: it holds a strong-tier Claude
launch back when the window's spend, the runs in flight and the launch's own
estimate exceed the lowest recent capacity. Its branch of the launch decision
returns a wait to the window's end and consults no fallback. PR #1232 did not
touch that branch.

The service log of 2026-12-18 shows both. From 04:45Z, when two reviews met
the session limit, to 06:02Z, eighteen runs were moved to the peers and the
chains of six issues kept moving. After spec 289 merged at 07:15Z the limit
was not met again that day and no launch was moved; eighteen launches were
deferred to the window's end, and their chains waited 2.5 to 4.2 hours each
time: about 40 chain-hours in 16 hours (issue #1309).

## Decision

A launch the window plan would defer is routed as the same launch would be
under a known session-scope limit on Claude: it runs on the model that rule
gives, under that rule's conditions, and waits only when the rule gives none.
One function serves both cases.

This is not a choice of model, so it is not asked of the maintainer:

- It adds no model and no peer, and changes no stage's model, tier or
  `fallback`. Which stages may run on which OpenAI model stays exactly what
  the maintainer's stage definitions and PR #1232 say.
- The deferral is not a different situation from the limit. With
  `quota.plan_windows` off, or under the plan as it was before spec 289, the
  same launch starts, meets the session limit and runs on the same peer. The
  plan exists to keep that limit from cutting runs in flight (spec 289), not
  to choose between waiting and the peer. Agents wrote the plan's wait
  before the peers existed, and it is the wait, not the routing, that
  departs from the maintainer's rule.
- The model mix it produces is the one the rule produced on 2026-12-18
  before 07:15Z: Claude until the window is full, the peers until it resets.
  The plan's margin moves that point earlier by $1 to $7 of a $38 to $49
  window.
- It is cheap to reverse: one branch of one function, and no state.

The other readings were considered. Leaving the wait keeps about 40
chain-hours a day idle while a model the maintainer approved for exactly
this stands unused. Turning the plan off restores the routing but brings
back the cut runs that spec 289 removed. Asking the maintainer would put to
them a question their own change already answers.

## Consequences

- A strong stage with an approved peer no longer waits for a window the
  plan finds full. A rescue (which takes no non-Claude fallback: ADR 0003,
  amendment of 2026-11-17), a standing agent (none names a fallback) and a
  stage whose peers are themselves limited still wait.
- More strong-tier runs are done by the peers than on 2026-12-18 after
  07:15Z, and about as many as before it. The evidence on their quality is
  thin and mixed (issue #1309: one spec that needed three review rounds and
  a rescue, one approved at once, one review with two late findings). Spec
  306 has the first week's `post_merge_defects` and review findings per pull
  request read beside the moved runs; if they rise, whether the peers stay
  is a question for the maintainer, since that is a choice of model.
- The OpenAI subscription carries the load the wait used to absorb. When it
  meets its own limit the stages wait as before; the maintainer does not
  plan to grow that plan (delivery-system design section 6.3), and this
  decision asks for nothing there.
- ADR 0003 still says that a session limit never triggers a fallback and
  that a strong-tier stage is never moved to an OpenAI model. Those
  sentences describe `main` before PR #1232. Bringing ADR 0003 in line with
  that change is the maintainer's to do or to direct; this ADR does not
  touch it.
  (Done on 2026-12-26: ADR 0003 carries the amendment of 2026-12-17, recorded
  in [ADR 0044](0044-strong-stage-runs-on-its-openai-peer-under-a-claude-limit.md).)
