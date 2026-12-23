# ADR 0045: The scheduler itself checks that a pull request's head contains main before it merges

Status: accepted 2026-12-23 (agent's call).
Issue: #1046.
Implemented by: [spec 403](../../specs/403-verified-head-contains-main/spec.md).

## Context

The scheduler merged PR 1015 on a head whose checks had run before PR 1018
merged. The two did not conflict as text, but together they did not compile
the relay tests, and `main` stayed red for 13 hours, blocking five chains
for 16 chain-hours. The merge step compared only GitHub's head with the head
it had verified. With four slots and two pull requests per issue, merges
minutes apart are common.

Three mechanisms can make "tested on the `main` it merges into" hold:

1. The scheduler fetches `origin` before each merge request, and when the
   head does not contain `main`'s head it merges `main` into the branch,
   pushes, and returns to verify.
2. GitHub's branch protection setting "require branches to be up to date
   before merging" on the `test` check.
3. A GitHub merge queue.

## Decision

Mechanism 1. The scheduler makes the check and the update itself, takes its
merge steps one at a time, and updates by a merge of `main` pushed without
force. Approvals stay bound to the reviewed head, as the maintainer answered
in question #8003529078: the reviews run again on the updated head, scoped
as that answer says (design-tree L2, delivery-system design section 6.3).

## Why

- **The update is needed whatever refuses the merge.** Setting 2 only
  refuses. The scheduler's recovery of a refused merge rebases, and leaves a
  branch that already holds a merge behind `main` (spec 024 AC-2), where it
  would wait and then escalate (spec 352 AC-4). So mechanism 1's update has
  to be built in either case, and with it built the setting adds only a
  refusal for writers other than the scheduler.
- **Agents cannot make or keep the setting.** Branch protection is the
  maintainer's to set, binds only non-admins, and can be changed without the
  repository showing it. A check in the scheduler is in the reviewed code
  and has tests.
- **A queue merges a commit no reviewer read.** A merge queue runs the
  checks on a temporary merge commit and merges that. The maintainer's
  answer keeps approvals bound to the reviewed head and asks for a fresh,
  scoped review of what `main` brought in; a queue has no place for it. It
  also needs a `merge_group` trigger in the CI workflows and a queue setting
  only the maintainer can make.
- **The cost is measured and small beside the fault's.** One incident cost
  16 chain-hours and $7.4 of futile fix runs. An update costs one run of the
  checks and one scoped run of each required review for the pull request
  that was behind.
- **A merge, not a rebase.** A merge leaves the reviewed commits as they
  are, so the earlier review's record still names lines that exist, the
  reviewed head stays an ancestor of the new one, and the push needs no
  force. The rebase of spec 060 AC-8 rewrites them and pushes with a lease.

## Consequences

- A pull request that is behind `main` when it reaches the merge step pays
  another verify and another round of reviews. At worst the chains merge one
  per check-and-review cycle. Spec 403's event counts the updates so that
  delivery reflection sees the cost.
- A merge by hand between the scheduler's fetch and its merge request is not
  excluded. The maintainer may add setting 2 for that at any time; nothing
  in the scheduler changes with it.
- The security pass now returns a per-criterion record that the scheduler
  keeps, for use only on the scoped review after an update.
