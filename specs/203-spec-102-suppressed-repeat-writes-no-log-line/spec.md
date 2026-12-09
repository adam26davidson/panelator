# 203. Spec 102 AC-5 says a repeat the rate limiter collapses resolves `suppressed` and writes no service-log line

Status: written 2026-12-09 for issue #449. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks one unit of
[102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md):
AC-5 (by AC-1). Spec 102 is built (issue #253 closed), so the mark is plain.
The behaviour this spec describes is what spec 102's build already does.
This spec's build adds a test that pins it (AC-2) and changes no production
code.
Class: bug. Domain: backend *(agent's call: the build is one test in
`tools/scheduler/test/notify.test.ts`; it changes no code, schema or
prompt)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design);
[102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
AC-5 (collapsing repeats) and section 4 (`rateLimited`'s options,
`log.ts` unchanged except for `queued`);
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-4 (`notify` resolves to the channel that carried it; the rate limiter
returns `{ channel: "suppressed" }`; a suppressed notification is not a
contact); [001-scheduler-core](../001-scheduler-core/spec.md) AC-27
(identical notifications are rate-limited);
[spec 039](../039-spec-pr-marks-superseded-text/spec.md) (marks on a landed
spec's text).

## 1. Goal

Spec 102 AC-5's last sentence should match what its build does. Today it says
of a condition lasting days that "the chat receives one message at once and
one a day after it while it lasts, and the log holds `channel: "suppressed"`
for the rest". No such line is written. `rateLimited`
(`tools/scheduler/src/notify/rate-limit.ts`) is the outermost wrapper of the
chain `rateLimited(recordedNotifier(TelegramNotifier(LogNotifier)))`
(`src/notify/chain.ts`). For an identity inside its window it returns
`{ channel: "suppressed" }` before calling the inner notifier. So no
`kind: "notify"` line reaches the service log, and no `maintainer.contact`
event is recorded. The collapsed repeat shows only in the value `notify`
resolves to.

### The decision

*(agent's call)* The text follows the code: a collapsed repeat resolves to
`{ channel: "suppressed" }` and writes nothing to the service log. The issue
also offered a second option: the limiter writes a service-log line for each
collapsed repeat, so that the sentence holds. That option is not taken, for
these reasons:

- **The interfaces the specs fix leave no room for it.** Spec 102 section 4
  gives `rateLimited` the options `{ hours, repeatHours, path }`, with no
  logger. It says `log.ts` is unchanged except that `extra.channel` accepts
  `queued`, and `LogNotifier`'s `extra.channel` takes `telegram`, `log` and
  `queued` only. Spec 068 AC-4 makes `suppressed` the rate limiter's return
  value and keeps the recorder inside the limiter so that "a suppressed
  notification is not a contact". The sentence is the one place in spec 102
  that disagrees with these, so the sentence is wrong, not the interfaces.
- **Nothing would read the line.** Infra health's input keeps only some kinds
  of service-log line. `LOG_KINDS` in
  `tools/scheduler/src/standing/infra-health-input.ts` takes `tick`,
  `started`, `stopped`, `resumed`, `tick-overran`, `disk-sweep*`,
  `jsonl-skipped-lines` and `state-file-unreadable`. It does not take
  `notify`, and no reflection input reads the service log. A suppressed line
  would make repeats visible to infra health and the reflections only if
  their inputs changed too. The issue does not ask for that change, and this
  spec does not make it.
- **The repeat's condition is already logged where it happens.** Each run of
  a failing standing agent writes its own `standing-error`,
  `standing-postponed` or `standing-outage` line (`src/standing/run.ts`).
  The host pause has its own lines (spec 100). A line for each suppressed
  notification would repeat that record once more, on every tick the
  condition lasts.

## 2. Out of scope

- Any change to `rateLimited`, `recordedNotifier`, `TelegramNotifier`,
  `LogNotifier` or the chain. The notifier behaves as spec 102's build left
  it.
- Adding `notify` lines, or any count of suppressed repeats, to infra
  health's or the reflections' input.
- Callers that log the value `notify` resolves to (spec 150's plain-files
  reminder logs `channel: "suppressed"` on its own `plain-files-reminder-unsent`
  line), which keep doing so.
- Rewriting spec 102's text in place: the earlier text stays under the mark
  of section 4.

## 3. Acceptance criteria

- AC-1. **A collapsed repeat resolves `suppressed` and writes nothing.**
  Given a notification whose identity was sent within its window (spec 102
  AC-5), when `notify` is called on the service's chain, then it resolves to
  `{ channel: "suppressed" }`. Nothing is sent to the chat or queued in the
  outbox. No `kind: "notify"` line is appended to the service log, and no
  `maintainer.contact` event is recorded (spec 068 AC-4). The collapsed
  repeat shows only in that resolved value. A caller that wants a record of
  it logs that value itself. So spec 102 AC-5's scenario reads: the chat
  receives one message at once and one a day after it while the condition
  lasts, and `notify` resolves to `{ channel: "suppressed" }` for the rest
  (marks spec 102 AC-5).
- AC-2. **A test pins it on the full chain.** Given the chain built by
  `notifierChain` (`src/notify/chain.ts`) on a fresh state directory, with a
  channel stub that accepts every send, when the same `standing`
  notification is sent twice within `repeatHours`, then the first call
  resolves to `{ channel: "telegram" }` and the second to
  `{ channel: "suppressed" }`. The channel stub has one send. The service log
  holds exactly one `kind: "notify"` line, with `channel: "telegram"`. The
  events files hold exactly one `maintainer.contact` event. The `log`
  callback given to `notifierChain` receives no line naming the
  notification.

## 4. Interfaces and files

- `specs/102-scheduler-alerts-reach-telegram/spec.md`: one mark, written in
  this spec's PR, after `AC-5.` and before its bold title, with the earlier
  text unchanged after it:
  `Amended by [203-spec-102-suppressed-repeat-writes-no-log-line](../203-spec-102-suppressed-repeat-writes-no-log-line/spec.md) AC-1: a collapsed repeat resolves to `{ channel: "suppressed" }` and writes no service-log line, so the log holds no `channel: "suppressed"`.`
- `tools/scheduler/test/notify.test.ts`: one new case for AC-2, beside spec
  102's `rateLimited per gate, persisted and re-armed` cases. It builds the
  chain with `notifierChain`, as `tools/scheduler/test/notify-enospc.test.ts`
  does. `tools/scheduler/` is a sensitive path. The change adds a test only.
  It changes nothing in the sensitive-path list, the security review's
  criteria or instructions, what routes a sensitive diff to the security
  review, the rule that both reviews must approve, or the rule that a
  sensitive path must be listed in the spec.
- `docs/delivery-system-design.md`: this spec under `## Children`.

No production code, schema or prompt changes.

## 5. Verification

- `pnpm test` from the repository root passes on the implementation PR. That
  run includes the new `notify.test.ts` case and the design-tree check for
  this spec's `Parent:` line and its Children entry. The spec PR itself is
  documentation only (`specs/` and `docs/delivery-system-design.md`) and runs
  `pnpm test:docs`.
- AC-2: the new case passes on `main` as it stands, because it pins landed
  behaviour. It fails if `rateLimited` starts calling the inner notifier for
  a suppressed identity, if it writes a service-log line or contact event for
  one, or if it stops resolving `suppressed`.
- AC-1: the mark is present in
  `specs/102-scheduler-alerts-reach-telegram/spec.md`, with the earlier text
  unchanged after it. `git diff` on that file shows one changed line: the
  `AC-5.` line, with the mark inserted.

## 6. Open decisions

None.
