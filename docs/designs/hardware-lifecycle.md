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

- planned: hardware-evidence-summary
  title: Define a bounded hardware evidence summary and freshness rules
  brief: Sections 1, 2 and 4. Read the public Phase 1 record and define a typed, versioned allowlist for reported wiring, host observations, prototype gates, action categories and unit counts. Keep source times and unknowns distinct. Test stale, contradictory, malformed, missing, out-of-order and sensitive inputs with deterministic clocks. No private access, polling, UI or workflow changes in this child.
  class: class:tooling
- planned: hardware-rig-context
  title: Supply dated rig evidence to pipeline stages without opening the serial port
  brief: Section 2. Reuse the read-only HIL probe on the trusted rig host. Carry only the bounded summary into relevant stages, including shell-less planning, review and question checking. Distinguish the host from cloud runners. Test the USB-only QR regression, disconnected and multiple candidates, stale evidence, and later explicit wiring changes. Do not reset, flash, inspect frames or change HIL verdicts.
  after: hardware-evidence-summary
  class: class:tooling
- planned: hardware-order-register
  title: Read private prototype history locally and publish only sanitized engineering state
  brief: Sections 3 and 4. Specify a backward-compatible private register and a trusted read-only projection into the shared summary. Model replacement attempts, package identity, independent fabrication and assembly states, actions, receipts and unavailable evidence. Document a private backup and restore drill. Test synthetic histories, missing access and canary redaction, including errors. No real order data, credentials, cloud sync or supplier access.
  after: hardware-evidence-summary
  class: class:tooling
- planned: hardware-action-reminders
  title: Remind the maintainer of outstanding hardware actions without contacting suppliers
  brief: Sections 3–5. Use existing delivery notifications for due follow-ups, holds and pending placement review from sanitized summaries. Define owner, due time, timezone and resolution semantics. Deduplicate across restarts and retries, re-arm on genuinely new work, and handle replacements, stale data and manual reminder migration. Test with a fake clock and notification sink. Never send vendor messages or authorize action.
  after: hardware-order-register
  class: class:tooling
- planned: hardware-delivery-console
  title: Show hardware evidence, pending actions and acceptance history in the delivery console
  brief: Sections 1–5. Use the existing authenticated delivery console and its design and visual review stages. Show reported wiring beside timestamped rig observations, HIL limits, prototype stage, separate job states, action owner, due status, gates and bounded history. Render missing producers without false success. Exercise USB-only, offline, conflicting and replacement cases, snapshot size limits and privacy with fixtures. No procurement controls.
  after: hardware-rig-context, hardware-action-reminders
  class: class:tooling
- planned: hardware-supplier-reconciliation
  title: Compare offline supplier exports with the exact submitted package and final assembly requirements
  brief: Sections 3 and 4. Build a read-only offline comparison for local manifest, submitted files where available, selected BOM, placements and final DFM. Distinguish reference images from engineering acceptance, relative rotations from absolute angles and cancelled jobs from replacements. Cover the A2 connector and process gates, omissions, substitutions, hash drift, incomplete reports and untrusted input. Publish only bounded gate results. No live access or approval.
  after: hardware-order-register
  class: class:tooling
- planned: hardware-supplier-capabilities
  title: Document supported read-only manufacturer status sources and remaining manual checks
  brief: Section 4. Map documented JLCPCB APIs and export formats to the reconciliation inputs, including availability, permissions, limits, unsupported fields and how a maintainer can supply evidence manually. Validate the mapping with offline fixtures. Record any proposed live connector or supervised fallback as separate work requiring approval. Do not log in, request credentials, scrape accounts or contact suppliers.
  after: hardware-supplier-reconciliation
  class: class:tooling
- planned: hardware-unit-acceptance
  title: Track received boards, rig assignment and prototype qualification by unit
  brief: Sections 2–4. Extend the private register for units, revision and batch linkage, attached peripherals, firmware and test evidence. Project only sanitized counts and gates. Test partial receipt, two assembled within five total, rework, retests, changing a rig assignment and a USB-only pass that cannot establish optical acceptance. Provide an operator checklist and repeat-order readiness report, not automated hardware operations, qualification or purchasing.
  after: hardware-order-register
  class: class:tooling
