# 578. Last HIL run evidence on Hardware

Status: written 2026-12-28 for issue #1808. Amends built
[spec 446](../446-hardware-delivery-console/spec.md) section 2, AC-1, AC-3,
AC-4, AC-5, AC-8, AC-11, AC-12, AC-13, AC-15 and section 6. Its building
issue #1199 is closed; this spec's implementation carries the amendments.
Class: tooling.
Domain: web-ui.
Parent: docs/designs/hardware-lifecycle.md
Derives from: [hardware lifecycle](../../docs/designs/hardware-lifecycle.md)
sections 1, 2, 4 and 5; [spec 070](../070-test-board/spec.md) AC-9 and
section 8 (the existing read ledger, not a new HIL result);
[spec 425](../425-hardware-evidence-summary/spec.md) AC-15 (versioned,
closed summaries); [spec 430](../430-hardware-unit-acceptance/spec.md)
AC-11 and AC-13 (version 5); spec 446 (the bounded evidence reader,
snapshot and Hardware screen).

## 1. Goal

Answer the other half of the Hardware screen's first question: what did the
last HIL result read by this scheduler establish? Show its exact subject,
completion instant and recorded outcome, separately from present serial
availability, reported wiring and unit acceptance. A green run on the last
reported USB-only rig is software evidence, never evidence of visible pixels.

## 2. Out of scope

- Starting or changing HIL, its checks, workflow, gates, recovery, reruns,
  release derivation, promotion or board state. No flash, reset, serial open,
  port selection or new probe. The console reader's existing directory-only
  observation and existing history write remain as spec 446 defines them.
- Fetching GitHub checks, raw check output, logs, frames, setup codes or
  credentials. The only new source is the scheduler's existing local ledger.
- Claiming the last read is the last run anywhere, a test of today's main or
  a replacement PR head, the firmware currently installed, an optical result,
  a unit result or hardware qualification. No active-commit lookup is added.
- New controls, notifications, stores, services or private-register fields;
  changing the five earlier summary versions' producers or readers (versions
  1 through 5 exist today; version 6 is added here).
- Editing any landed design, changing navigation, or requiring live hardware.

## 3. Acceptance criteria

The fixtures are fictional ledgers and snapshots, with full forty-character
commit hashes, injected file IO and clocks. No acceptance criterion needs a
board, a serial port, credentials or access to the delivery host's real state.

AC-1. **One trusted read-only source.** Given the console evidence command,
when supplied the optional `--hil-read <file>` flag, then it reads that file
only as the array of spec 070's `firmware/hil-read.json` entries. The scheduler
passes `statePaths.firmwareHilRead` through its existing hardware evidence
step on every invocation, using a new `hilReadPath` dependency; the tick
supplies that dependency. No path is inferred from HOME, a register or source
text. With no flag the new section is unavailable with `no-producer`.

The loader in tools/hardware-check is separate from the pure summary module.
It opens the source read-only, reads at most `MAX_HIL_READ_BYTES + 1` bytes
(`MAX_HIL_READ_BYTES = 8388608`), closes it on every path and parses only an
input within that bound. Missing, unreadable, malformed and oversized sources
produce respectively `source-missing`, `source-unreadable`, `source-malformed`
and `source-too-large`. A valid empty array produces `no-runs`. These are
section failures: the command still exits 0 with the other sections intact.
They do not retain an earlier live result. A repeated flag or one without a
value is the existing fixed usage line and exit 2. No error, output or log
includes the source path, exception text or raw contents.

AC-2. **Last by completion, never last appended or last green.** Given a
readable array, when projecting its last run, then validate each entry's
selection metadata: a positive safe-integer `check_run_id`, a `sha` matching
`^[0-9a-f]{40}$`, and a real UTC completion instant in the existing summary's
instant format. A non-object entry, invalid selection metadata or duplicate
check-run id makes the section `source-malformed`, with no retained run;
no row is silently skipped to expose an older pass. Select the greatest
`completed_at` by parsed time, then the greatest `check_run_id` to break a
tie. File order, commit, outcome, release status and kind do not filter the
selection. Thus an older observation arriving late cannot replace a newer
completion, and a newer failure replaces an older green result on another
commit.

Project exactly these keys of the selected entry as `last_run`:

| Key | Allowed output |
| --- | --- |
| `sha` | The validated full check-subject commit hash |
| `kind` | `pr`, `main`, `soak`, or `unknown` |
| `conclusion` | `success`, `failure`, `other`, or `unknown` |
| `completed_at` | The validated completion instant |
| `outcome` | `pass`, `fail`, `rig`, `bricked`, `absent`, or `unknown` |
| `firmware_sha` | A full lowercase forty-character hash, or null |

Null or unrecognised kind/outcome becomes `unknown`; a null conclusion
becomes `unknown`, any other string apart from success/failure becomes
`other`; a missing or non-string conclusion becomes `unknown`. A missing,
null or invalid firmware hash becomes null, never copied as text. Additional
keys, including optional resets, before-image and rerun fields, are ignored
by this projection, not copied. The check-run id is used only for selection.
The output contains no identifier, free text or hash from the private register.
The selected entry is not declared invalid merely because spec 070 recorded
null result fields after a refused HIL result; it remains visible as an
unknown result, never as success.

AC-3. **Freshness belongs to the result, not the file read.** Given a selected
run, when projecting at `now`, then `HIL_RUN_FRESH_S = 86400`: a completion at
most 86400 seconds old is available; an older completion is unavailable with
`source-stale`. A completion more than the existing `CLOCK_SKEW_S` (120)
seconds ahead is unavailable with `time-in-future`. Within that skew, its age
is zero. Missing or invalid completion timestamps already fail AC-2. Rewriting
the file, accepting a fresh console document, a rerun request or refreshing
the browser cannot renew a result's completion time. Boundary tests cover
exactly 86400 seconds, just beyond it, exactly 120 seconds ahead and beyond
it, absent timestamps and malformed instants.

The section's closed union is:

- `{ status: "available", age_s, last_run }`, with `age_s` an integer in
  0 through 86400, computed by flooring the nonnegative age only after the
  freshness comparison, and `last_run` the six-key object of AC-2.
- `{ status: "unavailable", reason, last_run }`, where `reason` is one of
  `no-producer`, `source-missing`, `source-unreadable`, `source-malformed`,
  `source-too-large`, `no-runs`, `source-stale`, `time-in-future`.
  `last_run` is null except for stale or future evidence, where it is the
  selected six-key object for explicitly historical display.

A failed HIL run with a current completion is an available observation of a
failure, not an unavailable source and never a successful suite.

AC-4. **Version 6, without changing old producers.** Given the summary
contract, when this implementation lands, then `summarizeV6` makes and
`readSummaryV6` strictly reads version 6 of `panelator-hardware-evidence`:
version 5's exact fields and semantics plus `hil_run` from AC-1 to AC-3.
The input adds the loader's result as optional `hil_reads`; absence means
`no-producer`. The summary module remains pure, import-free and dependent
only on its supplied clock. The reader rejects other versions, stray keys,
wrong types, unsafe hashes, invalid dates, unknown enum values and a broken
union, with the same non-throwing refusal shapes as the earlier readers.
The new constants and enum lists are exported with the types. Existing
versions 1 through 5, functions, lists, commands and their tests keep their
behaviour; in particular acceptance-summary and readiness-report stay on 5.
Version 6's conflicts and issues remain version 5's; HIL unavailability is
expressed only in its own section, not as a fabricated unit conflict.

`MAX_SUMMARY_BYTES_V6 = 13312`; fixtures including the largest version 5
sections plus the largest HIL section fit that UTF-8 bound. The console
command uses version 6, preserving the envelope's schema, version 1 and
observation list. Its existing 16384-byte total bound, observation-trimming
rule and refusal when nothing further fits stay unchanged. The closed
hardware-console-evidence schema now requires summary version 6 and the
new section, and permits the two constrained public HIL hash fields as the
only new string format. Its enum-list parity tests extend to the new lists.
The scheduler accepts version 6 only here; an old cached version 5 document
is refused, not silently upgraded, and the next scheduled read repopulates
this disposable evidence. A snapshot with no hardware key remains valid.

AC-5. **Last HIL run, not the rig today.** Given Hardware with evidence,
when rendered, then it has a section headed `Last HIL run` immediately after
`The rig today`, before Prototype. Its source is labelled as the last
completed HIL check read by this scheduler, not a live check or the latest
run on GitHub. An available result shows the check commit, completion
instant, age, kind, conclusion and outcome using fixed words. The public
commit is displayed in full with wrapping; it is text, not a link or a new
control. The board-after-run firmware hash, when present, is separately
labelled `Firmware reported after the run`; null reads `not recorded`.
Neither hash is called the current installed image. For PR/main checks,
the check commit names the build subject, while firmware_sha can name a
restored image; for soak it can name the observed image on a different
workflow head. No pass is transferred from one hash to the other.

Only an available run with validated subject hash and completion instant,
known kind, `conclusion: success` and `outcome: pass` can receive this
section's success mark. A main/PR success
says the recorded software suite passed and may establish driver, timing
and protected frame behaviour only for checks actually performed; the
ledger does not list individual checks. A soak success says a soak
observation passed, not that a fresh driver/frame comparison ran. A failure,
rig-link failure, absent board, bricked result, unknown result or inconsistent
conclusion/outcome has its own fixed label and no success mark. Both recorded
conclusion and outcome remain visible even when inconsistent.

The section always states that this is no optical evidence or hardware
qualification. For reported USB-only wiring with no panel it explicitly
says a green run on that reported wiring cannot establish visible pixels,
an on-panel QR scan or optical output. Unknown, stale or conflicting wiring
never broadens that claim. The wiring is labelled as the maintainer's last
report, not proof of the setup at this run's completion. No value changes
wiring, host availability, prototype gates, acceptance or any other section.

AC-6. **Unavailable means unavailable, including an old snapshot.** Given
an unavailable HIL section, when rendered, then the heading, unavailable
state and fixed reason are shown. Null `last_run` shows no commit or result.
A retained stale/future run can show the commit, completion instant and
recorded result only under an explicit historical/not-current label, with
no success mark or positive present-tense conclusion. It is not replaced
by an older green run. If the enclosing evidence is old by spec 446 AC-12,
the hardware read failed, or the snapshot is stale, the same historical-only
rule applies even to a section originally available; its current evidence
is unavailable. Browser time cannot turn it back into a fresh pass. A
snapshot without hardware or with evidence null keeps spec 446's existing
whole-page empty/failure state, rather than inventing a HIL result.

The page also checks completion age against the snapshot's generated_at
with AC-3's age/skew limits, not just a supplied status or age_s, so a damaged
snapshot cannot label an old completion current. Invalid selection fields
make the section unavailable with no success mark. The page reads only
GET /state and uses its existing defensive reader and label tables. It renders no unknown input text: hash and instant validators
and fixed-word tables also apply to retained history, error paths, damaged
snapshots and extra keys. Unsupported/missing new-section data is unavailable,
not success. The only exception to spec 446's ban on displayed hashes is
these validated public HIL commit fields; all its private-register canary
and no-control rules remain. No new success state elsewhere is introduced.

AC-7. **Fixtures pin subjects, failures and boundaries.** Given the fake
reader-to-snapshot-to-page path, when the tests run, then they include:

- No flag, absent file, unreadable file, malformed JSON/non-array, empty
  array, oversized input and an entry with missing/malformed completion.
- A stale green run, a future run and the exact freshness/skew boundaries.
  Reading a stale file twice at different file mtimes does not renew it.
- A current failed run and each non-pass outcome, null result fields,
  unrecognised enums and inconsistent conclusion/outcome; no success mark.
- A current green run on USB only without carrier/panel; driver/frame limits
  and optical unavailability remain visible. A passing soak is distinguished
  from a fresh software-suite run.
- Commit A green, then newer commit B failed; only B is the last result.
  Appending A's older completion afterwards changes nothing. Equal completion
  times are resolved by id independently of order. An A run which actually
  completes later is shown as A and is never labelled evidence for B.
- Check commit B with board-after-run image A (restore), and a soak on
  workflow head B observing image A. Their subjects stay separate. No
  per-check result is inferred from the post-run image.
- A current section inside failed/old/future evidence and a stale snapshot;
  only historical evidence, no active success. A malformed newer ledger
  replaces the HIL section with unavailable, not the previously green section.
- Canary strings in all new raw fields, unknown keys, read exceptions and
  flags; no canary in stdout, stderr, scheduler logs, state, snapshot or page.
  The only source-derived strings allowed through are validated public commit
  hashes and instants. Largest valid HIL metadata fits beside the existing
  largest summary and kept observations, and wraps at 360, 720 and 1200 px.

AC-8. **Guide and store accounting.** Given the completed implementation,
when reading the guide, then it names the new flag, local source, last-by-
completion selection, 24-hour age limit, skew rule, unavailable reasons,
check-versus-after-image distinction and software/optical limits. It says
freshly reading a source does not establish a newly tested commit. Historical
summary APIs remain documented, including summarizeV5 and readSummaryV5.

The only enriched stored record is the existing `hardwareConsoleEvidence`
at hardware/console-evidence.json in the scheduler state directory. It
continues to belong explicitly to `scheduler-hardware-console-evidence`,
privacy `internal`, treatment `exclude`, exclusion `disposable`: this bounded
projection is reproducible from its sources on the next step, not unique
work. Its catalog reason is extended to name the HIL projection; its stores
entry records that the same classification covers version 6. No snapshot,
frequency, retention, validation or restore procedure is added to an excluded
store; after loss the normal first read regenerates it, and until then the
screen reports unavailable. The path, producers, match rule and classification
stay unchanged. The existing firmware ledger and rig observation store are
not moved, reclassified or written by the new reader. No new store or
unclassified path is introduced.

## 4. Interfaces and files

Implementation files it may add or change, with tests included:

- `tools/hardware-check/src/hil-run.ts` and
  `tools/hardware-check/test/hil-run.test.ts`: new bounded read-only loader,
  injected file IO, validation/selection fixtures (AC-1 to AC-3, AC-7).
- `tools/hardware-check/src/evidence-summary.ts` and
  `tools/hardware-check/test/evidence-summary-v6.test.ts`: pure version 6,
  types, constants, lists, projector and strict reader (AC-2 to AC-4, AC-7).
  `tools/hardware-check/test/fixtures/hil-runs.ts`: fictional ledgers and
  clock/commit fixtures; no real delivery data.
- `tools/hil/src/console-evidence.ts` and
  `tools/hil/test/console-evidence.test.ts`: new flag and injected loader,
  version 6 output, usage, section failures, bounds and canaries (AC-1,
  AC-4, AC-7). This is only the existing evidence command, not HIL execution.
- `schemas/scheduler/hardware-console-evidence.json`: version 6 contract
  and new closed union (AC-4). The console-state schema already references
  it; it needs no new key.
- `tools/scheduler/src/hardware/console-evidence.ts`,
  `tools/scheduler/src/service/loop.ts` and
  `tools/scheduler/test/hardware-console-evidence.test.ts`: pass the explicit
  source path, keep existing bounds/cadence/env and no cross-package source
  imports, test the tick's dependency and child's exact arguments (AC-1,
  AC-4, AC-7).
- `tools/scheduler/test/schema.test.ts` and
  `tools/scheduler/test/console.test.ts`: new union and version validation,
  absent/failed source round trips, intact hardware in the bounded snapshot
  and rejection of older cached summary versions (AC-4, AC-7). The snapshot
  builder itself already copies the entire validated document and is unchanged.
- `console/src/pages/hardware/Hardware.tsx`,
  `console/src/pages/hardware/read.ts` and
  `console/src/pages/hardware/words.tsx`: new section and defensive view model,
  public hash validation and labels (AC-5, AC-6).
- `console/src/app/styles.css`: wrapping/layout using existing tokens only.
  `console/test/tokens.test.ts`: update its stylesheet media-condition count
  only if the resulting stylesheet adds one, retaining its token assertions.
- `console/test/fixtures.ts`, `console/test/fixtures.test.ts`,
  `console/test/screens.test.tsx` and `console/test/viewport.test.ts`:
  version 6 fixtures, all new states, enum coverage, section order and
  viewport checks including full-length hashes (AC-4 to AC-7).
- `hardware/tracking.md` and `tools/README.md`: AC-8's operator documentation.
- `tools/recovery/catalog.yaml`, `tools/recovery/stores.yaml` and
  `tools/recovery/test/governance.test.ts`: AC-8's explicit accounting of
  the enriched existing record, with unchanged path/classification/producers.
  The stores entry's explanation may be a comment; no new dataset is needed.

Sensitive implementation files are the named ones under tools/hil/,
tools/scheduler/ and tools/recovery/. No change is planned to agents/,
.github/, any package/configuration file, the firmware ledger's writer,
firmware, or console API/infra. No sources or PNGs of any landed design are
edited. The unknown-typed hardware property in console/src/shared/api/types.ts
already admits this document and needs no type change.

Tests were searched repository-wide for spec 446 and its amended AC numbers,
for each changed existing source/schema name, and for the section headings,
version and exact invocation. Landed assertions that need updates are the
command test's version-5 output assertion; the scheduler step test's exact
child arguments and its rejection test that currently substitutes version 5;
the UI fixture versions; and the screen test's exact section-heading order.
The named schema, snapshot, enum-table and viewport tests gain coverage.
The recovery governance test gains the enriched-record check but keeps its
existing classification assertions. Earlier summary tests, including the
import-free assertion for evidence-summary.ts, and rig-context tests remain
unchanged. Searches found no other test that needs changed expectations.

## 5. Verification

- The implement stage runs the repository's required `pnpm test:affected`
  once in the foreground with a sufficient explicit timeout and saved output.
  These implementation paths include console/ and hardware/, so the selector
  runs whole-suite mode. CI's required test check runs the whole suite for
  this non-documentation-only implementation. The spec PR itself uses
  `pnpm test:docs` because it changes documentation only.
- Tests reached by that suite exercise AC-1 to AC-8 with fake clocks, injected
  read-only IO, fictional ledgers, register canaries and snapshots. The
  end-to-end software fixture path joins loader, summary, console command,
  scheduler schema/state and rendered screen; it needs no live HIL run.
  Unit tests hold all selection, unknown-value, size and time boundaries;
  schema tests hold strict shape/version refusal and enum parity; screen
  tests hold result/subject/old-state semantics and GET /state only.
- The console viewport tests use the largest fixtures at 360, 720 and 1200 px
  to assert full labels, readable wrapped hashes and no horizontal overflow,
  clipping or overlapping text. The design stage renders each named state
  below, at those widths, with the existing console tokens.
- By reading the supplied diff, the review checks that only listed files
  change; the new reader opens only its supplied ledger read-only; the
  scheduler passes the existing state path and adds no fetch or side effect;
  summary versions 1 to 5 and HIL execution stay unchanged; and AC-8's two
  recovery files still explicitly classify the record. It reads the tests,
  design artifacts and required check conclusions rather than running commands.
- No physical verification is requested. The dated hardware/status.yaml
  report is context, not evidence that the wiring is current; no rig evidence
  was made for this spec run and no optical result is claimed.

## 6. UI design

Screens: hardware-hil-evidence

This revises the Hardware screen drawn by
`specs/446-hardware-delivery-console/design/`, leaving that landed design and
all navigation designs unchanged (ADR 0037). Its section order gains Last HIL
run between the rig and Prototype; all other content stays as drawn there.
The design stage creates this spec's own `design/`, with catalogue stories or
a token prototype, rendered artifacts at 360, 720 and 1200 px and `flow.md`.

Flow:

```
existing navigation -> Hardware -> Last HIL run (read only)
                                  | current software-suite result
                                  | current soak result
                                  | failed / unknown result
                                  | unavailable / historical-only result
```

Artifacts/states: `UsbOnlyPassed`, `SoakPassed`, `Failed`, `UnknownResult`,
`ReplacedCommit`, `RestoredImage`, `NoRead`, `StaleRun`, `FutureRun`,
`ReaderFailed`, `StaleSnapshot`, `Damaged` and `Largest`. NoRead covers the
new section missing its source, not a new whole-page loading state. Existing
whole-page loading, signed-out and no-snapshot states remain unchanged.
The failed, absent, rig-link and bricked labels are shown in the state
catalogue as well. Each story records its fixture and visible source/time/
subject, or unavailable reason; historical examples never show success.

Component mapping: the section is in console/src/pages/hardware/Hardware.tsx;
the view model and hash/time validation in console/src/pages/hardware/read.ts;
fixed labels in console/src/pages/hardware/words.tsx; the existing section,
card, definition-list, notice and mark styles with wrapping rules in
console/src/app/styles.css. Times reuse the console formatter. No new token
or navigation destination is needed.

Interaction notes: no action, link, input, retry button or port control is
added. Full hashes remain readable on mobile and are not colour-coded as
proof. Outcome, conclusion, source, subject and freshness are text, not colour
alone. The design chooses layout and final fixed copy within AC-5/AC-6; a
historical recorded pass cannot look like current passing evidence. The
limits and unavailable explanation are not hidden by default. Existing
focus, polling and disclosure behaviour elsewhere remain unchanged.

## 7. Open decisions

None.
