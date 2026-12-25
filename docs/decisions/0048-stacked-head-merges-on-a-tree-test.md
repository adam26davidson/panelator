# ADR 0048: A stacked head merges on a test of trees, not on containing main's head

Status: accepted 2026-12-25. Stacking itself is the maintainer's answer to
question #8076934194; the form of the test is the agent's call.
Issue: #1879.
Implemented by: the children of
[docs/designs/stacked-merge-updates.md](../designs/stacked-merge-updates.md).
Amends [ADR 0045](0045-scheduler-checks-merge-freshness.md): its rule stays
for a head that is not stacked.

## Context

ADR 0045 has the scheduler merge a pull request only on a head that contains
`main`'s head. Spec 439 then gave the updated chain the next merge, which
made merges serial. Issue #1879 asks that waiting chains be updated on the
holder's head and checked while the holder is. Merges are squash merges
(`merge_method: "squash"` in the GitHub client), so once the holder has
merged, `main`'s head is a new commit that no stacked head contains, and
`git diff origin/main...HEAD` still counts the holder's changes as the
stacked pull request's.

## Decision

A stacked head H, stacked on B, merges when the tree of `main`'s head M is
the tree of B, `git merge-tree --write-tree M H` is clean and gives the tree
of H, and the paths that differ between M and H are the paths the scope gate
judged. The rule of ADR 0045 becomes: the checks and each required review
ran on the tree that lands.

## Alternatives

- Merge the holder with a merge commit, so that a stacked head's merge base
  is B and the merge is trivially its own tree. It changes the history of
  `main` for every pull request, and the test above gives the same guarantee
  without it.
- A third commit on the stacked branch after the holder merged, to contain
  `main`. It moves the head, and approvals are bound to the reviewed head.
- Accept the stacked head whenever its base's tree is on `main`, without the
  merge. GitHub makes its own three-way merge; when that conflicts the pull
  request cannot be merged, and when it does not, only the computed tree
  shows that it is the reviewed one.

## Consequences

Two pull requests that change neighbouring lines are not stacked and merge
one after the other, as today. The scheduler compares the landed tree after
each stacked merge, since GitHub and not the scheduler makes the merge.
