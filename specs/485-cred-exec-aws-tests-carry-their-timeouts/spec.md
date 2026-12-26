# 485. The three `cred-exec` cases for a `provider: aws` entry carry their own timeouts

Status: written 2026-12-26 from the delivery-system design for issue #1431;
specs derived from that design need no maintainer approval (design section 11).
This spec marks no earlier text: it changes how long three test cases may
run, not what any spec promises.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain has no human stops, so a required check that fails for
a reason other than the change under test costs a fix stage or a rescue for
nothing) and section 10 ("Small work skips layers": a bug spec may name a
top design as its parent directly);
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-1 (the behaviour the three cases check: `cred-exec` for a `provider: aws`
entry, unchanged here);
[166-loop-tests-carry-their-timeouts](../166-loop-tests-carry-their-timeouts/spec.md)
(the same fault in the scheduler's loop test files: a case that starts
child processes under vitest's default timeout).

## 1. Goal

No case of the `describe` "cred-exec for a provider: aws entry (spec 068
AC-1)" in `tools/scheduler/test/bin.test.ts` runs under vitest's 5000 ms
default timeout, so a busy host makes these cases slower, not red.

### The fault

Checked on `main` at `4ad3216a`. The `describe` is lines 269 to 325 of
`tools/scheduler/test/bin.test.ts` and holds three cases. None passes a
timeout, and neither `vitest.config.ts` nor
`tools/scheduler/test/helpers/suite-projects.ts` sets `testTimeout`, so each
runs under vitest's default of 5000 ms.

- "refuses another command, --profile/--region/--output, and a failing call
  prints the redacted error" (line 305) calls `w.exec` six times in
  sequence: once for `ls`, four times for the refused flags and once for the
  failing call. Each call is a `spawnSync` of Node on `bin/cred-exec.ts`
  with its own limit of 25 000 ms (line 293), and the case's setup,
  `world()`, starts one more Node process (`CredentialStore.writeSecret`
  runs `helpers/fake-systemd-creds`). The 5000 ms apply to the sum.
- "runs the call through src/aws/cli.ts with the stored profile and prints
  its JSON" (line 297) and "exits 1 with 'aws: off' when there is no aws
  block" (line 320) each call `w.exec` once after the same setup.

### The evidence

- The issue's record, 2026-12-18, the six-call case run alone four times
  with `pnpm exec vitest run tools/scheduler/test/bin.test.ts -t "refuses
  another command"`: passed in 4346 ms, failed at 5788 ms, failed at
  7159 ms, passed in 4680 ms (`Error: Test timed out in 5000ms.`). It also
  failed once in a run of 15 files, and its earlier timeouts in whole-suite
  runs were counted as host load (#545, #1272, #1307).
- This spec's own runs, 2026-12-26, on the pipeline host with a load average
  between 1 and 2 on 8 cores, the three cases run alone with `-t "cred-exec
  for a provider"`: three runs in which all three cases passed, and two
  more whose times were read, where the six-call case took 1869 ms and
  2287 ms and each one-call case between 308 ms and 464 ms.

So the six-call case needs about 2 s on a quiet host and has needed more
than 7 s on a busy one, with a limit of 5 s. The cause is the missing
timeout, not what `cred-exec` does.

### The timeouts

*(agent's call)* The six-call case gets `120_000` and each one-call case
`30_000`.

- `30_000` is what the file's other cases that start one process with a
  25 000 ms `spawnSync` limit pass (the `describe` "bin/scheduler.ts
  configuration errors", lines 55 to 82, and the spec 114 AC-7 case, line
  328). It is above the spawn's own limit, so a child that hangs fails the
  case on its assertion of the exit status, which names what happened,
  before vitest's timeout does.
- `120_000` is the largest timeout the file passes (the spec 173 case, line
  143, which starts four processes). The file's cases that start several
  processes pass 60 000 to 120 000 ms. It is more than 16 times the longest
  run in the issue's record (7159 ms) and about 50 times the quiet-host
  time. A call that passes its 25 000 ms limit already fails the case on
  its own assertion, so the timeout only has to hold six slow calls that
  each still answer.

Both are headroom for host load, not a promise under any load.

## 2. Out of scope

- What the three cases assert: no `expect(...)` is removed, weakened or
  reordered; no case is renamed, skipped or made conditional; the `world`
  helper and the 25 000 ms limit of its `spawnSync` stay as they are.
- Splitting the six-call case into several cases, or making `cred-exec`
  start faster.
- Every other case of `tools/scheduler/test/bin.test.ts`, also the one
  that passes no timeout and starts a process, "inherits the unavailable
  Codex stand-in in real scheduler subprocess environments" (line 50). It
  starts the suite's two-line shell stand-in for `codex`, not Node, and the
  issue does not name it.
- Everything under `tools/scheduler/src/` and `tools/scheduler/bin/`.
- The vitest configuration (`testTimeout`, `maxWorkers`, the projects),
  `package.json`, `AGENTS.md` and what `pnpm test` runs. A default timeout
  for the whole suite would change every test in the repository, which the
  issue does not ask for.
- Host load during whole-suite runs: specs 278, 460 and 464 (issues #545,
  #1272 and #1307).
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch. "The
describe" is the `describe` titled "cred-exec for a provider: aws entry
(spec 068 AC-1)" in `tools/scheduler/test/bin.test.ts`. "Passes a timeout
of N" means the case's `it(...)` call has the numeric literal N as its
third argument, after the test function.

- AC-1. **The six-call case has 120 s.** Given the describe, then the case
  "refuses another command, --profile/--region/--output, and a failing call
  prints the redacted error" passes a timeout of `120_000`.
- AC-2. **The two one-call cases have 30 s.** Given the describe, then the
  case "runs the call through src/aws/cli.ts with the stored profile and
  prints its JSON" passes a timeout of `30_000`, and so does the case
  "exits 1 with 'aws: off' when there is no aws block".
- AC-3. **Nothing else moves.** Given the implementation PR's diff, then it
  changes one file, `tools/scheduler/test/bin.test.ts`, and in it exactly
  three lines: the closing line of each of the three cases, where `});`
  becomes `}, 120_000);` (AC-1) or `}, 30_000);` (AC-2). The titles and
  bodies of the three cases, the describe's `world` helper with its
  `timeout: 25_000`, and every other line of the file are unchanged. The
  describe still holds these three cases and no other.
- AC-4. **The cases run and pass.** Given the change, when CI's required
  `test` check runs the suite, then it passes, and the three cases are among
  the tests it runs (none is skipped, since AC-3 leaves their declarations
  as plain `it(...)`).

## 4. Interfaces and files

No schema, prompt, source or configuration change. The implementation PR
edits one file:

- `tools/scheduler/test/bin.test.ts`: the closing lines of the three cases
  of the describe (lines 304, 319 and 324 on `main` at `4ad3216a`) gain the
  timeout argument (AC-1, AC-2), and nothing else in the file changes
  (AC-3).

Sensitive paths: the file above lies under tools/scheduler/, which is a
sensitive path, so the security review applies to the implementation PR. It
is the only sensitive path the implementation changes. The root
vitest.config.ts and tools/scheduler/test/helpers/suite-projects.ts are
read to establish the fault and are not changed. The change lengthens three
test timeouts; it touches no gate, bound, label rule, permission or token
handling, and it weakens no assertion (AC-3). This spec plans no change to
the charter, to a protected maintainer decision, to the sensitive-path
list, to the security review criteria or instructions, or to what decides
that a sensitive diff gets the security review, that both reviews must
approve, or that a sensitive path must be listed in the spec.

The tests that pin the change: a search of every test file in the
repository for the changed file's name and for the three cases' titles
finds one hit outside the file itself,
tools/test-affected/test/measure-suite-contention.test.ts, which names the
file's path in an expected command line and asserts nothing about its
content. No test asserts a timeout of these cases or the text of their
closing lines, so no other test file changes and none is added: the cases
themselves are the regression test.

This spec adds no persistent data store.

The spec PR itself adds this spec and lists it under `## Children` in
docs/delivery-system-design.md.

## 5. Verification

- **CI's required `test` check** runs the whole suite on the implementation
  PR, `tools/scheduler/test/bin.test.ts` included, and passes (AC-4).
- **The implement stage** runs `pnpm test:affected` from the repository
  root once the change is made, as `AGENTS.md` says, and reports its mode
  and output in the pull request's description; for a diff of this one file
  that command also runs the scheduler package's typecheck and lint, which
  accept a numeric third argument of `it(...)` as they do for the file's
  other cases. While it works it may run
  the three cases alone with `pnpm exec vitest run
  tools/scheduler/test/bin.test.ts -t "cred-exec for a provider"`. No
  acceptance criterion rests on that report or on a timing: AC-1 to AC-3
  are read from the diff, and AC-4 is CI's check.
- **The review**, by reading, with no command to run:
  - the list of changed files it is handed holds
    `tools/scheduler/test/bin.test.ts` and no other path (AC-3);
  - the diff it is handed removes three lines and adds three lines, all in
    that file: each removed line is a case's closing `});` and each added
    line is `}, 120_000);` or `}, 30_000);` in its place (AC-3);
  - in the file at the pull request's head, the case "refuses another
    command, --profile/--region/--output, and a failing call prints the
    redacted error" closes with `}, 120_000);`, and the cases "runs the call
    through src/aws/cli.ts with the stored profile and prints its JSON" and
    "exits 1 with 'aws: off' when there is no aws block" each close with
    `}, 30_000);` (AC-1, AC-2);
  - the conclusion of the required `test` check is success (AC-4).
- **Live check, no stage's task:** whole-suite and filtered runs of
  unrelated issues stop reporting `Test timed out in 5000ms` for a case of
  the describe.

## 6. Open decisions

None.
