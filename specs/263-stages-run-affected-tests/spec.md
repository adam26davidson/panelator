# 263. Implement and fix runs check the tests their diff reaches, once, and leave the whole suite to CI

Status: written 2026-12-14 from the delivery-system design for issue #1131;
specs derived from that design need no maintainer approval (design section
11). It amends [167-docs-only-diff-runs-docs-checks](../167-docs-only-diff-runs-docs-checks/spec.md)
AC-3 (the last sentence of `AGENTS.md`'s documentation-only paragraph) and
AC-4 (the sentences of `agents/stages/fix.md` and `agents/stages/implement.md`
that ask for `pnpm test`), each of which carries a mark. Spec 167 is built
(issue #360 closed), so the marks are plain and this spec's build carries out
the amended text.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain merges on the required checks, with no human stop) and
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design); `AGENTS.md` (the `pnpm test` rule, and its statement that agents
change the file through an ordinary reviewed PR);
[167-docs-only-diff-runs-docs-checks](../167-docs-only-diff-runs-docs-checks/spec.md)
(the same move for a documentation-only diff: a narrower local check, with the
whole suite left to CI);
[244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md)
and [250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md)
(CI's required `test` check runs every job on every pull request that is not
documentation only, and on every push to `main`);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-10 (the test wiring is
sensitive: dropping, skipping or narrowing what `pnpm test` runs is a finding).

## 1. Goal

An implement or fix run spends its wall time on its own work, not on waiting
for the whole suite. Before it returns, it runs `pnpm test:affected` once. This
new root script runs the test files and package checks that the diff's paths
reach. It runs the whole `pnpm test` when the diff touches a shared path or a
path its table does not list. `pnpm test`, `vitest.config.ts` and CI are
unchanged, so CI's required `test` check still runs every job on every pull
request that is not documentation only. Nothing that gates a merge is
weakened.

### What the runs show

The measurement covers every implement and fix run started from 2026-12-07 to
2026-12-14. Wall time and cost come from each run's `usage.json` in the
scheduler's `runs/` directory. Time per tool call is measured from the session
transcript's timestamps, from the assistant message that asked for the call
to the message that carried its result. A Bash or Monitor call counts as a
test call when it runs `pnpm test`, `vitest` or a filtered `pnpm test <file>`.
It counts as a wait when it loops or sleeps on a log (`until`, `sleep`,
`tail`), which runs did to poll a backgrounded suite.

| | implement | fix |
| --- | --- | --- |
| runs | 139 | 238 |
| total wall time | 99.7 h | 61.2 h |
| runs that ran no test: count, median wall | 10, 0.5 min | 106, 0.4 min |
| runs that ran tests: count, median wall | 129, 45.8 min | 132, 23.4 min |
| share of their wall time in test calls and waits | 65% | 74% |
| time in full-suite calls / filtered calls / waits | 13.6 h / 8.7 h / 42.6 h | 14.7 h / 9.0 h / 21.0 h |
| runs by number of full `pnpm test` calls (0/1/2/3/4/5) | 15/42/53/20/8/1 | 109/72/38/15/3/1 |
| runs that backgrounded a full run | 84 | 77 |

Model turns are not where the time goes. An implement run's time outside tool
calls has a median of 3.5 min, and a fix run's 0.6 min. A full suite outlasts
the Bash tool's 10-minute limit, so most runs background it and poll.
Full-run tool calls cluster at 10.0 min, the limit. Fifteen full-suite results
show vitest's own `Duration` in the transcripts: median 17.4 min, quartiles
7.1 and 32.7 min, 90th percentile 41.6 min. Eight of the fifteen had failing
files.

Three full-suite logs that runs left in `/tmp` (#512's implement run on
2026-12-14, #441's on 2026-12-13 and #1031's on 2026-12-12) show where the
time goes inside a run:

- **Duration.** 2774 s, 1902 s and 2177 s, with 10, 8 and 10 failing files.
  The failures are timeouts in `loop-3` to `loop-6`, `standing-wakes`,
  `e2e-11`, `bin` and `credentials`, files that pass alone in seconds (the
  record of #545).
- **Where the file time goes.** The scheduler's e2e chain and loop files take
  133, 80 and 108 min of the 178, 119 and 139 min of summed per-file time,
  67% to 78%. Each takes 280 to 660 s inside the full run.
- **Web checks.** `web/checks.test.ts` takes 4, 2 and 1 min.

**What this means.** The time is the local full suite: its scheduler
integration files run beside other suites on the 8-core host (up to 4 slots
at once, each with `maxWorkers: "50%"`), and the timeouts this causes in
files the diff never touched make runs run the whole suite again. The web
builds the issue suspected take a few minutes at most. A rule by package alone
would not help much: 109 of the 152 code pull requests merged from 2026-12-01 to 2026-12-14 (merges into `main` whose diff is not documentation only)
touch `tools/scheduler/`, and a change there needs the scheduler's tests. So the
selection goes inside a package by vitest's own import graph. The e2e chain
files, the slowest files of all, are left to CI's `node-e2e` job unless the
diff changes one of them. Each stage runs the check once rather than repeating
it.

## 2. Out of scope

- `pnpm test`, `pnpm test:docs`, `vitest.config.ts`, `pnpm-workspace.yaml` and
  `.github/workflows/ci.yml`: unchanged. CI's jobs and the required `test`
  check are as specs 244 and 250 left them.
- The contention itself: the web checks sharing workers with the timing-bound
  scheduler tests, and `maxWorkers`. That is #545's to fix. This spec lowers
  the load only by running fewer files.
- The test timeouts of individual scheduler tests (#359, closed, and #545).
- Any stage's `bounds:` (`timeout_min` and the rest).
- The profiles' instructions under `agents/profiles/`. Their "run `pnpm test`"
  is read through `AGENTS.md`'s rule (AC-9), as spec 167 left them for a
  documentation-only diff. Their extra checks (`sdk/rust/check.sh`,
  `firmware/scripts/check-host.sh`, a package's `typecheck` and `lint`) are
  unchanged.
- The Rust and firmware checks. `pnpm test` never ran them, and this spec
  does not change that.
- Recording the stage times: `stage_minutes_implement` and `stage_minutes_fix`
  already exist, and the delivery reflection reads them.

## 3. Acceptance criteria

- AC-1. Amended by [460-one-whole-suite-per-host](../460-one-whole-suite-per-host/spec.md) AC-3: the root test script uses the gated whole-suite launcher instead of bare Vitest. **The scripts.** Given the root `package.json`, then it has a script
  `test:affected` whose value is exactly `node tools/test-affected/src/cli.ts`.
  Its `test` script is exactly `vitest run`, and its `test:docs` script is as on
  `main`. Given `tools/test-affected/package.json`, then the package is named
  `@panelator/test-affected`, is private, has `"type": "module"`, and has a
  `typecheck` script `tsc --noEmit -p tsconfig.json`. Its only dependencies are
  development dependencies of the versions `tools/scheduler/package.json` uses
  (`@types/node`, `typescript`). It has no `vitest.config.*` of its own: the
  root config already includes `tools/**/*.test.ts`.
- AC-2. **The changed paths.** Given a worktree, when `pnpm test:affected`
  runs, then it takes the base as `git merge-base HEAD origin/main`. The
  changed paths are those that `git diff --name-only --no-renames <base>`
  lists (committed and uncommitted changes to tracked files, deletions
  included), together with those `git ls-files --others --exclude-standard`
  lists. It prints the base's commit id and every changed path. It never
  fetches.
- AC-3. Amended by [433-affected-tests-named-by-path](../433-affected-tests-named-by-path/spec.md) AC-2: a path under the `related` rule also adds every test file under a package of `tools/` whose text names the path. Amended by [278-web-checks-run-in-their-own-group](../278-web-checks-run-in-their-own-group/spec.md) AC-5: the `shared` rule also holds `tools/scheduler/test/helpers/suite-projects.ts`. **The table.** Given the changed paths, then each path takes the
  first rule below that matches it, and the rule decides what the path adds
  to the selection:

  | rule | path | adds |
  | --- | --- | --- |
  | `docs` | ends in `.md` and is under `specs/`, `docs/designs/` or `docs/decisions/`, or is `docs/product-spec.md`, `docs/delivery-system-design.md` or `docs/design-tree.md` (AGENTS.md's documentation-only set) | the test files of the root `test:docs` script |
  | `shared` | has no `/` (a file at the repository root); or is under `.github/`; or its last segment is `package.json`, matches `tsconfig*.json` or matches `vitest.config.*`; or is `tools/scheduler/test/e2e-event-kinds.test.ts` or `tools/scheduler/test/helpers/e2e-files.ts` | the whole suite |
  | `related` | is under `tools/<p>/`, where `tools/<p>/package.json` exists, ends in `.ts` or `.tsx`, and exists in the worktree | the test files vitest's `--changed <base>` selects (AC-4), and the package checks of `tools/<p>` |
  | `package` | any other path under `tools/<p>/`, where `tools/<p>/package.json` exists (a fixture, a deleted file) | every test file under `tools/<p>/`, and the package checks of `tools/<p>` |
  | `agents` | is under `agents/` | every test file under `tools/scheduler/test/`, the test files of the root `test:docs` script, and every other `tools/` test file whose source names a path under `agents/` (found by a text search of the test files at run time; today `tools/hil/test/workflows.test.ts`, which reads `agents/scheduler.yaml`) |
  | `wire` | is `web/src/shared/api/wire.gen.ts` | every test file under `tools/schema-types/test/` (which checks the file against what `schemas/product/` generates), and `web/checks.test.ts` |
  | `web` | is under `web/` | `web/checks.test.ts` |
  | `other` | anything else (for example under `backend/`, `firmware/`, `sdk/`, `widgets/`, `schemas/`, `console/`, `hardware/`, `docs/` outside the `docs` rule, or a non-`.md` file under `specs/`) | the whole suite |

  The test files of the `test:docs` script are read from the root
  `package.json` at run time (the arguments after `vitest run --project tests`),
  so the two scripts cannot drift.
- AC-4. Amended by [433-affected-tests-named-by-path](../433-affected-tests-named-by-path/spec.md) AC-2: beside the test files vitest selects, a `related` path adds every test file under a package of `tools/` whose text names the path, found by a text search at run time. **The related test files.** Given at least one path under the
  `related` rule, then the test files it adds are those that vitest selects
  for `--changed <base>` in the project `tests`: a changed test file, and
  every test file that imports a changed file directly or through other
  modules. The script gets them from `vitest list --filesOnly --json --project
  tests --changed <base>` *(agent's call: vitest's own import graph rather than
  a map kept by hand, which would drift as files move)*. It keeps the whole
  list, so a test file in another package that imports the changed file is
  kept too. If `vitest list` does not
  honour `--changed` on the pinned vitest, the implementation uses vitest's
  Node API (`createVitest` with `changed: <base>`) to the same effect and says
  so in its PR.
- AC-5. **A documentation-only diff.** Given changed paths that are all under
  the `docs` rule (at least one), then the script runs exactly what
  `pnpm test:docs` runs and nothing else, and prints the mode `docs`.
- AC-6. Amended by [460-one-whole-suite-per-host](../460-one-whole-suite-per-host/spec.md) AC-3: full mode invokes the gated root test script with PANELATOR_TEST_PART removed. **The whole suite.** Given at least one path under the `shared` or
  `other` rule, then the script runs `vitest run` with no file filter and
  with `PANELATOR_TEST_PART` removed from its environment, which is what
  `pnpm test` runs. It also runs the package checks that the `related` and
  `package` paths add (AC-8), and prints the mode `full` with every path that
  caused it.
- AC-7. Amended by [278-web-checks-run-in-their-own-group](../278-web-checks-run-in-their-own-group/spec.md) AC-6: the run names the project `web` beside `tests` when `web/checks.test.ts` is among the files, and removes `PANELATOR_TEST_PART` from its environment. **The selected files.** Given no path under `shared` or `other`,
  and not all paths under `docs`, then the script runs `vitest run --project
  tests <files>` on the union of the files the paths add, minus the files
  below, and prints the mode `affected` with the file list:
  - each e2e chain file (`tools/scheduler/test/<name>.test.ts` for a name in
    `E2E_FILES` of `tools/scheduler/test/helpers/e2e-files.ts`, imported from
    there) that is not itself a changed path. CI's `node-e2e` job runs them on
    every pull request that is not documentation only;
  - `tools/scheduler/test/e2e-event-kinds.test.ts`, which `--project tests`
    already leaves out (it reads what the e2e chain files left behind).

  When the union minus these is empty, no vitest run starts and the script
  prints `no test file selected`. A file in the union that no longer exists is
  left out.
- AC-8. **Package checks.** Given a path under the `related` or `package`
  rule for `tools/<p>`, then the script runs `pnpm -F <name> typecheck` for
  that package when its `package.json` has a `typecheck` script, and
  `pnpm -F <name> lint` when it has a `lint` script, where `<name>` is the
  package's `name`. Each package is checked once.
- AC-9. Amended by [433-affected-tests-named-by-path](../433-affected-tests-named-by-path/spec.md) AC-4: in the mode `affected` the selection also prints one `named` line for each test file added because its text names a changed path. **Output and exit.** Given any run, then the script first prints the
  selection: the base, each changed path with its rule, the mode, the test
  files (or `the whole suite`) and the package checks. It then runs each part
  in turn with its output passed through, and goes on to the next part after
  one fails. It ends with one line `test:affected: <mode>, <n> test files,
  <k> package checks, <passed|failed>, <s> s`, where `<n>` is `all` in the mode
  `full`. It exits 0 only when every part passed.
- AC-10. **It fails closed.** Given any error in finding the selection (no
  `origin/main`, `git merge-base` failing, `vitest list` or the Node API
  failing or printing what cannot be parsed), then the mode is `full`, and the
  printed reason names the error. An unknown command-line argument is an
  error that exits 2 before anything runs.
- AC-11. **A dry run.** Given `pnpm test:affected --dry-run`, then the script
  prints the selection of AC-9 (with AC-10's fallback), runs nothing, and
  exits 0.
- AC-12. Amended by [464-whole-run-fits-the-command-limit](../464-whole-run-fits-the-command-limit/spec.md) AC-3: a paragraph on the
  command's time limit follows the new paragraph in `AGENTS.md`, and a run the
  harness moves to the background goes on there.
  **`AGENTS.md`.** Given `AGENTS.md`, then two things change in the
  paragraph that begins "A diff that is documentation only runs
  `pnpm test:docs`".
  - Its last sentence, "Any other diff, or any doubt, runs `pnpm test`.",
    reads "Any other diff, or any doubt, runs `pnpm test:affected`, as the
    next paragraph says."
  - A new paragraph follows it directly. It reads, word for word:

  > A diff that is not documentation only runs `pnpm test:affected` instead
  > of `pnpm test`, wherever this file, a stage prompt or a profile asks for
  > `pnpm test`. It runs the whole `pnpm test` when the diff touches a shared
  > path (a file at the repository root, `.github/`, any `package.json`,
  > `tsconfig*.json` or `vitest.config.*`) or any path outside `tools/`,
  > `agents/`, `web/` and the documentation set above. Otherwise it runs the
  > test files the diff's paths reach (for `.ts` files under `tools/`, the
  > test files that import them), with the typecheck and lint of each package
  > under `tools/` that it touches. It leaves the e2e chain files to CI unless
  > the diff changes one. It prints what it chose and why. Run it once, in the
  > foreground, when the work is done, and again only after a change made
  > because it failed; while you work, run the single test files you change.
  > Include its output, and say in your final message which mode it ran and
  > that CI's required `test` check runs the whole suite on every pull request
  > that is not documentation only and on every push to `main`.

  The first paragraph's sentence "run `pnpm test` from the repo root before
  claiming any task done" is unchanged. Nothing else in `AGENTS.md` changes.
- AC-13. Amended by [464-whole-run-fits-the-command-limit](../464-whole-run-fits-the-command-limit/spec.md) AC-2: each prompt gains a
  paragraph that gives the foreground call an explicit limit and says what to
  do when the harness moves the run to the background.
  **The implement and fix prompts.** Given
  `agents/stages/implement.md`, then the sentence "Run `pnpm test` from the
  repo root (`pnpm test:docs` for a diff that is documentation only, as
  `AGENTS.md` defines it) before you finish." reads, whitespace aside, "Run
  `pnpm test:affected` from the repo root (`pnpm test:docs` for a diff that is
  documentation only, as `AGENTS.md` defines it) once, in the foreground,
  before you finish, and again only after a change made because it failed;
  while you work, run the single test files you change. When it fails only in
  a file that passes when run alone with `pnpm exec vitest run <file>`, report
  both outputs, record the failure as a finding, and do not run it again for
  that file." Given `agents/stages/fix.md`, then "Address each item, run
  `pnpm test` from the repo root (`pnpm test:docs` for a diff that is
  documentation only, as `AGENTS.md` defines it), commit and push." reads,
  whitespace aside, "Address each item, run `pnpm test:affected` from the repo
  root (`pnpm test:docs` for a diff that is documentation only, as `AGENTS.md`
  defines it) once, in the foreground, commit and push. When it fails only in
  a file that passes when run alone with `pnpm exec vitest run <file>`, report
  both outputs, record the failure as a finding, and do not run it again for
  that file." In `fix.md`, the parenthesis "(`pnpm test` and its counts among"
  becomes "(`pnpm test:affected` and its counts among". No other line of
  either file changes. Their `bounds:` lines are as on `main`.
- AC-14. **`pnpm test` runs what it ran before.** Given the implementation
  branch and `main` at its merge base, when `pnpm exec vitest list
  --filesOnly` runs on each, then the two lists are equal except for the test
  files the PR adds under `tools/test-affected/test/`. `vitest.config.ts`,
  `pnpm-workspace.yaml`, `.github/workflows/ci.yml` and every file under
  `tools/scheduler/` are not in the diff.
- AC-15. **The selection is tested.** Given
  `tools/test-affected/test/select.test.ts`, then it tests the pure selection
  function (`tools/test-affected/src/select.ts`), given the changed paths, the
  files of `test:docs`, the related list, the e2e names and the packages. It
  checks at least:
  1. one path per rule of AC-3, with the rule and what it adds, including
     `agents/scheduler.yaml` adding the `tools/` test file that names it
     (given as an input list of test files that name `agents/`) and
     `web/src/shared/api/wire.gen.ts` adding the `tools/schema-types/` test
     files;
  2. `package.json` under `tools/scheduler/` and a root `README.md`, each in
     the mode `full`;
  3. a docs-only list in the mode `docs`;
  4. an e2e chain file selected through an import and left out, and a changed
     e2e chain file kept;
  5. a mix of `related` and `web` paths giving their union, with
     `e2e-event-kinds.test.ts` never in an `affected` list;
  6. an empty related list in the mode `affected` with no test file;
  7. a related list with a file outside the named packages left out.

  Given `tools/test-affected/test/cli.test.ts`, then it runs the CLI with
  `--dry-run` in a temporary directory that is not a git repository and finds
  the mode `full` with a reason naming the git error and exit 0. It runs the
  CLI with an unknown argument and finds exit 2.
- AC-16. Amended by [460-one-whole-suite-per-host](../460-one-whole-suite-per-host/spec.md) AC-3: the root test-script assertion expects the gated whole-suite launcher. **A test holds the wiring in step.** Given
  `tools/test-affected/test/wiring.test.ts`, then it checks, reading the files
  from the repository root:
  1. the root `test` script is exactly `vitest run`, and `test:affected` is
     exactly `node tools/test-affected/src/cli.ts`;
  2. `AGENTS.md` contains the paragraph of AC-12 (whitespace normalised), and
     still contains "run `pnpm test` from the repo root before claiming any
     task done";
  3. `agents/stages/implement.md` and `agents/stages/fix.md` each contain
     "Run `pnpm test:affected` from the repo root" (case aside) and "(`pnpm
     test:docs` for a diff that is documentation only, as `AGENTS.md` defines
     it)".

  Given any of these edited away, when `pnpm test` runs, then this file fails.
- AC-17. **The suite passes.** Given the implementation branch, when
  `pnpm test` runs from the repository root, then it passes, and so does
  `pnpm -F @panelator/test-affected typecheck`. The PR's own diff touches the
  root `package.json`, so `pnpm test:affected` on it is in the mode `full`. The
  PR description quotes `pnpm test:affected --dry-run` on the branch.

## 4. Interfaces and files

The implementation PR changes:

- `package.json` (root): the script `test:affected` added (AC-1); `test` and
  `test:docs` unchanged. Sensitive path (the test wiring).
- `AGENTS.md`: one sentence changed and one paragraph added (AC-12).
  Sensitive path (the test wiring).
- `agents/stages/implement.md` and `agents/stages/fix.md`: the sentences of
  AC-13. Sensitive paths (`agents/`).
- `tools/test-affected/`, a new workspace package (`pnpm-workspace.yaml`'s
  `tools/*` already holds it):
  - `tools/test-affected/package.json` and `tools/test-affected/tsconfig.json`;
  - `tools/test-affected/src/select.ts`: `selectTests(input)`, a pure
    function. Its input is `{ changed: { path: string; exists: boolean }[];
    docsFiles: string[]; related: string[] | Error; e2eNames: string[];
    packages: { dir: string; name: string; scripts: string[]; testFiles:
    string[] }[]; schedulerTestFiles: string[] }`. Its output is `{ mode:
    "docs" | "full" | "affected"; reasons: { path: string; rule: string }[];
    files: string[]; checks: { pkg: string; script: string }[]; fallback?:
    string }`;
  - `tools/test-affected/src/cli.ts`: reads git, the root `package.json`, the
    package list and vitest's related list, calls `selectTests`, and runs the
    parts (AC-2, AC-4 to AC-11);
  - `tools/test-affected/test/select.test.ts`,
    `tools/test-affected/test/cli.test.ts` and
    `tools/test-affected/test/wiring.test.ts` (AC-15, AC-16).
- `pnpm-lock.yaml`: the new package's importer entry only.

It reads, and does not change, `tools/scheduler/test/helpers/e2e-files.ts`
(the `E2E_FILES` list). It does not change `vitest.config.ts`,
`.github/workflows/ci.yml`, `pnpm-workspace.yaml`, anything under
`tools/scheduler/`, `agents/profiles/` or `agents/sensitive-paths.txt`, or
any other stage prompt.

This spec PR also writes the marks on spec 167 AC-3 and AC-4 and lists this
spec in the delivery-system design's `## Children`.

**Security review.** The diff touches the test wiring (`AGENTS.md`, the root
`package.json`) and `agents/`, so it gets the security review. Its criterion 10
is the one in play: the PR does not drop, skip or narrow the tests `pnpm test`
runs (AC-14), and the e2e chain files and the check after them still run in
`pnpm test` and in CI's `node-e2e` job on every pull request that is not
documentation only. What narrows is the local check a stage runs before CI.
The required `test` check stays the gate for every merge, as spec 167 did for
a documentation-only diff.

## 5. Verification

- `pnpm test` from the repository root passes (AC-17). The PR quotes its
  summary lines.
- `pnpm -F @panelator/test-affected typecheck` passes.
- `pnpm exec vitest list --filesOnly` on the branch and on its merge base
  differ only by the files under `tools/test-affected/test/` (AC-14). The PR
  quotes the count of each list.
- `pnpm test:affected --dry-run` on the branch prints the mode `full`, with
  the root `package.json` and `AGENTS.md` as the cause. The PR quotes it.
- After merge, the delivery reflection judges by the issue's measures: the
  median `stage_minutes_implement` under 30 and `stage_minutes_fix` under 10,
  a fix run that addresses one review finding under 10 min, and
  `post_merge_defects` not rising over the following two weeks.

## 6. Open decisions

None.
