# 131. Spec 064 says what its tests assert and which git commands its sweep runs

Status: written 2026-12-06 from the delivery-system design for issue #273;
specs derived from that design need no maintainer approval (design section 11).
Amends [064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-7, section 5 and section 6, marked as section 4 records.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 6.2 (a reviewed PR for every change to repository
content); [ADR 0009](../../docs/decisions/0009-spec-pr-marks-superseded-text.md)
and [039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
AC-5 (the spec PR marks the earlier text it amends);
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-3 (the patch a removed worktree's work is saved in), AC-7 and sections 5
and 6 (the text corrected here);
[059-full-disk-postpones-runs](../059-full-disk-postpones-runs/spec.md) AC-3
(the pre-flight check that refuses a launch into a full volume) and AC-6 (its
recorded worlds); [100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-2 and AC-3 (when the host probe finds the space low the scheduler pauses
and no claim records an outage; a paused tick still sweeps), which amended
spec 059 AC-3 after spec 064 was written;
[045-standing-agent-waits-out-network-outage](../045-standing-agent-waits-out-network-outage/spec.md)
AC-2 (the `standing-outage` line of a postponed standing agent).

## 1. Goal

Spec 064's text matches what was built, and every postponement it says its
end-to-end cases cover is asserted by a test. An agent that reads spec 064
to learn what the sweep's tests prove, or which commands the sweep runs, is
told the truth.

### What is wrong today

Issue #273 lists three statements of spec 064 that the merged implementation
(PR #235) does not match. Each was checked again on `main` at commit e32384b.

1. **"The spec 059 tests pass unchanged" is false.** AC-7's last paragraph
   says "The existing spec 015, 045 and 059 tests pass unchanged", and
   section 6 says "the spec 059 tests pass without edits". PR #235 edited
   two spec 059 end-to-end tests. Both reported 100 MiB free on every path,
   which after spec 064 also puts the temp and state volumes under the
   sweep's floor and raises the sweep's own alarm (a second notification, a
   finding and an `infra_alarm`). They now report the low space only on the
   run's worktree path. The same PR made the two world helpers pause the
   infra health agent, which is due every six hours and is woken by the
   alarms these worlds raise, and would otherwise take the one slot the
   worlds script.
2. **AC-7's chain-stage clause is not asserted.** The alarm case ends "a due
   stage during the episode is postponed by spec 059 AC-3 as today, with its
   own `transient-outage` line". The case
   (`tools/scheduler/test/e2e-sweep.test.ts`, "alarms once on a volume the
   sweep cannot clear, and recovers; infra health then judges the holder")
   is built on `standingWorld`, which has no chain. The run that is due in
   it is the infra health agent, and the test asserts only that nothing ran
   (`w.adapter.ran` equal to `[]`) and that the agent ran after recovery. No
   outage line is asserted. A postponed standing agent writes
   `standing-outage`, not `transient-outage`, which is a chain's line.
3. **Section 5 names fewer commands than the sweep runs.** It says the sweep
   "reads no file contents, and runs no shell beyond `git worktree` through
   the existing `runner/worktree.ts` helpers". Saving a worktree's work
   before removing it (spec 064 AC-3) also runs `git rev-parse`, `ls-files`,
   `add --intent-to-add`, `diff`, `reset` and `format-patch`, from
   `tools/scheduler/src/actions/sweep-volume.ts`. All of them go through the
   one `execFile` runner in `runner/worktree.ts` with an argument array and
   no shell string, so security criterion 3 is met in substance, but the
   sentence is the listing that criterion asks for and it is incomplete.

### What changed since spec 064 was written

Spec 100 amended spec 059 AC-3: the host probe (`probeHost` in
`tools/scheduler/src/service/host.ts`) runs the same space check on the same
temp and state volumes, with the same floors, as the pre-flight check. When
the pre-flight check refuses a launch and the probe also finds the space low,
the scheduler pauses (`host-paused`, cause `ENOSPC`) and no claim records an
outage, so there is no `transient-outage` line. A claim or a standing agent
records its own outage only when the probe passes.

So during a sweep alarm's episode, which means a temp or state volume under a
launch floor, a due run meets one of two branches, and the clause of item 2
describes neither as it is today:

- **The probe passes.** The sweep's alarm world leaves the probe unset, which
  passes. The due infra health agent is refused by the pre-flight check and
  records its own outage: a `standing-outage` log record with cause `ENOSPC`.
  The test does not assert that record.
- **The probe fails.** Spec 100's recorded world, in
  `tools/scheduler/test/e2e-10.test.ts` ("a full temp volume pauses with
  cause ENOSPC, notifies at once, and the spec stage runs untouched once
  space returns (spec 059 AC-6's first world)"), has a chain with a spec
  stage due, a low temp volume and the real probe. The scheduler pauses, the
  stage does not run, and it runs once space returns. The sweep's alarm is
  raised in that world too, but the test asserts only that some `disk-sweep`
  record exists.

A trial run of both tests with their records printed (this spec's author,
2026-12-06, changes reverted) showed what each world writes. The alarm case
logs exactly one `{ kind: "standing-outage", agent: "infra-health", cause:
"ENOSPC" }` during the episode and one `standing-outage-over` after it. Spec
100's world writes exactly one `disk-sweep-alarm` across its three ticks,
sends one `infra` notification labelled `disk_full` beside the `host` one,
and writes one `disk-sweep-recovered` on the tick after space returns.

### The fix

- Items 1 and 3 are text. This spec states what applies (AC-1, AC-2) and its
  own PR marks spec 064's AC-7, section 5 and section 6 as amended (AC-3),
  by the convention of ADR 0009. The earlier text stays as the record.
- Item 2 is narrowed to what the code does, and the narrowed text is then
  asserted. The issue offered two fixes: add a chain-stage assertion to the
  alarm case, or narrow the wording. This spec does some of each *(agent's
  call)*. The clause's `transient-outage` line no longer describes a chain
  stage in a sweep episode (spec 100), so the wording changes. The two
  branches above are each one or two assertions away from being verified in
  worlds that already exist, so the implementation PR adds those assertions
  (AC-4, AC-5). A new world joining a chain to the sweep's alarm with a
  passing probe would assert a claim's `transient-outage` line that spec
  059's own chain world already asserts, and is not built.

## 2. Out of scope

- The behaviour of the sweep, the pre-flight check, the host pause and the
  infra health agent. No file under `tools/scheduler/src/`, `agents/` or
  `schemas/` changes.
- A new recorded world in which a chain stage is postponed with a
  `transient-outage` line inside a sweep episode (section 1, the fix).
- Spec 059 and spec 100: their text and their marks are unchanged. Spec 100
  already marks spec 059 AC-3.
- Other drift in spec 064 that the issue does not name, for example its
  section 5 listing the AC-7 cases under `e2e.test.ts` when they are in
  `e2e-sweep.test.ts`. Any such item is a finding for the filer.
- Spec 064 section 6's live check after deploy: unchanged.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

"Given" states for AC-1 to AC-3 are the files on the spec PR's branch, read
as text. AC-4 to AC-6 are the implementation PR's.

- AC-1. **What spec 064 AC-7 and section 6 say, as amended.** Given a reader
  of spec 064 AC-7 or section 6 who follows the mark of AC-3, then the two
  paragraphs below are what applies.

  **The alarm case's postponed run.** The clause "a due stage during the
  episode is postponed by spec 059 AC-3 as today, with its own
  `transient-outage` line" reads: during the episode the infra health agent,
  woken by the alarm, is not launched. Spec 059 AC-3's pre-flight check
  refuses it, the host probe passes in that world, and so the outage is the
  agent's own (spec 100 AC-2): one log record `{ kind: "standing-outage",
  agent: "infra-health", cause: "ENOSPC" }`, the agent's state carrying
  `postponed_until` and `outage` with `count` 1 and `failures` 0, and
  nothing run. After recovery the agent runs. A chain stage due while a
  checked volume is under a launch floor is the case of spec 100's recorded
  world, where the probe reads the same low volume: the scheduler pauses
  with `host-paused` and cause `ENOSPC`, no `transient-outage` line is
  written, the stage does not run, and the sweep's episode is open beside
  the pause (one `disk-sweep-alarm`, one `infra` notification labelled
  `disk_full`); once space returns the tick writes `disk-sweep-recovered`
  and `host-resumed` and the stage runs. A claim's own `transient-outage`
  line under a passing probe is verified by spec 059's chain world, where
  only the worktree path is low and no sweep episode opens.

  **The earlier tests.** The paragraph "The existing spec 015, 045 and 059
  tests pass unchanged: the worlds' default `freeSpace` reports ample space,
  so no sweep acts and no alarm is raised", and section 6's "the spec 059
  tests pass without edits", read: the worlds' default `freeSpace` reports
  ample space, so in the spec 015 and 045 tests no sweep acts and no alarm
  is raised, and the bodies of those tests are unchanged. They run on world
  helpers that changed: `chainWorld` and `standingWorld`
  (`tools/scheduler/test/helpers/e2e-routes.ts`) pause the infra health
  agent, and a test that runs it unpauses it. The two spec 059 end-to-end
  tests that reported a low volume on every path were edited: "a spec-track
  chain waits three ticks on a full temp volume, then runs with its bounds
  untouched" reports it only on a path under `/worktrees/` and looks for
  that path in the notification, and "postpones a standing agent when the
  state volume is low, and runs it after the wait" reports it only on the
  `worktrees` directory. A low temp or state volume in those worlds would
  also raise the sweep's alarm of spec 064 AC-2.
- AC-2. **What spec 064 section 5 says about the sweep's commands, as
  amended.** Given a reader of spec 064 section 5 who follows the mark of
  AC-3, then the sentence "The sweep deletes only the closed list of AC-3
  and AC-4, reads no file contents, and runs no shell beyond `git worktree`
  through the existing `runner/worktree.ts` helpers" reads as follows. The
  sweep deletes only the closed list of AC-3 and AC-4. It starts no shell.
  The only process it starts is `git`, through the helpers of
  `tools/scheduler/src/runner/worktree.ts`, each of which calls
  `execFile("git", [...])` with an argument array and the repository or the
  worktree as the working directory. The commands are:
  - `listWorktrees`, from `service/sweep.ts` when it lists leftovers: `git
    worktree list --porcelain -z`;
  - for a worktree about to be removed that has a `.git` entry, from
    `saveWork` in `actions/sweep-volume.ts`, in this order: `remoteBase`
    (`git rev-parse --abbrev-ref HEAD`, then `git rev-parse --verify --quiet
    origin/<branch>`); `uncommittedPatch` (`git ls-files -z --others
    --exclude-standard`; when there are untracked files `git add
    --intent-to-add -- <files>`; `git -c core.quotePath=false diff --binary
    HEAD`; then `git reset -q -- <files>`); `commitsPatch` (`git
    format-patch --stdout <base>..HEAD`);
  - `removeWorktree`: `git worktree remove --force <path>`, and when that
    fails for a registered linked worktree, `git worktree list --porcelain
    -z` and `git worktree prune` around an `fs.rm` of the path;
  - `pruneWorktrees`: `git worktree prune`.

  The arguments that are not constants are the worktree's path, taken from
  the listing of the state's `worktrees/` directory; the branch name git
  itself reports, always behind the prefix `origin/`; and the untracked file
  names git itself reports, always after `--`. The scheduler's own code
  reads no file contents. `git diff` and `git format-patch` read the
  worktree's files and commits to produce the patch spec 064 AC-3 requires,
  which `saveWork` writes under `patches/sweep/`. `git add --intent-to-add`
  and `git reset` change only the index of the worktree being removed,
  around the diff. This list is the listing of shell execution that
  security criterion 3 asks of the Interfaces section.
- AC-3. **Spec 064 carries the marks.** Given
  `specs/064-disk-sweep-and-infra-health/spec.md` on the spec PR's branch,
  then AC-7, section 5 and section 6 each start with the mark section 4
  gives, placed as spec 039 AC-5 says (after `AC-7.` and before its bold
  title; as a block quote under each section heading), and
  `git diff main -- specs/064-disk-sweep-and-infra-health/spec.md` shows
  those three marks and nothing else: AC-7's first line changed only by the
  mark inserted after `AC-7.`, and one block quote added under each of the
  two headings. The earlier text follows each mark unchanged, and the marks
  of specs 068 and 114 on AC-5 and AC-2 are as on `main`.
- AC-4. **The alarm case asserts the agent's own outage.** Given the test
  "alarms once on a volume the sweep cannot clear, and recovers; infra
  health then judges the holder" in
  `tools/scheduler/test/e2e-sweep.test.ts`, with the records passed to
  `w.deps.log` captured from before the first tick, when the first tick has
  settled, then exactly one captured record has `kind` `standing-outage`,
  and it has `agent` `infra-health` and `cause` `ENOSPC`; the agent's state
  has `failures` 0, a `postponed_until` and `outage` with `count` 1. When
  the second tick (30 seconds later) has settled, then there is still
  exactly one such record. When the volume has recovered and the agent has
  run, then exactly one captured record has `kind` `standing-outage-over`
  and `agent` `infra-health`. Every assertion the test makes on `main`
  stays.
- AC-5. **Spec 100's full-temp-volume world asserts the sweep's episode.**
  Given the test "a full temp volume pauses with cause ENOSPC, notifies at
  once, and the spec stage runs untouched once space returns (spec 059
  AC-6's first world)" in `tools/scheduler/test/e2e-10.test.ts`, when its
  three ticks on the low volume are done, then exactly one service-log
  record has `kind` `disk-sweep-alarm`, its `path` is the temp directory the
  test reports low, and exactly one notification has `gate` `infra` and
  `label` `disk_full`. When space has returned and the next tick is done,
  then exactly one service-log record has `kind` `disk-sweep-recovered`.
  The assertions the test makes on `main` stay (no `transient-outage`
  record, nothing run during the pause, `host-paused` once, the stage
  running after `host-resumed`); the assertion that some `disk-sweep` record
  exists may be replaced by the stricter one above.
- AC-6. **Nothing else changes.** Given the implementation PR's diff, then
  it touches `tools/scheduler/test/e2e-sweep.test.ts` and
  `tools/scheduler/test/e2e-10.test.ts` and no other file: nothing under
  `tools/scheduler/src/`, `agents/`, `schemas/`, `docs/`, `specs/` or
  `.github/`. No test is removed, skipped or loosened, and no gate, bound or
  label rule of specs 001 and 006 is touched (security criterion 5). When
  `pnpm test` runs from the repository root, then it passes, and `pnpm -F
  @panelator/scheduler typecheck` is clean.

## 4. Marks on spec 064

Written by this spec's own PR (AC-3). Each is prepended; the earlier text
follows it unchanged.

- Spec 064 AC-7 is marked `Amended by
  [131-spec-064-matches-its-tests-and-sweep](../131-spec-064-matches-its-tests-and-sweep/spec.md)
  AC-1: the run postponed during the alarm's episode is the due infra health
  agent with its own standing-outage line, a chain stage due on a low volume
  is verified in spec 100's world, and the spec 059 tests and the world
  helpers were edited for the sweep.`
- Spec 064 section 5 is marked `Amended by
  [131-spec-064-matches-its-tests-and-sweep](../131-spec-064-matches-its-tests-and-sweep/spec.md)
  AC-2: the sweep also runs the git commands that list worktrees and save a
  removed worktree's work as a patch, all through runner/worktree.ts with
  argument arrays and no shell.`
- Spec 064 section 6 is marked `Amended by
  [131-spec-064-matches-its-tests-and-sweep](../131-spec-064-matches-its-tests-and-sweep/spec.md)
  AC-1: two spec 059 tests were edited to report the low volume only on the
  worktree path.`

Spec 059 and spec 100 are not marked: nothing they say changes. Spec 030
section 6, which spec 064 AC-7 amends, is not marked again: the infra health
runs it hands to spec 064 are as they were.

## 5. Interfaces and files

The spec PR:

- `specs/131-spec-064-matches-its-tests-and-sweep/spec.md` (this file).
- `specs/064-disk-sweep-and-infra-health/spec.md`: the three marks of
  section 4.
- `docs/delivery-system-design.md`: this spec under `## Children`.

The implementation PR:

- `tools/scheduler/test/e2e-sweep.test.ts`: in the alarm case, capture
  `w.deps.log` (as `capture` does in `e2e-8.test.ts`) and add the assertions
  of AC-4.
- `tools/scheduler/test/e2e-10.test.ts`: in spec 100's full-temp-volume
  test, add the assertions of AC-5.

No code, schema, prompt or agent definition changes, and no network
listener, outbound call or shell execution is added: the list in AC-2
describes commands that `main` already runs.

`tools/scheduler/` and `docs/delivery-system-design.md` are sensitive paths,
so the security review applies to both PRs (spec 006 AC-9). This spec plans
no change to the charter, to a protected maintainer decision, to the
sensitive-path list, to the security review's criteria or instructions, or
to what decides that a sensitive diff gets the security review, that both
reviews must approve, or that a sensitive path must be listed in the spec.
The two test files gain assertions only.

## 6. Verification

- Spec PR: `pnpm test` from the repository root passes (the spec-present
  gate and the design-tree check accept this spec and its `## Children`
  entry). `git diff main -- specs/064-disk-sweep-and-infra-health/spec.md`
  shows the three marks and no other change (AC-3).
- Implementation PR: `pnpm install --frozen-lockfile` then `pnpm test` from
  the repository root pass, and `pnpm -F @panelator/scheduler typecheck` is
  clean (AC-6). `git diff main --stat` lists the two test files and no other
  (AC-6).
- The new assertions are shown to bite: with the `standing-outage` assertion
  of AC-4 changed to expect cause `ENETUNREACH`, the alarm case fails; with
  the `disk-sweep-alarm` count of AC-5 changed to 2, spec 100's test fails.
  The PR says both were tried and reverted.

## 7. Open decisions

None.
