# 166. Every loop test carries an explicit timeout, and the three the issue names stay fixed

Status: written 2026-12-07 from the delivery-system design for issue #359;
specs derived from that design need no maintainer approval (design section 11).
Class: debt. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain has no human stops, so a required check that fails for
a reason other than the change under test costs a fix stage and a rescue for
nothing) and section 10 ("Small work skips layers": a debt spec hangs
directly off a top design);
[120-loop-tests-wait-on-scheduler-state](../120-loop-tests-wait-on-scheduler-state/spec.md)
(the same family of fault in the same files: a loop test that loses under
load; its section 2 kept the poller's 5 ms sleep stub and every test timeout
as they are);
[043-telegram-connects-with-backoff](../043-telegram-connects-with-backoff/spec.md) AC-4,
[076-one-marker-neutraliser](../076-one-marker-neutraliser/spec.md) AC-2 and
[072-plain-credential-file-reminder](../072-plain-credential-file-reminder/spec.md)
(the behaviours the three named tests check). This spec marks no earlier
text: it changes how long two tests may run, not what any spec promises.

## 1. Goal

No test in the scheduler's loop test files runs under vitest's 5000 ms
default timeout, so a loaded host makes a loop test slower, not red; and the
three tests the issue names keep the repairs they already have on `main`.

### What the issue names, and where it is now

The issue was filed against `tools/scheduler/test/loop.test.ts`. That file
was split into `loop-1.test.ts` to `loop-7.test.ts` with a shared
`helpers/loop-harness.ts` (issue #360, PR #474). Checked on `main` at
`e562657`, all three named tests are already repaired:

- **The spec 076 AC-2 reminder test** ("the reminder comment neutralises a
  question carrying every family (spec 076 AC-2)", the issue's
  `loop.test.ts:733`) is `loop-2.test.ts` line 337 and passes `30_000` (line
  345), as its neighbours do. PR #474 added it: "Two loop tests without a
  timeout that lost at 5 s under load get 30 s, as their neighbours have."
- **The spec 043 AC-4 test** ("AC-4: a tick completes while getMe is
  failing", the issue's `loop.test.ts:1551`) is `loop-6.test.ts` line 183.
  It scripts `server.fail("getMe", 500, Infinity)` (line 187, PR #371, with
  the comment "Keep the outage active until cleanup, regardless of retry
  count or tick duration"). The fake server's decrement
  (`helpers/fake-telegram.ts` line 22, `if (--failure.times <= 0)
  failures.delete(method)`) leaves `Infinity` at `Infinity`, so the failure
  is never removed and the poller cannot connect before `p.stop()` however
  many 5 ms retries it makes during the tick. This is the issue's first
  remedy ("a failure budget that cannot run out during the tick"). The 5 ms
  sleep stub (`loop-6.test.ts` line 129) stays: with no budget to exhaust,
  its length no longer bears on the assertion, and spec 120 section 2 keeps
  it.
- **The spec 072 plain-files test** ("checks on the first tick, not at +30
  minutes, again at +1 hour, and survives a failing check", the issue's
  `loop.test.ts:132`) is `loop-4.test.ts` line 8 and passes `60000` (line
  33), raised from 10 s by PR #457.

### What is left

The issue's mechanism for the first test is a loop test that does real work
(a repository pair from `setup()`, child processes) under the 5000 ms
default. Two loop tests on `main` still pass no timeout:

- `loop-7.test.ts` line 159, "does not reject when the tick rejects and the
  log append throws" (spec 114 AC-1). It calls `outageSetup`, which calls
  `setup()` (`helpers/loop-harness.ts` line 191) and so builds a repository
  pair with real git: the exact mechanism that made the spec 076 AC-2 test
  lose. Its neighbours in the file pass `60_000` or `120_000`.
- `loop-6.test.ts` line 735, "a failed last check produces an event, expiry
  none with ok or null never does" (spec 099 AC-3). It builds a
  `CredentialStore` whose `writeSecret` spawns
  `helpers/fake-systemd-creds`, a Node child process, and reads the
  catalogue from disk. Its neighbour in the same `describe` passes `60000`.

`loop-8.test.ts`, added since by spec 164 (checked with `main` at
`49e130c`, where the line numbers of this subsection also hold), passes
`30_000` on every test.

Each gets `30_000`, the timeout PR #474 gave the two tests that lost at 5 s.
*(agent's call: the issue asks for the sweep of loop tests that lose under
load by this mechanism, and names the third test only as "the same sweep";
leaving two tests with the same exposure would invite the next finding of
the same kind, and the change is one argument on two lines. 30 s rather than
the 60 s or 120 s of their neighbours, because each does one setup and at
most one tick, where the neighbours tick several times.)*

## 2. Out of scope

- Everything under `tools/scheduler/src/`: unchanged.
- `helpers/fake-telegram.ts` and its failure count: unchanged. `Infinity`
  already gives the AC-4 test a budget that cannot run out.
- The poller's 5 ms sleep stub, the 10 s "tick hung" guard and the waits of
  spec 120: unchanged.
- The three named tests: their bodies and timeouts are already right and do
  not change (AC-1 to AC-3 hold on `main` as it is).
- Test files other than `loop-1.test.ts` to `loop-8.test.ts`, the vitest
  configuration (`testTimeout`, `maxWorkers`), `package.json`, `AGENTS.md`
  and what `pnpm test` runs: unchanged. A global default timeout would
  change every test in the repository, which the issue does not ask for.
- What the tests assert: no assertion is removed, weakened or reordered, and
  no test is renamed or skipped.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch. "The loop
test files" are `tools/scheduler/test/loop-1.test.ts` to `loop-8.test.ts`.
"An explicit timeout" is a numeric third argument to `it(...)`.

- AC-1. **The spec 076 AC-2 reminder test keeps its 30 s.** Given
  `loop-2.test.ts`, then "the reminder comment neutralises a question
  carrying every family (spec 076 AC-2)" passes an explicit timeout of
  `30_000`, as on `main`.
- AC-2. **The spec 043 AC-4 test cannot run out of failures.** Given
  `loop-6.test.ts`, then "AC-4: a tick completes while getMe is failing"
  scripts its `getMe` failure with a count that no number of requests
  exhausts (`Infinity`, as on `main`), and `helpers/fake-telegram.ts` keeps
  a failure whose count is `Infinity` for every request, so while the test
  runs every `getMe` answers 500 and the poller logs no `connected`, however
  long the tick takes and however short the injected sleep is.
- AC-3. **The spec 072 plain-files test keeps its 60 s.** Given
  `loop-4.test.ts`, then "checks on the first tick, not at +30 minutes,
  again at +1 hour, and survives a failing check" passes an explicit timeout
  of `60000`, as on `main`.
- AC-4. **The two loop tests without a timeout get 30 s.** Given
  `loop-7.test.ts`, then "does not reject when the tick rejects and the log
  append throws" passes `30_000`. Given `loop-6.test.ts`, then "a failed
  last check produces an event, expiry none with ok or null never does"
  passes `30_000`. Their bodies are unchanged.
- AC-5. **No loop test runs under the default timeout.** Given the loop test
  files, then every `it(...)` in them passes an explicit timeout.
- AC-6. **Nothing else moves.** Given the implementation PR's diff, then it
  changes only `tools/scheduler/test/loop-6.test.ts` and
  `tools/scheduler/test/loop-7.test.ts`, and in each only the closing line
  of the test named in AC-4 (adding the timeout argument); no `expect(...)`
  line changes, and no file under `tools/scheduler/src/` changes.
- AC-7. **The suite passes, also under load.** Given the change, when
  `pnpm test` runs from the repository root and
  `pnpm -F @panelator/scheduler typecheck` runs, then both pass. Given one
  busy process per core (`node -e 'for(;;){}'`, started for the check and
  killed after), when `pnpm exec vitest run tools/scheduler/test/loop-` runs
  three times in a row from the repository root, then every run passes.

## 4. Interfaces and files

No schema, prompt or source change. The implementation PR edits two test
files:

- `tools/scheduler/test/loop-7.test.ts`: the closing `});` of the test at
  line 159 becomes `}, 30_000);`.
- `tools/scheduler/test/loop-6.test.ts`: the closing `});` of the test at
  line 735 becomes `}, 30_000);`.

`loop-2.test.ts`, `loop-4.test.ts` and `helpers/fake-telegram.ts` already
satisfy AC-1 to AC-3 and do not change.

The spec PR itself adds `specs/166-loop-tests-carry-their-timeouts/spec.md`
and lists it under `## Children` in `docs/delivery-system-design.md`.

`tools/scheduler/` is a sensitive path (`agents/sensitive-paths.txt`); the
security review applies to the implementation PR (spec 006 AC-9). The
sensitive paths this spec's implementation touches are the two files named
above, both under `tools/scheduler/test/`. The change lengthens two test
timeouts; it touches no gate, bound, label rule, permission or token
handling, and it weakens no assertion (AC-6). This spec plans no change to
the charter, to a protected maintainer decision, to the sensitive-path list,
to the security review criteria or instructions, or to what decides that a
sensitive diff gets the security review, that both reviews must approve, or
that a sensitive path must be listed in the spec.

## 5. Verification

- `pnpm test` from the repository root passes and
  `pnpm -F @panelator/scheduler typecheck` is clean (AC-7).
- This script, run from the repository root, prints nothing (AC-4, AC-5);
  on `main` at `e562657` it prints the two tests of AC-4:

  ```sh
  node -e 'const fs=require("fs"),d="tools/scheduler/test/";
  for(const f of fs.readdirSync(d).filter(f=>/^loop-\d+\.test\.ts$/.test(f))){
    const s=fs.readFileSync(d+f,"utf8"),re=/\bit\(\s*(["\x27`])((?:\\.|(?!\1).)*)\1/g;let m;
    while((m=re.exec(s))){let k=0,j=m.index;for(;j<s.length;j++){if(s[j]=="(")k++;else if(s[j]==")"&&--k==0)break;}
      if(!/[}]\s*,\s*[0-9_]+\s*\)$/.test(s.slice(m.index,j+1)))console.log(f,s.slice(0,m.index).split("\n").length,m[2]);}}'
  ```

- `grep -n 'server.fail("getMe", 500, Infinity)' tools/scheduler/test/loop-6.test.ts`
  prints the AC-4 test's line, and `grep -n -- '--failure.times <= 0' tools/scheduler/test/helpers/fake-telegram.ts`
  prints the decrement unchanged (AC-2).
- `git diff --stat origin/main` on the implementation branch lists only
  `loop-6.test.ts` and `loop-7.test.ts`, each with one line changed (AC-6).
- Check of AC-7 under load, by the implementer, reported in the PR body: the
  three runs with every core busy pass, with the wall time of each.
- Live check: full-suite runs of unrelated issues stop reporting a timeout
  or `expected true to be false` in `loop-*.test.ts`.

## 6. Open decisions

None.
