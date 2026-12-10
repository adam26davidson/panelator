# 213. The plan stage can make its issue wait for other issues (split)

Issue #464 asked for a `waiting` result of the plan stage that parks the issue
until other issues' work is on `main`, and asked that a spec amending more
than two landed specs be split. The one spec amended four (specs 001, 006,
060 and 077), so this directory holds no `spec.md`; its number is not reused.

- Design: [docs/designs/plan-waits-for-predecessor-issues.md](../../docs/designs/plan-waits-for-predecessor-issues.md),
  which gives the choice of the chain's own block over the `blocked` label and
  splits the work into two children, each amending two landed specs.
- Children, in build order: `chain-blocks-on-issues`, then
  `plan-waiting-result`.

The single spec's last text is in git history at commit `da5f828`
(`specs/213-plan-waits-for-predecessor-issues/spec.md`); the children's specs
may start from it. The scheduler files one issue per planned child when the
design merges (spec 031) and closes issue #464; the work continues in those
issues.
