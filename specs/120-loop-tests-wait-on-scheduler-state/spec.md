# 120. The loop tests wait for the scheduler's background runs by their state, not by a fixed sleep

Status: written 2026-12-03 from the delivery-system design for issue #263;
specs derived from that design need no maintainer approval (design section 11).
Class: debt. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain has no human stops, so a required check that fails for
a reason other than the change under test costs a fix stage and a rescue for
nothing) and section 10 ("Small work skips layers": a debt spec hangs
directly off a top design);
[058-loop-test-polls-for-the-started-chain](../058-loop-test-polls-for-the-started-chain/spec.md)
(the same change for two 50 ms sleeps; its section 2 left the waits of this
spec out of scope and recorded them as a finding);
[101-out-of-scope-check-failure-costs-nothing](../101-out-of-scope-check-failure-costs-nothing/spec.md)
AC-1 (the `waitFor` helper, the 20 s minimum bound, and the repair of the
Telegram test this issue also names). This spec marks no earlier text: it
changes how tests wait, not what any spec promises, and it keeps the
definitions of spec 058 and spec 101 AC-1 as they are.

## 1. Goal

The scheduler starts a chain or a standing run from `tick()` without awaiting
it, so a test that asserts what the run wrote can only wait for it. Most of
the loop tests wait a fixed time: 100 ms (`settle()`), 20 ms or 10 ms. A fixed
wait is a bet on the machine's speed. The bet has been lost in CI twice in
this family (the `MAX_CHAIN_FAILURES` test, changed to a poll by PR #104; the
Telegram test, repaired by spec 101), and since spec 054 the design package's
Chromium render runs in every `pnpm test`, so the load is always there. Each
loss costs an unrelated issue a fix stage and a rescue.

After this spec no loop test waits a fixed time before an assertion. Each
wait ends when the state the test is waiting for is reached, is bounded at
20 s, and at the bound fails the test naming the state that was missing. A
slow machine makes a test slower, not red. On a fast machine the suite gets
faster: 75 waits of 100 ms become polls at 10 ms.

### What the issue names, and where it is now

The issue was filed against `tools/scheduler/test/loop.test.ts` on `main` at
`54f9565`. Since then the file was split into `loop-1.test.ts` to
`loop-7.test.ts` with a shared `helpers/loop-harness.ts` (issue #360), and
spec 101 landed. On `main` at `b6abde7`:

- **The 4 s poll of the Telegram test** ("a GitHub error while posting the
  answer is a handler failure, not a Telegram outage (spec 042 AC-4)",
  `loop-2.test.ts` line 36): already repaired by spec 101 AC-1. It waits with
  `waitFor` on the four states it asserts. Nothing is left to do, and this
  spec does not touch the test.
- **The 10 ms sleep of the watchdog test** ("wake interrupts the watchdog
  sleep without waiting for its timer", `loop-2.test.ts` line 22).
- **The 20 ms sleep after `finish()`** in "a due standing agent takes the
  free slot before shortlist and never overlaps itself" (`loop-1.test.ts`
  line 52).
- **The three 100 ms sleeps** of "keeps the failure count across a restart:
  a new Scheduler reads it from the claim (C7)" (`loop-1.test.ts` lines 290,
  296 and 301).
- **The 100 ms `settle()` helper** (`helpers/loop-harness.ts` line 113) and
  its uses: 75 lines in the test files (`loop-2.test.ts` 12, `loop-3.test.ts`
  16, `loop-4.test.ts` 12, `loop-5.test.ts` 24, `loop-6.test.ts` 11, one of
  them the loop at line 418) and one in the harness (`grantLog().release`,
  line 141).

Three polls of the spec 058 shape remain at 200 iterations of 25 ms, 5 s
(`loop-1.test.ts` lines 60, 241 and 264). Spec 101 AC-1 asks that each such
loop get a bound of at least 20 s where it was shorter; these three did not.
The Telegram test lost with a 4 s bound, so 5 s is the same bet with one
second more. This spec raises them (AC-6). *(agent's call: the issue's title
names the short poll as well as the sleeps, the change is one number on three
lines of a file this spec already edits, and spec 101 AC-1 already requires
it; a separate issue would cost a whole chain for it.)*

### Why the active set is the state to wait for

`Scheduler.active` (`tools/scheduler/src/service/loop.ts` line 187 on `main` at `3455b69`) is the
number of chains and standing runs in flight. A run enters that set
synchronously inside `tick()` (`#start`, lines 237 to 265; the standing
grant, lines 859 to 865) and leaves it only in the run's `finally`, after the
drive has returned or thrown and after the failure count or the transient
outage has been written to the claim (lines 241 to 252). The `finally` also
releases the sleep inhibitor and requests a pending restart, both
synchronously. Everything else `tick()` does it awaits, except the console
pusher's push (line 974), which only the console tests at the end of
`loop-6.test.ts` configure and none of them follows with a `settle()`. So
once `tick()` has resolved and `s.active` equals the number of runs the test
itself is holding open, nothing the scheduler started is still running, and
every assertion the tests make after a `settle()` reads final state. The one
write that follows the `finally` is the `slots.sample` record
(`#sampleLater`), and no loop test reads it.

This also covers the assertions that nothing happened (`started` equals `[]`,
no new grant): a run the tick should not have started would be in the active
set, and the wait would not end with the expected count.

## 2. Out of scope

- Everything under `tools/scheduler/src/`: unchanged. The scheduler gets no
  new method or hook for tests; `active` is enough (section 1).
- The Telegram test of spec 101 AC-1 and the `waitFor` helper's behaviour
  (poll step, default bound, failure message): unchanged.
- The timers in the loop tests that are not waits before an assertion: the
  5 ms sleep stub handed to the `TelegramPoller` (`loop-6.test.ts` line 127),
  the 10 s "tick hung" guard (`loop-6.test.ts` line 190) and `waitFor`'s own
  step (`helpers/loop-harness.ts` line 109).
- Fixed waits in other test files (`auth.test.ts`, `telegram.test.ts` and any
  other file that does not import `helpers/loop-harness.ts`). The issue is
  about the loop tests.
- What the tests assert: no assertion is removed, weakened or reordered, no
  test is renamed, skipped or given a different timeout.
- The vitest configuration, `package.json`, `AGENTS.md` and what `pnpm test`
  runs: unchanged.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch. "The loop
tests" are `tools/scheduler/test/loop-1.test.ts` to `loop-7.test.ts` and
`tools/scheduler/test/helpers/loop-harness.ts`. "A state wait" is a call of
the harness's `waitFor` (spec 101 AC-1), directly or through the helper of
AC-1: it polls named conditions every 10 ms, ends when all hold, and at its
bound fails the test with the names of those still false.

- AC-1. **One helper waits for the scheduler's runs.** Given
  `helpers/loop-harness.ts`, then it exports a helper (named `settled` here)
  that takes a scheduler, the number of runs the test is holding open
  (default 0) and optional further named conditions, and is a state wait on
  "`s.active` equals that number" plus the further conditions, with a bound
  of 20 s. The harness no longer exports `settle`, and exports no other
  helper that waits a fixed time.
- AC-2. **Every `settle()` in a test becomes a state wait.** Given each of
  the 75 lines of section 1, then the fixed wait is replaced by a state wait
  chosen by this rule:
  - after a `tick()` whose runs end by themselves (the stub drive returns or
    throws, `firstStep`, a standing stub that returns): `s.active` is 0;
  - while the test holds runs open (`holdingDrive`, `grantLog`, a promise the
    test resolves later): `s.active` equals the number it holds;
  - after the test lets a held run go (`st.release()`, `hold()`, `finish()`):
    `s.active` is one lower than before;
  - the loop at `loop-6.test.ts` line 418 becomes one state wait on
    `log.grants.length >= 2`;
  - where an assertion that follows reads state written by work the active
    set does not track, that state is a further named condition of the same
    wait. Section 1 argues there is none today; if the implementer finds one,
    the answer is a named condition and never a sleep.

  The scheduler waited on is the one whose `tick()` the test just called
  (`s`, `t.s`, `h.s`, `h2.s`, or a second `Scheduler` the test built). Every
  assertion that followed the `settle()` follows the state wait unchanged.
- AC-3. **`grantLog().release` waits for the run it released.** Given
  `release(key)` of a key the log holds, when it resolves, then the released
  run has left the scheduler's active set (`s.active` is one lower than
  before the release); it gets the scheduler as an argument or by a binding
  made after `setup`, at the implementer's choice, and its call sites change
  only to pass it. A `release` of a key the log does not hold stays a no-op
  and waits for nothing.
- AC-4. **The fixed sleeps of `loop-1.test.ts` become state waits.** Given "a
  due standing agent takes the free slot before shortlist and never overlaps
  itself", then after `finish()` it waits for `s.active` to be 0 and asserts
  it as today. Given "keeps the failure count across a restart: a new
  Scheduler reads it from the claim (C7)", then each of its four schedulers
  is kept in a variable, ticked, and waited on until its `active` is 0,
  before the next scheduler is built or the claim is read; the three 100 ms
  sleeps are gone and its assertions are unchanged.
- AC-5. **The watchdog test waits until the run loop sleeps.** Given "wake
  interrupts the watchdog sleep without waiting for its timer", then its
  `deps.sleep` stub records that it was called (and still never resolves),
  the test waits in a state wait until it was, and then asserts `ticks` is 1,
  calls `s.wake()`, awaits `running` and asserts `ticks` is 2, as today. The
  10 ms sleep is gone. The test now shows what its name says: the wake
  arrives while the loop is in its watchdog sleep.
- AC-6. **The three remaining iteration-bounded polls get spec 101's bound.**
  Given the polls at `loop-1.test.ts` lines 60, 241 and 264, then each runs
  at most 800 iterations of 25 ms (20 s) instead of 200; their conditions,
  their shape and the assertions after them are unchanged, so spec 058 AC-1
  to AC-3 hold as written.
- AC-7. **A wait that is never satisfied fails by name, and no assertion is
  weaker.** Given any state wait of this spec whose condition is never
  reached, then the test fails at the wait's bound with `waitFor`'s message
  naming the condition (or at the test's own timeout if that comes first); it
  does not pass and does not hang past its timeout. Given the implementation
  PR's diff, then no `expect(...)` line of the loop tests is removed or
  changed, apart from being joined to or split from a wait on the same source
  line where the file's one-line style requires it.
- AC-8. **Nothing else moves.** Given the implementation PR's diff, then it
  changes only `tools/scheduler/test/loop-1.test.ts` to `loop-6.test.ts` and
  `tools/scheduler/test/helpers/loop-harness.ts`; no file under
  `tools/scheduler/src/` changes; test names and timeouts are unchanged; and
  no text marked `(maintainer answer, question #<id>)` changes anywhere.
- AC-9. **The suite passes, also under load.** Given the change, when
  `pnpm test` runs from the repository root and
  `pnpm -F @panelator/scheduler typecheck` runs, then both pass. Given one
  busy process per core (`node -e 'for(;;){}'`, started for the check and
  killed after), when `pnpm exec vitest run tools/scheduler/test/loop-` runs
  three times in a row from the repository root, then every run passes.

## 4. Interfaces and files

No schema, prompt or source change. The implementation PR edits test files
only:

- `tools/scheduler/test/helpers/loop-harness.ts`: remove `settle`; add the
  helper of AC-1, for example

  ```ts
  /** Spec 120 AC-1: waits until the scheduler's active set holds exactly `held` runs (and any further conditions). */
  export const settled = (s: { readonly active: number }, held = 0, more: Record<string, () => boolean | Promise<boolean>> = {}) =>
    waitFor({ [`active runs: ${held}`]: () => s.active === held, ...more }, 20_000);
  ```

  and change `grantLog().release` as AC-3 says, for example
  `release(key, s)` that reads `s.active` before resolving the hold and waits
  for one fewer. *(agent's call: the helper's name and the form of the
  binding are the implementer's; the 20 s bound is spec 101 AC-1's minimum
  and leaves 10 s of a 30 s test for the work before the wait, so a wait
  that fails usually fails by name.)*
- `tools/scheduler/test/loop-2.test.ts` to `loop-6.test.ts`: each
  `await settle();` by the rule of AC-2; the import of `settle` becomes the
  import of the helper; `loop-2.test.ts` line 22 as AC-5 says; the
  `log.release(...)` call sites as AC-3 says.
- `tools/scheduler/test/loop-1.test.ts`: lines 52, 290, 296 and 301 as AC-4
  says (the file imports the helper); lines 60, 241 and 264 as AC-6 says.

`loop-7.test.ts` has no wait and does not change. `firmware-loop.test.ts`
(spec 070, on `main` since this spec was first written) also imports the
harness; it has no fixed wait and does not use `settle`, so it does not
change either.

The spec PR itself adds
`specs/120-loop-tests-wait-on-scheduler-state/spec.md` and lists it under
`## Children` in `docs/delivery-system-design.md`.

`tools/scheduler/` is a sensitive path (`agents/sensitive-paths.txt`); the
security review applies to the implementation PR (spec 006 AC-9). The
sensitive paths this spec's implementation touches are the seven files named
above, all under `tools/scheduler/test/`. The change is confined to how unit
tests wait; it touches no gate, bound, label rule, permission or token
handling, and it weakens no assertion (AC-7). This spec plans no change to
the charter, to a protected maintainer decision, to the sensitive-path list,
to the security review criteria or instructions, or to what decides that a
sensitive diff gets the security review, that both reviews must approve, or
that a sensitive path must be listed in the spec.

## 5. Verification

- `pnpm test` from the repository root passes and
  `pnpm -F @panelator/scheduler typecheck` is clean (AC-9).
- `grep -n "settle()" tools/scheduler/test/loop-*.test.ts tools/scheduler/test/helpers/loop-harness.ts`
  prints nothing (AC-1, AC-2, AC-3).
- `grep -n "setTimeout" tools/scheduler/test/loop-*.test.ts tools/scheduler/test/helpers/loop-harness.ts`
  prints six lines and no more: the three polls of AC-6 in `loop-1.test.ts`
  (each with `w < 800`), the poller's sleep stub and the "tick hung" guard in
  `loop-6.test.ts`, and `waitFor`'s step in the harness (AC-2, AC-4, AC-5,
  AC-6).
- `git diff --stat origin/main` on the implementation branch lists only the
  seven files of section 4, and `git diff origin/main -- tools/scheduler/test | grep '^-.*expect('`
  shows only lines that return on a `+` line with the same `expect(...)`
  calls (AC-7, AC-8).
- Check of AC-7, once, by the implementer: with one `settled(s)` call
  temporarily given a `held` of 99, that test fails after about 20 s with
  "timed out after 20000 ms waiting for: active runs: 99"; the call is
  restored before commit.
- Check of AC-9 under load, by the implementer, reported in the PR body: the
  three runs with every core busy pass, with the wall time of each.
- Live check: CI runs of unrelated PRs stop failing in `loop-*.test.ts`.

## 6. Open decisions

None.
