# 501. The disk sweep removes what it may when the state volume takes no writes; its action-log row is written once it can be

Status: written 2026-12-26 from the delivery-system design for issue #1555;
specs derived from that design need no maintainer approval (design section 11).
Amends [008-agent-registry](../008-agent-registry/spec.md) AC-9 and
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-3 (both built; marked as section 4 records).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (infra health: the process is the first responder) and section 10
("Small work skips layers": a bug spec hangs directly off a top design);
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md),
whose urgent sweep this spec makes work on a full volume;
[008-agent-registry](../008-agent-registry/spec.md) AC-9 (the action log and
its pending row); [114-full-state-volume-does-not-stop-scheduler](../114-full-state-volume-does-not-stop-scheduler/spec.md)
AC-1 and AC-4, whose pattern (what cannot be written is kept in memory, and
each part is done once, when it can be) this spec applies to the action log;
[328-unreadable-disk-sweep-report-is-rebuilt](../328-unreadable-disk-sweep-report-is-rebuilt/spec.md),
whose implementation found the fault.

## 1. Goal

When the volume holding the state root takes no writes, the urgent sweep still
removes the stale leftovers on both checked volumes, the temp volume included.
Today it removes nothing: `applyAction` (`actions/index.ts`) takes the
operation lock (`<actions log>.operation.lock`, a file under the state root)
and writes the `pending` row before the handler runs, and both are writes. The
first fails with `ENOSPC`, `applyAction` rejects, and `sweepVolumes`
(`service/sweep.ts`) turns that into an error with nothing removed. On the
pipeline host the temp directory and the state root are on the same file
system, so a full disk blocks both sweeps, which is the one case the urgent
sweep exists for. On 2026-12-19 that disk had 0 bytes free for some minutes.

### The fix

1. **`sweep_volume` goes ahead without its writes** (AC-1, AC-4). For this one
   kind, a write that fails for lack of space (`isSpaceFailure`) does not stop
   the action: not the operation lock, not the log's own lock, not the
   `pending` row, not its settlement and not its `action` event. The handler
   runs once, as it would have.
2. **The row waits in memory** (AC-2). What could not be written is held in
   the process, keyed by the action log's path, and the service log (which
   never throws, spec 114 AC-1) gets one `action-row-held` line for the row.
3. **It is written when it can be** (AC-3). The next `applyAction` and the
   next `sweepVolumes` step first write what is held, in order, each part once.
4. **Nothing with work in it is removed without its patch** (AC-5): a worktree
   whose work cannot be saved under the full state root stays, as today.

*(agent's call)* Of the issue's three options, holding the row in memory is the
one that keeps every rule but the write-ahead order, and that only for the
sweep on a full volume:

- *Reserving space for the log* is spec 114 section 1's ballast, rejected
  there: whatever fills a device takes the ballast in seconds.
- *Applying first and writing later* is what this spec does for the
  `sweep_volume` kind, with the row kept in memory meanwhile, the way spec 114
  AC-4 keeps the alarm's progress; the two options in the issue are one here.
- The write-ahead row exists so that a crash between effect and settlement
  leaves a trace (spec 008 AC-9). For a held row the trace is the
  `action-row-held` line, which reaches the journal through stderr when the
  service log cannot be written (spec 114 AC-1). A crash before the flush loses
  the row from the action log, not from the journal. The sweep's removals are
  a closed list of things the system recreates (spec 064 AC-3 and AC-4), with
  `undo: null`, so no undo is lost.
- Only `sweep_volume` is let through. It is the one kind whose purpose is to
  make room, and the only one the loop requests by itself. Every other kind
  still stops at its pending row, so an effect the audit could not see is never
  more than a sweep's removals.
- Without the operation lock's file, requests in this process are still
  serialized by `applyAction`'s in-process queue. Another process (the CLI) on
  the same full volume cannot write its own pending row, so it applies nothing,
  except another `sweep_volume`. Its removals tolerate running at the same time
  (`fs.rm` with `force`, and a worktree removal that fails is reported as
  failed).

Every change is in three files and cheap to reverse, so there is no ADR
(design section 3, item 2).

## 2. Out of scope

- Sweeping while the process waits at the start gate (spec 114 section 2).
  The gate is unchanged and still runs no sweep. That bullet's reason (the
  action log is a write) no longer holds for a running tick, and its exclusion
  stands as it is.
- Any kind other than `sweep_volume`. Their write-ahead order is unchanged.
- The sweep's closed list, its floors, ages and interval (spec 064 AC-1 to
  AC-4), and saving a worktree's work before removal.
- The schema of an action-log entry (`action-log-entry`): a held row is the
  same row, written later.
- Keeping held rows across a restart. They live in the process. The journal
  keeps their `action-row-held` lines.
- `disk-sweep.json` and the alarm, which spec 114 AC-4 and spec 328 already
  carry through a full volume.

## 3. Acceptance criteria

"Given" states use the `sweepVolumes` world of
`tools/scheduler/test/sweep.test.ts` (`tickWorld`) or the `ActionContext` of
`tools/scheduler/test/actions.test.ts`. *Every state write fails* means the
helper `installEnospc(paths.root)` of
`tools/scheduler/test/helpers/enospc-fs.mjs` is on. It makes every write under
the state root fail with `ENOSPC`, the lock files of `withStateLock` included.

- AC-1. **The urgent sweep removes on a full state volume.** Given every state
  write fails, both checked volumes report 1000 bytes and 1,000,000 inodes
  free, and the temp directory holds a `panelator-test-*` root whose `mtime` is
  20 minutes old, when one `sweepVolumes` step runs, then:
  - the test root no longer exists;
  - the action log (`paths.actionsLog`) is as before the step (absent in a
    fresh world);
  - the service log records hold one `disk-sweep-urgent` line per volume and
    one `disk-sweep` line for the temp directory naming the root in
    `removed`;
  - the step's rejection, if it rejects (the report cannot be written either),
    names no `sweep_volume` failure.

  On `main` before the change the root still exists after the step.
- AC-2. **What could not be written is held, with one line.** Given a
  `sweep_volume` request that `applyAction` handles while every state write
  fails, then `applyAction` resolves with the row as settled: its `id`, `at`
  (the action's time), `agent`, `run_id`, `kind`, `args`, `why`, `undo: null`,
  its `status` (`applied`, `failed` or `refused`, decided as today) and its
  `reason` as today. The handler ran at most once, and not at all for a
  refusal. The process holds that row's unwritten parts for the action log's
  path. The service log gets exactly one line for the row,
  `{ kind: "action-row-held", id, action: "sweep_volume", status, error }`,
  where `error` is the first space failure's message.
  - Given the `pending` row was written and only a later part failed for lack
    of space (the settlement, or the `action` event of either write), then
    only that part is held. The written row is not appended again.
  - Given a part fails other than for lack of space, then `applyAction`
    behaves as it does today for that failure.
- AC-3. **Held parts are written once the volume takes writes.** Given held
  parts for an action log's path and a state root that takes writes again,
  when the next `applyAction` on that path starts (before its own `pending`
  row), or the next `sweepVolumes` step starts (before it reads a volume),
  then:
  - each held row is appended to the action log in the order it was held;
  - each held settlement is written as `settle` writes it today;
  - each held `action` event is recorded;
  - each part is written once and is then no longer held;
  - the flush runs in `applyAction`'s in-process queue, so it never overlaps
    an action of this process.

  Given the flush fails for lack of space, then the parts stay held, nothing
  is logged, and the action or step that started it goes on. Given it fails
  otherwise, then the parts stay held, the first such failure of each row is
  logged as `{ kind: "error", error: "action log: held row <id>: <message>" }`,
  and the action or step goes on.

  In the AC-1 world, once the helper is turned off, the next step writes the
  two held `sweep_volume` rows (one per volume, `age: "urgent"`), each
  `applied` with `agent: "scheduler"`. Each held row's `id` appears exactly once
  in the action log, and the event store holds one `action` event for it. Both
  volumes still report 1000 bytes free, so each step also writes its own new
  urgent `sweep_volume` rows after the flush; the assertion counts rows by the
  held ids, never the rows' total, and a further step adds no second copy of a
  held id.
- AC-4. **Every other kind still stops at its pending row.** Given every state
  write fails, when `applyAction` handles a `set_parameter` request that would
  be applied on a volume with room, then it rejects with the space failure as
  today. The parameter keeps its value, nothing is held, and no
  `action-row-held` line is logged.
- AC-5. **A worktree whose work cannot be saved stays.** Given every state
  write fails, the state root reports 1000 bytes free, and `paths.worktrees`
  holds an orphaned worktree (no claim, no running agent, `mtime` older than
  the urgent age) with an uncommitted change, when one `sweepVolumes` step
  runs, then:
  - the worktree and its changed file still exist;
  - the held row for the state root is `failed` with a `reason` that starts
    `could not remove`;
  - once the helper is off and the next step runs, the action log holds that
    row as `failed`.
- AC-6. **The landed criteria are marked.** Spec 008 AC-9 carries
  `Amended by [501-sweep-applies-when-action-log-cannot-be-written](../501-sweep-applies-when-action-log-cannot-be-written/spec.md) AC-2: a sweep_volume whose line cannot be written for lack of space applies without it, and the line is written once the volume takes writes (AC-3).`
  Spec 064 AC-3 carries
  `Amended by [501-sweep-applies-when-action-log-cannot-be-written](../501-sweep-applies-when-action-log-cannot-be-written/spec.md) AC-1: when the state volume takes no writes the action-log entry is held in memory and written later, not before the effect.`

## 4. Interfaces and files

- `tools/scheduler/src/actions/index.ts`: `applyAction` and its unlocked
  body let a `sweep_volume` through the space failures of AC-1 and AC-2:
  - the operation lock;
  - the `pending` row;
  - the settlement;
  - the events.

  The handler runs at most once per request. A new exported
  `flushHeldActions(log: ActionLog): Promise<void>` runs in the same
  in-process queue, and `applyAction` calls it before its own `pending` row
  (AC-3). Every other kind is unchanged (AC-4).
- `tools/scheduler/src/actions/log.ts`: the held parts, in a module-level
  map keyed by the action log's path, since `sweepVolumes` builds a new
  `ActionLog` each step. It also holds the `action-row-held` and error lines
  of AC-2 and AC-3, written through `ServiceLog`. `writePending` stays called
  only from `tools/scheduler/src/actions/index.ts`, so the test `applyAction is the only writer of
  the action log` holds as it is.
- `tools/scheduler/src/service/sweep.ts`: `sweepVolumes` calls
  `flushHeldActions` at the start of a step, before it reads a volume (AC-3).
  Nothing else in the sweep changes.
- `tools/scheduler/test/sweep.test.ts`: new tests in `describe("sweepVolumes")`
  for AC-1, AC-3's flush in the AC-1 world, and AC-5.
- `tools/scheduler/test/actions.test.ts`: new tests for AC-2:
  - a refused `sweep_volume` with a path that is not a checked volume is held
    with status `refused` and its handler is not run;
  - a pending row written while only its settlement fails is not appended
    twice.

  It also gets new tests for AC-3 (a held row is flushed before the next
  action's `pending` row; the flush keeps the parts on a further space
  failure) and for AC-4.

All of these are under the sensitive path tools/scheduler/, so the
implementation gets the security review.

The test helper tools/scheduler/test/helpers/enospc-fs.mjs is used as it is.

The spec PR writes the two marks of AC-6 on
[spec 008](../008-agent-registry/spec.md) AC-9 and
[spec 064](../064-disk-sweep-and-infra-health/spec.md) AC-3.

The searches found no existing test that the change makes false:

- the searches for spec 008 and spec 064 in the test files, and for their
  AC-9 and AC-3;
- the search for `writePending(`;
- the searches for the three source files' names and the `installEnospc`
  callers.

`applyAction is the only writer of the action log` stays true (see above).
The spec 114 AC-4 test `with every state write failing: one notification,
nothing appended; ...` asserts the notification count, the findings queue and
the `infra_alarm` hook, none of which this spec changes. The spec 328 AC-4
test fails only the report's temp file. No test in `loop-7`, `host`,
`start-gate`, `notify-enospc` or `parameters` asserts the sweep's action or
its error.

No persistent data store is added, moved or reclassified. Held parts live in
the process's memory and are written to the existing action log and event
store.

## 5. Verification

- `pnpm test` runs the new tests of AC-1 to AC-5 in
  `tools/scheduler/test/sweep.test.ts` and
  `tools/scheduler/test/actions.test.ts`, and the existing suite. CI's
  required `test` check carries them.
- The implement stage runs the AC-1 test on `main` before the change and
  reports in the pull request's description that it fails: the test root
  still exists. That report is a claim. AC-1 itself is held by the test.
- The review checks, from the list of changed files it is handed, that the
  implementation changes only the five files of section 4. It also checks, by
  reading `tools/scheduler/src/actions/index.ts`, that only `sweep_volume`
  passes a failed pending write (AC-4).
- The review checks the marks of AC-6 by reading
  `specs/008-agent-registry/spec.md` and
  `specs/064-disk-sweep-and-infra-health/spec.md` at the head.

## 6. Open decisions

None.
