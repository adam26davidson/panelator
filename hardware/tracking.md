# Tracking hardware and the HIL rig

Read [status.yaml](status.yaml) first. It separates **what is physically connected** from **what we are building**. Ordering, receiving or even validating a carrier does not install it on the rig. The A2 design candidate is pinned to [PR #1185](https://github.com/adam26davidson/panelator/pull/1185); the earlier A1 snapshot is not the package for this prototype.

## What the pipeline can establish

| Evidence | What it establishes | What it cannot establish |
|---|---|---|
| `rig` in the status record | Last wiring reported by the maintainer, as of `reported_on` | A live connection, current power or post-report changes |
| `node tools/hil/src/rig-status.ts` on the laptop | At most one matching serial candidate at observation time, or absent/ambiguous/unknown | Device identity, attached carrier, ribbon or panel |
| Board profile, `tools/hil/board.json` | Expected firmware pin map, driver and geometry | Inventory or wiring |
| HIL banner, `panel-boot`, frame rate | Firmware identity, driver initialization and timing under test | A working physical display |
| Protected framebuffer comparison, when available | Pixels produced by firmware before the display interface | Cable continuity, colour order on glass, brightness, flicker or blanking |

Run the read-only command from the repo root on the **rig host**, not a cloud runner. It checks `/dev/serial/by-id` using the HIL prefixes or checks `PANELATOR_HIL_PORT` when set. It never opens a device. Absent means no matching entries; unknown includes missing access, an invalid override or a stale link. Never reinterpret either as evidence of a disconnected panel. No serial numbers or unrelated device names belong in reports.

For USB-only testing, do not request that someone read a claim code or scan an on-panel QR. Use the protected harness when available; never publish credentials, codes, images or decoded frame dumps. If actual optical evidence is needed, mark it blocked until a physical setup is available. Do not connect external power to A2 while USB is attached. Power off before changing cables. A powered visual test needs a separate safe arrangement, not a simultaneous USB + J4 session.

After a physical change, update `rig` and its date from the maintainer's report via PR. Use `null` for unknown attachments and `unknown` for unknown connection; do not silently retain stale positives. Treat an old report as historical if circumstances may have changed. Keep driver expectations and HIL pass/fail criteria independent of this record.

## Prototype acceptance and private records

- Update `prototype` with each new engineering observation, including its date. Pin the exact design commit and local fabrication hash for each order. Compare against the actual submission where available; a matching filename or render alone is insufficient. Preserve prior evidence when a job is replaced.
- Keep order numbers, payments, shipping, correspondence, screenshots and submission receipts in the maintainer's private register (`~/.local/share/panelator-hardware/` on the ordering host), not here or in pipeline logs. Agents need only the sanitized status. Append attributed events privately, record the owner and follow-up date, and back up the register to approved encrypted storage. No automated vendor communication, purchase or approval.
- **No user soldering.** Require every BOM placement, including through-hole connectors. For A2 require 52 assembled and zero omitted in the replacement engineering report. Check J4 explicitly marked for assembly with all four contacts and both mounting tabs aligned. Confirm J3's 220 °C / 10 s maximum process, every orientation and manual sign-off. A selected BOM or reference preview is not that report. Never infer the reason for a current delay from a cancelled job.
- After receipt, record actual quantities and individual board IDs privately. Check unpowered fit, harness polarity and continuity before controlled power-up. Record measurements and optical tests separately. Deferred, unavailable or untested is never passed.

## Hardware evidence summary

Later parts of the hardware lifecycle exchange one small summary, `panelator-hardware-evidence`, instead of raw records. Version 1 (spec 425) is made by `summarize` and read by `readSummary`; version 2 (spec 427) adds an `order` section and fills `actions` and `units` from the private register, and is made by `summarizeV2` and read by `readSummaryV2`; version 3 (spec 428) is version 2 with a due state, a count of days overdue, the attempt relation and the reminder mode on each action, made by `summarizeV3` and read by `readSummaryV3`; version 4 (spec 429) is version 3 plus a `reconciliation` section (below), made by `summarizeV4` and read by `readSummaryV4`; version 5 (spec 430) is version 4 plus an `acceptance` section (see Unit acceptance below) and `units.installed` filled from the unit assignments, made by `summarizeV5` and read by `readSummaryV5`. Each reader accepts its own version only, and a caller without the register gets version 1. `summarize` in `tools/hardware-check/src/evidence-summary.ts` makes it, and `tools/hardware-check/src/public-record.ts` reads this directory's `status.yaml` into it. The function builds each field from a fixed list, a calendar day, an instant or a bounded integer, so free text, unknown keys and unlisted words are dropped and counted, never copied. The five commands (the three of the next section, the reconciliation command and the acceptance command) and the scheduler's rig paragraph below (spec 426) call it, and the readiness report calls it through the acceptance command; the scheduler runs the reminder command and the rig command as child processes and imports nothing of them, and the console does not call it.

- **Words the record may use.** `connection`: `usb-only`, `external-power`, `disconnected`. `devkit`: `ESP32-S3-N16R8`. `stage`: `design`, `awaiting-manufacturer`, `manufacturing`, `shipped`, `received`, `on-hold`, `cancelled`. Each of the eleven gates under `evidence` (`local_design_checks`, `selected_bom_match`, `placement_preview`, `final_assembly_report`, `j4_four_contacts_and_two_anchors`, `j3_max_220C_10s_process`, `manual_placement_approval`, `receipt`, `fit_and_polarity`, `electrical_validation`, `optical_validation`): `passed`, `confirmed`, `failed`, `pending`, `unconfirmed`, `preliminary-only`, `untested`, `deferred`, `unavailable`. Any other word shows as `unknown` with an issue, and the package's test on this record fails until the lists and the version are extended.
- **Freshness.** A wiring report (`rig.reported_on`) is current for 30 days; the prototype's `checked_on` for 14 days; a host probe observation for 900 s. A day may be one day ahead of UTC (the reporter's zone) and an observation up to 120 s ahead of the clock; a larger lead is refused. A stale report keeps every value and changes none.
- **`optical_checks`.** `unavailable` when the report says no panel is attached, at any age; `reported-available` when it says a panel is attached, is current and does not contradict itself; `unknown` otherwise. `reported-available` is a report, not an observation: no host observation changes it.
- **Rig paragraph in stage prompts (spec 426).** The scheduler hands each relevant stage one short paragraph made from this summary by `node tools/hil/src/rig-context.ts` (flags `--rig-host`, `--history <file>`, `--json`), which looks for a serial candidate with the read-only `observePort` (a directory listing, never an open device) and renders `renderRigContext` of `tools/hardware-check/src/stage-context.ts`. Shell-less stages (plan, review, question check) get it too. A run is relevant when its profile is `firmware`, when its issue, spec or input texts hold a whole word of `rig`, `hil`, `hardware`, `firmware`, `panel`, `board`, `devkit`, `carrier`, `wiring`, `serial`, `usb`, `qr`, `optical` or `flash`, or when a review's changed file is under `hardware/` or matches `firmware.paths`; any other run is told that none is supplied and to read this record first. A session resumed later gets a newly read paragraph that replaces the earlier one.
  - **Host kinds.** `rig-host` (the scheduler's configuration declares `hardware.rig_host: true`) is the only host whose observation counts for the rig. `cloud-runner` (a GitHub-hosted runner, never the rig host even when declared) adds one `unknown` entry that counts for nothing, because an empty device list there says nothing about the rig. Any other host makes no observation.
  - **History.** The observations of the rig host are kept in `rig-observations.json` in the scheduler's state directory, at most 16 entries (the newest candidate is always kept), so a later run that sees no candidate still shows when one was last seen; an observation older than 900 s is shown as past.
  - **What a stage does.** `optical_checks` `unavailable`: nobody is asked to scan a QR code on the panel, read a code from it or look at it; software questions use protected test-frame evidence and optical checks stay unverified. `unknown`: no optical or on-panel check is requested, and the wiring is asked about first if one is needed. A conflict keeps both values as given and the wiring is asked about, not inferred. When the paragraph is missing or says the evidence is unavailable, that is not evidence of any wiring or of a disconnected board; this record holds the last report. Only the maintainer's report here changes the wiring.
  - **Context only.** The paragraph gates nothing: no stage waits or fails for it, and no HIL verdict, board state or check reads it.
- **Version rule.** Any change to the contract (a key, a list member, a bound, a format, a freshness constant) increments `version` in the same pull request, and a reader accepts only the versions it was written for.

## The private order register

Spec 427 gives the private directory one structured file, a reader that turns it into a sanitized part of summary version 2, and a restore drill. The reader opens **`register.yaml` in the directory it is given and nothing else there**: it lists no directory, follows no link and writes nothing. (Since spec 429 the reconciliation command also opens the supplier exports that the register's `exports` list names, and no other file there; see the last part of this guide.) Whatever else the maintainer keeps in the directory (screenshots, exports, correspondence) is never opened or named. The maintainer edits the file by hand; no tool appends to it, reformats it or migrates it. Until the file exists the summary reads `source-missing` and the public record stays the fallback.

**Format.** One YAML document with `schema: panelator-hardware-register` and `version: 1`, and up to six lists. Quote ids, hashes and days so YAML keeps them as strings. Every value below is invented.

```yaml
schema: panelator-hardware-register
version: 1
packages:                       # what was designed: separate from each submission
  - id: "pkg-a2"
    revision: "A2"
    design_commit: "0123456789abcdef0123456789abcdef01234567"
    gerber_sha256: "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"
attempts:                       # each submission; the current one is derived (below)
  - id: "try-1"
    package: "pkg-a2"
  - id: "try-2"
    package: "pkg-a2"
    replaces: "try-1"
observations:                   # dated states, one entry per look
  - { attempt: "try-1", aspect: "disposition", state: "cancelled", observed: "2026-12-05" }
  - { attempt: "try-2", aspect: "fabrication", state: "in-production", observed: "2026-12-20", count: 5 }
evidence:                       # held, pending or unavailable, per attempt
  - { attempt: "try-2", kind: "local_package", state: "held", observed: "2026-12-18" }
actions:                        # read: category, owner, state, due_on, attempt, reminder
  - { category: "follow-up", owner: "manufacturer", state: "open", next: "invented note", due_on: "2027-01-05", attempt: "try-2", reminder: "manual" }
receipts:                       # boards counted on arrival
  - { attempt: "try-2", boards: 2 }
```

**Words.** `aspect`: `disposition`, `batch-label`, `fabrication`, `assembly`, `shipment` (and `payment`, which is skipped: the summary holds no payment state). `state` by aspect: `disposition`: `submitted`, `on-hold`, `under-investigation`, `cancelled`, `completed`; `batch-label`: `awaiting-review`, `in-production`, `shipped`, `delivered`, `cancelled`; `fabrication` and `assembly`: `not-ordered`, `not-started`, `data-preparation`, `review`, `in-production`, `completed`, `on-hold`, `cancelled`; `shipment`: `not-shipped`, `in-transit`, `delivered`, `returned`. Evidence `kind`: `local_package`, `submission_receipt`, `selected_bom`, `placement_preview`, `final_engineering_report`; evidence `state`: `held` (in the maintainer's hands), `pending` (expected, not issued), `unavailable` (cannot be obtained). Action `category`: `follow-up`, `hold`, `investigation`, `placement-review`, `engineering-report-review`, `receipt-check`, `unit-test`, `other`; `owner`: `maintainer`, `manufacturer`, `shipper`; `state`: `open`, `resolved`. `unknown` is never written: leave the entry out. `observed` is a day (`2026-12-20`) or an instant (`2026-12-20T09:30:00Z`); `count` and `boards` are integers 0 to 999.

**Rules.**
- *Growth.* A key or a list the reader does not name is skipped, unread and uncounted: the order number, the price and the note belong there. (`due_on`, `attempt` and `reminder` of an action are read since spec 428, as the part on reminders says.) A new key or list needs no new version and breaks no earlier reader; a change to the meaning of a key that is read takes a new `version`, and the reader keeps reading every earlier one.
- *The current attempt* is the last attempt, in the file's order, that no other attempt replaces. Append the replacement with `replaces`; do not edit the old attempt.
- *Which observation counts.* For an attempt and aspect, the entry with the latest day, and among entries of that day the one listed last. An older entry appended late replaces nothing newer. A newer entry whose word the reader cannot read shows `unknown`, never the older word. Delete nothing: earlier entries stay as history.
- *Nothing is inherited.* The current attempt's states, evidence and receipts come only from entries that name it. A cancelled or held attempt keeps the job states last observed for it; a batch label such as `in-production` never fills fabrication or assembly; fabrication and assembly are observed separately.
- *Package identity.* `package` is `matches-record` or `differs-from-record` only when the attempt's package and the public record's `prototype` both hold a revision, a 40-digit design commit and a 64-digit Gerber hash, and `unknown` otherwise. No hash leaves the register.
- *Units.* `received` is the sum of `boards` over the current attempt's receipts, `null` with none. A planned or ordered quantity is never read.

**What leaves the register.** Words of the lists above, a revision label, counts (attempts, replaced, fabricated, assembled, received, each bounded) and issue counts. One time leaves it: the age in whole days of the latest observation or evidence of the current attempt, with `current` up to 14 days and `stale` beyond. Version 3 adds, per action, a due state (`none`, `scheduled`, `today`, `overdue`, `unreadable`), a count of days overdue up to 99, whether the action names the current attempt, an earlier one or none (`current`, `earlier`, `none`, `unknown`) and the reminder mode (`automatic`, `manual`). No date, hash, identifier, order number, payment, shipment detail, due date or free text is carried, in the summary, in a log or in an error. Two conflicts are added to version 1's: `order-package-differs-from-record`, and `order-gate-passed-without-evidence` (a record gate for the package, BOM, placement preview or final assembly report is `passed` while the current attempt holds no such evidence, as after a replacement). A conflict changes no gate.

**Commands.** All read only; none is run by CI or a stage, and the scheduler runs only the third, as a child (the part on reminders).
- `node tools/hardware-check/src/register-summary.ts --register <dir>` prints the version 2 summary as one line of JSON and exits 0, also when the register is missing, unreadable or malformed (the summary says so). Exit 2 for a usage error or a directory inside this repository (a register in a worktree is one `git add` from being published); exit 1 for any other failure. Messages carry no path.
- `node tools/hardware-check/src/action-reminders.ts --register <dir> --zone <zone> --hour <hour>` prints the reminder plan as one line of JSON (see the part on reminders). It may be run by hand to see the plan. Exit codes as for the summary command; the zone and the hour are required and refused when invalid.
- `node tools/hardware-check/src/register-drill.ts --register <dir> --restored <dir>` compares a restored copy with the register and prints five lines: `Register restore drill: local copy only`, a line of counts (compared, matching, differing, missing from the restore, extra in the restore, unsupported), `register: same projection`, `different projection` or `not readable`, `result: restore matches` or `result: restore does not match`, and `off-host protection: not verified by this drill; a copy on the same host is not a backup`. Exit 0 only on a match, 1 otherwise, 2 for a usage error or two directories that are the same or nested.

**Reminders (spec 428).** The scheduler can remind the maintainer, and only the maintainer, of the actions that are due, of holds and of placement reviews that wait. A reminder is a message and nothing more: it approves nothing, orders nothing, contacts no manufacturer or shipper and changes no gate, and the scheduler never writes the register.

*Three keys of an action are read.* `due_on`: a day, `2027-01-05`, quoted. `attempt`: the `id` of an attempt of this register. `reminder`: `automatic` (the default) or `manual`. An unreadable `due_on` is reminded as "due day not readable", an unlisted `attempt` shows as an attempt the register does not name, and an unreadable `reminder` counts as `automatic`: a mark never silences a reminder by mistake. Example, invented:

```yaml
actions:
  - { category: "placement-review", owner: "maintainer", state: "open", due_on: "2027-01-05", attempt: "try-2" }
  - { category: "follow-up", owner: "manufacturer", state: "open", due_on: "2027-01-12", reminder: "manual" }
```

*Owner, due time and resolution.*
- The owner is the party whose move the action is. Every reminder goes to the maintainer, whoever the owner is. For `manufacturer` and `shipper` the due day is the day by which you want to have heard, and the reminder says the checking is yours; for an unrecorded owner it says the owner is not recorded.
- An action is due from the configured hour on its `due_on`, in the configured zone, and stays due every later day until it is resolved or its `due_on` is changed.
- An action is resolved only by the word `resolved` as its `state`. No observation, receipt, gate, replacement, reply or lapse of time resolves one, and nothing the scheduler does writes the register. To end a reminder, resolve the action; to postpone it, write a later `due_on`. Removing an entry also ends it. Setting a resolved action back to `open` is new work.

*Four classes.* Among the open actions: *manual* (`reminder: manual`, whatever its day, counted and never reminded); *reminded* (automatic, due today or overdue or with an unreadable day, or a `hold` or `placement-review` with no day at all, which is outstanding every day until it gets a day or ends); *scheduled* (automatic, a later day); *undated* (everything else, never reminded). One more line is derived: when the current attempt is on hold and no open action names it, the reminder says so (the *unowned hold*). Any open action naming the current attempt replaces that line.

*A replaced attempt.* An action that names an earlier attempt is still reminded, with the words "for an earlier attempt"; nothing says the replacement was reviewed, held or resolved. Write an action naming the replacement for its own work.

*Three messages.* `reminders-on` is sent when a read first succeeds, and again when reminders return after a notice of failure; it counts what is reminded, scheduled, left to your own timers and undated. `actions` is one reminder a day at the configured hour while work is outstanding, and at once when new work appears (an action reaching its day, a second action in a group, a manual mark removed, a resolved action set back to open); none after a restart or a retry on the same day, and one, not one per missed day, after a stop. `reminders-unavailable` is sent when the register cannot be read, the reader fails or the host's clock moved back for an hour, and again every 24 hours; a missing `register.yaml` on a host that never had one is silent.

*Configuration.* `agents/scheduler.yaml` holds `hardware_reminders` with `register_dir` (the directory that holds `register.yaml`), `zone` (an IANA name) and `hour` (0 to 23). The zone and the hour are yours to set.

*Retiring a timer of your own.*
1. Write the action with its `due_on` and `reminder: manual` while your timer lives.
2. Wait for the `reminders-on` message: it counts the action under "left to your own timers".
3. Remove the mark and the timer in one sitting. Removing the mark from a due action is new work, so the first automatic reminder confirms the change.

**Backup and restore drill.**
1. Stop editing the register.
2. Make the backup as the real one is made.
3. Restore it into a new directory outside any repository.
4. Run the drill with the register directory and the restored directory.
5. Remove the restored copy.
6. Note the drill privately (the date and the result line), not here.

Spec 427 approves no off-host destination, cloud sync or supplier access. An off-host copy needs the maintainer's approval through the access process; until then the drill's last line is the register's true state.

## The Hardware screen of the console (spec 446)

The maintainer console has a seventh screen, Hardware (`/hardware`). It shows what the hardware evidence summary holds and changes nothing: it has no control, makes no request but `GET /state`, and links only to `hardware/status.yaml` and this guide on GitHub.

**What feeds it.** The public record (`hardware/status.yaml`), the rig host's one read-only observation of the serial listing, and, when the scheduler's configuration has a `hardware_reminders` block, the private register that block names (the same register and the same due rule as the reminders, so the two cannot disagree about what is due today). Nothing is copied from the register but the version 5 summary's closed fields; no path, free text, date to the minute or price reaches the console.

**The ten-minute step.** When the configuration has a `console` block, the scheduler runs `node tools/hil/src/console-evidence.ts` on its first pass and then at most every ten minutes, validates the one line it prints against `schemas/scheduler/hardware-console-evidence.json`, and keeps the accepted document in `hardware/console-evidence.json` of its state directory. The snapshot carries that file whole or not at all. A failed read keeps the earlier document and records the reason; the step never delays or gates a stage and sends no notification.

**What the screen answers.** First, what the rig can establish today: serial work needs a current serial candidate on the rig host and no conflict between the report and the observation; optical and on-panel checks are only ever what the maintainer reported. A serial candidate and a green HIL run do not establish the board's identity, the carrier, the ribbon, the panel, external power or optical output. The result of the last HIL run is not on this screen (the design's planned child `hardware-hil-run-evidence` carries it). Then the prototype's gates, the order's separate job states, each action's owner and due state, the supplier checks, the units and their acceptance, and a bounded history of the kept observations.

**Old evidence.** Evidence is old when the snapshot is more than 30 minutes newer than the summary, when the last read failed, or when the console's own snapshot is stale. Old evidence stays on the page under a notice that says when it was made and, for a failed read, why; every age is then stated as of that instant and the serial answer is "Not established". Three missed steps make the evidence old, since an observation of the rig host is current for 15 minutes.

**What `unavailable` means.** A section the reader could not fill shows its heading, "Unavailable" and one sentence, and none of its gates, checks or counts: `no-producer` means nothing reads that source on this host yet (for example, no `hardware_reminders` block, so no register); `source-missing` means the register file is not there; `source-unreadable` means it could not be read; `source-malformed` means it is not a valid register, so nothing of it is shown. None of these is shown as a pass, and the screen has no overall "ready" indicator.

## Supplier reconciliation (spec 429)

A selected BOM, a placement preview and a final engineering report are different stages of evidence, and a cancelled job's report says nothing of its replacement. The reconciliation compares, offline and read only, the package of this repository, the files the supplier returned and what the maintainer transcribed, and gives nine checks, each `met` or `open`. It reads no network, writes nothing, sets no gate and approves nothing: only the maintainer changes a gate in `status.yaml`, and a `met` check is not that change.

**The requirements file.** One public file per revision, `hardware/carrier/assembly-requirements.yaml` for A2, with `schema: panelator-assembly-requirements`, `version: 1`, `revision`, `manifest` (a relative path from the file), `bom`, `placements` and `fabrication` (file names beside the manifest, each a key of its `outputs`), `rotation_corrections` (a list of `{ references, degrees }`, empty until the maintainer writes approved corrections) and `confirmations` (a list of `{ id, reference, kind: connector, contacts, anchors }` or `{ id, reference, kind: process, max_celsius, max_seconds }`). Every count comes from the package's own files. Any other document is refused whole.

**Three more lists in the register** (new keys of a version 1 register; each entry names an attempt, and only entries naming the current attempt count). Invented examples:

```yaml
exports:                        # a file saved from the supplier, under the register directory
  - { id: "exp-bom", attempt: "try-2", kind: "selected_bom", file: "try-2/selected-bom.csv", sha256: "<64 hex digits recorded when saved>", observed: "2026-12-21" }
  - { id: "exp-rep", attempt: "try-2", kind: "final_engineering_report", file: "try-2/report.csv", sha256: "<64 hex digits>", observed: "2026-12-22", stated_assembled: 51 }
  - { id: "exp-sub", attempt: "try-2", kind: "submitted_file", role: "bom", file: "try-2/submitted-bom.csv", sha256: "<64 hex digits>", observed: "2026-12-21" }
confirmations:                  # what an engineering source confirmed, transcribed by hand
  - { attempt: "try-2", requirement: "j4-four-contacts-and-two-anchors", source: "final-engineering-report", state: "confirmed", contacts: 4, anchors: 2, observed: "2026-12-22" }
dispositions:                   # the maintainer's own decision about one export
  - { attempt: "try-2", export: "exp-rep", by: "maintainer", decision: "accepted", observed: "2026-12-23" }
```

`kind`: `submitted_file` (with `role` `bom`, `placements` or `fabrication`), `selected_bom`, `placement_preview`, `final_engineering_report`. `source`: `final-engineering-report`, `manufacturer-statement`, `placement-preview`, `reference-image`, `part-listing`. Which entry counts is decided as for observations: the latest day, then the last listed. `file` is a relative path of at most 8 segments of letters, digits, `.`, `_` and `-`; the reader refuses an absolute path, `..`, a link, a path through a link, and `register.yaml` itself, and opens a regular file of at most 1 MiB whose SHA-256 equals the recorded `sha256` (a file edited after saving no longer counts). A `placement_preview` is counted and never opened.

**The export table.** A `selected_bom` or `final_engineering_report` file is UTF-8 CSV (double-quoted fields allowed, one header row, at most 10000 rows) with the columns `Designator`, `LCSC Part #` and `Assembled` (`yes` or `no`); a final report may also have `Rotation` (a number) and `Rotation basis` (`absolute` or `relative`). A `Designator` cell may hold several references separated by commas. Other columns are skipped unread. A file in another form (a PDF, a picture, a spreadsheet, a missing column, a repeated reference) reads as incomplete, never as a guess: transcribe it into this form by hand.

**The nine checks.** `met` only on evidence of the right stage; anything missing, changed, substituted, omitted, incomplete or unreadable leaves it `open`, with at most three reasons.
- `local_package`: the three package files hash to the manifest, their references are the same set and as many as the manifest's `components`. Reasons: `requirements-unreadable`, `local-hash-drift`, `package-inconsistent`. While it is open every other check is open with `package-changed`.
- `submitted_package`: a submitted file of each role has the manifest's hash and the attempt's package in the register holds the fabrication hash. Reasons: `submitted-files-absent`, `submitted-hash-drift` (then the seven later checks are open with `package-changed`), `export-unreadable`, `export-hash-drift`.
- `selected_bom`: every required reference is `yes` with the package's part and no other reference appears. Reasons: `export-missing`, `export-unreadable`, `export-hash-drift`, `export-incomplete`, `omission`, `substitution`, `unexpected-reference`.
- `all_placements` and `matching_parts` come from the final report only: nothing omitted, no other reference and the report's own stated count agrees; every assembled reference has the package's part. A preview alone gives `preview-only`.
- `orientations`: an `absolute` rotation agrees with the package's angle modulo 360 (within 0.01); a `relative` rotation is a correction, never an angle: it agrees only when it is 0 or the correction the requirements expect (`rotation-corrected` otherwise). No value or basis: `rotation-basis-unknown`. An absolute value that differs: `rotation-differs`.
- `connector_confirmations` and `process_confirmations`: each requirement has a `confirmed` entry from `final-engineering-report` or `manufacturer-statement` whose integers satisfy it (a connector's contacts and anchors equal; a process's limits at most the required ones), and a connector's reference is assembled in the report. A preview, a reference image or a part listing meets nothing (`confirmation-not-engineering`); also `confirmation-missing`, `confirmation-differs`.
- `human_disposition`: the maintainer's own `accepted` disposition names the report that is in use (`disposition-missing`, `disposition-rejected`). It records a human decision; the tool makes none, and no other check depends on it.

A cancelled attempt's entries are never used for its replacement (`export-missing` and the like, not `omission`); with no current attempt every check but the package is open with `no-current-attempt`; an attempt whose own disposition is `cancelled` carries `attempt-cancelled`.

**What leaves, and what never does.** The summary's `reconciliation` section holds the nine states, their reasons, counts (`required`, `selected`, `assembled`, `omitted`, `substituted`, `rotation_changes`, `exports_other_attempts`), the revision label and an age in days (`current` up to 14 days, `stale` beyond; a stale result keeps every state). No reference, part number, hash, angle, file name, path or supplier text leaves, in the summary, in a log or in an error. Two conflicts join the others: `reconciliation-open-for-passed-gate` (a gate is `passed` while its check is `open`) and `reconciliation-revision-differs`; a conflict changes no gate and no check.

**Command.** `node tools/hardware-check/src/reconciliation-summary.ts --register <dir> --zone <zone> --hour <hour> [--requirements <file>]` prints the version 4 summary as one line of JSON and exits 0, also when the register, an export or the requirements cannot be read (the summary says so). Exit 2 for a usage error or a register directory inside this repository; exit 1 for any other failure. Messages carry no path. The zone and the hour are those of the reminder command. No CI workflow, stage or scheduler runs it.

## Supplier sources and what stays manual (spec 434)

**The finding, read on 2026-12-24: no input of the reconciliation can be read by a program today.** Each claim below is what a public JLCPCB page said when it was requested once, anonymously, without a browser, a login or a form. None was checked against an account, an order or the supplier. The map is `hardware/supplier-capabilities.yaml`; its parser is `parseCapabilities` in `tools/hardware-check/src/supplier-capabilities.ts`. The map has no level that claims automatic support, so it cannot say more than was read.

**The seven sources.**
- [API Platform](https://api.jlcpcb.com/): names a PCB API (quotations, ordering, order status tracking), a stencil API, a 3D printing API and a components API, for enterprise users and distributors; steps are to apply, create an app and develop. Names no assembly API.
- [API access application](https://jlcpcb.com/help/article/jlcpcb-online-api-available-now) (page dated 2026-11-10): four APIs (PCB, SMT stencil, 3D printing, parts). Not every application is approved; each is reviewed on the applicant's orders, company and business. It names no assembly API, permission scope, read-only key or rate limit.
- [API Docs](https://api.jlcpcb.com/docs/start): **not readable**. The response was a page frame without documentation text, so no endpoint, field, authentication scheme, permission or limit is known.
- [BOM file article](https://jlcpcb.com/help/article/bill-of-materials-for-pcb-assembly) (2026-09-09): the upload format `Comment`, `Designator`, `Footprint`, as `.csv`, `.xls` or `.xlsx`; designators are capitalised for production. Its sample file was **not opened**.
- [Pick and place article](https://jlcpcb.com/help/article/pick-place-file-for-pcb-assembly) (2026-09-09): the upload format `Designator`, `Mid X`, `Mid Y`, `Layer`, `Rotation`. Its sample file was **not opened**.
- [Order tracking article](https://jlcpcb.com/help/article/51-How-to-Track-My-Order) (2026-11-16): a signed-in account shows file review and order status, order details, production progress and shipment tracking. It names no export file and lists no status word.
- [PCB Assembly FAQs](https://jlcpcb.com/help/article/pcb-assembly-faqs): describes the placement list and says nothing of a downloadable engineering report, a placement review, a rotation correction or a production-file confirmation.

**The twelve inputs.** Levels: `not-applicable` (nothing for a program to read), `none-documented` (no page documents a way), `named-unspecified` (an overview names that kind of data; that is a name, not support).

| Input | Level | Gaps | Manual step |
|---|---|---|---|
| `submitted_file:bom` | `not-applicable` | `no-read-back` | `hash-own-file` |
| `submitted_file:placements` | `not-applicable` | `no-read-back` | `hash-own-file` |
| `submitted_file:fabrication` | `not-applicable` | `no-read-back` | `hash-own-file` |
| `selected_bom` | `none-documented` | `no-assembly-interface`, `no-export-format`, `column-absent` | `transcribe-table` |
| `placement_preview` | `none-documented` | `no-assembly-interface`, `no-export-format` | `save-unopened` |
| `final_engineering_report` | `none-documented` | `no-assembly-interface`, `no-export-format`, `column-absent`, `rotation-basis-undocumented` | `transcribe-table` |
| `confirmation:connector` | `none-documented` | `no-assembly-interface`, `no-export-format` | `record-confirmation` |
| `confirmation:process` | `none-documented` | `no-assembly-interface`, `no-export-format` | `record-confirmation` |
| `disposition` | `not-applicable` | none | `record-disposition` |
| `observation:fabrication` | `named-unspecified` | `status-words-undocumented`, `reference-not-read`, `access-not-granted` | `record-observation` |
| `observation:assembly` | `none-documented` | `no-assembly-interface`, `no-export-format`, `status-words-undocumented` | `record-observation` |
| `observation:shipment` | `named-unspecified` | `status-words-undocumented`, `reference-not-read`, `access-not-granted` | `record-observation` |

The three `observation:` inputs are the register's own (spec 427), not the comparison's. The gaps mean:
- `no-read-back`: nothing documented returns the files the supplier holds, so the hash is of your own file.
- `no-assembly-interface`: no documented API is named for assembly orders.
- `no-export-format`: the evidence is a page of a signed-in account; no file format is documented for it.
- `column-absent`: the nearest documented format lacks a column the export table needs.
- `rotation-basis-undocumented`: no page read says whether a rotation the supplier shows is an absolute angle or a correction.
- `status-words-undocumented`: no page read lists the supplier's status words, so none maps to the register's states.
- `reference-not-read`: the endpoint reference was not readable.
- `access-not-granted`: use needs an application the supplier approves.

**The six manual steps** (what you do):
- `hash-own-file`: hash each file as you upload it, at upload time, and record it as a `submitted_file` export.
- `transcribe-table`: write the supplier's page into the export table by hand, with `Assembled` for every reference and, for a report, the `Rotation basis` the supplier's page states; leave the cell empty when it states none (the orientation check then stays open with `rotation-basis-unknown`, so a copied rotation is never read as agreement).
- `save-unopened`: save a preview and register it, knowing it meets nothing.
- `record-confirmation`, `record-disposition`, `record-observation`: make the register entry; the form of a confirmation and a disposition is in "Supplier reconciliation (spec 429)" above, and the form of an observation in "The private order register".

**What a file in the supplier's format does.** A file in an upload format, an `.xls` or an `.xlsx`, reads as incomplete. The reconciliation compares no position and no board side, so a change of `Mid X`, `Mid Y` or `Layer` is not detected. References are kept upper-case, because the supplier capitalises designators and the reconciliation compares a reference exactly.

**The application.** `hardware/carrier/README.md` recorded on 2026-09-19 that an API application was under review. Nothing later is recorded; only the maintainer knows its present state.

**Two proposals, neither approved nor built.**
- `order-status-reader` (a live connector): would read the PCB API's order status with a read-only credential. It needs the supplier to grant access, the endpoint reference to be read, the maintainer's approval, a credential request, a security review and its own spec.
- `saved-page-reader` (a supervised fallback): would parse pages the maintainer, signed in themself, saves into the register directory; no agent signs in. It needs the maintainer's approval, a security review and its own spec.

The maintainer starts either by filing an issue. A proposal is not permission.

**Keeping the map true.** The map is re-read by a new spec when JLCPCB's documentation changes. No tool reads a supplier page.

## Unit acceptance

Spec 427 counts the boards of a receipt; spec 430 lets the maintainer write down which board is which, where it is, what each test showed and whether a person accepted the revision. Three more lists in `register.yaml` (the `version` stays `1`), read only, never appended to or reformatted by a tool. Every entry names a unit or an attempt by an id the maintainer chose; the ids never leave the register. Invented examples:

```yaml
units:                          # one entry per board that arrived; only an entry makes a unit
  - { id: "board-01", attempt: "try-2", kind: "assembled", serial: "fictional-0001" }
  - { id: "board-02", attempt: "try-2", kind: "bare" }
unit_log:                       # dated results, rework and assignments, in the order written
  - { unit: "board-01", event: "result", check: "fit", state: "passed", source: "maintainer", power: "none", peripherals: [], observed: "2026-12-22" }
  - { unit: "board-01", event: "result", check: "optical", state: "passed", source: "maintainer", power: "external", peripherals: ["devkit", "panel"], firmware: "<40 hex digits of the firmware commit>", observed: "2026-12-23" }
  - { unit: "board-01", event: "rework", observed: "2026-12-24" }
  - { unit: "board-01", event: "assignment", to: "rig", peripherals: ["devkit", "panel"], observed: "2026-12-24" }
acceptances:                    # the maintainer's own decision on an attempt's units
  - { attempt: "try-2", decision: "accepted", by: "maintainer", units: ["board-01"], observed: "2026-12-24" }
```

**Words.** `kind`: `assembled`, `bare`. `event`: `result`, `rework`, `assignment`. `check`: `inspection`, `fit`, `polarity`, `power_up`, `electrical`, `firmware`, `optical`. `state` of a result: `passed`, `failed`, `deferred`. `source`: `maintainer`, `hil`. `power`: `none`, `usb`, `external` (there is no word for both; never connect both). `peripherals`: `devkit`, `panel`. `to`: `rig`, `bench`, `storage`, `retired`. `decision`: `accepted`, `rejected`; `by` is `maintainer`. `firmware` is the 40 hexadecimal digits of the commit the board ran. Any other word reads as `unknown` with an issue; keys not named here (serial numbers, measurements, run identifiers, photographs) are skipped unread.

**What a result can establish.** A result stands as `passed` or `failed` only when its setup can show that check; otherwise the check reads `unavailable` (the board did not fail; the check was not made).

| Check | Source | Power | Peripherals | Firmware |
|---|---|---|---|---|
| `inspection`, `fit`, `polarity` | `maintainer` | any word of `power` | any | not needed |
| `power_up`, `electrical` | `maintainer` | `usb` or `external` | any | not needed |
| `firmware` | `maintainer` or `hil` | `usb` or `external` | `devkit` | present |
| `optical` | `maintainer` | `external` | `devkit` and `panel` | present |

**Rules.**
- A unit exists only by its `units` entry; a planned or ordered quantity makes none. The current attempt's units are checked against its receipt: more units than boards received, or more assembled than the assembly observation says, is a conflict.
- The latest entry decides (later day, then later in the file); an older result appended late replaces nothing newer; a newer unreadable word never shows the older one. A `rework` entry sets every check of that unit back to untested: only results listed after it, and not older, count. Write it before retesting.
- Only an `assignment` entry moves a unit; a test never does. A unit with no assignment is `unassigned`. A second unit on the `rig` is a conflict, not a move. The `rig` section of `status.yaml` is still updated by hand, on physical confirmation of the wiring.
- Only the maintainer's own `acceptances` entry is acceptance; passing every test is not. A later `rejected` withdraws an earlier `accepted`. An acceptance that names no passing unit, or that is older than later unit evidence, still reads `accepted` as written, lists a conflict and keeps its gates open.
- A USB-only pass is not an optical result. No state but `passed` counts toward a passing unit (all seven checks passed), a `supports` value or a readiness gate.

**What leaves the register.** Counts (units, assembled, bare, places, checks by state, passing units, reworked, accepted passing), the words of the lists above, booleans (`supports`, the panel on the rig, evidence after acceptance), the nine readiness gates and an age in days (`current` up to 30 days, `stale` beyond; a stale result keeps every count). No unit id, serial, commit, day or measurement leaves in the summary or the report. The projection carries one day, `current.observed_on`, and the summary ages it and drops it. Three readings the code makes where the criteria are silent: with the `units` section unavailable it stays unavailable and none of `acceptance-units-exceed-counts`, `acceptance-units-without-receipt` and `units-installed-exceed-received` is listed (there is no number to compare); each readiness gate is open whenever a section it reads is unavailable, and the sections are `units` (receipt_counted, units_identified, unit_records_consistent), `reported_wiring` and `prototype` (unit_records_consistent), `prototype` (earlier_gates_passed), `reconciliation` (supplier_checks_met) and `actions` (no_open_action), all beside `acceptance`; and the projection holds no other day than `observed_on`.

**Commands.** `node tools/hardware-check/src/acceptance-summary.ts --register <dir> --zone <zone> --hour <hour> [--requirements <file>]` prints the version 5 summary as one line of JSON and exits 0, also when the register cannot be read. `node tools/hardware-check/src/readiness-report.ts` takes the same flags and prints the repeat-order readiness in fixed words: it exits 0 when every gate is met and 1 otherwise. Exit 2 for a usage error or a register directory inside this repository. They read; they flash, reset, order and accept nothing, and no CI workflow, stage or scheduler runs them.

## Unit acceptance checklist

For the person at the bench, one board at a time. Write each entry in `register.yaml` by hand.

1. Count the boards that arrived and write a receipt with that count.
2. Label each board and write its `units` entry (its id, the attempt and whether it is assembled or bare).
3. `inspection`: look over the board unpowered; any power word, source `maintainer`.
4. `fit`: check the fit unpowered; source `maintainer`.
5. `polarity`: check the harness polarity unpowered; source `maintainer`.
6. `power_up`: first power-up on USB or external power, source `maintainer`.
7. `electrical`: measure on USB or external power, source `maintainer`.
8. `firmware`: flash and run the devkit on USB or external power with the devkit attached; write the firmware commit.
9. `optical`: look at the panel on external power with the devkit and the panel attached; write the firmware commit.
10. Write a `rework` entry before retesting a reworked board.
11. Write an `assignment` entry when a board is moved, and update the status record's `rig` section only after seeing the wiring.
12. Write an acceptance entry only as the maintainer's own decision.
13. Run the readiness report.

- Never connect USB and external J4 power at the same time.
- A pass on USB alone is not an optical result.
- Stop at the first failed step and record it.
- The tools read the register; they flash, reset, order and accept nothing.
