# 446. The delivery console shows hardware evidence, pending actions and acceptance history

Status: written 2026-12-25 for issue #1199, the planned child
`hardware-delivery-console` of the hardware-lifecycle design. A spec derived
from its parent design needs no maintainer approval (delivery-system design
section 11). It marks two units of [051-console](../051-console/spec.md):
AC-2 (by AC-6) and section 7 (by section 6). Spec 051 is built (issue #101),
so the marks are plain and this spec's build carries out the amendments.
Not a correction of a landed spec (spec 200): no landed criterion asks the
console to show hardware evidence. Revised 2026-12-25 on the plan stage's
questions: AC-18 classifies the state file of AC-5 as a persistent data
store, and section 5 names the recovery files and the navigation assertions.
Class: tooling. Domain: web-ui.
Parent: docs/designs/hardware-lifecycle.md
Derives from: [hardware-lifecycle design](../../docs/designs/hardware-lifecycle.md)
sections 1 to 5; [delivery-system design](../../docs/delivery-system-design.md)
section 3 (UI detail is decided by the design stage and its visual review)
and section 9 (the console);
[425-hardware-evidence-summary](../425-hardware-evidence-summary/spec.md)
(the summary and its version rule);
[426-hardware-rig-context](../426-hardware-rig-context/spec.md) AC-5 and AC-6
(the observation history and the host kinds);
[427-hardware-order-register](../427-hardware-order-register/spec.md) (the
`order` section);
[428-hardware-action-reminders](../428-hardware-action-reminders/spec.md)
(due states, the `hardware_reminders` block);
[429-hardware-supplier-reconciliation](../429-hardware-supplier-reconciliation/spec.md)
(the `reconciliation` section);
[430-hardware-unit-acceptance](../430-hardware-unit-acceptance/spec.md)
(version 5, the `acceptance` section);
[051-console](../051-console/spec.md) AC-2, AC-14 and section 7;
[219-console-snapshot-fits-one-item](../219-console-snapshot-fits-one-item/spec.md)
AC-2 (the snapshot's bound);
[221-console-running-stage-and-first-snapshot](../221-console-running-stage-and-first-snapshot/spec.md)
AC-6 ("no snapshot yet");
[448-recovery-store-governance](../448-recovery-store-governance/spec.md) (the store
register and its check; AC-18);
[ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md)
(a landed design is revised by a new spec's design).

## 1. Goal

The summary `panelator-hardware-evidence` now exists in version 5 and holds
what the design's three questions need, but nothing shows it to the
maintainer. The stage prompts get one paragraph of it and Telegram gets
reminders. This spec adds a seventh screen, Hardware, to the maintainer
console. A read-only command makes one bounded document (the version 5
summary with the rig host's observation, and the kept observations) every ten
minutes. The scheduler fences it, keeps the last accepted one and carries it
in the snapshot. The screen shows reported wiring beside observed facts, what
the rig can and cannot establish today, the prototype's stage and gates, the
separate job states, each action's owner and due state, the supplier checks,
the units and their acceptance, and a bounded history. A source that is
missing, stale, failed or in conflict is shown as that, never as a pass. The
screen changes nothing: it has no control.

## 2. Out of scope

> Amended by [578-hardware-hil-run-evidence](../578-hardware-hil-run-evidence/spec.md) AC-1: the planned child now adds the last-read HIL result as a read-only summary section and shows it on Hardware.

- Any procurement control: no order, payment, approval, supplier message,
  substitution, reorder, acceptance, assignment, reset, flash or port choice
  can be made from the console, and no `console-change` kind is added.
- Any change to the summary's versions 1 to 5, their functions and readers,
  the register's format, the rig paragraph of spec 426 and its history rule,
  the reminders of spec 428 and their state, and every HIL criterion.
- The result of the last HIL run. The summary holds no HIL run section, so
  the screen states what a HIL run can and cannot establish (AC-9) and shows
  unit results whose source is `hil` only as the `acceptance` section counts
  them. The design's planned child `hardware-hil-run-evidence` carries that part.
- A change log of the register over time. The history is what the summary
  and the kept observations hold (AC-13). Dates of the register stay there
  (spec 427).
- Home and the six existing screens, except the navigation (AC-7). No Home
  card, no count in the navigation, no notification.
- A new configuration key. The reader uses `hardware.rig_host` and the
  `hardware_reminders` block (AC-3).
- The console's API, table and stack: they store and return the snapshot as
  before.

## 3. Acceptance criteria

"Given" states use fictional registers, records and observations (the
fixtures under tools/hardware-check/test/fixtures/ and new ones), a fake
clock and a fake child starter. *Summary* is the version 5 summary of spec
430. *Evidence document* is the document of AC-1. Lists named in capitals
are the constants of tools/hardware-check/src/evidence-summary.ts.

**The reader**

- AC-1. Amended by [578-hardware-hil-run-evidence](../578-hardware-hil-run-evidence/spec.md) AC-4: the command gains an optional `--hil-read <file>` input and makes summary version 6 with its HIL section inside the unchanged bounded envelope. **One bounded document.** `node tools/hil/src/console-evidence.ts
  --history <file> [--rig-host] [--register <dir> --zone <zone> --hour <hour>]
  [--requirements <file>]` prints one line of JSON and exits 0:
  `{ "schema": "panelator-hardware-console", "version": 1, "summary": <summary>,
  "observations": [{ "observed_at", "serial" }] }`. `summary` is the result of
  `summarizeV5` over the public record, the host observations of AC-2 and,
  with `--register`, the register's projection, the reconciliation and the
  acceptance exactly as `acceptance-summary.ts` builds them. `observations`
  are the rig-host observations kept after this run, oldest first, at most
  16, without their `host` key. The line is at most
  `MAX_CONSOLE_EVIDENCE_BYTES` (16384) bytes; given input that would exceed
  it, the command drops the oldest observations until it fits. Without
  `--register`, the register-fed sections (`actions`, `units`, `order`,
  `reconciliation`, `acceptance`) are `unavailable`, as `summarizeV5` makes
  them for an absent input. A register that is missing, unreadable or
  malformed is that section's `unavailable` reason and still exits 0.
- AC-2. **The same read-only observation as the rig paragraph.** The command
  takes the host kind, the probe, the history file and the keep rule from the
  code `rig-context.ts` uses (spec 426 AC-5), exported from there and not
  copied. On a `rig-host` it observes once without opening a port and writes
  the kept history; on any other host it runs no probe and writes nothing.
  It resets, flashes and selects nothing, whatever the probe returns. The rig
  paragraph stays the same to the byte: the tests of
  `tools/hil/test/rig-context.test.ts` pass unchanged.
- AC-3. Amended by [578-hardware-hil-run-evidence](../578-hardware-hil-run-evidence/spec.md) AC-1: missing or refused HIL source data makes only its section unavailable and still exits 0. **Refusals and messages.** An unknown flag, a flag given twice, a
  flag without a value, `--register` without `--zone` and `--hour` (or the
  reverse), or an invalid zone or hour prints one fixed usage line on standard
  error and exits 2. A register directory inside the repository is refused
  with the message `register-summary.ts` uses and exit 2. Any other failure
  prints one fixed line and exits 1. No message names a path, a zone, a file
  or input text, and the command writes no file but the history.
- AC-4. Amended by [578-hardware-hil-run-evidence](../578-hardware-hil-run-evidence/spec.md) AC-4: the schema requires summary version 6 and its closed HIL section, with the two constrained public commit hash fields as a new string format. **The contract is a closed schema.**
  `schemas/scheduler/hardware-console-evidence.json` describes the evidence
  document: every object closed with `additionalProperties: false` and all
  its keys required, every string an enumeration, an instant, a calendar day
  or the revision pattern `^[A-Z][0-9]{1,2}$`, every number an integer from 0
  to 2147483647, every array bounded (`observations` 16, action entries
  `MAX_ACTIONS`, reasons `MAX_CHECK_REASONS`, conflicts and issues by the
  length of their lists), `summary.version` the constant 5. A test asserts
  that each enumeration of the schema equals its list in
  `evidence-summary.ts` (in order), so a change to the summary's contract
  fails until the schema and the screen's labels (AC-8) follow. The summary's
  version rule holds: this reader accepts version 5 only.

**The scheduler side**

- AC-5. Amended by [578-hardware-hil-run-evidence](../578-hardware-hil-run-evidence/spec.md) AC-1: the step also passes the existing firmwareHilRead state path through its hilReadPath dependency and the command's --hil-read flag. **A step that reads, fences and keeps.** Given a `console` block,
  the tick runs the step on its first pass and then at most every
  `HARDWARE_EVIDENCE_INTERVAL_MS` (600000). It starts the command of AC-1 in
  the scheduler's checkout through an injected starter, with `--history` the
  state path of spec 426, `--rig-host` when `hardware.rig_host` is true, and
  the three register flags from the `hardware_reminders` block when that
  block exists. The child's environment holds only `PATH`, `HOME`,
  `PANELATOR_HIL_PORT`, `GITHUB_ACTIONS` and `RUNNER_ENVIRONMENT`. The output
  is accepted only when the child exits 0 within 10 s, printed at most 16384
  bytes, the text is one line of JSON and the value validates against the
  schema of AC-4. An accepted document is written, atomically, to
  `hardware/console-evidence.json` in the state directory as
  `{ "read": { "state": "ok", "at": <now> }, "evidence": <document> }`. A
  failure keeps the earlier `evidence` (or `null`) and writes `read` as
  `{ "state": "failed", "at": <now>, "reason": "spawn-failed" | "timeout" |
  "exit-nonzero" | "output-refused" }`. The step logs
  `hardware-console-evidence-failed` with the reason and nothing of the
  output, never throws, sends no notification, and delays or gates no stage.
  Without a `console` block the step does not run and no child starts. The
  scheduler's sources import nothing from tools/hardware-check/ or tools/hil/.
- AC-6. **The snapshot carries it, whole or not at all.**
  `buildConsoleState` reads the state file. Given a file that validates, the
  snapshot has `hardware` equal to its content; given none, or one that does
  not validate, the snapshot has no `hardware` key. `console-state.json`
  gains the optional `hardware`: `read` (closed, as AC-5) and `evidence` (the
  schema of AC-4, or null). `fitSnapshot` never cuts `hardware`: given a
  snapshot over `SNAPSHOT_MAX_BYTES` whose `hardware` is at its bound, the
  cut removes questions, actions, changes and metrics in spec 219's order,
  the result is at most 300000 bytes and its `hardware` is unchanged. The
  recorded chains of the scheduler's e2e tests pass unchanged with no
  `console` block.

**The screen**

- AC-7. Amended by [476-recovery-console](../476-recovery-console/spec.md) AC-8: the navigation has an eighth destination, Recovery, in the rail and in More's sheet, and the other screens named here are seven with Hardware. **A seventh destination.** The console has the screen Hardware at
  `/hardware`, reached from the navigation on every screen at every width,
  as the design of section 6 draws it. It needs the same session as the
  others, has the signed-out, loading, "no snapshot yet", unreachable and
  stale states of spec 051 AC-14 as amended, and reads only the snapshot: it
  makes no request but `GET /state`. The other six screens are unchanged but
  for the navigation.
- AC-8. Amended by [578-hardware-hil-run-evidence](../578-hardware-hil-run-evidence/spec.md) AC-5: the HIL section additionally displays its two validated public commit hashes as text. **Fixed words only.** Every value of the evidence is shown through a
  label table in the app that has one entry for each member of each list of
  AC-4; a number is shown as a number, a day and an instant through the
  console's date formatting, a revision as it is. A value the table does not
  hold (a later scheduler, a damaged snapshot) is shown as "not recognised"
  and its text never reaches the page. Given a snapshot whose `hardware`
  holds unlisted strings, extra keys and canary strings in every position,
  the rendered page holds none of them and does not fail.
- AC-9. **What the rig can establish today.** The screen's first section
  answers in fixed sentences, from the summary alone:
  - *Serial work (driver and frame tests).* "A serial candidate is present on
    the rig host" only when `host_observation` is available, its `serial` is
    `candidate`, its freshness is `current`, the evidence is not old (AC-12)
    and none of the first four members of `CONFLICTS` is listed. Otherwise
    "not established", with the reason: unavailable (and why), `absent`,
    `ambiguous`, `unknown`, stale, old evidence, or the conflict.
  - *Optical and on-panel checks.* "Unavailable" unless `reported_wiring` is
    available with `optical_checks` `reported-available`, freshness `current`
    and no such conflict; then "reported possible by the maintainer; a report,
    not an observation". No wording says a panel is lit or was seen.
  - *The limits*, always: what a serial candidate and a HIL run do not
    establish (board identity, carrier, ribbon, panel, external power, optical
    output), that only the HIL workflow opens, resets or flashes the board,
    and that wiring changes only by the maintainer's report.
  Given the USB-only case of #446 (reported `usb-only`, no carrier, no panel,
  a current candidate), the first line is the positive one, the second is
  "Unavailable" with "the reported wiring is USB only, with no panel", and
  the page says that a green HIL run on this wiring is no optical result.
- AC-10. **Reported beside observed.** The reported wiring (source, day, age,
  freshness, devkit, connection, carrier, panel) and the host observation
  (latest state and instant, freshness, the last candidate and its instant,
  the counts of rejected and other-host observations) are two labelled
  groups of one section, never merged into one state. Every member of
  `conflicts` is listed in the section it concerns, in words, with a mark
  that is not colour alone. A stale report says that its age attaches and
  detaches nothing.
- AC-11. Amended by [578-hardware-hil-run-evidence](../578-hardware-hil-run-evidence/spec.md) AC-6: the HIL section permits explicitly historical metadata when unavailable and a success mark only for the coherent current pass defined by AC-5 there. **No false success.** For every section: given `unavailable`, the
  section shows its heading, "unavailable" and the reason's sentence
  (`no-producer`: "nothing reads this source on this host yet") and none of
  its gates, checks or counts. A state has the success mark only when its
  value is exactly `passed` or `met`; `preliminary`, `pending`, `untested`,
  `deferred`, `failed`, `open`, `unavailable` and `unknown` each have their
  own label and never that mark. A count that is `null` reads "not recorded",
  never 0. A tally ("7 of 11 gates passed") is computed from the states
  shown. The screen has no overall "ready" or "all good" indicator; the
  qualification reads `accepted` only when `acceptance.current.qualification`
  is `accepted`, with `evidence_after_acceptance` shown beside it when true.
  Given a snapshot without `hardware`, the screen says no hardware evidence
  has been read and shows no section. Given `evidence: null` with a failed
  read, it says the reader failed, since when and why (the reason's fixed
  sentence).
- AC-12. Amended by [578-hardware-hil-run-evidence](../578-hardware-hil-run-evidence/spec.md) AC-6: an old or failed hardware read or stale snapshot makes the HIL result historical only, unavailable as current evidence. **Old evidence is labelled.** The evidence is *old* when the
  snapshot's `generated_at` is more than `HARDWARE_EVIDENCE_FRESH_S` (1800)
  after `summary.generated_at`, or when `read.state` is `failed`. Old evidence
  stays on the page with a notice naming when it was made and, for a failed
  read, the reason; every age on the page is then stated "as of" that
  instant, and AC-9's first line is "not established". A stale snapshot
  (spec 051 AC-14) shows the console's stale banner and the same rule. An
  instant later than the snapshot's own is shown and not treated as fresh.
- AC-13. Amended by [578-hardware-hil-run-evidence](../578-hardware-hil-run-evidence/spec.md) AC-5: Last HIL run is inserted immediately after the rig section and before Prototype. **Prototype, jobs, actions, checks, units, history.** In this order
  after the rig section, each a section of its own:
  - *Prototype*: revision, stage, the day checked and its freshness, the
    revision's requirements, and the eleven `GATES` each with its state.
  - *Order*: the count of attempts and of replaced ones; for the current
    attempt the disposition, the batch label, fabrication, assembly and
    shipment as five separately labelled states (the batch label is called
    the manufacturer's label, not a state of fabrication), the package match,
    the five `EVIDENCE_KINDS` with their states, and its age. Given
    `replaces_earlier`, the section says the attempt replaces an earlier one
    and inherits no approval from it. `current: null` reads "no current
    attempt".
  - *Actions*: each entry with category, owner, state, due state (with the
    overdue days), attempt relation and reminder mode; open before resolved,
    overdue first; `truncated` says more exist in the register. The section
    says a reminder is not permission to act.
  - *Supplier checks*: the nine `RECONCILIATION_CHECKS` with `met` or `open`
    and each reason in words, the counts, the age.
  - *Units and acceptance*: the unit counts; registered, assembled, bare and
    reworked; where units are assigned; the seven `UNIT_CHECKS` with their
    six counts; the passing units; the qualification; and the nine
    `READINESS_GATES`.
  - *History*: the kept observations, newest first, consecutive equal states
    shown as one row with its first and last instant and its count; the last
    candidate; the counts of earlier and replaced attempts and of
    `acceptance.other_attempts`, with the sentence that an earlier attempt's
    records stay in the register and count for nothing here.
  - *Reader notes*: the summary's `issues` as section, code and count, when
    there are any.
- AC-14. **Bounded on the page.** Given the largest evidence document (16
  actions with `truncated`, 16 observations, three reasons on each check,
  every conflict and issue), the page at 360, 720 and 1200 px wide has no
  horizontal overflow, no clipped or overlapping text, and every label whole.
- AC-15. Amended by [578-hardware-hil-run-evidence](../578-hardware-hil-run-evidence/spec.md) AC-6: validated public HIL commit hashes may be shown, while every private-register hash and canary remains forbidden. **No control, no private matter.** The Hardware page has no form,
  no input and no button but disclosure toggles the design may add; its only
  links are the navigation and links to hardware/status.yaml and
  hardware/tracking.md of the repository on GitHub. Given a fictional
  register holding canary strings in every free-text, date, hash,
  identifier, price, path and message position, none appears in the
  command's output or messages, the scheduler's log lines, the state file,
  the snapshot or the rendered page, on the success path and on each failure
  path of AC-3 and AC-5.
- AC-16. **The fixtures.** `console/test/fixtures.ts` holds one snapshot for
  each case and `fixtures.test.ts` holds each valid as `console-state`:
  USB only; the board absent after an earlier candidate (with its conflict);
  an ambiguous candidate; a host that is not the rig host; a failed read with
  old evidence (the host offline); conflicting evidence (a wiring, an order
  and an acceptance conflict together); a replacement attempt with actions of
  an earlier attempt; no register (every register-fed section `no-producer`);
  a missing and a malformed register; no `hardware` key; the largest
  document; and a revision accepted with every gate met. The command's tests
  make an evidence document from fictional registers for the USB-only,
  replacement, conflicting and largest cases and hold each valid.
- AC-17. **The guide.** `hardware/tracking.md` gains a section on the
  Hardware screen: what feeds it, the ten-minute step, what old evidence and
  each `unavailable` reason mean, and that the screen changes nothing.
  `tools/README.md` names the command and the step.

**The store**

- AC-18. **The state file is a classified store.** *(agent's call)* The
  state file of AC-5 is a persistent data store of the delivery system
  (AGENTS.md, "Persistent data stores"). It is the key
  `hardwareConsoleEvidence` of `statePaths`, the path
  `hardware/console-evidence.json` under the state directory. Given the
  implementation's tree:
  - `tools/recovery/catalog.yaml` holds a new dataset of its own,
    `scheduler-hardware-console-evidence`: owner `scheduler`, source of truth
    `local`, privacy `internal`, no dependency, growth `bounded`, unique work
    `none`, measure `full`, the producers `tools/scheduler/src/state/paths.ts`
    and `tools/scheduler/src/hardware/console-evidence.ts`, and one match rule,
    the root `scheduler-state` with the path `hardware/console-evidence.json`.
    Its treatment is `exclude` with the exclusion `disposable`, and its reason
    says that the file is the last accepted reading of the hardware evidence
    and that the next step's reading replaces it. An excluded dataset has no
    snapshot method, frequency, retention, validation or restore procedure,
    and this one gets none: after a loss the scheduler's first pass writes
    the file again (AC-5), and until then the screen says that no hardware
    evidence has been read (AC-11).
  - `tools/recovery/stores.yaml` holds, under the source
    `scheduler-state-paths`, the line `hardwareConsoleEvidence:
    scheduler-hardware-console-evidence`, and under `classifications` that
    dataset with privacy `internal`, treatment `exclude` and exclusion
    `disposable`.
  - The dataset `scheduler-rig-observations` gains
    `tools/hil/src/console-evidence.ts` in its `producers`, because the
    command of AC-2 is a second writer of the same history file. Its match
    rule, its classification and every other key stay as they are.
  - No other dataset, match rule or classification of the two files changes.
    No store is left to a broader rule and no value is `undecided`: no rule
    of the catalog on `main` matches the new path (the dataset
    `scheduler-work-state` matches `hardware/reminders.json` only).
  - The step writes no other file outside a worktree, and the command of
    AC-1 writes only the history file (AC-3), which is the existing store
    `rigObservations`. The hosted table that receives the snapshot is the
    existing dataset `delivery-console-cloud-data`, whose entry is unchanged.
  A test holds the classification: the key is assigned to the dataset, the
  path resolves to it under the root `scheduler-state`, and the dataset's
  treatment, exclusion and privacy are `exclude`, `disposable` and
  `internal`. The landed tests "agrees with the code" and "changes on main"
  of tools/recovery/test/governance.test.ts pass unchanged.

## 4. Design notes (agent's calls)

- **Why one new command in tools/hil.** `acceptance-summary.ts` makes version
  5 without the host observation and `rig-context.ts --json` makes version 1
  with it. Conflicts are computed across sections, so two summaries cannot be
  merged after the fact. The probe and the history live in tools/hil, which
  already imports tools/hardware-check; the reverse import does not exist.
- **Why the scheduler validates with a schema.** The reminders step
  re-validates its plan by hand and the rig step fences text. This document
  is structured and goes to a hosted table, so a closed schema is the
  allowlist: nothing the schema does not name can be pushed.
- **Why the register's place comes from `hardware_reminders`.** One register
  and one due rule: the console and the reminders cannot disagree about what
  is due today. Without the block the screen shows the public record and the
  rig, and the register-fed sections as `no-producer`.
- **Why the step writes the history.** It is the same observation, on the
  same host, under spec 426's keep rule, which always keeps the newest
  candidate. Stage prompts then read a more recent observation.
- **Why ten minutes and thirty.** `HOST_PROBE_FRESH_S` is 900, so a rig host
  that is up always holds a current observation; three missed steps make the
  evidence old.
- **Why the history is not a change log.** A log of when the register
  changed would publish the register's dates to the minute, which spec 427
  keeps out of the summary.
- **Why no overall indicator.** The design's three questions have different
  answers at once; one badge would be the false success the issue rules out.
- **Why the state file is excluded as disposable, in a dataset of its own.**
  *(agent's call)* The file is rewritten every ten minutes from the register,
  the public record and the kept observations, so a backup of it is at most
  ten minutes of a reading that the next step makes again. What is lost with
  it is only the evidence kept across a failed read, and the screen then
  says so (AC-11) instead of showing an older reading. It is not
  `rebuildable`: the recovery policy refuses a rebuildable dataset that
  depends on an unprotected one, and this reading depends on the rig
  observations (excluded as disposable) and on a live probe, which is no
  dataset. It is not a match line of `scheduler-work-state`, whose files are
  protected by an hourly writer checkpoint and quarantined on restore: this
  file is no work state, and restoring an old reading would put evidence on
  the screen that no current step read. It is not a line of
  `scheduler-rig-observations` either, since it also holds what the register
  gives, and a dataset has one reason. Its privacy is `internal`, as the
  other state of the scheduler: the schema of AC-4 admits only enumerations,
  counts, days, instants and revisions, so it holds no private matter of the
  register (AC-15), and it is shown only behind the console's session.

## 5. Interfaces and files

The implementation adds or changes these files:

- `tools/hil/src/console-evidence.ts` (new: the command of AC-1 to AC-3) and
  `tools/hil/src/rig-context.ts` (exports the host step it already has;
  AC-2). Tests in `tools/hil/test/`: a new
  `tools/hil/test/console-evidence.test.ts` (AC-1 to AC-4, AC-15, AC-16).
- `schemas/scheduler/hardware-console-evidence.json` (new, AC-4) and
  `schemas/scheduler/console-state.json` (the new key, AC-6).
- `tools/scheduler/src/hardware/console-evidence.ts` (new: the step, AC-5),
  `tools/scheduler/src/console/state.ts` (AC-6),
  `tools/scheduler/src/service/loop.ts` (the step in the tick),
  `tools/scheduler/src/state/paths.ts` (the state file) and
  `tools/scheduler/bin/scheduler.ts` (the starter). Tests in
  `tools/scheduler/test/`: a new
  `tools/scheduler/test/hardware-console-evidence.test.ts` (AC-5, AC-15, with
  the step's cadence in the tick and its absence without a console block, as
  the reminders' test holds theirs), and additions to
  `tools/scheduler/test/console.test.ts` (AC-6) and
  `tools/scheduler/test/schema.test.ts` (the two schemas).
- `console/src/shared/api/types.ts` (the types), `console/src/pages/hardware/`
  (new: the page and its label table), `console/src/widgets/nav/nav.tsx`
  (the seventh destination), `console/src/app/App.tsx` (the route),
  `console/src/shared/ui/Icon.tsx` (an icon, if the design uses one) and
  `console/src/app/styles.css` (classes from the existing tokens).
- `console/test/fixtures.ts` and `console/test/fixtures.test.ts` (AC-16),
  `console/test/screens.test.tsx` (AC-7 to AC-13, AC-15),
  `console/test/viewport.test.ts` (AC-7, AC-14) and
  `console/test/tokens.test.ts` (its count of the media conditions of the
  app's stylesheet, when the stylesheet gains any; its token assertions only
  if the design adds a token).
- `hardware/tracking.md` and `tools/README.md` (AC-17).
- `tools/recovery/catalog.yaml` (the new dataset and the added producer) and
  `tools/recovery/stores.yaml` (the key and the dataset's classification), as
  AC-18 gives them, and `tools/recovery/test/governance.test.ts`, which gains
  the test of AC-18.
- `tools/hardware-check/test/fixtures/` may gain fictional registers for
  AC-16.

Sensitive paths: tools/hil/, tools/scheduler/ and tools/recovery/ are on the
list, and every file above under them is named in backticks. No other file the
implementation changes is sensitive: agents/scheduler.yaml, the scheduler's
configuration reader, the console's Vitest configuration, the root package
files and .github/ stay as they are.

The tests were searched for spec 051's criteria, for the console-state
schema, for the snapshot builder, for the navigation and for the keys of
`statePaths`. *(agent's call)* The navigation is what the design beside this
spec draws (AC-7; its flow.md, "Navigation"), and the tests follow the
design: from 720 px the rail has seven links; below 720 px the tab bar has
four links (Home, Questions, History, Actions) and the button More, whose
sheet holds Agents, Parameters and Hardware. No navigation has seven links
at every width, and the tab bar never has seven. The landed assertions that
this makes false are in three files:

- `console/test/screens.test.tsx`: the assertion that every navigation has 6
  links becomes one for each navigation (7 in the rail, 4 in the tab bar,
  with More a button and its sheet's three entries); the set of buttons that
  the "no snapshot yet" test holds gains More; and any other assertion there
  that takes a link to Agents or Parameters from every navigation follows
  the design. The same file's table of screens gains Hardware, so its
  per-screen state tests cover the new screen.
- `console/test/viewport.test.ts`: its list of routes gains the Hardware
  screen's, so the shell checks at each width run on it, and its checks of
  the tab bar hold the design's bar.
- `console/test/tokens.test.ts`: the count of media conditions of
  `console/src/app/styles.css` (18 on `main`) becomes the count of the
  stylesheet the implementation leaves.

This list names what the searches found; an assertion of these three files
that holds the six-entry navigation and is not named here changes in the same
way, to what flow.md draws, and is no departure from this spec.

The tests of `tools/scheduler/test/console.test.ts` and
`tools/scheduler/test/schema.test.ts` only gain cases, since a snapshot
without the new key stays valid. A new key of `statePaths` makes two landed
tests of `tools/recovery/test/governance.test.ts` fail ("agrees with the
code" and "changes on main", with `store-undeclared`) until the two recovery
files hold what AC-18 gives; with them the two tests pass unchanged, and the
file gains the test of AC-18. No other test of tools/recovery/test/ counts
the catalog's datasets or lists the keys in full, so none of them changes.

Not changed: every design directory on main, the console's API and stack
(console/api/ and console/infra/), the functions and readers of the summary,
and the register.

## 6. UI design

> Amended by [578-hardware-hil-run-evidence](../578-hardware-hil-run-evidence/spec.md) section 6: Hardware gains Last HIL run, designed as hardware-hil-evidence in that spec's own design without editing this landed design.

> Amended by [476-recovery-console](../476-recovery-console/spec.md) section 6: the navigation drawn here as `console-nav` gains an eighth destination, Recovery, designed in that spec's own design as `console-nav-eight` without editing this landed design.

Screens: hardware, console-nav

This spec revises the landed design `specs/051-console/design/` in one
respect, the navigation, and adds one screen. That design is not edited (ADR
0037). The design stage produces `design/` beside this spec: stories, renders
at mobile, tablet and desktop, and `flow.md`. The stories reuse the
components, tokens and fixture snapshot of spec 051's design kit by import
and draw their own shell with seven destinations; they add no colour outside
the tokens. The landed renders of the six screens keep their six-entry
navigation as the record of that design; the app follows this one.

**Stories of hardware**

| Story | What it shows |
| --- | --- |
| UsbOnly | The #446 case: candidate present, optical unavailable, the limits (AC-9, AC-10) |
| BoardAbsent | No candidate after an earlier one, with the conflict and the last candidate (AC-9, AC-10, AC-13) |
| Conflicting | A wiring, an order and an acceptance conflict, each in its section (AC-10) |
| Replacement | A current attempt that replaces an earlier one, five job states, actions of both attempts, one overdue (AC-13) |
| NoRegister | The register-fed sections unavailable, the rig and prototype sections present (AC-11) |
| ReaderFailed | Old evidence with the notice and the failed read's reason (AC-12) |
| NothingRead | A snapshot without `hardware` (AC-11) |
| Largest | The largest document (AC-14) |
| Accepted | Every gate met and the revision accepted, with evidence after acceptance (AC-11) |
| Loading, SignedOut, Unreachable, Stale, NoSnapshot | The states of spec 051 AC-14 as amended, on this screen (AC-7) |

**Stories of console-nav**

| Story | What it shows |
| --- | --- |
| HomeCurrent | Home with seven destinations, Home current, an open-question count |
| HardwareCurrent | The Hardware screen current |

**Flow**

```
any screen ── navigation ── Hardware ──┬── hardware/status.yaml on GitHub, new tab
                                       └── hardware/tracking.md on GitHub, new tab
```

**What the design decides**, within section 3 and the tokens: how seven
destinations fit the mobile tab bar and the rail (the short label, an icon,
or an overflow that keeps Hardware one press away from 720 px and at most
two below it); the order of the two wiring groups side by side or stacked at
each width; how a gate list of eleven and a check matrix of seven by six
read on a phone; which sections may collapse (never the rig section, a
conflict or the old-evidence notice); the marks for passed, failed, open,
not-established and unavailable, none told apart by colour alone; and the
wording of every label and sentence within AC-8 to AC-13. The success colour
is used only where AC-11 allows the success mark, and an unavailable section
looks quieter than a failed one.

**Component mapping**

| Design piece | In the app |
| --- | --- |
| The screen and its sections | `pages/hardware` |
| The label table | `pages/hardware`, one module |
| Navigation | `widgets/nav` |
| Card, section head, badge, link, notice | the existing classes of `app/styles.css` |
| Times and ages | `shared/lib/format` |

**Interaction notes.** A disclosure is a native `button` with
`aria-expanded`; focus stays on it. The page is not a live region. Tables of
gates and checks are real tables or lists with text states, readable without
the marks. Links open in a new tab with `rel="noreferrer"`.

## 7. Verification

- `pnpm test:affected` passes; the diff has paths outside `tools/`, `agents/`
  and `web/`, so it runs the whole suite, which reaches the console package
  through the scheduler's console-package test (spec 051 section 6).
- AC-1 to AC-3: tests call the command's function with a fake clock, probe,
  history and io: the document's keys, the kept observations and their
  bound, each refusal's exit and fixed message, a missing and a malformed
  register, no write on a host that is not the rig host. AC-2: the existing
  rig-context tests pass unchanged, and a test holds that a probe returning
  `absent` or `ambiguous` leads to no port call beyond the listing.
- AC-4: the enumeration test; documents with an extra key, an unlisted
  string, a seventeenth observation and version 4 are refused.
- AC-5: tests with a fake starter for each outcome (accepted, each of the
  four reasons, an earlier evidence kept), the child's arguments with and
  without each configuration block, its environment, the interval, the log
  lines, and a source test that the scheduler's `src/` imports nothing from
  the two packages.
- AC-6: snapshot tests with a valid, an absent and an invalid state file, and
  the fit test at the bound.
- AC-7 to AC-13: screen tests render each fixture of AC-16 and assert the
  sentences, labels, marks and absences each criterion names; the navigation
  test asserts seven links in the rail, four links and the button More in
  the tab bar, the three entries of More's sheet, and the current one.
- AC-14: the viewport test at the three widths with the largest fixture.
- AC-15: the canary tests in the three packages, and a screen test that the
  page has no form or input and that its links are the ones named.
- AC-17: the review reads the two documents.
- AC-18: the test of AC-18 in the governance test file, and that file's
  landed tests "agrees with the code" and "changes on main", which pass
  unchanged; the recovery package's conformance tests of the catalog on
  `main` pass with the new dataset. The review reads the two recovery files
  in the diff against AC-18 and checks that no other dataset, rule or
  classification changed but the one producer AC-18 names.
- The web-ui review reads the screen against the renders of section 6 at the
  three viewports, and checks from the changed-file list that no design
  directory on `main` and no file of the summary's contract changed.

## 8. Open decisions

None.
