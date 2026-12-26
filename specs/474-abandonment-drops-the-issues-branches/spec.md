# 474. An abandonment drops the branches the issue's chain left on origin

Status: written 2026-12-26 from the delivery-system design for issue #1340;
specs derived from that design need no maintainer approval (design section 11).
Amends [284-dropped-work-and-earlier-answers-reach-the-next-run](../284-dropped-work-and-earlier-answers-reach-the-next-run/spec.md)
section 2 (the open PR an abandonment leaves), AC-1 (the callers of the
cleanup) and AC-6 (the first recorded chain), and
[006-no-human-stops](../006-no-human-stops/spec.md) AC-5 (what an
abandonment closes). Each is marked in this spec's PR as section 4 records
(spec 039). Both specs are built, so the marks are plain.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (abandonment keeps "the full record" and "C's re-triage is the
recovery path") and section 10 ("Small work skips layers": a bug spec hangs
directly off a top design);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-5 (the abandonment)
and AC-7 (the ledger a re-claim starts with);
[005-keep-unpushed-commits](../005-keep-unpushed-commits/spec.md) (the
`stale-branch` patch);
[113-retried-chain-starts-from-closed-pr](../113-retried-chain-starts-from-closed-pr/spec.md)
(the fresh ledger an abandonment writes);
[284-dropped-work-and-earlier-answers-reach-the-next-run](../284-dropped-work-and-earlier-answers-reach-the-next-run/spec.md)
(the record of a drop, its carry and the pointer a retried stage gets, which
this spec uses unchanged);
[065-scheduler-reserves-spec-and-adr-numbers](../065-scheduler-reserves-spec-and-adr-numbers/spec.md)
(an open PR holds the spec and ADR numbers it adds);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
(the marks).

## 1. Goal

When a chain is abandoned, nothing of it stays open on GitHub. Today the
abandonment closes only the PR bound to the claim and a parked issue PR. A
branch that an attempt pushed, and a PR it opened, without the PR ever being
bound stay on origin until the same issue is claimed again. This spec has
the abandonment itself drop them, with the cleanup the next claim's
preparation would have run, so the patch, the PR's closing comment and the
record for a retried chain exist when the chain ends.

### What is wrong today (spec agent's reading of the code, 2026-12-26)

All in `tools/scheduler/src/chain/`.

- `abandon()` in `machine.ts` emits a `close_pr` action for `s.pr` and for
  `s.parkedPr` and nothing else that touches origin.
- The `done` case of `applyActions` in `driver.ts`, for a state at stage
  `abandoned`, saves the worktree's work, archives the ledger, writes the
  fresh ledger, removes the worktree and removes the claim. It does not look
  at origin.
- `dropStaleRemoteBranch` in `driver.ts` is the cleanup: it saves the
  branch's commits as a `stale-branch` patch, records the drop (spec 284
  AC-1), closes each open PR from the branch with a comment and deletes the
  branch on GitHub. Its callers are a stage's preparation (`syncWorktree`,
  for the chain's branch only, with no PR bound) and the spec stage's
  `correction` verdict.

So a chain whose last attempt pushed `spec-<n>` and opened a PR, and whose
result then failed, is abandoned with that PR open. Spec 284 section 2 left
this as it was ("it stays open until the next claim's preparation drops
it"). That holds only when the issue is claimed again under the same number.
When the filer closes the abandoned issue, or rewrites it under a new
number, no later claim comes and the App's PR stays open with no owner.

The same holds for a branch of the issue other than the chain's own. A
preparation drops only `branchOf(state)`. An implement attempt that pushed
`issue-<n>` and failed leaves the branch on origin; when the escalation
then moves the chain to the spec track and the chain is abandoned there, no
preparation has visited `issue-<n>` since, and a retried chain reaches it
only if it gets as far as the issue track.

An open PR by the App is read as work in hand:

- `holders` in `tools/scheduler/src/chain/numbers.ts` counts the spec and
  ADR numbers an open PR adds as held (spec 065), so they are not given out.
- `firmwareHold` in `tools/scheduler/src/firmware/tick.ts` keeps issue n off
  the shortlist while the board is held and an open firmware PR's head is
  `issue-<n>`, `spec-<n>` or `design-<n>`.
- A reader of the public PR list cannot tell that the PR is dead.

No PR left this way was found in the records (the issue says so, and on
issue #427 the chain's own preparation had dropped the branch before the
abandonment). The fix is from the code.

### The fix

When the driver applies the `done` of an abandonment, it runs the cleanup
for each of the issue's three branches before the ledger is archived. What
the cleanup drops is recorded as spec 284 AC-1 says, the archived ledger and
the fresh ledger carry the record (spec 284 AC-2), and a retried chain's
stage on that branch is pointed to the work (spec 284 AC-3). A PR the
cleanup closes at an abandonment gets a comment that says so. A failure of
the cleanup is logged and the abandonment ends as it does today.

*(agent's call)* All three branches, not only the chain's own. The names
`spec-<n>`, `design-<n>` and `issue-<n>` are the scheduler's for issue n
(AGENTS.md, "Manual work beside the scheduler"), and after `abandon()` the
state binds no PR and keeps no hold (`pr: null`, `parkedPr: null`,
`heldWork: []`), so nothing the chain still needs is on any of them. The
issue's reasons (a held number, the firmware hold, a dead PR in the list)
apply to a leftover on any of the three, and the track the chain happened
to be on when it was abandoned does not decide which one a failed attempt
left. The cleanup is a no-op for a branch that is not on origin.

*(agent's call)* The cleanup runs inside `done`, as the issue proposes, and
is not a new action of `abandon()`. The machine cannot know what is on
origin, the `done` case already does the abandonment's own saving and
carrying, and a `done` repeated after a scheduler stop repeats the cleanup
harmlessly (AC-5). The abandonment's comment on the issue is posted by an
earlier action and so does not name what the cleanup closes; the closed
PR's own comment names the issue, which GitHub shows in the issue's
timeline.

*(agent's call)* A failed cleanup is logged and not retried, as the issue
asks. The next claim's preparation is still the fallback for the chain's
branch, as today.

All three are small and reversible, so no ADR (design section 3, item 2).

## 2. Out of scope

- What `abandon()` returns: its actions, their order, the abandonment
  comment on the issue, the label, the finding, the notification and
  `closedWork`. tools/scheduler/src/chain/machine.ts does not change.
- What the cleanup does when a preparation or a `correction` verdict calls
  it: the patch, the record, both existing PR comments, the deletion and the
  log record are unchanged.
- The record's shape, its carry and the `held_work` text (spec 284 AC-1 to
  AC-5): used as they are. No field is added to the state, the ledger, the
  claim or a schema.
- Any other end of a chain: the `done` of a merged chain, a `release`, a
  pause, a block, a no-change closing. A released issue is claimed again
  under its own number, and its preparation drops the branch.
- A PR on a branch other than the issue's three (`dropStrayPr`, spec 171,
  and issue #372).
- A sweep for PRs that earlier abandonments left open. None is known.
- Retrying a cleanup that failed, and a finding or a notification for it.
- The holders of spec and ADR numbers and the firmware hold: both read the
  open PRs as today and need no change once the PR is closed.
- Persistent data stores: the change adds, moves and reclassifies none. The
  `stale-branch` patch and the `droppedWork` field are written where spec
  005 and spec 284 already write them.

## 3. Acceptance criteria

"Given" states use the fake harness, the mocked GitHub API, the repo-pair
setup of the driver tests and the recorded worlds of
`tools/scheduler/test/helpers/e2e-routes.ts`.

**Definitions.** *The cleanup* is `dropStaleRemoteBranch` in
`tools/scheduler/src/chain/driver.ts`. *The issue's branches* are
`spec-<n>`, `design-<n>` and `issue-<n>` for the claim's issue n. *The
chain's branch* is `branchOf(claim.state)`. *An abandonment's `done`* is the
`done` action applied while `claim.state.stage` is `abandoned`.

- AC-1. **The abandonment drops the issue's branches.** Given the driver
  applies an abandonment's `done`, then, before it archives the ledger and
  before it removes the worktree, it runs the cleanup once for each of the
  issue's branches, with no hold: the chain's branch first, then the other
  two in the order `spec-<n>`, `design-<n>`, `issue-<n>`. For each branch
  the cleanup does what it does from a preparation with no hold:
  - given the branch is not on origin, nothing, and nothing is logged;
  - otherwise it saves the commits the branch has and `origin/main` lacks
    as a `stale-branch` patch, records the drop in `claim.state.droppedWork`
    and writes the claim file and the ledger when the patch is not null or
    an open PR was found (spec 284 AC-1, unchanged, before a PR is closed
    and before the branch is deleted), comments on and closes each open PR
    from the branch, deletes the branch on GitHub, removes its tracking ref
    in the worktree and logs the drop.

  The `close_pr` actions of the abandonment come earlier in its action
  list, so the branch of a PR that was bound or parked is already deleted
  when `done` runs, and the cleanup finds nothing on it and records
  nothing: the PR stays recorded in `closedWork` alone (spec 113 AC-1).
- AC-2. **The comment and the log record say it was an abandonment.** Given
  the cleanup closes a PR during an abandonment's `done`, then the comment
  it posts on that PR first is exactly: `Closed by the scheduler: this PR is
  from a failed attempt at issue #<n>, and the issue was abandoned after its
  escalation path. Its commits are saved as a patch, and a retried chain is
  pointed to it.` The comment holds no `@`. The `stale-branch-dropped` log
  record of such a drop carries `abandoned: true` beside its fields of
  today (`issue`, `branch`, `prs`, `patch`) and no `held` field. Given the
  cleanup runs from a preparation or after a `correction` verdict, then its
  two comments (`... which starts again from origin/main. ...` and `...
  which continues from its held work at <head>, not from this branch. ...`)
  and its log record are as today, and the record has no `abandoned` field.
- AC-3. **The record reaches the ledgers and a retried chain.** Given the
  cleanup recorded an entry during an abandonment's `done`, then the
  archived ledger (`escalations/<n>.abandoned-<stamp>.json`) holds the entry
  in `droppedWork`, and the fresh ledger (`escalations/<n>.json`) is
  written and carries `droppedWork` with the entry, beside `closedWork` and
  a pending answer where there are any, with fresh counts and an empty
  history (spec 284 AC-2, unchanged: it now also carries an entry made at
  the abandonment itself). Given the issue is claimed again, then the
  preparation of its first stage finds no branch of the issue on origin and
  drops nothing, and a spec, design, plan or implement stage on a branch
  with such an entry gets the `held_work` text of spec 284 AC-3, unchanged.
  Given no branch of the issue is on origin, no `closedWork`, no
  `droppedWork` and no pending answer, then no fresh ledger is written, as
  today.
- AC-4. **A failed cleanup does not hold up the abandonment.** Given
  anything the cleanup does for a branch throws (the lookup of the branch
  on origin, the fetch, the patch, the write of the claim or the ledger,
  GitHub refusing the comment, the closing or the deletion), then the driver
  logs `{ kind: "abandon-cleanup-failed", issue, branch, msg }` with the
  error's message, runs the cleanup for the branches that remain, and
  completes `done` as today: the ledger is archived, the fresh ledger is
  written with whatever was recorded before the failure, the worktree and
  the claim are removed, `issue.released` is recorded with the reason
  `abandoned`, and the step's status is `ended`. Nothing is retried, and no
  finding or notification is made for the failure. A failed lookup of the
  open PRs alone is not such a failure: the cleanup records `prs: []`, logs
  its warning and deletes the branch, as today (spec 284 AC-1).
- AC-5. **Only an abandonment, and safely twice.** Given a `done` applied
  at any stage other than `abandoned`, or a `release`, then the cleanup is
  not run: a branch of the issue on origin stays, and no
  `stale-branch-dropped` or `abandon-cleanup-failed` record is logged by
  that action. Given an abandonment's `done` is applied a second time after
  a scheduler stop (the claim file still holds it in `pendingActions`),
  then the cleanup runs again: a branch already deleted is nothing, an
  entry with the same branch and head replaces the earlier one (spec 284
  AC-1), and a worktree that is already gone is a failure under AC-4, which
  ends the abandonment all the same.
- AC-6. **Tests.**
  - *Recorded world (the first chain of spec 284 AC-6, changed).* A
    spec-track chain asks a capability question and is answered; the
    resumed spec run pushes `spec-<n>` and opens a PR, and its result
    fails, in each of the runs that follow up to the abandonment. Then,
    before the test removes the `abandoned` label: the mocked GitHub holds
    the write that closes the last PR; that PR's comments are exactly the
    one comment of AC-2; `refs/heads/spec-<n>` is not on origin;
    `escalations/<n>.json` carries a `droppedWork` entry for `spec-<n>`
    with that PR, the head `refs/pull/<pr>/head` names and the path of a
    `stale-branch` patch that exists, with fresh counts; and the
    `stale-branch-dropped` log holds a record for `spec-<n>` with
    `abandoned: true`. The test removes the label; the loop claims the
    issue again. Then no further write closes that PR and no further
    `stale-branch-dropped` record names `spec-<n>`; the spec stage's
    worktree `HEAD` is `origin/main`, its `history` is `(none)`, its
    `held_work` names the PR, the head, the patch and
    `refs/pull/<pr>/head` with the closing line of spec 284 AC-3, its
    `answer` is absent and its `earlier_answers` carries the question's
    id, `capability` and the reply's text. The retried stage returns
    `revised` with a PR that merges; afterwards `droppedWork` has no
    `spec-<n>` entry. This test fails on `main` before the change (the PR
    is open and the branch is on origin after the abandonment).
  - *Driver tests on the repo-pair setup*, each stepping a claim into an
    abandonment with no PR bound:
    1. the chain's branch on origin with commits and an open PR: the
       GitHub writes after the abandonment's label writes are the PR's
       comment (AC-2's text), its closing and the branch's deletion; a
       `stale-branch` patch is saved; the archived and the fresh ledger
       hold the entry; the log holds the record with `abandoned: true`;
       the claim is gone and the status is `ended`;
    2. a chain on the spec track with `issue-<n>` on origin holding a
       commit, no open PR from it, and `spec-<n>` not on origin:
       `issue-<n>` is deleted and the fresh ledger holds
       `{ branch: "issue-<n>", prs: [] }` with a patch;
    3. no branch of the issue on origin: no GitHub write beyond those of
       today, no `stale-branch-dropped` record, and no fresh ledger when
       nothing else is carried;
    4. the mocked GitHub refuses the PR's closing on the chain's branch
       while another branch of the issue is also on origin: the log holds
       `abandon-cleanup-failed` naming the chain's branch, the other
       branch is deleted, the fresh ledger holds both entries, the
       worktree and the claim are gone and the status is `ended` (AC-4);
    5. a `done` at stage `done` with a branch of the issue on origin
       leaves the branch and logs neither record (AC-5).

    The existing abandonment test with a bound and a parked PR ("abandons
    in order: both PRs closed from their own branches ...") passes with
    its list of GitHub writes unchanged and no `droppedWork` entry added
    (AC-1), once its routes are `deletingRoutes` (it keeps the pair from
    its `prepare` callback and passes `(sha) => deletingRoutes(() => pair,
    sha, {})`): the default routes answer the branch deletion without
    removing the branch from the fake origin, so with them the cleanup
    would still find `issue-7` and `spec-7` and drop them again. With
    `deletingRoutes` the closing of each PR removes its branch, as on
    GitHub, and the cleanup finds nothing.

## 4. Amendments to earlier specs

Each is marked in that spec's text in this PR (spec 039, ADR 0009); the
marks point here. Both marked specs are built, so the marks are plain.

- **Spec 284 section 2.** The third bullet ("An open PR that an abandonment
  leaves on origin because no PR was bound: it stays open until the next
  claim's preparation drops it") no longer describes the system: the
  abandonment drops it (AC-1). The other bullets stand.
- **Spec 284 AC-1.** The cleanup has a further caller, the abandonment's
  `done`, for each of the issue's branches (AC-1), with its own comment and
  a field on the log record (AC-2). What is recorded, and when, is
  unchanged.
- **Spec 284 AC-6.** In the first recorded chain the abandonment closes the
  last PR and records the entry, and the retried claim's preparation drops
  nothing (AC-6). The second chain and the driver and chain tests it lists
  stand.
- **Spec 006 AC-5.** Besides the issue's PR and a parked issue PR, the
  abandonment drops each branch of the issue still on origin and closes the
  open PRs from it (AC-1).

Spec 113 AC-1 is not marked: the fresh ledger is written when spec 284 AC-2
says, and what it carries is unchanged. Spec 006 AC-7 is not marked again:
its marks lead to spec 113 AC-1 and from there to spec 284. Spec 284 AC-2
and AC-3 are not amended: the carry and the text are used as written. Spec
005 is not amended: the patch is saved as it says.

## 5. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`: the done case of applyActions
  runs the cleanup for the issue's branches when the stage is abandoned,
  each call guarded so a throw is logged (AC-1, AC-4, AC-5);
  dropStaleRemoteBranch takes what it needs to know that the caller is an
  abandonment, and gives the comment and the log field of AC-2.
- `tools/scheduler/test/e2e-3.test.ts`: the first chain of the group "spec
  284: work the stale-branch cleanup dropped and the earlier answers reach
  the retried stage" changes as AC-6 says. It asserts today that no write
  closed the last PR before the label is removed, reads the last head from
  the spec branch on origin after the abandonment and expects the comment
  of a failed attempt that starts again; all three become false.
- `tools/scheduler/test/driver-2.test.ts`: the driver tests of AC-6, beside
  the abandonment tests there.
- `tools/scheduler/test/`: any other test whose chain ends in an
  abandonment with a branch of the issue still on origin and that asserts
  the branch present, its PR open or the list of stale-branch-dropped log
  records, and what the tests of AC-6 need from the helpers there.

tools/scheduler/src/chain/machine.ts, the schemas under schemas/scheduler/
and the stage files under agents/stages/ do not change.

The searches for pinned tests: the tests that name spec 284 are in
chain.test.ts, driver-1.test.ts, driver-2.test.ts, e2e-3.test.ts,
e2e-6.test.ts, stages.test.ts, schema.test.ts and state.test.ts under
tools/scheduler/test/. Of those, only the first chain in e2e-3.test.ts
asserts what this spec makes false. The test of spec 006 AC-5 in
driver-2.test.ts binds both PRs, so its writes stand (AC-6) once its
routes are `deletingRoutes`, which it needs for the closed PRs' branches to
leave the fake origin as they do on GitHub; its write list and its
one-entry `droppedWork` assertion do not change. No test
asserts the two existing PR comments' texts in a way this spec changes.

The spec PR itself adds this file, marks specs 284 and 006 as section 4
says and lists this spec under Children in the delivery-system design.

The tools/scheduler/ paths above are listed for the scope gate; the
security review applies to the implementation PR (spec 006 AC-9). The
change has the scheduler close PRs and delete branches that carry its own
reserved names for an issue whose chain it is ending, with the function
that already does so at the next claim. It does not change the
sensitive-path list, the security review criteria or instructions, what
routes a sensitive diff to the security review, that both reviews must
approve, that a sensitive path must be listed in the spec, or any bound.

## 6. Verification

- `pnpm test` passes with the tests of AC-6 added; CI's required `test`
  check carries it.
- The implement stage runs the changed first chain of AC-6 on the tree
  before its change to `driver.ts` and reports that it fails there (the PR
  open, the branch on origin). The review reads that report as a claim; the
  test's own assertions hold what AC-1 to AC-3 ask.
- The review, by reading the pull request's head and diff: the cleanup's
  calls in the `done` case stand before `archiveLedger` and before
  `removeWorktree`, inside the branch for the stage `abandoned`, each
  guarded as AC-4 says; the comment's text is AC-2's, letter for letter;
  and the list of changed files holds no file outside section 5.
- Live check after deploy, recorded by whoever sees it first, not a
  condition of the PR: the next abandonment in `log/service.jsonl` of a
  chain with a branch on origin is followed by a `stale-branch-dropped`
  record with `abandoned: true`, and GitHub shows the PR closed with the
  comment of AC-2.

## 7. Open decisions

None.
