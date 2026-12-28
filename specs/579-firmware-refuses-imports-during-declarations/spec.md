# 579. Firmware refuses every import called by a declaration

Status: written 2026-12-28 for issue #1816; derived from the parent design, with the
technical decision recorded in ADR 0053. Not a correction: this adds a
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
[ADR 0053](../../docs/decisions/0053-firmware-declaration-import-gate.md);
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
  overrun recovery, layer transactions, diagnostic formats or public host APIs.
- Detecting writes to a module's own memory or globals during declarations.
  They remain allowed, including the valid declaration-order witnesses.
- New HIL tests, flashing, serial access or optical checks. The change is
  checked with the portable host and by reading the shared board code.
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
  - call `random_u32` from each of the other three declaration exports
    in separate modules and require the same refusal, also through a guest
    helper function in at least one case;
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
  remain host-test-only and are not embedded into the board image.

- AC-5. **Document the firmware outcome without changing the contract.**
  Given firmware/README.md's description of the widget host and recovery,
  when it describes declarations, then it says every import attempted by a
  declaration fails with `trap` before doing its work, at load and on a
  replacement, while imports work normally in `pn_init` and `pn_update`.
  It distinguishes firmware token `trap` from browser rule `declarations`;
  it does not claim matching error strings or enforcement in the reference
  host. The ABI document and version are unchanged, as are conforming
  frames, diagnostics' syntax, the public error-token set and public APIs.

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
- `firmware/README.md`: AC-5's description.

The three files under firmware/components/wasm/ above are sensitive paths.
The implementation changes no build script, CMake file, CI workflow or
public header: new WAT fixtures are already assembled and globbed into host
test tables by the existing build.

Tests found by searches for spec 128, spec 445, their criterion numbers,
the changed file names and the redeclare fixture names: the assertion that
must change is in firmware/test/host/test_widget_host.c. The static import
table check in tools/hil/test/firmware-wasm.test.ts keeps its current
assertions and needs no change; its WAMR pin/build checks likewise stay
true. No test found asserts the README prose or private call-state layout.

This spec PR, not the implementation PR, writes the marks named in the
status line, adds ADR 0053 and lists this spec in the parent's Children.
The earlier marked specs are built, so these marks take effect with this
spec's implementation and need no unbuilt-spec qualifier.

## 5. Verification

- CI: the existing `firmware-host` job's **Firmware host checks** step runs
  firmware/scripts/check-host.sh, including the C tests of AC-3 and AC-4
  under AddressSanitizer and UndefinedBehaviorSanitizer. CI's required
  `test` check includes this job on a non-documentation-only PR. The
  existing firmware builds compile the same guarded host for the board;
  no board/optical result is claimed by the Linux tests.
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
  host-only fixture scope and the implementation file scope above.

## 6. Open decisions

None.
