# 477. The prepared stage's current state survives result-check errors and session-limit cuts

Status: written 2026-12-26 from the delivery-system design for issue #1384;
specs derived from that design need no maintainer approval (design section 11).
Class: bug. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (keeping the full record and retrying an issue's work), section 8
(bounded subscription spend) and section 10 (small bug specs may hang directly
off a top design);
[011-asking-stage-keeps-its-work](../011-asking-stage-keeps-its-work/spec.md)
AC-2 (preparation advances a hold to the local commits added above it);
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-5 (a session-limit cut keeps the session on the claim); and
[284-dropped-work-and-earlier-answers-reach-the-next-run](../284-dropped-work-and-earlier-answers-reach-the-next-run/spec.md)
AC-1 (cleanup records what it drops). No earlier criterion is amended or
superseded: this spec adds combined regression coverage of those obligations.

## 1. Goal

Pin the state handoff between worktree preparation and the rest of a stage
run. Preparation can replace `claim.state` when it advances a hold. Everything
after preparation must use the current state, not the object the stage captured
before preparation: a completed run's checkpoint must preserve the prepared
hold and dropped-work record, and a postponed cut run must keep its session on
the state from which `step` makes its transition.

The production fix is already on main at writing. In
`tools/scheduler/src/chain/driver.ts`, `runAgentStageBody` refreshes its local
`state` from `claim.state` after `syncWorktree` and `pushHeldForPlan`;
`keepCommits`, used by transient rejection, also reads and updates
`claim.state` directly. The later checkpoint, `keepCut` and the setting and
clearing of `fallbackWrongKind` consequently use the current state. This build
adds the two combined regressions still missing, not another production fix.

The existing tests separately cover dropped-work recording, hold advancement,
remote divergence and session cuts. They do not combine preparation that
advances a hold and drops the divergent remote branch with either a successful
run whose result check throws or a cut run whose postponement persists the
session. A preparation failure, an unchanged held head, or only an in-memory
assertion would miss the original defect.

## 2. Out of scope

- Changes to production code, the state machine, claim or ledger schemas,
  service failure accounting, or worktree synchronization policy.
- New rules for held work, dropped-work retention, quota routing, session
  resumption, transient commit retention or `fallbackWrongKind`.
- Additional combinations for holds restored from origin, lost holds or holds
  pushed to a bound PR. The two regressions here exercise the state replacement
  through an advanced hold, as issue #1384 requests.
- A live service incident search, live GitHub access from a test, or a scheduler
  crash test. The persistence boundary can be exercised with local repositories
  and mocked GitHub responses.

## 3. Acceptance criteria

- AC-1. **Both regressions actually advance the hold and drop the remote.**
  Given a local test repository with base commit B on main, a recorded hold at
  K containing work not on main, the local chain branch at A strictly descended
  from K, and the same branch on the fake origin at R descended from B but
  divergent from A, with no PR bound to the claim, when each regression invokes
  the real driver `step`, then preparation advances that branch's hold from K
  to A and drops R before the scripted stage runs. Each test asserts the
  `held-work-advanced` record with K and A, the `stale-branch-dropped` record
  with R's branch and held head A, the absence of that branch on the fake
  origin after preparation, and the stage's starting HEAD A. R has a non-empty
  patch and an open stale PR returned by the mock, so cleanup must record an
  entry with R's head, that PR number, the saved patch path and the drop time.
  The tests use the real preparation and claim/ledger persistence functions;
  they do not simulate replacement by assigning a fabricated post-preparation
  state or pre-populate the dropped-work entry. Shared setup may be local to
  the new test file.

- AC-2. **A result-check exception leaves the current state on disk.** Given
  AC-1's setup for an implement stage with a valid plan, when its scripted
  agent successfully returns a schema-valid implementation result naming A
  and a new PR, and the mocked lookup of that new PR throws during result
  checking, then `step` rejects and a fresh `readClaim` immediately afterward,
  without another step or a service-loop repair write, carries both the hold
  at A rather than K and the complete dropped-work entry for R. The persisted
  `stageRun` contains that successful implement result, proving the test
  reached the post-run checkpoint rather than failing during preparation.
  The test also asserts that exactly one agent run occurred, the new PR's
  lookup was reached, the stale PR was closed and its branch deleted, the
  saved patch exists and contains R's work, and the ledger's dropped-work
  entry equals the claim's. The error is injected only into the new result
  PR's lookup, not the stale PR's cleanup. The agent adds no further commits
  and does not recreate the remote branch, so A and the cleanup remain the
  prepared state the checkpoint must preserve.

- AC-3. **A session-limit cut survives the transition and claim write.** Given
  AC-1's setup with no prior resume session, a fixed clock before the limit's
  reset, and a Claude-quota test adapter and stage definition whose
  session-scope 429 is postponed to the reset without a fallback run, when
  the scripted run is cut and `step` returns waiting, then both its returned
  claim and a fresh `readClaim` carry the hold at A, the dropped-work entry for
  R and `resumeSession` with the actual run's harness, model, session id,
  worktree and `cut_run_id`. The test asserts the waiting stage, original
  stage in `resumeStage`, stated reset in `postponedUntil`, unchanged attempt
  and rescue counts, exactly one run, and the matching `quota-cut-kept` log
  record. It also compares the persisted dropped-work entry with the ledger
  and checks that the saved patch exists. The run leaves HEAD at A. A log
  record without the session on the persisted claim does not satisfy this
  criterion. This test ends at the persisted wait; the existing spec 260 tests
  already cover resumption after reset.

## 4. Interfaces and files

- `tools/scheduler/test/driver-prepared-state.test.ts`: new focused driver
  regressions for AC-1 through AC-3, with any shared setup and Claude-quota
  adapter local to this file. Reuse the existing repository-pair, scripted
  stage and mock-GitHub harnesses without modifying them. The file is picked
  up by the existing Vitest test-project include pattern, so no registration
  or configuration change is needed.

The implementation changes only that test file. The sensitive production
files tools/scheduler/src/chain/driver.ts and
tools/scheduler/src/service/loop.ts remain unchanged. The tests use temporary
claim, ledger, patch, run and quota files inside the existing suite-managed
fixture root, not a new persistent store or a change to an existing store's
classification.

Searches of repository test files for issue 1384, state replacement, the
hold-advancement log and imports of the driver, followed by reading the
relevant tests, found the nearest coverage in
tools/scheduler/test/driver-1.test.ts (spec 284 cleanup, spec 260 session cuts,
and spec 011/spec 268 held-work preparation) and
tools/scheduler/test/e2e-3.test.ts (dropped-work handoff across chains). Those
assertions remain true and need no edit; none exercises both combined cases
required here. No earlier spec is marked and no existing source file changes.

## 5. Verification

- The implement stage runs the new test file with
  `pnpm exec vitest run --project tests tools/scheduler/test/driver-prepared-state.test.ts`
  while developing it, and runs the repository-required `pnpm test:affected`
  when finished. CI's required `test` check runs the whole suite for this
  non-documentation implementation PR, including both new regressions and
  the existing held-work, dropped-work, transient and quota tests.
- By reading the new tests and their fixture topology, the review checks that
  K, A and R are distinct, the hold really advances in production preparation,
  the origin really loses its divergent branch, and both agents start at A.
  A test that keeps the hold at K or records only a remote drop cannot replace
  these cases.
- By reading the tests and driver, the review checks that AC-2's exception
  follows the successful-run checkpoint and that its assertions reload disk
  before any transition can repair it; AC-3's assertions reload disk after
  the waiting transition. The two cases must detect loss of the prepared hold
  or dropped-work entry, and loss of the cut session, respectively, if the
  old pre-preparation state is used again. The landed fix means these tests
  are expected to pass on the current production implementation; no claim
  that they fail on current main is required.
- The review checks the supplied changed-file list and diff for a test-only
  implementation, and reads the conclusions of the required checks. It runs
  no command and needs no live service or hardware evidence.

## 6. Open decisions

None.
