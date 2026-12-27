# 557. `pnpm test:docs` runs every test that reads the documentation, and the suite fails a test that reads it from outside the script

Status: written 2026-12-27 for issue #1726. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks units of two landed specs, both built (issues #1006 and #1116 are
closed), so the marks are plain and this spec's build carries out the
amendments. Of
[250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md):
section 1 (by section 1 and AC-1) and AC-7 (by AC-1). Of
[418-agents-md-names-the-docs-tests](../418-agents-md-names-the-docs-tests/spec.md):
AC-1 (by AC-2).
Not a correction of a landed spec (spec 200): spec 250 AC-7 fixes the
script's file list at three files, and this spec changes that list and adds
a check that no landed spec asks for.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design);
[250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md)
section 1 (the audit and its rule: `pnpm test:docs` holds every test a
documentation-only diff can fail) and AC-7 (the script's file list);
[418-agents-md-names-the-docs-tests](../418-agents-md-names-the-docs-tests/spec.md)
AC-1 and AC-2 (the sentence of `AGENTS.md` that names the script's tests,
and the test that builds it from the script);
[167-docs-only-diff-runs-docs-checks](../167-docs-only-diff-runs-docs-checks/spec.md)
(`AGENTS.md`'s definition of a documentation-only diff).

## 1. Goal

A pull request whose every changed path is in the documentation set of
`AGENTS.md` (ends in `.md` and is under `specs/`, `docs/designs/` or
`docs/decisions/`, or is one of the three named top designs) is
documentation only: stages run `pnpm test:docs`, and CI's required `test`
check runs the same script (spec 250). Spec 250 section 1 rests that on an
audit: `pnpm test:docs` holds every test that reads a file of that set. The
audit was true on 2026-12-13 and is not true on `main` today. A test added
later reads such files from outside the script, so a documentation-only pull
request that edits what it reads merges green and fails the whole suite on
the push to `main`.

This spec puts every such test in the script and makes the suite fail a test
that reads a documentation file from outside it, so the script stays true as
tests are added.

**The audit, repeated on `main` at 92b801b4.** The issue names one test and
asks for the search to be repeated. Read for every test file of the
repository (`*.test.*` and `*.spec.*` under `tools/`, `web/`, `console/`,
`sdk/`, `backend/` and `firmware/`, the Rust `tests/` directories and the
check scripts): which ones read, from the repository itself, the content of
a file of the documentation set.

- `tools/scheduler/test/design-tree.test.ts`, `tools/scheduler/test/spec.test.ts`
  and `tools/scheduler/test/stages.test.ts`: in `test:docs`, as spec 250
  section 1 says (`stages.test.ts` also reads real
  `specs/<slug>/spec.md` files in its spec 354 block, which is the same
  file).
- `tools/scheduler/test/quota-capacity-replay.test.ts` reads
  `specs/363-window-capacity-keeps-its-evidence/replay-input.md` (its JSON
  block must equal the test's fixture) and
  `specs/363-window-capacity-keeps-its-evidence/replay.md` (its table rows
  must equal the fixture's windows). **Not in `test:docs`** (the issue's
  case; the test dates from PR #1474, after spec 250's audit).
- `tools/test-affected/test/text-diffed-files.test.ts` (spec 415 AC-9)
  reads the bytes of every tracked file, documentation included, and fails
  when a file `git` diffs as text is not valid UTF-8. A documentation-only
  pull request that adds a `spec.md` with an invalid byte passes the three
  files (they decode with replacement) and fails this test on `main`. **Not
  in `test:docs`**; the issue's filer did not search for it.
- Every other test file that names a path of the set names it as text: a
  fixture path in a temporary repository (the driver, loop and e2e
  harnesses, `gates.test.ts`, `shortlist.test.ts`, `reflection.test.ts` and
  the others), a value checked against a schema or a list
  (`schema.test.ts`, `profiles.test.ts`, `numbers.test.ts`,
  `select.test.ts`), a comment (`quota.test.ts` names
  `specs/289-window-plan-keeps-a-margin/replay.md` in one,
  `hardware.test.ts` an ADR) or a URL (`console/test/screens.test.tsx`).
  The tests that read under `specs/` from the repository read files outside
  the set: story and token files under `specs/*/design/`
  (`tools/design-stage/test/catalogue.test.ts`, `web/src/app/tokens.test.ts`,
  `console/test/tokens.test.ts`), which end in `.tsx`, `.mdx` or `.html`.
  The tests that read under `docs/` read `docs/widget-abi.md`, outside the
  set. Tests that list names only (`bytecode-ignored.test.ts` runs
  `git ls-files`) read no file's content.

So `test:docs` gains the two files (AC-1), and the `AGENTS.md` sentence of
spec 418 AC-1 names them (AC-2).

**The guard.** *(agent's call)* Nothing checks today that a test reading the
documentation is in the script; spec 250 section 2 left that out and named
the push to `main` as the backstop, and both missing files show the
backstop is where the gap is found. Three ways were weighed:

- A static scan of test sources for paths of the set. On `main` 29 test
  files outside the script contain the path of an existing documentation
  file, and only one of them reads it; the other 28 use it as a fixture
  path, a value or a comment. The scan would need a list of exemptions that
  every new harness test joins, and it still misses a path built from parts
  (`join(root, "specs", slug, "spec.md")`) and a read of every tracked file,
  as in `text-diffed-files.test.ts`.
- Running, for a documentation-only pull request, the tests that name a
  changed path as well as the script (the naming rule of spec 433). It
  changes what CI's `docs` job and the script run, misses the same two
  forms, and leaves `AGENTS.md`'s fixed sentence untrue.
- A recorder in every test process of the suite's `tests` project that sees
  each read of a documentation file under the repository root, and fails the
  test file when that file is not in the script (AC-3, AC-4). It sees reads
  however the path was built and has no exemption list. The repository
  already patches `fs` the same way in a helper
  (tools/scheduler/test/helpers/enospc-fs.mjs, spec 114). It does not see a
  read made by a child process (section 2).

The third is chosen: it is the only one that checks the property spec 250
rests on, "a test that reads a documentation file", rather than a stand-in
for it. It is a test helper and one project setting, cheap to reverse, so it
is recorded here and not in an ADR. The guard runs wherever the `tests`
project runs: the whole suite on every pull request that is not
documentation only and on every push to `main`, `pnpm test:affected`, and
`pnpm test:docs` itself. A pull request that adds a test reading the
documentation is not documentation only (it adds a `.ts` file), so its own
run fails until the test is in the script.

## 2. Out of scope

- What CI runs, the job `changes`, the definition of a documentation-only
  diff, `pnpm test`, `pnpm test:affected`'s selection (it reads the script's
  file list, so it takes the new files with no change) and the root
  vitest.config.ts: unchanged.
- The two tests that join the script: unchanged. Neither what they read nor
  what they assert moves.
- Reads made by a child process that a test starts (a `node`, `git`, `pnpm`
  or `cargo` process): the recorder lives in the test's own process. On
  `main` no test has a child read the content of a documentation file from
  the repository (the audit above).
- Listing a directory or a file's name (`readdirSync`, `git ls-files`,
  `stat`, `exists`): not a read of a file's content. A documentation-only
  diff changes a listing only by `.md` names under the set's directories,
  and the only listing test on `main` that judges names
  (`bytecode-ignored.test.ts`, spec 413 AC-3) fails only on a
  `__pycache__` segment or a `.pyc` ending, which no spec or design
  directory is named.
- The `after` and `web` projects: `after` runs
  `tools/scheduler/test/e2e-event-kinds.test.ts`, which reads what the e2e
  chains wrote, and `web` runs `web/checks.test.ts`, whose checks run in
  child processes; neither reads the documentation in its own process.
- The stage prompts under agents/, spec 250's and spec 418's texts other
  than their marks, and spec 250 section 2 (it bounded that spec's build).

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch.

- AC-1. **The script runs the five tests.** Given the root `package.json`,
  then its `test` script is as on `main` and its `test:docs` script is, on
  one line, `vitest run --project tests
  tools/scheduler/test/design-tree.test.ts tools/scheduler/test/spec.test.ts
  tools/scheduler/test/stages.test.ts
  tools/scheduler/test/quota-capacity-replay.test.ts
  tools/test-affected/test/text-diffed-files.test.ts`: spec 250 AC-7's three
  files in their order, then the two the audit found. Given the spec 167
  block of `tools/scheduler/test/workspace-config.test.ts`, then its test of
  the script's files expects those five, in that order, and still checks
  that each exists and that `e2e-event-kinds.test.ts` is not among them; its
  title no longer says "design-tree, spec and stages" (the title is the
  implementation's choice). Given `pnpm test:docs`, then it passes and
  prints `Test Files  5 passed (5)`.

  Should the guard of AC-4 fail a further test file on the implementation's
  tree in the whole suite, that file is a reader the audit missed: it is
  appended after the five, in the script, in the block's expected list and
  in AC-2's sentence (which then names it too), and the implementation PR's
  description names it with the documentation paths the guard reported.

- AC-2. **`AGENTS.md` names the tests.** Given `AGENTS.md`, then the first
  sentence of its documentation-only paragraph reads, word for word:

  > A diff that is documentation only runs `pnpm test:docs` instead of
  > `pnpm test`, wherever this file, a stage prompt or a profile asks for
  > `pnpm test`: it runs the design-tree, spec, stages,
  > quota-capacity-replay and text-diffed-files tests, which read those
  > files.

  The words "design-tree, spec and stages" replaced by "design-tree, spec,
  stages, quota-capacity-replay and text-diffed-files" are the whole change
  to `AGENTS.md`; the line wrapping is the implementation's choice. The test
  of spec 418 AC-2 is unchanged and passes, since it builds that list from
  the script of AC-1.

- AC-3. **The recorder.** Given a new module
  `tools/scheduler/test/helpers/docs-reads.ts`, then it exports:
  1. `isDocumentationPath(path)`, true exactly when the repository-relative
     path is in `AGENTS.md`'s documentation set: it is the
     `isDocsPath` of tools/test-affected/src/select.ts, imported or
     re-exported, not a copy;
  2. `recordDocsReads(root)`, which starts recording and returns
     `{ reads, stop }`: `reads` is a set of repository-relative paths and
     `stop()` puts back every function it replaced. While it records, each
     call of `readFileSync`, `readFile`, `openSync`, `open` and
     `createReadStream` on `node:fs`, and of `readFile` and `open` on
     `node:fs/promises`, whose path argument (a string, a `URL` or a
     `Buffer`, resolved against the process's working directory) lies under
     `root` and whose path relative to `root` is a documentation path adds
     that relative path to `reads`, and then does what the original does.
     An `open`, `openSync` or `fs/promises` `open` counts only when it can
     read: its flags are absent, a string starting with `r`, or a number
     whose access mode is `O_RDONLY` or `O_RDWR`. A call by file
     descriptor, a path outside `root` and a path outside the set add
     nothing. Named ESM imports of the functions (`import { readFileSync }
     from "node:fs"`) are recorded too: after patching the `fs` and
     `fs/promises` objects it calls `syncBuiltinESMExports` of `node:module`,
     and `stop()` does the same after restoring them;
  3. `docsReadsProblem(file, reads, docsFiles)`, pure: `null` when `reads`
     is empty or `file` (repository-relative) is in `docsFiles`; otherwise
     one message that names `file`, lists the paths of `reads` sorted, and
     says to add the file to the root `package.json`'s `test:docs` script
     and to the `AGENTS.md` sentence that names those tests (spec 557).

- AC-4. **The guard in the suite.** Given the same module used as a vitest
  setup file, then its top level, which vitest runs before each test file,
  starts one recorder for the process on the repository root
  (`new URL("../../../../", import.meta.url)` from the module) the first time and
  empties its `reads` every time, and it registers an `afterAll` hook that,
  after the file's tests, reads the root `package.json`'s `test:docs`
  script, takes its file arguments after `vitest run --project tests ` as
  the block of AC-1 does, and throws the message of `docsReadsProblem` when
  that is not `null`, so the test file fails with it. Given
  `tools/scheduler/test/helpers/suite-projects.ts`, then the `tests` project
  of each of the three parts (the whole suite, `e2e-chains` and `rest`) has
  `setupFiles: ["tools/scheduler/test/helpers/docs-reads.ts"]`, and the
  `after` and `web` projects, the root `globalSetup` and every other key are
  as on `main`. Given `tools/scheduler/test/suite-projects.test.ts`, then it
  asserts that setup on the `tests` project of each part and its absence on
  `after` and `web`, and its other assertions are kept.

  So, given the script of `main` (three files) and the guard, the whole
  suite fails `quota-capacity-replay.test.ts` and `text-diffed-files.test.ts`
  with the guard's message; given AC-1's script, `pnpm test` passes.

- AC-5. **The recorder is tested.** Given a new test file
  `tools/scheduler/test/docs-reads.test.ts`, then, with a recorder started
  on a temporary root holding `specs/010-a/spec.md`,
  `specs/010-a/design/a.stories.tsx`, `specs/010-a/design/tokens.html`,
  `docs/designs/d.md`, `docs/decisions/0001-x.md`, `docs/product-spec.md`,
  `docs/charter.md`, `docs/widget-abi.md`, `AGENTS.md` and `agents/x.md`,
  and stopped in a `finally`, it checks that:
  1. reading `specs/010-a/spec.md`, `docs/designs/d.md`,
     `docs/decisions/0001-x.md` and `docs/product-spec.md` through each
     function of AC-3, both through the `fs` and `fs/promises` objects and
     through named imports, with a string, a `URL` and a `Buffer` path and
     with a path relative to a working directory under the root (the test
     changes it with `process.chdir` and puts it back), records each of
     them;
  2. reading the other six files, reading a documentation file of a second
     temporary root, an `open` with flags `w`, `a` and `O_WRONLY`, and a
     read by file descriptor record nothing;
  3. after `stop()` a read records nothing, and each replaced function of
     `fs` and `fs/promises` is the original again;
  4. `docsReadsProblem` returns `null` for no reads and for a file in the
     list, and otherwise a message that holds the file, the sorted paths,
     `test:docs` and `AGENTS.md`;
  5. `isDocumentationPath` agrees with `isDocsPath` on the paths of the
     fixture above and on `specs/x/design/flow.md` (true),
     `docs/designs/x.mdx` and `specs/x.md.bak` (false).

  The global recorder of AC-4 sees none of these reads, since they lie
  outside the repository root.

## 4. Interfaces and files

The implementation PR changes five files and adds two:

- `package.json` (sensitive path): the `test:docs` script gains two files
  (AC-1).
- `AGENTS.md` (sensitive path): the words of AC-2 in one sentence.
- `tools/scheduler/test/workspace-config.test.ts` (sensitive path): the
  spec 167 block's expected list of five files and its title (AC-1). This is
  the test that pins spec 250 AC-7's three files; its spec 418 AC-2 test
  needs no change.
- `tools/scheduler/test/helpers/suite-projects.ts` (sensitive path): the
  `setupFiles` of the three tests projects and the `Project` type's
  optional `setupFiles` (AC-4).
- `tools/scheduler/test/suite-projects.test.ts` (sensitive path): the
  assertions of AC-4.
- `tools/scheduler/test/helpers/docs-reads.ts` (sensitive path, new): the
  recorder, the problem message and the setup of AC-3 and AC-4.
- `tools/scheduler/test/docs-reads.test.ts` (sensitive path, new): AC-5.

The module imports `isDocsPath` from tools/test-affected/src/select.ts,
which is unchanged.

Every file above is a sensitive path, so the implementation PR gets the
security review (spec 006 AC-9). On the test wiring: the PR drops, skips
and narrows nothing that `pnpm test` or `pnpm test:docs` runs. `test:docs`
gains two files, the suite gains one test file and a check that can only
fail more test files, `pnpm test` and vitest.config.ts are unchanged, and
what CI runs is unchanged.

The tests that pin the changed text and files were searched for: the tests
naming spec 250, spec 418 and spec 167 (the workspace-config test above
and tools/hil/test/workflows.test.ts), the tests that read `package.json`'s
`test:docs` (the workspace-config test above; tools/test-affected/src/cli.ts reads
it generically and tools/test-affected/test/select.test.ts uses its own
list), the tests that import the suite-projects helper
(its own test above, and tools/test-affected/test/select.test.ts, which
only names its path) and the literals "design-tree, spec and stages" and
`3 passed (3)`. Only the two test files listed above hold an assertion this
spec makes false or must extend; tools/hil/test/workflows.test.ts asserts
the docs job's `run: pnpm test:docs` step, which is kept.

The spec PR, not the implementation, adds this file, lists it under
`## Children` in docs/delivery-system-design.md, and writes the marks of
the status line on specs/250-docs-only-pr-runs-docs-checks-in-ci/spec.md
and specs/418-agents-md-names-the-docs-tests/spec.md.

## 5. Verification

- CI's required `test` check runs the whole suite on the implementation PR
  (it changes `package.json`, so it is not documentation only). It carries
  AC-1's list, AC-4's project settings and AC-5's recorder tests, the spec
  418 AC-2 test with AC-2's sentence, and the guard over every test file of
  the `tests` project, which passes only when no test outside the script
  reads a documentation file.
- The implement stage runs, once, before changing the script and with the
  guard in place, `pnpm exec vitest run --project tests
  tools/scheduler/test/quota-capacity-replay.test.ts
  tools/test-affected/test/text-diffed-files.test.ts` and reports in the PR
  description that both files fail with the guard's message (the first
  naming the two `specs/363-window-capacity-keeps-its-evidence/` files, the
  second a list of documentation files); then, after AC-1 and AC-2,
  `pnpm test:docs`, reporting its `Test Files  5 passed (5)` line, and the
  whole `pnpm test`. The review reads these as claims; what they show is
  also held by the tests above.
- The review checks, on the list of changed files it is handed, that the PR
  changes exactly the five files and adds exactly the two of section 4, and
  by reading that AC-2's sentence is the only change to `AGENTS.md`.

## 6. Open decisions

None.
