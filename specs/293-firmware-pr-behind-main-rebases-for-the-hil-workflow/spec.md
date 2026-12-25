# 293. A firmware PR whose branch was cut before `main` gained the HIL workflow is rebased onto `main`, not blocked

Status: written 2026-12-18 from the delivery-system design for issue #626;
specs derived from that design need no maintainer approval (design section
11). Amends [070-test-board](../070-test-board/spec.md) AC-3 (a head without
the HIL workflow blocks only when a rebase onto `main` would not give it the
file), marked in this spec's PR (spec 039). Spec 070 is built (its building
issue #132 is closed), so the mark is plain and this spec's build carries it
out.
Class: bug. Domain: automation (sensitive path tools/scheduler/, process-spec
section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": firmware is tested on a real test
board), section 4 (the chain has no human stops: a chain either goes on or
reaches a terminal state) and section 10 ("Small work skips layers": a bug
spec hangs directly off a top design);
[ADR 0013](../../docs/decisions/0013-test-board-gate-before-firmware.md) (the
board gate is built before the HIL workflow, and the block for a missing
workflow resumes by itself when the workflow lands);
[070-test-board](../070-test-board/spec.md) AC-3 (the block this spec
narrows) and section 4 ("A missing workflow blocks rather than lets firmware
through");
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-7 (the loop's test of a `paths` condition) and AC-8 (the resume's
`rebase_push`);
[097-verify-rebases-conflicting-pr](../097-verify-rebases-conflicting-pr/spec.md)
AC-1 and AC-2 (verify already rebases a PR that cannot be verified as it
stands, with the same action);
[125-paths-block-ends-by-age](../125-paths-block-ends-by-age/spec.md) AC-1
and AC-2 (the gate's block carries `source: "gate"` and never ends by age);
[106-firmware-project-and-hil](../106-firmware-project-and-hil/spec.md) AC-8
(the workflow, on `main` since that spec was built).

## 1. Goal

A firmware PR whose head has no `.github/workflows/<firmware.hil_workflow>`
only because its branch was cut before `main` gained that file is rebased
onto `main` in verify and verified again on the new head. It is not blocked,
no finding is filed and nothing is counted. The block of spec 070 AC-3 stays
for the two cases in which a rebase would not give the head the file: `main`
does not have it either, or the PR itself removes it.

### What is wrong today (spec agent's reading of the code, 2026-12-18)

`boardGate` in `tools/scheduler/src/firmware/gate.ts` tests only whether the
PR's head has the workflow file (`headHas(worktree, sha, path)`). When it
does not, the gate returns a block whose `main_sha` is main's head at that
moment, and the machine's `firmwareBlock` turns it into a blocked record with
the condition `{ kind: "paths", paths: [<the workflow>], main_sha, source:
"gate" }`, a finding that says the workflow "does not exist", and a comment
on the issue.

The loop ends such a block only by `#pathsChanged`
(`tools/scheduler/src/service/loop.ts`): never while main's head equals
`main_sha`, and afterwards only when `git diff --name-only <main_sha> <head>`
names the workflow file. Spec 125 AC-2 keeps a gate block from ending by age.

Spec 070 was written when no HIL workflow existed (ADR 0013), so "the head
lacks the file" meant "`main` lacks the file", and the block waited for
`main` to gain it. Since spec 106 `.github/workflows/hil.yml` is on `main`.
A firmware PR whose branch was cut before that, or whose work was restored
from such a branch (spec 268, spec 284), now lacks the file while `main` has
it. The gate blocks it, anchored at a `main` that already holds the file, so
no later diff names the file unless someone edits `hil.yml` again. The chain
holds no claim and no slot, the issue stays `in-progress`, and the finding
asks for a workflow that exists. A rebase onto `main`, which the resume would
do first, would have given the head the file at once.

### The fix

*(agent's call)* The gate tells the three cases apart, and only one of them
changes:

1. **`main` lacks the file.** Blocked as today. This is the case spec 070
   AC-3 and ADR 0013 were written for.
2. **`main` has the file and the branch was cut before it landed** (the
   merge base of the PR's head and main's head lacks the file). The chain
   takes the existing `rebase_push` action and verifies again, as the resume
   of spec 060 AC-8 does after a block and as spec 097 does for a PR that
   conflicts with `main`. A clean rebase gives the head the file and verify
   goes on to the HIL check; a conflict goes to the fix stage as spec 024's
   `rebase_conflict`.
3. **`main` has the file and the PR removes it** (the merge base has it,
   the head does not). Blocked as today; section 2 says why.

*(agent's call)* Rebase, and not "treat the block's condition as already
holding" (the issue names both). Changing only the loop's test would still
block first: the finding "the workflow does not exist" would be filed and
turned into an issue for work that is already done, the issue would be
commented, and the chain would give up its slot for a tick, all to reach the
same rebase. Deciding at the gate reaches it with none of that. The loop's
test is then right as it is: a record the corrected gate writes is anchored
at a `main` that lacks the file, so the first later diff that names the file
is the commit that adds it.

## 2. Out of scope

- **A PR that removes or renames the HIL workflow** (case 3). It blocks as
  spec 070 AC-3 says, unchanged. A rebase cannot help it, and the fix stage
  must not be asked to restore a file the PR's spec has it remove. Retiring
  or renaming the board's workflow also needs `firmware.hil_workflow`
  changed, which the scheduler reads at service start, so no chain can carry
  it unattended; it stays a merge for the maintainer, as
  [291-firmware-paths-match-the-hil-workflow](../291-firmware-paths-match-the-hil-workflow/spec.md)
  section 2 records. The record is dropped when the issue closes.
- **The loop's test of a blocked record** (`#blockHolds`, `#pathsChanged`,
  `blockEndsWhen` in tools/scheduler/src/service/loop.ts), spec 060 AC-7 and
  spec 125 AC-2: unchanged. A gate block still does not end by age.
- **A gate record written before this change** whose `main_sha` already has
  the file. The scheduler's `blocked/` directory held no record on
  2026-12-18 (spec agent's read of the state directory), so nothing is
  migrated. Section 6's live check looks again at deploy.
- The block's finding, its comment and the condition's shape for cases 1
  and 3; the `board` block (spec 070 AC-5, AC-6); the HIL check's reading
  (spec 070 AC-2); `firmware.paths` (spec 291).
- The rebase itself: `rebase_push`, its lease, spec 024's merge-aware rule
  and the `rebase_conflict` path are used as they are.
- The HIL workflow file and everything under .github/ and tools/hil/: not
  changed.
- The sensitive-path list, the security review criteria and instructions,
  and what routes a sensitive diff to the security review: not changed.
  tools/scheduler/ is sensitive, so the security review runs on the
  implementation PR.

## 3. Acceptance criteria

"Given" states use the driver tests' worlds, the machine's `transition` and
the recorded worlds of the firmware end-to-end file, as spec 070's tests do.
*Firmware PR*, *the HIL check* and *the board* are as spec 070 section 3
defines them. *The workflow* is the path
`.github/workflows/<firmware.hil_workflow>`. *Main's head* is the commit
`origin/main` names when the gate runs, read once (AC-1). *The merge base* is
the commit `git merge-base <main's head> <the PR's head>` prints.

- AC-1. **The gate reads main's head once.** Given a firmware PR at verify
  whose head lacks the workflow, when `boardGate` runs, then it resolves
  `origin/main` to a commit once, and every test of AC-2 to AC-4 and every
  `main_sha` it returns use that commit. Given the head has the workflow,
  then main's head is not read for this test and the gate goes on as today.
- AC-2. **`main` lacks the workflow: blocked as today.** Given the PR's head
  lacks the workflow and main's head lacks it too, then the gate returns
  spec 070 AC-3's block (`{ block: "workflow", path, files, main_sha }`) and
  the chain blocks with the condition, finding and comment of spec 070 AC-3
  as amended by spec 125 AC-1, unchanged.
- AC-3. Amended by [473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) AC-8: for a stacked head the head it was stacked on takes the merge base's place. **The branch is behind the workflow: rebased, not blocked** (amending
  spec 070 AC-3, which blocked every head without the file). Given the PR's
  head lacks the workflow, main's head has it and the merge base lacks it,
  then:
  - the gate returns `{ behind: "workflow", path, main_sha }`, which is not
    a block; it reads no HIL check and does not read the board's state;
  - the driver's `verifyEvent` writes the service-log record `{ kind:
    "hil-workflow-behind", issue, pr, path, main_sha }` and returns the
    `checks` event with `status: "pending"` and the new optional member
    `firmwareBehind: { path, main_sha }`, whatever the required checks
    report on the old head;
  - the machine's `verifyChecks` answers an event that carries
    `firmwareBehind` before anything else: the stage stays `verify`,
    `checkRerun` is null and `unchangedWithoutVerdict` false (the head is
    about to change), the history gains `firmware gate: <path> is on
    origin/main <main_sha> and not on this branch, which was cut before main
    gained it; rebasing onto origin/main`, and the actions are `rebase_push`
    then `verify`;
  - `blocks`, `fixes`, `conflictRounds`, `board_bricks` and `state.blocked`
    are unchanged; no `block`, `comment`, `finding` or `notify` action is
    returned, no `blocked/<issue>.json` is written, and the chain keeps its
    claim and its slot.

  Given the rebase is clean, then the pushed head has the workflow, the next
  verify's gate finds it and goes on to the HIL check as spec 070 AC-2 says.
  Given the rebase conflicts, then spec 024's `rebase_conflict` applies as
  after any `rebase_push`.
- AC-4. **The PR removes the workflow: blocked as today.** Given the PR's
  head lacks the workflow, main's head has it and the merge base has it too,
  then the gate returns spec 070 AC-3's block and the chain blocks as in
  AC-2. Given `git merge-base` prints no commit or fails, then the same
  block is returned (a head the gate cannot place is not rebased on a
  guess).
- AC-5. **The rebase cannot repeat on an unchanged `main`.** Given AC-3's
  step was taken and its `rebase_push` did not conflict, when verify runs
  again with `origin/main` unchanged, then the gate does not return `behind`
  again. No counter enforces this; it follows from AC-3's test (section 4),
  and the test of AC-6's second bullet shows it: after one `rebase_push` the
  chain is at the HIL check, with exactly one `hil-workflow-behind` record
  in the service log.
- AC-6. **The issue's case, end to end.** Tests drive and assert:
  - in the driver's firmware tests, a world whose PR branch has a firmware
    file and no workflow, and whose `origin/main` gained the workflow after
    the branch was cut: one step leaves the claim at `verify`, pushes a
    rebased head that has the workflow (`git cat-file -e <head>:<path>`
    succeeds on origin's branch), writes no blocked record, appends nothing
    holding `cannot be tested on the board` to the findings queue, posts no
    comment on the issue, and logs `hil-workflow-behind` then
    `rebase-pushed`; a second step with a passing HIL check on the new head
    reaches `review`. This test fails on `main` before the change (the first
    step ends `blocked`);
  - in the recorded firmware worlds, a chain whose implement stage opens a
    firmware PR from a `main` without the workflow, `main` gaining the
    workflow before verify first runs (the implement script moves `main`),
    and a passing HIL check on any head: the chain merges with no blocked
    record at any tick, no finding holding `cannot be tested on the board`,
    one `hil-workflow-behind` record and `blocks` 0;
  - in the driver's firmware tests, a PR that deletes the workflow from a
    branch cut after `main` had it: the step ends `blocked` with spec 070
    AC-3's condition and finding (AC-4);
  - the same branch-behind world as the first bullet with the PR also
    changing a file that `main` changed since: the step leaves a
    `rebase_conflict` pending and no blocked record (AC-3);
  - in the machine's tests, `transition` of a `verify` state with a `checks`
    event carrying `firmwareBehind`: the state, history line and actions of
    AC-3, also when the same event carries `conflicts: true`.

  The existing tests of spec 070 AC-3 and spec 125 AC-8 (a head without the
  workflow on a `main` without it blocks; `main` gaining the file resumes it;
  48 hours do not) pass unchanged: in their worlds `main` lacks the workflow
  when the gate runs, which is AC-2.
- AC-7. **The document says so.** `tools/README.md`'s sentence on the gate
  ("A head without the HIL workflow waits for `main` to gain it.") becomes:
  a head without the HIL workflow is rebased onto `main` when `main` has the
  workflow and the branch was cut before it landed, and otherwise waits,
  blocked, for `main` to change the workflow's path.

## 4. Design notes (agent's calls)

- **The merge base, not "is the branch behind main".** What decides whether
  a rebase gives the head the file is whether the PR's own commits remove
  it. The merge base answers that exactly: if it lacks the file, the PR's
  commits did not delete it (there was nothing to delete), so replaying them
  onto a `main` that has the file leaves the file in place. If the merge
  base has it, the PR removed it, a rebase replays the removal, and case 3's
  block is reached without a pointless push. A test on the PR's changed-file
  list would not do: `git diff --name-only` with rename detection lists a
  renamed workflow under its new name only.
- **Why it cannot loop** (AC-5). `behind` needs a merge base that lacks the
  file and a main's head that has it, so the two differ and `rebase_push`
  either moves the head or conflicts. After a clean rebase the head's merge
  base with `origin/main` is the `origin/main` it was rebased onto. If that
  commit has the file, so does the head (AC-3 goes on to the HIL check). If
  `main` lost the file in between, it is AC-2's block. A second `behind`
  therefore needs `main` to have moved again, and each one consumes a commit
  of `main`, as any PR that follows a moving `main` does.
- **One read of main's head** (AC-1). The gate today tests the head first
  and reads `origin/main` afterwards for `main_sha`. Another chain's fetch
  can land between the two, so with three tests the commit the gate judged
  and the commit it records could differ, and a block could again be
  anchored at a `main` that has the file. Resolving the ref once removes
  that.
- **`rebase_push` then `verify`, with no wait between.** The step is the
  resume's (spec 060 AC-8) without a block before it. Verify on the new head
  finds the workflow and then waits for the HIL check in the ordinary
  pending window, which `rebase_push` restarts when it pushes.
- **Nothing is told to anyone.** The rebase is the chain's ordinary work,
  like spec 097's. The history line and the service-log record are the
  trace; the issue gets no comment because nothing waits on anyone.
- **Why the required checks' status is ignored on that step.** They ran on
  a head that is about to be replaced, as when the gate returns a block
  today (`verifyEvent` returns the block before it reads the summary's
  status).

## 5. Interfaces and files

The implementation changes these files and no other. In this section only a
path the implementation may change is in backticks.

- `tools/scheduler/src/firmware/gate.ts` (sensitive path): `boardGate`
  resolves main's head once and returns the block or `{ behind: "workflow";
  path: string; main_sha: string }` as AC-1 to AC-4 say; the result type
  gains that member.
- `tools/scheduler/src/chain/types.ts` (sensitive path): the `checks` event
  gains `firmwareBehind?: { path: string; main_sha: string }`.
- `tools/scheduler/src/chain/driver.ts` (sensitive path): `verifyEvent`
  passes a `behind` result on and writes the service-log record (AC-3).
- `tools/scheduler/src/chain/machine.ts` (sensitive path): `verifyChecks`
  answers `firmwareBehind` (AC-3).
- `tools/scheduler/test/firmware-driver.test.ts` (sensitive path): AC-6's
  first, third and fourth bullets.
- `tools/scheduler/test/e2e-firmware.test.ts` (sensitive path): AC-6's
  second bullet.
- `tools/scheduler/test/chain.test.ts` (sensitive path): AC-6's last bullet.
- `tools/scheduler/test/helpers/` (sensitive path): only if a world needs a
  helper to move `main` after the PR's branch is cut.
- `tools/README.md`: AC-7.
- `dev-logs/`: the implementation's log.

Not changed: tools/scheduler/src/service/loop.ts, the schemas (a `checks`
event is never a claim's pending event, so the claim schema does not describe
it), the HIL workflow under .github/workflows/, tools/hil/ and agents/. The mark
on spec 070 AC-3 is written by this spec's PR; the implementation does not
change that file.

**The tests that pin what this spec changes.** Searched on 2026-12-18 in
every test file of the repository: "spec 070" with its AC-3, the gate's
block literal (`block: "workflow"`), the finding's and the comment's texts
("cannot be tested on the board"), the condition's source value "gate", the
workflow's configuration key (hil_workflow), the imports of the gate module,
and the README's sentence.

- No existing assertion becomes false. The driver's firmware test listed
  above has "blocks with a finding when the head has no HIL workflow", whose
  world's `main` has no workflow (AC-2); the end-to-end firmware test listed
  above has "waits for main to gain the HIL workflow, then verifies and
  merges" and "does not end the wait for the HIL workflow by age", whose
  worlds start from a `main` without the workflow (AC-2); the machine test
  listed above builds the gate's block event by hand in its spec 125 group.
  Each of the three files gains the tests of AC-6.
- Hits that need no change: the loop's spec 125 test (loop-6.test.ts) and
  the text test of a block's end (block-ends-when.test.ts), which hold a
  gate condition and the loop's unchanged test of it; the schema test
  (schema.test.ts), which validates the condition's source values; the
  configuration and release tests, which only build a firmware block. No
  test file imports the gate module directly, and no test asserts the
  README's sentence.

## 6. Verification

- `pnpm test` passes (`pnpm test:affected` runs the whole suite or the
  scheduler's tests for this diff, as AGENTS.md says), and
  `pnpm -F @panelator/scheduler typecheck` is clean, with the tests of AC-6
  added.
- AC-6's first bullet is shown to fail for the right reason: the
  implementation PR quotes its output against `main`'s gate (the step ends
  `blocked`) and its passing output with the change.
- No hardware check is asked for. The change is to what the scheduler does
  before any HIL check is read, and the tests show it with the mocked GitHub
  and local repositories; nothing is flashed and nothing on a panel is
  looked at (the rig has no panel, hardware/status.yaml).
- Live check after deploy: `ls <state>/blocked/`. A record whose condition
  has `source: "gate"` and whose `main_sha` commit has the workflow
  (`git cat-file -e <main_sha>:<path>` succeeds) was written by the earlier
  gate and is not resumed by this change; the implementation's dev-log names
  each such issue, or says there is none, and a record found is reported as
  a finding.

## 7. Open decisions

None.
