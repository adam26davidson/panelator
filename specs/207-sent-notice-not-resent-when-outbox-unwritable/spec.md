# 207. A flushed notice is not sent again while the outbox file cannot be written: the notifier remembers what it sent until a write of the outbox succeeds

Status: written 2026-12-10 for issue #454. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks two units:
[102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
AC-3 (by AC-1) and
[206-refused-alert-does-not-block-outbox](../206-refused-alert-does-not-block-outbox/spec.md)
AC-2 (by AC-1). Both specs are built (issues #253 and #453 closed), so the
marks are plain and this spec's build carries out the amended behaviour.
Not a correction of spec 102 (spec 200): no criterion of spec 102 or spec
206 says what the flush does when the outbox write that removes a sent
entry fails, so the fix adds behaviour no landed criterion describes and
needs this spec.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("Telegram carries questions, credential and fund requests,
first-contact requests, alerts and reminders") and section 10 ("Small work
skips layers": a bug spec hangs directly off a top design);
[102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
AC-2 (the outbox, its cap and collapse of repeats), AC-3 (the flush, the
entry removed after its send resolves, one repeat accepted after a crash,
`notify` flushing first, the flush on every tick) and AC-6 (a clear stamps
an entry); [206-refused-alert-does-not-block-outbox](../206-refused-alert-does-not-block-outbox/spec.md)
AC-2 (a refused entry is removed and the flush goes on);
[114-full-state-volume-does-not-stop-scheduler](../114-full-state-volume-does-not-stop-scheduler/spec.md)
AC-5 (a sent message is a delivered notification whatever happens to the
writes that record it; the `installEnospc` test helper);
[100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
(paused ticks, the `DISK_FULL` cause);
[spec 039](../039-spec-pr-marks-superseded-text/spec.md) (marks on a
landed spec's text).

## 1. Goal

`flushLocked` in `tools/scheduler/src/notify/telegram.ts` sends the
outbox's head entry and then rewrites the outbox without it
(`writeJsonAtomic(deps.outboxPath, box.slice(1))`). When that write throws,
because the state volume is full or read-only, the entry stays in the file
and the throw leaves the flush. The service calls `flush` on every tick,
paused ticks included (spec 102 AC-3), and `notify` flushes before every
fresh notice, so each of them sends the same message to the chat again: once
per tick, for as long as the write fails. A full disk is a condition the
scheduler expects (spec 114, the `DISK_FULL` pause of spec 100), and a
paused tick flushes, so a notice queued before the volume filled is repeated
every minute or so for the whole episode.

The same fault holds back fresh notices. `notify` sends a notice directly
only when the outbox file is empty after its flush; while the sent entry
cannot be removed the file is never empty, so the fresh notice goes to
`queue`, whose write fails too, and with a space failure it is not
delivered (spec 114 AC-5) though the chat is reachable.

Spec 102 AC-3 accepts one repeat after a crash between a send and its
removal, because losing a notice is worse. This spec keeps that, and bounds
the repeat after a failed write to the same: none while the process lives,
at most one after it restarts.

*(agent's call: remember in memory, not stop flushing.)* The issue suggests
two fixes. Stopping the flush for the rest of the process after a failed
removal would leave every later queued notice unsent until a restart, even
after the volume has room again, and a host pause does not restart the
process. Remembering the entries already sent, and treating the outbox as
the file without them until a write succeeds, sends each entry once, lets
later entries and fresh notices through while the volume is full, and needs
no new state file (which could not be written either). The memory is lost
on a restart, which then repeats each remembered entry once: the repeat
spec 102 AC-3 already accepts for a crash.

## 2. Out of scope

- The causes of an unwritable state volume and how the scheduler pauses for
  them (specs 100 and 114).
- The alert ids file `telegram/alerts.json`, whose failed write is already
  ignored (spec 114 AC-5), and the `maintainer.contact` events that
  `recordedNotifier` keeps in memory (spec 114 AC-5).
- Keeping the remembered entries across a restart: the one repeat after a
  restart is accepted (spec 102 AC-3).
- The outbox's message form, order, cap, collapse of repeats, clears,
  refusals and the cut to Telegram's limit (spec 102 AC-2, AC-3, AC-6; spec
  206), which are unchanged apart from what AC-1 to AC-3 say.
- `tools/scheduler/src/service/loop.ts`: its `#flushNotices` still catches
  and logs a flush that throws; after this spec a failed removal no longer
  throws, so nothing there changes.

## 3. Acceptance criteria

- AC-1. **A sent entry whose removal fails is not sent again.** The
  `TelegramNotifier` keeps, in memory, the entries it has *handled*: an
  entry whose send in a flush resolved (spec 102 AC-3) or was refused (spec
  206 AC-2), recorded by its `identity` and `queued_at`. An entry of the
  outbox file matching a handled record on both is *handled*; the
  notifier's *view* of the outbox is the file's entries without the handled
  ones, in file order. Given an outbox whose head entry the chat accepts and
  a removal write that throws (any error, a space failure or not), when the
  flush runs, then the entry is recorded as handled, its
  `telegram-outbox-sent` line (or `telegram-outbox-refused`, spec 206) is
  logged as it is today, the flush does not throw, and it goes on to the
  next entry of the view, so every entry is sent at most once. A later
  flush, by a tick or by `notify`, sends only entries of the view: the
  handled entry is not sent again. The first failed write of the outbox
  after a successful one (or after start) logs
  `{ kind: "telegram-outbox-unwritten", identity, error }` (`identity` the
  entry the write was to remove, `error` the write's message); later
  failures log nothing more until a write of the outbox succeeds. The number
  `flush` returns counts the entries sent in this call, as today.
- AC-2. **The file catches up once a write succeeds.** Every write of the
  outbox file the notifier makes (the flush's removal, `queue`, `clear`)
  writes the view, never a handled entry, and when it succeeds the notifier
  forgets every handled record; when it fails the records are kept. `queue`
  and `clear` work on the view: a fresh notice whose identity matches only a
  handled entry is appended as a new entry (`queued_at` now, `repeats: 1`),
  not collapsed into the handled one, because that one was delivered, and
  the cap of 100 counts only the view's entries. Given a flush whose view is
  empty while the file still holds handled entries, then it writes the view
  (removing them) and sends nothing; given that write succeeds, the file is
  in line again. A handled record whose entry the file no longer holds is
  forgotten at the flush's next read, so the records never outnumber the
  file's entries.
- AC-3. **A fresh notice is not held back by handled entries.** `notify`'s
  flush-before-send (spec 102 AC-3) and its check that the outbox is empty
  before a direct send both read the view. Given the chat is reachable,
  every entry of the file is handled and the outbox cannot be written, when
  a notification for a gate spec 102 AC-1 sends is raised, then it is sent
  at once and `notify` resolves to `{ channel: "telegram" }` (its alert id
  and contact writes failing as spec 114 AC-5 allows), not queued or
  rejected. Given the chat is not reachable, then the notice is queued as
  spec 102 AC-2 and spec 114 AC-5 say, against the view.
- AC-4. **A restart repeats a handled entry at most once.** The handled
  records are not written anywhere. Given the process restarts while the
  file still holds handled entries, then the first flush that reaches the
  chat sends each of them once more, and its removal follows the rules
  above, so the chat sees at most one repeat per entry per restart, the
  bound spec 102 AC-3 accepts for a crash.
- AC-5. **The issue's case.** Given one entry queued, a chat that accepts,
  and every write under the state root failing with `ENOSPC`, when `flush`
  runs five times, then the chat received the entry's message once, the
  first `flush` returned 1 and the others 0, the service log holds one
  `telegram-outbox-sent` and one `telegram-outbox-unwritten` line, and no
  call threw; when writes then succeed and `flush` runs again, then it sends
  nothing, returns 0, and the outbox file is empty.

## 4. Interfaces and files

- `tools/scheduler/src/notify/telegram.ts`: the handled records in the
  `TelegramNotifier`'s closure (their shape is the implementation's, for
  example a set of `identity` and `queued_at` keys), a view of the outbox
  read by `flushLocked`, `queue`, `clear` and `notify` (AC-1 to AC-3), the
  removal write in `flushLocked` caught instead of thrown, writing the view
  and forgetting the records on success (AC-1, AC-2), and the
  once-per-episode `telegram-outbox-unwritten` line (AC-1). `readOutbox`,
  `OutboxEntry` and the `Notifier` interface do not change.
- `tools/scheduler/test/`: the tests, listed as the directory, because
  every path under `tools/scheduler/` is sensitive and the scope gate admits
  a changed sensitive file only when this section names it or a directory
  above it. The files expected to change are
  `tools/scheduler/test/notify.test.ts` and
  `tools/scheduler/test/notify-enospc.test.ts`, using the existing helpers
  `tools/scheduler/test/helpers/enospc-fs.mjs` and
  `tools/scheduler/test/helpers/fake-channel.ts`; the directory entry also
  covers any other test or helper under it that must change to keep
  passing.
- Marks (spec 039): spec 102 AC-3 and spec 206 AC-2 carry `Amended by`
  marks naming this spec's AC-1.

No schema, prompt, configuration or state path changes.

## 5. Verification

`pnpm test` from the repository root passes with these tests added to
`tools/scheduler/test/notify-enospc.test.ts` (with `installEnospc` on the
state root) or `tools/scheduler/test/notify.test.ts`:

- AC-1: with three entries queued, a chat that accepts and writes failing,
  one `flush` sends the three messages in order and returns 3; a second
  `flush` sends nothing and returns 0; the log holds three
  `telegram-outbox-sent` lines and one `telegram-outbox-unwritten` line
  naming the first entry's identity. With a stub that refuses (spec 206) the
  head entry and writes failing, the refused entry is not sent again on the
  next flush and its `telegram-outbox-refused` line is logged once.
- AC-2: after AC-1's state, with writes succeeding again, a `flush` empties
  the outbox file and sends nothing; in a second case, with writes failing
  after a send and then succeeding, a notice for the sent entry's identity
  raised with Telegram off is queued as a new entry with `repeats: 1` and a
  new `queued_at`, the file holds only that entry, and the next flush with
  the chat back sends it once; a `clear` that succeeds also leaves the
  handled entry out of the file.
- AC-3: with one entry queued, a chat that accepts and writes failing, a
  `notify` for a new identity sends the old entry from its flush and then
  the new notice at once, resolves `{ channel: "telegram" }`, and the chat
  received two messages; a second `notify` for another identity sends only
  its own message.
- AC-4: after AC-1's state, a new `TelegramNotifier` on the same paths
  (writes succeeding) sends each still-filed entry once on its first flush
  and none on its second.
- AC-5: the issue's case as AC-5 states it.
- The existing tests of `tools/scheduler/test/notify.test.ts`,
  `tools/scheduler/test/notify-enospc.test.ts` and the loop tests pass
  unchanged.

## 6. Open decisions

None.
