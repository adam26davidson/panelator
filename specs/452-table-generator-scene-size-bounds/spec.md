# 452. The firmware's table generator refuses a scene whose panel, asset or placement sizes are outside the Widget ABI's bounds

Status: written 2026-12-25 for issue #1254; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [spec 128](../128-firmware-wasm-runtime/spec.md) AC-9 (amended; spec
128 is built, issue #431 closed).
Class: bug. Domain: firmware. No sensitive path.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("One ABI, three hosts": the board is one of the three hosts of
one document); [product spec](../../docs/product-spec.md) section 13 (the
same module produces identical frames on the board, in the Rust test host
and in the browser); [design-tree](../../docs/design-tree.md) R5.Q6 (ABI
conformance and golden pixel tests);
[spec 128](../128-firmware-wasm-runtime/spec.md) AC-9 (the table generator);
[spec 191](../191-runtime-spike-measurement/spec.md) AC-2 (the live scene
can come from `firmware/scenes/`, which no other host reads);
[spec 116](../116-widget-abi-host-rules/spec.md) AC-4 (the bounds of a panel
and a placement); [spec 274](../274-scene-asset-size-bounds/spec.md) AC-1
(the bounds of an asset, and its section 2, which left the firmware out);
[spec 316](../316-config-nesting-depth/spec.md) AC-4 (the generator's
refusal of a config that is too deep, whose form this spec follows).

## 1. Goal

`docs/widget-abi.md` gives a scene's sizes their ranges and says a host
refuses a scene outside them: a panel's width and height are each 1 to 16384,
a placement's are each 1 to 4096, an asset's width and height are each 1 to
4096, and an asset's frame count is at least 1 and at most
`2147483647 / (width * height * 3)`. The reference host and the browser
engine refuse such a scene when they read it.

The board reads no scene file. `firmware/scripts/gen_tables.py` writes the
scenes into C tables at build time, and it checks none of these ranges. On
`main` it writes a panel of width 0 as `0U`, a placement of width 4097 as
`4097U`, and a panel width of `true` as `TrueU`; an asset outside the bounds
is stopped only when its file's length happens to differ from the product of
the three fields. A scene under `firmware/scenes/` is read by the generator
alone, so no other host's check ever sees it.

After this spec the generator refuses, at build time, a scene with a size
outside the document's ranges, naming the scene and the field, and the
generator's test pins the ranges at both ends. Nothing overflows today, so
this closes a difference between hosts, not a memory fault.

## 2. Out of scope

- **The board at run time.** The widget host's check of a placement's size
  (`make_layer`, against `PC_LAYER_MAX_SIDE`) and the bound on the panel by
  `PC_FB_MAX_LEDS` stay as they are. Nothing under firmware/components/ or
  firmware/main/ changes.
- **Assets and screens the board receives at run time.** An asset pushed to
  a board is issue #913's; a screen config pushed over the relay is the
  screen-config specs'. This spec is about what the build writes into the image.
- **The document, the reference host and the browser engine.** The ranges
  are already in `docs/widget-abi.md` and both hosts already refuse. None of
  the three changes, and the document stays at its version.
- **Any other rule a host applies to a scene.** The generator does not
  refuse an unknown or a missing field, does not read `abi` or `store`, and
  does not check `opacity` or `seed`; the issue asks for the sizes only, and
  the rest is recorded as a finding of this spec's run. A missing field
  still ends the build with Python's `KeyError`, as on `main`.
- **The comparison of an asset file's length with the product.** It stays,
  with its message, for an asset inside the bounds (AC-3).
- **Any change to a frame or to a scene file.** Every scene on `main` is
  inside the bounds (section 6), so the tables the build writes are the same
  bytes as before.

## 3. Acceptance criteria

Definitions. *The generator* is `firmware/scripts/gen_tables.py`. *The
document* is `docs/widget-abi.md`. *A scene the generator writes* is each of
the conformance scenes of its `SCENES` list and the live scene, whichever
directory the live scene's file comes from. *The sized fields* of a scene,
in *the order of the check*, with the range of each:

1. `panel.width`, then `panel.height`: 1 to 16384;
2. for each asset, in the scene's order, with `i` its index from 0:
   `assets[i].width`, then `assets[i].height`: 1 to 4096; then
   `assets[i].frames`: 1 to `2147483647 // (width * height * 3)` with
   integer division, where `width` and `height` are that asset's, both
   already in range;
3. for each placement, in the scene's order, with `i` its index from 0:
   `placements[i].width`, then `placements[i].height`: 1 to 4096.

**The generator**

- AC-1. **A scene with a size outside the bounds is refused.** Given a scene
  the generator writes, when the value of a sized field is not an integer in
  the field's range, then the generator
  - prints to standard error the one line
    `scene <name>: <field>: <value> is not an integer from <low> to <high>`,
    where `<name>` is the scene's name, `<field>` is the field as written
    above (`panel.width`, `assets[0].frames`, `placements[1].height`),
    `<value>` is the value as JSON text (what `json.dumps` gives: `0`,
    `true`, `128.0`, `"1"`) and `<low>` and `<high>` are the ends of the
    field's range in decimal;
  - exits with a status that is not 0;
  - writes neither the file of `--out` nor the file of `--golden`.

  When several sized fields are outside their ranges, the line names the
  first in the order of the check.
  *(agent's call: section 6 gives the reasons for the line's form.)*
- AC-2. **What counts as an integer.** A value is an integer when the
  scene's JSON writes it as a number with no fraction and no exponent
  (Python's `int`, and not `bool`). `true`, `false`, `128.0`, `1e2`, a
  string and `null` are refused under AC-1 like a number out of range.
  *(agent's call: in Python `True` is an `int` equal to 1 and would pass a
  comparison with the range, and `main` then writes `TrueU` or `128.0U`,
  which fail later in the C compiler with no scene named. The reference
  host refuses `128.0` for these fields as well.)*
- AC-3. Amended by [583-table-generator-scene-validation](../583-table-generator-scene-validation/spec.md) AC-4: field-set, container-type and ABI checks precede the size check, and scenes inside the size bounds may also be refused by the new scalar and scene-shape checks. **The check comes first, and changes nothing for a scene inside the
  bounds.** Given a scene the generator writes, then the check of AC-1 runs
  after the check of the scene's text for a config that is too deep (spec
  316 AC-4, which stays first because it runs before the text is parsed) and
  before any asset file is opened, any config is put into canonical form and
  any module is looked up. So an asset outside the bounds whose file does
  not exist is refused with AC-1's line. For a scene whose sized fields are
  all in range the generator goes on as on `main`: an asset whose file's
  length is not `width * height * frames * 3` is refused with
  `<name>: asset <asset's name> has the wrong length`, and every other
  refusal and every line it writes are unchanged.

**The tests**

- AC-4. **The generator's test pins the ranges.** Given
  `firmware/scripts/test_gen_tables.py`, then it holds tests for the rows
  below. Each row is a scene named `bounds`, otherwise valid: `abi` `"0.1"`,
  a panel of 8 by 8, `start_unix_ms` 0, `utc_offset_s` 0, `ticks` `[0]`, and
  the row's assets and placements and no others. An asset is named `a`
  (a second one `b`) and its `file` is `spike-image.rgb`, the suite's
  committed asset of 24576 bytes, unless the row says otherwise. A placement
  is of module `spike-clock` at `(0, 0)`, 1 by 1, `z` 0, `opacity` 255,
  `config` `{}`, `seed` 1, unless the row says otherwise. An asset is written
  as (`width`, `height`, `frames`).

  *Refused.* Each row's result is AC-1's line with the field, value and
  range shown, after `scene bounds: `.

  | Row | The scene | Field | Value | Range |
  |---|---|---|---|---|
  | R1 | panel 0 by 8 | `panel.width` | `0` | 1 to 16384 |
  | R2 | panel 8 by 0 | `panel.height` | `0` | 1 to 16384 |
  | R3 | panel 16385 by 8 | `panel.width` | `16385` | 1 to 16384 |
  | R4 | panel 8 by 16385 | `panel.height` | `16385` | 1 to 16384 |
  | R5 | asset (0, 1, 1) | `assets[0].width` | `0` | 1 to 4096 |
  | R6 | asset (1, 0, 1) | `assets[0].height` | `0` | 1 to 4096 |
  | R7 | asset (1, 1, 0) | `assets[0].frames` | `0` | 1 to 715827882 |
  | R8 | asset (4097, 1, 1) | `assets[0].width` | `4097` | 1 to 4096 |
  | R9 | asset (1, 4097, 1) | `assets[0].height` | `4097` | 1 to 4096 |
  | R10 | asset (4096, 4096, 43) | `assets[0].frames` | `43` | 1 to 42 |
  | R11 | asset (1, 1, 715827883) | `assets[0].frames` | `715827883` | 1 to 715827882 |
  | R12 | asset (4294967296, 4294967296, 4294967296) | `assets[0].width` | `4294967296` | 1 to 4096 |
  | R13 | asset (1, 1, 6148914691236517206) | `assets[0].frames` | `6148914691236517206` | 1 to 715827882 |
  | R14 | placement 0 by 1 | `placements[0].width` | `0` | 1 to 4096 |
  | R15 | placement 1 by 0 | `placements[0].height` | `0` | 1 to 4096 |
  | R16 | placement 4097 by 1 | `placements[0].width` | `4097` | 1 to 4096 |
  | R17 | placement 1 by 4097 | `placements[0].height` | `4097` | 1 to 4096 |
  | R18 | assets (128, 64, 1) then (0, 1, 1) | `assets[1].width` | `0` | 1 to 4096 |
  | R19 | placements 1 by 1 then 1 by 4097 | `placements[1].height` | `4097` | 1 to 4096 |
  | R20 | panel `true` by 8 | `panel.width` | `true` | 1 to 16384 |
  | R21 | asset (`128.0`, 64, 1) | `assets[0].width` | `128.0` | 1 to 4096 |
  | R22 | asset (1, 1, `"1"`) | `assets[0].frames` | `"1"` | 1 to 715827882 |
  | R23 | placement 1 by -1 | `placements[0].height` | `-1` | 1 to 4096 |
  | R24 | panel 8 by 0, asset (0, 1, 1), placement 0 by 1 | `panel.height` | `0` | 1 to 16384 |
  | R25 | asset (0, 1, 1), placement 0 by 1 | `assets[0].width` | `0` | 1 to 4096 |
  | R26 | asset (0, 1, 1) whose `file` is `no-such-file.rgb` | `assets[0].width` | `0` | 1 to 4096 |

  R1 to R11 and R14 to R17 are the outer side of each end of each range;
  the accepted rows and L1 and L2 below are the inner side. R12 and R13 are spec 274's values whose product
  overflows 64 bits. R18 and R19 pin the index, R20 to R23 pin AC-2, R24 and
  R25 pin the order of the check, and R26 pins that the bounds come before
  the file (AC-3).

  *Accepted.* The generator exits 0 and the file of `--out` holds the text
  shown.

  | Row | The scene | The file of `--out` contains |
  |---|---|---|
  | A1 | panel 1 by 16384 | `{"bounds", 1U, 16384U, ` |
  | A2 | panel 16384 by 1 | `{"bounds", 16384U, 1U, ` |
  | A3 | asset (128, 64, 1) | `{"a", k_live_asset_0, 128U, 64U, 1U},` |
  | A4 | asset (4096, 2, 1) | `{"a", k_live_asset_0, 4096U, 2U, 1U},` |
  | A5 | asset (2, 4096, 1) | `{"a", k_live_asset_0, 2U, 4096U, 1U},` |
  | A6 | asset (1, 1, 8192) | `{"a", k_live_asset_0, 1U, 1U, 8192U},` |
  | A7 | placement 4096 by 1 | `, 0, 0, 4096U, 1U, 0, 255, ` |
  | A8 | placement 1 by 4096 | `, 0, 0, 1U, 4096U, 0, 255, ` |

  *Inside the bounds, and not the file's length.* The generator exits with
  a status that is not 0 and standard error is the line
  `bounds: asset a has the wrong length`, with no line of AC-1's form.

  | Row | The scene |
  |---|---|
  | L1 | asset (4096, 4096, 42) |
  | L2 | asset (1, 1, 715827882) |

  How the rows are run:
  - The accepted rows, L1, L2 and at least R1, R5, R14 and R26 run the
    generator as a command, as the file's test of a config that is too deep
    does: the scene is `bounds.json` in a temporary directory given as
    `--scenes`, `--live` is `bounds`, `--conformance` is the suite, and
    every module is a one-byte stub. A refused row run this way asserts that
    the whole of standard error, stripped, is the row's line, that the exit
    status is not 0 and that the file of `--out` does not exist.
  - The other refused rows are run the same way, as commands, or by calling
    the function that makes the check; either way the test asserts the
    row's whole line. A test that calls a function reaches it as an
    attribute of the imported `gen_tables` module inside the test, and the
    file's import line at the top is not extended with a name `main`'s
    generator lacks, so the test file loads on `main`'s generator.
  - One more case covers a scene that is not the live one: with a temporary
    directory as the suite, holding `scenes/bounds.json` of row R1 and no
    firmware directory, the generator's function that writes one scene's
    tables (`scene_tables` on `main`) ends in `SystemExit` with R1's line.

  The file's existing tests stay and pass unchanged.

**The README**

- AC-5. **The README says what the generator refuses.** Given
  `firmware/README.md`, "The live scene", then it says that the generator
  refuses at build time, naming the scene and the field, a scene whose
  panel's, asset's or placement's sizes are outside the ranges of
  `docs/widget-abi.md`.

**The whole**

- AC-6. **Nothing else changes.** Given the implementation's pull request,
  then it changes `firmware/scripts/gen_tables.py`,
  `firmware/scripts/test_gen_tables.py` and `firmware/README.md` and no
  other file. No scene, asset or golden file changes, and the firmware's
  host tests, which compare the frames of the scenes the generator writes
  with the suite's golden hashes, pass as before.

## 4. Interfaces and files

Changed by the implementation:

- `firmware/scripts/gen_tables.py`: the check of AC-1 to AC-3, made where
  both the conformance scenes and the live scene pass.
- `firmware/scripts/test_gen_tables.py`: the tests of AC-4. It is the test
  file that pins the generator (its header names spec 128 AC-9); no
  assertion in it becomes false, and it gains the rows.
- `firmware/README.md`: the sentence of AC-5.

The generator's interface is unchanged: the same options, the same output
for a scene inside the bounds, and a new line on standard error with a
non-zero exit for a scene outside them.

The searches for other tests that pin the change found none to change: the
only other test that names the generator, the bytecode ignore test of
tools/test-affected, asserts nothing about its behaviour; no test asserts
the text of "The live scene" in the README; and the tests under tools/hil
that name spec 128 do not name its AC-9.

Marks made by this spec's pull request: spec 128 AC-9, amended by this
spec's AC-1.

Not changed: the document, the reference host, the browser engine, the
suite's files, the scenes under firmware/scenes/, the firmware's components
and main program, the CMake files and the CI workflows. No sensitive path is
changed or added; the widget host under firmware/components/wasm/ is a
sensitive path and stays as it is.

## 5. Verification

- **CI.** `firmware/scripts/test_gen_tables.py` is the ctest test
  `gen_tables` of the firmware's host project, which
  `firmware/scripts/check-host.sh` runs as the step of the CI job
  `firmware-host`; the required `test` check waits on that job. So the rows
  of AC-4 are held by CI on the implementation's pull request and on every
  push to `main`. The same job's host tests hold AC-6's frames.
- **The implement stage** runs `python3 -B firmware/scripts/test_gen_tables.py`
  (it needs Python and the suite's files only) twice and reports both
  outputs in the pull request's description: once with the new tests and
  `main`'s generator, where the file loads and every refused row fails (a row
  that calls the new function fails on its absence, the others because
  `main` prints no line of AC-1's form), and the accepted rows, L1 and L2 pass, because
  they pin what `main` already does; and once with the change, where all
  pass. It also runs `pnpm test:affected`, which runs the whole `pnpm test`
  for a diff under firmware/, and reports its output. The review reads these
  reports as claims; what they claim is also held by the CI job above.
- **The review**, by reading the pull request's head and diff:
  - the check is made before the first asset file is read and after the
    depth check, on the path every scene takes, and tests `type(value) is
    int` or its equivalent, so a boolean is refused (AC-2, AC-3);
  - the frame count's upper end is the divided form of the document, taken
    only after the width and the height are in range;
  - the test file holds every row of AC-4 with the whole line asserted, and
    the command runs assert the exit status and the missing `--out` file;
  - the README's sentence (AC-5);
  - the list of changed files it is handed holds the three files of AC-6
    and no other.

## 6. Design notes *(agent's calls)*

**Why the generator, and at build time.** For the board the generator is
the reader of a scene: what the document asks of a host that reads a scene
can only be done there. A refusal at build time costs nothing on the board
and stops the image from being made, which is what the other two hosts do
when they refuse to run the scene.

**Why every scene and not only those of `firmware/scenes/`.** The
conformance scenes are also read by the other two hosts, so a check of them
finds nothing today. It is one check on the one path all scenes take, and a
generator that checked by directory would have two rules to keep.

**Every scene on `main` is inside the bounds.** The spec run checked the
sixteen scenes of the suite and `firmware/scenes/spike-plus5.json` against
the ranges with a script; none is refused, so no build that passes today
fails after the change.

**Why the run-time checks stay.** They guard what the board is handed
whatever wrote the tables, a screen config included, and they are the
board's own limits (`PC_FB_MAX_LEDS` is below the document's panel range).
The build-time check is about agreement between hosts on a scene file.

**Why this line.** `scene <name>` is how the generator's refusals of a
config and of a missing module begin. The field is written as the browser
engine writes it (`assets[0].width`), which is also how the document's JSON
names it, so the same scene gives the same field name in both hosts. The
value and the range are in the line so that the build's log is enough to
fix the scene. For the third bound of an asset the field is `frames`: the
document states the length's limit as a limit on the frame count.

**Why the asset rows are spec 274's.** Rows R5 to R13, A3 to A6, L1 and L2
are the table of spec 274 AC-3, so the three hosts are pinned on the same
values.

**No mark on spec 274 or spec 116.** Each says in its out-of-scope section
that nothing under firmware/ changes in its own build. That is still what
those builds did, and no criterion of either is changed here. Spec 128 AC-9
is the criterion that says what the generator does and refuses, so it
carries the mark, as it does for spec 316's depth bound.

**No ADR.** The ranges are the document's; this spec applies them in one
more reader and decides nothing that is costly to reverse.

## 7. Open decisions

None.
