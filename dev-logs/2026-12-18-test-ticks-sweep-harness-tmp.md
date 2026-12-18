# Test ticks sweep a harness temp directory (spec 292, issue #625)

Cause: a Scheduler tick under a fake clock ahead of the real one swept the run's shared TMPDIR root
(the checked temp directory, `CLAUDE_CODE_TMPDIR` or `tmpdir()`), removing other test files' fresh
`panelator-test-*` fixtures (ENOENT flakes).

Fix: the vitest global setup (`tools/scheduler/test/helpers/test-tmpdir.ts`) makes `<root>/harness-tmp`
(`HARNESS_TMP`) and sets `CLAUDE_CODE_TMPDIR` to it for the run; teardown restores the variable.

Rejected: per-world `CLAUDE_CODE_TMPDIR` (misses directly built schedulers), injecting volumes
(production change), renaming fixtures (fault returns), per-file directories (needs config changes).

AC-3 test with the assignment removed: FAIL, `expected false to be true` (the directory was removed).
With the assignment in: loop-6 passes (50 tests).

Run's value seen by test-tmpdir.test.ts: `CLAUDE_CODE_TMPDIR: /tmp/panelator-test-ooD6PI/harness-tmp`.
