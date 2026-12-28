# 244. CI runs its checks in parallel jobs, gated by one `test` job

Status: written 2026-12-13 for issue #619. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks eleven units of ten landed specs, all built (every step they describe is
in `.github/workflows/ci.yml` on `main`), so the marks are plain and this
spec's build carries out the amendments. Of
[035-pnpm-pinned-and-install-before-run](../035-pnpm-pinned-and-install-before-run/spec.md):
AC-1 (by AC-2). Of
[054-ci-installs-chromium-with-its-libraries](../054-ci-installs-chromium-with-its-libraries/spec.md):
AC-1 and AC-2 (by AC-2). Of
[055-design-stage-lint-runs-in-ci](../055-design-stage-lint-runs-in-ci/spec.md):
AC-4 (by AC-2). Of
[122-design-stage-typecheck-runs-in-ci](../122-design-stage-typecheck-runs-in-ci/spec.md):
AC-2 (by AC-2). Of [115-simulator-engine](../115-simulator-engine/spec.md):
AC-18 (by AC-2). Of
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md):
AC-7 (by AC-7). Of
[107-widget-abi-and-rust-sdk](../107-widget-abi-and-rust-sdk/spec.md):
AC-19 (by AC-5). Of
[111-backend-workspace-and-relay-stub](../111-backend-workspace-and-relay-stub/spec.md):
AC-19 (by AC-6). Of
[217-backend-screen-store-and-relay](../217-backend-screen-store-and-relay/spec.md):
AC-20 (by AC-6). Of
[109-firmware-and-widget-profiles](../109-firmware-and-widget-profiles/spec.md):
AC-3 (by AC-16).
Not a correction of a landed spec (spec 200): every one of those criteria
asks for one job named `test`, and this spec changes that.
Class: tooling. Domain: ci.
Parent: docs/delivery-system-design.md
Derives from: [charter](../../docs/charter.md) ("so that no human action is
needed for any activity other than high-level product direction or design
decisions": the chain's own time is the delivery system's throughput);
[delivery-system design](../../docs/delivery-system-design.md) section 4
(the chain waits for the required checks in verify) and section 10 ("Small
work skips layers": a tooling spec hangs directly off a top design);
`agents/scheduler.yaml`'s `required_checks: [test]` (the one required check,
which this spec keeps by name and meaning);
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md) AC-7
(the required check covers the firmware) and
[167-docs-only-diff-runs-docs-checks](../167-docs-only-diff-runs-docs-checks/spec.md)
(CI's `test` runs the whole suite on every pull request, unchanged here).

## 1. Goal

The `ci` workflow's one job, `test`, runs every check in sequence. CI verify
was 51% of chain time in the plan of issue #618 (178 of 348 minutes) and 48%
the period before (141 of 297). This spec runs the checks as parallel jobs
and keeps one job named `test` that succeeds only when every other job
succeeded, so the required check keeps its name and its meaning, and no step
is removed, skipped by path or weakened.

**What the step timings show.** `gh run view --json jobs` on six runs of
2026-12-13 (49088083654, 49089978556, 49095552486, 49096949223,
49099279405, 49099687746) gave a job time of 1326 to 2869 s (median about
2270 s). `pnpm test` alone took 876 to 1999 s, 65 to 81% of each run. The
rest: the Chromium install 20 to 29 s, the Cargo cache restore 30 to 56 s,
`sdk/rust/check.sh` 8 to 13 s, `backend/check.sh` 112 to 192 s,
`backend/compose-smoke.sh` 150 to 198 s, the firmware host checks 50 to 72 s,
and the firmware container build 312 to 362 s when it runs. Splitting only
the five groups the issue names would take off the Rust, backend and firmware
tail (about 6 to 11 minutes) and leave `pnpm test` as the critical path:
about a 25% cut at the median, short of the issue's third. Inside
`pnpm test`, vitest reported 3812 s of test time over two workers (run
49095552486: 141 files, 1944 s wall). The eleven e2e chain files that
`tools/scheduler/test/e2e-event-kinds.test.ts` reads afterwards (the
`after` group of `vitest.config.ts`) hold about 1311 s of it; the other
files are independent of each other. So the suite is split too: one job
runs the e2e chains and the `after` group together, and the rest of the
files run in two shards with vitest's `--shard`, which places each file in
exactly one shard. The critical path becomes the e2e job, about 100 s of
setup and about 700 s of tests, against today's median of about 2270 s.
Two shards, not more, keep one run at eight jobs: GitHub's concurrent-job
limit is shared by every run of the account, and with three chains and a
push to `main` running at once more jobs per run would queue.

**Why #288's spec PR left verify in under a second.** The spec stage of
#288 pushed PR 601 and opened it at 06:22:34Z on 2026-12-06, then went on
working until 06:47:25Z. CI's `test` ran on the PR's head from 06:22:40Z to
06:35:06Z, so it was already green when the chain entered verify at
06:47:29Z, and verify moved to review 0.85 s later. Nothing was skipped: the
check ran its 12.4 minutes in parallel with the end of the spec stage. The
other spec PRs were pushed at the end of their stage and waited for the
whole run. This spec changes nothing about it.

**The fix stage keeps a useful log.** Verify reads the log of the failed
required check (`jobLogExcerpt` in `tools/scheduler/src/chain/driver.ts`).
With a gate job, that log would only say which job failed. AC-13 has verify
take the log and the failed step from the failed job of the same workflow
run instead, so the fix stage still sees the failing command's output.

## 2. Out of scope

- A job timeout (#527) and the local duration of `pnpm test` (#360,
  `maxWorkers` in `vitest.config.ts` stays `50%`).
- Which checks are required: `agents/scheduler.yaml`'s `required_checks`
  stays `[test]`, and GitHub's branch protection is not touched.
- Skipping any job or step for a documentation-only diff. The firmware
  build's existing condition (spec 106 AC-7) stays exactly as it is.
- `hil.yml` and `yanked.yml`.
- The verify interval's measurement in the reflections (the #288 case in
  section 1).
- Making the e2e chains themselves faster, or more shards.

## 3. Acceptance criteria

- AC-1. Amended by [250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md) AC-2: `jobs` begins with `changes` and `docs`, and each of the six other jobs before `test` has `needs: changes` and an `if` on its `docs_only` output. **The jobs.** Given `.github/workflows/ci.yml`, when it is read,
  then its keys `name` and `on` are as on `main` (no `paths`, no
  `paths-ignore`, no new trigger) and `jobs` has exactly these keys, in this
  order: `node-e2e`, `node-rest`, `sdk-rust`, `backend`, `firmware-host`,
  `firmware-build`, `test`. Every job has `runs-on: ubuntu-24.04` and no
  `name` key (so each check run is named by its job id). Neither the
  workflow nor any job has a `permissions` key. No job but `test` has an
  `if`, a `needs` or a `continue-on-error`, and no step anywhere has
  `continue-on-error`. Every `uses` value in the file is one the file has on
  `main` (`actions/checkout@v4`, `pnpm/action-setup@v4`,
  `actions/setup-node@v4`, and `actions/cache` and `actions/upload-artifact`
  pinned by the same commit SHAs). `node-rest` has
  `strategy: { fail-fast: false, matrix: { shard: [1, 2] } }`.

- AC-2. Amended by [488-schema-types-and-test-affected-typechecks-run-in-ci](../488-schema-types-and-test-affected-typechecks-run-in-ci/spec.md) AC-1: in `node-e2e` two more steps follow `pnpm -F @panelator/recovery typecheck` (spec 431 AC-1), `pnpm -F @panelator/schema-types typecheck` and `pnpm -F @panelator/test-affected typecheck`, each with no key but `run` and each exactly once across all jobs, and those two are the job's last steps. Amended by [299-hil-and-hardware-check-typechecks-run-in-ci](../299-hil-and-hardware-check-typechecks-run-in-ci/spec.md) AC-1: in `node-e2e` two more steps follow the design-stage typecheck, `pnpm -F @panelator/hil typecheck` and `pnpm -F @panelator/hardware-check typecheck`, each with no key but `run` and each exactly once across all jobs, and those two are the job's last steps. **The two Node jobs.** Given the steps of `node-e2e` and of
  `node-rest`, then each begins with these seven steps, in order: checkout;
  `pnpm/action-setup@v4` with no `with.version`; `actions/setup-node@v4`
  with `node-version: 26` and `cache: pnpm`; `pnpm install --frozen-lockfile`;
  the Chromium install `pnpm -F @panelator/design-stage exec playwright-core install --with-deps chromium`
  under the comment of spec 054 AC-3; `rustup toolchain install`; and the
  Cargo cache of AC-9. No `actions/cache` step of either job names a path
  containing `ms-playwright`. In `node-e2e`, the eighth step is the `run`
  `pnpm test` with `env: { PANELATOR_TEST_PART: e2e-chains }`, followed by
  `pnpm -F @panelator/scheduler typecheck`,
  `pnpm -F @panelator/design-stage lint` and
  `pnpm -F @panelator/design-stage typecheck`, in that order, each with no
  key but `run`; those are its last steps. So `node-e2e`'s first ten steps
  are the ten of spec 115 AC-18. In `node-rest`, the eighth and last step is
  the `run` `pnpm test --shard="$SHARD/2"` with
  `env: { PANELATOR_TEST_PART: rest, SHARD: "${{ matrix.shard }}" }`, and
  the divisor `2` equals the length of the `shard` matrix, whose values are
  `1` to that length. No `run` value in the file contains `${{`.
  Across all jobs there is exactly one step of each of the three
  typecheck and lint `run`s above.

- AC-3. Amended by [278-web-checks-run-in-their-own-group](../278-web-checks-run-in-their-own-group/spec.md) AC-1: with the variable unset or empty a third project, `web`, runs `web/checks.test.ts` in a group after the other two, no project of any part has a `globalSetup` because the configuration declares it once for all of them, and `tools/scheduler/test/helpers/suite-projects.ts` builds the projects of every part. **The suite's parts.** Given `vitest.config.ts` and the
  environment variable `PANELATOR_TEST_PART`:
  - unset or empty: the configuration is the one on `main` (the projects
    `tests` and `after`, their `include`, `exclude`, `globalSetup` and
    `sequence.groupOrder`, `maxWorkers: "50%"`, `passWithNoTests: true`), so
    a plain `pnpm test` runs what it runs today;
  - `e2e-chains`: the `tests` project's `include` is exactly
    `tools/scheduler/test/<name>.test.ts` for each `<name>` of `E2E_FILES`,
    the `after` project is as on `main`, and `passWithNoTests` is `false`;
  - `rest`: the `tests` project is as on `main` with those `E2E_FILES`
    paths added to its `exclude`, there is no `after` project, and
    `passWithNoTests` is `false`;
  - any other value: loading the configuration throws an `Error` whose
    message names `PANELATOR_TEST_PART`, the value and the allowed values,
    so vitest exits non-zero.

  `E2E_FILES` moves to a new module,
  `tools/scheduler/test/helpers/e2e-files.ts`, which imports nothing;
  `tools/scheduler/test/helpers/e2e-chain.ts` re-exports it unchanged, and
  `vitest.config.ts` imports it from the new module. The comments in
  `vitest.config.ts` say what each value runs and that CI's `node-e2e` and
  `node-rest` jobs together run the whole suite.

- AC-4. **The parts are the whole suite, once.** Given the repository, when
  `tools/hil/test/workflows.test.ts` runs `pnpm exec vitest list --filesOnly`
  from the root with `PANELATOR_TEST_PART` unset, `e2e-chains` and `rest`
  (three child processes, each with a timeout of 120 s), then: each exits 0;
  the `e2e-chains` and `rest` file sets are disjoint and their union is the
  unset set; the `e2e-chains` set is exactly the `E2E_FILES` paths and
  `tools/scheduler/test/e2e-event-kinds.test.ts`; and with
  `PANELATOR_TEST_PART=bogus` the command exits non-zero. Each file in the
  `rest` set runs in exactly one shard because vitest's `--shard=<i>/<n>`
  places each file in exactly one shard, and AC-2 pins the shards `1` to
  `n`.

- AC-5. **The Rust SDK job.** Given the steps of `sdk-rust`, then they are,
  in order: checkout; `rustup toolchain install`; the Cargo cache of AC-9;
  the `cargo-tools` cache step (`id: cargo-tools`, its paths and key as on
  `main`); the install step with its `if` and `run` as on `main`;
  `sdk/rust/check.sh`; and the `spike-widgets` upload with its `with` as on
  `main`.

- AC-6. **The backend job.** Given the steps of `backend`, then they are, in
  order: checkout; `rustup toolchain install`; the Cargo cache of AC-9; the
  `cargo-tools` cache step and the install step as in AC-5, under the
  comment on sqlx-cli they have on `main`; `backend/check.sh` under its
  comment; the `relay-stub` upload with its `with` as on `main`; and
  `backend/compose-smoke.sh` under its comment.

- AC-7. Amended by [318-firmware-format-version-pinned](../318-firmware-format-version-pinned/spec.md) AC-3: the clang-tool setup step installs the shared exact PyPI formatter pin in an isolated environment with PATH precedence while retaining clang-tidy availability and the existing step order and names. **The firmware host job.** Given the steps of `firmware-host`, then
  they are, in order: checkout; `rustup toolchain install` (the host checks
  run `cargo run -p panelator-assemble-fixtures`); the Cargo cache of AC-9;
  the step named `Install the clang tools when missing` with its `run` as on
  `main`; and the step named `Firmware host checks` with
  `run: firmware/scripts/check-host.sh` and no `if`.

- AC-8. Amended by [250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md) AC-2: the job runs whenever the diff is not documentation only and is skipped when it is. **The firmware build job.** Given the steps of `firmware-build`,
  then they are, in order: checkout; the step named
  `Does the change touch the firmware or the workflows?` with its `id`,
  `env` and `run` as on `main`; `rustup toolchain install`; the Cargo cache
  of AC-9; the `wamrc` cache step with its `with` as on `main`; and the step
  named `Firmware build in the pinned container` with its `env` and its
  two-line `run` as on `main`. Each step after the detection step has
  `if: steps.firmware_changes.outputs.build == 'true'`, the condition the
  build and the `wamrc` cache have on `main`; the checkout and the detection
  step have none. So the job always runs and succeeds when nothing needs
  building, and builds on every push to `main` and on every pull request
  whose changed files include a path under `firmware/` or
  `.github/workflows/`, as spec 106 AC-7 asks.

- AC-9. **One Cargo cache per job.** Given the `actions/cache` step whose
  paths hold `target` in each of `node-e2e`, `node-rest`, `sdk-rust`,
  `backend`, `firmware-host` and `firmware-build`, then its `with.path` is
  the five lines it has on `main`, its key is
  `cargo-<group>-${{ runner.os }}-${{ hashFiles('Cargo.lock', 'backend/Cargo.lock', 'rust-toolchain.toml') }}`
  and its `restore-keys` is `cargo-<group>-${{ runner.os }}-`, where
  `<group>` is `node` for both Node jobs and the job id for the others. So
  the jobs, which finish at different times, do not save one key with each
  other's partial `target`.

- AC-10. **Every former step is kept.** Given the 23 steps that
  `jobs.test.steps` has on `main`, then each one's `run` (or `uses` with its
  `with`, `name`, `id`, `if` and `env`) appears in the job AC-2 and AC-5 to
  AC-8 give it, with only the changes they name: the `pnpm test` step's
  `env` and, in `node-rest`, its `--shard` argument; the Cargo cache's key
  and `restore-keys`; and the `if` added to the firmware build job's setup
  steps. `tools/hil/test/workflows.test.ts` holds the list of the 23 former
  steps (each `run`, or `uses` with its `name` or `id`) with the job or jobs
  each now belongs to, and fails when one is missing from its job.

- AC-11. Amended by [250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md) AC-5: the gate needs `changes` and `docs` too, reads `DOCS_ONLY`, and accepts either `docs` alone succeeding with the six skipped or the six succeeding with `docs` skipped. **The `test` job.** Given the job `test`, then it has
  `needs` equal to the other six job ids, `if: always()`, and one step,
  named `Every job succeeded`, whose `env` has one key `RESULTS` whose value
  is, for each job in `needs` and in that order, `<id>=${{ needs.<id>.result }}`,
  separated by spaces. Its `run` prints each pair on its own line and exits
  0 only when there is at least one pair and every pair's value is
  `success`; otherwise it exits 1 after printing the pairs that are not
  `success`. With `always()`, the job runs and fails when a job it needs
  failed or was cancelled, instead of being skipped (GitHub counts a skipped
  required check as passing). The check run `test` therefore succeeds
  exactly when every former step succeeded or was skipped by the firmware
  condition of AC-8, as the old job did.

- AC-12. Amended by [250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md) AC-6: the gate's cases are those of the two patterns of that spec's AC-5. **The gate is tested.** Given `tools/hil/test/workflows.test.ts`,
  when it runs the `test` job's `run` with `bash -c` and `RESULTS` built
  from its `needs` (as the HIL naming test runs its script), then it exits 0
  when every value is `success`, and exits non-zero when any one job's
  value is `failure`, `cancelled` or `skipped` (one case per job, for each
  of the three) and when `RESULTS` is empty.

- AC-13. Amended by [584-gate-job-failure-history-keeps-the-job-name](../584-gate-job-failure-history-keeps-the-job-name/spec.md) AC-1: the event also carries `job <name> failed` as its `lead`, alongside the unchanged log. **Verify reads the failed job's log.** Given a verify where the
  required check `test` failed and its `details_url` names an Actions
  workflow run (`/actions/runs/<id>/`), and another check run on the head
  whose `details_url` names the same workflow run, whose name is neither a
  required check nor the HIL check, and whose conclusion is `failure`,
  `cancelled` or `timed_out`, when `verifyEvent` in
  `tools/scheduler/src/chain/driver.ts` builds the failed `checks` event,
  then the log excerpt and the failed step (`jobLogExcerpt`, `failedStep`)
  are read from the first such run in the order `checks()` returns the runs,
  and the event's `log` is `test`, a newline, `job <name> failed`, a
  newline, then that excerpt. Its first line stays the required check's
  name, which the machine reads; `failed` and `failedId` stay those of the
  required check, so the one re-run of spec 079 re-runs the failed jobs of
  the same workflow run. Given no such run, the event is as on `main`. No
  new GitHub request is made: the runs and their `details_url` are already
  in the `checks()` summary. A test under `tools/scheduler/test/` covers
  both cases.

- AC-14. Amended by [250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md) AC-8: a job runs the suite when a step's `run` is `pnpm test` or starts with `pnpm test `, so the `docs` job needs no Chromium install, and the `ci.yml` block checks the jobs and gate of that spec. **The other tests that read `ci.yml`.** Given
  `tools/scheduler/test/workspace-config.test.ts`, then its checks read the
  steps of every job instead of `jobs.test.steps`, and still fail on the
  variants they fail on today: spec 035, every `pnpm/action-setup` step has
  no `with.version`, and each job has at most one; spec 054, in every job
  with a step whose `run` starts with `pnpm test`, exactly one Chromium
  install comes after its frozen install and before its `pnpm test`, and no
  `actions/cache` step in any job names `ms-playwright`; spec 055, exactly
  one lint step in the file, after the frozen install of its job; spec 122,
  exactly one design-stage typecheck step in the file, directly after the
  lint step in the same job, with no other key. No assertion of that file
  is dropped. `tools/hil/test/workflows.test.ts`'s `ci.yml` block keeps
  every assertion it has on `main`, applied to the job AC-2 or AC-7 and
  AC-8 name (the ten steps to `node-e2e`, the clang tools and host checks to
  `firmware-host`, the build, its `wamrc` cache and the detection step to
  `firmware-build`), and its `required_checks` assertion, and replaces only
  `Object.keys(ci.jobs)` equal to `["test"]` with AC-1's list.

- AC-15. **Nothing else moves.** Given the diff, then `agents/scheduler.yaml`,
  `AGENTS.md`, `package.json` (its `test` and `test:docs` scripts),
  `.github/workflows/hil.yml` and `.github/workflows/yanked.yml` are
  unchanged, and `tools/scheduler/test/yanked.test.ts` passes unchanged
  (its cargo-deny version and pinned actions still appear in `ci.yml`).

- AC-16. **The firmware review guard follows the steps.** Given
  `agents/profiles/firmware/review-criteria.md`, then its criterion 6 ends
  "and no step of the required `test` job or of a job it needs is removed or
  weakened" in place of "and no step of the required `test` job is removed or
  weakened", so the guard on the firmware host checks and the firmware build
  (now in `firmware-host` and `firmware-build`, AC-7 and AC-8) is as wide as
  it was when they were steps of `test`. Nothing else in that file changes.

## 4. Interfaces and files

- `.github/workflows/ci.yml` (sensitive path): the seven jobs of AC-1 to
  AC-11.
- `vitest.config.ts` (sensitive path): `PANELATOR_TEST_PART` (AC-3).
- `tools/scheduler/test/helpers/e2e-files.ts` (new, sensitive path):
  `export const E2E_FILES` (AC-3).
- `tools/scheduler/test/helpers/e2e-chain.ts` (sensitive path): re-exports
  `E2E_FILES` from the new module (AC-3).
- `tools/hil/test/workflows.test.ts` (sensitive path): AC-1, AC-2, AC-4 and
  AC-7 to AC-12, and the amended block of AC-14.
- `tools/scheduler/test/workspace-config.test.ts` (sensitive path): AC-14.
- `tools/scheduler/src/chain/driver.ts` (sensitive path): `verifyEvent`
  (AC-13).
- `tools/scheduler/test/` (sensitive path): the test of AC-13, in a new
  file or an existing one that covers `verifyEvent`, with any fixture or
  helper it needs.
- `agents/profiles/firmware/review-criteria.md` (sensitive path): criterion
  6 (AC-16).
- The marks on the ten specs of the status line, written in this spec's PR.

## 5. Verification

- `pnpm test` from the repo root passes with `PANELATOR_TEST_PART` unset;
  it includes AC-4's partition test, AC-12's gate test, the amended tests of
  AC-14 and AC-13's test.
- `PANELATOR_TEST_PART=e2e-chains pnpm test` and, for `i` in 1 and 2,
  `PANELATOR_TEST_PART=rest pnpm test --shard=$i/2` each pass; the implement
  stage reports the file counts of the three runs, which add up to the
  count of the plain run.
- The implementation PR changes `.github/workflows/`, so its own CI run
  runs all seven jobs, the firmware build included. Its `test` check is
  green, and its run page shows the six jobs in parallel and `test` after
  them; the PR description gives each job's duration from
  `gh run view --json jobs`.
- The issue's measure, for the reflection after the merge: the median
  verify interval of the PRs in its timelines falls by at least a third
  against the 16 to 25 minutes of issue #618, and `post_merge_defects` does
  not rise.

## 6. Open decisions

None.
