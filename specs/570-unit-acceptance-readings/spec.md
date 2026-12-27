# 570. Spec 430's follow-ups: the projection's one day, an unavailable `units` section and the sections each gate reads

Status: written 2026-12-28 for issue #1763. Amends
[spec 430](../430-hardware-unit-acceptance/spec.md) AC-3, AC-8, AC-12 and
AC-14, each of which carries its mark; spec 430 is built (issue #1202 is
closed, pull request #1764), and this spec states what that build does.
Class: tooling. Domain: automation.
Parent: docs/designs/hardware-lifecycle.md
Derives from: [hardware lifecycle](../../docs/designs/hardware-lifecycle.md)
sections 2 (no unavailable check becomes a pass) and 4 (what may leave the
register);
[spec 430](../430-hardware-unit-acceptance/spec.md) AC-3, AC-8, AC-11, AC-12,
AC-14, AC-16 and section 4;
[spec 425](../425-hardware-evidence-summary/spec.md) (the `units` section and
`units-installed-exceed-received`);
[spec 565](../565-reminder-projection-dates/spec.md) (the same reading of a
projection's one day for spec 428).

## 1. Goal

Spec 430's text leaves three points contradictory or unsaid. The rescue plan
run of issue #1202 settled each so the build could go on, and the build
(`tools/hardware-check/src/unit-acceptance.ts` and `summarizeV5` in
`tools/hardware-check/src/evidence-summary.ts`) does what it settled. This
spec writes that into the criteria:

- **AC-14 against section 4 and AC-11.** AC-14 ends "No unit id, serial,
  commit, day or measured value is carried in the projection". Section 4
  puts `observed_on`, a day, in the projection's `current` ("with
  `observed_on` in place of `age_days` and `freshness`"), and AC-11 reads and
  ages it. The build carries that one day in the projection
  (`observed_on: observed === null ? null : (observed as { text: string }).text`) and none in the
  summary's `acceptance` section or the report.
- **AC-3 and AC-8 with `units` unavailable.** AC-3 covers a `null` side of
  a comparison, not an unavailable `units` section beside an available
  `acceptance` section with a current attempt. The build compares nothing
  then: `units` stays as version 4 gives it and none of the three conflicts
  that compare its counts is listed.
- **AC-12's gates and their sections.** AC-12 opens a gate "whenever a
  section it reads is unavailable", but the bullets of `units_identified` and
  `unit_records_consistent` name conflicts only, not sections. The build reads
  `units` for the first, and `units`, `reported_wiring` and `prototype` for
  the second, beside `acceptance`, which every gate reads.

## 2. Out of scope

- Any change to the code of `tools/hardware-check/`: every criterion below
  states what `main` does.
- Any other criterion of spec 430, the shape of version 5 of the summary, its
  reader, its bound, its conflicts and its issue codes.
- The canaries of spec 430 AC-14 and its test: what leaves the register apart
  from days is unchanged.
- Specs 425, 427 to 429 and their versions of the summary.

## 3. Acceptance criteria

"The projection", "the section", `current` and the fixtures are those of
spec 430. "A day" is a string of the form `YYYY-MM-DD`. The all-met fixture
is `allMet` of `tools/hardware-check/test/fixtures/units.ts`, whose
readiness gates are all `met`.

AC-1. **The projection's one day.** Given a readable register, when the
projection, the section and the report's lines (`renderReadinessReport`) are
serialised, then the projection carries no day but `current.observed_on`,
and the section and the report carry none. With no current attempt the
projection carries no day; the summary ages `observed_on` as spec 430 AC-11
says and does not carry it. Spec 430 AC-14's last sentence reads so. A test
holds, for the all-met fixture, that the serialised projection holds exactly
one day, equal to its `current.observed_on`, and that the serialised section
and the joined report lines hold none.

AC-2. **An unavailable `units` section.** Given the version 5 summary whose
`units` section is unavailable (an unreadable register, for one) while the
section is available with a `current` that is not `null`, then `units`
stays unavailable with its reason, as version 4 gives it, and is not filled
with `assigned.rig`; none of `acceptance-units-exceed-counts`,
`acceptance-units-without-receipt` and `units-installed-exceed-received` is
listed; and the gates that read `units` (AC-3) are `open`. Spec 430 AC-3 and
AC-8 read so. A test holds, for the all-met fixture with one more `bare`
unit of the current attempt, that the summary of the readable register lists
`acceptance-units-exceed-counts`, and that the summary of the same
acceptance projection with the register `{ ok: false, reason:
"source-unreadable" }` has `units` equal to `{ status: "unavailable",
reason: "source-unreadable" }`, an available section whose `current` is not
`null`, none of the three conflicts and the open gates `receipt_counted`,
`units_identified`, `unit_records_consistent` and `no_open_action` (the
register's `actions` being unavailable too).

AC-3. **The sections each gate reads.** Every gate is in the section, so
every gate reads `acceptance` and is `open` while `current` is `null`, as
spec 430 AC-12 says. Beside it, the gates of `READINESS_GATES` read these
sections and no other:

| Gate | Sections it reads beside `acceptance` |
|---|---|
| `receipt_counted` | `units` |
| `units_identified` | `units` |
| `assembled_unit_passes_every_check` | none |
| `human_acceptance_recorded` | none |
| `acceptance_covers_evidence` | none |
| `unit_records_consistent` | `units`, `reported_wiring`, `prototype` |
| `earlier_gates_passed` | `prototype` |
| `supplier_checks_met` | `reconciliation` |
| `no_open_action` | `actions` |

`unit_records_consistent` reads the three because the conflicts it names are
found only while they are available: those of AC-3 and
`units-installed-exceed-received` need `units`,
`acceptance-rig-differs-from-reported-wiring` needs `reported_wiring`, and
`acceptance-gate-passed-without-unit-result` needs `prototype`. So a missing
public record opens `unit_records_consistent` as well as
`earlier_gates_passed`. Spec 430 AC-12's "a section it reads" reads so. A
test holds, for the all-met fixture with one of `reported_wiring`,
`prototype`, `units`, `actions` and `reconciliation` unavailable at a time,
that the gates `open` are exactly those whose row names that section, in
the order of `READINESS_GATES`.

## 4. Interfaces and files

- `tools/hardware-check/test/unit-acceptance.test.ts`: gains the test of
  AC-1, beside spec 430's AC-14 block, whose assertions stay as they are.
- `tools/hardware-check/test/evidence-summary-v5.test.ts`: gains the test of
  AC-2 and makes the test "no gate is met while a section it reads is
  unavailable" hold AC-3's exact lists. Its existing assertions stay true.

These are the only files the implementation changes. No source file, fixture
or helper changes: the tests use what the two files already import
(tools/hardware-check/test/fixtures/units.ts and
tools/hardware-check/test/fixtures/records.ts). This spec's own pull request
writes the marks on AC-3, AC-8, AC-12 and AC-14 of
specs/430-hardware-unit-acceptance/spec.md and this spec's bullet in the
`## Children` section of docs/designs/hardware-lifecycle.md; the
implementation changes neither.

Tests that pin what the spec amends: no test names spec 430 by number. The
tests of AC-3, AC-8, AC-12 and AC-14 are the AC-14 block of
tools/hardware-check/test/unit-acceptance.test.ts ("carries no canary and no
day but observed_on") and the AC-3, AC-8 and AC-12 tests of
tools/hardware-check/test/evidence-summary-v5.test.ts, among them "an absent
reconciliation, an unavailable register and a missing public record open
their gates" and "no gate is met while a section it reads is unavailable".
The amendment makes none of their assertions false: they already hold the
readings above, and the two files gain assertions only. No path this spec
names is sensitive. The spec adds, moves and reclassifies no persistent data
store.

## 5. Verification

- `pnpm test` runs both test files, and CI's required `test` check carries
  them. The tests of AC-1 to AC-3 pass on the tree the implementation leaves,
  and on `main`'s code as it is, because each criterion states what `main`
  does. The spec stage ran the same readings once in a throwaway test file
  on `main` (removed afterwards): the all-met projection holds the one day
  `2026-12-17`, its `current.observed_on`, and the section and report hold
  none; with one more `bare` unit the readable summary lists
  `acceptance-units-exceed-counts`, and with the register unreadable `units`
  is `{ status: "unavailable", reason: "source-unreadable" }`, the section is
  available with a `current`, no conflict is listed and the open gates are
  `receipt_counted`, `units_identified`, `unit_records_consistent` and
  `no_open_action`; and one unavailable section at a time opens exactly
  `unit_records_consistent` (`reported_wiring`), `unit_records_consistent`
  and `earlier_gates_passed` (`prototype`), `receipt_counted`,
  `units_identified` and `unit_records_consistent` (`units`),
  `no_open_action` (`actions`) and `supplier_checks_met` (`reconciliation`).
- The review checks, on the list of changed files it is handed, that the
  implementation changes only the two test files of section 4, and reads
  that their earlier assertions are unchanged.
- The implement stage runs `pnpm test:affected`, which for a diff of two
  test files under tools/ runs the files it reaches with the package's
  typecheck and lint, and reports its output in the pull request's
  description.

## 6. Open decisions

None.
