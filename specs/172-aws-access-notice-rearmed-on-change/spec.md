# 172. Each change of the AWS identity state re-arms the `aws-access` notice, so every change to off is sent

Status: written 2026-12-07 from the delivery-system design for issue #373;
specs derived from that design need no maintainer approval (design section 11).
Amends [022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-2
(one `aws-access` notification per change to off), which carries a mark
(section 4); spec 022 is built (issue #37 closed), so the mark applies now.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("AWS for the delivery system": AWS off is told to the maintainer
and the scheduler keeps running) and section 10 ("Small work skips layers": a
bug spec hangs directly off a top design);
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-2 (the
identity check and its `aws-access` notification) and AC-9 (the forecast
notices);
[102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
AC-5 (`aws` is a lasting gate, windowed by `notify_repeat_hours`) and AC-6
(`Notifier.clear` re-arms a condition that clears);
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-7 (the same re-arm for the `aws-forecast` notice, built).

## 1. Goal

Every change of the AWS identity state to off reaches the maintainer, as spec
022 AC-2 asks ("logged once per change of state, one notification (label
`aws-access`) is sent"), even when an earlier `aws-access` notice was sent
within the rate limiter's window.

### What is wrong today

The AWS context's notifier is the service's `notifierChain`
(`tools/scheduler/src/notify/chain.ts`), whose outer layer is `rateLimited`
(`src/notify/rate-limit.ts`), keyed on `issue:gate:label`. `checkIdentity`
(`src/aws/identity.ts`) sends `{ issue: 0, gate: "aws", label: "aws-access" }`
on each change of state to off, so every such notice is the one identity
`0:aws:aws-access`. `aws` is a lasting gate (spec 102 AC-5), so its window is
`notify_repeat_hours` (24 by default). Given AWS goes off (an expired SSO
session) at 09:00, the notice is sent; given the maintainer logs in, AWS comes
back on at 10:00, and at 15:00 it goes off again for another reason (the
profile now resolves to another account), `checkIdentity` calls `notify` and
`rateLimited` returns `suppressed`: the maintainer is never told. The same
happens for a change from one off reason straight to another. `checkIdentity`
already notifies only on a change of state, so the window adds nothing but the
drop. The unit tests of spec 022 AC-2 pass an unlimited recorder and do not
see it.

The issue's other half, the forecast's "back under the cap" notice of spec 022
AC-9 being dropped by the same limiter, is already fixed on `main`: spec 068
AC-7 made `judge` (`src/aws/cost.ts`) clear the `aws-forecast` entry before the
notice of each change of the forecast's state, and `aws.test.ts` asserts it
through a `rateLimited` notifier. This spec leaves it as it is.

### The fix

*(agent's call)* `checkIdentity` re-arms the `aws-access` notice on every
change of state, as spec 068 AC-7 does for `aws-forecast`: it calls
`ctx.notifier.clear?.({ issue: 0, gate: "aws", label: "aws-access" })` (spec
102 AC-6) when the state changes, before it sends the notice of a change to
off, except on the first check after the service starts when that check finds
AWS off. `ctx.state` is not persisted (`newAwsState` starts with `on: null`),
so that first check always looks like a change; clearing there would re-send
the notice on every restart while AWS stays off, which spec 102 AC-5 rules out
("a restart within a window sends nothing"). A first check that finds AWS on
does clear: on is the condition clearing, whatever came before. The cost is
one case left to the window: AWS off for reason A, a restart, and the first
check finding it off for reason B within the window sends nothing, because
the earlier reason is not known after a restart; the next change of state
sends again. The issue offered a second way, handing the AWS context a notifier
without the limiter; that is not taken, because the funds request of spec 022
AC-7 (sent through the same context by `reserveSpend`) relies on the limiter
("the same `what` not notified again within `notify_rate_limit_hours`", kept by
spec 068 AC-5), and the repeat of `aws-cap-80`/`aws-cap-hit` across a restart
is held by the persisted window. A re-arm keeps one notifier for the AWS
context and touches one identity only. Because `checkIdentity` runs only at
start, before each pull and when `ensureOn` finds the identity never checked,
the number of `aws-access` notices is bounded by the number of identity checks
that change the state; a flapping session gives one notice per flap to off,
which is what AC-2 asks. A change of one function, cheap to reverse; no ADR
(design section 3, item 2).

## 2. Out of scope

- The `aws-forecast` notice and its re-arm: spec 068 AC-7 built them.
- `rateLimited`, `LASTING_GATES`, `notifierChain` and the bin wiring:
  unchanged. The AWS context keeps the service's notifier.
- The `aws-cap-80`, `aws-cap-hit` and funds-request notices (spec 022 AC-7 and
  AC-8): unchanged; `judge` already sends each once per month through
  `notices.json`, and the funds request keeps its rate limit.
- The `credential-expiry` warning for `aws-sso` (spec 068 AC-2, spec 030
  AC-5): a separate gate, unchanged.
- The text of the `aws-access` notice, the `aws-on`/`aws-off` log records and
  when the identity is checked: unchanged.
- The outbox: a clear never removes a queued notice (spec 102 AC-6), so an
  earlier `aws-access` notice still waiting for Telegram is delivered as
  before, with its `cleared` note.

## 3. Acceptance criteria

"Given" states use the AWS test rig of `tools/scheduler/test/helpers/aws.ts`
(`awsWorld`, `setIdentity`, `fail("sts", on)`, `advance`), with `ctx.notifier`
set to a `rateLimited` notifier over a recorder, with the configuration's
default windows (`hours: 4`, `repeatHours: 24`) and its sent map in the
world's directory, as the spec 068 AC-7 test in `aws.test.ts` builds it.

- AC-1. Amended by [173-aws-commands-check-identity-quietly](../173-aws-commands-check-identity-quietly/spec.md) AC-1, applying once 173 is built: a quiet check, as the aws-check, aws and aws pull commands make, calls neither clear nor notify. **Each change of state re-arms `aws-access`.** Given the block is
  present, when `checkIdentity` finds the state changed (`on` or `reason`
  differs from `ctx.state`) and either the new state is on or the previous
  state was known (`ctx.state.on` was not `null` before the check), then it
  calls `ctx.notifier.clear?.({ issue: 0, gate: "aws", label: "aws-access" })`
  before anything else it does for the change, and then, when the new state is
  off, sends the `aws-access` notice as today. The first check after a start
  (`ctx.state.on` `null`) that finds AWS off calls no clear, and its notice
  goes through the window as today. When the state did not change, it calls
  no clear and sends nothing. A clear that throws is written to the
  service log through `ctx.log` as `{ kind: "aws-access-clear-failed", error:
  <message> }`, and the notice is still sent; `checkIdentity` does not throw
  for it. Without an `aws` block (`ctx.config` null) nothing is cleared or
  sent, as today.
  - Given the identity check fails (`fail("sts", true)`), then one
    `aws-access` notice is delivered; given an hour later it succeeds
    (`fail("sts", false)`), then nothing is delivered; given an hour after that
    the identity is in another account (`setIdentity("999999999999")`), then a
    second `aws-access` notice is delivered, naming the other account, inside
    the 24-hour window.
  - Given AWS is off because the check fails, and an hour later the check
    returns another account (a change of reason while off), then a second
    `aws-access` notice is delivered, with the new reason.
  - Given AWS is off and the same reason is found again on later checks
    (including 25 hours later), then no further `aws-access` notice is
    delivered: the state did not change, and neither the clear nor the notify
    runs (as spec 022 AC-2's existing test asserts with an unlimited
    recorder).
  - Given AWS went off and its notice was delivered, when a fresh
    `newAwsState()` replaces `ctx.state` (a restart) an hour later and the
    check finds the same reason, then no second `aws-access` notice is
    delivered (spec 102 AC-5's restart within the window); given instead the
    fresh state's first check finds AWS on, and an hour later off, then the
    second notice is delivered.
  - Given the notifier's `clear` throws, then the change to off still delivers
    its notice, and the log holds one `aws-access-clear-failed` record.
- AC-2. **The earlier text is marked.** Spec 022 AC-2 carries the mark of
  section 4, and its earlier text follows unchanged.

## 4. Amendments to earlier specs

- Spec 022 AC-2 is marked `Amended by
  [172-aws-access-notice-rearmed-on-change](../172-aws-access-notice-rearmed-on-change/spec.md)
  AC-1: ...`, with one clause saying a change to on, and any change of a
  state known since the service started, clears the `aws-access` entry of the
  notifier's rate limit before the notice of a change to off is sent, so such
  a change to off is delivered at once. The mark is in
  this spec's PR; this spec's build carries out the amended text, and spec 022
  is already built, so the mark has no "applying once" clause.

## 5. Interfaces and files

- `tools/scheduler/src/aws/identity.ts`, `checkIdentity`: the previous
  `state.on` is read before it is overwritten; inside `if (changed)`, when
  `ctx.config` is set and (`on` or the previous `state.on` was not `null`),
  first `try { await
  ctx.notifier.clear?.({ issue: 0, gate: "aws", label: "aws-access" }); }
  catch (e) { ctx.log({ kind: "aws-access-clear-failed", error: (e as
  Error).message }); }`, then the existing log line and, when off, the
  existing notify. The doc comment gains "and re-arms the notice on a
  change of a known state, or to on (spec 172)". No signature changes, and no other function changes.
- `tools/scheduler/test/aws.test.ts`, `describe("identity (spec 022 AC-2)")`:
  tests for AC-1 beside the existing ones, building the `rateLimited` notifier
  as the spec 068 AC-7 test there does (importing `rateLimited`, already
  imported, and `Notification`), asserting the delivered labels and texts and
  the log records. The existing identity tests keep passing unchanged.
- `specs/022-delivery-aws-account/spec.md`: the mark of section 4, in this
  spec's PR.

No file outside `tools/scheduler/` and `specs/` is changed by the
implementation. `tools/scheduler/` is a sensitive path, so the security review
runs on the implementation PR as spec 006 AC-9 says. No schema, config key,
stage prompt, state file format or notification text changes; the service log
gains one record kind, `aws-access-clear-failed`, written only when a clear
throws, beside spec 068 AC-7's `aws-forecast-clear-failed`.

## 6. Verification

- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean,
  with the AC-1 tests added, and the existing identity tests, the spec 068
  AC-7 re-arm test and `e2e-aws.test.ts`'s "sends aws-access once" test
  passing unchanged.
- A grep of `tools/scheduler/src/aws/identity.ts` shows the `clear` call with
  label `aws-access`.
- AC-2: spec 022 AC-2 begins with the mark of section 4.

## 7. Open decisions

None.
