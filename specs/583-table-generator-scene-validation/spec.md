# 583. The firmware's table generator validates the scene it compiles

Status: written 2026-12-28 for issue #1835. This spec's implementation
amends built [spec 128](../128-firmware-wasm-runtime/spec.md) AC-9 and built
[spec 452](../452-table-generator-scene-size-bounds/spec.md) AC-3; their
building issues #431 and #1254 are closed. No maintainer decision changes.
Class: bug. Domain: firmware. No sensitive implementation path.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 (one ABI, three hosts; checks arrive with the layer);
[design-tree](../../docs/design-tree.md) R5.Q6 (ABI conformance);
[spec 128](../128-firmware-wasm-runtime/spec.md) AC-9 (compiled-in scenes);
[spec 191](../191-runtime-spike-measurement/spec.md) AC-2 (firmware-only live
scenes); [spec 452](../452-table-generator-scene-size-bounds/spec.md) AC-1
to AC-4 (existing size refusals); and [Widget ABI](../../docs/widget-abi.md),
“The conformance profile” (scene fields, versions and values).

## 1. Goal

Make the generator the firmware's scene reader, not merely a serializer of
unchecked fields into C. A scene under firmware/scenes/ has no other host
reader. Refuse an invalid scene at build time with its name and the field
at fault, before reading its assets or emitting its tables.

The firmware currently implements ABI 0.1: firmware/README.md says so and
firmware/components/wasm/wh_scene.c refuses a module declaring a minor over
1. The shared document describes 0.1, 0.2 and 0.3; its latest version is not
the firmware's supported version. This spec validates scenes for the
existing firmware rather than upgrading that firmware.

This is new validation, not the correction track: spec 452 explicitly left
non-size rules out, and spec 128 AC-9 does not require these refusals.

## 2. Out of scope

- Implementing ABI 0.2/0.3, their imports or initial stores; accepting their
  scenes; changing the firmware's advertised version or conformance list.
- Runtime checks, pushed/stored screen configurations, placement-count or
  device-memory limits, and physical or optical tests.
- Changing the ABI document, other hosts, scene/asset/golden files,
  manifests, CLI options, CMake files or CI workflows.
- New rules for duplicate JSON keys, malformed JSON syntax, filesystem
  paths, unique asset names, module declarations or widget config schemas.
  Existing file-I/O and syntax-error handling need not be redesigned here.
- New checks of arithmetic derived at runtime from otherwise representable
  scalar values (for example elapsed time added to the start time).

## 3. Acceptance criteria

Definitions: *the generator* is firmware/scripts/gen_tables.py. *Every
scene* means each scene its SCENES list writes and the live scene, whether
resolved from firmware/scenes/ or sdk/conformance/scenes/. Paths in errors
are scene-relative: panel.width, assets[0].file, placements[1].seed,
ticks[2]; the root itself is called scene. Indices start at 0.

- AC-1. **Closed field sets and container types.** Given any scene decoded
  from valid JSON, when the generator reads it, then it requires the
  following objects with exactly these required keys, rejecting an unknown
  or missing key by its full path:

  | Object | Required keys (all of them) |
  |---|---|
  | scene | abi, panel, start_unix_ms, utc_offset_s, ticks, assets, placements |
  | panel | width, height |
  | each assets[i] | name, file, width, height, frames |
  | each placements[i], for ABI 0.1 | module, x, y, width, height, z, opacity, config, seed |

  The root and panel are objects; assets and placements are arrays of
  objects; ticks is an array. A placement's config is an object, whose
  member names are **not** checked against the placement's field set:
  arbitrary config keys and the existing nested config values remain
  allowed. Asset name and file and placement module are strings. Empty
  assets and placements arrays remain allowed, as in the existing size
  tests. These checks occur before indexing a required key or using a
  value as its required container/string type, so these faults produce a
  refusal rather than KeyError, TypeError or AttributeError tracebacks.

- AC-2. **The scene's version and store are not ignored.** Given a scene
  with the required top-level keys, when it is validated, then abi must be
  a string exactly equal to "0.1". Any other string (including "0.2",
  "0.3", "0.10", "1.0", "0.0" and malformed version text) is refused at
  abi, with a message naming the value and firmware ABI 0.1; a non-string
  is refused as a type fault. A scene of a later ABI is refused before its
  placements' keys are checked. Given abi "0.1", when any placement has
  store, then that field is unknown regardless of its value, including
  {} and null. There is no accepted ABI for which this implementation
  silently discards store. No parsing or serialization of initial stores
  is added. *(agent's call: only 0.1 is a documented scene version supported
  by today's firmware; a future firmware ABI upgrade must update this
  validation together with its own scene support.)*

- AC-3. **Integers have the types and ranges the C tables can hold.** Given
  a structurally valid ABI 0.1 scene, when these fields are validated, then
  each must be a JSON integer in the inclusive range shown:

  | Field | Low | High |
  |---|---:|---:|
  | placements[i].x, placements[i].y, placements[i].z | -2147483648 | 2147483647 |
  | placements[i].opacity | 0 | 255 |
  | placements[i].seed | 1 | 4294967295 |
  | start_unix_ms | -9223372036854775808 | 9223372036854775807 |
  | utc_offset_s | -2147483648 | 2147483647 |
  | each ticks[i] | 0 | 18446744073709551615 |

  Integer has spec 452 AC-2's meaning: Python type int, not bool; fractions,
  exponent-form JSON numbers, strings and null are refused, not coerced.
  These are representability bounds, not a geographical offset limit or a
  requirement that coordinates be on-panel. Negative/off-panel coordinates
  and negative z remain valid and are not clamped. The types match
  wh_placement_def_t and wh_scene_table_t and the reference host's fields.

  Given representable tick elements, when ticks is empty, contains a
  duplicate, or decreases, then the scene is refused at ticks. Otherwise
  ticks is accepted in the order written, including a list not starting at
  0. The generator does not sort or deduplicate it.

- AC-4. **Validation order, diagnostics and no output on refusal.** Given
  any scene with a fault above, when the generator runs, then it exits
  nonzero and emits one diagnostic line to standard error naming the scene
  and the full offending field path, without a Python traceback. For the
  new checks the stripped line is:

  | Fault | Line after `scene <name>: ` |
  |---|---|
  | missing key | `<path>: missing field` |
  | unknown key | `<path>: unknown field` |
  | wrong container/string type | `<path>: expected object`, `<path>: expected array`, or `<path>: expected string` |
  | unsupported ABI string | `abi: unsupported ABI <value>; firmware supports 0.1` |
  | integer outside the type/range | `<path>: <value> is not an integer from <low> to <high>` |
  | empty or non-increasing ticks | `ticks: expected a non-empty strictly increasing list` |

  Value is json.dumps(value), as in spec 452. Field names containing line
  breaks or control characters are escaped so the diagnostic stays one
  line. With multiple faults a deterministic one is reported; there is no
  requirement to accumulate errors.

  The existing text-based config-depth check stays first, before JSON
  decoding, with its exact message (spec 316 AC-4). Next check root shape,
  top-level keys and ABI; then the remaining field sets and required
  container/string types; then the existing size check; then the remaining
  scalar/tick checks. All these checks complete for the whole scene before
  any of its asset files are opened, configs are canonicalized or modules
  are looked up. Config canonicalization and module lookup retain their
  existing checks and diagnostics after validation. The size check keeps
  spec 452's exact ranges, messages and order among sized fields.

  This amends spec 452 AC-3: schema/version checks may now precede its size
  check, and scenes inside its size bounds may now be refused by AC-1 to
  AC-3. Its asset-length refusal stays unchanged when validation succeeds.
  This also amends spec 128 AC-9 to require AC-1 to AC-4 on every scene.

  On refusal neither --out nor --golden is created or overwritten, even
  when earlier scenes were valid. Existing files at those paths remain
  byte-for-byte unchanged. No promise of filesystem transactionality for
  unrelated I/O errors is added. *(agent's call: main already gathers all
  scene tables before opening either output; keep that property.)*

- AC-5. **Valid scenes retain their meaning and generated representation.**
  Given a scene accepted by AC-1 to AC-4, when its C tables are generated,
  then no value is defaulted, clamped or otherwise normalized, and configs
  still use the existing canonical writer and its existing depth/numeric
  restrictions. The accepted integer endpoints are emitted as valid C
  integer expressions with their exact values; in particular emit
  start_unix_ms at its lower bound as INT64_MIN, not an out-of-range
  positive decimal literal with a unary minus inside INT64_C.

  For the ten scenes currently in SCENES and the live spike and spike-plus5
  scenes on main, generated tables are byte-for-byte unchanged. No
  committed scene or golden frame changes. The existing generator tests
  and firmware host golden-frame tests stay and pass unchanged.

- AC-6. **Regression tests cover the reader, not just a helper.** Given
  firmware/scripts/test_gen_tables.py, when extended for this spec, then
  its new tests exercise the following cases through scene_tables or the
  CLI, using otherwise valid ABI 0.1 scenes, suite asset bytes and one-byte
  module stubs as the existing tests do:

  1. Remove each required key in AC-1 in turn; add an unknown key at each
     closed object level. Assert the exact diagnostic with its full path.
     Cover a second asset and second placement to pin indices. Config keys
     named store and unexpected are accepted inside a config object.
  2. Replace root, panel, an asset and a placement with non-objects; replace
     each array field with a non-array; replace each string field with a
     non-string; replace a config with [], null and a scalar. Assert the
     diagnostic rather than a traceback. Use null, a scalar and the wrong
     container kind among these cases.
  3. Accept "0.1"; refuse every ABI string listed in AC-2 and a non-string
     abi. A 0.3 scene with store is refused at abi. For 0.1, refuse store
     values {}, null and a nonempty object at placements[1].store.
  4. For every scalar field in AC-3, accept both endpoints and refuse one
     below and one above; use singleton tick lists for tick endpoints so
     the lower endpoint 0 is not a duplicate. Include a type fault at
     ticks[1] after a valid tick 0 to pin the index. Refuse true,
     false, 1.0, an exponent-form number written as raw JSON, a numeric
     string and null for each field. Refuse [], [0, 0] and [1, 0] as tick
     lists; accept [0], [1] and [0, 2]. For accepted endpoints assert the
     emitted value in the correct table member, including INT64_MIN.
     These tests generate tables only: they do not execute huge ticks.
  5. Use valid-size assets whose files do not exist to prove that a later
     placement's missing field, unknown field, bad opacity and zero seed,
     and a bad tick are refused before asset I/O. Prove a later ABI is
     refused before placement-key checks. Keep spec 452's tests unchanged
     to pin its size precedence and messages; keep the existing too-deep
     text tests unchanged to pin depth precedence.
  6. Run CLI cases from a temporary --scenes directory with --live naming
     that scene: at least a missing field, a later ABI, an unknown store,
     bad opacity, zero seed and a bad tick. Assert the whole stripped
     stderr line, nonzero exit, and absence of both requested --out and
     --golden files. Repeat one such refusal with sentinel files already
     at both output paths and assert their bytes are unchanged. Exercise
     the same validation through scene_tables with only a temporary suite
     scenes directory and no firmware scene directory (a non-live scene).
  7. Assert the complete scene/placement/tick table text for a small valid
     scene with no assets, negative coordinates/z, opacity 0, seed
     4294967295, a negative start and offset, and an arbitrary-key config
     requiring canonical sorting. Assert the existing table format,
     not merely success, to guard valid output compatibility.

  Test fixtures/helpers stay in this Python test file and its temporary
  directories; no scene or golden fixtures are committed. The file loads
  without importing new generator names at module scope, so a baseline
  comparison with the old generator is possible.

- AC-7. **Documentation and bounded implementation.** Given the
  implementation, when its diff is read, then it changes only the three
  files in section 4. The live-scene paragraph of firmware/README.md keeps
  its size-refusal statement and adds that the generator validates scene
  fields/types, supports scene ABI 0.1 only, rejects store in such scenes,
  checks the integer ranges including opacity and a nonzero seed, and
  requires nonempty increasing capture ticks, naming the scene and field
  on refusal. No board-runtime, shared-document or product promise changes.

## 4. Interfaces and files

Changed by the implementation:

- `firmware/scripts/gen_tables.py`: scene validation shared by suite and
  live scenes, AC-1 to AC-5; safe emission of the signed-64 minimum.
- `firmware/scripts/test_gen_tables.py`: AC-6's fixtures, helpers and tests.
- `firmware/README.md`: AC-7's live-scene documentation.

No CLI option or C struct changes. No sensitive implementation path is
changed or added. In particular firmware/components/wasm/, the CI workflows
and tools/hil/ stay unchanged.

Searches across repository tests for gen_tables.py, check_sizes,
scene_tables, spec 128/AC-9, spec 452/AC-3 and the README's live-scene/size
wording found the Python generator test above as the only behaviour test
that needs additions; none of its existing assertions becomes false.
The bytecode-ignore test in tools/test-affected asserts an ignore rule,
not scene behaviour. Adjacent generator-target and fixture-table tests
exercise other scripts. Existing C and HIL runtime/workflow tests assert no
new scene-refusal message and need no change.

This spec PR, not the implementation, marks spec 128 AC-9 and spec 452
AC-3 and lists this spec under its parent's Children. Spec 452's historical
out-of-scope list still describes its own build, not a prohibition on this
follow-on work. Spec 191's resolution rule does not change and needs no mark.

## 5. Verification

- **CI:** the existing firmware-host job runs
  firmware/scripts/check-host.sh; its ctest gen_tables test runs
  firmware/scripts/test_gen_tables.py. That job also builds the generated
  C and runs the existing host golden-frame tests. The required test check
  waits on firmware-host for non-documentation pull requests. These tests
  hold AC-1 to AC-6 without a physical rig or new workflow.
- **Implement stage:** runs `python3 -B firmware/scripts/test_gen_tables.py`
  during development and reports its output in the implementation PR.
  With the implementation complete it runs `pnpm test:affected` (a
  firmware diff selects the whole suite) under the repository's run-limit
  rules and reports its output. CI remains the independent check; reports
  in the description are claims, not evidence by themselves.
- **Review, by reading:** checks the exact field sets against the document,
  the 0.1 limit against the current firmware version check, numeric bounds
  against the C members, whole-scene validation before asset reads and
  output opens, retained depth/size diagnostics, every test case in AC-6,
  safe signed-64-minimum emission, README text, unchanged scene/golden
  files, and the handed list of changed files against AC-7. No review
  command or optical check is required.

## 6. Open decisions

None.
