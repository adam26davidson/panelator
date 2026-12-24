# 178. An unreadable standing-agent state file skips that agent, and the tick goes on

Status: written 2026-12-07 from the delivery-system design for issue #719;
specs derived from that design need no maintainer approval (design section
11). Amends [132-unreadable-state-file-is-named-and-reported](../132-unreadable-state-file-is-named-and-reported/spec.md)
section 1 ("The fix", which left `agents/*.json` with the named error only),
AC-3 (an unreadable agent state file still throws), AC-4 (its second case)
and AC-5 (the repair rules of the infra health prompt), each of which carries
a mark (section 4); spec 132 is built (issue #274 closed), so the marks apply
now.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (the standing agents, launched by the scheduler's tick; infra
health is the agent that notices the pipeline's own infrastructure failing)
and section 10 ("Small work skips layers": a bug spec hangs directly off a
top design);
[ADR 0002](../../docs/decisions/0002-event-store-jsonl-with-sqlite-query-index.md)
(the state directory is JSON and JSONL files; a crash leaves a torn write);
[132-unreadable-state-file-is-named-and-reported](../132-unreadable-state-file-is-named-and-reported/spec.md)
(`readJsonFile`, `StateFileError`, the `state-file-unreadable` record and the
infra health input's `unreadable_files`; its section 1 names this defect as
separate);
[103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
(skip and report, the precedent for torn state);
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-2 (an alarm the infra agent cannot raise is a notification, `gate:
"infra"`).

## 1. Goal

When one standing agent's state file (`agents/<name>.json`) cannot be read,
the scheduler's tick skips that agent and does everything else: it claims
and resumes chains and launches the other standing agents. Nothing writes
over or removes the unreadable file, because it holds the maintainer's
`paused` and `paused_by`. The file is reported once in the service log, infra
health lists it in `unreadable_files` and files the repair, and when the
unreadable file is infra health's own, the maintainer is notified instead.

### What is wrong today (spec agent's reading of the issue and the code, 2026-12-07)

Since spec 132, `readAgentState` (`tools/scheduler/src/standing/state.ts`)
reads through `readJsonFile`, which throws a `StateFileError` for an empty or
NUL-filled file. `writeUnlocked` writes the file to `<name>.json.tmp` and
renames it, with no `fsync`, so a power loss or host crash can leave it
empty or full of NUL bytes. Then:

- the tick (`tick()` in `src/service/loop.ts`) calls `initializeAgents`
  before it claims anything; `initializeAgents` reads every registered
  agent's state, and `pruneRemovedAgents` reads every file under `agents/`
  through `listAgentStates`, all with no catch, so the tick ends in its error
  path;
- were that passed, the standing scan reads every registered agent's state
  in one `Promise.all` with no catch, with the same result;
- `emit` (`src/standing/events.ts`) delivers an event through
  `updateAgentState` to each subscriber in turn, so an unreadable subscriber
  throws in the caller (the tick's `credential_expiry` emission, a maintainer
  reply, a findings batch) and the subscribers after it get nothing;
- `buildInfraHealthInput` lists every agent state strictly (spec 132 AC-3),
  so infra health, the agent that should report the file, fails on it even
  when it is launched.

Every tick fails the same way until someone repairs the file by hand.

### The fix

> Amended by [435-unreadable-state-file-notifies-the-maintainer](../435-unreadable-state-file-notifies-the-maintainer/spec.md) AC-1: every unreadable agent state file is a notification to the maintainer, and infra health files no repair for it (points 5 and 6).

*(agent's call)* The agent state stays strict where it is read to be changed
and tolerant where it is only scanned:

1. **Strict for writes.** `readAgentState` and `updateAgentState` keep
   throwing a `StateFileError`. Every write of an agent's state goes through
   `updateAgentState` or `writeAgentState`; `updateAgentState` reads before
   it writes, so an action (`pause_agent`, `resume_agent`, `run_agent`) or a
   run on an unreadable agent fails naming the file and writes nothing.
   `writeAgentState` is called only by `initializeAgents` and
   `pruneRemovedAgents`, which after this change never call it for an
   unreadable file.
2. **Tolerant for the tick's scans.** `initializeAgents`,
   `pruneRemovedAgents` (through `listAgentStates`) and the standing scan
   skip an agent whose file throws a `StateFileError`, for that tick, and
   hand the error to the caller; any other error throws as today. A skipped
   agent is not initialized, not marked removed, not deleted and not
   launched. When the file reads again (repaired by hand), the next tick
   treats the agent as before.
3. **Events skip it.** `emit` skips a subscriber whose state throws a
   `StateFileError` and delivers to the others. The event is lost for that
   agent, as everything else in its lost file is.
4. **Reported once per episode.** The tick writes one service-log record
   `{ kind: "state-file-unreadable", file, error, agent }` when it first finds
   a file unreadable (or its error changes), not every tick: the tick runs
   every 45 seconds by default, and infra health reads the last day of the
   service log. The record kind is spec 132's, already among the kinds infra
   health reads.
5. **Infra health reports it.** `buildInfraHealthInput` lists the agents
   tolerantly: an unreadable agent file is left out of `agents` and listed in
   `unreadable_files`, as spec 132 does for the disk sweep and AWS files. The
   prompt gains the file's repair: restore it by hand with `paused` and
   `paused_by` as the maintainer last set them; removing it would make the
   next tick recreate it unpaused.
6. **Infra health's own file.** A skipped infra health is not launched, so it
   cannot report its own file. When the unreadable file belongs to an agent
   whose `input` is `infra-health-input`, the tick also sends the maintainer
   one notification per episode, `gate: "infra"`, as spec 064 does for a
   disk alarm, with the file, the error and the repair.

The episode memory (point 4 and 6) is in the scheduler process only: a
restart reports a still-unreadable file once more, which is one extra record
and notification per restart.

Nothing here is a product decision or a large technical decision: the file
format and the writer are unchanged, skip-and-report is already the rule for
the JSONL files (spec 103) and the infra health input (spec 132), and the
change is internal to the scheduler.

## 2. Out of scope

- The writer (`writeFile` then `rename`, no `fsync`): unchanged. Adding an
  `fsync` would make a torn file rarer, not impossible, and the reader must
  survive one anyway.
- Repairing the file, by the scheduler or a command: never; the repair is by
  hand (point 5).
- The other readers of agent state: the console (`console/state.ts`) and the
  quota book (`quota/book.ts`) already catch a failed `listAgentStates`; the
  reflection input (`reflection/input.ts`) and the sweep's running-agent
  check keep today's behaviour, a failure naming the file (spec 132). The
  actions on one agent (point 1) fail naming the file, as today.
- A standing run already in flight whose file becomes unreadable: its own
  state writes fail and its error is logged as `standing-error`, as today.
- The other whole-file JSON readers (claims, parameters, quota book): unchanged.
- `docs/charter.md`; `docs/delivery-system-design.md` beyond its
  `## Children` section.

## 3. Acceptance criteria

"Given" states use temporary state directories written by the tests, as the
existing tick and standing tests do. *An unreadable file* is spec 132's: a
file that exists and that `readJsonFile` rejects with a `StateFileError`
(empty, NUL bytes, a truncated document). *Unchanged* means the file's bytes
and modification time are the same after the call as before it.

- AC-1. **The scans take an error handler.** In `src/standing/state.ts`,
  `listAgentStates(paths, onUnreadable?)`,
  `initializeAgents(paths, registry, parameters, now, onUnreadable?)` and
  `pruneRemovedAgents(paths, registry, parameters, now, onUnreadable?)` take
  an optional `onUnreadable: (agent: string, error: StateFileError) => void`.
  Given an `agents/` directory with one unreadable file and other valid
  ones, when each runs with a handler, then the handler is called once per
  unreadable file with the agent's name and the error, the file is
  unchanged, and the other agents are handled as today: `listAgentStates`
  returns every other state and leaves the unreadable one out;
  `initializeAgents` creates the missing states of other registered agents,
  clears another's `removed_at`, and neither creates nor rewrites the
  unreadable one; `pruneRemovedAgents` neither marks nor deletes an
  unreadable file of an unregistered agent. When one runs without a handler,
  it rejects with the `StateFileError`, as today. An error that is not a
  `StateFileError` rejects in both cases. `initializeAgents` passes its
  handler to `pruneRemovedAgents`, and a file seen by both is handed to the
  handler by each (the caller collects by file).
- AC-2. **The tick skips the agent and goes on.** Given a scheduler whose
  registry holds two standing agents both due, one of whose state files is
  64 NUL bytes, and one eligible issue with a free slot, when one tick runs,
  then the tick returns without an error of its own (no error recorded for
  the tick, `info.errors` has no entry naming the file), the issue is
  claimed and its chain started, the other agent is launched (it is in
  `info.standing`), the agent with the unreadable file is not, and the file
  is unchanged. The standing scan in `tick()` reads each registered agent's
  state with its own catch: a `StateFileError` skips that agent; any other
  error throws as today. On `main` before the change the same tick ends in
  its error path with the file's `StateFileError`, claims nothing and
  launches nothing.
- AC-3. **One record per episode.** Given the state of AC-2, when three
  ticks run, then the service log holds exactly one record `{ kind:
  "state-file-unreadable", file, error, agent }`, `file` the path, `error`
  the `StateFileError`'s message, `agent` the name. When the file is then
  rewritten with a valid state and a fourth tick runs, then the agent is
  launched as usual when due and no new record is written; when it is made
  unreadable again and a fifth tick runs, then a second record is written.
  A file whose error message changes between ticks gets a new record. The
  memory of reported files lives in the scheduler object, not on disk.
- AC-4. **Events skip the agent.** Given two registered agents subscribed to
  `maintainer_reply`, the first in registry order with an unreadable state
  file, when `emit(paths, registry, "maintainer_reply", payload, now)` runs,
  then it resolves, the second agent's `pending_events` holds the event, and
  the unreadable file is unchanged. Any other error from a subscriber's
  update still rejects. `updateAgentState` on an unreadable file still
  rejects with the `StateFileError` and writes nothing (spec 132 AC-2): a
  `pause_agent` action applied to that agent fails with a message naming
  the file, and the file is unchanged.
- AC-5. **Infra health lists the file and runs.** Given a state root where
  another registered agent's state file is 64 NUL bytes and infra health's
  own state is valid, when `buildInfraHealthInput` runs with `d.log` set,
  then it returns; `agents` holds every other agent's state and not that
  one; `unreadable_files` holds `{ file, error }` for it, after the disk
  sweep's entry and before the AWS entries when those are unreadable too;
  and `d.log` received one `state-file-unreadable` record for it (spec 132
  AC-3's shape). The second case of spec 132 AC-4 becomes: running infra
  health through `runStandingAgent` over that state root runs the adapter,
  the input carries the file in `unreadable_files`, and no
  `standing-error` is logged. The input still validates against
  `schemas/scheduler/infra-health-input.json`, which needs no change.
- AC-6. Amended by [435-unreadable-state-file-notifies-the-maintainer](../435-unreadable-state-file-notifies-the-maintainer/spec.md) AC-5: the prompt names an agent's state file as no finding and no longer holds its repair, which the scheduler's notification carries. **The prompt names the repair.** `agents/standing/infra-health.md`'s
  `unreadable_files` limit gains the repair for `agents/<name>.json`: the
  scheduler skips that agent (not launched, its events dropped) until the
  file reads again; the file is never removed while the agent is registered,
  because the next tick would recreate it unpaused and lose the
  maintainer's `paused` and `paused_by`; it is restored by hand as a valid
  agent state with `paused` and `paused_by` as the maintainer last set them
  (the action log's last `pause_agent` or `resume_agent` for that agent,
  unpaused when there is none), `next_run` the time of the repair,
  `pending_events` empty, `failures` 0 and `last_run` null. The registry
  still loads the definition (spec 041) and the prompt's other limits are
  unchanged.
- AC-7. Amended by [435-unreadable-state-file-notifies-the-maintainer](../435-unreadable-state-file-notifies-the-maintainer/spec.md) AC-1: every agent's unreadable state file is a notification under its own label, and a failed one is sent again. **Infra health's own file is a notification.** Given the state of
  AC-2 where the unreadable file is that of the agent whose `input` is
  `infra-health-input`, when three ticks run, then the notifier received
  exactly one notification `{ issue: 0, gate: "infra", label: "agent-state",
  text }` whose text names the file, the error, that infra health is not
  launched until it is repaired, and the repair of AC-6. A notification that
  fails is logged as an `error` record and does not fail the tick; it is
  not retried in that episode. An unreadable file of any other agent sends
  no notification.
- AC-8. **The issue's acceptance test.** One test file,
  `tools/scheduler/test/agent-state-unreadable.test.ts`, holds AC-2's tick
  over a NUL-filled `agents/<name>.json` and asserts the claim, the other
  agent's launch and the unchanged file. Before the change, the same test
  fails: the tick ends in its error path with
  `<path>: 64 leading NUL bytes` and nothing is claimed or launched.

## 4. Interfaces and files

- `tools/scheduler/src/standing/state.ts`: the optional `onUnreadable`
  handler of `listAgentStates`, `initializeAgents` and `pruneRemovedAgents`
  (AC-1); `readAgentState`, `updateAgentState`, `writeAgentState` unchanged.
- `tools/scheduler/src/standing/events.ts`: `emit` skips a subscriber whose
  update throws a `StateFileError` (AC-4).
- `tools/scheduler/src/service/loop.ts`: the tick passes a collector to
  `initializeAgents`, reads each agent in the standing scan with its own
  catch (AC-2), keeps the reported files in a private map on the scheduler
  and writes the records (AC-3) and the infra health notification (AC-7).
- `tools/scheduler/src/standing/infra-health-input.ts`: `agents` read
  through `listAgentStates` with a handler that feeds `unreadable_files` and
  the log as the other tolerant reads do (AC-5); the comment that keeps the
  agent states strict goes.
- `agents/standing/infra-health.md`: the repair for `agents/<name>.json`
  (AC-6).
- Tests: `tools/scheduler/test/agent-state-unreadable.test.ts` (new: AC-1
  to AC-4, AC-7, AC-8); `standing-wakes.test.ts`, the second case of spec
  132 AC-4 rewritten as AC-5 says; `infra-health-input.test.ts` or
  `state-file-unreadable.test.ts` (AC-5).
- `specs/132-unreadable-state-file-is-named-and-reported/spec.md`: the marks
  on section 1 ("The fix"), AC-3, AC-4 and AC-5 (this spec PR).
- `docs/delivery-system-design.md`: this spec under `## Children`.

`tools/scheduler/` and `agents/` are sensitive paths; the security review
applies to the implementation PR (spec 006 AC-9). The change makes the tick,
the event fan-out and one agent input skip an unreadable agent state file
instead of failing, adds one notification and one repair rule to an agent
prompt, and changes nothing in the sensitive-path list, the security
review's criteria or instructions, what routes a sensitive diff to the
security review, that both reviews must approve, or that a sensitive path
must be listed in the spec. It writes no agent state file it could not read,
so the maintainer's `paused` flag on an agent cannot be lost by it, and the
record and notification carry paths under the scheduler's state root only,
which the service log already carries.

## 5. Verification

- `pnpm test` from the repository root passes, including the design-tree
  check for this spec's `Parent:` line and the Children entry.
- AC-1, AC-4: unit cases in `agent-state-unreadable.test.ts` over a
  temporary `agents/` directory, comparing the unreadable file's bytes and
  `mtimeMs` before and after.
- AC-2, AC-3, AC-7, AC-8: tick cases in `agent-state-unreadable.test.ts`
  built as the `loop-*.test.ts` tests build a scheduler, with a recording
  notifier and service log.
- AC-5: the rewritten `standing-wakes.test.ts` case and the input case,
  validating the input against the schema.
- AC-6: `grep -n "agents/<name>.json" agents/standing/infra-health.md` finds
  the repair; the registry test of spec 041 still loads the file.
- AC-8: with the test file copied onto `main` before the change, it fails
  as described.

## 6. Open decisions

None.
