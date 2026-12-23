# 409. A stage builds in its worktree, and the sweep removes Cargo output left in the temporary directory

Status: written 2026-12-23 from the delivery-system design for issue #1596;
specs derived from that design need no maintainer approval (design section 11).
Amends [064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
section 2, AC-3 and AC-4 (all three marked; spec 064 is built).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (infra health is woken by alarms and judges their cause; spec 064
put the sweep that acts before it into the scheduler's loop) and section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design);
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
section 2, AC-3 and AC-4, whose closed list of what the sweep removes gains one
entry here;
[323-disk-sweep-names-what-holds-the-bytes](../323-disk-sweep-names-what-holds-the-bytes/spec.md)
AC-8, whose `lastBuilt` this spec uses to judge when a Cargo output was last
written; and
[362-build-space-admission](../362-build-space-admission/spec.md) section 2,
which left the temporary directory's volume out of scope.

## 1. Goal

On 2026-12-21 the implement stage of issue #912 set
`CARGO_TARGET_DIR=/tmp/panelator-912-target` to get round low disk headroom.
The directory grew to 6.57 GiB. On the scheduler's host the temporary directory
is a tmpfs, so those bytes are memory. Nothing removed the directory when the
stage ended, and it was still there on 2026-12-23 (issue #1596). The override
also broke that stage's own checks: `sdk/rust/build-widgets.sh` copies from
`target/` in the worktree, so `web/checks.test.ts` failed.

The gap has two parts.

- **No rule.** The repository's design keeps build output in the worktree: the
  sweep reclaims it per worktree (spec 323 AC-8), spec 362 counts space there,
  and the scheduler gives a stage no `CARGO_TARGET_DIR`
  (`tools/scheduler/test/credentials.test.ts` asserts it). No text a stage reads
  says so, and none says that a stage removes the temporary files it creates.
- **No removal.** On the temporary directory the sweep lists only names that
  start with `panelator-test-` (`staleLeftovers` in
  `tools/scheduler/src/service/sweep.ts`). A Cargo output there is named among
  the volume's largest holders, and stays until the host restarts.

### The fix

1. `AGENTS.md`, which every session reads, gains a section that says: build
   output stays in the worktree, low disk space is no reason to build elsewhere,
   and a session removes what it created outside its worktree (AC-1).
2. The sweep's closed list gains one entry on the temporary directory's volume:
   a directory at the top of the temporary directory that carries Cargo's two
   marks, belongs to the scheduler's user, and has not been written to for the
   sweep's age (AC-2 to AC-4).

### Why the sweep goes by Cargo's marks *(agent's call)*

Spec 064 limits the sweep to "a closed list of things the system created and
can recreate", and its section 2 leaves alone everything in the temporary
directory that the system did not create. A stage's Cargo output in the
temporary directory is something the system created, but nothing records which
directories a stage made. Three ways to recognise one were weighed.

- **By name** (a prefix such as `panelator-`). The stage of issue #912 chose its
  directory's name itself. The next stage that breaks the rule of AC-1 may
  choose any other name, so a list by name misses the case it is for.
- **By giving each run its own temporary directory**, removed when the run
  ends. That moves the test suite's roots, the harness's own files and every
  tool that reads `TMPDIR`, and it still misses a stage that writes a literal
  `/tmp/...` path, as the stage of issue #912 did.
- **By Cargo's own marks**, which this spec takes. Cargo writes `CACHEDIR.TAG`
  and `.rustc_info.json` at the top of every output directory (both are in
  `/tmp/panelator-912-target`). The first is the standard tag for a directory
  whose content can be regenerated, so removing such a directory costs a
  rebuild and nothing else. The check reads two names and no file's content,
  which keeps spec 064's rule that the sweep reads no file contents.

The marks say what the directory is, not who made it. On the scheduler's host a
stage runs as the scheduler's user, and so does the maintainer's own shell, so a
Cargo output that the maintainer put at the top of the temporary directory by
hand is removed too, once nothing has written to it for the age. That is the
one case in which the sweep removes something the system did not create. It is
accepted because the cost is one rebuild, the directory is emptied at every
restart anyway, and the other choice leaves gigabytes of memory held until
someone removes them by hand. Spec 064 section 2 is marked for it, and
`AGENTS.md` says it where manual work beside the scheduler is described (AC-1).
The choice is cheap to reverse (one condition in `staleLeftovers`), so it needs
no ADR (design section 3, item 2).

The directory must belong to the scheduler's user because the scheduler cannot
remove another user's directory from a sticky temporary directory: listing one
would make every `sweep_volume` fail on it, once an hour.

### When the output counts as unused

The age is the sweep's own: `STALE_MS` (2 hours) on the hourly sweep and
`URGENT_STALE_MS` (15 minutes) on the urgent one, measured from the last write
that `lastBuilt` finds. The longest stage runs 90 minutes (the implement
stage's `timeout_min`), so an output not written for 2 hours belongs to no
running stage. On the urgent sweep a running stage that last built more than
15 minutes ago can lose its output. The urgent sweep runs only when the volume
is under the sweep floors, where the other outcome is that every launch is
refused, and the stage's loss is a rebuild of output it was told not to put
there.

### The directory that exists now

`/tmp/panelator-912-target` carries both marks, belongs to the scheduler's user
and was last written on 2026-12-21. The first hourly sweep after this spec's
implementation is running removes it, so the issue's host action is not needed.
No criterion rests on that: it happens on the host, where no stage can observe
it.

## 2. Out of scope

- Host-wide configuration a stage leaves behind, such as `~/.cargo/config.toml`.
  That is open issue #1430. The section of AC-1 says nothing about it.
- Giving a run its own temporary directory, moving the harness's temporary
  directory, or setting `TMPDIR`, `CARGO_TARGET_DIR` or `CARGO_BUILD_BUILD_DIR`
  for a stage. The scheduler's environment for a stage stays as it is.
- Any other leftover in the temporary directory: a directory without both of
  Cargo's marks, a Cargo output below the top level (a `target/` inside a
  checkout a stage copied there), another tool's build output. The volume's
  holders name the largest of them, as before, and the rule of AC-1 is what
  keeps a stage from leaving them.
- The sweep's report and alarm, and the infra health agent's prompt. A holder
  keeps the fields it has. An alarm is raised only after the urgent sweep, which
  has by then removed every Cargo output not written for 15 minutes, so a
  holder of this kind that an alarm names is one a build is writing to.
- The sweep's floors, ages and interval, and everything the sweep lists on the
  state root.
- Counting the temporary directory's volume in the admission of spec 362.
- The stage prompts under agents/stages/ and the profiles. `AGENTS.md` reaches
  every session, the interactive one included, so the rule is written once.

## 3. Acceptance criteria

- AC-1. **The rule, in `AGENTS.md`.** Given `AGENTS.md` on the implementation
  PR's head, then it has a section headed `## Build output and temporary files`,
  placed between the section `## Physical rig and carrier` and the section
  `## Manual work beside the scheduler`, with this text (line breaks free):

  > This section applies to every session with a shell.
  >
  > - Build output stays in the worktree. Never point a build at a directory
  >   outside it: no `CARGO_TARGET_DIR`, `CARGO_BUILD_BUILD_DIR`, `--target-dir`
  >   or Cargo `build.target-dir` setting that names a path outside the worktree,
  >   and the same for every other build tool. The scheduler counts and reclaims
  >   build output per worktree (specs 323 and 362), scripts such as
  >   `sdk/rust/build-widgets.sh` read `target/` in the worktree, and on the
  >   scheduler's host the temporary directory is memory.
  > - Low disk space is no reason to build elsewhere. The scheduler starts a
  >   stage that builds only when its volume has room (spec 362). When a build
  >   still fails for lack of space, stop building and report it; a pipeline
  >   stage records it in `findings`.
  > - Remove what you create outside the worktree before the session ends, also
  >   when the work failed: a temporary file or directory (from `mktemp`, or
  >   anywhere under `/tmp` or `$TMPDIR`) is yours to delete. The test suite
  >   removes its own `panelator-test-*` roots.

  And the section `## Manual work beside the scheduler` gains, as the last
  bullet of its first list (after the bullet on a manual merge that changes
  `tools/scheduler/` or `agents/`), this bullet:

  > - The scheduler's disk sweep removes a Cargo output directory at the top of
  >   the temporary directory once nothing has written to it for two hours (15
  >   minutes when the volume is low), whoever made it (spec 409). Keep a build
  >   you want out of there.

  Every other line of `AGENTS.md` stays as it is. Test, in
  `tools/scheduler/test/profiles.test.ts`: with white space collapsed, the text
  of `AGENTS.md` from the heading `## Build output and temporary files` to the
  next line that starts with `## ` contains each of these seven:
  `every session with a shell`, `CARGO_TARGET_DIR`, `CARGO_BUILD_BUILD_DIR`,
  `--target-dir`, `outside the worktree`,
  `Low disk space is no reason to build elsewhere` and
  `before the session ends`. That heading comes before the heading
  `## Manual work beside the scheduler`, and the text after that second heading
  contains
  `removes a Cargo output directory at the top of the temporary directory`.
  The new text holds neither the words `without a shell` nor the words
  ``run `pnpm test` ``, so the tests of spec 046 AC-2 and AC-3 in that file read
  the sentences they read before.

- AC-2. **What the sweep lists on the temporary directory.** `Leftover.kind`
  in `tools/scheduler/src/service/sweep.ts` gains the value
  `"temp-build-output"`. Given a volume equal to `tempDir(paths)`, then
  `staleLeftovers(volume, age, deps)` lists, beside the test roots it lists
  today, one `{ kind: "temp-build-output", name, path }` for each direct entry
  `name` of the volume for which all of these hold:

  1. the name does not start with `TEST_ROOT_PREFIX` (such an entry is judged
     as a test root, as today, and is never listed twice);
  2. `lstat` of the entry says it is a directory (a symbolic link is not);
  3. `lstat` of `CACHEDIR.TAG` and of `.rustc_info.json`, directly inside it,
     says each is a regular file;
  4. the entry's owner (`uid` of its `lstat`) is the scheduler's user. The
     scheduler's user is `deps.uid` when a caller gives one (`ListDeps` gains
     the optional field `uid?: number`, for tests) and `process.getuid()`
     otherwise. On a platform without `process.getuid` this condition is not
     judged;
  5. `lastBuilt(path)` is older than the age (`AGE_MS[age]`) at `deps.now()`.

  `path` is `join(volume, name)`. No file's content is read. An entry that
  cannot be read (an `lstat` or `readdir` that fails) is not listed and does
  not make the call throw. On the state root the function lists what it listed
  before.

  Tests, in `tools/scheduler/test/sweep.test.ts`, on a fixture temporary
  directory:

  - a directory `stage-out` holding the files `CACHEDIR.TAG` and
    `.rustc_info.json` and the directory `debug/deps`, all 180 minutes old, is
    listed at `stale` and at `urgent` with kind `temp-build-output`, name
    `stage-out` and its path;
  - the same directory with `debug/deps` 20 minutes old is listed at `urgent`
    and not at `stale`, and with `debug/deps` 5 minutes old at neither;
  - each of these, 180 minutes old, is listed at neither age: a directory
    holding only `CACHEDIR.TAG`; a directory holding only `.rustc_info.json`; a
    directory holding `.rustc_info.json` and a directory named `CACHEDIR.TAG`;
    a symbolic link to
    `stage-out`; a directory `copy` whose subdirectory `target` holds both
    marks; a regular file;
  - with `deps.uid` set to a number that is not the fixture's owner,
    `stage-out` is listed at neither age;
  - a directory whose name starts with `TEST_ROOT_PREFIX`, holding both marks,
    180 minutes old, is listed once, with kind `test-root`.

- AC-3. **`sweep_volume` removes it.** Given a `sweep_volume` action on the
  temporary directory's volume, when `staleLeftovers` lists an entry of kind
  `temp-build-output`, then `apply` in
  `tools/scheduler/src/actions/sweep-volume.ts` removes it as it removes a test
  root: its entries are counted into `freed_inodes`, `fs.rm` with `recursive`
  and `force` removes it, no patch is written, and its name is in the `removed`
  list of the result and of the `disk-sweep` line of the service log. The
  action returns `undo: null`. The routine and the urgent sweep of
  `sweepVolumes` need no change: they request the action for whatever
  `staleLeftovers` lists.

  The description of `sweep_volume` in `agents/actions.yaml` becomes: `Remove
  stale leftovers the system created on a checked volume: leaked test roots,
  orphaned worktrees, the Cargo build output of worktrees no chain is running
  in, and Cargo build output left at the top of the temporary directory.` Its
  level stays 1.

  The doc comment of `staleLeftovers` names the new entry and this spec.

- AC-4. **The sweep removes nothing else there.** Test, in
  `tools/scheduler/test/sweep.test.ts`: given a fixture temporary directory
  holding `stage-out` as in AC-2 (180 minutes old, with a file under
  `debug/deps`), a second marked directory `stage-live` whose `debug/deps` is
  5 minutes old, a directory `claude-1000` with entries, a directory `cache`
  holding only `CACHEDIR.TAG`, and a file `unrelated`, when a `sweep_volume`
  runs on it at the `stale` age, then the action's status is `applied`,
  `stage-out` is gone, the other four entries and what they hold are as before,
  no patch is written, and the `disk-sweep` line has `removed: ["stage-out"]`
  and a `freed_inodes` equal to the number of entries `stage-out` held, itself
  included. The existing tests of that file pass unchanged: none of their
  fixtures puts both marks in a direct entry of the temporary directory.

## 4. Interfaces and files

The implementation changes:

- `AGENTS.md`: the new section and the new bullet (AC-1).
- `tools/scheduler/src/service/sweep.ts`: the new kind of a `Leftover`, the
  optional `uid` of `ListDeps`, and `staleLeftovers` with its doc comment
  (AC-2, AC-3).
- `tools/scheduler/src/actions/sweep-volume.ts`: the new kind is removed as a
  test root is (AC-3).
- `agents/actions.yaml`: the description of `sweep_volume` (AC-3).
- `tools/scheduler/test/sweep.test.ts`: the tests of AC-2 and AC-4.
- `tools/scheduler/test/profiles.test.ts`: the test of AC-1.
- `tools/scheduler/test/`: a helper or fixture the tests above need, should the
  implementation put one in a file of its own.

All six files lie on sensitive paths (the scheduler's directory, the agents'
directory and the root instructions file), so the implementation PR gets the
security review as well as the ordinary one.

The tests that pin what changes were searched for: the tests that name spec
064 or spec 323, the tests that import the sweep module or the sweep action,
and the tests that read the root instructions file or the actions file. None
holds an assertion that this spec makes false. The sweep's tests keep passing
because no fixture of theirs carries both marks at the top of the temporary
directory, the tests of the root instructions file read sentences this spec
leaves alone (AC-1 says which words the new text avoids), and no test asserts
the description of `sweep_volume`. The two test files above gain tests and lose
none.

This spec's own PR writes the three marks on spec 064 and the bullet in the
parent's `## Children`. The implementation changes neither.

Unchanged: the infra health agent's prompt, the stage prompts, the profiles,
the scheduler's environment for a stage, `measure` and the sweep's report, the
test helper's prefix, and the script that builds the widgets.

## 5. Verification

- **Tests that `pnpm test` runs**, so CI's required `test` check carries them:
  the tests of AC-1 in `tools/scheduler/test/profiles.test.ts` and of AC-2 and
  AC-4 in `tools/scheduler/test/sweep.test.ts`. The implementation PR changes
  `AGENTS.md`, a file at the repository root, so `pnpm test:affected` runs the
  whole suite for it.
- **The review, by reading.** The section and the bullet of AC-1 are in
  `AGENTS.md` at the PR's head with the text AC-1 gives, and the PR's diff of
  that file adds lines and removes none. `staleLeftovers` lists the new kind
  only under the five conditions of AC-2 and reads no file's content. In
  `sweep-volume.ts` the new kind takes the branch that a test root takes, with
  no patch. The list of changed files the review is handed holds only paths
  that section 4 names.
- **The implement stage** runs the two test files while it works and the suite
  once at the end, and reports the output in the PR's description. No criterion
  rests on that report alone: each is held by a test above or by the review's
  reading.
- Nothing is verified on the host. That the existing
  `/tmp/panelator-912-target` goes at the first hourly sweep follows from AC-2
  and AC-3 and is not a criterion.

## 6. Open decisions

None.
