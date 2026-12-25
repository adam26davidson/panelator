# 459. The reference host names the asset for a `width`, `height` or `frames` of 2^64 or more, and spec 274's table gains those rows for both hosts

Status: written 2026-12-25 for issue #1271; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [spec 274](../274-scene-asset-size-bounds/spec.md) AC-3, AC-4, AC-5
and AC-7 (amended; spec 274 is built, issue #543 closed).
Class: bug. Domain: widget *(agent's call: the code that changes is in
`sdk/rust/test-host/`, and the plan stage's domain for `sdk/` is `widget`;
the engine in `web/simulator/` gains tests only)*. No sensitive path.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("One ABI, three hosts": the hosts follow one document);
[product spec](../../docs/product-spec.md) section 13 (the same module
produces identical frames on the board, in the Rust test host and in the
browser); [design-tree](../../docs/design-tree.md) R5.Q6 (ABI conformance
and golden pixel tests);
[spec 274](../274-scene-asset-size-bounds/spec.md) (the bounds of an asset,
the table both hosts are tested on, and the host's check, which this spec
completes); [spec 116](../116-widget-abi-host-rules/spec.md) (the host
names `placements[i]` for every error of a placement, the form this spec
gives assets).

## 1. Goal

`docs/widget-abi.md` says a host refuses a scene with an asset whose
`width`, `height` or `frames` is outside the bounds of "Assets", naming the
asset. Spec 274 built that check in both hosts that read scenes. The
reference host (`sdk/rust/test-host/`) misses one range of values. It holds
the three fields as `u64`, and its JSON parser fails on an integer of 2^64
or more while it reads the scene's text, before the host's own check runs.
The scene is refused and nothing panics, but the error is the parser's. On
`main`, for `"width": 18446744073709551616`:

```
invalid type: floating point `1.8446744073709552e+19`, expected u64 at line 1 column 30
```

and for a number too large for a double (the digit 1 followed by 400
zeros): `number out of range at line 1 column 411`. Neither names
`assets[i]`, and neither names the bound. The browser engine
(`web/simulator/`) names the asset for the same text: `JSON.parse` gives it
a number that is not a safe integer, and its range check refuses that with
`assets[i].width` in the message.

Spec 274 did not say which reading holds: its section 2 leaves out only "a
field that is not a non-negative integer", and its table stops at
6148914691236517206, below 2^64. This spec decides it. A value of 2^64 or
more is a non-negative integer outside the bounds, so the document's
sentence covers it. After this spec the reference host names the asset in
every error it reports for an element of `assets`, a field of 2^64 or more
gets the same error as any other value over the same bound, and the table
of spec 274 AC-3 has four more rows that both hosts are tested on.

The second item of the issue is a test that does not check what spec 274
AC-5 names. The host's two-asset test gives its second asset width 1 and
height 0 (row 2); AC-5 names row 1 (width 0, height 1). The test changes to
row 1.

## 2. Out of scope

- **The document.** `docs/widget-abi.md` is not changed. Its sentence in
  "The conformance profile" already covers every value outside the bounds,
  however large (section 4).
- **The engine's behaviour.** On `main` the engine already refuses the new
  rows and names the asset. It gains tests (AC-5) and no change of source
  is expected.
- **Any change to a frame.** No golden PNG or `frames.json` changes, no
  scene or asset file is added or changed, and `PANELATOR_BLESS` is not
  used.
- **The firmware's table generator.** Spec 452 holds that host's bounds
  with its own table and tests. Nothing under firmware/ changes.
- **A field that is not a non-negative integer** (`-1`, `1.5`, a string).
  Spec 274 section 2 leaves it to both hosts' parsers and so does this
  spec: the shared table gains no row for it. One thing changes for it in
  the reference host as a consequence of AC-2: the parser's message is now
  preceded by `assets[i]`.
- **A scene's other fields.** `panel`, `ticks`, `start_unix_ms`,
  `utc_offset_s` and the fields of a placement are read as on `main`.
- **Which number forms each host's parser takes for an integer.** The
  reference host's parser refuses `4096.0` and `1e3` where a `u64` is
  expected, and the engine's `JSON.parse` reads them as 4096 and 1000. This
  spec changes neither.

## 3. Acceptance criteria

Definitions. *The host* is the reference host, the crate
`panelator-test-host` in `sdk/rust/test-host/`. *The engine* is the package
`@panelator/simulator` in `web/simulator/`. *The table* is the table of
[spec 274](../274-scene-asset-size-bounds/spec.md) AC-3, whose rows 1 to 15
stay as they are; *row n* is a row of it. *A size field* is an asset's
`width`, `height` or `frames`. *The parser* is the host's JSON parser
(`serde_json`).

**The table**

- AC-1. **Four more rows.** The table gains rows 16 to 19. Each is one
  asset in the scene spec 274 AC-3 describes (asset `a`, file
  `spike-image.rgb`).

  | Row | `width` | `height` | `frames` | Result |
  |---|---|---|---|---|
  | 16 | 18446744073709551616 | 1 | 1 | outside |
  | 17 | 1 | 18446744073709551616 | 1 | outside |
  | 18 | 1 | 1 | 18446744073709551616 | outside |
  | 19 | the digit 1 followed by 400 zeros | 1 | 1 | outside |

  18446744073709551616 is 2^64, the first integer a `u64` cannot hold. Row
  19 is 10^400, an integer no double can hold: the host's parser cannot
  read it as a number at all, and `JSON.parse` reads it as `Infinity`. In a
  scene's text each value is written in digits only, with no fraction and
  no exponent.
  *(agent's call: section 4 says why the rows are these.)*

**The reference host**

- AC-2. **The host names the asset in every error of an element of
  `assets`.** Given a scene's text, when `Scene::from_json` reads it:

  **A size field of 2^64 or more that the parser holds as a number.** When
  a size field is written in digits only and its value is 2^64 or more and
  no more than the largest double (rows 16 to 18), then the parser's
  failure is not the result. The host reads the text to its end and refuses
  the asset where it checks the bounds (spec 274 AC-4), in the same order
  and before the asset's file is opened, with the error it gives any other
  value over the same bound: row 16 gets the error of row 4, row 17 the
  error of row 5 and row 18 the error of row 7. So the error names
  `assets[i]` and the bound broken. The host takes no product of such a
  value before the bounds hold, so no input makes it overflow or panic, in
  a debug build or a release build.

  **Any other failure of the parser inside an asset.** When the parser
  fails inside element `i` of `assets` (`i` from 0), then the error is
  `assets[i]: ` followed by the parser's own message. This covers a size
  field too large for the parser to hold (row 19), and also a member that
  is missing, unknown or of the wrong type and a number that is negative or
  has a fraction. No file is opened. For row 19 the error names the asset
  and need not name the bound.

  **Everything else is as on `main`.** A failure of the parser outside
  `assets` gives the message it gives on `main`, an asset whose three size
  fields are below 2^64 is read and checked as on `main` with the same
  messages, and the host's Cargo.toml gains no dependency and no feature.

  *(agent's calls. How the host holds a value of 2^64 or more is the
  implementation's: one way is a size field read by its own function that
  takes the double the parser hands over for an integer too long for `u64`
  and holds it as `u64::MAX`, which is over every bound, with the list of
  assets read as `placement_list` reads placements. A number of 2^64 or
  more written with a fraction or an exponent (`1e30`) reaches the host as
  the same double as one written in digits; it is refused naming
  `assets[i]`, and this spec does not ask which of the two messages it
  gets. Section 4 gives the reasons.)*
- AC-3. **The host's tests.** Given the host's scene tests, with the
  suite's `assets/` directory as the assets directory, then, each row in a
  test of its own as rows 1 to 9 are:
  - rows 16 to 19: `Scene::from_json` returns an error containing
    `assets[0]`, and does not panic;
  - rows 16, 17 and 18: the error equals the error the same test reads from
    the host for row 4, row 5 and row 7 respectively (the test compares two
    results of the host and holds no message text of its own);
  - row 19: the error starts with `assets[0]: `;
  - one more case: a scene with two assets, the first row 10 and the second
    row 19, fails with an error that starts with `assets[1]: `.

  On `main` every one of these fails: each error has one of the two forms
  quoted in section 1, which do not contain `assets[`.
- AC-4. **The two-asset test checks the row spec 274 AC-5 names.** Given
  the host's test `an_asset_outside_the_bounds_names_its_index`, then its
  second asset is row 1 (width 0, height 1, 1 frame), not row 2, and it
  still asserts an error containing `assets[1]`. This is what spec 274 AC-5
  asks, so it takes no mark; the test passes before and after, since the
  host refuses rows 1 and 2 by one condition.

**The engine**

- AC-5. **The engine's tests.** Given the engine's unit tests of the table
  (`assetRows` in `web/simulator/src/scene.test.ts`), then rows 16 to 19
  are tested as rows 1 to 9 are:
  - `readScene`: the row is written in the scene's JSON text with the
    digits of AC-1, and the call throws a `SimulatorError` whose message
    contains `assets[0]`;
  - `createScene`, with no placements, one asset named `a` and 24576 bytes:
    the row's large field is given as the number `JSON.parse` makes of its
    digits (`2 ** 64` for rows 16 to 18, `Infinity` for row 19), and the
    call rejects with a `SimulatorError` whose message names `a` and is not
    the length comparison's.

  These pass on `main` without a change of the engine's source. `readScene`
  checks each size field with `Number.isSafeInteger`, which is false for
  2^64 and for `Infinity`, and names the field (`assets[0].width`,
  `assets[0].height`, `assets[0].frames`). `createScene` checks the same
  before any product and names the asset. Should one fail, the engine is at
  fault against spec 274 AC-6 and the implementation corrects it in the
  function that failed.

**The whole**

- AC-6. **Nothing else changes.** Given the pull request, then nothing
  under `sdk/conformance/` and nothing in `docs/widget-abi.md` differs from
  `main`, and the host's and the engine's golden tests pass.

## 4. Design notes *(agent's calls)*

**Why the table gains rows, for both hosts.** The document is the authority
and its sentence makes no exception for a large value, so the only open
point was whether the hosts are pinned on it. The fault was possible
because the table stopped below 2^64: rows 8 and 9 test products that
overflow, and no row tests a field that overflows by itself. The table is
what keeps the hosts in agreement, so the rows go there, and the engine is
tested on them although it already passes: a later change to how it reads a
number would otherwise go unseen.

**Why these four rows.** 2^64 is the first value past the host's integer
type, once in each field because each field is read on its own and breaks a
different bound (rows 16 and 17 the side's, row 18 the length's). Row 19 is
the other way a parser fails on an integer: past a double, where
`serde_json` reports `number out of range` and `JSON.parse` gives
`Infinity`. One field is enough for it, since every field takes the same
path in both hosts.

**Why row 19 need not name the bound.** The parser fails on 10^400 before
any code of the host sees the member, so the host cannot tell which bound
it breaks without reading the member's raw text. That needs `serde_json`'s
`raw_value` or `arbitrary_precision` feature; the second changes how every
number of a config is held, and both are more machinery than a value nobody
writes by accident is worth. The document asks that the asset is named, and
it is. The message after `assets[0]: ` is the parser's `number out of
range`, which is true of the value.

**Why every failure of the parser inside an asset is prefixed.** It is what
`placement_list` does for placements and what the issue points to. Row 19
needs it, and a prefix for some of the parser's failures and not others
would take more code than a prefix for all. The message after the prefix is
the parser's, unchanged.

**Why the document is not changed.** "It refuses a scene with an asset
whose `width`, `height` or `frames` is outside the bounds of "Assets",
naming the asset" already says it for 2^64. A sentence about what fits a
host's integer type would describe one host's implementation, which the
document does not do elsewhere.

**Why equality with rows 4, 5 and 7 in the host's test.** What AC-2 asks is
that a field of 2^64 gets the refusal of any other value over that bound.
Comparing the two errors says that exactly and holds no message text, so a
later rewording of the bound's message does not break the test. It rests on
the bound's messages not quoting the value, which is how they are on
`main`; a change that makes them quote it changes this assertion with it.

**Why no ADR.** Nothing here is costly to reverse: it is error text of a
development tool and four rows of a test table.

## 5. Interfaces and files

Changed by the implementation:

- `sdk/rust/test-host/src/scene.rs`: how the elements of `assets` and their
  three size fields are read (AC-2).
- `sdk/rust/test-host/tests/scene.rs`: the tests of AC-3, and the second
  asset of `an_asset_outside_the_bounds_names_its_index` (AC-4).
- `web/simulator/src/scene.test.ts`: rows 16 to 19 in `assetRows` and what
  `createScene` is given for them (AC-5).
- `web/simulator/src/conformance.ts` and `web/simulator/src/scene.ts`: only
  if a test of AC-5 fails on them, which reading them says it does not.

Marks made by this spec's pull request, not by the implementation, on
spec 274: AC-3 (amended by AC-1), AC-4 (amended by AC-2), AC-5 (amended by
AC-3) and AC-7 (amended by AC-5).

The tests that pin what changes. The host's tests of the table are in
`sdk/rust/test-host/tests/scene.rs` and the engine's in
`web/simulator/src/scene.test.ts` (the only test files that name spec 274);
both gain assertions. No existing assertion becomes false: the host's other
tests of a refused scene assert a placement's or a top-level field's error,
or the length error of an asset inside the bounds, and none asserts the
parser's message for a member of an asset.

Not changed: the document, the conformance suite's files, the SDK crate,
the widgets, the firmware, the host's Cargo.toml, the engine's README and
the CI workflows. No sensitive path is changed or added.

## 6. Verification

- The host's tests (AC-3, AC-4) are run by `sdk/rust/check.sh`, which CI
  runs as a step of its workflow on the pull request, and the engine's
  (AC-5) by `pnpm test`, which CI's required `test` check runs. The
  implement stage runs both (`pnpm test` through `pnpm test:affected`,
  which runs the whole suite for a diff under sdk/) and gives both outputs
  in its final message.
- The implement stage, once and before it changes
  `sdk/rust/test-host/src/scene.rs`, runs the new host tests of AC-3 and
  reports in the pull request's description that each fails, with the error
  text of one of rows 16 to 18 and of row 19. The review reads that report
  as a claim; what it claims is also held by reading: `AssetDef` on `main`
  holds the three fields as `u64` in a plain `Vec`, with nothing that adds
  `assets[i]` to a parser's error.
- The review, by reading the pull request's head: the elements of `assets`
  are read so that a parser's error inside element `i` is returned with
  `assets[i]: ` before it; no product of size fields is taken before the
  three checks of the bounds have passed, as on `main`; and the tests of
  AC-3 compare rows 16, 17 and 18 with rows 4, 5 and 7.
- The review, on the list of changed files it is handed: the pull request
  changes only files that section 5 lists as changed by the implementation,
  and so nothing under sdk/conformance/ and not docs/widget-abi.md (AC-6).

## 7. UI design

Screens: none

The spec changes no pixel of any frame and no page, state or viewport of
the web app or the console. What changes is the text of an error that the
reference host returns for a scene it refuses, which a developer reads in a
terminal or a test's output, and tests.

## 8. Open decisions

None.
