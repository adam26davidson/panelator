# 472. Inactive recovery health: a bounded, sanitized health event for stale backups, missing heartbeats, restore failures and capacity risks, and its notices in the delivery notification path's form

Status: written 2026-12-26 from the data-protection-and-recovery design for
issue #1215 (its planned child `recovery-health-alerts`). Marks
[465-recovery-restore-drills](../465-recovery-restore-drills/spec.md) AC-21
(built).
Class: tooling. Domain: automation.
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data protection and recovery](../../docs/designs/data-protection-and-recovery.md)
sections 2 (synthetic data, fake clocks and simulated interfaces only; nothing
enabled, nothing sent), 3 (unknown coverage is not healthy; an overdue
snapshot stays overdue until a complete replacement succeeds; age measured
from the source checkpoint), 4 (defer safely for lack of space and report the
reason and the next check; stop expansion and alert rather than bypass the
cap) and 5 (bounded allowlisted summaries with reason codes; test, disabled,
never run, stale, partial, unhealthy and verified told apart; the existing
notification path reused; a missing heartbeat told from healthy silence; what
cannot alert while the laptop or the network is down, written down);
[449-recovery-local-engine](../449-recovery-local-engine/spec.md) AC-15 and
AC-19 (the run log, last success and `due`);
[465-recovery-restore-drills](../465-recovery-restore-drills/spec.md) AC-15
and AC-16 (the drill record, its gap vocabulary and `drillReadiness`);
[441-recovery-disk-headroom](../441-recovery-disk-headroom/spec.md) (the
proceed or defer decision and its reasons);
[456-recovery-s3-plan](../456-recovery-s3-plan/spec.md) (the cost estimate
against a cap); [102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
AC-5 and AC-6 (one notice per identity in a window, re-armed by a clear).

## 1. Goal

Specs 449 and 465 can say when a dataset is overdue and what a restore drill
found, spec 441 when a capture must defer for space and spec 456 whether the
estimate fits the cap. Nothing puts these together, and nothing turns them
into a notice a maintainer would get. This spec adds, as a library that
nothing calls:

1. a **health event**: one bounded, sanitized document that judges four areas
   (the heartbeat of the capture runs, the backups, the restores, the
   capacity) from values given to it and a clock value given to it, with a
   closed vocabulary of states, conditions and reason codes;
2. **notices**: for each condition of an event, a notice in the form of the
   scheduler's `Notification`, and for each condition that is absent a clear
   in the form of its `ClearSelector`, so that the delivery notification
   path's own rate limiter does the deduplication and the re-arming;
3. **tests** with injected clocks for missed runs, the never-enabled state, a
   host that was off, a network that is down, partial progress, corrupt
   restores, deduplication, recovery and re-arming, the notices passing
   through the scheduler's real limiter and chain in a temporary directory;
4. the **limits of host-only monitoring**, stated (section 5) and repeated in
   the tools README.

## 2. Out of scope

- Anything that evaluates health for real. The package gains no command, no
  timer and no caller; the scheduler, the HIL harness, `agents/` and the
  workflows are unchanged. The spec that activates recovery decides who
  evaluates, how often and with which notifier (design section 2).
- A real message. No test has a Telegram channel, a token or a network
  module, and `sendHealth` has no notifier of its own (AC-12, AC-16).
- A persistent data store. The event is returned as a value and nothing here
  keeps one; the limiter's file that the tests write lies under the test
  run's temporary directory. The catalog and the store register are
  unchanged.
- A new notification gate, a change to the limiter, its windows or the
  channel, or any other change under tools/scheduler/.
- An off-host monitor, a dead-man's switch or any cloud service (design
  section 5: none is implied). Section 5 states what that leaves unreported.
- The display of the event (`recovery-console`) and the operator runbook
  (`recovery-host-runbook`). This spec gives them the event, its text form
  and `readHealth`.
- A change to the run log, the drill record, `due`, `drillReadiness`,
  `assess` or `estimate`, or to the policy file.

## 3. Acceptance criteria

File names without a directory are under `tools/recovery/`. Times are in the
manifest's form (`2026-01-02T03:04:05Z`). "The limiter" is `rateLimited` of
tools/scheduler/src/notify/rate-limit.ts and "the chain" is `notifierChain`
of tools/scheduler/src/notify/chain.ts; only tests import them.

### The event

AC-1. **The input, and never enabled.** Given `assessHealth(input, nowMs)` in
`src/health.ts`, where `input` is `{ activation, policy, captures, runs,
drills, headroom, estimate }`: `activation` is `"never-enabled"`, `"test"` or
`"enabled"`; `policy` the parsed policy; `captures` a list of `{ dataset,
priority, interval_s, rpo_s }` (a plan's captures with each one's priority);
`runs` the lines of a run log (spec 449 AC-15); `drills` the records of a
drill log (spec 465 AC-15); `headroom` `{ decision, reasons, next_check_at }`
(the capture's own headroom value); `estimate` `{ fits, reasons }` (of spec
456's `estimate`); and each of the last five may be `null`, meaning the
caller could not read it. Then it returns an event (AC-2), reads no clock and
no file, and starts nothing. With `activation: "never-enabled"` it reads none
of the other inputs: every area's state is `disabled`, `state` is `disabled`
and `conditions` is empty, whatever the inputs hold; a test gives it inputs
that would raise every condition. An `activation` that is none of the three
words is treated as `never-enabled`. Nothing in the package produces the word
`enabled`: only a caller can give it, and the package has no caller.

AC-2. **The event, bounded.** An event is `{ format:
"panelator-recovery-health", version: 1, at, fresh_until, activation, state,
heartbeat, backup, restore, capacity, conditions }`:

- `at` is `nowMs`; `fresh_until` is `at` plus twice `HEALTH_INTERVAL_S`
  (3600, exported);
- `heartbeat` is `{ state, last_at, silence_s, expected_s }`; `backup` is
  `{ state, last_success_at, by_priority }`, `by_priority` giving for each
  priority the counts of the capture rows by the state `due` gives them;
  `restore` is `{ state, sample, full }`, each kind `{ state, last_real_at }`
  from `drillReadiness`; `capacity` is `{ state, next_check_at }`;
- every area state is one of `disabled`, `test`, `unknown`, `never-run`,
  `stale`, `partial`, `unhealthy`, `current`, `verified`; only `restore` is
  ever `verified`, and no other area is: a stored set is not a restore test;
- `state` is the first of `unhealthy`, `unknown`, `never-run`, `partial`,
  `stale`, `test`, `disabled` that an area has, and `verified` when none has
  one;
- `conditions` holds at most one entry for each code of AC-3 to AC-7, in the
  order of `HEALTH_CONDITIONS` (exported, the thirteen codes in the order
  of AC-11's table): `{ code, area, count, total, age_s,
  by_priority, reasons }`, `area` being `evidence`, `heartbeat`, `backup`,
  `restore` or `capacity`, `age_s` a number or `null`, `by_priority` counts
  by priority (empty where the criterion gives none) and `reasons` a list of
  `{ code, count }` (AC-8).

Every number is a non-negative whole number. A priority is a key only when
the policy has it and its name matches `^[a-z][a-z0-9-]{0,31}$`; the
captures of any other priority are counted under `other`. The event holds no dataset id, run id, point id, path, check name,
message or host label. A test builds an input of 5,000 captures, 5,000 run
lines and 500 drill records, with 1,000 different reason strings, and finds
`healthEventText` (AC-9) under 16,384 bytes.

AC-3. **The heartbeat.** A run line is the heartbeat: the capture writes one
for every run, stored or not. Given `activation` not `never-enabled`, with
`runs` and `captures` not `null`: `expected_s` is the smallest `interval_s`
of the captures that is not `null`; `last_at` is the newest `ended_at` of the
lines; `silence_s` is `nowMs` less `last_at` in whole seconds. The state is
`never-run` with the condition `never-run` when there is no line; `stale`
with the condition `heartbeat-missing` (`count` the whole intervals of
`expected_s` in `silence_s`, `age_s` the silence) when `silence_s` is more
than `HEARTBEAT_MISSES` (2, exported) times `expected_s`; and `current`
else. So silence after a recent line is healthy silence, and silence without
one is a condition. Tests hold each state at the boundary: a silence of
exactly two intervals is `current`, one second more is `stale`.

AC-4. **The backups, and missed runs.** Given the same, the rows are
`due(captures, runs, nowMs)` of spec 449 AC-19, a scheduled row being one
whose `interval_s` is not `null`, and the newest line the one with the newest
`ended_at`. The conditions, each listed when its rule holds:

- `backup-stale`: a row is `overdue`; `count` those rows, `total` the
  scheduled rows, `age_s` the largest `age_s` among them, `by_priority` their
  priorities;
- `backup-never`: there is a line and a scheduled row is `never-run`; counts
  as above, `age_s` `null`;
- `backup-failing`: the newest line's outcome is `failed` or `store-failed`;
  `count` the lines at the end of the log, by `ended_at`, that are not
  `stored`, `reasons` the newest line's;
- `backup-partial`: the newest line's outcome is `interrupted`; `count` as
  for `backup-failing`.

The state is the first that holds of: `never-run` (no line), `unhealthy`
(`backup-failing`), `never-run` (every scheduled row is `never-run`), `stale`
(`backup-stale`), `partial` (`backup-partial` or `backup-never`), `current`.
`last_success_at` is the newest `checkpoint` of a `stored` line, or `null`. A
line that is not `stored` advances nothing: tests hold a log of one stored
run followed by hours of interrupted, failed and deferred runs, in which the
ages keep growing from the stored checkpoint, `backup-stale` appears when the
first row passes its `rpo_s`, and one complete stored run removes every
backup condition.

AC-5. **The restores, and corrupt ones.** Given `drills` not `null`, the
kinds are `drillReadiness(drills, nowMs)` of spec 465 AC-16. The conditions,
`total` 2 and `count` the kinds in that state: `restore-failed` (a kind is
`unhealthy`), `restore-partial` (`partial`), `restore-stale` (`stale`, `age_s`
the largest age of such a kind's `last_real_at`) and `restore-never` (a kind
is `never-run` or `test`). The reasons of `restore-failed` and
`restore-partial` are the `gaps` of each such kind's newest record whose
`evidence` is not `synthetic`. The state is the first of `unhealthy`,
`partial`, `stale`, `never-run`, `test`, `verified` that a kind has. So under
`enabled` a log of synthetic drills alone gives `restore-never`: a test is
never a verification. Tests use hand-built records, as spec 465 AC-16's do: a
failed drill with the gap `digest-mismatch`, a fallback, and a row
`check-failed` with `sqlite-corrupt`, each giving its condition with that
reason. `src/health.ts` and `src/health-notice.ts` hold no quoted word
`real`, so spec 465 AC-16's test of that word passes unchanged.

AC-6. **The capacity.** Given `runs`, `headroom` and `estimate` not `null`:
`capacity-deferred` holds when the newest line's outcome is `deferred` or
`headroom.decision` is `defer`; `count` is the lines at the end of the log
that are `deferred`, `reasons` those of that newest line and of the headroom
value together; the area's `next_check_at` is the headroom value's when it
defers, else the newest deferred line's, else `null`, and is copied only when
it is a time of the manifest's form. `capacity-cost` holds when
`estimate.fits` is not `true`, with the estimate's `reasons`. The state is
`unhealthy` with `capacity-cost`, else `partial` with `capacity-deferred`,
else `current`. The health model changes no threshold, frees no space and
computes no price: it repeats what specs 441 and 456 decided.

AC-7. **Unknown is not healthy.** Given `activation` not `never-enabled`,
then the condition `evidence-missing` (area `evidence`) is listed, with one
reason for each that applies and `count` their number: `runs`, `captures`,
`drills`, `headroom`, `estimate` (that input is `null`); `no-schedule` (no
capture has an `interval_s`); `future` (a line's `ended_at`, or a record's
`at`, is more than the policy's `evidence.max_future_s` after `nowMs`, which
a clock set back would cause). The heartbeat and the backups are `unknown`
with `runs`, `captures`, `no-schedule` or a future line; the restores with
`drills` or a future record; the capacity with `runs`, `headroom` or
`estimate`. An `unknown` area lists none of its own conditions. A test holds
each reason alone, and all inputs `null` giving four `unknown` areas, the
state `unknown` and the one condition.

AC-8. **Reason codes are a closed list.** Given `HEALTH_REASONS`, a frozen
list exported by `src/health.ts`, then it holds every entry of spec 465's
`GAP_VOCABULARY`, the seven reasons of AC-7, and, written out, the codes that
`assess` of spec 441 can give as a reason, that a run line of spec 449's
capture can carry in `reasons` and that `estimate` of spec 456 can give. A
reason of an input is kept only when the list holds it; every other one is
counted under `other`. `reasons` holds at most eight codes, those with the
largest counts and, among equals, the first by code unit, and the rest are
added to `other`, which comes last. Tests hold: an input whose dataset ids,
run ids, priorities, reasons, gap codes and `next_check_at` hold a marker
string gives an event whose text holds the marker nowhere; and the reasons
that a deferring `assess`, an `estimate` over its cap and a `capture` that
defers, fails and fails to store give on this spec's fixtures are all in the
list.

AC-9. **The event as text, and its age.** Given `src/health.ts`, then
`healthEventText(event)` is one line of JSON with a newline, and
`parseHealthEvent(text)` returns the event, or `null` for anything that is
not one of this format and version with every state, condition code, area
and reason code of the vocabulary and every number and time of AC-2's form;
it guesses nothing. `readHealth(event, nowMs)` returns `{ fresh, state,
heartbeat, backup, restore, capacity }`, the event's states when `nowMs` is
at most `fresh_until` and `at` is at most 300 seconds after `nowMs`, and
otherwise `fresh: false` with every state `unknown`, whatever the event says
and whatever its activation: an event nobody renewed is not a healthy one.
Tests hold a round trip, a refused event for each kind of defect, and the
boundary of `fresh_until`.

AC-10. **Under test.** Given `activation: "test"`, then the event is judged
as under `enabled`, except that an area that would be `current` or `verified`
is `test`. Its conditions are listed, so that a fixture and a later display
can show them, and AC-11 sends none of them. A test holds a healthy input
giving `test` in every area and the state `test`, and an unhealthy one
keeping its states.

### Notices

AC-11. **A notice for each condition, a clear for each absent one.** Given
`healthNotices(event)` in `src/health-notice.ts`, then it returns `{ notify,
clear }`. With an event whose `activation` is `enabled`: `notify` holds, for
each condition in the event's order, `{ issue: 0, gate: "infra", label:
"recovery-<code>", text }`; `clear` holds `{ issue: 0, gate: "infra", label:
"recovery-<code>" }` for each code of `HEALTH_CONDITIONS` that the event does
not list, except the codes of an area whose state is `unknown` (the codes of
AC-3 for the heartbeat, AC-4 for the backups, AC-5 for the restores, AC-6
for the capacity): missing evidence is no recovery and re-arms nothing. With
any other activation both lists are empty. `text` is built from the
condition alone: `Recovery health: `, the sentence of the table below, the
count and the total, the age in whole hours when there is one, at most
three priorities with their counts (the largest, the rest as `other`), at
most three reason codes with theirs, and the closing sentence `Checked on
this host only.`; it is at most 400 characters
and matches `^[A-Za-z0-9 .,:;()-]+$`. A test holds the text of each code, and
the marker input of AC-8 gives texts and labels without the marker.

| Code | Sentence |
|---|---|
| `evidence-missing` | recovery evidence could not be read |
| `never-run` | no capture run is recorded |
| `heartbeat-missing` | no capture run was recorded when one was expected |
| `backup-stale` | datasets are past their recovery point target |
| `backup-never` | datasets have never been stored |
| `backup-failing` | the newest capture run failed |
| `backup-partial` | the newest capture run was interrupted |
| `restore-failed` | the newest restore drill failed |
| `restore-partial` | the newest restore drill verified only in part |
| `restore-stale` | the newest verified restore drill is older than its interval |
| `restore-never` | no restore drill counts as a verification |
| `capacity-deferred` | captures are deferred for lack of space |
| `capacity-cost` | the storage estimate does not fit the cap |

AC-12. **Sending is the caller's notifier, and one failure stops nothing.**
Given `sendHealth(notifier, event)` in the same file, `notifier` any object
with the scheduler's `notify` and optional `clear` (the type is written out
here, not imported), then it calls `clear` for each selector of AC-11, then
`notify` for each notice, in order, and returns `{ sent, suppressed, queued,
failed, cleared }`: a result whose `channel` is `suppressed` or `queued`
counts there, any other result as `sent`, and a call that throws as `failed`,
its message kept nowhere, with the calls after it still made. It never
throws, has no default notifier and reads no clock. A test with a notifier
that throws on the second of three notices holds the counts and the third
call.

AC-13. **Deduplication, recovery and re-arming are the limiter's.** Given the
limiter over a recording notifier, with a file under the temporary
directory, an injected clock, `hours` 1 and `repeatHours` 24, and events
assessed from hand-built `enabled` inputs, then tests hold:

- **deduplication**: thirty evaluations one hour apart, the first at hour 0,
  of inputs whose only condition is `backup-stale`, deliver that notice
  twice, at hours 0 and 24, and suppress it 28 times, though the count and
  the age in its text grow;
- **recovery and re-arming**: the condition at hour 0, a complete stored run
  before hour 1 (the event lists no backup condition, the notice is cleared
  and nothing is delivered), the condition again at hour 2: delivered at
  once, so two deliveries in three hours;
- **the control**: the same without the stored run delivers once;
- **unknown re-arms nothing**: the condition at hour 0, `runs` `null` at hour
  1 (`evidence-missing` is delivered, `recovery-backup-stale` is not
  cleared), the condition again at hour 2: suppressed;
- **each condition has its own identity**: `backup-stale` and
  `restore-failed` raised in the same hour are both delivered;
- the scheduler's `LASTING_GATES` holds the gate AC-11 uses, so that the
  repeat window is the one a lasting condition gets.

AC-14. **A host that was off, and a network that is down.** Tests hold:

- **offline host**: a log whose newest line is a stored run, and a clock
  that jumps three days with no line between: the first evaluation after the
  jump lists `heartbeat-missing` with `age_s` of three days and
  `backup-stale` for the hourly and the daily rows, both delivered once; no
  evaluation exists for the days between, and section 5 says so; after one
  complete stored run both are cleared and the heartbeat is `current`;
- **an event from before the jump** read with `readHealth` after it is not
  fresh and every state is `unknown`;
- **offline network**: under the limiter, a notifier that answers `queued`,
  as the scheduler's Telegram notifier does while the chat cannot be
  reached, gives `queued` in `sendHealth`'s counts, and the limiter holds the
  identity, so the next hour's evaluation is suppressed and no second copy is
  queued; a notifier that throws gives `failed`, the limiter holds nothing
  (spec 114 AC-5), and the next evaluation delivers.

AC-15. **Through the whole chain, in a temporary directory.** Given the
chain built as the scheduler's own tests build it, over a state directory
under the test run's temporary directory, with `telegram` answering `null`
and an injected clock, then `sendHealth` of an `enabled` event with two
conditions returns `failed: 0` and `suppressed: 0`, with `sent` and `queued`
together 2 (which of the two a chat that is not configured gives is the
scheduler's rule, not this spec's), the directory's event store holds two
`maintainer.contact` events whose `text` is each notice's text and nothing
more of the input, and a second `sendHealth` of the same event returns
`suppressed: 2`. Events of the `never-enabled` and `test` activations call
the chain not at all: the directory is as it was.

### Inactive

AC-16. Amended by [476-recovery-console](../476-recovery-console/spec.md) AC-21: `console-summary.ts` may import `health.ts` only, with every other import restriction unchanged. **No real message, no store, no caller.** Given the repository after
the implementation, then: no test file of this spec (the files named
`health-*.test.ts` and `health-*.ts` under `tools/recovery/test/`) imports a
network module or calls `fetch(`; no file under `tools/recovery/src/` other than
`health.ts` and `health-notice.ts` imports either of them; the two files
import `node:fs`, `node:child_process`, a network module and the scheduler's
sources not at all and hold no `process.argv` or `process.env`, so the tests
of spec 449 AC-3 and spec 431 AC-8, which read every file of the directory,
pass unchanged; the absence test of spec 431 AC-17 and the examples test of
spec 449 AC-20, both unchanged, still pass; and the implementation adds no
state path, no catalog entry and no line of the store register. A test in
`test/absence.test.ts` holds the first two.

AC-17. Amended by [476-recovery-console](../476-recovery-console/spec.md) AC-21: `console-summary.ts` may also import `drill-record.ts` only, with every other import restriction unchanged. **Amendment of spec 465 AC-21.** Spec 465 AC-21 let no file under
`tools/recovery/src/` but the four drill files import one of them. Once this
spec is built, `src/health.ts` may import `drill-record.ts` and
`drill-readiness.ts`, for the record's type, `GAP_VOCABULARY` and
`drillReadiness`; no other file may, `src/health-notice.ts` included, and
none but the four imports `drill.ts` or `drill-checks.ts`: nothing calls
`runDrill`. The first test of spec 465 AC-21 in `test/absence.test.ts`
changes to hold exactly this.

AC-18. **The entry says what it is, and what it cannot report.** Given
`tools/README.md`, then its `recovery/` entry keeps every sentence it has
and gains, directly before its sentence on CI's typecheck, sentences that
name `spec 472` and say: that `nothing calls the health model`, which judges
values and a clock value given to it; that under the never-enabled and the
test activations `no notice is sent`; that `unknown is not healthy`; and the
limits of section 5, with the phrases `a host that is off reports nothing`
and `no off-host monitor exists`. A test in `test/absence.test.ts` finds
each of the five phrases in the entry after the entry's first `spec 472` and
before the sentence on CI's typecheck.

## 4. Interfaces and files

Added or changed by the implementation:

- `tools/recovery/src/health.ts` (AC-1 to AC-10) and
  `tools/recovery/src/health-notice.ts` (AC-11, AC-12), both new.
- `tools/recovery/test/`: the tests of AC-1 to AC-15, in new files whose
  names start with the word health, with their helpers and fixtures.
- `tools/recovery/test/absence.test.ts`: the first test of spec 465 AC-21
  changes (AC-17), and the tests of AC-16 and AC-18 are added.
- `tools/README.md`: the sentences of AC-18.

Sensitive paths: everything above but tools/README.md lies under
tools/recovery/, a sensitive path, so the implementation gets the security
review. Read by the tests and unchanged: the scheduler's sources (the
limiter, the chain, the state paths and the event store), the other source
files of the recovery package, the catalog, the store register, the policy,
the examples directory, agents/, the workflows and every package.json. No
store is added, moved or reclassified.

Tests that pin what this spec changes. The search for `spec 465` in the test
files finds eight files, and `AC-21` among them only in
`tools/recovery/test/absence.test.ts`: its first test of that criterion
asserts that no other source file names a drill file and becomes false with
AC-17, so it changes; its two other tests of that criterion hold. The tests
that read `tools/README.md` are in that file,
tools/hardware-check/test/unit-acceptance.test.ts,
tools/scheduler/test/plan-input.test.ts and
tools/scheduler/test/credentials.test.ts; each asserts phrases of sentences
that stay, and none needs a change. The tests that read every source file of
the package (spec 431 AC-8, spec 449 AC-3 and AC-21, spec 447 AC-7, spec 465
AC-16) hold for the two new files as AC-5, AC-16 and AC-17 keep them.

## 5. The limits of host-only monitoring

Everything in this spec runs, when something one day runs it, on the delivery
laptop, and its notices leave through the scheduler on the same laptop. That
has limits no code here removes:

- **A host that is off, asleep or broken reports nothing.** No evaluation
  happens, so a lost laptop, a dead disk or a week in a bag raises no notice
  at all. Silence from the host is not evidence of health. The first
  evaluation after the host is back reports the gap (AC-14), which is late by
  the length of the gap.
- **A stopped scheduler, a stopped timer or a crashed evaluator reports
  nothing**, for the same reason: the thing that would notice is the thing
  that stopped. The heartbeat of AC-3 watches the capture runs, and nothing
  watches the watcher.
- **A host without network evaluates but cannot deliver.** A notice is
  queued by the delivery path and sent when the chat is reachable again; a
  published summary is not renewed in the meantime.
- **A reader can tell silence from health only by the event's age.** An
  event carries `at` and `fresh_until`, and `readHealth` turns an event
  nobody renewed into `unknown` (AC-9). That helps a person who looks at a
  console; it sends nothing.
- **The clock is the host's.** A clock set back hides age until the
  `future` rule of AC-7 sees a line from after it.
- **No off-host monitor exists**, and this design implies none. Closing
  these gaps needs something outside the laptop that expects a signal and
  reports its absence, which is a new service and a decision the design
  leaves to a separately authorized step.

## 6. Design notes (agent's calls)

- **The limiter is the deduplication** *(agent's call)*. The scheduler's own
  lasting conditions (`aws-access`, `host`) notify while a condition holds
  and clear when it ends. Doing the same keeps the health model without
  state of its own and adds no store.
- **The gate is `infra`** *(agent's call)*. It is already a lasting gate, so
  the scheduler needs no change, and the labels' `recovery-` prefix keeps
  the identities apart from its own.
- **One identity for each condition, not for each dataset** *(agent's
  call)*. A label is recorded and sent, so it may hold no dataset id; counts
  by priority are in the text, and a count that grows is seen at the repeat.
- **No message on recovery** *(agent's call)*. The delivery path sends none
  for its own conditions; a clear re-arms, and the next event shows the
  state.
- **Reasons are mapped through a list, never passed through** *(agent's
  call)*. A pattern would let a dataset id through; a closed list cannot.
- **The heartbeat is the run log** *(agent's call)*. Every run writes a
  line, so no second signal is needed. Two intervals of silence, so that one
  late run is not a notice; the recovery point target is `backup-stale`'s.
- **`enabled` is a word only a caller can give** *(agent's call)*, as the
  real evidence of spec 465: nothing in the package can turn a fixture into
  a notice.

## 7. Verification

- Tests that `pnpm test` runs, so CI's required `test` check carries them:
  every test named in AC-1 to AC-18, under `tools/recovery/test/`, on
  hand-built values and fixtures under the temporary directory, each with an
  injected clock.
- AC-16's unchanged tests: those of spec 431 AC-8 and AC-17, spec 449 AC-3
  and AC-20, and spec 465 AC-16.
- The implement stage runs `pnpm test:affected` once when the work is done
  and reports its output in the pull request's description. That report is a
  claim; CI's `test` check is the proof.
- The review checks by reading: that the list of changed files holds only
  paths section 4 names, and none under `tools/scheduler/`, `tools/hil/`,
  `agents/` or `.github/`; that `tools/recovery/catalog.yaml`,
  `tools/recovery/stores.yaml`, `tools/recovery/policy.yaml` and
  `tools/recovery/examples/` are not in the list; that no changed file
  outside the tests calls `assessHealth`, `healthNotices` or `sendHealth`;
  that neither new source file produces the activation `enabled` or holds a
  notifier; that a notice's text and label are built from the event alone;
  and that no test names a path outside the temporary directory.

## 8. Open decisions

None.
