# 422. The outside-merge watch records a merge whose PR names an issue that does not exist

Status: written 2026-12-24 from the delivery-system design for issue #1139 (a
finding from the review of PR #1109); specs derived from that design need no
maintainer approval (design section 11). It marks
[253-every-merge-recorded-run-cost-and-rework-corrected](../253-every-merge-recorded-run-cost-and-rework-corrected/spec.md)
AC-5. Spec 253 is built (issue #499 is closed), so the mark is plain and
applies when this spec is built.
Class: bug. Domain: automation (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 6.1 (the reflections read the event store and the metrics) and 7
(everything recorded raw);
[253-every-merge-recorded-run-cost-and-rework-corrected](../253-every-merge-recorded-run-cost-and-rework-corrected/spec.md)
AC-5 (a merge outside a chain is recorded) and AC-6 (the reflection input
sees every merge).

## 1. Goal

Spec 253 AC-5 has the service record a `merge` event for every pull request
merged outside a chain. `watchMerges` in
tools/scheduler/src/events/merge-watch.ts takes the PR's issue from its head
branch or from the first `Refs`, `Closes`, `Fixes` or `Resolves #<n>` in its
body, and asks for that issue's class through `classify`, which the service
wires to `issueMergeClass` in tools/scheduler/src/chain/driver.ts. That
function reads the issue from GitHub twice (`gh.issueLabels`, `fetchIssue`).

When `<n>` names no issue (a typo in the body, or an issue that was deleted),
GitHub answers 404 or 410 and the read throws. AC-5 treats every failed
GitHub call the same way: nothing is recorded, `merge-watch.json` keeps its
old head, and the next tick tries again. An outage passes, so trying again is
right for it. A missing issue stays missing. Every later tick lists the same
closed PRs, reaches the same PR and fails again, and no outside merge after
it is recorded until that PR leaves the first page of 100 closed PRs. The
reflections and metrics that spec 253 was written for then miss those merges.

This spec tells the two failures apart. A lookup that says the issue does not
exist is an answer, not a failed call: the merge is recorded as a merge that
names no issue, and the watch goes on. Every other failure is handled as
AC-5 says.

## 2. Out of scope

- `issueMergeClass` and the chain's merge step. A chain's own issue exists;
  a failed read there still throws, as today.
- `issueOfPr` and the rule for which number a PR names. A body that names
  several issues still gives the first.
- `classifyUpdate` in tools/scheduler/src/service/restart.ts (spec 345
  AC-6), which also reads the labels of the issue a merged PR names. It
  treats a failed read as `unknown` once per update and does not repeat it,
  so it has no stall to fix.
- A number that names a pull request, or an issue transferred to another
  repository whose redirect GitHub answers. Both lookups succeed today, and
  the merge is classified from what GitHub returns.
- The `merge` payload and its schema in schemas/scheduler/event.json. The
  payload already allows `issue: null`; no field is added.
- Merges that an earlier stall left unrecorded. Once this spec is built, the
  first tick on a new head records every such merge that is still on the
  first page of closed PRs and was merged at or after `since`; older ones
  are not recovered.
- A PR that stalls the watch for another reason (a PR whose own read keeps
  failing, for example). No such case is known.

## 3. Acceptance criteria

- AC-1. **A merged PR that names a missing issue is recorded with no issue.**
  Given a PR that meets the four conditions of spec 253 AC-5 and whose head
  branch or body names issue `<n>`, when `classify(<n>)` rejects with an
  error whose `status` property is the number 404 or 410, then `watchMerges`:
  - records the `merge` event exactly as for a PR that names no issue:
    payload `{ issue: null, pr, cls: "none", work: "system", pr_type:
    "outside", merged_by, at }`, an envelope without `issue`, and the
    standing `merge` event `{ issue: null, pr, sha }`;
  - writes one service log record `{ kind: "merge-watch-issue-missing", pr,
    issue: <n>, status }`, where `status` is the 404 or 410, so the number
    the PR named is kept somewhere;
  - counts the PR in its return value and goes on to the next PR in the
    list;
  - writes the new head to `merge-watch.json` at the end, as for any tick
    without a failed call, and logs no `merge-watch-failed` for this PR.

  The rule is the same whether `<n>` came from the head branch (`issue-<n>`,
  `spec-<n>` or `design-<n>`) or from the body. Given `since` 10:00, head
  `h1` stored, a new head `h2`, and a closed list with PR 930 (merged 10:05
  by the maintainer from branch `fix/x`, body `Refs #9999`) followed by PR
  931 (merged 10:06 by the maintainer from branch `fix/y`, body `Refs #42`),
  where `classify(9999)` rejects with `status` 404 and `classify(42)` gives
  `feature` and `product`: then `watchMerges` returns 2; the store holds a
  `merge` event for PR 930 with `issue` null, `cls` `"none"`, `work`
  `"system"` and `pr_type` `"outside"`, and one for PR 931 with `issue` 42,
  `cls` `"feature"` and `work` `"product"`; the standing events are
  `{ issue: null, pr: 930, sha }` and `{ issue: 42, pr: 931, sha }`;
  `merge-watch.json` holds head `h2`; and the log holds exactly one record,
  `{ kind: "merge-watch-issue-missing", pr: 930, issue: 9999, status: 404 }`.
  Given a later head `h3` with the same list, then nothing more is recorded,
  `classify` is not called again, and nothing more is logged: the store
  holds PR 930, so the missing issue is looked up once.

  *(agent's call)* `issue: null` rather than `issue: <n>` with `cls: "none"`.
  The issue's body offers both. An event with `issue: <n>` would put a
  number that names nothing in the envelope, and spec 253 AC-6 would then
  give the reflection input a timeline for an issue that does not exist.
  A PR whose reference resolves to nothing belongs to no issue, which AC-5
  already has a form for. The log record keeps the number.

  *(agent's call)* 404 and 410 both count. GitHub answers 404 for a number
  that was never an issue and 410 for a deleted issue. A 404 here is not an
  access failure in disguise: the repository is public, and in the same tick
  the same token has listed the closed PRs and read this PR. If GitHub ever
  answered 404 wrongly, the cost is one outside merge recorded without its
  issue (events are never rewritten, spec 026 AC-1), which is small beside a
  watch that records nothing.

- AC-2. **Every other failure is handled as spec 253 AC-5 says.** Given the
  same PR, when `classify(<n>)` rejects with an error whose `status` is any
  other number (403, 429, 500, for example), or that has no numeric
  `status` (a network error, an error thrown inside the scheduler), then
  `watchMerges` does what it does today: it records no event for that PR,
  leaves `merge-watch.json` unchanged, logs `merge-watch-failed` with the
  error's message, returns 0, and the next tick tries again. A failed list
  call and a failed read of the single PR are also unchanged, whatever
  their status: only the issue lookup has an answer that means "no such
  issue". Given the example of AC-1 with `classify(9999)` rejecting with
  `status` 500: then the store holds no `merge` event for PR 930,
  `merge-watch.json` still holds head `h1`, and the log holds
  `{ kind: "merge-watch-failed", error }` and no
  `merge-watch-issue-missing`. Given the next tick, on which `classify(9999)`
  gives `debt` and `system`: then PR 930 is recorded with `issue` 9999.

- AC-3. **The service's lookup carries GitHub's status.** AC-1 reads
  `status` from the error, so the `classify` that the service passes to
  `watchMerges` (in tools/scheduler/src/service/loop.ts, `issueMergeClass`
  called with the service's GitHub client) must reject with it. Given a
  GitHub client whose `GET /repos/{owner}/{repo}/issues/9999` answers 404,
  then `issueMergeClass(deps, 9999)` rejects with an error whose `status`
  is 404; given the route answers 410, the `status` is 410. This holds on
  `main` today (the client's errors are Octokit's, which carry `status`,
  and neither `issueMergeClass` nor the service's `classify` wraps them); a
  test pins it, so a later change that wraps the error fails the suite
  rather than bringing the stall back.

- AC-4. **The code says what it does.** The doc comment of `watchMerges`
  says that a lookup answering 404 or 410 for the issue a PR names records
  the merge with no issue, and that any other failed call leaves
  `merge-watch.json` as it was. Spec 253 AC-5 carries the mark this spec's
  PR writes; its text is otherwise unchanged.

## 4. Interfaces and files

tools/scheduler/ is a sensitive path, so the implementation PR gets both
reviews. The files the implementation changes or adds:

- `tools/scheduler/src/events/merge-watch.ts`: `watchMerges` catches the
  rejection of its `classify` call for one PR. When the error's `status` is
  404 or 410, it logs `merge-watch-issue-missing` and records the merge with
  `issue` null, `cls` `"none"` and `work` `"system"` (AC-1); any other error
  is thrown on to the existing outer catch (AC-2). `MergeWatchDeps`,
  `issueOfPr` and the function's signature are unchanged; the doc comment of
  `classify` in `MergeWatchDeps` may say that it rejects with GitHub's
  `status` (AC-3). The doc comment of `watchMerges` changes (AC-4).
- `tools/scheduler/test/merge-watch.test.ts`: the tests of AC-1 and AC-2
  (section 5). The `world` helper there gains a way to make `classify`
  reject for a given issue.
- `tools/scheduler/test/`: the test of AC-3 sits in the file above or in
  another test file of this directory that already builds a GitHub client
  over routes, whichever the plan finds simpler; it may use or extend a
  helper under this directory.

Not changed: `issueMergeClass` and `fetchIssue` in
tools/scheduler/src/chain/driver.ts, the `classify` wiring in
tools/scheduler/src/service/loop.ts, tools/scheduler/src/github/client.ts,
tools/scheduler/src/service/restart.ts, and schemas/scheduler/event.json.

Tests that pin what this spec changes: the tests named for spec 253 AC-5
are in tools/scheduler/test/merge-watch.test.ts alone. None of its
assertions becomes false: its `classify` never rejects, and its failed-call
test fails the list call, which AC-2 leaves as it is. So that file only
gains tests. No other test asserts the behaviour of `watchMerges`; the
`watchMerges` helper of tools/scheduler/test/helpers/driver-harness.ts is a
recorder for the chain's merge step (spec 253 AC-4) with the same name, and
does not call it.

## 5. Verification

Tests that `pnpm test` runs, so CI's required `test` check carries them:

- In `watchMerges`' tests, for AC-1: the example of AC-1 with `status` 404,
  asserting the return value, both stored events (envelope `issue` and
  payload), both standing events, the head in `merge-watch.json`, that the
  log equals the one `merge-watch-issue-missing` record, and that a further
  call on head `h3` calls `classify` no more often and leaves the store and
  the log as they were. The same PR with `status` 410 is recorded the same
  way with `status: 410` in the log record. A PR from head branch
  `issue-9999` with an empty body, with `classify(9999)` rejecting with
  `status` 404, is recorded with `issue` null. On `main` before the change
  each of these fails: `watchMerges` returns 0 and logs
  `merge-watch-failed`.
- For AC-2: the example of AC-2 with `status` 500, and the same with an
  error that has no `status`, each asserting no stored event, head `h1`
  kept, a `merge-watch-failed` record with the error's message, no
  `merge-watch-issue-missing` record, and that the next call, with
  `classify` answering, returns 2 and stores PR 930 with `issue` 9999. These
  pass on `main` before the change too: they pin what stays.
- For AC-3: `issueMergeClass` called with a GitHub client whose issue route
  answers 404, then 410, rejects with an error whose `status` is that
  number. It passes on `main` before the change too.
- The existing tests of tools/scheduler/test/merge-watch.test.ts pass
  unchanged.

The implement stage runs the AC-1 tests once on `main`'s `merge-watch.ts`
before changing it and reports in the pull request's description that they
fail there; the review reads that as a claim, and AC-1 rests on the tests
themselves.

The review checks by reading: the list of changed files holds only paths
that section 4 names or that lie under the directory it names; the catch around `classify` tests
the error's `status` against 404 and 410 only and rethrows everything else;
tools/scheduler/src/chain/driver.ts and tools/scheduler/src/service/loop.ts
are not in the list of changed files; and the doc comment of `watchMerges`
says what AC-4 asks.

## 6. Open decisions

None.
