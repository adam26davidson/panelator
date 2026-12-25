# 469. Waiting chains are stacked on the head that holds the next merge (split)

Issue #1879 asks that the approved chains waiting behind spec 439's merge
hold be updated on top of the holder's head and verified and reviewed while
the holder is. The maintainer's answer to question #8076934194 allows it,
with reviews scoped as after an update from `main`. It is four pieces of
work that can each be built and reviewed alone, so this directory holds no
`spec.md`; its number is not reused.

- Design: [docs/designs/stacked-merge-updates.md](../../docs/designs/stacked-merge-updates.md),
  which splits the work into four children.
- Decision: [ADR 0048](../../docs/decisions/0048-stacked-head-merges-on-a-tree-test.md),
  the test by which a stacked head is as fresh as `main`.
- The answer is recorded in
  [docs/delivery-system-design.md](../../docs/delivery-system-design.md)
  section 6.3 and in [docs/design-tree.md](../../docs/design-tree.md) as L4.
- Children: `stacked-head-own-patch`; then `review-after-stacked-update`
  and `broken-stack-restores-approved-head`; then
  `waiting-chain-stacks-on-holder`, which waits for all three.

The scheduler files one issue per planned child when the design merges and
closes issue #1879; the work continues in those issues. The first three
children change nothing a chain does until the fourth creates the first
stack.
