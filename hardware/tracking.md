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

Later parts of the hardware lifecycle exchange one small summary, `panelator-hardware-evidence` version 1 (spec 425), instead of raw records. `summarize` in `tools/hardware-check/src/evidence-summary.ts` makes it, and `tools/hardware-check/src/public-record.ts` reads this directory's `status.yaml` into it. The function builds each field from a fixed list, a calendar day, an instant or a bounded integer, so free text, unknown keys and unlisted words are dropped and counted, never copied. Nothing calls it yet.

- **Words the record may use.** `connection`: `usb-only`, `external-power`, `disconnected`. `devkit`: `ESP32-S3-N16R8`. `stage`: `design`, `awaiting-manufacturer`, `manufacturing`, `shipped`, `received`, `on-hold`, `cancelled`. Each of the eleven gates under `evidence` (`local_design_checks`, `selected_bom_match`, `placement_preview`, `final_assembly_report`, `j4_four_contacts_and_two_anchors`, `j3_max_220C_10s_process`, `manual_placement_approval`, `receipt`, `fit_and_polarity`, `electrical_validation`, `optical_validation`): `passed`, `confirmed`, `failed`, `pending`, `unconfirmed`, `preliminary-only`, `untested`, `deferred`, `unavailable`. Any other word shows as `unknown` with an issue, and the package's test on this record fails until the lists and the version are extended.
- **Freshness.** A wiring report (`rig.reported_on`) is current for 30 days; the prototype's `checked_on` for 14 days; a host probe observation for 900 s. A day may be one day ahead of UTC (the reporter's zone) and an observation up to 120 s ahead of the clock; a larger lead is refused. A stale report keeps every value and changes none.
- **`optical_checks`.** `unavailable` when the report says no panel is attached, at any age; `reported-available` when it says a panel is attached, is current and does not contradict itself; `unknown` otherwise. `reported-available` is a report, not an observation: no host observation changes it.
- **Version rule.** Any change to the contract (a key, a list member, a bound, a format, a freshness constant) increments `version` in the same pull request, and a reader accepts only the versions it was written for.
