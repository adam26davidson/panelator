# 352. A refused merge keeps approvals of the unchanged head

Status: written for issue #842 from the delivery-system design. Specs derived
from that design need no maintainer approval (design section 11). Amends
[024-rebase-respects-merged-main](../024-rebase-respects-merged-main/spec.md)
AC-3 and [169-stage-timeout-retried-before-it-counts](../169-stage-timeout-retried-before-it-counts/spec.md)
AC-6 through AC-2 to AC-4 here;
[006-no-human-stops](../006-no-human-stops/spec.md) section 4 through AC-2 to
AC-4; [026-event-store](../026-event-store/spec.md) AC-2 through AC-6; and
[028-reflection-agents](../028-reflection-agents/spec.md) AC-5 through AC-7.
These specs are built; the marks are plain and this spec's build carries out
the amendments. No review criterion or requirement for both approvals changes.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 4 (bounded autonomous recovery), 5 and 6.3 (independent review), 7
(raw events for reflection), and 10 (small bug work can hang from the top
design); [006-no-human-stops](../006-no-human-stops/spec.md) AC-9 (both reviews
must approve a sensitive diff); [097-verify-rebases-conflicting-pr](../097-verify-rebases-conflicting-pr/spec.md)
AC-2 (the actual rebase outcome distinguishes a new head from no movement).

## 1. Goal

A refused merge is not a request to approve the same commit again. Keep the
approvals that actually ran on the current PR head while recovering from a
merge refusal; re-verify and review a new head as before. If rebasing changes
nothing, poll for a reason to retry instead of making an immediate
merge–verify–review loop, and bound that wait and its refused attempts. Record
the refusal's cause where delivery reflection can read it.

On issue #420 / PR #824, the issue reports 35 review runs costing $20.61
while repeated merge refusals returned to green verify on the same head.
The current machine increments the conflict budget at every refusal and
unconditionally runs review after green verify; the driver's clean unmoved
rebase supplies no distinct outcome to the machine. Neither another review
nor pretending every refusal is a resolved conflict diagnoses that condition.

*(agent's call)* Keep this as one bug change, not a new merge policy. Use the
existing pending polling interval and six-hour running-time ceiling, and a
separate limit of two non-moving refusal recoveries per PR head. A GitHub
state change permits an attempt, not an approval. A real rebase or conflict
keeps the existing conflict path and its 20-round budget. The new small limit
is not a reduction of the real-conflict budget.

## 2. Out of scope

- Required checks, scope and firmware gates, sensitive-path selection, review
  criteria and instructions, reviewer independence, and the requirement that
  both reviews approve a sensitive diff without findings.
- GitHub branch protection, merge method, App permissions, or forcing a merge
  when GitHub refuses it. C2's last head check and SHA-constrained merge stay.
- Changing actual conflict resolution, MAX_CONFLICT_ROUNDS, fix-loop bounds,
  or the rescue / re-plan / spec-revision ladder.
- Reusing approvals across different heads, different PRs, review findings,
  or a fix stage; making a re-review record an approval without a review run.
- A new configurable parameter, metric, standing agent, console screen, or
  historical backfill. The next reflection's cost and duplicate-review
  observations are rollout diagnostics, not a new metric or a promise that
  every issue's review cost is below half of its total.

## 3. Acceptance criteria

- AC-1. Amended by [403-verified-head-contains-main](../403-verified-head-contains-main/spec.md) AC-1: the merge step reached this way sends its request only when the head contains `origin/main`'s head, and otherwise updates the branch, after which verify and the required reviews run on the new head. **Approvals belong to a PR and a head, not a loop iteration.** Given
  review has approved PR P on head H, when the normal review completes (and,
  for a sensitive diff, the following security review also approves without
  findings), then the chain retains explicit completed-approval evidence
  bound to P and H. A normal approval alone on a sensitive diff cannot stand
  for the pair; the existing security-pass routing flag is not completed
  evidence. Given a later refusal recovery verifies the same P and H green
  with all existing gates satisfied and the required approval coverage still
  present, then it goes to merge or the AC-3 wait without running either
  review again. Main moving alone does not discard approvals of H, but never
  exempts the PR from verify's gates. Given sensitivity is re-evaluated and
  the cached coverage is insufficient, then the existing required review
  sequence runs, rather than manufacturing a security approval.

- AC-2. Amended by [504-resume-merges-main-into-merge-holding-branch](../504-resume-merges-main-into-merge-holding-branch/spec.md) AC-1: for a branch holding a merge of main that lacks origin/main's head, the operation merges origin/main in, so the head moves and takes the moving path. Amended by [387-draft-pr-ready-before-merge](../387-draft-pr-ready-before-merge/spec.md) AC-3: a draft refusal is repaired immediately instead of entering rebase recovery. **The rebase outcome, not the action's name, decides the route.**
  Given a not_mergeable result, when recovery runs the existing rebase/push
  operation, then the machine receives its actual outcome, including the
  head before and after and the origin/main SHA used. Given a clean rebase
  moves the head, then it is pushed and bound as today, approval evidence is
  invalidated, and verify followed by the required fresh reviews runs on the
  new head. The existing conflict-round accounting for this moving path is
  unchanged. Given the rebase conflicts, then the existing rebase_conflict
  event, conflict fix, inputs, and budget apply unchanged. Given a clean
  rebase does not move the head, then it pushes nothing, preserves the
  approvals of that head, does not spend a conflict round or fix, and enters
  AC-3/AC-4 rather than immediately starting another review. The driver must
  not continue with a stale verify/merge action after an outcome requires a
  different route. This amends only spec 024 AC-3's and spec 169 AC-6's
  treatment of a refused merge with no moving rebase; their real-conflict
  rules are unchanged.

- AC-3. Amended by [387-draft-pr-ready-before-merge](../387-draft-pr-ready-before-merge/spec.md) AC-3: draft status is repaired without entering the unchanged-observation wait. **An unchanged refusal waits for a changed observation.** Given the
  head and origin/main remain unchanged after AC-2's non-moving recovery,
  when the chain resumes, then it polls GitHub and freshly fetched
  origin/main at most once per PENDING_WAIT_S (currently 60 seconds), returning
  a waiting step between polls as pending verify does. With the same head,
  main SHA and mergeable_state as the last refusal, it makes no merge PUT,
  performs no repeated rebase, and starts no review. A change of head takes
  AC-5 first. A change of main runs the existing rebase and verify gates;
  a change of mergeable_state permits a retry through verify's existing gates
  on the unchanged head. A permitted retry uses AC-1's approvals only if they
  still match; a still-unmergeable PR can instead produce a fresh refusal
  without a PUT. A change in the nullable mergeable boolean alone does not
  defeat the unchanged mergeable_state wait. Each allowed attempt consumes
  the changed observation so it cannot authorize attempts on every tick.
  Already-merged PR detection still finishes the chain without another PUT.
  This is the replacement for spec 006 section 4's unconditional
  not-mergeable-to-verify loop on this non-moving path.

- AC-4. Amended by [547-block-ends-merge-refusal-episode](../547-block-ends-merge-refusal-episode/spec.md) AC-1: entering a block, or resuming from one, ends the episode as a fix does, so a later refusal of the same head starts a new one. Amended by [387-draft-pr-ready-before-merge](../387-draft-pr-ready-before-merge/spec.md) AC-5: draft-only recovery bypasses these bounds and inability to make ready raises a capability question instead of a fix. **No-progress merge recovery has a small count bound and a time
  bound.** Given clean refusal recoveries do not move the same PR head,
  when the second such recovery occurs, then the chain escalates through
  the existing stuck-fix recovery ladder with the refusal details as input,
  rather than allowing 20 repetitions. The first non-moving recovery counts
  as one; polling unchanged observations counts nothing. Changes of main or
  GitHub mergeable_state alone do not replenish the count or restart its
  clock. Given no change ever authorizes a second attempt, then after
  VERIFY_PENDING_MAX_H (currently six) hours of scheduler running time since
  the first non-moving recovery, the chain takes the same stuck-fix path;
  known downtime is excluded as for pending verify. It does not re-run CI or
  ask the pending-required-check question for a merge refusal. Given a new
  head or a new PR starts, the no-progress episode resets; entering the
  investigating fix ends this episode and invalidates its approvals. The
  existing ladder bounds repeated unsuccessful fixes. Named constants and
  tests pin the new refusal limit at 2 and the reuse of the pending interval
  and ceiling. No new setting can weaken the limits.

- AC-5. Amended by [482-broken-stack-restores-approved-head](../482-broken-stack-restores-approved-head/spec.md) AC-5: when the scheduler undoes a stacked head, the claim binds the approved head again with the approvals kept for that pull request and head, and no review finding or failed check on the stacked head sends it to a fix. **Head movement and other work cannot inherit stale approvals.**
  Given the head moves, whether by rebase, an external push, or a stage's
  result, when the scheduler binds or observes that head, then it invalidates
  the previous completed approvals before selecting the next action. Verify
  and all required reviews must approve the new head before merge. Given
  either review returns findings or requests changes, or any fix stage is
  entered, then cached refusal-recovery approvals are invalidated even if a
  later fix returns the head unchanged; both reviews on a sensitive diff run
  fresh as spec 006 AC-9 requires. Given a different PR/track is started,
  parked work is restored, or work is discarded, then approvals cannot leak
  from the old active PR. At every attempted merge, C2 still compares GitHub's
  current head to the verified/reviewed head and passes that SHA to
  mergePullRequest; a mismatch causes verify, never a PUT of the new head
  using old approvals. A return to a formerly approved SHA after observed
  movement does not resurrect invalidated evidence.

- AC-6. Amended by [387-draft-pr-ready-before-merge](../387-draft-pr-ready-before-merge/spec.md) AC-6: the draft-message refusal event is retained at most once per PR and preemptive draft repair emits no refusal event. **Each refusal is a raw event, not just history.** Given the merge
  step refuses because GitHub reports mergeable false, or mergePullRequest
  returns merged false (including its handled HTTP refusal), when it takes
  the recovery path, then the scheduler records merge.refused through the
  existing event writer. The envelope carries issue and at; the payload
  requires pr, head_sha, main_sha, mergeable (boolean or null),
  mergeable_state (string), and message (the exact mergePullRequest message,
  or null when no merge PUT was made). main_sha is the freshly fetched
  origin/main SHA associated with the observation, not an old startup SHA.
  A source field distinguishes the PR precheck from the merge API. The
  event is recorded before recovery can overwrite its detail; claim history
  also keeps a human-readable refusal reason. Given unchanged wait polls,
  then they emit no new refusal events; given another authorized attempt is
  refused, then it emits another. Head mismatches, successful merges and
  already-merged observations are not refusals. The event-kind registry and
  event schema admit and validate this payload; malformed payloads are
  rejected. Historical events stay unchanged. This adds a kind to spec 026
  AC-2 without changing its single-writer contract.

- AC-7. **Reflection can diagnose an issue still waiting on merge.** Given
  an issue has a merge.refused event in the reflection period, when the
  scheduler builds reflection input, then that issue qualifies for the
  existing ordered, complete issues list even if it has no merge, pause,
  block or abandonment yet. Its timeline includes merge_refusals with each
  refusal's time and complete AC-6 payload, and review entries retain pr
  and head_sha from review.result so repeated pairs can be grouped by head.
  Older review events without these fields produce nulls, never inferred
  SHAs. Given no refusals, then merge_refusals is empty and all earlier
  timeline fields and cost calculation remain unchanged. This amends spec
  028 AC-5; the data comes from stored events, not new GitHub calls or claim
  history parsing.

- AC-8. Amended by [387-draft-pr-ready-before-merge](../387-draft-pr-ready-before-merge/spec.md) AC-4: a persisted draft-only refusal episode is repaired before its old rebase or poll deadline while other refusal episodes retain their restart behaviour. **Restart and regression coverage.** Given a claim is saved during
  completed review or an AC-3 wait, when it is loaded after restart, then
  its keyed approvals, refusal count, original running-time window and last
  retry observation round-trip, and the wait does not become an immediate
  retry or a new review. Given an older claim lacks the new evidence, then
  normalization supplies empty evidence and no invented approval. An old
  merge-stage claim keeps its existing C2-constrained merge behaviour; if
  that merge is refused, absent approval evidence causes verify and the
  required review sequence once before the new caching path can reuse
  approvals. Tests cover a
  non-sensitive approval and a sensitive pair through an unmoved rebase;
  missing security approval; a moving rebase and external head movement;
  unchanged polls, main and mergeable_state changes; both bounds and
  downtime; stale evidence after a finding/fix or PR change; both refusal
  event sources and schema validation; claim round-trip and old claims;
  and AC-7's active refused issue and old review records. A recorded chain
  produces merge.refused and is counted by the existing every-event-kind
  check, without exempting the new kind from coverage.

## 4. Interfaces and files

Implementation may change or add only the following scheduler surfaces and
the tests/helpers listed for them. The scheduler files are sensitive; listing
them does not permit changes to sensitive-path selection, review policy or
protected decisions.

- `tools/scheduler/src/chain/machine.ts`: keyed completed approvals,
  refusal/rebase outcomes, wait, bounds, invalidation and normalization
  (AC-1 to AC-5, AC-8).
- `tools/scheduler/src/chain/types.ts`: approval and refusal-recovery state
  and events/action contracts, with explicit moved/unmoved rebase outcomes
  (AC-1 to AC-5, AC-8).
- `tools/scheduler/src/chain/driver.ts`: fresh observations, actual rebase
  outcomes, paced pending steps, unchanged C2 check and SHA merge argument,
  event production and downtime accounting (AC-1 to AC-6, AC-8).
- `schemas/scheduler/claim.json`: optional backward-compatible persisted
  approval and recovery fields, including any stored pending outcome (AC-8).
- `tools/scheduler/src/events/kinds.ts` and
  `schemas/scheduler/event.json`: merge.refused registration and strict
  payload validation (AC-6).
- `tools/scheduler/src/reflection/input.ts`: refused-issue qualification,
  refusal timeline and review PR/head fields (AC-7).
- `tools/scheduler/test/chain.test.ts`: update the existing not-mergeable
  routes and the 20-refusal termination assertion, add the moved/unmoved,
  approval coverage, invalidation, wait and bound cases, and extend the
  every-event-in-every-stage matrix for new outcomes (AC-1 to AC-5, AC-8).
  Its real-conflict 20-round tests remain in force.
- `tools/scheduler/test/driver-2.test.ts`: extend the C2 moved-head and
  verify-sensitivity assertions for explicit invalidation (AC-5).
- `tools/scheduler/test/driver-merge-refusal.test.ts`: new real repo-pair /
  mocked GitHub driver regressions for pacing, fetched main, moving and
  unmoved rebase outcomes, preserved sensitive approvals, bounds, event
  payloads and restarts (AC-1 to AC-6, AC-8).
- `tools/scheduler/test/schema.test.ts` and
  `tools/scheduler/test/state.test.ts`: old/new claim validation and
  round-trip evidence, recovery state and pending outcomes (AC-8).
- `tools/scheduler/test/events.test.ts`: new kind/payload acceptance and
  rejection, registry/schema agreement and indexed event contents (AC-6).
- `tools/scheduler/test/reflection.test.ts`: active refused-issue inclusion,
  complete refusal reasons, head-groupable reviews and old-event defaults
  (AC-7).
- `tools/scheduler/test/e2e-1.test.ts`: a recorded refused-then-merged chain
  that keeps approvals on its unchanged head (AC-8).
- `tools/scheduler/test/helpers/driver-harness.ts` and
  `tools/scheduler/test/helpers/e2e-routes.ts`: mocked main/mergeability
  changes and merge refusal responses for those tests (AC-6, AC-8).

The tests that pin the changed not_mergeable route and literal 20-refusal
limit are in chain.test.ts as listed above. Searches for the amended specs'
numbers and criteria, source imports, and refusal literals also found the
existing real-conflict and verify-missing-check tests; those behaviours are
unchanged. The every-event-kind test must continue to see every registered
kind in its recorded worlds; it needs no exemption or weaker assertion.

## 5. Verification

- CI's required test check runs the machine, driver, claim/schema, event,
  reflection and recorded-chain assertions of AC-8 through the root suite.
  Fake clocks and downtime records settle the time bound without sleeping
  for six hours; mocked API calls settle no-duplicate-PUT/no-review claims.
- The implement stage runs the changed individual tests while developing
  and the repository-prescribed final test command, reporting its observed
  output. No acceptance criterion rests only on that report.
- Review reads the diff and tests to judge that C2, required checks, sensitive
  selection, both-approval requirements and real-conflict handling remain,
  and that only section 4's implementation paths changed. Review reads the
  required check's conclusion; it is not asked to run commands.
- After deployment, delivery reflection reads AC-7's events to check the
  issue's rollout targets: no more than two review pairs on one head, and no
  issue spending over half its total cost on reviews because merge refusals
  made it re-approve unchanged work. These are observational
  diagnostics: a repeat becomes a finding, not a reason to skip a review or
  checks. Unit and recorded-chain tests, not a live reflection run, carry
  this change's merge acceptance.

## 6. Open decisions

None.
