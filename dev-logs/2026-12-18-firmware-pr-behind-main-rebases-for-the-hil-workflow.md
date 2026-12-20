# A firmware PR behind main's HIL workflow is rebased, not blocked (spec 293, issue #626)

Change: `boardGate` reads `origin/main` once. When the PR head lacks the workflow and main's head has it and the
merge base lacks it, it returns `{ behind: "workflow" }`. `verifyEvent` logs `hil-workflow-behind` and returns a
`checks` event with `firmwareBehind`. `verifyChecks` notes the history line and returns `rebase_push` then `verify`.
A main without the file, a PR that removes it, or an unplaceable merge base still block as spec 070 AC-3 says.
`tools/README.md` states it.

Tests: driver (rebased and then review; removal blocks; conflict leaves `rebase_conflict`), machine, and the
recorded firmware chain (merges, one `hil-workflow-behind`, no blocked record).

First driver test against main's gate (before the change): the rebased-onto-main test failed with
`expected 'blocked' to be 'verify'`; the conflict test failed with `expected undefined to match object { type: 'rebase_conflict' }`.
After the change all 17 tests of firmware-driver.test.ts pass.

Live check: `<state>/blocked/` is empty on 2026-12-18, so no gate record holds a `main_sha` that has the workflow.
