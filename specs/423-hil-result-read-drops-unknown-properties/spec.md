# 423. The scheduler's read of a HIL result drops a property it does not know, so one PR can add one

Status: written 2026-12-24 from the delivery-system design for issue #1140 (a
finding of the fix stages of issue #508); specs derived from that design need
no maintainer approval (delivery-system design section 11). Amends
[070-test-board](../070-test-board/spec.md) AC-2 (what makes a HIL output
invalid, and the `hil.result` payload; AC-1 to AC-3 here) and section 8 (how
the result contract grows; AC-5 here), each marked in this spec's PR. Spec 070
is built (issue #132 is closed), so the marks are plain and this spec's build
carries them out. *(agent's call)* The issue offers two fixes and leaves the
choice to this spec: it takes the tolerant read, and writes down the rule for
the growth the tolerant read cannot cover (section 5).
Class: tooling. Domain: automation (sensitive path `tools/scheduler/`,
process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": firmware is tested on a real test
board, and the board's tests gate a firmware PR);
[spec 070](../070-test-board/spec.md) AC-2 (the board gate reads the HIL
check and its result) and section 8 (the HIL job contract);
[spec 106](../106-firmware-project-and-hil/spec.md) AC-10 (the result the
harness writes and posts);
[spec 255](../255-soak-reset-count-survives-reflash/spec.md) section 4, "Two
builds", and section 5, "Why two builds, and not a switch or a split" (the
case that found the problem);
[ADR 0013](../../docs/decisions/0013-test-board-gate-before-firmware.md) (the
harness is the firmware's own verification, meeting spec 070 section 8).

## 1. Goal

The `hil` board job runs the harness of the commit under test, so on a pull
request it runs the PR's harness. The scheduler that reads the result is the
one deployed from `main`: `parseHil` validates the check run's `output.text`
against `schemas/scheduler/hil-result.json` as `main` has it, and that schema
closes the result and every object inside it with `additionalProperties:
false`. A PR whose harness adds a property to the result therefore fails its
own required `hil` check with `HIL result invalid: / must NOT have additional
properties`, whatever the same PR does to the schema and the scheduler,
because neither is deployed until the PR has merged. PR #1112 (spec 255) spent
several fix runs on this before spec 255 was re-planned into two builds, the
scheduler's first. No rule says so anywhere a later spec would look, and two
chains for one optional property is a high price.

The same closed read has a second cost, which nobody has met yet. The
scheduler restarts on a merge that changes `tools/scheduler/` only once its
running stages have ended. A result that `main`'s harness posts between such
a merge and the restart, the merged commit's own `main` run among them, is
read by the old scheduler. With a closed read it is invalid, and a check run
is read once: the entry it leaves in `hil-read.json` has no outcome, no later
read corrects it, and a release's soak that holds such an entry is not clean.

After this spec the scheduler's read is tolerant in one respect only: a
property the schema does not name is dropped before the result is validated,
and the names of what was dropped are kept in the `hil.result` event. Every
property the schema does name is validated as before, and the board gate, the
board's state and the promotion criteria read only those. The schema file
stays closed, because the harness validates its own result against the schema
of its own commit before it posts it, and that is where a misspelt property
is caught. So a spec that adds an optional property to the result is built in
one PR. What the tolerant read cannot cover (a new enum value, a changed known
property, a property whose every value must be read) still lands scheduler
first, and that rule is written in spec 070 section 8, in `tools/README.md`
and in the schema's description.

## 2. Out of scope

- The harness. Nothing under tools/hil/ changes: its own check of the result
  against the schema of its commit (`schemaErrors`) stays as it is.
- The workflow `.github/workflows/hil.yml`, the firmware, and the paths that
  trigger the board job.
- What the schema requires, and the type, range and enum of every property it
  names. No property is added to the result.
- The scheduler's other schemas and their readers. They validate files the
  scheduler or an agent of the same deployment writes, and stay closed.
- How two builds are arranged when they are needed. Spec 255 AC-8 and its
  section 4 show one way (the second build a correction issue filed from a
  finding of the first); this spec prescribes none.
- Spec 255's own two builds, which stay as that spec plans them.
- When the scheduler restarts after a merge.

## 3. Acceptance criteria

- AC-1. **A property the schema does not name is dropped before the result is
  validated.** Given a completed HIL check run whose `output.text` is a JSON
  object, when the scheduler reads it (`parseHil` in
  `tools/scheduler/src/firmware/hil.ts`), then every property that
  `schemas/scheduler/hil-result.json` does not name is removed first, in each
  object the schema closes with `additionalProperties: false`: the result
  itself, `board`, each entry of `tests`, `before` and `link`. What remains
  is validated against the schema exactly as before, and a result that is
  valid without the dropped properties is read as valid: `parseHil` returns
  `{ ok: true, result, unread }`, where `result` holds no property the schema
  does not name and `unread` lists what was dropped. An entry of `unread` is
  `/` followed by the property names from the top of the result down to the
  dropped property, joined by `/`, with the index of a `tests` entry left
  out; each entry appears once, and the list is sorted by code unit. So:
  - a valid result with the extra top-level property `extra` gives `ok` and
    `unread: ["/extra"]`;
  - one with `board.free_stack` gives `["/board/free_stack"]`;
  - one whose two `tests` entries each carry `attempts` gives
    `["/tests/attempts"]`;
  - one with the unknown top-level object `x: { y: 1 }` gives `["/x"]` (an
    unknown property is dropped whole, whatever it holds);
  - one with all of these gives
    `["/board/free_stack", "/extra", "/tests/attempts", "/x"]`.

  Given a result with no such property, then `unread` is `[]` and the read is
  as it was. Only a plain object in a place where the schema describes an
  object is walked: a value of another type there (`board` a string, `tests`
  an object) is left as it is, and validation refuses it as before.
- AC-2. **Everything the schema names is still enforced.** Given an output
  that is not JSON, is not an object, lacks a required property, or holds a
  named property whose value the schema refuses (a wrong type, a number out
  of range, a `sha` that is not 40 hex digits, a `log` over 32768
  characters, an enum value the schema does not list such as `outcome:
  "weird"` or a test's `cause: "rig"`), then `parseHil` returns `{ ok: false,
  error }` and the check counts as failed with the single line `HIL result
  invalid: <first error>`, as spec 070 AC-2 says. Given such an output that
  also carries an unknown property, then it is equally invalid, and the error
  is that of the named property: no error of the scheduler's read says `must
  NOT have additional properties`. The dropped properties change no named
  property's value.
- AC-3. **The same read everywhere, and the event says what was dropped.**
  Every reader of a HIL result goes through `parseHil` (the board gate, the
  run to repeat after a board block, the board wait, and the release step's
  `takeResult`), so AC-1 holds for a result of kind `pr`, `main` and `soak`
  alike. Given a firmware PR at verify whose latest HIL check run concluded
  `success` with a result of `outcome: pass` that carries an unknown
  property, then the check counts as passed and the chain goes on as for a
  result without it; the board's state, the `hil-read.json` entry and the
  `ci.check` event are those of the same result without the property. The
  `hil.result` event of a first read has as its payload the result without
  `log` and without the dropped properties, and, when `unread` is not empty,
  the property `unread` holding that list; given nothing was dropped, the
  payload has no `unread`. `schemas/scheduler/event.json` names `unread` in
  `$defs/payloads/hil.result` as an array of strings with at least one
  entry.
- AC-4. **The schema stays closed, and so does the harness's own check.**
  `schemas/scheduler/hil-result.json` keeps `additionalProperties: false` on
  the result and on `board`, the `tests` entry, `before` and `link`, and
  `validate("hil-result", data)` still refuses an unknown property: the
  tolerance is `parseHil`'s, not the schema's or the validator's. A test of
  the scheduler reads the schema file and asserts that every object schema in
  it that has `properties` has `additionalProperties: false`, so that a later
  change cannot open the schema, and with it the harness's check of its own
  result (`schemaErrors` in tools/hil/src/result.ts reads the same file),
  without failing a test. The implementation changes nothing under
  tools/hil/, firmware/ or .github/, so the board job does not run on its
  PR.
- AC-5. **The rule for growing the result is written where its authors
  look.** The section "Firmware: the test board and the release channels" of
  `tools/README.md` gains a paragraph that starts `**Growing the HIL
  result.**`, and the `hil/` entry at the top of that file gains one sentence
  that points to it by that name. The `description` of
  `schemas/scheduler/hil-result.json` gains a sentence saying that the
  scheduler's read drops a property the schema does not name (spec 423) and
  that `tools/README.md`, "Growing the HIL result", has the rule; nothing
  else in that file changes. The paragraph says, in its own words:
  1. The board job runs the harness of the commit under test. The scheduler
     that reads the result is the one deployed from `main`, with `main`'s
     schema, until the PR has merged and the scheduler has restarted.
  2. One PR is enough for a new optional property, in the result or in an
     object inside it. The PR adds it to the schema, to the harness and to
     what the scheduler reads. The scheduler on `main` drops the property
     from the PR's own results and names it in the `hil.result` event's
     `unread`.
  3. A new property is optional, because a branch cut before the change runs
     an older harness whose results must still validate.
  4. The scheduler's part lands first, in an earlier PR that changes nothing
     that triggers the board job, and is deployed (the scheduler has
     restarted on it) before the PR with the harness's part is verified,
     for: a new value of an enum (`outcome`, `kind`, a
     status, `cause`, `host`); a changed type, range or meaning of a property
     the schema already names; and a new property of which the scheduler must
     read every value from the first result that carries it. The last is
     because results posted between the merge and the scheduler's restart are
     read by the old scheduler, which drops the property, and a check run is
     read once.
  5. Spec 255 section 4, "Two builds", is a worked case of item 4.

  Spec 070 section 8 carries this spec's mark, which states the rule in one
  clause; the mark is written by this spec's PR, and the implementation
  changes no `spec.md`.

## 4. Interfaces and files

Scheduler (sensitive path):

- `tools/scheduler/src/firmware/hil.ts`: `parseHil` drops the unknown
  properties before it validates; `ParsedHil`'s valid branch becomes `{ ok:
  true; result: HilResult; unread: string[] }`; `takeResult` adds `unread` to
  the `hil.result` payload when it is not empty (AC-1 to AC-3).
- `tools/scheduler/src/schema/validate.ts`: only if the drop is written as a
  function beside the validator, which holds the loaded schemas. `validate`
  itself keeps its behaviour (AC-4), and the scheduler keeps one validator
  (spec 070 section 5).
- Tests: `tools/scheduler/test/firmware.test.ts` gains the cases of AC-1,
  AC-2, the payload of AC-3 and the closed-schema assertion of AC-4;
  `tools/scheduler/test/firmware-driver.test.ts` gains the verify of AC-3 (a
  passing result with an unknown property passes the gate);
  `tools/scheduler/test/helpers/hil.ts` if `hilResult` or `hilRun` needs to
  accept a property outside `HilResult`; `tools/scheduler/test/schema.test.ts`
  if a function added to the validator's module is tested there.

Schemas (not sensitive):

- `schemas/scheduler/hil-result.json`: the `description` only (AC-5).
- `schemas/scheduler/event.json`: `unread` in `$defs/payloads/hil.result`
  (AC-3).

Documents: `tools/README.md` (AC-5).

Not changed: the harness under tools/hil/ and its tests, the workflows under
.github/, the firmware, agents/, and the scheduler's gate, board and release
modules, which read the parsed result as they do now.

The tests that pin what this spec changes: the searches for spec 070's AC-2
and for `parseHil`, `hil-result` and `HIL result invalid` find
`tools/scheduler/test/firmware.test.ts` and
`tools/scheduler/test/firmware-driver.test.ts`. No assertion in them becomes
false: their invalid outputs are `{}`, a `before` without a required
property, and enum values the schema does not list, all still invalid
(AC-2), and their direct calls of `validate("hil-result", ...)` keep their
results (AC-4). Both files gain assertions, as listed above. The harness's
test that its own check refuses an unknown property (tools/hil/test/pure.test.ts,
`schemaErrors({ ...ok(), extra: 1 })`) holds unchanged.

## 5. Design notes (agent's calls)

- **The tolerant read, and the rule beside it.** The issue offers two fixes:
  write the two-build rule down, or let the scheduler's read tolerate what a
  newer harness adds. The rule alone leaves every growth of the result at two
  chains, the second arranged through a finding and a correction issue (spec
  255 AC-8), for what is most often one optional property; and it leaves the
  window between a merge and the scheduler's restart, in which a closed read
  makes a `main` result invalid for good. The tolerant read alone leaves the
  growth it cannot cover (a new enum value, as spec 276's `rig` was) failing
  as PR #1112 did, with nothing written. So this spec does both: the read
  covers the common case in one PR, and the rule covers the rest.
- **The effect on the board gate.** The gate, the board's state and the
  promotion criteria read `outcome`, `kind`, `sha`, `run_id`, `board`,
  `tests`, `before` and `link`. Each is required, typed and bounded exactly as
  before, so no result that was invalid in a property the scheduler acts on
  becomes valid. The closed read was never a defence against a harness that
  misreports: the PR's harness writes the whole result, `outcome: pass`
  included, and the check run's conclusion. What the closed read did catch is
  a result that carries something `main`'s scheduler does not know. Of that,
  the misspelt optional property (`reasn`) is still caught, earlier, by the
  harness's own validation against the schema of its own commit before it
  posts, which a test pins; and the property a newer harness adds on purpose
  is the case this spec is for. On `main`, harness and schema are one commit,
  so once the scheduler has restarted nothing `main`'s harness posts is
  dropped.
- **Drop, not pass through.** The scheduler stores a result's properties in
  the event store and acts on them. A property it has no schema for comes
  from a PR's code, with no type and no bound but the check output's 65,535
  characters. Dropping it keeps `HilResult` and the event payload to what the
  schema describes. `unread` keeps the names, so a dropped property leaves a
  trace: who asks why a value was never read finds the check run's event.
- **Every closed object, not only the top level.** A new figure in `board`
  or `link`, or a new property of a test, is the same growth as a new
  top-level property, and a rule with one case ("a new optional property,
  anywhere") is easier to follow than one that splits by depth.
- **The schema file stays closed.** Opening it (`additionalProperties: true`)
  would also open the harness's own check, which reads the same file, and
  `validate("hil-result", ...)` for every other caller. ADR 0027 refuses
  unknown fields on the device wire because tolerance "lets a misspelled
  field pass silently through every host"; here the writer's own closed check
  keeps that guard, and only the reader on another commit is tolerant.
- **All kinds, not only a PR's result.** A `main` or soak result read between
  a merge and the scheduler's restart is the case of section 1's second
  paragraph, and is worse than a PR's, since nobody pushes a new head to
  correct it.
- **How the drop is written** (a walk over the schema's `properties`, or a
  validator option that removes additional properties and a comparison) is
  the implementation's choice, as long as AC-1's `unread` and AC-4 hold.

## 6. Verification

- Tests that `pnpm test` runs, so CI's required `test` check carries them:
  - `tools/scheduler/test/firmware.test.ts`: `parseHil` on each example of
    AC-1, with `unread` compared whole and `result` compared whole to the
    result without the dropped properties; a result with no unknown property
    gives `unread: []`; each invalid output of AC-2 is `ok: false`, and for a
    result with `outcome: "weird"` and an extra top-level property the error
    text does not contain `additional properties`; `board` given as a string
    beside an unknown top-level property is `ok: false`. `takeResult` on a
    run whose result carries `extra` and `board.free_stack` records one
    `hil.result` event whose payload has `unread: ["/board/free_stack",
    "/extra"]`, no `extra`, no `log` and a `board` without `free_stack`; on a
    run without unknown properties the payload has no `unread`. Both events
    are written through the validating writer, so they also show that
    `schemas/scheduler/event.json` accepts the payloads. `validate("hil-result",
    { ...result, extra: 1 })` is not ok, and the walk of the schema file
    finds `additionalProperties: false` on every object schema that has
    `properties` (AC-4).
  - `tools/scheduler/test/firmware-driver.test.ts`: a firmware chain at
    verify whose HIL check run is a pass with an unknown top-level property
    goes on to review, with one `hil.result` event and the board `ok` (AC-3).
  - The existing cases of both files pass unchanged, among them `parseHil("{}")`
    giving `HIL result invalid: /...` and the invalid output of the driver
    test.
- The implement stage, once, before its change: it runs the new test of
  AC-1's first example against `main`'s source and reports in the pull
  request's description that it fails there (`main`'s `parseHil` answers `ok:
  false` for that result, its error saying `must NOT have additional
  properties`). The review reads that report as a claim; the tests above
  hold what AC-1 asks.
- The review, by reading:
  - the list of changed files it is handed holds no path under tools/hil/,
    firmware/ or .github/ and no `spec.md` (AC-4, AC-5);
  - the diff of `schemas/scheduler/hil-result.json` changes its
    `description` line only (AC-4, AC-5);
  - the paragraph of `tools/README.md` says each of the five items of AC-5,
    and the `hil/` entry points to it;
  - `parseHil` is still the one place a HIL output is validated, and no
    caller validates an output another way (AC-3).

## 7. Open decisions

None.
