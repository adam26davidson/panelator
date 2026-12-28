# 574. A reflection sees its own parameter changes that still hold, and sets each back or says why not

Status: written 2026-12-28 for issue #1783; specs derived from the design need no maintainer
approval (delivery-system design section 11). Marks [028-reflection-agents](../028-reflection-agents/spec.md)
AC-1, AC-2 and AC-5 (built).
Class: tooling. Domain: backend.
Parent: docs/designs/metrics-reflection.md
Derives from: [metrics and reflection design](../../docs/designs/metrics-reflection.md);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-1, AC-2 and AC-5 (the reflection
prompts and their input); [delivery-system design](../../docs/delivery-system-design.md)
section 6.2 (level 1 actions: reversible, recorded with what, why and how to undo it).

## Goal

A reflection agent that may apply `set_parameter` (delivery reflection and charter reflection)
can raise a parameter "until X", but the end condition lives only in the action's `why`. Nothing
shows the change to the agent again, so a temporary change stays for good: delivery reflection
raised `slots` from 2 to 3 (action d796c1f3, 2026-12-06T06:15Z, "Set slots back to 2 once #431 is
running again or the fallback reaches its own limit") and from 3 to 4 (action 5c90c737,
2026-12-06T19:34Z, "Set it back to 3 once #600 lands or the postponements end"); both conditions
held by 2026-12-10 and `slots` was still 4 on 2026-12-24.

The end conditions written in such `why`s ("once #431 is running again", "or the fallback reaches
its own limit") are judgements, not a time or an issue state code could check, so the return path
is the agent's own judgement, made where it is able to act: each run of the reflection is given the
`set_parameter` changes it applied that still hold, with their `why`, and its prompt asks it to set
each back or to say in its plan why the value stays. *(agent's call: of the issue's three
candidates, an end condition that code applies would capture neither of the two recorded
conditions, and action-audit has no actions and looks for kinds to move to level 2, so it could
only report; the reflection that applied the change is the one that can undo it.)*

## Out of scope

- An end time or end issue carried by `set_parameter` itself and applied by code: `set_parameter`
  keeps its arguments `name` and `value` (`tools/scheduler/src/actions/set-parameter.ts` is not
  changed).
- action-audit's prompt and input: it keeps looking for action kinds to move to level 2.
- The value of `slots` now, or of any parameter: that stays the reflection's judgement, with the
  disk records of issue #1783 as its input, and this spec asks for no value.
- Other level 1 actions with an implied end (`pause_agent` "until X"), and changes made by the
  maintainer or by another agent: a reflection is shown only its own `set_parameter` changes.
- meta-reflection, whose `actions` are empty: its input does not change (the field set that
  `tools/scheduler/test/meta-reflection-input.test.ts` asserts stays as it is).
- Any new store or record: the input reads the existing action log and parameter history, so no
  persistent data store is added, moved or reclassified.

## Acceptance criteria

- AC-1. **The input lists the agent's own changes that still hold.** Given a reflection agent
  whose definition's `actions` include `set_parameter`, when the scheduler builds its
  `reflection-input` (`buildReflectionInput` in `tools/scheduler/src/reflection/input.ts`), then
  the input carries `open_parameter_changes`, an array (empty when there is nothing to list) built
  from the whole action log (`paths.actionsLog`, not limited to the period), the parameter history
  (`paths.parametersHistory`) and the current parameters (`parameters.all()`), as follows. For each
  parameter P:
  1. take the action log rows of kind `set_parameter` whose `agent` is the reflection's name, whose
     `status` is `applied` and whose `args.name` is P, in log order; a row that is `undone`,
     `refused`, `failed` or `pending` is never taken;
  2. if the parameter history holds a `value` entry for P whose `actor` is not the reflection's
     name, drop every row whose `at` is earlier than the latest such entry's `at` (a change by the
     maintainer, another agent or a default takes the parameter out of the reflection's hands);
  3. walk the remaining rows in order with a stack: a row whose `args.value` equals (deep
     equality) the earlier value (`undo.args.value`) of an entry on the stack removes that entry
     and every entry above it and is not itself pushed (it set the value back); any other row is
     pushed;
  4. if P's current `set_by` is not the reflection's name, list nothing for P; otherwise every
     entry left on the stack is listed.

  Each listed entry is `{action_id, at, run_id, parameter, from, to, current, why}`: the row's
  `id`, `at`, `run_id`, `args.name`, `undo.args.value`, `args.value`, P's current value and the
  row's `why`. Entries are ordered by `at`. An agent whose `actions` do not include `set_parameter`
  (meta-reflection) gets no `open_parameter_changes` key.

- AC-2. **The recorded case is listed.** Given an action log holding delivery reflection's two
  applied `set_parameter` rows of issue #1783 (`slots` 2 to 3 at 2026-12-06T06:15Z, then 3 to 4 at
  2026-12-06T19:34Z, each with its quoted `why`), a parameter history whose only `slots` entries
  after them are those two changes by `delivery-reflection`, and current parameters with `slots`
  4 set by `delivery-reflection`, when the input is built for delivery reflection, then
  `open_parameter_changes` holds both rows, the 2-to-3 row first, each with `current` 4 and its
  `why`. Given further that delivery reflection then applied `slots` 4 to 3 (current 3), the list
  holds only the 2-to-3 row; and after a further change 3 to 2 (current 2), it is empty. Given
  instead that the maintainer set `slots` to 4 after the two rows (a history entry with `actor`
  `maintainer`, current `set_by` `maintainer`), the list is empty. Given instead that the 3-to-4
  row is `undone` by the maintainer (current 3, set by `maintainer`), the list is empty.

- AC-3. **The schema describes the field.** Given `schemas/scheduler/reflection-input.json`, when
  an input with `open_parameter_changes` is validated, then it passes when every entry has exactly
  the eight fields of AC-1 (`action_id`, `at`, `run_id`, `parameter` and `why` strings, `from`,
  `to` and `current` of any JSON type) and fails when an entry lacks one of them or carries
  another field; an input without the key still passes (meta-reflection's input is unchanged).

- AC-4. **The prompts ask for a verdict on each change.** Given
  `agents/standing/delivery-reflection.md` and `agents/standing/charter-reflection.md`, when
  either is read, then the paragraph that allows level 1 actions also says, in substance:
  - a `set_parameter` meant to hold only until something happens states that end condition in its
    `why`;
  - `open_parameter_changes` lists the agent's own `set_parameter` changes whose value still
    holds, with the `why` it gave;
  - for each entry the agent either sets the parameter back with a `set_parameter` action whose
    `why` names the entry's `action_id` and the condition that was met, or adds one plan
    observation whose `what` names the entry's `action_id` and says whether its condition has been
    met and why the value stays (for a change whose `why` states no end condition, that it is meant
    to last).

  Each prompt contains the literals `open_parameter_changes` and `action_id`.

## Interfaces and files

- `tools/scheduler/src/reflection/input.ts`: `buildReflectionInput` adds `open_parameter_changes`
  for an agent whose definition's `actions` include `set_parameter` (AC-1), read from the action
  log and parameter history of `StatePaths` and the current parameters; the rule of AC-1 may live
  in a helper in the same file. The action log rows are of the `LogEntry` type of
  tools/scheduler/src/actions/log.ts, which is read only.
- `schemas/scheduler/reflection-input.json`: an optional `open_parameter_changes` property, an
  array of objects with the eight required fields of AC-1 and `additionalProperties: false`
  (AC-3).
- `agents/standing/delivery-reflection.md` and `agents/standing/charter-reflection.md`: the
  paragraph on level 1 actions gains the text of AC-4. Their front matter does not change.
- `tools/scheduler/test/reflection.test.ts`: new tests for AC-1 to AC-4 (the fixture of AC-2
  written to `paths.actionsLog` and `paths.parametersHistory`, a parameters stub whose `all()`
  returns `slots`; the schema checks of AC-3; the prompt literals of AC-4).
- `specs/028-reflection-agents/spec.md`: marks on AC-1, AC-2 and AC-5.

Tests searched: `rg -n -i 'spec 028|028-reflection'` over the test files, and the tests that
import tools/scheduler/src/reflection/input.ts or read the two prompts
(tools/scheduler/test/reflection.test.ts, tools/scheduler/test/meta-reflection-input.test.ts,
tools/scheduler/test/standing.test.ts). No existing assertion becomes false: the input tests
validate against the schema, to which the property is added as optional; the field-set assertion
of tools/scheduler/test/meta-reflection-input.test.ts covers meta-reflection, which gets no new
key; and the prompt tests look for phrases that AC-4 keeps. Only
`tools/scheduler/test/reflection.test.ts` gains assertions.

No persistent data store is added, moved or reclassified, so tools/recovery/ is not changed.

## Verification

- `pnpm test` runs the new tests of `tools/scheduler/test/reflection.test.ts`, carried by CI's
  required `test` check:
  - AC-1 and AC-2: the five cases of AC-2 (both rows listed in order with `current` 4; only the
    2-to-3 row after the set-back to 3; empty after the set-back to 2; empty after the maintainer's
    change; empty after the maintainer's undo), each input also passing `validate("reflection-input", …)`;
    and meta-reflection's input built over the same fixture has no `open_parameter_changes` key;
  - AC-3: an entry missing `why` and an entry with an extra field each fail validation;
  - AC-4: each of the two prompts contains `open_parameter_changes` and `action_id`.
- The review checks by reading that the list of changed files holds only the paths named in
  section 4 and this spec's own directory, and that the prompt text says what AC-4 lists.
- The implement stage reports, in the pull request's description, that the new tests fail on the
  tree before its change (no `open_parameter_changes` key) and pass after it; the tests above hold
  the criteria, not that report.

## Open decisions

None.
