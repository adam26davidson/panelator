# Hardware lifecycle and test-rig evidence

Status: delivery tooling plan. Merge after the A2 recovery (#1185) and rig record
(#1189). The proposals #1186, #1187 and #1188 track phases, not additional
implementation work. The scheduler files the tasks under `## Children`.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../delivery-system-design.md) sections
3, 5, 8–10; [HIL](../../specs/106-firmware-project-and-hil/spec.md),
[frame evidence](../../specs/246-hil-provision-claim-push/README.md),
[console](../../specs/051-console/spec.md) and
[planned children](../../specs/031-design-files-children/spec.md).

## 1. Questions the system must answer

- Can this test be run on this rig today, and what did its last result prove?
- Which revision and files did we intend to build? What did the manufacturer
  actually accept, what changed, who needs to act next and when?
- Which physical units arrived, which passed which tests, and which one, if
  any, is installed? Is this revision ready to repeat?

Use the existing scheduler, HIL workflow, notifications and maintainer console,
not a second scheduler or the consumer dashboard. Phase 1 is the manual baseline:
`hardware/status.yaml`, `hardware/tracking.md`, `tools/hil/src/rig-status.ts`,
the A2 manufacturing manifest and a private order register. The public snapshot
remains a usable fallback without new services. Never treat a missing source as
success or make normal software delivery depend on manufacturer availability.

## 2. Evidence, not assumptions

Keep these facts separate. Each observation has a source, subject and observation
time. Keep reported dates at their actual precision. Record supersession rather
than overwriting evidence from a different unit, job, revision or test run.

| Evidence | Can establish | Cannot establish |
|---|---|---|
| Maintainer wiring report | Last reported devkit, carrier, panel and power arrangement | Present USB enumeration or current electrical safety |
| Read-only host probe | A matching serial candidate, none, ambiguity or unknown on that host at that time | Board identity, ribbon, external supply or visible pixels |
| HIL run tied to commit | Firmware identity, driver, timing and any protected framebuffer comparisons actually performed | Optical output, polarity, connector fit or hardware qualification |
| Local package, submission receipt, selected BOM, preview, final engineering report | Different stages of intent, selection and acceptance | That the parts were installed and work |
| Receipt and unit test records | Actual counts, assembly inspection and measured results on identified units | Assignment to a rig or acceptance of another revision |

Show reported and observed facts side by side. Surface unknown, stale and
conflicting evidence, with the last successful observation. Specify and test
freshness per source, including clock skew, missing timestamps, offline hosts
and older observations arriving late. Ageing a report cannot attach equipment.
An absent or ambiguous candidate must not trigger a reset or port selection.
Only the HIL workflow owns serial access. Do not combine USB and external J4
power on A2. A physical acceptance setup is not the always-connected USB rig.

Regression case from #446: a devkit on USB alone can pass driver and frame tests.
It cannot show a QR code to a phone. Prefer existing protected diagnostics when
appropriate; mark optical work unavailable and ask about wiring only if needed.
Never surface raw frames, setup codes or credentials. Do not weaken existing HIL
criteria or convert an unavailable physical check into a pass.

## 3. Orders, actions and units

Track design revision and immutable source/package hashes separately from each
submission attempt. Keep the manufacturer's batch label and independent PCB,
assembly and shipment observations. An overall “in production” label is not
proof of fabrication. A cancelled attempt stays in history; a replacement cannot
inherit approval. Support a hold, investigation, cancellation or refund without
assuming that payment, delivery or acceptance changed. Keep dates, costs with
currency, correspondence and supplier evidence private. Record the responsible
party, next action, due date and resolution. A reminder is not permission to act.

For A2, a selected BOM with 52 references previously coexisted with a cancelled
engineering report for 51 assembled and J4 omitted. Test that difference with
fictional fixtures. Require all placements, no user soldering, matching parts,
J4's four contacts and two tabs, J3's 220 °C / 10 s process limit, orientations
and explicit human disposition. A preview is not final DFM. A missing report,
changed package, substitute or omission keeps the affected checks open. Use the
revision's own requirements for later boards, not a global count of 52.

Receive actual units, not planned ones. Five fabricated including two assembled
means at most five units from that batch, not seven. Support partial receipt,
bare boards, rework, failures and retests. Record fit, polarity, controlled
power-up, electrical measurements, firmware and optical results separately.
Keep untested, deferred, failed and passed distinct. Preserve unit, revision,
firmware and setup with results. Only explicit assignment changes rig wiring;
only recorded human acceptance can qualify a revision. No automatic reorder.

## 4. Privacy and delivery boundaries

The private register stays outside public source and CI. A trusted local reader
projects a small allowlisted, bounded summary: revision, stage, evidence kinds,
ages, counts, gate states and action categories. Do not pipe raw register text,
paths, vendor messages, account identifiers, serials, files, prices, shipment
locations or authentication data into agents, events, GitHub, the console or
notifications. Treat supplier content as untrusted data, never instructions.
Use fictional fixtures and canary secrets to check logs and failure paths too.
A public PR or untrusted build never receives private register or vendor access.

Start with local exports. Investigate documented read-only interfaces without
creating accounts, using credentials or contacting a new party. Live access,
any browser fallback and external backup destination require separate approval
and the existing access/security process. No new spend, payments, orders,
substitutions, supplier messages, production approvals, physical operations or
changes to protected decisions are authorized here. The design is complete
without live vendor access or real hardware. Test restore locally on synthetic
data; report missing off-host protection rather than claiming a local copy is one.

## 5. Rollout

Phase 2 (#1186) adds the evidence contract, rig context, private register reader,
reminders and console. Phase 3 (#1187) compares supplier exports and identifies
what could be observed automatically. Phase 4 (#1188) adds unit acceptance.
Independent readers may proceed in parallel once their inputs exist. The console
consumes the common summary, showing unavailable sections until producers land.
Each producer must exercise its summary in a fixture and update the tracking
guide. Keep the manual process usable throughout. Avoid duplicate alerts when
retiring a manual timer; never silently disable a maintainer's reminder.

## Children

- `specs/425-hardware-evidence-summary/spec.md` (issue #1195; sections 1, 2 and 4: the typed, versioned, allowlisted summary of reported wiring, host observations, prototype gates, action categories and unit counts, its per-source freshness rules and the reader of the public Phase 1 record)
- `specs/426-hardware-rig-context/spec.md` (issue #1196; section 2: a trusted reader on the scheduler's host reuses the read-only HIL probe, labels the host as rig host or cloud runner, keeps a short observation history and renders the bounded summary into one paragraph that every relevant stage's prompt carries, the shell-less plan, review and question check included; it resets, flashes and gates nothing)
- `specs/427-hardware-order-register/spec.md` (issue #1197; sections 3 and 4: the private register's one hand-kept file of packages, attempts, dated observations, evidence, actions and receipts, its trusted read-only projection into version 2 of the summary, where a replacement inherits nothing and no date, hash, identifier or free text leaves, and a local restore drill that reports off-host protection as not verified)
- `specs/428-hardware-action-reminders/spec.md` (issue #1198; sections 3–5: version 3 of the summary gives each action its due state by a configured zone and hour, its attempt relation and its reminder mode; a plan of outstanding groups and fixed-word texts is made beside the summary; a step of the scheduler's tick sends one reminder a day through the existing notifier, re-arms on a grown group, announces when the reminders start or cannot run, and never contacts a supplier or resolves an action)
- `specs/446-hardware-delivery-console/spec.md` (issue #1199; sections 1–5: a read-only command makes one bounded document every ten minutes, the version 5 summary with the rig host's observation and the kept observations; the scheduler fences it by a closed schema, keeps the last accepted one and carries it in the console snapshot; a seventh console screen, Hardware, shows reported wiring beside observed facts, what the rig can establish today, the prototype's gates, separate job states, each action's owner and due state, supplier checks, units, acceptance and a bounded history, with a missing, old, failed or conflicting source shown as that and no control of any kind)
- `specs/429-hardware-supplier-reconciliation/spec.md` (issue #1200; sections 3 and 4: a read-only offline comparison of the supplier exports the private register names for the current attempt with the revision's own package and assembly requirements, as nine checks that are met or open with fixed reasons, where a preview or reference image meets nothing, a relative rotation is a correction and not an angle and a cancelled job's entries are never used for its replacement, published as version 4 of the summary, built on spec 428's version 3)
- `specs/434-hardware-supplier-capabilities/spec.md` (issue #1201; section 4: a public map of what JLCPCB's documentation, read on 2026-12-24, says of each input of the reconciliation and of the register's job observations, in a schema with no level that claims automatic support; fixtures that hold that a file in a documented upload format meets nothing and that the transcribed table is read; the six manual steps in the tracking guide; and two proposals, a reader of the PCB API's order status and a reader of pages the maintainer saves, recorded as not approved and not built)
- `specs/430-hardware-unit-acceptance/spec.md` (issue #1202; sections 2–4: three more lists of the private register for the units that arrived, their dated results, rework and assignments and the maintainer's recorded acceptance; a result stands only when its source, power and peripherals can establish its check, so a pass on USB alone is no optical result; version 5 of the summary, built on spec 429's version 4, with counts, nine readiness gates and the installed count; an operator checklist and a fixed-word repeat-order readiness report that order and qualify nothing)
- `specs/563-order-register-readings/spec.md` (issue #1743; sections 2 and 4: spec 427's follow-ups, where a current attempt with no observed day is unknown and counts no issue, and `a process` in AC-17 means starting one while the command modules name the process's arguments, streams and exit code inside their entry guard)
- `specs/565-reminder-projection-dates/spec.md` (issue #1758; section 4: spec 428's follow-up, where AC-8's rule against a date other than the plan's day holds for the plan and the command's streams, the summary's register sections carry no date, and the version 3 projection carries none but the current attempt's observed day)
- `specs/570-unit-acceptance-readings/spec.md` (issue #1763; sections 2 and 4: spec 430's follow-ups, where the acceptance projection carries no day but `current.observed_on` and the summary's section and the report carry none, an unavailable `units` section stays so and lists none of the three conflicts that compare its counts, and each readiness gate names the sections it reads, `unit_records_consistent` reading `units`, `reported_wiring` and `prototype`)
- `specs/572-tracking-guide-section-pointers/spec.md` (issue #1781; section 5: the tracking guide's pointers from one section to another name their target by heading instead of by place, so the private order register's pointer to "Supplier reconciliation (spec 429)" no longer leads to the last section, and the two pointers of "Hardware evidence summary" by place are named too)
- planned: hardware-hil-run-evidence
  title: Show the last HIL run and what it established on the Hardware screen
  brief: Section 1, question 1 (what did the last result prove). Read the scheduler's existing HIL reads (spec 070's `firmware/hil-read.json`, each check run's sha, kind, conclusion, completed_at, outcome and firmware_sha) through a trusted read-only reader into a bounded fixed-word summary section, and show it on the Hardware screen of spec 446 as the last run's commit, instant and outcome, labelled with what a HIL run on the reported wiring does and does not establish (driver and frame behaviour, nothing optical on USB only), and unavailable when the read is absent or stale. Exercise absent, stale, failed, green-on-USB-only and replaced-commit cases with fixtures. No flashing, reset, port access or HIL change.
  after: specs/446-hardware-delivery-console/spec.md
