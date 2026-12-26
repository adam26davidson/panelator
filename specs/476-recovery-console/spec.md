# 476. The delivery console shows protection coverage, restore readiness, capacity and cost

Status: written 2026-12-26 for issue #1216, the planned child
`recovery-console` of the data-protection-and-recovery design. A spec derived
from its parent design needs no maintainer approval (delivery-system design
section 11). It marks two units of [051-console](../051-console/spec.md):
AC-2 (by AC-6) and section 7 (by section 6); and two units of
[446-hardware-delivery-console](../446-hardware-delivery-console/spec.md):
AC-7 (by AC-8) and section 6 (by section 6); two units of
[472-recovery-health-alerts](../472-recovery-health-alerts/spec.md), AC-16
and AC-17 (by AC-21); and [465-recovery-restore-drills](../465-recovery-restore-drills/spec.md)
AC-21 (by AC-21). Specs 051 (issue #101), 446 (issue #1199), 472 and 465
are built, so the marks are plain and this spec's build carries out the
amendments. Not a correction of a landed spec (spec 200): no landed
criterion asks the console to show recovery state.
Class: tooling. Domain: web-ui.
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data-protection-and-recovery design](../../docs/designs/data-protection-and-recovery.md)
sections 2, 4 and 5; [delivery-system design](../../docs/delivery-system-design.md)
section 3 (UI detail is decided by the design stage and its visual review)
and section 9 (the console);
[472-recovery-health-alerts](../472-recovery-health-alerts/spec.md) (the
health event, its states, conditions, reason codes and section 5, the limits
of host-only monitoring);
[456-recovery-s3-plan](../456-recovery-s3-plan/spec.md) AC-14 and AC-15 (the
cost estimate);
[465-recovery-restore-drills](../465-recovery-restore-drills/spec.md) (the
drill summary);
[442-recovery-dataset-policy](../442-recovery-dataset-policy/spec.md) (the
redacted policy summary);
[441-recovery-disk-headroom](../441-recovery-disk-headroom/spec.md) (the
headroom document);
[431-recovery-data-inventory](../431-recovery-data-inventory/spec.md) (the
inventory report and its coverage states);
[051-console](../051-console/spec.md) AC-2, AC-14 and section 7;
[446-hardware-delivery-console](../446-hardware-delivery-console/spec.md)
AC-6 to AC-8 and its design (the seven-entry navigation);
[219-console-snapshot-fits-one-item](../219-console-snapshot-fits-one-item/spec.md)
AC-2 (the snapshot's bound);
[ADR 0037](../../docs/decisions/0037-landed-design-changes-through-a-new-spec.md)
(a landed design is revised by a new spec's design).

## 1. Goal

The recovery package can judge health (spec 472), estimate cost (spec 456),
record drills (spec 465), summarize the policy (spec 442), decide headroom
(spec 441) and report an inventory (spec 431), each as a document of its own
that nothing shows to the maintainer. This spec adds an eighth screen,
Recovery, to the maintainer console. A pure function of the recovery package
turns those documents into one bounded, closed *recovery console document*.
The scheduler's snapshot can carry that document, whole or not at all. The
screen shows the coverage of each class of data and its gaps, the age of
every piece of evidence, which values are measured and which are estimated,
the last successful backup beside the last verified restore, the budget
assumptions of the cost estimate, and what the maintainer has to do. A
summary that is absent, disabled, made from test data, expired, refused or
partly unavailable is shown as that, never as protection.

The recovery system stays inactive (design, status line and section 2). No
producer runs on any host: nothing in the repository calls the function, and
the scheduler is given no source for the document. So the deployed console
shows the Recovery screen in its "no summary" state until an activation the
maintainer approves separately connects a producer. Every other state is
demonstrated with fixtures.

## 2. Out of scope

- Any producer on a host: no command, timer, tick step or caller that reads
  recovery inputs and makes the document, no configuration key, and no read
  of a live state directory, inventory, repository, log or account. The
  activation and its wiring are the maintainer's separate decision (design
  section 2); the planned child `recovery-host-runbook` prepares it.
- Any control: no backup, restore, drill, retention, key, payment,
  reservation, cap or activation can be started or changed from the console,
  and no `console-change` kind is added.
- Keys, key identifiers, paths, file names, dataset identifiers, host labels,
  regions, bucket or account names and the estimate's statement text: none
  enters the document, the snapshot or the page.
- A persistent data store (AC-7), a new AWS resource, a deployment
  definition, and any change to the console's API, table and stack. The
  console's existing self-deployment carries the app as it does for any
  console change.
- A notification, a Home card and a count in the navigation. Notices are
  spec 472's.
- Any change to the documents of specs 431, 441, 442, 456, 465 and 472, their
  functions and their vocabularies.
- Home and the seven existing screens, except the navigation (AC-8).

## 3. Acceptance criteria

"Given" states use fictional inputs built by the recovery package's own
functions from synthetic values, and a clock value passed in. *Document* is
the recovery console document of AC-1. *Snapshot* is the `console-state`
document of spec 051 AC-2. Lists named in capitals are constants of the
recovery package's sources.

**The summary function**

- AC-1. **One bounded document.** `consoleSummary(input, nowMs)` in
  `tools/recovery/src/console-summary.ts` returns
  `{ "schema": "panelator-recovery-console", "version": 1, "generated_at",
  "fresh_until", "health", "coverage", "drills", "capacity", "cost" }`.
  `generated_at` is `nowMs` as an instant of whole seconds and `fresh_until`
  is `generated_at` plus twice `HEALTH_INTERVAL_S` (7200 s). `input` has six
  members, each a value or `null`: `health` (a health event of spec 472),
  `inventory` (an inventory report of spec 431), `policy` (a policy summary
  of spec 442), `drills` (an array of drill summaries of spec 465),
  `headroom` (a headroom document of spec 441) and `estimate` (an estimate of
  spec 456). `consoleSummaryText(document)` is the document as one line of
  JSON, at most `MAX_RECOVERY_CONSOLE_BYTES` (16384) bytes for every
  document the function can return; a test builds the largest one (AC-19)
  and holds the bound.
- AC-2. **Each section is its input, or unavailable.** A section whose input
  is `null` is `{ "available": false, "reason": "no-input" }`. A section
  whose input is not of its format and version, lacks a key the section
  reads or holds a value outside that key's kind is `{ "available": false,
  "reason": "invalid-input" }`; for `health`, an event that
  `parseHealthEvent` refuses is invalid, and an event that `readHealth` finds
  not fresh at `nowMs` is `{ "available": false, "reason": "expired-input" }`.
  The function never throws on any input. An available section holds
  `"available": true` and:
  - `health`: the event's `at`, `activation`, the four areas (`heartbeat`
    with `state`, `last_at`, `silence_s`, `expected_s`; `backup` with `state`,
    `last_success_at` and one row of the five due-state counts for each
    priority of AC-3; `restore` with `state` and, for `sample` and `full`,
    `state` and `last_real_at`; `capacity` with `state` and `next_check_at`)
    and `conditions`, each with `code`, `count`, `total`, `age_s` and
    `reasons`. The event's overall `state` is not carried (AC-11).
  - `coverage`, from `inventory` and `policy` (available when the inventory
    is valid; the policy's keys are `null` when the policy is absent or
    invalid): `observed_at`; `states`, the number of dataset rows of the
    report (rows under roots and not-scanned rows) in each of the eight
    `STATES`; `gaps`, the report's gap codes counted; and from the policy
    summary `evidence` (`fresh`, `stale` or `future`), `ready`, `targets`
    (`priority`, `rpo_s`, `rto_s`, for `critical` and `standard` where the
    summary has them; a target of another priority is left out), `classes` (`class`, `datasets`, `capture`,
    `deny`, `absent`, `exclude`, `bytes`) and `reasons` counted.
  - `drills`: for `sample` and for `full`, the newest summary of that kind by
    `at`, or `null`: `at`, `evidence` (`synthetic` or `real`), `outcome`,
    `fallback`, `total_s`, `rto_s`, `rto_met`, `loss` (`priority`, `window_s`,
    `rpo_s`, `met`, for `critical` and `standard` where the summary has them), `coverage` (the five
    `ROW_STATES` counts) and `gaps` counted. The section is unavailable with
    `no-input` only when `drills` is `null`; an empty array gives two nulls.
  - `capacity`, from `headroom`: `observed_at`, `decision`, `next_check_at`,
    `reasons` counted, `source_bytes`, `peak_bytes`, `growth_bytes_per_hour`
    (or `null`), `incomplete`, and over the volumes the smallest `free_bytes`
    and the smallest `after_bytes` (each `null` when no volume has a reading).
    A negative `growth_bytes_per_hour` is copied unchanged: it means the
    source shrank between inventories, not invalid or unavailable evidence.
  - `cost`, from `estimate`: `basis` (`synthetic` or `measured`),
    `price_date`, `price_age_days`, `horizon_months`, `protection`, `copy`,
    `lock_days`, `repository_bytes`, `added_bytes_per_day`, `fits`,
    `months_within_cap`, `reasons` counted, and in whole cents
    `expected_monthly_cents`, `cap_cents`, `committed_cents` and, for the
    first and the last month, `low_cents`, `expected_cents` and `high_cents`.
    A negative `price_age_days` is copied unchanged: it means the price date
    is after the supplied clock, not invalid or unavailable evidence.
- AC-3. **Closed words, counted, nothing private.** A priority is one of
  `CONSOLE_PRIORITIES` (`critical`, `standard`, `other`): counts under any
  other priority key of an input are added under `other`, and a row of all
  zeros is kept. A class of the policy summary is a priority of that list,
  `unclassified` or `excluded`. A counted list is `[{ "code", "count" }]` of
  at most 8 entries, largest count first and then by code, with `other` last
  holding every code outside the list's closed vocabulary and every entry
  past the seventh: `HEALTH_REASONS` for the reasons of `health`, `capacity`
  and `cost` and for the gaps of `drills`, `GAP_CODES` of the inventory
  report for the gaps of `coverage`, and `REASON_CODES` with
  `DENIED_INPUT_CODES` of the policy summary for the reasons of `coverage`.
  The document holds no dataset identifier, host label, region, root or path
  index, statement text, catalog or policy version: given inputs with a
  canary string in every string position that is not one of the closed
  words, and in every key of every map, `consoleSummaryText` of the result
  holds no canary.
- AC-4. **The contract is a closed schema.**
  `schemas/scheduler/recovery-console.json` describes the document: every
  object closed with `additionalProperties: false` and all its keys required,
  every string an enumeration, an instant of whole seconds or a calendar
  day, every number an integer from 0 to 9007199254740991 except
  `capacity.growth_bytes_per_hour` and `cost.price_age_days`, which are signed
  integers from -9007199254740991 to 9007199254740991 (growth may also be
  `null` as AC-2 allows), every array
  bounded (conditions 13, counted lists 8, targets and loss rows 2, classes
  5). A test asserts that each enumeration of the schema equals its list in
  the recovery package's sources, in order (`HEALTH_CONDITIONS`, the nine
  area states, the three activations, the five due states, `STATES`,
  `ROW_STATES`, the drill outcomes, each closed vocabulary of AC-3 followed
  by `other`, the estimate's protection and copy options and its two bases),
  so that a change to a sibling's vocabulary fails until the schema and the
  screen's labels (AC-9) follow. Every document of AC-19 validates; a
  document with an extra key, an unlisted string, a ninth counted entry, a
  negative number in any nonnegative field, a signed integer outside the
  stated bounds, a fractional number in any numeric field, or version 2 is
  refused. Negative integers in the two signed fields validate.
- AC-5. **Pure, and called by nothing.** The new source file reads no clock,
  file, environment or network and starts nothing; it imports only from
  files of tools/recovery/src/ that are themselves free of those. No file of
  the repository outside tests imports it. The landed tests of the package
  that read every source file (spec 431 AC-8, spec 447 AC-7, spec 449 AC-3
  and AC-21, spec 465 AC-21, spec 472 AC-16) hold for it with only the
  narrowly allowed imports and test amendments of AC-21 below.

**The scheduler side**

- AC-6. **The snapshot carries it, whole or not at all, from a source nobody
  supplies.** `ConsoleStateContext` gains one optional member,
  `recoveryConsole`, a function that returns the document's text or `null`.
  Given no member, or one that returns `null`, the snapshot has no `recovery`
  key. Given text of at most 16384 bytes that is one JSON value and
  validates against the schema of AC-4, the snapshot has `recovery` equal to
  `{ "read": "ok", "document": <the value> }`. Given anything else, or a
  member that throws or rejects, the snapshot has `recovery` equal to
  `{ "read": "refused", "document": null }`, the scheduler logs
  `recovery-console-refused` with nothing of the text, and
  `buildConsoleState` does not fail. `console-state.json` gains the optional
  `recovery`, closed, in those two forms. `fitSnapshot` never cuts
  `recovery`: given a snapshot over `SNAPSHOT_MAX_BYTES` whose `recovery` and
  `hardware` are at their bounds, the cut removes questions, actions, changes
  and metrics in spec 219's order, the result is at most 300000 bytes and
  both keys are unchanged. No call of `buildConsoleState` in the scheduler's
  sources or entry point passes the member: a source test reads every `.ts`
  file under tools/scheduler/src/ and tools/scheduler/bin/ and holds that
  the identifier `recoveryConsole` occurs only in the file that declares
  `ConsoleStateContext` and `buildConsoleState`. The scheduler's sources
  import nothing from tools/recovery/. The recorded chains of the
  scheduler's e2e tests pass unchanged.
- AC-7. **No store.** The implementation adds no key to `statePaths`, writes
  no file outside a worktree and reads none for the document, so it adds,
  moves and reclassifies no persistent data store (AGENTS.md, "Persistent
  data stores"), and tools/recovery/catalog.yaml and
  tools/recovery/stores.yaml are unchanged. The hosted table that receives
  the snapshot is the existing dataset `delivery-console-cloud-data`, whose
  entry is unchanged. An activation that one day supplies a source declares
  whatever it writes.

**The screen**

- AC-8. **An eighth destination.** The console has the screen Recovery at
  `/recovery`, reached from the navigation on every screen at every width,
  as the design of section 6 draws it: from 720 px the rail has eight links
  (Home, Questions, History, Actions, Agents, Parameters, Hardware,
  Recovery); below 720 px the tab bar keeps its four links and the button
  More, whose sheet holds Agents, Parameters, Hardware and Recovery. The
  screen needs the same session as the others, has the signed-out, loading,
  "no snapshot yet", unreachable and stale states of spec 051 AC-14 as
  amended, and reads only the snapshot: it makes no request but
  `GET /state`. The other seven screens are unchanged but for the
  navigation.
- AC-9. **Fixed words only.** Every state, condition, activation, due state,
  coverage state, drill outcome, class, priority, unavailable reason and
  option of the document is shown through a label table in the app that has
  one entry for each member of each such enumeration of the schema; a test
  reads the schema and holds that. A reason or gap code is shown as its own
  text, with its count, only when it is a member of its enumeration in the
  schema. A number is shown as a number (bytes and durations through the
  console's formatting, cents as dollars and cents), an instant and a day
  through the console's date formatting. A value the tables do not hold (a
  later scheduler, a damaged snapshot) is shown as "not recognised" and its
  text never reaches the page. Given a snapshot whose `recovery` holds
  unlisted strings, extra keys and canary strings in every position, the
  rendered page holds none of them and does not fail.
- AC-10. **Whether anything is enabled, and how old the summary is, come
  first.** Before any section the page says which of these holds, in fixed
  sentences:
  - *No summary*: the snapshot has no `recovery`. The page says that this
    scheduler publishes no recovery summary, that the recovery system is not
    enabled and that nothing on the laptop is protected by it, and shows no
    section but the limits (AC-16).
  - *Refused*: `read` is `refused`. The page says a summary was offered and
    could not be read, that coverage is unknown, and shows no section but
    the limits.
  - *Expired*: the snapshot's `generated_at` is after the document's
    `fresh_until`, or the document's `generated_at` is more than 300 s after
    the snapshot's, or the snapshot is stale (spec 051 AC-14, with the
    console's stale banner). The page says since when nothing renewed the
    summary and that silence is not health. Every area state then reads
    "unknown", every value stays on the page stated "as of" the document's
    `generated_at`, and no success mark is shown (AC-11).
  - *Disabled*: `health.activation` is `never-enabled`. The page says the
    recovery system has never been enabled and that nothing is protected by
    it; the health areas read "disabled" and raise no condition.
  - *Test data*: `health.activation` is `test`. A notice that cannot be
    collapsed says the summary was made from test data and is evidence of
    nothing; no success mark is shown anywhere on the page.
  - *Not known*: `health` is unavailable. The page says whether backups run
    is not known, with the reason's sentence.
  - *Enabled*: otherwise.
- AC-11. **No false success.** A state has the success mark only when the
  page is in the *Enabled* case of AC-10 and the state is exactly `current`
  (heartbeat, backup, capacity) or `verified` (restore, and a drill whose
  `evidence` is `real` and whose `outcome` is `verified`). `disabled`, `test`,
  `unknown`, `never-run`, `stale`, `partial` and `unhealthy`, a `fallback`
  and a `failed` outcome, and a `synthetic` drill each have their own label
  and never that mark. A section that is unavailable shows its heading,
  "unavailable" and the reason's sentence and none of its values. A value
  that is `null` reads "not recorded" or "never", never 0. The page has no
  overall "protected", "healthy" or "ready" indicator. A coverage state has
  the success mark only when it is `restore-verified`; `remotely-protected`
  and `local-copy-only` have labels that say what they do not establish (no
  restore has verified it; it is lost with the laptop), and `unknown`,
  `denied` and `not-present` are shown as gaps.
- AC-12. **What has to be done.** The first section after the lines of
  AC-10 lists the required actions, each a fixed sentence from a table with
  one entry for each of the thirteen `HEALTH_CONDITIONS`, in that list's
  order, with the condition's count of its total, its age and its reasons.
  After them, in fixed sentences: a `defer` decision with its next check; an
  estimate that does not fit, with its reasons; a coverage that is not
  `ready` or whose evidence is not `fresh`; and a count above zero of
  `unknown`, `denied` or `local-copy-only` datasets. In the cases *No
  summary* and *Disabled* the section holds one sentence: activation is a
  separate decision of the maintainer and this page asks for nothing. In the
  *Enabled* case with nothing to list it says "nothing is asked for now" and
  carries no success mark. No sentence asks for a key, a payment or a
  restore, and none is a link or a control.
- AC-13. **Coverage and gaps.** The section Coverage shows when the
  inventory was observed and its age; the eight coverage states each with
  its count, the gap states before the others; the gap codes with their
  counts; and, for each class, the datasets, how many the plan would
  capture, deny, find absent and exclude, and the bytes the plan would
  capture, labelled "measured by the inventory". The targets are shown as
  targets, with the sentence that a target is not a guarantee. A policy part
  that is `null` reads "no policy summary".
- AC-14. **The last backup beside the last restore.** The section Backups
  and restores shows, as two labelled groups that are never merged into one
  state: the last successful backup (`backup.last_success_at`, its age, the
  backup state and the due-state counts by priority, with the heartbeat's
  last run and silence) and the last verified restore (for sample and for
  full: the state, `last_real_at` and its age, and the newest drill with its
  evidence, outcome, fallback, measured loss window against the target for
  each priority, measured elapsed time against the target, its coverage
  counts and its gaps). The section always carries the sentence that a
  successful backup is not a restore test. When the last successful backup
  is newer than the last verified restore of both kinds, or no real restore
  exists, the restore group says that no restore has verified the current
  backups.
- AC-15. **Capacity and cost, measured apart from estimated.** The section
  Capacity and cost shows every figure with one of two fixed labels,
  "measured" or "estimated", and the instant or day it rests on: measured
  are the source size, the smallest free space and the drill figures of
  AC-14; estimated are the growth, the peak workspace, the space left after
  a run and every cost figure. The cost group shows the expected monthly
  cost with its low and high for the first and the last month of the
  horizon, and under the heading of the budget assumptions: the basis
  (`synthetic` reads "from synthetic sizes, not from this laptop"), the price
  date and its age, the horizon, the protection and copy options, the
  repository size and daily growth assumed, the cap and the amount already
  committed as inputs given to the estimate, whether the estimate fits and
  for how many months. The group always carries the sentences that the
  estimate is not a spending allowance, that nothing has been reserved or
  provisioned, and that no region has been chosen. Negative growth is shown
  as shrinkage, retaining its signed value; a negative price age is shown as
  a future price date by that many days, not as fresh or zero-day-old prices.
- AC-16. **What the console cannot tell.** A section present in every case
  of AC-10 states, in fixed sentences taken from spec 472 section 5: a
  laptop that is off, asleep or broken reports nothing and raises no notice;
  without network the summary is not renewed and no notice is delivered
  until the network is back; a reader can tell silence from health only by
  the summary's age; and no monitor outside the laptop exists.
- AC-17. **Bounded on the page.** Given the largest document (AC-19), the
  page at 360, 720 and 1200 px wide has no horizontal overflow, no clipped
  or overlapping text, and every label whole.
- AC-18. **No control, no private matter.** The Recovery page has no form,
  no input and no button but disclosure toggles the design may add; its only
  links are the navigation and one link to
  docs/designs/data-protection-and-recovery.md of the repository on GitHub.
  The canary tests of AC-3, AC-6 (the log line and the snapshot) and AC-9
  hold on every path.
- AC-19. **The fixtures.** The recovery package's tests build, with
  `consoleSummary` from synthetic inputs, a document for each of: disabled
  (a never-enabled event); synthetic (activation `test`, synthetic drills, a
  `synthetic` estimate); host was off (an enabled event with
  `heartbeat-missing` and `backup-stale`); mixed coverage (datasets in at
  least five coverage states, `critical` current and `standard` overdue, a
  verified sample restore and no full one, a partial backup); over the cap
  (a `defer` decision, an estimate that does not fit with stale prices);
  sections unavailable (health alone given); shrinking source (two
  inventories with the later source size smaller, yielding negative growth);
  future prices (a price date after the supplied clock, yielding negative
  price age); the largest document (every
  condition with eight reasons, every counted list full, the largest
  numbers); and verified (every area `current` or `verified`, real drills of
  both kinds, an estimate that fits). `console/test/fixtures.ts` holds one
  snapshot for each of those documents and for: no `recovery` key; a refused
  read; stale (the mixed-coverage document under a snapshot generated after
  its `fresh_until`); and offline (the same document under a stale
  snapshot). `fixtures.test.ts` holds each valid as `console-state`, which
  holds its `recovery` to the schema of AC-4.
- AC-20. **The guide.** `tools/README.md` names the function, the document
  and its schema, says that nothing calls the function and that the
  scheduler has no source for it, and says what the Recovery screen shows in
  each case of AC-10.
- AC-21. **Narrow amendments of the inactive import guards.** Given the
  source-reading guards of spec 472 AC-16 and AC-17 and spec 465 AC-21,
  when this spec is built, `tools/recovery/src/console-summary.ts` may import
  `health.ts` for `parseHealthEvent`, `readHealth` and the health constants,
  and `drill-record.ts` for the summary's types and constants, including
  `ROW_STATES`. It imports both. It may not import `health-notice.ts`,
  `drill.ts`, `drill-checks.ts` or `drill-readiness.ts`. The existing
  permissions of `health.ts` and the four drill files stay unchanged; no
  other source file gains permission to import a health or drill file.
  The two import guards in `tools/recovery/test/absence.test.ts` change to
  hold exactly those permissions, checking each health file separately so
  the new exception cannot admit `health-notice.ts`. All their other
  assertions stay unchanged. These are plain amendments of built specs;
  this spec's build implements them, and nothing calls the health model,
  sends a notice or runs a drill as a result.

## 4. Design notes (agent's calls)

- **Why no producer and no state file.** The design's children build an
  inactive system, and section 2 keeps the first real operation for a
  separate authorization. A tick step that read recovery inputs would be a
  live reader with nothing to read, and a state file would be a store with
  no writer. An optional source on the snapshot builder is the smallest seam
  an activation can connect, and it leaves the wiring (who runs the
  function, on what inputs, written where) to the decision that owns it.
- **Why the deployed screen is useful while inactive.** It says, where the
  maintainer already looks, that nothing is protected. That is the design's
  "unknown coverage is not healthy" and spec 472's "never enabled is
  disabled".
- **Why one document and not six in the snapshot.** The siblings' documents
  hold dataset identifiers, host labels, regions and statement text, and
  their sizes are not bounded. One function folds them to counts and closed
  words (design section 5: bounded allowlisted summaries), and one schema is
  the allowlist the scheduler checks.
- **Why the scheduler validates with a schema.** As spec 446 AC-5: the
  document goes to a hosted table, so nothing the schema does not name can
  be pushed.
- **Why reason codes are shown as codes.** The closed vocabularies hold about
  a hundred codes that the maintainer also meets in the notices of spec 472.
  A sentence for each would be a second vocabulary to keep in step. The
  conditions, states and outcomes, which carry the meaning, have labels.
- **Why the overall state is dropped.** The event's `state` is one word over
  four areas. On a page it would be the single badge that hides a restore
  never verified behind a current backup.
- **Why expiry is judged against the snapshot.** The browser's clock is the
  stale banner's business (spec 051 AC-14). The snapshot's `generated_at` is
  the scheduler's clock, the same one the function was given, so a summary
  nobody renewed expires even while snapshots keep arriving.
- **Why cents and whole numbers.** A closed schema of integers needs no
  rounding rule on the page, and the estimate already rounds to the cent.
- **Why the navigation's rule holds.** Spec 446's design gives the rule: the
  first four are tabs, the rest are under More. An eighth destination is one
  more row of the sheet and one more link of the rail; the design stage
  confirms it at each width.

## 5. Interfaces and files

The implementation adds or changes these files:

- `tools/recovery/src/console-summary.ts` (new: AC-1 to AC-3, AC-5) and
  `tools/recovery/test/console-summary.test.ts` (new: AC-1 to AC-5, AC-19).
  `tools/recovery/test/absence.test.ts` changes its two import guards as
  AC-21 specifies. A landed test under `tools/recovery/test/` that holds a
  list of the package's source files gains the new file's name; no other
  landed test there changes.
- `schemas/scheduler/recovery-console.json` (new, AC-4) and
  `schemas/scheduler/console-state.json` (the new key, AC-6).
- `tools/scheduler/src/console/state.ts` (AC-6). Tests: additions to
  `tools/scheduler/test/console.test.ts` (AC-6, with the source test) and
  `tools/scheduler/test/schema.test.ts` (the two schemas).
- `console/src/shared/api/types.ts` (the types), `console/src/pages/recovery/`
  (new: the page and its label tables), `console/src/widgets/nav/nav.tsx`
  (the eighth destination), `console/src/app/App.tsx` (the route),
  `console/src/shared/ui/Icon.tsx` (an icon, if the design uses one) and
  `console/src/app/styles.css` (classes from the existing tokens).
- `console/test/fixtures.ts` and `console/test/fixtures.test.ts` (AC-19),
  `console/test/screens.test.tsx` (AC-8 to AC-16, AC-18),
  `console/test/viewport.test.ts` (AC-8, AC-17) and
  `console/test/tokens.test.ts` (its count of the media conditions of the
  app's stylesheet, when the stylesheet gains any; its token assertions only
  if the design adds a token).
- `tools/README.md` (AC-20).

Sensitive paths: tools/recovery/ and tools/scheduler/ are on the list, and
every file above under them is named in backticks. No other file the
implementation changes is sensitive: the scheduler's entry point under
tools/scheduler/bin/, its tick, its state paths and its configuration
reader, agents/scheduler.yaml, the two recovery files of AC-7, the console's
Vitest configuration, the root package files and .github/ stay as they are.

The tests were searched for spec 051's and spec 446's criteria, for the
console-state schema, for the snapshot builder and for the navigation. The
landed assertions this spec makes false are in four files:

- `tools/recovery/test/absence.test.ts`: the spec 465 AC-21 drill import
  guard permits `console-summary.ts` to import `drill-record.ts` only,
  alongside the existing permissions of `health.ts`; the spec 472 AC-16
  health import guard permits `console-summary.ts` to import `health.ts`
  only. Both guards still refuse every other new health or drill import
  (AC-21).

- `console/test/screens.test.tsx`: the list of the screens under More
  (Agents, Parameters, Hardware) gains Recovery; the assertion that the
  navigation named Console has 7 links becomes 8, the tab bar keeps 4 links
  and the button More; the tests titled "the seven destinations (spec 446
  AC-7)" hold eight links in the rail in the order of AC-8 and four entries
  in More's sheet; and the file's table of screens gains Recovery, so its
  per-screen state tests cover the new screen.
- `console/test/viewport.test.ts`: its list of routes gains the Recovery
  screen's, and its test that More's sheet lists Agents, Parameters and
  Hardware holds the four entries of AC-8.
- `console/test/tokens.test.ts`: the count of media conditions of
  `console/src/app/styles.css` (28 on `main`) becomes the count of the
  stylesheet the implementation leaves.

An assertion of these three files that holds the seven-entry navigation and
is not named here changes in the same way, to what the design beside this
spec draws, and is no departure from this spec.

The tests of `tools/scheduler/test/console.test.ts` and
`tools/scheduler/test/schema.test.ts` only gain cases, since a snapshot
without the new key stays valid. No key of `statePaths` is added, so the
governance tests of the recovery package pass unchanged.

Not changed: every design directory on main, the console's API and stack
(console/api/ and console/infra/), and every other source file of
tools/recovery/src/, unless the implementation has to export a list that
AC-4's test compares and that a sibling file holds unexported; such an
export changes no behaviour and the file is then
`tools/recovery/src/health.ts`, `tools/recovery/src/drill-record.ts`,
`tools/recovery/src/schedule.ts`, `tools/recovery/src/s3-cost.ts`,
`tools/recovery/src/report.ts` or `tools/recovery/src/plan-build.ts`.

## 6. UI design

Screens: recovery, console-nav-eight

This spec revises the landed design
`specs/446-hardware-delivery-console/design/` in one respect, the navigation
(its screen `console-nav`, seven destinations), and adds one screen. That
design and the design of spec 051 are not edited (ADR 0037). The design stage
produces `design/` beside this spec: stories, renders at mobile, tablet and
desktop, and `flow.md`. The stories reuse the components, tokens and fixture
snapshot of spec 051's design kit and the shell of spec 446's kit by import,
and draw their own shell with eight destinations; they add no colour outside
the tokens. The landed renders keep their six-entry and seven-entry
navigation as the record of those designs; the app follows this one.

**Stories of recovery**

| Story | What it shows |
| --- | --- |
| NoSummary | A snapshot without `recovery`: not enabled, nothing protected, the limits (AC-10, AC-16) |
| Disabled | A never-enabled summary (AC-10, AC-12) |
| TestData | Activation `test` with synthetic drills and estimate, the notice, no success mark (AC-10, AC-11) |
| Expired | A summary nobody renewed under a current snapshot: states unknown, values "as of" (AC-10) |
| Offline | The same under a stale snapshot, with the console's stale banner (AC-10) |
| HostWasOff | Heartbeat missing and backups stale after the host was off (AC-12, AC-14) |
| MixedCoverage | Five coverage states, a verified sample restore and no full one, a partial backup (AC-11, AC-13, AC-14) |
| OverCap | A deferred capture and an estimate that does not fit, stale prices (AC-12, AC-15) |
| ShrinkingSource | Negative estimated growth shown as shrinkage, capacity available (AC-15, AC-19) |
| FuturePrices | A future price date shown as such, cost available (AC-15, AC-19) |
| SectionsUnavailable | Health alone, every other section unavailable (AC-11) |
| Refused | A refused read (AC-10) |
| Largest | The largest document (AC-17) |
| Verified | Every area current or verified, real drills, an estimate that fits (AC-11, AC-12) |
| Loading, SignedOut, Unreachable, NoSnapshot | The states of spec 051 AC-14 as amended, on this screen (AC-8) |

**Stories of console-nav-eight**

| Story | What it shows |
| --- | --- |
| HomeCurrent | Home with eight destinations, Home current, an open-question count |
| RecoveryCurrent | Recovery current in the rail; below 720 px More is current |
| MoreOpen | The sheet open with its four entries below 720 px |

**Flow**

```
any screen ── navigation ── Recovery ── the design document on GitHub, new tab
```

**What the design decides**, within section 3 and the tokens: that eight
links fit the rail and four rows fit More's sheet at each width, and
Recovery's icon; the order and grouping of the sections after the lines of
AC-10 and the required actions, which stay first; how the two groups of
AC-14 stand side by side or stacked; how the eight coverage states and the
class rows read on a phone; how "measured" and "estimated" are told apart
without colour alone; which sections may collapse (never the lines of AC-10,
the test-data notice, the required actions or the limits); the marks for
current, verified, stale, partial, unhealthy, unknown, disabled, test and
unavailable, none told apart by colour alone; and the wording of every label
and sentence within AC-9 to AC-16. The success colour is used only where
AC-11 allows the success mark, and a disabled or unavailable section looks
quieter than an unhealthy one.

**Component mapping**

| Design piece | In the app |
| --- | --- |
| The screen and its sections | `pages/recovery` |
| The label tables | `pages/recovery`, one module |
| Navigation | `widgets/nav` |
| Card, section head, badge, link, notice | the existing classes of `app/styles.css` |
| Times, ages, bytes and money | `shared/lib/format` |

**Interaction notes.** A disclosure is a native `button` with
`aria-expanded`; focus stays on it. The page is not a live region. Tables of
states and classes are real tables or lists with text states, readable
without the marks. The link opens in a new tab with `rel="noreferrer"`. The
More sheet behaves as spec 446's design gives it.

## 7. Verification

- `pnpm test:affected` passes; the diff has paths outside `tools/`, `agents/`
  and `web/` (the console package and the schemas), so it runs the whole
  suite, which reaches the console package through the scheduler's
  console-package test (spec 051 section 6).
- AC-1 to AC-3: tests call `consoleSummary` with a clock value and inputs
  made by the siblings' own functions: the document's keys, each section
  from its input, each unavailable reason, the newest drill of each kind,
  the folding of priorities and codes, the bound of the largest document,
  the canary inputs, and that no input makes it throw.
- AC-4: the enumeration test; the refusals the criterion names; every
  fixture document valid, including negative growth and negative price age.
  Tests cover both signed bounds, integers just outside them, fractions in
  both signed fields, and a negative value in a nonnegative field.
- AC-5: a source test that the new file imports no `node:` module and
  nothing outside tools/recovery/src/, and a test that reads the `.ts` files
  under tools/recovery/src/, tools/scheduler/src/, tools/scheduler/bin/ and
  console/src/ and finds no import of it. The landed source-reading tests of
  the package pass with the two guard amendments of AC-21.
- AC-6: snapshot tests with no member, a member returning `null`, valid
  text, over-long text, text that is not JSON, a value the schema refuses, a
  throwing and a rejecting member; the log line holds no canary; the fit
  test at the bound with `hardware` and `recovery` both present; the source
  test for the identifier; the schema cases for the snapshot's key.
- AC-7: the review checks from the changed-file list that neither recovery
  file of AC-7 nor the scheduler's state paths file is in the diff, and
  reads the diff of the scheduler's sources for a write or a read of a file
  for the document.
- AC-8 to AC-16: screen tests render each snapshot of AC-19 and assert the
  sentences, labels, marks and absences each criterion names; the navigation
  test asserts eight links in the rail, four links and the button More in
  the tab bar, the four entries of More's sheet, and the current one; the
  label-table test reads the schema.
- AC-17: the viewport test at the three widths with the largest fixture.
- AC-18: a screen test that the page has no form or input and that its links
  are the ones named; the canary tests.
- AC-19: the recovery package's test builds each named document and holds
  it valid; the console's fixture validity test. The shrinking-source and
  future-prices cases assert the signed values are copied unchanged, their
  sections remain available, the scheduler accepts them with `read: ok`,
  and the page shows shrinkage and a future price date rather than Refused,
  unavailable, or a zero-clamped value.
- AC-20: the review reads the document.
- AC-21: the two landed import guards in the absence test pass with exactly
  the permissions named; review checks that no other guard assertion was
  relaxed.
- The web-ui review reads the screen against the renders of section 6 at the
  three viewports, and checks from the changed-file list that no design
  directory on `main` changed.

## 8. Open decisions

None.
