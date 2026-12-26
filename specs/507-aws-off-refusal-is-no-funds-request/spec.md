# 507. A reservation refused because AWS is off is no funds request

Status: written 2026-12-26 for issue #1580. A bug spec under the
delivery-system design; specs derived from that design need no maintainer
approval (design section 11). It amends
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-6 and AC-7
and [068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-5, all three built (issues #37 and #130 are closed), and marks those three
criteria.
Class: bug. Domain: tooling.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("AWS for the delivery system": a cost that "does not fit under what
is left ... becomes a funds request"; "Funds": requested "with what for, the
amount, and the charter goal it serves");
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-2 (the
`aws-access` notification of a change to off), AC-6 (the launch gate) and AC-7
(a refusal is a funds request);
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-5 (the funds request's text and its `contact`);
[339-every-command-checks-aws-identity-quietly](../339-every-command-checks-aws-identity-quietly/spec.md)
AC-1 and AC-2 (a command checks the identity quietly and prints the reason).

## 1. Goal

`reserveSpend` in `tools/scheduler/src/aws/ledger.ts` refuses a reservation in
four cases: AWS is off, the cap is 0, the forecast is already over the cap, or
the reservation would put it over. Spec 022 AC-7 and spec 068 AC-5 make every
refusal a funds request, so on `main` a refusal because AWS is off (an expired
SSO session, a profile in another account, no `aws` block) sends an `aws-funds`
notification whose `Amount:` is the whole expected cost and whose steps tell
the maintainer to raise `aws_cap_usd`, and records a `maintainer.contact`
event of kind `funds` that the reflections count. No amount of money resolves
it: the remedy is whatever turns AWS back on, such as `aws sso login`.

The design asks for a funds request when a stated cost "does not fit under
what is left" of the cap. A cost refused because the account cannot be reached
has not been measured against the cap at all. This spec makes the off refusal
what it is: a refusal with its reason and no funds request.

*(agent's call)* The off state already has its own reporting, so the refusal
adds no new notice:

- in the service, the identity check that finds AWS off sends the one
  `aws-access` notification of spec 022 AC-2, whose text names the reason and
  the remedy (`aws sso login --sso-session default`), rate-limited and
  re-armed per spec 172;
- in a command (`console deploy`, spec 339 AC-2), the check is quiet and the
  command prints `aws is off: <reason>` to its own caller and exits 1, the
  person who ran it.

A second notice for the same state, under a funds label or another, would
repeat `aws-access` in the service and break spec 339's rule that a command
notifies nothing about the identity. The other two refusals stay funds
requests unchanged: at cap 0 the whole expected cost is what would admit the
reservation, and over the cap the shortfall is.

## 2. Out of scope

- The text, label, rate limit and `contact` of a funds request for the cap-0
  and over-cap refusals (spec 068 AC-5): unchanged.
- The `aws-access` notification, its text and its re-arming (spec 022 AC-2,
  specs 172, 173 and 339): unchanged.
- `scaleRefusal` and `aws_scale` (spec 068 AC-7), which already refuse with
  AWS off without a funds request.
- What `console deploy` prints and its exit status (spec 339 AC-2): unchanged
  apart from what AC-2 below says it no longer leaves behind.
- The reflections' count of `funds` contacts and events already recorded: no
  past event is rewritten.
- The sensitive-path list, the security review and what routes a diff to it.

## 3. Acceptance criteria

"Given" states use the fake `aws` world of `tools/scheduler/test/aws.test.ts`
(spec 022 section 6). "AWS off" is spec 022's: the identity check failed,
returned another account, or there is no `aws` block.

- AC-1. **An off refusal sends no funds request.** Given AWS off and a valid
  request, when `reserveSpend(ctx, req)` is called, then it returns
  `{ ok: false, reason, shortfall_usd: 0 }` where `reason` is `aws is off:
  <the off state's reason>` as on `main`; nothing is written to the ledger; one
  `aws.reserve` event with `outcome: "refused"` is recorded (spec 022 AC-6,
  unchanged); and no `aws-funds` notification is sent, no
  `maintainer.contact` event of kind `funds` is recorded, and the per-`what`
  entry of the funds rate limit (`notices.funds`) is neither written nor
  changed. `shortfall_usd` is 0 because no figure would admit the
  reservation, as for an invalid request. Given the identity check that finds
  AWS off is run by this call in the service (not quiet, with an `aws` block),
  then the only notification is the `aws-access` one of spec 022 AC-2.
  *(agent's call: a shortfall of 0, since no funds resolve the refusal)*
- AC-2. **`console deploy` with an expired session leaves no funds request.**
  Given the bin's `console deploy` with an `aws` block and an identity check
  that fails (spec 339 AC-2's world), when it runs, then, besides what spec
  339 AC-2 asserts (exit 1, `aws is off: <reason>` on stderr, only the
  identity call, no `aws-access` notice), no `aws-funds` notification is in
  the service log, the Telegram outbox or the notifier's sent record, and no
  `maintainer.contact` event of kind `funds` is in the event store.
- AC-3. **The other refusals are funds requests as before.** Given AWS on, a
  cap of 0 or a reservation that does not fit under the cap, then the refusal
  sends the `aws-funds` notification with the text, steps, rate limit and
  `contact` of spec 068 AC-5, as on `main`. Given a `what` refused while AWS
  was off, then, once AWS is on again, a refusal of the same `what` for the
  cap is notified at once, because AC-1 left no rate-limit entry for it.

## 4. Interfaces and files

The implementation changes these files and no other:

- `tools/scheduler/src/aws/ledger.ts`: the AWS-off branch of `reserveSpend`
  refuses with `shortfall_usd: 0`, and the call to `fundsRequest` is skipped
  for that refusal (AC-1); the doc comment of `reserveSpend` says which
  refusals become a funds request; the cap-0 and over-cap branches and
  `fundsRequest` are unchanged (AC-3).
- `tools/scheduler/test/aws.test.ts`: the test "refuses when AWS is off, and
  validates its input without notifying" gains AC-1's assertions for the
  world with no `aws` block (no notification, no `maintainer.contact` event,
  one `aws.reserve` event `refused`, `shortfall_usd: 0`), and a new test in
  the same `describe` asserts, with a failing identity check, the one
  `aws-access` notification and no `aws-funds` one, and then AC-3's second
  sentence (the identity back on, the cap refusing the same `what`, one
  `aws-funds` notification at once).
- `tools/scheduler/test/bin.test.ts`: the test "AC-2: console deploy with AWS
  off prints the reason and leaves no aws-access notice" gains AC-2's
  assertions (no `aws-funds` line in the service log, outbox or sent record,
  no `funds` contact), and the doc comment of `expectNoAccessNotice`, which
  says an `aws-funds` notice may be left, is brought in line.

The searches for tests that pin this change (spec 022 and 068 in the test
files; `aws-funds`, `aws is off` and `fundsRequest`; the callers of
`reserveSpend`) found these others, which need no change:
tools/scheduler/test/aws.test.ts's over-cap and cap-0 tests (AC-3 keeps what
they assert); tools/scheduler/test/e2e-aws.test.ts, whose funds request is an
over-cap refusal with AWS on; and tools/scheduler/test/console.test.ts, whose
AWS-off deploy has no `aws` block, so `deployConsole` throws before it calls
`reserveSpend`. tools/scheduler/ is a sensitive path; the three files above
are named in backticks so the scope gate admits them.

Marks written in this PR: spec 022 AC-6 and AC-7 and spec 068 AC-5, each
`Amended by` this spec's AC-1.

## 5. Verification

- `pnpm test` runs `tools/scheduler/test/aws.test.ts` and
  `tools/scheduler/test/bin.test.ts`, which carry AC-1, AC-2 and AC-3; CI's
  required `test` check carries them.
- The implement stage runs the new and changed tests of
  `tools/scheduler/test/aws.test.ts` on `main` before the change and reports
  in the pull request's description that AC-1's assertions fail there (an
  `aws-funds` notification and a `funds` contact are present); the review
  reads that as a claim, since the tests themselves hold the criteria.
- The review checks by reading that the list of changed files is the three of
  section 4, and that in `tools/scheduler/src/aws/ledger.ts` the cap-0 and
  over-cap branches and `fundsRequest` are as on `main`.

## 6. Open decisions

None.
