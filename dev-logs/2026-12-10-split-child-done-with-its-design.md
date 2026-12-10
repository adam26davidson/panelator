# 2026-12-10: a split child is done with its sub-design (spec 209, issue #460)

`tools/scheduler/src/children/done.ts` adds `childJudge`, the one judgement of
*done* that the children scan (`after:` at filing, at the spec 078 repair and at
unblocking) and `designTreeReport` now share.

## Decisions

- **The issue-to-design index.** It covers only file bullets whose path matches
  `docs/designs/<name>.md` and that carry `issue #<n>`. A planned child or a
  spec file child whose issue is closed-done is still not done while a design
  indexed by that number is not done. This is how the planned bullet a split
  left in place (marker issue #10) follows the sub-design.
- **Memo and cycles.** Each design is judged once per `childJudge` call. A
  design met again while it is being judged returns not done without being
  memoised. Every design on that cycle is then not done, which is the only
  consistent answer, so memoising the others is safe.
- **Labels.** A reference's label is still `#<n>` from the sibling's recorded
  issue: the marker issue for a planned sibling, or the bullet's `issue #<n>`
  for a file sibling. The fixture's comment therefore names `#10`, the closed
  split issue, as spec 209 AC-2 asks, while the block lasts until `x` and `y`
  are done.
- **Unknown references.** An `after:` that names no sibling still logs
  `child-after-unknown` with the reference and counts as done, as before.
  `unknown` adds the nested spec children with no issue, logged only when
  filing.
- **The import cycle.** `done.ts` imports `TOP_DESIGNS` from
  `gates/design-tree.ts`, which imports `childJudge`. Both are used only at
  call time, so the ESM cycle resolves. The typecheck and the tests load both
  orders.

## Fixture

`tools/scheduler/test/fixtures/children/split/` is a valid design tree (the
check passes over it in `children-done.test.ts`). Helpers are in
`test/helpers/split-tree.ts`. The nested design `T`, the cycle and the spec
file children are built in memory in the tests that need them.

## Verification

The completion run verified the committed implementation from the repository root:

- `pnpm -F @panelator/scheduler typecheck` exited 0:
  ```text
  > tsc --noEmit -p tsconfig.json
  ```
- `pnpm test` exited 0:
  ```text
   Test Files  131 passed (131)
        Tests  2909 passed (2909)
     Start at  08:36:10
     Duration  425.95s
  ```
