# 299. CI runs the typechecks of the HIL harness and the hardware check

Status: written 2026-12-18 from the delivery-system design for issue #636;
specs derived from that design need no maintainer approval (design section
11). Amends
[244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md)
AC-2 (the last steps of the `node-e2e` job), marked in this spec's PR (spec
039). Spec 244 is built (its building issue #619 is closed), so the mark is
plain and this spec's build carries it out.
Not a correction of a landed spec (spec 200): no landed criterion asks CI to
run either script, and spec 244 AC-2 asks for a step list this spec changes.
Class: tooling. Domain: automation (sensitive paths: the `ci` workflow under
.github/, one test file under tools/hil/ and one under tools/scheduler/;
process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 4 (the chain has no human stops, so what guards the
code must run somewhere no agent can skip);
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md)
section 5 (the package `@panelator/hil`, its `tsconfig.json` and its scripts
`hil`, `restore` and `typecheck`; no criterion says what runs `typecheck`);
[119-hardware-carrier-pcb](../119-hardware-carrier-pcb/spec.md) AC-9
and section 4 (the package `@panelator/hardware-check`; its `typecheck`
script arrived with that implementation and no spec names it);
[122-design-stage-typecheck-runs-in-ci](../122-design-stage-typecheck-runs-in-ci/spec.md)
AC-2 and AC-3 (the same gap closed for the design package: a CI step and a
test that guards the step, the script and what the script covers; section 2
there left `tools/hil/` to its own piece of work, this one);
[244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md)
AC-2 (the `node-e2e` job, which runs the scheduler typecheck and the design
package's lint and typecheck after its part of `pnpm test`);
[263-stages-run-affected-tests](../263-stages-run-affected-tests/spec.md)
AC-8 (`pnpm test:affected` runs a touched package's `typecheck` on a stage's
machine, which is evidence for the stage and not a check on the PR).

## 1. Goal

`tools/hil/package.json` and `tools/hardware-check/package.json` each have a
`typecheck` script, `tsc --noEmit -p tsconfig.json`. Nothing that a pull
request must pass runs either. The root `pnpm test` is `vitest run`, which
strips types and checks none. The `ci` workflow runs the typechecks of
`@panelator/scheduler` and `@panelator/design-stage` as steps of its
`node-e2e` job, and the web, simulator and console packages have theirs run
by tests inside `pnpm test`. The HIL workflow installs `@panelator/hil` and
runs it with `node`, which also strips types. `pnpm test:affected` runs the
script of a package a diff touches (spec 263), but that is a stage's own run
on its own machine: it is no check on the pull request, and it does not run
for a PR opened by hand. So a type error in the HIL harness, which flashes the test
board and handles the rig's WiFi passphrase, or in the hardware check can
merge.

This spec adds two steps to the `node-e2e` job that run the two scripts, and
a test in `pnpm test` that fails when a step, a script or what a script
covers goes away.

What the scripts do today (measured while writing this spec, in a worktree of
`main` at commit 5beaaa3f, after `pnpm install --frozen-lockfile`, TypeScript
7.0.2):

- `pnpm -F @panelator/hil typecheck` exits 0 with no diagnostic, in about
  1.3 s. `tsc --listFiles` shows the 62 files of the package that the program
  holds: every `.ts` file under `tools/hil/src/` (40, of which 16 under
  `src/suite/`) and under `tools/hil/test/` (22). That is `tsconfig.json`'s
  `include`, `src/**/*.ts` and `test/**/*.ts`, under `strict: true`. The
  package has no `.ts` file anywhere else.
- `pnpm -F @panelator/hardware-check typecheck` exits 0 with no diagnostic,
  in about 0.9 s. Its program holds the package's one file,
  `tools/hardware-check/test/hardware.test.ts`; `tsconfig.json`'s `include`
  is `test/**/*.ts`, under `strict: true`. The issue says this result was not
  known; it is clean, so nothing has to be fixed before the step is added.
- A file `tools/hil/src/zz-probe.ts` holding
  `export const probe: number = "not a number";` makes the first script print
  `error TS2322` and exit 1, and the same line in
  `tools/hardware-check/test/zz-probe.ts` does the same to the second. (Both
  files were removed again.)
- Neither `tsconfig.json` has an `exclude` or a `files` key.

**CI steps, not tests inside `pnpm test`** *(agent's call)*. Spec 122 section
1 made this choice for the design package's typecheck and spec 055 for its
lint, for reasons that hold here: the scheduler's typecheck is already a
step, and a step adds no child process to a suite whose timing-sensitive
tests time out when the machine is busy (issue #545, spec 278). A stage still
sees the error before CI does, because `pnpm test:affected` runs the script
of every package under `tools/` that its diff touches.

**Which job, and where** *(agent's call)*. The steps go at the end of
`node-e2e`, after the design package's typecheck, first the HIL harness and
then the hardware check. That job already holds the other typechecks and has
the whole workspace installed; `node-rest` is a matrix of two shards and
would run each script twice. Putting the steps last leaves the job's first
eleven steps as they are, so the first ten are still those of spec 115 AC-18
and the design package's typecheck is still directly after its lint, as spec
122's test requires. The cost is one mark, on spec 244 AC-2, which says the
design package's typecheck is the job's last step.

**Two steps, one for each package** *(agent's call)*. A failed step then
names the package in the job's log, which is what verify hands the fix stage
(spec 244 AC-13), and each step is a `run` with no other key, like the three
before it. One step running both with `&&` would save nothing: the two
scripts take about two seconds together.

**The test that guards them lives beside spec 122's** *(agent's call)*, in
`tools/scheduler/test/workspace-config.test.ts`, which already reads every
job of `ci.yml` and holds the guards of the Chromium install, the design
package's lint and its typecheck. `tools/hil/test/workflows.test.ts` pins the
job's step list exactly and has to change with it (AC-4), but it reads no
package manifest; the guard of the scripts and their `tsconfig.json` files is
written once, for both packages, where the same guard for the design package
is.

## 2. Out of scope

- The `typecheck` scripts of `@panelator/schema-types` and
  `@panelator/test-affected`. No CI step and no test runs them either; both
  exit 0 on `main` at 5beaaa3f. The issue names two packages, so this spec
  covers those two, and this spec's run reports the other two as a finding.
- A general rule that every workspace package with a `typecheck` script has a
  CI step, and a test that enforces one. It would fail on `main` for the two
  packages above until they are covered.
- Running either typecheck from `pnpm test`, from the root `package.json`,
  from `.github/workflows/hil.yml` or from a stage's instructions
  (`AGENTS.md`, the profiles). `pnpm test:affected` and `tools/test-affected/`
  are unchanged.
- Changing either `typecheck` script, either `tsconfig.json`, either
  `package.json`, any source or test file of `tools/hardware-check/`, any
  file of `tools/hil/` other than the one test file of AC-4, the catalog,
  `pnpm-workspace.yaml` or the lockfile.
- Any step of `ci.yml` other than the two added, any other job, the `test`
  gate and its `needs`, and the job's time limit (spec 265 AC-3: 45 minutes,
  against about two seconds added).
- The checks of spec 122 and spec 298 on the design package's script, and the
  blocks of `tools/scheduler/test/workspace-config.test.ts` for specs 035,
  054, 055, 122 and 167: unchanged.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

- AC-1. Amended by [488-schema-types-and-test-affected-typechecks-run-in-ci](../488-schema-types-and-test-affected-typechecks-run-in-ci/spec.md) AC-1: the steps of `node-e2e` from the eighth to the last are nine `run`s, the six of this criterion, then `pnpm -F @panelator/recovery typecheck` (spec 431 AC-1), then `pnpm -F @panelator/schema-types typecheck` and `pnpm -F @panelator/test-affected typecheck`, which are the job's last steps. **CI runs both scripts.** Given `.github/workflows/ci.yml`, when the
  steps of the job `node-e2e` are read, then its steps from the eighth to the
  last are six `run`s, in this order: `pnpm test` (with
  `env: { PANELATOR_TEST_PART: e2e-chains }`, as on `main`),
  `pnpm -F @panelator/scheduler typecheck`,
  `pnpm -F @panelator/design-stage lint`,
  `pnpm -F @panelator/design-stage typecheck`,
  `pnpm -F @panelator/hil typecheck` and
  `pnpm -F @panelator/hardware-check typecheck`. The last two are new: they
  follow the design package's typecheck, the HIL harness first, and are the
  job's last steps. Each new step has no key but `run` (no `name`, no `if`,
  no `continue-on-error`, no `env`), so its failure fails `node-e2e` and,
  through the `needs` of the `test` job, the required check. Across all jobs
  there is exactly one step with each of the two new `run`s. No other step of
  any job is added, removed, moved or changed, and no comment is removed; a
  comment above the new steps may say what they are. The job's first eleven
  steps are as on `main`, so its first ten are those of spec 115 AC-18.
- AC-2. **The scripts and what they cover are as on `main`.** Given
  `tools/hil/package.json` and `tools/hardware-check/package.json`, when
  their `scripts` are read, then `typecheck` is
  `tsc --noEmit -p tsconfig.json` in both, and no script, dependency or other
  key of either file changes. Given `tools/hil/tsconfig.json` and
  `tools/hardware-check/tsconfig.json`, then both are unchanged:
  `compilerOptions.strict` is `true`, the first includes `src/**/*.ts` and
  `test/**/*.ts`, the second `test/**/*.ts`, and neither has an `exclude` or
  a `files` key. Given the implementation PR's head, rebased on `main`, when
  `pnpm -F @panelator/hil typecheck` and
  `pnpm -F @panelator/hardware-check typecheck` run from the repository root,
  then each exits 0 with no diagnostic. Given a type error in an included
  file (for example a new `tools/hil/src/zz-probe.ts` or
  `tools/hardware-check/test/zz-probe.ts` holding
  `export const probe: number = "not a number";`), then that package's script
  prints the error and exits non-zero. If a type error has reached `main` in
  either package after this spec was written, the implementation changes no
  file to fix it: it stops and reports the error (the file, the line and the
  diagnostic) as a finding, since the files of `tools/hil/` other than the one
  named in section 4 are outside its scope.
- AC-3. Amended by [488-schema-types-and-test-affected-typechecks-run-in-ci](../488-schema-types-and-test-affected-typechecks-run-in-ci/spec.md) AC-3: the table also holds `@panelator/schema-types` and `@panelator/test-affected`, each with the globs `src/**/*.ts` and `test/**/*.ts`, and beside the table a test asks every package under `tools/` that has a `typecheck` script for its step (that spec's AC-4). **A test guards the steps, the scripts and their coverage.** Given
  `pnpm test` from the repository root, then a test in
  `tools/scheduler/test/workspace-config.test.ts`, in a `describe` block of
  its own, reads `.github/workflows/ci.yml` (every job's steps),
  `tools/hil/package.json`, `tools/hil/tsconfig.json`,
  `tools/hardware-check/package.json` and
  `tools/hardware-check/tsconfig.json` relative to the test file, and asserts
  for each of the two packages, with the package's name and the globs of
  AC-2 held in one table:
  - exactly one step in the whole file has the `run`
    `pnpm -F <name> typecheck`, and it is in the job `node-e2e`;
  - that step comes after the step of its job whose `run` is
    `pnpm install --frozen-lockfile`;
  - that step has no key but `run`;
  - the package's `typecheck` script, split on whitespace, holds `tsc`, then
    `--noEmit`;
  - the package's `tsconfig.json` has `compilerOptions.strict` equal to
    `true`, an `include` that holds each of the package's globs (it may hold
    more), and no `exclude` key.

  The test passes on the implementation PR. It fails for each of these
  variants of the parsed files, for each of the two packages, built in the
  test as spec 122 AC-3 does and not by editing the real files: the step
  removed; a second copy of the step appended to `node-rest`; the step moved
  from `node-e2e` to the job `docs`, after that job's frozen install; the
  step given `continue-on-error: true`; the step given an `if`; the step
  moved to the front of its job, before the frozen install; the script
  removed; the script as `tsc -p tsconfig.json`; `strict` set to `false`; the
  package's first glob dropped from `include`; an `exclude` of `["test"]`
  added. The blocks already in the file are unchanged and still pass.
- AC-4. Amended by [488-schema-types-and-test-affected-typechecks-run-in-ci](../488-schema-types-and-test-affected-typechecks-run-in-ci/spec.md) AC-5: both assertions also expect the two `run`s of that spec's AC-1, after `pnpm -F @panelator/recovery typecheck`. **The test that pins the job's steps follows.** Given
  `tools/hil/test/workflows.test.ts`, then in its `ci.yml` block the
  assertion on the `run`s of `node-e2e` from its eighth step to its last
  expects the six of AC-1 in order, and the assertion that a `run` occurs
  exactly once across all jobs covers the two new `run`s beside the three it
  covers on `main`. Every other assertion of the file is as on `main` and
  still passes with no edit: that each step after `pnpm test` has no key but
  `run` (which now reaches the two new steps), the seven setup steps of both
  Node jobs, the 23 former steps of spec 244 AC-10 (the two new steps were
  never among them, and the list is not extended), the gate, the time limits
  and the suite's parts.
- AC-5. **The README names it.** Given `tools/README.md`, when the bullets of
  `hardware-check/` and `hil/` are read, then each says, where it names the
  package's `typecheck` command, that CI runs it (in the `node-e2e` job, on
  every pull request that is not documentation only and on every push to
  `main`). Nothing else in the file changes.
- AC-6. **What spec 244 now says.** Given
  [244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md),
  then its AC-2 carries a mark pointing at AC-1 of this spec: the design
  package's typecheck is no longer the last step of `node-e2e`, the two new
  steps follow it, and each of their `run`s occurs exactly once across all
  jobs, as each of the three before them does. The rest of that criterion
  stands: the seven setup steps of both Node jobs,
  `pnpm test` as the eighth step with its `env`, the order of the three
  steps after it, `node-rest`'s steps, and no `${{` in a `run`. Spec 122 AC-2
  (the design package's typecheck directly after its lint, once in the file)
  and spec 115 AC-18 (the first ten steps) hold as written and get no mark.
- AC-7. **Everything still passes.** Given the implementation PR, when the
  `ci` workflow runs, then `pnpm test` (with the new block, the changed
  assertions of AC-4 and the blocks of specs 035, 054, 055 and 122 beside
  the new one), the scheduler typecheck, the design package's lint and
  typecheck, and the two new steps pass, and the `test` check is green.

## 4. Interfaces and files

This list is the implementation's file scope.

- `.github/workflows/ci.yml` (a sensitive path): two steps added at the end
  of the job node-e2e, `- run: pnpm -F @panelator/hil typecheck` and then
  `- run: pnpm -F @panelator/hardware-check typecheck` (AC-1). Nothing else in
  the file changes.
- `tools/scheduler/test/workspace-config.test.ts` (a sensitive path): gains
  the `describe` block of AC-3, for example
  `describe("CI runs the typechecks of the HIL harness and the hardware check (spec 299)")`.
  It uses the file's existing helper that returns the steps of every job and
  the `yaml` package the file already imports, and reads the four JSON files
  by parsing them as JSON. A small local function returns the list of AC-3's
  violations for a given set of jobs, script map, tsconfig and table row; one
  test asserts it is empty for the real files and both rows, one asserts it
  is non-empty for each of AC-3's eleven variants of each row. Existing tests
  are unchanged. The block is added where a later rebase is least likely to
  conflict with the block spec 298's build adds to the same file (for
  example at the end of the file).
- `tools/hil/test/workflows.test.ts` (a sensitive path): the two assertions
  of AC-4 (the expected list of the job's steps after the seven setup steps
  gains the two new `run`s, and so does the list of `run`s that must occur
  exactly once). The test's title may name this spec. Nothing else in the
  file changes.
- `tools/README.md`: the words of AC-5 in the two bullets.

The tests that pin what this spec changes, found by searching every test
file and test directory of the repository for the workflow's file name, for
`spec 244` and its criterion numbers, for the two packages' names, for the
`run`s of the job's steps and for the README:
`tools/hil/test/workflows.test.ts` holds the two assertions the new steps
make false, listed above; the spec 122 block of
`tools/scheduler/test/workspace-config.test.ts` (the design package's
typecheck directly after its lint, exactly once) and the blocks of specs 035,
054 and 055 beside it hold with the new steps and are not edited; the other
test files that name the workflow (the scheduler's chain, driver, loop,
schema, glob, firmware, yanked and e2e tests, and the selection test of
tools/test-affected/) use its path as a string or read parts this spec leaves
alone; no test reads the two bullets of `tools/README.md`. So one existing
test file changes two assertions, and one gains a block.

Not changed, and named here only so that a reader sees it: the two packages'
manifests and TypeScript projects (AC-2), every other file under tools/hil/,
the HIL workflow, the root manifest, the vitest configuration and AGENTS.md.

The spec PR itself adds this file, writes the mark on spec 244's AC-2, and
lists this spec under `## Children` in the delivery-system design. The
implementation PR changes none of the three.

The `ci` workflow, the HIL harness's directory and the scheduler's directory
are sensitive paths (agents/sensitive-paths.txt), so the implementation PR
gets the security review (spec 006 AC-9). The change does not drop, skip or
narrow what `pnpm test` runs or what the `ci` workflow runs: it adds two
steps to the workflow and a test to the suite, and the two assertions it
edits are widened to expect more steps, not fewer. This spec plans no change
to the charter, to a protected maintainer decision, to the sensitive-path
list, to the security review criteria, or to what routes a sensitive diff to
the security review.

## 5. Verification

- AC-1: `git diff main -- .github/workflows/ci.yml` shows two added `run`
  lines at the end of the `node-e2e` job (and at most a comment line above
  them), and nothing else.
- AC-2: `pnpm -F @panelator/hil typecheck` and
  `pnpm -F @panelator/hardware-check typecheck` exit 0 from the repository
  root. `git diff main --stat -- tools/hil/ tools/hardware-check/` lists only
  `tools/hil/test/workflows.test.ts`. With an uncommitted `tools/hil/src/zz-probe.ts`
  holding the line of AC-2 the first script prints `error TS2322` and exits
  1; the same with `tools/hardware-check/test/zz-probe.ts` and the second
  script; both files are deleted again and `git status` shows no trace of
  them.
- AC-3, AC-4, AC-7: `pnpm test:affected` from the repository root (the diff
  touches `.github/`, so it runs the whole `pnpm test`) passes, including the
  new block and `tools/hil/test/workflows.test.ts`; the variant test shows
  each of the eleven variants is caught for each package.
  `pnpm -F @panelator/scheduler typecheck` is clean (the new block is in a
  file that script covers), and so are
  `pnpm -F @panelator/design-stage lint` and
  `pnpm -F @panelator/design-stage typecheck`.
- AC-5: `git diff main -- tools/README.md` shows the two bullets' typecheck
  sentences changed and no other change.
- AC-6: the mark is on `main` when the implementation starts (written by the
  spec PR); the implementation PR's diff holds no `spec.md`.
- AC-7: the implementation PR's `ci` check is green, with the steps
  `pnpm -F @panelator/hil typecheck` and
  `pnpm -F @panelator/hardware-check typecheck` in the `node-e2e` job's log
  after the design package's typecheck.

## 6. Open decisions

None.
