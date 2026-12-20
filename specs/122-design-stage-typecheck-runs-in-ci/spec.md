# 122. CI runs the design package's typecheck, and a spec records the script

Status: written 2026-12-04 from the delivery-system design for issue #265;
specs derived from that design need no maintainer approval (design section 11).
Class: tooling. Domain: automation (sensitive paths: `.github/workflows/ci.yml`,
under `.github/`, and `tools/scheduler/test/workspace-config.test.ts`, under
`tools/scheduler/`; process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 4 (the chain has no human stops, so what guards the
code must run somewhere no agent can skip);
[design-tree R5.Q4](../../docs/design-tree.md) (the decided frontend tooling
is "TS strict", which holds only where the compiler runs);
[029-design-stage](../029-design-stage/spec.md) AC-6 and section 5 (the
package, its `tsconfig.json` and its scripts `storybook`, `render` and
`test`; the `typecheck` script arrived with that implementation and no spec
names it);
[055-design-stage-lint-runs-in-ci](../055-design-stage-lint-runs-in-ci/spec.md)
AC-4 to AC-6 (the same gap closed for the package's lint: a CI step, a test
that guards it, and a verification that asks for the typecheck to be clean);
[115-simulator-engine](../115-simulator-engine/spec.md) AC-18 (the order of
the `test` job's first ten steps, which this spec leaves as it is).

## 1. Goal

`tools/design-stage/package.json` has a `typecheck` script,
`tsc --noEmit -p tsconfig.json`. It has been there since the package was
built (commit cc56a28, the implementation of spec 029), but spec 029 section
5 lists the scripts as `storybook`, `render` and `test`, and no spec says
what `typecheck` is for. Nothing runs it: the `ci` workflow runs `pnpm test`
(the root `vitest run`, which strips types and checks none), the scheduler's
typecheck and the package's lint (Biome and knip, neither of which checks
types). Spec 055's verification asks for the script to be clean, and nothing
holds a later PR to that. A type error in the package can merge.

This spec records the script and what it covers, adds one step to `ci.yml`
that runs it, and adds a test in `pnpm test` that fails when the step, the
script or the script's coverage goes away.

What the script does today (verified while writing this spec, in a worktree
of `main` at commit b6abde7, after `pnpm install --frozen-lockfile`):

- `pnpm -F @panelator/design-stage typecheck` exits 0 with no diagnostic
  (TypeScript 7.0.2). Nothing has to be fixed before the step is added.
- `tsc --listFiles` shows the nine files of the package that the program
  holds: `src/cli.ts`, `src/render.ts`, `src/viewports.ts`,
  `src/png-text.ts`, `src/css.d.ts`, `test/render.test.ts`,
  `test/fixtures/specs/900-fixture/design/sample.stories.tsx`,
  `.storybook/main.ts` and `.storybook/preview.ts`. That is `tsconfig.json`'s
  `include`: `src/**/*.ts`, `test/**/*.ts`, `test/**/*.tsx` and
  `.storybook/**/*.ts`, under `strict: true`.
- A file `src/zz-probe.ts` holding
  `export const probe: number = "not a number";` makes the script print
  `error TS2322` and exit 1. (The file was removed again.)
- The stories and kits under `specs/*/design/` are **not** in the program.
  The issue says the script covers them; it does not, and it cannot by adding
  a glob: with `../../specs/*/design/*.tsx` and `*.ts` added to `include`,
  `tsc` reports 919 errors, because a file under `specs/` cannot resolve
  `react`'s types from where it lives and the kits import `web/src/` modules
  written for a bundler's module resolution, not `nodenext`. Checking those
  files is a separate piece of work (section 2).

**A CI step, not a test inside `pnpm test`** *(agent's call)*. The console
and web packages have their scripts run by a test in the root suite
(`tools/scheduler/test/console-package.test.ts`, `web/checks.test.ts`); the
scheduler's typecheck and this package's lint are steps of the workflow. The
issue asks for a step, spec 055 made the same choice for this package's lint
and ruled out running it from `pnpm test`, and a step adds no child process
to a suite whose timing-sensitive tests already time out in local runs when
the machine is busy (issue #545). The cost is the one the scheduler's
typecheck already has: a stage sees the failure from CI, or from running the
script as its spec's verification asks, not from `pnpm test`.

**Where the step goes** *(agent's call)*: directly after the design-stage
lint step, so it is after the scheduler typecheck as the issue asks, and the
job's first ten steps stay as spec 115 AC-18 and the order assertion of
`tools/hil/test/workflows.test.ts` pin them. Directly after the scheduler
typecheck would put the two typechecks side by side, and would also make that
assertion fail and spec 115 AC-18's list wrong, for no gain: the steps do not
depend on each other.

## 2. Out of scope

- Type-checking the stories and kits under `specs/*/design/`. No `tsc` run
  covers them today (Storybook's build strips their types), and section 1
  shows it needs its own design: where those files resolve their
  dependencies from, and which module resolution fits files that import
  `web/src/`. Reported as a finding by this spec's run; `tsconfig.json` is
  not changed here.
- Any other package's typecheck: `tools/hil/` also has a `typecheck` script
  that no step and no test runs (reported as a finding by this spec's run);
  the console's and the web packages' run inside `pnpm test`.
- Running the typecheck from `pnpm test`, from the root `package.json`, or
  from a stage's instructions (`AGENTS.md`, the profiles).
- Changing the `typecheck` script, `tsconfig.json`, any source file of the
  package, the catalog, or `pnpm-workspace.yaml`.
- Any step of `ci.yml` other than the one added, and the tests that pin
  the others (`tools/hil/test/workflows.test.ts`, the spec 035, 054 and 055
  blocks of `workspace-config.test.ts`).
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

- AC-1. Amended by [298-design-stories-are-type-checked](../298-design-stories-are-type-checked/spec.md) AC-2: the script is `tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.designs.json`, whose second project type-checks the stories and kits under `specs/*/design/`, and `tsconfig.json` and its four globs stay as this criterion says. **The script and what it covers.** Given
  `tools/design-stage/package.json`, when its `scripts` are read, then
  `typecheck` is `tsc --noEmit -p tsconfig.json`, as on `main`, and the
  scripts `storybook`, `render`, `test` and `lint` are unchanged. The script
  is the package's type check: it compiles nothing and reports every type
  error, under `strict`, in the files `tools/design-stage/tsconfig.json`
  includes, which are the package's own (`src/**/*.ts`, `test/**/*.ts`,
  `test/**/*.tsx`, `.storybook/**/*.ts`) and not the stories under
  `specs/*/design/`. `tsconfig.json` is unchanged. Given the implementation
  PR, when `pnpm -F @panelator/design-stage typecheck` runs from the
  repository root or from `tools/design-stage/`, then it exits 0; given a
  type error in any included file (for example a new `src/*.ts` holding
  `export const probe: number = "not a number";`), then it prints the error
  and exits non-zero.
- AC-2. Amended by [244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md) AC-2: the step runs in the `node-e2e` job, whose failure fails the `test` job through its `needs`, and the first ten steps of spec 115 AC-18 are that job's. **CI runs it.** Given `.github/workflows/ci.yml`, when
  `jobs.test.steps` is read, then exactly one step has the `run`
  `pnpm -F @panelator/design-stage typecheck`. It is the step directly after
  the one whose `run` is `pnpm -F @panelator/design-stage lint`, and so after
  `pnpm install --frozen-lockfile` and after the scheduler typecheck. It has
  no `if`, no `continue-on-error` and no other key, so its failure fails the
  `test` job, the required check. No other step is added, removed, moved or
  changed: the job's first ten steps are those of spec 115 AC-18, and every
  step after the new one is as on `main`.
- AC-3. **A test guards it.** Given `pnpm test` from the repository root,
  then a test in `tools/scheduler/test/workspace-config.test.ts` reads
  `.github/workflows/ci.yml`, `tools/design-stage/package.json` and
  `tools/design-stage/tsconfig.json` relative to the test file and asserts:
  exactly one step whose `run` is AC-2's command, placed after the frozen
  install, with no `if` and no `continue-on-error`; a `typecheck` script
  whose command, split on whitespace, contains `tsc` and `--noEmit` in that
  order; and a `tsconfig.json` whose `compilerOptions.strict` is `true` and
  whose `include` holds each of the four globs of AC-1 (it may hold more).
  The test passes on the implementation PR and fails for each of these
  variants of the parsed files, built in the test as spec 054 AC-4 and spec
  055 AC-5 do, not by editing the real ones: the step removed; the step
  given `continue-on-error: true`; the script removed; the script without
  `--noEmit`; `strict` set to `false`; `test/**/*.tsx` dropped from
  `include`.
- AC-4. **Everything still passes.** Given the implementation PR, when the
  `ci` workflow runs, then `pnpm test` (including the new test, the spec
  054 and 055 blocks beside it and the order assertion of
  `tools/hil/test/workflows.test.ts`, none of them changed), the scheduler
  typecheck, the design-stage lint and the new step pass.
- AC-5. Amended by [298-design-stories-are-type-checked](../298-design-stories-are-type-checked/spec.md) AC-6: the bullet says the script type-checks the package's own files and, as a second project, the stories and kits under `specs/*/design/`. **The README names it.** Given `tools/README.md`, when the
  design-package bullet is read, then it says that
  `pnpm -F @panelator/design-stage typecheck` type-checks the package's own
  files (not the stories under `specs/*/design/`) and that CI runs it after
  the lint.

## 4. Amendments to earlier specs

None, and no mark is written. Spec 029 section 5 lists the package's scripts
as its plan scoped them; `typecheck` was added beside them by that
implementation and `lint` by spec 055, and nothing spec 029 says stops
applying. Spec 055 AC-4 (the lint step directly after the scheduler
typecheck, once) and spec 115 AC-18 (the first ten steps) hold with the new
step where AC-2 puts it. Spec 055 AC-6 and section 6 ask for the typecheck to
be clean on that PR; this spec makes CI ask it of every PR.

## 5. Interfaces and files

This list is the implementation's file scope.

- `.github/workflows/ci.yml` (a sensitive path): one step added directly
  after the lint step, `- run: pnpm -F @panelator/design-stage typecheck`
  (AC-2). Nothing else in the file changes.
- `tools/scheduler/test/workspace-config.test.ts` (a sensitive path): gains
  a `describe("CI runs the design package's typecheck (spec 122)")` block
  beside the spec 055 block, parsing `ci.yml` with the `yaml` package the
  file already imports and reading the two JSON files with `JSON.parse`. A
  small local function returns the list of AC-3's violations for a given
  step list, script map and tsconfig; one test asserts it is empty for the
  real files, one asserts it is non-empty for each of AC-3's six variants.
  Existing tests unchanged.
- `tools/README.md`: the design-package bullet gains the sentence of AC-5.

`tools/design-stage/` is not changed: the script and `tsconfig.json` are
already what AC-1 describes.

The spec PR itself adds this file and lists it under `## Children` in
`docs/delivery-system-design.md`.

`.github/` and `tools/scheduler/` are sensitive paths
(`agents/sensitive-paths.txt`), so the implementation PR gets the security
review (spec 006 AC-9). The change does not drop, skip or narrow what
`pnpm test` runs or what the `ci` workflow runs: it adds a step to the
workflow and a test to the suite. This spec plans no change to the charter,
to a protected maintainer decision, to the sensitive-path list, to the
security review criteria, or to what routes a sensitive diff to the security
review.

## 6. Verification

- AC-1: `pnpm -F @panelator/design-stage typecheck` exits 0 from the
  repository root and from `tools/design-stage/`.
  `git diff main -- tools/design-stage/` is empty. With an uncommitted
  `tools/design-stage/src/zz-probe.ts` holding the line of AC-1, the script
  prints `error TS2322` and exits 1; the file is deleted again and
  `git status` shows no trace of it.
- AC-2: `git diff main -- .github/workflows/ci.yml` shows one added line,
  after the lint step, and nothing else.
- AC-3, AC-4: `pnpm test` from the repository root passes, including the
  new tests; the variant test shows each of the six variants is caught.
  `pnpm -F @panelator/scheduler typecheck` and
  `pnpm -F @panelator/design-stage lint` are clean.
- AC-4: the implementation PR's `ci` check is green, with the step
  `pnpm -F @panelator/design-stage typecheck` in its log after the lint.
- AC-5: `git diff main -- tools/README.md` shows the sentence in the
  design-package bullet and no other change.

## 7. Open decisions

None.
