# 506. A changed default and a gained schedule reach an existing standing agent

Status: written 2026-12-26 from the delivery-system design for issue #1579;
specs derived from that design need no maintainer approval (design section
11). Amends [008-agent-registry](../008-agent-registry/spec.md) AC-2 (what a
changed file under `agents/standing/` does to an existing agent), AC-11
(what a parameter in the store reads) and AC-13 (what a changed interval in
an agent's file does to an unlocked schedule), each marked. Spec 008 is
built, so the marks apply now.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6 (standing agents and their parameters) and section 10 ("Small work
skips layers": a bug spec hangs directly off a top design);
[008-agent-registry](../008-agent-registry/spec.md) AC-2, AC-11, AC-12 and
AC-13; [337-schedule-change-moves-next-run](../337-schedule-change-moves-next-run/spec.md)
section 1 (the rule that moves `next_run`) and AC-6.

## 1. Goal

A reviewed change to a parameter's default, and so to the `trigger.schedule`
in a standing agent's file, takes effect for an agent that already exists,
unless somebody set the parameter or it is locked; and an existing agent
whose file gains a schedule starts running on it.

### What is wrong today

`ParameterStore.initialize()` in `tools/scheduler/src/parameters/store.ts`
writes each parameter missing from `parameters.json` with its definition's
default and `set_by: "default"`, and `read()` returns a stored entry before
the definition's default. Nothing tells a stored default from a value
somebody set, so a later default applies only to a parameter that was never
stored. A merged change of `schedule: 1d` to `12h` restarts the service and
the agent keeps `1d`, with nothing saying so.

`initializeAgents` in `tools/scheduler/src/standing/state.ts` computes
`next_run` only for an agent without a state file. An event-only agent whose
file later gains `trigger.schedule` gets its `schedule.<name>` parameter but
keeps `next_run: null`, which is never due.

### The rule

A stored entry follows its definition's default when, and only when, it
holds a default nobody set: `set_by` is `"default"` and `mode` is `auto`
*(agent's call)*. Spec 008 AC-13 already keeps a value the maintainer locked
when the file's interval changes, which reads as: an unlocked value nobody
set follows the file. The reasons for each limit:

- A value with any other `set_by` was set by the maintainer or an agent
  (spec 008 AC-11), through `setParameter` or `setParameterMode`, and stays,
  whatever it equals.
- A `locked` entry stays even when nobody set it. A locked parameter changes
  only by the maintainer (spec 008 AC-12), and a change to a default is a
  pull request any agent may author; following it would let that pull
  request change `aws_cap_usd` or `first_contact_needs_approval` without the
  maintainer.

When a schedule follows, its agent's `next_run` moves by the rule spec 337
section 1 gives for a set value, with the stored value as the old duration
and the new default as the new one *(agent's call)*: the file's change is
the same change of the value, made by a merge instead of `set_parameter`,
and one rule keeps a lengthened schedule from moving a run earlier and a
shortened one from waiting out the old interval.

An existing agent that gains a schedule and has `next_run: null` is first due
one interval after the tick that sees it, as a new agent with a schedule is
(spec 008 AC-2) *(agent's call)*. Counting from `last_run.at` instead would
make an agent that last ran on an event long ago due on the restart that
applies the merge, which its file did not ask for.

## 2. Out of scope

- A change of a definition's initial `mode`: a stored entry keeps its mode,
  as today.
- An agent whose file loses its schedule. Its pending `next_run` stays and
  starts one more run, after which the end of the run writes `null`; the
  issue does not ask about it.
- An entry that `undo` of a `set_parameter` put back. The undo sets the value
  through `setParameter`, so its `set_by` is the actor and it stays.
- The moment between writing `parameters.json` and moving `next_run`. A
  process that ends inside it leaves the parameter followed and `next_run`
  where it was, and the next tick finds nothing to follow; the agent's next
  run end computes `next_run` from the new value, as spec 337 section 2
  accepts for its own window.
- How the console shows a followed entry: it already shows `set_by` and `at`.
- How `next_run` is set after a run, for a new agent and through
  `set_parameter` (spec 008 AC-2 and AC-3, spec 337).

## 3. Acceptance criteria

- AC-1. **A changed default reaches a stored default.** Given an entry in
  `parameters.json` for a defined parameter whose `set_by` is `"default"`,
  whose `mode` is `auto` and whose `value` differs from the definition's
  `default` (from `agents/parameters.yaml`, the configured slots, or an
  agent's `trigger.schedule`), when `ParameterStore.initialize()` runs, then
  the entry's `value` is the definition's default and its `at` the time of
  the change, `set_by` and `mode` are unchanged, and `read()` returns the
  new value. One line `{name, old, new, field: "value", actor: "default",
  at}` is appended to `parameters/history.jsonl` for the entry and one
  `parameter.changed` event with the same entry is recorded. Every entry
  that follows is written in one write of `parameters.json`, under the
  store's lock on the entries read there. `initialize()` returns the entries
  that followed, each with its name, old value and new value, and an empty
  list when none did.
- AC-2. **A set or locked value stays.** Given an entry whose `set_by` is
  anything other than `"default"` (`maintainer` or an agent's name), or whose
  `mode` is `locked`, then `initialize()` leaves it as it is, whatever the
  definition's default is now. Given an entry that already equals its
  default, or an entry for a parameter no longer defined, then nothing is
  written for it and no history line or event is added. A second
  `initialize()` with the same definitions writes nothing.
- AC-3. **A followed schedule moves next_run.** Given that AC-1 makes
  `schedule.<agent>` follow for an agent in the registry, when
  `initializeAgents` runs, then after `initialize()` and before it creates
  the state of any new agent it applies spec 337's rule to that agent
  (`applyScheduleChange`), with the value before as the old duration, the
  new default as the new one and its own `now` as the time: `next_run`
  becomes the earlier of itself and the candidate spec 337 section 1 gives,
  and a lengthened schedule leaves it where it was. Given a state whose
  `next_run` is `null`, then this step leaves it alone, whether or not the
  interval changed, and AC-4 sets it (a null `next_run` is never moved from
  `last_run.at` here, so a regained schedule with a changed interval gets T
  plus the new interval too). Given no state file for
  the agent, then none is written here and the new agent's state is created
  from the new value, one interval out. Given a state file that cannot be
  read, then it is left untouched, as spec 337 AC-6 leaves it.
- AC-4. **An agent that gains a schedule.** Given an existing, readable state
  of an agent whose definition has `trigger.schedule` and whose `next_run` is
  `null`, when `initializeAgents` runs at time T, then its `next_run` is T
  plus the duration of its `schedule.<agent>` parameter as read after
  `initialize()`, written under the agent state's lock on the state read
  there, only while `next_run` is still `null` there, and with no other field
  changed except `removed_at`, which is cleared as today. Given a `next_run`
  that is not `null`, or a definition without a schedule, then `next_run` is
  unchanged. A paused agent stays paused.
- AC-5. **The first tick after the merge applies it.** The service runs
  `initializeAgents` on every tick (unchanged), so given a restart with a
  changed or gained schedule, then the first tick that runs it applies
  AC-1, AC-3 and AC-4, and the ticks after it change nothing more for that
  change.

## 4. Interfaces and files

Everything here is under tools/scheduler/, a sensitive path; the files the
implementation changes are:

- `tools/scheduler/src/parameters/store.ts`: `initialize()` also follows
  stored defaults by the rule of section 1 and returns the entries that
  followed, `Promise<{name:string; old:unknown; new:unknown}[]>` (AC-1,
  AC-2). Its history lines and events are those `change()` writes today,
  with `actor` `"default"`.
- `tools/scheduler/src/standing/state.ts`: `initializeAgents` applies
  `applyScheduleChange` to each followed `schedule.<agent>` whose agent is
  in the registry and whose readable state has a `next_run` that is not
  `null`, before its loop over the registry (AC-3), and in that
  loop sets `next_run` of an existing scheduled agent whose `next_run` is
  `null`, through `updateAgentState` (AC-4).
- `tools/scheduler/test/parameters.test.ts`: gains the tests of AC-1 and
  AC-2.
- `tools/scheduler/test/standing.test.ts`: gains the tests of AC-3 to AC-5.

No schema changes: the `parameters` schema already accepts `set_by`
`"default"`, and the `parameter.changed` payload takes any `actor`. No
parameter definition, agent file, stage or prompt changes, and the callers
of `initialize()` (`initializeAgents` and the console tests) keep working,
since they ignore its result. No persistent data store is added, moved or
reclassified: the followed entries are records of the state directory's
parameters.json and parameters/history.jsonl of the kinds already written
there.

A search of the tests for spec 008 and its AC-2, AC-11 and AC-13, for
`initialize()`, `initializeAgents`, `set_by` and agent states written with
`next_run: null` found no assertion that this makes false: the states with
`next_run: null` belong to agents with no schedule, to tests that call a
wake predicate directly, or to worlds that do not run `initializeAgents`
after writing them, and no test stores a default and then loads a different
one.

This spec's PR also writes the three marks on spec 008 (AC-2, AC-11 and
AC-13).

## 5. Verification

Tests that `pnpm test` runs, so CI's required `test` check carries them:

- AC-1, in `parameters.test.ts`: a store initialized with a definition whose
  default is `1h`, then a new store with the same entries and a default of
  `2h`: after `initialize()` the stored value and `read()` are `2h`,
  `set_by` is `"default"`, the history file has one line with `actor`
  `"default"`, old `1h` and new `2h`, and the result is that one entry. The
  same for a number parameter from `agents/parameters.yaml` and for `slots`
  from the configured slots.
- AC-2, in `parameters.test.ts`: an entry set by `maintainer`, one set by an
  agent, one whose mode the maintainer changed and one whose initial mode is
  `locked` keep their values when the default changes; an entry equal to its
  default and one no longer defined are left with no history line; a second
  `initialize()` leaves the file's bytes and the history as they were and
  returns an empty list.
- AC-3, in `standing.test.ts`: an agent with `schedule.<agent>` stored as
  `1d` by default, `last_run` one hour ago and `next_run` the last run plus
  one day; its registry's schedule becomes `12h`: after `initializeAgents`
  the parameter is `12h` and `next_run` the last run plus twelve hours. The
  schedule lengthened to `2d` instead: `next_run` is unchanged. The schedule
  set to `2d` by the maintainer beforehand: neither the parameter nor
  `next_run` moves. A file of NUL bytes for the agent's state, with an
  unreadable-state handler given to `initializeAgents`: the parameter
  follows, the handler is called for the agent and the file's bytes are the
  same.
- AC-4, in `standing.test.ts`: an agent initialized without a schedule
  (`next_run` `null`, a recorded `last_run`), then given `trigger.schedule`
  `1d` in its registry: after `initializeAgents` at T its `next_run` is T
  plus one day and its other fields are as they were; a paused one stays
  paused; an agent whose `next_run` is already set keeps it; an agent with no
  schedule keeps `null`. A regained schedule with a changed interval: an
  agent with `next_run` `null`, a `last_run` weeks ago and a stored
  `schedule.<agent>` of `1d` by default, whose registry schedule is now
  `12h`: after `initializeAgents` at T the parameter is `12h` and `next_run`
  is T plus twelve hours, not `last_run.at` plus twelve hours.
- AC-5, in `standing.test.ts`: a second `initializeAgents` after those of
  AC-3 and AC-4 changes no state file and adds no history line.

The implement stage runs the new AC-1, AC-3 and AC-4 tests once against the
code before the change and reports in the pull request's description that
they fail there. The review checks by reading that `initializeAgents` is
still called on every tick in `tools/scheduler/src/service/loop.ts`, and that
the `next_run` write of AC-4 reads and writes the state under one lock.

## 6. Open decisions

None.
