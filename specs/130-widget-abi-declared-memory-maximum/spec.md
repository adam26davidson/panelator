# 130. Widget ABI 0.1: a module declares its memory maximum, at most 4 pages, and every host refuses one that does not

Status: written 2026-12-05 for issue #536; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [spec 107](../107-widget-abi-and-rust-sdk/spec.md) AC-3,
[spec 115](../115-simulator-engine/spec.md) AC-3 (the criterion and its
Growth paragraph), AC-7, AC-13 and AC-19, and
[spec 128](../128-firmware-wasm-runtime/spec.md) AC-2, AC-4 and AC-14
(amended; the Growth paragraph is spec 115's and is superseded).
Class: bug. Domain: backend *(agent's call, as in
[spec 116](../116-widget-abi-host-rules/spec.md): the work lies in `docs/`,
`sdk/`, `web/simulator/` and, in AC-6's first case, the firmware's widget
host, and the plan stage picks the implementation profile by where it lies;
this line says `backend` because the spec changes no pixel of any frame and
no page, so it has no screen to name)*. Sensitive path, in AC-6's first case
only: the WASM sandbox host `firmware/components/wasm/` and the build's
check and compile scripts in `firmware/scripts/wasm/`, both under
`firmware/**/wasm/**` (process-spec section 5).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("One ABI, three hosts": a change to the ABI is a change to the
ABI child's files, in the same PR as the hosts that need it);
[product spec](../../docs/product-spec.md) sections 7.1 (the simulator runs
the identical WASM modules as the board), 9.1 (the backend validates a
module's memory cap on upload), 9.2 (the ABI is published so any language
works) and 13 (the same module produces identical frames on the board, in
the Rust test host and in the browser);
[design-tree](../../docs/design-tree.md) R5.Q6 (ABI conformance and golden
pixel tests);
[ADR 0017](../../docs/decisions/0017-widget-abi-v0-shape.md) (the shape of
ABI 0.1);
[ADR 0021](../../docs/decisions/0021-widget-abi-declared-memory-maximum.md)
(the choice made here); [spec 107](../107-widget-abi-and-rust-sdk/spec.md)
(the document, the reference host, the build of the modules);
[spec 115](../115-simulator-engine/spec.md) (the browser engine);
[spec 116](../116-widget-abi-host-rules/spec.md) (the earlier correction of
the same document, whose form this spec follows);
[spec 128](../128-firmware-wasm-runtime/spec.md) (the firmware's widget
host).

## 1. Goal

`docs/widget-abi.md` puts the 4-page memory limit on the host: a larger
initial memory is refused, and `memory.grow` past the limit returns -1. The
reference host (wasmi) and the board (WAMR) can cap growth for any module. A
browser cannot: the WebAssembly JavaScript API has no growth hook and no way
to lower a module's declared maximum, so it enforces only the maximum the
module itself declares. Spec 115 therefore has the browser engine end the
run when a module with no such maximum grows past 4 pages. A module that
handles a failed grow and goes on drawing renders on the board and in the
reference host and fails in the simulator. Product spec 13 requires the same
module to behave the same in all three.

After this spec the limit is a rule of the module's form: a module's memory
declares a maximum, and the maximum is at most 4 pages. Every host reads
that from the module at load and refuses one without it, naming the rule;
the firmware built ahead of time (spec 128's `aot` mode), which holds no
module's bytes to read, has its build refuse the module instead (AC-6).
`memory.grow` past the declared maximum then returns -1 by WebAssembly's own
rule, in every engine, with no help from the host. The engine's "end the
run" branch and its "known limit" go away, and each host has a test of the
rule. No module in this repository changes: `.cargo/config.toml` already
links the widgets with `--max-memory=262144`. No golden frame changes.

## 2. Out of scope

- **The limit's value.** It stays 4 pages and stays a draft; the published
  widget budget is `runtime-spike-measurement`'s.
- **The version.** The document stays 0.1 and `pn_abi_version` is unchanged
  (AC-2).
- **Any change to a frame.** No golden PNG or `frames.json` changes, no
  scene is added, and `PANELATOR_BLESS` is not used.
- **The SDK crate and the widgets.** `sdk/rust/panelator-widget`, `widgets/`
  and `.cargo/config.toml` do not change: the three modules already declare
  a maximum of 4 pages.
- **The backend's check of a module on upload** (product spec 9.1): the
  marketplace children. This spec gives them a cap they can read from the
  module's bytes.
- **Rewriting a module in the browser** so that it declares a maximum
  (section 4 says why not).
- **The other limits the browser cannot enforce** (fuel, the feature
  check): spec 115's remaining known limits, unchanged.
- **The HIL suite.** No test, expectation or workflow of spec 128 AC-13,
  AC-15 or AC-16 changes.
- The sensitive-path list, the security review and what routes a diff to it
  are unchanged.

## 3. Acceptance criteria

Definitions. *The document* is `docs/widget-abi.md`. *The host* is the
reference host, the crate `panelator-test-host` in `sdk/rust/test-host/`.
*The engine* is the package `@panelator/simulator` in `web/simulator/`.
*The firmware host* is the component `firmware/components/wasm/` of spec
128. *The suite* is `sdk/conformance/`. *The modules* are the three spike
modules `sdk/rust/build-widgets.sh` writes. A memory's *declared limits* are
the initial size and the optional maximum, in pages, that the module's
memory section gives. *A page* is 65536 bytes.

**The document**

- AC-1. **The rule** ("Module form and limits", in place of the bullet that
  today begins "has a linear memory of at most 4 pages"). The document says:
  - a module's one memory declares a maximum, and the maximum is at most
    **4 pages (256 KiB)**. A module whose memory declares no maximum, or a
    maximum over 4 pages, is refused at load. (An initial size over 4 pages
    is then refused as well: with no maximum by this rule, and with one
    because WebAssembly requires the initial size to be at most the
    maximum.)
  - `memory.grow` that would pass the declared maximum returns -1 and
    leaves the memory as it was, which is WebAssembly's own rule; the call
    is not a trap and the run goes on. A module may declare a maximum below
    4 pages, and growth then stops there.
  - the limit is the module's to declare and the host's to check: a host
    reads the declared limits from the module and needs no way to cap
    growth itself, so the rule holds in an engine that has none (a
    browser).
  - the sentence "This is a draft limit; the published widget budget comes
    from the runtime measurement" stays.
  - one sentence for whoever builds a module: with the LLVM linker the
    maximum is the option `--max-memory=262144` (from Rust,
    `-C link-arg=--max-memory=262144`, as this repository's
    `.cargo/config.toml` has it); without it the linker declares none.

  The paragraph after the list ("A host that loads a module breaking any of
  these fails the load with an error that names the rule...") stays and
  covers the new rule: the error names the memory rule and the declared
  limits.
- AC-2. **The version stays 0.1.** The document's version line and
  `pn_abi_version` do not change, the import and export tables keep their
  rows, and the three-way test of spec 107 AC-1 passes unchanged. The
  document's opening paragraph cites
  [ADR 0021](../../docs/decisions/0021-widget-abi-declared-memory-maximum.md)
  beside ADR 0017 and ADR 0018. *(agent's call, ADR 0021 decision 3: the
  document itself calls the memory limit a draft, so 0.1 never fixed it;
  every module built with the SDK's settings and every module in this
  repository conforms before and after; a module the rule turns away is
  refused at load with an error naming the rule, which is what a version
  check is for; and a new major would refuse every 0.1 module, the ones
  that declare their maximum among them, so it would break more than the
  rule does. No firmware release, manifest or install exists yet for
  product spec 3.4 to act on.)*

**The reference host**

- AC-3. **The host follows AC-1.**
  - Given a module whose exported memory declares no maximum, or a maximum
    over 4 pages, when the host loads it, then the load fails with the rule
    `memory` and a message giving the declared limits and the limit of 4
    pages ("no maximum" in words for the first case), before any export is
    called.
  - Given a module whose memory declares a maximum of at most 4 pages, then
    it loads, and `memory.grow` up to the maximum returns the old size and
    past it returns -1, with the run going on.
  - The module information the library returns gains the declared maximum
    beside the initial size, and `panelator-test-host inspect` prints both.
  - The store's own memory limit (`StoreLimits`) may stay as a second
    bound or go; no behaviour may depend on it *(agent's call: with the
    load check it can never be reached)*.
- AC-4. **The host's tests.** With modules written in WAT as the existing
  ones are:

  | Memory | Result |
  |---|---|
  | `(memory (export "memory") 1)` | refused, rule `memory`, the message says there is no maximum |
  | `(memory (export "memory") 4)` | refused the same way |
  | `(memory (export "memory") 5)` | refused the same way |
  | `(memory (export "memory") 1 5)` | refused, the message has 5 and 4 |
  | `(memory (export "memory") 1 65536)` | refused |
  | `(memory (export "memory") 1 4)` | loads |
  | `(memory (export "memory") 4 4)` | loads |
  | `(memory (export "memory") 1 1)` | loads |

  And: given `1 4`, when `pn_init` calls `memory.grow(3)` and then
  `memory.grow(1)`, then the first returns 1, the second returns -1 and the
  run does not end (the existing test, on a module that now declares its
  maximum). Given `1 2`, when it calls `memory.grow(1)` and then
  `memory.grow(1)`, then the results are 1 and -1. Given each of the three
  modules, then it loads and its declared maximum is 4 pages. A test reads
  the document and fails when "Module form and limits" does not hold the
  words "declares a maximum". The tests' shared WAT template declares
  `1 4`, so every other test loads as before.

**The engine**

- AC-5. **The engine follows AC-1.** Given `web/simulator/` (it is on
  `main`):
  - `loadModule` fails with the rule `memory` when the memory's declared
    maximum is absent or over 4 pages, the message giving the declared
    limits and the limit; the check stands where the initial-size check
    stands today, before the module is instantiated;
  - `LoadedModule.growthBounded` no longer exists, and `Scene` no longer
    reads the memory's size after a call: no run ends on a memory limit,
    because growth is bounded by the browser for every module that loads;
  - its unit tests replace the three growth tests with: every refused row
    of AC-4's table refused by name, every loading row loading, and the two
    growth cases of AC-4 (`1 4` and `1 2`) with the scene stepping on after
    the failed grow; the test helper's default memory declares `1 4`;
  - `web/simulator/README.md` loses the known limit "Growth of a module
    with no declared maximum" (two remain) and says under `loadModule` that
    a module must declare a memory maximum of at most 4 pages;
  - the engine's golden tests pass unchanged with the modules as built.

**The firmware host**

- AC-6. **The firmware host follows AC-1.** Given `firmware/components/wasm/`
  is on `main` when this is implemented (the pull request of issue #431 has
  merged), then the same pull request changes it. In both modes of spec 128
  AC-2 the rule is applied to the limits the memory section of the module's
  `.wasm` declares; the modes differ in where that file can be read:
  - **`interp`** (the image holds the `.wasm`): the loader refuses a module
    whose memory declares no maximum, or one over 4 pages, with the token
    `memory` of spec 128 AC-4, and no export other than the four
    declarations has been called. Given WAMR's inspection reports something
    other than what the section declares (a default in place of "no
    maximum", or limits its loader rewrote for a module that holds no
    `memory.grow`), then the loader reads the two limits from the module's
    bytes itself, as the engine does;
  - **`aot`** (the image holds only the file `wamrc` made): the build
    refuses. The device has no memory section to read, and `wamrc` loads a
    module with WAMR's loader, so the AOT file need not carry the declared
    limits. The AOT compile script of spec 128 AC-2 therefore reads the two
    limits from each `.wasm` it is given and checks them before `wamrc`
    runs on it. Given a module that breaks the rule, then the script exits
    non-zero with a message naming the file, the token `memory` and the
    declared limits, `wamrc` is not run on that module, and `build.sh`
    fails, so no image is made. Every module of an `aot` image passes
    through this script (spec 128 AC-2, AC-9 and AC-12: they are all
    compiled at build time), so such an image holds no module the other
    hosts refuse. The loader's inspection check on the device may stay as a
    second bound; it must load every module that passed the build's check;
  - the check of the `aot` case is a program of Python's standard library
    only, and it and the compile script are in `firmware/scripts/wasm/`
    *(agent's call: the check is part of the sandbox boundary, so it and
    the call to it sit under a sensitive path, as spec 128 section 5 asks
    of such code)*;
  - a host test under `ctest`, with no `wamrc` build, runs the compile
    script itself with a stand-in for `wamrc` that records its calls: for
    each of the three refused fixtures below the script fails with
    `memory` in its message and the stand-in is not called; for a fixture
    declaring `1 4` the script succeeds and the stand-in is called for it;
  - the host tests of spec 128 AC-14 item 7 gain fixtures refused with
    `memory`: one declaring no maximum that calls `memory.grow`, one
    declaring no maximum that holds no `memory.grow` instruction, and one
    declaring `1 5`; the fixture that grows past 4 pages and gets -1
    declares `1 4`; every fixture that is to load declares a maximum of at
    most 4 pages;
  - `firmware/scripts/check-host.sh` passes, and the HIL workflow runs as
    it does for any firmware diff, with no change to its tests.

  Given `firmware/components/wasm/` is not on `main` then, the pull request
  changes the document, the host and the engine only, and the firmware host
  arrives following spec 128 as marked: its AC-2, AC-4 and AC-14 point
  here, and this criterion's list is then part of that work.

**Builders and the suite**

- AC-7. **What a builder is told.** `sdk/rust/README.md` gains a short
  paragraph: a widget's build sets a small stack, an initial memory and a
  maximum of at most 4 pages through the three link arguments of
  `.cargo/config.toml`, a module without the maximum is refused by every
  host, and `panelator-test-host inspect` shows a module's declared limits.
  `sdk/conformance/README.md`'s "Using it from another host" gains one
  sentence: a host refuses a module whose memory declares no maximum or one
  over 4 pages, as the document's "Module form and limits" says.
- AC-8. **No frame changes.** Given the pull request, then nothing under
  `sdk/conformance/golden/`, `sdk/conformance/scenes/`,
  `sdk/conformance/assets/`, `sdk/conformance/fonts/` or
  `sdk/conformance/config/` differs from `main`, `.cargo/config.toml`,
  `widgets/` and `sdk/rust/panelator-widget/` do not differ, and the golden
  tests of the host and of the engine pass.

## 4. Design notes *(agent's calls)*

**Why the module declares the limit.** Three ways were open. The first
keeps the document and has the browser end the run, as today: one module
then behaves differently in the browser, against product spec 13. The
second has the engine rewrite the module's memory section before compiling
it, so that the browser bounds growth: the engine already reads the
sections, and the change is two bytes, but the browser would then run bytes
the board does not, where product spec 7.1 has it run the identical modules
and spec 115 AC-2 has them never transformed. The third, taken here, moves
the cap into the module. It is the only one under which all three hosts do
the same thing with the same bytes, and it has other gains: the check is
one comparison at load in every host; the rule can be read from a module's
bytes without running it, which is what the backend's check of an upload
(product spec 9.1) will need; and a host carries no growth limiter of its
own. Its cost falls on a builder: one link argument. A builder already
needs two (a default Rust build reserves 1 MiB of stack and so declares 17
pages, which the document refuses today), and the SDK's settings carry all
three. ADR 0021 records this.

**Why refuse and not warn.** A host that loaded a module without a maximum
and merely hoped it would not grow would again differ from the others the
day it did. Spec 115 chose not to refuse because the document then
accepted such a module; the document now does not.

**Why no error for an initial size over the limit on its own.** With a
maximum required, "initial over 4" is always also "no maximum" or "maximum
over 4" (or not valid WebAssembly). One rule, one message that gives both
declared limits.

**Why `aot` is checked at build time.** The rule is about the `.wasm`, and
in `aot` mode the build is the last place that has it: the image carries
spec 128's compiled files, into which WAMR's loader may have written a
maximum of its own. Today every module of an image is fixed at build time,
so a refusal there turns away the same modules as a refusal at load, only
earlier. A later child that brings an `aot` board a module by another way
has to apply the rule to the `.wasm` before compiling it.

**Why the version stays 0.1.** AC-2 gives the reasons; ADR 0021 decision 3
records them. The document's rule that a breaking change bumps the major
stands and is not reworded.

**Why the firmware is in this spec.** Design section 4 puts a change to the
ABI in the same pull request as the hosts that need it. The firmware host's
implementation was in review when this spec was written, so AC-6 has both
cases, as spec 116 AC-8 had for the engine.

## 5. Interfaces and files

Changed:

- `docs/widget-abi.md`: the opening paragraph's ADR list and "Module form
  and limits" (AC-1, AC-2).
- `sdk/rust/test-host/src/host.rs` (the load check, the module
  information), `sdk/rust/test-host/src/tool.rs` (`inspect`),
  `sdk/rust/test-host/src/abi.rs` if the constant moves,
  `sdk/rust/test-host/tests/common/mod.rs` (the template's memory),
  `sdk/rust/test-host/tests/load.rs` and the other files under
  `sdk/rust/test-host/tests/` that declare a memory of their own (AC-3,
  AC-4).
- `web/simulator/src/module.ts`, `web/simulator/src/scene.ts`,
  `web/simulator/src/abi.ts` if a constant goes,
  `web/simulator/src/testwasm.ts`, `web/simulator/src/module.test.ts` and
  the other tests under `web/simulator/src/` that assemble a memory of
  their own, `web/simulator/README.md` (AC-5).
- In AC-6's first case: `firmware/components/wasm/` (the loader's memory
  check) and `firmware/scripts/wasm/` (the build's memory check, new, and
  the AOT compile script, moved there from `firmware/scripts/`), both
  sensitive paths, so the diff gets the security review;
  `firmware/scripts/build.sh` and whatever else names the compile script's
  path (`firmware/README.md`, the static tests under `tools/hil/test/`);
  and `firmware/test/host/` (the fixtures under
  `firmware/test/host/fixtures/`, the test that names them, the test of
  the compile script and its entry in the CMake project).
- `sdk/rust/README.md`, `sdk/conformance/README.md` (AC-7).

`LoadedModule` (the engine's public type) loses `growthBounded`; nothing in
the app reads it. The host's module information gains one field for the
declared maximum.

Not changed: the cargo configuration with the link arguments, the SDK
crate, the widgets, the golden frames, scenes, assets, fonts and config
vectors, the lock file and the cargo-deny settings, the CI and HIL
workflows and the HIL harness. No sensitive path is touched outside AC-6's
first case.

Marks made by this spec's pull request: spec 107 AC-3 (`Amended by [130]
AC-1`); spec 115 AC-3 (`Amended by [130] AC-5`), its Growth paragraph
(`Superseded by [130] AC-5`), AC-7 (`AC-5`), AC-13 (`AC-5`) and AC-19
(`AC-5`); spec 128 AC-2 (`AC-6`), AC-4 (`AC-6`) and AC-14 (`AC-6`).

## 6. Verification

- `pnpm test` from the repository root and `sdk/rust/check.sh` pass; both
  outputs are in the implementation's final message. In AC-6's first case
  `firmware/scripts/check-host.sh` passes too, and its output is there as
  well.
- The tests of AC-4 and AC-5 (and of AC-6 in its first case) fail when the
  rule is broken: the implementation says which test went red when the
  check for a missing maximum was removed locally, and which when `<= 4`
  was made `<= 5`, in each host it changed; for the firmware that is the
  loader's check and the build's check, each broken on its own, and also
  the compile script's call of the check removed.
- `git diff --stat main -- sdk/conformance/golden sdk/conformance/scenes sdk/conformance/assets sdk/conformance/fonts sdk/conformance/config .cargo widgets sdk/rust/panelator-widget`
  is empty (AC-8).
- `panelator-test-host inspect target/widgets/spike-clock.wasm` prints an
  initial size of 1 page and a maximum of 4, and the line is in the final
  message.
- A search of `web/simulator/` for `growthBounded` finds nothing.
- A reviewer reads "Module form and limits" against AC-1 and finds the rule,
  the growth result and the builder's sentence in the document itself.

## 7. Open decisions

None.
