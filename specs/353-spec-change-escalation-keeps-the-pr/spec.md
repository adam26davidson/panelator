# 353. A review escalation whose fix changes the issue's own spec keeps the implementation PR

Status: written 2026-12-20 by the spec stage for issue #848 (a review escalation
of kind `other` that only a spec change can settle closes the implementation PR
and plans again). The maintainer approved the change to design section 4
(question #7886801654), and this spec's PR records it there. A spec derived from
its parent design needs no approval of its own (delivery-system design section
11). It marks these units:
[006-no-human-stops](../006-no-human-stops/spec.md) AC-3, AC-4, AC-5, AC-8,
AC-18 and section 4;
[011-asking-stage-keeps-its-work](../011-asking-stage-keeps-its-work/spec.md)
AC-1, AC-2 and AC-7;
[040-held-work-per-branch](../040-held-work-per-branch/spec.md) AC-1;
[024-rebase-respects-merged-main](../024-rebase-respects-merged-main/spec.md)
AC-4;
[075-spec-006-split-closes-issue](../075-spec-006-split-closes-issue/spec.md)
AC-2;
[234-review-reports-every-finding-in-one-pass](../234-review-reports-every-finding-in-one-pass/spec.md)
AC-2; and
[355-kept-commits-reach-the-pull-request](../355-kept-commits-reach-the-pull-request/spec.md)
section 3. Spec 355 is not yet built, so its mark applies once this spec is
built; the other six are built.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the row "review returns `escalate`") and
[006-no-human-stops](../006-no-human-stops/spec.md) AC-8.

## 1. Goal

A review that finds the issue's own spec wrong sends that objection to the spec
agent. The implementation PR stays open and the chain keeps its claim. After the
revised spec has been reviewed and merged in its own PR, the plan is updated and
the same implementation PR is fixed, verified and reviewed again.

### Today

A review result `escalate` of kind `other` is a bound hit with `fix` as the
stuck stage (spec 006 AC-8). The rescue fix may touch only the plan's files, so
it cannot change the spec. When it fails, the PR is closed and the issue planned
again, and only a further failure reaches the spec agent. Issue #433 paid this:
PR #777 was closed because spec 182 AC-13 and AC-14 stated a margin the board
had disproved, spec 182 was revised, and the work landed again as PR #783.

### The decision

Design section 4 has the exception, as the maintainer approved it (maintainer
answer, question #7886801654): when the fix of a review escalation requires
changing the issue's own spec, the implementation PR and the claim are kept; the
objection goes to the spec agent for a revision that is reviewed and merged
separately; then the plan is updated as needed and the existing PR is fixed,
verified and reviewed again. Ordinary escalations, section 3 approvals, the
per-issue bounds and the required independent reviews stay as they are. Agents
decide the implementation details, and the choices below are those.

### Choices *(agent's call)*

- **The review says so in a typed field.** The result gains `spec_change`, a list
  of the spec's units that must change. The scheduler does not infer the case
  from the escalation's prose. A new `kind` in `schemas/scheduler/question.json`
  was the other way, but every stage, the question check and the questions log
  share that enumeration, and only a review can raise this case.
- **The revision spends the issue's one spec revision** (`specRevisions`,
  `MAX_SPEC_REVISIONS`). It is a spec revision, design section 4 counts those per
  issue, and the maintainer's answer keeps the bounds. Once it is spent, the same
  escalation takes the ordinary route.
- **The PR is parked the way a product answer parks it** (`parkedPr`, spec 006
  AC-18). That mechanism already protects the parked branch, restores the PR with
  its rescue, and survives a pause and a restart.
- **The plan stage runs again instead of keeping the old plan.** The scope gate
  judges the PR's whole diff against the plan, and a revised spec can move files
  in or out of it. The plan run is told what the PR already holds, so it updates
  the plan rather than starting over.

## 2. Out of scope

- An escalation of a fix, implement or plan run. Those carry only section 3
  kinds, and a plan's `spec_gap` already reaches the spec agent.
- A review of a spec PR or a design PR, and an issue on the correction track
  (spec 200), whose `Spec:` line names a landed spec of another issue. Such an
  escalation takes the ordinary route.
- A release of the claim (liveness, repeated chain errors). `releaseClaim` closes
  a parked PR today and goes on doing so; the spent revision stays in the ledger.
- The values of the bounds, the section 3 question route, the question check, the
  review criteria, the sensitive paths and the scope gates.

## 3. Acceptance criteria

"The route" is the path of AC-2. `N` is the issue, `P` its implementation PR and
`S` the spec PR of the route.

- AC-1. Amended by [489-no-shell-stages-route-other-repository-reads](../489-no-shell-stages-route-other-repository-reads/spec.md) AC-1: the review prompt's paragraph on the reach of the App's token adds a case that sets `spec_change`, an acceptance criterion that cannot be judged without files of another repository which the spec points at and does not state. **The review names the spec change.** Given
  `schemas/scheduler/review-result.json`, then a result may carry `spec_change`:
  a non-empty array of distinct strings, each matching
  `^(AC-[0-9]+|section [0-9]+(\.[0-9]+)?)$`. It validates only with verdict
  `escalate` and an `escalation` of kind `other`; with any other verdict or kind,
  empty, or with another kind of entry, the result is invalid. A result without
  it validates as before. `agents/stages/review.md` shows the field and says:
  - it is set only on an escalation of kind `other` whose objection no change to
    the pull request can settle while the issue's own spec stands as written: a
    criterion that evidence disproves, that contradicts another criterion, or
    that cannot be met, or a section that leaves out a path the work needs;
  - it lists the units of the spec that must change, and the escalation's
    `question` says what is wrong with each and on what evidence;
  - a pull request that fails a criterion which can be met is
    `changes_requested`, never a reason to change the spec;
  - the chain then keeps the pull request and sends the objection to the spec
    agent, and every other defect the review sees still goes in
    `findings_on_pr`, since the later fix receives it.

  The sentence on the result's fields keeps its present words and names
  `spec_change` as the eighth. The sentence on kind `other` says that the chain
  rescues the work unless `spec_change` is present.

- AC-2. **The escalation goes to the spec agent and the PR stays open.** Given
  stage `review` on the issue track with `P` bound, from the normal or the
  security review, a result with `spec_change`, an issue body with a `Spec:` line
  and no `Track: correction` line, and `specRevisions` below
  `MAX_SPEC_REVISIONS`, when the event is processed, then:
  - the next stage is `spec` on the spec track in mode `revise`, on its normal
    model and attempt 1;
  - `parkedPr` is `P`, `pr` is null, `plan` is kept, `securityPass` is false;
  - `specRevisions` is one higher; `rescues`, `replans` and `specRescues` are
    unchanged;
  - the state holds the owed spec change, `specChange`: `P`'s number and head,
    the units, the objection and `planned: false`. The objection is the
    escalation as `escalationInput` renders it, the units, and the result's
    `findings_on_pr` when there are any;
  - `specProblem` names `P`, its branch and its head, says that it stays open and
    that the chain returns to it, and holds the objection;
  - the history gains one entry naming the units and the escalation's question;
  - no `close_pr`, `delete_branch`, `release`, `label` or `notify` action is
    emitted.

- AC-3. **Every other escalation is as it was.** Given a review result of kind
  `other` without `spec_change`, or one with it where a condition of AC-2 does
  not hold (the spec or design track, the correction track, no `Spec:` line, or
  the revision spent), then the transition is today's: a bound hit with `fix`
  stuck and the escalation as input. Given a follow-up (spec 006 AC-15), then it
  is judged first, as today. Given kind `product`, `technical` or `capability`,
  then the question check gets it. The values of `MAX_RESCUES`,
  `MAX_SPEC_RESCUES`, `MAX_REPLANS`, `MAX_SPEC_REVISIONS` and `MAX_SPEC_ANSWERS`
  do not change. Given the route has spent the revision and a later bound is hit
  on the issue track, then an unused rescue and an unused re-plan still come
  first, and where spec 006 AC-3 would revise the spec the issue is abandoned
  (AC-5 there).

- AC-4. **The revision is an ordinary spec PR.** Given the route, then the
  spec stage's result goes through the checks, verify, the `spec` review, the
  `security` review when the diff is sensitive, and the merge that any spec PR
  gets, with the spec track's own fixes and rescues. `P` is not touched
  meanwhile. The `revise` bullet of `agents/stages/spec.md` adds, for a problem
  that names the review of an implementation pull request:
  - judge the objection on its evidence and change the named units and whatever
    else in the spec rests on them; leave the rest as it is;
  - do not weaken a criterion only because the implementation fails to meet it;
  - leave the implementation pull request and its branch alone, since the chain
    returns to it after the merge;
  - when the spec is right as it stands, write into the named unit what the
    review misread and why the unit holds, and return `revised`.

- AC-5. **After the merge the plan is updated for the same PR.** Given `S` has
  merged and the gates of spec 006 AC-4 pass on `origin/main`, then `spec-<N>` is
  deleted, the stage counters are fresh, `pr` is `P` with `parkedPr` null, a
  rescue in effect on `issue-<N>` is kept, and `plan` runs on the issue track; no
  `implement` runs before it, and a `fix` only when `origin/main` conflicts with
  `P` (AC-6). Given the UI-design gate fails, then
  the design stage runs first as today with `P` still parked, and the same
  follows its merge. Given that plan run starts, then its worktree is on
  `issue-<N>` at `P`'s head, rebased onto `origin/main` as a review's is, and its
  input has `spec_change`, a text that holds `P`'s number and head, the objection,
  the earlier plan as JSON, and the files `P` changes
  (`git diff --name-status origin/main...HEAD` in the worktree). A diff that
  cannot be read postpones the run, as spec 300 AC-5 does for a review. Every
  other plan run has no `spec_change` in its input and renders it as `(none)`.

  **A fix's held work.** A product question of the owed fix holds `issue-<N>`
  (spec 011 AC-1), and the chain can be back at plan with that hold. A plan run
  cannot push, so the driver does it first. Given that plan run is prepared with
  the hold in place, then after the sync, and before the rebase and the input,
  the driver pushes the worktree's head to `issue-<N>` with a plain push (no
  force, no lease) when it is ahead of origin, sets `P`'s recorded head to the
  worktree's head, removes the hold and logs `{ kind: "held-work-pushed",
  issue, branch, head }`. The run then starts as said above, and its `held_work`
  does not name that work, which `spec_change` covers as part of `P`. A refused
  push is the step's error and leaves the hold. A hold the sync drops as lost
  (spec 011 AC-2) is handled as today. No gate is skipped: a fix follows the
  plan (AC-6), and its result is judged on the whole diff before verify.
  `agents/stages/plan.md` shows `{{spec_change}}` and says that when it is
  present:
  - the result is a whole plan that replaces the earlier one, changed only where
    the revised spec requires it;
  - its tasks list every file the pull request keeps changing as well as any new
    one, because the scope gate judges the pull request's whole diff; a file left
    out is one the fix must put back as it is on `main`;
  - each task says what is still to do, or that the pull request already does it.

- AC-6. **The fix applies the spec and the plan to the same PR.** Given that plan
  run returns `ready`, then `plan` is replaced, `specChange.planned` is true and
  `fix` runs on `P`; `implement` does not run and no second PR is opened. The fix
  input holds the objection and says: the spec was revised and merged and the
  plan updated for it; bring the pull request to both; undo a change to a file
  the plan no longer lists; when the head already meets both, change nothing and
  return it. Given that fix succeeds (a result without an escalation, and not
  an unchanged head while a conflict is pending), then `specChange` is null and the chain goes on as after any fix: the scope check,
  verify, and review. It spends one fix of `fixBound`, which is 4 after a spec
  revision. An unchanged head is a valid result.

  A conflict with `main` does not lose the owed work:
  - given `specChange.planned` is false and a conflict fix on the issue track
    succeeds within the scope, or `conflict_gone` is raised with no other owed
    work, or a fix for that conflict fix's scope violation succeeds within the
    scope, then `plan` runs next, not `verify`;
  - given `specChange.planned` is true, then every fix input the driver builds on
    the issue track holds the text above, after the input of the moment when that is
    another (a conflict, a recorded decision, a rescue); and `conflict_gone` runs
    the fix for it, because a planned spec change is owed work there, as in spec
    355.

- AC-7. **A gap or a question on the way parks the PR again.** Given
  `specChange` is set and `P` is bound, when the chain enters the spec stage from
  the issue track (the plan run's first `spec_gap`, or the answer to a product or
  technical question of the plan run, or to a product question of the fix), then
  `P` is parked, `pr` is null and `specChange.planned` is false, so AC-5 applies
  after that spec PR merges. The same bounds count these entries as today.
  Given the plan run asks a question with `P` bound, then no work is held for it,
  as for a review: the PR is the work. A hold that the owed fix's question set
  is carried until AC-5 pushes its work.

- AC-8. **Where the route ends without finishing, nothing is left behind.**
  - Given a re-plan (the second bound hit after the PR is back), then `P` is
    closed and its commits saved as today, and `specChange` is null, so the plan
    that follows starts from `origin/main` and `implement` follows it.
  - Given an abandonment, then `P` is closed whether bound or parked, and
    `specChange` is null.
  - Given a spec PR whose merge is a split (spec 031 AC-9) while an issue PR is
    parked, then the parked PR is closed with a comment that names the design,
    and its commits are saved as a patch (`close_pr`), before the issue is
    closed; `parkedPr` and `specChange` are null. With no parked PR the actions
    are today's.

- AC-9. **The state survives a restart and a pause.** Given a claim, paused or
  blocked record written anywhere on the route, when it is read back, then the
  chain continues as if it had not stopped: `specChange`, `parkedPr` and `plan`
  are as they were. `schemas/scheduler/claim.json` accepts `specChange` as null or
  an object with exactly the fields of AC-2. A claim written before this spec
  loads with `specChange` null, and one whose PR is parked for a product answer
  still returns to `fix` as spec 006 AC-18 says.

- AC-10. **The reviews of the returned PR are fresh.** Given `P` is reviewed
  after the route, then the normal review is handed no earlier record
  (`re_review` is absent), since its criteria may have changed, and on a
  sensitive diff the security review follows its approval. `P` merges only on the
  approvals spec 006 AC-9 asks for.

- AC-11. **The route of #433, end to end.** Given the recorded-chain world, an
  implementation PR 9, and a first review that returns `escalate` of kind `other`
  with `spec_change: ["AC-1"]`, when the chain is driven to its end, then the
  stages run are exactly `plan`, `implement`, `review`, `spec`, `review`, `plan`,
  `fix`, `review`; the spec PR merges first and PR 9 second; PR 9 is never closed
  and no other implementation PR is opened; the claim is never released in
  between; and the issue ends `done`.

- AC-12. **The approval is recorded and nothing else protected changes.** Given
  this spec's PR, then section 4 of `docs/delivery-system-design.md` holds the
  exception in the row "review returns `escalate`", marked
  `(maintainer answer, question #7886801654)`, with the row's earlier sentences
  unchanged. Given the implementation PR, then it changes no top design, no
  charter, no text under `agents/profiles/` and no sensitive path list.

## 4. Marks on other specs

- **Spec 006 AC-3 and AC-5**: both count on the spec revision coming after the
  rescue and the re-plan. The route can spend it earlier (AC-3 here).
- **Spec 006 AC-4 and AC-18**: a parked PR returns at a fix. With an owed spec
  change it returns at plan (AC-5, AC-7 here).
- **Spec 011 AC-1 and spec 040 AC-1**: a plan question holds the chain's
  branch; with `P` bound and a spec change owed it holds nothing (AC-7 here).
- **Spec 011 AC-2 and AC-7**: held work on a PR's branch is left unpushed for
  the resumed stage, and is cleared only when bound or discarded. Before the
  plan run of an owed spec change the driver pushes it and clears the hold
  (AC-5 here).
- **Spec 006 AC-8 and section 4's table**: kind `other` is always a bound hit
  (AC-2 here).
- **Spec 024 AC-4**: a conflict that is gone leads to `verify` or to the owed fix;
  an owed spec change leads to `plan` or to its fix (AC-6 here).
- **Spec 075 AC-2**: a split also closes a parked issue PR (AC-8 here).
- **Spec 234 AC-2**: the fields sentence names an eighth field (AC-1 here).
- **Spec 355 section 3**: its definition of owed work gains the planned spec
  change (AC-6 here). This spec's build adds it to whatever `conflictGone` reads
  for owed work at that time, and spec 355's driver reads the same.

## 5. Interfaces and files

- `schemas/scheduler/review-result.json`: `spec_change` (AC-1).
- `schemas/scheduler/stage-input.json`: the string `spec_change` (AC-5).
- `schemas/scheduler/claim.json`: `specChange` in the state (AC-9).
- `agents/stages/review.md` (AC-1), `agents/stages/spec.md` (AC-4) and
  `agents/stages/plan.md` (AC-5).
- `tools/scheduler/src/types.ts`: `ReviewResult.spec_change?: string[]`.
- `tools/scheduler/src/chain/types.ts`: `ChainState.specChange: { pr: number;
  head_sha: string; units: string[]; objection: string; planned: boolean } |
  null`. The review's `stage_ok` event gains an optional `ownSpec: boolean`, set
  by the driver when the result has `spec_change`: whether the issue body has a
  `Spec:` line and is not on the correction track. The machine cannot read the
  body.
- `tools/scheduler/src/chain/machine.ts`:
  - the review case tries the route after the follow-up check and before the
    ordinary rule for kind `other`;
  - `toSpec` parks the bound issue PR whenever `specChange` is set, so every
    entry of AC-7 passes one place;
  - `proceedToPlan` runs `plan` with the PR bound when `specChange` is set, and
    otherwise the fix it runs today;
  - the plan case goes to `fix` instead of `implement` when `specChange` is set;
    the fix case and `conflictGone` follow AC-6;
  - `heldPatch`, the re-plan, `abandon` and the split branch of `specMerged`
    follow AC-7 and AC-8; `initialChainState` defaults the field to null. The
    counters in `FRESH` do not include it, so a merged spec PR keeps it.
- `tools/scheduler/src/chain/driver.ts`: `ownSpec` on the review event, the
  `spec_change` text of the plan input, the push of a fix's held work before
  that plan run, and the text of AC-6 in the fix input.
- `tools/scheduler/src/stages/prompt.ts`: the input field and its placeholder.
- Tests:
  - `tools/scheduler/test/spec-change.test.ts`, new: the machine's transitions;
  - `tools/scheduler/test/chain.test.ts`: its table of every event in every stage
    gains a review result with `spec_change`, and its variants an owed spec
    change. Its present assertions on kind `other` stay;
  - `tools/scheduler/test/schema.test.ts`: the three schemas;
  - `tools/scheduler/test/stages.test.ts`: the three prompts and the placeholder;
  - `tools/scheduler/test/driver-plan-input.test.ts`: the plan input and the fix
    input;
  - `tools/scheduler/test/driver-review-record.test.ts`: the fresh review;
  - `tools/scheduler/test/e2e-4.test.ts`: AC-11, with
    `tools/scheduler/test/helpers/e2e-chain.ts` when its `ESCALATE` helper takes
    the new field.

agents/ and tools/scheduler/ are sensitive paths, so the implementation PR gets
the security review. The searches for spec 006 AC-3, AC-4, AC-5, AC-8 and AC-18,
spec 011 AC-1, AC-2 and AC-7, spec 040 AC-1, spec 024 AC-4, spec 075 AC-2 and spec 234 AC-2 found no assertion that this spec
makes false: the existing tests carry no `spec_change` and no owed spec change,
and the tests of the fields sentence match words that stay.

## 6. Verification

Run by `pnpm test`, and so by CI's required `test` check:

- `tools/scheduler/test/spec-change.test.ts`:
  - AC-2 from the normal and from the security review, with the state's fields
    and the exact list of actions;
  - AC-3, one case for each condition that does not hold, each compared with the
    transition of the same result without `spec_change`; the follow-up; a bound
    hit after the route with the rescue unused, then the re-plan unused, then
    both used;
  - AC-5 from a merged spec PR and from a merged design PR, with a rescue on
    `issue-<N>` and without;
  - AC-6: `ready` to `fix`; an unchanged head to `verify`; each conflict case,
    with `planned` false and true;
  - AC-7 for the gap and for each answer, followed by the merge and the plan;
  - AC-8, the three endings, and a split with no parked PR;
  - AC-9: the state through JSON and `normalizeChainState` at each stage of the
    route, an older state without the field, and a PR parked for a product answer
    returning to `fix`.
- `tools/scheduler/test/schema.test.ts`: the accepted and refused shapes of AC-1
  and AC-9, and the stage input.
- `tools/scheduler/test/stages.test.ts`: the statements AC-1, AC-4 and AC-5 ask
  of the prompts, and `{{spec_change}}` present and absent.
- `tools/scheduler/test/driver-plan-input.test.ts`: a plan run with an owed spec
  change starts at the PR's head and gets the text; an ordinary one does not; a
  conflict fix with `planned` true gets both texts; with a fix's hold on
  `issue-<N>`, its commits are on origin before the plan run, the hold is gone
  and the rebase runs, and a refused push leaves the hold; a review event carries
  `ownSpec` false on the correction track.
- `tools/scheduler/test/driver-review-record.test.ts`: AC-10, with the claim
  holding the spec PR's record.
- `tools/scheduler/test/e2e-4.test.ts`: AC-11.

By reading, in the review: AC-12, on the list of files the pull request changes,
and that each prompt's new text does not contradict the text around it.

## 7. Open decisions

None.
