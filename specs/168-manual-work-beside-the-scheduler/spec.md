# 168. Manual work beside the scheduler: an assigned issue is skipped by the shortlist, and `AGENTS.md` says how a manual session stays out of the scheduler's way

Status: written 2026-12-07 from the delivery-system design for issue #367;
specs derived from that design need no maintainer approval (design section 11).
Amends [001-scheduler-core](../001-scheduler-core/spec.md) section 7 (the
shortlist's eligibility rules), which carries a mark (section 4); spec 001 is
built, so the mark applies now.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 (enforcement of the charter and the protected decisions is by AI
review, with no GitHub ruleset) and section 10 ("Small work skips layers": a
tooling spec hangs directly off a top design);
[001-scheduler-core](../001-scheduler-core/spec.md) section 7 (the
shortlist's eligibility rules);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-9 (the review and the
security review of a sensitive diff, run by a chain);
[065-scheduler-reserves-spec-and-adr-numbers](../065-scheduler-reserves-spec-and-adr-numbers/spec.md)
and [ADR 0011](../../docs/decisions/0011-scheduler-reserves-spec-and-adr-numbers.md)
(the scheduler reserves spec and ADR numbers; an open PR holds its number).

## 1. Goal

The maintainer sometimes works by hand while the scheduler runs, either in an
interactive agent session or with their own commits. Two things are missing
today:

- **A way to claim an issue.** `selectEligible`
  (`tools/scheduler/src/shortlist/select.ts`) skips an issue that is claimed or
  labelled `in-progress`, `blocked`, `abandoned` or `needs-*`. None of these
  means "a person has this issue". On 2026-11-20 #366 was fixed by hand and had
  to be labelled `blocked` to keep the scheduler from doing the same work again.
  This spec uses GitHub's assignee field: an open issue with at least one
  assignee is the assignee's, and the shortlist leaves it alone until the last
  assignee is removed.
- **Rules for a manual session.** Nothing tells a manual session which
  branches, numbers and state belong to the scheduler. On the same day a hand
  push of a rebase to `spec-199` did not unstick #199's chain, because the claim
  keeps the PR's head commit and verify does not read it again. The claim file
  then had to be edited with the service stopped. `AGENTS.md` gains a section
  with these rules.

The spec also settles the open point of the issue: which of the pipeline's own
controls a manual PR skips, which of them GitHub enforces anyway, and whether a
manual merge is recorded (section 1.2).

### 1.1 Why the assignee field

*(agent's call)* An assignee names who has the issue, which `blocked` does not.
GitHub shows it in every issue list, and anyone with triage access can set or
clear it without a label convention. The scheduler never assigns issues (no
code under `tools/scheduler/src` reads or writes assignees today), so the field
means only "a person has this". The REST issue listing that `listIssues`
already pages through carries `assignees` on every issue, so the change costs
no extra API call. A new label (`manual`, say) would say "a person has this" but
not who, and would add a label to the repository's required set
(`tools/README.md`). Changing this later takes one condition in one function.

The assignee skip applies only to choosing work. Once the scheduler holds a
claim on an issue (the issue is in the claimed set, labelled `in-progress`), an
assignee added later changes nothing: the chain goes on, because nothing in the
chain reads assignees. To take over an issue the scheduler is working on, a
person waits for its chain to end. This spec adds no takeover path.

### 1.2 What a manual PR skips (the open point)

> Amended by [253-every-merge-recorded-run-cost-and-rework-corrected](../253-every-merge-recorded-run-cost-and-rework-corrected/spec.md) AC-5: a manual merge is now recorded as a `merge` event with `pr_type: "outside"`, while the metrics read only merges that complete an issue and the shortlist still reads only `merges.jsonl`.

Checked on 2026-12-07 against the code and the repository's settings:

| Control | Runs for a chain's PR | Runs for a manual PR |
| --- | --- | --- |
| The review stage (domain or `spec` profile) | yes, every PR (spec 006) | no: it runs only as a stage of a claimed chain |
| The security review of a sensitive diff | yes (spec 006 AC-9) | no: it is the same review stage, with the `security` profile |
| The `merges.jsonl` line | yes: `appendMerge`, from the chain's merge step (`mergeEvent` in `tools/scheduler/src/chain/driver.ts`) | no |
| The event store's `merge` event | yes: `appendMerge` records it in the store, and `mergeEvent` also emits a `merge` event to its listeners | no |
| The `test` CI check | required by branch protection | required by branch protection, but only for non-admins |

Branch protection on `main` (`GET /repos/{owner}/{repo}/branches/main`) has
one required status check, `test`, with `enforcement_level: non_admins`. It
requires no reviews, and the repository has no rulesets. The App, as a
non-admin, cannot merge past a failing or missing `test` check. The maintainer,
an admin, can. The delivery-system design section 5 records that enforcement of
the charter and the protected decisions is by AI review with no GitHub ruleset.
That is a maintainer decision, and this spec does not change it. A manual PR
therefore reaches `main` with no review except the person who merges it.

*(agent's call)* **A manual merge is not recorded** in `merges.jsonl` or the
event store, and this spec adds no recording. The reasons:

- Those records measure the delivery system's own work. `recentMerges` feeds
  the shortlist's work-share ranking of what the scheduler picks next, and the
  event store's `merge` records are what metric queries read about the
  pipeline's merges (spec 026). Work the
  maintainer chose to do by hand is not the pipeline's output and is not a
  share the scheduler should balance against.
- Recording it would need a new poll of merged PRs not merged by the App. It
  would also need a class and a work kind for a PR that may name no issue,
  carry no class label and have no spec. That is a new mechanism the issue does
  not ask for.
- A manual merge stays visible in git history and on GitHub. If a later need
  arises, the decision can be reversed by one spec.

`AGENTS.md` states these facts (AC-7), so a manual session knows that the
review and security review do not run for its PR, and leaves the merge to the
maintainer.

## 2. Out of scope

- A way to take over an issue the scheduler already holds (release or abandon
  from the command line): an assignee added later leaves the claim as it is
  (AC-3).
- Lifting a hand-set `blocked` (#255), verify re-reading a hand-pushed head
  (the #199 case), and verify's wait on a conflicting PR (#366, spec 097).
- The concurrency failures of `pnpm test` (#359, #360). `AGENTS.md` only says
  how a manual run avoids them until they are fixed.
- Running the review stage or the security review on a manual PR, recording a
  manual merge (section 1.2), and any change to branch protection, rulesets,
  `agents/sensitive-paths.txt` or the security review.
- Any change to the chain, the claim, the ranking or the other skip rules: an
  issue labelled `blocked`, `in-progress`, `abandoned` or `needs-*` is skipped
  with no decision, as today (spec 066 AC-8).

## 3. Acceptance criteria

**The shortlist**

- AC-1. **An assigned issue is skipped, with a decision that names the
  reason.** Given `selectEligible` with an open issue that would otherwise be
  eligible (not claimed, none of the skip labels, `validated`, an authorized
  author, its spec present) and `assignees: ["someone"]`, then:
  - it is not in `eligible`, `specProblems` or `designProblems`;
  - `decisions` holds exactly one entry for it:
    `{ issue, gate: "assigned", result: { ok: false, action: "ignore", reason: "assigned to @someone" } }`;
  - no other gate runs for it, so `decisions` has no `authority`,
    `validated`, `spec-present`, `ui-design` or `eligible` entry for it.

  With several assignees the reason names each login in the listed order:
  `assigned to @a, @b`. Any login counts, the maintainer's and the App bot's
  included.
- AC-2. **Removing the last assignee makes the issue eligible on the next
  tick.** Given the same issue with `assignees: []`, then it is in `eligible`
  with an `eligible` decision, as it would be today. Given it with no
  `assignees` field (an `IssueData` literal built from a claim), then it is
  treated as unassigned. `selectEligible` keeps no state between calls, so no
  other step is needed: the next tick's listing decides.
- AC-3. **A claim stands.** Given an issue in `ctx.claimed` that also has an
  assignee, then `selectEligible` skips it with no decision, as for any
  claimed issue today: the claimed check comes before the assignee check. No
  file under `tools/scheduler/src/chain/` reads `assignees`, so a chain
  already running on an issue goes on when someone assigns it.
- AC-4. **The order of the skips.** Given an issue with an assignee that is
  also labelled `blocked`, `in-progress`, `abandoned` or `needs-<x>`, then it
  is skipped with no decision, as today: the label skips come first. Given an
  assigned issue that the firmware hold (spec 070 AC-5) would also skip, then
  it gets the `assigned` decision: the assignee check comes before the
  firmware hold.

**The issue data**

- AC-5. **`IssueData` carries the assignees.** `IssueData`
  (`tools/scheduler/src/types.ts`) gains
  `assignees?: string[]`, the assignees' logins, documented like `state` as set
  by the GitHub client on every listing and absent on literals. Given
  `GitHubClient.listIssues` (and so `listOpenIssues` and the
  `listOpenIssuesBy*` helpers) over a REST page where an issue has
  `assignees: [{ login: "a" }, { login: "b" }]`, then its `IssueData` has
  `assignees: ["a", "b"]`. Given an issue with `assignees: []`, or with the
  field missing or `null`, then it has `assignees: []`. No extra request is
  made: the field comes from the listing already fetched.

**`AGENTS.md`**

- AC-6. **A section on manual work.** `AGENTS.md` gains a section headed
  `## Manual work beside the scheduler`, after the existing paragraphs, which
  stay unchanged. It says the section applies to an interactive agent session
  and to the maintainer's own work, and states each of the following, in words
  the implementation chooses:
  1. Claim an issue by assigning it before starting. The shortlist skips an
     assigned issue. Unassign it to hand it back, and the next tick may pick it
     up. Assigning an issue the scheduler already holds (labelled
     `in-progress`) does not stop its chain.
  2. Never name a branch `issue-<n>`, `spec-<n>` or `design-<n>`. When the
     scheduler starts a chain for issue `<n>`, it deletes such a branch on
     origin and closes its PR (`dropStaleRemoteBranch` in
     `tools/scheduler/src/chain/driver.ts`).
  3. Never push to a branch a live chain owns (the branch of an issue labelled
     `in-progress`). The claim keeps the PR's head commit, so a hand push is not
     picked up and can stall the chain. Never work in, or edit anything under,
     the scheduler's state directory (`state_dir` in `agents/scheduler.yaml`,
     by default `~/.local/state/panelator-scheduler`), its claims or its
     worktrees.
  4. A manual spec or ADR takes the next number free both on `main` and in
     open PRs. Open its PR early, because the scheduler's reservation (ADR 0011)
     sees a number as held once an open PR carries it.
  5. On the scheduler's host, run `pnpm test` by hand only when no stage is
     running its own, or leave the run to CI. This applies until #359 and #360
     are fixed.
  6. A manual merge that changes `tools/scheduler/` or `agents/` makes the
     scheduler restart itself once its running stages end. This is expected.
- AC-7. Amended by [253-every-merge-recorded-run-cost-and-rework-corrected](../253-every-merge-recorded-run-cost-and-rework-corrected/spec.md) AC-5: a manual merge still writes no `merges.jsonl` line but is recorded as a `merge` event with `pr_type: "outside"`, and `AGENTS.md` says so. **What a manual PR skips.** The same section states that:
  - a manual PR gets neither the review stage nor the security review of a
    sensitive diff, because both run only inside a chain;
  - GitHub's branch protection on `main` requires only the `test` check, and
    only of non-admins, so the maintainer can merge past it;
  - a manual merge writes no `merges.jsonl` line and no `merge` event, and
    this is intended (AC-8);
  - an interactive session therefore opens its PR and leaves the merge to the
    maintainer, who is the PR's only review, and it follows the same rules on
    `docs/charter.md` and the protected decisions as any agent (delivery-system
    design section 5).
- AC-8. Amended by [253-every-merge-recorded-run-cost-and-rework-corrected](../253-every-merge-recorded-run-cost-and-rework-corrected/spec.md) AC-5: a PR merged other than by a chain's merge step is recorded as a `merge` event with `pr_type: "outside"`, and still gets no `merges.jsonl` line. **A manual merge is not recorded.** Given a PR merged on GitHub other
  than by a chain's merge step, then the scheduler appends no line to
  `merges.jsonl` and records no `merge` event. This is today's behaviour, kept
  by decision (section 1.2). No code changes for it.

## 4. Amendments to earlier specs

- [001-scheduler-core](../001-scheduler-core/spec.md) section 7: a block-quote
  mark under the heading, `Amended by [168-manual-work-beside-the-scheduler](../168-manual-work-beside-the-scheduler/spec.md) AC-1: an open issue with at least one assignee is also skipped, with an `assigned` decision.`
  Spec 001 is built, so the mark applies now. Its earlier text stays unchanged
  after the mark.

## 5. Interfaces and files

- `tools/scheduler/src/types.ts`: `IssueData.assignees?: string[]` (AC-5).
- `tools/scheduler/src/github/client.ts`: `listIssues` maps
  `assignees[].login` into `assignees`, defaulting to `[]` (AC-5).
- `tools/scheduler/src/shortlist/select.ts`: after the claimed and label
  skips, and before the firmware hold, an issue whose `assignees` is non-empty
  gets the `assigned` decision built with `ignore` from
  `tools/scheduler/src/gates/types.ts` and is skipped (AC-1 to AC-4).
- `tools/scheduler/test/shortlist.test.ts`: tests under `selectEligible` for
  AC-1 (one and two assignees), AC-2 (empty and absent field: eligible), AC-3
  (claimed and assigned: no decision) and AC-4 (`blocked` and assigned: no
  decision). The existing tests keep passing unchanged.
- `tools/scheduler/test/client.test.ts`: a test beside the existing
  `listOpenIssues` tests for AC-5 (two assignees, empty, missing).
- `AGENTS.md`: the new section (AC-6, AC-7). The existing paragraphs, and in
  particular the one requiring `pnpm test`, are not changed.
- `specs/001-scheduler-core/spec.md`: the mark of section 4, in this spec's PR.

**Sensitive paths.** The implementation changes `tools/scheduler/` and
`AGENTS.md`, both on `agents/sensitive-paths.txt`, so its PR gets the security
review (spec 006 AC-9). This spec's own PR marks
`specs/001-scheduler-core/spec.md` and lists itself in
`docs/delivery-system-design.md`, both sensitive. No schema, config key, stage
prompt, label, log record or state file format changes. `Selection.decisions`
gains a new `gate` value, `assigned`, and keeps its shape.

## 6. Verification

- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean,
  with the tests of section 5 added and the existing shortlist and client tests
  passing unchanged.
- `grep -rn assignees tools/scheduler/src/chain/` finds nothing (AC-3).
- `grep -n "## Manual work beside the scheduler" AGENTS.md` finds the section.
  Reading it shows each of the six points of AC-6 and the four of AC-7.

## 7. Open decisions

None.
