# 480. The firmware promotion message goes through the Notifier, from a mark the promotion leaves on the release's record

Status: written 2026-12-26 from the delivery-system design for issue #1387;
specs derived from that design need no maintainer approval (design section
11). Amends [070-test-board](../070-test-board/spec.md) AC-10 (the
promotion's message is a notification through the Notifier, not a direct
send) and section 2 (no message of that spec goes over the Telegram channel
directly any more), and
[285-board-alert-through-the-notifier](../285-board-alert-through-the-notifier/spec.md)
section 2 (its reading of "as AC-7 sends" as the direct send no longer
applies), each marked in this spec's PR as section 5 records (spec 039).
Specs 070 and 285 are built (their building issues #132 and #622 are
closed), so the marks are plain and this spec's build carries them out.
Class: bug. Domain: automation (sensitive path tools/scheduler/,
process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": promotion from beta to stable is
automatic), section 8 ("Telegram carries questions, credential and fund
requests, first-contact requests, alerts and reminders") and section 10
("Small work skips layers": a bug spec hangs directly off a top design);
[design-tree](../../docs/design-tree.md) R8.Q1 (CLI plus Telegram bot);
[070-test-board](../070-test-board/spec.md) AC-10 (one message per
promotion, information only) and AC-12 (`firmware promote` and `firmware
demote`);
[285-board-alert-through-the-notifier](../285-board-alert-through-the-notifier/spec.md)
section 2 (the promotion message left as a finding) and section 4 (the gate
`firmware` leaves room for it);
[102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
AC-2 and AC-3 (the outbox and its flush) and AC-5 (the window per
identity);
[203-spec-102-suppressed-repeat-writes-no-log-line](../203-spec-102-suppressed-repeat-writes-no-log-line/spec.md)
AC-1 (a collapsed repeat resolves `suppressed` and writes nothing);
[114-full-state-volume-does-not-stop-scheduler](../114-full-state-volume-does-not-stop-scheduler/spec.md)
AC-5 (a notice neither sent nor queued throws, and the caller tries again);
[475-log-only-notices-are-not-contacts](../475-log-only-notices-are-not-contacts/spec.md)
AC-1 (the recorder writes a `maintainer.contact` event only for a notice
sent or queued).

## 1. Goal

When a release becomes stable, `promote`
(`tools/scheduler/src/firmware/promote.ts`) tells the maintainer by calling
the Telegram channel's `sendReply` itself. A send that fails is logged as
`firmware-notice-failed` and never tried again, because the release is
stable by then and no later tick has a reason to send. Whatever the send
did, `promote` then records a `maintainer.contact` event with `channel:
"telegram"` whenever a channel object was passed. So the maintainer can miss
that a build became stable, and the contact count holds a message that was
not delivered.

Spec 285 moved the board's alert onto the Notifier and left this message
out, naming it as a finding. This spec moves it.

The move cannot be a `notify` call in place of the `sendReply`. A promotion
by hand (`firmware promote <tag>`) runs in the command's own process, and
the Notifier's chain belongs to the service: its rate limiter keeps its
state in memory, and the outbox file is written with no lock between
processes. A crash between the write of the record and the send would also
lose the message.

So the promotion only leaves a mark on the release's record, in the same
write that makes it stable. The promotion step of the service's tick, which
has the Notifier, makes one notification for each marked release and removes
the mark once the Notifier took it. The Notifier does the rest: it sends the
message or queues it while the chat is down, writes the service-log line and
records the contact event by what happened. A failure to notify leaves the
mark for the next tick and touches nothing else, so it neither undoes nor
repeats the promotion.

## 2. Out of scope

- The message's text, and when a release is promoted: the criteria, the
  release edit, the superseding and the `firmware.promoted` event (spec 070
  AC-10, spec 296) are unchanged.
- The board's alert (spec 285): unchanged.
- The Notifier: no file under tools/scheduler/src/notify/ changes. The gate
  `firmware` is not added to `LASTING_GATES`.
- A message when a release is demoted. None is sent, as today.
- Releases that are stable when this spec's build lands. Their records carry
  no mark, so nothing is sent for them.
- Contact events already in the store with the label `firmware-promoted`:
  they stay as they are.
- A notification made by the command's own process. The command sends
  nothing; section 4 says why.

## 3. Acceptance criteria

"Given" states use a temporary state directory and an injected clock, as
`tools/scheduler/test/firmware-alert.test.ts` does. Unless a criterion names
a fake notifier, the notifier is built by `notifierChain`
(`tools/scheduler/src/notify/chain.ts`) over that state directory with
`hours: 4` and `repeatHours: 24`, and a `telegram` getter the test sets to
`null` or to a fake channel that records each `sendReply` text. *The
promotion step* is `promotionStep`, which the tick calls through
`releaseTick`. *The mark* is the property `notice_owed: true` of a release's
record in the releases file (`StatePaths.firmwareReleases`). *The text* of a
release is `Firmware <tag> was promoted to stable by the <by>. Nothing to
do.`, the text on `main`, with `<by>` the record's `promoted_by`
(`scheduler` or `maintainer`).

- AC-1. **One notification, no direct send.** Given a release's record
  carries the mark, is `stable` and has `promoted_by` `scheduler` or
  `maintainer`, when the promotion step runs, then it makes exactly one
  call for that release, `notifier.notify({ issue: 0, gate: "firmware",
  label: "promoted-<tag>", text })`, with the text above. Nothing in
  `tools/scheduler/src/firmware/promote.ts` sends to Telegram or records a
  `maintainer.contact` event itself: `PromoteDeps` has no `telegram` field,
  the promotion step's dependencies have `notifier` (a `Notifier`), and the
  tick passes `d.notifier` and no Telegram channel to `releaseTick`. Given
  the channel is attached and `firmware-v1` is promoted by the scheduler,
  then at the end of that tick the chat has received exactly one message,
  which starts `firmware: promoted-firmware-v1`, a blank line and then the
  text; the service log holds one `notify` line with that gate, label and
  text and `channel: "telegram"`; the event store holds one
  `maintainer.contact` event `{ channel: "telegram", kind: "notification",
  label: "promoted-firmware-v1", text }`; and `telegram/alerts.json` holds
  the message's id. The step makes the owed notifications after its own
  promotion, in the same run, so a release the scheduler promotes is
  notified in the tick that promoted it. Several marked releases are
  notified in the order of their `promoted_at`, oldest first. The step
  notifies at every tick it runs, also one whose read failed (spec 296
  AC-3) and one with `firmware.promotion_enabled` false.
- AC-2. **A promotion leaves the mark and sends nothing.** Given a
  promotion whose release edit succeeded, by the scheduler or by hand, then
  the one write of the releases file that records `channel: "stable"`,
  `promoted_at` and `promoted_by` also sets `notice_owed: true` on that
  record. The promotion records its `firmware.promoted` event as on `main`
  and logs `{ kind: "firmware-promoted", tag, by }`, without the text. It
  calls nothing on a notifier and nothing on a Telegram channel. Given the
  release edit fails, then nothing is written, as on `main`, and no mark is
  set. `schemas/scheduler/firmware-release.json` allows `notice_owed` as an
  optional property of a release whose only value is `true`; a record
  without it owes nothing, so a release that was stable before this spec's
  build gets no message. Given `firmware demote` is applied to a release
  whose record carries the mark, then its write removes the mark. Given a
  marked record that is not `stable`, or whose `promoted_by` is neither
  `scheduler` nor `maintainer` (a file edited by hand), then the promotion
  step removes the mark and notifies nothing for it.
- AC-3. **The mark goes when the Notifier took the message.** Given
  `notify` resolves to `{ channel: "telegram" }`, `{ channel: "queued" }` or
  `{ channel: "log" }`, or resolves without a result (a notifier that
  reports no channel), then the step removes the mark from the record and
  writes the releases file before it notifies the next release. Given it
  resolves to `{ channel: "suppressed" }`, then the step removes the mark
  the same way and logs `{ kind: "firmware-notice-suppressed", tag }`: the
  Notifier was given this release's message within its window (section 4).
  Given `notify` throws (for example spec 114 AC-5's notice neither sent
  nor queued), then the step logs `{ kind: "firmware-notice-failed", tag,
  error }` with the error's message, leaves the mark, and goes on to the
  next marked release; the next tick notifies again. Given the write that
  removes a mark fails, then the step logs the same `firmware-notice-failed`
  line and resolves. The step records no `maintainer.contact` event in any
  of these cases: the event is the Notifier's, written for `telegram` and
  `queued` and for nothing else (spec 475 AC-1).
- AC-4. **A message the chat cannot take arrives once the chat is back.**
  Given the channel is not attached (the getter returns `null`) when
  `firmware-v1` is promoted, then at the end of that tick the notification
  is queued in `telegram/outbox.json`, the record carries no mark, the event
  store holds one `maintainer.contact` event with `channel: "queued"` and
  none with `channel: "telegram"`, the chat has received nothing, and
  further ticks notify nothing for that release. When the channel is then
  attached and the notifier is flushed (spec 102 AC-3, once per tick), then
  the chat receives exactly one message, with the heading `firmware:
  promoted-firmware-v1`, a `queued <at>` line and the text. Given a second
  release `firmware-v2` is promoted while the first message is still queued,
  then the outbox holds two entries, and the flush sends two messages, the
  one for `firmware-v1` first.
- AC-5. **A failure to notify neither undoes nor repeats the promotion.**
  Given a fake notifier whose `notify` throws, when a release is promoted
  and three more ticks run, then the release's record stays `stable` with
  the `promoted_at` and `promoted_by` of the promotion and still carries the
  mark; the release was edited once (one `setReleasePrerelease` call); the
  event store holds one `firmware.promoted` event and no
  `maintainer.contact` event; every one of those ticks' promotion steps
  resolved with `stable` naming the release, and `releaseTick` added no
  `firmware promotion` entry to the tick's errors. When `notify` then stops
  throwing, the next tick makes one notification and removes the mark, and
  the ticks after it make none.
- AC-6. **A promotion by hand is told by the service's next tick.** Given
  `firmware promote <tag>` (the `firmware_promote` kind, `promoteByHand`),
  then the command's process sets the mark as AC-2 says and sends nothing:
  `ActionContext.firmware` has no `telegram` field, and
  `tools/scheduler/bin/scheduler.ts` starts no Telegram channel for the
  command. When the service's promotion step next runs, then it notifies as
  AC-1 says, with the text ending `by the maintainer. Nothing to do.` Given
  the release is demoted before that step runs, then nothing is notified
  (AC-2).
- AC-7. **The earlier text is marked, and the README says when the message
  comes.** Spec 070 AC-10 and section 2 and spec 285 section 2 carry the
  marks of section 5: AC-10's after its `AC-10.` number and before the marks
  and the bold title that follow it, each section's as a block quote under
  its heading, with the earlier text unchanged after them. In
  `tools/README.md`, the bullet on `panelator-scheduler firmware` says that
  the message of a promotion (Telegram, and the `notify` line with gate
  `firmware` and label `promoted-<tag>` in the service log) is made by the
  running service at its next tick, also for `firmware promote`, and waits
  in the outbox while the chat is down.

## 4. Design notes (agent's calls)

- **The mark is on the release's record, and the service's tick notifies.**
  The other two ways were weighed. A `notify` call inside `promote` works
  for the scheduler's own promotion but not for `firmware promote`, whose
  process would need a second chain over the same state directory: the rate
  limiter loads `notify/sent.json` once and writes its whole map back, and
  the outbox is read and rewritten with no lock between processes, so the
  service and the command could each drop what the other wrote. It also
  loses the message when the process ends between the record's write and the
  call, and when `notify` throws. A file of owed notices beside the releases
  file would be a new store for one boolean. The record is already written
  under the lock both processes share (`withStateLock`), in the same write
  that makes the release stable, so the mark exists exactly when the
  promotion does. Spec 285 section 4 decided the same way for `board back`.
- **The label is `promoted-<tag>`.** The Notifier's identity is the issue,
  the gate and the label. With one label for every release, a second
  promotion within the 4-hour window would be suppressed, and two messages
  queued while the chat is down would be merged into one entry carrying only
  the later text (spec 102 AC-2). The tag in the label keeps one message per
  release. The contact event's label follows the notification's, so it
  changes from `firmware-promoted` to `promoted-<tag>`: the weekly contact
  count is the same, and charter reflection's groups show one group per
  release. The prefix `promoted-` is apart from spec 285's `board-`
  selector.
- **`suppressed` counts as taken.** The limiter suppresses an identity it
  passed on within the window, so the Notifier already had this release's
  message. It happens in two cases. The step notified and the write that
  removes the mark then failed: the next tick's call is the repeat, and
  dropping it is what keeps the maintainer from a second message. Or the
  maintainer promoted, demoted and promoted the same tag by hand within four
  hours, and was told of that tag in that time. Spec 285 AC-3 tries a
  suppressed alert again because the board needs the maintainer's hands;
  this message is information only.
- **`log` counts as taken.** As in spec 285 section 4: the Notifier wrote
  the text to the service log and said why it went no further, and a refused
  message would be refused again. It is not a contact (spec 475).
- **A throw is tried again at every tick.** That is spec 114 AC-5's rule for
  a notice the Notifier neither sent nor queued. Each try logs one line.
- **The `firmware-promoted` line stays, without the text.** It records the
  promotion in the service log at the time it happened, in whichever process
  made it. The Notifier's `notify` line carries the text.
- **No data store changes.** `notice_owed` is a field of the records in the
  releases file, which `StatePaths.firmwareReleases` names and the recovery
  catalog holds in the dataset `scheduler-firmware-ledger`. The spec adds no
  store, moves none and changes no classification, so nothing under
  tools/recovery/ changes.

## 5. Amendments to earlier specs

The marks each read `Amended by
[480-promotion-message-through-the-notifier](../480-promotion-message-through-the-notifier/spec.md)
AC-1:` followed by the clause below:

- [070-test-board](../070-test-board/spec.md) AC-10: the message is one
  notification through the Notifier (gate `firmware`, label
  `promoted-<tag>`), made by the service's tick from a mark the promotion
  leaves on the release's record; nothing is sent over the Telegram channel
  directly, and "as AC-7 sends" means AC-7 as spec 285 amended it.
- [070-test-board](../070-test-board/spec.md) section 2: the promotion
  message of AC-10 also goes through the Notifier, so no message of this
  spec is sent over the Telegram channel directly.
- [285-board-alert-through-the-notifier](../285-board-alert-through-the-notifier/spec.md)
  section 2: the first bullet no longer applies; the promotion message of
  spec 070 AC-10 is a notification through the Notifier.

## 6. Interfaces and files

The tests that pin these changes were searched for in every test directory
of the repository: by spec 070's number and its `AC-10`, by spec 285's
number, by the names of the changed files and of what they export
(`promotionStep`, `promoteByHand`, `demoteByHand`, `releaseTick`,
`PromoteDeps`), and by the literals `promoted to stable`,
`firmware-promoted`, `firmware-notice-failed`, `Nothing to do` and
`startTelegram`. The test files below are the ones that hold an assertion
the change makes false or that gain one. The source-order test of the bin
(the AC-6 test of the start gate in the bin's test file) searches for the
first `await startTelegram(`; with the command's call gone the first one is
the service's, which still follows the gate, so that test needs no change.

Source:

- `tools/scheduler/src/firmware/promote.ts`: `PromoteDeps` loses
  `telegram`; `promote` sets the mark and neither sends nor records a
  contact (AC-2); `promotionStep` takes `notifier` and makes the owed
  notifications (AC-1, AC-3, AC-5); `demoteByHand` removes the mark (AC-2).
- `tools/scheduler/src/firmware/releases.ts`: `FirmwareRelease` gains the
  optional `notice_owed` (AC-2).
- `tools/scheduler/src/firmware/tick.ts`: `releaseTick`, if the changed
  dependencies need it.
- `tools/scheduler/src/service/loop.ts`: the tick passes its notifier to
  `releaseTick` and no Telegram channel (AC-1).
- `tools/scheduler/src/actions/index.ts` and
  `tools/scheduler/src/actions/firmware-promote.ts`: `ActionContext.firmware`
  loses `telegram`, and the kind passes none (AC-6).
- `tools/scheduler/bin/scheduler.ts`: the `firmware` command starts no
  Telegram channel (AC-6).
- `schemas/scheduler/firmware-release.json`: the optional `notice_owed`
  (AC-2).
- `tools/README.md`: the bullet on `panelator-scheduler firmware` (AC-7).

Tests:

- `tools/scheduler/test/firmware-promotion-notice.test.ts` (new): AC-1 to
  AC-6 on `notifierChain`, with a fake notifier for the results `log`,
  `suppressed`, no result and a throw (AC-3, AC-5), and the schema's
  `notice_owed` (AC-2).
- `tools/scheduler/test/firmware-loop.test.ts`: the test "records a
  release, derives hil and soak whenever it was published, and promotes once
  after the soak" asserts one text naming `firmware-v1` on the Telegram
  fake; it asserts one notification with gate `firmware` and label
  `promoted-firmware-v1` and nothing on the Telegram fake instead (AC-1),
  and, after its `promoteByHand`, the mark on the record and a second
  notification of that label only after a further tick (AC-6).
- `tools/scheduler/test/e2e-firmware.test.ts`: the test "records a beta
  release, promotes it after the soak, and demotes it for good" asserts one
  text naming `firmware-v1` on the Telegram fake; it asserts one
  notification with gate `firmware` and label `promoted-firmware-v1` instead
  (AC-1).
- `tools/scheduler/test/firmware-actions.test.ts`: the test "logs one row
  per command, with the maintainer and its args" gains the assertion that
  the record carries no mark after its `firmware_demote` (AC-2).
- `tools/scheduler/test/`: any other test, fixture or helper under it that
  the build finds pinned to the direct send, and new test files.

Every path above under tools/scheduler/ is a sensitive path. The spec PR
itself lists this spec under the Children section of the delivery-system
design and writes the marks of section 5; the implementation changes
neither. Nothing under tools/scheduler/src/notify/, tools/recovery/ or
agents/ changes.

## 7. Verification

- The tests section 6 names, which `pnpm test` runs, so CI's required `test`
  check carries them:
  - AC-1: on `notifierChain` with an accepting channel, a promotion by the
    scheduler gives, at the end of the tick, one `sendReply` text starting
    `firmware: promoted-firmware-v1` and ending `by the scheduler. Nothing
    to do.`, one `notify` line, one `maintainer.contact` event with
    `channel: "telegram"` and label `promoted-firmware-v1`, and the id in
    `telegram/alerts.json`; a marked record at a tick whose read failed and
    at one with promotion disabled is notified; the loop test and the
    end-to-end test see one notification and nothing about the release on
    the Telegram fake.
  - AC-2: after a promotion and before the promotion step's notification
    (the promotion made by `promoteByHand`), the record carries the mark and
    the notifier was not called; a failed release edit leaves no mark; the
    schema accepts a release with `notice_owed: true` and without the
    property and refuses `false`, `null` and a string; a stable record with
    no mark is not notified; a demotion removes the mark; a marked `beta`
    record loses the mark with no notification.
  - AC-3: a fake notifier answering `telegram`, `queued`, `log` and nothing
    (the mark removed each time and no second call at the next tick);
    `suppressed` (the mark removed, the `firmware-notice-suppressed` line);
    a throw (the mark kept, `firmware-notice-failed`, a call again at the
    next tick).
  - AC-4: the getter `null`, then a channel and a flush: one message with a
    `queued` line, none before the flush and none after, and one contact
    event with `channel: "queued"`; with a second release promoted before
    the flush: two outbox entries and two messages in order.
  - AC-5: the fake notifier that throws through four ticks, then stops: the
    assertions the criterion lists.
  - AC-6: `promoteByHand` with dependencies that hold no notifier and no
    channel sets the mark; the next promotion step notifies with `by the
    maintainer`; a demotion in between leaves nothing notified.
- The review checks by reading, at the pull request's head: that
  `tools/scheduler/src/firmware/promote.ts` holds no `sendReply` call and no
  `maintainer.contact` record; that `ActionContext.firmware` and
  `PromoteDeps` have no `telegram` field; that the `firmware` command in
  `tools/scheduler/bin/scheduler.ts` calls no `startTelegram`; that the
  README's bullet reads as AC-7 says; and, on the list of changed files it
  is handed, that nothing under tools/scheduler/src/notify/, tools/recovery/
  or agents/ changed.
- The implement stage runs the new test file on `main` before the change and
  reports in the pull request's description that it fails there. No
  criterion rests on that report.
- `pnpm test:docs` passes on the spec PR (the marks and the Children
  bullet); the spec stage runs it.

## 8. Open decisions

None.
