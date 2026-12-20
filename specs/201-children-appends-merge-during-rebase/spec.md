# 201. Bullets two PRs add at the same point of a design's Children list merge during the scheduler's rebase

Status: written 2026-12-09 from the delivery-system design for issue #421
(plan #419); specs derived from that design need no maintainer approval
(design section 11). Marks
[001-scheduler-core](../001-scheduler-core/spec.md) AC-16 (amended by AC-1
here: a conflict made only of Children bullets added at the same point is
resolved during the rebase and goes to no fix) and
[024-rebase-respects-merged-main](../024-rebase-respects-merged-main/spec.md)
AC-2 (amended by AC-3 here: such a conflict against a branch holding a merge
is resolved by merging `origin/main` into the branch). Both are built; this
spec's own build carries out the amendments, and the marks are plain.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design; every design lists its children under `## Children`);
[001-scheduler-core](../001-scheduler-core/spec.md) AC-16 (the worktree is
rebased before a stage; a conflict goes to fix);
[024-rebase-respects-merged-main](../024-rebase-respects-merged-main/spec.md)
AC-1 and AC-2 (`rebaseOntoMain`'s rules for a head holding main and for a
branch holding a merge) and its `rebase_conflict` fix input;
[097-verify-rebases-conflicting-pr](../097-verify-rebases-conflicting-pr/spec.md)
AC-2 (verify's `rebase_push` uses the same rebase);
[031-design-files-children](../031-design-files-children/spec.md) (the form of a
`## Children` bullet).

## 1. Goal

When two chains' PRs each add a bullet at the same point of a design's
`## Children` section, the scheduler's rebase keeps both bullets and goes on,
instead of raising `rebase_conflict` and spending a fix run and a further
verify on it. A conflict anywhere else, or one that changes a line either side
did not add, still goes to the fix stage as today.

### What the conflicts were

The fix inputs of the `rebase_conflict` transitions the issue names
(`runs/<issue>-fix-1-*/input.json` in the scheduler's state directory) name
these paths:

| Issue | Conflicted paths | Kind |
| --- | --- | --- |
| #187 (spec 090) | `docs/delivery-system-design.md` | `## Children`: main added spec 089's bullet, the branch spec 090's, at the list's end |
| #188 (spec 091) | `docs/delivery-system-design.md` | `## Children`: specs 090 and 091 |
| #189 (spec 092) | `docs/delivery-system-design.md` | `## Children`: specs 091 and 092 |
| #190 (spec 093) | `docs/delivery-system-design.md` | `## Children`: specs 092 and 093 |
| #199 (spec 095) | `docs/delivery-system-design.md`, `specs/026-event-store/spec.md` | `## Children`, and two marks on the same text of spec 026 |
| #251 | `tools/scheduler/test/e2e.test.ts` | code |
| #37 | `schemas/scheduler/event.json`, `tools/scheduler/bin/scheduler.ts`, `tools/scheduler/src/schema/validate.ts` and others | code |

Every fix run that resolved a `## Children` conflict did the same thing: it
kept both bullets, main's first. Four of the seven conflicts were that and
nothing else, and a fifth would have been left with only its spec 026 marks.
The schema name list the issue mentions (#393) no longer exists: spec 187
registers every file under `schemas/scheduler/` by reading the directory.

### The fix, and why this option

*(agent's call)* `rebaseOntoMain` (`tools/scheduler/src/runner/worktree.ts`)
runs git with diff3 conflict markers. When git stops on a conflict, the
function resolves each conflicted file that holds only Children bullets added
at the same point (AC-1 gives the exact rule), keeping main's lines and then
the branch's, and continues. The first conflict it cannot resolve that way
aborts the whole operation and is reported as today. Every caller of
`rebaseOntoMain` gets this behaviour: the preparation before review and fix,
and verify's `rebase_push` (specs 060 and 097).

The issue offered two other options:

- **Keeping each list sorted, one entry per line.** This does not remove the
  conflict. Spec numbers are reserved in sequence, so two concurrent spec PRs
  carry adjacent numbers. In sorted order both insert after the same last
  bullet, and git conflicts on two insertions at the same point wherever that
  point is.
- **A union merge for those files in `.gitattributes`.** A merge driver
  applies to a whole file. On `docs/delivery-system-design.md` it would also
  join both sides of a real conflict in the design's prose, without markers
  and without a fix stage, which the issue rules out.

Resolving only the Children bullets adds no new review. The resolved file
holds main's bullets, already merged, and the branch's bullets, which its own
review judges. The PR's diff against main is the same as before the rebase.
The design-tree check in `pnpm test`, which CI runs on the pushed head, still
validates the section.

## 2. Out of scope

- Conflicts that are not pure insertions into a `## Children` section of a
  design. This covers two marks on the same text of another spec (#199's
  spec 026), code and test files (#251, #37), and a Children bullet that one
  side edits while the other side adds next to it. They go to the fix stage
  unchanged, with spec 024's fix input.
- The fix stage, its prompt and spec 024's `rebase_conflict` fix input and
  history text: unchanged. `MAX_CONFLICT_ROUNDS` and `conflict_gone`
  (spec 024 AC-3, AC-4): unchanged.
- How specs are numbered, and where a spec PR places its bullet: unchanged.
- The chain machine, the event and claim schemas, the stage prompts and
  `agents/scheduler.yaml`: unchanged.
- GitHub's own merge of the PR: the scheduler merges a head that its rebase
  has already brought up to date, so GitHub does not see this conflict.

## 3. Acceptance criteria

`rebaseOntoMain` criteria are tested in
`tools/scheduler/test/worktree.test.ts` with `repoPair()` and
`ensureWorktree`, as its spec 024 tests are. Driver criteria are tested with a
driver harness (`setup(...)` with a real origin, as in
`tools/scheduler/test/driver-3.test.ts`).

- AC-1. **A Children-only conflict is resolved during the rebase.** Given a
  linear branch (no merge commit in `origin/main..HEAD`) that `origin/main` is
  not an ancestor of, when `rebaseOntoMain` rebases it and git stops on a
  commit, then each conflicted path is resolvable when all of these hold:
  - its path is `docs/delivery-system-design.md`, `docs/product-spec.md` or
    `docs/designs/<name>.md`;
  - git reports a content conflict on it (both sides modified the file), not
    an add/add, modify/delete or rename conflict;
  - each conflict hunk in the file, written with diff3 markers (git run with
    `-c merge.conflictStyle=diff3`, whatever the ambient config), has an empty
    base part (nothing between `|||||||` and `=======`);
  - the last line before the hunk's `<<<<<<<` line that begins with `## ` is
    exactly `## Children`;
  - each side's lines are whole Children bullets: there is at least one line,
    the first begins with `- `, every other line begins with `- ` or with a
    space (a planned child's indented key and continuation lines), and none is
    blank.

  Given every conflicted path of that stop is resolvable, then each hunk is
  replaced by main's side followed by the branch's side, with the marker lines
  removed. Main's side is the side the rebase applies onto, the `<<<<<<<`
  side; the branch's side is the commit being applied, the `>>>>>>>` side. The
  paths are staged, and the rebase continues with the bot identity and no
  editor (`GIT_EDITOR=true`), keeping the commit's message. This repeats for
  every later stop. Given the rebase then completes, the function returns
  `{ ok: true, moved: true, resolved }`, where `resolved` lists each resolved
  path once, sorted. When nothing was resolved, the return value carries no
  `resolved` key.
- AC-2. **Any other conflict is reported as today.** Given a stop with at
  least one conflicted path that AC-1 does not find resolvable, then the
  rebase is aborted (`HEAD`, the tree and the index are as before the call,
  including any stop resolved earlier in the same rebase), and the function
  returns `{ ok: false, conflict }`. `conflict` is git's output from every stop
  in order, so it names every conflicted path, as spec 024's fix input needs.
  This holds when the other conflict is in a different file of the same stop,
  and when it is in a hunk of a design file outside `## Children`, or a
  Children hunk whose base part is not empty (one side edited an existing
  bullet).
- AC-3. **The same for a branch holding a merge.** Amends spec 024 AC-2.
  Given `origin/main..HEAD` holds a merge commit and `git merge-tree
  --write-tree` reports a conflict, then the worktree merges `origin/main`
  into `HEAD` (`git merge --no-edit`, with diff3 markers and the bot
  identity). Given every conflicted path is resolvable under AC-1's rule, then
  the hunks are resolved as AC-1 says (main's side is the `>>>>>>>` side
  here, the branch's the `<<<<<<<` side), the paths are staged, the merge is
  committed with git's default merge message, and the function returns
  `{ ok: true, moved: true, resolved }`. Otherwise the merge is aborted, the
  tree is as before, and the function returns `{ ok: false, conflict }` with
  `merge-tree`'s output, as today. A clean `merge-tree` result still returns
  `{ ok: true, moved: false }` and changes nothing (spec 024 AC-2 unchanged
  there).
- AC-4. **The driver records the resolution.** Given `rebaseOntoMain` returns
  `resolved`, then the driver logs `{ kind: "rebase-children-resolved",
  issue, stage, paths }`, with `stage` set when one is known. It does this at
  both callers: the preparation before a stage
  (`tools/scheduler/src/chain/driver.ts`, the call before review or fix) and
  `rebasePush`. Everything else is as for any clean rebase that moved the
  head: before review it is undone if the run ends without a result (spec 015
  AC-1); before fix it is pushed (spec 149 AC-1); in `rebasePush` it is pushed
  with a lease and bound as the PR's head (spec 060 AC-8, spec 097 AC-2). No
  `rebase_conflict` is raised.
- AC-5. **A pending conflict that has become resolvable is gone.** Given a
  chain in fix with `conflictPending` set, when the preparation's check-only
  rebase now succeeds because AC-1 resolves the conflict, then spec 024 AC-4
  applies as for any conflict found gone. The rebase is reset to the head
  before it, `conflict-gone` is logged and `conflict_gone` is returned, so no
  agent runs. The next preparation's rebase resolves the conflict again and is
  pushed or reviewed as AC-4 says.
- AC-6. **The tests pin it.** `tools/scheduler/test/worktree.test.ts` gains a
  `describe("rebaseOntoMain resolves Children appends (spec 201)")` block with
  these tests:
  - (a) main and the branch each append one bullet at the end of
    `docs/delivery-system-design.md`'s `## Children` section. The rebase
    returns `moved: true` with `resolved:
    ["docs/delivery-system-design.md"]`, the section holds main's bullet then
    the branch's, the file has no marker line, and the branch commit keeps its
    message and author.
  - (b) the same with a planned child (a `- planned:` bullet with indented
    `title:` and `brief:` lines) on one side, in a `docs/designs/<name>.md`
    file.
  - (c) a branch of two commits whose second commit conflicts that way.
  - (d) a Children conflict plus a conflict in another file in the same stop:
    `ok: false`, `conflict` names both paths, and `HEAD` and the tree are
    unchanged.
  - (e) a conflict in a design's prose outside `## Children`: `ok: false`.
  - (f) a Children hunk where one side edits an existing bullet: `ok: false`.
  - (g) a Children-only conflict in `specs/<n>/spec.md` (not a design path):
    `ok: false`.
  - (h) AC-3 for a branch holding a merge: a merge commit is added and its
    second parent is `origin/main`.
  - (i) a first stop resolved and a later stop not resolvable: `ok: false`,
    `HEAD` and the tree unchanged.
  - (j) with `merge.conflictStyle=merge` in the repository's config, (a)
    still resolves.

  The existing spec 024 tests pass unchanged. A driver test in
  `tools/scheduler/test/driver-3.test.ts` (or a new
  `tools/scheduler/test/driver-children-rebase.test.ts`) drives a chain with
  a PR whose branch and main each appended a Children bullet. It asserts:
  - no `rebase_conflict` pending event and no fix stage;
  - the `rebase-children-resolved` log record;
  - through `rebasePush` in verify, the pushed head bound as the PR's head.

## 4. Interfaces and files

No schema, config key, stage prompt, event kind or state file format changes;
`rebase-children-resolved` is a service log record. The implementation PR
edits:

- `tools/scheduler/src/runner/worktree.ts`: `rebaseOntoMain` runs the rebase
  and the merge with diff3 markers and resolves Children-only conflicts as
  AC-1 to AC-3 say. Its return type gains `resolved?: string[]` on the `ok:
  true` branch. A helper that takes a conflicted file's text and returns the
  resolved text, or null when AC-1's rule does not hold, is exported for the
  tests.
- `tools/scheduler/src/chain/driver.ts`: logs `rebase-children-resolved` at
  both callers (AC-4).
- `tools/scheduler/test/`: the tests of AC-6, in
  `tools/scheduler/test/worktree.test.ts` and
  `tools/scheduler/test/driver-3.test.ts` or a new driver test file there.
- This spec PR adds this spec, the amendment marks on spec 001 AC-16 and
  spec 024 AC-2, and this spec's line under `## Children` in
  `docs/delivery-system-design.md`.

`tools/scheduler/` is a sensitive path (`agents/sensitive-paths.txt`), and so
is `specs/001-scheduler-core/spec.md`, which this spec PR marks, so the
security review applies. The change edits only the chain's own branch in its
worktree, through the push it already makes with a lease. It resolves
mechanically only lines both sides added inside a design's `## Children`
section, which the design-tree check validates and which carry no maintainer
decision. Every other conflict still reaches the fix stage and review. It
touches no gate, bound, label rule, permission or token handling. It plans no
change to the charter, to a protected maintainer decision, to the
sensitive-path list, to the security review criteria or instructions, or to
what decides that a sensitive diff gets the security review.

## 5. Verification

> Amended by [354-verification-results-match-the-completed-tree](../354-verification-results-match-the-completed-tree/spec.md) AC-5: the source-reversion experiment puts test (i) in the failing set because it needs the later stop's conflict output.

- `pnpm test` from the repository root passes and
  `pnpm -F @panelator/scheduler typecheck` is clean.
- Checked by hand once while implementing, not committed: with the source
  changes in `worktree.ts` reverted and the tests kept, tests (a), (b), (c),
  (h), (i), (j) and the driver test fail, and only (d) through (g) pass, pinning
  behaviour that is unchanged. Test (i) fails because AC-2 requires git's
  output from every stop: without the change only the first stop is reported,
  so the later conflicting path is missing.
- After the change lands, at two slots: the `chain.transition` events with
  event `rebase_conflict` whose fix input names only a design's `## Children`
  fall to zero. The service log shows `rebase-children-resolved` records in
  their place.

## 6. Open decisions

None.
