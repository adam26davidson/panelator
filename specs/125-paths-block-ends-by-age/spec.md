# 125. A block on paths the fix stage named ends by age, so a wrong guess of the file cannot hold an issue for ever

Status: written 2026-12-04 from the delivery-system design for issue #270;
specs derived from that design need no maintainer approval (design section 11).
Amends [060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-4, AC-5, AC-6, AC-7 and AC-8 and
[070-test-board](../070-test-board/spec.md) AC-3, each marked in this spec's
PR as section 4 records (spec 039).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 ("What happens while it waits": an issue that waits on something
outside the chain releases its slot), section 4 (every bound ends in a
terminal state, abandonment "with the full record", and "C's re-triage is
the recovery path") and section 10 ("Small work skips layers": a bug spec
hangs directly off a top design);
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
section 1 ("past that bound the chain runs as today, so every path still
ends", the sentence this spec makes true), AC-4 (the block and its record),
AC-5 (the fix stage's verdict and its input paragraph), AC-6 (the `paths`
condition and `MAX_BLOCKS`), AC-7 (the conditions the loop tests, and "a
blocked record has no time ceiling") and AC-8 (the resume);
[070-test-board](../070-test-board/spec.md) AC-3 (a second use of the
`paths` condition, for a missing HIL workflow, which this spec tells apart);
[100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-6 and AC-7 (the downtime log, and the rule that only time the scheduler
was running counts toward a wait);
[101-out-of-scope-check-failure-costs-nothing](../101-out-of-scope-check-failure-costs-nothing/spec.md)
AC-5 (a block returns what the failure spent; unchanged, and it applies to a
block that follows an age resume);
[113-retried-chain-starts-from-closed-pr](../113-retried-chain-starts-from-closed-pr/spec.md)
(an abandoned spec or design chain's work is restored on a retry, which is
why reaching the terminal state here loses no work);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
(the marks).

## 1. Goal

A spec- or design-track chain that blocked because the fix stage said "the
cause is outside this PR, in these files" resumes when `main` changes one of
those files, as today, and also once the block is 24 hours old, whatever
`main` did. The resume is the ordinary one: rebase, push, verify. If the
check now passes, the chain goes on to review. If it fails again and the fix
stage again finds the cause outside the PR, the chain blocks again, with a
fresh list of files, and the block counts toward the existing `MAX_BLOCKS`.
At that bound the chain runs the fix loop as it did before spec 060, which
ends in review or in abandonment. So a chain blocked on named paths either
resumes or reaches a terminal state within `MAX_BLOCKS` × 24 hours of
scheduler running time, and a wrong guess of the file costs one day, not the
issue.

### What is wrong today (spec agent's reading of the code and the specs, 2026-12-04)

`#blockHolds` in `tools/scheduler/src/service/loop.ts` (lines 604 to 632)
tests a blocked record's condition. For `kind: "paths"` it returns `holds:
false` while main's head equals the condition's `main_sha`, and otherwise
holds only when `git diff --name-only <main_sha> <head>` names a file equal
to, or under, one of the condition's paths. There is no other exit. Spec 060
AC-7 says so on purpose: "a blocked record has no time ceiling (the finding
is the recovery path)", and AC-9 says the record "is removed only by AC-7".

The paths come from the fix stage's `out_of_scope` verdict (spec 060 AC-5
and AC-6). They are a judgement made from one failing log: "the repository
files, outside the scope, whose change would clear it". The judgement can be
right about the cause and wrong about where the repair lands. In the case
spec 060 was written from (issue #49), the fix named
`.github/workflows/ci.yml`; a repair of the same Chromium failure in a
`package.json` script or under `tools/` would have cleared the cause and
never resumed the chain. The finding filed at the block leads to work that
repairs `main`, but nothing ties that work's merge back to the record. The
issue then stays `in-progress` with no claim, the shortlist treats it as
claimed, and nothing in the scheduler ever looks at it again.

The other two conditions do not have this hole. `main_green` reads main's
checks again every `BLOCK_RECHECK_S`, so it ends when the fact it waits for
is true, wherever the repair landed. `board` (spec 070 AC-6) ends when the
test board is back. Both wait on a fact the scheduler reads directly.
`paths` named by a verdict waits on a prediction.

`MAX_BLOCKS` does not help: it bounds how many times a chain may block, and
a chain that never resumes never blocks a second time. Spec 060 section 1's
"every path still ends" holds only for chains that resume.

### The fix

1. **The condition records who named the paths.** The `paths` condition
   gains `source`: `"fix"` when the paths are a fix verdict's (spec 060
   AC-6), `"gate"` when the board gate named a missing HIL workflow (spec
   070 AC-3).
2. **A `fix` block also ends by age.** The loop treats a `paths` condition
   whose source is not `"gate"` as holding when the record is
   `BLOCK_PATHS_MAX_S` (86 400 s, 24 hours) old, counting only time the
   scheduler was running (spec 100 AC-7's rule). The path test stays and
   comes first: a change to a named file resumes the chain at once, as
   today.
3. **The resume says why, and the next fix run is told.** An age resume is
   marked `by: "age"` in the service log, the `block.ended` event, the
   chain's history and the chain state. If the check fails again, the fix
   stage's input says which paths were named before and that `main` did not
   change them in the wait, so it names the paths again from the evidence
   instead of repeating the guess.
4. **The existing bound ends it.** Nothing new counts. Every block after an
   age resume increases `blocks` as spec 060 AC-4 says; at `MAX_BLOCKS` the
   verdict is a counted fix (spec 060 AC-6) and the fix loop, the rescue and
   the terminal state of design section 4 follow.

*(agent's call)* Age, and not one of the issue's other two suggestions.
"Holds when main has moved and the PR's check passes on a rebased head"
cannot be tested without the resume itself: a re-run of the PR's check run
uses the commit it first ran on, so a new result needs the rebase and the
push, which need the claim and the slot. So the test is the resume, and the
only question is when to try it. "Resumes when the finding's issue closes"
needs the block to know which issue its finding became; the finding goes
through the queue and the filer, which may file it, merge it into an
existing issue or reject it, and a repair can also arrive from work that
finding never caused. Age needs none of that, and it covers every way the
cause can clear, including one outside the repository.

*(agent's call)* 24 hours. The records hold two waits of this kind. For
issue #49 the repair reached `main` about an hour after the fix run named
the cause (run at 10:08Z, PR #118 merged at 11:15Z on 2026-11-01, spec 060
section 1). For issue #116 the block lasted 7 hours 22 minutes before main
changed a named path (17:17:54Z to 00:40:12Z, spec 101 section 1). The
block's finding carries `stops_pipeline: true`, so the work that clears the
cause ranks first (spec 063). A day is longer than both waits, so a correct
guess still resumes through its path, and short enough that a wrong one is
found the next day. With `MAX_BLOCKS` 3 a
cause that is never cleared takes the chain to its fix loop after three
days of running time. An age resume that finds the cause still there costs
one re-run and one fix run, which spec 101 AC-5 returns to the counters
when the chain blocks again. Main is not required to have moved: a block
that waits on a main that never moves would have no end, which is the flaw.
The constant sits beside `BLOCK_RECHECK_S` and is cheap to change; no ADR
(design section 3, item 2: not costly to reverse).

*(agent's call)* The HIL-workflow block is left without the age rule. Its
path is not a guess: the board gate read that
`.github/workflows/<hil_workflow>` is absent from the PR's head, and a
rebase onto a `main` that still lacks the file gives the same answer. An age
resume there would block again each day with a new finding, comment and
notification and no bound (the gate's block is not held to `MAX_BLOCKS`).
It waits on a fact, like `main_green` and `board`.

## 2. Out of scope

- The `main_green` and `board` conditions, `BLOCK_RECHECK_S`, `MAX_BLOCKS`
  and what happens at that bound: unchanged.
- The HIL-workflow block of spec 070 AC-3 beyond its `source` value. That it
  has no bound of its own is recorded as a finding by the spec stage.
- Tying a block to the issue its finding became, or resuming on that
  issue's close (section 1 says why not).
- The console (spec 051) and any other listing of blocked records. Spec 060
  section 2 left it to a finding; the spec stage records one. With this
  spec a fix block is no longer able to last unseen for ever, and its
  comment on the issue says when it ends at the latest (AC-6).
- The issue track: it has no verdict block (spec 060 section 2).
- The block's finding, notification and the counters a block returns
  (spec 063 AC-6, spec 101 AC-5): unchanged.
- The pause for a maintainer question (spec 006 AC-13 to AC-15): it waits on
  a person and keeps no ceiling.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

"Given" states use the fake harness, the mocked GitHub API, the injected
clock and the recorded worlds of `tools/scheduler/test/helpers/e2e-routes.ts`
(its `OUT_OF_SCOPE` script value and `moveMain` helper), as spec 060's
tests do. *Blocked*, *the PR's scope* and *main's head* are as spec 060
section 3 defines them. A *fix block* is a blocked record whose condition is
`kind: "paths"` with `source` absent or `"fix"`; a *gate block* is one with
`source: "gate"`. The *running age* of a record at time `now` is `now -
since` minus the downtime recorded between the two (spec 100 AC-6's log,
`downtimeBetween` in `tools/scheduler/src/service/host.ts`; 0 when no host
state is configured).

- AC-1. **The condition says who named the paths.** `BlockCondition`'s
  `paths` member gains the optional field `source: "fix" | "gate"`. Given
  the block of spec 060 AC-6 (`outOfScopeVerdict`), then its condition is
  `{ kind: "paths", paths, main_sha, source: "fix" }`. Given the block of
  spec 070 AC-3 (`firmwareBlock` for a missing workflow), then its condition
  carries `source: "gate"`. `schemas/scheduler/blocked.json`, the `block`
  action in `schemas/scheduler/action.json` and the chain state's
  `blocked.on` in `schemas/scheduler/claim.json` accept the field with those
  two values and no other. A record or claim written before this change has
  no `source` and still validates.
- AC-2. **A fix block holds by age.** `BLOCK_PATHS_MAX_S = 86400` is
  exported from `tools/scheduler/src/service/loop.ts` beside
  `BLOCK_RECHECK_S`. Given a fix block, when the loop tests its condition
  (spec 060 AC-7, in the same place and under the same free-slot rule),
  then:
  - the path test of spec 060 AC-7 is made first and unchanged; when it
    holds, the resume is as today and carries no `by`;
  - otherwise, when the record's running age is at least
    `BLOCK_PATHS_MAX_S`, the condition holds *by age*, whether or not main's
    head differs from `main_sha`;
  - otherwise it does not hold and nothing is written.

  Given a fix block whose `since` cannot be parsed as a time, then it holds
  by age (a record the loop cannot date is verified again, as a diff it
  cannot make is today). Given a gate block, a `main_green` block or a
  `board` block, then age is not read and the condition is tested as on
  `main` today. Given the slots are full, then nothing is tested, as today;
  the age resume happens on the first later tick with a free slot.
- AC-3. **An age resume is marked.** Given a condition that holds by age,
  then the loop does what spec 060 AC-7 says for a condition that holds,
  with these differences only: the claim's `pendingEvent` is `{ type:
  "unblocked", main_sha: <head>, by: "age" }`; the service-log record is
  `{ kind: "unblocked", issue, condition, main_sha, by: "age" }`; and the
  `block.ended` event's payload is `{ kind: "paths", main_sha, by: "age" }`.
  The `unblocked` event type in `chain/types.ts` and
  `schemas/scheduler/claim.json` gains the optional `by: "age"`. A resume
  that is not by age writes none of these fields, so every existing
  assertion on them holds unchanged.
- AC-4. **The chain records an age resume and keeps the paths.** Given the
  machine applies `unblocked` with `by: "age"` at stage `blocked`, then the
  step is that of spec 060 AC-8 (stage `verify`, `checkRerun` cleared,
  `rebase_push` then `verify`), and in addition the history gains `block
  ended by age: main did not change <paths, comma-separated> in 24 h of
  running time; verifying again on origin/main <main_sha>` and the state's
  `blocked` carries `agedPaths: <the condition's paths>` beside `blocks`.
  `ChainState.blocked` gains the optional `agedPaths: string[] | null`; the
  claim schema accepts it. Given `unblocked` without `by`, then the step is
  exactly spec 060 AC-8's and `agedPaths` is absent or null. Given any later
  block of the chain, then the new `blocked` object carries no `agedPaths`.
  The ledger is not changed by `agedPaths` (it is state of the open chain
  only).
- AC-5. **The next fix run is told the earlier paths did not change.**
  Given the fix stage runs for a failed required check on a spec- or
  design-track PR (spec 060 AC-5) and `state.blocked?.agedPaths` is a
  non-empty array, then its input carries, directly after spec 060 AC-5's
  paragraph, one more paragraph: `An earlier fix run on this PR said the
  cause was outside the PR and named these paths: <paths, comma-separated>.
  The chain waited 24 hours of running time and main did not change them.
  If the check still fails for a cause outside this PR, find from the
  failing lines and main's current files where a repair would land, and
  name those paths; do not repeat the earlier list unless the evidence
  still points there.` Given `agedPaths` absent, null or empty, or the issue
  track, then the paragraph is not added. The paragraph is a named constant
  beside `OUT_OF_SCOPE_PARAGRAPH` in `tools/scheduler/src/chain/driver.ts`.
- AC-6. **The block's comment says when it ends at the latest.** Given the
  block of spec 060 AC-6 (a fix block), then the issue comment of spec 060
  AC-4 ends with the added sentence `If main has not changed
  <"it" | "any of them"> after 24 hours of scheduler running time, the
  chain rebases and verifies again anyway (block <blocks> of
  <MAX_BLOCKS>).`, `<blocks>` being the count after this block. The
  comments of a `main_green` block and of a gate block are unchanged.
- AC-7. **The existing bound ends the sequence.** Given a spec-track chain
  whose required check fails on every head for a cause outside its scope,
  whose fix stage answers `out_of_scope` each time, and whose named paths
  `main` never changes, when the clock passes `BLOCK_PATHS_MAX_S` of running
  time after each block, then: the chain blocks with `blocks` 1, resumes by
  age, blocks with `blocks` 2, resumes by age, blocks with `blocks` 3,
  resumes by age, and its next verdict is applied as a fix that changed
  nothing with the history note `block bound reached` (spec 060 AC-6); the
  fix loop and the spec-track rescue then run as spec 006 AC-5 says and the
  chain ends `abandoned`, with no `blocked/<issue>.json` record and no
  claim left. No code change is needed for the bound itself; the criterion
  is the test that shows the path ends. Each of the three blocks returns
  the fixes it spent (spec 101 AC-5), so the counted fixes are those after
  the bound only.
- AC-8. **The issue's case, end to end.** Recorded worlds drive and assert:
  - a spec-track chain whose `test` check fails with main green; the re-run
    fails; the fix's scripted result is `OUT_OF_SCOPE` with `paths:
    [".github/workflows/ci.yml"]`; the chain blocks with a record whose
    condition has `source: "fix"`. Main then moves with a commit that
    touches only `package.json`, and the mocked checks report green on any
    head rebased onto it. A tick 23 hours after the block resumes nothing.
    A tick 24 hours after it resumes the issue: the service log has
    `unblocked` with `by: "age"`, the driver pushes the rebased head, and
    the chain reaches `review` with `fixes` 0, `specRescues` 0 and `blocks`
    1. This test fails on `main` before the change (the record is still
    there, and the issue has no claim, at any later tick);
  - the same world, but a change to `.github/workflows/ci.yml` reaches main
    one hour after the block: the issue resumes on the next tick without
    `by`, as spec 060 AC-10's second world does today;
  - the same world with 20 hours of downtime recorded inside the first 24
    hours: a tick 24 hours after the block resumes nothing; a tick 44 hours
    after it resumes the issue by age;
  - the same world with the check still failing after the age resume and
    the fix's second scripted result `OUT_OF_SCOPE` with `paths:
    ["package.json"]`: the second fix run's input contains AC-5's paragraph
    naming `.github/workflows/ci.yml`, and the chain blocks with `blocks`
    2, `fixes` 0 and a condition naming `package.json`;
  - a firmware PR blocked for a missing HIL workflow (spec 070 AC-3's
    world): its record's condition has `source: "gate"`, and a tick 48
    hours later, with main unchanged, resumes nothing;
  - a blocked record with a `paths` condition and no `source` (written by
    hand as the earlier code wrote it), 24 hours old: it resumes by age;
  - a `main_green` record 48 hours old with main still red on its check:
    not resumed.

  The existing spec 060, 070, 095, 096 and 101 tests pass unchanged, apart
  from assertions on a fix block's condition or comment, which gain
  `source: "fix"` and AC-6's sentence.

## 4. Amendments to earlier specs

Each is a mark in this spec's PR (spec 039); the earlier text stays after
it.

- Spec 060 AC-4: `Amended by
  [125-paths-block-ends-by-age](../125-paths-block-ends-by-age/spec.md)
  AC-6: the comment of a block on paths a fix verdict named also says the
  chain verifies again after 24 hours of running time.`
- Spec 060 AC-5: `Amended by
  [125-paths-block-ends-by-age](../125-paths-block-ends-by-age/spec.md)
  AC-5: after a block that ended by age, the fix input gains a paragraph
  naming the earlier paths.`
- Spec 060 AC-6: `Amended by
  [125-paths-block-ends-by-age](../125-paths-block-ends-by-age/spec.md)
  AC-1: the verdict's condition carries source: "fix".`
- Spec 060 AC-7: `Amended by
  [125-paths-block-ends-by-age](../125-paths-block-ends-by-age/spec.md)
  AC-2 and AC-3: a paths condition a fix verdict named also holds once the
  record is 24 hours of running time old, so that record has a time
  ceiling.`
- Spec 060 AC-8: `Amended by
  [125-paths-block-ends-by-age](../125-paths-block-ends-by-age/spec.md)
  AC-4: a resume by age adds a history line and keeps the condition's paths
  in the state as agedPaths.`
- Spec 070 AC-3: `Amended by
  [125-paths-block-ends-by-age](../125-paths-block-ends-by-age/spec.md)
  AC-1 and AC-2: the condition carries source: "gate", and such a block is
  not resumed by age.`

Spec 060 AC-9 is not marked: "the record is removed only by AC-7" stays
true, with AC-7 read as amended. Spec 060 section 1's "every path still
ends" is not marked: it is the sentence this spec makes true. Spec 101 AC-5
is not marked: it applies as written to every block, including one that
follows an age resume.

## 5. Interfaces and files

- `tools/scheduler/src/chain/types.ts`: `source?: "fix" | "gate"` on the
  `paths` member of `BlockCondition`; `by?: "age"` on the `unblocked`
  event; `agedPaths?: string[] | null` on `ChainState.blocked` (AC-1, AC-3,
  AC-4).
- `tools/scheduler/src/chain/machine.ts`: `outOfScopeVerdict` and
  `firmwareBlock` set `source` (AC-1); the `unblocked` case of stage
  `blocked` applies AC-4; `block` adds AC-6's sentence when the condition's
  source is `"fix"`. `normalizeChainState` keeps `agedPaths`.
- `tools/scheduler/src/chain/driver.ts`: the constant and the paragraph of
  AC-5 in the fix input, beside `OUT_OF_SCOPE_PARAGRAPH`.
- `tools/scheduler/src/service/loop.ts`: `BLOCK_PATHS_MAX_S`; `#blockHolds`
  returns, for a fix block, whether it holds and whether by age (AC-2);
  `#handleBlocked` writes `by: "age"` in the claim's `pendingEvent`, the
  service-log record and the `block.ended` payload (AC-3). The running age
  reads the downtime log through the loop's host dependency, as the
  driver's pending window does.
- `schemas/scheduler/blocked.json`, `schemas/scheduler/action.json`,
  `schemas/scheduler/claim.json`: the fields of AC-1, AC-3 and AC-4,
  regenerated or edited as the schema tooling requires; the event schema's
  `block.ended` payload accepts `by` if it restricts payload fields.
- Tests: `tools/scheduler/test/chain.test.ts` (AC-1, AC-4, AC-6, AC-7's
  machine steps), the driver tests (AC-5), the loop tests that hold spec
  060 AC-7's cases (AC-2, AC-3, the downtime case, the gate, `main_green`
  and no-`source` records), the e2e tests that hold spec 060 AC-10's worlds
  and `e2e-firmware.test.ts` (AC-7, AC-8).
- `tools/README.md` or the document that describes blocked records for an
  operator, if one does: one sentence on the 24-hour rule.
- `specs/060-out-of-scope-check-failure-blocks-on-main/spec.md` and
  `specs/070-test-board/spec.md`: the marks of section 4.
- `docs/delivery-system-design.md`: this spec under `## Children`.

`tools/scheduler/` and `schemas/` are sensitive paths; the security review
applies to the implementation PR (spec 006 AC-9). The change adds one way
for a blocked chain to resume, into the same resume as today, under the
bound that already exists. It does not change the sensitive-path list, the
security review criteria or instructions, what routes a sensitive diff to
the security review, that both reviews must approve, or that a sensitive
path must be listed in the spec. An age resume skips no check: the rebased
head is verified in full, and a failing check takes spec 060's steps again.
The new fix-input paragraph is fixed text plus paths the chain already
holds in its state from an honoured verdict (spec 060 AC-6 accepts only
paths outside the PR's scope); it gives the fix stage no new permission.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass, and `pnpm -F @panelator/scheduler typecheck` is clean, with the
  tests of section 5 added.
- AC-8's first world fails on `main` before the change and passes after it.
- `grep -n "BLOCK_PATHS_MAX_S" tools/scheduler/src/service/loop.ts` prints
  the constant and its use in `#blockHolds`.
- Live check after deploy: `ls <state>/blocked/` at deploy time; each record
  there with a `paths` condition and a `since` older than 24 hours of
  running time shows `unblocked` with `by: "age"` in the service log on the
  first tick with a free slot, then a pushed head or an unchanged one, and
  the chain at `verify`.

## 7. Open decisions

None.
