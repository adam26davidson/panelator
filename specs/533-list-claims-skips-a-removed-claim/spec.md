# 533. `listClaims` skips a claim file removed between the directory read and the file read

Status: written 2026-12-27 from the delivery-system design for issue #1611;
specs derived from that design need no maintainer approval (design section
11). It marks no earlier spec: no criterion of spec 001, 006 or 034 says what
`listClaims` does when a claim file it listed is gone before it reads it.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 (a bug spec hangs directly off a top design) and section 4
(agents resolve their own blockers; a flaw the filer records is fixed
through an ordinary spec); [001-scheduler-core](../001-scheduler-core/spec.md)
(the claims directory, one `<issue>.json` per live chain);
[439-updated-chain-holds-next-merge](../439-updated-chain-holds-next-merge/spec.md) AC-2 (`otherClaims` in
`tools/scheduler/src/chain/driver.ts` already skips a claim file that
disappears between the listing and the read).

## 1. Goal

`listClaims` (`tools/scheduler/src/state/claims.ts`) reads the claims
directory with `readdir`, keeps the names `<n>.json`, and then reads each
file in turn with `readFile`. The tick and the drives in
`tools/scheduler/src/service/loop.ts`, the driver in
`tools/scheduler/src/chain/driver.ts` and the quota book in
`tools/scheduler/src/quota/book.ts` call it while other drives run
concurrently in the same process, and a drive whose chain ends calls
`removeClaim`, which unlinks `<n>.json`. When that unlink falls between
`listClaims`'s `readdir` and its `readFile` of that name, the `readFile`
rejects with `ENOENT` and `listClaims` passes the rejection on, so a tick
or a drive fails on a claim that has just ended. `readClaim` in the same file
already reads `ENOENT` as no claim, and `otherClaims` in the driver (spec 439
AC-2) already skips a file that has gone; `listClaims` does neither. The
implement run `1537-implement-1-20261223T032249-fallback` saw it: one test of
`tools/scheduler/test/pipeline-priority-integration.test.ts` failed with
`ENOENT` opening `.../state/claims/7.json` while issue 7's chain ended, and
the same file alone passed. That test file's own `claimsNow` helper retries
`listClaims` up to 21 times for this reason; the scheduler's calls have no
such guard.

`writeClaim` writes `<n>.json.tmp` and renames it over `<n>.json`, which is
atomic, and the `<n>.json.tmp` name does not pass the filter, so a removal is
the only way a listed claim file can be missing when it is read.

The fix: `listClaims` skips a listed file whose read rejects with `ENOENT`,
as `readClaim` does, and returns the other claims, sorted by issue as today.
A claim removed in that window has ended, so leaving it out is the same
answer a call made a moment later gives.

## 2. Out of scope

- Any read error other than `ENOENT` (`EACCES`, `EIO`, `EISDIR`, ...) and any
  claim file whose text does not parse: unchanged, `listClaims` rejects with
  that error as today. Skipping those would hide a live chain's claim from
  the tick.
- The claims directory itself missing: unchanged, the `readdir` rejection is
  passed on; `ensureStateDirs` creates the directory at start.
- `readClaim`, `writeClaim`, `removeClaim`, `touchClaim` and the parsing of a
  claim: unchanged.
- The callers of `listClaims` and what each does with a rejection: unchanged;
  after this spec a concurrent removal no longer produces one.
- `otherClaims` in `tools/scheduler/src/chain/driver.ts` and the claim reads
  in `tools/scheduler/src/runner/build-space.ts`, which already tolerate a
  missing file: unchanged.
- The `claimsNow` retry helper in
  `tools/scheduler/test/pipeline-priority-integration.test.ts`: unchanged. It
  stays correct after the fix, and removing it is not needed to fix the flaw.

## 3. Acceptance criteria

AC-1. **A listed file that has gone is skipped.** Given a claims directory
holding valid claims `3.json` and `7.json` and an entry `5.json` that
`readdir` lists but whose `readFile` rejects with `ENOENT` (in the test, a
symbolic link `5.json` to a path that does not exist), when `listClaims` is
called, then it resolves, without rejecting, to the claims of issues 3 and 7,
in that order, each equal to what `readClaim` returns for it.

AC-2. **Other read errors still reject.** Given a claims directory holding a
valid claim `3.json` and an entry `5.json` that is a directory (so its
`readFile` rejects with `EISDIR`), when `listClaims` is called, then it
rejects with an error whose `code` is `EISDIR`. Given instead a `5.json`
whose text is not JSON, `listClaims` rejects as it does on `main` (with the
`JSON.parse` error).

AC-3. **Nothing else changes.** Given a claims directory with no entry
missing, `listClaims` returns what it returns on `main`: every `<n>.json`
claim, normalized as today, sorted by issue, and no `<n>.json.tmp` file. The
existing tests of `listClaims` in `tools/scheduler/test/state.test.ts` pass
unchanged.

## 4. Interfaces and files

tools/scheduler/ is a sensitive path; the implementation changes only the two
files below, both under it.

- `tools/scheduler/src/state/claims.ts`: `listClaims` catches a `readFile`
  rejection whose `code` is `ENOENT` and skips that name; every other
  rejection, and every parse error, is passed on as today. Its signature
  (`listClaims(p: StatePaths): Promise<Claim[]>`) and its sorting stay as
  they are.
- `tools/scheduler/test/state.test.ts`: gains the tests of AC-1 and AC-2,
  in fresh temporary state directories made by the file's `fresh()` helper.
  The test of AC-1 creates the dangling link with `symlinkSync` from
  `node:fs`, which the file's import line gains.

The searches for tests that pin `listClaims` (its name across
`tools/`, `web/` and `agents/` test files, and the literals `ENOENT` and
`rejects` beside it) found no assertion that `listClaims` rejects on a
missing file; the existing assertions in
tools/scheduler/test/state.test.ts stay true, and the `claimsNow` helper
in tools/scheduler/test/pipeline-priority-integration.test.ts needs no
change. No persistent data store is added, moved or reclassified.

## 5. Verification

- The tests of AC-1 and AC-2 in `tools/scheduler/test/state.test.ts`, run
  by `pnpm test` and so by CI's required `test` check. The AC-1 test fails on
  `main` (the call rejects with `ENOENT`) and passes after the change; the
  AC-2 tests pass on both. The implement stage runs the AC-1 test on the
  unchanged `claims.ts` once and reports the failure in the pull request's
  description; the review reads that as a claim, and the test itself holds
  the criterion.
- AC-3: the existing `listClaims` tests in `tools/scheduler/test/state.test.ts`
  pass unchanged in the same run.
- The review checks by reading the list of changed files that the
  implementation changes only `tools/scheduler/src/state/claims.ts` and
  `tools/scheduler/test/state.test.ts`, and reads in the diff that
  `listClaims` skips only `ENOENT`.

## 6. Open decisions

None.
