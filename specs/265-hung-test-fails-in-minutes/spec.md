# 265. A hung test fails in minutes: nextest ends a backend test after five minutes, every CI job has a time limit, and the relay binary test bounds its waits

Status: written 2026-12-14 for issue #527. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks one unit of one landed spec, which is built (its issue #1006 is
closed), so the mark is plain and this spec's build carries out the
amendment: AC-2 of
[250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md)
(by AC-3), which says the six jobs' other keys are exactly as they were.
Not a correction of a landed spec (spec 200): no criterion of
[111-backend-workspace-and-relay-stub](../111-backend-workspace-and-relay-stub/spec.md),
[217-backend-screen-store-and-relay](../217-backend-screen-store-and-relay/spec.md),
[244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md)
or spec 250 asks for a time limit on a test, a job or a spawned binary, and
spec 244 section 2 left the job timeout to this issue.
Class: tooling. Domain: ci.
Parent: docs/delivery-system-design.md
Derives from: [charter](../../docs/charter.md) ("so that no human action is
needed for any activity other than high-level product direction or design
decisions": a check that hangs for hours stalls every chain that waits on
it); [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain waits for the required checks in verify, and a failed
check goes to the fix stage) and section 10 ("Small work skips layers": a
tooling spec hangs directly off a top design); `agents/scheduler.yaml`'s
`required_checks: [test]` (the one required check, unchanged here);
[244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md)
(the jobs, and AC-13: verify reads the log of the failed job, `cancelled`
and `timed_out` included) and
[250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md)
(the gate `test` and its two good patterns);
[111-backend-workspace-and-relay-stub](../111-backend-workspace-and-relay-stub/spec.md)
AC-17 (the relay crate's tests of the built binary).

## 1. Goal

Nothing bounds a backend test that hangs, so one would hold the required
`test` check pending until GitHub's default job limit of six hours, on
every pull request that hits it, while the chain sits in verify. Issue #527
found three gaps, each confirmed on `main` on 2026-12-14:

1. `backend/` has no `.config/nextest.toml`, and `backend/check.sh` runs
   `cargo nextest run --workspace --locked` with no time flags, so nextest
   waits on a test without end.
2. No job of `.github/workflows/ci.yml` has `timeout-minutes`. The gate
   `test` needs every other job, so a job that hangs holds it.
3. In `backend/crates/relay/tests/binary.rs` the test
   `every_stdout_line_is_an_event_and_secrets_stay_out_of_the_streams`
   reads its first stdout line with `read_line` and waits for the exit with
   `wait_with_output`, both without bound, and a failed assertion leaves its
   child running. The file's other tests go through `run` (20 s, then kill)
   or `Stub` (20 s per line, kill on drop).

After this change a hung backend test fails the run in five minutes and
names itself; any job that hangs for another reason ends at its own limit;
and the relay test fails in 20 s with a message saying which wait ran out.
The two outer bounds nest: a hung backend test ends at 5 minutes, well
inside the `backend` job's 45, so the log the fix stage reads names the
test rather than just a cancelled job.

**The per-test bound.** nextest reads `.config/nextest.toml` under the
workspace root (`backend/`, whose `Cargo.toml` is the workspace) with no
flag, so `backend/check.sh` and a developer's `cargo nextest run` both get
it and the script does not change. `slow-timeout = { period = "60s",
terminate-after = 5, grace-period = "10s" }` reports a test as `SLOW` each
60 s and ends it after 300 s: SIGTERM to the test's process group, SIGKILL
10 s later. Checked on 2026-12-14 with the pinned cargo-nextest 0.9.152 in a
scratch crate whose test spawned `sleep 300` and then slept: with the same
keys at `period = "2s"`, `terminate-after = 2`, nextest reported the test
`TIMEOUT` after 4.0 s, failed the run, and the spawned child was gone, so
the process-group signal also ends a stub a hung test started. The slowest
backend test in the `backend` job of run 49220576421 (`main`, 2026-12-14)
took 31.3 s (`panelator-backend::binary
a_database_that_does_not_answer_exits_2_and_is_not_printed`), the next
2.2 s, and the whole run of 229 tests 37.0 s; 300 s is almost ten times the
slowest.

**The job limits.** Measured with `gh run view --json jobs` over the last
100 successful runs of `ci.yml` (to 2026-12-14), the longest successful run
of each job: `changes` 17 s, `docs` 31 s, `node-e2e` 290 s, `node-rest`
616 s (shard 2), `sdk-rust` 122 s, `backend` 556 s, `firmware-host` 102 s,
`firmware-build` 392 s, the gate `test` 5 s. Those runs all had warm caches.
A cold Cargo cache adds a full build, and a cold tools cache the
`cargo install` of cargo-nextest, cargo-deny and sqlx-cli. The slowest cold
case is `firmware-build` with an empty `wamrc` cache, which builds LLVM
(spec 128): in run 47558838357, the first successful run on spec 128's
branch, before spec 244 split the jobs, the step "Firmware build in the
pinned container" took 2639 s. So the work jobs get 45 minutes (more than
four times the longest warm run), `firmware-build` 120 (2.7 times that cold
step), and the three short jobs 10. GitHub counts a job's limit from the
moment it starts running, so the gate's 10 minutes do not include the time
it waits on the jobs it needs.

**A timed-out job fails the gate.** GitHub ends a job past its
`timeout-minutes` with a result other than `success`. The gate `test` runs
with `if: always()` and accepts only the two patterns of spec 250 AC-5, in
which every job that should run is `success`, so it fails. Verify already
reads the log and failed step of a job of the same workflow run whose
conclusion is `failure`, `cancelled` or `timed_out` (spec 244 AC-13,
`verifyEvent` in `tools/scheduler/src/chain/driver.ts`), so the fix stage
gets the timed-out job's log. Neither the gate nor the scheduler changes.

## 2. Out of scope

- The root workspace's nextest run in `sdk/rust/check.sh` (the `sdk-rust`
  job), the firmware's host checks and every other runner of tests: the
  issue names the backend's tests, and the job limits of AC-3 bound those
  jobs too.
- The other spawned-binary waits of the backend's tests, such as the
  `.output()` of the `--push-screen` test in
  `backend/crates/relay/tests/service.rs` and the spawns in
  `backend/crates/server/tests/binary.rs`: the issue names the one test of
  item 3, and AC-1's per-test bound ends any of them in five minutes.
- `hil.yml` and `yanked.yml`, which are not the required check.
- Which checks are required, branch protection, the gate's script, the
  jobs' steps, and the scheduler's pending bound (spec 100), all unchanged.
- nextest retries, other nextest profiles and any filter of which tests
  run.

## 3. Acceptance criteria

- AC-1. **The backend's nextest bound.** Given `backend/.config/nextest.toml`,
  when it is read, then it holds one table, `[profile.default]`, with one
  key, `slow-timeout = { period = "60s", terminate-after = 5, grace-period =
  "10s" }`, and comment lines that say what the bound is and why (a hung test
  would hold CI's required check, issue #527). It sets no other key and no
  other profile, so which tests run, their order, threads and retries are as
  before. `backend/check.sh` is unchanged and still runs
  `cargo nextest run --workspace --locked`.

- AC-2. **A hung backend test fails in five minutes.** Given a test of the
  backend workspace that never ends, when `backend/check.sh` (or
  `cargo nextest run` in `backend/`) runs it, then nextest reports it `SLOW`
  at 60 s and ends it at 300 s (SIGTERM to its process group, SIGKILL 10 s
  later), reports it `TIMEOUT` by name, and the run exits non-zero, so the
  script fails at the step `cargo nextest run --workspace`. A test that ends
  within 300 s passes or fails as before.

- AC-3. **Every CI job has a time limit.** Given `.github/workflows/ci.yml`,
  then every job has a job-level `timeout-minutes`, written directly after
  its `runs-on`, with these values: `changes` 10, `docs` 10, `node-e2e` 45,
  `node-rest` 45, `sdk-rust` 45, `backend` 45, `firmware-host` 45,
  `firmware-build` 120, `test` 10. No step has `timeout-minutes`, the
  workflow has no top-level `timeout-minutes` or `defaults`, and nothing
  else in the file changes: the jobs, their order, `needs`, `if`,
  `strategy`, `outputs` and steps are exactly as on `main`. So a job that
  runs longer than its limit ends with a result other than `success`, and
  the gate `test` fails, as section 1 says.

- AC-4. **A test pins the limits.** Given `tools/hil/test/workflows.test.ts`,
  then it has a test in its `ci.yml` block that reads each job's
  `timeout-minutes` and compares the map of job id to value with AC-3's
  table exactly, and checks that no step of any job has `timeout-minutes`;
  and a test that reads `backend/.config/nextest.toml` as text and checks
  that, outside comment lines, it holds exactly the header `[profile.default]`
  and AC-1's `slow-timeout` line (whitespace inside the line may differ).
  Each fails when a job loses its key, a value differs from the table, or the
  nextest file is missing or its line changes. The file's other tests pass
  unchanged.

- AC-5. **The relay test bounds its waits and ends its child.** Given
  `every_stdout_line_is_an_event_and_secrets_stay_out_of_the_streams` in
  `backend/crates/relay/tests/binary.rs`, then it starts the stub with the
  same arguments as on `main` (`serve --listen 0.0.0.0:0 --log-level debug`
  and the `server.pem` and `server.key` that `gen_certs` wrote) and keeps
  every assertion it has on `main`: the first stdout line is a JSON event
  `listening` whose `ts` is an unsigned integer; after `kill -TERM` the exit
  status is 0; stderr holds the warning "authenticates nobody" exactly once;
  and neither stderr nor the first line holds the private key's body. And:
  - the child is held by a value whose `Drop` kills it and waits for it (as
    `Stub` does), so a failed assertion or a panic anywhere in the test
    leaves no stub process running;
  - stdout and stderr are each read to end of file on a thread started right
    after the spawn, so neither pipe can fill and block the child, and the
    first stdout line reaches the test through a channel;
  - the first stdout line is awaited at most 20 s; when none comes the test
    fails with a message saying no line came on stdout within 20 s;
  - after the SIGTERM the exit is awaited at most 20 s by polling
    `try_wait`; when the child has not exited the test kills it and fails
    with a message saying it did not exit within 20 s of SIGTERM;
  - stderr's text is taken from its reader thread only after the child has
    exited, so it holds everything the child wrote.
  Every other test of the file is unchanged, and every child process the
  file spawns goes through `run`, `Stub` or this test's holder. The test
  passes on the stub as built from `main`.

## 4. Interfaces and files

The implementation PR adds or edits:

- `backend/.config/nextest.toml` (new): AC-1.
- `.github/workflows/ci.yml` (sensitive path): one `timeout-minutes` line in
  each of the nine jobs (AC-3). No new action, step, permission, outbound
  call or shell input.
- `tools/hil/test/workflows.test.ts` (sensitive path): AC-4.
- `backend/crates/relay/tests/binary.rs` (sensitive path): AC-5, and any
  helper it needs inside the same file. If the implementation moves a helper
  into the tests' shared module instead, that module is under
  `backend/crates/relay/tests/` (sensitive path).

Not changed: backend/check.sh, the relay crate's source and its other test
files, the gate's script, the scheduler, agents/scheduler.yaml,
vitest.config.ts and package.json.

The .github/, tools/hil/ and backend/**/relay/** globs make three of these
sensitive, so the implementation PR gets the security review (spec 006
AC-9). Nothing it changes weakens pnpm test or the required check: no step,
job or test is removed or skipped, and a limit only turns a hang into a
failure. The workflow change adds no permissions, no new action and no new
expression that reads GitHub input. Nothing that the security review
criteria 5 to 9 name changes, and neither the charter nor any file under
agents/ is edited.

The spec PR itself adds this file, lists it under the parent design's
Children section, and writes the mark on AC-2 of spec 250.

## 5. Verification

- `pnpm test:affected` passes on the implementation PR. The diff touches
  `.github/`, so it runs the whole `pnpm test`, including
  `tools/hil/test/workflows.test.ts` with AC-4's tests.
- CI's `backend` job passes: `backend/check.sh` runs
  `cargo nextest run --workspace --locked` with the new file and every test
  passes as before (AC-1, AC-5). nextest prints the profile's settings
  without a warning about an unknown key.
- AC-2, once, by hand, recorded in the PR body and not committed: a
  temporary test that sleeps for longer than 300 s, run with
  `cargo nextest run` in `backend/`, is reported `SLOW` at 60 s and
  `TIMEOUT` at about 300 s, and the run fails.
- AC-5, once, by hand, recorded in the PR body and not committed: with the
  test's stub replaced by a command that prints nothing (or that ignores
  SIGTERM), the test fails within about 20 s with the message of the wait
  that ran out, and no such process is left running afterwards.
- The PR's own CI run shows each job with its limit and the gate `test`
  succeeding; `gh run view --json jobs` on it gives no job a result other
  than `success`, but for `docs`, which is skipped (AC-3).

## 6. Open decisions

None.
