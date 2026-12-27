# 561. The `hil.result` event's payload schema names `before`

Status: written 2026-12-27 from the delivery-system design for issue #1730 (a
finding of the standing findings filer, noticed by the plan stage of issue
#1140); specs derived from that design need no maintainer approval
(delivery-system design section 11). It amends no criterion of an earlier
spec and marks none: spec 423 AC-3 says what the `hil.result` payload holds
and that `schemas/scheduler/event.json` names `unread`, and this spec adds
one more named property to the same schema without changing what AC-3 asks.
It is not a correction of spec 255 or spec 423 (spec 200): no acceptance
criterion of either asks the event's payload schema to name `before`.
Class: tooling. Domain: automation (sensitive path tools/scheduler/,
process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board");
[spec 255](../255-soak-reset-count-survives-reflash/spec.md) AC-4 (the
result's optional `before`, `{ firmware_sha, resets }`);
[spec 423](../423-hil-result-read-drops-unknown-properties/spec.md) AC-3 (the
`hil.result` payload is the result without `log`, and the payload schema
names `unread`).

## 1. Goal

`takeResult` (`tools/scheduler/src/firmware/hil.ts`) records a `hil.result`
event whose payload is the parsed HIL result without `log`, with `unread`
added when the read dropped anything (spec 423 AC-3). A result may carry
`before` (spec 255 AC-4), and `HilResult` and
`schemas/scheduler/hil-result.json` name it. The payload schema,
`$defs/payloads/hil.result` in `schemas/scheduler/event.json`, names
`outcome`, `kind`, `sha`, `run_id`, `board`, `tests`, `link`, `reason`,
`unread` and `log: false`, and not `before`. The schema is open, so such an
event validates, but the one property the scheduler passes through that the
list leaves out goes undescribed, and a wrongly shaped `before` would pass
unchecked.

After this spec, the payload schema names `before` with the shape the result
schema gives it, and a test holds that a result with `before` produces an
event that keeps it and validates, and that a payload with a wrongly shaped
`before` is refused.

No type is generated from `schemas/scheduler/`: `tools/schema-types`
generates only from `schemas/product/` (`schemas/README.md`), so nothing is
regenerated.

## 2. Out of scope

- The harness publishing `before` (issue #1142, spec 255's second build).
  Until it is built no posted result carries the property; the scheduler's
  side already passes it through.
- Any change to `schemas/scheduler/hil-result.json`, to `HilResult`, to
  `parseHil` or `takeResult`, to the `hil-read.json` entry, or to the other
  properties of the payload schema, including whether the payload schema is
  open or closed.
- Naming the shapes of the other properties listed as `true` (`board`,
  `tests`, `link` and the rest): each stays as it is.

## 3. Acceptance criteria

- AC-1. **The payload schema names `before`.** Given
  `schemas/scheduler/event.json`, when its `$defs/payloads/hil.result` is
  read, then its `properties` hold `before` as
  `{ "$ref": "hil-result.json#/properties/before" }`, so the payload's
  `before` has exactly the shape the result schema gives it (an object with
  `firmware_sha`, a string or null, and `resets`, an integer or null, both
  required, no other property). `before` is not in `required`; every other
  entry of `properties` and `required` is as on `main`. *(agent's call)* A
  reference instead of a copy keeps one definition, so the two schemas cannot
  drift; `event.json` already references other files' schemas the same way
  (`usage-record.json`, `action-log-entry.json`).
- AC-2. **A result with `before` gives an event that keeps it and
  validates.** Given a completed HIL check run whose result carries
  `before: { firmware_sha: "<40 hex>", resets: 3 }`, when `takeResult` reads
  it for the first time, then it records one `hil.result` event (recording
  validates it against `schemas/scheduler/event.json`, as
  `tools/scheduler/src/events/store.ts` does for every event), and that
  event's payload equals the result without `log`, `before` included
  unchanged. Given a result without `before`, the payload has no `before`.
- AC-3. **A wrongly shaped `before` is refused.** Given a `hil.result` event
  whose payload is otherwise valid, when it is recorded with `before` missing
  `resets` (`{ firmware_sha: null }`), with `resets` a string, or with a
  property `before` does not name, then `recordEvent` throws
  `invalid hil.result event`; with `before: { firmware_sha: null,
  resets: null }` it is recorded. On `main` the first three are recorded,
  which is the test's pre-change failure.

## 4. Interfaces and files

- `schemas/scheduler/event.json`: `before` in the payload definition of `hil.result`
  (AC-1).
- `tools/scheduler/test/firmware.test.ts`: a test for AC-2 and AC-3, beside
  the spec 255 test "validates a result with and without before, and writes
  before_sha and before_resets", using `hilRun` and `hilResult` from
  tools/scheduler/test/helpers/hil.ts unchanged and `recordEvent` from
  tools/scheduler/src/events/store.ts unchanged.

No source file changes: `takeResult` already records `before` in the payload.

Tests that pin the change: searches of the tests for event.json,
`hil.result`, `payloads` and `before` find the payload tests of spec 423 in
`tools/scheduler/test/firmware.test.ts` and
tools/scheduler/test/firmware-driver.test.ts and the kind-list test in
tools/scheduler/test/events.test.ts. None asserts the payload schema's
property list or a payload with a wrongly shaped `before`, and their payloads
carry no `before`, so none of them changes; the new test goes into
`tools/scheduler/test/firmware.test.ts`. Its test "keeps the schema and the
validator closed" walks schemas/scheduler/hil-result.json only, which this spec leaves as it
is, so its count of 5 still holds.

Persistent data stores: none added, moved or reclassified (AGENTS.md,
"Persistent data stores"); the events directory holds the same kind of
record as before.

## 5. Verification

- The test of AC-2 and AC-3 in `tools/scheduler/test/firmware.test.ts` runs
  in `pnpm test`, so CI's required `test` check carries it.
- The implement stage runs the new test on `main`'s schema before changing
  it and reports in the pull request's description that the AC-3 assertions
  fail there (the three wrongly shaped payloads are recorded); the review
  reads that as a claim, and AC-3 is held by the test itself.
- The review checks by reading that the diff changes only
  `schemas/scheduler/event.json` and `tools/scheduler/test/firmware.test.ts`,
  and that in `event.json` it adds only the `before` entry of AC-1.

## 6. Open decisions

None.
