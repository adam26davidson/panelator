# 417. CI prints a pull request's changed paths with workflow commands stopped

Status: written 2026-12-24 for issue #1114. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks two units of
[250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md):
AC-3 (by AC-1) and AC-10 (by AC-3). Spec 250 is built (issue #1006 is
closed and its step is in `ci.yml` on `main`), so the marks are plain and
this spec's build carries out the amendments.
Changed 2026-12-24, on a question of the plan stage after two builds of
this spec ended on the board check: the tests of AC-3 are in a new file
outside the HIL workflow's path filter, and the test file of spec 250
AC-10 is left as it is (AC-3, sections 4 and 5).
Not a correction of a landed spec (spec 200): spec 250 AC-3 asks only that
the step print the listed paths, which `main` does; printing them with
workflow commands stopped is behaviour no landed criterion describes.
Class: tooling. Domain: ci.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design);
[security review criteria](../../agents/profiles/security/review-criteria.md)
criterion 4 ("Input from GitHub (issue bodies, comments, PR titles) is
treated as data, never executed or interpolated into commands", which the
security review of spec 250's spec PR applied to a pull request's file
names);
[250-docs-only-pr-runs-docs-checks-in-ci](../250-docs-only-pr-runs-docs-checks-in-ci/spec.md)
AC-3 (the step this spec changes) and AC-10 (its test).

## 1. Goal

The job `changes` of `.github/workflows/ci.yml` lists a pull request's
changed paths with `git diff --no-renames --name-only` and prints the list
with `echo "$paths"`. The runner reads every line a step prints and carries
out the ones that are workflow commands. git quotes a path only when it
holds a double quote, a backslash, a control character or a byte outside
ASCII, so a file named `::warning::x` or `::add-mask::x` reaches the log
unchanged, and the runner executes it as a command. The file names of a
pull request are input from GitHub, and here they are executed.

The harm found so far is small, as the issue says: the step's own
`docs_only=` line goes to `$GITHUB_OUTPUT`, which the runner applies after
the step's standard output, `set-env` and `add-path` are disabled, and a
pull request from a fork runs with a read-only token. What is left is false
annotations, masks that hide log text, and a `stop-commands` of the
attacker's own. This spec closes the hole instead of listing what it
allows.

**The fix.** The step stops workflow commands before it prints the paths
and resumes them afterwards, with `::stop-commands::<token>` and
`::<token>::`, the way GitHub's documentation of workflow commands gives
for printing text a workflow does not control. The token is 32 random
hexadecimal characters made in the run, after the pull request's content is
fixed, so no file name can hold it. The decision and the `$GITHUB_OUTPUT`
line are as they are today.

**Why not a prefix.** *(agent's call)* The issue offers two fixes: printing
each path behind a prefix such as two spaces, or the `stop-commands` pair.
This spec takes the second. A prefix is safe only if the runner's parser
never finds a command in a line that starts with it, and this run could not
confirm that: it has no access to the runner's source, and the author's
recollection of it is that the parser trims leading whitespace before it
looks for `::`, and that it also accepts the older form `##[command]`
anywhere in a line, which no prefix of the path removes. Neither is
verified here, and the choice does not depend on them: with commands
stopped the runner carries out nothing until the token, whatever form a
line has. The paths also stay readable in the log exactly as git lists
them.

## 2. Out of scope

- The decision itself: which paths are documentation, the `$GITHUB_OUTPUT`
  line, the step's exit statuses, and every other job and step of
  `ci.yml`. A path that holds command text is documentation or not by
  spec 250 AC-3's patterns alone, as today.
- git's messages on standard error (the fetch's `From ...` lines, a
  `fatal:` on a missing commit). They name the base repository and the base
  commit, which GitHub supplies, and no path of the pull request.
- `firmware-build`'s path check, which pipes its `git diff` into `grep -q`
  and prints no path, and `hil.yml` and `yanked.yml`, which print none.
- A run on GitHub's runner with a hostile file name. The repository gets no
  such file. That the runner carries out no command between the two lines
  is the documented behaviour of `stop-commands`; the tests of AC-3 check
  that every path the step prints lies between them.
- `tools/hil/test/workflows.test.ts` and every other file under
  `tools/hil/`. The block of spec 250 AC-10 there keeps running the step
  as it does today; its tests read `$GITHUB_OUTPUT` and the exit status
  only, so they hold on the new `run` unchanged (AC-3 says why the new
  tests are not put there).
- The HIL workflow, its path filter and `firmware.paths` (spec 291), and
  the board tests that failed on the earlier builds of this spec (issues
  #1553 and #1466).
- Any change to `AGENTS.md`, `package.json`, a `vitest.config` file,
  the files under agents/ or the scheduler's sources. The one file this
  spec adds under `tools/scheduler/` is the test file of AC-3.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch. "Then"
clauses are checked by `pnpm test` or by reading the files, as section 5
says.

- AC-1. **The paths are printed with commands stopped.** Given the step
  `Is the change documentation only?` of the job `changes` in
  `.github/workflows/ci.yml`, when it runs on a `pull_request` event, then
  after the fetch and the diff of spec 250 AC-3, which are unchanged, its
  `run`:
  - sets a token with the one line `token=$(openssl rand -hex 16)`, a plain
    assignment and not a pipeline, so that under the step's `bash -e` a
    failing `openssl` ends the step;
  - exits non-zero, having printed no listed path and written nothing to
    `$GITHUB_OUTPUT`, when the token is not exactly 32 characters of
    `0-9a-f`;
  - prints to standard output these lines, in this order, and no other:
    `changed paths:`; `::stop-commands::<token>`; the diff's output as git
    printed it, one path a line (one empty line when the diff lists
    nothing), with `printf '%s\n' "$paths"`, so that a path such as `-n`
    is not read as an option of `echo`;
    `::<token>::`; and `documentation only: <decision>`, where the decision
    is `true` or `false`;
  - has nothing but that one `printf` between the line that prints
    `::stop-commands::<token>` and the line that prints `::<token>::`, and
    sends `$paths` to standard output or standard error nowhere else.

  Everything else spec 250 AC-3 asks holds: the job's `outputs`, the step's
  `name`, `id` and `env`, no `${{` in the `run`, the patterns of the
  decision, the line appended to `$GITHUB_OUTPUT`, exit 0 after the
  decision, and a non-zero exit with no output when the fetch or the diff
  fails. `openssl` is on the `ubuntu-24.04` runner image and on the
  scheduler's host. *(agent's call: `openssl rand` reads the system's
  random source and fails with a status, where the `/dev/urandom` pipeline
  of `backend/compose-smoke.sh` would hide a failure of its first command
  from `bash -e`.)*

- AC-2. **Other events.** Given the same step, when `GITHUB_EVENT_NAME` is
  not `pull_request`, then it does what it does on `main`: it prints the
  one line `not a pull request: the whole suite runs`, appends
  `docs_only=false` to `$GITHUB_OUTPUT` and exits 0, without running git or
  `openssl` and without printing a `::` line.

- AC-3. **The print is tested.** Given the new file
  `tools/scheduler/test/ci-changes-step.test.ts`, then it reads
  `.github/workflows/ci.yml`, takes the `run` of the step of the job
  `changes` whose `id` is `docs_only`, and runs it the way the block of
  spec 250 AC-10 does: with `bash -e -c`, in a temporary repository whose
  `origin` holds the base commit, with `GITHUB_EVENT_NAME`, `BASE_SHA` and
  `GITHUB_OUTPUT` set. The helper that does so is the file's own. It
  returns the step's exit status, what the step wrote to `$GITHUB_OUTPUT`
  and the step's standard output, and it can put a directory first on
  `PATH`. The file imports nothing from `tools/hil/`. It holds these
  tests, each named with `spec 417` and its letter here.

  - (a) Each of four file names gives `docs_only=false` with exit 0, both
    when the head adds that file alone and when it adds it beside
    `specs/001-x/spec.md`: `::warning::x`, `::error::x`, `##[warning]x`,
    and `  ::warning::x` (two leading spaces). No name is an `add-mask`
    command: vitest prints a failing assertion's values to the CI log,
    where the runner would then mask that text in the rest of the log.
  - (b) With a head that adds those four files and
    `specs/001-x/spec.md`: `$GITHUB_OUTPUT` holds `docs_only=false`, and
    standard output, split into lines without its final newline, equals
    exactly `changed paths:`, `::stop-commands::<token>`, the lines that
    the test's own `git diff --no-renames --name-only <base> HEAD` prints
    in that repository (read without trimming, since the first path
    listed starts with two spaces), `::<token>::`, and
    `documentation only: false`, where `<token>` matches `^[0-9a-f]{32}$`
    and is the same in both lines.
    With a head that adds only `specs/001-x/::warning::x.md` and
    `specs/001-x/##[warning]x.md`: `$GITHUB_OUTPUT` holds `docs_only=true`
    and standard output equals the same five-part list with those two
    paths and `documentation only: true`. The tokens of the two runs
    differ.
  - (c) With `GITHUB_EVENT_NAME` set to `push`: standard output is exactly
    the line `not a pull request: the whole suite runs`.
  - (d) With a directory first on `PATH` that holds an executable
    `openssl`, and a head that adds `::warning::x`: when that `openssl`
    exits 1, and when it prints an empty line and exits 0, the step exits
    non-zero, `$GITHUB_OUTPUT` is empty, and standard output does not
    contain `::warning::x`.

  On `main`'s `ci.yml`, (a) and (c) pass, and (b) and (d) fail: `main`
  prints no `::stop-commands::` line and calls no `openssl`.

  **Why a file of its own.** *(agent's call)* The first version of this
  criterion added these tests to the block of spec 250 AC-10 in
  `tools/hil/test/workflows.test.ts`. That path matches `tools/hil/**`,
  which is in `firmware.paths` of `agents/scheduler.yaml` and in the
  `pull_request` path filter of `.github/workflows/hil.yml`, so a pull
  request that changes it is a firmware pull request: every head gets a
  run on the test board, and the chain waits for the check `hil`. The
  board run executes the HIL harness and no vitest file, so it checks
  nothing of this change. The spec was built that way twice (pull request
  1706, where every review approved and `test` passed on every head), and
  both chains ended at the fix-loop limit on `hil` failures of board
  tests the diff does not reach (issues #1553 and #1466, and a relay stub
  that did not start listening). A test of `ci.yml` needs none of the
  harness: `tools/scheduler/test/` already holds tests that read `ci.yml`
  (`workspace-config.test.ts`, `yanked.test.ts`), the scheduler's package
  has the `yaml` parser the test needs, and the root vitest configuration
  runs every `tools/**/*.test.ts`. So the tests are in a new file there,
  the implementation changes no path of `firmware.paths`, and it owes no
  board run. The cost is a second helper that builds the two temporary
  repositories, about thirty lines beside the one in spec 250's block.
  Sharing one helper would mean editing the file under `tools/hil/` and
  bringing the board run back.

- AC-4. **The marks.** Given
  `specs/250-docs-only-pr-runs-docs-checks-in-ci/spec.md`, then its AC-3
  and AC-10 each carry a plain mark naming this spec, written in this
  spec's PR, and their earlier text is unchanged. The mark on AC-10 says
  where the tests of the step's standard output are; the file AC-10 names
  is not changed.

## 4. Interfaces and files

The implementation PR changes one file, adds one, and touches no other:

- `.github/workflows/ci.yml`: the `run` of the step
  `Is the change documentation only?` in the job `changes` (AC-1, AC-2).
  No other job, step or key changes. No new outbound call and no new input
  from GitHub; the token is made on the runner.
- `tools/scheduler/test/ci-changes-step.test.ts`, new: the tests of AC-3
  and the helper they run the step with.

Both lie under sensitive paths (.github/ and tools/scheduler/), so the
implementation PR gets the security review. It weakens nothing that review
protects: `pnpm test` and its configuration are unchanged, the required
check `test` and its gate are unchanged, the step gains no permission, and
no source of the scheduler changes. Neither file matches a glob of
firmware.paths in the scheduler's configuration, which a test keeps equal
to the path filter of the HIL workflow (spec 291 AC-2), so the pull
request starts no HIL run and the chain waits for no board check. The
existing test file under tools/hil/test/ is not changed.

The new file's name does not start with `e2e-` and it is not in the list
of e2e chain files, so it runs in the suite's part `rest` and in the whole
suite, by the include pattern for test files under tools/ of the root
vitest configuration. No list of test files has to gain it.

Tests found by searching for spec 250, for the workflow file's name, and
for the literals
`changed paths` and `documentation only`: only the block
`the decision step's script (spec 250 AC-10)` of the test file under
tools/hil/test/ runs the step, and it reads `$GITHUB_OUTPUT` and the exit
status, so no existing assertion becomes false and that file needs no
change. The test `has the changes job's two steps and output (spec 250
AC-3)` in the same file still holds as it is. The other test files that
read or name ci.yml (the workspace configuration test and the
yanked-crates test of the scheduler, and tests that use its path as a
sample) assert nothing about this step's `run`.

The spec PR itself adds this file, lists it under `## Children` in the
delivery-system design, and writes the two marks of the status line on spec
250.

## 5. Verification

- **CI's required `test` check** runs `pnpm test`, which runs
  `tools/scheduler/test/ci-changes-step.test.ts` with the tests of AC-3
  and, unchanged, the block of spec 250 AC-10 in
  `tools/hil/test/workflows.test.ts` against the new `run`. The
  implementation PR changes `.github/`, so it is not documentation only
  and the whole suite runs on it, in CI and with `pnpm test:affected`.
- **The same run, on GitHub's runner.** The implementation PR's own CI run
  is a `pull_request` run, so its `changes` job executes the new
  `::stop-commands::` and resume lines on the real runner, and the gate
  `test` succeeds only when `changes` did. The review reads the required
  check's conclusion.
- **No board run.** `test` is the pull request's one required check. The
  two files of section 4 match no glob of `firmware.paths`
  (`agents/scheduler.yaml`) or of the path filter of
  `.github/workflows/hil.yml`, so GitHub starts no `hil` run for the pull
  request and the scheduler, which asks for the check `hil` only of a
  pull request whose diff touches `firmware.paths`, waits for none. A
  `hil` check on the pull request means a file outside section 4 was
  changed; the fix is to take that change out, not to repair the board
  run.
- **The implement stage**, once, with the new test file written and
  `ci.yml` still as on `main`, runs the tests of
  `tools/scheduler/test/ci-changes-step.test.ts` and reports in the pull
  request's description that (b) and (d) fail and (a) and (c) pass. The
  review reads that report as a claim; no criterion rests on it.
- **The review, by reading.** The list of changed files it is handed holds
  exactly the two files of section 4, and so no path under `tools/hil/`.
  The diff of `ci.yml` lies inside the `run` of the one step. In the `run`
  at the pull request's head, the token is assigned by the line AC-1
  gives, the check of its form comes before the first line that prints a
  path, only the `printf` of the paths lies between the stop line and the
  resume line, and no other line sends `$paths` to the log (the `printf`
  piped into `grep -q` for the decision prints nothing). The new test
  file imports nothing from `tools/hil/`.

## 6. Open decisions

None.
