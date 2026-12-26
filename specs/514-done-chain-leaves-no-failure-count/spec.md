# 514. A chain that ends done on a retry leaves no failure count for the next claim

Status: written 2026-12-26 for issue #1584; specs derived from the
delivery-system design need no maintainer approval (design section 11).
Amends, with a mark, one built spec:
[006-no-human-stops](../006-no-human-stops/spec.md) AC-7, paragraph "Repeated
chain errors" (the consecutive failure count kept in the claim and the
ledger). Leaves [341-done-chain-closes-its-issue](../341-done-chain-closes-its-issue/spec.md)
AC-4 (the retry of a merged chain's pending actions without a transition),
[344-limited-or-unstarted-run-costs-nothing](../344-limited-or-unstarted-run-costs-nothing/spec.md)
AC-4 and [362-build-space-admission](../362-build-space-admission/spec.md)
AC-4 as they are.

Class: bug. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [006-no-human-stops](../006-no-human-stops/spec.md) AC-7 (the
escalation ledger and the count of consecutive chain failures, C7);
[341-done-chain-closes-its-issue](../341-done-chain-closes-its-issue/spec.md)
AC-4 (a merged chain's pending actions, retried without a transition).

## 1. Goal

The count of consecutive chain failures (`chainFailures`) is kept in the claim
and in the issue's escalation ledger (`escalations/<issue>.json`), so that a
restart does not reset it, and every transition that goes through resets it
(spec 006 AC-7). A claim in stage `done` with pending actions (spec 341 AC-4)
is retried by `applyPending`, with no transition, so the reset never runs:
each failure of a pending action has `#countFailure` in
tools/scheduler/src/service/loop.ts write the raised count into the claim and
the ledger, and when the retry succeeds the claim is gone, so the
`#countFailure(issue, null)` that follows returns without touching the
ledger. The `done` action archives the ledger only for an abandonment. The
ledger of a chain that ended `done` therefore keeps the count, and
`seedFromLedger` in `tools/scheduler/src/chain/machine.ts` copies it into the
state of the next claim of the issue (one that is reopened).

Such a count reaches past `MAX_CHAIN_FAILURES` (3), since a claim with
pending work is never released and keeps retrying. A new claim seeded with
it is released with a counted chain error when a tick lists it before its
first step runs (a priority hold, for example), or after one failure of a
first step that throws before its `start` transition, although nothing of
the new chain failed three times.

This spec makes the count a property of one claim: a new claim never starts
with a count from the ledger (AC-1), and the end of a merged chain clears
the count from the ledger before its claim goes (AC-2).

## 2. Out of scope

- The reset of the count by the `start` transition out of `waiting`, which
  clears a count that spec 344 AC-4 and spec 362 AC-4 keep across a quota
  postponement or a build deferral (the issue's related observation). Both
  criteria are met as written and no failure from it is known; where the
  count resets across a postponement is left as it is.
- A claim dropped by the stale-claim check (its `in-progress` label removed)
  or ended in any other way: its ledger is not rewritten here. AC-1 keeps
  whatever count that ledger holds out of the next claim.
- The count of chain-error releases (`chainErrors`), the other escalation
  counters and the history, which seed a new claim as before (spec 006
  AC-7).
- How failures of pending work are counted, reported and never released
  (spec 006 AC-7, spec 015 AC-13, spec 341 AC-4 and AC-5): unchanged.
- The abandonment path of the `done` action, which already archives the
  ledger and writes a fresh one with no count.

## 3. Acceptance criteria

- AC-1. **A new claim starts with no failure count.** Given an issue whose
  escalation ledger holds a `chainFailures` value (a count and a last
  error), when the scheduler claims the issue and builds the claim's state
  from the ledger (`initialChainState` with that ledger), then the state's
  `chainFailures` is `null`, and every other field the ledger seeds
  (`rescues`, `specRescues`, `replans`, `specRevisions`, `specAnswers`,
  `decideReturns`, `chainErrors`, `pendingAnswer`, the history and the
  optional fields of spec 006 AC-7 and its amendments) is seeded as before.
  A tick that lists such a claim before its first step therefore does not
  release it with a chain error, and its first failure counts as one.
- AC-2. **The end of a merged chain clears the count from the ledger.**
  Given a claim in stage `done` (not `abandoned`) whose pending actions
  include `done`, when the `done` action runs, then before `issue.released`
  with reason `done` is recorded and before the claim is removed, the
  issue's ledger is read and, when it holds a `chainFailures` value other
  than `null`, written again with `chainFailures: null` and every other
  field unchanged. When the ledger holds no count, or the issue has no
  ledger file, nothing is written and no ledger file is created. A failure of
  that write throws like any other failed action: the claim stays in stage
  `done` with the `done` action pending, and the next step repeats it (spec
  341 AC-4). The abandonment path of the `done` action is unchanged.
- AC-3. **What stays.** Given a claim with pending actions, then each
  failure still raises its count in the claim and the ledger, the claim is
  never released for it, and the third failure is still reported once
  (spec 006 AC-7, spec 341 AC-4 and AC-5); given any transition that goes
  through, it still resets the count, and a quota postponement or a build
  deferral still keeps it (spec 344 AC-4, spec 362 AC-4); given a claim that
  stays on disk across a restart, its count is kept.
- AC-4. **Tests.** Given `pnpm test`, then tests assert:
  - AC-1, in `tools/scheduler/test/chain.test.ts`: `initialChainState(1,
    null, ledger)` with a ledger holding `chainFailures: { count: 3, last:
    "boom" }`, `chainErrors: 1` and `rescues: 1` has `chainFailures: null`,
    `chainErrors: 1` and `rescues: 1`;
  - AC-2, in `tools/scheduler/test/driver-2.test.ts`, in the block of spec
    341: a claim in stage `done` with pending actions `ensure_closed` and
    `done`, whose state and ledger hold `chainFailures: { count: 4, last:
    "boom" }` and whose ledger holds `rescues: 1`, is stepped with the issue
    closing; afterwards the claim is gone, the ledger's `chainFailures` is
    `null` and its `rescues` is 1; and the same step on a claim with no
    ledger file leaves no ledger file.

## 4. Interfaces and files

The implementation PR changes:

- `tools/scheduler/src/chain/machine.ts`: `seedFromLedger` (or
  `initialChainState`) leaves `chainFailures` at `null` whatever the ledger
  holds (AC-1). `ledgerOf` is unchanged: the ledger keeps the field, which a
  live claim writes so that a restart keeps it.
- `tools/scheduler/src/chain/driver.ts`: in `applyActions`, case `done`, on
  the path of a chain that ends `done`, the read of the ledger and, when it
  holds a count, its write with `chainFailures: null`, before the
  `issue.released` record (AC-2). `readLedger` comes from the existing
  module of the escalation ledger, which is not changed.
- `tools/scheduler/test/chain.test.ts`: the test of AC-4 for AC-1.
- `tools/scheduler/test/driver-2.test.ts`: the tests of AC-4 for AC-2.

The service loop (tools/scheduler/src/service/loop.ts) is not changed:
`#countFailure` keeps its early return for a claim that is gone.

All four files are under tools/scheduler/, a sensitive path, so the
implementation gets the security review as well as the ordinary review.

Tests that pin the changed behaviour, from searches of the scheduler's tests
for `chainFailures`, `initialChainState(` with a ledger, `writeLedger`, the
ledger directory and `spec 006`: none holds an assertion this change makes
false. The test of chain.test.ts that seeds a ledger written before C7
expects `chainFailures: null`, which stays true; the test "a seeded ledger
carries counts into a new chain" seeds `chainFailures: null` and compares
`ledgerOf` of the state with that ledger, which stays equal; the state
variants of the transition table that carry a count are built directly, not
from a ledger; and the e2e tests that expect no ledger file after a chain
that ends `done` with no failure (tools/scheduler/test/e2e-10.test.ts,
tools/scheduler/test/e2e-11.test.ts) stay true, since AC-2 creates no file.

The escalation ledger is an existing persistent data store; this spec adds
no store, moves none and changes no classification (it clears a value that
the ledger already holds), so the recovery catalog is not changed.

## 5. Verification

- The tests of AC-4 run in `pnpm test`, so CI's required `test` check
  carries them.
- The implement stage runs the two new tests on `main` before its change
  and reports in the pull request's description that the AC-1 test fails on
  `chainFailures` and the AC-2 test fails on the ledger's `chainFailures`,
  with the no-ledger case passing; the review reads that as a claim, and the
  tests themselves hold AC-1 and AC-2.
- The review checks, by reading the list of changed files it is handed,
  that the pull request changes only the four files of section 4, and, by
  reading `tools/scheduler/src/chain/driver.ts` at the head, that the ledger
  write of AC-2 sits on the `done` path before the `issue.released` record
  and the claim's removal, and that the abandonment path is as it was.

## 6. Open decisions

None.
