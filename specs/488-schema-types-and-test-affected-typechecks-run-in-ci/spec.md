# 488. CI runs the typechecks of the schema types and the affected-test packages

Status: written 2026-12-26 from the delivery-system design for issue #1461;
specs derived from that design need no maintainer approval (design section
11). Amends
[244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md)
AC-2 (the last steps of the `node-e2e` job) and
[299-hil-and-hardware-check-typechecks-run-in-ci](../299-hil-and-hardware-check-typechecks-run-in-ci/spec.md)
AC-1 (the job's steps from the eighth to the last), AC-3 (the table of the
guard) and AC-4 (the two assertions that pin the step list), all four marked
in this spec's PR (spec 039). Both specs are built (their building issues
#619 and #636 are closed), so the marks are plain and this spec's build
carries them out.
Not a correction of a landed spec (spec 200): no landed criterion asks CI to
run either script, and spec 299 AC-1 asks for a step list this spec changes.
Class: tooling. Domain: automation (sensitive paths: the `ci` workflow under
.github/, one test file under tools/hil/ and one under tools/scheduler/;
process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 4 (the chain has no human stops, so what guards the
code must run somewhere no agent can skip);
[299-hil-and-hardware-check-typechecks-run-in-ci](../299-hil-and-hardware-check-typechecks-run-in-ci/spec.md)
AC-1, AC-3 and AC-4 (the same gap closed for the HIL harness and the
hardware check: two CI steps, a guard that holds its packages in one table,
and the test that pins the job's steps) and section 2 (it left these two
packages, and the general rule, out by name);
[431-recovery-data-inventory](../431-recovery-data-inventory/spec.md) AC-1
(the step `pnpm -F @panelator/recovery typecheck`, which follows the hardware
check's and is the job's last step on `main`);
[244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md)
AC-2 (the `node-e2e` job and its steps after `pnpm test`);
[210-screen-config-and-type-sharing](../210-screen-config-and-type-sharing/spec.md)
section 4 (the package `@panelator/schema-types` and its scripts `generate`
and `typecheck`; no criterion says what runs `typecheck`);
[263-stages-run-affected-tests](../263-stages-run-affected-tests/spec.md)
AC-1 (the package `@panelator/test-affected` and its `typecheck` script) and
AC-8 (`pnpm test:affected` runs a touched package's `typecheck` on a stage's
machine, which is evidence for the stage and not a check on the PR).

## 1. Goal

`tools/schema-types/package.json` and `tools/test-affected/package.json` each
have a `typecheck` script, `tsc --noEmit -p tsconfig.json`. Nothing that a
pull request must pass runs either. The root `pnpm test` is `vitest run`,
which strips types and checks none, and `node` runs both packages' sources
the same way. The `ci` workflow's `node-e2e` job runs the typechecks of
`@panelator/scheduler`, `@panelator/design-stage`, `@panelator/hil`,
`@panelator/hardware-check` and `@panelator/recovery`, and not these two.
`pnpm test:affected` runs the script of a package a diff touches (spec 263
AC-8), but that is a stage's own run on its own machine: it is no check on
the pull request, and it does not run for a PR opened by hand. So a type
error can merge in the package that generates the web app's wire types from
the JSON Schemas, or in the one that chooses which tests a stage runs.

This spec adds two steps to the `node-e2e` job that run the two scripts, two
rows to the table of spec 299's guard, and one rule beside that guard: every
package under `tools/` that has a `typecheck` script has its step in CI. With
these two covered, all seven such packages have one, so the rule that spec
299 section 2 left out (it would have failed on these two) can hold.

What the scripts do today (measured while writing this spec, in the issue's
worktree at `main`'s commit f7df699e, after `pnpm install --frozen-lockfile`,
TypeScript 7.0.2):

- `pnpm -F @panelator/schema-types typecheck` exits 0 with no diagnostic;
  `tsc` itself takes about 0.5 s. `tsc --listFiles` shows the 3 files of the
  package that the program holds: the one `.ts` file under
  `tools/schema-types/src/` and the two under `tools/schema-types/test/`.
- `pnpm -F @panelator/test-affected typecheck` exits 0 with no diagnostic,
  in about 0.5 s as well. Its program holds 20 files of the package: the 7
  under `tools/test-affected/src/` and the 13 under
  `tools/test-affected/test/` (its fixtures included).
- Both `tsconfig.json` files have `strict: true`, the `include`
  `src/**/*.ts` and `test/**/*.ts`, and no `exclude` or `files` key. Neither
  package has a `.ts` file anywhere else.
- A file `src/zz-probe.ts` holding
  `export const probe: number = "not a number";` in either package makes that
  package's script print `error TS2322` and exit 1. (Both files were removed
  again.)

So nothing has to be fixed before the steps are added.

**CI steps, not tests inside `pnpm test`** *(agent's call)*. Spec 299 section
1 made this choice for its two packages, spec 122 for the design package and
spec 431 for the recovery package, and the reasons hold here: the other five
typechecks are steps already, and a step adds no child process to a suite
whose timing-sensitive tests time out when the machine is busy. A stage still
sees the error before CI does, because `pnpm test:affected` runs the script
of every package under `tools/` that its diff touches.

**Where, and in which order** *(agent's call)*. The steps go at the end of
`node-e2e`, after `pnpm -F @panelator/recovery typecheck`, first the schema
types and then the affected-test package (the order of their directories'
names and of the issue's title). The job's first fourteen steps stay as they
are, so every earlier criterion on them holds as written: the first ten of
spec 115 AC-18, the design package's typecheck directly after its lint (spec
122 AC-2), and the recovery step after the hardware check's (spec 431 AC-1).
The cost is the marks on spec 244 AC-2 and spec 299 AC-1 and AC-4, which
give the job's last steps.

**Two steps, one for each package** *(agent's call)*, each a `run` with no
other key, like the six before them: a failed step then names the package in
the job's log, which is what verify hands the fix stage (spec 244 AC-13).

**Two rows, and the rule beside them** *(agent's call)*. Spec 299's guard in
`tools/scheduler/test/workspace-config.test.ts` holds its packages in one
table, and each row is checked for its step, its script and what its
`tsconfig.json` covers, so two rows guard the two new steps as the three
there are guarded. A table guards only the packages somebody wrote into it:
these two had the script for months and no step. The rule of AC-4 closes
that: the test lists the packages under `tools/` from the file system and
asks each one that has the script for its step, so a package added later
with a `typecheck` script and no step fails `pnpm test` in the PR that adds
it. The rule is limited to `tools/`, where every such package gets a CI
step. The three workspace packages outside it that have the script (`web/`,
`web/simulator/` and `console/`) have theirs run by tests inside `pnpm test`
(`web/checks.test.ts` and `tools/scheduler/test/console-package.test.ts`) and
get no step.

**What the rule asks of a package with no row** *(agent's call)*. The step,
the script's `tsc --noEmit`, and a `tsconfig.json` that is strict, includes
something and excludes nothing. It asks for no particular glob, because the
globs differ by package (the scheduler's has `bin/**/*.ts`, the design
package's has `.tsx` files and a second project that spec 298's block
guards). On `main` this is what it asks of `@panelator/scheduler` and
`@panelator/design-stage`, the two packages with the script and no row, and
both meet it. Neither gets a row here: the issue asks for two.

## 2. Out of scope

- Changing either `typecheck` script, either `tsconfig.json`, either
  `package.json`, or any source or test file of `tools/schema-types/` and
  `tools/test-affected/`, with the one exception AC-2 gives for a type error
  that reaches `main` before the implementation. `pnpm test:affected`
  selects and runs what it does on `main`.
- A CI step, or the rule of AC-4, for the `typecheck` scripts of `web/`,
  `web/simulator/` and `console/`, which tests inside `pnpm test` run, and
  for any other script of any package (`lint`, `generate`, `test`).
- Rows in the table for `@panelator/scheduler` and
  `@panelator/design-stage`, and any change to the blocks of
  `tools/scheduler/test/workspace-config.test.ts` for specs 035, 054, 055,
  122, 167, 298 and 302.
- Running either typecheck from `pnpm test`, from the root `package.json`,
  or from a stage's instructions (`AGENTS.md`, the profiles).
- Any step of `ci.yml` other than the two added, any other job, the `test`
  gate and its `needs`, and the job's time limit (45 minutes, against about
  two seconds added).
- `tools/README.md`. It has no bullet for `schema-types/` or
  `test-affected/`, so there is no sentence on a typecheck command to bring
  in line, as spec 299 AC-5 did for its two packages. This spec's run
  reports the two missing bullets as a finding.
- A mark on spec 299 section 2. Its first two bullets say what that spec
  left out, which stays true of that spec.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

- AC-1. **CI runs both scripts.** Given `.github/workflows/ci.yml`, when the
  steps of the job `node-e2e` are read, then its steps from the eighth to the
  last are nine `run`s, in this order: `pnpm test` (with
  `env: { PANELATOR_TEST_PART: e2e-chains }`, as on `main`),
  `pnpm -F @panelator/scheduler typecheck`,
  `pnpm -F @panelator/design-stage lint`,
  `pnpm -F @panelator/design-stage typecheck`,
  `pnpm -F @panelator/hil typecheck`,
  `pnpm -F @panelator/hardware-check typecheck`,
  `pnpm -F @panelator/recovery typecheck`,
  `pnpm -F @panelator/schema-types typecheck` and
  `pnpm -F @panelator/test-affected typecheck`. The last two are new: they
  follow the recovery package's typecheck, the schema types first, and are
  the job's last steps. Each new step has no key but `run` (no `name`, no
  `if`, no `continue-on-error`, no `env`), so its failure fails `node-e2e`
  and, through the `needs` of the `test` job, the required check. Across all
  jobs there is exactly one step with each of the two new `run`s. No other
  step of any job is added, removed, moved or changed, and no comment is
  removed or changed; one comment line directly above the two new steps may
  say what they are. The job's first fourteen steps are as on `main`.
- AC-2. **The scripts and what they cover are as on `main`.** Given
  `tools/schema-types/package.json` and `tools/test-affected/package.json`,
  when their `scripts` are read, then `typecheck` is
  `tsc --noEmit -p tsconfig.json` in both, and no script, dependency or other
  key of either file changes. Given `tools/schema-types/tsconfig.json` and
  `tools/test-affected/tsconfig.json`, then both are unchanged:
  `compilerOptions.strict` is `true`, each includes `src/**/*.ts` and
  `test/**/*.ts`, and neither has an `exclude` or a `files` key. Given the
  implementation PR's head, when the two steps of AC-1 run in CI, then each
  script exits 0 with no diagnostic. Given a type error in an included file
  (for example a new `src/zz-probe.ts` in either package holding
  `export const probe: number = "not a number";`), then that package's script
  prints the error and exits non-zero.

  **A type error that reached `main` first** *(agent's call)*. If either
  script fails on `main` when the implementation starts, the implementation
  PR fixes the reported files of that package by a change to types alone (an
  annotation, a narrowing, an `import type`, a type's declaration) that
  changes no value the code computes, no file it writes and no assertion of a
  test, and its description names each file, line and diagnostic. It changes
  no other file of either package, and nothing in either when both scripts
  pass, which is the case at f7df699e. The alternative, stopping with a
  finding as spec 299 AC-2 does, would leave the issue unbuildable for an
  error of a few lines; neither directory is a sensitive path.
- AC-3. **The guard's table holds the two packages.** Given
  `tools/scheduler/test/workspace-config.test.ts`, then the table of the
  block that spec 299 AC-3 describes holds two more rows, after the three it
  has on `main`: the name `@panelator/schema-types` with the directory
  `tools/schema-types`, and the name `@panelator/test-affected` with the
  directory `tools/test-affected`, each with the globs `src/**/*.ts` and
  `test/**/*.ts`, in that order. The block's two tests then assert for each
  of the five rows what spec 299 AC-3 lists: exactly one step in the whole
  file has the `run` `pnpm -F <name> typecheck`, and it is in the job
  `node-e2e`; that step comes after the step of its job whose `run` is
  `pnpm install --frozen-lockfile`; it has no key but `run`; the package's
  `typecheck` script, split on whitespace, holds `tsc`, then `--noEmit`; and
  the package's `tsconfig.json` has `compilerOptions.strict` equal to `true`,
  an `include` that holds each of the row's globs, and no `exclude` key. The
  test of the real files passes for the five rows, and the test of the
  eleven variants of spec 299 AC-3 (built from the parsed files, not by
  editing the real ones) finds each variant caught for each of the five. The
  three rows there on `main`, the function that lists a row's problems and
  the eleven variants are unchanged; the block's title may name this spec.
- AC-4. **Every package under `tools/` with the script has its step.** Given
  `pnpm test` from the repository root, then a test in
  `tools/scheduler/test/workspace-config.test.ts`, in the block of AC-3 or in
  a `describe` block of its own directly after it, lists the packages it
  checks by reading the file system when it runs: every directory directly
  under `tools/` that holds a `package.json` whose `scripts.typecheck` is a
  string. The test holds no list of these packages and no count of them. It
  asserts:
  - the listed names include every name in the table of AC-3, so the listing
    is not empty and a row whose package lost its script is seen here too;
  - for each listed package, with the `name` of its `package.json`: exactly
    one step in the whole of `ci.yml` has the `run`
    `pnpm -F <name> typecheck`, and it is in the job `node-e2e`; that step
    comes after the step of its job whose `run` is
    `pnpm install --frozen-lockfile`; and it has no key but `run`;
  - for each listed package: its `typecheck` script, split on whitespace,
    holds `tsc`, then `--noEmit`; and the `tsconfig.json` in its directory
    has `compilerOptions.strict` equal to `true`, an `include` that is an
    array with at least one entry, and no `exclude` key. A package with the
    script and no `tsconfig.json` is a failure of the test.

  The test passes on the implementation PR. On `main` at f7df699e with the
  steps of AC-1 the listed packages are seven, `@panelator/design-stage`,
  `@panelator/hardware-check`, `@panelator/hil`, `@panelator/recovery`,
  `@panelator/scheduler`, `@panelator/schema-types` and
  `@panelator/test-affected`, and each meets every assertion: the scheduler's
  and the design package's steps are the ninth and eleventh of `node-e2e`,
  each once in the file with no key but `run`, the design package's script
  begins `tsc --noEmit`, and both `tsconfig.json` files are strict with an
  `include` and no `exclude`. A package that reaches `main` before the
  implementation is listed like the others and needs no change to the test.

  The test fails for each of these variants, built in the test from the
  parsed files and not by editing the real ones:
  - for each listed package: its step removed from the parsed jobs; its step
    given `continue-on-error: true`; its script as `tsc -p tsconfig.json`;
    its `tsconfig.json` with `strict` set to `false`; with `include` set to
    `[]`; and with an `exclude` of `["test"]` added;
  - one package more in the listing that has no step: the name
    `@panelator/zz-probe`, the script `tsc --noEmit -p tsconfig.json` and the
    `tsconfig.json` of `tools/test-affected/`, checked against the real
    parsed jobs. This is the case the rule exists for: a package under
    `tools/` with the script and no step.

  So the function that lists a package's problems takes the parsed jobs and
  the package's name, scripts and `tsconfig.json` as arguments, as the
  functions of the blocks beside it do. It may be the function of spec 299's
  block with the glob check made to depend on the row, or a second function;
  either way what spec 299's block asserts for a row is unchanged.
- AC-5. **The test that pins the job's steps follows.** Given
  `tools/hil/test/workflows.test.ts`, then in its `ci.yml` block the
  assertion on the `run`s of `node-e2e` from its eighth step to its last
  expects the nine of AC-1 in order, and the assertion that a `run` occurs
  exactly once across all jobs covers the two new `run`s beside the six it
  covers on `main`. Every other assertion of the file is as on `main` and
  still passes with no edit: that each step after `pnpm test` has no key but
  `run` (which now reaches the two new steps), the seven setup steps of both
  Node jobs, the table of the former steps of spec 244 AC-10 (the two new
  steps were never among them, and the table is not extended), the gate, the
  time limits and the suite's parts. The title of the changed test may name
  this spec.
- AC-6. **What specs 244 and 299 now say.** Given
  [244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md),
  then its AC-2 carries a mark pointing at AC-1 of this spec, before the mark
  of spec 299 that it already carries: the recovery package's typecheck is
  followed by the two new steps, which are the job's last, and each of their
  `run`s occurs exactly once across all jobs. Given
  [299-hil-and-hardware-check-typechecks-run-in-ci](../299-hil-and-hardware-check-typechecks-run-in-ci/spec.md),
  then its AC-1 carries a mark pointing at AC-1 of this spec (the steps from
  the eighth to the last are nine, and its two are no longer the last), its
  AC-3 a mark pointing at AC-3 of this spec (the table holds five packages,
  and the rule of AC-4 stands beside it) and its AC-4 a mark pointing at AC-5
  of this spec (both assertions expect the two new `run`s too). The rest of
  those criteria stands. Spec 431 AC-1 (the recovery step after the hardware
  check's, with no key but `run`), spec 122 AC-2 (the design package's
  typecheck directly after its lint, once in the file) and spec 115 AC-18
  (the first ten steps) hold as written and get no mark. The spec PR writes
  the four marks; the implementation PR changes no `spec.md`.
- AC-7. **Everything still passes.** Given the implementation PR, when the
  `ci` workflow runs, then `pnpm test` (with the two rows of AC-3, the test
  of AC-4, the changed assertions of AC-5 and the other blocks of
  `tools/scheduler/test/workspace-config.test.ts` as on `main`), the six
  typecheck and lint steps that `node-e2e` has on `main`, and the two new
  steps pass, and the `test` check is green.

## 4. Interfaces and files

This list is the implementation's file scope.

- `.github/workflows/ci.yml` (a sensitive path): two steps added at the end
  of the job node-e2e, the two new runs of AC-1 in its order, each a list
  item with the one key run, and at most one comment line directly above
  them. Nothing else in the file changes.
- `tools/scheduler/test/workspace-config.test.ts` (a sensitive path): the
  two rows of AC-3 in the table of spec 299's block, and the test of AC-4
  with its variants, in that block or in a block directly after it. The new
  test uses the file's existing helper that returns the steps of every job,
  reads each package's manifest and TypeScript project by parsing them as
  JSON, and lists the directories with the directory-listing function of
  Node's file-system module, which the file's import line gains. The other
  blocks of the file are unchanged.
- `tools/hil/test/workflows.test.ts` (a sensitive path): the two assertions
  of AC-5 (the expected list of the job's steps after the seven setup steps
  gains the two new runs, and so does the list of runs that must occur
  exactly once), and optionally the title of the test that holds them.
  Nothing else in the file changes.
- `tools/schema-types/` and `tools/test-affected/`: no file, unless AC-2's
  paragraph on a type error that reached main first applies; then only the
  files the failing script reports, changed in their types alone.

The tests that pin what this spec changes, found by searching every test
file and test directory of the repository for the workflow's file name, for
the job's name, for spec 299, spec 431 and spec 244 with their criterion
numbers, for the two packages' names and for the runs of the job's steps:
the HIL workflow test listed above holds the two assertions the new steps
make false; the scheduler's workspace-configuration test listed above holds
spec 299's block, which gains the rows, and its blocks for specs 054, 055
and 122 read the job's steps and hold with the two new ones after them; the
recovery package's absence test reads the sentence on CI's typecheck in the
tools README, which this spec leaves alone; the selection and naming tests
of the affected-test package name the two packages in fixtures of their own
and read no workflow step; the other test files that name the workflow (the
scheduler's chain, driver, loop, schema, glob, firmware, yanked, fix-body,
changes-step and e2e tests) use its path as a string or read the job
`changes`. So one existing test file changes two assertions, and one gains
two rows and a test.

Not changed, and named here only so that a reader sees it: the two packages'
manifests and TypeScript projects (AC-2), every other file under tools/hil/
and tools/scheduler/, the root manifest, the vitest configuration, the tools
README and AGENTS.md.

The spec PR itself adds this file, writes the marks on spec 244's AC-2 and
on spec 299's AC-1, AC-3 and AC-4, and lists this spec under the Children
heading of the delivery-system design. The implementation PR changes none of
these.

The `ci` workflow, the HIL harness's directory and the scheduler's directory
are sensitive paths (the list under agents/), so the implementation PR gets
the security review (spec 006 AC-9). The change does not drop, skip or narrow
what `pnpm test` runs or what the `ci` workflow runs: it adds two steps to
the workflow and a test and two rows to the suite, and the two assertions it
edits are widened to expect more steps, not fewer. This spec plans no change
to the charter, to a protected maintainer decision, to the sensitive-path
list, to the security review criteria, or to what routes a sensitive diff to
the security review. It adds, moves and reclassifies no persistent data
store.

## 5. Verification

No step here gives the review a command to run. A check is a test that
`pnpm test` runs, a step of the `ci` workflow, something the review reads, or
a command named as the implement stage's.

- AC-1: the test of AC-5 in `pnpm test` pins the nine `run`s, their order,
  that each of the steps after `pnpm test` has no key but `run`, and that
  each of the eight typecheck and lint `run`s occurs once in the file. The
  review reads the diff of `.github/workflows/ci.yml` it is handed: two
  added step lines at the end of the `node-e2e` job, at most one added
  comment line above them, and no removed line.
- AC-2: the two new steps run both scripts on the implementation PR, in the
  `node-e2e` job that the required `test` check needs, so a green check is
  both scripts exiting 0. The review reads the list of changed files it is
  handed: it holds no file under `tools/schema-types/` or
  `tools/test-affected/`, or, where the paragraph on a type error applies,
  only files the pull request's description names with their diagnostics,
  whose diff the review reads as a change to types alone. That a type error
  fails each script was measured for this spec (section 1); the implement
  stage may repeat it with an uncommitted `src/zz-probe.ts`, which it
  deletes again, and no criterion rests on its report.
- AC-3, AC-4: tests in `pnpm test`, in
  `tools/scheduler/test/workspace-config.test.ts`. The review reads that the
  table has the five rows, that the listing of AC-4 comes from the file
  system with no list of names or count beside it, and that each variant of
  AC-4 is built and asserted. The step
  `pnpm -F @panelator/scheduler typecheck` type-checks the changed file,
  which that package's `tsconfig.json` includes.
- AC-5: a test in `pnpm test`; the step `pnpm -F @panelator/hil typecheck`
  type-checks the changed file. The review reads the diff of
  `tools/hil/test/workflows.test.ts`: the two lists gain the two `run`s and
  nothing else changes but, at most, the test's title.
- AC-6: the marks are on `main` when the implementation starts, written by
  the spec PR, and `pnpm test:docs` passes on the spec PR. The review of the
  implementation PR reads the list of changed files: it holds no `spec.md`.
- AC-7: the conclusion of the required `test` check on the implementation
  PR. Before that, the implement stage runs `pnpm test:affected` from the
  repository root once, when the work is done; the diff touches `.github/`,
  so it runs the whole `pnpm test`.
- For the implement stage only, before it changes `ci.yml`: with the rows of
  AC-3 and the test of AC-4 written and the workflow as on `main`, the test
  of the real files in spec 299's block fails for the two new rows and the
  test of AC-4 fails for the same two packages, each naming the missing
  step, and for no other package. It reports this in the pull request's
  description; no criterion rests on the report, since the variants of AC-3
  and AC-4 with a step removed assert the same in `pnpm test`.

## 6. Open decisions

None.
