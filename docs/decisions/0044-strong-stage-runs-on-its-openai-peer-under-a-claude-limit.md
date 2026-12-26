# 0044. A strong-tier stage with an approved OpenAI peer runs on it under a Claude limit: the rule of PR #1232, recorded

Status: accepted
Date: 2026-12-26 (the record); the rule dates from 2026-12-17
Decided by: the maintainer, by pull request #1232 ("Use Opus 5.5 for reviews
and fall back to OpenAI on Claude limits"), which the maintainer wrote and
merged on 2026-12-17. Recorded by the spec stage of issue #1501 (delivery-system
design section 3: what remained was a record with one clearly right content).
Amends [ADR 0003](0003-opus-fallback-on-model-limit.md): the second bullet of
its decision ("A limit shared by all Claude models (session, weekly) never
triggers this. The stage waits for the reset as before.") and its second
consequence ("a strong-tier stage is still never moved to an OpenAI model
because of a Claude limit"). Carried by
[specs/491-strong-stage-openai-peer-under-claude-limit/spec.md](../../specs/491-strong-stage-openai-peer-under-claude-limit/spec.md).

## Context

ADR 0003 records the maintainer's decision of 2026-10-29: a strong-tier stage
whose own Claude model alone is limited runs on the next-best Claude model, a
limit shared by all Claude models never moves it, and it is never moved to an
OpenAI model.

On 2026-12-17 the maintainer merged PR #1232 by hand. Its description, in the
maintainer's words:

> Use Opus 5.5 for review and keep planning, design and spec on Fable.
>
> - Planning and design prefer GPT-6.3 Astra when Fable hits quota, then Opus
>   5.5 if Claude is available. Sol 6.1 remains the final fallback.
> - Spec prefers Opus on Fable-only limits and can use Sol. Review can also
>   use Sol.
> - Shared Claude limits skip Opus. The quota book tracks model availability.
>   A second quota failure can advance to the next available model on the next
>   tick, preserving the in-run retry cap.
> - Rescue and standing agents keep their existing policies.

A manual pull request gets no review stage and writes no ADR (`AGENTS.md`,
"Manual work beside the scheduler"), so the rule reached `main` in
tools/scheduler/src/quota/book.ts (`modelLimitFallback`),
tools/scheduler/src/stages/definition.ts and the stage definitions under
agents/stages/, and in no document. ADR 0003, spec 013 AC-9 and spec 001 AC-25
went on saying what held before it. ADR 0023 (2026-12-19) built on the rule,
noted the two stale sentences and left them alone. Issue #1501 reports that an
agent reading one of the three texts is told the opposite of what `main` does
and may report the code as a violation.

## Decision

The rule the maintainer put on `main` with PR #1232 is the rule. This ADR
writes it down; it adds nothing to it and takes nothing from it.

- A strong-tier Claude stage that is not independent may name one of two
  OpenAI models as its `fallback`, its *peer*: `openai/gpt-6.3-astra` (Astra)
  or `openai/gpt-6.1-sol` (Sol). No other fallback is accepted on such a
  stage. Which stage names which peer is set in the stage definitions and is
  the maintainer's: on 2026-12-26 plan and design name Astra, spec and review
  name Sol, and review's own model is `claude-opus-5-5`.
- When a limit blocks such a stage's model, the stage runs on the first of
  these that is not itself limited, instead of waiting for the reset: Astra,
  when Astra is its peer; the Claude fallback model of ADR 0003
  (`quota.model_limit_fallback_model`), only when the limit is on the stage's
  own model alone; Sol.
- So a limit shared by all Claude models (session, weekly) does move such a
  stage: to its peer, never to another Claude model ("Shared Claude limits
  skip Opus"). This replaces ADR 0003's "never triggers this".
- So a strong-tier stage is moved to an OpenAI model because of a Claude
  limit. This replaces ADR 0003's second consequence. What stays of spec 001
  AC-25's rule is that the move goes only to a model the maintainer approved
  for it by name, and to no other.
- The move happens up front when the limit is already in the quota book, as
  the one retry capped by `retry_cost_limit_usd` when a run meets the limit,
  and at the next tick when that run had spent more than the cap.
- A rescue and a standing agent keep ADR 0003 as amended on 2026-11-17: the
  Claude fallback model under a limit on their own model alone, and a wait
  under a shared limit. Neither takes an OpenAI peer.
- Everything else in ADR 0003 stands: the Claude fallback under a model-only
  limit, its two parameters, the `quota-fallback` log line and the usage
  record that names the model a run used.

Spec 491 gives the rule as acceptance criteria, with the order of the models
case by case.

## Why this is recorded and not asked

Issue #1501 came with a question for the maintainer and two options: amend
ADR 0003 to describe what `main` does, or keep ADR 0003 and change the code
back. The spec stage read PR #1232 before sending it.

- The second option is no open choice. The code is not a drift from the
  maintainer's decision: it is the maintainer's later decision, written and
  merged by the maintainer, with the rule stated in the pull request's own
  description. Changing it back would undo that, and with it spec 306 and
  ADR 0023, which route a full window by the same rule, and the eighteen
  moved runs of 2026-12-18 that kept six chains going.
- The first option needs no choice of the maintainer either. The content of
  the amendment is fixed by the pull request's description and by the code;
  nothing in it is a model, a tier or a stage's peer picked by an agent.
- ADR 0023 says that bringing ADR 0003 in line "is the maintainer's to do or
  to direct". That sentence is an agent's caution, written without the pull
  request's description in hand. It guards against an agent changing which
  model does strong-tier work. This record changes no such thing, and it
  leaves every sentence of ADR 0003 in place: the two stale sentences get a
  note beside them and the ADR gets a dated amendment that points here.
- ADR 0003 is not one of the protected statements (the delivery-system
  design's, the product spec's and the design tree's), so no gate asks for a
  maintainer answer to add a pointer to it.

If the maintainer reads this record and finds the rule put differently from
what they meant, the correction is theirs to give, and it is cheap: this file
and one section of ADR 0003.

## Consequences

- ADR 0003 carries the amendment of 2026-12-17 and a note at each of the two
  sentences it replaces. Spec 013 AC-9 and spec 001 AC-25 carry marks that
  point to spec 491. An agent that reads any of the three is sent to the
  current rule.
- The last consequence of ADR 0023 is done.
- Which model a strong-tier stage runs on stays the maintainer's decision. A
  new peer, another stage given a peer, a peer for a rescue or a standing
  agent, or a change in the order of the models is a question for the
  maintainer, as before.
- The evidence on the quality of the peers' strong-tier work is still thin
  (ADR 0023, consequences). Nothing here settles it.
