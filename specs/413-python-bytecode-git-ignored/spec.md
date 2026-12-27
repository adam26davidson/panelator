# 413. The root `.gitignore` ignores Python bytecode, and a test keeps it out of the tracked tree

Status: written 2026-12-24 from the delivery-system design for issue #1088;
specs derived from that design need no maintainer approval (design section 11).
Marks no other spec.
Not a correction of a landed spec (spec 200): specs
[247](../247-firmware-board-time/spec.md) and
[287](../287-host-build-generators-run-once/spec.md) say that their own pull
requests commit no `__pycache__` directory, but no landed criterion asks that
the repository ignore Python bytecode or that a test hold it out of the tracked
tree, so AC-1 to AC-3 add behaviour that no landed spec's criteria describe.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (a scope violation spends an issue's bounds: "scope violated twice"
leads to a rescue, and after that the pull request is closed and the issue
planned again, so a stray generated file in a diff costs a chain its attempts)
and section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design).

## 1. Goal

A stage that runs a Python script of the repository by hand leaves bytecode
beside it, and nothing tells git to leave that bytecode alone.

What `main` has today:

- The root `.gitignore` lists `node_modules/`, `target/`, `dist/`, `.env`,
  `.env.*`, `*.local`, `.DS_Store` and `.superpowers/`.
- `firmware/.gitignore` lists `sdkconfig`, `sdkconfig.old`, `build/` and
  `managed_components/`.
- Only `hardware/carrier/.gitignore` ignores bytecode (`__pycache__/` and
  `*.py[cod]`), and it covers `hardware/carrier/` alone.
- Python scripts live in `firmware/scripts/`, `firmware/scripts/wasm/`,
  `tools/hil/src/` and `hardware/carrier/tools/`.
- The firmware host build runs its generator and the generator tests with
  `python -B` (`firmware/test/host/CMakeLists.txt`), so
  `firmware/scripts/check-host.sh` itself writes no bytecode.
- No bytecode file is tracked.

What goes wrong. A stage that runs `firmware/scripts/gen_fixture_tables.py` or
`firmware/scripts/test_gen_fixture_tables.py` without `-B` gets
`firmware/scripts/__pycache__/`. Then:

- `git add -A` stages the `.pyc` files, and the scope gate refuses the diff as
  outside the plan's file scope. Issue #994's chain was refused twice for
  `firmware/scripts/__pycache__/gen_fixture_tables.cpython-314.pyc` and
  `firmware/scripts/__pycache__/test_gen_fixture_tables.cpython-314.pyc`, and
  was abandoned partly for this.
- `pnpm test:affected` counts untracked files that are not ignored as part of
  the diff (`git ls-files --others --exclude-standard`). An untracked `.pyc`
  under `firmware/` is a path outside `tools/`, `agents/`, `web/` and the
  documentation set, so it selects the whole suite for a diff that would
  otherwise run a few files.

What this spec changes:

1. The root `.gitignore` gains two lines, `__pycache__/` and `*.pyc`, so that
   bytecode is ignored everywhere in the repository (AC-1).
2. A test that `pnpm test` runs asks git whether bytecode paths are ignored by
   the root file (AC-2).
3. The same test file fails when any bytecode file is tracked (AC-3). An
   ignore rule does not stop `git add -f`, or a saved patch applied with
   `git am`, from committing a file. This test does, in the pull request's
   required `test` check.

Why both lines *(agent's call)*. The issue asks for both, and each covers what
the other does not:

- `__pycache__/` covers everything Python writes there, including the
  temporary file of an interrupted write (`<name>.pyc.<number>`), which
  `*.pyc` does not match.
- `*.pyc` covers bytecode written outside a `__pycache__` directory, as
  `python -m compileall -b` does.

## 2. Out of scope

- `hardware/carrier/.gitignore`, `firmware/.gitignore` and every other
  `.gitignore` below the root. They stay as they are. The carrier's own rules
  repeat part of the root's and do no harm.
- Other Python leftovers (`.pytest_cache/`, `*.pyo`, `*.egg-info/`, virtual
  environments). Nothing in the repository produces them today, and the issue
  does not ask for them.
- Telling stages to run Python with `-B`, in `AGENTS.md` or a stage prompt.
  With the ignore rules the bytecode is harmless.
- The host build's own `-B` flags, which stay.
- The scope gate, `git add -A` in the stages, and how `pnpm test:affected`
  lists a diff's paths. None of them changes.
- Issue #994 and its saved patch. The patch is not rewritten. A run that
  applies it and commits the two `.pyc` files fails AC-3's test.

## 3. Acceptance criteria

**AC-1. The root `.gitignore` has the two rules.**
Given the root `.gitignore` on `main`,
when the implementation PR merges,
then the file holds the line `__pycache__/` and the line `*.pyc`, each on its
own line with nothing else on it, and every line it held before is still there,
unchanged and in the same order. No other `.gitignore` in the repository
changes.

**AC-2. Git ignores bytecode by the root file, and still tracks Python source.**
Given a checkout of the repository at the implementation PR's head,
when a test that `pnpm test` runs calls `git check-ignore -v` in the repository
root for each path below, none of which exists,
then:

- `firmware/scripts/__pycache__/gen_fixture_tables.cpython-314.pyc` is ignored,
  and the reported source file is `.gitignore`;
- `firmware/scripts/gen_tables.pyc` is ignored, the reported source file is
  `.gitignore` and the reported pattern is `*.pyc`;
- `firmware/scripts/__pycache__/test_gen_fixture_tables.cpython-314.pyc.140213`
  is ignored, the reported source file is `.gitignore` and the reported pattern
  is `__pycache__/`;
- `firmware/scripts/gen_fixture_tables.py` is not ignored: the command exits 1
  for it and prints nothing.

The source file and pattern are the first and third fields of the line
`git check-ignore -v` prints, `<source>:<line number>:<pattern>`, a tab, then
the path. The test asserts the source file so that an ignore rule of the
machine (the user's global excludes file, or the checkout's `info/exclude`)
cannot make it pass: git lets a `.gitignore` in the tree decide before either
of those, so with AC-1 in place the source is `.gitignore` on every machine.
The test asserts no line number.

**AC-3. No bytecode is tracked.**
Given a checkout of the repository,
when a test that `pnpm test` runs lists the tracked paths with `git ls-files`
in the repository root,
then no tracked path ends in `.pyc` and no tracked path has a segment
`__pycache__`. When one does, the test fails and its message names each such
path. On `main` today no such path is tracked, so the implementation removes
no file.

## 4. Interfaces and files

The implementation changes or adds:

- `.gitignore`, the file at the repository root: gains the two lines that
  AC-1 gives.
- `tools/test-affected/test/bytecode-ignored.test.ts` (new): the tests of AC-2
  and AC-3. It runs git in the repository root, which it finds from its own
  location as the other test files of that package do. It creates no file and
  no directory. It lives in this package *(agent's call)* because the root
  suite runs only test files under tools/ and the web checks, and this
  package's command is the one that reads git's list of untracked, unignored
  files.

No sensitive path changes: neither file matches the list of sensitive paths.

No existing test changes. A search of the repository's test files and test
directories for the ignore file's name, for git's check-ignore command and for
the two bytecode names of AC-1 finds no test that reads an ignore file or
asserts anything about bytecode.

## 5. Verification

- **Tests that `pnpm test` runs** (CI's required `test` check carries them):
  the new test file holds AC-2 and AC-3. The implementation PR changes a file
  at the repository root, so `pnpm test:affected` runs the whole `pnpm test`.
- **The implement stage, once, before it changes the root `.gitignore`:** it
  runs the new test file alone and reports the result in the pull request's
  description. Expected with `main`'s `.gitignore`: the three "is ignored"
  assertions of AC-2 fail, since no rule of the tree matches those paths; the
  "is not ignored" assertion of AC-2 and the test of AC-3 pass. The review
  reads that report as a claim. No criterion rests on it.
- **The review, by reading:**
  - AC-1: in the pull request's diff, the root `.gitignore` gains exactly the
    two lines and loses none; in the list of changed files, no other
    `.gitignore` appears.
  - AC-2 and AC-3: the test file asserts each bullet of AC-2, the source file
    and the patterns included, and AC-3's two conditions, and its failure
    message for AC-3 names the paths.
  - The list of changed files holds no path that ends in `.pyc` or lies under
    a `__pycache__` directory.

## 6. Open decisions

None.
