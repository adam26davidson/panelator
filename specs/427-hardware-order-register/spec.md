# 427. A private order register, read locally into a sanitized summary

Status: written 2026-12-24 from the hardware-lifecycle design for issue #1197
(its planned child `hardware-order-register`). Amends
[spec 425](../425-hardware-evidence-summary/spec.md) AC-15 and AC-18, which
carry its marks; spec 425 is built.
Class: tooling. Domain: automation.
Parent: docs/designs/hardware-lifecycle.md
Derives from: [hardware lifecycle](../../docs/designs/hardware-lifecycle.md)
sections 2 (source, subject and time of an observation; supersession), 3
(revisions, packages, attempts, independent job observations, actions,
receipts), 4 (the private register, the trusted local reader, canaries, the
restore test) and 5 (each producer exercises its summary in a fixture and
updates the tracking guide);
[spec 425](../425-hardware-evidence-summary/spec.md) (the summary, its
allowlist, its freshness rules and its version rule).

## 1. Goal

The maintainer keeps order numbers, payments, shipping and correspondence in a
private directory on the ordering host (`hardware/tracking.md`). Agents, the
console and reminders need to know far less: which attempt is current, whether
it replaced another, what was separately observed of fabrication, assembly and
shipment, which evidence is held, which actions are open and how many boards
arrived. This spec gives the private directory one structured file, a reader
that turns it into that much and no more, and a drill that checks a restored
copy.

- **One file, read only.** The reader opens `register.yaml` in a directory its
  caller names and nothing else there. It writes nothing. Whatever else the
  maintainer keeps in the directory stays as it is and is never listed.
- **A model that keeps things apart.** A package (revision and hashes) is
  separate from each submission attempt; an attempt may replace another; each
  attempt has its own dated observations of its disposition, the
  manufacturer's batch label, fabrication, assembly and shipment, its own
  evidence and its own receipts. Nothing passes from one attempt to its
  replacement.
- **Version 2 of the shared summary.** Version 1 has no place for an order.
  Version 2 is version 1 with one more section, `order`, and with `actions`
  and `units` filled from the register. Version 1, `summarize` and
  `readSummary` stay as they are, to the byte.
- **Built by lists, twice.** The projection reads only named keys and maps
  every word through a fixed list; the summary function then rebuilds the
  projection field by field, as spec 425 does. No identifier, hash, date, free
  text or key name of the register can reach a summary, a log or an error.
- **A restore drill.** A command compares the register directory with a
  restored copy and says, in fixed words and counts, whether they match, and
  always that this verified no off-host copy.

## 2. Out of scope

- Real order data. The implementation and its tests read no file of the
  maintainer's directory; every fixture is fictional and is written to a
  temporary directory by the test. *(agent's call)* This spec was written
  without reading that directory, since design section 4 keeps its text from
  agents; compatibility with what it holds today is by construction (AC-1,
  AC-2), not by inspection.
- Credentials, a supplier's site, interface or export, cloud sync and any
  off-host backup destination (design section 4: each needs separate
  approval). The drill checks a local restore and says so.
- Writing the register. The maintainer edits the file by hand; no tool of this
  spec appends to it, reformats it or migrates it.
- Calling the reader from the scheduler, a stage, an event, a notification or
  the console, and the reader's place in the scheduler's configuration:
  `hardware-action-reminders` and `hardware-delivery-console`. This spec adds
  a library, two commands and their tests.
- Due dates. An action's `due_on` may be written in the register and is never
  read here: `hardware-action-reminders` defines what a due day means, its
  zone and its resolution, and adds what it projects by the version rule.
- Comparing a BOM, placements, counts of placed parts or an engineering report
  with the package (`hardware-supplier-reconciliation`), and units, serials,
  rig assignment, per-unit results and the `installed` count
  (`hardware-unit-acceptance`, which extends the register by AC-2's rule).
- Any change to version 1 of the summary, to `summarize`, `readSummary`, the
  public record's reader or hardware/status.yaml, and to the rig paragraph of
  spec 426: its caller makes a version 1 summary, which is unchanged.
- Payment. A payment or refund observation may be written in the register
  (aspect `payment`) and is skipped: design section 4's summary holds no
  payment state.

## 3. Acceptance criteria

The functions, types, lists and constants named here are those of section 4.
"The register" is the text of one `register.yaml`; "the projection" is the
value `projectRegister` returns; "the summary" is the value `summarizeV2`
returns. Every test passes its own `now` and builds its register in a
temporary directory it removes; none reads the system clock, the home
directory or an environment variable.

AC-1. **The one file, and missing access.** Given a directory path, when
`loadRegister` is called, then it reads the file `register.yaml` directly in
that directory and returns `parseRegister` of its text. It returns
`{ ok: false, reason: "source-missing" }` when the directory or the file does
not exist, `{ ok: false, reason: "source-unreadable" }` when the file is not a
regular file (a directory or a symbolic link included) or cannot be read, and
`{ ok: false, reason: "source-malformed" }`, without reading it, when it is
longer than `MAX_REGISTER_BYTES` (1048576). It lists no directory, opens no
other file, follows no link, writes nothing and throws nothing. A test puts
other files, named and filled with canaries, beside the register and holds
that the result is the same without them.

AC-2. **The format and its compatibility.** `parseRegister(text)` returns
`{ ok: true, value }` for text that parses as one YAML document and
`source-malformed` otherwise, with no parser message. The projection of a
value is `source-malformed` unless the value is a mapping with `schema`
`panelator-hardware-register` and `version` `1`. The lists read are
`packages`, `attempts`, `observations`, `evidence`, `actions` and `receipts`;
an absent list is empty, and one that is not a sequence is empty with an
`unrecognized-value` issue. Every key not named in AC-3 to AC-8, at the top
level or in an entry, is skipped without an issue and without being read:
the register is the place for the order number, the price, the note and the
due date. So the rule for a later child: a new key or a new list needs no new
version and breaks no earlier reader; a change to the meaning of a key that
is read takes a new `version`, and the reader keeps reading every earlier
one. A test holds a version 1 fixture carrying keys and lists this spec does
not name and gets the same projection as without them.

AC-3. **Packages and attempts.** A package entry is a mapping with `id`,
`revision`, `design_commit` and `gerber_sha256`; an attempt entry is a mapping
with `id`, `package` and optionally `replaces`. An `id` is a string of 1 to 64
characters. An entry that is not a mapping, has no valid `id` or repeats the
`id` of an earlier entry of its list is dropped with `entry-malformed`. An
attempt whose `package` names no kept package is kept, with
`unrecognized-value`. A `replaces` that names the attempt itself or no kept
attempt is not followed, with `unrecognized-value`. **The current attempt** is
the last kept attempt, in the list's order, that no kept attempt replaces;
with none there is no current attempt. `attempts` is the number of kept
attempts and `replaced` the number that another kept attempt replaces, each at
most 99 (99 for more).

AC-4. **Observations.** An observation entry is a mapping with `attempt` (a
kept attempt's `id`), `aspect` (from `ASPECTS`), `state`, `observed` and, for
`fabrication` and `assembly`, optionally `count`. `observed` is the time the
observer saw the state, at the precision it was written: a day or an instant
in the forms of spec 425 AC-5; the day used is the value's first ten
characters. An entry is dropped with `entry-malformed` when it is not a
mapping or its `attempt` or `aspect` is not valid, with `time-malformed` when
`observed` is absent or not valid, and with `time-in-future` when its day is
two or more days after the UTC date of `now`. An entry whose `aspect` is
`payment` is skipped without an issue. A kept entry whose `state` is not in
its aspect's list stands as `unknown`, with `unrecognized-value`; a `count`
that is not an integer from 0 to 999 is `null`, with `unrecognized-value`.
**The state of an aspect for an attempt** is that of the kept observation of
that attempt and aspect with the latest day and, among those of that day, the
one listed last; with none it is `unknown`. So an older observation appended
late replaces nothing newer, a newer observation whose word cannot be read
shows `unknown` and never the older word, and every earlier observation stays
in the file as history.

AC-5. **Nothing is inherited and nothing is assumed.** Given the current
attempt, then its `disposition`, `batch_label`, `fabrication`, `assembly`,
`shipment` and each kind of `evidence` come only from entries that name that
attempt. The tests hold:
- a cancelled attempt with completed fabrication, a held final engineering
  report and a receipt, replaced by a second attempt with no entries: the
  current attempt's five states and five kinds of evidence are all `unknown`,
  `replaces_earlier` is `true`, `attempts` is 2, `replaced` is 1 and the
  summary's `received` is `null`;
- an attempt whose `disposition` becomes `on-hold`, `under-investigation` or
  `cancelled`: its `fabrication`, `assembly` and `shipment` keep the states of
  their own latest observations, and no receipt or unit count changes;
- an attempt with a `batch-label` observation of `in-production` and no
  `fabrication` observation: `fabrication` is `unknown`, and the same for
  `assembly`;
- `fabrication` `completed` with `assembly` `in-production`, and the reverse,
  each shown as observed.

AC-6. **Package identity.** Given the current attempt and the public record
handed to `projectRegister`, then `package` is `matches-record` when the
attempt's package and the record's `prototype` both hold a `revision` matching
`^[A-Z][0-9]{1,2}$`, a `design_commit` of 40 lowercase hexadecimal digits and
a `gerber_sha256` of 64, and the three are equal; `differs-from-record` when
both hold three valid values and any differs; and `unknown` in every other
case (no package, a missing or malformed value on either side, an unavailable
record). `revision` is the package's valid revision, else `unknown`. Two
attempts may name one package or two; a package entry is never changed by an
attempt. No hash is carried in the projection.

AC-7. **Evidence, the unavailable included.** An evidence entry is a mapping
with `attempt`, `kind` (from `EVIDENCE_KINDS`), `state` and `observed`, kept,
dropped and chosen as AC-4 says of an observation, the kind taking the place
of the aspect. Its state is `held` (the item is in the maintainer's hands),
`pending` (expected, not yet issued) or `unavailable` (it cannot be obtained);
a kind with no kept entry for the current attempt is `unknown`. None of the
four is a pass: the projection changes no gate.

AC-8. Amended by [428-hardware-action-reminders](../428-hardware-action-reminders/spec.md) AC-2: the version 3 projection, `projectRegisterV3`, also reads an action's `due_on`, `attempt` and `reminder`, while `projectRegister` reads what this criterion says.
**Actions.** An action entry is a mapping; its `category`, `owner` and
`state` are handed on and every other key (`next`, `due_on`, `resolution`,
`attempt` among them) is not read. The projection lists the actions of every
attempt, first those whose `state` is not `resolved`, then the resolved ones,
each group in the register's order, so that the summary's limit of 16 drops
resolved actions before open ones. An entry that is not a mapping is dropped
with `entry-malformed`.

AC-9. **Receipts and unit counts.** A receipt entry is a mapping with
`attempt` and `boards`, the number of boards counted on arrival, assembled
ones included, an integer from 0 to 999; any other entry is dropped with
`entry-malformed`. For the current attempt, `fabricated` and `assembled` are
the `count` of the observation that gives its `fabrication` and its `assembly`
state (`null` when there is none or it has no count), `received` is the sum of
`boards` over its kept receipts (`null` with no kept receipt, never `0`; 999
for more) and `installed` is `null`. With no current attempt all four are
`null`. A planned or ordered quantity is never read. The tests hold: five
fabricated with two assembled and receipts of 2 and 3 give `received` 5, no
conflict and no field equal to 7; a further receipt of 2 gives `received` 7
and the conflict `units-exceed-fabricated` of spec 425 AC-11.

AC-10. **Version 2 of the summary.** Given any input, when `summarizeV2`
returns, then the summary has exactly the keys `schema`, `version`,
`generated_at`, `reported_wiring`, `host_observation`, `prototype`, `actions`,
`units`, `order`, `conflicts` and `issues`, with `version` `2`. For the same
`now`, `record` and `host_observations`, its `generated_at`,
`reported_wiring`, `host_observation` and `prototype` are deeply equal to
those of `summarize`. Its `actions`, `units` and `order` come from `register`
alone: absent, all three are `no-producer`; `{ ok: false, reason }`, all three
are unavailable with that reason; a value that is not a mapping, all three are
`source-malformed`; in a mapping, a section whose key is absent is
`source-missing` and one whose value has the wrong type (a sequence for
`actions`, a mapping for `units` and `order`) is `source-malformed`, each
independently. Available `actions` and `units` are built as spec 425 AC-10 and
AC-11 say. `summarizeV2` never throws but for the `now` of spec 425 AC-2,
writes nothing and reads no clock.

AC-11. Amended by [563-order-register-readings](../563-order-register-readings/spec.md) AC-1: a `current` whose `observed_on` is `null` has `age_days` `null` and `freshness` `unknown` with no issue under section `order`, while an absent `observed_on` is `field-missing`.
**The order section.** Given `order` as a mapping, then the section is
available with `revision` (a label matching AC-6's pattern, else `unknown`),
`attempts` and `replaced` (integers from 0 to 99, else `0` with
`unrecognized-value`) and `current`, which is `null` unless the input's is a
mapping. `current` has `disposition`, `batch_label`, `fabrication`,
`assembly`, `shipment` (each from its list, else `unknown`),
`replaces_earlier` (`true` only for the input `true`), `package` (from
`PACKAGE_MATCHES`, else `unknown`), `evidence` (exactly the five keys of
`EVIDENCE_KINDS`, each from `EVIDENCE_STATES`, else `unknown`), `age_days` and
`freshness`. The input's `observed_on`, the latest day among the current
attempt's kept observations and evidence, is read as a day by spec 425 AC-5
and aged by AC-6's rule there, `current` while at most
`ORDER_OBSERVATION_FRESH_DAYS` (14) and `stale` above it, with both sides of
the boundary tested; the day itself is not carried. The input's `issues`, a
sequence of `{ code, count }`, joins the summary's issues under the section
`order`, each code from `ISSUE_CODES` and each count from 1 to 999; anything
else in it is dropped. *(agent's call)* So the one time that leaves the
register is an age in whole days of the maintainer's latest look at the
current attempt, the kind of date the public record already publishes as
`checked_on`; design section 4 lists ages among what the summary may hold. No
order, payment, shipment, receipt or due date is read at all.

AC-12. **Conflicts.** Given a summary, then `conflicts` holds each code of
`CONFLICTS_V2` at most once, in that list's order. The seven codes of version
1 are listed as spec 425 says. `order-package-differs-from-record` is listed
when `current.package` is `differs-from-record`.
`order-gate-passed-without-evidence` is listed when `prototype` and `order`
are available, `current` is not `null` and one of these gates is `passed`
while its evidence is not `held`: `local_design_checks` with `local_package`,
`selected_bom_match` with `selected_bom`, `placement_preview` with
`placement_preview`, `final_assembly_report` with `final_engineering_report`.
A conflict changes no gate and no state. A test holds the replacement case: a
record whose `final_assembly_report` is `passed`, taken from a cancelled
attempt's report, and a replacing attempt without one lists the conflict.

AC-13. Amended by [428-hardware-action-reminders](../428-hardware-action-reminders/spec.md) AC-4: version 3 of the summary exists beside versions 1 and 2, made by `summarizeV3` and read by `readSummaryV3`, while `readSummaryV2` stays the reader of version 2 alone.
**Reading version 2, and the version rule.** `readSummaryV2` is to
version 2 what `readSummary` is to version 1 (spec 425 AC-15): `ok` only for
the exact shape of AC-10 to AC-12, `unsupported-version` for an object with
the right `schema` and another `version` (`1` included), `not-an-object` and
`invalid` as there, never throwing, stripping or repairing, and returning no
part of a refused value. `readSummary` still refuses version 2 as
`unsupported-version`, and its tests are unchanged.
`readSummaryV2(summarizeV2(x))` is `ok` for every fixture of these tests, also
after a JSON round trip. The version rule holds for version 2 as for version
1, and version 1 is what a caller without the register gets.

AC-14. **Sensitive input and the bound.** Given fictional registers that place
the canaries of spec 425 AC-14, with a 40-digit and a 64-digit hexadecimal
canary, as every `id`, as the value of every key read, as values of keys not
read (`order_ref`, `note`, `cost`, `due_on`, `tracking`), as key names at
every level, as extra lists and in `state`, `aspect` and `kind`, when the
projection and the summary are serialised with `JSON.stringify`, then neither
contains a canary, and nothing is written to the console or the standard
streams. The same holds for canaries in text that is not valid YAML, in a
register of another `schema` or `version`, and in the names and contents of
the other files of AC-1. Given a register of `MAX_REGISTER_BYTES` built of
thousands of attempts, observations, actions and receipts, the serialised
summary is at most `MAX_SUMMARY_BYTES` (8192) bytes.

AC-15. **The summary command.** `runRegisterSummary(argv, io)` with
`--register <dir>` writes the version 2 summary of the public record of the
command's own repository and the projection of that directory's register, as
one line of JSON and a line feed, through `io.out`, and returns 0. It returns
0 also when the register is missing, unreadable or malformed: the summary then
says so, and its `reported_wiring` and `prototype` are as without a register.
It returns 2, with one fixed message through `io.err`, for an unknown flag, a
missing value, no `--register` and a directory that lies inside the command's
own repository, and 1 with another fixed message for any other failure. No
message carries a path, a file name or an exception's text; a test runs each
failure with a canary as the directory's name and holds that neither stream
has it. There is no default directory. The module calls
`runRegisterSummary` with the process's arguments and streams only when it is
the process's entry module.

AC-16. **The restore drill.** `runRegisterDrill(argv, io)` with
`--register <dir>` and `--restored <dir>` walks both trees without following
links, compares the relative paths, sizes and SHA-256 digests of their regular
files and the projections of their two registers, writes nothing to either
tree, and prints through `io.out` exactly these five lines:
1. `Register restore drill: local copy only`;
2. `files: <n> compared, <n> matching, <n> differing, <n> missing from the restore, <n> extra in the restore, <n> unsupported`,
   where an entry that is neither a regular file nor a directory is
   unsupported, and every count stops at `DRILL_MAX_FILES` (10000);
3. `register: ` followed by `same projection`, `different projection` or
   `not readable`;
4. `result: restore matches` or `result: restore does not match`;
5. `off-host protection: not verified by this drill; a copy on the same host is not a backup`.
It returns 0 with `restore matches` only when at least one file was compared,
all compared files match, nothing is missing, extra or unsupported, the limit
was not reached, the original register reads `ok` and both projections are
deeply equal; otherwise 1 with `restore does not match`. It returns 2 with a
fixed message for a usage error and when the two directories are the same or
one lies inside the other. The fifth line is printed with every result. The
tests build a fictional register tree with canary file names and contents,
restore it with a recursive copy, and hold a match; then a changed byte, a
removed file, an added file, a symbolic link, a truncated register and an
empty restore each fail with the counts expected, and no output of any case
holds a canary or a path.

AC-17. Amended by [563-order-register-readings](../563-order-register-readings/spec.md) AC-3: `a process` is a process started, and each command module names `process.argv`, `process.stdout`, `process.stderr` and `process.exitCode` only after its entry guard, while the projection module names no `process`.
**No access beyond the two directories.** The projection module imports
nothing but the summary module, `yaml` and `node:fs`; the two command modules
import nothing but the package's own modules, `node:fs`, `node:path`,
`node:url` and `node:crypto`. A test reads the three new source files and
holds those imports, and that none names `process.env`, `homedir`,
`.local/share`, a process, a socket or a function that writes, renames or
removes a file. The pull request changes no file under tools/hil/,
tools/scheduler/, agents/ or .github/, not hardware/status.yaml, and no CI
workflow runs either command.

AC-18. **The guides.** `hardware/tracking.md` gains a section on the private
register that gives: the file's name and that the reader opens nothing else in
the directory; the format, with a fictional example of each list; the words of
each list of section 4; the rules of AC-2 (what is skipped, how the format
grows), AC-3 (the current attempt), AC-4 (the latest day, then the last
listed) and AC-5; which values leave the register and that no date, hash,
identifier or free text does; the two commands; and the drill as numbered
steps (stop editing, make the backup as the real one is made, restore into a
new directory outside any repository, run the drill, remove the restored copy,
note the drill privately). It says that no off-host destination is approved by
this spec, that one needs the maintainer's approval through the access
process, and that until then the drill's last line is the register's true
state. The guide's summary section names version 2, `summarizeV2` and
`readSummaryV2`. The `hardware-check/` entry of `tools/README.md` and the
package's `description` name the register's reader and the two commands.

## 4. Interfaces and files

> Amended by [563-order-register-readings](../563-order-register-readings/spec.md) AC-2: the projection's `current.observed_on` is a day of ten characters, or `null` when the current attempt has no kept observation or evidence entry.

*(agent's call)* The code stays in `tools/hardware-check/`, beside the
summary it fills: the package is not a sensitive path, CI already type-checks
it, and `yaml` is already its dependency. The register is YAML because the
maintainer writes it by hand and the public record is YAML. Version 2 gets its
own two functions and leaves `summarize` and `readSummary` alone, so every
reader written for version 1, the rig paragraph of spec 426 included, is
handed what it was written for (spec 425 AC-15: a reader accepts only the
versions it was written for).

Files the implementation adds or changes:

- `tools/hardware-check/src/evidence-summary.ts`: the exports below. Its
  existing exports, and what they return, do not change, and it still imports
  nothing.
- `tools/hardware-check/src/order-register.ts` (new): `MAX_REGISTER_BYTES`,
  `REGISTER_SCHEMA`, `REGISTER_VERSION`, `parseRegister`, `loadRegister` and
  `projectRegister`.
- `tools/hardware-check/src/register-summary.ts` (new): `runRegisterSummary`
  (AC-15).
- `tools/hardware-check/src/register-drill.ts` (new): `DRILL_MAX_FILES` and
  `runRegisterDrill` (AC-16).
- `tools/hardware-check/test/order-register.test.ts`,
  `tools/hardware-check/test/evidence-summary-v2.test.ts`,
  `tools/hardware-check/test/register-summary.test.ts` and
  `tools/hardware-check/test/register-drill.test.ts` (new), with builders of
  fictional registers under `tools/hardware-check/test/fixtures/`.
- `tools/hardware-check/package.json`: the description (AC-18).
- `tools/README.md` and `hardware/tracking.md` (AC-18).

```ts
// tools/hardware-check/src/evidence-summary.ts, added
export const VERSION_2 = 2;
export const ORDER_OBSERVATION_FRESH_DAYS = 14;
export const ASPECTS = ["disposition", "batch-label", "fabrication", "assembly", "shipment"] as const;
export const DISPOSITIONS = ["submitted", "on-hold", "under-investigation", "cancelled", "completed", "unknown"] as const;
export const BATCH_LABELS = ["awaiting-review", "in-production", "shipped", "delivered", "cancelled", "unknown"] as const;
export const JOB_STATES = ["not-ordered", "not-started", "data-preparation", "review", "in-production", "completed", "on-hold", "cancelled", "unknown"] as const;
export const SHIPMENT_STATES = ["not-shipped", "in-transit", "delivered", "returned", "unknown"] as const;
export const EVIDENCE_KINDS = ["local_package", "submission_receipt", "selected_bom", "placement_preview", "final_engineering_report"] as const;
export const EVIDENCE_STATES = ["held", "pending", "unavailable", "unknown"] as const;
export const PACKAGE_MATCHES = ["matches-record", "differs-from-record", "unknown"] as const;
export const CONFLICTS_V2 = [...CONFLICTS, "order-package-differs-from-record", "order-gate-passed-without-evidence"] as const;
export const ISSUE_SECTIONS_V2 = [...ISSUE_SECTIONS, "order"] as const;

export type RegisterInput =
  | { ok: true; value: unknown }   // { actions, units, order }
  | { ok: false; reason: "source-missing" | "source-unreadable" | "source-malformed" };

export interface SummaryInputV2 {
  now: Date;
  record?: RecordInput;
  host_observations?: unknown;
  register?: RegisterInput;        // absent: no producer
}

export function summarizeV2(input: SummaryInputV2): HardwareEvidenceSummaryV2;
export function readSummaryV2(value: unknown):
  | { ok: true; summary: HardwareEvidenceSummaryV2 }
  | { ok: false; reason: "not-an-object" | "unsupported-version" | "invalid" };

// tools/hardware-check/src/order-register.ts
export function parseRegister(text: string): RegisterInput;      // the parsed document
export function loadRegister(dir: string): RegisterInput;
export function projectRegister(register: RegisterInput, record: RecordInput | undefined, now: Date): RegisterInput;

// the two commands
export interface CommandIo { out(text: string): void; err(text: string): void; now(): Date }
export function runRegisterSummary(argv: string[], io: CommandIo): number;
export function runRegisterDrill(argv: string[], io: CommandIo): number;
```

`HardwareEvidenceSummaryV2` and its `Order` section are exported and written
from AC-10 to AC-12; `HardwareEvidenceSummary` stays the type of version 1.
The projection `projectRegister` returns for a readable register is
`{ ok: true, value: { actions, units, order } }`, where `actions` is a
sequence of `{ category, owner, state }`, `units` is
`{ fabricated, assembled, received, installed }` and `order` is
`{ revision, attempts, replaced, current, issues }` with `current` either
`null` or `{ disposition, batch_label, fabrication, assembly, shipment,
replaces_earlier, package, evidence, observed_on }`; an unreadable register is
handed on with its reason. The words a register may use for a `state` are
those of the list of its aspect (`disposition`: `DISPOSITIONS`; `batch-label`:
`BATCH_LABELS`; `fabrication` and `assembly`: `JOB_STATES`; `shipment`:
`SHIPMENT_STATES`) and, for evidence, of `EVIDENCE_STATES`, in each case
without `unknown`, which a register writes by leaving the entry out.

Bounds of version 2 beyond those of version 1: `version` is 2; `attempts` and
`replaced` are at most 99; `conflicts` has at most 9 members and `issues` at
most 49.

Sensitive paths: none. The implementation changes no file under a sensitive
path and no CI workflow.

Tests that pin what changes: the searches of the test files for spec 425 and
its AC-15 and AC-18, for the summary module's file name and exports, for the
package's name, the tracking guide and the tools README found none that needs
a change. The two test files of spec 425 pin version 1, its key set, that
`readSummary` refuses version 2, and the imports of its two source files, all
of which hold after the change; the scheduler's workspace-config test and the
HIL workflows test pin the package's tsconfig, its typecheck script and CI's
steps, which do not change.

## 5. Design notes (agent's calls)

- **Why one file, and why a plain state file of dated entries.** The
  directory already holds whatever the maintainer keeps by hand. A reader
  that opens one named file cannot trip over a screenshot or an export, and
  an existing manual register stays valid without conversion: until
  `register.yaml` exists the three sections read `source-missing` and the
  public record remains the fallback (design section 1). Lists of dated
  entries, where the latest day decides, give supersession without a tool
  that writes: the maintainer appends an entry and deletes nothing.
- **Why skipped keys count no issue.** In the public record an unknown key is
  a mistake. In the private register it is the purpose: the order number and
  the note belong there. Counting them would make every summary noisy and
  every later child's key a version change.
- **Why the current attempt is derived.** A key naming it would be one more
  thing to forget after a cancellation. The last attempt nothing replaces is
  what the maintainer means by appending a replacement.
- **Why a newer unreadable word shows `unknown`.** Falling back to the last
  readable observation would show an old `completed` under a new word the
  reader does not know, which is the inheritance design section 3 forbids.
- **Why the batch label is its own aspect.** Design section 3: an overall "in
  production" label is not proof of fabrication. Kept apart, the label can be
  shown beside what was observed of each job and never fills either.
- **Why the gate conflict.** The public record's gates are set by hand and
  survive a cancellation. A passed gate with no evidence held for the current
  attempt is how an inherited approval looks from outside, so it is surfaced;
  the gate itself is the maintainer's to change.
- **Why the summary command refuses a directory inside its repository.** The
  register stays outside public source (design section 4); a register in a
  worktree is one `git add` from being published.
- **Why the drill compares instead of making the backup.** The backup's form
  and destination are the maintainer's and need approval; the question a
  drill answers is whether what came back is what was there. A comparison
  that prints counts can be run on the real directory without showing it.

## 6. Verification

- AC-1 to AC-9 and AC-14 are held by `order-register.test.ts`, AC-10 to AC-13
  by `evidence-summary-v2.test.ts`, AC-15 by `register-summary.test.ts` and
  AC-16 by `register-drill.test.ts`, all under tools/hardware-check/test/ and
  run by `pnpm test` (CI's required `test` check). They use fixed `now`
  values and fictional registers in temporary directories that they remove;
  the only real file read is hardware/status.yaml, through the summary
  command's test, which asserts no value of it.
- AC-17 is held by the import and absence test over the three new source
  files, and by the review, which reads those files for an environment read,
  a home directory or a write, and checks the list of changed files it is
  handed against the directories AC-17 names.
- The two test files of spec 425 pass unchanged; the review checks that the
  pull request's list of changed files does not hold them.
- The types are checked by `pnpm -F @panelator/hardware-check typecheck`, an
  existing step of CI's `node-e2e` job.
- AC-18 is checked by the review, by reading the guide, the tools README and
  the package description at the pull request's head, and by checking that
  every example in the guide is fictional.
- The implement stage runs `pnpm test:affected`, which chooses the whole
  suite for this diff (it changes a package.json and a file under hardware/),
  and reports its output in the pull request's description. It runs neither
  command against the maintainer's directory.

## 7. Open decisions

None.
