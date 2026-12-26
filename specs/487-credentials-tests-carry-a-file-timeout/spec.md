# 487. The credentials test file sets its own default timeout

Status: written 2026-12-26 from the delivery-system design for issue #1450;
specs derived from that design need no maintainer approval (design section 11).
This spec marks no earlier text: it changes how long the cases of one test
file may run, not what any spec promises.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain has no human stops, so a required check that fails for
a reason other than the change under test costs a fix stage or a rescue for
nothing) and section 10 ("Small work skips layers": a bug spec may name a
top design as its parent directly);
[185-command-checks-run-through-the-shim](../185-command-checks-run-through-the-shim/spec.md)
AC-1 to AC-3 and AC-5, and
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-2, AC-12 and AC-13 (the behaviours the named cases check, unchanged here);
[485-cred-exec-aws-tests-carry-their-timeouts](../485-cred-exec-aws-tests-carry-their-timeouts/spec.md)
and
[166-loop-tests-carry-their-timeouts](../166-loop-tests-carry-their-timeouts/spec.md)
(the same fault in other scheduler test files: a case that starts child
processes under vitest's default timeout).

## 1. Goal

No case of `tools/scheduler/test/credentials.test.ts` runs under vitest's
5000 ms default timeout, so a busy host makes the file's cases slower, not
red.

### The fault

Checked on `main` at `0db9d1c1`. The file holds 64 cases. One passes a
timeout of its own: "kills the wrapped command that hangs and settles with
its redacted output" (`25_000`, line 643). The file sets no default, and
neither `vitest.config.ts` nor
`tools/scheduler/test/helpers/suite-projects.ts` sets `testTimeout`, so the
other 63 run under vitest's default of 5000 ms.

Cases across the whole file start child processes, one after another, and
the 5000 ms apply to the sum:

- `CredentialStore.writeSecret` runs `helpers/fake-systemd-creds`, a Node
  script, so every case that stores a secret starts at least one Node
  process. Both `setup` helpers of the second half (`shimEnv`, line 417, and
  `setup`, line 494) store one.
- A command check (`runCheck` with shim options) and a renewal
  (`renew_credential`) each run the entry's shim, which runs
  `bin/cred-exec.ts` under Node, which reads the secret and starts the
  wrapped command.
- "redacts the secret before the tail and the cut" (line 593) does this
  three times: three `setup()` calls, three more `writeSecret` calls and
  three command checks.
- "does not record the expiry after a failed or skipped check, and notifies
  once" (line 549) calls `setup()` twice and renews twice, the first renewal
  followed by a check through the shim.
- The issue also names the cases at lines 461, 476, 521, 534, 574, 602
  and 647. Those at lines 608 and 662 call the same `setup()` and have no
  timeout either, and cases of the first half (lines 72 to 402) store
  secrets through the same fake.

### The evidence

- The issue's record: on 2026-12-18 the file run alone failed 2 of 63 cases
  in the implement run of #627 (lines 549 and 593) and 1 of 63 in the
  implement run of #626 (line 593), each with `Test timed out in 5000ms`.
  On 2026-12-17 the same cases timed out in two whole-suite runs for #531
  while the file passed alone.
- This spec's own runs, 2026-12-26, on the pipeline host with a load average
  under 1 on 8 cores, the file alone with `pnpm exec vitest run
  tools/scheduler/test/credentials.test.ts`: three runs, each 64 of 64
  passed. In the run whose times were read, the slowest cases without a
  timeout took 1397 ms (line 593), 1116 ms (line 549), 1091 ms (line 521),
  1070 ms (line 461) and 840 ms (line 574); 28 cases took 100 ms or more.

So the slowest case needs about 1.4 s on a quiet host and has needed more
than 5 s on a busy one. The cause is the missing timeout, not what the shim,
`cred-exec` or the store do.

### The fix: one default for the file

*(agent's call)* The file calls `vi.setConfig({ testTimeout: 60_000 })` once,
at its top level, before its first `describe`. No case gains a timeout
argument of its own.

Why a default for the file and not a timeout on each named case:

- The cases that start processes are not a short list. The issue names
  nine, two more in the same block have the same shape, and the first half
  starts the fake under Node as well. A timeout on each is eleven or more
  edits, and the next case written with `setup()` would run under 5000 ms
  again and bring the fault back. Spec 485 could name three cases because
  its `describe` holds three and the rest of that file already passes
  timeouts.
- The form is already in use on `main`: `tools/hil/test/cli.test.ts` line 63
  (`30_000`, the line the issue cites as 60),
  `tools/hil/test/provision-claim-push.test.ts` line 21 (`60_000`) and
  seven test files under `web/src/`.
- It changes this file only. A `testTimeout` in the shared configuration
  would change every test in the repository, which the issue does not ask
  for.

How the call applies, checked by this spec's run with a throwaway test file
under vitest 3.2.7 (the file was removed and is not part of this PR): a case
declared after the call runs under the timeout the call sets; a case
declared before it keeps the 5000 ms; a case that passes its own timeout
keeps that. So the call has to come before the first `describe`, and the
hanging-command case keeps its `25_000`.

Why `60_000`: it is more than 40 times the slowest quiet-host time above
(1397 ms) and twelve times the default the cases overran. How far they
overran it is not recorded, since vitest ends a case at its timeout; in the
record of the same fault in spec 485, a case that takes about 2 s on a quiet
host took 7159 ms, a slowdown under four times. It is also the value
`tools/hil/test/provision-claim-push.test.ts` sets for its file. It is
headroom for host load, not a promise under any load. Its
cost is that a case that truly hangs fails after 60 s instead of 5 s; the
file runs in one worker, so that delays this file's result and no other
file's. The command check's own limit (60 000 ms in
`tools/scheduler/src/credentials/check.ts`) and the renewal's stay as they
are, as the issue says.

## 2. Out of scope

- What the cases assert: no `expect(...)` is removed, weakened or reordered;
  no case is renamed, split, skipped or made conditional; the helpers
  `setup` and `shimEnv` stay as they are.
- The hanging-command case's own `25_000` and the limits inside it
  (`timeoutMs: 5_000`, the 15 s race, the 3 s poll).
- The file's `afterEach` hook and vitest's hook timeout.
- Everything under `tools/scheduler/src/` and `tools/scheduler/bin/`: the
  shim's limits, `runCheck`'s 60 000 ms and what `cred-exec` does.
- `tools/scheduler/test/bin.test.ts` (spec 485, issue #1431) and every other
  test file.
- The vitest configuration (`testTimeout`, `maxWorkers`, the projects),
  `package.json`, `AGENTS.md` and what `pnpm test` runs.
- Host load during whole-suite runs: specs 278, 460 and 464 (issues #545,
  #1272 and #1307).
- Making the cases start fewer processes or the fake start faster.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch. "The file"
is `tools/scheduler/test/credentials.test.ts`. "The call" is the statement
`vi.setConfig({ testTimeout: 60_000 });`.

- AC-1. **The file sets its default.** Given the file, then it holds the
  call as a statement of the module's top level (not inside a `describe`, a
  function or a block), on a line before the file's first `describe(`, the
  one titled "catalogue (AC-1, AC-8)". The file holds no other statement
  that calls `vi.setConfig`. The file's import from `"vitest"` reads
  `import { afterEach, describe, expect, it, vi } from "vitest";`. One to
  three `//` comment lines directly above the call say why it is there (the
  cases start child processes and a busy host needs more than the default)
  and name this spec or issue #1450.
- AC-2. **No case's own timeout moves.** Given the file, then the case
  "kills the wrapped command that hangs and settles with its redacted
  output" still closes with `}, 25_000);`, and no other `it(...)` or
  `it.each(...)(...)` call of the file has a timeout argument.
- AC-3. **Nothing else moves.** Given the implementation PR's diff, then it
  changes one file, the file. It removes exactly one line, the import
  `import { afterEach, describe, expect, it } from "vitest";`, and adds that
  import with `vi` (AC-1), the call, its comment lines and at most one empty
  line beside them. No added or removed line holds `it(`, `it.each(`,
  `describe(` or `expect(`.
- AC-4. **The cases run and pass.** Given the change, when CI's required
  `test` check runs the suite, then it passes, and the file's cases are
  among the tests it runs (none is skipped, since AC-3 leaves every
  declaration as it is).

## 4. Interfaces and files

No schema, prompt, source or configuration change. The implementation PR
edits one file:

- `tools/scheduler/test/credentials.test.ts`: the import from vitest (line 8
  on main at 0db9d1c1) gains vi, and the call with its comment is added
  between the imports and the first describe (line 72 there) (AC-1);
  nothing else in the file changes (AC-2, AC-3).

Sensitive paths: the file above lies under tools/scheduler/, which is a
sensitive path, so the security review applies to the implementation PR. It
is the only sensitive path the implementation changes. The root
vitest.config.ts, tools/scheduler/test/helpers/suite-projects.ts,
tools/scheduler/src/credentials/check.ts and the test files under
tools/hil/test/ named in section 1 are read to establish the fault and the
form of the fix and are not changed. The change lengthens the timeout of one
test file's cases; it touches no gate, bound, label rule, permission or
token handling, and it weakens no assertion (AC-3). This spec plans no
change to the charter, to a protected maintainer decision, to the
sensitive-path list, to the security review criteria or instructions, or to
what decides that a sensitive diff gets the security review, that both
reviews must approve, or that a sensitive path must be listed in the spec.

The tests that pin the change: a search of tools/, web/, .github/ and
agents/ for the changed file's name finds no hit, and a search of the test
files for a setConfig call or a testTimeout finds only the calls of the
other test files named in section 1, each of which sets its own file's
default. No test asserts a timeout of this file's cases or the text of its
import line, so no other test file changes and none is added: the cases
themselves are the regression test.

This spec adds no persistent data store.

The spec PR itself adds this spec and lists it under the Children section of
docs/delivery-system-design.md.

## 5. Verification

- **CI's required `test` check** runs the whole suite on the implementation
  PR, `tools/scheduler/test/credentials.test.ts` included, and passes
  (AC-4).
- **The implement stage** runs `pnpm test:affected` from the repository
  root once the change is made, as `AGENTS.md` says, and reports its mode
  and output in the pull request's description; for a diff of this one file
  that command also runs the scheduler package's typecheck and lint, which
  accept the `vi` import and the call as they do in
  `tools/hil/test/cli.test.ts`. While it works it may run the file alone
  with `pnpm exec vitest run tools/scheduler/test/credentials.test.ts`. No
  acceptance criterion rests on that report or on a timing: AC-1 to AC-3
  are read from the file and the diff, and AC-4 is CI's check.
- **The review**, by reading, with no command to run:
  - the list of changed files it is handed holds
    `tools/scheduler/test/credentials.test.ts` and no other path (AC-3);
  - the diff it is handed removes one line, the import from `"vitest"`
    without `vi`, and adds that import with `vi`, the call, one to three
    comment lines above it and at most one empty line; no added or removed
    line holds `it(`, `it.each(`, `describe(` or `expect(` (AC-1, AC-3);
  - in the file at the pull request's head, the call stands at the top
    level before the `describe` titled "catalogue (AC-1, AC-8)", and no
    other statement calls `vi.setConfig` (AC-1);
  - in the file at the pull request's head, the case "kills the wrapped
    command that hangs and settles with its redacted output" closes with
    `}, 25_000);` (AC-2; that no other case gained a timeout follows from
    the diff, which touches no line of a case);
  - the conclusion of the required `test` check is success (AC-4).
- **Live check, no stage's task:** whole-suite and filtered runs of
  unrelated issues stop reporting `Test timed out in 5000ms` for a case of
  this file.

## 6. Open decisions

None.
