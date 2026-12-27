# 563. Spec 427 follow-ups: an attempt with no observed day, and the names an entry module may use

Status: written 2026-12-27 for issue #1743. Amends
[spec 427](../427-hardware-order-register/spec.md) AC-11, AC-17 and section 4,
which carry its marks; spec 427 is built (issue #1197 is closed).
Class: tooling. Domain: automation.
Parent: docs/designs/hardware-lifecycle.md
Derives from: [hardware lifecycle](../../docs/designs/hardware-lifecycle.md)
sections 2 (nothing is assumed: an unknown time stays unknown) and 4 (the
trusted local reader and what it may touch);
[spec 427](../427-hardware-order-register/spec.md) AC-5, AC-11, AC-15 and
AC-17; [spec 425](../425-hardware-evidence-summary/spec.md) AC-5 and AC-6.

## 1. Goal

Spec 427 leaves one detail open and states two criteria that contradict each
other. Its build (issue #1197) chose a reading for each, and main does what
those readings say. This spec writes the two readings into spec 427, through
marks, so that the next reader of spec 427 does not have to work them out
again. It also adds the two assertions that main's tests do not yet make.

- **A current attempt with no observed day.** Spec 427 AC-11 has the order
  section read `current.observed_on` "as a day by spec 425 AC-5". Under spec
  425 AC-5 an absent day is a `field-missing` issue. Spec 427 AC-5's first
  case, though, is a replacing attempt with no entries, and that is a correct
  register. Its projection carries `observed_on: null`. Read literally, AC-11
  would count that correct register as defective. The reading, as main has
  it: `null` is the projection saying that it observed nothing, so the age is
  unknown and no issue is counted. An absent key, or a value of another kind,
  is still a defect in the input.
- **`a process` in AC-17.** AC-17 has a test hold that the three source files
  name no "process", while AC-15 has the command module call
  `runRegisterSummary` with the process's arguments and streams when it is
  the entry module. The reading, as main has it, matches spec 425 AC-18's
  words "starts a process": AC-17 forbids starting a process. The command
  modules name Node's `process` object only inside their entry guard, and
  only for its arguments, its two streams and its exit code.

## 2. Out of scope

- Any change to what main's code does. The code of
  `tools/hardware-check/src/` already does what AC-1 to AC-3 say. This spec
  adds tests and changes no source file.
- Spec 425 AC-5 and AC-6 as they apply to spec 425's own day fields
  (`rig.reported_on`, `prototype.checked_on`). There an absent or `null` day
  is still `field-missing`, because the public record always has to state
  those days. Spec 425 gets no mark.
- Specs 428, 429 and 430. Spec 429 AC-16 holds "the absences of spec 427
  AC-17", and specs 429 and 430 age their own `observed_on` "as spec 427
  AC-11 says". Each of them reads the amended text through that reference.
  Their code on main already does so: each of their command modules names
  `process` only inside its entry guard, and the summary module treats a
  `null` `observed_on` the same way in each section. This spec asks for no
  new test of them and puts no mark on them.
- Spec 427 AC-15 and AC-5. Both stay as written. AC-15 is what AC-17 is now
  read against, and AC-5's first case is what AC-1 below makes consistent.

## 3. Acceptance criteria

The functions, constants and issue codes are those of spec 427 section 4 and
spec 425. "The projection" is the value `projectRegister` returns. "The
summary" is the value `summarizeV2` returns.

AC-1. **A `null` day in the order section.** Given an `order` input whose
`current` is a mapping:
- when `current.observed_on` is `null`, the summary's `current` has
  `age_days` `null` and `freshness` `unknown`, and no issue is counted under
  section `order` for it;
- when the key `observed_on` is absent, a `field-missing` issue is counted
  under section `order`;
- any other value is read as a day by spec 425 AC-5 and aged by spec 425
  AC-6, as spec 427 AC-11 says: `time-malformed` for a value that is not a
  valid day, and `time-in-future` for a day two or more days after the UTC
  date of `now`.

The day itself is never carried. So spec 427 AC-5's first case (a cancelled
attempt replaced by a second attempt that has no entries) gives a summary
with no issue under section `order`.

AC-2. **When the projection's day is `null`.** Given a readable register with
a current attempt, the projection's `current.observed_on` is:
- the latest day, as its ten characters, among the current attempt's kept
  observations and kept evidence entries;
- `null` when that attempt has no such entry.

An entry dropped under spec 427 AC-4 or AC-7, and an observation of aspect
`payment` (skipped under AC-4), is not kept and gives no day. With no current
attempt, `current` is `null` as spec 427 says. A test holds a current attempt
whose only entries are a `payment` observation and an observation dropped as
`time-malformed`. Its projection has `observed_on` `null`, and its summary has
`age_days` `null`, `freshness` `unknown` and no `field-missing` issue under
section `order`.

AC-3. **What `a process` means in spec 427 AC-17.**
- The three source files of spec 427 AC-17 start no process. Each of the
  following counts as starting one: importing `node:child_process`, and
  calling `exec`, `execFile`, `spawn` or `fork`, or their `Sync` forms.
- The projection module, `tools/hardware-check/src/order-register.ts`, does
  not name `process` at all.
- Each command module, `tools/hardware-check/src/register-summary.ts` and
  `tools/hardware-check/src/register-drill.ts`, names `process` only after
  its `if (import.meta.main)` entry guard. There it names only
  `process.argv`, `process.stdout`, `process.stderr` and `process.exitCode`,
  which is what spec 427 AC-15 needs.
- `process.stdout.write` and `process.stderr.write` write to the process's
  streams, not to a file, so they are not among the functions that write a
  file. `process.env` stays forbidden everywhere, inside the guard too.

The rest of AC-17 holds as written: the imports, `homedir`, `.local/share`,
a socket, a function that writes, renames or removes a file, and the
directories the pull request does not change.

AC-4. **The tests.**
- The AC-17 tests in `tools/hardware-check/test/order-register.test.ts` gain
  an assertion for each command module: every occurrence of the word
  `process` lies after the module's `if (import.meta.main)` guard and is
  followed by `.argv`, `.stdout`, `.stderr` or `.exitCode`.
- The same tests gain an assertion that the projection module's text has no
  word `process`.
- The AC-5 tests in the same file gain the case of AC-2 above.
- Each test that holds AC-1, AC-2 or AC-3 names spec 563 and the criterion in
  its title or in a comment beside it. These are the AC-5 case "a replacement
  inherits nothing" in `tools/hardware-check/test/order-register.test.ts`,
  the AC-11 tests "null observed_on is unknown with no issue" and "counts a
  missing, malformed and future day" in
  `tools/hardware-check/test/evidence-summary-v2.test.ts`, and the new tests.
- No existing assertion is removed or loosened.

AC-5. **The marks, and nothing else.**
- Spec 427 carries this spec's marks on AC-11 (pointing to AC-1), on AC-17
  (pointing to AC-3) and on section 4 (pointing to AC-2). The text after each
  mark is unchanged.
- The implementation pull request changes no file under
  `tools/hardware-check/src/`, no spec, no file under tools/hil/,
  tools/scheduler/, agents/ or .github/, and not hardware/status.yaml.

## 4. Interfaces and files

Files the implementation changes:

- `tools/hardware-check/test/order-register.test.ts`: the AC-17 assertions
  and the AC-5 case of AC-4, and the spec 563 references in its titles or
  comments.
- `tools/hardware-check/test/evidence-summary-v2.test.ts`: the spec 563
  references of AC-4 in the two AC-11 tests named there. Neither test's
  assertions change.

No source file changes. No function, type or constant is added. The fixture
builders under tools/hardware-check/test/fixtures/ serve as they are; the new
case is built with the `obs` helper that the file already uses.

Sensitive paths: none. The implementation changes no file under a sensitive
path and no CI workflow.

Tests that pin what changes: the searches of the test files for spec 427, its
AC-5, AC-11 and AC-17, `observed_on` and `process` found these:
- the AC-17 tests of `tools/hardware-check/test/order-register.test.ts`;
- the AC-5 case of the same file, which already holds `observed_on: null`
  and no issue under section `order`;
- the AC-11 tests of `tools/hardware-check/test/evidence-summary-v2.test.ts`;
- the absence tests of tools/hardware-check/test/supplier-reconciliation.test.ts
  and tools/hardware-check/test/unit-acceptance.test.ts, which hold specs 429
  and 430 and do not change.

Each of these already asserts what AC-1 to AC-3 say, or says nothing against
them. None holds an assertion that this spec makes false, and only the two
files above gain assertions or references.

## 5. Design notes (agent's calls)

- **Why `null` counts no issue but an absent key does.** The projection
  writes `observed_on` on every current attempt and writes `null` exactly
  when nothing was observed (AC-2). So `null` is a statement that nothing was
  observed, and spec 427 AC-5 requires that statement to come out as unknown,
  not as a defect. A summary input without the key was not made by
  `projectRegister`, so the gap is in the input and counts as one. The same
  split already holds on main for the reconciliation and unit sections of
  versions 4 and 5. *(agent's call)*
- **Why the narrower reading of `a process`.** Spec 427's own AC-15 needs the
  process's arguments and streams. Spec 425 AC-18, the criterion that spec
  427 AC-17 continues, says "starts a process". Section 4 of the design, the
  part AC-17 serves, is about reaching beyond the two directories: by an
  environment variable, the home directory, a child process, a socket or a
  write. Reading the four names inside the entry guard reaches none of
  those. Forbidding the word `process` outright would forbid AC-15.
  *(agent's call)*
- **Why a spec and not a correction.** Read literally, spec 427 AC-11 asks
  for a `field-missing` issue on a `null` day. Stating that no issue is
  counted changes what the criterion asks, so it is an amendment, made by
  marks.

## 6. Verification

- AC-1, AC-2 and AC-3 are held by the tests of AC-4, under
  tools/hardware-check/test/. They run in `pnpm test` (CI's required `test`
  check) and in `pnpm test:affected`, which for this diff runs the two test
  files and the package's typecheck and lint.
- On main the new assertions already pass, because the code already does
  what they hold. The implement stage runs the two test files after adding
  the assertions and reports the result in the pull request's description.
  No criterion rests on that report alone: the tests are what CI runs.
- AC-4 and AC-5 are checked by the review, by reading:
  - the two test files at the pull request's head, for the new assertions,
    the spec 563 references and no removed or loosened assertion;
  - the list of changed files it is handed, which holds exactly those two
    test files;
  - spec 427 at the head, for the three marks.

## 7. Open decisions

None.
