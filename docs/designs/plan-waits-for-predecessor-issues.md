# The plan stage makes its issue wait for other issues

Status: written 2026-12-10 for issue #464, which replaces issue #255 (its
spec 106 was never merged), when spec 213 was split. The issue asks that a
spec amending more than two landed specs be split; the one spec amended four
(specs 001, 006, 060 and 077), so its work is two children here, each
amending two. This design adds no product decision.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../delivery-system-design.md) section 3
("What happens while it waits": an issue that waits on something outside the
chain releases its slot so other work continues) and section 4 (every blocker
that is not the maintainer's is resolved by agents, inside bounds);
[spec 060](../../specs/060-out-of-scope-check-failure-blocks-on-main/spec.md)
(the block: a pause without a question);
[spec 006](../../specs/006-no-human-stops/spec.md) AC-19 (a plan's
`spec_gap` goes to the spec stage, a second one is a bound hit).

## 1. Intent

When the plan of a claimed issue finds that its spec is right but cannot be
built until other issues' work is on `main`, nothing can park the issue.
`schemas/scheduler/plan-result.json` offers `ready`, `spec_gap` and (on the
correction track) `spec_first`. A `spec_gap` that only means "wait" is
answered once by the spec stage, which has nothing to change, and the second
one is a bound hit: the chain then spends its rescue, re-plan and spec
revision on a spec that was never wrong and is abandoned (#101 on 2026-11-12,
#130 and #131 on 2026-11-15). The plan stage has no shell, and code applies
the `blocked` label only to planned children (spec 031 AC-5) and to issues the
filer files (spec 066).

The plan gains a fourth result, `waiting`, naming the open issues whose work
must land first. The chain then blocks as spec 060 blocks a PR that waits for
`main`: the claim and the slot are released, a record under `blocked/` keeps
the chain's state, and the loop ends the block when every named issue is done
(or at once when one is closed as abandoned), after which the plan runs again
on the new `main`.

## 2. The chain's block, not the `blocked` label *(agent's call)*

Spec 106 put the wait on GitHub: the `blocked` label with spec 066's
blocked-by marker, lifted by `liftFilerBlocks`. Four reviews found that this
collides with three landed specs. `liftFilerBlocks` skips every issue whose
body carries a child marker (`tools/scheduler/src/filer/blocked.ts`), and all
product issues carry one, so their waits would never lift; spec 031 AC-6's
loop visits only entries still `planned`; spec 078 AC-1's repair would take a
waiting child issue for its own and lift it early; and the filer's re-point of
a superseded predecessor runs only inside its own rewrite. Each repair was a
change to spec 066, 031 or 078.

Spec 060's block has none of these: it is the scheduler's own record, no label
is applied, and neither the children scan nor the filer reads it. The
shortlist already treats a blocked record as claimed, the held count already
excludes it, a crash between its steps is already completed, and the record is
already dropped when its issue is closed. What it lacks is a condition on
issues, a record without a PR, and a resume that plans instead of verifying.
Specs 066, 031 and 078 are not touched. The choice is cheap to reverse (one
condition kind and one result verdict), so it needs no ADR.

A wait whose named issue is closed as abandoned ends, and the plan runs again
with that said in its history; it is not re-pointed to a replacement, so no
abandoned or filer-closed number is kept. Two issues that wait for each other
are refused before the block. A wait has no time ceiling: a named issue that
stays open keeps it, and the issue's comment says what it waits for.

## 3. The split

| Order | Child | Delivers | Landed specs it marks |
|---|---|---|---|
| 1 | `chain-blocks-on-issues` | the `issues` block condition, a blocked record without a PR, the loop's test of the condition, the resume into plan, the `waits` count and its bound | 060 (AC-4, AC-7, AC-8), 006 (AC-1, AC-6), and 282 (AC-2), written after this design: its console snapshot reads every record's PR |
| 2 | `plan-waiting-result` | the `waiting` verdict, the plan's list of open issues, the driver's check of the named issues, the plan case that starts the block, the recorded worlds end to end | 001 (section 6), 077 (AC-2) |

The first child is built first: it gives the machine a function that starts a
block on issues, which no stage reaches until the second child calls it from
the plan case. Neither child touches `tools/scheduler/src/filer/blocked.ts`,
`tools/scheduler/src/children/scan.ts` or `tools/scheduler/src/shortlist/select.ts`.

## Children

- `specs/390-chain-blocks-on-issues/spec.md` (issue #980; the `issues` block condition, started by `blockOnIssues` of the chain module and counted by `waits` with the bound `MAX_WAITS`; a blocked record without a PR; the loop ends the block when no named issue is open, or at once when one is closed as abandoned; the resume runs the plan stage; marks on spec 060 AC-4, AC-7 and AC-8, spec 006 AC-1 and AC-6 and spec 282 AC-2)
- planned: plan-waiting-result
  title: The plan stage can return `waiting`, naming open issues whose work its spec needs on main first
  brief: Section 1 of this design, the plan half, using the sibling's block. `schemas/scheduler/plan-result.json` accepts `{ verdict: "waiting", waits_for: [<n>, ...], reason, findings }` (`waits_for` at least one integer of 1 or more, `reason` non-empty, no `domain`, `tasks`, `questions` or `escalation` beside it; `waits_for` not allowed on another verdict); `PlanResult` in `tools/scheduler/src/types.ts` follows. The plan run's input gains `open_issues` (`schemas/scheduler/stage-input.json`, the `{{open_issues}}` placeholder of `tools/scheduler/src/stages/prompt.ts`), one line per open issue other than the planned one from one `gh.listOpenIssues()` call, `#<n> <title>` and ` (Spec: <path>)` when the body has a `Spec:` line, `(none)` when there is none or the listing failed; no other stage's input carries it. `agents/stages/plan.md` shows the list and the shape, and says to return `waiting` when the spec is right but cannot be built until other open issues' work is on `main`, naming them and what each provides, and `spec_gap` when no open issue carries the missing work. The driver's `stageEvent`, case `plan`, skips the domain-profile check for a `waiting` result and classes each named number with `gh.issue(n)`: self, unknown (null), done, abandoned, mutual (open with a `blocked/<n>.json` whose `issues` condition names this issue), or open. With at least one open and none abandoned or mutual, the event is `stage_ok` with `wait: { issues, dropped, main_sha }`, and the machine's plan case settles the stage and calls the sibling's block function before `readyGate`; otherwise it is `stage_failed` for `plan` with a reason starting `waiting:` that names each number's class and tells the plan to plan on main as it is or return `spec_gap`, under the existing rule for a failed plan run. Recorded worlds drive a wait ended by a done issue (the plan then returns `ready` and implement follows, with no label changed and no slot held while it waits), a wait ended by an abandoned issue (the next `spec_gap` goes to the spec stage in `answer` mode), a plan naming only an abandoned issue (retried once with the reason), and a child-marked issue whose wait the children scan and `liftFilerBlocks` leave alone. Its spec marks spec 001 section 6 (the plan result's verdict may also be `waiting`, as spec 200 marked `spec_first`) and spec 077 AC-2 (a `waiting` result carries no `domain` and skips the check). The single spec's text at commit `da5f828` (its AC-1, AC-2 and AC-7) is a starting point.
  after: specs/390-chain-blocks-on-issues/spec.md
  class: class:tooling
