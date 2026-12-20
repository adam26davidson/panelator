# 327. Runtime startup prints one outcome after live-scene creation

Status: written for issue #707. Amends built [spec 128](../128-firmware-wasm-runtime/spec.md) AC-11 through AC-1 and AC-2 below; issue #431 is closed. This spec's implementation carries out the amendment.
Class: bug. Domain: firmware.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md) section 4 (one ABI, three hosts; checks arrive with the layer), [design-tree](../../docs/design-tree.md) R2.Q8 (the runtime spike), and [spec 128](../128-firmware-wasm-runtime/spec.md) AC-11 and AC-16 (runtime diagnostics and their HIL consumer).

## 1. Goal

Make the first runtime line a truthful, final result of starting WAMR and,
for widget content, creating the build's live scene. A boot must not announce
runtime success and then report that the scene could not be created.

On the current main branch, `pn_runtime_start()` prints its success line,
module lines and widget lines before `load_live_scene()`. That loader prints
`panelator runtime error=scene` if scene creation fails. The HIL consumer
uses the first runtime match, so it accepts the earlier success line.
Spec 128 AC-11 specifies the error form only when WAMR cannot start; the
single-outcome requirement and its extension to scene creation are new,
so this issue is not on the correction track.

## 2. Out of scope

- Changing the runtime line's fields, module or widget line formats, placement
  state rules, placement counts, or HIL timeouts and pass rules.
- Treating an individual placement's load or init error as failure to create
  the scene: a non-null scene can contain placements in error, as before.
- Changing scene allocation policy, the sandbox, budgets, configuration-depth
  checks, later scene switching, or stored-screen recovery policy.
- New physical checks or changes to CI or HIL workflows.

## 3. Acceptance criteria

- AC-1. **One runtime outcome.** Given one boot's invocation of
  `pn_runtime_start()`, when its startup result is reported, then exactly
  one line beginning `panelator runtime ` is printed. If the platform is
  unavailable, it is `panelator runtime error=platform`; if WAMR cannot
  start, it is `panelator runtime error=start`; if WAMR starts but the
  required live scene cannot be created, it is
  `panelator runtime error=scene`. None of these failure paths prints a
  runtime success line, before or after its error line. In a widgets build,
  a runtime success line is printed only after live-scene creation has
  succeeded. A later stored-screen recovery or scene switch prints no
  second runtime outcome.

- AC-2. **Preserve the successful boot's diagnostic order.** Given WAMR
  starts and the widgets build's live scene is successfully created, when
  startup emits diagnostics, then their order remains: the existing runtime
  success line, the embedded module lines, the built-in widget lines, the
  live scene's initial placement lines, and then the optional conformance
  run and budget check. The runtime line's placement count still names the
  build's live scene. Creation precedes the success line, but printing its
  initial placement lines does not. Given a pattern build, when WAMR starts,
  then no live scene is created, the one runtime success line has
  `placements=0`, and there are no live-scene placement lines. In either
  content mode the existing runtime fields and diagnostic line formats are
  unchanged. Given a scene is created with an errored placement, when its
  startup diagnostics are printed, then runtime creation still reports
  success and that placement's line still reports its error.

- AC-3. **Keep the existing continuation after a scene failure.** Given
  WAMR has started but live-scene creation fails, when startup continues,
  then module and widget diagnostics follow the sole runtime error line,
  no initial placement lines are emitted for the failed live scene, and
  the configured conformance run and budget check still precede the
  existing stored-screen boot attempt. That attempt still receives
  `live_running=false`; its success can still enable widget rendering,
  and without a recovered screen startup returns false so the existing
  pattern fallback is used. Platform and WAMR-start failures retain their
  early return without scene creation, conformance or stored-screen boot.
  Given a later call to set a scene or restore the live scene, when it
  creates a scene successfully, then its placement reporting remains as
  before and it emits no runtime line.

- AC-4. **Exercise the production startup path.** Given executable host
  regression tests, when they invoke the real `pn_runtime_start()` with
  controlled platform, WAMR, scene-creation and console dependencies, then
  they assert the complete runtime-line count and content for platform
  failure, WAMR-start failure, scene-creation failure, widgets success and
  pattern success. They record that scene creation completes before the
  success line, and assert the ordering and continuation of AC-2 and AC-3,
  including stored-screen recovery after scene failure and a non-null
  scene with an errored placement. The scene-failure case forces the
  actual startup scene-creation dependency to return null; it must not
  test a copied startup implementation or merely a hand-written transcript.
  Test-only stubs must not add a production allocation-failure control.

- AC-5. **The first-match consumer rejects the scene failure.** Given a
  fake serial boot with the panel line followed by the sole runtime line
  `panelator runtime error=scene`, no live-scene placement lines, and
  subsequent conformance and pattern-status output, when the existing HIL
  suite reads it, then `runtime-boot` fails with the scene error in its
  message. Its outcome does not depend on `runtime-steady` detecting
  missing placements. Healthy-boot and existing runtime-error tests still
  pass without changing the HIL reader's first-match policy.

## 4. Interfaces and files

Implementation scope:

- `firmware/main/wasm/pn_runtime.c`: create the initial live scene before
  selecting the runtime outcome, separate initial placement reporting from
  creation as needed, and keep later scene-setter reporting and the boot
  continuation (AC-1 to AC-3).
- `firmware/main/wasm/pn_runtime.h`: keep the startup contract comment in
  sync if it describes the changed order; no signature changes (AC-1, AC-2).
- `firmware/test/host/test_runtime_start.c` (new) and
  `firmware/test/host/runtime_stubs/` (new test-only headers and dependency
  implementations): compile and exercise the production startup source,
  capture console lines and dependency events, and inject scene-creation
  failure in the tests (AC-4). The stubs provide only the host substitutes
  needed for this test, not a second runtime implementation.
- `firmware/test/host/CMakeLists.txt`: register the startup test targets
  for widgets and pattern configurations in the existing host/CTest chain
  (AC-4).
- `tools/hil/test/runtime-suite.test.ts`: add the explicit scene-error
  serial regression (AC-5).

Searches for spec 128, AC-11, the runtime source and startup helper names,
and the runtime-line literals found no existing test that executes
`pn_runtime_start()` or asserts its startup ordering. The existing
formatter checks in firmware/test/host/test_widget_host.c, partition and
sandbox-boundary checks in tools/hil/test/firmware-wasm.test.ts, suite-order
checks in tools/hil/test/panel-suite.test.ts, CLI transcript checks in
tools/hil/test/cli.test.ts and workflow checks in
tools/hil/test/workflows.test.ts need no changes: none of their contracts
or expected line texts changes. The existing HIL serial test above gains
the scene-specific assertion; the new host tests close the production-path
gap. No HIL source or workflow changes are required.

## 5. Verification

- CI's existing firmware-host job runs the new executable tests through
  firmware/scripts/check-host.sh and CTest, with the existing host warnings
  and sanitizers. Its widgets and pattern targets cover AC-1 to AC-4.
- The new fake-serial regression in tools/hil/test/runtime-suite.test.ts
  runs under `pnpm test` and covers AC-5 alongside the existing success,
  error, module-line and placement cases.
- CI's existing firmware-build job builds both interpreter and AOT images
  for the implementation's firmware changes. No workflow changes are
  needed; the required `test` check includes these jobs.
- Review reads the production startup control flow and tests to confirm
  that success cannot precede scene creation, that initial placement
  logging is deferred rather than lost or moved ahead of the runtime
  line, that later scene setters keep their reporting, and that the
  scene-failure branch does not bypass conformance or stored-screen boot.
  Review also reads the changed-file list for the scope above and the
  required checks' conclusions. No review-stage command or physical
  observation is required.

## 6. Open decisions

None.
