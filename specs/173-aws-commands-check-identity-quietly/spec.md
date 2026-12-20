# 173. The `aws-check` and `aws` commands check the AWS identity without notifying

Status: written 2026-12-07 from the delivery-system design for issue #374;
specs derived from that design need no maintainer approval (design section 11).
Amends [022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-2
(the identity check's log line and `aws-access` notification), which carries
a mark (section 4); spec 022 is built (issue #37 closed), so the mark applies
now. Amends
[172-aws-access-notice-rearmed-on-change](../172-aws-access-notice-rearmed-on-change/spec.md)
AC-1 (the re-arm of the `aws-access` notice on a change of state), which
carries a mark (section 4); spec 172 is not yet built (issue #373 open) and
this spec's build provides the quiet check, so that mark applies once 173 is
built.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("AWS for the delivery system") and section 10 ("Small work skips
layers": a bug spec hangs directly off a top design);
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-2 (AWS off
is logged once per change of state and one `aws-access` notification is
sent), AC-3 (`aws-check` prints its findings and sets its exit status) and
AC-10 (`aws`, `aws --json` and `aws pull`);
[172-aws-access-notice-rearmed-on-change](../172-aws-access-notice-rearmed-on-change/spec.md)
AC-1 (a change of state clears the `aws-access` entry of the rate limit);
[026-event-store](../026-event-store/spec.md) AC-2 (a `maintainer.contact`
event beside each notification sent);
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-6 as amended by [102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
AC-2 and AC-5 (the one notifier chain, its Telegram outbox and its persisted
windows).

## 1. Goal

The maintainer's own terminal commands `panelator-scheduler aws-check`,
`panelator-scheduler aws` (with or without `--json`) and
`panelator-scheduler aws pull` report the AWS identity on the terminal only.
Run while AWS is off, they write no `aws-off` (or `aws-on`) line to the
service log, send no `aws-access` notification, queue nothing for Telegram and
record no `maintainer.contact` event. Nor do they re-arm the notice (spec
172), whatever they find. The service's own identity check is unchanged: it
still logs each change of state once, sends one `aws-access` notification when
AWS goes off and re-arms that notice as spec 172 says.

### What is wrong today

`awsCheck` (`tools/scheduler/src/aws/check.ts`) calls `checkIdentity`;
`awsStatus` calls it when `state.identityAt` is null, which it always is in a
new process; `awsPull` calls `pull` (`src/aws/cost.ts`), which calls it first.
`checkIdentity` (`src/aws/identity.ts`) keeps "once per change of state" in
`ctx.state`, which `newAwsState()` starts with `on: null`, so the first check
of every process is a change. Each command is a new process, and the bin
(`bin/scheduler.ts`) gives the commands the service's `awsContext`, whose
notifier is the full chain of spec 099 AC-6
(`rateLimited(recordedNotifier(TelegramNotifier(LogNotifier)))`). So every
command run while AWS is off (an expired SSO session, another account):

- writes an `aws-off` line to the service log, although the service's state
  did not change;
- offers an `aws-access` notification to the chain. The issue's evidence
  names an older wiring with an in-memory rate limiter; today the limiter
  persists its window in `notify/sent.json` (`paths.notifySent`), and the `aws` gate repeats at
  `notify_repeat_hours` (24 by default, spec 102 AC-5). So the first command
  run in each window passes: with no Telegram channel attached in a command
  process, `TelegramNotifier` puts the notice in the Telegram outbox (which
  the service later sends to the chat) and `recordedNotifier` records a
  `maintainer.contact` event. It also stamps `0:aws:aws-access` in
  `notify/sent.json`, so the service's own notification of a real change to
  off within that window is suppressed (with spec 172 built, only when that
  change is found by the service's first check after a start).

Spec 172, not yet built, adds a `Notifier.clear` call for `aws-access` to
`checkIdentity`. Its AC-1 clears on any first check that finds AWS on, so as
written every command run with AWS on would also remove the window from
`notify/sent.json` and mark a queued notice as cleared. The re-arm belongs to
the service's own checks, which keep the state it is judged against.

The maintainer ran the command and reads its answer on the terminal; a
Telegram message and a contact event about it are noise, and the contact
record is inflated by checks the maintainer made of their own accord.

### The fix

*(agent's call)* `AwsContext` gains an optional `quietIdentity` flag. When it
is true, `checkIdentity` still runs `aws sts get-caller-identity`, updates
`ctx.state` and returns the same result, but writes no `aws-on`/`aws-off`
line and calls neither `notify` nor `clear` on the notifier. The bin passes a copy of `awsContext` with the
flag set to `awsCheck`, `awsStatus` and `awsPull`, and the service's context
stays as it is.

Two other fixes were weighed and not taken:

- **A notifier that sends nothing, for the commands.** It would stop the
  notification but leave the `aws-off` line, which spec 022 AC-2 also asks
  for only once per change of state. It would also silence the spend notices
  of `aws pull` (`aws-cap-hit`, `aws-cap-80` and `aws-forecast`,
  spec 022 AC-8 and AC-9). Those report real spend, are kept once a month by
  `aws/notices.json` across processes, and should still go out when a forced
  pull finds them.
- **Keeping the identity state in a file, so "once per change" holds across
  processes.** The service and the commands would then share one state.
  A command run would update it without the service knowing, and the
  service's next check would see no change and send nothing, so a real
  change to off could go unreported. The commands already show the
  maintainer the state. A file would add a writer and a lock for no gain.

The change is a flag and one condition in one function, cheap to reverse. It
needs no ADR (design section 3, item 2).

## 2. Out of scope

- The service's identity check: the service's context does not set the flag,
  and AC-2 of spec 022, as amended by spec 172 AC-1, holds for it.
- The spend notices of a forced `aws pull` (spec 022 AC-8, AC-9) and its
  `aws-pull-failed` line and failure count (spec 050): unchanged.
- The other commands that build on `awsContext` and may check the identity in
  a new process: `console deploy` and `console destroy` (spec 129), and the
  `param`, `agent`, `action` and `contacts` commands through `ctx.aws` (for
  example an `aws-scale` action, which calls `ensureOn`). They change AWS
  resources or the ledger rather than only reporting, and the issue names
  only `aws-check` and `aws`. A separate finding records them.
- `aws sso-expiry` (spec 068 AC-2): it does not check the identity.
- What the commands print and their exit statuses (spec 022 AC-3 and AC-10,
  spec 050 AC-7 and AC-8): unchanged.

## 3. Acceptance criteria

- AC-1. **A quiet identity check.** Given an `AwsContext` with
  `quietIdentity: true` and an `aws` command whose `sts get-caller-identity`
  fails or returns another account, when `checkIdentity` runs twice, then it
  returns `{ on: false, reason }` both times with the same reason that the
  service's check gives, sets `ctx.state.on` to false,
  `ctx.state.reason` to that reason and `ctx.state.identityAt` to the clock's
  time. It writes no record with kind `aws-off` or `aws-on` through
  `ctx.log` and calls `ctx.notifier.notify` and `ctx.notifier.clear` zero
  times. Given the identity then matches, then it returns `{ on: true }` and
  still logs, notifies and clears nothing; the same holds when a fresh
  state's first check matches. Given the flag is absent or false, then the
  behaviour is unchanged by this spec (spec 022 AC-2, with spec 172 AC-1's
  re-arm once that is built): one `aws-off` line and one `aws-access`
  notification for the change to off, one `aws-on` line for the change back.
- AC-2. Amended by [339-every-command-checks-aws-identity-quietly](../339-every-command-checks-aws-identity-quietly/spec.md) AC-1: the console, param, agent, action and contacts commands get the context with the flag too, and only the service gets it without. **The commands use the quiet check.** Given the bin is run as
  `panelator-scheduler aws-check`, `panelator-scheduler aws`,
  `panelator-scheduler aws --json` or `panelator-scheduler aws pull`, then the
  `AwsContext` passed to `awsCheck`, `awsStatus` or `awsPull` is the bin's
  `awsContext` with `quietIdentity: true`, and every other field is the same,
  including the notifier. Any other path that uses `awsContext`
  (the service, `console`, and the `param`, `agent`, `action` and `contacts`
  commands) gets it without the flag. A helper `commandContext(ctx)` in
  `src/aws/context.ts` returns `{ ...ctx, quietIdentity: true }`, and the bin
  calls it on that one dispatch line.
- AC-3. **Running `aws-check` while AWS is off leaves no trace but its
  output.** Given a state directory and a fake `aws` on `PATH` whose
  `sts get-caller-identity` exits non-zero (an expired session), when the bin
  is run as `aws-check` three times and then as `aws` once, then:
  - each `aws-check` run exits 1 and prints the
    `matches configuration (...): no (<reason>)` line, and `aws` prints
    `aws: off: <reason>`, as today;
  - the service log has no line with kind `aws-off` or `aws-on`, and no
    `notify` line with label `aws-access`;
  - the event store has no `maintainer.contact` event;
  - the Telegram outbox (`paths.telegramOutbox`) holds no entry and
    `paths.notifySent` holds no `0:aws:aws-access` key; either file may be
    absent.
- AC-4. **A forced pull still sends its spend notices.** Given a context with
  `quietIdentity: true`, a matching identity and a pulled month-to-date cost
  at or above the cap, when `awsPull` runs, then the `aws-cap-hit`
  notification of spec 022 AC-8 is sent once through `ctx.notifier`, as
  without the flag. Given the identity does not match, then `awsPull` returns
  `pull failed: <reason>` with exit 1 and nothing is notified.

## 4. Interfaces and files

- `tools/scheduler/src/aws/context.ts`: `AwsContext` gains
  `quietIdentity?: boolean`, documented as "set for the maintainer's `aws-check`
  and `aws` commands: the identity is checked and reported on the terminal,
  not logged or notified (spec 173)". Add
  `export const commandContext = (ctx: AwsContext): AwsContext => ({ ...ctx, quietIdentity: true })`.
- `tools/scheduler/src/aws/identity.ts`: in `checkIdentity`, the `if (changed)`
  block runs only when `!ctx.quietIdentity`; the state is updated either way.
  Spec 172 puts its `clear` call inside that block, so it is under the same
  condition whichever of the two is built first. The doc comment says so.
- `tools/scheduler/bin/scheduler.ts`: the `aws-check`/`aws` dispatch passes
  `commandContext(awsContext)` to `awsCheck`, `awsPull` and `awsStatus`.
- `tools/scheduler/test/aws.test.ts`: AC-1 and AC-4.
- `tools/scheduler/test/bin.test.ts`: AC-3, which spawns the bin as the
  existing `aws sso-expiry` and `claude login-expiry` cases do, with a fake
  `aws` script first on `PATH`. AC-3 also stands as AC-2's test: a bin that
  passed the service's context would write the `aws-off` line.
- [022-delivery-aws-account](../022-delivery-aws-account/spec.md): AC-2 carries
  the mark `Amended by [173-aws-commands-check-identity-quietly](../173-aws-commands-check-identity-quietly/spec.md) AC-2: the aws-check, aws and aws pull commands check the identity without logging the change of state, notifying or re-arming the notice.`
- [172-aws-access-notice-rearmed-on-change](../172-aws-access-notice-rearmed-on-change/spec.md):
  AC-1 carries the mark `Amended by [173-aws-commands-check-identity-quietly](../173-aws-commands-check-identity-quietly/spec.md) AC-1, applying once 173 is built: a quiet check, as the aws-check, aws and aws pull commands make, calls neither clear nor notify.`
- `docs/delivery-system-design.md` `## Children`: lists this spec.

No sensitive path changes: `tools/scheduler/` is on the sensitive-path list,
so the build's PR gets the security review. The change makes no AWS call it
did not make before, writes no credential and widens no permission. It
removes a notification and a log line from three read-only commands.

## 5. Verification

`pnpm test` from the repository root passes, including the new cases in
`tools/scheduler/test/aws.test.ts` (AC-1, AC-4) and
`tools/scheduler/test/bin.test.ts` (AC-2, AC-3). The existing spec 022 cases
in `aws.test.ts` (one `aws-access` notification and one `aws-off` line for a
context without the flag) still pass unchanged, as do spec 172's cases if it
is built first.

## 6. Open decisions

None.
