# 206. A notice Telegram refuses does not hold back later alerts: alert texts are cut to Telegram's limit, and a refused send is dropped with a log line instead of stopping the outbox

Status: written 2026-12-10 for issue #453. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks three units:
[102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
AC-2 (by AC-3) and AC-3 (by AC-2), and
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-6 (by AC-1). Both specs are built (issues #253 and #257 closed), so the marks are plain and this spec's build carries out the
amended behaviour. Not a correction of spec 102 (spec 200): the fix changes
what spec 102 AC-3 asks (the flush stops at any entry whose send throws),
so it is new behaviour and needs this spec.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("Telegram carries questions, credential and fund requests,
first-contact requests, alerts and reminders") and section 10 ("Small work
skips layers": a bug spec hangs directly off a top design);
[102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
AC-2 (a notice the chat cannot take is queued), AC-3 (the flush, its
message form, its stop on a throwing send) and AC-8 (a notice asks
nothing); [099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-6 (the alert's message form, `telegram-send-failed` once per outage);
[043-telegram-connects-with-backoff](../043-telegram-connects-with-backoff/spec.md)
and [089-non-json-auth-status-is-not-auth-error](../089-non-json-auth-status-is-not-auth-error/spec.md)
(`TelegramApiError` with `bot_api`, `isAuthError` in
`telegram/client.ts`); [spec 039](../039-spec-pr-marks-superseded-text/spec.md)
(marks on a landed spec's text).

## 1. Goal

Spec 102 AC-3 makes the outbox flush stop at the first entry whose send
throws, and `notify` queues every new notice behind a non-empty outbox
(spec 102 AC-2 and AC-3), so that the chat sees notices in the order they
were raised. That is right for an outage: the chat is unreachable, every
entry would fail, and they wait together. It is wrong for a send the Bot
API refuses because of the message itself, which fails on every attempt:
the refused entry stays at the head, every later notice queues behind it,
and no other gate's alert reaches the chat until 100 further distinct
identities have been queued and the cap drops it (spec 102 AC-2). Before
spec 102 such a notice was logged and later ones were still sent.

The likely trigger is length. The Bot API refuses a `sendMessage` whose
text is longer than 4096 characters (`400 Bad Request: message is too
long`), and several notification texts carry an unbounded raw error:
`Standing agent <name> failed twice: ${error}` (`standing/run.ts`) and
`... Last error: ${error}` (`service/loop.ts`, `standing/run.ts`). The
flushed form is longer than the direct one by its `queued <at>` line, so a
text can fit when sent at once and be refused from the outbox.

This spec does two things:

- **Every alert message fits.** The `TelegramNotifier` cuts a message
  longer than Telegram's limit before sending it, at once or from the
  outbox (AC-1). The full text is still in the service log, which the inner
  `LogNotifier` writes for every notification whatever the channel.
- **A refusal is not an outage.** A send that the Bot API refuses as a bad
  request (error code 400) for a reason that does not name the chat is a
  refusal of that message: the flush logs it with the entry's text, drops
  the entry and goes on to the next (AC-2), and a fresh notice refused that
  way is logged and not queued (AC-3). Every other failure stays an outage
  as spec 102 says (AC-4).

*(agent's call: which errors are a refusal.)* The Bot API's error codes
split by what they are about. 400 is a bad request: the message's text, its
entities, its encoding, its reply target, and also a few faults of the chat
itself (`chat not found`, `group chat was upgraded to a supergroup chat`,
`need administrator rights in the channel chat`), whose descriptions all
contain the word `chat` while none of the message faults does. 401 and 404
are the token (`isAuthError`), 403 is the bot's access to the chat (blocked,
kicked), 409 is a competing poller, 429 is a rate limit, 5xx is Telegram's
side, and an error without a Bot API body (`bot_api` false: connection
failed, invalid response) is the network. Only a 400 not about the chat is
certain to fail again for this message while the next message could pass,
so only that is a refusal; everything else keeps the entry and waits, since
dropping notices on a fault of the channel would lose all of them. The test
on the word `chat` in the description is deliberately narrow: an
unforeseen 400 about the chat that lacks the word drops entries one by one,
each with its text in the log, which is the pre-spec 102 behaviour, not a
loss of the record.

*(agent's call: cut, not refuse, a long text.)* Cutting keeps the alert's
heading and the start of its text, which names the condition, in the chat;
the rest is in the service log. Splitting a long text into several messages
would multiply the chat's messages for an error dump the maintainer reads
in the log anyway.

## 2. Out of scope

- The question path's messages (spec 007): questions, reminders and their
  replies are sent by their own code with their own retry, not by the
  `TelegramNotifier`.
- Shortening the texts that callers build (`standing/run.ts`,
  `service/loop.ts` and the rest): the notifier bounds what it sends, so no
  caller changes.
- The outbox's cap, order, collapse of repeats and clears (spec 102 AC-2,
  AC-5, AC-6), which are unchanged, and the size of the outbox file.
- How Telegram's errors are classified for the poller or the credential
  check (`isAuthError`, spec 089); this spec adds a classifier used by the
  notifier only.
- Any change to the `telegram/client.ts` request itself: `sendMessage`
  still sends the text it is given.

## 3. Acceptance criteria

- AC-1. **Every alert message fits Telegram's limit.** `telegram.ts`
  exports `MESSAGE_MAX = 4096` and `fitMessage(m: string): string`. Given a
  message (the direct form `alertText(n)` or the flushed form of spec 102
  AC-3) whose length in UTF-16 code units (`m.length`) is at most
  `MESSAGE_MAX`, then it is sent unchanged. Given a longer one, then the
  message sent is its first characters followed by the suffix
  `CUT_SUFFIX = "\n[cut to Telegram's limit; the full text is in the service log]"`,
  with as many characters kept as make the result exactly `MESSAGE_MAX`
  long, or one fewer when the last kept code unit is the high half of a
  surrogate pair (which is then dropped, so no lone surrogate is sent).
  Both `notify`'s direct send and the flush call `sendText` with the fitted
  message. The outbox entry keeps the full text, and the inner log line of
  the notification (spec 102 AC-2, spec 099 AC-6) carries the full text, so
  nothing is lost from the record. The cut message still has no reply
  markup and no mention (spec 102 AC-8).
- AC-2. Amended by [207-sent-notice-not-resent-when-outbox-unwritable](../207-sent-notice-not-resent-when-outbox-unwritable/spec.md) AC-1: a refused entry whose removal write fails is remembered in memory and not sent again while the flush goes on. **A refused entry is dropped and the flush goes on.** `telegram.ts`
  exports `isRefusal(e: unknown): boolean`, true exactly when `e` is a
  `TelegramApiError` with `bot_api` true, `error_code` 400, and a
  `description` that does not contain `chat` (compared case-insensitively).
  Given the outbox's head entry and a channel whose `sendReply` throws an
  error `isRefusal` accepts, when the flush (spec 102 AC-3) sends it, then
  the entry is removed from the outbox, the service log gets
  `{ kind: "telegram-outbox-refused", identity, queued_at, repeats, error, text }`
  (`error` the thrown error's message, `text` the entry's full text), no
  message id is recorded in `telegram/alerts.json`, the `failing` flag and
  the once-per-outage `telegram-send-failed` line are left as they are (a
  refusal is not an outage), and the flush goes on to the next entry. The
  refused entry does not count in the number `flush` returns. Given the
  flush then reaches an entry whose send throws an error `isRefusal`
  rejects, then the flush stops there exactly as spec 102 AC-3 says.
- AC-3. **A fresh notice that is refused is logged, not queued.** Given an
  empty outbox (or one the flush just emptied) and a notification for a
  gate spec 102 AC-1 sends, when its direct send throws an error
  `isRefusal` accepts, then the notice is not queued: the service log gets
  `{ kind: "telegram-send-refused", identity, error }` (`identity` from
  `rate-limit.ts`), the inner log line is written with `channel: "log"`,
  and `notify` resolves to `{ channel: "log" }`; the `failing` flag and
  `telegram-send-failed` are left as they are. Because AC-1 fits every
  message first, a refusal for length does not occur; this covers the
  other message faults (an unparseable text, an encoding fault).
- AC-4. **Every other failure is still an outage.** Given a send that
  throws anything `isRefusal` rejects (a `TelegramApiError` with `bot_api`
  false, or with a code other than 400, or a 400 whose description contains
  `chat`, or any other error), then spec 102 AC-2 and AC-3 hold unchanged:
  a fresh notice is queued with `channel: "queued"`, the flush stops at the
  entry and leaves it and the later ones queued, and `telegram-send-failed`
  is logged once per outage.
- AC-5. **The issue's case.** Given an outbox whose head entry is refused
  on every attempt (a Bot API 400 `Bad Request: message is too long` from
  a channel stub) and a second entry the channel accepts, when `flush`
  runs, then it returns 1, the chat stub received the second entry's
  message, the outbox is empty, and one `telegram-outbox-refused` line names
  the first entry's identity; a new notice raised after it is sent at once
  with `channel: "telegram"`.

## 4. Interfaces and files

- `tools/scheduler/src/notify/telegram.ts`: `MESSAGE_MAX`, `CUT_SUFFIX`,
  `fitMessage` (AC-1); `isRefusal` (AC-2); `sendText` tells a refusal from
  a failure (it returns, for example, a message id, `"refused"` with the
  error, or `null`; the shape is the implementation's), `flushLocked` drops
  a refused entry and continues (AC-2), and `notify` logs a refused fresh
  notice instead of queuing it (AC-3). It imports `TelegramApiError` from
  `tools/scheduler/src/telegram/client.ts`, which does not change.
- `tools/scheduler/test/`: the tests, listed as the directory, because
  every path under `tools/scheduler/` is sensitive and the scope gate admits
  a changed sensitive file only when this section names it or a directory
  above it. The file expected to change is
  `tools/scheduler/test/notify.test.ts`, whose channel stub gains a way to
  throw a `TelegramApiError` with `bot_api` true; the directory entry also
  covers any other test or helper under it that must change to keep
  passing.
- Marks (spec 039): spec 102 AC-2 and AC-3 and spec 099 AC-6 carry
  `Amended by` marks naming this spec's AC-3, AC-2 and AC-1.

No schema, prompt, configuration or state path changes.

## 5. Verification

`pnpm test` from the repository root passes with these tests added to
`tools/scheduler/test/notify.test.ts`:

- AC-1: a notification whose text is 5000 characters, sent at once,
  reaches the channel stub as a message of exactly 4096 characters ending
  in `CUT_SUFFIX` and starting with the `<gate>: <label>` heading, and the
  inner log line carries the full 5000-character text; the same notice
  queued with Telegram off and then flushed reaches the stub as 4096
  characters with its `queued <at>` line; a message of exactly 4096
  characters is sent unchanged; a message whose cut point falls inside a
  surrogate pair (for example a text of emoji) is sent 4095 characters long
  with no lone surrogate.
- AC-2: `isRefusal` is true for `new TelegramApiError(400, "Bad Request:
  message is too long", true)` and false for the same with `bot_api` false,
  for codes 401, 403, 429 and 500 with `bot_api` true, for 400 `Bad
  Request: chat not found`, and for a plain `Error`; with three entries
  queued and a stub that refuses the second and accepts the others, `flush`
  returns 2, sends the first and third in order, empties the outbox, logs
  one `telegram-outbox-refused` with the second entry's identity and text,
  logs no `telegram-send-failed`, and records two ids in `alerts.json`.
- AC-3: with an empty outbox and a stub that refuses, `notify` resolves to
  `{ channel: "log" }`, the outbox stays empty, the log holds one
  `telegram-send-refused` and the inner line with `channel: "log"`, and a
  following notice with an accepting stub is sent at once.
- AC-4: with a stub that throws a 400 `Bad Request: chat not found`, a
  fresh notice is queued and a flush stops at the head entry and returns 0;
  the existing spec 102 tests with a stub throwing a plain `Error` pass
  unchanged.
- AC-5: the issue's case as AC-5 states it.

## 6. Open decisions

None.
