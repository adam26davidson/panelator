# 184. A retried reflection links every item issue an earlier attempt filed, even where its own result has no such item

Status: written 2026-12-08 from the delivery-system design for issue #390;
specs derived from that design need no maintainer approval (design section 11).
Amends [028-reflection-agents](../028-reflection-agents/spec.md) AC-6 (steps 4
and 6 on a retry: which item issues the rewritten plan body links and
`filed` holds), which carries a mark (section 4); spec 028 is built (issue
#95 closed), so the mark applies now.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 6.1 (the three reflection rows: each reflection produces an
actionable plan) and 10 ("Small work skips layers": a bug spec hangs directly
off a top design); [metrics and reflection design](../../docs/designs/metrics-reflection.md);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-6 ("The found
plan issue's body is replaced at step 4 from the new attempt's result, so it
lists every item issue found or created rather than what the crashed attempt
knew") and AC-7 (the bound "counts the items of the plan key that exist on
GitHub"); [180-reflection-plan-filed-excludes-existing-issues](../180-reflection-plan-filed-excludes-existing-issues/spec.md)
(`filed` holds the item issues found by their item marker or created, never an
`existing_issue`).

## 1. Goal

When a reflection attempt crashes after filing some item issues and the retry
(a fresh model run) returns a different result, every item issue of the plan
key that is open on GitHub is named in the rewritten plan body and in the
`filed` of `reflection.plan`, so no App-authored `validated` issue carrying
`Plan: #<n>` is left without a plan that names it and without a fate in the
next reflection's `previous_plans`.

### What is wrong today

`applyReflectionResult` in `tools/scheduler/src/reflection/apply.ts` (step 3)
counts toward the bound every open App-authored issue whose body carries an
item marker `<!-- panelator-reflection:<plan key>:<n> -->` (the `existing`
count), but it links an item issue only when the loop over the current
result's items looks up `itemMarker(planKey, index)` for that index and the
item passes its checks. Two kinds of issue the earlier attempt filed are
therefore counted but never linked:

- an issue at an index the new result does not have (the new result has fewer
  items);
- an issue at an index whose item in the new result is not filed through the
  marker lookup: deferred for its class, its body length or a missing
  `## Rationale`, or carrying `existing_issue`.

Neither appears in the body written at step 4 nor in the `filed` of step 6, so
spec 028 AC-6's "lists every item issue found or created" fails on a retry
whose result differs. The retry tests (`reflection-e2e.test.ts`, "a crash at
item 4 is retried"; `reflection.test.ts`, the crash tests) give both attempts
the same result, so the edge is untested. The test "counts all existing items
of the key before creating anything on a changed retry" in
`reflection.test.ts` has the second kind (its index-0 item is deferred for its
class, and the issue filed at index 0 by the first run is not linked) but
asserts only the count.

### The fix

*(agent's call)* After the item loop of step 3, the scheduler sweeps into
`linked` every issue of `open` (the list step 2 already read) that is
authored by the App, carries an item marker of this plan key, and is not
already in `linked` by number. Each swept issue takes:

- `index`: the `<n>` of its item marker (the first such marker in its body);
- `title`: the issue's title on GitHub;
- `kind`: the value of the issue body's `Kind: <kind>` line, which AC-7 of
  spec 028 writes on every item issue, or `other` when the body has no such
  line;
- `existing: false`, so it counts as filed (it is an item issue of this plan
  key, found by its item marker, which is what spec 180 says `filed` holds);
- `charter`: the same `docs/charter.md` test as the loop's, over the issue's
  title and body;
- a new flag `earlier: true`, rendered in the plan body as
  `, from an earlier attempt` after the kind, so a reader sees why the item is
  not in this attempt's observations.

`linked` is then ordered by `index` (a stable sort, so an `existing_issue`
item and a swept issue at the same index keep loop-then-sweep order), and the
`filed` of step 6 is taken from it as today, so `filed` stays in item order.
The `## Items` section of the rewritten body lists `linked` whenever it is not
empty; "This plan has no items." is written only when both the result has no
items and nothing was swept. The swept issues are not changed on GitHub: an
item issue found by its marker is left as it is (spec 028 AC-6).

The issue body's own suggestion is this sweep. The alternative of closing the
earlier attempt's orphaned issues was rejected: they are valid work the
shortlist may already have picked up, and spec 028 asks a found item to be
left as it is. The bound needs no change: `existing` already counts the swept
issues, so a retry cannot file past `reflection_max_issues`. This is a small
change in one function, cheap to reverse, with one clearly right reading of
spec 028; no ADR (design section 3, item 2).

## 2. Out of scope

- The bound and its count (`existing`, spec 028 AC-7): unchanged.
- The first render of the plan body at step 2 (before any item is filed):
  unchanged; it lists the current result's items without links.
- Issues of the plan key that are closed, or not authored by the App: neither
  counted nor swept, as `existing` does today.
- `existing_issue` items and their comments (spec 028 AC-6 step 3, spec 180):
  unchanged; an issue already linked as an `existing_issue` is not swept a
  second time.
- `reflection.plan` events already recorded: the store is append-only and the
  event is recorded once per plan key; nothing is rewritten.
- `schemas/scheduler/reflection-plan.json`, `schemas/scheduler/event.json` and
  the reflection input (`tools/scheduler/src/reflection/input.ts`): unchanged.
  `filed` stays an array of positive integers; a swept issue's fate is
  reported under `previous_plans` like any filed issue.
- The `plan` recorded in the event and the plan file: they hold the current
  attempt's result as today; a swept issue appears only in `filed` and the
  body.

## 3. Acceptance criteria

"Given" states use the `applyWorld` rig of
`tools/scheduler/test/reflection.test.ts` (its fake GitHub client, a crash
injected with `failAt.create`, the clock advanced with `advance()` between
attempts of the same plan key), as spec 028's apply tests do.

- AC-1. **A shorter retry links the earlier attempt's issues.** Given a first
  attempt with the result `item(0)` to `item(4)` that crashes at the creation
  of item 4 (items 0 to 3 filed), and a retry with the result `item(0)` and
  `item(1)` only, when the retry runs, then no issue is created by the retry,
  the returned `filed` holds the four item issues of the first attempt in
  index order (0, 1, 2, 3), the recorded `reflection.plan` event's `filed`
  equals it, and the plan body names each of the four as `#<n> `, with the
  issues at indexes 2 and 3 rendered with `, from an earlier attempt` and
  their titles `Item 2` and `Item 3` and kind `bottleneck` (read from the
  issue and its `Kind:` line) and the issues at indexes 0 and 1 without it.
- AC-2. **A deferred index keeps its earlier issue.** Given the existing test
  "counts all existing items of the key before creating anything on a changed
  retry" (eight items filed, then a second run whose index-0 item has an
  invalid class), when the second run applies, then besides today's
  assertions the returned `filed` holds the eight issues, including the issue
  filed at index 0 by the first run, and the plan body names it with
  `, from an earlier attempt`, while `Item 0` is also listed under
  `## Deferred` with its class reason.
- AC-3. **A retry with no items still lists what was filed.** Given a first
  attempt with `item(0)` and `item(1)` that crashes at the creation of item 1,
  and a retry whose result has no items, when the retry runs, then the
  `## Items` section lists the issue filed at index 0 with
  `, from an earlier attempt`, does not say "This plan has no items.", and
  `filed` holds that one issue. Given a first run with no items and no crash,
  then the body still says "This plan has no items." and `filed` is `[]`.
  Given a first run whose only item has class `invalid`, then the `## Items`
  section reads "None.", does not say "This plan has no items.", the item is
  listed under `## Deferred`, and `filed` is `[]`.
- AC-4. **Only open App-authored item issues of the plan key are swept.**
  Given, beside a retry of AC-1's shape, an open issue authored by someone
  other than the App whose body carries an item marker of the plan key, an
  App-authored item issue of the plan key that is closed, and an open
  App-authored issue carrying an item marker of a different plan key, when the
  retry runs, then none of the three is in `filed` or named in the plan body.
- AC-5. **An item issue without a `Kind:` line is listed as `other`.** Given
  AC-1's state with the body of the issue at index 3 edited to drop its
  `Kind:` line (the marker kept), when the retry runs, then the body lists it
  as `#<n> Item 3 (other, from an earlier attempt)`.
- AC-6. **Identical retries are unchanged.** Given the existing crash and
  retry tests of `reflection.test.ts` and `reflection-e2e.test.ts`, whose two
  attempts share a result, when they run, then they pass unchanged and no
  line of their plan bodies carries `from an earlier attempt`.
- AC-7. **The earlier text is marked.** Spec 028 AC-6 carries the mark of
  section 4, and its earlier text follows unchanged.

## 4. Amendments to earlier specs

Spec 028 is built (issue #95 closed), and this spec's build carries out the
amended text, so the mark has no "applying once" clause.

- Spec 028 AC-6 is marked, after its existing marks and before its bold title,
  `Amended by [184-reflection-retry-links-earlier-items](../184-reflection-retry-links-earlier-items/spec.md)
  AC-1: on a retry, every open App-authored item issue of the plan key is
  linked in the rewritten body and held in `filed`, including one at an index
  the new result lacks or does not file, marked as from an earlier attempt.`

## 5. Interfaces and files

- `tools/scheduler/src/reflection/apply.ts`, `applyReflectionResult`:
  - `Linked` gains `earlier?: boolean`;
  - after the item loop of step 3, the sweep of section 1 over `open` (App
    author, an item marker of `itemPrefix` matching `/^(\d+) -->/`, number not
    in `linked`), then a stable sort of `linked` by `index`;
  - `render` writes `, from an earlier attempt` after the kind (and after
    `, existing issue`, which a swept issue never has) for an `earlier` entry,
    and writes "This plan has no items." only when `plan.items` is empty and
    `linked` is not given or is empty; otherwise it writes the list, which
    reads "None." when it is empty (a result whose items are all deferred,
    with nothing swept, as today);
  - `filed` at step 6 is built as today from `linked`. `ApplyOutcome`,
    `ApplyDeps` and the GitHub operations called (spec 028 AC-8) are
    unchanged.
- `tools/scheduler/test/reflection.test.ts`: the fake GitHub client's
  `searchOpenIssuesByMarker` passes each issue's `title` through to
  `issueData`; tests for AC-1 and AC-3 to AC-5 in the `applyReflectionResult`
  suite, and AC-2's assertions added to the existing "changed retry" test.
- `specs/028-reflection-agents/spec.md`: the mark of section 4, in this spec's
  PR.

No file outside `tools/scheduler/` and `specs/` is changed by the
implementation. `tools/scheduler/` is a sensitive path, so the security review
runs on the implementation PR as spec 006 AC-9 says. No schema, config key,
stage prompt, state file or event kind changes.

## 6. Verification

- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean,
  with the AC-1 to AC-5 tests added and the other reflection tests
  (`reflection.test.ts`, `reflection-e2e.test.ts`,
  `reflection-recovery-e2e.test.ts`) passing unchanged (AC-6).
- A grep of `tools/scheduler/src/reflection/apply.ts` shows
  `from an earlier attempt` in `render` and the sweep after the item loop.
- AC-7: spec 028 AC-6 begins with its existing marks followed by the mark of
  section 4.

## 7. Open decisions

None.
