# The design prompt says "Commit your work before you return a question" once

Spec 304, issue #641.

- `agents/stages/design.md` held the sentence twice since spec 029's build. The
  stand-alone copy and one blank line are removed; no other line changed.
- One new test in `tools/scheduler/test/stages.test.ts` holds `spec.md` and
  `design.md` to exactly one copy each.

Local checks of the new test, neither state committed:

- With `design.md` as on `main`: `spec` passed, `design` failed with
  `design: expected 2 to be 1`.
- With the sentence removed altogether: `spec` passed, `design` failed with
  `design: expected +0 to be 1`.

With the edit, `stages.test.ts` passed (99 of 99).
