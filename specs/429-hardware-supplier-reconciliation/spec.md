# 429. An offline comparison of supplier exports with the package and its assembly requirements

Status: written 2026-12-24 from the hardware-lifecycle design for issue #1200
(its planned child `hardware-supplier-reconciliation`). Amends
[spec 425](../425-hardware-evidence-summary/spec.md) AC-18, which carries its
mark; spec 425 is built. Builds on [spec 428](../428-hardware-action-reminders/spec.md)
AC-4 (version 3 of the summary), which this spec leaves unchanged and does
not mark: its build, issue #1198, comes first, and version 4 takes version 3 as
its base.
Class: tooling. Domain: automation.
Parent: docs/designs/hardware-lifecycle.md
Derives from: [hardware lifecycle](../../docs/designs/hardware-lifecycle.md)
sections 2 (stages of intent, selection and acceptance are different
evidence), 3 (the A2 difference between a selected BOM and a cancelled
engineering report; the revision's own requirements; what keeps a check open),
4 (supplier content is untrusted data; local exports first; no live access)
and 5 (each producer exercises its summary in a fixture and updates the
tracking guide);
[spec 425](../425-hardware-evidence-summary/spec.md) (the summary and its
version rule) and
[spec 427](../427-hardware-order-register/spec.md) (the private register, the
current attempt, AC-2's rule for a later list, version 2 of the summary).

## 1. Goal

For A2 a selected BOM with 52 references stood beside an engineering report,
of a job later cancelled, for 51 assembled parts with the power connector left
out. Nothing compared the two with the package that was submitted. This spec
adds that comparison as a read-only local tool.

- **The revision's own requirements.** One public file per revision names the
  package's manifest, its BOM, placement and fabrication files, the relative rotation corrections it expects and the connector
  and process confirmations it needs. Every count comes from the package's own
  files; the code holds no 52.
- **Exports tied to an attempt.** The private register gains three lists:
  `exports` (files saved from the supplier, each with its kind, its attempt and
  its recorded hash), `confirmations` and `dispositions`. Only entries naming
  the current attempt count. A cancelled job's report says nothing of its
  replacement.
- **Nine checks, each `met` or `open`.** Local package, submitted package,
  selected BOM, all placements, matching parts, orientations, connector
  confirmations, process confirmations and human disposition. A check is `met`
  only on evidence of the right stage; anything missing, changed, substituted,
  omitted, incomplete or unreadable leaves it `open` with reasons from a fixed
  list. A preview or a reference image meets nothing.
- **Version 4 of the shared summary.** Version 3 (spec 428) with one more section,
  `reconciliation`: the nine states, their reasons, bounded counts and an age.
  No reference, part number, hash, angle, file name or supplier text leaves.
- **No approval.** The tool reports whether a human disposition is recorded.
  It sets no gate, contacts nobody and reads nothing over a network.

## 2. Out of scope

- Live supplier access, a browser, an API, credentials and any network read
  (design section 4: separate approval).
- The mapping of a supplier's real export formats and interfaces onto the
  inputs of this spec, and what a maintainer supplies by hand where a format
  is unsupported: `hardware-supplier-capabilities`. *(agent's call)* This spec
  was written without reading a real export, since design sections 3 and 4
  keep supplier evidence from agents; it fixes one table format (AC-4), built
  on the headers of the package's own upload files, and a table in another
  form reads as incomplete, never as a guess.
- Reading an image, a PDF or free text. A preview export is counted and never
  opened.
- Writing the register or any export, setting a gate in hardware/status.yaml,
  approving a placement, accepting a substitution, ordering, paying or
  messaging a supplier.
- Calling the tool from the scheduler, a stage, an event, a notification or
  the console (`hardware-action-reminders`, `hardware-delivery-console`), and
  units, receipts and per-unit results (`hardware-unit-acceptance`).
- Any change to versions 1 to 3 of the summary, to `summarize`,
  `summarizeV2`, `summarizeV3`, `readSummary`, `readSummaryV2`, `readSummaryV3`, `projectRegister`,
  `loadRegister` and the two commands of spec 427.
- Real order data: every fixture is fictional and written by its test to a
  temporary directory.

## 3. Acceptance criteria

The functions, types, lists and constants named here are those of section 4.
"The requirements" is one requirements file; "the package" is what
`loadPackage` returns; "the register" is the parsed `register.yaml` of spec
427; "the result" is the value `reconcile` returns. A reference is a string of
1 to 16 characters of `[A-Za-z0-9_-]`; a part is a string of 1 to 32
characters of the same set; anything else in their place makes its row
malformed. Every test passes its own `now`, builds its package and register
in temporary directories it removes, and reads no clock, home directory or
environment variable.

AC-1. **The requirements and the package.** `parseRequirements(text)` accepts
one YAML document that is a mapping with `schema`
`panelator-assembly-requirements`, `version` `1`, `revision` (matching
`^[A-Z][0-9]{1,2}$`), `manifest` (a relative path), `bom`, `placements` and
`fabrication` (file names),
`rotation_corrections` (a sequence, possibly empty, of `{ references, degrees }`)
and `confirmations` (a sequence, possibly empty, of `{ id, reference, kind }`
with `kind` `connector` and integers `contacts` and `anchors`, or `kind`
`process` and integers `max_celsius` and `max_seconds`, each from 0 to 9999;
`id` unique, 1 to 64 characters). Any other document is refused whole.
`loadPackage(requirementsPath)` reads that file, the manifest it names
(resolved from the requirements file's directory) and the three files named,
which lie beside the manifest and are keys of the manifest's `outputs`. It
returns `{ ok: false }` when anything is missing, is not a regular file, is
larger than `MAX_EXPORT_BYTES`, or does not parse; it throws nothing and
writes nothing. The required references are those of the BOM's `Designator`
column (a cell may hold several, separated by commas), each with the part of
its row's `LCSC Part #` column; the package rotation of a reference is its
row's `Rotation` in the placements file. A path with a `..` segment or an
absolute path in the requirements is refused.

AC-2. **The local package.** `local_package` is `met` only when the three
files hash (SHA-256) to the manifest's `outputs` values, the references of the
BOM and of the placements file are the same set without repeats, and their
number equals the manifest's `components`. Otherwise it is `open`, with
`requirements-unreadable` when the package is `{ ok: false }`,
`local-hash-drift` for a differing hash and `package-inconsistent` for the
rest. When `local_package` is `open`, every other check is `open` and carries
`package-changed`: nothing is compared with a package that is not the
recorded one. A test changes one byte of the fictional BOM and holds this.

AC-3. **The register's three lists.** By spec 427 AC-2's rule the lists are
new keys of a version 1 register, and `projectRegister` is unchanged by them.
- `exports`: a mapping with `id` (as spec 427 AC-3), `attempt`, `kind` (from
  `EXPORT_KINDS`), `file` (AC-4), `sha256` (64 lowercase hexadecimal digits,
  the hash the maintainer recorded when saving the file), `observed` (as spec
  427 AC-4) and, for `submitted_file`, `role` (`bom`, `placements` or
  `fabrication`); for `final_engineering_report`, optionally
  `stated_assembled` (an integer from 0 to 9999, the number the report itself
  states).
- `confirmations`: a mapping with `attempt`, `requirement` (an `id` of the
  requirements), `source` (from `CONFIRMATION_SOURCES`), `state` (`confirmed`
  or `refused`), `observed`, and the integers of the requirement's kind.
- `dispositions`: a mapping with `attempt`, `export` (the `id` of an export),
  `by`, `decision` (`accepted` or `rejected`) and `observed`.

Entries are kept and dropped as spec 427 AC-4 says of an observation
(`entry-malformed`, `time-malformed`, `time-in-future`, `unrecognized-value`),
with the same rule for which of several counts: the latest day, then the last
listed, and a newer entry that cannot be read is never replaced by an older
one. **The current attempt** is that of spec 427 AC-3, returned by
`resolveCurrentAttempt`. Only entries naming it are used; the number of kept
exports naming another attempt is `exports_other_attempts`. With no current
attempt every check but `local_package` is `open` with `no-current-attempt`.
Every key not named here is skipped unread.

AC-4. **Opening an export.** `file` is a relative path of at most 8 segments,
each 1 to 128 characters of `[A-Za-z0-9._-]` and none `.` or `..`. The file
is opened only when every segment above it is a directory and it is a regular
file, each checked without following a link, and it is at most
`MAX_EXPORT_BYTES` (1048576) long. Its SHA-256 is compared with the entry's
`sha256`: a difference is `export-hash-drift` and the file is not used. Any
other failure is `export-unreadable`. A `placement_preview` export is never
opened. A `selected_bom` or `final_engineering_report` export is read as an
**export table**: UTF-8 without a NUL, comma-separated with double-quoted
fields (RFC 4180), a header row, at most `MAX_TABLE_ROWS` (10000) rows, and
the columns `Designator`, `LCSC Part #` and `Assembled` (`yes` or `no`) found
by exact header name; a final report may also have `Rotation` (a decimal
number of absolute value at most 100000) and `Rotation basis` (`absolute` or
`relative`). Other columns are skipped unread. A table without a required
column, with a malformed row, a repeated reference or more rows than the
limit is `export-incomplete` and no row of it is used. The reader lists no
directory and opens no file the register does not name.

AC-5. **The submitted package.** `submitted_package` is `met` only when the
current attempt has, for each of the three roles, a used `submitted_file`
export whose hash equals the manifest's hash of that role's file, and the
attempt's package in the register holds a `gerber_sha256` equal to the
manifest's hash of the fabrication file. With no `submitted_file` export it is
`open` with `submitted-files-absent`, and the other checks are compared as
they stand. A submitted hash or the register's hash that differs from the
manifest is `submitted-hash-drift`, and then the seven checks after it are
`open` with `package-changed`: the supplier holds another package than the
one the requirements describe.

AC-6. **The selected BOM.** From the current attempt's `selected_bom` export,
`selected_bom` is `met` only when every required reference has a row with
`Assembled` `yes` and the package's part, and no row names another reference.
Reasons: `export-missing`, `export-unreadable`, `export-hash-drift`,
`export-incomplete`; `omission` (a required reference absent or `no`);
`substitution` (another part); `unexpected-reference`. `selected` is the
number of required references selected. A `met` selected BOM changes no other
check.

AC-7. **The final report: placements and parts.** `all_placements` and
`matching_parts` are read only from the current attempt's
`final_engineering_report` export. `all_placements` is `met` only when the
number of required references that are absent or `Assembled` `no` is zero (a
part that is not to be assembled belongs out of the package's BOM, not in a
count of omissions the file tolerates), no row names another reference, and
`stated_assembled`, when given, equals the number of rows with `yes`;
`matching_parts` only when every assembled required reference has the
package's part. Reasons as in AC-6, with `export-incomplete` also for a
`stated_assembled` that disagrees with the rows, and `preview-only` in place
of `export-missing` when the attempt has a `placement_preview` export and no
final report. `assembled`, `omitted` and `substituted` are counted from the
report and are `null` without a used one. The tests hold, with a fictional
package of 52 references built by the fixture and a second of 7:
- a selected BOM of 52 and a final report of 51 with one connector `no`:
  `selected_bom` `met`, `all_placements` `open` with `omission`, `omitted` 1,
  `assembled` 51;
- the same report with its row removed instead: the same states;
- a report with one other part: `matching_parts` `open` with `substitution`;
- a selected BOM and a preview only: both checks `open` with `preview-only`;
- the package of 7 fully assembled: both `met`, `required` 7, and no number
  52 anywhere in the result.

AC-8. **Orientations, absolute and relative.** `orientations` is read from the
final report's `Rotation` and `Rotation basis`. For an assembled required
reference: with basis `absolute` the value agrees when it equals the package
rotation modulo 360 within 0.01; with basis `relative` the value is a
correction applied to the submitted angle, agrees when it is 0 modulo 360 or
equals, modulo 360, the `degrees` the requirements' `rotation_corrections`
give that reference, and is never compared with the package's absolute angle.
A reference with an expected correction also agrees with an `absolute` value
equal to the package rotation plus that correction. The check is `met` only
when every assembled required reference agrees. Reasons: the report's own
(AC-7); `rotation-basis-unknown` (no value, no basis or another word);
`rotation-differs` (an absolute value that does not agree);
`rotation-corrected` (a relative correction that is not expected).
`rotation_changes` counts the last two. The tests hold: package angle 90 with
relative 90 is `rotation-corrected`, not agreement; package angle 0 with
relative 180 and an expected correction of 180 agrees; absolute 270 agrees
with package -90; a missing basis is never read as either.

AC-9. **Confirmations: engineering acceptance, not a picture.**
`connector_confirmations` (requirements of kind `connector`) and
`process_confirmations` (kind `process`) are each `met` only when every such
requirement has, as the counting confirmation of the current attempt, one
with `state` `confirmed`, a `source` of `final-engineering-report` or
`manufacturer-statement`, and integers that satisfy it: `contacts` and
`anchors` equal to the requirement's; `max_celsius` and `max_seconds` each at
most the requirement's. A connector requirement also needs its reference
assembled in the used final report. With no requirement of a kind, that check
is `met`, unless AC-2, AC-3, AC-5 or AC-11 opens it. Reasons:
`confirmation-missing`; `confirmation-not-engineering` (a source of
`placement-preview`, `reference-image` or `part-listing`);
`confirmation-differs` (`refused`, or integers that do not satisfy); for a
connector, `omission` (the used report does not assemble its reference) and
the report's own reason of AC-7 when no report is used. The
tests hold a connector of four contacts and two anchors confirmed from a
reference image (`open`), confirmed with two anchors missing (`open`),
confirmed by an engineering report that omits the connector (`open`), and a
process limit of 220 and 10 confirmed as 245 and 10 (`open`), as 220 and 10
(`met`), and from a part listing (`open`).

AC-10. **Human disposition.** `human_disposition` is `met` only when the
counting disposition of the current attempt names the used final report by
its `id`, has `by` `maintainer` and `decision` `accepted`. Reasons:
`disposition-missing` (none, one naming another export, or no used report)
and `disposition-rejected`. A report whose file changed (AC-4) is not used,
so a disposition of it no longer counts. `met` here reports a recorded human
decision; the tool makes none, and no other check depends on it.

AC-11. **Cancelled jobs and replacements.** Given the fixture of AC-7's first
case on an attempt that is cancelled and replaced by an attempt with no
entries, then every check but `local_package` is `open`, none carries
`omission`, `all_placements` and `matching_parts` carry `export-missing`,
`assembled` and `omitted` are `null` and `exports_other_attempts` is 2. Given
instead a complete, accepted set of entries on the cancelled attempt and none
on its replacement, then no check but `local_package` is `met`. Given a
current attempt whose own latest `disposition` observation is `cancelled`,
then its checks from `submitted_package` on are `open` and carry
`attempt-cancelled` beside what its exports show.

AC-12. **The result.** `reconcile` returns `{ ok: true, value }` with
`revision`, `checks` (exactly the nine keys of `RECONCILIATION_CHECKS`, each
`{ state, reasons }`, `reasons` the first `MAX_CHECK_REASONS` (3) that apply,
in the order of `RECONCILIATION_REASONS`, empty exactly when `met`), `counts`
(`required`, `selected`, `assembled`, `omitted`, `substituted`,
`rotation_changes`, `exports_other_attempts`; each an integer from 0 to 9999
or `null` when its source was not used), `observed_on` (the latest day among
the current attempt's kept exports, confirmations and dispositions, else
`null`) and `issues` (`{ code, count }` as spec 427 AC-11). An unreadable
register is handed on as `{ ok: false, reason }`. `reconcile` reads no file
and no clock, writes nothing and throws nothing; the same input gives a
deeply equal result.

AC-13. **Version 4 of the summary.** `summarizeV4` returns the keys of
version 3 and `reconciliation`, with `version` `4`; for the same input every
other section is deeply equal to that of `summarizeV3`, `conflicts` and
`issues` apart. `reconciliation` is `no-producer` when its input is absent,
unavailable with the reason of `{ ok: false, reason }`, `source-malformed`
for a value that is not a mapping, and otherwise available with `revision` (a
label, else `unknown`), `checks` (nine keys, each state from `CHECK_STATES`,
else `open`; reasons from the list, at most three, in list order),
`open_checks` (the number not `met`), `counts` (each from 0 to 9999, else
`null`), `age_days` and `freshness`, aged from `observed_on` as spec 427
AC-11 with `RECONCILIATION_FRESH_DAYS` (14), both sides of the boundary
tested; the day is not carried, and a stale result keeps every state. Two
conflicts join those of version 3: `reconciliation-open-for-passed-gate`,
when a gate of `prototype` is `passed` while its check is `open`
(`selected_bom_match` with `selected_bom`; `final_assembly_report` with
`all_placements` or `matching_parts`; `j4_four_contacts_and_two_anchors` with
`connector_confirmations`; `j3_max_220C_10s_process` with
`process_confirmations`; `manual_placement_approval` with
`human_disposition`), and `reconciliation-revision-differs`, when both
revisions are labels and differ. A conflict changes no gate and no check.
`readSummaryV4` is to version 4 what `readSummaryV3` is to version 3: `ok`
for the exact shape only, `unsupported-version` for versions 1 to 3, never
repairing. `readSummary`, `readSummaryV2` and `readSummaryV3` refuse version 4, and
`readSummaryV4(summarizeV4(x))` is `ok` for every fixture, also after a JSON
round trip.

AC-14. **Untrusted input and the bound.** Given fictional registers, exports
and requirements that place the canaries of spec 427 AC-14, and a spreadsheet
formula, as every reference, part, cell, header, `id`, `file`, `requirement`,
`source` and `by`, in skipped columns and keys, in the preview file, in a
file with a NUL, with invalid UTF-8, with an unclosed quote and with a row of
a megabyte, when the result and the summary are serialised, then neither
holds a canary and nothing is written to the console or the standard
streams. A `file` that is absolute, holds `..`, names a symbolic link, passes
through one, or names `register.yaml` itself is `export-unreadable` and its
target is not read. Given a register of thousands of exports and tables of
`MAX_TABLE_ROWS` rows, the serialised version 4 summary is at most
`MAX_SUMMARY_BYTES` (8192) bytes.

AC-15. **The command.** `runReconciliationSummary(argv, io)` with
`--register <dir>`, `--zone <zone>` and `--hour <hour>` (as spec 428 AC-9
takes them, with no default) and optionally `--requirements <file>` (default:
the requirements file of AC-17 in the command's own repository) writes the
version 4 summary of the repository's public record, the register's version 3
projection and the result, as one line of JSON and a line feed, and returns
0, also when the register, an export or the requirements cannot be read: the
summary says so. The projection is spec 428's `projectRegisterV3(register,
record, io.now(), rule)`, with the `DueRule` made of the zone and hour as
spec 428 AC-1 reads them, so that an action's `due` and `attempt` are those
spec 428 AC-4 gives and are never `unreadable` or `unknown` for want of a
rule. A zone or hour that spec 428 AC-1 refuses, a missing flag, an unknown
flag and a missing value are usage errors (2). Other usage errors, a
register directory inside the repository, other failures, messages and the
entry-module rule are those of spec 427 AC-15, held by the same kind of test
with a canary as each path. A test gives a register with an open action whose
`due_on` is tomorrow and holds that the summary's `actions` entry carries the
due state `summarizeV3` gives it, with no `unrecognized-value` issue.

AC-16. **No access beyond what is named.** The reconciliation module imports
nothing but the package's own modules, `yaml`, `node:fs`, `node:path` and
`node:crypto`; the command module nothing but the package's own modules,
`node:fs`, `node:path` and `node:url`. A test reads the two new source files
and holds those imports and the absences of spec 427 AC-17. The files read
are the requirements, the package's four files, `register.yaml` and the
exports it names under the register directory. The pull request changes no
file under tools/hil/, tools/scheduler/, agents/ or .github/, not
hardware/status.yaml, and nothing under
hardware/carrier/kicad/; no CI workflow runs the command.

AC-17. **A2's requirements.** `hardware/carrier/assembly-requirements.yaml`
gives revision `A2`, the manifest and the three files of the A2 package,
a connector confirmation for `J4` with four
contacts and two anchors and a process confirmation for `J3` with 220 and 10,
all as hardware/status.yaml and the package's assembly notes already state
them, and an empty `rotation_corrections`. *(agent's call)* The notes record
preview adjustments for seven references without a direction for two of them
and say that no final correction is approved, so the file expects none: a
correction in a report keeps `orientations` open until the maintainer writes
the approved corrections into this file. A test loads the file and holds
that the package is `ok` and `local_package` is `met`; it asserts no count
and no hash.

AC-18. **The guides.** `hardware/tracking.md` gains a section on the
reconciliation that gives: the requirements file and its keys; the three
register lists with a fictional example of each; the export table's columns
and that a file in another form reads as incomplete; the nine checks, what
makes each `met` and the reasons; that a preview or reference image meets
nothing, that a relative rotation is a correction and not an angle, and that
a cancelled attempt's entries are never used for its replacement; what
leaves (states, reasons, counts, an age) and what never does; the command;
and that the tool approves nothing and that only the maintainer changes a
gate in the status record. Its summary section names version 4,
`summarizeV4` and `readSummaryV4`. The `hardware-check/` entry of
`tools/README.md` and the package's `description` name the reconciliation
and its command.

## 4. Interfaces and files

*(agent's call)* The code stays in `tools/hardware-check/`, beside the
register reader it builds on. The exports live in the private register
directory and are named by the register, because spec 427 already ties every
entry to an attempt and derives the current one; a second directory would
need its own link to an attempt. Version 4 gets its own two functions, as
versions 2 and 3 did, so no earlier reader is handed a shape it was not written for.

Files the implementation adds or changes:

- `tools/hardware-check/src/evidence-summary.ts`: the exports below; its
  existing exports do not change and it still imports nothing.
- `tools/hardware-check/src/order-register.ts`: one new export,
  `resolveCurrentAttempt`, sharing the code `projectRegister` uses; no new
  import, and `projectRegister`'s results do not change.
- `tools/hardware-check/src/supplier-reconciliation.ts` (new):
  `MAX_EXPORT_BYTES`, `MAX_TABLE_ROWS`, `parseRequirements`, `loadPackage`,
  `loadExports` and `reconcile`.
- `tools/hardware-check/src/reconciliation-summary.ts` (new):
  `runReconciliationSummary`.
- `tools/hardware-check/test/supplier-reconciliation.test.ts`,
  `tools/hardware-check/test/evidence-summary-v4.test.ts` and
  `tools/hardware-check/test/reconciliation-summary.test.ts` (new), with
  builders of fictional packages, registers and exports in
  `tools/hardware-check/test/fixtures/reconciliation.ts` (new).
- `hardware/carrier/assembly-requirements.yaml` (new, AC-17).
- `tools/hardware-check/package.json`: the description (AC-18).
- `tools/README.md` and `hardware/tracking.md` (AC-18).

```ts
// tools/hardware-check/src/evidence-summary.ts, added
export const VERSION_4 = 4;
export const RECONCILIATION_FRESH_DAYS = 14;
export const MAX_CHECK_REASONS = 3;
export const RECONCILIATION_CHECKS = [
  "local_package", "submitted_package", "selected_bom", "all_placements", "matching_parts",
  "orientations", "connector_confirmations", "process_confirmations", "human_disposition",
] as const;
export const CHECK_STATES = ["met", "open"] as const;
export const RECONCILIATION_REASONS = [
  "requirements-unreadable", "package-inconsistent", "local-hash-drift", "package-changed",
  "no-current-attempt", "attempt-cancelled", "submitted-files-absent", "submitted-hash-drift",
  "export-missing", "export-unreadable", "export-hash-drift", "export-incomplete", "preview-only",
  "omission", "substitution", "unexpected-reference",
  "rotation-basis-unknown", "rotation-differs", "rotation-corrected",
  "confirmation-missing", "confirmation-not-engineering", "confirmation-differs",
  "disposition-missing", "disposition-rejected",
] as const;
export const EXPORT_KINDS = ["submitted_file", "selected_bom", "placement_preview", "final_engineering_report"] as const;
export const CONFIRMATION_SOURCES = ["final-engineering-report", "manufacturer-statement", "placement-preview", "reference-image", "part-listing"] as const;
export const CONFLICTS_V4 = [...CONFLICTS_V2, "reconciliation-open-for-passed-gate", "reconciliation-revision-differs"] as const;
export const ISSUE_SECTIONS_V4 = [...ISSUE_SECTIONS_V2, "reconciliation"] as const;

export type ReconciliationInput =
  | { ok: true; value: unknown }   // { revision, checks, counts, observed_on, issues }
  | { ok: false; reason: "source-missing" | "source-unreadable" | "source-malformed" };

export interface SummaryInputV4 extends SummaryInputV2 { reconciliation?: ReconciliationInput }
export function summarizeV4(input: SummaryInputV4): HardwareEvidenceSummaryV4;
export function readSummaryV4(value: unknown):
  | { ok: true; summary: HardwareEvidenceSummaryV4 }
  | { ok: false; reason: "not-an-object" | "unsupported-version" | "invalid" };

// tools/hardware-check/src/order-register.ts, added
export function resolveCurrentAttempt(register: RegisterInput, now: Date):
  { id: string; gerber_sha256: string | null; cancelled: boolean } | null;

// tools/hardware-check/src/supplier-reconciliation.ts
export type PackageInput = { ok: true; value: Package } | { ok: false };
export function parseRequirements(text: string): { ok: true; value: Requirements } | { ok: false };
export function loadPackage(requirementsPath: string): PackageInput;
export function loadExports(registerDir: string, register: RegisterInput, now: Date): LoadedExports;
export function reconcile(input: { now: Date; pkg: PackageInput; register: RegisterInput; exports: LoadedExports }): ReconciliationInput;

// tools/hardware-check/src/reconciliation-summary.ts
export function runReconciliationSummary(argv: string[], io: CommandIo): number;
```

`Requirements`, `Package` (the requirements, the three hashes of the
manifest, whether the local files match them, the required references with
their parts and rotations) and `LoadedExports` (for each kept export of the
current attempt, its entry and either its parsed table, its hash, or the
reason it was not used) are exported types, written from AC-1 to AC-4.
`loadExports` is the only function that opens a file under the register
directory besides `loadRegister`. `HardwareEvidenceSummaryV4` and its
`Reconciliation` section are exported and written from AC-13. In a register,
`cancelled` of `resolveCurrentAttempt` is true when the attempt's `disposition`
state, by spec 427 AC-4, is `cancelled`.

Which reasons a check may carry: `local_package`: the first three of the
list; every other check: `package-changed`, `no-current-attempt` and
`attempt-cancelled`, and besides them `submitted_package`:
`submitted-files-absent`, `submitted-hash-drift`, `export-unreadable`,
`export-hash-drift`; `selected_bom`, `all_placements`, `matching_parts` and
`orientations`: the reasons their criteria name; the two confirmation checks
and `human_disposition`: those of AC-9 and AC-10.

Bounds of version 4 beyond those of version 3: `version` is 4; `open_checks`
is at most 9; each count at most 9999; `conflicts` has at most 11 members and
`issues` at most 56.

Sensitive paths: none. The implementation changes no file under a sensitive
path and no CI workflow.

Tests that pin what changes: the searches of the test files for spec 425 and
its AC-18, for specs 427 and 428, for the names of the two changed source
files, the tracking guide, the tools README and the files under hardware/carrier/
found none that needs a change. The tests of specs 425, 427 and 428 pin that
the summary module imports nothing, the exact import list of the register
module (which gains no import), versions 1 to 3 and their readers, including
`evidence-summary-v3.test.ts` of spec 428 with its eleven keys and seven-key
action entries, all of which hold after the change because version 4 is added
beside version 3 and touches neither; the test of hardware/ (spec 119) pins
the A2 manifest's hashes and named files, which the new requirements file
beside the carrier's notes does not touch. This build starts after spec 428's
(issue #1198) is merged, so that `summarizeV3` and `readSummaryV3` exist.

## 5. Design notes (agent's calls)

- **Why `met` and `open` and no `failed`.** Design section 3: a missing
  report, changed package, substitute or omission keeps the affected checks
  open. The reasons say which; a third state would invite reading `open` as
  nearly passed. The words are not the gates' `passed` and `pending`, so a
  check is never mistaken for a gate.
- **Why a recorded hash on every export.** A file saved from a supplier and
  edited later is no longer what was saved. The hash also binds a disposition
  to the exact report it accepted.
- **Why a preview is not opened.** It meets no check, so reading it could
  only add risk from untrusted content.
- **Why confirmations are transcribed.** A connector's contacts and a process
  limit reach the maintainer as prose or a picture. The tool cannot read
  either safely; the maintainer writes what was confirmed, by which kind of
  source, and the tool refuses the kinds that are not engineering acceptance.
- **Why the selected BOM cannot stand in for the report.** They are different
  stages of evidence (design section 2); the A2 case is exactly a full
  selection beside a short report.
- **Why drift opens everything after it.** Every later comparison is against
  the local package; if the supplier holds another one, agreement with the
  local one proves nothing about the job.

## 6. Verification

- AC-1 to AC-12 and AC-14 are held by `supplier-reconciliation.test.ts`,
  AC-13 by `evidence-summary-v4.test.ts`, AC-15 by
  `reconciliation-summary.test.ts`, all under tools/hardware-check/test/ and
  run by `pnpm test` (CI's required `test` check). AC-16's import and absence
  test and AC-17's test of the A2 file are in
  `supplier-reconciliation.test.ts`.
- The existing tests of the package pass unchanged; the review checks that
  the list of changed files it is handed holds none of them, and checks it
  against the directories AC-16 names.
- The types are checked by `pnpm -F @panelator/hardware-check typecheck`, an
  existing step of CI's `node-e2e` job.
- AC-17's values and AC-18 are checked by the review, by reading the
  requirements file beside hardware/status.yaml and the package's assembly
  notes, and the guide, the tools README and the package description at the
  pull request's head, and by checking that every example is fictional.
- The implement stage runs `pnpm test:affected`, which chooses the whole
  suite for this diff (it changes a package.json and files under hardware/),
  and reports its output in the pull request's description. It runs the
  command against no directory of the maintainer's.

## 7. Open decisions

None.
