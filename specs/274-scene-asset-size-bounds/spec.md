# 274. Widget ABI 0.1 gives an asset's width, height and frame count their bounds, and both scene-reading hosts refuse an asset outside them

Status: written 2026-12-15 for issue #543; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [spec 107](../107-widget-abi-and-rust-sdk/spec.md) AC-8 and AC-11 and
[spec 115](../115-simulator-engine/spec.md) AC-7 and AC-13 (amended; both
specs are built, issues #430 and #435 closed).
Class: bug. Domain: backend *(agent's call, as in
[spec 116](../116-widget-abi-host-rules/spec.md) and
[spec 256](../256-widget-abi-externref-only-at-the-boundary/spec.md): the
work lies in `docs/`, `sdk/rust/test-host/` and `web/simulator/`, and the
plan stage picks the implementation profile by where it lies; this line says
`backend` because the spec changes no pixel of any frame and no page, so it
has no screen to name)*. No sensitive path.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("One ABI, three hosts": a change to the ABI is a change to the
ABI child's files, in the same PR as the hosts that need it);
[product spec](../../docs/product-spec.md) sections 3.3 (host API), 5.3
(an asset is raw RGB frames at the placement's size; the board only blits)
and 13 (the same module produces identical frames on the board, in the Rust
test host and in the browser); [design-tree](../../docs/design-tree.md)
R5.Q6 (ABI conformance and golden pixel tests);
[ADR 0017](../../docs/decisions/0017-widget-abi-v0-shape.md) decision 5
(everything a frame depends on is an integer rule or committed bytes);
[spec 107](../107-widget-abi-and-rust-sdk/spec.md) (the document, the
reference host, the conformance directory);
[spec 115](../115-simulator-engine/spec.md) (the browser engine);
[spec 116](../116-widget-abi-host-rules/spec.md) (the bounds of a panel and
a placement, whose form this spec follows, and whose section 2 left an
asset's bounds out).

## 1. Goal

A scene's assets each carry `width`, `height` and `frames`.
`docs/widget-abi.md` says that where it and a host differ the document is
right, but it gives these three fields no bounds, and the two hosts that
read scenes differ:

- The reference host (`sdk/rust/test-host/src/scene.rs`) holds them as
  `usize` with no range check and compares the asset file's length with
  `width * height * frames * 3`, multiplied unchecked. An asset of width 0
  with an empty file is accepted. Large values overflow the product: a
  panic in a debug build, and in a release build a wrapped product (1 by 1
  with 6148914691236517206 frames wraps to 2 on a 64-bit machine, the
  length of a 2-byte file).
- The browser engine's `readScene` (`web/simulator/src/conformance.ts`)
  refuses a value below 1 and has no upper bound. Its `createScene`
  (`web/simulator/src/scene.ts`) checks only the length, so it too accepts
  an asset of width 0 with no bytes.

After this spec the document gives the bounds, both hosts refuse an asset
outside them before any product is taken, and tests in each host pin the
bounds on one shared table of values. No golden frame changes.

## 2. Out of scope

- **Any change to a frame.** No golden PNG or `frames.json` changes, no
  scene or asset file is added or changed, and `PANELATOR_BLESS` is not
  used.
- **The version.** The document stays 0.1 and `pn_abi_version` is unchanged
  (AC-2).
- **The firmware.** The board reads no scene file: its asset tables are
  written at build time by its table generator from the scenes and asset
  files of the repository, whose bytes are in the image, and the generator
  computes in Python's unbounded integers. Nothing under firmware/ changes.
  Assets that reach a board over the relay are the milestone 4 children
  `backend-assets` and `firmware-assets`, written from the document as this
  spec leaves it.
- **The product's caps on an asset** (3 MB per asset and the per-board
  budget, product spec 5.3). They are the asset children's to enforce and
  are far below the ABI's bound; this spec changes neither (section 4).
- **`draw_image`.** Its rules, results and pixels are unchanged; with AC-1 a
  host's `frame * width * height * 3` for a frame that exists is below 2^31.
- **An asset built in code and handed to the reference host's library
  without a scene** (`Setup`'s `assets`). The host's check is in
  `Scene::from_json`, where a scene file is read; the library's own callers
  are its tests.
- **A field that is not a non-negative integer** (`-1`, `1.5`, a string).
  Both hosts' parsers refuse it today and still do; this spec adds no rule
  and no test for it.
- **The SDK, the widgets, the suite's files and the conformance README.**
  None changes.

## 3. Acceptance criteria

Definitions. *The document* is `docs/widget-abi.md`. *The host* is the
reference host, the crate `panelator-test-host` in `sdk/rust/test-host/`.
*The engine* is the package `@panelator/simulator` in `web/simulator/`.
*The bounds* are AC-1's. *The length* of an asset is
`width * height * frames * 3`, its file's length in bytes.

**The document**

- AC-1. **The bounds.** Given the document's "Assets", then it says, after
  the sentence that an asset's name, width, height and frame count are the
  host's metadata:
  - an asset's width and height are each 1 to 4096, the range of a layer's;
  - its frame count is at least 1;
  - its length in bytes, `width * height * frames * 3`, is at most
    2147483647 (2^31 - 1), so its frame count is at most
    `2147483647 / (width * height * 3)` with integer division, and never
    more than 715827882;
  - a host that checks the three in that order, the last in the divided
    form, computes nothing above 2^31.

  And given "The conformance profile", then the paragraph that says what a
  host refuses also says: a host refuses a scene with an asset whose
  `width`, `height` or `frames` is outside the bounds of "Assets", naming
  the asset. The sentence that the file's length is the product times 3
  stays.
  *(agent's call: section 4 gives the reasons for each number.)*
- AC-2. **The version stays 0.1.** The document's version line and
  `pn_abi_version` do not change, and the import and export tables keep
  their rows. *(agent's call, as spec 116 AC-5: 0.1 is a draft, every scene
  and asset of the suite is inside the bounds, and no module is touched,
  since a module never sees an asset's size.)*

**The table**

- AC-3. Amended by [459-asset-field-above-u64-names-the-asset](../459-asset-field-above-u64-names-the-asset/spec.md) AC-1: the table gains rows 16 to 19, a `width`, `height` or `frames` of 2^64 or more. **The values both hosts are tested on.** Each row is one asset
  (`width`, `height`, `frames`) in a scene that is otherwise valid: `abi`
  `"0.1"`, a panel of 8 by 8, `ticks` `[0]`, no placements, and one asset
  named `a` whose `file` is `spike-image.rgb` (the suite's committed asset,
  24576 bytes).

  | Row | `width` | `height` | `frames` | Length | Result |
  |---|---|---|---|---|---|
  | 1 | 0 | 1 | 1 | 0 | outside |
  | 2 | 1 | 0 | 1 | 0 | outside |
  | 3 | 1 | 1 | 0 | 0 | outside |
  | 4 | 4097 | 1 | 1 | 12291 | outside |
  | 5 | 1 | 4097 | 1 | 12291 | outside |
  | 6 | 4096 | 4096 | 43 | 2164260864 | outside |
  | 7 | 1 | 1 | 715827883 | 2147483649 | outside |
  | 8 | 4294967296 | 4294967296 | 4294967296 | 2^96 times 3 | outside |
  | 9 | 1 | 1 | 6148914691236517206 | 2 modulo 2^64 | outside |
  | 10 | 128 | 64 | 1 | 24576 | inside, and the file's length |
  | 11 | 4096 | 2 | 1 | 24576 | inside, and the file's length |
  | 12 | 2 | 4096 | 1 | 24576 | inside, and the file's length |
  | 13 | 1 | 1 | 8192 | 24576 | inside, and the file's length |
  | 14 | 4096 | 4096 | 42 | 2113929216 | inside, not the file's length |
  | 15 | 1 | 1 | 715827882 | 2147483646 | inside, not the file's length |

  Rows 6, 7, 14 and 15 are the two sides of the length's bound at its two
  ends. Rows 8 and 9 are the products that overflow 64 bits; row 9 is the
  one that wraps to a small length.

**The reference host**

- AC-4. Amended by [459-asset-field-above-u64-names-the-asset](../459-asset-field-above-u64-names-the-asset/spec.md) AC-2: a field of 2^64 or more gets the error of any other value over the same bound, and every failure of the parser inside an asset names `assets[i]`. **The host refuses an asset outside the bounds.** Given a scene's
  text, when `Scene::from_json` reads it, then for each asset, in the
  scene's order and before that asset's file is opened, it checks the
  bounds in AC-1's order, and fails with an error that names `assets[i]`
  (`i` the asset's index in the scene, from 0) and the bound broken when
  one is. The length is not multiplied out before the bounds hold: the
  third bound is checked in the divided form or with checked arithmetic,
  so no input makes the host overflow or panic, in a debug build or a
  release build. For an asset inside the bounds the host goes on as today:
  it reads the file and fails, naming the file and both lengths, when the
  file's length is not the asset's.
- AC-5. Amended by [459-asset-field-above-u64-names-the-asset](../459-asset-field-above-u64-names-the-asset/spec.md) AC-3: the host is tested on rows 16 to 19 too. **The host's tests.** Given the host's scene tests, with the
  suite's `assets/` directory as the assets directory, then for AC-3's
  table:
  - rows 1 to 9: `Scene::from_json` returns an error containing
    `assets[0]`, and does not panic (the tests run in the debug profile,
    where an unchecked product of row 8 or 9 panics);
  - one more case: a scene with two assets, the first row 10 and the
    second row 1, fails with an error containing `assets[1]`;
  - one more case: row 1 with a `file` that does not exist fails with an
    error containing `assets[0]` and the bound, not the missing file (the
    bounds come before the file);
  - rows 10 to 13: it succeeds, and the scene's asset `a` has the row's
    width, height and frame count;
  - rows 14 and 15: it fails with the existing length error, which names
    `spike-image.rgb`, 24576 and the row's length (2113929216,
    2147483646), and does not contain `assets[0]`.

  The existing test of a file of the wrong length stays and passes.

**The engine**

- AC-6. **The engine refuses an asset outside the bounds.**
  - Given a scene file, when `readScene` reads it, then an asset whose
    `width` or `height` is not an integer from 1 to 4096, or whose `frames`
    is not an integer of at least 1, fails with a `SimulatorError` naming
    the field (`assets[i].width`, `assets[i].height`, `assets[i].frames`),
    as the lower bound does today; and an asset whose three fields are each
    in range but whose length is over 2147483647 fails with a
    `SimulatorError` naming `assets[i]`. `readScene` reads no file, so an
    asset inside the bounds passes it whatever its file holds.
  - Given `createScene`, when an asset of its `assets` is outside the
    bounds (a width, height or frame count that is not an integer in range,
    or a length over the limit), then it fails with a `SimulatorError`
    naming the asset by its name, before the length is compared with the
    asset's bytes and before any placement is instantiated. For an asset
    inside the bounds the comparison of the length with `bytes.length` is
    as today.
  - The two limits are named constants of the engine beside the panel's and
    the layer's (for example `MAX_ASSET_SIDE` and `MAX_ASSET_BYTES` in
    `web/simulator/src/scene.ts`), used by both functions, and the third
    bound is checked in the divided form, so every number compared is an
    exact integer.
  - `web/simulator/README.md` names an asset outside the document's bounds
    among what `readScene` and `createScene` refuse, where it names a panel
    and a placement today.
- AC-7. Amended by [459-asset-field-above-u64-names-the-asset](../459-asset-field-above-u64-names-the-asset/spec.md) AC-5: the engine is tested on rows 16 to 19 too. **The engine's tests.** Given the engine's unit tests, then for
  AC-3's table:
  - `readScene`: rows 1 to 9 throw a `SimulatorError` whose message
    contains `assets[0]` (rows 8 and 9 are written in the scene's JSON text
    with the digits shown, so the test covers what `JSON.parse` makes of
    them); rows 10 to 15 return a scene whose asset has the row's three
    values; the two-asset case of AC-5 throws naming `assets[1]`;
  - `createScene`, with no placements and one asset named `a`: rows 1 to 3
    with empty bytes, and rows 4 to 9 with 24576 bytes (row 8 given as `2 ** 32`
    three times, and row 9's frame count as `2 ** 62`, a number no source
    literal has to round: the row's point in the engine is a count that is
    not a safe integer), reject with a
    `SimulatorError` whose message names `a` and is not the length
    comparison's (on `main` rows 1 to 3 resolve); rows 10 to 13 with 24576
    bytes resolve; rows 14 and 15 with 24576 bytes reject with the length
    comparison's error.

**The whole**

- AC-8. **No frame changes.** Given the pull request, then nothing under
  `sdk/conformance/` differs from `main`, the host's golden tests pass, and
  so do the engine's.

## 4. Design notes *(agent's calls)*

**Why 1 to 4096 for width and height.** It is the range of a layer's side
(spec 116 AC-4), and the product spec has assets transcoded "at the
placement's size" (5.3), so an asset is never wider or taller than the
largest layer it can be made for. `draw_image` has no source rectangle: a
pixel of an asset beyond 4096 could only be shown by blitting at a negative
offset, which no built-in widget plans. A later minor version can raise the
bound without breaking a module or a scene; lowering one would break
scenes, so the bound starts at the layer's.

**Why at least 1, for all three.** An asset with no pixels or no frames is
not an image: every `draw_image` on it would draw nothing or return -2, and
the engine already refuses it. The reference host's acceptance of 0 is the
host's fault by the document's rule once the document speaks.

**Why the length is bounded and not the frame count alone.** What a host
indexes is a byte offset, `frame * width * height * 3` plus a pixel's. With
the length at most 2^31 - 1, that offset fits a signed 32-bit integer, which
is the reason spec 116 gave for the panel's and the layer's bounds, and it
is what the board needs: `size_t` is 32 bits on the ESP32. A bound on
`frames` alone (65535, say) would leave 4096 by 4096 by 65535 at over 3
TiB, past 32 bits, so a host would still need the product checked. The
frame count's own maximum, 715827882, follows from the length and is below
2^31, so `draw_image`'s `frame` can name every frame.

**Why not the product's 3 MB.** That cap is a promise about the hosted
service's storage and a board's flash (product spec 5.3), set by the
maintainer and enforced where assets are uploaded and pushed. The ABI's
bound says what the fields may be so that hosts agree and their arithmetic
is safe; a test scene, a simulator run on a laptop and a later board may
hold an asset larger than 3 MB without any of them disagreeing on a frame.
Putting the product's number into the ABI would make a change of that cap a
change of the ABI.

**Why the bounds come before the file.** A host that multiplies first is
the fault the issue reports. Checking the fields first needs no file, so
the refusal is the same on every machine, and the tests of rows 1 to 9 need
no asset file of their own.

**Why no ADR.** The bounds extend an existing rule (spec 116 AC-4, ADR
0018) to three more fields by the same reasoning; nothing here is costly
to reverse while the ABI is a 0.1 draft.

## 5. Interfaces and files

Changed:

- `docs/widget-abi.md`: "Assets" and "The conformance profile" (AC-1).
- `sdk/rust/test-host/src/scene.rs`: the bounds in `Scene::from_json`
  (AC-4).
- `sdk/rust/test-host/tests/scene.rs`: the tests of AC-5.
- `web/simulator/src/conformance.ts` (`readScene`) and
  `web/simulator/src/scene.ts` (`createScene`, the two constants);
  `web/simulator/src/index.ts` only if the constants are exported from the
  package as the panel's and the layer's are (AC-6).
- `web/simulator/src/conformance.test.ts` and
  `web/simulator/src/scene.test.ts`: the tests of AC-7.
- `web/simulator/README.md` (AC-6).
- `specs/107-widget-abi-and-rust-sdk/spec.md` and
  `specs/115-simulator-engine/spec.md`: the marks, written by this spec's
  PR.

Marks made by this spec's pull request: spec 107 AC-8 and AC-11 (`Amended
by [274-scene-asset-size-bounds] AC-1`), spec 115 AC-7 (`AC-6`) and AC-13
(`AC-7`).

Not changed: the SDK crate, the widgets, the firmware, the conformance
suite's files and README, and the CI workflows. No sensitive path is
changed or added.

## 6. Verification

- `pnpm test` from the repository root (through `pnpm test:affected`, which
  runs the whole suite for a diff under sdk/ and docs/) and
  `sdk/rust/check.sh` pass; both outputs are in the implementation's final
  message.
- The tests of AC-5 and AC-7 fail when the rule they pin is broken: the
  implementation says which test went red when, locally, the host's bounds
  check was removed (rows 1 to 3 then succeed or fail on the file, rows 8
  and 9 panic), when the side's bound was moved to 4097, and when the
  length's limit was moved by one frame at each end (rows 6 and 14, rows 7
  and 15); and likewise for the engine's two functions.
- `git diff --stat main -- sdk/conformance widgets sdk/rust/panelator-widget firmware`
  is empty (AC-8, section 2).
- A reviewer reads "Assets" and "The conformance profile" against AC-1 and
  finds the three bounds, the divided form and the refusal in the document
  itself.

## 7. Open decisions

None.
