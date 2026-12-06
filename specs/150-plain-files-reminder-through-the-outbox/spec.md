# 150. The plain-credential-file reminder goes only through the notifier, so a reminder sent before Telegram connects waits in the outbox, and only a reminder the chat took or queued counts toward the week

Status: written 2026-12-07 from the delivery-system design for issue #321;
specs derived from that design need no maintainer approval (design section 11).
Amends [072-plain-credential-file-reminder](../072-plain-credential-file-reminder/spec.md)
AC-4 (the direct Telegram send is dropped; the state file is written only when
the notifier sent or queued the reminder), section 5 (`checkPlainFiles` takes
no Telegram channel) and section 6 (the tests of AC-4). Spec 072 is built
(issue #139 closed), so each is a plain mark, and this spec's own build
changes the code (section 5).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("Telegram carries ... alerts and reminders") and section 10
("Small work skips layers": a bug spec hangs directly off a top design);
[072-plain-credential-file-reminder](../072-plain-credential-file-reminder/spec.md)
AC-3 to AC-5 (the reminder) and section 2 (the chain that makes the notifier
carry every notification to Telegram drops AC-4's direct send);
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-6 (every notification reaches the chat);
[102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
AC-2 and AC-3 (a notice the chat cannot take waits in `telegram/outbox.json`
and each tick flushes it), and its section 2 (the plain-file reminder goes
through the notifier like any other gate);
[043-telegram-connects-with-backoff](../043-telegram-connects-with-backoff/spec.md)
AC-1 (the `getMe` connect step, after which the channel is attached);
[114-full-state-volume-does-not-stop-scheduler](../114-full-state-volume-does-not-stop-scheduler/spec.md) AC-5 as built in
`src/notify/telegram.ts` (a notice neither sent nor queued throws).

## 1. Goal

The weekly reminder to delete a plaintext credential file reaches the
maintainer's Telegram chat even when the first check runs before Telegram has
connected, and it reaches it once. The reminder is one notification through
the scheduler's notifier, which already sends to the chat or holds the notice
in its outbox until the channel attaches; the weekly limit counts only a
reminder the notifier sent to the chat or queued for it.

### What is wrong today

`bin/scheduler.ts` builds the `Scheduler` with `telegram: null` and attaches
the channel only from the poller's connect hook (`setTelegram`, after spec
043's `getMe` succeeds). A service started before the network is up runs its
first tick, and with it the first plain-files check (spec 072 AC-3), with no
channel. `checkPlainFiles` (`src/credentials/plain-files.ts`) then skips its
direct `telegram.sendReply`, notifies, and writes
`plain-files-reminder.json`, and the 7-day rule holds back the next reminder.

Issue #321 reads this as "Telegram gets nothing for a week". On `main` the
outcome is narrower, because spec 099 AC-6 and spec 102 have since put
`TelegramNotifier` in the notifier chain: the notification finds no channel,
is queued in `telegram/outbox.json`, and the first tick after the channel
attaches flushes it to the chat. The reminder still reaches Telegram in that
case. What remains wrong is:

- **The reminder is sent twice when Telegram is attached.** `checkPlainFiles`
  sends the text with `telegram.sendReply`, and then the notifier sends the
  same text again, headed `credential: plain-files`. Spec 072 section 2 said
  the chain that made the notifier carry every notification to Telegram would
  drop the direct send; spec 099 did not, and the code still has it.
- **A log-only reminder counts toward the week.** When the notifier neither
  sends nor queues the reminder (it returns `channel: "log"` when the outbox
  cannot be written, and `channel: "suppressed"` when the rate limiter holds
  the identity back), the state file is still written, and Telegram gets
  nothing for 7 days. That is the issue's case: a reminder that went only to
  the log must not hold back the next one (the issue's "do not count a
  log-only send toward the weekly limit").
- **A notification that throws is reported as a check failure.** A notice
  neither sent nor queued throws (spec 114 AC-5); `checkPlainFiles` lets it
  escape, and the tick logs it as `plain-files-check-failed`, as if the files
  could not be checked.

*(agent's call)* The issue offers two fixes: skip the check while Telegram is
configured but not attached, or do not count a log-only send. The second is
taken. Skipping needs `checkPlainFiles` to know whether Telegram is
configured, a fact the notifier chain already handles, and would still send
twice once attached; routing the reminder through the notifier alone uses the
outbox every other notice uses (spec 102), sends one message, and leaves the
state file to say only what the chat took or will take.

## 2. Out of scope

- When and how Telegram connects or reattaches (specs 007, 043, 090), and the
  outbox's own rules: its size limit, its oldest-first flush and the
  `queued <at>` line it adds (spec 102 AC-2, AC-3). A queued reminder is
  delivered when those rules deliver it.
- Which files are named and when the check runs (spec 072 AC-2, AC-3), the
  reminder's text (spec 072 AC-4's text, which the notifier's message carries
  after its `credential: plain-files` heading), the 7-day cadence, and
  removing the state file once no file is named (spec 072 AC-5).
- The rate limiter's window for the `credential` gate (spec 001 AC-27 as
  amended by spec 102).
- A notification channel other than the Telegram chat and the service log.

## 3. Acceptance criteria

"Given" states use spec 072 section 3's fakes (the fake `systemd-creds`, a
temporary state directory and credentials directory, an injected clock), with
the notifier built by `notifierChain` (`src/notify/chain.ts`) over that state
directory and a `telegram` getter the test sets to `null` or to a fake channel
recording each `sendReply` text, unless a criterion names a fake notifier.

- AC-1. **One notification, no direct send.** Given the named files are not
  empty and a reminder is due (spec 072 AC-4's rule on
  `plain-files-reminder.json`), when `checkPlainFiles` runs, then it makes
  exactly one call, `notifier.notify({ issue: 0, gate: "credential", label:
  "plain-files", text })` with spec 072 AC-4's text, and sends nothing to
  Telegram itself: `PlainFilesDeps` has no `telegram` field and the tick
  passes none. Given the Telegram channel is attached, then the chat receives
  exactly one message for the reminder, the notifier's, which contains the
  text.
- AC-2. **A reminder before Telegram connects reaches the chat once it
  does.** Given the channel is not attached (the getter returns `null`) when
  the first check runs, then the notifier queues the reminder in
  `telegram/outbox.json` (`channel: "queued"`), `checkPlainFiles` writes the
  state file, and the chat has received nothing. When the channel is then
  attached and the notifier is flushed (spec 102 AC-3, once per tick), then
  the chat receives exactly one message, which contains the reminder's text,
  and a further check within the week sends and queues nothing.
- AC-3. **Only a reminder the chat took or will take counts toward the
  week.** Given the notifier resolves to `{ channel: "telegram" }` or
  `{ channel: "queued" }`, or resolves without a result (a notifier that
  reports no channel), then the state file is written as `{ sent_at, files }`
  as spec 072 AC-4 says. Given it resolves to `{ channel: "log" }` or
  `{ channel: "suppressed" }`, then the state file is not written (an existing
  one is left as it was) and `{ kind: "plain-files-reminder-unsent", channel }`
  is logged, so the next hourly check finds the reminder due again and
  notifies again.
- AC-4. **A notification that throws is a failed reminder, not a failed
  check.** Given `notifier.notify` throws (for example spec 114 AC-5's notice
  neither sent nor queued), then `checkPlainFiles` logs `{ kind:
  "plain-files-reminder-failed", error }` with the error's message, writes no
  state file, and resolves; the tick logs no `plain-files-check-failed`, and
  the next hourly check tries again. A failure to read the index or to `stat`
  a path still throws and is logged by the tick as spec 072 AC-3 says.
- AC-5. **The earlier text is marked.** Spec 072 AC-4, section 5 and section
  6 carry the marks of section 4, AC-4's after its `AC-4.` number and before
  its bold title, each section's as a block quote under its heading, with the
  earlier text unchanged after them.

## 4. Amendments to earlier specs

Each mark reads `Amended by [150-plain-files-reminder-through-the-outbox](../150-plain-files-reminder-through-the-outbox/spec.md) AC-k:`
followed by the clause below:

- [072-plain-credential-file-reminder](../072-plain-credential-file-reminder/spec.md)
  AC-4, with AC-1: the reminder is one notification through the notifier and
  no direct Telegram send, and the state file is written only when the
  notifier sent or queued it (this spec's AC-3), a throwing notification
  being logged as `plain-files-reminder-failed`.
- [072-plain-credential-file-reminder](../072-plain-credential-file-reminder/spec.md)
  section 5, with AC-1: `checkPlainFiles` takes no Telegram channel and the
  tick passes none.
- [072-plain-credential-file-reminder](../072-plain-credential-file-reminder/spec.md)
  section 6, with AC-2: the reminder is tested through `notifierChain`, as
  one message when the channel is attached and as a queued notice flushed once
  it attaches.

## 5. Interfaces and files

- `tools/scheduler/src/credentials/plain-files.ts`: `PlainFilesDeps` loses
  `telegram`; `checkPlainFiles` notifies once, reads the `NotifyResult`, and
  writes the state file or logs as AC-3 and AC-4 say. The text and the due
  rule are unchanged.
- `tools/scheduler/src/service/loop.ts`: the plain-files step stops passing
  `telegram: d.telegram ?? null`; nothing else in the step changes.
- `tools/scheduler/test/plain-files.test.ts`: the fake `telegram` is removed
  from `mk`; the existing cases count the notifier's notifications instead of
  direct sends; the case "leaves no state and no notification when the send
  fails" becomes AC-4's case (a notifier that throws) and AC-3's case (a
  notifier resolving `log`, then `suppressed`, then `telegram`: no state file
  after the first two, the state file after the third); new cases build
  `notifierChain` over the test's state directory for AC-1 (channel attached:
  one `sendReply`, containing the text) and AC-2 (channel `null`: nothing
  sent, the outbox holds one entry and the state file exists; the getter then
  returns the fake channel and `flush()` sends exactly one message containing
  the text; a check one hour later sends and queues nothing).
- `specs/072-plain-credential-file-reminder/spec.md`: the three marks of
  section 4.
- The `## Children` section of `docs/delivery-system-design.md` lists this
  spec.

`tools/scheduler/` and `docs/delivery-system-design.md` are sensitive paths,
listed here so the scope gate accepts them and the security review runs.
`agents/sensitive-paths.txt`, the gates, the review criteria, the schemas and
the agent files are unchanged.

## 6. Verification

`pnpm test` from the repository root, which runs
`tools/scheduler/test/plain-files.test.ts` with the cases of section 5:

- AC-1: with the channel attached, one check sends exactly one Telegram
  message, headed `credential: plain-files` and containing both files' lines,
  and the test's `mk` passes no `telegram`, the only channel being the
  notifier chain's.
- AC-2: with the channel `null`, the first check sends nothing, queues one
  outbox entry and writes the state file; after attaching and `flush()`, one
  message containing the text; a check at +1 hour sends nothing.
- AC-3: a notifier resolving `log` or `suppressed` leaves no state file and
  logs `plain-files-reminder-unsent`; one resolving `telegram` writes it.
- AC-4: a notifier that throws leaves no state file, logs
  `plain-files-reminder-failed`, and `checkPlainFiles` resolves.
- The spec 072 cases still pass: the weekly repeat, the restart within the
  week, one file deleted, both deleted, a credential read from its file, a
  removed index entry, a directory, and an unreadable index.

On the laptop, after this merges and the service restarts on `main` while the
network is down: once Telegram connects, the chat receives one plain-files
reminder (with the outbox's `queued` line), and while Telegram is attached a
later reminder arrives as one message, not two.

## 7. Open decisions

None.
