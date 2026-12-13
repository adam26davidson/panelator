# 256. Widget ABI 0.1: `externref` is refused only where it would cross the boundary, in an import or export signature

Status: written 2026-12-13 for issue #510; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [spec 107](../107-widget-abi-and-rust-sdk/spec.md) AC-3 (amended; spec
107 is built, issue #430 closed).
Class: bug. Domain: backend *(agent's call, as in
[spec 116](../116-widget-abi-host-rules/spec.md) and
[spec 130](../130-widget-abi-declared-memory-maximum/spec.md): the work lies
in `docs/`, `sdk/rust/test-host/` and `web/simulator/`, and the plan stage
picks the implementation profile by where it lies; this line says `backend`
because the spec changes no pixel of any frame and no page, so it has no
screen to name)*. No sensitive path.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("One ABI, three hosts": a change to the ABI is a change to the
ABI child's files, in the same PR as the hosts that need it);
[product spec](../../docs/product-spec.md) sections 9.2 (the ABI is
published so any language works) and 13 (the same module produces identical
frames on the board, in the Rust test host and in the browser);
[design-tree](../../docs/design-tree.md) R5.Q6 (ABI conformance and golden
pixel tests);
[ADR 0017](../../docs/decisions/0017-widget-abi-v0-shape.md) (the shape of
ABI 0.1); [spec 107](../107-widget-abi-and-rust-sdk/spec.md) (the document
and the reference host); [spec 115](../115-simulator-engine/spec.md) (the
browser engine); [spec 128](../128-firmware-wasm-runtime/spec.md) (the
firmware's widget host); [spec 130](../130-widget-abi-declared-memory-maximum/spec.md)
(the earlier correction of the same criterion, whose form this spec
follows).

## 1. Goal

Spec 107 AC-3 says a widget module never uses `externref` values and that a
host refuses a module that does, naming the feature. What merged is
narrower, and the same in all three hosts:

- `docs/widget-abi.md` ("Module form and limits") lists reference types "as
  tables of functions; no `externref` value appears in an import or export
  signature".
- The reference host (`sdk/rust/test-host/src/host.rs`) leaves reference
  types on, as the Rust target's output needs, and compares only the
  signatures of imports and exports: a signature holding an `externref`
  matches no ABI signature and is refused, naming the import or export. An
  `externref` local, global, table or `ref.null extern` inside a module
  loads.
- The browser engine (spec 115) reads only signatures from the sections, and
  its scope puts the feature list on the reference host; the browser's own
  engine accepts reference types.
- The firmware (spec 128) builds WAMR with reference types on
  (`CONFIG_WAMR_ENABLE_REF_TYPES=y` in `firmware/sdkconfig.defaults`) and
  checks signatures through WAMR's inspection, where any type other than
  `i32` and `i64` fails the comparison.

So AC-3's text is the odd one out. This spec decides that the document's
rule is the right one *(agent's call; section 4 gives the reasons)*: a module
may use `externref` inside itself; no import or export signature carries one;
a host refuses only the second. After this spec:

- spec 107 AC-3 is amended to that rule;
- the document says it in words a host author cannot read two ways, naming
  what a module may hold inside and why it is harmless;
- the reference host and the browser engine each have tests that pin both
  halves: a module using `externref` inside loads and runs, and an
  `externref` in an import or export signature fails the load naming that
  import or export.

## 2. Out of scope

- **Scanning a module's bodies for features.** Neither the browser nor
  WAMR can switch `externref` off apart from reference types, and the Rust
  target needs reference types; refusing `externref` everywhere would need
  every host to validate every function body, which spec 115 declined for
  the browser. This spec makes that unnecessary.
- **The firmware.** It needs no change (section 1) and gets no new test
  here: its signature check already refuses any type other than `i32` and
  `i64`, and its WAMR build already accepts reference types. Its load rules
  stay spec 128's.
- **The rest of the feature list** (threads, SIMD, exception handling, tail
  calls, GC, memory64, multiple memories, extended constants). It is
  unchanged, as is how each host refuses those features; issue #510's
  filer found the SIMD half of the report to be no issue.
- **`funcref`.** Tables of functions are already allowed and stay so. A
  `funcref` in an import or export signature is refused today for the same
  reason as an `externref` (it matches no ABI signature) and stays refused;
  this spec names only `externref` because only it is in AC-3.
- **The ABI version.** It stays 0.1: no module that loaded before is
  refused now, and the document's text tightens nothing (section 4).

## 3. Acceptance criteria

Definitions. *The document* is `docs/widget-abi.md`. *The reference host*
is the crate `panelator-test-host` in `sdk/rust/test-host/`. *The engine*
is the browser engine in `web/simulator/`. *Inside use* of `externref` is
any use that is not in the signature of an import or export: a local or
parameter or result of a function that is neither imported nor exported, a
global (not imported or exported) of type `externref`, a table (not
imported or exported) whose element type is `externref`, and the
instructions `ref.null extern`, `ref.is_null` on such a value, and `select`
typed `externref`.

- AC-1. **The rule.** A widget module may make inside use of `externref`.
  No function signature of an import or of an export carries an
  `externref`. Given a module whose only difference from a conforming one is
  inside use of `externref`, when any host loads it, then it loads and runs
  as the conforming one does. Given a module with an `externref` among the
  parameters or results of an import or an export, when any host loads it,
  then the load fails with the error of a wrong signature, naming that
  import or export (spec 107 AC-3 and AC-4, as today). This amends spec 107
  AC-3, whose list of features a module never uses no longer names
  `externref` values.
- AC-2. **The document.** Given the document's "Module form and limits",
  then its feature list reads, in place of the parenthesis after "reference
  types": reference types, of which a module may use `externref` only inside
  itself (in locals, globals, tables of its own and `ref.null extern`), never
  in the signature of an import or an export; and it says, in one sentence,
  why inside use is harmless: no import returns an `externref` and no export
  receives one, so the only such value a module can hold is null, and the
  imports refuse tables and globals, so none is shared with the host. It
  says that a host refuses a module only for an `externref` in a signature,
  through its signature check, and needs no other check for it. The
  sentence that a host fails the load naming the rule and the offending
  import, export or feature stays.
- AC-3. **The reference host.** Given the reference host's load tests
  (`sdk/rust/test-host/tests/load.rs`), then:
  - a test loads a module whose `pn_init` declares an `externref` local,
    sets it and a mutable `externref` global to `ref.null extern` and tests
    it with `ref.is_null`, and which declares a table of `externref` of its
    own; the load succeeds and the module's init and one update run;
  - a test loads a module importing an ABI import under its own name with
    an `externref` parameter or result, and one exporting `pn_init` or
    `pn_update` with an `externref` parameter; each load fails and the
    error names that import or export.

  The host's load check is unchanged unless a test shows it does not meet
  AC-1; if it must change, `engine_config` keeps reference types on.
- AC-4. **The engine.** Given the engine's module tests
  (`web/simulator/src/module.test.ts`), then the same two cases hold as in
  AC-3: a module making inside use of `externref` loads, and one with an
  `externref` in an import or export signature fails the load naming that
  import or export. The test helper `web/simulator/src/testwasm.ts` may gain
  what it needs to assemble these modules (a local, global or table type,
  the `ref.null` instruction); a module it assembled before is unchanged.
- AC-5. **Nothing else moves.** Given the conformance suite, the golden
  frames and the three spike widgets and the built-in clock, then every
  test that passed before this spec passes unchanged, and the ABI version
  stays 0.1.

## 4. Design notes *(agent's calls)*

**Why the document's rule and not AC-3's.** Issue #510 offered two
fixes: have the hosts refuse any `externref` and say so in the document,
or correct AC-3 to the document. The second is taken.

- *The point of the rule is the boundary.* ABI 0.1 passes only `i32` and
  `i64` across it (ADR 0017). An `externref` that never crosses changes
  nothing a host sees: no import produces one and no export takes one, the
  imports refuse tables and globals, and the exports are exactly the ABI's
  functions and the memory, so a table or global of `externref` is never
  shared. A module can only hold null in it, and holding null has no effect
  on any frame.
- *All three hosts already do this.* The reference host, the browser and
  WAMR all accept reference types and refuse a signature with a type other
  than `i32` and `i64`. Taking AC-3's text instead would make two hosts
  wrong at once, and fixing them is costly: neither the browser nor WAMR
  can turn off `externref` apart from reference types, which the Rust
  target's output needs (its `call_indirect` encoding and table use), so
  each would have to parse and validate every function body itself (spec
  115 section 2 declined exactly that for the browser), and wasmi 2.0.2
  has no switch for it either (the issue's finding).
- *It costs a module author nothing.* No module the project builds uses
  `externref`, and the stable Rust target emits it only for code that asks
  for it.
- *It is not a product or protected decision.* Spec 107 AC-3 is an agent's
  criterion; ADR 0017, the product spec and the design-tree say nothing of
  `externref`. A narrowing of one host-facing load rule, with every host
  already agreeing, is a small technical call with one clearly right
  answer, so it is recorded here and not as an ADR.

**Why the version stays 0.1.** No module that any host loaded before is
refused now, and no module that any host refused before loads now: the
change is to AC-3's text, which no host carried out.

**Why tests and not a new check.** The hosts meet AC-1 already; what was
missing is a test that would fail if one of them stopped (for example a
host written later from the document, or a wasmi upgrade that changed what
`ty_name` sees). AC-3 and AC-4 pin both halves in the two hosts this
repository tests on every PR.

## 5. Interfaces and files

Changed:

- `docs/widget-abi.md`: "Module form and limits", the feature list (AC-2).
- `sdk/rust/test-host/tests/load.rs` (AC-3), and
  `sdk/rust/test-host/tests/common/mod.rs` only if its template needs a
  field to declare the module's own table or global;
  `sdk/rust/test-host/src/host.rs` only if a test shows the load check
  falls short of AC-1.
- `web/simulator/src/module.test.ts` and `web/simulator/src/testwasm.ts`
  (AC-4); `web/simulator/src/module.ts` and `web/simulator/src/sections.ts`
  only if a test shows the engine falls short of AC-1.
- `specs/107-widget-abi-and-rust-sdk/spec.md`: the mark on AC-3, written by
  this spec's PR.

No sensitive path is changed or added: nothing under `firmware/` changes
(section 2).

## 6. Verification

- `pnpm test` from the repository root and `sdk/rust/check.sh` pass; both
  outputs are in the implementation's final message, AC-3's tests among the
  host's cases and AC-4's among the engine's module tests.
- The refusal tests of AC-3 and AC-4 fail when the rule is broken: the
  implementation says which test went red when, locally, the reference
  host's `ty_name` was made to map `externref` to `"i32"`, and which when
  the engine's signature comparison was made to accept any type.
- `git diff --stat main -- sdk/conformance widgets sdk/rust/panelator-widget firmware`
  is empty (AC-5, section 2).
- A reviewer reads "Module form and limits" against AC-2 and finds the
  rule, the reason inside use is harmless and the sentence on what a host
  checks in the document itself.

## 7. Open decisions

None.
