# 316. One config nesting-depth bound in every widget host

Status: written 2026-12-19 for issue #681. Amends built spec
[116-widget-abi-host-rules](../116-widget-abi-host-rules/spec.md) AC-1,
AC-6, AC-8 and AC-9; built spec
[128-firmware-wasm-runtime](../128-firmware-wasm-runtime/spec.md) AC-9;
built spec [210-screen-config-and-type-sharing](../210-screen-config-and-type-sharing/spec.md)
AC-2, AC-6 and AC-7; and built spec
[224-firmware-screen-config](../224-firmware-screen-config/spec.md) AC-7.
Their building issues #522, #431, #437 and #440 are closed. This spec's
implementation carries out all these amendments.
Class: bug
Domain: widget, web-ui, firmware, backend
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4, "One ABI, three hosts"; [product spec](../../docs/product-spec.md)
sections 3.3 and 13 (the same scene and module in all three hosts);
[ADR 0018](../../docs/decisions/0018-widget-abi-config-bytes-and-memory-ranges.md)
(the canonical bytes, not a change to their encoding);
[ADR 0032](../../docs/decisions/0032-config-nesting-depth.md)
(the bound and its counting rule, agent's call).

## 1. Goal

Make config nesting a property of the ABI, not an accident of a JSON
library. A conforming config has at most 64 simultaneously open objects
and arrays, including its root object. All three hosts accept the boundary
and refuse the next level, naming the placement. The backend's config
validation also enforces this bound so that it does not store or send a
config the hosts must refuse.

Reading confirms the issue: the document's Config section has no depth
rule; Scene::from_json uses serde_json's default recursion limit on the
whole scene; canonicalConfig recurses without a depth guard. No new bound
is already required by a landed criterion, so this is not the correction
track. The choice below is a bounded validation detail, not a new product
promise or a change to a maintainer decision.

## 2. Out of scope

- Changing the ABI version, imports, RFC 8785 bytes of accepted configs,
  last-member-wins semantics, numeric or Unicode rules.
- New config byte, member-count or total-node limits. The wire's existing
  8192-byte config and 65536-byte message limits remain independent.
- A depth bound on scenes as a whole, manifests, schemas, CBOR containers,
  or unrelated JSON documents.
- A replacement general-purpose JSON parser, permissive handling of
  malformed JSON, or full JSON/canonical-form validation in firmware's
  existing canonical-text path. Its new check is a bounded depth scan of
  the config text, not a new canonical writer.
- Changes to pages, widget drawing, built-in configs, committed scenes,
  assets, fonts or golden frames; migrations or automatic truncation of
  existing configs; new optical or physical-rig checks.

## 3. Acceptance criteria

- AC-1. **The document defines depth and refusal.** Given the Config
  section of docs/widget-abi.md, when a host author reads it, then it says:
  - The maximum config depth is **64**, inclusive. Depth is the maximum
    number of object/array containers on a path starting with the config's
    root object. The root is depth 1; each nested object or array adds 1;
    scalar values and member names add nothing. Empty containers count.
    Thus `{}` and `{"a":0}` have depth 1, `{"a":[]}` and `{"a":{}}`
    have depth 2, and `{"a":[{}]}` has depth 3.
  - Scene, placement and wire-message wrappers are not counted. Siblings
    do not accumulate depth. Braces and brackets in strings, including
    escaped strings and member names, are not containers.
  - For JSON text the bound applies to every member value as written,
    including a value later overwritten by a repeated member name. A
    depth fault is not erased by last-member-wins. That rule otherwise
    stays unchanged. For an already constructed config object the same
    bound applies to its actual object/array paths.
  - Given an otherwise valid scene with a config deeper than 64, when it
    is loaded, then the host refuses the scene before invoking its
    widgets, names the offending placement and config, and identifies the
    depth rule and bound. It neither truncates nor accepts a host-specific
    larger limit. Otherwise valid configs at depth 64 remain acceptable,
    subject to the existing independent limits.
  The ABI remains 0.1. The conformance README explains the counting rule
  and the boundary vectors. *(agent's call: a small explicit common bound
  leaves room under serde_json's existing whole-scene limit and bounds
  canonicalisation without an unbounded parser or larger native stacks.)*

- AC-2. **The reference host checks both input paths.** Given config text
  in a scene, when Scene::from_json reads it, then it enforces AC-1 while
  reading the config, before an overdeep config can cause a generic
  whole-scene recursion error. A depth fault at placement 1 names
  `placements[1].config`, depth and 64, including for a valid JSON config
  of depth 2048 and for an overdeep overwritten member value. The check
  does not depend on member order or an unescaped spelling of the field
  name. Given an object built directly as serde_json values, when the
  public config::canonical function is called, then it independently
  accepts depth 64 and returns an error past it. Guarding only scene
  parsing is insufficient. Neither path disables serde_json's default
  recursion guard globally or adds unbounded recursive traversal of
  refused data; bounded deserialisation or an iterative text preflight
  can enforce the rule before the existing parser. Accepted canonical
  bytes are unchanged.

- AC-3. **The browser checks text and object inputs.** Given JSON scene
  text, when readScene reads it, then AC-1 is checked without losing
  overwritten member values to JSON.parse first. Given an object passed
  to readScene or a placement config passed to createScene, then the
  actual value paths are checked. Given canonicalConfig called directly,
  then it independently checks the same bound. All three object paths
  accept depth 64 and refuse 65; scene errors name the placement and
  config. Direct canonicalConfig errors are SimulatorError values
  identifying the config depth rule and 64; createScene retains its
  placement error metadata. A depth-2048 config and a cyclic object are
  refused by the bounded traversal, not by a JavaScript RangeError or
  exhausted call stack. Shared acyclic subobjects are not mistaken for
  cycles or accumulated sibling depth. No Node-only dependency enters
  the browser core. Accepted canonical bytes are unchanged.

- AC-4. **Firmware build-time configs have the same bound.** Given a
  conformance or live scene read by gen_tables.py, when tables are made,
  then the generator checks config text depth before Python's parser can
  fail on an overdeep config, and checks directly supplied values in its
  canonical writer too. It accepts all the new depth-boundary accepted
  vectors (which use only its existing expressible numeric subset),
  refuses the depth-rejected vectors, and names scene, placement, config,
  depth and 64 on a scene failure. It refuses depth 2048 and an overdeep
  overwritten member without a Python RecursionError/traceback. Its
  restricted numeric support is neither widened nor used to skip a new
  depth vector. Given the existing live and conformance scenes, then the
  generated config bytes are unchanged.

- AC-5. **Firmware runtime checks before applying a screen.** Given
  config text and its explicit byte length, when the portable depth
  checker reads it, then it counts AC-1's containers outside strings,
  handles escaped quotes/backslashes, reads no byte past that length,
  allocates nothing and does not recurse. It stops on the first container
  past the bound. The shared core checker is used by both the native
  widget-host scene preflight and the decoded-screen preflight.
  - Given an otherwise valid pushed or stored screen with an overdeep
    config, when the screen is considered, then the portable screen
    decision refuses it with reason `config-depth`, before the unchanged
    shortcut, scene destruction/creation, widget calls or store writes.
    A pushed refusal leaves the running widgets and their state alone;
    a boot refusal follows the existing no-valid-stored-screen fallback.
    This is an additional check beyond the CBOR decoder, amending spec
    224 AC-7, not a change to CBOR error classification.
  - Given a scene definition supplied directly to wh_scene_create, then
    an overdeep config refuses the whole scene before module loading or
    pn_init. A public preflight reports the first offending placement
    index; wh_scene_create also checks, so callers cannot bypass it.
    The production runtime preflights before discarding the old scene.
    Runtime and conformance adapters report that index and the config
    depth fault, rather than mislabelling it as an allocation failure.
  - Given either refusal, then diagnostics identify the scene (or screen),
    placement index, config depth and 64 without logging config contents.
    Keep the existing screen refusal line format with the new reason.
    An additional portable formatter emits
    `panelator config scene=<scene> i=<index> error=config-depth max=64`.
    The pushed/stored screen uses scene name `screen`. This additive
    diagnostic does not change existing status or placement line formats.
  Boundary configs still reach config_len/config_read unchanged. This
  check needs no device-side JSON canonicalisation or recursive parser.

- AC-6. **Upstream validation does not promise a host-invalid config.**
  Given a ScreenConfig or a directly supplied object passed to the wire
  crate's canonical_json, when it is validated/canonicalised, then the
  same depth bound is enforced. Given a BoardScreen whose placement's
  config text exceeds the bound, when BoardScreen::validate or the
  backend-message decoder validates it, then it returns a limit problem
  at the offending config's existing JSON Pointer (including the
  `/screen` prefix when decoding a config push). The check of config text
  also sees overwritten member values and ignores punctuation inside
  strings. It is bounded before a recursive parse of refused text, and
  existing independent byte limits and error accumulation still apply.
  BoardScreen::from_screen_config consequently refuses an overdeep
  config instead of producing a push. This amends spec 210 AC-2, AC-6 and
  AC-7, without changing type shapes, schemas or committed wire fixtures.

- AC-7. **One shared boundary corpus and tests at each entry.** Given
  sdk/conformance/config/vectors.json, then its existing `cases` and
  `rejected` format and all existing entries remain, with these additions:
  - accepted and rejected pairs of object-only chains, chains of arrays
    under the config root object, and alternating object/array chains;
    each pair is depth 64 and 65 respectively, named with prefix
    `depth-` and with the shape and depth in the name;
  - accepted depth-64 cases with empty deepest containers, scalar deepest
    values, and strings/names containing brackets, braces, escaped quotes
    and backslashes; and a wide shallow case establishing that siblings
    do not accumulate depth;
  - exact canonical text for each accepted entry, using only small integer
    or nonnumeric leaves, so every canonical writer can express them.
  When Rust host, browser, firmware generator and wire canonicaliser tests
  read this file, then they check accepted bytes and reject the new depth
  failures. Scene tests embed text unparsed so they exercise the actual
  loader, not merely a value parsed outside it. The generator's existing
  host-test `--golden` header output additionally carries the `depth-`
  entries (text and expected acceptance) for portable C tests; its build
  dependency includes vectors.json. C tests exercise the same entries
  through the length-bounded scan, decoded-screen decision and direct
  widget-host preflight/creation.
  Local generated cases additionally cover depth 1, 63, 64, 65 and 2048,
  a failing non-first placement, reset of depth between placements,
  punctuation in strings, and an overdeep duplicate member replaced by a
  shallow last value. The last case is a text-loader test, not a claim
  that a canonicaliser can recover discarded text from an object. Browser
  tests also cover cycles and shared acyclic subobjects. Portable C tests
  include a non-NUL-terminated input and input ending at the buffer's
  boundary, run under the existing sanitizers. Tests prove rejected
  scenes call no widgets and the screen refusal preserves running state.
  A document check in the Rust config tests pins the bound and counting
  examples. Existing golden frames, scenes, fonts and assets are unchanged.

## 4. Interfaces and files

Implementation may change or add the following paths. New helper files
are named here as well as existing files; no scheduler or workflow change
is needed.

- `docs/widget-abi.md`, `sdk/conformance/README.md` (AC-1).
- `sdk/conformance/config/vectors.json` (AC-7).
- `sdk/rust/test-host/src/config.rs`,
  `sdk/rust/test-host/src/scene.rs`,
  `sdk/rust/test-host/tests/config.rs` (AC-2, AC-7). Text preflight helpers,
  if separated, are `sdk/rust/test-host/src/config_depth.rs` and registered
  in `sdk/rust/test-host/src/lib.rs`.
- `web/simulator/src/config.ts`, `web/simulator/src/conformance.ts`,
  `web/simulator/src/config.test.ts` (AC-3, AC-7). If separated, the text
  preflight is `web/simulator/src/config-depth.ts`. Existing createScene
  already calls canonicalConfig and wraps its errors; its tests can use
  the existing sceneOf helper without changing it.
- `firmware/scripts/gen_tables.py`,
  `firmware/scripts/test_gen_tables.py`, and, if separated,
  `firmware/scripts/config_depth.py` (AC-4, AC-7).
- `firmware/components/panelator_core/pc_config_depth.c`,
  `firmware/components/panelator_core/include/pc_config_depth.h`,
  `firmware/components/panelator_core/CMakeLists.txt`,
  `firmware/test/host/CMakeLists.txt` (new shared bounded scanner and
  build wiring, including the vector dependency; AC-5, AC-7).
- `firmware/components/wasm/wh_scene.c`,
  `firmware/components/wasm/include/wh_host.h`,
  `firmware/components/wasm/wh_screen.c`,
  `firmware/components/wasm/include/wh_screen.h`,
  `firmware/components/wasm/wh_conformance.c` (scene and screen preflight,
  scene refusal, reporting first failing index and the new screen refusal
  decision; AC-5). These are sensitive paths.
- `firmware/main/relay.c`, `firmware/main/wasm/pn_screen.c`,
  `firmware/main/wasm/pn_runtime.c` (push, stored-screen and direct scene
  adapters: reject before replacing a scene and report the placement;
  AC-5). These are sensitive paths.
- `firmware/components/panelator_core/pc_screen_lines.c`,
  `firmware/components/panelator_core/include/pc_screen_lines.h`,
  `firmware/test/host/test_screen_store.c` (additive depth diagnostic and
  its formatter/buffer tests; AC-5, AC-7).
- `firmware/test/host/test_widget_host.c`,
  `firmware/test/host/test_screen_scene.c` (shared C vectors, length bounds,
  direct scene refusal before widget calls, screen decision and preserved
  running state; AC-5, AC-7).
- `backend/crates/wire/src/canonical.rs`,
  `backend/crates/wire/src/message.rs`,
  `backend/crates/wire/src/screen.rs`,
  `backend/crates/wire/tests/rules.rs`,
  `backend/crates/wire/tests/messages.rs` (bounded canonicalisation,
  config-text validation, shared vectors and pointer/limit assertions;
  AC-6, AC-7). A separated text scanner may be
  `backend/crates/wire/src/config_depth.rs`, registered in
  `backend/crates/wire/src/lib.rs`.

Test search: spec 116's config assertions are in the Rust and browser
config tests above; spec 128 AC-9's generator assertions are in
firmware/scripts/test_gen_tables.py. Spec 210 AC-2, AC-6 and AC-7 are held
by rules.rs, messages.rs and the inline canonical.rs tests above. Spec 224
AC-7's decision assertions are in test_screen_scene.c; the existing line
formatter tests are in test_screen_store.c. These tests must gain the
boundary and entry-path assertions, not be replaced or weakened. Searches
for the changed filenames and the ABI document also found import-table,
golden, schema-emission, wire round-trip, HIL format and editor
screen-to-scene tests; their existing assertions remain valid and need no
change. No existing test pins a config-depth number: the issue is the
absence of this shared rule.

The spec PR itself adds this spec and ADR 0032, its parent's Children
bullet, and amendment marks on the units named in the status line. It
makes no implementation change.

## 5. Verification

- CI's required test check runs the root test suite and its existing SDK,
  backend and firmware check steps. The new Rust, browser, Python and
  portable C assertions of AC-7 run in those existing paths; they are not
  manual-only tests. The implement stage runs the repository-prescribed
  test command and reports its output.
- The implement stage uses the existing native firmware host checks to
  run the new C cases with ASan/UBSan. The CI firmware check step carries
  the same tests. No serial access, flash, optical check or new HIL suite
  is required to establish a JSON depth rule.
- By reading, review checks the counting definition, both text and
  object entry paths, bounded traversal before any library recursion
  failure, placement diagnostics, the early screen refusal before the
  unchanged shortcut and scene replacement, and all shared-vector
  consumers. A generic parser recursion error is not the named config
  refusal required here.
- By reading the supplied diff and changed-path list, review checks that
  existing canonical vectors and committed scenes, assets, fonts and
  golden frames were not changed and that no schema, wire shape or ABI
  version changed. Required checks retain the existing golden tests; no
  regeneration or blessing is justified.

## 6. UI design

Screens: none

No page, web-console state, viewport or widget frame changes. This work
adds config validation and machine diagnostics at existing library/serial
interfaces, not a new UI, visible control or visual error treatment.
Accepted scenes draw exactly as before. No design artifact is needed.

## 7. Open decisions

None.
