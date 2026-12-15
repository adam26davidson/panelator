# 277. Strong-tier spend per merged issue (split)

Issue #1176 asked for a measurement of what each stage and model used of each
session window on 2026-12-14, and then for cuts in strong-tier spend per
merged issue in four places: the re-review, the plan run of a small fix, the
window plan and the rescue ladder. Each of the four changes a different part
of the scheduler and amends different landed specs, so this directory holds
no `spec.md`; its number is not reused.

- Design: [docs/designs/strong-tier-spend-per-merged-issue.md](../../docs/designs/strong-tier-spend-per-merged-issue.md).
  Its section 2 is the measurement, section 3 says why no tier change is
  asked for, and section 4 names the four parts.
- Children, in any order: `re-review-judges-only-what-the-diff-touches`,
  `plan-of-a-small-spec-reads-only-its-files`, `window-plan-keeps-a-margin`,
  `no-fix-or-rescue-for-a-check-failing-on-main`.

The scheduler files one issue per planned child when the design merges
(spec 031) and closes issue #1176; the work continues in those issues.
