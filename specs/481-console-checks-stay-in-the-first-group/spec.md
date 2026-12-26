# 481. The console package's checks stay in the suite's first group: measured, their scripts load the host like one more test file

Status: written 2026-12-26 for issue #1405. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks one unit of a landed spec that is built (its issue #545 is closed),
so the mark is plain: section 2 of
[278-web-checks-run-in-their-own-group](../278-web-checks-run-in-their-own-group/spec.md)
(by section 1). Not a correction of a landed spec (spec 200): no criterion
of spec 278 asks anything of the console file, and AC-2 here adds a test
that no landed criterion asks for.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (a stage's own test run is its evidence, and a failed check goes
to the fix stage) and section 10 ("Small work skips layers": a tooling spec
hangs directly off a top design);
[278-web-checks-run-in-their-own-group](../278-web-checks-run-in-their-own-group/spec.md)
section 2 (which leaves the console file to a finding, now issue #1405) and
AC-1 (the suite's projects and groups);
[051-console](../051-console/spec.md) sections 3 and 6 and
[468-console-check-message-names-failed-tests](../468-console-check-message-names-failed-tests/spec.md)
(the file that runs the console package's scripts);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-10 (the test wiring
is sensitive: nothing `pnpm test` runs may be dropped, skipped or narrowed).

## 1. Goal

The issue asks whether `tools/scheduler/test/console-package.test.ts`
should leave the group of the scheduler's test files, as spec 278 had the
web checks do, and asks for a measurement first: "If it is small, closing
this issue is a fair result." The measurement is below, and the load is
small. So the file stays where it is, in the project `tests` (group 0) of a
whole run and of CI's part `rest`. What the implementation adds is the
record of that decision where the question came up: the file's own comment
says where it runs and why (AC-1), and a test names the placement (AC-2).
Nothing the suite runs, and no order in it, changes (AC-3).

The issue could not be closed on its own condition without this spec: the
measurement was on no file of `main`, and the check of such a claim reads
`main` only.

### What was measured

On the pipeline host (8 cores) on 2026-12-26, in a worktree at `main`
(6c7908e7), each script was run from the repository root as the file runs
it, `pnpm -F @panelator/console <script>`, one after the other. Other work
ran on the host at the time (load averages of 5.6 to 8.0).

| Script | Runs | Wall time | CPU time of the script and its children |
| --- | --- | --- | --- |
| `test` | 3 | 45 s, 73 s, 78 s | 51 s, 55 s, 68 s |
| `typecheck` | 2 | 1.1 s, 1.2 s | 3.3 s, 3.3 s |
| `lint` | 2 | 1.6 s, 1.9 s | 2.2 s, 2.2 s |

The CPU time is user plus system time. For the 45 s run of `test` it is
what the shell's `times` reported for its children (45.4 s user, 5.3 s
system). For the other runs it is the sum over the processes of the
script's session, read from `/proc` twice a second; a process that left the
session is not counted, so those figures are lower bounds.

Together the three scripts took 48 to 81 seconds and 56 to 73 CPU-seconds:
between 0.8 and 1.2 cores on average while they ran.

Within `test`, vitest's own report of the 45 s run gives
`console/test/viewport.test.ts` 42 s (one Vite build of the console, then
one Chromium for its 51 tests), `console/test/screens.test.tsx` 16 s (jsdom,
one worker) and the three other files about a second or less each. So five
workers start together, three end at once, a second ends after a quarter of
a minute, and for the rest of the run one file and its browser are at work.

Not measured: the load in each single second (a child's time reaches the
sum only when its parent collects it, so the sampler's per-second figures
were not usable), and the effect on the timing of any scheduler test. No
record attributes a timeout to the console scripts; the issue says so too.

### Why this is small

- The root configuration runs `maxWorkers: "50%"`, 4 workers on this host.
  The worker that holds the console file only waits for the scripts, so it
  uses no core of its own. The scripts use about one. The file therefore
  loads the host as one more test file in that worker would.
- The web checks, which spec 278 moved, were a different case: three of
  their scripts build with cargo, and Vite, Storybook and Playwright each
  take the cores they find. Spec 263 measured that file at 1 to 4 minutes.
  The console scripts start no cargo build, no Storybook and no Playwright
  runner; the one Vite build is of a small static site and is inside the
  42 seconds above.
- Run alone in a later group, the scripts would add most of their wall time
  to every whole run (about a minute, less the share the freed worker gives
  back to the other files), and the freed worker would run another
  scheduler file with its own `git` and `node` children in the same
  seconds. The timed tests would gain nothing that was measured.

### The choices

- **The file stays in the project `tests`** *(agent's call)*. The issue
  names this as a fair result when the load is small. A project of its own
  would also need a branch in `suiteProjects`, a third project name in the
  selection of `pnpm test:affected`, and, as for the web checks, an
  exception for the part `rest`, which is sharded and cannot hold a
  one-file group. That is more test wiring to keep right, for no measured
  gain.
- **No limit on the scripts' children** *(agent's call)*. A worker cap in
  the console's vitest configuration would bound what today is about one
  core. It would change a second sensitive file and slow nothing down that
  was measured to be fast.
- **The decision is written where it was questioned** *(agent's call)*. The
  finding came from reading the file and spec 278 section 2. The comment
  (AC-1) and the mark on that section answer the next reader in both
  places.
- **When to look again.** The measurement holds for the scripts as they are
  on `main` today. A console script that starts a build or a test run which
  takes every core (a cargo build, a Storybook build, a Playwright run with
  several workers) is the reason to move the file to a group of its own, in
  the way of spec 278. The comment says so (AC-1). No test measures the
  load: a threshold on CPU time inside the suite would itself be a timed
  test.

## 2. Out of scope

- Moving the console file to another vitest project or group, and any
  change to the suite's projects, groups, parts or `maxWorkers`.
- The console package: its scripts, its tests, its vitest configuration and
  the number of workers they use.
- The file's behaviour: the three scripts, their order, the command, the
  environment, the time limits, the failure message of spec 468 and the
  check on `Not implemented:` lines.
- `web/checks.test.ts` and the project `web` (spec 278).
- `pnpm test:affected`: its selection, its projects and its command.
- CI: the workflow, the parts `e2e-chains` and `rest`, the shards and the
  required check.
- Load from outside the run (other worktrees' suites, builds, the queue of
  spec 460).

## 3. Acceptance criteria

AC-1. **The file says where it runs and why.** Given
`tools/scheduler/test/console-package.test.ts` at the implementation PR's
head, when its header comment (the comment above the constant `root`) is
read, then it says all of:

1. the file runs in the project `tests`, beside the scheduler's test files,
   in a whole run and in CI's part `rest`;
2. this is decided, naming `spec 481`, on a measurement: the three scripts
   together use about one core for about a minute, the load of one more
   test file;
3. a console script that starts a build or a test run which takes every
   core is the reason to move the file to a group of its own, as spec 278
   did for the web checks.

The comment keeps what it says on `main` about specs 051 and 468. Outside
that comment the file is unchanged, byte for byte: the scripts `test`,
`typecheck` and `lint` in that order, the command, the environment, the
limits of 280 000 and 300 000 ms, the titles of the `describe` and of the
three tests, and every assertion.

AC-2. **A test names the placement.** Given
`tools/scheduler/test/suite-projects.test.ts` at the implementation PR's
head, then it holds one more test, whose title contains `spec 481`. With
`C` the string `tools/scheduler/test/console-package.test.ts`, and reading
only what `suiteProjects` returns, the test asserts:

1. for each of the parts `""` and `"rest"`: the project named `tests` has
   the entry `tools/**/*.test.ts` in its `include` and no entry equal to
   `C` in its `exclude`;
2. for each of the parts `""`, `"rest"` and `"e2e-chains"`: no project
   other than `tests` has an `include` entry that is equal to `C` or
   contains `*`;
3. for the part `"e2e-chains"`: the project `tests` has no `include` entry
   that is equal to `C` or contains `*`.

So the test fails when a later change names the console file in another
project, gives another project a glob that could match it, or excludes it
from `tests`, and its title sends the author of that change to this spec.
The test's other tests are unchanged. The new test also passes on what
`suiteProjects` returns on `main`: it pins the placement and drives no
change.

AC-3. **Nothing the suite runs changes.** Given the implementation PR, when
the list of the files it changes is read, then it holds
`tools/scheduler/test/console-package.test.ts` and
`tools/scheduler/test/suite-projects.test.ts` and no other file. In
particular the helper that returns the projects, the root vitest
configuration, the selection of `pnpm test:affected`, the workflow and the
console package are as on `main`, so every file runs in the project, the
group and the part it ran in.

## 4. Interfaces and files

The implementation PR edits:

- `tools/scheduler/test/console-package.test.ts` (sensitive path): its
  header comment only (AC-1).
- `tools/scheduler/test/suite-projects.test.ts` (sensitive path): one more
  test (AC-2).

No interface changes: no function, type, script, configuration key or
project name is added, removed or changed.

Not changed: the helper that returns the suite's projects
(tools/scheduler/test/helpers/suite-projects.ts), the root vitest
configuration, tools/test-affected/, .github/workflows/ci.yml, the root
package.json, AGENTS.md, everything under agents/, everything under
console/ and web/, and every other test file.

The tests that pin what changes were searched for: the file's name in every
test file and configuration of the repository, and spec 278 with its
section 2 in the test files. The one hit outside the two files above is
tools/scheduler/test/script-failure.test.ts, whose fixture of vitest output
holds the console file's path and the title of its first test; AC-1 keeps
both, so that file needs no change. No test reads the file's comment, and
no test asserts what spec 278 section 2 says.

No persistent data store is added, moved or reclassified.

**Security review.** The diff is under tools/scheduler/, so it gets the
security review. Its criterion 10 is the one in play: nothing that
`pnpm test` runs is dropped, skipped or narrowed. The diff changes a
comment and adds a test; the console file's three tests run as before, in
the same project.

The spec PR itself adds this file, lists it under the parent design's
Children section, and writes the mark on spec 278 section 2.

## 5. Verification

- AC-2: `tools/scheduler/test/suite-projects.test.ts` passes with its new
  test in `pnpm test`, and so in CI's part `rest`, which the required
  `test` check carries.
- AC-1, the unchanged part: `tools/scheduler/test/console-package.test.ts`
  passes its three tests in CI's part `rest`, as before.
- AC-1, the comment: the review reads the comment at the pull request's
  head against the three points, and reads in the diff that no line of the
  file outside the comment changes.
- AC-3: the review checks the list of changed files it is handed against
  the two paths.
- The implement stage runs `pnpm test:affected` once, as `AGENTS.md` asks,
  and reports the mode it printed. Both changed files are `.ts` files of
  the package under tools/scheduler/ and neither is a shared path, so the
  mode is `affected` unless the lookup of related test files fails and the
  command falls back to the whole suite; either is a valid run.
- The measurement of section 1 is this spec's record. The implementation
  need not repeat it, and no criterion rests on a new one.

## 6. Open decisions

None.
