# ADR 0047: A stage's claim that an issue needs no change is checked independently before the issue closes

Status: accepted 2026-12-23 (agent's call).
Issue: #987.
Implemented by: [spec 393](../../specs/393-no-change-result-closes-an-overtaken-issue/spec.md).
Amended by: [ADR 0055](0055-no-change-claim-withdraws-planned-work.md), for
the consequence on withdrawing a planned bullet or spec that is still on
`main`.

## Context

A chain ends when an implementation PR merges, when a spec PR merges a split
(spec 031 AC-9), or when the issue is abandoned after its escalation path
(delivery-system design section 4). The spec stage returns a spec, a question
or a correction, and the plan stage a plan, a gap or a wait. Neither can say
that the issue's work is no longer needed.

Issue #968 asked for one line of design text and said it should be closed
instead if another spec chose a different peer. That spec did. The spec stage
of #968 had no result for it, so the choice was a whole chain for a change
with no effect, or failing until the issue was abandoned, which leaves it
open and labelled for re-triage. The plan stage meets the same case when it
finds the work already on `main`.

Ending an issue without a change drops work that was validated. A stage that
could do that alone could also drop work that is merely hard.

How a chain ends is set by agents' specs (spec 001 section 6, spec 006
section 4). The design's statements on abandonment, on the bounds and on what
reaches the maintainer are not touched by this decision.

## Decision

The spec stage and the plan stage may return `no_change`: a claim that the
issue needs no change, on one of two grounds, with evidence named by path on
`main`.

1. The issue's own text names a condition for its closing, and the condition
   holds on `main`. The claim quotes the issue's words.
2. What the issue asks for already holds on `main`: it is there, or what it
   asks to change is gone.

The scheduler checks the claim's form mechanically (the quote is in the
issue, the paths are on `main`, named pull requests are merged, the chain has
no open pull request and no unrecorded maintainer answer). Then a new
read-only stage, `no-change-check`, an independent reviewer in the sense of
design section 6.3, reads `main` and returns `confirm` or `refuse`. Only
`confirm` closes the issue, with a comment that carries the claim, the
evidence and the check's reasoning. `refuse` returns the issue to the stage,
and a second claim on the same chain fails the run. No bound changes.

## Reasons

- The evidence is on `main`, so a reviewer with Read, Glob and Grep and no
  GitHub access can judge it. A condition that rests on an open pull request
  or an open issue is not yet true and is not a ground.
- Two narrow grounds keep the judgement about facts. Whether work is worth
  doing is not the stage's to decide.
- The check is a stage of its own. The question check judges whether a
  question belongs to the maintainer, and the review judges a diff against
  criteria; neither prompt asks what this check asks, and one prompt with two
  unrelated judgements does each worse.
- One claim per chain bounds the cost at one extra stage run and one check
  run, and keeps a stage from repeating the claim until something gives.
- The close is cheap to undo: the issue is reopened. So the maintainer is not
  asked first (design section 3 lists what reaches the maintainer, and this
  is none of the three kinds), and the comment says how to contest the close.

## Alternatives

- **The stage closes the issue itself.** Refused: the stage that would do the
  work is the one with a reason to find it unneeded.
- **Ask the maintainer each time.** Refused: it is not a section 3 question.
- **Let the issue be abandoned.** That is today's behaviour. It spends every
  bound on work nobody needs and leaves the issue open for re-triage with a
  record that says the chain failed, which is not what happened.
- **Give the claim to the question check, or to the review under a profile.**
  Both would save the new stage's wiring. Refused for the reason above on
  prompts; the review also takes a pull request, and there is none.
- **A third ground, "the change can no longer have an effect".** Covered
  where it can be read on `main` (the target of the change is gone), and
  otherwise left out: it is a judgement about the future, not a fact.

## Consequences

- The scheduler gains an agent stage, with its name in each list of stages.
- A claim on an issue whose planned bullet or spec is still on `main` is
  refused, since those documents would promise work that is not to be done.
  Withdrawing them stays a change made by a spec PR.
- Issues that wait on the closed issue are released, as when any issue
  closes.
- The design's section 4 gains one paragraph, written by spec 393's
  implementation PR and marked as an author's call citing this ADR.
