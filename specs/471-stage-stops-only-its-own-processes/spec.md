# 471. A stage stops only its own processes: a rule in the prompts and `AGENTS.md`, and a command that reads the stage's own scope

Status: written 2026-12-25 from the delivery-system design for issue #1338;
specs derived from that design need no maintainer approval (design section
11). It marks no landed spec: the paragraph **Time and waiting.** of
[245-timed-out-run-recorded-and-not-held](../245-timed-out-run-recorded-and-not-held/spec.md)
AC-8 and the paragraph **The whole run and the command limit.** of
[464-whole-run-fits-the-command-limit](../464-whole-run-fits-the-command-limit/spec.md)
stay word for word, and this spec adds a paragraph beside them. Not a
correction of a landed spec (spec 200): no landed criterion says how a
stage finds the processes it is told to stop.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain runs with no human stop, so a stage's failure must have
its cause in its own work) and section 10 ("Small work skips layers": a
tooling spec hangs directly off a top design);
[003-stage-scope-runtime-max](../003-stage-scope-runtime-max/spec.md) (a
stage runs in its own systemd scope);
[245-timed-out-run-recorded-and-not-held](../245-timed-out-run-recorded-and-not-held/spec.md)
AC-8 ("Stop every background process you started");
[460-one-whole-suite-per-host](../460-one-whole-suite-per-host/spec.md)
(several worktrees' runs share the host);
[467-web-check-limit-stops-its-processes](../467-web-check-limit-stops-its-processes/spec.md)
(a check that reaches its limit stops its own process tree).

## 1. Goal

All stages run on one host as one user. The implement and fix prompts say
"Stop every background process you started" and do not say how to find
them. On 2026-12-17 two runs of issue 1220 used `pkill -f vitest` (and
`pkill -f test-affected`) to end their own hung test run while implement
runs of other issues were active. A match by name reaches every worktree's
processes, so another stage can see its run fail with no cause in its own
diff and spend a fix round on it. The second run's own shell exited 144
right after: the shell that carries the pattern on its command line matches
it too.

A stage has an exact identity for "the processes I started": the scheduler
starts each stage in its own systemd scope, `panelator-stage-<run id>.scope`
(`tools/scheduler/src/runner/run.ts`, with `scope: true` in
`agents/scheduler.yaml`), and every process the stage starts stays in that
scope's cgroup, whatever its working directory and whoever its parent
becomes. This spec uses it:

1. a small command lists, and stops, the processes of the stage's own scope
   and nothing else, never the shell that ran it or the harness above it;
2. the prompts of the four stages that have a shell (spec, design,
   implement, fix) and `AGENTS.md` say never to stop a process by a match on
   a name or a command line, and name the pid, the harness's own handle and
   that command as the ways to stop one.

*(agent's call)* The issue's second fix names the working directory as the
mark of a stage's processes. The scope is used instead, for two reasons
found by reading. A test run's children often work in a temporary directory
(the suite's `panelator-test-*` roots), so a match on the worktree misses
exactly the leftovers of a hung run. And in the checkout the scheduler runs
from, a match on the working directory would select the scheduler itself.
The issue's first fix also allows "a command line that names your own
worktree"; the rule does not, because `pkill -f <worktree>` matches the
shell that carries the path, as `pkill -f vitest` did.

## 2. Out of scope

- A process namespace, a sandbox or separate users for stages.
- A harness hook that refuses `pkill` or `killall` in a stage's shell. If
  the rule and the command prove not to be enough, that is a later issue.
- Containers: a stage that stops containers is issue #1235.
- `tools/scheduler/src/runner/process.ts` and how the scheduler ends a
  stage: the scheduler already signals the stage's process group and stops
  its unit, and neither changes.
- The words of **Time and waiting.** and of **The whole run and the command
  limit.** in the implement and fix prompts.
- A session outside a stage's scope (an interactive session, a host with
  `scope: false`): the command refuses there (AC-5) and the rule's first
  part, stop by pid, is what holds.
- The plan, review, question-check and no-change-check prompts and the
  standing agents: they have no shell.
- Persistent data stores: the command writes no file and this spec adds,
  moves and reclassifies no store.

## 3. Acceptance criteria

The command is `tools/scheduler/src/runner/own-processes.ts`, run as
`node tools/scheduler/src/runner/own-processes.ts <list|stop> [<text>]`. It
exports its parts so the tests can drive them without signalling anything
real: a function that selects from a process table (AC-1 to AC-4), a reader
of `/proc`, and `main(args, deps)`, whose `deps` supply the table reader,
the own pid, the own cgroup path, the signal sender, the waiting and the
output, each defaulting to the real one (the pattern of
`tools/scheduler/src/host-check/rustc-faults.ts`). It starts no process and
no shell.

AC-1. **A process belongs to the stage's scope by its cgroup.**
Given a process table whose entries each give a pid, the parent's pid, the
state letter, the cgroup path (the path of the `0::` line of
`/proc/<pid>/cgroup`) and the command line (the bytes of
`/proc/<pid>/cmdline` with each NUL as a space), and given the command's own
cgroup path, which contains a segment that matches
`panelator-stage-<anything but "/">.scope`,
When the selection runs,
Then the scope's path is the own path up to and including that segment, and
a process is a candidate exactly when its cgroup path equals the scope's
path or starts with the scope's path followed by `/`. A process in
`.../panelator-stage-12-implement-1-X.scope` is no candidate for a command
in `.../panelator-stage-1-implement-1-X.scope` or in
`.../panelator-stage-12-implement-1-XY.scope`; a process whose entry has no
`0::` line is no candidate.

AC-2. **The command's own line of ancestors is never selected.**
Given the candidates of AC-1,
When the selection runs with the command's own pid,
Then it leaves out the own pid and every ancestor of it (the parent, the
parent's parent, and so on, until a pid that is 0, 1 or not in the table),
whatever their command lines hold. So the shell that ran the command, the
harness and the scheduler are never listed and never signalled, also when
the text of AC-4 is on their command line.

AC-3. **A zombie is not a process to stop.**
Given a candidate whose state letter is `Z`,
When the selection runs,
Then it is left out, in `list`, in `stop` and in the count of what remains
(AC-7): it has ended and waits only for its parent.

AC-4. **A text narrows the selection.**
Given a second argument `<text>`,
When the selection runs,
Then only the candidates whose command line contains `<text>` as a plain
substring, case-sensitive, remain (no regular expression, no glob). Without
it every candidate left by AC-2 and AC-3 remains. More than two arguments,
an empty `<text>`, or a first argument other than `list` and `stop`, ends
the command with exit 2 and a usage line on standard error, and nothing is
signalled.

AC-5. **Outside a stage's scope the command does nothing.**
Given an own cgroup path with no segment that matches
`panelator-stage-<anything but "/">.scope`, or a `/proc/self/cgroup` that
cannot be read or has no `0::` line,
When `list` or `stop` runs,
Then nothing is listed and nothing is signalled, the exit is 2, and standard
error says that the command works only inside a pipeline stage's scope and
that, outside one, a process is stopped by its pid or its process group.

AC-6. **`list` shows what `stop` would signal.**
Given a selection,
When `list` runs,
Then standard output holds one line for each selected process, in ascending
order of pid: the pid, a tab, and the command line cut to 200 characters. It
signals nothing and exits 0, also when the selection is empty (it then
prints a line saying that the scope holds no other process, or none whose
command line contains the text).

AC-7. **`stop` ends the selection and says what is left.**
Given a selection,
When `stop` runs,
Then:

1. it sends `SIGTERM` to each selected pid, by pid and never to a process
   group, and prints each pid with its command line as in AC-6;
2. it waits until a fresh read of the table selects nothing, for at most 5
   seconds;
3. when processes are still selected, it sends `SIGKILL` to each process the
   fresh read selects (the same rule, so a process that a selected one
   started meanwhile is included), prints them, and waits again for at most
   5 seconds;
4. it exits 0 when the last read selects nothing, and 1 otherwise, with the
   remaining pids on standard error.

A pid that is gone when its signal is sent (`ESRCH`) is passed over. An
empty selection sends nothing, prints the line of AC-6 and exits 0.

AC-8. **The reader of `/proc` survives what a live host does.**
Given the real reader,
When it reads `/proc`,
Then it returns an entry for each numeric directory it could read in full
and skips one that vanished or could not be read while it was read; it takes
the parent's pid and the state from `/proc/<pid>/stat` after the last `)`,
so a program name that holds spaces or parentheses does not shift them; and
the entry of the reading process gives its own pid, its real parent's pid
and a command line that holds its `argv`. On a host with no `/proc` the
command ends as in AC-5.

AC-9. **The four prompts carry the rule.**
Given `agents/stages/spec.md`, `agents/stages/design.md`,
`agents/stages/implement.md` and `agents/stages/fix.md`,
When the implementation is done,
Then each holds this paragraph, once, word for word apart from line
wrapping:

> **Stopping processes.** Every stage runs on this host as the same user,
> so a signal sent by a program's name reaches the runs of other
> worktrees. Never stop a process by a match on a name or a command line:
> no `pkill`, `killall` or `pgrep` piped to `kill`, also not with your
> worktree's path as the pattern, because the match takes in the shell that
> carries the pattern (`pkill -f vitest` has ended a run's own shell and
> can end another issue's test run). Stop a background command through the
> harness's own handle for it, or by the pid you recorded when you started
> it (`$!`). For what a hung or ended command left behind, run
> `node tools/scheduler/src/runner/own-processes.ts list` to see every
> process of this run other than your own shell and the harness above it,
> and `node tools/scheduler/src/runner/own-processes.ts stop <text>` to
> stop those whose command line contains `<text>` (`stop` alone stops all
> of them). It signals only processes in this run's own systemd scope.
> When the file is not in your worktree (a branch older than it), stop by
> pid only.

In `implement.md` and `fix.md` it stands between the paragraph **Time and
waiting.** and the paragraph **The whole run and the command limit.**, both
of which stay as they are. In `spec.md` and `design.md` it stands directly
before the paragraph **Branch.**

AC-10. **`AGENTS.md` carries the rule for every session with a shell.**
Given `AGENTS.md`,
When the implementation is done,
Then it has a section `## Stopping processes`, placed directly after the section
`## A compiler that dies with a signal` and before the section
`## Manual work beside the scheduler` (so `## Persistent data stores` stays
the last section), that says: it applies to every
session with a shell; all stages and manual sessions run on one host as one
user, and two runs of issue 1220 used `pkill -f vitest` on 2026-12-17 (the
record is issue #1338); a process is never stopped by a match on a name or
a command line (`pkill`, `killall`, `pgrep` piped to `kill`), the worktree's
path as the pattern included, and why (the match reaches other worktrees
and the shell that carries the pattern); a process is stopped by the pid or
the process group the session started, or through the harness's handle of a
background command; inside a pipeline stage,
`node tools/scheduler/src/runner/own-processes.ts list` and `stop [<text>]`
show and stop the processes of the stage's own scope; and outside a stage
that command refuses, so a manual session stops by pid. Nothing else in
`AGENTS.md` changes; in particular every sentence about `pnpm test`,
`pnpm test:affected` and `pnpm test:docs` stays as it is.

## 4. Interfaces and files

The implementation adds or changes:

- `tools/scheduler/src/runner/own-processes.ts` (new): the command of AC-1
  to AC-8.
- `tools/scheduler/test/own-processes.test.ts` (new): the tests of section
  5. Helpers or fixtures it needs lie under `tools/scheduler/test/`.
- `tools/scheduler/test/stage-prompts-time.test.ts`: may gain the
  assertions of AC-9 for the implement and fix prompts, when the plan puts
  them beside the existing ones on **Time and waiting.**; its existing
  assertions stay true, since the paragraphs they read do not change.
- `agents/stages/spec.md`, `agents/stages/design.md`,
  `agents/stages/implement.md`, `agents/stages/fix.md`: the paragraph of
  AC-9.
- `AGENTS.md`: the section of AC-10.

All of these are sensitive paths (the scheduler's tools, the agents'
directory and the root instructions file), so the implementation gets the
security review as well as the ordinary one.

Read and not changed: tools/scheduler/src/runner/process.ts and
tools/scheduler/src/runner/run.ts (where the scope's unit name is formed),
agents/scheduler.yaml, and tools/recovery/, since the command keeps no
state.

The tests that pin the changed files were searched for (the prompts'
paragraph titles and the sentence "Stop every background process you
started" in every test file of the repository, and `AGENTS.md` in the
tests of every package under tools/ and of web/). The hits are assertions that a text is
contained: tools/scheduler/test/stage-prompts-time.test.ts for the two
prompts, and the tests of profiles, workspace-config and rustc-faults under
tools/scheduler/test/ for `AGENTS.md`, `tools/test-affected/test/wiring.test.ts`
(it reads paragraphs of `AGENTS.md` by content) and
`tools/recovery/test/governance.test.ts` ("AGENTS.md ends with the section"
requires the last `## ` heading to be `## Persistent data stores`). None
becomes false, because this spec only adds text and AC-10 places the new
section before `## Manual work beside the scheduler`, not at the end; no test
needs a changed assertion.

## 5. Verification

Tests that `pnpm test` runs, in
`tools/scheduler/test/own-processes.test.ts` unless section 4 says
otherwise. No test may run the real `stop` against the host's real process
table with the test's real cgroup: the suite itself runs inside a stage's
scope on the pipeline host, and such a call would signal the suite's own
workers.

1. Selection (AC-1 to AC-4), on tables written in the test: the scope
   prefix cases of AC-1 (a sibling scope whose name extends the own name at
   either end, a nested cgroup under the own scope, an entry with no cgroup
   path); the own pid and a three-step line of ancestors left out while a
   sibling of the own pid stays in (AC-2), also with the text on an
   ancestor's command line; a zombie left out (AC-3); the text as a plain
   substring, with a text that would be a regular expression (`a.c`) not
   matching `abc` (AC-4).
2. `main` with every dependency injected (AC-4 to AC-7): the usage errors
   and the refusal outside a scope exit 2 and call the signal sender zero
   times; `list` prints the lines of AC-6 in pid order and signals nothing;
   `stop` on a table whose processes go at `SIGTERM` sends no `SIGKILL` and
   exits 0; `stop` on a table where one process stays until `SIGKILL`, and
   one new child of a selected process appears after the first read, sends
   `SIGKILL` to both and exits 0; `stop` on a table where a process never
   goes exits 1 and names its pid; a signal sender that throws `ESRCH` does
   not fail the command.
3. Real signals, confined (AC-7): the test starts two children of its own,
   and runs `main` with the real signal sender and a table reader that
   wraps the real one and reports one made-up cgroup path, under a scope
   name the test invents, for the own process and the first child only. The
   first child ends by `SIGTERM`, the second is still running afterwards,
   and the test then ends the second itself by its pid.
4. The real reader (AC-8), where `/proc` exists: the entry of the test's own
   process has the test's pid, its parent's pid and a command line; and a
   parse of a `stat` line whose program name is `a b) (c` gives the right
   parent and state.
5. The prompts (AC-9): for each of the four files, with runs of whitespace
   read as one space, the paragraph of AC-9 is contained once; in
   `implement.md` and `fix.md` its position lies after the start of **Time
   and waiting.** and before the start of **The whole run and the command
   limit.**; in `spec.md` and `design.md` it lies before **Branch.**
6. `AGENTS.md` (AC-10): the heading `## Stopping processes` is there once,
   directly after the heading `## A compiler that dies with a signal` and
   before `## Manual work beside the scheduler`, so the last `## ` heading of
   `AGENTS.md` is still `## Persistent data stores`, and the
   section (the text from its heading to the next `## ` heading) contains
   `pkill`, `killall`,
   `node tools/scheduler/src/runner/own-processes.ts`, `#1338` and the words
   "every session with a shell".

For the implement stage, once, after the command exists: run
`node tools/scheduler/src/runner/own-processes.ts list` in its own run and
quote the output in the pull request's description. It signals nothing. The
review reads that report as a claim; no criterion rests on it.

For the review, by reading: the paragraphs **Time and waiting.** and **The
whole run and the command limit.** are unchanged in the diff of
`implement.md` and `fix.md`; the diff of `AGENTS.md` only adds the section
of AC-10; the command starts no process and no shell and sends signals only
by pid; and the list of changed files holds no path outside section 4, apart
from what the plan's scope always allows.

## 6. Open decisions

None.
