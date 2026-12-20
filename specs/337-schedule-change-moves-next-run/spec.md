# 337. Changing a standing agent's schedule moves its next run

Status: written 2026-12-20 from the delivery-system design for issue #771;
specs derived from that design need no maintainer approval (design section
11). Amends [008-agent-registry](../008-agent-registry/spec.md) AC-8 (what
`set_parameter` does and what its undo restores) and AC-13 (when `next_run`
is computed from the schedule parameter), each marked. Spec 008 is built, so
the marks apply now.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6 (standing agents and their direct actions) and section 10 ("Small
work skips layers": a bug spec hangs directly off a top design);
[charter](../../docs/charter.md) clause 7 (the system reviews whether its
metrics are faithful, which is the run the ignored schedule held back);
[008-agent-registry](../008-agent-registry/spec.md) AC-3, AC-8, AC-13 and
AC-17.

## 1. Goal

A change to a `schedule.<agent>` parameter takes effect on the agent's
pending `next_run` at once, whoever makes it, instead of only after the
agent's next run.

### What is wrong today

`next_run` is computed from the schedule parameter in two places:
`initializeAgents` in `tools/scheduler/src/standing/state.ts`, for an agent
that has no state file yet, and the end of a run in
`tools/scheduler/src/standing/run.ts`. Nothing recomputes it when the
parameter changes. The maintainer set `schedule.meta-reflection` to `7d` on
2026-12-06; two days later the agent still had `last_run` null and the
`next_run` of 2026-12-21 that the old `30d` had given it. A shortened
schedule is therefore ignored for up to the whole of the old interval.

### The rule

When a schedule's value is set, with `old` and `new` the durations before and
after, `next_run` becomes the earlier of its current value and a candidate:

| Agent | Candidate |
| --- | --- |
| has run (`last_run` is set) | `last_run.at` + `new` |
| has never run, `new` is not longer than `old` | now |
| has never run, `new` is longer than `old` | none: `next_run` stays |

A `next_run` of `null` gives way to any candidate. The third row settles a
conflict in the issue *(agent's call)*: its formula ("now when last_run is
null") would start a never-run agent at once when its schedule is lengthened,
while the issue also asks that a lengthened schedule does not move `next_run`
earlier. The second row includes an equal value so that repeating a
`param set` whose change never reached the agent applies it.

Keeping the earlier time means that a lengthened schedule shows in `next_run`
only after the run already planned, which is computed from the new value as
today. That costs at most one early run and never loses one the maintainer
or an agent asked for with `run_agent`.

## 2. Out of scope

- How `next_run` is set after a run and for a new agent (spec 008 AC-2 and
  AC-3): both already read the parameter.
- A change to the `trigger.schedule` in an agent's file, which changes the
  parameter's default and is no change through `set_parameter`.
- What else decides when a due agent starts: a pause, `postponed_until`, the
  free slots, and `min_interval`, which holds event wakes only.
- Restoring `next_run` on undo. Undoing a schedule change is another change
  of the value and follows the same rule, so `next_run` is not pushed back.
- `run_agent`'s undo, which puts back the `next_run` it recorded. A schedule
  shortened between the mark and its undo, before the agent has run, is then
  lost from `next_run`; the window is normally one tick.
- The moment at the end of a run between reading the parameter and writing
  `next_run`. A change from another process that lands in it is applied from
  the run after, as today.
- Moving the `next_run` of agents whose schedule was changed before this is
  built. Meta-reflection has been marked to run now (issue #771), and that
  run's end reads the current parameter. Repeating the `param set` applies
  any other such change.

## 3. Acceptance criteria

- AC-1. **An agent that has run.** Given a standing agent with `last_run.at`
  L and `next_run` N, when `set_parameter` is applied to its
  `schedule.<agent>` with a value of duration D, then its state's `next_run`
  is the earlier of N and L + D once the action has been applied, or L + D
  when N was `null`. L counts whatever the run's outcome was. A `next_run`
  that this puts in the past is written as it is, and makes the agent due.
- AC-2. **An agent that has never run.** Given a standing agent whose
  `last_run` is `null`, when `set_parameter` is applied to its schedule with
  a duration not longer than the one before, then its `next_run` is the
  earlier of its current value and the action's time, or the action's time
  when it was `null`. Given a longer duration, then its `next_run` is
  unchanged.
- AC-3. **A lengthened schedule.** Given an agent whose `next_run` is its
  `last_run.at` plus the old duration, when its schedule is set to a longer
  one, then `next_run` is unchanged.
- AC-4. **Every way to set the value.** The recomputation is part of the
  `set_parameter` action kind, so it happens alike for
  `panelator-scheduler param set`, the console, an agent's action and the
  undo of an earlier `set_parameter`. Given a schedule shortened and then
  restored by `undo`, then the parameter has its old value and `next_run`
  stays where the shortening put it, unless the agent has run since.
- AC-5. **Nothing else moves.** Given a `set_parameter` that is refused (a
  locked parameter, a value out of range), or one on a parameter that is not
  a schedule, or a change of a schedule's mode, then no agent's state
  changes. Given an applied schedule change, then only the named agent's
  state changes, and in it only `next_run`: the write happens under the agent
  state's lock on the state read there, so events, a pause or a run recorded
  by the service meanwhile are kept.
- AC-6. **An agent state that is missing or unreadable.** Given no state file
  for the agent, then the parameter is set, the action is `applied` and no
  state file is created: `initializeAgents` computes `next_run` from the new
  value. Given a state file that cannot be read (`StateFileError`), then the
  parameter is set, the action is `applied` and the file is left untouched;
  the tick already reports it, and its repair sets `next_run` (spec 178).
- AC-7. **The agent runs.** Given an agent that is not paused or postponed
  and whose `next_run` is in the future, when its schedule is shortened so
  that `last_run.at` plus the new duration has passed, then the next tick
  with a free slot starts it, once, and its `next_run` afterwards is the
  run's end plus the new duration.

## 4. Interfaces and files

Everything here is under tools/scheduler/, a sensitive path; the files the
implementation changes are:

- `tools/scheduler/src/standing/state.ts`: one new exported function that
  takes the state paths, the agent's name, the old and new durations and the
  time, and applies the rule of section 1 under the agent state's lock
  (AC-1 to AC-3, AC-5). It returns without writing when there is no state
  file or the file is unreadable (AC-6); any other error is thrown.
- `tools/scheduler/src/actions/set-parameter.ts`: `apply` calls it after
  `setParameter` has succeeded, when the parameter's name starts with
  `schedule.`, with the rest of the name as the agent, the value read before
  the change as the old one, and the action's time (AC-4). The order matters:
  the parameter is written first, so a run that ends after the call reads the
  new value. An error thrown by the call settles the action as `failed` with
  its message, as any error of `apply` does.
- `tools/scheduler/test/actions.test.ts`: gains the tests of AC-1 to AC-6.
- `tools/scheduler/test/standing-wakes.test.ts`: gains the test of AC-7.

No schema, parameter definition, stage or agent prompt changes. The
reflection input and the console read `next_run` from the agent's state and
need no change. A search of the tests for spec 008's AC-8 and AC-13, for
`set_parameter`, for schedule parameters and for `next_run` found no existing
assertion that this makes false: the tests that set a schedule parameter call
the store directly and assert only the parameter.

This spec's PR also writes the two marks on spec 008 (AC-8 and AC-13).

## 5. Verification

Tests that `pnpm test` runs, so CI's required `test` check carries them. Each
goes through `applyAction` with a registry that has schedules, a fixed clock
and written agent states:

- AC-1: last run one day ago, schedule `30d` set to `7d` by the maintainer:
  `next_run` is the last run plus seven days. The same by an agent allowed
  `set_parameter`. A `next_run` already earlier than the candidate stays, and
  a `null` one takes the candidate.
- AC-2: never run, `30d` to `7d`: `next_run` is the action's time. Never run,
  `7d` to `14d`: unchanged. Never run, the same value again: the action's
  time.
- AC-3: `7d` to `14d` after a run: `next_run` is unchanged.
- AC-4: the shortening of AC-1 undone through `undo`: the parameter is back
  and `next_run` is unchanged by the undo.
- AC-5: a refused change (locked, and out of range), a change of
  `system_work_share` and a mode change leave every agent state as it was;
  an applied one leaves the other agents' states and the named agent's other
  fields, pending events and pause included, as they were.
- AC-6: without a state file the action is `applied` and none appears; with a
  file of NUL bytes the action is `applied`, the parameter has the new value
  and the file's bytes are the same.
- AC-7: in the standing world of `standing-wakes.test.ts`, a tick before the
  change starts nothing, the tick after it starts the agent once, and the
  following tick does not start it again.

The implement stage runs the new AC-1, AC-2 and AC-7 tests once against the
code before the change and reports in the PR description that they fail there.
The review checks by reading that `set-parameter.ts` is the one caller and
that the state is read and written under one lock (AC-5).

After it is in use, the issue's own sign is a `parameter.changed` event for a
schedule followed by an `agent.run` of that agent within the new interval.
The delivery reflection sees it in its input; no stage has to check it.

## 6. Open decisions

None.
