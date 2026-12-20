# 341. A chain that ends done leaves its issue closed

Status: written 2026-12-20 from the delivery-system design for issue #792;
specs derived from that design need no maintainer approval (design section 11).
Amends, each with a mark, four built specs:
[001-scheduler-core](../001-scheduler-core/spec.md) section 5 (the row
"merge | merged", which leaves the closing to the pull request alone);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-7, paragraph "Repeated
chain errors" (which claims are never released for them);
[015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md) AC-13 (the
same, for an outage past its ceiling);
[093-scheduler-failure-findings-name-their-cause](../093-scheduler-failure-findings-name-their-cause/spec.md)
AC-2 (the finding about pending work that keeps failing).
Not a correction of a landed spec (spec 200): no landed criterion has the
scheduler check or close the issue.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (a chain runs to its end with no human to notice an issue left
open) and section 10 ("Small work skips layers": a bug spec hangs directly
off a top design);
[001-scheduler-core](../001-scheduler-core/spec.md) section 5 (the end of a
merged chain);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-5 (an ending
interrupted partway is finished from the first step not yet done);
[253-every-merge-recorded-run-cost-and-rework-corrected](../253-every-merge-recorded-run-cost-and-rework-corrected/spec.md)
(one merge, one record).

## 1. Goal

When an implementation PR merges and its chain ends `done`, the issue is
closed. If GitHub did not close it, the scheduler does, and records a finding.

### What the issue reported, and what happened

The issue's premise was wrong. Nothing failed on #433.

- PR #783, which the issue calls #433's implementation PR, was a second spec
  PR (branch `spec-433`). It answered a review escalation on the first
  implementation, PR #777, which was closed.
- The implementation was PR #785. It merged on 2026-12-09 at 12:33:14Z.
  GitHub closed #433 at 12:33:16Z, the label went at 12:33:17Z, and
  `issue.released` with reason `done` was recorded at 12:33:18Z.
- Most of the 21 hours was one gap in which the scheduler started nothing:
  from 2026-12-08T13:54:48Z, when a rebase conflict sent the chain to a fix,
  to 09:55:18Z the next day, when that fix run started. The same gap held
  other chains and is the subject of #498, now closed.
- #436 was claimed after #433 closed, and closed on 2026-12-10.
- The plan took PR #783 for the implementation because merge events did not
  say which kind of PR had merged. They do since spec 253 (`pr_type`), and
  the reflection input carries it.

The issue also asks to fix the path if a close failed, and one did, on #512.
The findings filer added that case to this issue on 2026-12-17.

- PR #1125 opened with `Closes #512`. A fix run then rewrote its description
  (spec 222). It ran `gh pr view` from `/tmp`, outside any repository, got an
  empty file, added one line to it and wrote that back as the whole
  description. The closing line was gone.
- PR #1125 merged on 2026-12-14 at 02:09:52Z. The chain removed the label and
  recorded `issue.released` with reason `done` at 02:09:56Z. #512 was open.
- With no claim and no label, #512 was eligible again at 03:09:47Z and was
  claimed at 04:05:31Z. A second whole chain ran, and PR #1147 changed only a
  development log before #512 closed at 05:35:36Z.

Of the 331 merged PRs from an `issue-<n>` branch on 2026-12-20, PR #1125 is
the only one whose description held no closing keyword for its issue.

### The cause

`tools/scheduler/src/chain/machine.ts` ends a merged implementation chain
with two actions, the label removal and `done`. Neither looks at the issue.
Only the closing keyword in the PR's description closes it, and that is text
any later run may rewrite.

A second fault lies on the same path. `step` in
`tools/scheduler/src/chain/driver.ts` writes the list of remaining actions to
the claim only for an abandonment. When an action of a merged chain throws
(the label removal today, the close this spec adds), the claim on disk is
still in stage `merge`, so the next step records the same merge again, in
`merges.jsonl` and in the event store. After three failures in a row the
claim is released with a chain error although its PR merged.

## 2. Out of scope

- What a fix run may write in a description, and any check of a description
  before the merge. Issue #971 covers the checks after a fix run. This spec
  makes the end of the chain right whatever the description says.
- The 2026-12-08 gap and the metrics of downtime (#498), and the reflection
  input (spec 253).
- `blocked` on planned children. The children scan reads the issue's state,
  which this spec makes true.
- A split's end (spec 031 AC-9, spec 075), which already closes its issue
  with `close_issue`. Only AC-4 applies to it.
- An issue whose PR was merged outside a chain.
- Repairing past cases: no open issue has a merged implementation PR today.

## 3. Acceptance criteria

- AC-1. **The end of a merged chain checks the issue.** Given a chain on the
  issue track in stage `merge`, when the merge result is `merged`, then the
  state is `done` and the actions are, in this order, `ensure_closed`, the
  removal of `in-progress`, and `done`. A merged spec or design PR whose
  chain goes on gets no `ensure_closed`.
- AC-2. **A closed issue is left alone.** Given `ensure_closed`, when the
  issue is closed, then nothing is written to GitHub, no finding is queued
  and there is no wait. When the issue is open, the driver waits 10 seconds
  (through `deps.sleep` where it is given) and reads it once more, because
  GitHub closes an issue a moment after the merge; if it is closed by then,
  the same holds.
- AC-3. **An issue still open is closed and recorded.** Given the second read
  of AC-2 finds the issue open, then in this order:
  - the service log gets a record of kind `issue-left-open` with the issue
    and the PR number;
  - the issue is closed;
  - one finding is queued, with stage `merge` and run id `merge-<pr>`, that
    names the issue and the PR and says that the PR merged without closing
    the issue;
  - one comment on the issue says that the PR merged without closing it and
    that the scheduler closed it. It holds no closing keyword.

  The chain then ends as in AC-1. A crash between the close and the comment
  may lose the finding or the comment, since the next try finds the issue
  closed; the log record is written before the close, so it is not lost.
- AC-4. **An end that fails partway is finished, and the merge is recorded
  once.** Given a transition whose new state is `done`, then the whole action
  list is written to the claim before the first action, as spec 006 AC-5 has
  it for an abandonment. When one of the actions throws, the claim stays on
  disk in stage `done` with that action and those after it. The next step
  applies them without another transition: no second `merge` event, no second
  `merges.jsonl` line, no second merge request. Such a claim is never
  released by liveness or by the count of chain failures, including failures
  counted past an outage's ceiling. That is the rule spec 006 AC-7 and
  spec 015 AC-13 have for a pending event and an abandonment.
- AC-5. **The message about work that keeps failing names the right work.**
  Given a claim in stage `done` with pending actions, when the scheduler
  reports that its pending work keeps failing (after
  `MAX_CHAIN_FAILURES` failures, or past the ceiling of a transient outage),
  then the notification says "the end of a merged chain" where it says "an
  abandonment" for an abandoned one, and the finding's `where` says "pending
  done actions" where it says "pending abandonment actions". The texts for an
  abandonment and for a pending event are unchanged.
- AC-6. **Reading whether an issue is open is one request.** Given
  `GitHubClient`, then a method answers whether an issue is open with one
  `GET` of the issue and no read of its timeline (the existing `issue`
  method pages through the timeline).
- AC-7. **Tests.** Given `pnpm test`, then tests assert:
  - AC-1: the exact action list, in `tools/scheduler/test/chain.test.ts`;
  - AC-2 and AC-3, in `tools/scheduler/test/driver-2.test.ts`: an issue
    closed at the first read; one closed at the second; one open at both,
    with the close, the finding, the comment, the log record and
    `issue.released` with reason `done`;
  - AC-4, in the same file: a close that fails once leaves the claim in stage
    `done` with `ensure_closed` first among its pending actions, and after
    the next step the issue is closed, the claim is gone, and there is one
    `merge` event and one `merges.jsonl` line; a label removal that fails
    once does not repeat the close;
  - AC-5, in `tools/scheduler/test/loop-2.test.ts`, for the failure count;
  - AC-6, in `tools/scheduler/test/client.test.ts`.

## 4. Interfaces and files

The implementation PR changes:

- `tools/scheduler/src/chain/types.ts`: the action `{ type: "ensure_closed" }`.
- `tools/scheduler/src/chain/machine.ts`: the action list of AC-1.
- `tools/scheduler/src/chain/driver.ts`: the case `ensure_closed` in
  `applyActions` (AC-2, AC-3), and in `step` the condition that writes the
  pending actions before applying them (AC-4). The PR number comes from
  `claim.state.pr`, which a merged chain keeps.
- `tools/scheduler/src/github/client.ts`: the read of AC-6. `closeIssue` with
  an empty comment closes without commenting, so the comment of AC-3 is its
  own call after the finding.
- `tools/scheduler/src/service/loop.ts`: the texts of AC-5, in the two places
  that report pending work that keeps failing.
- `tools/scheduler/test/chain.test.ts`, `tools/scheduler/test/driver-2.test.ts`,
  `tools/scheduler/test/loop-2.test.ts` and
  `tools/scheduler/test/client.test.ts`: the tests of AC-7.
- `tools/scheduler/test/helpers/driver-harness.ts`: its route for issue 7
  returns no `state`, which reads as open. It answers `closed` once the PR
  has merged, with an option that keeps the issue open for the tests of AC-3.
  Without this, every harness test that merges waits 10 seconds for nothing.
- `tools/scheduler/test/e2e-1.test.ts`: the test "claims, plans, implements
  ..." has a fake GitHub of its own, whose issue 7 stays open after the merge
  and which answers no `PATCH` on it. Its issue closes on the merge, as on
  GitHub (AC-2).

The claim schema needs no change: it accepts any action type in
`pendingActions`. The shared fake GitHub of the end-to-end tests already
closes issue 7 on the merge.

New outbound calls: one or two reads of the chain's own issue, and, when it
was left open, one close and one comment on it, with the App's installation
token and the `issues: write` permission it already uses for labels and
comments (security criterion 3). No text from an issue or a PR is copied into
the comment or the finding.

Every file above lies under the sensitive path tools/scheduler/, so the
implementation PR gets the security review. It changes no gate, bound, label
rule or merge condition: the new step runs only after the merge, and the one
release it ends is that of a claim whose chain is already `done` (AC-4). It does not
touch what decides that a diff is sensitive, the security review's criteria
or the list of sensitive paths (security criterion 5), and it plans no change
to the charter or to a protected maintainer decision.

The spec PR adds this file, the line under the parent's Children section, and
the marks on [001-scheduler-core](../001-scheduler-core/spec.md) section 5,
[006-no-human-stops](../006-no-human-stops/spec.md) AC-7 ("Repeated chain
errors"), [015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md) AC-13
and
[093-scheduler-failure-findings-name-their-cause](../093-scheduler-failure-findings-name-their-cause/spec.md)
AC-2.

## 5. Verification

- CI's required `test` check runs the tests of AC-7.
- The implement stage runs the new tests of AC-3 and AC-4 once against the
  unchanged source, to see them fail, and reports the output in the PR's
  description. No criterion rests on that report.
- The review checks by reading that `ensure_closed` comes before the label
  removal, so the issue is never both open and without `in-progress` while
  its chain is ending.
- Of the issue's own checks, the first two already hold: #433 is closed with
  `issue.released` and reason `done`, and #436 lost `blocked`, was claimed and
  is closed. The third, the product merge count of the week of 2026-12-14, no
  longer depends on #433, and nothing here rests on it.
- After the change, an issue claimed again after `issue.released` with reason
  `done` shows in the event store. Up to 2026-12-20 the November and December
  files hold one such case, #512. This is observed, not tested.

## 6. Open decisions

None.
