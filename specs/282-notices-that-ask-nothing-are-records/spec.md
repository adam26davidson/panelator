# 282. A block, a liveness release and a plain credential file that still exists are records, not repeated notices to the maintainer

Status: written 2026-12-17 from the delivery-system design for issue #575;
specs derived from that design need no maintainer approval (design section 11).
Amends [060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-4 (a block sends no notification),
[126-main-red-block-bound-and-pending-main-read](../126-main-red-block-bound-and-pending-main-read/spec.md)
AC-6 (the main-red chain's remaining assertions, which asked for one `infra`
notification at the block),
[051-console](../051-console/spec.md) AC-2 (the snapshot carries the blocked
issues), [001-scheduler-core](../001-scheduler-core/spec.md) AC-15 (a liveness
release is logged, and a repeated one is a finding) and AC-27 (a liveness
release sends no notification), and
[072-plain-credential-file-reminder](../072-plain-credential-file-reminder/spec.md)
AC-4 (the reminder is sent once and not repeated weekly) and AC-7 (what
`cred import` prints). Each is marked in this spec's PR as section 4 records
(spec 039). Specs 001, 051, 060, 126 and 072 are built; the marks are plain, and
this spec's build carries them out.
Class: tooling. Domain: backend *(agent's call: the work is in the scheduler
under tools/scheduler/ and in one schema; no file under console/, web/,
widgets/ or sdk/ changes, and no screen changes, section 2)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 ("Every other blocker is resolved by agents") and section 8
("Telegram carries questions, credential and fund requests, first-contact
requests, alerts and reminders"); the charter's clause 8, as issue #575 cites
it (the maintainer is contacted as little as possible);
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-4 (the block and its actions);
[229-block-cause-and-end-recorded](../229-block-cause-and-end-recorded/spec.md)
AC-2 and AC-3 (`block.started` and `block.ended`);
[051-console](../051-console/spec.md) AC-2 (the snapshot);
[001-scheduler-core](../001-scheduler-core/spec.md) AC-15 and AC-27;
[100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-5 and AC-6 (one notice for a long pause; liveness counts running time);
[072-plain-credential-file-reminder](../072-plain-credential-file-reminder/spec.md)
AC-3 to AC-7 and
[150-plain-files-reminder-through-the-outbox](../150-plain-files-reminder-through-the-outbox/spec.md)
AC-1 to AC-4 (the reminder).

## 1. Goal

Three kinds of notice reach the maintainer's Telegram chat and ask nothing of
them. Each one teaches the maintainer to skip the channel that also carries
questions and the login-expiry alert. After this spec the scheduler keeps a
record of each and sends no notice, or one notice only.

### What is sent today

Read from the event store on the scheduler's host on 2026-12-17
(`maintainer.contact` events):

- **Blocks.** `block()` in the chain machine returns a `notify` action (gate
  `infra`, empty label) with the text `Issue #<n>: the <track> PR waits for
  main (<where>).` There was 1 on 2026-11-14, 5 on 12-03, 20 on 12-07, 6 on
  12-10 and 5 on 12-12. A block ends by itself (specs 060, 125 and 126). Each
  block already files a finding with `stops_pipeline: true`, comments on its
  issue and records `block.started` and `block.ended` (spec 229). The notice
  adds nothing to these, and 20 issues blocked on one red `main` made 20
  notices.
- **Liveness releases.** `releaseClaim` returns a `notify` action (gate
  `liveness`). There were three, for #133, #190 and #254. Section 1.1 gives
  what caused each.
- **The plain-file reminder.** `checkPlainFiles` sends the notice of spec 072
  AC-4 again every 7 days while a file remains (2026-11-18 and 11-25).

### 1.1 What released #133, #190 and #254

The issue asks whether the host slept. The service log and the event store
say:

- #133 was released on 2026-11-18 at 07:09:57Z, 18 seconds after the first
  tick that followed 501 minutes without a tick (22:48:31Z to 07:09:39Z). #190
  was released on 2026-11-19 at 14:28:47Z, 35 seconds after the first tick
  that followed 217 minutes without one (10:50:47Z to 14:28:12Z). Neither gap
  has a `resumed`, `stopped` or `restart` line. So the host was suspended
  while a tick was in flight, and the liveness window counted the sleep. Spec
  100 AC-6 (merged 2026-11-21) now subtracts recorded downtime from the
  window, and spec 164 (merged 2026-12-08) records a suspend that falls inside
  a tick. One case is left: the liveness step of the very tick the suspend
  fell in runs before that sleep is recorded. It is issue #756, which is open.
- #254 was released on 2026-11-21 at 13:51:34Z with ticks running throughout.
  The host did not sleep. A self-restart was pending, so no tick polled the
  claim's checks while its window ran out. This is issue #412, which spec 104
  fixed.

The event store holds no `liveness_expired` transition after 2026-11-21. The
known causes are fixed or have an issue, so a release needs no notice. A
release that happens again means a cause nobody has found, and that is a
finding for the filer (AC-4), not a message to the maintainer.

### 1.2 The plain file: one notice, no deletion by the service

The issue offers two ways: the service deletes
`/home/adamd/.config/panelator/telegram.json` itself, or it stops reminding
after the first notice. This spec takes the second. *(agent's call)* Spec 072
section 1 says the plaintext originals "are deleted by hand, and only the
maintainer does that", and the design's section 3 item 3 keeps credentials
with the maintainer. A deletion cannot be undone, and the file may be the
maintainer's only copy outside the encrypted store. One notice tells the
maintainer everything the weekly one does.

## 2. Out of scope

- A place on the console's screens for the blocked issues. This spec puts
  them in the snapshot (AC-2), which `panelator-scheduler console state`
  prints; showing them on Home is a design decision and gets its own spec
  with the design stage. The spec stage reported it as a finding.
- The notices of a host pause (spec 100 AC-5, label `host`), of a standing
  agent's outage (`<agent>:outage`), of `contact-scope` and of `main` being
  red: unchanged. The issue keeps the transient-network notices, which spec
  100 already reduced to one per outage.
- The block's finding, its comment on the issue, the `blocked/` record, the
  bound `MAX_BLOCKS` and the events `block.started` and `block.ended`:
  unchanged.
- The release itself: the comment on the issue, the saved patch, the closed
  spec PR, the `chain.transition` and `issue.released` events (spec 001 AC-15,
  spec 006): unchanged.
- The notice of a release after repeated chain errors (gate `chain-error`):
  unchanged.
- The suspend inside the tick that runs the liveness step: issue #756.
- Deleting a plain credential file by the service (section 1.2).

## 3. Acceptance criteria

- AC-1. **A block sends no notification.** Given the machine blocks a spec or
  design PR through `block()` (main red on the same check, a fix verdict's
  `out_of_scope`, or a firmware PR whose HIL workflow is missing), then the
  returned actions are, in this order, one `finding`, one `comment` and one
  `block`, each as it is today, and no `notify`. The driver records
  `block.started` and the loop `block.ended` as spec 229 says. Given a chain
  runs end to end through a block and its end (spec 060 AC-10's test), then
  the notifier received no notification for it.
- AC-2. Amended by [390-chain-blocks-on-issues](../390-chain-blocks-on-issues/spec.md) AC-3: a record whose condition is `issues` gets no entry. **The snapshot carries the blocked issues.** `buildConsoleState`
  returns `blocked`, one entry for each record `listBlocked` returns, ordered
  by `since`, oldest first: `{ issue, title, track, pr, since, kind,
  waits_on, blocks }` and, when the record carries `ended`, `ended_at`.
  `title` comes from the same source as `up_next`'s (empty when unknown).
  `track` and `blocks` come from the record's state (`blocks` is 0 when the
  state has none). `pr` is the record's PR number. `kind` is the condition's
  kind (`main_green`, `paths` or `board`). `waits_on` is a string: the
  check's name for `main_green`, the paths joined by `, ` for `paths`, and
  `test board` for `board`. `ended_at` is `ended.at`; the issue then waits
  only for a free slot. Given no record, or `listBlocked` fails, then
  `blocked` is `[]`. The schema `console-state` describes `blocked` and does
  not list it under `required` *(agent's call: a stored snapshot, a fixture
  or a console build from before this spec stays valid)*. Spec 219's cut
  never removes entries from `blocked`.
- AC-3. **A liveness release is logged and sends no notification.** Given
  `transition` handles `liveness_expired` in a stage where it is valid, then
  the returned actions hold no `notify`; the closes, the comment, the label
  removal and `{ type: "release", reason: "liveness expired", savePatch:
  true }` are as today. A `chain_error` release still holds its `notify`.
  When the loop expires a claim, it writes one service log line `{ kind:
  "liveness-released", issue, stage, last_activity_at, idle_ms, downtime_ms
  }`, where `stage` is the stage the claim was in, `last_activity_at` the
  time the liveness gate judged, `downtime_ms` the downtime the gate
  subtracted and `idle_ms` the time from `last_activity_at` to now less
  `downtime_ms`. The `chain.transition` event with `event:
  "liveness_expired"` is recorded as today.
- AC-4. **A release that recurs is a finding.** Given the loop has expired a
  claim and recorded its transition, when the event store holds two or more
  `chain.transition` events with `event: "liveness_expired"` in the 7 days up
  to now (this release's included, any issue), then the loop appends one
  finding to the findings queue, with stage as `stuckStage` gives it and
  `run_id: "liveness"`: `what: "claims were released by liveness <n> times in
  7 days"`, `where: "tools/scheduler/src/service/loop.ts (liveness)"`,
  `evidence` one line per release in the window (time, issue, the stage
  released from) followed by AC-3's log line for this release, and
  `noticed_how: "liveness release of issue #<issue>"`. It sets no
  `stops_pipeline`. Given one release in the window, then no finding. Given
  the event store cannot be read, then no finding is filed, the error is
  logged, and the release is complete as AC-3 says.
- AC-5. **The plain-file notice is sent once.** Given the named files of spec
  072 AC-3 are not empty, then a notice is due when the state file
  `plain-files-reminder.json` is absent or unreadable, or names a file list
  that lacks one of the named files; the age of `sent_at` no longer makes one
  due. The notice is spec 150 AC-1's one notification, and its last line
  reads `Delete them by hand; this notice is not repeated.` The state file is
  written as spec 150 AC-3 and AC-4 say, so a notice that was not sent or
  queued is tried again at the next hourly check. Given a state file written
  before this spec that names every named file, then no notice is sent,
  whatever its `sent_at`. Given the named files become empty, the state file
  is removed (spec 072 AC-5), so a file that reappears is told once again. On
  the first check after the service starts, given files are named and no
  notice is due, the check writes one service log line `{ kind:
  "plain-files-remain", files }`; later checks of the same process write
  none.
- AC-6. **`cred import` says so.** The line spec 072 AC-7 prints for each of
  the two paths reads `<path>: safe to delete after the service has
  restarted; the scheduler tells you once while it remains`.
- AC-7. **The earlier text is marked.** Spec 060 AC-4, spec 126 AC-6, spec 051 AC-2, spec 001
  AC-15 and AC-27, and spec 072 AC-4 and AC-7 carry the marks of section 4,
  each after its `AC-n.` number and before its text, with the earlier text
  unchanged after them.

## 4. Amendments to earlier specs

- **Spec 060 AC-4** asks for "one `notify` (gate `infra`, rate-limited as
  today)" among a block's actions. AC-1 removes it. Spec 125 mentions
  "the block's notification" in its goals and verification and asks for none of
  its own. **Spec 126 AC-6** says the main-red chain's remaining assertions for
  issue #7 stay: "one finding, one comment, one `infra` notification and no
  re-run at the block". AC-1 changes that to no notification, so the notification
  is dropped from that list and the test asserts the notifier received none.
- **Spec 051 AC-2** lists what the snapshot carries. AC-2 adds `blocked`.
- **Spec 001 AC-15** describes the liveness release. AC-3 adds its log line
  and AC-4 the finding for a release that recurs.
- **Spec 001 AC-27** asks for one notification for "any gate failure or
  escalation". AC-3 excepts the liveness release.
- **Spec 072 AC-4** makes a reminder due when `sent_at` is 7 days or more
  old. AC-5 removes that case and changes the notice's last line. Spec 150
  AC-1 to AC-4 apply unchanged: where spec 150 AC-3 says "counts toward the
  week", the state file now decides only whether the one notice was sent.
- **Spec 072 AC-7** gives the line `cred import` prints. AC-6 changes its
  ending.

## 5. Interfaces and files

The tests that pin these changes were searched for in every test directory
of the repository: by the numbers of the specs and criteria amended (spec 060
AC-4 and AC-10, spec 001 AC-15 and AC-27, spec 072 AC-4 and AC-7, spec 150,
spec 051 AC-2), by the names of the changed files, and by the literals `waits
for main`, `gate: "infra"`, `gate: "liveness"`, `liveness_expired`, `repeats
weekly`, `reminds you while` and `console-state`. The test files below are
the ones that hold an assertion the change makes false or that gain one.

Source:

- `tools/scheduler/src/chain/machine.ts`: `block()` returns no `notify`
  (AC-1); `releaseClaim` returns none for the liveness release (AC-3).
- `tools/scheduler/src/service/loop.ts`: the log line (AC-3) and the finding
  for a recurring release (AC-4), in the liveness step.
- `tools/scheduler/src/console/state.ts`: `blocked` (AC-2).
- `schemas/scheduler/console-state.json`: the `blocked` property (AC-2).
- `tools/scheduler/src/credentials/plain-files.ts`: the notice is due once,
  its last line, and the `plain-files-remain` line (AC-5).
- `tools/scheduler/src/credentials/commands.ts`: the `cred import` line
  (AC-6).
- `tools/scheduler/src/`: a helper the build adds beside these, for example
  the count of liveness transitions in the event store (AC-4).

Tests:

- `tools/scheduler/test/chain.test.ts`: the spec 060 AC-2 test asserts the
  action order `finding, comment, notify, block` and the notify's gate
  (AC-1); the liveness test asserts one `notify` with gate `liveness`
  (AC-3).
- `tools/scheduler/test/e2e-7.test.ts`: the spec 060 AC-10 test asserts the
  notifications' gates are `["infra"]` (AC-1).
- `tools/scheduler/test/loop-1.test.ts`: the spec 001 AC-15 test gains the
  log line and the absence of a notification (AC-3); the tests of AC-4 go
  here or in a new file under the directory named below.
- `tools/scheduler/test/console.test.ts`: `blocked` with no record, with one
  record of each kind, and with an ended record (AC-2).
- `tools/scheduler/test/schema.test.ts`: a snapshot with and without
  `blocked` validates (AC-2).
- `tools/scheduler/test/plain-files.test.ts`: the notice's text ends with
  `this reminder repeats weekly while one remains.`, and the weekly repeat is
  tested there (AC-5).
- `tools/scheduler/test/loop-4.test.ts`: the loop's plain-files test, if it
  relies on the weekly repeat or the text (AC-5).
- `tools/scheduler/test/credentials.test.ts`: the two `cred import` lines
  (AC-6).
- `tools/scheduler/test/`: any other test, fixture or helper under it that
  the build finds pinned to one of these notices, and new test files.

Every path above under tools/scheduler/ is a sensitive path. The spec PR
itself lists this spec under the Children section of the delivery-system
design and writes the marks of section 4; the implementation changes neither.
Nothing under console/ changes: its types file describes the snapshot by hand
and reads no `blocked` until a later spec shows it.

## 6. Verification

- `pnpm test:affected`, with the tests section 5 names: AC-1 by the two
  changed assertions (the order is `finding, comment, block`; the end-to-end
  chain's notifier received nothing for the block); AC-2 by the snapshot
  tests and the schema test; AC-3 by the machine test (no `notify` on
  `liveness_expired`, one on `chain_error`) and the loop test (the log line,
  its fields computed from a fake clock with recorded downtime, no
  notification, the transition event recorded); AC-4 by a loop test with one
  release (no finding), a second release within 7 days (one finding, its
  evidence naming both), a second release 8 days later (no finding) and an
  unreadable event store (release complete, no finding, the error logged);
  AC-5 by `checkPlainFiles` run at 0, 8 and 30 days with the file present
  (one notification in all), with a second file appearing (a second
  notification), with a state file from before this spec, and with a
  notifier that answers `log` and then `telegram`; AC-6 by the `cred import`
  test.
- Each new or changed test fails on `main` before the change and passes
  after it.
- `pnpm test:docs` passes on the spec PR (the marks and the Children bullet).
- After the build runs on the host: the next reflection's
  `maintainer_contacts` holds no group with label `infra` whose text is a
  block's, none with label `liveness` and none with label `plain-files`,
  while the event store still gains `block.started`, `block.ended` and, for
  any release, `chain.transition` events with `event: "liveness_expired"`.

## 7. Open decisions

None.
