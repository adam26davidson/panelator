# 521. A conflict that is gone runs the scope fix it displaced

Status: written 2026-12-27 by the spec stage for issue #1590 (a rebase conflict
that disappears sends a head that failed the scope gate to verify). A spec
derived from its parent design needs no maintainer approval of its own
(delivery-system design section 11). It marks two units:
[024-rebase-respects-merged-main](../024-rebase-respects-merged-main/spec.md)
AC-4, whose list of owed work AC-3 and AC-4 here extend, and section 3 of
[355-kept-commits-reach-the-pull-request](../355-kept-commits-reach-the-pull-request/spec.md),
whose definition of owed work AC-3 here extends. Both specs are built, so the
marks are the plain ones.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: delivery-system design section 4 (the fix loop and its scope
gate); [024-rebase-respects-merged-main](../024-rebase-respects-merged-main/spec.md)
AC-4; [355-kept-commits-reach-the-pull-request](../355-kept-commits-reach-the-pull-request/spec.md)
AC-1 to AC-5.

## 1. Goal

A head that failed the scope gate never reaches verify until a fix run has been
told about the violation and its result has been judged by the gate again. Today
a rebase conflict that appears before the scope fix, and is gone at the next
preparation, sends the violating head straight to verify.

### What happens today (spec stage's reading of `main`, 2026-12-27)

1. `stageOk` for implement and fix (`tools/scheduler/src/chain/machine.ts`)
   builds `done` with `pr` set to the result's head before it reads the scope.
   On `!scope.ok` it returns `toFix(noted, input, { scopeViolations: 1 })`, so
   `state.pr.head_sha` is the violating head and `pendingFixInput` is the scope
   text (`Diff touches files outside the plan's file scope:` and the list).
2. The driver's preparation of that fix rebases onto `origin/main`. A conflict
   raises `rebase_conflict`; `toConflictFix` sets `conflictPending` and replaces
   `pendingFixInput` with the conflict text. The scope text survives only as a
   history entry.
3. If the conflict fix does not run at once (a quota wait, a postponement) and
   `origin/main` moves so that the rebase is clean, `checkConflictGone`
   (`tools/scheduler/src/chain/driver.ts`) sees no kept commits and a worktree
   level with the recorded head, and raises `conflict_gone` without calling
   `codeEvent`, the caller of the scope gate.
4. `conflictGone` runs a fix only when `owesFixWork` is true. That function
   counts an answer to record, a decision to apply and a planned spec change,
   not a scope violation no fix has repaired. So the stage becomes verify, the
   scope fix never runs and the gate never judges the head again.

The same holds when a fix run for the scope violation starts on a head that
`pushRebased` recorded and then fails: the retry's preparation can meet the same
conflict and the same disappearance. With kept commits (spec 355 AC-1) the head
is judged by `codeEvent` today, but only when there is no owed work; once a scope
fix counts as owed work it takes the AC-3 path of spec 355 like any other.

### After this spec

The chain keeps the text of a scope fix it owes, `scopeFixOwed`, from the
transition that found the violation until a judged head passes the scope gate.
`owesFixWork` counts it, so a conflict that is gone runs the fix, with the scope
text as its input, and the fix's result passes `codeEvent` and the scope gate as
any fix result does.

### Why run the fix, and not judge the head again before verify *(agent's call)*

The issue names two options. Judging the head again before verify (for example by
setting `mainUpdateScope` to the head, so that verify's own scope check runs)
finds the same violation on the same head, and the existing rule for a second
violation (`scopeViolations` already 1) escalates as "scope violated a second
time" although no fix was ever told about the first. That spends a rescue on a
violation nobody was asked to repair. Running the owed fix gives the violation
the one fix the fix loop promises it, and its result is judged by the gate in
`stageOk` as any fix result. The decision is small and easy to reverse (one state
field and one condition), so it needs no ADR.

## 2. Out of scope

- A conflict that is still real. The conflict fix's input stays the conflict
  text alone (spec 334 AC-1); whether it should also carry an owed scope fix's
  text is not decided here. Its result is judged by the scope gate as today.
- Other routes to verify that skip `codeEvent` (a `head_moved` binding a head
  verify then judges, a merge of main). Verify's own scope check
  (`mainUpdateScope`) is unchanged.
- The bounds: `scopeViolations`, `MAX_CONFLICT_ROUNDS`, the fix bound and the
  rescue ladder keep their values and their rules.
- The driver's conflict check (`checkConflictGone`) and its push of kept
  commits: they change no line. They read `owesFixWork`, which is shared with
  the machine (spec 355 section 5), so the new owed work reaches them unchanged.

## 3. Acceptance criteria

"Given" states are `ChainState` values driven through `transition` unless a
criterion names the driver. `S` is the fix input of the scope fix the transition
asks for: today's text, `Diff touches files outside the plan's file scope:`
followed by the violation list (or the spec or design track's own heading), and,
when the description also fails its check, the description text after a blank
line.

- AC-1. **An owed scope fix is recorded.** Given a `stage_ok` of implement or
  fix whose scope result is not ok, then the transition is today's (a fix with
  input `S` and `scopeViolations` 1, or, with `scopeViolations` already 1, the
  escalation "scope violated a second time" with input `S`), and the new state's
  `scopeFixOwed` is `S`. The same holds for the `stage_ok` of the spec or design
  stage whose scope result is not ok (their scope fix's input) and for the
  `verify_scope_failed` event in verify (its scope fix's or escalation's input).
- AC-2. **It stays owed until a judged head passes the gate.** Given
  `scopeFixOwed` is `S`, then no transition other than those below changes it: a
  failed fix run (`stage_failed`, with or without a conflict pending or a
  conflict round), a `rebase_conflict` (whose fix input is the conflict text, as
  today), a postponement and the run after it, an escalation, a rescue and a
  question all leave it `S`. It becomes `null` when a `stage_ok` of implement,
  fix, spec or design has a scope result that is ok (including the fix result
  `codeEvent` makes from kept commits, spec 355 AC-2), and on every transition
  that sets `scopeViolations` to 0 (a new PR, a replan, a merged spec or design
  PR, and the reset of the claim's counters). When a later violation is found it
  becomes that violation's text (AC-1).
- AC-3. **It is owed work.** `owesFixWork(s)` is true when `s.scopeFixOwed` is
  a non-empty string, and otherwise returns what it returns today. Spec 024
  AC-4's and spec 355 section 3's owed work include it; the driver's call in
  `checkConflictGone` reads the same function.
- AC-4. **A conflict that is gone runs the scope fix.** Given a claim in stage
  `fix` with `conflictPending`, `pr.head_sha` `H`, `scopeViolations` 1,
  `scopeFixOwed` `S` and no other owed work (the issue's case: an implement
  result violated the scope and the rebase before its fix conflicted), when
  `conflict_gone` is applied, then the stage is `fix`, `conflictPending` is
  false, `conflictRounds` is one higher, `fixes` and `scopeViolations` are
  unchanged, `conflictRound` is true, and the only action is `{ type:
  "run_stage", stage: "fix", attempt, fixInput }` whose `fixInput`, also kept as
  `pendingFixInput`, is `The rebase conflict is gone: origin/main no longer
  conflicts with head H. Do the work below; there is no conflict to resolve.`, a
  blank line, and `S`. No `verify` action is returned. Given owed work other
  than a scope fix and no `scopeFixOwed`, the input is today's, word for word.
  Given both, the input is today's followed by a blank line and `S`.
- AC-5. **The fix's result is judged as any fix's.** Given AC-4's fix run
  returns a head whose scope result is ok, then the transition is today's for a
  fix (verify, its success spending no fix as spec 024 AC-4 says) and
  `scopeFixOwed` is `null`. Given its scope result still fails, then, since
  `scopeViolations` is 1, the transition is today's escalation "scope violated a
  second time", now after a fix that was told about the violation.
- AC-6. **A failed scope fix and a recorded rebase keep it owed.** Given a fix
  for `S` whose preparation pushed a rebased head (spec 149 AC-1, so
  `pr.head_sha` is that head) and whose run then fails, followed by a
  `rebase_conflict` and then `conflict_gone`, then after the last transition the
  stage is `fix` and the fix input ends with `S` (AC-4), not `verify`.
- AC-7. **The driver runs the fix on the recorded head.** Given the driver test
  setup of spec 355 (a bare origin and a mocked GitHub API whose PR head follows
  it), a claim in stage `fix` with `conflictPending`, `scopeFixOwed` `S`, no
  other owed work, a worktree level with the recorded head `P`, and an
  `origin/main` the rebase now meets without conflict, when the step runs, then
  `conflict-gone` is logged with head `P`, the event is `conflict_gone`, and the
  following step starts one fix run on `P` whose input ends with `S`; no step
  goes to verify before that run's result. Given the same claim with kept commits
  `K` ahead of `P`, then the driver pushes `K`, records it and raises
  `conflict_gone` as spec 355 AC-3 says, without calling `codeEvent`, and the fix
  run starts on `K` with the same input.
- AC-8. **Claims written before this spec load unchanged.** `scopeFixOwed` is an
  optional field of the claim's state in `schemas/scheduler/claim.json`, of type
  string or null and not required. Given a claim state without it, then it
  validates, `normalizeChainState` loads it, and `owesFixWork` reads it as no
  scope fix owed. The claim store's dataset and classification in the recovery
  catalog are unchanged: the field is one more value of the chain state the
  claim already holds, and no store is added, moved or reclassified.

## 4. Interfaces and files

- `tools/scheduler/src/chain/types.ts`: `ChainState` gains the optional
  `scopeFixOwed?: string | null`, with a comment naming this spec (AC-1, AC-8).
- `tools/scheduler/src/chain/machine.ts`: `stageOk` for implement, fix, spec and
  design and the `verify_scope_failed` transition set or clear `scopeFixOwed`
  (AC-1, AC-2, AC-5); the resets that set `scopeViolations` to 0, `FRESH`
  included, set it to `null` (AC-2); `owesFixWork` counts it (AC-3);
  `conflictGone` appends `S` to its input (AC-4). Their doc comments name this
  spec.
- `schemas/scheduler/claim.json`: the state's `scopeFixOwed` property (AC-8).
- `tools/scheduler/test/conflict-gone-scope-fix.test.ts`: new, the machine
  cases of AC-1 to AC-6 and AC-8's validation and loading.
- `tools/scheduler/test/driver-kept-commits.test.ts`: AC-7's two driver cases,
  beside the spec 355 cases whose setup they reuse.

The driver (tools/scheduler/src/chain/driver.ts) changes no line: its conflict
check reads `owesFixWork` (spec 355 section 5).

No existing test has to change. The searches covered the tests that name specs
024 and 355 (tools/scheduler/test/chain.test.ts,
tools/scheduler/test/spec-change.test.ts, tools/scheduler/test/driver-1.test.ts,
tools/scheduler/test/driver-2.test.ts, tools/scheduler/test/driver-kept-commits.test.ts
and tools/scheduler/test/worktree.test.ts), every test of `conflict_gone` and
`owesFixWork`, the scope-violation tests (`scopeViolations: 1`, "scope violated
a second time") and the claim schema's tests. The spec 024 AC-4 cases start from
a conflict raised in review with no scope fix owed, the `owesFixWork` cases of
spec 353 build states without the field, the spec 355 AC-2 case still ends in a
fix with `scopeViolations` 1 (its `toMatchObject` does not read the new field),
and the pre-006 claim test compares `normalizeChainState` with
`initialChainState`, which need not carry the optional field.

**Sensitive paths.** Everything under tools/scheduler/ is sensitive, so the
implementation PR gets the security review. The change adds a gate run rather
than removing one: a head that failed the scope gate reaches verify only after a
fix result passes it. It changes no list of sensitive paths, no review rule and
no bound.

## 5. Verification

- The new machine tests and the new driver cases run in `pnpm test`, which CI's
  required `test` check carries; with the existing chain, spec-change and driver
  tests they hold every criterion.
- The implement stage runs the new test file and the two new driver cases once
  against the unchanged source and reports the output in the pull request's
  description: AC-4's main case, AC-6's case and AC-7's first case fail there
  (the stage after `conflict_gone` is `verify`), as do the AC-1, AC-2 and AC-3
  cases that read the new field; AC-8's case of a claim without the field passes
  there too. The review reads this as a claim; the tests hold the criteria.
- The review checks by reading that `checkConflictGone` and the rest of the
  driver are unchanged, that `conflictGone`'s input for owed work without a scope
  fix is today's text, and that the diff's files are those of section 4.

## 6. Open decisions

None.
