# 464. A stage's whole test run is given a command limit that holds it, and a run a limit ended is reported as stopped

Status: written 2026-12-25 from the delivery-system design for issue #1307;
specs derived from that design need no maintainer approval (design section
11). It amends [263-stages-run-affected-tests](../263-stages-run-affected-tests/spec.md)
AC-12 (the sentence of `AGENTS.md` that asks for the run "once, in the
foreground") and AC-13 (the same words in `agents/stages/implement.md` and
`agents/stages/fix.md`), each of which carries a mark. Spec 263 is built
(issue #1131 closed), so the marks are plain and this spec's build carries
out the amended text.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain merges on the required checks, with no human stop) and
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design);
[263-stages-run-affected-tests](../263-stages-run-affected-tests/spec.md)
(the stage's own check, `pnpm test:affected`, "once, in the foreground");
[245-timed-out-run-recorded-and-not-held](../245-timed-out-run-recorded-and-not-held/spec.md)
AC-6 to AC-8 (the Claude adapter's environment, `PANELATOR_STAGE_DEADLINE`
and the paragraph **Time and waiting.**);
[460-one-whole-suite-per-host](../460-one-whole-suite-per-host/spec.md)
(whole runs queue, one at a time on the host, and the wait counts against
the stage's deadline).

## 1. Goal

The implement and fix prompts ask for `pnpm test:affected` "once, in the
foreground". In the mode `full` the run takes 16 to 26 minutes on the
scheduler's host (968 s, 1164 s, 1349 s and 1585 s on 2026-12-15; spec 263
section 1 gives a median of 17.4 min). The harness ends a command before
that, and the prompts do not say so:

- The fix run of issue #1141 (PR #1184) started the suite in the background;
  it was "stopped at the background time limit (over 20 min) with no
  result", and the head was pushed without the stage's own run.
- The implement run of issue #546 lost its first whole run (18:46:05 to
  about 19:06 UTC) the same way and made a second (19:06:12 to 19:28:45).
- Spec 263 section 1: "Full-run tool calls cluster at 10.0 min, the limit."

What the spec stage read on 2026-12-25 in the harness the scheduler runs
(Claude Code 2.1.352, its Bash tool's description and the text of its
binary):

- A foreground command's `timeout` is 120000 ms by default and at most
  600000 ms. A background command's is 600000 ms by default and at most
  7200000 ms.
- "The user can raise the longest `timeout` allowed with
  BASH_MAX_TIMEOUT_MS in Claude Code's environment or settings; exporting it
  in a shell command has no effect."
- A foreground command that reaches its `timeout` "was moved to the
  background", where the background limit then ends it.

The adapter sets no such variable (`tools/scheduler/src/adapters/claude.ts`
sets `CI` and `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS`, and the runner adds
`PANELATOR_STAGE_DEADLINE`), and neither prompt names a limit. So a stage
that follows its prompt loses the run, or half an hour, or pushes without
it.

This spec takes both directions the issue names, because each covers what
the other cannot *(agent's call)*:

1. The Claude adapter sets `BASH_MAX_TIMEOUT_MS` to the run's whole time, so
   the harness allows a command a limit as long as the stage itself has
   (AC-1). This alone changes nothing a stage does: the default stays two
   minutes, and the stage has to ask for the longer limit.
2. The implement and fix prompts gain one paragraph that says which limit to
   give the call, how to keep the output, what to do when the harness puts
   the command in the background, and that a run a limit ended is reported
   as stopped (AC-2). `AGENTS.md` gains the same rule in short, for a
   session the scheduler did not start (AC-3).

The default limit stays as it is: a quick command that hangs still ends
after two minutes. The stage's time bounds, `pnpm test:affected`, the suite
and the queue of spec 460 are unchanged.

## 2. Out of scope

- Making the whole run shorter, or stopping concurrent suites slowing each
  other: spec 278 and spec 460 (issue #1272).
- The stages' `bounds:` lines and the 15 minutes the paragraph **Time and
  waiting.** keeps before the deadline. Spec 245 AC-8's paragraph stays
  word for word; AC-2's paragraph is written to agree with it.
- `BASH_DEFAULT_TIMEOUT_MS`, the harness's default limit: it is not set.
- The pi adapter (`tools/scheduler/src/adapters/pi.ts`) and the fake
  adapter. Every measurement above is of a Claude run. AC-2's paragraph
  names the Claude limits as Claude Code's and gives the rule (an explicit
  limit, the output in a file, one run, reported as stopped when stopped) in
  words that hold for another harness.
- The spec, design and other stage prompts. They run `pnpm test:docs` or
  single files, which end within the default limit; `AGENTS.md` (AC-3)
  covers a whole run they would make.
- Spec 278 AC-8 and spec 460's verification, which ask their own builds for
  one whole run "in the foreground". Both are built (issues #545 and #1272
  are closed), the instructions were carried out once, and nothing reads
  them again, so they get no mark.
- Whether the harness lets a foreground command run to a raised limit, or
  moves it to the background at ten minutes all the same. The spec stage
  could not observe a run under the raised limit, since its own run was
  started without it. AC-2's paragraph is right in both cases: it says what
  to do when the command is moved.

## 3. Acceptance criteria

- AC-1. **The Claude adapter raises the longest command limit to the run's
  whole time.** Given any Claude stage run, when `buildCommand` of
  `tools/scheduler/src/adapters/claude.ts` builds its command, then its
  `env` has `BASH_MAX_TIMEOUT_MS` equal to `String(timeout_min × 60000)` of
  the run's bounds: `"5400000"` for `timeout_min: 90`, `"120000"` for
  `timeout_min: 2`. `CI` and `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` are as
  on `main`. The probe command (`probeCommand`) keeps `env: { CI: "true" }`.
  `BASH_DEFAULT_TIMEOUT_MS` is in no command's environment. The runner is
  unchanged: `command.txt` lists the new key because it lists every key of
  the command's environment (spec 245 AC-7).

- AC-2. **The implement and fix prompts say how to run a command that
  outlasts the default limit.** Given `agents/stages/implement.md` and
  `agents/stages/fix.md`, then each has this paragraph, whitespace aside
  word for word, directly after the paragraph **Time and waiting.** and
  before the paragraph that begins "**Board runs that outlast the run.**
  When":

  > **The whole run and the command limit.** In the mode `full`,
  > `pnpm test:affected` takes 15 to 30 minutes on the pipeline host, and
  > longer while it waits in the queue behind another worktree's whole run.
  > The harness ends a command at its time limit: in Claude Code after 2
  > minutes by default, and at most after the milliseconds in
  > `BASH_MAX_TIMEOUT_MS`, which the scheduler sets to this run's whole
  > time. So give the call that runs `pnpm test:affected` an explicit
  > `timeout`, whatever mode you expect: the time from now to 15 minutes
  > before the deadline, in milliseconds
  > `$(( ($(date -u -d "$PANELATOR_STAGE_DEADLINE" +%s) - $(date -u +%s) - 900) * 1000 ))`,
  > and never more than `BASH_MAX_TIMEOUT_MS`. Run it as
  > `set -o pipefail; pnpm test:affected 2>&1 | tee "$log"`, with `log` a
  > file from `mktemp` that you remove before you finish, so that a command
  > the harness ends still leaves what the suite printed. When the harness
  > refuses that limit, or moves the command to the background, let that one
  > run go on there (when you must start it there yourself, with
  > `run_in_background` and the same explicit `timeout`), and wait for it
  > inside your turn with a foreground call that returns when the run has
  > ended, itself under the limit above. Do not start a second whole run
  > while one is running: whole runs queue, one at a time on the host. A run
  > that a limit ended has no result. Do not report it as passed: say in the
  > pull request's description that it was stopped, after how long, and
  > quote the last lines of the log; run it again only when the time to 15
  > minutes before the deadline still holds a whole run, and otherwise say
  > that the head was pushed without the stage's own run. As **Time and
  > waiting.** says, stop the run, if it is still going, before you write
  > your result.

  The sentences of both files that ask for `pnpm test:affected` "once, in
  the foreground" (spec 263 AC-13) and the paragraph **Time and waiting.**
  (spec 245 AC-8) stay word for word. "In the foreground" now means the
  foreground call with the explicit limit; the background is where the
  harness puts the command, not where the stage chooses to start it while
  the harness accepts the limit. No other line of either file changes;
  their `bounds:` lines are as on `main`.

- AC-3. **`AGENTS.md`.** Given `AGENTS.md`, then a new paragraph follows
  directly the paragraph that begins "A diff that is not documentation only
  runs `pnpm test:affected`" (spec 263 AC-12, which stays word for word),
  before the paragraph that begins "The repository's rules for who decides
  what". It reads, whitespace aside word for word:

  > A whole run takes 15 to 30 minutes on the pipeline host, longer than an
  > agent harness lets a command run by default (Claude Code: 2 minutes, and
  > at most the milliseconds in `BASH_MAX_TIMEOUT_MS` of the harness's
  > environment or settings, which the scheduler sets to a pipeline stage's
  > whole time). Give the command an explicit time limit that holds it and
  > write its output to a file as well. When the harness moves it to the
  > background, let that one run go on, wait for it and start no second one.
  > A run that a limit ended has no result: report it as stopped, never as
  > passed. The implement and fix prompts give the steps under **The whole
  > run and the command limit.**

  Nothing else in `AGENTS.md` changes: the `pnpm test` rule of its first
  paragraph, the documentation-only paragraph and every section stay as on
  `main`.

- AC-4. **Tests pin all three.** Given the implementation branch, then:
  - `tools/scheduler/test/adapters-claude.test.ts`, in the test that builds
    the headless command, asserts `env.BASH_MAX_TIMEOUT_MS` for the run's
    own bounds and `"120000"` for `timeout_min: 2`, and that
    `"BASH_DEFAULT_TIMEOUT_MS" in env` is false. The probe-command test's
    `toEqual` is unchanged and still passes.
  - `tools/scheduler/test/stage-prompts-time.test.ts` gains, for each of
    `implement` and `fix`, a test named with "(spec 464 AC-2)". On the
    file's text with every run of whitespace made one space it asserts:
    that the text contains "**The whole run and the command limit.** In the
    mode `full`, `pnpm test:affected` takes 15 to 30 minutes on the pipeline
    host"; that the index of "**Time and waiting.**" is less than the index
    of "**The whole run and the command limit.** In" and that index less
    than the index of "**Board runs that outlast the run.** When"; and that
    the paragraph (the text from its title to "**Board runs that outlast the
    run.** When") contains each of: "give the call that runs
    `pnpm test:affected` an explicit `timeout`",
    `` `$(( ($(date -u -d "$PANELATOR_STAGE_DEADLINE" +%s) - $(date -u +%s) - 900) * 1000 ))` ``,
    "never more than `BASH_MAX_TIMEOUT_MS`",
    `` `set -o pipefail; pnpm test:affected 2>&1 | tee "$log"` ``,
    "Do not start a second whole run while one is running", "A run that a
    limit ended has no result. Do not report it as passed" and "stop the
    run, if it is still going, before you write your result". The file's
    existing tests are unchanged and pass.
  - `tools/test-affected/test/wiring.test.ts` gains a test named with
    "(spec 464 AC-3)" that asserts, on `AGENTS.md` with whitespace
    normalized as the file's `norm` does, that it contains AC-3's paragraph
    whole, and that the paragraph starts after the end of the file's
    `PARAGRAPH` and before "The repository's rules for who decides what".
    The constant `PARAGRAPH` and the file's existing tests are unchanged and
    pass.

- AC-5. **Nothing else changes.** Given the implementation pull request,
  then its changed files are `tools/scheduler/src/adapters/claude.ts`,
  `agents/stages/implement.md`, `agents/stages/fix.md`, `AGENTS.md`, the
  three test files of AC-4, and no other. No stage's `bounds:`, no
  `package.json`, no `vitest.config.*`, no workflow and nothing under
  `tools/test-affected/src/` is in the diff. The change adds no persistent
  data store: the log of AC-2 is a temporary file the stage removes.

## 4. Interfaces and files

The implementation changes these files and no other. The first six are
sensitive paths (under tools/scheduler/ and agents/, and the root file
AGENTS.md); each is named here so the scope gate admits it.

- `tools/scheduler/src/adapters/claude.ts`: `buildCommand` adds
  `BASH_MAX_TIMEOUT_MS` to the command's `env` (AC-1).
- `tools/scheduler/test/adapters-claude.test.ts`: the assertions of AC-4's
  first bullet.
- `agents/stages/implement.md` and `agents/stages/fix.md`: the paragraph of
  AC-2.
- `tools/scheduler/test/stage-prompts-time.test.ts`: the tests of AC-4's
  second bullet.
- `AGENTS.md`: the paragraph of AC-3.
- `tools/test-affected/test/wiring.test.ts`: the test of AC-4's third
  bullet.

Tests that pin what changes, from a search of every test file for the
changed files' names, for "spec 263" and "spec 245", and for the literals
"in the foreground", `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` and
`PANELATOR_STAGE_DEADLINE`: the three test files above each gain assertions,
and no existing assertion becomes false. The test of spec 245 AC-7 in the
scheduler's run test asserts only that the run's command record contains
`PANELATOR_STAGE_DEADLINE`, and the tests of spec 263 AC-16 and spec 406
AC-10 read text this spec leaves word for word, so those need no change.

No interface changes: the `env` of the command an adapter builds already
carries the adapter's variables to the spawned process.

## 5. Verification

- `pnpm test` carries AC-1 to AC-4 through the three test files of AC-4,
  which CI's required `test` check runs. Before the change, read against
  `main`: the new assertions on `env.BASH_MAX_TIMEOUT_MS` fail because the
  key is absent, and the new tests of the second and third bullets fail at
  their first `toContain`, because neither prompt nor `AGENTS.md` holds the
  title "The whole run and the command limit." The existing tests of the
  three files pass before and after.
- The implement stage runs the three test files while it works, and at the
  end `pnpm test:affected` once. The mode is `full`, because the diff
  changes the root file `AGENTS.md`. Its own session was started by the
  scheduler from `main`, so its harness still has the ten-minute foreground
  maximum: it follows AC-2's paragraph for a command the harness moves to
  the background (an explicit background limit, the output in a file, one
  run, waited for inside the turn, stopped before the result). The pull
  request's description gives the mode, the limit it set, the lines of the
  log that hold `Test Files`, `Tests` and `Duration`, or says that the run
  was stopped and after how long. The review reads that report as a claim;
  no criterion rests on it.
- The review reads, at the pull request's head: that the paragraphs in both
  prompts and in `AGENTS.md` are AC-2's and AC-3's word for word and in the
  places those criteria give; that the sentences of spec 263 AC-12 and
  AC-13 and the paragraph of spec 245 AC-8 are unchanged; and, on the list
  of changed files it is handed, AC-5.
- After the merge the scheduler restarts itself (the diff changes
  tools/scheduler/ and agents/). Whether a stage's whole run then ends in
  one foreground call is seen in later runs' transcripts; it is no
  criterion of this spec (section 2, last bullet).

## 6. Open decisions

None.
