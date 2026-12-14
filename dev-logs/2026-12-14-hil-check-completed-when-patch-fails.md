# 2026-12-14: a `hil` check run is completed even when the completing request fails (spec 258, issue #512)

- AC-1: `completeCheck` (`tools/hil/src/check.ts`) retries a thrown `fetch`, a 429 and a 5xx after 5, 15 and 45 s on `CheckApi.sleep` (the CLI's clock), four requests at most. It throws a `CheckError` carrying `status` and the first 300 characters of the body. `createCheck` is unchanged.
- AC-2: `fitResult` and `OUTPUT_LIMIT` in `result.ts` cut the log in 1,024-byte steps from 32,768, then fall back to the harness failure; `fitSummary` cuts `output.summary` at a line and adds `… <k> more tests`. `harnessFailure` moved into `result.ts` (it takes the board).
- AC-3, AC-4: `run` and `complete-failed` rewrite the state file with `completed: true` after a completed request; `complete-failed` returns 0 at once when it is set. A failed `run` prints `hil: the check run was not completed: <error>` and exits 1.
- AC-5 to AC-7: `complete-failed` completes from a valid written result (exit 0), else with the harness failure (exit 1); a 4xx other than 429 on the result is answered with `GitHub refused the result: <status> <body>`.
- AC-8: the workflow step is renamed `Complete the check unless the harness did`; `workflows.test.ts` checks the name.
- A decision of mine: a state file written by `start` is extended in place (`{...old, completed: true}`), so `id`, `name` and `sha` keep their values.

## Verification

The quoted output is the harness's own vitest run (`npx vitest run tools/hil`). The repo-root `pnpm test` is not recorded here: it did not finish on this host (see below), so it is stated as not run to completion and left to CI's `test` check.

`npx vitest run tools/hil` (all of the harness's tests, including the new ones):

```
 Test Files  15 passed (15)
      Tests  420 passed (420)
```

The full `pnpm test` from the repo root did not finish on this host: two runs were stopped by their time limits, and a third (stopped by hand before the deadline) showed timeouts of 30 s to 60 s in `tools/scheduler/test` tick tests (for example "spec 239 AC-2", "spec 025 AC-12 to AC-15"), which this change does not touch. The host was loaded by other suites (AGENTS.md names #359 and #360). The suite's result is left to CI's `test` check.
