# 433. `pnpm test:affected` also runs the test files that name a changed file by path

Status: written 2026-12-24 from the delivery-system design for issue #1226;
specs derived from that design need no maintainer approval (design section
11). It amends [263-stages-run-affected-tests](../263-stages-run-affected-tests/spec.md)
AC-3 (what a path under the `related` rule adds), AC-4 (the related test
files) and AC-9 (the printed selection), each of which carries a mark. Spec 263
is built (issue #1131 closed), so the marks are plain and this spec's build
carries out the amended text.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain merges on the required checks, with no human stop) and
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design);
[263-stages-run-affected-tests](../263-stages-run-affected-tests/spec.md)
(`pnpm test:affected`, its table of rules, and its `agents` rule, which
already finds test files by a text search at run time).

## 1. Goal

A test that runs or reads a file by its path, instead of importing it, is
selected when that file changes. Today a diff that changes only
`tools/test-affected/src/cli.ts` runs in the mode `affected` without
`tools/test-affected/test/cli.test.ts`, the test that starts that file with
`spawnSync`. The failure then shows only in CI, and costs a CI round and a fix
run. Nothing lands broken either way: CI's required `test` check runs the
whole suite on every pull request that is not documentation only.

### Why the selection misses it

Spec 263 AC-4 takes the test files of a `related` path from vitest's
`--changed <base>`, which follows imports alone. A path in a string is no
import, so vitest's graph has no edge from the test to the file.

### What the tree shows

Measured on `main` at `838a4e1c` by a scan of every `.ts` file under `tools/`
(a static reading of relative imports and of the paths in each file's text,
so an approximation of vitest's graph):

- Test files name a file under `tools/` by path, without importing it, in
  these forms: one literal relative to the test file
  (`new URL("../src/cli.ts", import.meta.url)`); one literal from the
  repository root (`"tools/scheduler/bin/scheduler.ts"`); one literal relative
  to the package (`"bin/scheduler.ts"`); and path segments given to `join`
  (`join(import.meta.dirname, "..", "bin", "scheduler.ts")`, and
  `join(agentsDir, "..", "tools", "scheduler", "bin", "scheduler.ts")`).
- Nine test files name `tools/scheduler/bin/scheduler.ts` this way and none
  imports it. Seven of them start it as a child process, one reads its
  text and one names it in a comment. Five of the nine build the path from
  segments.
- Tests also name files of another package:
  `tools/scheduler/test/hardware-reminders.test.ts` names
  `tools/hardware-check/src/action-reminders.ts`.
- A file the scheduler's tests start as a stage, such as
  `tools/scheduler/test/fixtures/stage-script.ts`, is named by five test
  files and imported by none.

So the rule reads the text of every test file under a package of `tools/`,
resolves the paths it finds, and adds a test file when one of them is a
changed path. Spec 263's `agents` rule already finds test files by a text
search at run time, and the script already reads every such file for it.

## 2. Out of scope

- **The files a started file imports.** A test that starts
  `tools/scheduler/bin/scheduler.ts` is not selected when the diff changes
  only a file that `bin/scheduler.ts` imports. *(agent's call)* Three reasons.
  The entry point's imports reach 201 other files under `tools/`, so the nine
  tests would join nearly every scheduler diff, and spec 263 exists to run
  fewer files. A scheduler source file is already reached through imports by
  a median of 97 test files. And vitest's command line gives the import
  closure only of test files, so the rule would need a second import graph
  kept beside vitest's. The issue asks for the test of the changed file
  itself. CI runs the rest.
- **A path named by a file that is not a test.** A helper or a source file
  that holds the path of a file it starts (today
  `tools/scheduler/test/helpers/driver-harness.ts` and
  `tools/scheduler/test/helpers/e2e-routes.ts` for the stage script,
  `tools/scheduler/src/credentials/shims.ts` for `bin/cred-exec.ts`,
  `tools/scheduler/src/hardware/reminders.ts` for the reminders script) does
  not add the tests that import it. *(agent's call)* Each of these three
  targets is also named directly by at least one test file, which the rule
  adds. Source files name other files in comments as well, so a rule that
  followed every such mention would run a whole package for a comment.
- **A bare file name.** A path whose directory is a variable, as in
  `join(binDir, "git-credential-panelator.ts")`, names nothing. Matching by
  the last segment alone would select on every `index.ts` and `cli.ts`.
- **Files that are not `.ts` or `.tsx`.** A changed file of another kind under
  a package already runs every test file of its package (the `package` rule).
- `AGENTS.md`, the stage prompts and the profiles: unchanged. The paragraph
  of spec 263 AC-12 says the script runs "the test files that import them";
  it stays as it is, word for word, because it is a summary, the script
  prints what it chose and why, and a change there is a change to the test
  wiring's text for six words.
- Every other rule of spec 263's table, the modes, the package checks, the
  e2e chain files left to CI, the call to `vitest list`, and how the script
  fails closed.
- The root `package.json`, `vitest.config.ts`, `.github/workflows/ci.yml`,
  and what `pnpm test` and `pnpm test:docs` run.

## 3. Acceptance criteria

- AC-1. **The paths a file's text names.** Given a file's repository path
  and its text, then `namedPaths(file, text)` returns the repository paths the
  text names, found in three steps. It reads no file and takes nothing else
  as input.
  1. *Joined segments.* Every place where a quote (`"`, `'` or a backtick), a
     comma and a quote follow one another, with any whitespace around the
     comma, is replaced by `/`. So `join(here, "..", "bin", "scheduler.ts")`
     reads as `join(here, "../bin/scheduler.ts")`.
  2. *Tokens.* A token is a run of letters, digits, `_`, `@`, `.`, `/` and `-`
     that is not preceded by one of those characters, does not start with
     `/`, holds at least one `/`, and ends in `.ts` or `.tsx` where the next
     character is not a letter, a digit, `_` or `-`. So `src/cli.ts.` at the
     end of a sentence gives the token `src/cli.ts`, and `src/a.tsv`,
     `src/a.ts-old`, `"cli.ts"` and `"/abs/src/a.ts"` give none.
  3. *Resolution.* Each token is resolved against the directory of `file`
     and against every directory above it, up to and including the
     repository root, with its `.` and `..` segments resolved. A result that
     leaves the repository is dropped.

  The result holds every path this gives, each once, in sorted order. It is
  not checked against the file system: a path that names no file equals no
  changed path. *(agent's call: resolving against every directory above the
  file covers a literal relative to the test, to the package and to the
  root, and segments that climb out of a directory held in a variable,
  without a rule for each form.)*

  Two regular expressions that do steps 1 and 2, tried on the forms of
  section 1 while this spec was written. The first is replaced by `/`; a match
  of the second that starts with `/` is dropped. The implementation may write
  them another way that passes AC-6.

  ```
  /["'`]\s*,\s*["'`]/g
  /(?<![A-Za-z0-9_@.\/-])[A-Za-z0-9_@.\/-]*\/[A-Za-z0-9_@.-]*\.tsx?(?![A-Za-z0-9_-])/g
  ```
- AC-2. **What a `related` path adds.** Given a changed path under spec 263's
  `related` rule, whatever it is (a source file, a helper, a fixture or a
  test file), then it adds, beside the test files vitest selects (spec 263
  AC-4) and the package checks of its package (spec 263 AC-8), every test
  file under a package of `tools/` whose named paths (AC-1) hold the changed
  path. The test file may be in another package than the changed path. A
  path under any other rule adds what it added before, and a named path that
  is not a changed `related` path adds nothing.
- AC-3. **The rest of the selection is unchanged.** Given the files AC-2
  adds, then they join the union of spec 263 AC-7 and are treated as every
  other file there: an e2e chain file that is not itself a changed path is
  left out, as is `tools/scheduler/test/e2e-event-kinds.test.ts`, and the
  list is sorted with each file once. The mode is decided as before. The
  mode `full`, whether from a `shared` or `other` path or from a failure of
  `vitest list`, runs the whole suite and names no file. A comment or a
  fixture string that names a path counts as naming it: the rule may add a
  test file that does not use the changed file, and never removes one.
- AC-4. **The output says which files the rule added.** Given a run in the
  mode `affected`, then for each pair of a changed `related` path and a test
  file in the final list that names it (AC-2) and that vitest's list does
  not hold, the selection prints one line, after the lines of the changed
  paths and before the line `mode:`. The line is two spaces, `named`, three
  spaces, the changed path, ` by `, and the test file:

  ```
    named    tools/test-affected/src/cli.ts by tools/test-affected/test/cli.test.ts
  ```

  The lines are ordered by changed path, then by test file. In the modes
  `full` and `docs` there is none. The rest of the output and the exit are
  as spec 263 AC-9 gives them.
- AC-5. **The script reads the test files once.** Given a run of
  `pnpm test:affected`, then the script computes the named paths from the
  text of each test file under a package of `tools/` (the files it already
  reads for the `agents` rule) and gives them to `selectTests`. A failure to
  read one is an error in finding the selection, so the mode is `full` with
  the error as the printed reason (spec 263 AC-10). The script still calls
  `vitest list` only when a path is under the `related` rule, with the
  arguments it has on `main`.
- AC-6. **The named paths are tested.** Given
  `tools/test-affected/test/names.test.ts`, then it checks `namedPaths` on
  texts given in the test, for the file `tools/p/test/x.test.ts`, at least:
  1. `new URL("../src/cli.ts", import.meta.url)` gives exactly
     `src/cli.ts`, `tools/p/src/cli.ts` and `tools/src/cli.ts`, in that order;
  2. `"tools/q/bin/run.ts"` gives a list that holds `tools/q/bin/run.ts`;
  3. `join(root, "bin/run.ts")` gives a list that holds `tools/p/bin/run.ts`;
  4. `join(here, "..", "bin", "run.ts")` gives a list that holds
     `tools/p/bin/run.ts`, and `join(agents, '..', 'tools', 'q', 'bin', 'run.ts')`,
     in single quotes, one that holds `tools/q/bin/run.ts`;
  5. a `.tsx` path is named as a `.ts` path is;
  6. a comment ending `see src/a.ts.` gives a list that holds
     `tools/p/src/a.ts`;
  7. each of `"run.ts"`, `join(binDir, "run.ts")`, `"src/a.tsv"`,
     `"src/a.ts-old"` and `"/abs/src/a.ts"` alone gives the empty list;
  8. no returned path starts with `..`, and a path named twice is returned
     once.

  It also reads `tools/test-affected/test/cli.test.ts` from the repository
  and finds `tools/test-affected/src/cli.ts` among its named paths. This is
  the issue's case.
- AC-7. **The selection is tested.** Given
  `tools/test-affected/test/select.test.ts`, then it checks `selectTests`
  with the named paths given as input, at least:
  1. a changed `related` path, an empty related list and a test file of the
     same package that names the path: the mode is `affected`, the file is
     in the list, the pair is in `named`, and the package checks are as
     before;
  2. the same with the naming test file in another package: the file is in
     the list;
  3. a test file that is in vitest's related list and also names the path:
     it is in the list once, and `named` has no pair for it;
  4. an e2e chain file that names the path and is not changed: it is not in
     the list, and `named` has no pair for it;
  5. a test file that names a path that is not changed, and one that names a
     changed path under the `package` rule (a deleted `.ts` file): neither
     named path adds a file, and `named` is empty;
  6. a changed `related` path named by a test file, with a `shared` path
     beside it: the mode is `full`, the list is empty and `named` is empty;
  7. the same `related` path with the related list an error: the mode is
     `full` with the fallback reason, as before.

  The cases that file has on `main` pass with the new input given as empty.
- AC-8. **The issue's case, from the repository's own files.** Given
  `tools/test-affected/test/names.test.ts`, then one case builds the input of
  `selectTests` for the single changed path `tools/test-affected/src/cli.ts`,
  with an empty related list and with the named paths computed by
  `namedPaths` from the text of every `.test.ts` file under
  `tools/test-affected/test/` read from the repository, and finds
  `tools/test-affected/test/cli.test.ts` in the files of a selection in the
  mode `affected`. It asserts that the file is in the list, not what else
  the list holds.
- AC-9. **The package's checks pass.** Given the implementation branch, then
  `pnpm -F @panelator/test-affected typecheck` passes, and so does every
  test file under `tools/test-affected/test/`.

## 4. Interfaces and files

The implementation PR changes or adds only these:

- `tools/test-affected/src/names.ts` (new): `namedPaths(file: string, text:
  string): string[]`, the pure function of AC-1.
- `tools/test-affected/src/select.ts`: `SelectInput` gains `namedPaths:
  { file: string; paths: string[] }[]`, the named paths of each test file
  under a package of the tools directory (a test file with no entry names nothing).
  `Selection` gains `named: { path: string; file: string }[]`, the pairs of
  AC-4, empty in the modes full and docs. `selectTests` applies AC-2 and
  AC-3.
- `tools/test-affected/src/cli.ts`: reads each test file's text once, for
  the agents rule and for `namedPaths` (AC-5); prints the lines of AC-4;
  gives `named: []` in the selection it builds when finding the selection
  failed.
- `tools/test-affected/test/names.test.ts` (new): AC-6 and AC-8.
- `tools/test-affected/test/select.test.ts`: the cases of AC-7, and the new
  input in its helper that builds a `SelectInput`.
- `tools/test-affected/test/command.test.ts`: the new `named` field in its
  helper that builds a `Selection`, which the typecheck asks for. No
  assertion there changes.

The tests that pin what this spec changes were searched for by spec 263's
number, by the names of the three source files and by `selectTests`, in
every test file of the repository. The two test files above are the only
ones that must change. The other test files under tools/test-affected/test/
need no change: the CLI test (spec 263 AC-10 and AC-11) asserts the mode, the
git error and the exit, which stay as they are, and the wiring test (spec 263
AC-16) reads the root scripts, AGENTS.md and the stage prompts, which this
spec leaves alone.

No file the implementation changes or adds matches the sensitive-path list.
The root package.json, AGENTS.md, vitest.config.ts, the workflows under
.github/, and everything under agents/ and tools/scheduler/ are unchanged;
the script reads the scheduler's test files and its list of e2e chain files
as it does on main.

This spec PR also writes the marks on spec 263 AC-3, AC-4 and AC-9 and lists
this spec in the delivery-system design's `## Children`.

## 5. Verification

- **Tests that `pnpm test` runs**, so that CI's required `test` check carries
  them: `tools/test-affected/test/names.test.ts` (AC-1, AC-6, AC-8) and
  `tools/test-affected/test/select.test.ts` (AC-2, AC-3, AC-4's `named`
  pairs, AC-7). AC-8's case fails on a tree where `selectTests` does not
  apply AC-2, since the related list it gives is empty.
- **The review, by reading.** The list of changed files it is handed holds
  only the six files of section 4. In `tools/test-affected/src/cli.ts` at
  the head, the lines of AC-4 are printed after the changed paths and before
  the mode, the named paths come from the same read of each test file as the
  `agents` rule's search, and the arguments of `vitest list` are those on
  `main` (AC-5).
- **The implement stage.** It runs `pnpm test:affected` once, as `AGENTS.md`
  asks, and quotes the output in the pull request's description. On a diff
  that holds only the six files of section 4, every changed path is under
  the `related` rule, so the output shows the mode `affected`, the package
  checks of `@panelator/test-affected`, and the line
  `  named    tools/test-affected/src/cli.ts by tools/test-affected/test/cli.test.ts`,
  with that test file in the list: the test file is unchanged and imports no
  file of the package, so vitest's list does not hold it. The review reads
  this report as a claim; AC-2 and AC-4 are held by the tests above.

## 6. Open decisions

None.
