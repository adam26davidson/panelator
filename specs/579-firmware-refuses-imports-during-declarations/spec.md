# 579. Firmware refuses every import called by a declaration

Status: written 2026-12-28 for issue #1816; derived from the parent design, with the
technical decision recorded in ADR 0059. Not a correction: this adds a
load-time refusal that no landed firmware criterion requires.
Marks [spec 128](../128-firmware-wasm-runtime/spec.md) AC-4 and AC-5
(amended), and [spec 445](../445-firmware-declarations-on-the-fresh-instance/spec.md)
section 2's paragraph **What an import does when a declaration calls it**,
AC-4, section 4's paragraph **Why the fixtures call imports from a declaration**,
and section 6 (amended). Both specs are built (issues #431 and #1250 closed).
Class: bug
Domain: firmware
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4, **One ABI, three hosts**;
[product spec](../../docs/product-spec.md) section 13 (ABI conformance);
[ADR 0017](../../docs/decisions/0017-widget-abi-v0-shape.md) decision 1;
[ADR 0059](../../docs/decisions/0059-firmware-declaration-import-gate.md);
[spec 271](../271-engine-declarations-on-each-placement-instance/spec.md)
AC-2 (the browser refuses imports during declarations);
[spec 445](../445-firmware-declarations-on-the-fresh-instance/spec.md)
AC-1 to AC-3 (fresh-instance declarations and their failure handling).

## 1. Goal

Enforce the existing ABI sentence, "The four declarations are constant,
take no host state and call no import", in the firmware widget host, at
initial load and on every replacement instance after an overrun. An import
called during a declaration must fail before serving any part of the call.
In particular it must not write committed pixels outside the transactional
layer handling of `pn_init` and `pn_update`.

The refusal uses the existing firmware token `trap`, not a new token and
not `declaration`. The import sets a WAMR exception, and a declaration call
that fails already maps to `WH_ERR_TRAP`. The existing token `declaration`
continues to mean an invalid declaration value or a changed answer. This
matches the browser's refusal behavior, not its error API: the browser
reports rule `declarations`, while the firmware reports token `trap`.

## 2. Out of scope

- Changing the ABI document, ABI version, allowed module features, import
  names or signatures, SDKs, widgets or golden frames.
- Changing the reference host, browser engine or marketplace validation.
  The firmware must enforce the rule itself regardless of any upstream
  validation. This spec does not claim that all three hosts already enforce it.
- Changing declaration order, answer comparison, budgets, alarm precedence,
  overrun recovery, layer transactions, existing production diagnostic
  formats or public widget-host APIs. AC-6 adds conformance test equipment.
- Detecting writes to a module's own memory or globals during declarations.
  They remain allowed, including the valid declaration-order witnesses.
- Optical checks or manual flashing and serial access. AC-6's non-optical
  board checks run through the existing HIL workflow, which owns flashing,
  reset and serial access; they require no panel.
- Persistent delivery-system data stores or changes to the sensitive-path
  list and review enforcement.

## 3. Acceptance criteria

Definitions: *the host* is firmware/components/wasm/, compiled both for the
board and for Linux host tests. *A declaration* is one of `pn_abi_version`,
`pn_update_hz`, `pn_width`, `pn_height`. *An import* is any function in the
host's registered `panelator` import table, including non-drawing imports.
*Normal calls* are `pn_init` and `pn_update`.

- AC-1. **Every import refuses before doing its work.** Given a declaration
  is running, when it calls any registered import, directly or through other
  guest functions, then the import sets a WAMR exception and performs none
  of its ordinary work. It returns only the native placeholder required to
  unwind the failed call; the guest receives no successful import result.
  This covers drawing and layer metadata, text and font measurements,
  assets, config, clocks, timezone and randomness. Before refusal it neither
  accesses a guest buffer nor validates its range, reads placement config,
  assets or layer dimensions, writes pixels or lazy/copy bookkeeping,
  reads a host clock for import profiling, calls an environment provider,
  advances the conformance RNG, nor updates import profiling counters.
  Negative-cap and other ordinary early-return paths are gated too.
  This amends spec 128 AC-5: the declaration-phase check precedes the
  ordinary pointer/range check; outside declarations the range rule is
  unchanged. It replaces the permissive behavior recorded in spec 445
  section 2. The same guard is used by interpreter and AOT builds; no
  process-wide or platform-wide declaration flag is used.

- AC-2. **Scope and error handling are shared by both declaration paths.**
  Given the host is about to call any of the four declarations, when it
  enters the common declaration-call wrapper used by both initial load and
  fresh-instance re-declaration, then a placement-local declaration phase
  is active for the whole guest call, and is cleared on every return path,
  including trap, timeout and inability to arm the alarm. Normal calls do
  not run in that phase. Given an import is refused and the alarm has not
  fired, then the declaration call fails with token `trap`, even for
  `pn_abi_version`; no returned value is validated or compared, and no
  later export of that instance is called. At load the placement enters
  error and its layer is not composed, while other placements initialize
  and run normally. On a replacement the existing spec 445 AC-2 failure
  path destroys the instance, reports the error once with the due tick,
  keeps the first rate and `overruns` count, and excludes its layer from
  composition. If the alarm fired, existing `budget` precedence is
  unchanged. A declaration's own `unreachable` remains `trap` and a
  declaration that runs past its limit remains `budget`. Checks of value
  ranges and equality remain as before for successful calls. This amends
  spec 128 AC-4 to include the new load refusal; spec 445 AC-2's existing
  trap handling applies without changing its token.

- AC-3. **Replace the invalid fresh-instance test, not the valid witness.**
  Given spec 445 AC-4 and its existing `redeclare.wat` fixture, when the
  updated host tests load it with each initial `host_random_calls` value
  0, 1, 2 and 3, then initial load fails with `trap` at `pn_update_hz`,
  the random counter stays at its initial value, `host_time_calls` stays
  zero, and `overruns` stays zero. Steps at ticks 0 and 1 leave those
  observations unchanged and compose no pixels from it. Neither its
  `pn_height` nor its `pn_init` runs. The fixture itself is retained
  unchanged as a rejection witness. This replaces spec 445 AC-4's second
  test and three-row table; they no longer test fresh-instance changed
  answers, traps or timeouts. Its explanation that such a module reaches
  fresh-instance failure cases is no longer applicable.

  Given the existing `redeclare-order.wat` and its test, when the host runs
  them, then they pass unchanged: the four declarations may write their
  own memory, every instance's `pn_init` may call `random_u32` and draw,
  pixel (0, 0) stays (0, 0, 194, 255), and ticks 0 to 2 still show the
  specified overrun and random-call counts. The ordinary overrun tests
  and declaration-order test also pass unchanged.

  A fresh instance of the same accepted module has the same initial guest
  state and no host import available during declarations. There is no
  supported fixture that can first pass load and then choose a different
  declaration result using host state. Keep spec 445 AC-2 and AC-3's
  defensive branches; do not introduce a production bypass, change module
  bytes between instances or relax the gate to reach them. Fresh-path
  coverage consists of the valid replacement witness and the review's
  check that both paths use the same guarded wrapper (AC-2). This also
  replaces spec 445 section 4's claim that the old table would merely get
  different tokens, and section 6's pre-change experiment for that test.

- AC-4. **Regression tests cover the table and all four declarations.**
  Given the Linux host tests with real WAMR and the normal fixture build,
  when their widget-host test runs, then new WAT fixtures and tests:
  - call each registered import from `pn_width` in a separate otherwise
    conforming module, with well-formed ordinary arguments, and require
    initial-load `trap` for every row;
  - call `random_u32` and `draw_pixel` from each of the other three
    declaration exports in separate modules and require the same refusal,
    also through a guest helper function in at least one case;
  - cover invalid buffer ranges for `draw_text`, `text_width`, `draw_image`
    and `config_read`, and negative `config_read` capacity. All fail with
    `trap`, including paths that would otherwise return without accessing
    a buffer. Review checks that refusal precedes range validation;
  - give the fixtures successful `pn_init`/`pn_update` bodies that would
    visibly draw or consume a counted environment value if called, and
    require no such effects. After load and after attempted steps, the
    rejected placement's committed RGBA bytes remain transparent black,
    the random/time counters remain unchanged, and its composed frame
    without another placement is black. In particular a declaration's
    attempted `draw_pixel` cannot alter the committed layer;
  - include import-free declarations that trap and that loop forever and
    require respectively `trap` and `budget`, within the existing budgets;
  - load a rejected placement before a healthy placement in the same scene,
    and also create a healthy scene after a rejection, requiring the
    healthy declarations, `pn_init` imports and due `pn_update` imports to
    succeed. This checks that the gate is not left active or shared between
    placements/scenes.

  These are portable C tests run by the existing firmware-host CI job
  under its sanitizers. The existing conformance/golden-frame tests still
  pass. The registration table keeps its existing names, signatures and
  order, so its static ABI-table test passes unchanged. The new fixtures
  remain host-test-only except for the eight rejection fixtures and healthy
  control selected for AC-6; only that bounded subset is embedded for the
  board checks.

- AC-5. **Document the firmware outcome without changing the contract.**
  Given firmware/README.md's description of the widget host and recovery,
  when it describes declarations, then it says every import attempted by a
  declaration fails with `trap` before doing its work, at load and on a
  replacement, while imports work normally in `pn_init` and `pn_update`.
  It distinguishes firmware token `trap` from browser rule `declarations`;
  it does not claim matching error strings or enforcement in the reference
  host. The ABI document and version are unchanged, as are conforming
  frames, existing production diagnostics' syntax, the public error-token
  set and public widget-host APIs.

- AC-6. **The HIL suite exercises rejection on the board.** Given a
  conformance-enabled firmware image built from the implementation commit,
  when the existing HIL workflow boots it, then an off-screen declaration
  check runs after the ordinary conformance and budget checks. It uses
  eight of AC-4's otherwise conforming fixtures: one attempting
  `random_u32` and one attempting `draw_pixel` from each of the four
  declarations. The fixture for the indirect call is included. Each has
  normal call bodies that would draw if reached. A healthy control has
  import-free declarations and draws known, different colors through
  imports in `pn_init` and `pn_update`.

  For each fixture the board creates a two-placement scene with the
  rejected placement first and the healthy control second, using distinct
  non-overlapping pixels. After load and steps at ticks 0 and 1, the
  rejected placement has token `trap` and zero overruns; its composed pixel
  is black. The healthy placement stays error-free, its post-load pixel
  matches its init color and its post-step pixel matches its update color.
  The check also creates a healthy scene after the rejected scenes and
  verifies its init/update imports succeed. These assertions are made on
  software state and off-screen framebuffer bytes, not panel output. They
  supplement, not replace, AC-4's exhaustive import and committed-layer
  checks. They do not claim to force a fresh-instance declaration failure;
  AC-3's coverage boundary still applies.

  Each case prints one test-equipment line
  `panelator declaration-check export=<export> import=<import> token=<token> result=<pass|fail>`,
  followed by exactly one summary
  `panelator declaration-check cases=8 result=<pass|fail>`. A failed scene
  allocation, missing module, unexpected token or pixel, nonzero overrun,
  or failed healthy control makes the summary fail. A pass is emitted only
  after every assertion succeeds. These lines are additive conformance
  test equipment; existing production diagnostic formats are unchanged.
  The HIL suite registers a `declaration-imports` test which requires all
  eight distinct export/import pairs with token `trap` and result `pass`,
  and the passing summary within the configured runtime timeout after the
  budget line. Missing, malformed, duplicate or failing evidence fails
  this test after a successful runtime start; it must not silently skip a
  missing check. With no successful runtime start it may skip, leaving
  the existing runtime-boot test to fail.

  The build embeds only these fixtures and the healthy control, compiles
  them with the same interpreter/AOT selection as other embedded modules,
  and runs the same check in both modes. They are separate from the live
  scene and ordinary golden-frame conformance list, whose frame counts,
  expected errors and hashes stay unchanged. HIL harness tests cover a
  passing transcript, each missing pair, wrong token, duplicate pair,
  failed or malformed case/summary, missing summary, timeout and failed
  healthy-control summary, in both modes. The PR's normal interpreter HIL
  check and an AOT HIL run on the same implementation commit must pass.

## 4. Interfaces and files

Implementation may change or add:

- `firmware/components/wasm/wh_internal.h`: private per-placement call
  phase for AC-1 and AC-2; no public host interface changes.
- `firmware/components/wasm/wh_scene.c`: bracket the shared declaration call
  on every exit path, for initial and replacement instances (AC-2).
- `firmware/components/wasm/wh_imports.c`: guard all registered native entry
  points before their ordinary work (AC-1). The existing registration-table
  shape is kept so the static ABI check needs no change.
- `firmware/test/host/test_widget_host.c`: replace the second spec 445 test
  as AC-3 says, retain its valid witnesses, add AC-4's regression tests and
  register them in the executable's main function.
- `firmware/test/host/fixtures/`: add AC-4's WAT fixtures, with `memory`
  initial 1 and maximum 4 pages and otherwise valid exports/declarations.
  Existing redeclare and redeclare-order fixtures remain unchanged.
- `firmware/README.md`: AC-5's description and AC-6's non-optical HIL check.
- `firmware/components/wasm/wh_conformance.c` and
  `firmware/components/wasm/include/wh_conformance.h`: the off-screen board
  check and its test-equipment helper declaration (AC-6), not a change to
  the public widget-host API in firmware/components/wasm/include/wh_host.h.
- `firmware/main/wasm/pn_runtime.c`: invoke AC-6's helper after the budget
  check under the existing conformance configuration, supplying the
  selected embedded modules; missing fixtures must produce failure.
- `firmware/scripts/build.sh` and `firmware/main/CMakeLists.txt`: copy,
  AOT-compile and embed AC-6's bounded fixture subset alongside existing
  modules. The existing generator accepts additional named modules; do
  not add rejection scenes to its ordinary golden-frame list.
- `tools/hil/src/suite/declaration-imports.ts` and
  `tools/hil/src/suite/index.ts`: add and register AC-6's serial-evidence
  check after the budget test.
- `tools/hil/test/`: add declaration-imports.test.ts for AC-6's
  fake-transcript tests; update shared fakes, healthy boot transcripts,
  suite expectations and embedded-module build assertions affected by the
  new check, keeping the existing runtime, ABI and golden-frame checks.

All listed files under firmware/components/wasm/, firmware/main/wasm/
and tools/hil/ are sensitive paths. Host WAT fixtures are already assembled
and globbed into host test tables; only the selected board subset needs the
explicit build additions above. No CI workflow or public widget-host header
changes are required; the existing HIL path filters cover the additions.

Tests found by searches for spec 128, spec 445, their criterion numbers,
the changed file names and the redeclare fixture names: the assertion that
must change is in firmware/test/host/test_widget_host.c. The static import
table check in tools/hil/test/firmware-wasm.test.ts keeps its current
assertions and needs no change; its WAMR pin/build checks likewise stay
true. No test found asserts the README prose or private call-state layout.

This spec PR, not the implementation PR, writes the marks named in the
status line, adds ADR 0059 and lists this spec in the parent's Children.
The earlier marked specs are built, so these marks take effect with this
spec's implementation and need no unbuilt-spec qualifier.

## 5. Verification

- CI: the existing `firmware-host` job's **Firmware host checks** step runs
  firmware/scripts/check-host.sh, including the C tests of AC-3 and AC-4
  under AddressSanitizer and UndefinedBehaviorSanitizer. CI's required
  `test` check includes this job on a non-documentation-only PR. The
  existing firmware builds compile the same guarded host for the board;
  no board/optical result is claimed by the Linux tests.
- Board verification (implementation, not this spec PR): the normal PR
  `hil` check exercises AC-6 in interpreter mode. After pushing all work,
  request an AOT board run on that same head with mode `aot`, scene `spike`
  and the default budget through the scheduler's `board_runs` result;
  do not dispatch or wait for it in the stage. Record both check conclusions
  and the eight case lines plus summary in the implementation PR evidence.
  HIL owns flashing, reset and serial access. Read hardware/status.yaml
  before interpreting the result; neither run establishes optical output
  or changed wiring, and no panel or physical action is required.
- Implement stage: run `pnpm test:affected` (which selects the whole suite
  for firmware changes) and firmware/scripts/check-host.sh, retaining the
  outputs in the implementation PR description. These reports are claims;
  the tests and reading checks, not the reports alone, hold the criteria.
- Review, by reading: every registered native entry has the phase check
  before memory/range handling, early returns, layer access, provider calls
  and profiling; both initial and replacement paths call the same wrapper;
  phase cleanup occurs after every call outcome and before normal calls.
  Read that wrapper with its callers to verify refusal cannot validate a
  returned value, continue declarations, initialize or update the failed
  instance. Check the existing fresh-instance failure handling against
  AC-2 and the new table-driven tests against AC-3 and AC-4.
- Review, by reading: check that the old three-row fresh-instance test was
  replaced, not weakened into acceptance, and the valid replacement/order
  witnesses and answer-comparison defenses remain. Check the supplied
  changed-file list and diff for AC-5's unchanged contract and public API,
  AC-6's bounded board fixture subset and the implementation file scope
  above. Read the board helper's assertions, runtime invocation, build
  inputs and HIL evidence checks together: a passing Linux test or shared
  source alone is not AC-6's board-execution evidence.

## 6. Open decisions

None.
