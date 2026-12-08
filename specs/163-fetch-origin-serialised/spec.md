# 163. The scheduler's fetches of `origin/main` run one at a time

Status: written 2026-12-07 from the delivery-system design for issue #350;
specs derived from that design need no maintainer approval (design section 11).
Amends no earlier spec's text: it adds an ordering to one helper and marks
nothing.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design);
[001-scheduler-core](../001-scheduler-core/spec.md) AC-17 (the tick fetches
and fast-forwards its own checkout);
[015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md) AC-5 (a
transient error postpones the chain; a genuine one counts toward
`MAX_CHAIN_FAILURES`).

## 1. Goal

The scheduler never runs two `git fetch -q origin main` at once in its own
repository, so its fetches stop failing each other with git's ref lock error
and a chain is no longer charged a failure for a race the scheduler made.

### What is wrong today

`fetchOrigin(repoDir)` in `tools/scheduler/src/service/git.ts` runs
`git fetch -q origin main` in the scheduler's checkout, which updates
`refs/remotes/origin/main`. The service wires one closure,
`() => fetchOrigin(repoRoot)` (`tools/scheduler/bin/scheduler.ts`), and three
callers use it with nothing ordering them:

- the tick's freshness step in `Scheduler.tick` (`service/loop.ts`, before
  `d.fastForward()`);
- a chain step in the driver, `syncWorktree` and `specGateOnMain`
  (`chain/driver.ts`), which `Scheduler.#start` runs in the background while
  ticks go on;
- the firmware release read, `readLocked` (`firmware/releases.ts`), called
  from the tick.

Git locks the ref while it updates it. When two fetches overlap, the one that
loses fails with `error: cannot lock ref 'refs/remotes/origin/main': is at <a>
but expected <b>`. A tick that loses records a `freshness:` error and goes on.
A chain step that loses rejects with that message; `transientCause` has no
label for it, so `#start` logs `kind: error` for the issue and
`#countFailure` counts it toward `MAX_CHAIN_FAILURES` (3). The service log
holds six chain-side and three tick-side occurrences (issue #350); three
losses in a row on one claim would release it.

### The fix

`fetchOrigin` serialises its own calls: a call for a repository waits until
every earlier call for that repository in the same process has settled, then
runs its own fetch. All three callers already go through it, so they never
overlap and the lock error cannot arise between them.

*(agent's call)* Each call runs its own fetch after the earlier ones, rather
than sharing a fetch already in flight. A shared fetch may have started before
the event the caller needs to see (`specGateOnMain` runs right after a merge
and must see the merge commit), and a queued fetch costs a second or two of a
step that already waits on GitHub. Each call settles with its own fetch's
outcome: a failed fetch rejects only its own caller, and the next call still
runs.

*(agent's call)* The lock error is not added to the transient classifier, as
the issue says: that would hide the race, not remove it, and with the race
removed the message no longer comes from the scheduler's own fetches. A small
change to one helper, cheap to reverse; no ADR (design section 3, item 2).

## 2. Out of scope

- `transient.ts`: unchanged; the lock message stays unlabelled, so a lock
  error that still occurs is counted as today and shows up in the log.
- A fetch by another process sharing the scheduler's refs (an agent session
  running `git fetch` in a worktree, a manual fetch): an in-process ordering
  cannot cover it, and the log shows no such case. If one appears it is a
  separate issue.
- The driver's other fetches (`dropStaleRemoteBranch`, `keepHeldWork`): they
  run in a claim's worktree into `refs/remotes/origin/<branch>`, a
  `refs/pull/...` tracking ref or the chain's own refs, never
  `refs/remotes/origin/main`, and each claim has one chain step at a time.
- `fastForwardMain`: it reads `origin/main` and moves the checkout's `main`,
  not `refs/remotes/origin/main`; only the tick calls it.
- A timeout on a hung fetch: none exists today. A hung fetch now also holds the
  calls queued behind it; before, a hung tick fetch held the tick in the same
  way. Bounding git commands is not what the issue asks.
- The tick's handling of a freshness failure and spec 100's host probe:
  unchanged.

## 3. Acceptance criteria

- AC-1. **Fetches of one repository never overlap.** Given `fetchOrigin`
  called three times for the same repository without waiting, with a fetch
  that takes time to finish, when the calls run, then each call's fetch starts
  only after the previous call's fetch has settled, the fetches start in the
  order of the calls, and each call resolves once its own fetch is done.
- AC-2. **A failed fetch fails only its own call.** Given two calls for the
  same repository, the first one's fetch rejecting with an error, when both
  run, then the first call rejects with that error, the second call's fetch
  still runs after it, and the second call resolves (or rejects) with its own
  fetch's outcome.
- AC-3. **Different repositories do not wait for each other.** Given a call
  for repository A whose fetch has not settled, when `fetchOrigin` is called
  for repository B, then B's fetch starts without waiting for A's.
- AC-4. **Concurrent real fetches all succeed.** Given a test repository and
  its origin with new commits on `main` that the repository has not fetched,
  when `fetchOrigin` is called several times (at least five) at once for that
  repository, then every call resolves, and afterwards
  `refs/remotes/origin/main` names origin's `main` head.
- AC-5. **The tick and a chain step share the ordering.** Given the service
  wiring of `bin/scheduler.ts`, when the tick, a driver step and the firmware
  release read call `deps.fetchOrigin`, then each call goes through
  `fetchOrigin` of `service/git.ts` for `repoRoot`, so AC-1 applies across
  them; no caller runs `git fetch ... origin main` in `repoRoot` another way.
- AC-6. **Nothing else changes.** Given the existing tests of the tick's
  freshness step, the driver and `fetchOrigin`/`fastForwardMain`, when the
  suite runs, then they pass unchanged; `fetchOrigin`'s signature for its
  callers stays `(repoDir: string) => Promise<void>`.

## 4. Amendments to earlier specs

None. Spec 001 AC-17 and spec 015 AC-5 keep their text: the fetch still runs
on every tick and in each chain step, and the classifier is unchanged.

## 5. Interfaces and files

- `tools/scheduler/src/service/git.ts`:
  - The fetch itself moves to an unexported `gitFetchMain(repoDir)` running
    `git fetch -q origin main` in `repoDir`, as today.
  - `fetchOrigin(repoDir: string, run: (repoDir: string) => Promise<void> =
    gitFetchMain): Promise<void>` keeps a module-level
    `Map<string, Promise<void>>` of the last queued fetch per `repoDir`
    (the path as given; the service always passes `repoRoot`). A call chains
    its fetch after the stored promise with both outcomes of the earlier one
    ignored (`prev.then(go, go)`, so an earlier rejection does not reject or
    skip it), stores the new promise, returns it, and deletes the map entry
    when it settles if the entry is still its own. The second parameter exists
    only so tests can supply a fetch they control; production callers pass one
    argument.
- `tools/scheduler/test/service-helpers.test.ts`: a
  `describe("fetchOrigin runs one fetch at a time (spec 163)")` with tests for
  AC-1 to AC-3 using a `run` built on manually resolved promises that records
  each start and end per repository, and a test for AC-4 using the file's
  `repoPair()` and a second clone that pushes a commit to origin. The existing
  `fastForwardMain (AC-17)` test passes unchanged.
- `tools/scheduler/bin/scheduler.ts`: unchanged; its
  `fetchOrigin: () => fetchOrigin(repoRoot)` already routes every caller
  through the helper (AC-5).

No file outside `tools/scheduler/` and `specs/` is changed by the
implementation. `tools/scheduler/` is a sensitive path, so the security review
runs on the implementation PR as spec 006 AC-9 says. No schema, config key,
stage prompt, log record or state file changes.

## 6. Verification

- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean,
  with the AC-1 to AC-4 tests added and the existing tests passing unchanged
  (AC-6).
- AC-5: a grep of `tools/scheduler/src` and `tools/scheduler/bin` for
  `"fetch", "-q", "origin", "main"` finds it only in `service/git.ts`, and
  `bin/scheduler.ts` passes `() => fetchOrigin(repoRoot)` as the deps'
  `fetchOrigin`.
- After deploy, the service log shows no further `cannot lock ref
  'refs/remotes/origin/main'` error from the tick or a chain step.

## 7. Open decisions

None.
