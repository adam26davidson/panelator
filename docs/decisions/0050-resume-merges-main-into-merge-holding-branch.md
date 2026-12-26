# ADR 0050: A resume's rebase_push merges main into a branch that holds a merge of main

Status: accepted 2026-12-26 (agent's call).
Issue: #1558.
Implemented by: [spec 504](../../specs/504-resume-merges-main-into-merge-holding-branch/spec.md).

## Context

`rebase_push` is how a chain picks up `main` before verifying again: after a
block ends (spec 060 AC-8), after the firmware gate finds the HIL workflow on
`main` and not on the branch (spec 293 AC-3), after GitHub reports a
conflict (spec 097 AC-2), and in the recovery of a refused merge (spec 352).
It calls `rebaseOntoMain`, which leaves a branch holding a merge of `main`
alone when it merges cleanly (spec 024 AC-2), and then pushes nothing. Spec
024 AC-2 gave its reason for a stage run: the diffs the gates and the review
judge are against the merge base either way. That reason does not reach a
resume whose purpose is to bring `main` into the head. Since spec 334 every
conflict fix merges `origin/main`, so the case covers every pull request
that once had a conflict.

The issue asked whether to merge `main` in on such a resume, or first to
establish from a run whether a re-run check picks up the newer `main`.

## Decision

On every `rebase_push` (all its callers), a claim that is not stacked, whose
branch holds a merge, merges cleanly and does not contain `origin/main`'s
head, gets `origin/main` merged in by spec 403's merge operation and the
merge commit pushed. The rebase before a stage, spec 403's update at the
merge step and a stacked head (specs 473, 486) are unchanged.

## Why this is the clear answer

- Waiting for evidence settles nothing. A workflow run of a `pull_request`
  event runs again on the commit it first ran on, so a re-run judges the old
  `main`, and verify reads the checks of the head. Only a new head gets
  checks against the newer `main`.
- The present behaviour has a loop with no bound: after spec 293's firmware
  gate, `rebase_push` leaves the head unchanged, the next verify finds the
  HIL workflow still missing and sends the chain to `rebase_push` again, and
  spec 293 AC-3 counts nothing on that path.
- After a block on a check that also failed on `main`, the unchanged head
  reads the same failed check, and the fix the block was meant to spare
  runs; in spec 352's recovery the unchanged head waits, then escalates.
- Merging is how the delivery system already brings `main` into a branch it
  must not linearise: spec 201 AC-3 for Children appends, spec 334 for every
  conflict fix, spec 403 at the merge step (ADR 0045). A rebase would raise
  the conflicts the earlier merge resolved, which spec 024 exists to avoid.
- The cost is one merge commit per such resume, which the pull request's
  squash merge drops.

The push is the one `rebase_push` already makes, with a lease on the head it
started from: the merge commit descends from that head, so the lease rewrites
nothing and refuses only when the branch moved meanwhile, as a plain push
would. Keeping the one push keeps one place that binds the new head, drops
the old head's session and board runs, and logs `rebase-pushed`.

A stacked head is left out because spec 486 AC-6's tree test requires
`main`'s tree to be the stack base's; a merge of `main` would break the
stack.

## Consequences

- Spec 024 AC-2, spec 060 AC-8 and spec 352 AC-2 carry marks pointing at spec
  504.
- A resumed chain on such a branch verifies a new head, so its approvals end
  as for any moved head (spec 352 AC-5), and in spec 352's recovery it spends
  a conflict round as a moved rebase does.
