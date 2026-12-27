# 564. The harness's vitest tests are not firmware paths

Status: written 2026-12-27 for issue #1744. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks five units of
[394-hil-triggers-follow-image-and-stub-sources](../394-hil-triggers-follow-image-and-stub-sources/spec.md):
AC-1 (by AC-1), AC-2 (by AC-2), AC-3 (by AC-3), AC-4 (by AC-5) and AC-5 (by
AC-6). Spec 394 is built (issue #988 is closed and its sixteen globs are in
both lists on `main`), so the marks are plain and this spec's build carries
out the amendments.
Not a correction of a landed spec (spec 200): spec 394 AC-1 and AC-2 ask for
exactly sixteen globs with `tools/hil/**` among them, which `main` does; this
spec changes what those criteria ask.
Class: bug. Domain: automation (sensitive paths .github/, agents/,
tools/hil/ and tools/scheduler/).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design) and section 5 ("Firmware and the test board": firmware is tested on
the real test board);
[070-test-board](../070-test-board/spec.md) AC-1 to AC-5 (the board gate and
the skip read `firmware.paths`);
[291-firmware-paths-match-the-hil-workflow](../291-firmware-paths-match-the-hil-workflow/spec.md)
AC-2 (a test keeps `firmware.paths` equal to the HIL workflow's filter);
[394-hil-triggers-follow-image-and-stub-sources](../394-hil-triggers-follow-image-and-stub-sources/spec.md)
(the rule: the list names the sources of the image the rig flashes, of the
relay stub and of the harness with its golden frames).

## 1. Goal

The `hil` workflow's path filter and the deployed `firmware.paths` of
`agents/scheduler.yaml` both hold the glob `tools/hil/**`. It covers the
harness's sources, which the board run executes, and also its vitest tests,
fakes and fixtures under `tools/hil/test/`, which it does not: the board job
runs `node tools/hil/src/cli.ts` (`start`, `run`, `complete-failed`) and no
vitest file, and no file under `tools/hil/src/` reads a file under
`tools/hil/test/`. A pull request whose only harness change is under
`tools/hil/test/` is still a firmware PR: every head starts a board run, the
board gate holds verify to the `hil` check, and the fix loop is handed board
failures its diff cannot cause. `tools/hil/test/workflows.test.ts` also holds
the static tests of `.github/workflows/ci.yml` (specs 244 and 250), so every
change to a test of `ci.yml` meets the same gate. Pull request 1706 of issue
#1114 (a change of `ci.yml` and `tools/hil/test/workflows.test.ts`) ended two
chains at the fix-loop limit on `hil` failures while every review approved.

After this spec both lists name the harness's sources file by file and
directory by directory, and leave `tools/hil/test/` out. Spec 394's rule is
unchanged and is applied more exactly: what the rig judges with is the
harness's sources, its golden frames, its board description and its
manifest, not the tests that check the harness on CI. Those tests go on
running in the required `test` check, as they do today. A test fails when a
new file is added to `tools/hil/` outside `tools/hil/test/` without a glob
covering it, so the narrower list cannot silently drop a new source.

## 2. Out of scope

- **Moving the tests of `ci.yml` out of `tools/hil/test/`.** The issue names
  it as a second direction. Once `tools/hil/test/` is off both lists, a test
  of `ci.yml` in `tools/hil/test/workflows.test.ts` makes no firmware PR, and
  neither does a change to any other harness test, which moving one file
  would not settle. The file stays where it is, and so does the separate test
  file spec 417 AC-3 added for the same reason.
- **Negated globs** (`!tools/hil/test/**`). GitHub's filter accepts them, but
  the scheduler's matcher (`tools/scheduler/src/glob.ts`) has none, spec 291
  AC-2's comparison ignores order (which a negation depends on), and
  `specNamesFirmware` reads each glob's prefix. Section 4 says why the list
  is written out instead.
- **The scheduler's code**: the matcher, `isFirmwarePr`, `specNamesFirmware`,
  the board gate, the board wait, the skip, the firmware hold and
  `rigRelevant`, and the configuration's default (`["firmware/**"]`, spec 070
  AC-1). No file under tools/scheduler/src/ changes; they read the list they
  are given. `rigRelevant` reads `firmware.paths` too, so a stage whose
  changed files are only under `tools/hil/test/` is no longer rig-relevant by
  its files alone; its profile and its texts still decide as they do today.
- **The sensitive-path list.** tools/hil/ stays sensitive as a whole (spec
  214), tests included; agents/sensitive-paths.txt is not changed, nor the
  security review criteria, nor what routes a sensitive diff to the security
  review.
- **The harness's inputs outside `tools/hil/`** (`pnpm-lock.yaml`, the root
  `package.json`, `schemas/scheduler/hil-result.json`) stay off the list, as
  spec 394 section 2 decided.
- **Everything else in `hil.yml`**: the trigger kinds, the schedule, the
  dispatch inputs, the concurrency group, the jobs and their steps. The
  scheduled soak run and a dispatch have no path filter and are unaffected.
- **Spec 424** (a re-run before a fix) and the rig's intermittent failures
  (#1466 and others): unchanged. This spec only stops the gate from applying
  where the board run cannot test the diff.
- A physical check, or any change of the rig's hardware.

## 3. Acceptance criteria

*The filter* is the `paths` list of the `pull_request` trigger and of the
`push` trigger of `.github/workflows/hil.yml`. *The deployed list* is
`firmware.paths` of `agents/scheduler.yaml` as `loadConfig(defaultConfigPath)`
returns it. *The harness globs* are these six, in this order:

```
tools/hil/src/**
tools/hil/screens/**
tools/hil/board.json
tools/hil/package.json
tools/hil/rig-ca.pem
tools/hil/tsconfig.json
```

*The twenty-one globs* are spec 394's sixteen, in their order, with
`tools/hil/**` (the second) replaced by the six harness globs in its place:

```
firmware/**
tools/hil/src/**
tools/hil/screens/**
tools/hil/board.json
tools/hil/package.json
tools/hil/rig-ca.pem
tools/hil/tsconfig.json
.github/workflows/hil.yml
backend/crates/relay/**
backend/Cargo.lock
backend/crates/wire/**
backend/Cargo.toml
backend/build-relay-stub.sh
sdk/rust/build-widgets.sh
sdk/rust/panelator-widget/**
sdk/conformance/**
widgets/**
Cargo.toml
Cargo.lock
rust-toolchain.toml
.cargo/config.toml
```

A glob without `*` names one file from the repository's root. Firmware PR,
the HIL check and the board are as spec 070 section 3 defines them.

- AC-1. **The filter is the twenty-one globs** (amending spec 394 AC-1).
  `.github/workflows/hil.yml`'s `on.pull_request.paths` and `on.push.paths`
  each hold exactly the twenty-one globs, in the order above, written out in
  both places (no YAML anchor). The comment above the first list keeps what
  it says (the sources of the image, of the relay stub and of the harness
  with its golden frames; a change that gives any of them a new source adds
  its glob here and to `firmware.paths` of `agents/scheduler.yaml`; a test
  keeps the two lists equal, spec 291 AC-2) and adds that the harness's
  vitest tests, fakes and fixtures under `tools/hil/test/` are not listed,
  because the board run executes none of them, and that a new file of
  `tools/hil/` outside `tools/hil/test/` needs a glob (AC-4). Nothing else in
  the file changes. The static test of the workflow
  (`tools/hil/test/workflows.test.ts`, "has the four triggers with their
  paths") asserts the twenty-one globs in this order for both triggers and
  keeps its other assertions.
- AC-2. **The deployed list is the twenty-one globs** (amending spec 394
  AC-2). `agents/scheduler.yaml`'s `firmware.paths` holds the twenty-one
  globs in the filter's order. The block's other keys keep their values, and
  the key keeps its comment saying that the list is the workflow's path
  filter and that a test keeps the two equal. Spec 291 AC-2's test ("holds
  for the files on disk", `tools/scheduler/test/config.test.ts`) is not
  changed and passes on the two files. Its test "compares the loader's
  default when the block has no paths" names `tools/hil/src/**` where it
  named `tools/hil/**` among the globs it expects in the messages, and keeps
  its other three.
- AC-3. **A harness source makes a firmware PR, and a harness test does
  not** (amending spec 394 AC-3). Given the deployed list, the test
  "makes a firmware PR of each source and of nothing left out" of
  `tools/scheduler/test/firmware.test.ts` keeps its sixteen sources and adds
  five, one for each harness glob after the first:
  `tools/hil/screens/clock.json`, `tools/hil/board.json`,
  `tools/hil/package.json`, `tools/hil/rig-ca.pem` and
  `tools/hil/tsconfig.json`; `isFirmwarePr` holds for a list holding any one
  of the twenty-one sources alone. Its list of paths that make no firmware PR
  keeps its eleven and adds `tools/hil/test/workflows.test.ts`,
  `tools/hil/test/fakes.ts` and `tools/hil/test/fixtures/portal-frame.rgb`;
  `isFirmwarePr` does not hold for the fourteen together. A further assertion
  of the same test: `isFirmwarePr([".github/workflows/ci.yml",
  "tools/hil/test/workflows.test.ts"], paths)` is false (the diff of pull
  request 1706). The paths are literals of the test; none need exist.
- AC-4. **Every harness file outside its tests is covered, and none of its
  tests is** (new). A test in `tools/scheduler/test/firmware.test.ts` reads
  the files git tracks under `tools/hil/` (`git ls-files tools/hil`, run from
  the repository's root) and, with the deployed list, asserts that
  `isFirmwarePr([f], paths)` holds for every file `f` not under
  `tools/hil/test/` and does not hold for any file under `tools/hil/test/`.
  It first asserts that both sets are non-empty, and on failure it names the
  file. On `main` after this spec the first set is the four files at the top
  of `tools/hil/`, `tools/hil/screens/clock.json` and the files under
  `tools/hil/src/`; a later pull request that adds a file elsewhere in
  `tools/hil/` outside `tools/hil/test/` fails this test until it adds a glob
  to both lists.
- AC-5. **While the board is held, work on the harness's tests does not
  wait** (amending spec 394 AC-4). Given `board.json` is `bricked` or
  `absent` and the deployed list, spec 070 AC-5's skip covers an issue whose
  spec on `origin/main` names in its interfaces section any of the
  twenty-one sources of AC-3, or `tools/hil/src/`, `tools/hil/screens/`,
  `widgets/`, `widgets/clock/` or `sdk/conformance/` whole; and it does not
  cover one whose spec names only one of spec 394 AC-4's six paths that are
  not firmware work, `tools/hil/test/workflows.test.ts` or `tools/hil/test/`
  whole. The test "makes a spec naming the sources firmware work, and not the
  others" of `tools/scheduler/test/firmware.test.ts` asserts
  `specNamesFirmware` for each of these thirty-four paths with the deployed
  list: true for the twenty-six, false for the eight. A spec that names
  `tools/hil/` whole is no longer covered, as a spec that names `backend/`
  whole is not today; when its pull request changes a harness source, the
  gate still holds it to its HIL check. The gate's code and spec 291 AC-4's
  test are unchanged.
- AC-6. **The documents say what the list is** (amending spec 394 AC-5).
  `tools/README.md`'s paragraph on the `firmware` block gives the deployed
  value as the twenty-one globs, keeps everything else it says, and adds
  that the harness's vitest tests, fakes and fixtures under
  `tools/hil/test/` are not listed, because the board run executes none of
  them, so a pull request that changes only them is no firmware PR, and that
  the test of AC-4 fails when a new file of `tools/hil/` outside
  `tools/hil/test/` has no glob. `firmware/README.md`'s sentence on when a
  pull request is flashed names, in place of `tools/hil/`, the harness's
  sources under `tools/hil/` other than its tests under `tools/hil/test/`.
- AC-7. **Nothing else changes.** The diff of the implementation pull request
  changes only the files named in section 4.

## 4. Interfaces and files

The implementation changes these files:

- `.github/workflows/hil.yml` (sensitive path): the two `paths` lists and the
  comment above the first (AC-1).
- `agents/scheduler.yaml` (sensitive path): the key firmware.paths (AC-2).
- `tools/hil/test/workflows.test.ts` (sensitive path): the expected list of
  "has the four triggers with their paths" (AC-1).
- `tools/scheduler/test/config.test.ts` (sensitive path): the glob expected
  by "compares the loader's default when the block has no paths" (AC-2).
- `tools/scheduler/test/firmware.test.ts` (sensitive path): the lists and
  the assertion of AC-3, the new test of AC-4 and the lists of AC-5.
- `tools/README.md`: the paragraph on the `firmware` block (AC-6).
- `firmware/README.md`: the sentence on when a pull request is flashed
  (AC-6).

Read and not changed: every file under tools/scheduler/src/ (the matcher,
isFirmwarePr, specNamesFirmware, the gate, the board wait, the skip and
rigRelevant read the list they are given), every file under tools/hil/src/
and agents/sensitive-paths.txt.

The tests that pin what this spec changes were searched for by the list's
literal (the glob tools/hil/ followed by two stars), by the names of the
files changed (hil.yml, scheduler.yaml and the key firmware.paths) and by
spec 394's and spec 291's numbers. The three test files above are those
with an assertion this spec makes false or that gain one. Hits that need no
change: tools/scheduler/test/firmware-driver.test.ts (its harness-only PR
changes tools/hil/src/run.ts, which the harness globs cover),
tools/scheduler/test/rig-evidence.test.ts (its own list of one glob under
firmware/), tools/scheduler/test/service-helpers.test.ts,
tools/scheduler/test/profiles.test.ts (the sensitive list, which keeps
tools/hil/ whole), tools/scheduler/test/workspace-config.test.ts and
tools/test-affected/test/select.test.ts (none reads the deployed list or the
filter).

## 5. Verification

- **Tests that `pnpm test` runs** (CI's required `test` check): the static
  workflow test of AC-1 in `tools/hil/test/workflows.test.ts`; spec 291
  AC-2's tests, among them "holds for the files on disk" and the changed
  default test of AC-2, in
  `tools/scheduler/test/config.test.ts`; the tests of AC-3, AC-4 and AC-5 in
  `tools/scheduler/test/firmware.test.ts`.
- **Before the change (implement stage).** With the test changes applied and
  `.github/workflows/hil.yml` and `agents/scheduler.yaml` as on `main`, the
  implement stage runs the three test files and reports in the pull
  request's description that these fail: "has the four triggers with their
  paths" (the lists differ), "compares the loader's default when the block
  has no paths" (no message names `tools/hil/src/**`), "makes a firmware PR
  of each source and of nothing left out" (`tools/hil/test/workflows.test.ts`
  matches `tools/hil/**`), the test of AC-4 (every file under
  `tools/hil/test/` matches) and "makes a spec naming the sources firmware
  work, and not the others" (`tools/hil/test/workflows.test.ts` lies under
  the prefix `tools/hil/`); and that "holds for the files on disk" passes,
  since both lists are still equal. The review reads this as a claim; the
  tests themselves are the evidence.
- **The review, by reading.** The list of changed files holds only the files
  of section 4. The two lists of `hil.yml` and `firmware.paths` are the
  twenty-one globs in the order of section 3. No file under tools/hil/src/,
  and no step of `hil.yml`, names a path under `tools/hil/test/` (the board
  run reads none of them). The two READMEs say what AC-6 asks.

## 6. Design notes (agent's calls)

- **The list is written out, not negated.** A negated glob would keep one
  line of the filter, but it would need three readers in the scheduler to
  learn it: the matcher (which today knows `*`, `**`, `?` and a trailing
  `/`), spec 291 AC-2's comparison (which compares sets, while a negation
  depends on its place in the list) and `specNamesFirmware` (whose prefix of
  `!tools/hil/test/**` would be meaningless). Writing the harness's six
  entries out keeps both lists in the one plain form that GitHub and the
  scheduler already read the same way. The cost, that a new file at the top
  of `tools/hil/` or a new directory there would be missed, is what the test
  of AC-4 closes.
- **What counts as a harness source.** Every tracked file of `tools/hil/`
  outside `tools/hil/test/`: the sources the board job runs, the golden
  screen of `tools/hil/screens/`, `tools/hil/board.json` (the expected board
  the suite checks against), `tools/hil/rig-ca.pem` (the CA the test image
  trusts), `tools/hil/package.json` (what `pnpm install --filter
  @panelator/hil` installs) and `tools/hil/tsconfig.json`. The last does not
  change what node runs, but listing the whole of the top level keeps the
  rule of AC-4 one sentence long, and a change to it alone is rare.
- **A harness test still runs on every PR that changes it.** `pnpm test`
  runs every file of `tools/hil/test/`, and CI's required `test` check runs
  the whole suite on every pull request that is not documentation only, so
  dropping these files from the board gate drops no check of them.
- **A spec naming `tools/hil/` whole.** It is no longer held by the skip
  while the board is bricked or absent. Extending `specNamesFirmware` so that
  a named directory above a glob counts would also start holding specs that
  name `.github/`, `backend/` or `sdk/` whole, a wider change than the issue
  asks. Such a spec's pull request is still held at verify when its diff
  touches a harness source.

## 7. Open decisions

None.
