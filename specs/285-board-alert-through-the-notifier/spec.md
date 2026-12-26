# 285. The test board's alert and its reminder go through the Notifier, so a chat that is down queues them and a board that came back marks them cleared

Status: written 2026-12-17 from the delivery-system design for issue #622;
specs derived from that design need no maintainer approval (design section
11). It is the follow-up that
[070-test-board](../070-test-board/spec.md) section 4 names. Amends spec 070
AC-7 (the board's message and reminder are notifications through the
Notifier, not direct sends), section 2 (the board's message no longer goes
over the Telegram channel directly), section 4 (the reason given for the
direct send no longer holds) and section 6 (what the bricked run asserts),
each marked in this spec's PR as section 5 records (spec 039). Spec 070 is
built (its building issue #132 is closed), so the marks are plain and this
spec's build carries them out.
Class: tooling. Domain: automation (sensitive path tools/scheduler/,
process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": the system tells the maintainer
and pauses firmware work until the maintainer confirms the board is back),
section 8 ("Telegram carries questions, credential and fund requests,
first-contact requests, alerts and reminders") and section 10 ("Small work
skips layers": a tooling spec hangs directly off a top design);
[design-tree](../../docs/design-tree.md) R8.Q1 (CLI plus Telegram bot) and
R8.Q4 (the escalation ladder ends in "Telegram to maintainer");
[070-test-board](../070-test-board/spec.md) AC-7 (the message, once per
change, and its one reminder) and section 4 ("when spec 068's
`TelegramNotifier` lands, moving the message onto it is a small follow-up");
[102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
AC-2 and AC-3 (the outbox and its flush), AC-5 (the window per identity) and
AC-6 (`clear`);
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-6 (the chain and the message's heading) and AC-7 (a reply to an alert is
not an answer);
[203-spec-102-suppressed-repeat-writes-no-log-line](../203-spec-102-suppressed-repeat-writes-no-log-line/spec.md)
AC-1 (a collapsed repeat resolves `suppressed` and writes nothing);
[026-event-store](../026-event-store/spec.md) AC-2 (the `maintainer.contact`
event beside each send);
[150-plain-files-reminder-through-the-outbox](../150-plain-files-reminder-through-the-outbox/spec.md)
(the same move for the plain-file reminder: a state file beside one
notification).

## 1. Goal

A bricked or absent test board is the one firmware failure that needs the
maintainer's hands, and its message is still sent outside the Notifier.
`sendBoardAlert`
(`tools/scheduler/src/firmware/board.ts`) calls the Telegram channel's
`sendReply` itself, writes its own service-log line and records its own
`maintainer.contact` event. Spec 070 did this because the Notifier then only
wrote the service log. Since specs 099 and 102 the Notifier's chain
(`rateLimited(recordedNotifier(TelegramNotifier(LogNotifier)))`,
`src/notify/chain.ts`) sends every notice to the chat, keeps the ones the
chat cannot take in an outbox and sends them oldest first when the channel
is back.

What the direct send costs today:

- An alert raised while the chat is unreachable is retried only by the board
  step, on every tick, each try writing the whole text to the service log
  again. If the board comes back before the chat does, the alert is never
  delivered.
- The alert skips the outbox's order: it can reach the chat before notices
  raised earlier that are still queued.
- Its message id is not in `telegram/alerts.json`, so a reply to it is not
  handled as a reply to an alert (spec 099 AC-7).

After this spec the board step decides only when a message is owed, by spec
070 AC-7's rules, which stay: one message per change to `bricked` or
`absent`, one reminder 24 hours later, nothing more. The Notifier does the
rest: it sends or queues the message, writes the service-log line and
records the contact event. When the board leaves the state a message was
for, the step clears that condition in the Notifier, so the next brick is
told at once and a message still queued says the board is back.

## 2. Out of scope

> Amended by [480-promotion-message-through-the-notifier](../480-promotion-message-through-the-notifier/spec.md) AC-1: the first bullet no longer applies; the promotion message of spec 070 AC-10 is a notification through the Notifier.

- The promotion message of spec 070 AC-10 (`promote.ts`), which also calls
  `sendReply` itself. It is unchanged: it is sent and recorded as on `main`,
  and where AC-10 says "as AC-7 sends" it means AC-7's earlier text, the
  direct send. The issue asks for the board's alert only; the spec stage
  reported the promotion message as a finding.
- The alert's text, the recovery steps and the 24 hours of the reminder
  (spec 070 AC-7 and section 8): unchanged.
- The board's state and who changes it, the board block, the shortlist's
  skip and the `board` commands (spec 070 AC-4 to AC-6 and AC-12): unchanged.
- A message when the board is back. None is sent, as today.
- The Notifier: no file under tools/scheduler/src/notify/ changes. The new
  gate `firmware` is not added to `LASTING_GATES`, and `notify_repeat_hours`
  is not read by the board step: a lasting gate would repeat the alert every
  day while the board is held, and AC-7 allows one reminder "and no more"
  (section 4).
- Spec 070's status paragraph, which says the Notifier "still only writes
  the service log". It records why the spec was written as it was on
  2026-11-17; spec 039's marks go on a criterion, a titled paragraph of a
  criterion or a section, and the marks on sections 2 and 4 say what applies
  now.

## 3. Acceptance criteria

"Given" states use `tools/scheduler/test/firmware.test.ts`'s temporary state
directory and injected clock. Unless a criterion names a fake notifier, the
notifier is built by `notifierChain` (`src/notify/chain.ts`) over that state
directory with `hours: 4` and `repeatHours: 24`, and a `telegram` getter the
test sets to `null` or to a fake channel that records each `sendReply` text.
*The board step* is `sendBoardAlert`, which the tick calls through
`boardTick`. *Held* means `board.json` is `bricked` or `absent`. *The alert
record* is `firmware/alert.json` in the state directory
(`StatePaths.firmwareAlert`): `{ status, since, alerted_at, reminded_at }`,
its shape on `main`. The record is *for the present state* when its `status`
and `since` equal `board.json`'s.

- AC-1. **One notification, no direct send.** Given the board is held and a
  message is owed (AC-2), when the board step runs, then it makes exactly
  one call, `notifier.notify({ issue: 0, gate: "firmware", label:
  "board-<status>", text })`, where `text` is `alertText`'s text as spec 070
  AC-7 gives it, unchanged. The step sends nothing to Telegram itself,
  writes no `board-alert` line and records no `maintainer.contact` event
  itself: `AlertDeps` has `notifier` (a `Notifier`) and no `telegram` field,
  and the tick passes `d.notifier`. Given the channel is attached and the
  board changes to `bricked`, then the chat receives exactly one message,
  which starts `firmware: board-bricked`, a blank line and then the text;
  the service log holds one `notify` line with that gate, label and text and
  `channel: "telegram"`; the event store holds one `maintainer.contact`
  event `{ channel: "telegram", kind: "notification", label:
  "board-bricked", text }`; and `telegram/alerts.json` holds the message's
  id.
- AC-2. **A message is owed once per change, and once more after 24 hours.**
  Given the board is held, then after AC-5's step: with no alert record, the
  alert is owed; with a record for the present state whose `reminded_at` is
  null and whose `alerted_at` is 24 hours or more before now, the reminder
  is owed, with the same notification as the alert (the same gate, label and
  text); otherwise nothing is owed and the step calls nothing on the
  notifier. Given the board is not held, nothing is owed. So a second run of
  the step in the same state, a further `bricked` or `absent` result while
  the status is already that (which leaves `since` as it was, spec 070
  AC-4), and a run 60 hours after a reminder all notify nothing. Given an
  alert record written before this spec's build that is for the present
  state, then it counts as this spec's own: the upgrade sends no second
  alert.
- AC-3. **The record is written when the Notifier took the message.** Given
  `notify` resolves to `{ channel: "telegram" }`, `{ channel: "queued" }` or
  `{ channel: "log" }`, or resolves without a result (a notifier that
  reports no channel), then the step writes the alert record: for an alert
  `{ status, since, alerted_at: <now>, reminded_at: null }` from
  `board.json`, for a reminder the record with `reminded_at: <now>`. Given
  it resolves to `{ channel: "suppressed" }`, then the record is left as it
  was and `{ kind: "board-alert-unsent", status, channel: "suppressed" }` is
  logged, so the next tick finds the message owed and notifies again. Given
  `notify` throws (for example spec 114 AC-5's notice neither sent nor
  queued), then the step logs `{ kind: "board-alert-failed", error }` with
  the error's message, leaves the record as it was and resolves, so
  `boardTick` still returns the board's status and the next tick tries
  again.
- AC-4. **An alert the chat cannot take arrives once the chat is back.**
  Given the channel is not attached (the getter returns `null`) when the
  board changes to `bricked`, then the step's notification is queued in
  `telegram/outbox.json`, the alert record is written, the chat has received
  nothing, and further runs of the step within 24 hours notify nothing. When
  the channel is then attached and the notifier is flushed (spec 102 AC-3,
  once per tick), then the chat receives exactly one message, with the
  heading `firmware: board-bricked`, a `queued <at>` line and the text.
  Given the reminder falls due while the alert is still queued, then the
  outbox still holds one entry for it, with `repeats: 2` (spec 102 AC-2),
  and the flush sends one message whose `queued` line says `repeated 2
  times`.
- AC-5. **A change that ended is cleared before anything else.** Given an
  alert record exists and is not for the present state (the board is `ok` or
  `unknown`, or held with another `status` or `since`), when the board step
  runs, then it first calls `notifier.clear({ issue: 0, gate: "firmware",
  labelPrefix: "board-" })` (when the notifier has a `clear`) and then
  removes the alert record, and only then applies AC-2. Given the `clear`
  throws, then `{ kind: "board-alert-clear-failed", error }` is logged, the
  record stays, nothing is notified in this run, and the step resolves; the
  next tick tries again. Three results follow, and a test asserts each:
  - the board is bricked, confirmed back one hour later and bricked again
    one hour after that: the chat receives two messages, the second at once
    (the window of spec 102 AC-5 does not hold it back);
  - the board is bricked while the channel is not attached and confirmed
    back before it attaches: the board step's next run stamps the queued
    notice, and the flush sends one message whose line reads `queued <at>,
    cleared <at>`;
  - the board is `absent` and a later result sets `bricked`: the step
    clears, and then notifies `board-bricked` in the same run.
- AC-6. **The earlier text is marked, and the README says where the alert
  is.** Spec 070 AC-7 and sections 2, 4 and 6 carry the marks of section 5,
  AC-7's after its `AC-7.` number and before its bold title, each section's
  as a block quote under its heading, with the earlier text unchanged after
  them. `tools/README.md`'s paragraph "When the board alert arrives" names
  the service-log line as the `notify` line with gate `firmware`, in place
  of `board-alert`, and is otherwise unchanged.

## 4. Design notes (agent's calls)

- **The board step keeps the alert record; the rate limiter is not the
  reminder.** Spec 102's limiter repeats a lasting gate every
  `notify_repeat_hours` for as long as the caller keeps notifying. Spec 070
  AC-7 wants one reminder and then silence, and the issue says the board's
  rules must survive the move. So the step still decides when a message is
  owed, from its own record, and notifies only then. The gate is an ordinary
  one, with the 4-hour window, which a reminder 24 hours later is always
  outside of at the configured values.
- **The gate is `firmware`, the label `board-<status>`.** The label is the
  one spec 070 AC-7 gives the contact event, and `recordedNotifier` writes
  the notification's label into the event, so the event keeps its label. The
  chat's heading reads `firmware: board-bricked`. The prefix `board-` in
  AC-5's selector leaves room for another notice under the same gate, such
  as the promotion message if a later spec moves it.
- **`log` counts as told.** `TelegramNotifier` answers `log` when the Bot
  API refuses the message itself (spec 206) or the outbox cannot be written
  for a reason other than space. In both cases it has logged why, the
  service log holds the text, and a contact event is recorded. Trying again
  on every tick would write the text and one more contact event each time,
  and a refused message would be refused again. Spec 070 AC-7 already took
  the service log as the record "in every case", and the reminder 24 hours
  later is a second try. Spec 150 AC-3 decides the other way for the
  plain-file notice, which is checked hourly, not every tick.
- **`suppressed` is tried again.** A suppressed notice wrote nothing and
  recorded nothing (spec 203), so nothing was made. With AC-5's clear and
  the configured windows it does not happen; it can when
  `notify_rate_limit_hours` is set above 24, or when the alert record was
  lost while `notify/sent.json` was kept, and then the message goes out when
  the window ends.
- **The clear runs when the step finds the record out of date, not in the
  `board back` command.** The command runs in another process, which has no
  notifier chain; the service's tick has it. One rule (a record that is not
  for the present state) covers the maintainer's confirmation, an absent
  board seen again by a HIL result, and a change from `absent` to `bricked`.
  The clear matters for two reasons. The limiter holds an identity for four
  hours, so without it a board bricked again within that time would not be
  told, against "once per change". And spec 102 AC-6's rule is that the
  outbox delivers what the chat would have shown, marked `cleared` when the
  condition ended: without the clear, an alert queued through a chat outage
  would tell the maintainer the board is bricked after they have already
  recovered it.
- **The `board-alert` line goes.** The Notifier's `notify` line carries the
  same text with the gate, the label and the channel, in every case in which
  it took the message; a second line with the same text is noise. Nothing
  reads `board-alert` but two tests and the README's paragraph.

## 5. Amendments to earlier specs

The marks on [070-test-board](../070-test-board/spec.md) each read `Amended
by [285-board-alert-through-the-notifier](../285-board-alert-through-the-notifier/spec.md)
AC-k:` followed by the clause below:

- AC-7, with AC-1 and AC-3: the message and its reminder are one
  notification each through the Notifier (gate `firmware`, label
  `board-<status>`), which sends or queues it, writes the service-log line
  and records the contact event; nothing is sent over the channel directly
  and no `board-alert` line is written.
- Section 2, with AC-1: the board's message of AC-7 goes through the
  Notifier and no longer over the Telegram channel directly; the promotion
  message of AC-10 is still sent directly.
- Section 4, with AC-1: the last sentence of "A brick blocks; it is not a
  question" no longer applies; the Notifier reaches Telegram and the board's
  message goes through it.
- Section 6, with AC-1: the bricked run's "one Telegram message and one
  service-log alert" is one notification through the Notifier, with gate
  `firmware` and label `board-bricked`.

## 6. Interfaces and files

The tests that pin these changes were searched for in every test directory
of the repository: by spec 070's number and its `AC-7`, by the names of the
changed files and of what they export (`sendBoardAlert`, `boardTick`,
`firmwareAlert`), and by the literals `board-alert`, `The test board is`,
`board-bricked` and `board-absent`. The test files below are the ones that
hold an assertion the change makes false or that gain one.

Source:

- `tools/scheduler/src/firmware/board.ts`: `AlertDeps` takes `notifier` and
  no `telegram`; `sendBoardAlert` clears an ended change, decides what is
  owed, notifies once and writes the alert record by the result (AC-1 to
  AC-5). Its lock, `alertText`, `REMINDER_MS` and the record's shape stay.
- `tools/scheduler/src/firmware/tick.ts`: `boardTick`, if the changed
  `AlertDeps` needs it.
- `tools/scheduler/src/service/loop.ts`: the tick passes its notifier to
  `boardTick` and no Telegram channel (AC-1). The channel it passes to
  `releaseTick` stays.
- `tools/README.md`: the paragraph "When the board alert arrives" (AC-6).

Tests:

- `tools/scheduler/test/firmware.test.ts`: the AC-7 test passes a `telegram`
  fake and counts `board-alert` lines; it becomes the tests of AC-1 to AC-5
  on `notifierChain`, with a fake notifier for the results `log`,
  `suppressed`, no result and a throw (AC-3) and for a `clear` that throws
  (AC-5).
- `tools/scheduler/test/e2e-firmware.test.ts`: the bricked run asserts one
  Telegram text starting `The test board is bricked` and one `board-alert`
  line in the service log; it asserts one notification with gate `firmware`
  and label `board-bricked` instead (AC-1).
- `tools/scheduler/test/firmware-loop.test.ts`: the test of a held board
  asserts one text sent on the Telegram fake; it asserts one notification
  instead (AC-1).
- `tools/scheduler/test/`: any other test, fixture or helper under it that
  the build finds pinned to the direct send, and new test files.

Every path above under tools/scheduler/ is a sensitive path. The spec PR
itself lists this spec under the Children section of the delivery-system
design and writes the marks of section 5; the implementation changes neither.
Nothing under tools/scheduler/src/notify/, agents/ or schemas/ changes.

## 7. Verification

- `pnpm test:affected`, with the tests section 6 names:
  - AC-1: on `notifierChain` with an accepting channel, a change to
    `bricked` gives one `sendReply` text starting `firmware: board-bricked`
    and ending with spec 070 AC-7's last sentence, one `notify` line, one
    `maintainer.contact` event with `channel: "telegram"` and label
    `board-bricked`, the id in `telegram/alerts.json`, and no `board-alert`
    line; the end-to-end bricked run and the loop test see one notification
    and nothing from the board on the Telegram fake.
  - AC-2: the step run twice in one state, again after a further `bricked`
    result, and at 25 and 60 hours: two messages in all; a record of
    `main`'s shape for the present state, written before the first run: no
    message.
  - AC-3: a fake notifier answering `telegram`, `queued`, `log` and nothing
    (the record written each time); `suppressed` (no record, the
    `board-alert-unsent` line, a notification again on the next run); a
    throw (no record, `board-alert-failed`, the step resolves, a
    notification again on the next run).
  - AC-4: the getter `null`, then a channel and a flush: one message with a
    `queued` line, none before the flush and none after; with the clock
    moved 25 hours before the flush: one outbox entry with `repeats: 2` and
    one message saying `repeated 2 times`.
  - AC-5: the three results the criterion lists, and a fake notifier whose
    `clear` throws (the line logged, the record kept, no notification, then
    cleared and notified on the next run).
- Each new or changed test fails on `main` before the change and passes
  after it.
- `pnpm test:docs` passes on the spec PR (the marks and the Children
  bullet).

## 8. Open decisions

None.
