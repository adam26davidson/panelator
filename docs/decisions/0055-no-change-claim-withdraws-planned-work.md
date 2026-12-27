# ADR 0055: A no-change claim whose only gap is planned work on `main` withdraws it in a spec PR and is checked again

Status: accepted 2026-12-27 (agent's call).
Issue: #1642.
Amends: [ADR 0047](0047-no-change-claim-is-checked-before-it-closes.md), its
consequence that withdrawing a planned bullet or spec "stays a change made by
a spec PR".
Implemented by: [spec 541](../../specs/541-no-change-claim-withdraws-planned-work/spec.md).

## Context

ADR 0047 and spec 393 let the spec and plan stages claim that an issue needs
no change, and have an independent check confirm the claim before the issue
closes. The check refuses a claim while a design's `## Children` still plans
the work under the issue, since `main` would then promise work that is not to
be done, and left the withdrawal of that bullet to a spec PR.

No chain can carry such a PR to an end. A spec PR that only withdraws a bullet
holds neither a spec nor a split, so the spec-track scope gate refuses it
(it needs a `Spec:` line and a spec's `Parent:`), and if it merged,
`specMerged` would send the issue round the spec stage again as an
escalation. A stage that claims first is refused because of the bullet, and
the chain allows one refusal, so after the withdrawal it can only write a spec
for unneeded work or be abandoned. Most product issues are filed from planned
bullets, so this is the common case.

## Decision

The claim comes first and is checked together with the withdrawal:

1. The check gains a third verdict, `withdraw`, for a claim of which
   everything holds except that a bullet on `main` still plans the work.
2. The chain then runs the spec stage in a `withdraw` mode, which opens a spec
   PR that removes those bullets (and the spec of a withdrawn file bullet) and
   nothing more. The PR has its own scope rule, a review criterion of its own,
   and the spec track's verify, fixes and bounds.
3. Once that PR merges, the check runs again on the same claim against the new
   `main`. Its `confirm` closes the issue; its refusal returns the chain to the
   spec stage in write mode, and counts as the chain's one refusal.

## Alternatives

- **Withdraw first, then claim.** Make a withdrawal-only PR end its chain at
  the merge, or route it to the stage for a claim. Refused: the withdrawal
  would merge before anyone independent has judged that the work is unneeded,
  so a wrong judgement removes planned work from `main` and the refused claim
  then leaves no way to put it back in the same chain.
- **A merged withdrawal closes the issue by itself.** Refused: it breaks
  spec 393 AC-7, which allows the close only after a confirmed check.
- **The check confirms and the close withdraws the bullet.** The scheduler
  would edit the design itself on confirm. Refused: every change to a design
  on `main` is a reviewed PR, and a scheduler commit would skip the review and
  the required checks.
- **Reset the refusal after a withdrawal.** Keep the refusal of condition 4
  and let the chain claim again once the withdrawal merges. Refused: it needs
  the stage to know that the refusal was for the bullet alone, which the
  refusal does not say, and it makes the once-per-chain rule depend on the
  reason; a verdict of its own says it plainly.

## Consequences

- The check's result, the spec result and the spec modes each gain one value,
  and the spec review criteria gain criterion 16.
- An issue whose only remaining change is a planned bullet ends with two check
  runs and one small spec PR, which is the cost of keeping both rules: no
  close without a confirmed check, and no promise on `main` of work that will
  not be done.
- A withdrawal-only spec PR made outside the `withdraw` mode is still no way
  to end an issue; the prompts tell the stages to claim instead.
- The design's section 4 paragraph on an issue that needs no change gains one
  sentence, written by spec 541's implementation PR and marked as an author's
  call citing this ADR and ADR 0047.
