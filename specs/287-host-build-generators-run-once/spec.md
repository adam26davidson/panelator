# 287. Firmware host build: a check keeps every generator to one owning target, so a parallel build runs it once

Status: written 2026-12-18 for issue #1113; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks [spec 106](../106-firmware-project-and-hil/spec.md) AC-6 (amended:
`check-host.sh` gains a check that fails before the host build; AC-4 here).
Spec 106 is built (issue #428 closed); this spec's build carries out the
amendment.
Not a correction of a landed spec (spec 200):
[spec 247](../247-firmware-board-time/spec.md) AC-2 asks for one custom
target for two generators' files and `main` has both, but no landed
criterion gives a rule for every custom command of the host build or asks
for a check of it, so AC-1 to AC-4 add behaviour that no landed spec's
criteria describe.
Class: bug. Domain: firmware. No sensitive path.
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Checks arrive with the layer": later children keep the layer's
checks green);
[design-tree](../../docs/design-tree.md) R5.Q5 (firmware tooling: host unit
tests);
[spec 106](../106-firmware-project-and-hil/spec.md) AC-6 (the host checks
of `firmware/scripts/check-host.sh`, which AC-4 here adds to);
[spec 247](../247-firmware-board-time/spec.md) AC-2 and its section 5 note
"One target per generator" (the fix this spec keeps in place).

## 1. Goal

Issue #1113 reported that in `firmware/test/host/CMakeLists.txt` the files
`pn_tables_generated.c` (with `golden_generated.h`) and
`fixture_tables_generated.c` were each a source of several executables with
no custom target owning them. With the Makefile generator each such
executable carries the generating rule itself, so `cmake --build --parallel`
could run a generator twice into one file at the same time, and a compile
or link read a truncated file. The issue asked to check `main` again once
#995 merged.

### What was checked (spec agent, 2026-12-18, `main` at af9c0f4c)

- #995's implementation (PR #1244, spec 247 AC-2) is merged. The file now
  has `add_custom_target(gen_pn_tables DEPENDS ...)` and
  `add_custom_target(gen_fixture_tables_c DEPENDS ...)`. Each generated
  `.c` file is the source of one library (`pn_tables`, `fixture_tables`)
  that depends on its custom target, and the test executables link the
  library. The third generated file, `pc_fonts_generated.c`, is a source of
  `panelator_core` only.
- The `firmware-host` job's log of the last four CI runs on `main`
  (50214895305, 50209509743, 50204007536, 50203823651) shows each of
  `Generating pc_fonts_generated.c`,
  `Generating fixture_tables_generated.c` and
  `Generating pn_tables_generated.c, golden_generated.h` once.

So `main` no longer has the race, and this spec changes no target of the
build. What is missing is anything that keeps it so. No test reads the
shape of the file. The race came from listing a generated file as a source
of one more executable, which is the natural way to add a test, and it
failed the `Firmware host checks` step nine times in one day (delivery plan
2026-12-14, #1130). It also fails only sometimes, and as an undefined
reference or a syntax error far from its cause.

This spec states the rule for every custom command of the host build and
adds a checker that `check-host.sh` runs before the build, so a change that
brings the race back fails every time, with a message that names the
generated file and the targets.

## 2. Out of scope

- Any change to the targets of `firmware/test/host/CMakeLists.txt`. They
  already follow the rule (AC-1).
- Spec 247 AC-2. It stays as written; the shape it asks for satisfies the
  rule of AC-1.
- The firmware's own build (`firmware/main/CMakeLists.txt`,
  `firmware/components/panelator_core/CMakeLists.txt`). ESP-IDF builds it
  with Ninja, which holds one rule per output for the whole build, so the
  race does not arise there.
- Whether a target that includes a generated header is ordered after its
  generator. The build file does not say which sources include a header, so
  the checker cannot judge it. Today `test_widget_host` and
  `test_screen_scene` depend on `gen_pn_tables` for `golden_generated.h`.
- Changing the host build's generator to Ninja (section 5).

## 3. Acceptance criteria

In these criteria, for a CMake file:

- a **generator** is an `add_custom_command(OUTPUT ...)` call, and its
  **generated files** are the files after `OUTPUT`;
- a target **carries** a generator when it names one of its generated files
  among the sources of `add_library`, `add_executable` or `target_sources`,
  or when it is an `add_custom_target` that names one after `DEPENDS`;
- a target **depends on** another when an `add_dependencies` call for it
  names the other.

- AC-1. **The rule.** Given `firmware/test/host/CMakeLists.txt`, when the
  targets carrying each of its generators are counted, then every generator
  is carried either by at most one target, or by exactly one custom target
  and other targets that each depend on that custom target. On `main` at
  af9c0f4c the file has three generators and all three follow the rule:
  `panelator_core` alone carries the fonts' generator; `gen_pn_tables` and
  `pn_tables`, which depends on it, carry the scene tables'; and
  `gen_fixture_tables_c` and `fixture_tables`, which depends on it, carry
  the fixture tables'. The implementation leaves these targets, their
  sources and their dependencies as they are.

- AC-2. **The checker.** Given a new script
  `firmware/scripts/check_generator_targets.py`, when it is run with the
  path of a CMake file, then it exits 0 when every generator of the file
  follows the rule of AC-1 and prints how many generators it checked.
  Otherwise it exits 1 and prints one line for each generator that breaks
  the rule, naming its generated files and every target that carries it.
  The checker compares file names after replacing each `${NAME}` that a
  `set(NAME <one value>)` of the file defines, so a generated file named
  once through a variable and once by its path is one file. A generator
  with several generated files is one generator: a target that names any of
  them carries it. Text after `#` on a line is a comment and is not read.
  The checker reads only the file it is given. It needs nothing but
  Python's standard library, and running it writes no file.

- AC-3. **Its tests.** Given a new test file
  `firmware/scripts/test_check_generator_targets.py` (`unittest`, as the
  generators' tests are), when it runs, then it shows with CMake text
  written in the test that the checker:
  1. refuses a generated file that two executables list as a source with no
     custom target (the shape of `main` at 1014929b that issue #1113
     reports), and its line names the file and both executables;
  2. refuses a generator carried by a custom target and a library that does
     not depend on it;
  3. refuses a generator carried by a custom target, a library that depends
     on it, and an executable that lists the file as a source and does not
     depend on the custom target, and its line names the executable;
  4. refuses a generator that two custom targets name;
  5. refuses the shape of case 1 when the second executable gives the
     file's path instead of the variable;
  6. refuses the shape of case 1 when the second target gets the file
     through `target_sources`;
  7. refuses a generator of two files when a library lists one as a source,
     an executable lists the other, and there is no custom target;
  8. accepts a generator carried by one library and no custom target, and a
     generator carried by a custom target and two targets that each depend
     on it;
  9. does not read a generator or a target written in a comment.

  The test file also runs the checker on the real
  `firmware/test/host/CMakeLists.txt`: it passes, and the files it checked
  include `pc_fonts_generated.c`, `pn_tables_generated.c`,
  `golden_generated.h` and `fixture_tables_generated.c`. So the test fails,
  rather than pass on nothing, when the checker stops finding the file's
  generators.

- AC-4. **Where they run.** Given `firmware/scripts/check-host.sh`, when it
  runs, then before its `host build` step it runs the checker on
  `firmware/test/host/CMakeLists.txt` under `python3 -B`, after printing a
  `check-host:` line of its own for the step. A file that breaks the rule
  stops the script there with the checker's lines, before `cmake` runs.
  `firmware/test/host/CMakeLists.txt` registers the tests of AC-3 with
  `add_test` under `python3 -B`, as it registers the generators' tests, so
  `ctest` runs them. `firmware/README.md`, where it says what
  `check-host.sh` runs, names the new step and gives the rule in one
  sentence. No `__pycache__` directory or other generated file is
  committed. This amends spec 106 AC-6, which lists what makes the script
  fail: the script now also fails on the checker's refusal.

## 4. Interfaces and files

New:

- `firmware/scripts/check_generator_targets.py`: the checker (AC-2).
- `firmware/scripts/test_check_generator_targets.py`: its tests (AC-3).

Changed:

- `firmware/scripts/check-host.sh`: the new step before the host build
  (AC-4).
- `firmware/test/host/CMakeLists.txt`: one `add_test` for the tests of AC-3
  (AC-4). No target, source or dependency changes (AC-1).
- `firmware/README.md`: the sentence of AC-4.

The checker's command line:

```
python3 -B firmware/scripts/check_generator_targets.py <path to a CMakeLists.txt>
```

The tests that pin what this spec changes: a search of the repository's
test files for `check-host` and `CMakeLists` finds three. The first is
tools/scheduler/test/profiles.test.ts, which asserts that the firmware
profile names the script. The second is tools/hil/test/workflows.test.ts,
which asserts that a CI step runs it. The third is
tools/hil/test/firmware-wasm.test.ts, which asserts that the host build file
reads the WAMR pin and holds no 40-digit hash. None of them asserts anything
this spec's change makes false, so no existing test changes. Spec 106 AC-6
is amended (AC-4 here): the only test file that names spec 106 is
tools/hil/test/workflows.test.ts, for its AC-1, AC-7 and AC-8, and it holds
no assertion on AC-6 or on the steps inside the script. The mark on spec
106 AC-6 is written in this spec's own pull request; the implementation
does not change that file.

No sensitive path (per agents/sensitive-paths.txt).

## 5. Design notes *(agent's calls)*

- **A check of the file's text, not of the build's output.** Counting
  `Generating ...` lines in the build's output would catch the race only on
  a run where two targets happened to start the rule together. The text
  shows the cause on every run.
- **One carrier with no custom target is allowed.** A generated file with a
  single consumer, as `pc_fonts_generated.c` is, cannot be generated twice.
  Requiring a custom target there would change a target for no gain.
- **Direct dependencies only.** The checker asks each carrier to name the
  custom target in its own `add_dependencies`. A dependency reached through
  a linked library would also order the build, but following
  `target_link_libraries` makes the checker larger, and a carrier that
  lists a generated file as its own source is the case to stop.
- **Not Ninja.** Building the host tests with Ninja would remove the race
  whatever the file says. It would also add a tool that every machine
  running `check-host.sh` must have. The Makefile generator with the rule
  of AC-1 needs nothing new, and spec 247 AC-2 already chose it.
- **Before the build, in `check-host.sh`.** When the race happens the build
  fails before `ctest` runs, so a check that ran only under `ctest` would
  be silent on exactly the run that needs its message.

## 6. Verification

- `pnpm test` from the repository root (through `pnpm test:affected`, which
  runs the whole suite for a diff under firmware/) passes, and
  `firmware/scripts/check-host.sh` passes with the new step and the tests
  of AC-3 under `ctest`; both outputs are in the implementation's final
  message. CI runs `check-host.sh` in the `firmware-host` job, part of the
  required `test` check; `pnpm test` does not run it.
- The checker fails when it should: the PR description records one
  deliberate break, made locally and reverted, with the checker's output.
  The break lists `${FIXTURE_TABLES_C}` as a second source of `test_codec`.
- `git diff main -- firmware/test/host/CMakeLists.txt` shows only the added
  `add_test` (AC-1, AC-4).
- The `firmware-host` job's log on the implementation PR shows each
  `Generating ...` line once, and the PR description says so.
- `git status --porcelain` after the checks shows no `__pycache__` and no
  other untracked file (AC-4).

## 7. Open decisions

None.
