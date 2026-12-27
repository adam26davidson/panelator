# 250. CI's required `test` check runs the documentation checks on a documentation-only pull request

Status: written 2026-12-13 for issue #1006 (plan #1005). A spec derived from
its parent design needs no maintainer approval (delivery-system design
section 11). It marks units of four landed specs, all built (issues #360 and
#619 are closed and the other two specs' steps are in `ci.yml` on `main`), so
the marks are plain and this spec's build carries out the amendments. Of
[167-docs-only-diff-runs-docs-checks](../167-docs-only-diff-runs-docs-checks/spec.md):
section 1 (by AC-1), AC-1, AC-6 item 2 and section 5 (each by AC-7) and AC-3 (by AC-9). Of
[244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md):
AC-1 (by AC-2), AC-8 (by AC-2), AC-11 (by AC-5), AC-12 (by AC-6) and AC-14
(by AC-8). Of
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md):
AC-7 (by AC-2). Of
[054-ci-installs-chromium-with-its-libraries](../054-ci-installs-chromium-with-its-libraries/spec.md):
AC-1 (by AC-8).
Not a correction of a landed spec (spec 200): spec 167 section 1 and spec
244 AC-1 and AC-11 ask for the whole suite on every pull request, and this
spec changes that for a documentation-only one.
Class: tooling. Domain: ci.
Parent: docs/delivery-system-design.md
Derives from: [charter](../../docs/charter.md) ("so that no human action is
needed for any activity other than high-level product direction or design
decisions": the chain's own time is the delivery system's throughput);
[delivery-system design](../../docs/delivery-system-design.md) section 4
(the chain waits for the required checks in verify), section 10 ("Small work
skips layers": a tooling spec hangs directly off a top design; the
design-tree check "run in CI", which this spec keeps on every pull request);
`agents/scheduler.yaml`'s `required_checks: [test]` (the one required check,
kept by name);
[167-docs-only-diff-runs-docs-checks](../167-docs-only-diff-runs-docs-checks/spec.md)
(`pnpm test:docs` and `AGENTS.md`'s definition of a documentation-only diff);
[244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md)
(the jobs and the `test` gate this spec extends).

## 1. Goal

> Amended by [557-docs-tests-cover-every-docs-reader](../557-docs-tests-cover-every-docs-reader/spec.md) section 1: the audit missed two tests that read the documentation, `quota-capacity-replay.test.ts` and `text-diffed-files.test.ts`, which join `test:docs` with a guard in the suite against further ones.

A spec PR's diff holds only documentation, and only two test files can fail
on it, but CI's required `test` check runs the whole suite, the Rust, backend
and firmware checks on it all the same. This spec has CI decide, at the start
of every run, whether a pull request's diff is documentation only by
`AGENTS.md`'s definition. For such a pull request it runs `pnpm test:docs`
and nothing else, and the check named `test` still reports its result. On
every push to `main` and on every other pull request, CI runs exactly what
it runs today.

**What the measurement shows.** In the period of plan #1005, docs-only spec
PRs spent 286.5 of 496.3 verify minutes (58%) on the final claims of #985
(47.5), #986 (110.2, three verifies, one of 55.5), #520 (27.3), #562 (45.3)
and #439 (56.2), and verify was 27% of chain time. Those runs predate spec
244. Since spec 244's jobs merged, a whole CI run takes about 6.5 to 9.5
minutes of wall time (runs 49126052303 and 49120826349 on `main`, 49119289685
and 49127286798 on pull requests, all of 2026-12-13), of which `pnpm test`
in `node-e2e` or a `node-rest` shard is the critical path and the jobs
take 29 to 30 runner-minutes together (runs 49126052303 and 49127286798),
about 24 without the firmware container build, which a documentation PR
does not run. In those runs the steps the
documentation path keeps are short: checkout 5 to 9 s, `pnpm/action-setup`
1 to 2 s, `actions/setup-node` 4 s, `pnpm install --frozen-lockfile` 1 to
2 s from the pnpm cache, and the firmware build's path check, which fetches
the base commit and diffs it, about 1 s on a pull request (run
49127286798). `pnpm test:docs` itself takes
about 1.3 s for 49 tests (spec 167 section 1; `stages.test.ts` adds a few seconds at most). So a documentation-only run
is two short jobs and the gate, about 1 to 2 minutes with queueing, under
the issue's 5 minutes, and uses about 1 runner-minute instead of 24, which
also frees GitHub's shared concurrent-job limit for the other chains'
runs (spec 244 section 1).

**Which tests read the documentation (the audit the issue asks for).** A
documentation-only diff (`AGENTS.md`: every changed path ends in `.md` and
is under `specs/`, `docs/designs/` or `docs/decisions/`, or is
`docs/product-spec.md`, `docs/delivery-system-design.md` or
`docs/design-tree.md`) can fail only a check that reads one of those files
from the repository itself. Reading every test file and check script on
`main` at `b5fc1d90`:

- `tools/scheduler/test/design-tree.test.ts` reads the repository's design
  tree (`loadDesignTree(repoRoot)`: the `Parent:` lines and `## Children`
  sections of the two top designs, `docs/designs/` and every
  `specs/*/spec.md`) and the uniqueness of spec and ADR numbers
  (`checkUniqueNumbers(repoRoot)`, which reads `specs/` and
  `docs/decisions/`). In `test:docs`.
- `tools/scheduler/test/spec.test.ts` parses the real
  `specs/001-scheduler-core/spec.md`. In `test:docs`.
- `tools/scheduler/test/stages.test.ts` reads the real `specs/README.md`
  (`${agentsDir}/../specs/README.md`, with `agentsDir` the repository's
  `agents/`, `tools/scheduler/src/config.ts`) and asserts that it contains
  the phrase "applying once NNN is built" (spec 141 AC-5), the phrase of
  spec 196 AC-5 and the `after:` rewrite text of spec 212 AC-3 and AC-4.
  `specs/README.md` is in the documentation-only set, so a pull request
  that rewords one of those phrases is documentation only and can fail this
  test. It is **not** in `test:docs` today, so AC-7 adds it. Its other
  assertions read `agents/` files and fixtures, which a documentation-only
  diff does not change; the whole file runs, as it runs on `main`.
- Every other test that resolves the repository root reads files outside
  the set: `docs/widget-abi.md` (`tools/hil/test/firmware-wasm.test.ts`,
  `web/simulator/src/abi.test.ts` through `web/checks.test.ts`, and the Rust
  tests `sdk/rust/test-host/tests/{config,golden,imports,load}.rs` run by
  `sdk/rust/check.sh`), `hardware/README.md`
  (`tools/hil/test/firmware-panel.test.ts`,
  `tools/hardware-check/test/hardware.test.ts`), `AGENTS.md`,
  `agents/**/*.md`, `package.json`, `.github/workflows/*.yml` and
  `schemas/` (`workspace-config.test.ts`, `profiles.test.ts`,
  `stage-prompts-time.test.ts`, `prices.test.ts`, `yanked.test.ts`,
  `schema.test.ts`, `workflows.test.ts`). Each such file is outside the
  documentation-only set, so its change runs the whole suite.
- Every other test that names `specs/` or `docs/` reads a fixture under
  `tools/*/test/fixtures/` or writes a temporary repository
  (`gates.test.ts`, `shortlist.test.ts`, `fetch.test.ts`,
  `reflection.test.ts`, `numbers.test.ts`, the e2e, loop and driver
  harnesses, `tools/design-stage/test/render.test.ts` and the others).
- No check script (`sdk/rust/check.sh`, `backend/check.sh`,
  `backend/compose-smoke.sh`, `firmware/scripts/check-host.sh`) and no
  `web` script that `web/checks.test.ts` runs reads `specs/` or the
  documentation under `docs/`; story files under `specs/*/design/` end in
  `.tsx` or `.mdx` and so are not documentation.

So once `stages.test.ts` is added to it (AC-7), `pnpm test:docs` covers every
test a documentation-only diff can fail. The design tree's check stays
"run in CI" on every pull request, as delivery-system design section 10
says.

**The decision, revisiting spec 167.** *(agent's call: a documentation-only
pull request gets `pnpm test:docs` from CI, and the whole suite runs on the
push to `main` that merges it.)* Spec 167 section 1 kept the whole suite on
every pull request so that its session rule "loses nothing": a
documentation PR that somehow broke another test would still be stopped
before the merge. The audit above shows no other test reads those files, so
the whole suite on such a PR checks the same tree as `main`'s last push with
only text no test outside `test:docs` reads changed. What is given up is a guard against an
audit gone stale: a future test that reads the documentation and is not
added to `test:docs`. Such a test would still run on the push to `main`
after the merge, where a failure is a `main_red` block whose cause spec 229
records, and the issue's own measure watches that no such block comes from
a documentation-only merge. Against that, every issue pays at least one
spec PR verify. The path test is exact and fails closed (AC-3): a rename,
a deletion of a non-documentation file, a quoted path, an empty diff, a
failed fetch or a push all run the whole suite. A documentation-only pull
request cannot change what CI runs for it: `ci.yml`, `package.json`'s
`test:docs` and `vitest.config.ts` are all outside the set, so the
workflow and the script come from `main`. The choice is one file's
condition and cheap to reverse, so it is recorded here, not in an ADR.

**How the job decides with spec 244's jobs.** The issue was written against
the one-job workflow and asks for a step "at the start of the `test` job".
Since spec 244, `test` is a gate that needs six parallel jobs, so the
decision has to come before them: a new job `changes` decides, the six jobs
run only when the diff is not documentation only, a new job `docs` runs
only when it is, and the gate `test` needs all eight and accepts exactly
the two expected patterns (AC-5). A skipped job uses no runner. The gate
stays strict: a job that should have run and was skipped, a job that
should have been skipped and ran, or a missing decision fails `test`.
The other way, a `changes` step at the head of each of the six jobs with
every later step conditional, would keep spec 244 AC-1's "no `if`, no
`needs`" but start seven runners for a spec PR and put a condition on 40
steps; any one left out would run silently. A push to `main` and a
non-documentation pull request wait about 15 s more for `changes` before
the six jobs start.

## 2. Out of scope

- What `pnpm test` runs, `vitest.config.ts` and `pnpm-workspace.yaml`:
  unchanged (security criterion 10). `test:docs` gains one file and loses
  none (AC-7).
- `agents/scheduler.yaml`'s `required_checks`, GitHub's branch protection,
  `hil.yml`, `yanked.yml` and the `on` triggers of `ci.yml`.
- The steps of the six jobs of spec 244 (AC-2 adds only a job-level `needs`
  and `if` to each) and spec 244 AC-13 (verify reads a failed job's log; a
  failed `changes` or `docs` job is such a job and needs no change).
- The session rule of `AGENTS.md` and spec 167 (which diff a session
  proves with `pnpm test:docs`): unchanged except the clause of AC-9 that
  says what CI runs.
- A mechanical guard that a future test reading the documentation is added
  to `test:docs`; the push to `main` runs it (section 1).
- The firmware review criterion 6 (`agents/profiles/firmware/review-criteria.md`),
  which reviews firmware PRs; no firmware PR is documentation only.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch. "Then"
clauses are checked by `pnpm test`, by the commands of section 5, or by
reading the files where they say so.

- AC-1. **What runs.** Given a run of the `ci` workflow, then: on a
  `pull_request` whose diff is documentation only (AC-3), the jobs
  `changes`, `docs` and `test` run, `docs` runs `pnpm test:docs`, and
  `node-e2e`, `node-rest`, `sdk-rust`, `backend`, `firmware-host` and
  `firmware-build` are skipped; on a `push` to `main` and on every other
  `pull_request`, `changes`, the six jobs of spec 244 with the steps they
  have on `main`, and `test` run, and `docs` is skipped. In both cases the
  check run named `test` succeeds exactly when the jobs that ran succeeded
  and the others were skipped as said (AC-5).

- AC-2. Amended by [265-hung-test-fails-in-minutes](../265-hung-test-fails-in-minutes/spec.md) AC-3: every job also has the `timeout-minutes` that spec 265 AC-3 gives it. **The jobs.** Given `.github/workflows/ci.yml`, then its `name` and
  `on` are as on `main` (no `paths`, no `paths-ignore`, no new trigger), and
  `jobs` has exactly these keys in this order: `changes`, `docs`,
  `node-e2e`, `node-rest`, `sdk-rust`, `backend`, `firmware-host`,
  `firmware-build`, `test`. Every job has `runs-on: ubuntu-24.04` and no
  `name`, `permissions` or `continue-on-error` key; no step has
  `continue-on-error`; the workflow has no `permissions` key; every `uses`
  in the file is one the file has on `main`. `changes` has no `needs` and
  no `if`. `docs` has `needs: changes` and
  `if: needs.changes.outputs.docs_only == 'true'`. Each of the six jobs of
  spec 244 has `needs: changes` and
  `if: needs.changes.outputs.docs_only == 'false'`, and its other keys and
  its steps are exactly as on `main` (spec 244 AC-2 and AC-5 to AC-9). So
  `firmware-build` runs, and its own path check decides the build, whenever
  the diff is not documentation only; a documentation-only diff touches
  neither `firmware/` nor `.github/workflows/`, so it would not have built.

- AC-3. Amended by [417-ci-prints-changed-paths-with-commands-stopped](../417-ci-prints-changed-paths-with-commands-stopped/spec.md) AC-1: the step prints the listed paths between a `::stop-commands::` line with a random token and the line that resumes commands. **The decision.** Given the job `changes`, then it has
  `outputs: { docs_only: "${{ steps.docs_only.outputs.docs_only }}" }` and
  two steps: `actions/checkout@v4` with no `with`, and a step named
  `Is the change documentation only?` with `id: docs_only`,
  `env: { BASE_SHA: "${{ github.event.pull_request.base.sha }}" }` and a
  `run` (no `${{` in it, spec 244 AC-2) that:
  - when `GITHUB_EVENT_NAME` is not `pull_request`, appends
    `docs_only=false` to `$GITHUB_OUTPUT` and exits 0 without running git;
  - otherwise runs `git fetch --no-tags --depth=1 origin "$BASE_SHA"` (as
    the firmware build's path check does) and lists the changed paths with
    `git diff --no-renames --name-only "$BASE_SHA" HEAD`, so that a renamed
    file lists both its old and its new path; HEAD is the pull request's
    merge commit, so the list is the pull request's own changes on its base,
    the CI form of `AGENTS.md`'s `git diff --name-only origin/main...HEAD`;
  - prints the listed paths and the decision to the log;
  - appends `docs_only=true` when the list is not empty and every line of it
    matches `^(specs|docs/designs|docs/decisions)/.+\.md$` or is exactly
    `docs/product-spec.md`, `docs/delivery-system-design.md` or
    `docs/design-tree.md`, and `docs_only=false` otherwise, then exits 0;
  - exits non-zero, writing no output, when the fetch or the diff fails
    (the step runs under the default `bash -e`, and the diff's output is
    not piped into a command that would hide its status).

  A path git quotes (one with a character `core.quotePath` escapes) starts
  with `"` and so is not documentation.

- AC-4. **The documentation job.** Given the job `docs`, then its steps are,
  in order: `actions/checkout@v4`; `pnpm/action-setup@v4` with no `with`;
  `actions/setup-node@v4` with `with: { node-version: 26, cache: pnpm }`;
  `run: pnpm install --frozen-lockfile`; and `run: pnpm test:docs`, each
  `run` step with no key but `run`. It has no Chromium install, no
  `rustup`, no `actions/cache` step and no other step.

- AC-5. **The gate.** Given the job `test`, then it has `needs` equal to the
  other eight job ids in AC-2's order, `if: always()`, and one step named
  `Every job succeeded` whose `env` has exactly two keys:
  `DOCS_ONLY: "${{ needs.changes.outputs.docs_only }}"`, and `RESULTS`,
  whose value is `<id>=${{ needs.<id>.result }}` for each id of `needs` in
  that order, separated by spaces. Its `run` prints `DOCS_ONLY` and each pair
  on its own line and exits 0 only when all of these hold, otherwise 1
  after printing each pair or value that broke them:
  - `RESULTS` holds exactly one pair for each of the eight ids;
  - `changes` is `success`;
  - `DOCS_ONLY` is `true` or `false`;
  - when `DOCS_ONLY` is `true`: `docs` is `success` and each of the six
    jobs of spec 244 is `skipped`;
  - when `DOCS_ONLY` is `false`: `docs` is `skipped` and each of the six is
    `success`.

  With `always()` the gate runs, and so fails, when a job it needs failed
  or was cancelled, instead of being skipped. When `changes` fails, the
  eight others are skipped and the gate fails on `changes`.

- AC-6. **The gate is tested.** Given `tools/hil/test/workflows.test.ts`,
  when it runs the gate's `run` with `bash -c`, `DOCS_ONLY` and `RESULTS`
  built from its `needs`, then it exits 0 for the two good patterns of AC-5
  (`DOCS_ONLY=true` with `changes` and `docs` `success` and the six
  `skipped`; `DOCS_ONLY=false` with `docs` `skipped` and the other seven
  `success`), and non-zero, one case each: for each good pattern, each of
  the eight ids set to each value of `failure`, `cancelled` and the one of
  `success` or `skipped` it does not have in that pattern; `DOCS_ONLY` empty
  or `yes`; `RESULTS` empty; and `RESULTS` with one pair left out.

- AC-7. Amended by [557-docs-tests-cover-every-docs-reader](../557-docs-tests-cover-every-docs-reader/spec.md) AC-1: the script runs five files, these three and then `tools/scheduler/test/quota-capacity-replay.test.ts` and `tools/test-affected/test/text-diffed-files.test.ts`, and `pnpm test:docs` prints `Test Files  5 passed (5)`. **The documentation checks are the ones that read the
  documentation.** Given the root `package.json`, then its `test` script is
  as on `main` and its `test:docs` script is `vitest run --project tests
  tools/scheduler/test/design-tree.test.ts
  tools/scheduler/test/spec.test.ts tools/scheduler/test/stages.test.ts`
  (one line, the same prefix as today). Given the spec 167 block of
  `tools/scheduler/test/workspace-config.test.ts`, then it expects those
  three files, in that order, and still checks that each exists and that
  `e2e-event-kinds.test.ts` is not among them. Given `pnpm test:docs`, then
  it passes and prints `Test Files  3 passed (3)`. Section 1's audit is the
  reason for the third file.

- AC-8. **The other tests that read `ci.yml`.** Given
  `tools/scheduler/test/workspace-config.test.ts`, then its Chromium check
  (spec 054, spec 244 AC-14) treats a job as running the suite when one of
  its steps' `run` is `pnpm test` or starts with `pnpm test ` (a space), so
  `docs`, whose only test step is `pnpm test:docs`, needs no Chromium
  install, and every variant it fails on today still fails. Its other
  checks read every job, `changes` and `docs` included, and still hold (at
  most one `pnpm/action-setup` per job, none with `with.version`; exactly
  one lint and one design-stage typecheck step in the file). Given
  `tools/hil/test/workflows.test.ts`'s `ci.yml` block, then it checks
  AC-2's job list and keys in place of spec 244 AC-1's, AC-3's and AC-4's
  jobs, AC-5's gate in place of spec 244 AC-11's, and AC-6's cases in place
  of spec 244 AC-12's; its other assertions (spec 244 AC-2 to AC-10, the
  23 former steps checked over the six jobs of spec 244, and the suite
  partition of spec 244 AC-4) are kept.

- AC-9. **`AGENTS.md` says what CI runs.** Given `AGENTS.md`, then in the
  paragraph of spec 167 AC-3 the sentence "Include its output, and say in
  your final message that the diff was documentation only and that the
  whole suite is left to CI's required `test` check, which runs `pnpm test`
  on every pull request." reads, word for word, "Include its output, and say
  in your final message that the diff was documentation only, that CI's
  required `test` check runs the same `pnpm test:docs` on such a pull
  request, and that the whole suite runs on every other pull request and on
  every push to `main`." Nothing else in `AGENTS.md` changes. The spec 167
  block of `workspace-config.test.ts` gains the assertion that `AGENTS.md`
  contains "the whole suite runs on every other pull request and on every
  push to `main`".

- AC-10. Amended by [417-ci-prints-changed-paths-with-commands-stopped](../417-ci-prints-changed-paths-with-commands-stopped/spec.md) AC-3: the step's standard output, with paths that hold workflow-command text, is tested in `tools/scheduler/test/ci-changes-step.test.ts`, and this criterion's file is unchanged. Amended by [560-ci-decision-test-removes-its-temp-repositories](../560-ci-decision-test-removes-its-temp-repositories/spec.md) AC-1: the two temporary repositories and the temporary file are removed in a `finally` when each run of the step returns. **The decision is tested.** Given `tools/hil/test/workflows.test.ts`,
  when it runs the `run` of AC-3's step with `bash -c` in a temporary git
  repository whose `origin` (a `file://` URL to a second temporary
  repository, which allows fetching any commit) holds the base commit, with
  `GITHUB_EVENT_NAME`, `BASE_SHA` and `GITHUB_OUTPUT` (a temporary file) set
  and HEAD a commit on top of the base, then `GITHUB_OUTPUT` holds:
  - `docs_only=true` when the head changes, alone or together, files under
    `specs/` (a `spec.md`, a `README.md`, and `specs/<n>/design/flow.md`),
    `docs/designs/`, `docs/decisions/`, and each of the three named top
    designs, by addition, edit and deletion;
  - `docs_only=false` when the head changes, alone or beside a
    documentation file, each of: `AGENTS.md`, `README.md`, `package.json`,
    `.github/workflows/ci.yml`, `docs/charter.md`, `docs/widget-abi.md`,
    `docs/designs/x.mdx`, `specs/<n>/design/a.png`,
    `specs/<n>/design/a.stories.mdx`, `specs/<n>/design/a.stories.tsx`,
    `tools/scheduler/test/design-tree.test.ts`, and a file named
    `specs/<n>/é.md`; when the head renames `tools/x.ts` to `specs/x.md`;
    when the head changes nothing (an empty commit); and when
    `GITHUB_EVENT_NAME` is `push`;
  - and the step exits non-zero when `BASE_SHA` names no commit of
    `origin`.

- AC-11. **The marks.** Given the four specs of the status line, then each
  named unit carries a plain mark naming this spec, written in this spec's
  PR, and their earlier text is unchanged.

## 4. Interfaces and files

The implementation PR edits:

- `.github/workflows/ci.yml` (sensitive path): the jobs `changes` and
  `docs`, the job-level `needs` and `if` of the six jobs, and the gate
  (AC-1 to AC-5). No new outbound call: `changes` runs the same
  `git fetch` of the base commit from `origin` as `firmware-build`'s path
  check; no new shell input from GitHub other than the base SHA, passed
  through `env` as today.
- `tools/hil/test/workflows.test.ts` (sensitive path): AC-6, AC-8, AC-10.
- `tools/scheduler/test/workspace-config.test.ts` (sensitive path): AC-7's
  file list in the spec 167 block, AC-8, and the assertion of AC-9.
- `AGENTS.md` (sensitive path): the one sentence of AC-9.
- `package.json` (sensitive path): the `test:docs` script gains
  `tools/scheduler/test/stages.test.ts` (AC-7).

`.github/`, `tools/hil/`, `tools/scheduler/`, `AGENTS.md` and `package.json` are sensitive
paths, so the implementation PR gets the security review (spec 006 AC-9).
Criterion 10 is not weakened: `pnpm test` and `vitest.config.ts` are
unchanged, `test:docs` only gains a test file, and the session rule is unchanged but for
its statement of what CI runs. Criterion 5: the merge gate of specs 001 and
006 still waits for the required check `test`, which this spec, once
merged, defines for a documentation-only pull request as `pnpm test:docs`;
nothing that criteria 6 to 9 name changes, and no file of `docs/charter.md`
or `agents/` is edited. A documentation-only pull request cannot change
the workflow or the scripts that judge it (section 1).

The spec PR itself adds this file, lists it under `## Children` in
`docs/delivery-system-design.md`, and writes the marks of the status line
on `specs/054-ci-installs-chromium-with-its-libraries/spec.md`,
`specs/106-firmware-project-and-hil/spec.md`,
`specs/167-docs-only-diff-runs-docs-checks/spec.md` and
`specs/244-ci-checks-run-in-parallel-jobs/spec.md`.

## 5. Verification

- `pnpm test` from the repository root passes, with AC-6's, AC-8's and
  AC-10's tests; `pnpm test:docs` prints `Test Files  3 passed (3)`.
- `git diff main --stat` lists exactly the five files of section 4.
- The implementation PR changes `.github/workflows/`, so its own CI run is
  not documentation only: its run page shows `changes`, the six jobs and
  `test`, with `docs` skipped, and `test` green. The PR description gives
  the `changes` job's duration and the log line with its decision.
- The first documentation-only spec PR after the merge: its run shows
  `changes`, `docs` and `test` with the six skipped, `test` green, and
  `gh run view --json jobs` gives the run's wall time, expected under 5
  minutes.
- The issue's measure, for the next delivery reflection: spec PR verify
  under about 5 minutes, verify's share of chain time down by about half,
  no `main_green` or `main_red` block caused by a documentation-only merge
  in the block causes of spec 229, and `post_merge_defects` not rising.

## 6. Open decisions

None.
