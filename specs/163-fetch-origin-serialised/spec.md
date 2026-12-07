# 163. The scheduler's fetches of `origin/main` run one at a time

Status: written 2026-12-07 from the delivery-system design for issue #350;
specs derived from that design need no maintainer approval (design section
11). Amends no earlier spec's text: no criterion says the fetches may overlap,
and the transient classifier of spec 015 is left as it is.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain with no human stops, and its per-issue bounds) and
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design);
[001-scheduler-core](../001-scheduler-core/spec.md) AC-16 (a stage starts
from a worktree rebased onto `main`) and AC-17 (each poll fast-forwards the
scheduler's checkout);
[015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md) AC-4 (the
transient causes) and AC-7 (a genuine error still counts).

## 1. Goal

The scheduler never runs two `git fetch origin main` at once in its own
repository, so a chain step no longer fails, and spends one of its claim's
`MAX_CHAIN_FAILURES`, because the service loop's tick happened to fetch at the
same moment.

### What happens today (spec agent's reading of the code and the live log, 2026-12-07)

`fetchOrigin(repoDir)` in `tools/scheduler/src/service/git.ts` runs
`git fetch -q origin main` in the scheduler's checkout. `bin/scheduler.ts`
hands the scheduler one `fetchOrigin: () => fetchOrigin(repoRoot)`, and three
callers in the one process use it with no serialisation:

- the tick's freshness step (`loop.ts`, before `fastForward`, spec 001 AC-17);
- the firmware release step of the tick (`firmware/releases.ts` `readLocked`);
- a chain step, in `syncWorktree` and `specGateOnMain` (`chain/driver.ts`),
  which `Scheduler.#start` runs in the background while ticks go on, and
  of which several run at once when `slots` is above 1.

Every worktree shares the checkout's refs, so each of these updates
`refs/remotes/origin/main`. git locks the ref for the update and refuses one
whose old value moved under it: when two fetches overlap and `main` has moved,
one fails with `error: cannot lock ref 'refs/remotes/origin/main': is at <a>
but expected <b>`. A tick that loses records a `freshness:` error and goes on.
A chain step that loses throws; `transientCause` has no label for the message,
so the loop logs `kind: error` for the issue and `#countFailure` counts it
toward `MAX_CHAIN_FAILURES` (3), and three such losses in a row release the
claim for a race the scheduler made. The service log holds 23 lines with this
message between 2026-10-28 and 2026-12-06, the chain-side ones on issues 15,
116, 123, 124, 149, 158, 198, 199 (twice), 251, 289, 291, 463 and 548.

### The fix

`fetchOrigin` itself serialises: a call waits until every earlier call for the
same repository in this process has settled, then runs its own `git fetch`.
*(agent's call)* Serialising in `git.ts` rather than in the loop or the driver
covers every caller that holds the injected `fetchOrigin`, including ones added
later, and each caller still gets a fetch that started after it asked, so what
it reads of `origin/main` is at least as new as today. Reusing the tick's fetch
in the chain (the issue's other suggestion) would let a chain step see a
`main` older than its own start, which AC-16 of spec 001 relies on not
happening. Joining an in-flight fetch has the same flaw, so a waiting call
runs its own fetch. The lock message stays a genuine error (spec 015 AC-7), as
the issue asks: labelling it transient would hide the race, not remove it.

A small change inside one function, cheap to reverse; no ADR (design section
3, item 2).

## 2. Out of scope

- Other processes. A `git fetch` run by an agent inside a worktree, by the
  maintainer's command line, or by a second scheduler process is not
  serialised: an in-process queue cannot see it. Such a collision, if it
  happens, still fails as a genuine error, as today.
- The driver's other fetches (`dropStaleRemoteBranch` and `keepHeldWork`, which
  fetch `refs/heads/<branch>` or `refs/pull/<n>/head` into their own tracking
  refs): they name one branch or pull ref on the command line, so git updates
  only that ref and never `refs/remotes/origin/main`.
- `fastForwardMain`, `git rev-parse origin/main` and the other readers of
  `origin/main`: reads, unchanged.
- A fetch that hangs. `fetchOrigin` has no timeout today and gets none here;
  with the queue a hung fetch also holds back the calls behind it.
- `transientCause`, `CODES`, `GIT_MESSAGES` and `#countFailure`: unchanged.
- Forgiving the chain failures the race has already counted: the counts reset
  on the next successful step (spec 015), and no claim is known to have been
  released by it.

## 3. Acceptance criteria

"Given" states use the git repository pair of
`tools/scheduler/test/helpers/repo-pair.ts` (`repoPair()` gives a checkout,
`pair.repo`, whose `origin` is the bare repository `pair.origin`; a test
clones `pair.origin` a second time to push commits that move `main`).

- AC-1. **One fetch at a time.** Given a call to `fetchOrigin(pair.repo)` that
  has not settled, when a second call for the same repository is made, then the
  second call's `git fetch` does not start until the first has settled, and
  each call runs its own `git fetch` (two calls, two fetches). Calls run in the
  order they were made.
- AC-2. **A failure does not block the next.** Given a call to `fetchOrigin`
  that rejects (for example because `origin` is unreachable), when a call queued
  behind it runs, then it runs its own fetch and settles on its own result; the
  first call's caller still sees the first call's error, unchanged.
- AC-3. **Different repositories do not wait for each other.** Given a call for
  one repository that has not settled, when a call for another repository is
  made, then its fetch starts at once. Two paths naming the same directory
  (one relative, one absolute, or one with a trailing `/`) are the same
  repository.
- AC-4. **Concurrent callers no longer race.** Given `origin/main` moved by a
  push from another clone before each round, when ten calls to
  `fetchOrigin(pair.repo)` are made at once in each of five rounds, then every
  call resolves and afterwards `git rev-parse origin/main` in `pair.repo`
  equals the pushed head.
- AC-5. **The lock message is still genuine.** `transientCause` of an error
  whose message is `Command failed: git fetch -q origin main\nerror: cannot
  lock ref 'refs/remotes/origin/main': is at <a> but expected <b>` is still
  `null`.

## 4. Interfaces and files

- `tools/scheduler/src/service/git.ts`:
  - `serialised<T>(key: string, fn: () => Promise<T>): Promise<T>`, exported:
    runs `fn` once every earlier call with the same `key` has settled (resolved
    or rejected), and returns `fn`'s own result or error. It keeps one tail
    promise per key in a module-level `Map`, chained so a rejection of an
    earlier `fn` does not reject a later one, and deletes the key when its last
    queued call settles, so the map does not grow.
  - `fetchOrigin(repoDir)` runs its `git fetch -q origin main` through
    `serialised("fetch-origin:" + resolve(repoDir), ...)` (`node:path`'s
    `resolve`, which drops a trailing separator). Its signature and its error
    (the `execFile` rejection, with `stderr`) are unchanged.
- `bin/scheduler.ts`, `chain/driver.ts`, `service/loop.ts`,
  `firmware/releases.ts`: unchanged; they keep calling the injected
  `fetchOrigin`, which is now serialised.
- `tools/scheduler/test/service-helpers.test.ts`, the `describe` holding the
  `fetchOrigin` and `fastForwardMain` test: tests for
  - AC-1 and AC-2 on `serialised` with fake functions (deferred promises that
    count how many run at once: never more than one per key; order kept; a
    rejecting `fn` followed by one that resolves);
  - AC-1 against real git: `serialised("fetch-origin:" + resolve(pair.repo), ...)`
    held open on a deferred while another clone pushes and `fetchOrigin(pair.repo)`
    is called; `origin/main` in `pair.repo` has not moved until the deferred
    resolves, and has moved once the call resolves;
  - AC-3 with two keys, and with `pair.repo` and `pair.repo + "/"`;
  - AC-4 as written, in rounds of ten concurrent calls.
- `tools/scheduler/test/transient.test.ts`: the AC-5 case.

No file outside `tools/scheduler/` is changed by the implementation.
`tools/scheduler/` is a sensitive path, so the security review runs on the
implementation PR as spec 006 AC-9 says. No schema, config key, stage prompt,
log record or state file format changes.

## 5. Verification

- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean,
  with the tests of section 4 added and the existing `fetchOrigin` and
  `fastForwardMain` test passing unchanged.
- A grep of `tools/scheduler/src` shows `git fetch -q origin main` (the
  `"fetch", "-q", "origin", "main"` arguments) only in `service/git.ts`, inside
  the `serialised` call.
- Not part of the build's checks: once the change is deployed, a new `cannot
  lock ref 'refs/remotes/origin/main'` line in the service log comes from
  another process (section 2), and is a finding for the infra-health sweep.

## 6. Open decisions

None.
