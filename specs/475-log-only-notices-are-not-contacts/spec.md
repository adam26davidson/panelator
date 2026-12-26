# 475. A notice that only reached the service log is not a maintainer contact

Status: written 2026-12-26 from the metrics and reflection design for issue
#1355; specs derived from that design need no maintainer approval
(delivery-system design section 11). It marks
[026-event-store](../026-event-store/spec.md) AC-2 (which notices the
`maintainer.contact` event is written for),
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-4 (the recorder's event for a result of `log`),
[028-reflection-agents](../028-reflection-agents/spec.md) AC-5 (the charter
input's `maintainer_contacts`) and
[372-maintainer-contacts-per-week](../372-maintainer-contacts-per-week/spec.md)
AC-3 and AC-5 (the period groups counting log records, and the prompt's
sentence on them). All four are built (their building issues are closed), so
the marks are plain and apply when this spec is built.
Class: bug. Domain: backend.
Parent: docs/designs/metrics-reflection.md
Derives from: [metrics and reflection design](../../docs/designs/metrics-reflection.md)
section 2 (charter reflection reviews every maintainer contact and files
issues to automate recurring ones);
[delivery-system design](../../docs/delivery-system-design.md) section 6.1
(the charter reflection row: "every time the maintainer was contacted") and
section 7; [design-tree](../../docs/design-tree.md) R7.Q2;
[026-event-store](../026-event-store/spec.md) AC-2;
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-4; [102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
AC-1 (the question gates go to the log only);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-2 and AC-5;
[372-maintainer-contacts-per-week](../372-maintainer-contacts-per-week/spec.md)
(which left this fix to issue #1355).

## 1. Goal

The question path sends each question and each reminder itself (an issue
comment or a Telegram message) and records that contact through
`appendQuestionLog`. It then calls the notifier with gate `question` or
`question-reminder`, only to put a line in the service log: the
`TelegramNotifier` sends nothing for those two gates and resolves
`{ channel: "log" }` (spec 102 AC-1). The recorder around it still writes a
`maintainer.contact` event, with `kind: notification` and the label
`needs-decision`. So one question is two contact events and one reminder is
two, although the maintainer was reached once each time. Charter reflection
groups the period's contacts by kind and label and must file an automation
item for every group of two or more. The six log-only events of 2026-12-12 to
2026-12-18 therefore formed a recurring `needs-decision` group that no
automation can remove, in three plans running.

After this spec the recorder writes a `maintainer.contact` event only for a
notice that was sent to the maintainer or queued for sending. The log-only
events already in the store stay there, and charter reflection's
`maintainer_contacts` groups leave them out, as the weekly contacts metric and
its label view already do (spec 372).

## 2. Out of scope

- The notifier calls with the gates `question` and `question-reminder` in
  the driver's `completePause` and the loop's reminder step. They stay: they
  write the service log's `notify` line.
- What `appendQuestionLog` records for a question sent, a reminder or a
  request's answer. Those events are the real contacts and stay as they are.
- Which gates the `TelegramNotifier` sends, queues or only logs, the outbox,
  the rate limiter and the wiring of the chain.
- The other producers of `maintainer.contact`: the contact-scope decision and
  the firmware promotion notice, which write their own events. The promotion
  notice writes channel `log` when Telegram is off; that record is left out of
  the reflection groups by AC-4 like any other, and changing its producer is
  not this spec's work.
- Deleting, rewriting or migrating events. The event store is the raw record
  (metrics and reflection design, section 2); the fix for the stored events
  is in how they are read.
- `events_summary`, `maintainer_contacts_by_week`, the definition of
  `maintainer_contacts_per_week` and every other metric: unchanged.
- The `maintainer.contact` payload schema: `channel` stays a string, so the
  stored events and the promotion notice's still validate.
- Persistent data stores: this spec adds none, moves none and changes no
  classification, and the event store gains no new kind of record.

## 3. Acceptance criteria

A **delivering result** is a result of the inner notifier's `notify` whose
`channel` is exactly `telegram` or `queued`. Every other outcome that is not a
rejection (a result whose channel is `log`, any other channel, or no result at
all) is a **log-only result**.

- AC-1. **The recorder writes an event only for a delivering result.** Given
  `recordedNotifier` around an inner notifier, when the inner `notify`
  resolves a delivering result, then the recorder writes one
  `maintainer.contact` event with the payload it writes today (`channel` from
  the result, `kind`, `issue` when set, `label`, `text`, and `request` when
  the notification carries one), and keeps it in memory when the write fails
  for lack of space, as spec 114 AC-5 says. When the inner `notify` resolves
  a log-only result, then the recorder writes no `maintainer.contact` event
  and keeps none for later, whatever the notification's gate, label or
  `contact` field. In both cases the inner notifier is called exactly once,
  so the service log line is written as before, and the recorder's `notify`
  resolves what the inner one resolved. A rejection of the inner `notify` is
  passed on and records nothing, as today. `flush` and `clear` are unchanged.

  *(agent's call)* A missing result counts as log-only, where today it is
  recorded with channel `log`. The production chain's `TelegramNotifier`
  always resolves a result, so only test stubs resolve none, and one rule
  ("an event exactly for `telegram` or `queued`") leaves no path on which the
  recorder still writes channel `log`. The cost is that the stub notifiers
  the test helpers wrap in the recorder must say what they stand for (AC-6).

- AC-2. **On the production chain the question gates leave no contact
  event, and every delivered or queued notice leaves one.** Given the chain
  `notifierChain` builds over a state directory:
  - a notification with gate `question` or `question-reminder`, with a
    Telegram channel that would accept it, writes the service log's `notify`
    line with `channel: "log"` and no `maintainer.contact` event;
  - a notification with another gate that the channel accepts writes one
    event with `channel: "telegram"`;
  - a notification with another gate while there is no channel, or while the
    send fails as an outage, writes one event with `channel: "queued"`, and
    the flush that later sends it writes no second event (spec 102 AC-3,
    unchanged);
  - a notification whose send the Bot API refuses (spec 206 AC-3) writes the
    `telegram-send-refused` record and the `notify` line with
    `channel: "log"`, and no `maintainer.contact` event.

  The same rule holds for a notification that carries a `contact` (the funds
  request of spec 068 AC-5): delivered or queued, it is recorded once with
  `kind: funds` and its request; refused, it is recorded in the service log
  only, because it did not reach the maintainer.

- AC-3. **One question is one contact, and one reminder is one contact.**
  Given a scheduler whose notifier is the chain of `notifierChain` with a
  Telegram channel that accepts messages, when an issue is paused with a
  question and a later tick sends its one reminder, then the event store
  holds exactly one `maintainer.contact` event for the question (`kind:
  question`, the one `appendQuestionLog` writes with the question log entry's
  channel) and exactly one for the reminder (`kind: reminder`), and no
  `maintainer.contact` event whose label is `needs-decision`. The service log
  holds a `notify` line for gate `question` and one for gate
  `question-reminder`, each with `channel: "log"`. A notification with gate
  `abandoned` sent through the same notifier leaves one event with `channel:
  "telegram"`.

- AC-4. **Charter reflection's contact groups leave out the log records
  already stored.** Given the charter reflection input, when
  `maintainer_contacts` is built, then it groups only the period's
  `maintainer.contact` events whose payload `channel` is not exactly `log`,
  the selection `maintainer_contacts_by_week` and the metric use (spec 372:
  an event without a channel counts). A group's `count`, `first`, `last`,
  `examples` and `recurring` come from the counted events alone, and a kind
  and label with only log records has no group. Given a period holding two
  events `{ channel: "log", kind: "notification", label: "needs-decision" }`,
  one `{ channel: "issue", kind: "question", label: "spec" }` and one
  `{ channel: "telegram", kind: "reminder", label: "spec" }`, then
  `maintainer_contacts` has the question group and the reminder group, each
  with count 1 and `recurring: false`, and no `needs-decision` group. Given
  two log records and one `telegram` record of the same kind and label, the
  group has count 1 and is not recurring. `events_summary` still counts every
  stored event, the log records included, and `maintainer_contacts_by_week`
  and every metric give what they gave before. No event file is changed: the
  input is built from the store as it is, and rebuilding the derived index
  gives the same groups.

  *(agent's call)* The stored events are filtered where they are read, not
  removed: the store is append-only and raw, and one condition on the channel
  covers every log-only record whatever wrote it and whenever, including the
  notifications recorded with channel `log` before the Telegram notifier
  existed, which reached the service log only.

- AC-5. **The charter prompt says what the groups hold.** Given
  `agents/standing/charter-reflection.md`, when its prompt is rendered, then
  it says that `maintainer_contacts`, `maintainer_contacts_per_week` and
  `maintainer_contacts_by_week` all leave out every contact whose channel is
  `log`, because those did not reach the maintainer, and that only
  `events_summary` counts every record, so the contact totals can be lower
  than `events_summary`. With its whitespace collapsed to single spaces the
  prompt contains "lower than `events_summary`" and contains neither "raw
  groups" nor "lower than the period-wide": it no longer calls
  `maintainer_contacts` raw groups or says they count every record. The rest of the prompt stays: the weekly
  totals and label trends are read from `maintainer_contacts_by_week`, each
  group marked `recurring: true` gets its item or a stated reason in
  `deferred`, and the instructions on earlier `automate_contact` items,
  partial weeks, limitations and causal claims are unchanged.

- AC-6. **The tests' stub notifiers say what they stand for.** Given the
  stub notifiers that the test helpers wrap in `recordedNotifier`
  (`tools/scheduler/test/helpers/aws.ts` and the two worlds of
  `tools/scheduler/test/helpers/e2e-routes.ts`), then each resolves
  `{ channel: "log" }` for a gate in `QUESTION_GATES` and
  `{ channel: "telegram" }` for every other gate, as the production chain
  does with a channel that accepts messages, and still collects every
  notification it is given. The tests that read contact events from those
  worlds keep passing: the AWS tests find their `funds` and `notification`
  events, and the end-to-end worlds still produce the contact kinds
  `notification`, `question` and `reminder`.

## 4. Interfaces and files

tools/scheduler/ and agents/ are sensitive paths; the files below are the ones
the implementation changes or may change.

- `tools/scheduler/src/notify/recorded.ts`: the recorder writes and keeps an
  event only for a delivering result (AC-1); its header comment says so.
- `tools/scheduler/src/notify/types.ts`: comments only, where they describe
  what the recorder writes (AC-1). No type changes.
- `tools/scheduler/src/reflection/input.ts`: `groupContacts` selects with the
  channel condition of `contactsByWeek` (AC-4).
- `agents/standing/charter-reflection.md`: the sentences on the log exclusion
  (AC-5).
- `tools/scheduler/test/helpers/aws.ts` and
  `tools/scheduler/test/helpers/e2e-routes.ts`: the stub notifiers' results
  (AC-6).
- `tools/scheduler/test/notify.test.ts`: gains the recorder's cases of AC-1
  and the chain's cases of AC-2.
- `tools/scheduler/test/loop-2.test.ts`: gains the test of AC-3 (or a new
  file under `tools/scheduler/test/` holds it).
- `tools/scheduler/test/reflection.test.ts`: the test "matches the metric's
  buckets and counts, groups by exact label across kinds and leaves log
  records out" asserts today that the `ci` group of `maintainer_contacts`
  counts its one log record; under AC-4 that group is absent, and
  `events_summary` still counts five. The file also gains the cases of AC-4.
- `tools/scheduler/test/standing.test.ts`: the test "the charter prompt cites
  the contacts metric and the weekly label view (spec 372 AC-5)" asserts the
  literal `lower than the period-wide`, which AC-5 removes; it asserts the new
  sentence instead.
- `tools/scheduler/test/`: any other test file there that the whole suite
  shows to rest on an event the recorder no longer writes, or on a helper
  stub's result (AC-1, AC-6).
- `tools/README.md`: only if a sentence there says a log-only notice is
  recorded as a contact.

Unchanged: tools/scheduler/src/notify/telegram.ts, chain.ts, log.ts and
rate-limit.ts beside it; the notifier calls in tools/scheduler/src/chain/driver.ts
and tools/scheduler/src/service/loop.ts; tools/scheduler/src/state/questions.ts;
the schemas under schemas/scheduler/; the metric definitions under
agents/metrics/; tools/recovery/catalog.yaml and tools/recovery/stores.yaml
(no store is added, moved or reclassified).

The searches for the tests that pin the change (the marked specs' numbers and
criteria, the changed files' names and importers, the literals `needs-decision`,
`channel: "log"` and the prompt's sentences) found the files listed above. The
other tests that read contact events build them with `record` directly, use
the `TelegramNotifier` or an inner notifier that resolves `telegram` or
`queued`, or read the question path's events, and need no change.

## 5. Verification

- `pnpm test` from the repo root (CI's required `test` check carries it),
  including:
  - in `notify.test.ts`, the recorder around an inner notifier that resolves
    `{ channel: "telegram" }`, `{ channel: "queued" }`, `{ channel: "log" }`
    and nothing: one event each for the first two, with that channel, and
    none for the last two, the inner notifier called once each time and the
    result passed through (AC-1); a notification carrying a `funds` contact
    with a result of `log` leaves no event (AC-2);
  - in `notify.test.ts`, the chain of `notifierChain`: the two question gates
    leave `notify` lines with `channel: "log"` and no event; another gate
    leaves one `telegram` event with an accepting channel, one `queued` event
    with none, and no event when the fake channel refuses the message as a
    bad request (AC-2);
  - the test of AC-3: a pause with a question and one reminder under the
    chain of `notifierChain` gives one `question` contact, one `reminder`
    contact, no contact labelled `needs-decision`, the two `notify` lines,
    and one `telegram` event for an `abandoned` notice;
  - in `reflection.test.ts`, the two stores of AC-4: the groups, counts and
    `recurring` values it gives, `events_summary` counting the log records,
    and the weekly view unchanged; the existing spec 372 test with its
    assertion on the `ci` group replaced by its absence;
  - in `standing.test.ts`, the charter prompt, with its whitespace collapsed
    as that test already does, contains the first of AC-5's three quoted
    phrases and neither of the other two, and still contains the other
    literals the test lists today (AC-5);
  - the AWS and end-to-end tests that read contact events through the
    helpers' worlds pass unchanged (AC-6).
- The implement stage runs the new tests of AC-1, AC-3 and AC-4 once before
  its source change and reports in the pull request's description that they
  fail there. The review reads that report as a claim; the criteria rest on
  the tests above.
- The review checks by reading: that the list of changed files it is handed
  holds no file under tools/scheduler/src/ other than the three named in
  section 4, no schema, no metric definition and no file of the recovery
  catalog; that `recorded.ts` has no path left that writes an event for a
  result of `log` or for no result; and that the prompt's diff changes only
  the sentences AC-5 names.

## 6. Open decisions

None.
