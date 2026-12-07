# 158. Spec 106 AC-6 carries spec 128's mark for `check-host.sh`, and spec 128 AC-17's frame-rate sentence reads as meant

Status: written 2026-12-07 for issue #682; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks no text itself: its implementation PR writes, on
[spec 106](../106-firmware-project-and-hil/spec.md) AC-6, the mark spec
128's spec PR left out, and corrects three passages of
[spec 128](../128-firmware-wasm-runtime/spec.md) (its status line, AC-12 and
AC-17), as section 4 lists.
Class: bug. Domain: backend *(agent's call, as in
[spec 157](../157-four-specs-schemas-not-a-sensitive-path/spec.md): the
work is text in two `spec.md` files; it changes no firmware, no workflow and
no pixel, so neither the firmware profile nor a screen applies)*.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Checks arrive with the layer": the host checks of spec 106 grow
with each firmware layer) and its children
[spec 106](../106-firmware-project-and-hil/spec.md) AC-6 (what
`check-host.sh` needs and when it fails) and
[spec 128](../128-firmware-wasm-runtime/spec.md) AC-1, AC-12, AC-14 and
AC-17 (the text being corrected and what it refers to);
[spec 039](../039-spec-pr-marks-superseded-text/spec.md) and
[ADR 0009](../../docs/decisions/0009-spec-pr-marks-superseded-text.md)
(a spec that amends a landed criterion marks it; an implementation PR may
edit a spec its own spec lists in "Interfaces and files", spec 039 section
2);
[specs/README.md](../README.md) (the mark's form);
[spec 157](../157-four-specs-schemas-not-a-sensitive-path/spec.md) (the
same kind of text correction, carried by the implementation PR).

## 1. Goal

An agent that reads spec 106 AC-6 to learn what `check-host.sh` needs and
checks is pointed to spec 128 AC-12, which changed both; and an agent that
reads spec 128 AC-17 reads the `fps` bound of `frame-rate` as one sentence
that parses.

### What is wrong today

**1. A missing mark.** Spec 128 AC-12 (lines 279 to 287) amends spec 106
AC-1 for `build.sh` and then says "`check-host.sh` likewise builds the
widgets first, covers the new portable sources with clang-tidy, and runs
the host tests of AC-14". That sentence changes spec 106 AC-6, which
defines `check-host.sh`: given `cmake`, a C compiler, `clang-format-18` and
`clang-tidy-18`, it fails only on the format check, the host build,
clang-tidy or `ctest`, "otherwise it exits 0". After spec 128 the script
also needs the Rust toolchain of `rust-toolchain.toml` to build the widget
modules, and the WAMR sources that the host project fetches at the commit
of `firmware/wamr-commit.txt` (spec 128 AC-1). Spec 106 AC-6 (line 150)
carries only spec 123's mark; spec 128's mark is on AC-1 alone, and spec
128's status line (lines 7 to 10) names spec 106 AC-1, AC-7, AC-8 and
AC-12, not AC-6. `specs/README.md` asks a spec that amends a landed
criterion to mark it, so a reader of AC-6 today is not told it changed.

**2. A garbled sentence.** Spec 128 AC-17 (line 374) reads "and `fps` is
in neither above `content_hz` plus `fps_tolerance` (the loop never runs
ahead of its rate)". The parenthesis, and issue #431's plan, read it as:
`fps` in neither of the two status lines is above `content_hz` plus
`fps_tolerance`. Nothing else reading is possible; the sentence only lost
its word order.

### The fix

Text only, in the implementation PR (section 4 gives every line):

- spec 106 AC-6 gains a plain mark naming spec 128 AC-12, prepended before
  spec 123's mark, as newer marks precede older ones on spec 106 AC-7;
- spec 128's status line names AC-6 among the units of spec 106 it marks,
  and says what the mark covers;
- spec 128 AC-12 says "Amending spec 106 AC-6:" before its `check-host.sh`
  sentence, as it says "Amending spec 106 AC-1:" before its `build.sh`
  sentences, so the mark points to a sentence that names what it amends;
- spec 128 AC-17's sentence is reworded as the plan read it.

The mark is plain, not "applying once 128 is built": spec 106 is built
(issue #428 is closed), and the existing mark of spec 128 on spec 106 AC-1
is plain for the same reason. Spec 128's own build (issue #431, open)
carries out the changed `check-host.sh`; nothing in this spec changes what
it builds.

## 2. Out of scope

- What `check-host.sh`, `build.sh`, the host project or the HIL harness do:
  unchanged. Spec 128's build (issue #431, PR #583) builds them as spec 128
  says; this spec changes the wording of two specs, not their meaning. No
  file under `firmware/`, `sdk/`, `tools/` or `.github/` is touched.
- Writing the mark in this spec PR. A mark written by a spec PR names that
  spec PR's own spec (spec review criterion 5), and the amendment is spec
  128's, said in spec 128 AC-12; a mark naming spec 158 would point a
  reader to a spec that only repeats it. The implementation PR writes the
  mark spec 128's spec PR should have written, naming spec 128, under spec
  039 section 2 (an implementation PR may edit a spec its own spec lists).
- Every other criterion, paragraph and mark of specs 106 and 128,
  including spec 123's mark on spec 106 AC-6 and spec 130's marks on spec
  128: unchanged.
- Whether other specs amended spec 106 AC-6 without marking it: none is
  known; spec 123 marked it.
- `docs/designs/product-v0-build.md` beyond its `## Children` section, the
  top designs and `docs/charter.md`: not touched.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch, read as
text; "then" clauses are checked by reading them and by `pnpm test` where
it says so.

- AC-1. **Spec 106 AC-6 carries spec 128's mark.** Given
  `specs/106-firmware-project-and-hil/spec.md`, when an agent reads AC-6,
  then the criterion begins
  `- AC-6. Amended by [128-firmware-wasm-runtime](../128-firmware-wasm-runtime/spec.md) AC-12: `
  followed by the clause of section 4, then by spec 123's mark and the
  criterion's text exactly as they are on `main`.
- AC-2. **Spec 128's status line names AC-6.** Given
  `specs/128-firmware-wasm-runtime/spec.md`, when an agent reads the status
  line, then it names spec 106 AC-1, AC-6, AC-7, AC-8 and AC-12, and its
  parenthesis says what `check-host.sh` needs, builds and checks, with the
  text of section 4.
- AC-3. **Spec 128 AC-12 names what it amends.** Given the same file, when
  an agent reads AC-12, then the sentence about `check-host.sh` is preceded
  by "Amending spec 106 AC-6:", and its words are otherwise those on
  `main`.
- AC-4. **Spec 128 AC-17's sentence reads as meant.** Given the same file,
  when an agent reads AC-17, then it reads "and `fps` in neither line is
  above `content_hz` plus `fps_tolerance` (the loop never runs ahead of its
  rate)", and no line of the file contains "`fps` is in neither".
- AC-5. **Nothing else changes.** Given the implementation PR's diff, then
  it touches only the two files of section 4, changes in them only the
  lines section 4 names, adds only the one line section 4 adds, reflows no
  other line, and changes no text marked
  `(maintainer answer, question #<id>)`.
- AC-6. **The test suite still passes.** Given the change, when `pnpm test`
  runs from the repository root, then it passes: the spec-present gate and
  the design-tree check still accept specs 106, 128 and this spec.

## 4. Interfaces and files

No code, schema, workflow or prompt changes. The implementation PR edits
exactly two files.

**`specs/106-firmware-project-and-hil/spec.md`, line 150** (this spec's
AC-1). The line begins

```
- AC-6. Amended by [123-firmware-panel-driver](../123-firmware-panel-driver/spec.md) AC-4: the format check
```

Between `- AC-6. ` and `Amended by [123-firmware-panel-driver]` the
implementation inserts this text, followed by one space, and changes
nothing else on the line:

```
Amended by [128-firmware-wasm-runtime](../128-firmware-wasm-runtime/spec.md) AC-12: `check-host.sh` also needs the Rust toolchain of `rust-toolchain.toml` and the WAMR sources the host project fetches, builds the widget modules before its checks, and covers spec 128's portable sources and host tests with clang-tidy and `ctest`.
```

**`specs/128-firmware-wasm-runtime/spec.md`.**

- Status line, lines 7 and 8 (this spec's AC-2). The two lines

  ```
  [spec 106](../106-firmware-project-and-hil/spec.md) AC-1, AC-7, AC-8 and
  AC-12 (what `build.sh` does before the container, the two builds in CI, one
  ```

  become the three lines

  ```
  [spec 106](../106-firmware-project-and-hil/spec.md) AC-1, AC-6, AC-7, AC-8
  and AC-12 (what `build.sh` does before the container, what `check-host.sh`
  needs, builds and checks, the two builds in CI, one
  ```

  Lines 9 and 10 ("more dispatch input and two more steps in `hil.yml`, no
  last-good image from" and "an `aot` run; AC-12 and AC-13 here) and") are
  unchanged.
- AC-12, lines 285 to 287 (this spec's AC-3). The three lines

  ```
    `espressif/idf` are unchanged. `check-host.sh` likewise builds the
    widgets first, covers the new portable sources with clang-tidy, and runs
    the host tests of AC-14.
  ```

  become

  ```
    `espressif/idf` are unchanged. Amending spec 106 AC-6: `check-host.sh`
    likewise builds the widgets first, covers the new portable sources with
    clang-tidy, and runs the host tests of AC-14.
  ```
- AC-17, line 374 (this spec's AC-4). The line

  ```
    and `fps` is in neither above `content_hz` plus `fps_tolerance` (the
  ```

  becomes

  ```
    and `fps` in neither line is above `content_hz` plus `fps_tolerance` (the
  ```

The spec PR itself adds
`specs/158-spec-128-check-host-mark-and-fps-wording/spec.md` and lists it
under `## Children` in `docs/designs/product-v0-build.md`.

Neither edited file is a sensitive path (`agents/sensitive-paths.txt` lists
specs 001 and 006 only), so the ordinary review applies to the
implementation PR. This spec plans no change to the charter, to a protected
maintainer decision, to the sensitive-path list, to the security review
criteria or instructions, or to what decides that a sensitive diff gets the
security review, that both reviews must approve, or that a sensitive path
must be listed in the spec.

## 5. Verification

- `pnpm test` from the repository root passes (AC-6).
- `git diff main --stat` lists the two files of section 4 and no other file,
  and `git diff main --numstat` shows `1	1` for spec 106 and `7	6` for spec
  128 (AC-5).
- Reading checks (AC-1 to AC-4):
  `grep -c "^- AC-6. Amended by \[128-firmware-wasm-runtime\]" specs/106-firmware-project-and-hil/spec.md`
  prints 1;
  `grep -n "AC-1, AC-6, AC-7, AC-8" specs/128-firmware-wasm-runtime/spec.md`
  prints the status line;
  `grep -n "Amending spec 106 AC-6:" specs/128-firmware-wasm-runtime/spec.md`
  prints AC-12's line;
  `grep -c "is in neither" specs/128-firmware-wasm-runtime/spec.md` prints 0
  and `grep -c "in neither line is above" specs/128-firmware-wasm-runtime/spec.md`
  prints 1.

## 6. Open decisions

None.
