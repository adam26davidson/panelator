# 319. Explain the December 5 fast ticks and measure the pending-drive request cost

Status: written 2026-12-19 for issue #685. Adds incident evidence and integration coverage; amends no earlier criterion. The production wake policy is already specified by [199-drive-end-wakes-only-for-a-waiting-answer](../199-drive-end-wakes-only-for-a-waiting-answer/spec.md) and implemented on main.
Class: bug
Domain: backend
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md) sections 7 (measurement), 8 (immediate response to a Telegram reply) and 10 (a small bug hangs directly from the top design); [spec 199](../199-drive-end-wakes-only-for-a-waiting-answer/spec.md) AC-1–AC-6 (normal polling when no answer waits, immediate slot handoff when one does).

## 1. Goal

Close the investigation of the fast scheduler ticks on 2026-12-05 with the actual waiting claims, the deployed wake path and a reproducible measurement of requests in representative ticks. Preserve spec 199's existing fix, rather than implement it again or add a new scheduling policy.

The spec-stage investigation is recorded in [investigation.md](investigation.md). It identifies the same unconditional drive-end wake that issue #418 and PR #822 later fixed. The remaining implementation work is real-driver integration coverage and fixture request accounting: spec 199's cadence test uses an immediate-return fake drive, so it does not exercise the pending-check transition and its HTTP requests together with the loop.

## 2. Out of scope

- Changing production scheduler code, the poll interval, slot policy, waiting/postponement thresholds, answer priority or Telegram acknowledgement semantics.
- Replacing spec 199's fix, imposing a new per-chain polling floor, or suppressing legitimate Telegram-answer and stop wakes.
- New runtime instrumentation, API caching, rate-limit policy, dashboards, service-log formats or schema changes.
- Claiming an exact historical HTTP total or rate-limit debit without historical request records. A check transition is not a request trace; pagination, other tick work and concurrent chains can add requests.
- Diagnosing the separate roughly two-minute cadence after 15:33Z, or every long gap within the cited spans. The investigation must show those gaps rather than describe the entire span as uninterrupted fast polling.
- Requiring access to the live service, credentials, Telegram or GitHub in tests or review; restarting or otherwise manipulating the running scheduler.

## 3. Acceptance criteria

- AC-1. **The incident has a bounded, evidence-backed explanation.** Given the source history and the service-log observations preserved in investigation.md, when the implementation completes the report, then it retains the UTC window definitions, tick and waiting-check counts, representative tick/transition sequences and boundary events identifying issues #271, #272 and #431. It explains the complete causal path: pending verification yields a short wait; the driver returns without a future postponedUntil; the held claim is eligible on a later tick; the old drive-finally unconditionally wakes when Telegram is attached; run skips or interrupts its sleep. It explains why resumed held claims need not appear in claimed or released. It identifies PR #822, merged 2026-12-09, as the already-landed remedy and shows that both December 5 restart revisions still contained the old wake. It distinguishes this source-and-log-supported cause from a directly observed wake record, which the old log did not contain, and does not invent Telegram confirmations or exact HTTP totals. The report calls out the normal-cadence interruptions and the claim of issue #433 inside the third span, correcting the issue body's overgeneralization without changing its evidence.

- AC-2. **Real pending drives retain normal cadence.** Given temporary repositories and state, Telegram attached without incoming updates, no paused/answered records, a required check reported in progress and a held verify claim with a real PR head, when Scheduler.run uses the real driveChain and machine and executes at least two controlled poll intervals, then each pending claim is verified once per tick, remains held in verify with no future postponedUntil, and its drive's completion requests no wake. The loop sleeps poll_interval_s * 1000 between those ticks. Cover both one pending claim plus a gated active chain in two slots, and two pending claims in two slots. A fresh Scheduler instance resuming the saved pending claims has the same behavior, so restart does not depend on retaining an in-memory flag. The test observes the actual pending transition and HTTP check read, not a stub that returns a claim unchanged. The non-pending companion may use a gated stub. Assertions cover completions both before the loop can sleep and while a controlled sleep is pending, without depending on which scheduling interleaving is faster on the host. A bounded tick guard stops a regression of the former wake loop; the assertions still fail if the old unconditional wake is restored.

- AC-3. Amended by [343-tick-cost-does-not-grow-with-open-issues](../343-tick-cost-does-not-grow-with-open-issues/spec.md) AC-1: the measured shortlist listing makes no timeline request. **Request cost is measured, not inferred from a method-call count.** Given the real GitHubClient over the recording mock fetch, when the AC-2 scenarios run and all pending-check drives belonging to a measured tick settle, then tests assert the HTTP request counts grouped by method and endpoint, their total, and the per-pending-claim check-runs count for each tick. Startup/setup requests are separated from measured ticks, and requests that finish after tick returns are included. Also measure a tick with one held pending chain and a spare slot, with no paused records and one ineligible listed issue, to exercise the shortlist listing, GraphQL completeness check and timeline read without claiming new work. Fixtures are single-page with no retries and state those assumptions; unmatched requests and unexpected tick/drive errors fail the test. The tests hold explicit expected counts and endpoint groups, rather than merely print a count or derive the expected total from the same calls under test. The report gains a table matching those assertions, distinguishes current-code fixture measurements from December 5 source-derived lower bounds, and explains that a full shortlist read is conditional, not a cost every tick necessarily incurs. It states what is not counted, including git transport, other processes' calls and GitHub's rate-limit point accounting. Exact historical request totals remain explicitly unknown.

## 4. Interfaces and files

- `tools/scheduler/test/loop-20261205-incident.test.ts` (new): AC-2 and AC-3 real-driver loop integration, controlled sleep/drive gates, fresh-instance resume, mock HTTP request accounting and bounded failure guard. Reuse existing harnesses without changing their behavior; local helpers can live in this test file.
- `tools/scheduler/test/fixtures/tick-20261205/` (only if needed): sanitized, bounded inputs for the new integration test or expected request groups (AC-2, AC-3); never live tokens, message bodies or a dependency on the operator's state directory.
- `specs/319-december-5-fast-tick-investigation/investigation.md`: retained incident evidence and the measured request table (AC-1, AC-3).

Production tools/scheduler/src/service/loop.ts, tools/scheduler/src/chain/driver.ts, tools/scheduler/src/chain/machine.ts, tools/scheduler/src/github/client.ts and tools/scheduler/src/telegram/answers.ts are read-only for this implementation. Existing tools/scheduler/test/helpers/loop-harness.ts, tools/scheduler/test/helpers/driver-harness.ts, tools/scheduler/test/helpers/mock-github.ts and tools/scheduler/test/helpers/fake-telegram.ts supply the reusable setup; they are not implementation scope.

Test searches for loop imports, wake assertions, pending verification and mock HTTP recording found tools/scheduler/test/loop-wake-on-drive-end.test.ts (spec 199's stub-based regression and waiting-answer handoff), tools/scheduler/test/loop-2.test.ts (Telegram confirmation and watchdog wakes), tools/scheduler/test/loop-8.test.ts (clock/suspend behavior), and tools/scheduler/test/driver-2.test.ts (pending verification through driveChain). None of their assertions becomes false or needs modification: the new test adds integration and request-accounting assertions without amending their behavior or any earlier criterion.

## 5. Verification

- CI's required test check runs the new test through the repository suite. It asserts the real pending transition, no drive-completion wake, controlled interval sleeps, held-claim persistence, restart equivalence and exact mock request groups/totals for AC-2 and AC-3. Tests use only temporary repositories/state and local mocks, and wait on named state or explicit gates rather than fixed elapsed sleeps.
- Existing spec 199 waiting-answer handoff tests and the Telegram watchdog/confirmation tests remain in the suite, protecting legitimate immediate wakes while the incident coverage is added.
- The implement stage runs the new test file during development and the repository-prescribed pnpm test:affected before completion. It may temporarily restore the old unconditional drive-end wake locally to demonstrate the new test fails, reverting that mutation before committing. Such a demonstration is supplementary; acceptance rests on the committed assertions and required check, not a report of a command alone.
- Review reads investigation.md, the new test and its fixture definitions, the supplied diff/path list and required-check conclusions. It checks that the measured endpoint table matches explicit test expectations, historical observations are not presented as measured HTTP totals, and no production scheduling or Telegram behavior changes. Review runs no commands and needs no access to the live log.

## 6. Open decisions

None.
