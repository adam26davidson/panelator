# 339. Every scheduler command checks the AWS identity without logging or notifying

Status: written 2026-12-20 from the delivery-system design for issue #788;
specs derived from that design need no maintainer approval (design section 11).
Amends, each with a mark (section 4), three built specs:
[173-aws-commands-check-identity-quietly](../173-aws-commands-check-identity-quietly/spec.md)
AC-2 (which commands get the quiet check);
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-2 (the
identity check's log line and `aws-access` notification); and
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-7, its paragraph "The event and the wiring" (the context the `action`
command carries).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("AWS for the delivery system") and section 10 ("Small work skips
layers": a bug spec hangs directly off a top design);
[173-aws-commands-check-identity-quietly](../173-aws-commands-check-identity-quietly/spec.md)
AC-1 (the quiet check) and AC-2 (`commandContext`);
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-2 and AC-7
(a refused reservation is a funds request);
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-7 (`aws_scale`, which `action undo` reaches);
[172-aws-access-notice-rearmed-on-change](../172-aws-access-notice-rearmed-on-change/spec.md)
AC-1 (the re-arm of the `aws-access` notice).

## 1. Goal

A command of `panelator-scheduler` that finds AWS off says so in its own
output and nowhere else. Spec 173 gave this to `aws-check` and `aws`; this
spec gives it to every other command that is handed the bin's AWS context:
`console deploy`, `console destroy`, `param`, `agent`, `action`, `cred`,
`contacts`, `board` and `firmware`. The service's own identity check is
unchanged and is the only one that logs, notifies and re-arms.

### What is wrong today

`bin/scheduler.ts` builds one `awsContext`, for the service, and passes it to
these commands as it is. Each command is a new process, so `state.on` starts
as null and the first `checkIdentity` is always a change of state. Two
commands reach that check today:

- `console deploy`, through `reserveSpend`, which calls `ensureOn`. (With a
  client id the read of the client secret comes first, and an expired session
  fails there, before the check.)
- `action undo <id>` of an `aws_scale` action, through `scaleRefusal`, which
  calls `ensureOn`.

The others carry the context without using it for a check: `console destroy`
starts with `describe-stacks` and stops on its error, and the remaining verbs
make no call through `ctx.aws`. They change here too, so that a later use of
the context in a command is quiet without anyone having to remember it.

When such a command finds AWS off, it writes an `aws-off` line to the service
log, though the service's state did not change, and offers an `aws-access`
notification to the full chain, which queues it for Telegram, records a
`maintainer.contact` event and stamps `0:aws:aws-access` in
`notify/sent.json`. When it finds AWS on, it writes an `aws-on` line, removes
that stamp and marks a notice still queued for Telegram as cleared. Both
disturb the record the service's notice is judged by.

### The fix

*(agent's call)* The bin makes one quiet copy of the context,
`commandContext(awsContext)` (spec 173), and passes it to every command. Only
the `Scheduler` gets `awsContext` itself.

The issue asks whether commands that change AWS resources or the ledger
should keep some part of the service's notice. They should not:

- The notice tells the maintainer that AWS is off when nobody is looking.
  Whoever runs a command is looking: each of these commands stops, prints the
  reason and exits non-zero when AWS is off (AC-2, AC-3), and changes nothing
  in AWS or the ledger.
- The service finds the same condition itself, at its start and at each
  `pull_interval_h`, and then sends its notice. With the command's stamp left
  in `notify/sent.json`, a service started within the window would have
  suppressed it.
- What the commands change is recorded elsewhere and stays so: `aws.reserve`
  events, the ledger and the action log.

A notifier that sends nothing was rejected by spec 173 for the commands it
covers, and the reason is stronger here: it would also silence the
`aws-funds` and `aws-forecast` notices that a change of the ledger causes.

The change is one constant and its uses, cheap to reverse. It needs no ADR
(design section 3, item 2).

## 2. Out of scope

- `checkIdentity` and `commandContext`: they behave as spec 173 AC-1 and AC-2
  say; only a comment changes.
- The service's identity check, also when it applies an agent's `aws_scale`
  action: it keeps `awsContext` without the flag.
- The `aws-funds` notice of a refused reservation (spec 022 AC-7, spec 068
  AC-5) and the `aws-forecast` notices of a ledger change (spec 022 AC-9).
  `console deploy` still sends `aws-funds` when the refusal's reason is that
  AWS is off, as those criteria ask of every refusal. Whether that refusal
  should be a funds request is a separate finding.
- `cred check aws-sso`: it runs the credential's own check, which neither
  uses this context nor notifies (spec 068).
- What the commands print and their exit statuses.

## 3. Acceptance criteria

- AC-1. **Every command gets the quiet context.** Given the bin is run as any
  command (a first argument that is not a service flag), when it passes an
  `AwsContext` on, then that context is `commandContext(awsContext)`: to
  `awsCheck`, `awsStatus` and `awsPull` as today, to `deployConsole` and
  `destroyConsole`, and as `aws` in the action context that `param`, `agent`,
  `action`, `cred`, `contacts`, `board` and `firmware` share. The bin calls
  `commandContext` once, beside the definition of `awsContext`, and
  `awsContext` itself is passed only to the `Scheduler`.
- AC-2. **A `console deploy` refused because AWS is off.** Given an `aws`
  block, a non-zero `aws_cap_usd`, no client id and a fake `aws` on `PATH`
  whose `sts get-caller-identity` fails, when the bin is run as
  `console deploy`, then it exits 1, its stderr holds `aws is off: ` followed
  by the identity check's reason, the fake `aws` was called for
  `sts get-caller-identity` only, and no notice was left:
  - the service log has no line with kind `aws-off` or `aws-on`, and no line
    with label `aws-access`;
  - the event store has no `maintainer.contact` event with label
    `aws-access`;
  - the Telegram outbox (`paths.telegramOutbox`) holds no entry with identity
    `0:aws:aws-access`, and `paths.notifySent` has no such key; either file
    may be absent.
- AC-3. **An `action undo` refused because AWS is off.** Given the same
  configuration and fake `aws`, a ledger with an open reservation whose
  `scale.state` is `down`, and an action log with an applied `aws_scale`
  action whose `undo` scales that reservation up, when the bin is run as
  `action undo <id>`, then it exits 1, its stderr holds `aws: off: ` followed
  by the identity check's reason, the ledger is unchanged, and no notice was
  left, as AC-2 lists.
- AC-4. **A command that finds AWS on does not re-arm the service's notice.**
  Given `paths.notifySent` holds `0:aws:aws-access` with a time within the
  last hour, an identity that matches and a fake `aws` whose
  `cloudformation deploy` fails, when the bin is run as `console deploy`
  without a client id, then the run reaches `cloudformation deploy` and exits
  1, `paths.notifySent` still holds that key with the same time, and the
  service log has no line with kind `aws-on` or `aws-off`.
- AC-5. **The service is unchanged.** Given the `Scheduler` is built by the
  bin, then its `aws` is `awsContext` without `quietIdentity`, and the
  existing tests of the service's check (one `aws-off` line and one
  `aws-access` notification for a change to off, and spec 172's re-arm) pass
  without a change.

## 4. Interfaces and files

- `tools/scheduler/bin/scheduler.ts`: after `awsContext`, add a constant
  holding `commandContext(awsContext)`, with a comment that commands report
  the identity on the terminal only (specs 173 and 339). Pass it to
  `destroyConsole`, to `deployConsole` as `ctx`, as `aws` in the shared action
  context, and to the `aws-check`/`aws` dispatch in place of its own call
  (AC-1). The `Scheduler` keeps `awsContext` (AC-5).
- `tools/scheduler/src/aws/context.ts`: the doc comments of `quietIdentity`
  and `commandContext` say "every command of the bin" instead of naming
  `aws-check` and `aws`. No code changes.
- `tools/scheduler/test/bin.test.ts`: AC-2, AC-3 and AC-4, which spawn the bin
  as the existing spec 173 case does. That case's checks that no notice was
  left may move to a helper the cases share; its assertions stay. The fake
  `aws` of the existing console tests (the helper named fake-aws under
  tools/scheduler/test/helpers/) already answers every call these cases make,
  and needs no change.
- `tools/README.md`: the sentence on the identity check in the AWS section
  says that the notification is the service's, and that a command which finds
  AWS off only prints the reason.
- `specs/173-aws-commands-check-identity-quietly/spec.md`: AC-2 carries the mark
  `Amended by [339-every-command-checks-aws-identity-quietly](../339-every-command-checks-aws-identity-quietly/spec.md) AC-1: the console, param, agent, action and contacts commands get the context with the flag too, and only the service gets it without.`
  Written by this spec's PR, as are the next three.
- `specs/022-delivery-aws-account/spec.md`: AC-2 carries the mark
  `Amended by [339-every-command-checks-aws-identity-quietly](../339-every-command-checks-aws-identity-quietly/spec.md) AC-1: every command of the bin checks the identity without logging the change of state, notifying or re-arming the notice; only the service does those.`
- `specs/068-beyond-github-aws-and-events/spec.md`: the paragraph "The event
  and the wiring" of AC-7 carries the mark
  `Amended by [339-every-command-checks-aws-identity-quietly](../339-every-command-checks-aws-identity-quietly/spec.md) AC-1: the action command carries a copy of that AwsContext whose identity check is quiet.`
- The parent design, docs/delivery-system-design.md, lists this spec under its
  `## Children`; the build does not change it.

Spec 172 AC-1 needs no new mark: its mark from spec 173 already says that a
quiet check calls neither `clear` nor `notify`.

The searches for tests that pin the amended text (spec 173, spec 022 AC-2,
spec 068 AC-7, `commandContext`, `aws-off`, `aws-access`, and every test that
spawns the bin) found none whose assertions this change makes false; only the
test file above gains cases.

The files under tools/scheduler/ are on the sensitive-path list, so the
build's PR gets the security review. The change makes no new AWS call, reads
no credential and widens no permission; it removes a log line and a
notification from commands that print the same reason.

## 5. Verification

- The test suite that CI's required `test` check runs passes, with the new
  cases of `tools/scheduler/test/bin.test.ts` for AC-2, AC-3 and AC-4. AC-5
  is held by the existing cases in `tools/scheduler/test/aws.test.ts` and
  `tools/scheduler/test/e2e-aws.test.ts`, which the PR does not change.
- The review checks AC-1 and AC-5 by reading `tools/scheduler/bin/scheduler.ts`:
  `awsContext` appears at its definition, in the one `commandContext` call
  and in the `Scheduler`'s options, and nowhere else. `console destroy` and
  the verbs that never check the identity are covered by this reading only,
  since a run of them behaves the same before and after.
- The implement stage runs the new cases against the unchanged
  `tools/scheduler/bin/scheduler.ts` once, sees them fail, and says so in the
  PR's description. No criterion rests on this report.

## 6. Open decisions

None.
