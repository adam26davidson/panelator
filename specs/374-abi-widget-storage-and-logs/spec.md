# 374. Widget ABI 0.3: the per-placement key-value store and the log import

Status: written 2026-12-22 for issue #906 from the v0 build design; specs
derived from it need no maintainer approval (delivery-system design section
11). It amends [347-abi-fonts-and-host-animations](../347-abi-fonts-and-host-animations/spec.md)
AC-1, AC-9, AC-10 and AC-12 and
[216-first-builtin-widget](../216-first-builtin-widget/spec.md) AC-10, which
carry marks. Both are built (issues #905 and #438 closed), so the marks are
plain and this spec's build carries out the amended text. The criteria of
[107-widget-abi-and-rust-sdk](../107-widget-abi-and-rust-sdk/spec.md) that
state the version, the number of imports and the scenes already carry spec
347's marks, and a reader reaches this spec through them.
Class: product. Domain: widget.
Parent: docs/designs/product-v0-build.md
Derives from: [product spec](../../docs/product-spec.md) 3.3 (the key-value
store, the log), 3.4 (versioning), 9.1 (the permission sheet's storage use)
and 10 (the manifest's storage use);
[ADR 0017](../../docs/decisions/0017-widget-abi-v0-shape.md);
[348-backend-widget-reports](../348-backend-widget-reports/spec.md) AC-1 (the
levels and the length the relay carries).

## 1. Goal

A widget can keep a few small values of its own that are still there after
the board restarts, and can write a line to the log that the web app will
show. The ABI document fixes what each call returns in every case, the caps
included, so that the three hosts give a module the same answers; the Rust
SDK offers both; the Rust test host implements them; and scenes with golden
frames in `sdk/conformance/` check a full store, an oversized value and a
log flood. The version becomes 0.3.

Boards and browsers implement an earlier version until their own children
merge. Until then everything on `main` keeps working: the existing widgets
state the version they stated, and neither of the other two hosts is handed
a 0.3 scene (AC-10).

Definitions. *The document* is `docs/widget-abi.md`. *Tick*, *layer*,
*placement* and *trap* are the document's. *The range rule* is the
document's rule under "Imports" for a pointer and a count: a range outside
the module's memory, or a negative count, is a trap, checked before
everything else the import does. *The store* is one placement's key-value
store. *The allowance* is a placement's number of log lines it may still
write (AC-8).

## 2. Out of scope

- **The device**: `firmware-widget-storage-logs-and-overruns` (issue #909).
  It keeps the store in flash inside the promise of AC-6, sends the lines as
  the `widget_logs` of spec 348, drops them when offline, and adds the
  scenes to the board's list.
- **The browser**: `simulator-fonts-animations-storage-and-logs` (issue
  #910). It keeps the store in the browser for the draft and hands the lines
  to the page.
- **Showing the lines**: `web-widget-logs-and-errors`.
- **Use by a built-in widget**: not before both hosts have merged (design
  section 6). The clock and the spike widgets are not changed.
- **The schema of the manifest.** `schemas/product/widget-manifest.schema.json`
  is generated from the wire crate (spec 210) and keeps `storage_bytes` as
  any 32-bit number. The cap is the ABI's and is checked where a module and
  its manifest meet (AC-9); the backend's validation of an uploaded widget
  is milestone 8's.
- **A cap a host enforces from the manifest.** No host reads the manifest
  (the document, "The manifest"), so every placement's store has the ABI's
  caps whatever its widget declared.
- **Listing keys, values shared between placements, and a count of dropped
  lines on the wire** (spec 348 has none). The overrun rule is the firmware
  child's.

## 3. Acceptance criteria

**The document**

- AC-1. **Version 0.3.** Given the document, then it states version 0.3
  (`0x00000003`), says under headings of its own what AC-2 to AC-9 fix, and
  its import table gains four rows whose `Since` is `0.3`:

  | Module | Function | Parameters | Result | Since |
  |---|---|---|---|---|
  | `panelator` | `kv_get` | `key_ptr: i32, key_len: i32, ptr: i32, cap: i32` | `i32` | 0.3 |
  | `panelator` | `kv_set` | `key_ptr: i32, key_len: i32, ptr: i32, len: i32` | `i32` | 0.3 |
  | `panelator` | `kv_delete` | `key_ptr: i32, key_len: i32` | `i32` | 0.3 |
  | `panelator` | `log` | `level: i32, ptr: i32, len: i32` | `i32` | 0.3 |

  The table then has twenty-three functions, and the three-way test of spec
  107 AC-1 (as spec 347 AC-1 left it) covers the twenty-three and their
  `Since`. The union of the imports of the modules the suite's scenes use is
  still the whole list. "Not in 0.2" becomes "Not in 0.3" and no longer
  names the key-value store or logging. The rule "A module is served the
  version it states" is written for any two minors: a host of 0.3 fails the
  load of a module that states 0.1 or 0.2 and imports a function whose
  `Since` is later than the version it states, naming the function and both
  versions, and a module that states 0.3 may use everything.

**The store**

- AC-2. **Keys, values and caps.** A store is a set of entries, each a key
  and a value, with no order. The caps are part of the ABI:

  | Cap | Value |
  |---|---|
  | a key | 1 to 32 bytes, each from `0x21` to `0x7E` (printable ASCII without the space) |
  | a value | 0 to 1024 bytes, any bytes |
  | a store's entries | at most 64 |
  | a store's size | at most 4096 bytes, the sum over its entries of the key's length plus the value's length |

  A key that breaks its rule is *not valid*. *(agent's calls. 4096 bytes for
  each of the 16 placements a board can hold (ADR 0029) is 64 KiB of the
  4 MB the board's file system has, and the wire crate's manifest fixture
  already declares 4096. Keys are held to printable ASCII because loosening
  a rule later is an addition and tightening one is not, and because a host
  can then use a key as a name in whatever it stores with. The count of
  entries is capped because an entry costs a host something beyond its
  bytes, and without the cap a store of empty values could hold thousands.)*
- AC-3. **`kv_get`.** The range rule holds for both ranges, the key's and
  the buffer's (`ptr`, `cap`), the whole buffer and not only the bytes
  copied; a negative `cap` is a trap, unlike `config_read`'s. Then: given a
  key that is not valid, it returns -2. Given a key with no entry, it
  returns -1. Otherwise it copies the value's first `min(cap, length)` bytes
  to `ptr` and returns the value's whole length, so a module learns a length
  with `cap` 0 and sees that a buffer was too small. Given a value
  `panelator` and `cap` 4, then it returns 9 and the buffer holds `pane`.
- AC-4. **`kv_set`.** The range rule holds for both ranges. Then, in this
  order: given a key that is not valid, it returns -2; given `len` over
  1024, -3; given a set after which the store would have more than 64
  entries or more than 4096 bytes, counted with the key's earlier entry
  taken out, -4. Otherwise the entry of that key has the value, and it
  returns 0. A set that does not return 0 changes nothing: an earlier value
  of the key stays. Given a store of exactly 4096 bytes, then a set that
  replaces a value with one of the same length returns 0, and one a byte
  longer returns -4. A value of 0 bytes is a value: its entry exists.
- AC-5. **`kv_delete`.** The range rule holds. Given a key that is not
  valid, it returns -2; given a key with no entry, -1; otherwise the entry
  is removed, its bytes and its place in the count are free at once, and it
  returns 0.
- AC-6. **Whose store it is and how long it lasts.** The document says:
  - A store belongs to one placement and its widget. No call reaches
    another placement's store: given two placements of one module, when the
    first sets a key, then the second's `kv_get` of it returns -1.
  - A set or delete that returned 0 holds for every later call of the
    placement at once. No store call waits for a device's flash: a call's
    cost is bounded by the bytes of one key and one value.
  - The store survives a restart. A host keeps every set and delete that
    returned 0 across a restart it carries out itself (an update, a reset
    it was asked for), and across a loss of power or a crash that comes 60
    seconds or more after the call. After an earlier loss the store is the
    store as it was after one of the placement's calls, none older than the
    last one made 60 seconds or more before the loss: whole values only,
    never part of one, and never a value the widget did not set. A host may
    keep values sooner. *(agent's call: a host that wrote flash in the call
    would spend the 5500 µs budget of `sdk/widget-budget.md` on it, and one
    that wrote after every call would let a widget that sets at 60 Hz wear
    the flash. A minute bounds both; the firmware child may do better and
    must not do worse.)*
  - The store is removed with the placement: when the placement is removed,
    or is given another widget, the host removes its store, and a placement
    made later under the same name starts empty. A change of the
    placement's config, size or position keeps it. What names a placement
    is the host's: on a device, the screen and the placement's `id` of the
    screen config (spec 210).
  - A placement whose store is empty, and a module that never calls the
    three functions, cost a host nothing it must keep.

**The log**

- AC-7. **`log`: one line with a level.** `level` is 0 `debug`, 1 `info`,
  2 `warn` or 3 `error`, the levels of spec 348 AC-1. The text is at most
  256 bytes of well-formed UTF-8 (as the document defines well-formed under
  "Fonts and text"), the length spec 348 carries. The range rule holds for
  the text. Then, in this order: given another level, it returns -2; given
  `len` over 256, or text that is not well-formed, -3; given an allowance of
  0 (AC-8), -1. Otherwise the host takes the line and returns 0. In the line
  the host takes, each byte from `0x00` to `0x1F` and each `0x7F` is a space
  (`0x20`), so a line is one line; nothing else is changed, and an empty
  text is a line. A host cuts nothing: a text over 256 bytes is refused, and
  the SDK does the cutting (AC-11). *(agent's call: three hosts then need no
  shared rule for where a cut falls inside a UTF-8 sequence.)* A return of 0
  says the host took the line, not that anyone will read it: what a host
  does with a line it took (a board sends it when it is online and may drop
  it when it is not) is the host's.
- AC-8. **The rate.** Each placement has an allowance of its own, 16 at
  first, the number of lines of one `widget_logs` message. A line that
  returns 0 takes 1 from it; a call that returns -1, -2 or -3 takes nothing.
  At every tick `t > 0` that is a multiple of 60, before the tick's updates,
  an allowance below 16 gains 1. So a placement can write 16 lines at once
  and one line a second for as long as it likes, and what it writes takes
  nothing from another placement. Given a module at 60 Hz that calls `log`
  four times in every update and never in `pn_init`, then the lines taken
  and the calls that returned -1, counted after the update of the tick, are:

  | Tick | 0 | 3 | 4 | 59 | 60 | 61 | 600 |
  |---|---|---|---|---|---|---|---|
  | taken | 4 | 16 | 16 | 16 | 17 | 17 | 26 |
  | returned -1 | 0 | 0 | 4 | 224 | 227 | 231 | 2378 |

**The manifest**

- AC-9. **`storage_bytes` against the cap.** The manifest's `storage_bytes`
  (product spec 10's storage use) is the most the widget says its store will
  hold, counted as AC-2 counts, and it is what the permission sheet of
  product spec 9.1 shows. The document says so, and that it is 0 exactly
  when the module imports none of `kv_get`, `kv_set` and `kv_delete`, and
  never over 4096. `panelator-test-host manifest <manifest.json>
  <module.wasm>` checks this beside the three fields it checks today: given
  a manifest with `storage_bytes` 4097, then it fails naming the field, the
  value and the cap 4096; given `storage_bytes` 0 and a module that imports
  `kv_set`, or `storage_bytes` 64 and a module that imports none of the
  three, then it fails naming the field and the imports found. The clock's
  manifest (0, and no such import) passes unchanged. The document's sentence
  that the command checks three things "and nothing else" names the fourth.

**Versions and the other hosts**

- AC-10. Amended by [378-simulator-fonts-animations-storage-and-logs](../378-simulator-fonts-animations-storage-and-logs/spec.md) AC-1: the browser engine implements 0.3, its two lists name fourteen and ten scenes (AC-13, AC-14), and its import test requires twenty-three. **The other two hosts are left alone.** A scene's `abi` is `"0.1"`,
  `"0.2"` or `"0.3"`, and in the suite it equals the highest version its
  modules state, as spec 347 AC-10 has it. The four fixed lists that
  criterion names are not changed, so neither the board nor the browser
  engine runs a 0.3 scene. The two tests that compare a host's imports with
  the document's table take the rows whose `Since` is at most that host's
  version, 0.1 today, still find sixteen, and are not changed.
- AC-11. **The SDK.** `Abi::V0_3` is a third value of `Abi`, and
  `pn_abi_version` returns 3 for it; the default stays `Abi::V0_1`. The
  crate offers, each documented as needing `Abi::V0_3`:
  - `store::get(key: &str, buf: &mut [u8]) -> Result<usize, StoreError>`
    (the value's whole length), `store::set(key: &str, value: &[u8]) ->
    Result<(), StoreError>` and `store::delete(key: &str) -> Result<(),
    StoreError>`, with `StoreError::{Missing, Key, TooLong, Full}` for -1,
    -2, -3 and -4, and the constants `store::MAX_KEY_BYTES` (32),
    `store::MAX_VALUE_BYTES` (1024), `store::MAX_ENTRIES` (64) and
    `store::MAX_BYTES` (4096). The functions pass the key and the value to
    the host as they are and report the host's answer.
  - `log::write(level: log::Level, text: &str) -> Result<(), LogError>`
    with `Level::{Debug, Info, Warn, Error}` and `LogError::{Dropped,
    Refused}` (-1; -2 or -3), the four functions `log::debug`, `log::info`,
    `log::warn` and `log::error` that call it, and `log::MAX_LINE_BYTES`
    (256). `write` cuts a text over 256 bytes to its longest prefix of at
    most 256 bytes that ends between two characters, and says so in its
    documentation: given 255 ASCII bytes followed by `é`, then the host is
    given 255 bytes.
  The README shows a counter kept across restarts and a logged line. A
  module built for the host target (the crate's `sys_host`) gets a store
  and a log that follow AC-3 to AC-5 and AC-7 without a rate.

**The suite**

- AC-12. **A scene's `store` and a scene's log.** In a scene whose `abi` is
  `"0.3"` every placement has the field `store`, a JSON object: each
  member's name is a key and its value a string whose UTF-8 bytes are the
  value. It is what the placement's store holds when `pn_init` is called,
  as an earlier run left it; `{}` is an empty store. In a scene of an
  earlier `abi` the field is unknown and the scene is rejected, as for any
  unknown field. A host refuses a scene whose `store` breaks a cap of AC-2,
  or has a member that is not a string, naming the placement. Running a
  scene also gives its log: the lines the host took, in the order it took
  them, each with the tick (0 for `pn_init`), the placement's index in the
  scene, the level's name and the text. For a scene whose `abi` is `"0.3"`
  the golden directory holds it beside the frames, as
  `golden/<scene>/log.json`: `{ "scene": "<name>", "lines": [{ "tick": 0,
  "placement": 0, "level": "info", "text": "..." }] }`. `panelator-test-host
  run` writes it and `check` compares it, for such scenes only; the
  directories of the eleven earlier scenes gain no file. The document
  describes both under "The conformance profile", and that a host that
  cannot show its lines to a test compares the frames alone.
- AC-13. **Two test modules.** `widgets/conf-store` and `widgets/conf-log`
  are crates on the SDK that state 0.3, are built by
  `sdk/rust/build-widgets.sh` and are no product widgets (no manifest).
  `conf-store` has rate 0. In `pn_init` it carries out the config's `ops` in
  order and draws each result, the `i32` the import returned, as a decimal
  number in font 1 in the next cell of a grid, and after the result of a
  `get` that copied bytes, those bytes as text. An op is `{"op":"set"}`
  with `key` and either `text` or `len` and `byte` (a value of `len` bytes
  of `byte`); `{"op":"get"}` with `key` and `cap`; `{"op":"delete"}` with
  `key`; or `{"op":"fill"}` with `count`, which sets the keys `k00`, `k01`
  and so on, `count` of them, each to an empty value, and draws how many
  returned 0. `conf-log` has rate 60. With the config's `burst` it calls
  `log::info` that many times in every update, with the text `<tick>.<i>`,
  and draws the number of lines taken and the number dropped. With the
  config's `probe` it instead writes in `pn_init`, in this order: an empty
  line; a line holding a tab and a line feed; the 257-byte text of AC-11;
  and one line at each of the four levels; and it draws the number taken.
- AC-14. Amended by [384-builtin-image-widget](../384-builtin-image-widget/spec.md) AC-10: the test host's golden list and the conformance profile's list gain the image widget's two scenes, sixteen in all. **Three scenes**, `abi` `"0.3"`, on a 128 by 64 panel, each with
  golden frames in both forms of spec 107 AC-12 and a `log.json`:

  | Scene | Placements | Captured ticks |
  |---|---|---|
  | `conf-store-full` | two of `conf-store`: the first with `store` `{"kept":"from the prior run"}`, the second with `{}` | 0 |
  | `conf-store-oversize` | one of `conf-store`, `store` `{}` | 0 |
  | `conf-log-flood` | `conf-log` with `burst` 4; `conf-log` with `probe` | 0, 3, 4, 59, 60, 61, 600 |

  *`conf-store-full`, first placement.* The ops and the results the frame
  shows (values of `len` bytes; the store's size after the op in brackets):
  `get kept` with `cap` 32: 18 and the text; `set a` 1024: 0 (1047); `set b`
  1024: 0 (2072); `set c` 1024: 0 (3097); `set d` 998: 0 (4096, full);
  `set e` 0: -4; `set d` 999: -4; `get d` with `cap` 0: 998, the earlier
  value; `set d` 998 of another byte: 0; `delete a`: 0 (3071); `delete a`:
  -1; `get a`: -1; `set e` 1024: 0 (4096). *Second placement.* `get kept`:
  -1; `fill` 64: 64; `set k64` 0: -4, the sixty-fifth entry; `set k00` 8: 0;
  `delete k00`: 0; `set k64` 0: 0.

  *`conf-store-oversize`.* `set v` 1024: 0; `set v` 1025: -3; `get v` with
  `cap` 0: 1024; `set w` 1025: -3; `get w`: -1; a set with a key of 32
  bytes: 0; with a key of 33: -2; with the key `a b`: -2; with the key `é`:
  -2; with the key `a b` and 1025 bytes: -2 (the key is judged first); a get
  with the key of 33 bytes: -2; `set t` with the text `panelator`: 0;
  `get t` with `cap` 4: 9 and `pane`; `get t` with `cap` 32: 9 and
  `panelator`. An empty key, which JSON's `""` gives, in a set: -2.

  *`conf-log-flood`.* The first placement's two numbers at each captured
  tick are AC-8's table. The second's number is 7 at every tick. The
  scene's `log.json` has 33 lines: the second placement's 7 at tick 0, in
  AC-13's order, the second with its tab and its line feed as spaces and
  the third 255 bytes long; and the first placement's
  26, at ticks 0 to 3 four each and at ticks 60, 120 and so on to 600 one
  each. The `log.json` of the two store scenes has no line.

  The fourteen scenes are in the golden test's list. The frames of the
  eleven existing scenes do not change. The document's list under "The
  conformance profile" names the three new scenes and the two modules,
  fourteen scenes in all.
- AC-15. **The test host.** The library takes each placement's store to
  start a run from (a scene's `store`, or stores a caller hands it) and
  hands back each placement's store and the log when the run ends; it writes
  no store to disk. Given a run whose module sets a key, when a second run
  of the same scene starts from the stores the first handed back, then
  `kv_get` returns the value: this is the suite's restart. A fresh run from
  the scene starts from the scene's `store` again. The store calls and `log`
  use fuel as the other imports do, and `cost` is not changed.

## 4. Interfaces and files

- `docs/widget-abi.md`: AC-1 to AC-10, AC-12 and AC-14 (the suite's scenes
  and modules).
- `sdk/conformance/scenes/` and `sdk/conformance/golden/`: the three scenes
  of AC-14 with their frames and their log files. `sdk/conformance/README.md`:
  the version, the scenes and modules, a scene's store and log, what the manifest
  command checks and the number of scenes the regeneration command writes.
- `sdk/rust/test-host/`: the version, the four rows of the import table, the
  store, the log and its allowance, the scene's store, the log file in the run
  and check commands, the manifest check, and the tests. Existing assertions that
  change: `sdk/rust/test-host/tests/golden.rs` (nineteen imports, the scene
  and module lists and each module's minor),
  `sdk/rust/test-host/tests/load.rs` (the host's version in the refused
  minor's error), `sdk/rust/test-host/tests/scene.rs` (the `abi` a scene may
  have) and `sdk/rust/test-host/tests/manifest.rs` (gains AC-9).
- `sdk/rust/panelator-widget/`: AC-11, the tests in
  `sdk/rust/panelator-widget/src/lib.rs` of `Abi` included.
  `sdk/rust/README.md`, `sdk/rust/build-widgets.sh` and `sdk/rust/check.sh`:
  the version and the two modules.
- `widgets/conf-store/` and `widgets/conf-log/` (new), with `Cargo.toml` and
  `Cargo.lock` at the repository root.
- `backend/crates/wire/src/canonical.rs`: its test
  `conformance_scene_configs` reads every scene and gains the new
  placements' expected text (AC-14).
- `specs/374-abi-widget-storage-and-logs/design/`: the design stage's
  artifacts (section 6).

No sensitive path changes. tools/hil/test/firmware-wasm.test.ts (a sensitive
path) and web/simulator/src/abi.test.ts stay as they are (AC-10), as do
firmware/, web/, tools/, schemas/, the wire crate's manifest type and the
existing crates of widgets/. Another reader of sdk/conformance/scenes/ that
turns out to list the directory instead of naming its scenes
(tools/schema-types/test/builtin-manifests.test.ts and
firmware/main/CMakeLists.txt read it) is changed only so far as to pass over
a scene of a module it does not know; neither is a sensitive path. The
searches for tests that name spec 347 or spec 216 with a criterion this
spec amends find the four test files listed above and
widgets/clock/tests/manifest.rs, which holds for the clock's manifest and
needs no change.

## 5. Verification

- Three commands run the tests named here, each behind CI's required `test`
  check: `sdk/rust/check.sh` the test host's, the SDK's and the two
  modules'; `backend/check.sh` the test `conformance_scene_configs`; and
  `pnpm test` the two table tests of AC-10, unchanged. `pnpm test` runs no
  Rust test.
- Golden tests: the three new scenes, frames and `log.json` (AC-14), and
  the eleven existing ones with unchanged files.
- Unit tests of the test host, with small WAT modules, since the SDK cannot
  make these calls: the traps of the range rule for each of the four
  functions, a negative `cap` of `kv_get` among them; the order of the
  checks in AC-4 (a key that is not valid with an oversized value, an
  oversized value into a full store) and AC-7 (an unknown level with a text
  that is not well-formed, a refused text with an allowance of 0, neither
  taking from the allowance); levels -1 and 4; a text of 256 and of 257
  bytes; a text that is not well-formed; the control bytes as spaces; an
  allowance that stops at 16 after 2000 quiet ticks; AC-6's two placements;
  AC-15's two runs; both load refusals of AC-1 (a module stating 0.2 that
  imports `kv_get`, one stating 0.1 that imports `log`); a scene of `abi`
  `"0.2"` with `store` and one of `"0.3"` without, both rejected, and a
  `store` over each cap.
- Tests of the tool: the three failures of AC-9 and the clock passing.
- Tests of the SDK: `Abi::V0_3`, the error mapping and the cut of AC-11.
- The document test of spec 107 AC-1 finds twenty-three rows in the import
  table of the document and in the host's table, with equal `Since`.
- The review reads the list of changed files and finds in it no golden file
  of an existing scene, none of the four lists spec 347 AC-10 names, and no
  file under schemas/; it reads the document and finds AC-6's five
  statements and the tables of AC-2 and AC-8 with these numbers.
- The implement stage opens the new PNGs and each `log.json` and describes
  in the pull request what each shows. The numbers they must show are the
  criteria's, which the golden tests and the unit tests hold.

## 6. UI design

Screens: conf-store-full, conf-store-oversize, conf-log-flood

Three test scenes as raw pixels, one square per LED, enlarged, on black.
They are read by whoever debugs a host, so each result must be legible as a
number and tell apart at a glance a result of 0 or more from a negative
one. The design stage fixes the grid's cells, the positions, the colours
and the bytes of the values in `design/flow.md` in the form of spec 347's,
and the implementation takes them from there. Artifacts are stories in
`design/`, one for each state.

- `conf-store-full`, state `results`: the two placements side by side with
  the results of AC-14.
- `conf-store-oversize`, state `results`.
- `conf-log-flood`, states `burst` (tick 3: 16 taken, 0 dropped), `dropping`
  (tick 59: 16 and 224) and `later` (tick 600: 26 and 2378), each with the
  second placement's 7.

Components: none of the web app's. Interaction: none, and no flow between
the screens. Glyph shapes in the stories may be approximate; cells,
positions and colours are binding.

## 7. Open decisions

None.
