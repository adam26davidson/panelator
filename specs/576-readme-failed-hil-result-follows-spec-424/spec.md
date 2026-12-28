# 576. tools/README.md tells a failed HIL result in the issue track's order, with spec 424's block on main

Status: written 2026-12-28 for issue #1801 (a finding of the plan and
implement stages of issue #1775, spec 440). Specs derived from the
delivery-system design need no maintainer approval (delivery-system design
section 11). No marks: spec 405 AC-5 and spec 440 AC-7, which ask the same bullet to
say what they say, still hold after this spec's build (AC-1). The spec changes only `tools/README.md` and asks
nothing of the scheduler that specs 405, 424 and 440 do not already ask and
`main` does not already do. Not a correction of a landed spec (spec 200):
spec 424's interfaces and files section names no README text, so the fix is
no edit to a spec's text, test or code that one of its criteria asks for; it
is a documentation change of its own. No ADR. *(agent's call)*
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": firmware PRs wait on the board's
check) and section 10 ("Small work skips layers": a tooling spec hangs
directly off a top design);
[405-failed-hil-result-is-judged-once](../405-failed-hil-result-is-judged-once/spec.md)
AC-1 to AC-4 (the judged result, its re-run after a fix that pushed nothing,
`failed_step`);
[424-no-fix-or-rescue-for-a-check-failing-on-main](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md)
AC-2 to AC-6 (the re-run before any fix or block, the `main_green` block of a
counted HIL failure that main's latest run shares, its refund and its
release);
[440-board-failure-after-main-update-is-run-again](../440-board-failure-after-main-update-is-run-again/spec.md)
AC-7 (the sentence on a head the scheduler updated from main).

## 1. Goal

The bullet `**The scheduler.**` of the HIL part of `tools/README.md` (on
`main` at line 463, the bullet that begins `Verify re-runs the workflow run of
a \`rig\` result`) is where a reader learns what the scheduler does with a
failed `hil` result. It still opens that account with spec 405's order: `A
failed result sends the chain to the fix stage once (spec 405): ...`, and only
afterwards adds `On the issue track the first failed run of a head is re-run
once before any fix (spec 424).` A reader who stops at the first sentence
gets the behaviour from before spec 424. And the bullet says nothing of spec
424 AC-2 to AC-6: a counted HIL failure whose tests main's latest HIL run
also fails blocks the chain with a `main_green` condition instead of starting
a fix, the block returns the fixes charged to that failure, and the chain
resumes when main's check clears or main moves. `tools/README.md` has no
mention of `main_green` at all.

This spec rewrites the failed-result part of that bullet so it gives the
steps in the order `tools/scheduler/src/chain/machine.ts` takes them on the
issue track, and adds the block, its refund and its release. The behaviour
is that of `main`; nothing in the scheduler changes.

## 2. Out of scope

- Any change to the scheduler, the HIL harness, a workflow, a test or a
  spec's text. The behaviour described is the behaviour on `main`.
- The rest of the bullet: the `rig` re-runs (spec 361), soak cleanliness
  (spec 420) and invalid output keep their sentences as they are, and spec
  440 AC-7's content stays.
- The block of a failed required check on main (spec 404). The README part on
  HIL describes the HIL check only; the required checks' block is not
  added here.
- Issue #1724 (stale suite positions of three HIL sections in the same
  file), a different passage.

## 3. Acceptance criteria

All criteria concern the bullet `**The scheduler.**` of the HIL part of
`tools/README.md` (the one that begins `Verify re-runs the workflow run of a
\`rig\` result`), called *the bullet* below. *The failed-result account* is
the part of the bullet from the sentence that now begins `A failed result
sends the chain to the fix stage once (spec 405)` up to, not including, the
sentence `An output that does not validate cannot be re-run and counts as
failed at every read.` The wording is the implement stage's; each criterion
says what the text must state.

- AC-1. **The issue track's order comes first.** Given the bullet after this
  spec's build, when a reader reads the failed-result account, then its
  first sentence about a failed (not `rig`) result is about the issue track
  and says that the first failed run of a head is re-run once (`hil-rerun`
  with `cause: "judged"`) before any fix or block on main, whatever main
  shows and whether or not the issue carries spec 404's label (spec 424
  AC-4). No sentence before that one says that a failed result sends the
  chain to the fix stage. The account then gives, in this order:
  1. spec 440's step, keeping what spec 440 AC-7 asks: on a head that
     differs from an approved head only by the scheduler's update from main
     with the patch unchanged, a second failed run that fails none of the
     tests the first failed is run once more without a fix; a repeated test
     or a third failed run is judged as any failure; each failure left
     uncounted is filed as a finding naming its tests;
  2. the comparison with main (AC-2 here);
  3. the fix, when the comparison does not block, and spec 405's rule for a
     result still the head's latest at a later verify (a fix that pushed
     nothing): verify re-runs its workflow run (`hil-rerun` with `cause:
     "judged"`), waits and judges the new result as a first one, and the
     transition's `failed_step` names the failed tests.
  The account says that on the spec and design tracks a failed result goes
  to the fix stage once as spec 405 has it, with no re-run before the fix and
  no comparison with main. So the README still says what spec 405 AC-5 asks
  (a failed result sends the chain to the fix stage once, and verify re-runs
  its workflow run with `cause: "judged"` when it is still the head's latest
  result at a later verify) and what spec 440 AC-7 asks; this criterion
  changes where those statements stand, not what they say, and neither
  criterion is amended.
- AC-2. **The block on main.** Given the bullet after this spec's build, then
  the failed-result account says that on the issue track, once the head's
  re-run has failed too, the scheduler reads main's latest completed HIL
  result (a run on `main` that posted the `hil` check, soaks excluded), and
  when that result failed with a test in common with the PR's failed tests,
  no fix and no rescue starts: the chain blocks with a `main_green` condition
  naming the check, the tests in common, main's workflow run and SHA; it
  files one finding that stops the pipeline, comments on the issue, and asks
  GitHub to re-run main's failing workflow run (spec 424 AC-2 and AC-3). It
  also says that a main result that passed, failed only other tests, names no
  test or could not be read does not block, and the fix runs; that an issue
  carrying spec 404's label is not compared with main; and that at
  `MAX_BLOCKS` blocks the fix runs instead of a further block.
- AC-3. **The refund.** Given the bullet after this spec's build, then it says
  that the block returns the fixes already charged to that failure (the same
  check and a failed test in common), not below 0, with the history line
  `block: returned <n> fixes`, and that it ends a rescue only when the
  rescue's own first run is what blocked (spec 424 AC-5).
- AC-4. **The release.** Given the bullet after this spec's build, then it
  says that the tick tests the block at most once per `BLOCK_RECHECK_S`, and
  that it ends when `origin/main` has moved past the SHA recorded at the
  block or main's latest HIL result passes the tests or fails only other
  tests, an unknown or unreadable result never ending it; the chain then
  rebases the PR and verifies again, an unchanged head getting a fresh HIL
  run and no second re-run before a fix (spec 424 AC-6).
- AC-5. **Nothing else in the file changes.** Given the pull request of this
  spec's build, then it changes only `tools/README.md`, and in that file only
  the failed-result account of the bullet; the bullet's sentences before it
  (the `rig` re-runs, spec 361, `main`'s `rig` runs, spec 420) and the
  sentence on output that does not validate keep their text. Every spec the
  account names (405, 424, 440) is named by number, as the bullet names specs
  now.

## 4. Interfaces and files

- `tools/README.md`: the failed-result account of the bullet `**The
  scheduler.**` of the HIL part (AC-1 to AC-5). The file is not a sensitive
  path.

No other file changes. The behaviour described is in
tools/scheduler/src/chain/machine.ts (`blockOnHil`, `refundFixes`, the
re-run before a fix in `verifyChecksRead`) and
tools/scheduler/src/service/loop.ts (`BLOCK_RECHECK_S`, the test of a
blocked record), both read only.

The searches for tests that pin the changed text found none: the test files
that read `tools/README.md` (tools/scheduler/test/credentials.test.ts,
tools/recovery/test/absence.test.ts,
tools/recovery/test/runbook-inactive.test.ts,
tools/hardware-check/test/unit-acceptance.test.ts) assert other parts of the
file, and a search of the `*.test.*` files for `fix stage once`, `before any
fix` and `patch unchanged` finds only comments and test titles about the
scheduler's behaviour, not the README's text. So no test file changes.

## 5. Verification

- The review, by reading the bullet at the pull request's head against
  spec 424 AC-2 to AC-6, spec 405 AC-1 to AC-4, spec 440 AC-7 and
  tools/scheduler/src/chain/machine.ts, checks AC-1 to AC-4: the order of the
  account, and that each fact the criteria ask for is stated and agrees with
  the code.
- The review, on the list of changed files it is handed and the diff, checks
  AC-5: the list holds `tools/README.md` alone, and the diff changes no
  sentence of the bullet outside the failed-result account.
- `pnpm test` (CI's required `test` check) passes; no test asserts the
  changed text, so the change makes none fail.

## 6. Open decisions

None.
