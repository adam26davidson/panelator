# Issue 1046: investigation checkpoint

Status: awaiting a technical decision about review reuse. This is not a
completed implementation spec, nor authority to change review enforcement.
Reserved spec: `specs/403-verified-head-contains-main/spec.md`.
Parent for the eventual spec: `docs/delivery-system-design.md`.

## Findings relevant to the question

The issue asks to update a stale PR by merging main, verify the new head,
and not repeat review unless the PR's own diff changed. Its reference to
spec 228 does not currently authorize omitting either review on a new head.

- `tools/scheduler/src/chain/driver.ts:2493-2536`: `mergeEvent` compares the
  live PR head with the claim and checks mergeability, but neither merge PUT
  is preceded by a fresh-main ancestry check. There are two PUT sites
  because a draft refusal can be repaired and retried. Already-merged
  recovery must remain idempotent and need no new update or merge PUT.
- `tools/scheduler/src/chain/driver.ts:2677-2718`: `rebasePush` currently
  rebases through `rebaseOntoMain`, and `pushRebased` uses an explicit
  force-with-lease. Spec 060 AC-8 describes that operation, not a general
  merge-main/plain-push operation. The requested update needs an explicit
  amendment or distinct main-refresh mode, not merely a new caller that
  assumes the existing operation already merges without force.
- `specs/024-rebase-respects-merged-main/spec.md` AC-2: a branch already
  holding a merge may remain behind main after a clean mergeability probe.
  Therefore ordinary rebase preparation is not proof that the head contains
  the latest main.
- `specs/352-unchanged-head-merge-refusals/spec.md` AC-1 and AC-5: approval
  evidence belongs to a PR and a head; movement invalidates it and requires
  verify and all required reviews on the new head. The spec explicitly puts
  cross-head approval reuse out of scope.
- `tools/scheduler/src/chain/machine.ts:977-983`: `headMoved` clears
  approvals, security-pass routing, the pending window, refusal state and
  any resumable session. Lines 1180-1195 reuse completed approvals only for
  a refusal recovery on the same PR/head with the required coverage.
  `keyed` at lines 1388-1395 also drops evidence bound to another head.
- `specs/228-re-review-reuses-first-review-record/spec.md` AC-4 through AC-8:
  the earlier normal-review record is input to a new review, not itself an
  approval. The reviewer re-judges criteria affected by the new head; CI
  and PR-description evidence cannot simply be carried. The security pass
  receives no reusable record and its approval policy is unchanged.
- `agents/profiles/security/review-criteria.md` criteria 5 and 9 protect
  enforcement of the requirement for a sensitive diff to receive both
  approvals. Weakening that enforcement needs a verified maintainer answer;
  a new spec alone cannot authorize it. The spec-stage criteria also forbid
  planning such a change without that answer.

An identical PR patch is not necessarily identical review evidence: main
can change a referenced spec, review instructions, sensitive-path coverage,
or code that the patch depends on. Passing CI after integrating main does
not itself replace independent review of those effects.

## Tests already located and read

- `tools/scheduler/test/chain.test.ts`: spec 352's approval coverage and
  moved-head invalidation cases, particularly the cases around lines
  3247-3369. They require a new head to lose approvals and be reviewed again.
- `tools/scheduler/test/driver-merge-refusal.test.ts`: real repo-pair cases
  for a moved main, sensitive pairs, external pushes, rewinds, restart and
  interrupted reviews. Its moved-main case currently expects another review.
- `tools/scheduler/test/driver-review-record.test.ts`: record reuse is
  followed by a review run; the security pass gets no record.
- `tools/scheduler/test/driver-2.test.ts`: spec 060/097 update cases around
  lines 1443-1489 pin force-with-lease, head rebinding and conflict routing.
- `tools/scheduler/test/loop-slot-free-steps.test.ts`: merge and spec-track
  completion operate without an agent slot. The freshness gate must cover
  that path as well as an actively driven implementation chain.

These are investigation leads, not an implementation file-scope grant.
Before completing the spec, repeat the required tests search for every
criterion it actually amends and list the resulting implementation scope.

## Proposed direction, not yet specified

Prefer the scheduler-local freshness guard and merge-main/plain-push update
instead of a merge queue: the issue reports roughly 16 blocked chain-hours
from one stale-main incident, but does not establish that a new queue and
merge-group workflow are needed. Do not silently assume permission to alter
GitHub settings or the top design's ruleset decision. Preserve all existing
checks, firmware/scope gates and independent approvals.

The completed spec also needs to address concurrent scheduler merge
attempts, a fresh check before the draft-repair retry, fetch/push failures,
conflicts and crash recovery. A local fetch immediately before a PUT is not
an atomic server-side base comparison and cannot guarantee exclusion of an
external writer moving main in between. Do not claim that stronger guarantee
without choosing a mechanism that actually provides it.

The pending question is whether to retain head-bound reviews (normal
re-review may use spec 228's record, security still runs) or explicitly
authorize cross-head reuse after a scheduler-owned, unchanged-diff main
update. No implementation or review-enforcement change has been made.
