# 180. A reflection plan's `filed` holds only the issues it filed; the issues it pointed at are reported apart

Status: written 2026-12-07 from the delivery-system design for issue #389;
specs derived from that design need no maintainer approval (design section 11).
Amends [028-reflection-agents](../028-reflection-agents/spec.md) AC-5 (the
`previous_plans` and `all_plans` inputs) and AC-6 (step 6, the `filed` of
`reflection.plan`), each of which carries a mark (section 4); spec 028 is
built (issue #95 closed), so the marks apply now.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 6.1 (the three reflection rows: each reflection produces an
actionable plan) and 10 ("Small work skips layers": a bug spec hangs directly
off a top design); [metrics and reflection design](../../docs/designs/metrics-reflection.md);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-5
(`previous_plans`: "for each issue it filed, the issue's current state";
`all_plans`: "the fate of each filed issue") and AC-6 (step 3 files the items
without `existing_issue` and comments on the others; step 6 records "the
numbers of the issues filed").

## 1. Goal

A reflection reads, in its next run's input, which issues its last plan filed
and how each one fared, and that list holds only issues the plan filed. An
issue the plan only pointed at (an item with `existing_issue`, which receives
a comment and is not filed) is reported in a list of its own, with its fate,
so the reflection still sees whether the work it pointed at moved, without
taking that issue for its own.

### What is wrong today

`applyReflectionResult` in `tools/scheduler/src/reflection/apply.ts` builds
`filed` from every linked item (`linked.map((l) => l.issue)`), and `linked`
holds the `existing_issue` items as well as the filed ones. That `filed` is
recorded in the `reflection.plan` event and returned. `planWithFates` in
`tools/scheduler/src/reflection/input.ts` reports a fate for every `filed`
entry under `previous_plans` and `all_plans`, so the next reflection, and
meta-reflection judging whether plans work, count an issue someone else filed
(and perhaps closed or merged long before) as the plan's own outcome. Spec 028
says `filed` is "the numbers of the issues filed" (AC-6 step 6) and
`previous_plans` reports "each issue it filed" (AC-5). The end-to-end test
`tools/scheduler/test/reflection-e2e.test.ts` pins today's behaviour with
`filed: expect.arrayContaining([5])` for the existing issue 5.

### The fix

*(agent's call)* Two parts:

1. **The event records what was filed.** `filed`, in the `reflection.plan`
   payload and in `applyReflectionResult`'s return, holds only the numbers of
   the item issues found by their item marker or created (items without
   `existing_issue`), in item order. This is spec 028's wording, carried out.
2. **The input reports pointed-at issues apart.** Each plan in
   `previous_plans` and `all_plans` gains `pointed_at`: the fate of each
   distinct `existing_issue` of the plan's items, in item order. The
   alternative, dropping the pointed-at issues from the input entirely, would
   take from the reflection something it reads today (whether the existing
   issue it pointed at has moved), and pointing at an existing issue rather
   than filing a duplicate is what the reflection prompts ask for. The
   pointed-at numbers are not added to the event: the payload's `plan` already
   holds every item with its `existing_issue`, so the input builder derives
   them from it, and no event schema changes.

Because events are append-only, `reflection.plan` events recorded before this
fix still carry the pointed-at numbers in `filed`. The input builder therefore
reports under `filed` only the entries that are not an `existing_issue` of
the same plan's items. A newly filed issue cannot carry the number of an
`existing_issue` of the same plan (the model names an existing issue before
the plan's issues are created, and step 3 comments on it, which fails for an
issue that does not exist), so the subtraction removes exactly the pointed-at
issues from old events and nothing from new ones.

This is a small change in two functions, cheap to reverse, with one clearly
right reading of spec 028; no ADR (design section 3, item 2).

## 2. Out of scope

- The plan issue's body: it lists every item, filed or pointed at, with its
  link and `(…, existing issue)` for a pointed-at one (spec 028 AC-6 steps 2
  and 4). Unchanged.
- The comment on an `existing_issue` and its marker (spec 028 AC-6 step 3):
  unchanged.
- The item bound (`reflection_max_issues`, spec 028 AC-7): it already counts
  only item issues of the plan key; unchanged.
- `schemas/scheduler/reflection-plan.json` and `schemas/scheduler/event.json`:
  unchanged (`filed` stays an array of positive integers, and nothing is
  added to the payload).
- `schemas/scheduler/reflection-input.json`: unchanged; `previous_plans` and
  `all_plans` are typed there only as arrays, so `pointed_at` needs no schema
  change.
- The reflection agents' prompts under `agents/standing/`: they name
  `previous_plans` and do not describe its fields; unchanged.
- Rewriting earlier `reflection.plan` events: the store is append-only; the
  input builder reads old events as section 1 says.
- How `fate` determines an issue's state: unchanged; `pointed_at` uses it as
  `filed` does.

## 3. Acceptance criteria

"Given" states use the mocked GitHub API and the fake harness of spec 001, the
`applyWorld` rig of `tools/scheduler/test/reflection.test.ts` for
`applyReflectionResult`, and recorded `reflection.plan` events for the input
builder, as spec 028's tests do.

- AC-1. **`filed` holds only the filed items.** Given a valid reflection
  result whose plan has the items `item(0)`, `item(1)` and
  `item(2, { existing_issue: 5 })`, with issue 5 open on GitHub, when
  `applyReflectionResult` runs, then it comments on issue 5 (as today), the
  returned `filed` holds exactly the two item issues it created, in item
  order, and the recorded `reflection.plan` event's `filed` equals the
  returned `filed` and does not contain 5. Given the same result applied again
  after a crash after step 3 (a retry at a later clock time for the same plan
  key), then the returned `filed` holds the same two numbers and not 5.
- AC-2. **A plan of only pointed-at items files nothing.** Given a result
  whose only item is `item(0, { existing_issue: 5 })`, when
  `applyReflectionResult` runs, then the returned `filed` is `[]`, the
  `reflection.plan` event's `filed` is `[]`, and issue 5 receives the comment.
- AC-3. **The input reports filed and pointed-at issues apart.** Given a
  `reflection.plan` event of `delivery-reflection` whose `plan.items` are one
  item without `existing_issue` and two items with `existing_issue` 41 and 41
  again, and whose `filed` is `[42]`, with issue 42 abandoned and issue 41
  closed without a pull request, when `buildReflectionInput` runs for any
  reflection agent, then that plan in `previous_plans` has `filed` equal to
  `[{ issue: 42, state: "abandoned" }]` and `pointed_at` equal to
  `[{ issue: 41, state: "closed" }]` (one entry, since the number repeats).
  Given meta-reflection's input over the same event, then the plan's entry in
  `all_plans` has the same `filed` and `pointed_at`.
- AC-4. **An event recorded before the fix is read the same way.** Given a
  `reflection.plan` event whose `plan.items` include an item with
  `existing_issue: 5` and whose `filed` is `[41, 5]` (as `apply.ts` recorded
  it before this spec), when the input is built, then that plan's `filed`
  reports only issue 41 and its `pointed_at` reports issue 5.
- AC-5. **A plan without pointed-at items has an empty list.** Given a
  `reflection.plan` event whose items carry no `existing_issue`, when the
  input is built, then the plan's `pointed_at` is `[]` and its `filed` is
  reported as today. A plan whose `plan.items` is absent (not a valid
  payload, but read defensively) is treated as having no items.
- AC-6. **End to end.** Given the delivery-reflection end-to-end test of
  `tools/scheduler/test/reflection-e2e.test.ts` (items 0 to 2 filed, item 3
  pointing at issue 5), when it runs, then the last `reflection.plan` event's
  `filed` has three entries, none of them 5, and equals the numbers of the
  three `validated` issues it created; the test's
  `filed: expect.arrayContaining([5])` is replaced by that assertion.
- AC-7. **The earlier text is marked.** Spec 028 AC-5 and AC-6 carry the
  marks of section 4, and their earlier text follows unchanged.

## 4. Amendments to earlier specs

Spec 028 is built (issue #95 closed), and this spec's build carries out the
amended text, so the marks have no "applying once" clause.

- Spec 028 AC-5 is marked, after its existing marks and before its bold title,
  `Amended by [180-reflection-plan-filed-excludes-existing-issues](../180-reflection-plan-filed-excludes-existing-issues/spec.md)
  AC-3: each plan in `previous_plans` and `all_plans` reports under `filed`
  only the issues the plan filed and, under `pointed_at`, the fate of each
  distinct `existing_issue` of its items.`
- Spec 028 AC-6 is marked, after its existing mark and before its bold title,
  `Amended by [180-reflection-plan-filed-excludes-existing-issues](../180-reflection-plan-filed-excludes-existing-issues/spec.md)
  AC-1: the `filed` of `reflection.plan` and of the return holds only the item
  issues found or created, never an `existing_issue`.`

## 5. Interfaces and files

- `tools/scheduler/src/reflection/apply.ts`, `applyReflectionResult` step 6:
  `const filed = linked.filter((l) => !l.existing).map((l) => l.issue)`. The
  same `filed` is recorded and returned. No other line of the function
  changes; `ApplyOutcome` keeps its shape.
- `tools/scheduler/src/reflection/input.ts`:
  - `PlanEvent.plan` gains `items?: { existing_issue?: number }[]`;
  - `planWithFates` computes `pointed` as the distinct `existing_issue`
    numbers of `p.plan.items ?? []` in item order, reports `filed` as the
    fate of each `p.filed` entry not in `pointed`, and `pointed_at` as the
    fate of each `pointed` number, using `fate` for both; the returned object
    gains `pointed_at` beside `filed`. No other function changes.
- `tools/scheduler/test/reflection.test.ts`: tests for AC-1 and AC-2 in the
  `applyReflectionResult` suite (the existing "comments once on an
  existing_issue, even across a retry" test is the place for AC-1's retry, or
  a test beside it), and for AC-3 to AC-5 beside the existing
  `previous_plans` test, which keeps passing (its plan has no `existing_issue`
  items, so its `filed` is unchanged and its `pointed_at` is `[]`).
- `tools/scheduler/test/reflection-e2e.test.ts`: line 64's assertion becomes
  AC-6's.
- `specs/028-reflection-agents/spec.md`: the marks of section 4, in this
  spec's PR.

No file outside `tools/scheduler/` and `specs/` is changed by the
implementation. `tools/scheduler/` is a sensitive path, so the security review
runs on the implementation PR as spec 006 AC-9 says. No schema, config key,
stage prompt, state file or event kind changes.

## 6. Verification

- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean,
  with the AC-1 to AC-5 tests added, AC-6's assertion changed, and the other
  reflection tests (`reflection.test.ts`, `reflection-e2e.test.ts`,
  `reflection-recovery-e2e.test.ts`) passing unchanged.
- A grep of `tools/scheduler/src/reflection/apply.ts` shows `filed` built
  from `linked.filter((l) => !l.existing)`, and of
  `tools/scheduler/src/reflection/input.ts` shows `pointed_at` in
  `planWithFates`.
- AC-7: spec 028 AC-5 and AC-6 begin with the marks of section 4.

## 7. Open decisions

None.
