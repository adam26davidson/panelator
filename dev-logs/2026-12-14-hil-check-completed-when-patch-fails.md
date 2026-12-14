# 2026-12-14: a `hil` check run is completed even when the completing request fails (spec 258, issue #512)

- AC-1: `completeCheck` (`tools/hil/src/check.ts`) retries a thrown `fetch`, a 429 and a 5xx after 5, 15 and 45 s on `CheckApi.sleep` (the CLI's clock), four requests at most. It throws a `CheckError` carrying `status` and the first 300 characters of the body. `createCheck` is unchanged.
- AC-2: `fitResult` and `OUTPUT_LIMIT` in `result.ts` cut the log in 1,024-byte steps from 32,768, then fall back to the harness failure; `fitSummary` cuts `output.summary` at a line and adds `… <k> more tests`. `harnessFailure` moved into `result.ts` (it takes the board).
- AC-3, AC-4: `run` and `complete-failed` rewrite the state file with `completed: true` after a completed request; `complete-failed` returns 0 at once when it is set. A failed `run` prints `hil: the check run was not completed: <error>` and exits 1.
- AC-5 to AC-7: `complete-failed` completes from a valid written result (exit 0), else with the harness failure (exit 1); a 4xx other than 429 on the result is answered with `GitHub refused the result: <status> <body>`.
- AC-8: the workflow step is renamed `Complete the check unless the harness did`; `workflows.test.ts` checks the name.
- A decision of mine: a state file written by `start` is extended in place (`{...old, completed: true}`), so `id`, `name` and `sha` keep their values.

## Verification

Two runs are recorded. The code of spec 258 was already on main (PR #1125); this branch changes only this dev-log.

Earlier run, `npx vitest run tools/hil` (all of the harness's tests, including the new ones):

```
 Test Files  15 passed (15)
      Tests  420 passed (420)
```

This run, `pnpm test` from the repo root (exit code 1, 1943 s), printed these summary lines:

```
 Test Files  8 passed (8)
      Tests  120 passed (120)
 Test Files  7 failed | 141 passed (148)
      Tests  12 failed | 3354 passed (3366)
 ELIFECYCLE  Test failed. See above for more details.
```

The 12 failures printed were: ten tests in `tools/scheduler/test` (`loop-3`, `loop-5`, `loop-6`, `loop-spec-162`, `loop-spec-195`, `standing-wakes`), each ending with `Error: Test timed out in 30000ms.` or `60000ms.` or `Error: tick hung`; and `web/checks.test.ts > the web package (spec 112) > e2e` (`AssertionError: http proxy error: /api/v0/account`, `[WebServer] Error: connect ECONNREFUSED 127.0.0.1:8080`). None is in `tools/hil`, which this change does not touch. Other suites ran on the host at the same time (AGENTS.md names #359 and #360). The root suite therefore did not pass on this host; its result is left to CI's `test` check, which this run did not read.
