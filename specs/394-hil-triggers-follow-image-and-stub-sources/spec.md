# 394. The HIL workflow's path filter names every source of the rig's image and relay stub

Status: written 2026-12-23 from the delivery-system design for issue #988;
specs derived from that design need no maintainer approval (design section
11). It marks one unit of
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md): AC-8
(by AC-1); and four units of
[291-firmware-paths-match-the-hil-workflow](../291-firmware-paths-match-the-hil-workflow/spec.md):
AC-1 (by AC-2), AC-3 (by AC-3), AC-5 (by AC-4) and AC-6 (by AC-5). Both specs
are built (their building issues #428 and #624 are closed), so the marks are
plain and this spec's build carries them out.
Class: tooling. Domain: automation (sensitive paths .github/, agents/,
tools/hil/ and tools/scheduler/, section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": firmware is tested on a real test
board) and section 10 ("Small work skips layers": a tooling spec hangs
directly off a top design);
[ADR 0013](../../docs/decisions/0013-test-board-gate-before-firmware.md) (the
board gate is the scheduler's, the HIL workflow the firmware's own);
[070-test-board](../070-test-board/spec.md) section 8 ("Triggers": the
workflow's `pull_request` and `push` triggers are filtered to
`firmware.paths`);
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md) AC-8
(the workflow's triggers);
[182-firmware-relay-client](../182-firmware-relay-client/spec.md) AC-18 (the
triggers gain the relay crate and the backend's lock file, "so a change to
the stub is tested with the board that uses it": the precedent);
[224-firmware-screen-config](../224-firmware-screen-config/spec.md) AC-12,
AC-13 and AC-17 (the image embeds the built-in clock and the stub encodes its
push with the wire crate);
[291-firmware-paths-match-the-hil-workflow](../291-firmware-paths-match-the-hil-workflow/spec.md)
(the deployed `firmware.paths` equals the workflow's filter, and a test keeps
them equal).

## 1. Goal

The `hil` workflow flashes the board and runs its tests for a pull request,
and for a push to `main`, that changes a path of its filter. On `main` the
filter holds five globs: `firmware/**`, `tools/hil/**`,
`.github/workflows/hil.yml`, `backend/crates/relay/**` and
`backend/Cargo.lock`. They follow the directories the firmware's own specs
changed. They are not the sources of what the rig runs. Read from the build
on `main` (issue #440 is closed, so spec 224 is built):

- **The image.** `firmware/scripts/build.sh` runs `sdk/rust/build-widgets.sh`
  on the host before the container. That script compiles, in one `cargo
  build`, the nine widget crates under `widgets/` (the three spike widgets,
  the built-in clock and image widgets and the four conformance modules),
  each of which depends on the SDK crate `sdk/rust/panelator-widget`. The
  build then embeds `spike-clock.wasm`, `spike-scroll.wasm`,
  `spike-image.wasm`, `clock.wasm` and `image.wasm`
  (`firmware/main/CMakeLists.txt`). The image's tables are generated from
  the scenes and assets of `sdk/conformance/` and from
  `widgets/clock/manifest.json` and `widgets/image/manifest.json`
  (`firmware/scripts/gen_tables.py`), and its fonts from
  `sdk/conformance/fonts/`
  (`firmware/components/panelator_core/CMakeLists.txt`). The modules are
  compiled by the toolchain of `rust-toolchain.toml`, with the release
  profile of the root `Cargo.toml`, the versions of the root `Cargo.lock`
  (which also pins what `firmware/tools/assemble-fixtures` is built from) and
  the stack and memory limits of `.cargo/config.toml`.
- **The golden frames.** The harness's `golden-frames` test compares the
  frames the board prints with `sdk/conformance/golden/` of the checkout
  under test (`tools/hil/src/suite/golden-frames.ts`).
- **The stub.** `backend/build-relay-stub.sh` builds `panelator-relay-stub`
  from `backend/crates/relay`, which depends on `backend/crates/wire` (spec
  224 AC-17) and on no other crate of the backend's workspace, with the
  dependency versions and features of `backend/Cargo.toml`'s
  `[workspace.dependencies]`, locked by `backend/Cargo.lock`.

So a pull request that changes only the built-in clock, the widget SDK, a
conformance scene or golden frame, or the wire crate changes the image the
rig would flash or the stub the board connects to, and starts no HIL run. The
board's tests and its golden-frame check first meet the change on a later
push to `main` that happens to touch a listed path, and then fail for a
firmware pull request that did not cause the failure, whose fix stage is
handed it. Since spec 291 the same filter is the deployed `firmware.paths`,
so such a pull request is also not held to a HIL result and not held while
the board is bricked or absent.

After this spec the filter holds sixteen globs: the five, and eleven that
name the other sources listed above. The deployed `firmware.paths` holds the
same sixteen, which spec 291 AC-2's test enforces, so every such pull request
is flashed, tested, and held to its result.

The issue was filed while spec 224 was unbuilt and waited for it; it names
`sdk/`, the wire crate and `widgets/clock/`. Section 4 says why the list here
is narrower than `sdk/**` and wider than `widgets/clock/**`.

## 2. Out of scope

- **The backend and the reference host of the end-to-end test.** The build
  job also builds `panelator-backend` and `panelator-test-host` for
  `provision-claim-push` (spec 309 AC-5), so `backend/` whole and
  `sdk/rust/test-host/` are sources of that one test. They are not sources
  of the image or the stub, the issue does not ask for them, and listing
  `backend/**` would make every backend pull request wait for the board.
  Spec 309 kept the paths as they were with this in view. Whether that
  holds is a separate question, recorded as a finding of this spec's run.
- **The harness's own inputs outside `tools/hil/`:** `pnpm-lock.yaml`, the
  root `package.json`, and `schemas/scheduler/hil-result.json`. They decide
  how the harness runs, not what is flashed or what the board connects to.
- **A mechanical derivation of the sources.** No test walks Cargo's
  dependency graph or CMake's dependencies to compute the list. The build
  spans Cargo, CMake and shell, and a derivation of part of it would look
  complete without being so. The rule is written beside the list (AC-1) and
  in the README (AC-5), and a spec that gives the image or the stub a new
  source adds its glob to both lists in one pull request.
- **The scheduler's code, the matcher, the gate, the board's state, the
  block, the resume and the skip** (spec 070 AC-2 to AC-6, spec 291 AC-2 and
  AC-4): unchanged. Only the list they are given grows.
  `tools/scheduler/src/` is not changed, nor the configuration's default
  (`["firmware/**"]`, spec 070 AC-1).
- **Everything else in `hil.yml`:** the trigger kinds, the schedule, the
  dispatch inputs, the concurrency group, both jobs, their steps,
  permissions, runner label, the fork rule and the time limit. No secret is
  added.
- **How often the scheduled soak run or a dispatch runs.** Neither has a
  path filter.
- The sensitive-path list, the security review criteria and what routes a
  sensitive diff to the security review. `AGENTS.md`, the root
  `package.json` and `pnpm-workspace.yaml` are not changed.
- A physical check, or any change of the rig's hardware.

## 3. Acceptance criteria

*The filter* is the `paths` list of the `pull_request` trigger and of the
`push` trigger of `.github/workflows/hil.yml`. *The deployed list* is
`firmware.paths` of `agents/scheduler.yaml` as `loadConfig(defaultConfigPath)`
returns it. *The sixteen globs*, in the filter's order:

```
firmware/**
tools/hil/**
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

The first five are those on `main`, in their order; the last eleven are *the
added globs*. A glob without `*` names one file from the repository's root:
`Cargo.toml` is the root manifest only. Firmware PR, the HIL check and the
board are as spec 070 section 3 defines them.

- AC-1. Amended by [564-harness-tests-are-not-firmware-paths](../564-harness-tests-are-not-firmware-paths/spec.md) AC-1: the filter holds twenty-one globs, with `tools/hil/**` replaced by six globs naming the harness's files outside its tests under `tools/hil/test/`. **The filter is the sixteen globs** (amending spec 106 AC-8).
  `.github/workflows/hil.yml`'s `on.pull_request.paths` and `on.push.paths`
  each hold exactly the sixteen globs, in the order above, written out in
  both places (no YAML anchor). A comment above the first list says what the
  list is: the sources of the image, of the relay stub and of the harness
  with its golden frames, that a change which gives any of them a new source
  adds its glob here and to `firmware.paths` of `agents/scheduler.yaml`, and
  that a test keeps the two lists equal (spec 291 AC-2). Nothing else in the
  file changes. The static test of the workflow
  (`tools/hil/test/workflows.test.ts`, "has the four triggers with their
  paths") asserts the sixteen globs in this order for both triggers and
  keeps its other assertions.
- AC-2. Amended by [564-harness-tests-are-not-firmware-paths](../564-harness-tests-are-not-firmware-paths/spec.md) AC-2: the deployed list holds the same twenty-one globs. **The deployed list is the sixteen globs** (amending spec 291 AC-1,
  which gave five). `agents/scheduler.yaml`'s `firmware.paths` holds the
  sixteen globs in the filter's order. The block's other keys keep their
  values, and the key keeps a comment saying that the list is the workflow's
  path filter and that a test keeps the two equal. Spec 291 AC-2's test
  ("holds for the files on disk", `tools/scheduler/test/config.test.ts`) is
  not changed and passes on the two files; it is what fails when only one of
  them is changed.
- AC-3. Amended by [564-harness-tests-are-not-firmware-paths](../564-harness-tests-are-not-firmware-paths/spec.md) AC-3: the test gains five harness sources and three files under `tools/hil/test/`, which make no firmware PR. **Each source makes a firmware PR, and what is left out does not**
  (amending spec 291 AC-3, which named five globs and had
  `backend/Cargo.toml` among the paths that make no firmware PR). Given the
  deployed list, then `isFirmwarePr` holds for a file list holding only one
  of these, each tried alone: spec 291 AC-3's five
  (`firmware/main/app_main.c`, `tools/hil/src/run.ts`,
  `.github/workflows/hil.yml`, `backend/crates/relay/src/lib.rs`,
  `backend/Cargo.lock`) and, one for each added glob,
  `backend/crates/wire/src/lib.rs`, `backend/Cargo.toml`,
  `backend/build-relay-stub.sh`, `sdk/rust/build-widgets.sh`,
  `sdk/rust/panelator-widget/src/lib.rs`,
  `sdk/conformance/golden/clock-default/frames.json`,
  `widgets/clock/src/lib.rs`, `Cargo.toml`, `Cargo.lock`,
  `rust-toolchain.toml` and `.cargo/config.toml`. It does not hold for a
  list holding all of `tools/scheduler/src/config.ts`,
  `.github/workflows/ci.yml`, `backend/crates/api/src/lib.rs`,
  `backend/README.md`, `backend/crates/server/Cargo.toml`,
  `sdk/rust/test-host/src/main.rs`, `sdk/rust/check.sh`,
  `sdk/assemblyscript/package.json`, `web/Cargo.toml`, `pnpm-lock.yaml` and
  `agents/scheduler.yaml`. The paths are literals of the test; none need
  exist. The test is the one spec 291 AC-3 added in
  `tools/scheduler/test/firmware.test.ts`, with its title no longer saying
  five.
- AC-4. Amended by [564-harness-tests-are-not-firmware-paths](../564-harness-tests-are-not-firmware-paths/spec.md) AC-5: `tools/hil/src/` and `tools/hil/screens/` replace `tools/hil/` whole, and a spec naming only a file under `tools/hil/test/` or that directory is not covered. **While the board is held, work on the added sources waits as
  firmware work does** (amending spec 291 AC-5, which had a spec naming only
  `backend/Cargo.toml` not covered). Given `board.json` is `bricked` or
  `absent` and the deployed list, then spec 070 AC-5's skip covers an issue
  whose spec on `origin/main` names in its interfaces section one of the
  sixteen paths of AC-3's first list, or `tools/hil/`, `widgets/`,
  `widgets/clock/` or `sdk/conformance/` whole; and it does not cover one
  whose spec names only one of `tools/scheduler/src/config.ts`,
  `.github/workflows/ci.yml`, `backend/crates/api/src/lib.rs`,
  `backend/README.md`, `sdk/rust/test-host/src/main.rs` or
  `sdk/assemblyscript/package.json`. The same test file asserts
  `specNamesFirmware` for each of these twenty-six paths with the deployed
  list. A pull request that changes only an added source and reaches verify
  is held to its HIL check as spec 291 AC-4 says of a harness-only PR, and
  blocks with the `board` condition while the board is held; the gate's code
  and spec 291 AC-4's test are unchanged.
- AC-5. Amended by [564-harness-tests-are-not-firmware-paths](../564-harness-tests-are-not-firmware-paths/spec.md) AC-6: both READMEs give the twenty-one globs and say that the harness's tests under `tools/hil/test/` are not listed. **The documents say what the list is** (amending spec 291 AC-6).
  `tools/README.md`'s paragraph on the `firmware` block gives the deployed
  value as the sixteen globs, keeps that it equals the workflow's filter and
  that spec 291 AC-2's test fails when they differ, and says the rule: the
  list names the sources of the image the rig flashes, of the relay stub and
  of the harness with its golden frames, so a pull request that changes only
  a widget, the widget SDK crate, the conformance suite, the wire crate or
  one of the Cargo or toolchain files listed is held to its HIL result and
  waits while the board is bricked or absent, as one that changes only the
  harness, the workflow, the relay crate or `backend/Cargo.lock` already
  is; and that a change giving the image or the stub a new source adds its
  glob to both lists. `firmware/README.md`'s sentence on when a pull
  request is flashed ("On a pull request that touches `firmware/`,
  `tools/hil/` or the workflow") names the workflow's `paths` as the list,
  says what it lists by the same rule, and no longer gives three
  directories as the whole of it.

## 4. Design notes (agent's calls)

- **The rule is "what the build reads", applied to the three things the rig
  judges with.** A glob is listed when a change under it can change the
  bytes of the image, the bytes of the stub, or the hashes the board's
  frames are compared with. Spec 182 AC-18 applied it to the stub's crate
  and lock file; this spec applies it to the rest.
- **Narrower than `sdk/**`.** The issue says "a change under `sdk/`". The
  image and the golden-frame check read three parts of it: the script
  `sdk/rust/build-widgets.sh`, the crate `sdk/rust/panelator-widget/` and
  the suite `sdk/conformance/`. `sdk/assemblyscript/`,
  `sdk/rust/test-host/`, `sdk/rust/check.sh` and the documents are read by
  neither. The board is one device and each run takes it for up to twenty
  minutes, so a path that cannot change the result is not worth a run. Of
  the commits on `main` since 2026-11-23 that touch `sdk/` and none of the
  five globs, most touch `sdk/rust/test-host/`.
- **`sdk/conformance/**` whole.** Four of its directories are read by the
  image's build or the harness (`scenes/`, `assets/`, `fonts/`, `golden/`).
  The other two hold one vector file each, read by the firmware's host
  tests, and change with files under `firmware/`. One glob for the suite is
  simpler than four and costs nothing measurable.
- **`widgets/**` whole, not `widgets/clock/**`.** The issue names the clock,
  the module spec 224 embeds. The image embeds five of the nine crates, and
  `build-widgets.sh` compiles all nine in one command, so a crate that does
  not compile fails the image's build whether or not it is embedded. A list
  of crate directories would have to change with every new widget, and a
  miss would be this issue again. Only `widgets/clock/zonegen/`, the
  generator of the clock's zone table, which the image's build does not
  run, is covered without being a source; it changes with the table it
  writes, which is one.
- **The four root files.** `rust-toolchain.toml` names the compiler of the
  modules and of the stub. `.cargo/config.toml` sets each module's stack and
  memory limits, which the firmware's runtime enforces. The root
  `Cargo.toml` holds the release profile the modules are built with and the
  workspace's members; the root `Cargo.lock` is to the image what
  `backend/Cargo.lock`, listed since spec 182, is to the stub.
- **`backend/Cargo.toml` and the stub's script.** The workspace manifest
  holds the features each of the stub's dependencies is built with, and a
  feature can change without the lock file changing. The script is the
  command that builds the stub. In the last month every commit that changed
  either also changed a listed path, so they add no runs today.
- **What it costs.** Of the commits on `main` from 2026-11-23 to
  2026-12-23, 58 touch one of the five globs. Seven more touch an added glob
  and none of the five: each would have been at least one more flashing run
  on its pull request and one on `main`. Among them are the widget ABI's
  changes, the built-in clock and the wire limits, which the board should
  have tested. The second cost is the hold: while
  the board is bricked or absent, issues whose specs name a widget, the SDK
  crate, the suite, the wire crate or one of the listed files are skipped,
  and their pull requests block at verify. That is the pause of design
  section 5 applied to work whose verification includes a run on the board
  (spec 291 section 4, "What it costs"). If it proves too costly, the
  remedy is a narrower glob in one reviewed pull request that changes both
  lists; a filter wider than what the scheduler reads is what spec 291
  removed.
- **How the two lists stay in step** (the issue asks). Spec 291 AC-2's test
  compares them in the required suite and fails for a glob in one and not in
  the other, naming it. This spec's implementation changes both files in one
  pull request, as spec 291 section 2 says a later spec does.
- **A pull request open when this merges.** GitHub starts a `pull_request`
  run when a head is pushed. A pull request that changes only added sources
  and whose head was pushed before `main` held the wider filter has no HIL
  run on that head; once the scheduler has restarted with the new list its
  verify waits for the check. Any later push to it (a fix, a rebase) starts
  the run, and a `workflow_dispatch` of its branch with the default inputs
  posts `hil` on its head. Failing both, spec 006 AC-17's rule reports the
  wait to the maintainer, as it does for any required check that does not
  arrive. With one slot this can touch at most the chains that were waiting
  on something else when the change merged, so no code is added for it.
- **No mark on spec 070 or spec 182.** Spec 070 section 8 says the triggers
  are filtered to `firmware.paths`, which stays true. Spec 182 AC-18 says
  the paths gain two globs, which they did. Spec 106 AC-8 states the whole
  list, and spec 291 AC-1, AC-3, AC-5 and AC-6 state the five globs and
  `backend/Cargo.toml` as outside them, so those carry the marks.

## 5. Interfaces and files

The implementation changes these files and no other. In this section only a
path the implementation may change is in backticks.

- `.github/workflows/hil.yml` (sensitive path): the two `paths` lists and
  the comment above the first, AC-1. The security review checks that the
  trigger kinds, both jobs' permissions, the runner label, the fork rule and
  the concurrency group are unchanged and that no secret is added.
- `agents/scheduler.yaml` (sensitive path): the paths key of the firmware
  block and its comment, AC-2.
- `tools/hil/test/workflows.test.ts` (sensitive path): the list the static
  test of the workflow asserts, AC-1.
- `tools/scheduler/test/firmware.test.ts` (sensitive path): the deployed
  list's test of the matcher and of the skip, AC-3 and AC-4.
- `tools/README.md`: AC-5.
- `firmware/README.md`: AC-5.
- `dev-logs/`: the implementation's log.

Not changed: every file under tools/scheduler/src/ and tools/hil/src/, the
other scheduler tests, the build scripts, the sources the added globs name,
and the schemas.

**The tests that pin what this spec changes.** Searched on 2026-12-23, in
every test file of the repository: "spec 106", "spec 291" and "spec 182
AC-18" and, in the files that hit, the criteria marked here; the workflow
file's name; the literals of two of the five globs (the relay crate's and
the backend lock file's); and the loader's constant for the deployed
configuration's path (defaultConfigPath) with the files a test's pull
request changes.

- Two assertions become false and are changed. The static workflow test
  listed above asserts the five globs for both triggers (spec 106 AC-8,
  spec 182 AC-18). The scheduler's firmware test listed above has
  the backend workspace's manifest (backend/Cargo.toml) among the paths that
  make no firmware PR and that the skip does not cover (spec 291 AC-3 and AC-5), and its title says five
  globs; it gains the paths of AC-3 and AC-4.
- Hits that need no change: the configuration test (config.test.ts under
  tools/scheduler/test/), whose comparison passes once both files hold the
  sixteen globs and whose default-list case asserts that four of the five
  globs are reported missing, which stays true; the driver's firmware test
  (firmware-driver.test.ts), whose harness-only pull request changes a file
  under tools/hil/; the loop's and the end-to-end firmware tests
  (firmware-loop.test.ts and e2e-firmware.test.ts), which run with the
  deployed list and change no file under an added glob; the scheduler tests
  and helpers that load the deployed configuration with firmware set to
  undefined or without reading the block; and the other tests of
  workflows.test.ts that read the workflow's jobs.

## 6. Verification

- `pnpm test` passes on the implementation pull request: the diff changes
  files under .github/ and agents/, so `pnpm test:affected` runs the whole
  suite. It includes the static workflow test with the sixteen globs (AC-1),
  spec 291 AC-2's comparison of the two files (AC-1 and AC-2 together) and
  the firmware test of AC-3 and AC-4. CI's required `test` check carries
  them.
- For the implement stage, once, before the configuration is changed: with
  only the workflow's two lists changed, spec 291 AC-2's test "holds for
  the files on disk" fails, and its message names each of the eleven added
  globs as missing from `firmware.paths`. The pull request's description
  quotes that output. No criterion rests on the quote: the review reads the
  two lists at the head.
- The review checks by reading: the two lists of the workflow and the
  deployed list hold the sixteen globs in the order of section 3; the list
  of changed files it is handed holds only the files of section 5; the diff
  of the workflow touches only the two lists and the comment; and each
  added glob's reason in section 1 holds at the head (the script that
  `build.sh` runs, the packages it compiles and their path dependency, the
  paths `firmware/main/CMakeLists.txt` and the core component's
  `CMakeLists.txt` read, the stub's path dependency).
- On the board: the implementation pull request changes the workflow file,
  so it is a firmware PR and its `hil` check runs and is required, as for
  any change to that file. The dev-log records the check's conclusion, or
  says that it did not report. No check of a panel is asked for: the rig has
  no panel (hardware/status.yaml), and the change is to which pushes start a
  run, not to what a run does.
- After the merge the scheduler restarts itself (a change under agents/).

## 7. Open decisions

None.
