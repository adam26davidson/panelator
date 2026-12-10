# 213. The plan stage can make its issue wait for other issues: a `waiting` result that blocks the chain and ends by itself

Status: written 2026-12-10 for issue #464, which replaces issue #255 (its
spec 106 was never merged). A spec derived from its parent design needs no
maintainer approval (delivery-system design section 11). It marks three units
of
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md):
AC-4 (by AC-3), AC-7 (by AC-5) and AC-8 (by AC-6); and one unit of
[077-plan-names-its-implementation-profiles](../077-plan-names-its-implementation-profiles/spec.md):
AC-2 (by AC-2). Both specs are built (issues #115 and #145 closed), so the
marks are plain and this spec's build carries out the amended behaviour.
Not a correction of a landed spec (spec 200): no landed criterion describes a
plan result that waits.
Class: tooling. Domain: automation (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 ("What happens while it waits": an issue that waits on something
outside the chain releases its slot so other work continues) and section 4
(every blocker that is not the maintainer's is resolved by agents, inside
bounds; the bounds count failures of the work);
[spec 060](../060-out-of-scope-check-failure-blocks-on-main/spec.md) (the
block: a pause without a question);
[spec 006](../006-no-human-stops/spec.md) AC-19 (a plan's `spec_gap` goes to
the spec stage, a second one is a bound hit), which this spec leaves as it is.

## 1. Goal

When the plan of a claimed issue finds that its spec is right but cannot be
built until other issues' work is on `main`, nothing can park the issue.
`schemas/scheduler/plan-result.json` offers `ready`, `spec_gap` and (on the
correction track) `spec_first`. A `spec_gap` that only means "wait" is
answered once by the spec stage, which has nothing to change, and the second
one is a bound hit: the chain then spends its rescue, re-plan and spec
revision on a spec that was never wrong and is abandoned (#101 on 2026-11-12,
#130 and #131 on 2026-11-15, all against work that other open issues carried).
The plan stage has no shell, and code applies the `blocked` label only to
planned children (spec 031 AC-5) and to issues the filer files (spec 066).

The fix gives the plan a fourth result, `waiting`, that names the open issues
whose work must land first. The chain then blocks as spec 060 blocks a PR that
waits for `main`: the claim and the slot are released, a record under
`blocked/` keeps the chain's state, and the loop ends the block when every
named issue is done, after which the plan runs again on the new `main`.

### Why the chain's block and not the `blocked` label *(agent's call)*

The spec of #255 (spec 106) put the wait on GitHub: the `blocked` label with
spec 066's blocked-by marker, lifted by `liftFilerBlocks`. Four reviews found
that this collides with three landed specs. `liftFilerBlocks` skips every
issue whose body carries a child marker (`tools/scheduler/src/filer/blocked.ts`),
and all product issues carry one, so their waits would never lift; spec 031
AC-6's loop visits only entries still `planned`; spec 078 AC-1's repair would
take a waiting child issue for its own and lift it early; and the filer's
re-point of a superseded predecessor runs only inside its own rewrite. Each
repair was a change to spec 066, 031 or 078.

Spec 060's block has none of these: it is the scheduler's own record, no label
is applied, and neither the children scan nor the filer reads it. The shortlist
already treats a blocked record as claimed, the held count already excludes
it, a crash between its steps is already completed, and the record is already
dropped when its issue is closed. What it lacks is a condition on issues, a
record without a PR, and a resume that plans instead of verifying; those are
this spec. Specs 066, 031 and 078 are not touched. The choice is cheap to
reverse (one condition kind and one result verdict), so it needs no ADR.

## 2. Out of scope

- Blocks set by hand, the `blocked` label, spec 066's markers and
  `liftFilerBlocks`, the children scan (spec 031 AC-5 and AC-6, spec 078):
  unchanged. A plan's wait applies no label and writes no marker.
- A wait asked for by any stage other than plan.
- `spec_gap` and its bound (spec 006 AC-19), `spec_first` (spec 200): unchanged.
- A time ceiling on a wait. It ends when its issues are done, when one of them
  is closed as abandoned, or when its own issue is closed (spec 060's
  `blocked-dropped`). A named issue that stays open keeps the wait; the
  issue's comment (AC-3) says what it waits for.
- The console: it does not list blocked records today, and this spec adds no
  view of them.
- Re-pointing a wait from a superseded issue to its replacement. A wait whose
  issue is closed as abandoned ends and the plan runs again (AC-5, AC-6); the
  plan names the replacement from the list of AC-1 if there is one.
- A chain of waits longer than one step. An issue may wait for an issue that
  itself waits for a third; only two issues that wait for each other are
  refused (AC-2).

## 3. Acceptance criteria

*Done* below is spec 031's `isDone` (`tools/scheduler/src/children/markers.ts`):
the issue is closed and does not carry the `abandoned` label. *Closed as
abandoned* is closed and carrying that label.

- AC-1. **The plan can return `waiting`, and is given the open issues.**
  Given `schemas/scheduler/plan-result.json`, then it accepts
  `{ "verdict": "waiting", "waits_for": [<n>, ...], "reason": "...", "findings": [] }`:
  `waits_for` is required with at least one integer of 1 or more, `reason` is
  a required non-empty string, and `domain`, `tasks`, `questions` and
  `escalation` are not allowed beside it. A `waiting` result without
  `waits_for` or without `reason`, and a `ready` or `spec_gap` result carrying
  `waits_for`, do not validate. Given the driver builds the input of a plan
  run, then the input carries a field `open_issues` (in
  `schemas/scheduler/stage-input.json`), filled from one `gh.listOpenIssues()`
  call: one line per open issue other than the planned one, ascending by
  number, `#<n> <title>` followed by ` (Spec: <path>)` when the issue's body
  has a `Spec:` line; `(none)` when there is none or the listing failed (the
  failure is logged and does not fail the run). No other stage's input carries
  the field. Given `agents/stages/plan.md`, then it shows the list
  (`{{open_issues}}`), gives the `waiting` shape beside the others, and says:
  return `waiting` when the spec is right as written but cannot be built until
  other open issues' work is on `main` (a file, type, schema, tool or
  implementation profile that another issue's spec provides and `main` does
  not have yet), naming those issues from the list and saying in `reason` what
  each provides; such a case is not a `spec_gap`, which is for a spec that
  must change; when no open issue carries the missing work, the verdict is
  `spec_gap` saying so.

- AC-2. **The driver checks the named issues before the chain waits.** Given a
  plan run that ended `ok` with a `waiting` result, when the driver builds the
  event (`stageEvent`, case `plan`), then the domain-profile check (I4, spec
  077 AC-2) is skipped, since the result has no `domain`, and each distinct
  number of `waits_for` is classed, reading the issue with `gh.issue(n)`:
  `self` (the chain's own issue), `unknown` (`gh.issue` returns null: no such
  issue, or a pull request), `done`, `abandoned` (closed as abandoned),
  `mutual` (open, and `blocked/<n>.json` exists with an `issues` condition
  that names the chain's own issue), and otherwise `open`. Given at least one
  number is `open` and none is `abandoned` or `mutual`, then the event is
  `stage_ok` for `plan` carrying the result and
  `wait: { issues: <the open numbers, ascending>, dropped: <the other numbers, each with its class>, main_sha: <origin/main's head> }`.
  Given any number is `abandoned` or `mutual`, or none is `open`, then the
  event is `stage_failed` for `plan` whose reason starts `waiting:` and lists
  every number with its class in words (`#5 was closed as abandoned and will
  not be done`, `#6 is already done`, `#7 is this issue`, `#8 is not an
  issue`, `#9 itself waits for this issue`), followed by: `Plan on main as it
  is; wait only for an open issue that carries the missing work, and return
  spec_gap when none does.` The failed attempt follows the existing rule for a
  failed plan run (one retry, then a bound hit at plan), and the retried run's
  history carries the reason. A read of an issue that throws fails the attempt
  as any driver error in `stageEvent` does today.

- AC-3. **The machine blocks the chain on the issues.** Given `stage_ok` for
  `plan` with a `waiting` result and `wait`, and `state.waits` below
  `MAX_WAITS` (3, a constant of the chain module beside `MAX_BLOCKS`), when
  the machine steps, then the stage is settled as any plan result is
  (`settle`), `waits` is one more, the state's stage is `blocked` with
  `blocked: { on: { kind: "issues", issues, main_sha }, since: null, check: null, main_sha, blocks }`
  (`blocks` as it was: a wait is not counted as a block on `main`), the
  history gains `plan: waiting for #a, #b: <reason>`, and the actions are, in
  this order, one `comment` on the issue and `{ type: "block", condition }`.
  No finding is queued and no notification is sent: nobody has anything to
  do. The comment reads: `The plan found that this issue cannot be built
  until #a, #b are done: <reason> The chain waits, holding no slot, and plans
  again when they are closed as done (wait <waits> of 3).`, with one sentence
  more when `dropped` is not empty (`Not waited for: #6 is already done.`, in
  the words of AC-2), and with every `@` replaced as spec 060's block comment
  replaces it. `BlockCondition` gains `{ kind: "issues"; issues: number[]; main_sha: string }`.
  Given the driver applies `block` for an `issues` condition, then it writes
  `blocked/<issue>.json` as spec 060 AC-4 says, with `pr` set when the state
  has a PR and left out when it has none (it does not throw `block without a
  PR`); for every other condition a missing PR still throws. The events
  `block.started` (`kind: "issues"`) and `issue.released` are recorded as for
  any block, the claim goes, the worktree and `in-progress` stay, and the
  shortlist, the held count and crash completion treat the record as spec 060
  AC-4 says.

- AC-4. **The fourth wait is a bound hit.** Given `stage_ok` for `plan` with a
  `waiting` result and `state.waits` equal to `MAX_WAITS`, when the machine
  steps, then no block is made and the step is the bound hit of the plan stage
  (`escalate(state, "plan", ...)`) with the reason `waited 3 times and the
  plan asks to wait again for #a, #b: <reason>`. `waits` is a count on
  `ChainState`: `newChain` sets it to 0 or to the ledger's value when the
  issue is claimed again (as `blocks` is seeded), `normalizeChainState` fills
  0 for a state written before this change, the ledger keeps it beside
  `blocks`, `schemas/scheduler/claim.json` allows an integer `waits` of 0 or
  more in `state.properties` (not in `required`), `schemas/scheduler/escalation-ledger.json`
  allows it, and the progress line of the escalation comment gains
  `wait <waits>/3` after the `block` count. A claim, a blocked record and a
  ledger written with `waits` validate against their schemas; a claim on disk
  without it is read as `waits: 0`.

- AC-5. **The loop ends the wait.** Given a `blocked/<issue>.json` record
  whose condition is `{ kind: "issues", issues }`, when the blocked step of a
  tick tests it (spec 060 AC-7: after the fetch, with a free slot, with the
  tick's listing of open issues), then each named issue in the open listing
  is not done, and each one absent from it is read with `gh.issue(n)`: closed
  as abandoned, done, or (null) unknown, which is logged
  `{ kind: "blocked-issue-unknown", issue, waits_for: n }` and counts as done.
  Given no named issue is closed as abandoned and at least one is open, then
  the condition does not hold and nothing is written. Given none is closed as
  abandoned and none is open, then the condition holds and the loop resumes
  the chain as spec 060 AC-7 says, with `pendingEvent: { type: "unblocked", main_sha }`.
  Given a named issue is closed as abandoned, whatever the others are, then
  the block ends the same way with
  `pendingEvent: { type: "unblocked", main_sha, by: "abandoned", abandoned: [<those numbers, ascending>] }`,
  and the `unblocked` log line and the `block.ended` event carry
  `by: "abandoned"`. Given the tick's listing of open issues failed, then the
  condition is not tested on that tick. `schemas/scheduler/claim.json` allows
  the event's new `by` value and `abandoned`, and `schemas/scheduler/blocked.json`
  allows the `issues` condition, as does the `blocked.on` of a claim's state;
  `blocked.json` requires `pr` for every condition except `issues`.

- AC-6. **The resume plans again.** Given a claim at stage `blocked` whose
  `blocked.on` is an `issues` condition, when the chain's first step applies
  `unblocked`, then the state's stage is `plan` with `attempt` 1 (through
  `toPlan`, so an unrecorded maintainer answer is recorded first as before
  any plan), `blocked` keeps `blocks` and drops the condition, `plan` is
  null, every other counter (`waits`, `planFailures`, `specAnswers`, `fixes`,
  `rescues`, `specRescues`, `replans`, `specRevisions`) is as before the
  block, and the actions are one `comment` and the plan run; there is no
  `rebase_push` and no `verify`. Without `by`, the history gains `wait ended:
  #a, #b are done; planning again on origin/main <sha>` and the comment reads
  `#a, #b are done. The chain plans this issue again.` With
  `by: "abandoned"`, the history gains `wait ended: #a was closed as abandoned
  and will not be done; wait only for an open issue that carries its work,
  and return spec_gap when none does` and the comment reads `The wait ended:
  #a was closed as abandoned. The chain plans this issue again.` The plan run
  is prepared as any plan run that is not a resumed session (the driver
  fetches and syncs the worktree first), so it reads `main` with the
  predecessors' work. An `unblocked` event on a block of another kind steps
  as today.

- AC-7. **Recorded cases end to end.** Recorded worlds drive and assert:
  - an issue whose plan returns `waiting` for one open issue: one comment, a
    blocked record with the `issues` condition and no `pr`, no claim, no
    label added or removed on the issue, and no slot held (another issue is
    claimed on the same tick or the next); the named issue is then closed
    without `abandoned`, and the next tick with a free slot resumes the
    chain, its plan runs in a worktree at `origin/main`'s head, returns
    `ready`, and the implement stage follows;
  - the same wait, where the named issue is instead closed with `abandoned`:
    the block ends with `by: "abandoned"`, the plan runs with the history
    line of AC-6, and its `spec_gap` goes to the spec stage in `answer` mode
    (spec 006 AC-19);
  - a plan that names only an issue closed as abandoned: no block, the plan
    is retried once with the reason of AC-2 in its history;
  - an issue whose body carries a child marker (`<!-- panelator-child:`) and
    whose plan returns `waiting`: the children scan and `liftFilerBlocks`
    post nothing on it and change no label while it waits, and the wait ends
    as in the first case.

## 4. Interfaces and files

The implementation's file scope. Everything under `tools/scheduler/` and
`agents/` is a sensitive path.

- `schemas/scheduler/plan-result.json`: the `waiting` verdict, `waits_for`
  (AC-1).
- `schemas/scheduler/stage-input.json`: `open_issues` (AC-1).
- `schemas/scheduler/claim.json`: `state.properties.waits`, the `issues`
  condition in `state.properties.blocked.on`, and `by: "abandoned"` with
  `abandoned` on the `unblocked` pending event (AC-4, AC-5).
- `schemas/scheduler/blocked.json`: the `issues` condition; `pr` required
  except for it (AC-5).
- `schemas/scheduler/escalation-ledger.json`: `waits` (AC-4).
- `schemas/scheduler/event.json`: only if it constrains the data of
  `block.started` and `block.ended` (AC-3, AC-5).
- `agents/stages/plan.md`: the list, the result shape and the rule (AC-1).
- `tools/scheduler/src/types.ts`: `PlanResult` gains the verdict, `waits_for`.
- `tools/scheduler/src/chain/types.ts`: `BlockCondition`, `ChainState.waits`,
  the `unblocked` event's `by` and `abandoned`, `wait` on the plan's
  `stage_ok` event.
- `tools/scheduler/src/chain/machine.ts`: `MAX_WAITS`; the plan case of
  `stageOk`, before `readyGate` (AC-3, AC-4); the `blocked` case of
  `transition` (AC-6); `newChain`, `normalizeChainState`, the ledger counts
  and the progress line (AC-4).
- `tools/scheduler/src/chain/driver.ts`: `stageEvent`, case `plan` (AC-2);
  the plan input's `open_issues` (AC-1); `blockIssue` (AC-3).
- `tools/scheduler/src/stages/prompt.ts`: the `open_issues` placeholder.
- `tools/scheduler/src/state/blocked.ts`: `BlockedRecord.pr` optional.
- `tools/scheduler/src/state/ledger.ts`: `waits`.
- `tools/scheduler/src/service/loop.ts`: `#blockHolds` and `#handleBlocked`
  for the `issues` condition, given the open listing (AC-5).
- `tools/scheduler/src/gates/ready.ts`: only its type, if `PlanResult`'s new
  verdict needs it; the gate is not reached by a `waiting` result.
- `tools/scheduler/src/`: any other reader of `BlockedRecord.pr`, of
  `BlockCondition` or of the ledger counts that must take the new shape.
- `tools/scheduler/test/`: the tests of section 5, their fixtures and
  helpers.
- `tools/scheduler/src/filer/blocked.ts`, `tools/scheduler/src/children/scan.ts`
  and `tools/scheduler/src/shortlist/select.ts`, which the issue names, are
  not changed: the wait never reaches them (section 1).

Marks written by this spec's PR: spec 060 AC-4, AC-7 and AC-8; spec 077 AC-2.

## 5. Verification

`pnpm test` from the repo root. New tests under `tools/scheduler/test/`:

- schema tests: the `waiting` result of AC-1 validates and its malformed
  forms do not; a claim whose state has `waits` and an `issues` condition
  validates, as does a blocked record with that condition and no `pr`; a
  blocked record with a `main_green` condition and no `pr` does not; a ledger
  with `waits` validates (AC-1, AC-4, AC-5);
- `chain.test.ts`: the block step of AC-3 (state, history, the two actions in
  order, no finding, no notify, `blocks` unchanged); the bound of AC-4; the
  two resumes of AC-6 (no `rebase_push`, counters kept); `newChain` seeded
  from a ledger with `waits`, and `normalizeChainState` on a state without it;
- driver tests: each class of AC-2 and the two outcomes; `blockIssue`
  without a PR for an `issues` condition and its throw for another kind; the
  plan input's `open_issues`, its `(none)` on a failed listing, and its
  absence from an implement run's input (AC-1, AC-3);
- loop tests: the four outcomes of AC-5 (an open issue keeps the wait, all
  done resumes, one abandoned resumes with `by`, a failed listing tests
  nothing) and the unknown issue's log line;
- the recorded worlds of AC-7;
- a prompt test: `agents/stages/plan.md` carries `{{open_issues}}` and the
  `waiting` shape (AC-1).

No existing test asserts behaviour this spec reverses: no test expects
`block without a PR` to throw, and the tests of `unblocked` use `main_green`,
`paths` and `board` conditions, whose steps are unchanged. Existing tests
that build a `ChainState` literal or compare a whole state (among them the
`validate("claim", ...)` assertions of `chain.test.ts`) gain `waits: 0` where
they list every count; that is the only change to them.

## 6. Open decisions

None.
