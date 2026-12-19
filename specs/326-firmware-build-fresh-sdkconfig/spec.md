# 326. Firmware builds regenerate sdkconfig from the current defaults

Status: written 2026-12-19 for issue #706. Amends built
[spec 312](../312-panel-line-reports-the-real-clock/spec.md) AC-5 only as to
its README advice about an existing generated sdkconfig; that criterion is
marked there. This is a build-correctness bug, not a new product decision.
Class: bug. Domain: firmware.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 (checks arrive with the layer; firmware verification),
[product spec](../../docs/product-spec.md) section 3 (one pinned ESP-IDF
built in the official container), [spec 106](../106-firmware-project-and-hil/spec.md)
AC-1 (the one build entry point), and
[spec 128](../128-firmware-wasm-runtime/spec.md) AC-2 (the two build modes).

## 1. Goal

A local build and a fresh-checkout build with the same source, mode and
supported environment overrides must configure the same firmware settings.
ESP-IDF gives an existing generated sdkconfig precedence over defaults.
Today the cleanup in the build script depends on the run-overrides file,
not on changes to the common or AOT defaults: removing a defaults assignment
can leave its former value in a local image indefinitely.

Regenerate configuration on every build instead of trying to detect all
changes to defaults, Kconfig definitions and mode selection. Keep the
compiler and dependency caches; this is not a clean build of everything.
The issue's partition-size observations explain the failure mechanism, not
a new required partition size: the current checked-in partition layout
remains authoritative.

This is not the correction track: the earlier criteria specify the build
entry point, modes and overrides, but do not require discarding existing
configuration on every invocation. This spec adds that requirement.

## 2. Out of scope

- Changing partition sizes, Kconfig defaults, firmware features, the pinned
  container, execution-mode defaults, or any supported environment variable.
- Adding a preserve-sdkconfig switch, a new configuration interface, or a
  local defaults file that CI does not use.
- Wiping the build directory, fetched components, widget outputs or the
  wamrc cache; redesigning the build system or parallel-build isolation.
- Flashing, serial access, panel checks or changes to HIL workflows and
  scheduler policy. Host-side regression tests need no board or container.

## 3. Acceptance criteria

- AC-1. **Every configure starts without generated configuration.** Given
  any previous local build or manually edited generated configuration,
  when a valid invocation of `firmware/scripts/build.sh` reaches
  `idf.py reconfigure build`, then it has unconditionally removed
  `firmware/sdkconfig`, `firmware/build/sdkconfig` and
  `firmware/build/sdkconfig.aot` before reconfiguration. This holds in
  both `interp` and `aot`, with empty, unchanged or changed run overrides,
  even when no defaults file has changed. Missing generated files are
  harmless; an actual cleanup failure aborts before invoking the container
  rather than building with stale settings. Cleanup targets these generated
  files, not a recursive deletion of their containing directories.

- AC-2. **The current inputs determine the settings.** Given a setting is
  added, changed or removed in the applicable checked-in defaults between
  invocations, when either mode builds again, then ESP-IDF configures from
  the current defaults and Kconfig definitions, without values inherited
  from a prior generated sdkconfig. The defaults chain remains common
  defaults, AOT defaults only in `aot`, then the current run-overrides
  defaults when present. The effective sdkconfig remains
  `firmware/sdkconfig` for `interp` and `firmware/build/sdkconfig.aot` for
  `aot`; switching modes cannot carry a cached selection of the other
  mode's sdkconfig into the next configure. No generated backup is used as
  an input. An assignment removed from defaults falls back according to
  ESP-IDF/Kconfig, not necessarily to a boolean off value.

- AC-3. **Run overrides and incremental work still work.** Given any of the
  build script's existing supported overrides, when the script builds,
  then its existing validation, value encoding and environment forwarding
  remain in force, and `firmware/build/sdkconfig.run` represents only this
  invocation's nonempty/enabled overrides. With no overrides that file is
  absent. Removing or disabling an override cannot retain its former
  value. Cleanup preserves checked-in defaults, the current run-overrides
  file and unrelated build/dependency artifacts. The script still builds
  the embedded modules before running the pinned container as the calling
  user with `idf.py reconfigure build`, forwarding the commit as before.

- AC-4. **The documented customization route matches the build.** Given a
  developer reads `firmware/README.md`, when following the build and panel
  configuration instructions, then they learn that generated sdkconfig
  files are disposable outputs regenerated on every build in both modes.
  The instructions no longer ask them to edit generated sdkconfig or
  delete it to adopt new defaults. The other-geometry example instead edits
  the applicable checked-in defaults for that local experiment, noting
  that such edits change the build inputs and must be included in the
  source under test for CI to reproduce it. Existing supported environment
  overrides remain documented as overrides, not a general new interface.
  The panel clock/minimum warning retains why the two values belong
  together, but explains that the normal build now takes both current
  defaults automatically. This amends only that part of spec 312 AC-5;
  its other documentation and historical dev-log requirements stay intact.

- AC-5. **A regression test exercises the real entry point.** Given an
  isolated temporary checkout fixture and stubs for Docker and the host
  build dependencies, when the normal test suite executes the actual
  build script, then tests cover both modes with no overrides, identical
  nonempty overrides on repeated runs, changed overrides, and overrides
  removed or disabled. Seed all three generated sdkconfig paths with stale
  sentinel values before successive runs, including runs where a defaults
  assignment is removed or changed. At the stubbed container boundary,
  assert the generated files are absent, the current defaults and run
  overrides remain correct, unrelated cached artifacts survive, and the
  reconfigure/build invocation and mode are correct. Include a fresh
  fixture with no generated files and a cleanup-failure case that never
  invokes Docker. Tests read the CMake selection and defaults ordering to
  tie that boundary to the effective per-mode configuration of AC-2.
  These are tests of the real script, not a copy of its cleanup logic or
  a substitute claim that a stub emulates all of ESP-IDF. They must fail
  against the pre-fix script's no-overrides stale-config case and run as
  part of `pnpm test` without Docker, Rust compilation or attached hardware.

## 4. Interfaces and files

- `firmware/scripts/build.sh` (AC-1 to AC-3): replace conditional
  override-change invalidation with unconditional, bounded generated-config
  cleanup before reconfiguration; retain the existing build interface.
- `firmware/CMakeLists.txt` (AC-2): make the existing effective per-mode
  sdkconfig paths explicit as needed to prevent a cached path from winning
  when modes alternate; retain the defaults chain and all other options.
- `firmware/README.md` (AC-4): update build, panel-customization and AOT/
  partition-defaults advice that currently describes preserving sdkconfig.
- `tools/hil/test/firmware-build.test.ts` (new, AC-1 to AC-3 and AC-5):
  behavioral build-script tests and their in-file temporary fixture/stubs,
  plus static assertions for CMake's per-mode selection/defaults ordering.
  This is the implementation's sensitive path, under tools/hil/.

Searches across test files and test directories for the build script,
sdkconfig paths, CMake file and README found no existing assertion that
must become false. tools/hil/test/workflows.test.ts already pins the
container invocation and pre-container steps; tools/hil/test/firmware-wasm.test.ts
pins other CMake options and the partition layout; neither needs a changed
expectation. Searches for spec 312 and AC-5 found no test of its stale-config
README advice. The new test file supplies the missing behavioral coverage;
these existing tests and the ignored-file rules remain unchanged. The
implementation does not change the checked-in defaults or partition table.

## 5. Verification

- The implementation adds the AC-5 tests to the normal vitest discovery
  already used by `pnpm test`. CI's required `test` check carries their
  execution and the existing workflow/configuration tests. The implement
  stage runs the new test file against the pre-fix script once to confirm
  the stale-config case fails and records that output in its PR description;
  this report alone is not evidence that the final criteria hold.
- Review reads the script and tests to check unconditional bounded cleanup,
  fail-closed ordering, preservation of run inputs/caches, and both modes'
  effective CMake configuration. Review reads the README and the supplied
  diff/file list for AC-4 and scope, and checks the required check conclusion.
  Review runs no commands.
- The existing firmware-build CI job continues to build both modes using
  the real pinned ESP-IDF container; no workflow change is needed. Actual
  ESP-IDF defaults resolution is provided by its fresh configuration path,
  not reimplemented in test stubs. No optical or physical evidence is
  required for this build-script bug.

## 6. Open decisions

None.
