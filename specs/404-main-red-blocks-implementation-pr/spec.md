# 404. An implementation PR whose required check also fails on main waits for main instead of spending fixes, a re-plan and a spec revision

Status: written 2026-12-23 from the delivery-system design for issue #1047;
specs derived from that design need no maintainer approval (design section 11).
It marks [001-scheduler-core](../001-scheduler-core/spec.md) AC-14 (by AC-2);
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-1 (by AC-1), AC-2 (by AC-2 and AC-3), AC-4 (by AC-5), AC-7 and AC-8 (by
AC-7);
[126-main-red-block-bound-and-pending-main-read](../126-main-red-block-bound-and-pending-main-read/spec.md)
AC-2 (by AC-2 and AC-3); and
[398-stale-main-result-is-retested](../398-stale-main-result-is-retested/spec.md)
AC-1 (by AC-1) and AC-3, AC-4 and AC-5 (by AC-6). Specs 001, 060 and 126 are
built, so their marks are plain. Spec 398 is not yet built (issue #1011 is
open) and this spec's build carries out what its marks say, so they read
"applying once 404 is built"; section 4 says how the two builds are ordered.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 ("What happens while it waits": an issue that waits on something
outside the chain releases its slot so other work continues), section 4 (the
bounds count failures of the work, and every bound ends in a terminal state)
and section 10 ("Small work skips layers": a bug spec hangs directly off a
top design);
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
(the comparison with main, the block and its resume, which this spec extends
to the issue track; its section 2 left that as "later work with its own
evidence");
[126-main-red-block-bound-and-pending-main-read](../126-main-red-block-bound-and-pending-main-read/spec.md)
AC-1 (the block bound on the main-red route, kept here);
[398-stale-main-result-is-retested](../398-stale-main-result-is-retested/spec.md)
(the re-test of a stale result on main and the wait for a run in progress
there, which AC-6 extends to the issue track);
[063-pipeline-stopping-finding-ranks-first](../063-pipeline-stopping-finding-ranks-first/spec.md)
and [370-pipeline-stop-runs-first](../370-pipeline-stop-runs-first/spec.md)
(the stops-pipeline label and the tick's set of labelled issues, which AC-1
and AC-7 read);
[390-chain-blocks-on-issues](../390-chain-blocks-on-issues/spec.md) (the
plan stage's wait on another issue, which section 4 relies on).

## 1. Goal

When an implementation PR fails a required check that is failed on main's
head too, the chain blocks until main is green on that check, as a spec or
design PR does since spec 060. It spends no fix, no rescue, no re-plan and
no spec revision on a failure that is main's. One chain is exempt: the chain
of an issue labelled `stops-pipeline`, because that chain is the work that
is to make main green. When main is green on the check, an implementation
PR's failed check starts the fix exactly as today.

### What is wrong today (spec agent's reading of the code and the issue's record, 2026-12-23, main at 12bd5e17)

`verifyChecks` in `tools/scheduler/src/chain/machine.ts` (lines 1155 to
1179) compares the failed check with `event.main.failed` only when
`state.track` is `spec` or `design`; on the issue track line 1178 goes
straight to `toFix`. `verifyEvent` in `tools/scheduler/src/chain/driver.ts`
(line 2379) does not read main's checks for the issue track at all. The
issue cites lines 881 to 904, from an earlier `main`.

The record, from the issue: main's `test` check was red from the merge of PR
#1015 (2026-12-12 07:22Z) until PR #1036 merged at about 20:27Z. Issue #441
went from verify to fix four times between 16:07 and 16:44, was re-planned
and re-implemented (16:46 to 17:23), took three more fixes, was sent back to
spec at 17:24 and was blocked only at 17:51, when the spec track's verify
made the comparison with main: 104 minutes and $4.07. Issue #1012 did the
same in 75 minutes and $3.35. Each fix ran 15 to 35 seconds and found
nothing to fix; three fixes are spent within two minutes because a fix that
changes nothing is followed by the same failed check.

### The fix

1. **The comparison is made on the issue track.** The driver reads main's
   checks when an implementation PR's required check fails, and the machine
   blocks on `main_green` when the failed check is failed on main's head,
   bounded by `MAX_BLOCKS` as spec 126 has it. The block, its record, the
   freed slot, the resume, the rebase and the second verify are spec 060's,
   unchanged.
2. **The chain that is to clear main is not blocked.** The chain of an issue
   that carries the `stops-pipeline` label is never compared with main, and a
   blocked implementation chain whose issue gains the label is released.
3. **Main green is as today.** The fix runs at once with the same input. The
   issue track gains no re-run of the PR's failed jobs.
4. **Spec 398 covers both.** A stale result on main is re-tested, and a run
   in progress on main is waited for, on the issue track as on the other two.

*(agent's call)* The exemption by label. Applying spec 060's rule to the
issue track without it would stop the pipeline for good in the case the
issue's own record holds: PR #1036, the PR of issue #1031 that made main
green again, itself failed `test` on its first head (in `check-host`,
another step than main's) while main was red on `test`. Under the bare rule
that chain blocks until main is green, and main is green only once that
chain merges. A `main_green` block has no time ceiling (spec 060 AC-7), so
nothing would end it. Issue #1031 carried `stops-pipeline`: the filer sets
the label on the issue it files from a finding with `stops_pipeline: true`,
and adds it to an existing issue it merges such a finding into
(`tools/scheduler/src/filer/apply.ts`). Every `main_green` block emits such
a finding (spec 063 AC-6), so the first blocked chain makes sure a labelled
issue exists. The label is therefore the pipeline's own name for "this issue
is to clear a failure on main", and the scheduler already reads it per tick
(spec 370). Two alternatives were dropped. Comparing the failed job or step
instead of the check's name would have let PR #1036 through, but not a
fixing PR whose first attempt fails in the same job, and it needs a second
read of main's jobs. Ending a `main_green` block by age would make the
fixing chain wait out three blocks while every other chain is stopped.

*(agent's call)* The release of a blocked chain that gains the label (AC-7).
The filer may merge the block's finding into the blocked issue itself, when
that issue is the unlabelled work on main's failure. That issue then
carries the label while its chain waits for main, and no other issue is
filed. Releasing it costs one test of a set the tick already holds.

*(agent's call)* No re-run of the PR's failed jobs on the issue track. The
issue asks that the fix stage's input stay unchanged when main is green, "so
a PR that broke the check is still fixed by its own chain". A failed check
on an implementation PR is most often the PR's own, and a re-run before
every fix would delay each one by a CI run. Spec 060 AC-3's re-run stays a
rule of the spec and design tracks.

*(agent's call)* Spec 398's re-test and wait apply on the issue track (the
issue asks the spec to say). The issue's wording "older than the last merge"
does not arise: `mainChecks` reads the checks of `origin/main`'s head when
the PR's check fails, so the result it compares is never that of an earlier
head. What can be out of date is a result of the same head (spec 398's
stale case) and a run not yet finished there (its pending case). The pending
case is the one that matters here: after a merge that breaks main, a PR
rebased onto it can fail before main's own run reports, and without the
wait its chain spends three fixes in two minutes and is re-planned before
main's result is in. The wait costs an implementation PR whose failure is
its own at most the rest of main's run, and only while main has a run in
progress. One rule for all three tracks is also the smaller change: the
tracks then differ only in what follows a green main.

*(agent's call)* The comparison stays by the check's name, as spec 060 AC-2
has it. An implementation PR that breaks its own job while main is red on
the same required check blocks, and its fix runs after main is green. That
is a delay, not a loss: `test` cannot pass on that PR while main is red.

None of these is costly to reverse (one branch in the machine, one read in
the driver, one test in the loop), so no ADR is recorded (design section 3,
item 2).

## 2. Out of scope

- The spec and design tracks: every step they take is unchanged, including
  spec 060 AC-3's re-run, the fix input's paragraph of spec 060 AC-5 and the
  `out_of_scope` verdict of spec 060 AC-6. No label is read for them, and a
  labelled issue's spec or design PR blocks as today (it cannot change what
  fails on main).
- The `out_of_scope` verdict on the issue track: still ignored (spec 060
  AC-6), and the fix input on the issue track still has no such paragraph.
- A re-run of the PR's failed jobs on the issue track.
- The HIL check and the board gate (spec 070): their failure carries no
  `main`, on any track.
- What a block is, its record, the slot, the pacing of the read of main's
  checks (spec 126 AC-3), the value of `MAX_BLOCKS`, and what counts toward
  `blocks`.
- `blockEndsWhen` and the text it gives a `main_green` condition: unchanged.
  The release by label is the exception to it, and the `block.ended` event
  names it with `by`.
- Whether the PR's failure and main's have the same cause. An implementation
  PR based on an older head of main, failing as main did before main was
  fixed, finds main green and takes the fix as today; the fix stage's rebase
  onto `origin/main` clears it.
- Who sets the `stops-pipeline` label, how the filer decides it, and its
  name in `agents/scheduler.yaml`.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

"Given" states use the fake harness, the mocked GitHub API, the recorded
worlds of `tools/scheduler/test/helpers/e2e-routes.ts` and the unit tests of
the scheduler. *The failed check*, `<name>`, is the first line of the
event's `log`, as in spec 060 AC-2. *Blocks* is `state.blocked?.blocks ?? 0`.
*The label* is the configured stops-pipeline label (`labels.stops_pipeline`,
`stops-pipeline` by default). *Main's head* is the SHA of `origin/main` as
`mainChecks` reads it. This spec is built on a tree where spec 398 is built
(section 4); `pending`, `stale`, `mainRetest`, `retest_main`,
`MAIN_WAIT_MAX_S` are spec 398's.

- AC-1. Amended by [424-no-fix-or-rescue-for-a-check-failing-on-main](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md) AC-1: the event of a counted HIL failure on the issue track carries the PR's failed tests and main's latest HIL result. **The driver reads main's checks for an implementation PR, unless
  its issue carries the label.** Given verify on an issue-track PR finds a
  required check failed (the summary of the required checks is `failed`;
  not the HIL check's failure of spec 070), when `verifyEvent` builds the
  `checks` event, then it reads the issue's labels with `gh.issueLabels`,
  and:
  - given the labels do not include the label, the event carries `main`,
    the value `mainChecks` returns, exactly as on the spec and design
    tracks (`sha`, `failed`, `pending`, `stale`; a failed read of main's
    checks gives empty lists and the log line `main-checks-unknown`);
  - given the labels include the label, the event carries no `main`, main's
    checks are not read, and the log gains `{ kind:
    "main-comparison-skipped", issue, reason: "stops-pipeline" }`;
  - given the read of the labels throws, the event carries no `main`,
    main's checks are not read, nothing is thrown, and the log gains
    `{ kind: "issue-labels-unknown", issue, error }`. A chain whose labels
    are unknown is never blocked on main: a wrong fix is bounded, a wrong
    block of the fixing chain is not.

  Given a green or pending summary, or the HIL check's failure, then the
  event has no `main`, as today. On the spec and design tracks no label is
  read and the event is as before.
- AC-2. Amended by [424-no-fix-or-rescue-for-a-check-failing-on-main](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md) AC-2 and AC-5: the block follows the check's one pre-fix re-run and returns attributed fixes while preserving an established rescue. **Main red on the same check blocks an implementation PR.** Given a
  `checks` event with `status: "failed"`, `log` naming `<name>` and
  `main.failed` containing `<name>`, on the issue track, with blocks below
  `MAX_BLOCKS`, when the machine processes it, then no fix runs and no
  counter but `blocks` changes (`fixes`, `rescues`, `replans`,
  `specRevisions` and `attempt` are as before); the history gains the entry
  of spec 056 AC-2 followed by the line `check <name> also fails on
  origin/main <sha>; blocked until main is green on it`; and the step is
  the block of spec 060 AC-4, worded as AC-5 has it, with condition
  `{ kind: "main_green", check: <name>, main_sha }` and `blocks` one
  higher. What follows is spec 060's, unchanged for this track: the record
  and the freed slot (AC-4), the test of the condition (AC-7), the resume
  with `rebase_push` and `verify` (AC-8), and the counters (AC-9).
- AC-3. Amended by [424-no-fix-or-rescue-for-a-check-failing-on-main](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md) AC-4: the fix at the block bound still follows the check's one pre-fix re-run on this head. **At the block bound the fix runs.** Given the event of AC-2 with
  blocks at or above `MAX_BLOCKS`, then the stage is not `blocked`,
  `blocks` is unchanged, and the actions hold no `finding`, `comment` or
  `block`. The fix runs as for any failed check on this track (`fixInput`
  is `A required check failed:\n<log>`, counted as any fix), and the
  history gains the entry of spec 056 AC-2 followed by `check <name> also
  fails on origin/main <sha>; block bound reached (<MAX_BLOCKS> blocks), so
  the fix runs`, the line spec 126 AC-1 gives. So every path still ends:
  the fix bound, the rescues, the re-plan, the spec revision and the
  abandonment follow as today.
- AC-4. Amended by [424-no-fix-or-rescue-for-a-check-failing-on-main](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md) AC-4: every failed required check and counted HIL failure on the issue track gets one re-run per check per head before a fix or main-red block. **Main green on the check: the fix, as today.** Given a failed
  `checks` event on the issue track with no `main`, or with `<name>` not in
  `main.failed` and neither clause of AC-6 applying, then the step is the
  one `main` takes today: the fix runs at once with `fixInput` `A required
  check failed:\n<log>`, the history gains the entry of spec 056 AC-2 and
  no other line, and `checkRerun` is unchanged. On the issue track no
  `rerun_check` is emitted, whatever the event and the state hold, and the
  fix input gains no paragraph.
- AC-5. **The block's finding and comment say what is known.** Given the
  block of AC-2, then its actions are, in order, one `finding`, one
  `comment` and `{ type: "block", condition }`, as spec 060 AC-4 (amended
  by spec 282) has them, with these texts on the issue track:
  - the finding's `what` is `required check <name> fails on origin/main and
    on an implementation PR`, its `where` is `origin/main <sha>`, its
    `evidence` is the history entry's failing lines as on the other
    tracks, its `noticed_how` is `verify of PR #<n> on the issue track`,
    and it carries `stops_pipeline: true`;
  - the comment is the text below, with `<name>` and `<sha>` filled in, the
    first `<name>` between backticks as on the other tracks, and every `@`
    replaced as today:

    ```
    The required check `<name>` fails on this implementation PR and on origin/main <sha> too, so the chain spends no fix on it. The PR stays open on its branch; the chain waits for check <name> to be green on origin/main, then rebases the PR and verifies again. The failure on main has been filed as a finding.
    ```

  On the spec and design tracks both texts are unchanged.
- AC-6. **Spec 398's re-test and wait apply on the issue track.** Given a
  failed `checks` event on the issue track that carries `main`, with
  `<name>` not in `main.failed` and blocks below `MAX_BLOCKS`, then:
  - spec 398 AC-3 applies as on the spec and design tracks: with `<name>`
    in `main.stale` and `mainRetest?.asked` not equal to `main.sha`, the
    same `mainRetest`, history line, `retest_main` action and `wait`, and
    no fix;
  - spec 398 AC-4 applies as there: with `<name>` in `main.pending` and
    less than `MAIN_WAIT_MAX_S` since `since`, the same `wait`,
    `mainRetest` and history line, and no fix;
  - spec 398 AC-5 then decides as there, with one difference: wherever it
    gives "spec 060 AC-3" (main's re-run was green, the re-test was
    refused or has not started, the wait reached `MAIN_WAIT_MAX_S`), the
    issue track takes the fix of AC-4 at once, with no `rerun_check`. A
    later event with `<name>` in `main.failed` is AC-2's block.

  Given blocks at `MAX_BLOCKS`, then neither applies and AC-3 or AC-4
  follows. Given an event without `main` (AC-1's label and unknown-label
  cases), then neither applies. On the issue track `mainRetest` is also set
  to null by a `stage_ok` of `implement`, and by a `stage_ok` of `fix`
  whose result's head differs from the state's PR head, so that a new head
  waits for main afresh; the spec and design tracks keep what spec 398
  gives them.
- AC-7. **A blocked implementation chain whose issue carries the label is
  released.** Given a `blocked/<issue>.json` record with a `main_green`
  condition whose `state.track` is `issue`, and the tick's set of labelled
  open issues (spec 370's, the set `isLabelled` reads) holds the issue,
  when the tick tests the record, then the condition holds without a read
  of main's checks; the `block.ended` event, the `block-ended` log line,
  the record's `ended` and the claim's `pendingEvent` carry `by:
  "stops_pipeline"`; and the resume of spec 060 AC-7 follows unchanged.
  Given the tick does not know the labels (its listing failed), or the
  record's track is `spec` or `design`, or its condition is of another
  kind, then the record is tested as today. Given the machine applies
  `unblocked` with `by: "stops_pipeline"` at stage `blocked`, then the step
  is the resume of spec 060 AC-8 (`rebase_push`, then `verify`; `blocks`
  kept), and the history gains `block ended: this issue carries the
  stops-pipeline label, so its own fix is to clear the check; verifying
  again on origin/main <sha>`. The verify that follows reads the label
  (AC-1), so a check that still fails starts the fix.
- AC-8. **The live cases end to end.** Tests that drive the loop, the
  machine and the driver together against the mocked GitHub API show, for
  an issue-track chain at `verify` whose PR's `test` check failed:
  - (a) with `test` failed on main's head and the issue not labelled: one
    step leaves a `blocked/<issue>.json` record with condition
    `main_green` on `test` and no claim; the adapter ran no `fix`, `plan`,
    `implement` or `spec` stage; the ledger shows `fixes` 0 and `blocks` 1;
    one finding with AC-5's `what` is queued. After main's head moves and
    `test` is green there, a tick resumes the issue, the driver pushes a
    rebased head, the mocked checks report green on it and the chain
    reaches `review`;
  - (b) the same world with the issue labelled: no `blocked` record, the
    adapter ran one `fix`, and no request was made for the check runs of
    main's head;
  - (c) the world of (a) after the block, with the issue then labelled and
    main still red: the next tick resumes the issue with `by:
    "stops_pipeline"` on the `block.ended` event, and with the rebased
    head's `test` failing again the adapter runs a `fix`;
  - (d) with `test` green on main's head and the issue not labelled: the
    adapter ran one `fix` whose input is `A required check failed:\n` and
    the log excerpt, and no `POST` was made to a `rerun-failed-jobs` URL.

  Case (a) fails on the tree before the change (the adapter runs a `fix`).
  `tools/scheduler/test/chain.test.ts` covers AC-2, AC-3, AC-4, AC-5,
  AC-6's three clauses and its `mainRetest` resets, and the machine's part
  of AC-7; the driver's tests cover AC-1's three cases; the loop's tests
  cover AC-7's test of the record, with the label present, absent and
  unknown, and a spec-track record with the label present.

## 4. Amendments to earlier specs

Each is a mark in this spec's PR (spec 039); the earlier text stays after
it. Below, `[404-…]` stands for the link
`[404-main-red-blocks-implementation-pr](../404-main-red-blocks-implementation-pr/spec.md)`,
which each mark writes out.

- Spec 001 AC-14: `Amended by [404-…] AC-2: on the issue track too, a check
  that also fails on main's head blocks the chain instead of starting the
  fix, unless the issue carries the stops-pipeline label.`
- Spec 060 AC-1: `Amended by [404-…] AC-1: on the issue track the event
  carries main too, unless the issue carries the stops-pipeline label or
  its labels cannot be read.`
- Spec 060 AC-2: `Amended by [404-…] AC-2 and AC-3: on the issue track an
  event that carries main blocks the same way below MAX_BLOCKS, and at the
  bound the fix runs with the bound's history line.`
- Spec 060 AC-4: `Amended by [404-…] AC-5: on the issue track the finding
  and the comment say that the check also fails on main, not that the cause
  is outside the PR's scope.`
- Spec 060 AC-7: `Amended by [404-…] AC-7: a main_green block of an
  issue-track chain also ends, with by: "stops_pipeline", when its issue
  carries the stops-pipeline label.`
- Spec 060 AC-8: `Amended by [404-…] AC-7: a resume by the stops-pipeline
  label adds a history line.`
- Spec 126 AC-2: `Amended by [404-…] AC-2 and AC-3: on the issue track main
  and blocks are read too; below the bound the chain blocks, and at the
  bound the fix runs with the bound's history line.`
- Spec 398 AC-1: `Amended by [404-…] AC-1, applying once 404 is built: on
  the issue track the event carries main, with pending and stale, unless
  the issue carries the stops-pipeline label or its labels cannot be read.`
- Spec 398 AC-3: `Amended by [404-…] AC-6, applying once 404 is built: the
  re-test applies on the issue track too.`
- Spec 398 AC-4: `Amended by [404-…] AC-6, applying once 404 is built: the
  wait applies on the issue track too.`
- Spec 398 AC-5: `Amended by [404-…] AC-6, applying once 404 is built: an
  issue-track event may carry main, and where this criterion gives spec 060
  AC-3 the issue track takes the fix at once.`

**The order of the two builds.** Spec 398's build (issue #1011) carries out
spec 398 as its own text has it, for the spec and design tracks. This
spec's build comes after it and extends that code to the issue track, which
is why spec 398's marks carry "applying once 404 is built". When this
issue's plan stage finds issue #1011 still open, the work AC-6 rests on is
not on `main`: the plan returns `waiting` with `waits_for: [1011]` (spec
390), and plans again once that issue is closed.

Not marked: spec 060 section 2 and spec 126 section 2 say what those specs
left out, and spec 060's names this extension as later work. Spec 126 AC-1
speaks of the spec and design tracks only, and AC-3 here gives the issue
track the same bound without changing it. Spec 060 AC-3, AC-5, AC-6 and
AC-9 are unchanged. Spec 063 AC-6 is unchanged: the issue track's finding
carries `stops_pipeline: true` too.

## 5. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`: verifyEvent reads the issue's
  labels on the issue track and puts main on the event, or logs why not
  (AC-1).
- `tools/scheduler/src/chain/machine.ts`: verifyChecks makes the main-red
  comparison, the bound and spec 398's re-test and wait on every track, and
  keeps the one re-run for the spec and design tracks only (AC-2, AC-3,
  AC-4, AC-6); the block's texts on the issue track (AC-5); the history
  line of a resume by the label (AC-7); the two resets of mainRetest
  (AC-6). No new constant, state field or action.
- `tools/scheduler/src/chain/types.ts`: the unblocked event's by gains
  "stops_pipeline" (AC-7).
- `tools/scheduler/src/service/loop.ts`: the test of a main_green record of
  an issue-track chain against the tick's labelled set, and by on the
  event, the log line and the claim (AC-7).
- `tools/scheduler/src/state/blocked.ts`: the record's ended.by gains
  "stops_pipeline" (AC-7).
- `tools/scheduler/src/`: any other reader of the unblocked event's by, or
  of the block.ended event's, that the type's new value makes the
  typecheck name. The implementation's description names each such file.
- `schemas/scheduler/`: the schemas that hold by for the blocked record,
  the claim's pending event and the block.ended event, regenerated or
  edited as the schema tooling does.
- Tests, each under `tools/scheduler/test/`:
  `tools/scheduler/test/chain.test.ts` (AC-2 to AC-7; two existing tests
  there assert what this spec changes and are rewritten: "AC-2: the issue
  track fixes and ignores main", and "spec 126 AC-2: the issue track at
  MAX_BLOCKS fixes as before, with no bound line", whose last assertion
  AC-3 makes false);
  `tools/scheduler/test/driver-2.test.ts` (AC-1);
  `tools/scheduler/test/loop-6.test.ts` (AC-7);
  `tools/scheduler/test/e2e-7.test.ts` (AC-8);
  `tools/scheduler/test/helpers/e2e-routes.ts` (a label on the world's
  issue, where the worlds do not offer one yet). The implementation may
  put new cases in a new file of the same directory, as the numbered test
  files there are split by size.
- Written in this spec's PR, and not changed by the implementation: the
  marks of section 4, and this spec's bullet under the Children heading of
  docs/delivery-system-design.md.

The tests that pin what changes. The spec stage searched the scheduler's
tests for the issue track beside a failed check and main (the two tests
named above are the hits that change; "AC-3: without a failed run id (or on
the issue track) there is no re-run" and the end-to-end test "an
issue-track fix that returns out_of_scope is ignored" build no red main and
stay true), for mainChecks and main-checks-unknown in the driver's tests
(all on the spec track), and for the tests spec 398's build is to add,
which are not on `main` yet: any of them that asserts an issue-track event
without main, or an issue-track event that ignores stale or pending, is
changed by this spec's build. A mocked world that answers every commit's
check runs with the same failed run, on an issue-track chain, now blocks
where it ran a fix; should the implementation find such a test, it gives
the world a green main and names the test in the PR's description. The
directory listed above covers these files.

Everything under tools/scheduler/ is a sensitive path, so the security
review applies to the implementation PR (spec 006 AC-9). The change gives
the issue track a route that spends no bound, held to `MAX_BLOCKS` so that
it ends, and withholds that route from the one chain that could otherwise
never leave it. It skips no check: the PR's required checks are read and
judged as before, and a blocked PR is verified again on a rebased head
before any review. It adds one read of the issue's labels and of main's
check runs, both requests the App already makes. It does not change the
sensitive-path list, the security review criteria or instructions, what
routes a sensitive diff to the security review, that both reviews must
approve, or that a sensitive path must be listed in the spec.

## 6. Verification

- The tests of section 5 are part of `pnpm test`, so CI's required `test`
  check on the implementation PR carries AC-1 to AC-8, and the package's
  typecheck in the same check carries the widened `by`.
- The implement stage runs case (a) of AC-8 on its tree before the change
  and reports in the PR's description that it fails there (the adapter
  runs a `fix` and no `blocked` record is written). The review reads that
  report as a claim; the case's own assertions hold AC-2.
- The review, by reading the PR's head and diff: in `verifyChecks` the
  comparison with `main.failed`, the test of the bound and spec 398's two
  steps are reached on all three tracks, and `rerun_check` is emitted only
  on the spec and design tracks; `verifyEvent` reads the labels before
  main's checks on the issue track, and both of AC-1's cases without
  `main` return before `mainChecks` is called; the label test in the loop
  is limited to a `main_green` condition and the issue track; and the list
  of changed files holds no path outside section 5 and no file under
  .github/ or agents/.
- Live check after deploy, by whoever reads the service log and the event
  store: in the next period with main red on `test`, an implementation PR
  that fails `test` shows one `block.started` event with `reason:
  "main_red"` after its verify and no `fix`, `plan` or `spec` run between;
  the chain of the issue labelled `stops-pipeline` shows a
  `main-comparison-skipped` line and its fix runs; and no rescue-fallback
  fix run with outcome ok and under 60 seconds appears while a
  `main_green` block of the same issue is recorded.

## 7. Open decisions

None.
