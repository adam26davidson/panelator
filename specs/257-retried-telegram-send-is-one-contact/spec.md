# 257. A question delivered on Telegram by a retried send logs `delivered`, not a second `sent`, so one question is one maintainer contact

Status: written 2026-12-14 from the delivery-system design for issue #511;
specs derived from that design need no maintainer approval (design section
11). It marks [007-telegram-channel](../007-telegram-channel/spec.md) AC-5
(the questions log's entry for a retried send) and
[026-event-store](../026-event-store/spec.md) AC-2 (the `question` event's
list of log events). Both are built (their building issues are closed), so
the marks are plain and apply when this spec is built.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 ("What a question looks like", "What happens while it waits"),
section 8 ("Telegram") and section 10 ("Small work skips layers": a bug spec
hangs directly off a top design);
[007-telegram-channel](../007-telegram-channel/spec.md) AC-5 (a failed send
is retried once on the next tick, and the log records the channel and the
Telegram message id);
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-3 ("A request's send and answer are one event each");
[026-event-store](../026-event-store/spec.md) AC-2 (`maintainer.contact` for
every question sent, and a `question` event for every log entry);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-5
(`open_questions`).

## 1. Goal

When a pause's first Telegram send fails, `completePause`
(`tools/scheduler/src/chain/driver.ts`) still completes the pause and logs a
`sent` entry with `channel: "issue"`: the question comment on the issue is the
send. On the next tick the service loop calls `sendPausedQuestion` again
(spec 007 AC-5). If that retry succeeds, `sendPausedQuestion`, seeing the
record in phase `paused`, appends a second `sent` entry, with
`channel: "telegram"` and the Telegram message id. `appendQuestionLog`
(`tools/scheduler/src/state/questions.ts`) records a `maintainer.contact`
event for every `sent` entry, so the one question counts as two contacts: two
`kind: question` contacts, or for a credential, funds or first-contact request
two `label: "request"` contacts, against spec 068 AC-3's one event per send.
The same second `sent` also makes the question appear twice in reflection's
`open_questions` (`openQuestions` in `src/reflection/input.ts` lists each
`sent` event) and counts it twice in `questionOutcomes`, which also moves the
question's sent time to the retry and so shortens its measured time to answer.

The second entry exists only so that the Telegram message id reaches the
questions log. This spec keeps the id there and stops the double count: a
successful retry appends an entry of a new event, `delivered`, which carries
the channel and the message id and is not a contact and not a send.

## 2. Out of scope

- The first send's entry. A pause whose Telegram send succeeds inside
  `completePause` logs one `sent` entry with `channel: "telegram"` and the
  message id, and a pause whose send fails logs one `sent` entry with
  `channel: "issue"`, both as on `main`.
- The retry rule of spec 007 AC-5 (once, on the next tick, from the record)
  and the paused record's `telegram` fields: unchanged.
- Reminders (`reminded`), answers (`answered`) and their contacts: unchanged.
  A reminder's `channel` is already taken from the paused record's message
  id, so a reminder after a successful retry goes on Telegram as on `main`.
- The notification `completePause` sends through `deps.notifier` (gate
  `question`, recorded as `kind: notification`): unchanged.
- Entries and events already written: the questions log and the event store
  are append-only, and no existing line is rewritten or removed. Questions
  that already have two `sent` entries keep them.
- A change to `openQuestions`, `questionOutcomes`, `groupContacts` or the
  console's question list: each reads only `sent`, so with one `sent` per
  question they count it once without change.

## 3. Acceptance criteria

Terms: *the retry* is the call of `sendPausedQuestion` that the service loop
makes for a paused record in phase `paused` whose `telegram.sent` is false and
whose `telegram.send_failures` is 1 (spec 007 AC-5).

- AC-1. **A successful retry logs `delivered`, not `sent`.** Given Telegram on
  and a paused record in phase `paused` with a `question_comment_id`, whose
  first send failed (`telegram.sent` false, `send_failures` 1), when the retry
  sends the Telegram message and gets its id, then the questions log gains
  exactly one entry for the issue, with `event: "delivered"`,
  `channel: "telegram"`, `telegram_message_id` the sent message's id,
  `question_comment_id` the record's, `asking_stage` the record's, and `at`
  the time of the send; it carries no `question` and no `request`. The log
  holds no second `sent` entry for the question.
- AC-2. **A delivery is not a contact.** Given the entry of AC-1, then
  `appendQuestionLog` records one `question` event for it (spec 026 AC-2, its
  payload the entry) and no `maintainer.contact` event. So the question of
  AC-1 has exactly one `maintainer.contact` for its send: the one recorded for
  its `sent` entry with `channel: "issue"`, `kind: question` (or, for a
  question carrying a `request`, `kind` the request's type and
  `label: "request"`, spec 068 AC-3).
- AC-3. **The question is counted once.** Given an event store holding the
  events of AC-1 and AC-2 and no `answered` entry for the question, then
  `openQuestions` lists the question once, with `sent_at` the time of its
  `sent` entry, and `questionOutcomes` counts one `sent` for it in that
  entry's month.
- AC-4. **A failed retry and the other paths log nothing new.** Given the
  retry fails, then no `delivered` entry is appended (the record's
  `send_failures` becomes 2, as on `main`). Given a pause whose first send
  succeeds inside `completePause`, or a record in phase `pausing` whose send
  `completePause` makes after a crash, then the log gains one `sent` entry
  with `channel: "telegram"` and the message id and no `delivered` entry, as
  on `main` (the record is in phase `pausing` while `completePause` sends).
- AC-5. **The schema knows the event.** Given
  `schemas/scheduler/question-log-entry.json`, then its `event` enum is
  `asked`, `checked`, `sent`, `delivered`, `reminded`, `answered`, and an
  entry of AC-1 validates against it; `QuestionLogEntry.event` in
  `tools/scheduler/src/state/questions.ts` has the same members.

## 4. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`: `sendPausedQuestion`, for a record
  in phase `paused` whose send has just succeeded, appends the `delivered`
  entry of AC-1 instead of the `sent` entry it appends on `main`. Nothing
  else in the function, and nothing in `completePause`, changes.
- `tools/scheduler/src/state/questions.ts`: `QuestionLogEntry.event` gains
  `"delivered"`. `appendQuestionLog` needs no other change: it records a
  `maintainer.contact` only for `sent`, `reminded` and an `answered` entry
  carrying a request, so a `delivered` entry gets its `question` event and no
  contact (AC-2).
- `schemas/scheduler/question-log-entry.json`: `delivered` in the `event`
  enum (AC-5).
- `tools/scheduler/test/`: `loop-2.test.ts` (or the driver test that already
  covers the retry, `driver-1.test.ts`) gains the cases of section 6; the
  existing tests of the first send and of a failing retry keep their
  assertions.
- No new event kind in the event store (the entry is recorded under the
  existing `question` kind), no change to `schemas/scheduler/event.json`, to
  `tools/scheduler/src/reflection/input.ts`, to
  `tools/scheduler/src/console/state.ts` or to
  `tools/scheduler/src/service/loop.ts`.

## 5. Reasoning (agent's calls)

- **A new log event rather than no entry.** Dropping the second entry would
  also end the double count, but the questions log is the record of where a
  question went (spec 007 AC-5 asks it to carry the channel and the Telegram
  message id), and the issue asks that the id be kept. A `delivered` entry
  keeps it, and its name says what happened: the question already sent on the
  issue reached Telegram too. *(agent's call)*
- **No contact for the delivery.** Spec 068 AC-3 makes a send one event. The
  question reached the maintainer when its comment was posted on the issue;
  the later Telegram message is the same question on a second channel, not a
  second request for the maintainer's time. The contact keeps the channel of
  the first send (`issue`); the `delivered` entry and its `question` event
  record that Telegram carried it later. *(agent's call)*
- **Readers unchanged.** Every reader of the log or of `question` events that
  counts sends filters on `event: "sent"`, and the console's question list
  takes a question's text and asked time from `asked` and `sent` entries and
  leaves an existing row's status alone for another event; so a `delivered`
  entry changes none of them, and their double counts end with the second
  `sent`. *(agent's call)*

## 6. Verification

- `pnpm test` from the repo root, including:
  - the retry test (`loop-2.test.ts`, beside "retries a failed send just
    once, then waits on the issue", or `driver-1.test.ts`): a pause whose
    first `sendMessage` fails (the fake Telegram server returns 500), then a
    tick whose retry succeeds; the questions log holds one `sent` entry for
    the issue with `channel: "issue"` and one `delivered` entry with
    `channel: "telegram"` and the fake server's message id (AC-1); the event
    store holds one `maintainer.contact` for the question, `kind: question`,
    and `question` events for both entries (AC-2);
  - the same with a question carrying a `credential` request: one
    `maintainer.contact` with `kind: credential` and `label: "request"`
    (AC-2);
  - `openQuestions` over that event store lists the question once with the
    `sent` entry's time, and `questionOutcomes` counts one send (AC-3);
  - the existing failing-retry test still sees `send_failures` 2 and the log
    gains no `delivered` entry; the existing first-send tests (spec 090 AC-3
    and AC-4) still see one `sent` entry with the channel they assert (AC-4);
  - a `delivered` entry validates against the schema (AC-5).

## 7. Open decisions

None.
