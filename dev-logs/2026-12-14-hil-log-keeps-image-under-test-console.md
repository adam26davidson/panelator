# Spec 262: the HIL result's log keeps the image under test's console (issue #878)

Built `specs/262-hil-log-keeps-image-under-test-console/spec.md`.

- `tools/hil/src/result.ts`: `cutLog` keeps, when a `--- hil: console of <sha> ---` line exists and the log is over
  the limit, the marker and following whole lines up to 3/8 of the limit, a `--- hil: log cut ---` line and the tail.
  Without a marker it is the old tail cut. Exports `RESTORE_LOG_LIMIT` (8192), `consoleMarker`, `CUT_LINE`,
  `restoredLine`, `restoreFailedLine` and `tailCut`.
- `tools/hil/src/run.ts`: `flashing` writes the marker once, before the first `reset: true` open after a successful
  flash. `flashBack` runs `restoreLastGood` with a log of its own; success adds one line naming the commit, failure
  adds a header and the restore's tail (at most 8 KiB).
- Tests: `pure.test.ts` (cut cases, re-cut, `fitResult`) and `run.test.ts` (AC-1, 2, 4, 5, marker once, no marker on
  failed flash, main run, soak run).

`pnpm test` result is in the PR description.
