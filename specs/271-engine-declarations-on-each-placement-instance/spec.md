# 271. The browser engine calls the four declarations on each placement's instance before its `pn_init`

Status: written 2026-12-14 for issue #540; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [spec 115](../115-simulator-engine/spec.md) AC-3, AC-7 and section 4
(amended; spec 115 is built, issue #435 closed).
Class: bug. Domain: backend *(agent's call, as in
[spec 116](../116-widget-abi-host-rules/spec.md),
[spec 130](../130-widget-abi-declared-memory-maximum/spec.md) and
[spec 256](../256-widget-abi-externref-only-at-the-boundary/spec.md): the
work lies in `web/simulator/`, the engine package, and the plan stage picks
the implementation profile by where it lies; this line says `backend`
because the spec changes no pixel of any page and no frame of any module the
repository builds, so it has no screen to name)*. No sensitive path.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("One ABI, three hosts": the browser engine implements the ABI
document and is tested against it);
[product spec](../../docs/product-spec.md) sections 7.1 (the identical WASM
modules in the browser's engine) and 13 (the same module produces identical
frames on the board, in the Rust test host and in the browser);
[design-tree](../../docs/design-tree.md) R5.Q6 (ABI conformance and golden
pixel tests);
[ADR 0017](../../docs/decisions/0017-widget-abi-v0-shape.md) decision 1 (the
declarations are exported functions, which a host checks at load);
[spec 107](../107-widget-abi-and-rust-sdk/spec.md) (the ABI document
`docs/widget-abi.md` and the reference host);
[spec 115](../115-simulator-engine/spec.md) AC-3 (the browser engine's load
rule, which this spec amends).

## 1. Goal

`docs/widget-abi.md` ("Exports") says of the four declarations
(`pn_abi_version`, `pn_update_hz`, `pn_width`, `pn_height`): "A host calls
them once, after instantiation and before `pn_init`", and of `pn_init`:
"called once, after the declarations and before any update". The document is
right where a host differs from it.

The reference host and the firmware do this for every placement: each makes
the placement's instance, calls the four declarations on it, then calls its
`pn_init` (`Instance::new` in `sdk/rust/test-host/src/host.rs`; `load` and
`declarations` in `firmware/components/wasm/wh_scene.c`). The browser engine
does not. `loadModule` (`web/simulator/src/module.ts`) calls the four on an
instance of its own, made with imports that refuse every call, and
`createScene` (`web/simulator/src/scene.ts`) makes a second instance for each
placement and calls only `pn_init` and `pn_update` on it. Spec 115 AC-3 chose
this as an agent's call, reasoning that the declarations are constant, so a
second answer cannot differ.

The answer cannot differ, but the instance can. The document does not forbid
a declaration from writing the module's own memory or globals. Such a module
enters `pn_init` in one state in the two hosts that follow the document and
in another state in the browser, so its frames may differ, against product
spec section 13.

After this spec the engine follows the document: on every placement's
instance it calls the four declarations, each once, before that instance's
`pn_init`. `loadModule` still reads and checks the declarations on its own
instance, and the imports still refuse a call made while a declaration runs.
The document is not changed.

## 2. Out of scope

- **Any change to the ABI document, the ABI version or the golden frames.**
  The other fix the issue names, having the document allow a host to run the
  declarations on a separate instance only, is not taken (section 4).
- **The reference host and the firmware.** Both already call the
  declarations on the placement's instance before its `pn_init`; neither
  changes and neither gets a new test here.
- **The order of the four calls in the document.** The document does not
  state an order. The engine uses the order of the document's export table,
  as `loadModule` and the two other hosts do (AC-1); writing the order into
  the document is a separate change to the ABI document.
- **Forbidding a declaration from writing the module's own state.** The
  document allows it and no host can check it without reading every function
  body.
- **A fresh instance after an overrun.** The browser engine has no overrun
  rule and never replaces an instance (spec 115 section 2); what the firmware
  does there is spec 128's.
- **`loadModule`'s checks, results and errors.** They stay as spec 115 AC-3
  and spec 130 AC-5 have them (AC-4).
- The sensitive-path list, the security review and what routes a diff to it
  are unchanged.

## 3. Acceptance criteria

Definitions. *The document* is `docs/widget-abi.md`. *The engine* is the
package `@panelator/simulator` in `web/simulator/`. *The four declarations*
are the exports `pn_abi_version`, `pn_update_hz`, `pn_width` and `pn_height`,
in that order, which is the order of the document's export table. *A loaded
module* is what `loadModule` returns: the compiled module and the four values
it read. *A placement's instance* is the instance `createScene` makes for one
placement. *The load-time instance* is the instance `loadModule` makes to read
the declarations.

- AC-1. **The declarations run on each placement's instance.** Given a scene
  whose placements name loaded modules, when `createScene` makes a
  placement's instance, then the engine calls the four declarations on that
  instance, each exactly once and in the order above, after the instance is
  made and before any other export of it is called. Placements are handled in
  the given order, and the declarations of every placement's instance have
  been called before the `pn_init` of any placement. This holds for every
  placement, also when two placements name the same loaded module: each has
  its own instance and its own four calls. The engine calls no declaration on
  a placement's instance again afterwards. This amends spec 115 AC-3, whose
  sentence "the engine need not ask it again" no longer applies; the values
  the engine keeps and uses (the rate for the due rule, and the four values
  the scene reports for each placement) are still those of the loaded module.
- AC-2. **The imports refuse while a declaration runs.** The document has the
  declarations call no import. Given a declaration of a placement's instance
  calls an import, then the import does nothing but fail: it draws nothing
  and takes no value from the scene's environment (no time, no random value).
  Given a declaration of a placement's instance calls an import, traps or
  throws, then `createScene` fails with a `SimulatorError` whose `rule` is
  `declarations`, whose `placement` and `module` are the placement's index
  and name, and whose `export` is the declaration; its message names the
  placement, the declaration and, for an import call, the import. No
  `pn_init` of any placement has been called, and no scene is returned. Once
  the four declarations of an instance have returned, that instance's imports
  work as spec 115 AC-4 to AC-6 say, from the first call `pn_init` makes.
- AC-3. **The answers equal the loaded module's.** The document has the
  declarations constant. Given a declaration of a placement's instance
  returns a value other than the one the loaded module holds for it, then
  `createScene`
  fails as in AC-2, with a message naming both values, and no later export of
  that instance is called. *(Agent's call: the engine keeps using the loaded
  module's values, so a silent difference would let the engine run a rate or
  report a size the placement's own instance did not declare; section 4.)*
- AC-4. **Loading is unchanged.** `loadModule` still makes the load-time
  instance with imports that all refuse, calls the four declarations on it,
  checks the version, the rate and the size, and returns the values; that
  instance is used for nothing else. Every check, result and error of spec
  115 AC-3 as amended by spec 130 AC-5 and spec 256 AC-1 holds as before,
  including that a version the engine refuses fails the load with no export
  but the declarations called.
- AC-5. **The tests.** *The witness module* is a module assembled by the
  engine's test helper in which declaration number `k` (1 to 4, in the order
  above) replaces the 32-bit number at address 0 of the module's memory,
  `n`, with `n * 5 + k` before returning its constant, and whose `pn_init`
  draws the low 24 bits of that number as the red, green and blue of one
  pixel of its layer, alpha 255. From a fresh memory, the four calls in
  order leave 194, so the pixel is (0, 0, 194); no call leaves 0; every
  other sequence of at most ten calls leaves another colour (the calls are
  the digits 1 to 4 of a number in base 5, and 5^10 is below 2^24). Given
  the engine's scene tests (`web/simulator/src/scene.test.ts`), then:
  - a test loads the witness module with `loadModule`, places it once and
    requires the pixel to be (0, 0, 194) after `createScene` (on the engine
    before this spec it is black);
  - a test places one loaded witness module twice in one scene and requires
    both placements' pixels to be (0, 0, 194);
  - a test gives `createScene` a loaded module whose declaration calls
    `random_u32` (built without `loadModule`, which would refuse it, from
    the compiled module and the four values) and requires the error of
    AC-2, naming the placement, the declaration and the import, with the
    environment's random source never called and a `pn_init` that would
    trap never reached;
  - a test does the same for a declaration that traps;
  - a test gives `createScene` a loaded module whose recorded rate differs
    from what its `pn_update_hz` returns and requires the error of AC-3
    naming both values.

  The test helper `web/simulator/src/testwasm.ts` gains what it needs to give
  a declaration a body of its own; a module it assembled before is unchanged.
- AC-6. **Nothing else moves.** Given the conformance suite, the golden
  frames, the three spike widgets and the built-in clock, then every test
  that passed before this spec passes unchanged in Node and in Chromium, the
  document is byte for byte what it was, and the ABI version stays 0.1. The
  engine's `README.md` says in its `createScene` entry that each placement's
  instance has the four declarations called before `pn_init`.

## 4. Design notes *(agent's calls)*

**Why the engine changes and not the document.** Issue #540 offered two
fixes: call the declarations on each placement's instance, or have the
document say that a host may run them on a separate instance. The first is
taken.

- *The document says which side is right.* Its first paragraph: "Where this
  document and a host differ, the document is right." The engine differs
  from a sentence that reads one way.
- *The two other hosts already follow it.* Changing the document would bless
  the one host that differs and leave a module whose declaration writes its
  own state free to show different frames in different hosts, each of them
  conforming. Product spec section 13 promises identical frames; the
  document would then have to forbid such declarations as well, which no
  host can check and which would make a module that conforms today stop
  conforming (a major version by the document's own rule).
- *The fix is small and costs nothing that shows.* Four calls of constant
  functions for each placement, once, when the scene is made. No module the
  repository builds has a declaration that writes state, so no golden frame
  moves.
- *It is not a product or protected decision.* Spec 115 AC-3's sentence was
  an agent's call; ADR 0017, the product spec and the design-tree say only
  that the declarations are exports a host calls. Bringing one host back to
  the document, with the document unchanged, is a small technical call with
  one clearly right answer, so it is recorded here and not as an ADR.

**Why the load-time instance stays.** `loadModule` must return the
declarations and refuse a wrong version before any placement exists, and a
caller lays out a placement from the declared size. An instance on which a
host calls the declarations once and never calls `pn_init` is one the
document allows: the reference host's `inspect` and `manifest` commands make
exactly that (`Setup::minimal` in `sdk/rust/test-host/src/host.rs`). The
document's "once" is once for an instance, since it places the calls "after
instantiation and before `pn_init`".

**Why the refusal stays on the placement's instance.** A module that passed
`loadModule` called no import from its declarations on a fresh instance, and
a fresh instance of the same module runs the same instructions, so the
refusal should never fire. It is kept because a loaded module is a plain
object a caller can build or alter, and because during `createScene` the
scene's time does not exist yet: an import that ran there would read state
that is not set. How the engine refuses (one set of imports with a gate, or
another way) is the implementation's choice; AC-2 says only what can be
observed.

**Why the answers are compared.** The reference host and the firmware use
the values the placement's own instance returned. The engine uses the loaded
module's, read earlier. For a module that keeps to the document the two are
equal; comparing them makes any other module fail with its name instead of
running at a rate or reporting a size its instance did not declare.

**Why the table's order.** The document gives no order. The engine already
uses the table's order in `loadModule`; the reference host (`Instance::new`)
and the firmware (`declarations`) use the same. Using it on the placement's
instance too keeps a module whose declarations write state the same in all
three hosts.

**Why a witness that folds the order in.** A counter would pass with the
four calls in any order. `n * 5 + k` writes the calls as the digits of a
number in base 5, so 194 means one call each in the table's order and
nothing else a host could do in ten calls or fewer (none, some missing, one
repeated, another order, the four twice over), and its low 24 bits are what
the test helper's `emit` already writes into a pixel.

## 5. Interfaces and files

Changed:

- `web/simulator/src/scene.ts`: the placement loop of its scene builder
  calls the four declarations on each placement's instance, with the imports
  refusing meanwhile, and compares the answers (AC-1 to AC-3).
- `web/simulator/src/scene.test.ts`: the tests of AC-5.
- `web/simulator/src/testwasm.ts`: a declaration may be given a body (AC-5).
- `web/simulator/src/scenehelp.ts`: only if a test needs a helper that takes
  a loaded module built by hand.
- `web/simulator/src/module.ts`: only its comment above the load-time
  instance, and an export of the declaration names or the refusal's error
  text if the scene builder shares them; what loading does is unchanged
  (AC-4).
- `web/simulator/README.md`: the sentence of AC-6.
- `specs/115-simulator-engine/spec.md`: the marks on AC-3, AC-7 and section 4,
  written by this spec's PR.

The engine's public surface is unchanged: no export is added, removed or
given another signature, and the error is the existing error type with the
existing fields.

No sensitive path is changed or added. The engine's vitest configuration
(web/simulator/vitest.config.ts, a sensitive path) is not changed, and
nothing under docs/, sdk/, widgets/ or firmware/ changes.

## 6. Verification

- `pnpm test:affected` from the repository root passes and its output is in
  the implementation's final message, with AC-5's tests among the engine's
  scene tests and the engine's conformance tests (Node) among those it ran.
  The Chromium run of the conformance suite is the required `test` check's
  on the pull request, where the whole suite runs.
- The first test of AC-5 fails on the engine as it was: the implementation
  says what the pixel showed when the test ran against `scene.ts` before the
  change (0 is expected).
- The refusal test of AC-5 fails when the gate is removed: the
  implementation says which assertion went red when, locally, the imports
  were left working while the declarations ran.
- `git diff --stat origin/main -- docs/widget-abi.md sdk widgets firmware`
  is empty (AC-6, section 2).
- A reviewer reads `createScene` against AC-1 and finds the four calls
  between the instantiation and the scene's `init`, for every placement.

## 7. Open decisions

None.
