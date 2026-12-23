# 387. A chain's draft PR is made ready, not polled or rescued

Status: written for issue #1515 from the delivery-system design; no maintainer
approval is needed for this bug spec (design section 11). Amends
[352-unchanged-head-merge-refusals](../352-unchanged-head-merge-refusals/spec.md)
AC-2 and AC-3 via AC-3 here, AC-4 via AC-5 here, AC-6 via AC-6 here, and
AC-8 via AC-4 here. Spec 352 is built; this spec's implementation carries out
the amendments. No approval requirement or merge gate changes.
Class: bug
Domain: backend
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 3 (capability questions), 4 (autonomous recovery), 5 and 6.3
(independent reviews), and 7 (raw operational evidence).

## 1. Goal

Clear the draft flag on the active chain's own PR with the scheduler's App
installation token. Verify does this where it reads the PR: on a green check
result, before a review or a merge is chosen, and for a required check with
no run (AC-2). Merge does it before merging or immediately after GitHub's
draft refusal. Draft
status alone starts no refusal wait, rebase, fix, rescue or extra review.

### Confirmed origin of PR #1470's draft state

The issue's inference that the rescue merely cleared draft status is supported
by the PR timeline. Its description of when the draft was opened needs a
narrow correction: the initial spec run opened it **before** the answer; the
resumed run **left** it draft.

- Run `1385-spec-1-20261221T051300-fallback`, in its recorded tool call in
  `events.jsonl` line 2198, explicitly ran `gh pr create --draft --base main
  --head spec-1385` for an investigation checkpoint before asking the
  capability question. GitHub dates PR #1470's creation to
  2026-12-21T05:15:28Z; question comment #7902388744 followed at 05:16:49Z.
- The answer was relayed on issue #1385 at 22:19:43Z (comment #7928529161).
  Run `1385-spec-1-20261221T222005` committed the completed spec, pushed it,
  and used `gh pr edit 1470` to update title and body (recorded tool call,
  `events.jsonl` line 298). It did not issue `gh pr ready`; its result bound
  PR #1470 at `fb5ae1b2813ab9c990a2b3687f76ba3270d90f75`.
- GitHub's timeline has the App's `ready_for_review` event at
  2026-12-22T05:40:08Z, during the reported rescue, followed by merge at
  05:41:33Z. The last head push was at 23:36:58Z the previous day, to
  `c1eeeac8e9885a363d6ceee9f3180881f7b9590e`; no intervening commit was needed.

These are historical observations from the run records and GitHub, not a
maintainer decision or a requirement to access those old host files in tests.
The failure crossed a question/answer boundary, so prevention must cover both
fresh work and resumed work, not only the first PR creation instruction.

*(agent's call)* This is a reversible readiness repair within existing merge
policy, not a large architectural decision. Use GitHub's supported ready-for-
review operation and the existing capability-question route; add no setting,
new credential, event kind or alternative merge mode.

## 2. Out of scope

- Changing required checks, scope gates, firmware gates, sensitive-path
  selection, review criteria, reviewer independence, or either required
  approval. Ready-for-review is not an approval.
- Changing branch protection, squash merge, the last head comparison, the
  SHA-constrained merge request, or the real-conflict recovery policy.
- Marking an unrelated, parked, closed or already-merged PR ready; changing
  repository access or App permissions automatically; using a personal token.
- Automatically merging a checkpoint while its chain is waiting for an answer,
  editing PR content to repair readiness, or historical event backfill.
- Changes to the bounds and handling of non-draft merge refusals in spec 352.

## 3. Acceptance criteria

- AC-1. **Every writing stage forbids draft PRs.** Given a spec, design,
  implement or fix stage is doing work, when its initial or resumed work
  prompt is supplied, then it says that the stage never opens or leaves its
  PR as a draft: create without the draft flag and, if its existing PR is
  draft, mark it ready before returning a completed result. The rule also
  covers investigation checkpoints before a question and work resumed after
  a maintainer answer or usage limit. A question may instead leave only
  committed/pushed work with no PR; it is not permission to create a draft.
  The four stage templates and the short work-mode reply/usage-limit resume
  prompts carry the rule. A read-only conversation turn remains read-only:
  it must not mutate GitHub or the worktree to enforce this instruction.

- AC-2. **Verify repairs readiness where it reads the PR, and reads it only
  on a green result or for a check with no run.** *(agent's call)* Given the
  chain has an active, bound PR, when verify's check result is green, then
  before it returns that result, so before a review or a merge is chosen, it
  reads that PR once. If the PR is open and draft, it marks that same PR
  ready with the App installation token, confirms readiness from the
  operation's own result, and returns the green result in that drive. Given
  the result is pending and a required check has no run, then verify takes
  the draft flag from the one PR read spec 097 AC-1 already makes there,
  with no second read, repairs a draft PR in the same way, and continues
  spec 097's handling unchanged: a conflict is still rebased, and otherwise
  the wait goes on. Given the result is pending and every required check has
  a run, or the firmware board gate holds it, or the result is failed, then
  verify makes no PR read (spec 097 AC-4 stands as written) and no ready
  operation. A draft PR whose checks are failing therefore goes to its fix
  still draft: the fix's prompt has it mark the PR ready (AC-1), and what a
  fix leaves is repaired by the green verify that precedes every review and
  merge, or by the merge step (AC-3). Verify does not interpret draft status
  as a conflict or a pending check, start a refusal episode, or launch a fix
  for it. A PR that is not draft, or that the read shows merged or closed,
  gets no ready operation. The action is limited to the claim's active PR,
  with its expected repository/base/head branch identity; it never searches
  for other PRs to convert. A ready operation that fails takes AC-5; a PR
  read that fails keeps verify's existing handling of a failed read.
  Reason for the narrowing: a read in every verify would contradict spec 097
  AC-4 and add a request to every tick of a pending verify, which spec 319's
  test pins, and draft status cannot matter before the checks are green,
  because nothing is reviewed or merged until then.

- AC-3. **Merge repairs readiness and retries immediately, once.** Given
  verify and the required reviews have authorized head H of PR P, when merge
  observes P draft, or the merge API returns the GitHub refusal message
  `Pull Request is still a draft` (whether a normal merged-false response or
  the client's handled HTTP refusal), then it marks P ready and retries the
  normal merge in the same drive, without a refusal recovery transition,
  rebase, poll, check rerun, fix or extra review solely for being draft.
  The API-refusal case works even when the preceding PR read said non-draft.
  Message recognition is specific to GitHub's draft refusal (allowing
  insignificant case/whitespace/terminal punctuation), not a broad search
  for the word draft. The driver allows at most one readiness-repair cycle
  and one ensuing merge attempt in this merge invocation: a fresh read that
  still says draft or a retry refused for draft takes AC-5, never a loop.
  If the retry instead refuses for another reason, its fresh observation
  enters unchanged spec 352 recovery; draft repair does not mask that cause.

- AC-4. **Readiness cannot authorize another head or inherit an old wait.**
  Given readiness repair or a resumed claim, when it continues, then the
  existing head-bound checks and approvals remain authoritative. Before any
  post-repair merge request the scheduler freshly reads the PR, detects an
  already-merged PR without another PUT, and compares its current head with
  H; a moved head is bound and verified/reviewed normally, never merged on
  H's approvals. Every merge PUT still uses the approved head SHA and squash
  method. Clearing draft alone changes no commit and invalidates no valid
  approvals; it never invents missing normal or security approval evidence.
  Given a persisted spec-352 refusal episode whose recorded reason is the
  draft message, when the next drive resumes it, then it handles readiness
  before its old recovery rebase, next-poll deadline or six-hour ceiling,
  clears that draft-only refusal episode, and re-enters ordinary verify and
  the required review/merge route. It emits no `refusal_poll`
  for that draft episode and spends no fix/rescue/conflict budget. Older
  non-draft refusal waits and their persisted evidence keep their behaviour.

  **Reviews after a cleared episode or an answered question.** *(agent's
  call)* This spec adds no reuse of approvals. Spec 352 AC-1's rule and its
  condition stay as built: a green verify goes to merge without reviews only
  while a refusal episode is recorded and the approvals cover the active PR,
  head and sensitivity. So on the two routes that reach a green verify with
  no episode recorded, the cleared draft-only episode above and the answered
  readiness question of AC-5, the required reviews run again on the unchanged
  head (both reviews on a sensitive diff), and their new approvals authorize
  the merge. The machine does not read the claim's earlier approvals record
  on these routes, and the claim gains no field or marker. Reason: both
  routes are rare (a claim already waiting on a draft refusal when this
  change is deployed, and a ready operation that failed), a repeated review
  costs about a dollar, and widening the reuse would change when reviews are
  skipped for every chain. The common routes repeat nothing: AC-2 repairs
  before the first review, and AC-3 repairs and merges inside the merge
  step, where the approvals already hold.

- AC-5. **Inability to make ready is a capability question now.** Given the
  ready operation is denied, fails to establish readiness, or merge still
  gives the draft refusal after AC-3's bounded repair, when the driver has
  that result, then it routes a capability question through the existing
  independent question check and pause mechanism, as a question asked by
  verify (also when the failure was met in the merge step), retaining the
  active PR and head. It starts no refusal/check wait and no fix
  or rescue for this readiness failure and spends no issue-failure bound.
  The question names the repository, PR, attempted operation and exact
  failure, and offers actions that resume work: the maintainer marks that
  PR ready, or restores the App's ability to mark it ready in this repository
  and replies that it is done. It does not propose disabling protection,
  widening installation scope, or supplying a personal token. An answer
  resumes verify, which rechecks actual readiness and all existing gates;
  the answer itself is not evidence that the operation succeeded. Ordinary
  failures to read GitHub and host outages keep existing transient handling,
  rather than being misreported as a draft refusal. No new capability is
  requested merely to implement or test this spec.

  **When the check does not send the question.** *(agent's call)* The rule
  above (no fix, no rescue, no bound spent) covers the scheduler's own
  routing up to the question check's verdict, and a `send` verdict with its
  pause and answer. When the check returns the readiness question as
  `decide_yourself`, or as an incomplete request, the existing route of
  every question asked by verify applies unchanged: the stuck-fix ladder
  starts a fix run with the question as its input, under that ladder's own
  bounds, as it does for the never-reported-check question. Reason: the
  check has then judged that the maintainer is not needed, verify has no
  agent of its own to decide anything, and the fix stage is the agent that
  can investigate with a shell. That fix ends the approvals of the head, as
  any fix does, and the verify after it applies AC-2 again. This needs no
  new route and no file beyond section 4's list.

- AC-6. **Draft repair does not produce repeated refusal evidence.** Given
  a real merge PUT refuses for draft, when it is diagnosed, then its first
  occurrence for P is retained as spec 352's `merge.refused` event with the
  original message, source and observation fields. Repeated draft results
  during repair, after a restart, or on later attempts for P do not append
  that same draft cause again: deduplication uses durable recorded evidence,
  not only process memory. The bounded failure is instead preserved in
  AC-5's question and claim history. Merely observing a draft before any
  merge PUT emits no merge-refused event. The history/log identifies the
  ready operation and its outcome. Non-draft refusals retain spec 352 AC-6's
  event contract; event kinds and payload schemas do not change. Thus there
  is at most one draft-message merge-refused event per PR, and no
  `refusal_poll` transition is caused by that draft refusal.

- AC-7. **Regressions exercise a full drive, races and restart.** Given mocked
  GitHub responses and real repo-pair driver tests, when the root suite runs,
  then tests cover: draft-at-verify with green checks and with a required
  check that has no run; a draft PR whose checks are failed, or pending with
  every required check having a run, with no PR read and no ready operation in
  that verify; non-draft no-op; draft-at-merge; draft API refusal in body and
  handled HTTP form; successful ready mutation and same-drive SHA-guarded
  merge without fix/review repetition; the reviews running again, both of them
  on a sensitive diff, after a cleared draft-only episode and after an
  answered readiness question (AC-4); the readiness question returned as
  `decide_yourself` going to the existing fix ladder (AC-5); head movement and
  already-merged races; ready denial/GraphQL errors/still-draft/repeated draft
  refusal; successful ready followed by a non-draft refusal; draft-refusal
  claim recovery before its old deadline and beyond its old ceiling; and
  durable event deduplication and capability pause/answer/restart. Assertions
  inspect call order, mutation variables, merge SHAs, stage runs, budgets,
  persisted claims, history and event-store contents, not only final stage
  names. Prompt assertions cover all four initial stage templates and both
  work-mode resume forms, while preserving the conversation turn's no-write
  rule. Existing non-draft refusal, conflict and head-approval tests remain in
  force.

## 4. Interfaces and files

Implementation may change or add these files only. All scheduler and agent
paths listed here are sensitive; listing them does not authorize any change
to review requirements or protected-decision enforcement.

- `tools/scheduler/src/github/types.ts`: expose the PR draft flag and the
  identity needed by the supported ready operation (AC-2, AC-3).
- `tools/scheduler/src/github/client.ts`: map draft status and implement
  ready-for-review using the existing authenticated Octokit client and
  GitHub's GraphQL markPullRequestReadyForReview mutation. Obtain the node
  identity from GitHub, not by constructing it from a PR number; check the
  operation's result and surface API/GraphQL errors (AC-2, AC-3, AC-5).
- `tools/scheduler/src/chain/driver.ts`: verify/merge readiness repair,
  post-repair head checks, bounded retry, legacy draft refusal interception,
  durable refusal-event deduplication and capability event production
  (AC-2 through AC-6).
- `tools/scheduler/src/chain/machine.ts` and
  `tools/scheduler/src/chain/types.ts`: typed readiness outcomes and routing
  to the existing capability question check/answer-to-verify path, and
  removal of draft-only refusal state (AC-4, AC-5). The rule for reusing
  approvals and the routes of a question that the check does not send are
  not changed. These outcomes need no new persisted claim field.
- `agents/stages/spec.md`, `agents/stages/design.md`,
  `agents/stages/implement.md` and `agents/stages/fix.md`: explicit no-draft
  instructions without altering scope, review or security rules (AC-1).
- `tools/scheduler/src/stages/prompt.ts`: the same instruction in short
  work-mode reply and usage-limit resume prompts, not a write instruction
  for read-only conversation turns (AC-1).
- `tools/scheduler/test/client.test.ts`: update its exact PR-mapping
  assertion for draft metadata; add draft true/false mapping, ready mutation,
  confirmed result, and error cases (AC-2, AC-3, AC-5).
- `tools/scheduler/test/chain.test.ts`: readiness outcomes, stale draft wait
  removal, the reviews running again after a cleared draft-only episode and
  after an answered readiness question, capability question and answer
  routing without issue-failure-budget consumption, and the `decide_yourself`
  and incomplete-request verdicts going to the existing fix ladder (AC-4,
  AC-5, AC-7).
- `tools/scheduler/test/driver-draft-pr.test.ts`: new repo-pair/mocked-API
  regressions for the driver scenarios, persistence and indexed event
  assertions in AC-2 through AC-7.
- `tools/scheduler/test/helpers/driver-harness.ts`: draft/node metadata and
  ready-mutation responses where needed by those tests; default existing
  fixtures remain non-draft (AC-7).
- `tools/scheduler/test/stages.test.ts`: initial and resumed prompt
  assertions, including the read-only conversation distinction (AC-1, AC-7).
- `tools/scheduler/test/loop-slot-free-steps.test.ts` and
  `tools/scheduler/test/helpers/loop-harness.ts`: the PR read that a green
  verify now makes (AC-2) needs a route for the bound PR, answering open and
  not draft. The tests of spec 346 in the first file step a verify claim from
  pending to green over the loop harness's routes, which hold no route for a
  single PR, so the step would throw and the claim would stay in verify. The
  route goes into the helper, as a default for every loop test, or into that
  test's own routes; the tests' assertions stay as they are.

Searches across repository test/spec files and test directories for spec 352,
its amended criteria, the changed source/stage file names, their imports,
and draft/PR-creation literals found the exact client assertion above and
existing refusal/approval tests in tools/scheduler/test/chain.test.ts and
tools/scheduler/test/driver-merge-refusal.test.ts. The latter's non-draft
waits and bounds remain valid and need no edit. Event-schema, reflection,
state/schema round-trip and recorded-chain tests of spec 352 also remain
valid: this change adds no event kind, payload shape or claim field.
Prompt test-command assertions in tools/test-affected/test/wiring.test.ts
and tools/scheduler/test/workspace-config.test.ts are unchanged; the new
no-draft assertions belong in the listed stages test.

The tests of verify's requests were found in two ways. By reading: spec 097
AC-4's test in tools/scheduler/test/driver-2.test.ts (no PR read on a pending
result whose required checks all have a run) and spec 319's test
tools/scheduler/test/loop-20261205-incident.test.ts (the exact requests of
every tick of a pending verify) stay true under AC-2, which adds no request
to a pending or failed result, and tools/scheduler/test/loop-wake-on-drive-end.test.ts
keeps its claim in a pending verify; none of the three needs an edit. Spec
097 AC-1's one read in the no-run case is the read AC-2 uses, so its tests
see the same requests for a PR that is not draft. By a trial of the spec
stage on 2026-12-23: with one PR read added to `verifyEvent` before its green
result, on the tree this spec was answered on, every test file under
tools/scheduler/ was run once, and the only failures the read caused were
those of the loop-slot-free-steps file listed above. The driver harness's
routes already answer the PR read, which the merge step makes today. The
trial shows which existing tests reach a green verify without a PR route;
it is not a result for the tree the implementation leaves.

## 5. Verification

- CI's required root test check runs the client, machine, new driver and
  prompt regressions of AC-7 along with the existing merge-refusal tests.
  Mocked responses carry the ready/refused races and persisted event checks;
  fake clocks prove legacy draft waits do not reach their time-bound rescue.
  No live draft PR or privileged permission change is needed for tests.
- The implement stage runs the individual changed test files while working
  and the repository-prescribed final test command before returning, reporting
  observed output in its PR description. Historical incident confirmation is
  recorded in section 1; review need not retrieve host run logs or run commands.
- Review reads the diff, tests, PR description and required check conclusions
  to verify that all implementation changes are listed in section 4, every
  merge remains head-constrained, checks and required reviews remain intact,
  and draft refusal alone reaches neither refusal polling nor a fix. Test
  claims in a PR description are claims, not a substitute for these assertions.
- After deployment, delivery reflection reads new event-store timelines:
  repeated draft-message refusals for one PR or a draft-caused `refusal_poll`
  is a regression finding. This observation is not a new metric or a live
  rollout gate; automated tests carry acceptance.

## 6. Open decisions

None.
