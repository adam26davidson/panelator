# 430. Received units, rig assignment and recorded acceptance, by unit

Status: written 2026-12-24 from the hardware-lifecycle design for issue #1202
(its planned child `hardware-unit-acceptance`); completed the same day with
the answers to the plan stage's five questions (the opening of section 3,
AC-2, AC-8, AC-11, AC-13, AC-16 and AC-17). Amends
[spec 425](../425-hardware-evidence-summary/spec.md) AC-18, which carries its
mark; spec 425 is built. Builds on
[spec 429](../429-hardware-supplier-reconciliation/spec.md) AC-13 (version 4
of the summary) and its `resolveCurrentAttempt`, which this spec leaves
unchanged and does not mark: its build, issue #1200, comes first (after spec
428's, issue #1198), and version 5 takes version 4 as its base.
Class: tooling. Domain: automation.
Parent: docs/designs/hardware-lifecycle.md
Derives from: [hardware lifecycle](../../docs/designs/hardware-lifecycle.md)
sections 2 (what a HIL run and a unit record can and cannot establish; the
USB-only case of #446; no unavailable check becomes a pass), 3 (actual units,
five including two assembled, partial receipt, bare boards, rework, retests,
separate results, explicit assignment, recorded human acceptance, no automatic
reorder), 4 (what may leave the register) and 5 (each producer exercises its
summary in a fixture and updates the tracking guide);
[spec 425](../425-hardware-evidence-summary/spec.md) (the summary, its unit
counts and its version rule),
[spec 427](../427-hardware-order-register/spec.md) (the register, the current
attempt, AC-2's rule for a later list, AC-4's rule for dated entries) and
[spec 429](../429-hardware-supplier-reconciliation/spec.md) (version 4).

## 1. Goal

Spec 427 counts the boards of a receipt. It does not know one board from
another, so it cannot say which board passed which test, which one is on the
rig, or whether a person accepted the revision. This spec lets the maintainer
write that into the private register and gives a reader that turns it into
counts and gate states.

- **Three more lists in the same file.** `units` (each board that arrived,
  tied to its attempt and so to its package, revision and batch), `unit_log`
  (dated results, rework and assignments of a unit, with the setup and
  firmware of each result) and `acceptances` (a person's decision on an
  attempt's units). The register's `version` stays `1` (spec 427 AC-2).
- **Results that claim only what their setup can show.** Each of seven checks
  has its own state for each unit. A result stands as passed or failed only
  when its source, power and attached peripherals can establish that check;
  an optical pass recorded on USB power, without a panel or from a HIL run
  stands as `unavailable`.
- **Nothing is inferred.** A unit is where its latest assignment entry says,
  and a test never assigns one. Rework sets every check of the unit back to
  untested. Only an acceptance entry written by the maintainer makes the
  qualification `accepted`; passing every test does not.
- **Version 5 of the shared summary.** Version 4 with one more section,
  `acceptance`, and with `units.installed` filled. Counts and words only.
- **A checklist and a report.** The tracking guide gains an operator checklist.
  A command prints the repeat-order readiness of the current attempt in fixed
  words from the version 5 summary alone. It orders and accepts nothing.

## 2. Out of scope

- Any hardware operation: flashing, resetting, opening a serial port, probing
  a host, powering a board. Reading a HIL run or its artifacts: the maintainer
  transcribes a run's outcome as a result with `source: hil`.
- Qualifying a revision, setting a gate or the `rig` section of
  hardware/status.yaml, ordering, paying, or messaging a supplier. The report
  states what is recorded; the decisions are the maintainer's.
- Writing the register: no tool of this spec appends to it or reformats it.
- Calling the reader from the scheduler, a stage, an event, a notification or
  the console (`hardware-delivery-console`).
- Any change to versions 1 to 4 of the summary, to their six functions and
  readers, to `projectRegister`, `projectRegisterV3`, `resolveCurrentAttempt`,
  `loadRegister`, the reconciliation and the commands of specs 427 to 429.
- Measured values, serial numbers, photographs and run identifiers: they may
  be written in the register under keys this spec does not name, and are
  skipped without being read.
- Real unit data: every fixture is fictional and written by its test to a
  temporary directory. This spec was written without reading the maintainer's
  directory.

## 3. Acceptance criteria

The functions, types, lists and constants named here are those of section 4.
"The projection" is what `projectAcceptance` returns and "the section" is
`acceptance` in what `summarizeV5` returns. "Kept", "dropped", the forms of
`observed` and the issue codes are those of spec 427 AC-3 and AC-4. One entry
of `unit_log` is **later** than another when its day is later, or the days
are equal and it is listed later. Every count is an integer from 0 to 999
(999 for more). *(agent's call)* Each count is bounded on its own, so a sum
these criteria state between counts (AC-5's and AC-8's) holds as written
while its total is below 999, and with a total of 999 the parts sum to at
least 999: the parts of 1500 units may read 800 and 700. Every test passes
its own `now` and builds its register in a temporary directory it removes.

AC-1. **The three lists.** Given a register that `loadRegister` read, when
`projectAcceptance` is called, then it reads the lists `units`, `unit_log`
and `acceptances` beside those of spec 427; an absent list is empty and one
that is not a sequence is empty with `unrecognized-value`. Every key these
criteria do not name is skipped without an issue and without being read. A
register without the three lists gives an available projection with no unit.
An unreadable register is handed on with its reason, and a value that is not
a `panelator-hardware-register` of version `1` is `source-malformed`. The
function reads no file and no clock, writes nothing and throws nothing. A
test holds that the `projectRegister` result of a fixture is deeply equal
with and without the three lists.

AC-2. **Units.** A unit entry is a mapping with `id` (a string of 1 to 64
characters), `attempt` (a kept attempt's `id`) and `kind`. An entry that is
not a mapping, has no valid `id`, repeats an earlier `id` or names no kept
attempt is dropped with `entry-malformed`. A `kind` outside `UNIT_KINDS`
keeps the unit, with `unrecognized-value`. *(agent's call)* Such a unit
counts in `registered` and in neither `assembled` nor `bare`, has no state in
`checks` and is never a passing unit. In every other respect it is a kept
unit of its attempt: it has its place in `assigned` (AC-8), it counts in
`reworked` when it has a kept `rework` entry (AC-6), and its kept log entries
count for `evidence_after_acceptance` (AC-9) and `observed_on` (AC-11). A
test holds one such unit, assigned to `bench` and reworked: `registered` 1,
`assembled` 0, `bare` 0, `assigned.bench` 1, the six `assigned` counts
summing to 1, and `reworked` 1. The current attempt is the one
`resolveCurrentAttempt` gives. `registered`, `assembled` and `bare` count the
kept units of the current attempt; `other_attempts` counts the kept units of
every other attempt, and nothing else of them is read. A planned or ordered
quantity is never read, and no unit exists without its own entry.

AC-3. Amended by [570-unit-acceptance-readings](../570-unit-acceptance-readings/spec.md) AC-2: with the `units` section unavailable while the section is available with a current attempt, `units` stays unavailable and neither conflict of this criterion is listed. **Counts against the receipt.** Given the version 5 summary, then
`acceptance-units-exceed-counts` is listed when `registered` exceeds
`units.received` or `units.fabricated`, or `assembled` (of the section)
exceeds `units.assembled`, a `null` side listing nothing; and
`acceptance-units-without-receipt` when `registered` is at least 1 and
`units.received` is `null`. No count changes. The tests hold, with five
fabricated of which two assembled:
- receipts of 2 and 3 with five units, two `assembled` and three `bare`:
  `registered` 5, no conflict, and no number of the summary equal to 7;
- a third `assembled` unit in place of a bare one: the first conflict;
- a sixth unit: the first conflict;
- a receipt of 2 alone with two units: no conflict; with a third unit: the
  first conflict; with no receipt and one unit: the second.

AC-4. **Log entries.** An entry of `unit_log` is a mapping with `unit` (a
kept unit's `id`), `event` (from `UNIT_EVENTS`) and `observed`. It is dropped
with `entry-malformed` when it is not a mapping or its `unit` or `event` is
not valid, and with `time-malformed` or `time-in-future` as spec 427 AC-4
says. A `result` entry also has `check` (from `UNIT_CHECKS`, else the entry
is dropped with `entry-malformed`), `state`, `source`, `power`, `peripherals`
and `firmware`. A `state` outside `RESULT_STATES` stands as `unknown`, a
`source` outside `RESULT_SOURCES` or a `power` outside `POWER` as `unknown`,
each with `unrecognized-value`. `peripherals` is a sequence of words of
`PERIPHERALS`; another member is dropped with `unrecognized-value`, and a
value that is not a sequence is empty. `firmware` is the commit of the
firmware the unit ran, 40 lowercase hexadecimal digits; any other value is
absent. An `assignment` entry has `to` (from `PLACES`, else `unknown` with
`unrecognized-value`) and `peripherals`, read the same way. A `rework` entry
has nothing more. `POWER` has no word for USB and external power together.

AC-5. **The state of a check.** Given an assembled unit and a check, then
its state is found from the unit's kept `result` entries for that check that
are later than the unit's latest kept `rework` entry (all of them when it has
none):
- with none, `untested`;
- otherwise the latest decides: `unknown` when its state is `unknown`,
  `deferred` when it is `deferred`, and for `passed` and `failed` that word
  only when the entry can establish the check by the table below, else
  `unavailable`.

| Check | Source | Power | Peripherals | Firmware |
|---|---|---|---|---|
| `inspection`, `fit`, `polarity` | `maintainer` | any word of `POWER` | any | not needed |
| `power_up`, `electrical` | `maintainer` | `usb` or `external` | any | not needed |
| `firmware` | `maintainer` or `hil` | `usb` or `external` | `devkit` | present |
| `optical` | `maintainer` | `external` | `devkit` and `panel` | present |

So an older result appended late replaces nothing newer, a newer unreadable
word never shows the older one, a retest replaces the result before it, and
every earlier entry stays in the file. A result changes no other check.
`checks` gives, for each check, how many assembled units of the current
attempt are in each state of `UNIT_CHECK_STATES`; the six numbers of a check
sum to `assembled`. `passing_units` is the number of those units whose seven
checks are all `passed`. The results of a unit that is not `assembled` are
kept or dropped by AC-4 and counted nowhere.

AC-6. **Rework and retests.** `reworked` is the number of kept units of the
current attempt with at least one kept `rework` entry. The tests hold:
- `power_up` `failed`, then a later `passed` without rework: `passed`;
- the same failure appended after the pass with an earlier day: `passed`;
- a unit with seven passed checks and then a rework: seven `untested`,
  `passing_units` 0, `reworked` 1;
- after the rework, new results for three checks: those three by their new
  results and the other four `untested`;
- a result on the rework's day listed before it does not stand, and one
  listed after it does;
- a `deferred` after a `passed`: `deferred`; a `failed` on one unit leaves
  another unit's states as they were, and the two are counted apart.

AC-7. **A pass on USB alone.** The tests hold, for an assembled unit whose
other six checks are established passes:
- `optical` `passed` with `source: maintainer`, `power: usb`, `peripherals:
  [devkit]` and a firmware commit: `optical` is `unavailable`,
  `passing_units` is 0 and `supports.optical_validation` is `false`;
- the same with `power: external` and no `panel`, with `panel` and no
  firmware commit, and with `source: hil` on external power with both
  peripherals: `unavailable` each time;
- a `firmware` result `passed` with `source: hil`, `power: usb`,
  `peripherals: [devkit]` and a firmware commit: `firmware` is `passed`, and `optical` is what it
  was;
- then a later `optical` `passed` with `source: maintainer`,
  `power: external`, `peripherals: [devkit, panel]` and a commit: `passed`,
  `passing_units` 1;
- with an acceptance that names the unit while `optical` is `unavailable`:
  the qualification is `accepted` as written, the conflict
  `acceptance-recorded-without-passing-unit` is listed, and the readiness
  gates `assembled_unit_passes_every_check` and `acceptance_covers_evidence`
  are `open`.
No state of `UNIT_CHECK_STATES` but `passed` counts toward a passing unit, a
`supports` value or a readiness gate.

AC-8. Amended by [570-unit-acceptance-readings](../570-unit-acceptance-readings/spec.md) AC-2: with the `units` section unavailable, `units` is what version 4 gives, unavailable and not filled with `assigned.rig`, and `units-installed-exceed-received` is not listed. **Assignment.** The place of a kept unit is the `to` of its latest
kept `assignment` entry, and `unassigned` with none. No result, rework,
receipt, acceptance or peripheral of a result changes a place. `assigned`
gives the number of kept units of the current attempt at each of `rig`,
`bench`, `storage`, `retired`, `unassigned` and `unknown`, summing to
`registered`. `rig_panel` is whether the assignment of the one unit on the
rig lists `panel`, and `"unknown"` unless exactly one is there. In the
version 5 summary `units.installed` is `assigned.rig` when the section is
available with a current attempt, and otherwise what version 4 gives.
*(agent's call)* `units-installed-exceed-received` keeps the meaning spec 425
gives it and is listed in version 5 exactly when the `installed` that the
version 5 summary carries exceeds its `received`, a `null` side listing
nothing: from `assigned.rig` when that is the `installed`, and never from an
input `installed` that `assigned.rig` replaced. The summary's conflicts then
agree with its own numbers. From `assigned.rig` it is never listed without
`acceptance-units-exceed-counts`, since no more units are on the rig than are
registered. `acceptance-rig-assigned-to-several` is listed when `assigned.rig` exceeds 1.
`acceptance-rig-differs-from-reported-wiring` is listed when
`reported_wiring` is available and its `carrier_attached` is `true` with
`assigned.rig` 0, or `false` with `assigned.rig` at least 1, or
`assigned.rig` is 1 and `rig_panel` and `panel_attached` are both booleans
and differ. A conflict moves no unit and changes no report of wiring. The
tests hold: a unit with a `firmware` pass from the rig's HIL run and no
assignment is `unassigned` with `installed` 0; unit A to `rig`, then A to
`bench` and B to `rig` gives `rig` 1 and `bench` 1; without A's second entry
`rig` is 2 with the first conflict; an older assignment of B appended late
changes nothing; each case of the second conflict, with an `"unknown"`
side listing nothing; and two units assigned to `rig` with one receipt of 1
list `units-installed-exceed-received`, `acceptance-units-exceed-counts` and
the first conflict, while with a receipt of 2 the first conflict is listed
and neither of the other two.

AC-9. **Recorded acceptance.** An acceptance entry is a mapping with
`attempt` (a kept attempt's `id`), `decision`, `by`, `observed` and `units`
(a sequence of unit ids); it is kept and dropped as AC-4 says of a log entry,
the attempt taking the place of the unit. The qualification of the current
attempt comes from its latest kept acceptance entry alone: `not-recorded`
with none; `accepted` when `decision` is `accepted` and `by` is `maintainer`;
`rejected` when `decision` is `rejected` and `by` is `maintainer`; `unknown`
with `unrecognized-value` otherwise. A later `rejected` withdraws an earlier
`accepted`. `accepted_passing` is the number of units that entry names that
are kept assembled units of the current attempt and passing units by AC-5,
and `evidence_after_acceptance` is `true` when a kept log entry of a unit of
the current attempt has a later day than the entry. Both are `0` and `false`
unless the qualification is `accepted`. Two conflicts:
`acceptance-recorded-without-passing-unit` when the qualification is
`accepted` and `accepted_passing` is 0, and
`acceptance-older-than-unit-evidence` when `evidence_after_acceptance` is
`true`. The tests hold: two units passing every check and no acceptance entry
give `not-recorded`; an acceptance `by` any other word gives `unknown`; an
acceptance of a replaced attempt, whose units passed, gives the replacing
attempt `not-recorded`, `registered` 0 and `other_attempts` 2; an acceptance
that names only a unit of another attempt lists the first conflict; a failure
or a rework dated after the acceptance lists the second.

AC-10. **Gates of the public record.** `supports` has three booleans, each
`true` when at least one assembled unit of the current attempt has the named
checks `passed`: `fit_and_polarity` (`fit` and `polarity`),
`electrical_validation` (`power_up` and `electrical`) and
`optical_validation` (`optical`). Given the version 5 summary with
`prototype` and the section available, then
`acceptance-gate-passed-without-unit-result` is listed when one of those
three gates of `prototype` is `passed` while its `supports` value is `false`
or there is no current attempt. No gate changes. A test holds a record whose
`optical_validation` is `passed` over the first case of AC-7.

AC-11. **Version 5 of the summary.** `summarizeV5` returns the keys of
version 4 and `acceptance`, with `version` `5`; for the same input every
other section is deeply equal to that of `summarizeV4`, apart from
`units.installed` (AC-8), `conflicts` and `issues`. The section is
`no-producer` when its input is absent, unavailable with the reason of
`{ ok: false, reason }`, `source-malformed` for a value that is not a
mapping, and otherwise available with exactly `revision` (a label by spec
427 AC-6's pattern, else `unknown`), `other_attempts`, `current`,
`readiness` and `open_gates`. `current` is `null` unless the input's is a
mapping, and then has exactly `registered`, `assembled`, `bare`, `assigned`
(six counts), `rig_panel`, `reworked`, `checks` (the seven keys of
`UNIT_CHECKS`, each with the six counts of `UNIT_CHECK_STATES`),
`passing_units`, `supports` (three booleans, `true` only for the input
`true`), `qualification` (from `QUALIFICATIONS`, else `unknown`),
`accepted_passing`, `evidence_after_acceptance` (`true` only for `true`),
`age_days` and `freshness`. A count that is not an integer from 0 to 999 is
`0` with `unrecognized-value`. A `current` whose counts, once so
sanitized, break a sum of AC-5 or AC-8 (the six counts of a check do not sum
to `assembled`, or the six `assigned` counts do not sum to `registered`) is
not kept *(agent's call)*: the section stays available with its `revision`
and `other_attempts`, `current` is `null`, and one issue is counted under the
section `acceptance` with the code `entry-malformed`, beside the
`unrecognized-value` of each count that was replaced. (`source-malformed` is
a reason of an unavailable section and no issue code; the codes of version 5
are the seven of `ISSUE_CODES`, unchanged.) Everything else in the summary
reads such a `current` as it reads any `current` of `null`:
`units.installed` is what version 4 gives (AC-8), a conflict that reads
`current` is listed only as it is with no current attempt (AC-10), and every
gate is `open` (AC-12). So the summary stays one `readSummaryV5` accepts. A
test holds, for an input whose `registered` is not a count while its
`assigned` counts sum to 2, and for one whose counts are all counts and do
not sum, the available section, the `null` `current`, the one
`entry-malformed` and that `readSummaryV5` accepts the result. The input's
`observed_on`, the latest day
among the kept log entries of the current attempt's units and its kept
acceptance entries, is read and aged as spec 427 AC-11 says of the order's,
with `UNIT_EVIDENCE_FRESH_DAYS` (30) and both sides of the boundary tested;
the day is not carried, and a stale section keeps every count and state. The
input's `issues` join the summary's under the section `acceptance`, as spec
427 AC-11 says. The seven conflicts of AC-3 and AC-8 to AC-10 join those of
version 4, in the order of `CONFLICTS_V5`. `summarizeV5` reads no clock,
writes nothing and never throws but for the `now` of spec 425 AC-2.

AC-12. Amended by [570-unit-acceptance-readings](../570-unit-acceptance-readings/spec.md) AC-3: the sections each gate reads are those of that criterion's table, so `units_identified` reads `acceptance` and `units`, and `unit_records_consistent` reads `acceptance`, `units`, `reported_wiring` and `prototype`. **Readiness gates.** `readiness` has exactly the nine keys of
`READINESS_GATES`, each `met` or `open`, and `open_gates` is the number that
are `open`. A gate is `met` only as follows, and `open` whenever a section it
reads is unavailable or `current` is `null`:
- `receipt_counted`: `units.received` is at least 1;
- `units_identified`: `registered` is at least 1 and neither conflict of
  AC-3 is listed;
- `assembled_unit_passes_every_check`: `passing_units` is at least 1;
- `human_acceptance_recorded`: the qualification is `accepted`;
- `acceptance_covers_evidence`: the qualification is `accepted` and neither
  conflict of AC-9 is listed;
- `unit_records_consistent`: none of the seven conflicts of this spec is
  listed;
- `earlier_gates_passed`: `prototype` is available with `gates_not_passed` 0;
- `supplier_checks_met`: `reconciliation` is available with `open_checks` 0;
- `no_open_action`: `actions` is available, is not truncated and has no
  entry whose state is `open`.
The tests hold a fixture with all nine `met`; that removing the acceptance
entry opens the fourth and fifth and nothing else; that an absent
`reconciliation` input, an unavailable register and a missing public record
each leave their gates `open`; and that no input makes a gate `met` while a
section it reads is unavailable.

AC-13. **Reading version 5.** `readSummaryV5` is to version 5 what
`readSummaryV4` is to version 4: `ok` for the exact shape of AC-11 and AC-12
only (the sums of AC-5 and AC-8, bounded as the opening of this section
says, and `open_gates` included),
`unsupported-version` for versions 1 to 4, never throwing, stripping or
repairing. The four earlier readers refuse version 5 as
`unsupported-version`. `readSummaryV5(summarizeV5(x))` is `ok` for every
fixture of these tests, also after a JSON round trip.

AC-14. Amended by [570-unit-acceptance-readings](../570-unit-acceptance-readings/spec.md) AC-1: the projection carries no day but `current.observed_on`, and the section and the report carry none. **Sensitive input and the bound.** Given fictional registers that
place the canaries of spec 427 AC-14 as every unit `id`, as the value of
every key read, as values of keys not read (`serial`, `note`, `measured`,
`run`, `photo`), as key names at every level, as members of `peripherals`
and `units`, and in `state`, `check`, `event`, `to`, `decision` and `by`,
when the projection, the summary and the report's lines are serialised, then
none contains a canary, and nothing is written to the console or the
standard streams but through `io`. Given a register of `MAX_REGISTER_BYTES`
built of thousands of units, log entries and acceptances, the serialised
version 5 summary is at most `MAX_SUMMARY_BYTES_V5` (12288) bytes. No unit
id, serial, commit, day or measured value is carried in the projection.

AC-15. **The two commands.** `runAcceptanceSummary(argv, io)` takes the flags
of spec 429 AC-15 and writes the version 5 summary, made of the inputs that
command gives `summarizeV4` and of `projectAcceptance` of the same register,
as one line of JSON and a line feed, and returns 0, also when the register
cannot be read: the summary says so. `runReadinessReport(argv, io)` takes
the same flags, makes the same summary and writes the lines of
`renderReadinessReport`; it returns 0 when `open_gates` is 0 and the section
is available, and 1 otherwise. Usage errors (2), a register directory inside
the repository, other failures, messages and the entry-module rule are those
of spec 429 AC-15, held by the same kind of test with a canary as each path.

AC-16. **The report.** `renderReadinessReport(summary)` takes a version 5
summary and returns these lines, in this order, built from the summary alone
and from fixed words:
1. `Repeat-order readiness: revision <label>`, the label being the section's
   `revision`, or `unknown` for an unavailable section;
2. `units: <n> fabricated, <n> assembled, <n> received, <n> identified, <n> on the rig`,
   the numbers being, in this order, `fabricated`, `assembled` and `received`
   of the `units` section, `registered` of the section's `current`, and
   `installed` of the `units` section *(agent's call: the boards counted by
   the assembly and receipt observations come from the units section, as the
   line's order says, and only the identified units from the acceptance
   section; `installed` is `assigned.rig` whenever there is a `current`, by
   AC-8)*. Each is written `unknown` on its own account: when it is `null`,
   when its section is unavailable, and the fourth also when `current` is
   `null`;
3. seven lines, one for each check in the order of `UNIT_CHECKS`:
   `<check>: <n> passed, <n> failed, <n> deferred, <n> untested, <n> unavailable, <n> unknown`;
4. `acceptance: ` followed by `accepted by the maintainer`, `rejected by the maintainer`,
   `not recorded` or `unknown`;
5. nine lines, one for each gate in the order of `READINESS_GATES`:
   `<gate>: met` or `<gate>: open`;
6. `conflicts: none`, or `conflicts: ` and the listed codes of this spec's
   seven, joined by `, `;
7. `result: every recorded gate is met` or `result: <n> of 9 gates open`;
8. `This report orders nothing and qualifies nothing; a repeat order is the maintainer's decision.`
With the section unavailable or `current` `null`, line 2's fourth number
and line 3's numbers are `unknown`, line 4 says `unknown`, and every gate is
`open`; the other numbers of line 2 are still those of the `units` section. The last line is
returned with every result. A test holds the lines of the all-met fixture,
of the first case of AC-7 and of a missing register, to the letter.

AC-17. **No access beyond what is named.** The acceptance module imports
nothing but the summary module and the register module of spec 427; the two
command modules import nothing but the package's own modules, `node:fs`,
`node:path` and `node:url`. A test reads the three new source files and
holds those imports, and that none names `process.env`, `homedir`,
`.local/share`, `child_process`, a function that starts a process (`exec`,
`execSync`, `execFile`, `spawn`, `spawnSync` or `fork`, called), a network
module or `createServer`, a serial device (`/dev/` or `serialport`) or a
function that writes, renames or removes a file. *(agent's call)* The word
`process` alone is not refused; the rule is the one the tests of spec 427
AC-17 and spec 429 hold of their modules (in order-register.test.ts and
supplier-reconciliation.test.ts under tools/hardware-check/test/), with the
same patterns. Each of the two command modules names `process.argv`,
`process.stdout`, `process.stderr` and `process.exitCode` inside its
`if (import.meta.main)` block, as AC-15's entry-module rule asks, and holds
no `process.` before that block; the acceptance module holds no `process.`
at all. The only file read under the register
directory by this spec's code is `register.yaml`, through `loadRegister`,
besides what spec 429's functions read for the same summary. The pull
request changes no file under tools/hil/, tools/scheduler/, agents/ or
.github/, not hardware/status.yaml, and no CI workflow runs either command.

AC-18. **The guide and the checklist.** `hardware/tracking.md` gains a
section `## Unit acceptance` that gives: the three lists with a fictional
example of each; the words of each list of section 4; AC-5's table; the
rules of AC-2 (a unit exists only by its entry), AC-5 and AC-6 (the latest
entry, and rework), AC-8 (only an assignment entry moves a unit, and the
`rig` section of the status record is still updated by hand on physical
confirmation) and AC-9 (only the maintainer's entry is acceptance); what
leaves the register (counts, the words of the lists, booleans, an age) and
that no unit id, serial, commit, day or measurement does; and the two
commands. Its summary section names version 5, `summarizeV5` and
`readSummaryV5`. It also gains a section `## Unit acceptance checklist` of
numbered steps for the person at the bench, in this order: count the boards
that arrived and write a receipt with that count; label each board and write
its `units` entry; one step for each check in the order of `UNIT_CHECKS`,
naming the check's word in backticks and the setup AC-5's table asks of it;
write a `rework` entry before retesting a reworked board; write an
`assignment` entry when a board is moved, and update the status record's
`rig` section only after seeing the wiring; write an acceptance entry only
as the maintainer's own decision; run the readiness report. The checklist
holds these four sentences, each on one line:
- `Never connect USB and external J4 power at the same time.`
- `A pass on USB alone is not an optical result.`
- `Stop at the first failed step and record it.`
- `The tools read the register; they flash, reset, order and accept nothing.`
A test reads the checklist section and holds the seven check words in
backticks in list order, each in its own numbered step, and the four
sentences. The `hardware-check/` entry of `tools/README.md` and the
package's `description` name the unit acceptance reader and its two commands.

## 4. Interfaces and files

*(agent's call)* The code stays in `tools/hardware-check/`, beside the
register reader and the summary it extends. Version 5 gets its own two
functions, as each earlier version did, so no earlier reader is handed a
shape it was not written for. The checklist is a section of the tracking
guide and not a new file, since the test of hardware/ (spec 119) holds which
files that directory has.

Files the implementation adds or changes:

- `tools/hardware-check/src/evidence-summary.ts`: the exports below; its
  existing exports do not change and it still imports nothing.
- `tools/hardware-check/src/unit-acceptance.ts` (new): `projectAcceptance`.
- `tools/hardware-check/src/acceptance-summary.ts` (new):
  `runAcceptanceSummary`.
- `tools/hardware-check/src/readiness-report.ts` (new):
  `renderReadinessReport` and `runReadinessReport`.
- `tools/hardware-check/test/unit-acceptance.test.ts`,
  `tools/hardware-check/test/evidence-summary-v5.test.ts` and
  `tools/hardware-check/test/acceptance-commands.test.ts` (new), with
  builders of fictional units, logs and acceptances in
  `tools/hardware-check/test/fixtures/units.ts` (new).
- `tools/hardware-check/package.json`: the description (AC-18).
- `tools/README.md` and `hardware/tracking.md` (AC-18).

```ts
// tools/hardware-check/src/evidence-summary.ts, added
export const VERSION_5 = 5;
export const MAX_SUMMARY_BYTES_V5 = 12288;
export const UNIT_EVIDENCE_FRESH_DAYS = 30;
export const UNIT_KINDS = ["assembled", "bare"] as const;
export const UNIT_EVENTS = ["result", "rework", "assignment"] as const;
export const UNIT_CHECKS = ["inspection", "fit", "polarity", "power_up", "electrical", "firmware", "optical"] as const;
export const RESULT_STATES = ["passed", "failed", "deferred"] as const;
export const UNIT_CHECK_STATES = ["passed", "failed", "deferred", "untested", "unavailable", "unknown"] as const;
export const RESULT_SOURCES = ["maintainer", "hil"] as const;
export const POWER = ["none", "usb", "external"] as const;
export const PERIPHERALS = ["devkit", "panel"] as const;
export const PLACES = ["rig", "bench", "storage", "retired"] as const;
export const ACCEPTANCE_DECISIONS = ["accepted", "rejected"] as const;
export const QUALIFICATIONS = ["accepted", "rejected", "not-recorded", "unknown"] as const;
export const READINESS_GATES = [
  "receipt_counted", "units_identified", "assembled_unit_passes_every_check",
  "human_acceptance_recorded", "acceptance_covers_evidence", "unit_records_consistent",
  "earlier_gates_passed", "supplier_checks_met", "no_open_action",
] as const;
export const READINESS_STATES = ["met", "open"] as const;
export const CONFLICTS_V5 = [
  ...CONFLICTS_V4,
  "acceptance-units-exceed-counts", "acceptance-units-without-receipt",
  "acceptance-rig-assigned-to-several", "acceptance-rig-differs-from-reported-wiring",
  "acceptance-recorded-without-passing-unit", "acceptance-older-than-unit-evidence",
  "acceptance-gate-passed-without-unit-result",
] as const;
export const ISSUE_SECTIONS_V5 = [...ISSUE_SECTIONS_V4, "acceptance"] as const;

export type AcceptanceInput =
  | { ok: true; value: unknown }   // { revision, other_attempts, current, issues }
  | { ok: false; reason: "source-missing" | "source-unreadable" | "source-malformed" };

export interface SummaryInputV5 extends SummaryInputV4 { acceptance?: AcceptanceInput }
export function summarizeV5(input: SummaryInputV5): HardwareEvidenceSummaryV5;
export function readSummaryV5(value: unknown):
  | { ok: true; summary: HardwareEvidenceSummaryV5 }
  | { ok: false; reason: "not-an-object" | "unsupported-version" | "invalid" };

// tools/hardware-check/src/unit-acceptance.ts
export function projectAcceptance(register: RegisterInput, record: RecordInput | undefined, now: Date): AcceptanceInput;

// tools/hardware-check/src/acceptance-summary.ts and readiness-report.ts
export function runAcceptanceSummary(argv: string[], io: CommandIo): number;
export function renderReadinessReport(summary: HardwareEvidenceSummaryV5): string[];
export function runReadinessReport(argv: string[], io: CommandIo): number;
```

`HardwareEvidenceSummaryV5` and its `Acceptance` section are exported and
written from AC-11 and AC-12. For a readable register the projection is
`{ ok: true, value: { revision, other_attempts, current, issues } }`, where
`revision` is the label `projectRegister` gives the order, `current` is
`null` with no current attempt and otherwise the keys of AC-11's `current`
with `observed_on` in place of `age_days` and `freshness`, and `issues` is a
sequence of `{ code, count }`. In a register, `kind` uses the words of
`UNIT_KINDS`, `event` of `UNIT_EVENTS`, `check` of `UNIT_CHECKS`, `state` of
`RESULT_STATES`, `source` of `RESULT_SOURCES`, `power` of `POWER`,
`peripherals` of `PERIPHERALS`, `to` of `PLACES` and `decision` of
`ACCEPTANCE_DECISIONS`; `by` is `maintainer`.

Bounds of version 5 beyond those of version 4: `version` is 5; `open_gates`
is at most 9; `conflicts` has at most 18 members and `issues` at most 63;
the serialised summary is at most `MAX_SUMMARY_BYTES_V5` bytes, where
versions 1 to 4 keep `MAX_SUMMARY_BYTES`.

Sensitive paths: none. The implementation changes no file under a sensitive
path and no CI workflow.

Tests that pin what changes: the searches of the test files for spec 425 and
its AC-18, for specs 427 to 429, for the summary module's file name, the
tracking guide, the tools README and the package's name found none that
needs a change. The tests of specs 425 and 427 on `main`, and those specs
428 and 429 ask for, pin that the summary module imports nothing, the import
list of the register module (which this spec does not change), versions 1 to
4 and their readers, all of which hold because version 5 is added beside
version 4; the test of hardware/ (spec 119) pins that directory's files,
which do not change, and reads no section of the tracking guide. This build
starts after spec 429's (issue #1200) is merged, so that `summarizeV4`,
`readSummaryV4`, `CONFLICTS_V4`, `ISSUE_SECTIONS_V4`, `SummaryInputV4` and
`resolveCurrentAttempt` exist.

## 5. Design notes (agent's calls)

- **Why the attempt is the subject.** Everything else in the summary
  describes the current attempt, the counts a unit is checked against are an
  attempt's, and design section 3 lets a replacement inherit nothing. The
  revision is reached through the attempt's package. Units of other attempts
  are counted once, so that they are not silently missing.
- **Why one log for results, rework and assignments.** Rework and a retest
  often happen on one day. In one list the order of writing settles which
  came first; in two lists it could not.
- **Why rework clears every check.** A soldered board is not the board that
  was inspected. Keeping some results would need a rule for which, and a
  wrong one would show a pass for a board nobody tested.
- **Why `unavailable` and not `failed` for a result its setup cannot show.**
  The board did not fail; the check was not made. Design section 2: a HIL
  run cannot establish optical output, polarity or fit, and an unavailable
  physical check is never converted into a pass.
- **Why an acceptance the tests do not support still reads `accepted`.** The
  decision is a person's and the tool does not overrule it (design section
  3). It lists the conflict and keeps the readiness gates open, as spec 427
  does for a gate without evidence.
- **Why a second unit on the rig is a conflict and not a move.** Taking the
  first unit off because another was assigned would be an inferred change of
  wiring. The maintainer writes where the first one went.
- **Why a `current` whose counts do not sum is dropped and the section
  kept.** Its `revision` and `other_attempts` are still sound, and an
  unavailable section would say that the register could not be read, which
  is not what happened. `entry-malformed` is the code spec 427 gives to what
  is dropped whole, and it tells this case from a single replaced count.
- **Why `units-installed-exceed-received` follows version 5's own
  `installed`.** The conflict is spec 425's statement about two numbers of
  the summary. Computed on a number the summary no longer shows, it could
  be listed beside numbers that do not conflict, or missing beside numbers
  that do.
- **Why the report reads the summary alone.** What it prints can then hold
  nothing the summary's allowlist does not.
- **Why a larger bound for version 5.** Version 4 may fill its 8192 bytes;
  the new section, seven conflict codes and seven issue entries fit in the
  4096 added.

## 6. Verification

- AC-1 to AC-10 and AC-14 are held by `unit-acceptance.test.ts`, AC-11 to
  AC-13 by `evidence-summary-v5.test.ts`, AC-15 and AC-16 by
  `acceptance-commands.test.ts`, all under tools/hardware-check/test/ and run
  by `pnpm test` (CI's required `test` check), with fixed `now` values and
  fictional registers in temporary directories that they remove.
- AC-17's import and absence test and AC-18's test of the checklist are in
  `unit-acceptance.test.ts`. The review also reads the three new source
  files for an environment read, a home directory, a device or a write, and
  checks the list of changed files it is handed against the directories
  AC-17 names.
- The test files of specs 425 and 427 to 429 pass unchanged; the review
  checks that the pull request's list of changed files does not hold them.
- The types are checked by `pnpm -F @panelator/hardware-check typecheck`, an
  existing step of CI's `node-e2e` job.
- The rest of AC-18 is checked by the review, by reading the guide, the tools
  README and the package description at the pull request's head, and by
  checking that every example in the guide is fictional.
- The implement stage runs `pnpm test:affected`, which chooses the whole
  suite for this diff (it changes a package.json and a file under hardware/),
  and reports its output in the pull request's description. It runs neither
  command against the maintainer's directory.

## 7. Open decisions

None.
