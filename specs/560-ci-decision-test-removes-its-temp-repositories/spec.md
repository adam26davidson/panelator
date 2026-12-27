# 560. The decision-step test of `ci.yml` removes its temporary repositories and output file when each call returns

Status: written 2026-12-27 for issue #1729. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks one unit of a landed spec that is built (issue #1006 is closed),
so the mark is plain and this spec's build carries out the amendment:
AC-10 of
[250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md)
(by AC-1; the test that criterion describes now removes its temporary
repositories and output file). Not a correction of a landed spec (spec
200): no landed criterion asks any test of `tools/hil/test/workflows.test.ts`
to remove what it makes in the temp directory, so the fix adds behaviour
that no landed criterion describes.
Class: bug. Domain: tooling.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design); `AGENTS.md`, section "Build output and temporary files" (what is
created outside the worktree is removed, also when the work failed; on the
scheduler's host the temporary directory is memory);
[250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md)
AC-10 (the test of the decision step and its temporary repositories);
[462-parity-test-removes-its-temp-directory](../462-parity-test-removes-its-temp-directory/spec.md)
(the same kind of leak in the web parity test, fixed by the test removing
its own directory);
[417-ci-prints-changed-paths-with-commands-stopped](../417-ci-prints-changed-paths-with-commands-stopped/spec.md)
AC-3 (its helper `step` in `tools/scheduler/test/ci-changes-step.test.ts`
already removes its two repositories and output file in a `finally`).

## 1. Goal

In `tools/hil/test/workflows.test.ts` the helper `decide` (lines 380 to 401
on `main` at 75049ae0), inside the block "the decision step's script (spec
250 AC-10)", runs the `run` of `ci.yml`'s decision step against a throwaway
repository. Every call makes two directories directly in `tmpdir()`
(`mkdtempSync(join(tmpdir(), "ci-origin-"))` and
`mkdtempSync(join(tmpdir(), "ci-work-"))`, each a git repository) and one
file beside them (``join(work, "..", `out-${Date.now()}-${Math.random()}`)``,
that is `out-<time>-<random>` directly in `tmpdir()`), and removes none of
them. The block's four tests call it 55 times in one run (27 in the first
test: two for each of the nine files of `docsFiles`, one for each of the
eight of `docsBase` and one more; 24 in the second: two for each of the
twelve files of its list `other`; three in the third and one in the
fourth).

The same file has one more helper that leaks: `name`, in the test "takes
the scene and the budget through env only, validates them and names the
check (spec 191 AC-5)", makes a directory `hil-env-<random>` in `tmpdir()`
on each of its nine calls and never removes it. The two helpers of the
block "build.sh refuses a bad PANELATOR_EXTRA_CA_FILE before any build
(spec 309 AC-1)" remove their directories (`extra-ca-leaf-<random>` and
`extra-ca-<random>`), but by a plain `rmSync` after the work, which a
throw before it skips.

A correction of the issue's premise: the file runs only under the root
vitest configuration (its package, `tools/hil/`, has no `vitest.config.*`
and no test script), whose global setup
(tools/scheduler/test/helpers/test-tmpdir.ts) points `TMPDIR` at a root of
the run's own and removes that root at teardown. So the leftovers do not
outlive a run that ends: they lie in the run's root, in memory on the
scheduler's host, for the rest of the run (the whole suite takes 15 to 30
minutes there), and a run that is killed leaves them until a later run
removes roots a day old. That is still what `AGENTS.md` asks a session not
to leave, and the issue asks that they be gone when the call returns.

After this spec each helper of the file that makes something in `tmpdir()`
removes it in a `finally` before it returns, whatever happened, and the
file has tests that fail when a call leaves anything behind.

## 2. Out of scope

- What any helper or test asserts or returns, the step's `run` and
  `ci.yml` itself.
- The names of the two repositories (`ci-origin-`, `ci-work-`) and of the
  other directories; the output file's name changes only as AC-1 says.
- The global setup, its per-run root and its removal of day-old roots; the
  scheduler's sweep and its list of names.
- Other test files that make temporary directories, among them
  `tools/scheduler/test/ci-changes-step.test.ts` (spec 417 AC-3), whose
  helpers already remove theirs in a `finally`.
- A run that is killed before a helper returns: no code of the helper runs
  then, and the run's root keeps what it made until teardown or the removal
  of day-old roots.

## 3. Acceptance criteria

- AC-1. **`decide` removes what it made, whatever happens.** Given the
  helper `decide` of the block "the decision step's script (spec 250
  AC-10)" in `tools/hil/test/workflows.test.ts`, when a call returns or
  throws (a `git` call that fails, a `change` callback that throws, the
  step's process failing, or the output file's read failing), then the two
  repositories it made (`ci-origin-<random>` and `ci-work-<random>`) and its
  output file are gone, removed recursively with `force` in a `finally`
  that encloses everything after the two `mkdtempSync` calls, and a throw
  still reaches the caller with its own error. The output file is named
  `ci-out-<unique>` (any suffix that is unique per call), directly in
  `tmpdir()`, and is written empty before the step runs, as on `main`. The
  helper's signature and its result (`{ status, output }`, the step's exit
  status and the output file's text trimmed, read before the removal) are
  as on `main`, and every existing test of the block asserts what it
  asserts on `main`.

- AC-2. **The file's other helpers remove what they make in a `finally`.**
  Given `tools/hil/test/workflows.test.ts`, then:
  - the helper `name` of the test "takes the scene and the budget through
    env only, validates them and names the check (spec 191 AC-5)" makes its
    `hil-env-<random>` directory, and removes it recursively with `force` in
    a `finally` before it returns, after reading the env file; its results
    are as on `main`;
  - in the block "build.sh refuses a bad PANELATOR_EXTRA_CA_FILE before any
    build (spec 309 AC-1)", the removal of `extra-ca-leaf-<random>` and the
    removal in the helper `attempt` of `extra-ca-<random>` are each in a
    `finally` that encloses everything after the directory's
    `mkdtempSync`; what the block reads and asserts is as on `main`;
  - every `mkdtempSync` and every file the file writes directly in
    `tmpdir()` is removed in this way; the file has no other.

- AC-3. **Tests hold it.** Given `tools/hil/test/workflows.test.ts`, then:
  - (a) the block "the decision step's script (spec 250 AC-10)" gains, after
    its existing tests, a test whose title contains `spec 560 AC-1`. It
    lists the names in `tmpdir()` that start with `ci-origin-`, `ci-work-`
    or `ci-out-`; calls `decide(docsBase, edit("specs/001-x/spec.md"))` and
    asserts its output is `docs_only=true`; calls `decide` with a `change`
    callback that throws an `Error` with a message of the test's own and
    asserts that the call throws that message; calls `decide` with a
    `baseSha` of forty hex digits that names no commit and asserts a
    non-zero status; and after each call asserts that the list of those
    names equals the one taken first.
  - (b) the file ends with a block whose title contains `spec 560 AC-3`,
    with one test that asserts that `tmpdir()` holds no name starting with
    `ci-origin-`, `ci-work-`, `ci-out-`, `hil-env-` or `extra-ca-` that was
    absent when the module loaded: the file takes that list in a top-level
    statement before its first `describe`. The assertion's message names
    the entries left. Since the tests of one file run in order (the
    suite's configuration declares no concurrent tests, as the comment of
    the root vitest configuration says), this test runs after every other
    test of the file.
  - With the helpers of `main`, (a) fails at its first comparison (the call
    leaves a `ci-origin-` and a `ci-work-` directory) and (b) fails (the
    leftovers of `decide` and of `name`); with AC-1 and AC-2 built both
    pass. No other file uses any of the five prefixes, so no file running
    beside this one in the same root can make (a) or (b) fail.

- AC-4. **Nothing else changes.** Given the implementation pull request,
  then the only file it changes is `tools/hil/test/workflows.test.ts`.

## 4. Interfaces and files

The implementation PR edits:

- `tools/hil/test/workflows.test.ts` (a sensitive path, under the HIL
  harness's directory): the `finally` removals of `decide`, `name`, the
  leaf directory and `attempt`, the output file's name (AC-1, AC-2), the
  module's first list of the temp directory and the tests (a) and (b)
  (AC-3).

It changes no other file. The global setup
(tools/scheduler/test/helpers/test-tmpdir.ts), the root vitest
configuration and tools/scheduler/test/ci-changes-step.test.ts are read for
this spec and stay unchanged.

The tests that pin the change, searched for in every test file and test
directory of the repository by the spec number 250, by the file's name and
by the five prefixes: the tests of spec 250 AC-10, spec 191 AC-5 and spec
309 AC-1 are all in `tools/hil/test/workflows.test.ts` itself, and keep
their assertions (AC-1, AC-2); tools/test-affected/test/select.test.ts
names the file only as data of the selection and needs no change; no other
test asserts what the helpers leave in the temp directory or the name of
the output file.

This spec's own PR adds this file, its bullet in the parent's Children
section and the mark on spec 250 AC-10.

## 5. Verification

- AC-3's tests (a) and (b) are in `tools/hil/test/workflows.test.ts`, which
  `pnpm test` runs, which `pnpm test:affected` selects for a diff of that
  file, and which CI's required `test` check carries on the implementation
  pull request. (a) holds AC-1 for a call that returns, a call whose
  `change` throws and a call whose step fails; (b) holds AC-1 and AC-2 for
  every call the file makes in a run.
- The review checks by reading the file at the pull request's head that
  each removal of AC-1 and AC-2 sits in a `finally` enclosing everything
  after its `mkdtempSync`, is recursive with `force`, and comes after the
  reads that make the helper's result; that the output file is named
  `ci-out-<unique>` in `tmpdir()`; that (a) and (b) are as AC-3 says; and,
  in the diff, that no existing assertion, title or result changed.
- The review checks AC-4 on the list of changed files it is handed.
- For the implement stage, reported in the pull request's description and
  read by the review as a claim (no criterion rests on it alone): with (a)
  and (b) written and the helpers of `main`,
  `pnpm exec vitest run tools/hil/test/workflows.test.ts -t "spec 560"` from
  the repository root fails both tests; after the change it passes both.

## 6. Open decisions

None.
