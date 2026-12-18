# 286. Widget ABI 0.1 states the order in which a host calls the four declarations, and a test in each host holds it

Status: written 2026-12-18 for issue #1251; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [spec 107](../107-widget-abi-and-rust-sdk/spec.md) AC-4,
[spec 128](../128-firmware-wasm-runtime/spec.md) AC-14 and
[spec 115](../115-simulator-engine/spec.md) AC-13 (amended; all three specs
are built, issues #430, #431 and #435 closed).
Not a correction of a landed spec (spec 200): no landed criterion gives the
order of the four calls, and spec 271 section 2 leaves writing it into the
document to a separate change, so AC-1 adds a rule that no landed spec's
criteria describe.
Class: product. Domain: widget (the work lies in `docs/widget-abi.md` and
`sdk/`, with one test each in `firmware/test/host/` and `web/simulator/`).
No sensitive path.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("One ABI, three hosts": the hosts implement the ABI document and
are tested against it; a change to the ABI is a change to the ABI child's
files, in the same PR as the hosts that need it);
[product spec](../../docs/product-spec.md) sections 3.4 (ABI versioning) and
13 (the same module produces identical frames on the board, in the Rust test
host and in the browser); [design-tree](../../docs/design-tree.md) R5.Q6 (ABI
conformance and golden pixel tests);
[ADR 0017](../../docs/decisions/0017-widget-abi-v0-shape.md) decision 1 (the
declarations are exported functions, which a host calls at load);
[spec 107](../107-widget-abi-and-rust-sdk/spec.md) AC-4 (the document's
"Exports", which this spec amends);
[spec 271](../271-engine-declarations-on-each-placement-instance/spec.md)
section 2 (the document states no order; writing it in is a separate change)
and AC-5 (the witness module, which this spec gives to the two other hosts).

## 1. Goal

`docs/widget-abi.md` ("Exports") says of the four declarations
(`pn_abi_version`, `pn_update_hz`, `pn_width`, `pn_height`): "A host calls
them once, after instantiation and before `pn_init`." It names no order.

The document does not forbid a declaration from writing the module's own
memory or globals, and no host can check that it does not (spec 271 section
2). The state in which such a module enters `pn_init` then depends on the
order of the four calls, and so may its frames. Product spec section 13
promises the same frames in every host, and the document is what makes hosts
agree, so the document has to fix the order.

All three hosts use the order of the document's export table today:

- the reference host, in `Instance::new`
  (`sdk/rust/test-host/src/host.rs`), the one place it calls them;
- the firmware, in `declarations`
  (`firmware/components/wasm/wh_scene.c`), called from `load`;
- the browser engine, in `loadModule` (`web/simulator/src/module.ts`) on its
  load-time instance and in `createScene` (`web/simulator/src/scene.ts`) on
  each placement's instance, both by the constant `DECLARATIONS`.

Only the engine's placement instances have a test that fails on another
order (spec 271 AC-5). After this spec the document states the order, and
each host has a test that fails when the host leaves it. No host's source
changes and no frame changes.

## 2. Out of scope

- **Any change to a host's source.** The three hosts already call the
  declarations in the table's order; this spec adds tests and changes the
  document. Nothing under firmware/components/, in the reference host's
  `src/` or in the engine's `module.ts`, `scene.ts` or `abi.ts` changes.
- **The firmware's fresh instance after an overrun.** Issue #1250: the
  firmware calls `pn_init` on a replaced instance without the declarations.
  AC-1's rule speaks of the instances a host calls the declarations on, so
  it says nothing of an instance a host calls none on; #1250's spec settles
  that case.
- **Forbidding a declaration from writing the module's own state.** As spec
  271 section 2: no host can check it, and it would make a module that
  conforms today stop conforming.
- **Which instances get the calls, and "once".** The document's sentence
  stays, read as spec 271 section 4 reads it: once for an instance. The
  engine's load-time instance (spec 115 AC-3) stays.
- **The order among placements.** Instances share nothing, the declarations
  call no import, and the conformance profile already has `pn_init` called
  in scene order, so no module can tell whether a host calls one placement's
  declarations before or after another placement's. No rule is added.
- **Which failure a host reports when several declarations would fail.** A
  load that fails draws no frame. AC-1 says only that a host may stop at the
  first failure.
- **The version, the tables, the conformance suite's files.** The document
  stays 0.1 (AC-2); the import and export tables keep their rows; nothing
  under sdk/conformance/ changes, and `PANELATOR_BLESS` is not used.
- **The SDKs and the widgets.** A module built with the Rust SDK has
  declarations that return constants and write nothing.
- The sensitive-path list, the security review and what routes a diff to it
  are unchanged.

## 3. Acceptance criteria

Definitions. *The document* is `docs/widget-abi.md`. *The four declarations*
are the exports `pn_abi_version`, `pn_update_hz`, `pn_width` and
`pn_height`. *The table's order* is that order, the order of the first four
rows of the document's export table. *The reference host* is the crate
`panelator-test-host` in `sdk/rust/test-host/`. *The firmware's host* is the
widget host of `firmware/components/wasm/`, as built for Linux by
`firmware/test/host/`. *The engine* is the package `@panelator/simulator` in
`web/simulator/`.

*The witness module* is spec 271 AC-5's: a module that conforms to the
document, in which declaration number `k` (1 to 4, in the table's order)
replaces the 32-bit number `n` at address 0 of the module's memory with
`n * 5 + k` before it returns its constant, and whose `pn_init` calls
`draw_pixel(0, 0, (n << 8) | 255)` with the number then at address 0, so the
number's low 24 bits are the red, green and blue of pixel (0, 0) and the
alpha is 255. Its `pn_update` does nothing. From a fresh memory the four
calls in the table's order leave 194 (1, 7, 38, 194), so the pixel is
(0, 0, 194). No call leaves 0, and every other sequence of at most ten calls
leaves another colour (the calls are the digits 1 to 4 of a number in base
5, and 5^10 is below 2^24).

*The strict witness* is a module that conforms to the document, in which
declaration number `k` traps (`unreachable`) unless the number at address 0
is what the calls before it in the table's order leave (0, 1, 7 and 38 for
`k` = 1 to 4), and otherwise replaces it with `n * 5 + k` and returns its
constant. Its declarations return on a fresh instance in the table's order
and in no other order.

**The document**

- AC-1. **The order.** Given the document's "Exports", then the paragraph
  under the table that begins "The four declarations are constant" says, in
  place of its second sentence:
  - a host calls them once, after instantiation and before `pn_init`, in the
    order of the table, with the four names written out in that order. The
    document holds these words exactly, on one line or wrapped: "in the
    order of the table: `pn_abi_version`, `pn_update_hz`, `pn_width`,
    `pn_height`";
  - the order is the same on every instance a host calls them on;
  - the reason, in one sentence: a declaration can write the module's own
    memory and globals, which no host checks, so the state in which
    `pn_init` starts may depend on the order;
  - a host that fails the load at one declaration (its call fails or its
    value is refused) need not call the ones after it.

  The paragraph's other sentences (the first, and the one on the manifest
  and the placement's size) stay as they are, and so does the rest of the
  document: the export table, the `pn_init` row and "Version", whose
  sentence that no export other than the four declarations has been called
  when a version is refused is consistent with the last item.
  *(agent's call: section 4 gives the reasons for each item.)*
- AC-2. **The version stays 0.1.** The document's version line and
  `pn_abi_version` do not change, and the import and export tables keep
  their rows, so the three-way test of spec 107 AC-1 and the engine's table
  test pass unchanged. *(agent's call, as spec 116 AC-5 and spec 274 AC-2:
  0.1 is a draft, AC-1 writes down what every host on `main` does, and no
  module and no frame that conformed stops conforming.)*

**The reference host**

- AC-3. **The reference host's tests.** Given the reference host's load
  tests (`sdk/rust/test-host/tests/load.rs`), then:
  - a test builds the witness module, makes an instance of it with
    `Instance::new` and the minimal setup, calls `init`, and requires pixel
    (0, 0) of the instance's layer to be (0, 0, 194) with alpha 255. The
    test's comment or failure message says what another number means (the
    base 5 digits are the calls made, in order);
  - a test reads the document and requires its "Exports" section, with runs
    of white space taken as one space, to contain AC-1's exact words, and
    requires the four names in those words to be, in order, the names of the
    first four rows of the document's export table and of the first four
    entries of the host's `abi::EXPORTS`.

  The WAT helper `sdk/rust/test-host/tests/common/mod.rs` gains what the
  witness needs (instructions a declaration runs before it returns its
  constant); the text of a module written with it before is unchanged.
  `Instance::new` is the one place the reference host calls the
  declarations (its `run`, `check`, `inspect` and `manifest` commands all
  go through it), so the one witness test holds every use.

**The firmware's host**

- AC-4. **The firmware's host test.** Given the fixtures of
  `firmware/test/host/fixtures/`, then a new fixture
  `declaration-order.wat` is the witness module, with a memory of 1 page and
  a maximum of 4 as the other fixtures that load have, importing only
  `draw_pixel`. And given the widget host's test
  (`firmware/test/host/test_widget_host.c`), then a new test makes a scene
  of one placement of that fixture and requires, after `wh_scene_create`,
  the placement's error token to be `ok` and pixel (0, 0) of the
  placement's layer to be (0, 0, 194); the test is added to the file's
  `main` with the others. The fixture is assembled with the others by the
  build (the directory is globbed); it is a host test fixture and is not
  copied into the board's image, which embeds of the fixtures only
  `overrun`.

**The engine**

- AC-5. **The engine's tests.** The engine's placement instances are held
  by spec 271 AC-5's first two tests, which stay as they are. Given the
  engine's unit tests, then:
  - in `web/simulator/src/module.test.ts`, a test requires `loadModule` to
    load the strict witness and to return its four values: on the load-time
    instance, any order but the table's traps;
  - in the same file, a test requires `loadModule` to refuse a module made
    as the strict witness but for the order `pn_abi_version`, `pn_width`,
    `pn_update_hz`, `pn_height` (its `pn_update_hz` expects 8 at address 0
    and its `pn_width` expects 1), with a `SimulatorError` whose `rule` is
    `declarations` and whose `export` is `pn_update_hz`: the check of the
    strict witness does trap when the order is another;
  - in `web/simulator/src/abi.test.ts`, a test requires the engine's
    `DECLARATIONS` to be, in order, the four names of AC-1's exact words as
    the document holds them.

  The modules are assembled with the test helper
  `web/simulator/src/testwasm.ts` as it is (a declaration's body is a list
  of instruction bytes, so the comparison and the trap can be written in
  the test); the helper changes only if a small addition, such as a named
  `unreachable`, serves both test files, and a module it assembled before
  is unchanged.

**The whole**

- AC-6. **Nothing else moves.** Given the pull request, then no file of a
  host's source differs from `main` (section 2's first item), nothing under
  sdk/conformance/, widgets/ or the SDK crates differs, every test that
  passed before passes unchanged, and the golden tests of the three hosts
  pass with the frames `main` has.

## 4. Design notes *(agent's calls)*

**Why the document states the order instead of forbidding the writes.** The
issue asks for the order, and spec 271 section 4 already weighed the other
way: a rule that a declaration writes no state is one no host can check
without reading every function body, and it would make a module that
conforms today stop conforming, which by the document's own rule is a new
major version. Stating the order costs no host anything, since all three
use it, and it closes the gap for every module, also one whose declarations
do write.

**Why the table's order.** It is what the three hosts do, in four separate
places, and what spec 271 pinned for the engine's placement instances. It
puts `pn_abi_version` first, which the document's "Version" needs: a host
that refuses a version must not have called `pn_init`, and one that stops
at the first failure has then called only `pn_abi_version`.

**Why "on every instance a host calls them on".** A host may make more than
one instance of a module: the engine makes a load-time instance and one for
each placement, and the reference host's `inspect` and `manifest` make one
that never gets `pn_init`. The order matters on each of them, on the
placement's for the frames and on the others for whether the module loads
at all (the strict witness loads only in the table's order). The words do
not say that a host must call the declarations on every instance it makes:
that is the question of issue #1250 for the firmware's fresh instance, and
this spec leaves it open.

**Why a host may stop at the first failure.** Every host does. The firmware
and the engine's `loadModule` check each value before the next call, and
the reference host checks the version and the rate before the next call and
the two sides after both are read. A load that fails draws nothing, so
which of the later declarations ran cannot show in a frame. Requiring all
four calls before any check would change all three hosts for no effect.

**Why the version stays 0.1 and why no ADR.** As spec 116 AC-5 and spec 274
AC-2: 0.1 is a draft, and the sentence writes down what every host on
`main` does, so no host and no module stops conforming. The rule extends
one sentence of the document by the reasoning spec 271 recorded; nothing
here is costly to reverse while the ABI is a draft, and it changes no
decision of ADR 0017, the product spec or the design-tree, which say only
that the declarations are exports a host calls.

**Why a test in each host and not a ninth scene of the suite.** The suite's
modules are the widgets under widgets/, built with the Rust SDK, whose
declarations are generated and return constants; the witness would have to
be a module written without the SDK, built by the widget build script,
given a golden frame and added to the firmware's tables and to every test
that counts the eight scenes. Each host already has small test modules of
its own kind (WAT text in the reference host's tests, WAT fixtures in the
firmware's, assembled bytes in the engine's), and spec 271 AC-5 put the
engine's witness there. The witness is three lines in each, and this spec's
definition is the one all three are written from, as spec 274 AC-3's table
is for its two hosts.

**Why the fold, and why the strict witness for `loadModule`.** The fold
(`n * 5 + k`) is spec 271's: 194 means one call each in the table's order
and nothing else a host could do in ten calls or fewer, and another number
names the calls that were made. It needs a `pn_init` to show the number.
The engine's load-time instance never gets `pn_init` and is dropped after
the four calls, so nothing it holds can be read afterwards; the only thing
a module can do there that a caller sees is trap. The strict witness turns
a wrong order into that trap, and the second test of AC-5 shows that its
check can fail.

**Why the document test lives in the reference host.** The reference host
already has tests that read the document (the import table, the memory
rule, the config examples), and `abi::EXPORTS` is its copy of the export
table. The engine's `DECLARATIONS` is a second constant beside its
`EXPORT_TABLE`, so it gets the same comparison. The firmware names the four
in C string literals; its witness test is what holds them.

## 5. Interfaces and files

Changed:

- `docs/widget-abi.md`: the paragraph under the export table (AC-1).
- `sdk/rust/test-host/tests/load.rs`: the two tests of AC-3.
- `sdk/rust/test-host/tests/common/mod.rs`: a declaration may run
  instructions before its constant (AC-3).
- `firmware/test/host/fixtures/declaration-order.wat`: new, the witness
  module (AC-4).
- `firmware/test/host/test_widget_host.c`: the test of AC-4.
- `web/simulator/src/module.test.ts` and `web/simulator/src/abi.test.ts`:
  the tests of AC-5.
- `web/simulator/src/testwasm.ts`: only for the small addition AC-5 allows.
- `specs/107-widget-abi-and-rust-sdk/spec.md`,
  `specs/128-firmware-wasm-runtime/spec.md` and
  `specs/115-simulator-engine/spec.md`: the marks, written by this spec's
  PR.

Marks made by this spec's pull request: spec 107 AC-4 (`Amended by
[286-declarations-called-in-table-order] AC-1`), spec 128 AC-14 (`AC-4`)
and spec 115 AC-13 (`AC-5`).

Tests that pin what this spec changes: none has to change. The tests that
read the document (the reference host's import table, memory rule and
config example tests, the engine's table test, the HIL package's import
table check) read other parts of it, and none asserts the sentence AC-1
replaces. The tests added are those of AC-3 to AC-5.

Not changed: every host's source, the SDK crates, the widgets, the
conformance suite's files and README, the firmware's build scripts and
CMake files, and the CI workflows. No sensitive path is changed or added:
the firmware's widget host (firmware/components/wasm/, a sensitive path) is
read by the new test and not changed, and the engine's vitest configuration
(web/simulator/vitest.config.ts, a sensitive path) is not changed.

## 6. Verification

- `pnpm test` from the repository root (through `pnpm test:affected`, which
  runs the whole suite for a diff under docs/, sdk/ and firmware/),
  `sdk/rust/check.sh` and `firmware/scripts/check-host.sh` pass; the three
  outputs are in the implementation's final message, with AC-3's two tests,
  AC-4's test and AC-5's three tests named among those that ran.
- Each witness test can fail. The implementation says what each showed
  when, locally and without committing it, the witness was written with the
  digits of `pn_width` and `pn_height` exchanged (`pn_width` folding in 4
  and `pn_height` 3), which to the test is a host that calls the two in the
  other order: the pixel the reference host's test reported and the pixel
  the firmware's test reported (198 is expected in both: the digits 1, 2,
  4, 3). No host's source is edited for this, not even locally. The
  engine's second test of AC-5 is the same check for the strict witness.
- The document test of AC-3 fails on the document as `main` has it: the
  implementation says so, having run it before the document's change.
- `git diff --stat origin/main -- sdk/conformance widgets sdk/rust/panelator-widget sdk/rust/test-host/src firmware/components firmware/main web/simulator/src/module.ts web/simulator/src/scene.ts web/simulator/src/abi.ts`
  is empty (AC-6).
- A reviewer reads the document's "Exports" against AC-1 and finds the
  order, the instances, the reason and the early stop in the document
  itself, and the version line unchanged.

## 7. UI design

Screens: none

The spec changes one paragraph of the ABI document and adds tests with test
modules of their own. No widget, scene, host or page changes, so every frame
a widget or a scene draws and every page of the web app is as it was, and no
golden frame under sdk/conformance/ changes (AC-6).

## 8. Open decisions

None.
