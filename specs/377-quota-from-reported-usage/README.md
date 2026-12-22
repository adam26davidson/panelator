# 377. Quota is planned from the usage the providers report (split)

Issue #1529 asks that the scheduler plan quota from the usage Claude and
OpenAI really report: Claude's utilisation as the measure of the window
plan, a probe that refreshes it while a limit is recorded, and OpenAI's
usage read through Codex. The issue says this may be more than one PR and
that the OpenAI part does not depend on the Claude part. The three pieces
share no code path, so this directory holds no `spec.md`; its number is not
reused.

- Design: [docs/designs/quota-from-reported-usage.md](../../docs/designs/quota-from-reported-usage.md),
  which records the maintainer's direction of 2026-12-22, keeps the dollar
  book as the fallback, and splits the work into three children.
- Children: `claude-window-plan-measures-reported-utilisation`, then
  `claude-usage-probe-while-limited`; and, independent of both,
  `openai-usage-read-through-codex`.

The scheduler files one issue per planned child when the design merges
(spec 031) and closes issue #1529; the work continues in those issues.
`quota.plan_windows` stays off until the first child is built, and the
maintainer turns it back on.
