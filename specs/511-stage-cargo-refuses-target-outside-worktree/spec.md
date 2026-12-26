# 511. A stage's `cargo` refuses a target directory outside its worktree

Status: written 2026-12-26 from the delivery-system design for issue #2006;
specs derived from that design need no maintainer approval (design section 11).
Amends no landed spec's criteria.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (infra health judges an alarm's cause; the system resolves host
problems without the maintainer) and section 10 ("Small work skips layers": a
tooling spec hangs directly off a top design);
[409-stage-build-output-stays-in-worktree](../409-stage-build-output-stays-in-worktree/spec.md),
whose rule in `AGENTS.md` this spec enforces and whose sweep it relies on; and
[323-disk-sweep-names-what-holds-the-bytes](../323-disk-sweep-names-what-holds-the-bytes/spec.md)
AC-8, whose release of a worktree's Cargo output AC-6 tests for a finished
issue.

## 1. Goal

Issue #2006 asks three things after the `disk_full` alarm of
2026-12-23T20:00Z named `/tmp/panelator-912-target` (6.7 GiB) as the largest
holder while the sweep removed nothing. This section records what the spec
stage found for each; only the second needs new behaviour.

### Why the sweep removed nothing

The sweep had no rule for that directory when the alarm fired. Spec 409, which
adds Cargo output at the top of the temporary directory to the sweep's closed
list (`temp-build-output` in `staleLeftovers`,
`tools/scheduler/src/service/sweep.ts`), was written for issue #1596, and its
implementation (pull request #1678) merged at 2026-12-23T21:45Z, an hour and
three quarters after the alarm. Before it, `staleLeftovers` listed on the
temporary directory only names starting with `panelator-test-`. It was neither
a stale hold (holds apply to worktrees on the state root, not to the temporary
directory) nor a root the sweep did not check (the temporary directory is
`tempDir(paths)`, one of the sweep's checked volumes). On 2026-12-26 the
directory no longer exists on the host. That cause is fixed on `main`; this
spec adds no sweep rule for it.

### Which stage built outside the worktree, and the check that refuses it

Spec 409 section 1 records it: the implement stage of issue #912 set
`CARGO_TARGET_DIR=/tmp/panelator-912-target` on 2026-12-21 to get round low
disk headroom. Since spec 409, `AGENTS.md` forbids it, but nothing refuses it:
a stage that breaks the rule again builds gigabytes into memory, which the
sweep reclaims only once the output has been idle for its age.

So the scheduler puts a `cargo` guard first on every stage's `PATH`, beside the
`gh` shim in `tools/scheduler/bin/`. Before it runs the real `cargo`, it reads
the settings that name Cargo's output directory, in the environment and on the
command line, and refuses the command when one names a path outside the stage's
worktree. The refusal names the stage and the run, so the stage's own log
records which stage tried it (AC-1 to AC-5).

#### Why a guard on `PATH` *(agent's call)*

- **On `PATH`, as the `gh` shim is.** Every stage's commands find `cargo` by
  name: the repository's scripts (`backend/build-relay-stub.sh`,
  `sdk/rust/build-widgets.sh`), `pnpm` scripts and the agent's own shell. The
  scheduler already prepends `tools/scheduler/bin/` to a stage's `PATH`, and
  `cargo` lies after it (`~/.local/bin`, `/usr/bin`). A stage that calls the
  real binary by its full path passes; the rule of `AGENTS.md` and the sweep of
  spec 409 still cover that case.
- **Not by setting `CARGO_TARGET_DIR` for the stage.** A variable the scheduler
  sets, the stage overrides; and a shared value lets one branch's build pass as
  fresh in another (the doc comment of `CARGO_STAGE_ENV`).
- **Not by a hook of one harness.** The rule holds for every harness a stage
  runs under, and `PATH` is the one thing all of them share.

Only explicit settings are judged. A build with no target setting writes to
`target/` beside its manifest, which is in the worktree for every build a
stage makes of this repository. Cargo configuration files (a `.cargo/config.toml`
in or above the worktree, `~/.cargo/config.toml`) are not read: the one above
the worktree is host-wide configuration, open issue #1430, and the one in the
worktree is in the diff, where the review reads it.

#### Where the worktree is

The scheduler passes the stage's worktree to the guard as `PANELATOR_WORKTREE`,
set where it sets the stage's working directory (`runStage` in
`tools/scheduler/src/runner/run.ts`), so a standing agent's run gets it too.
Without the variable (the maintainer's own shell, an interactive session, a
test) the guard judges nothing and runs `cargo` as it was asked.

### Releasing a finished issue's build output

This is on `main`. On the state root, `staleLeftovers` lists the whole worktree
of an issue that has no claim, no paused or blocked record and no running chain
once its directory is older than the age (spec 064), and otherwise lists its
Cargo `target/` directories once `lastBuilt` finds them older than the age
(spec 323 AC-8); a worktree whose claim names a run, or whose chain runs in the
process, is never listed. No test fixes the case the issue names, a finished
issue whose worktree is fresh but whose `target/` is stale, so AC-6 adds that
test and changes no code.

## 2. Out of scope

- Any change to the sweep, its ages, floors, holds or report, and to the alarm
  and the infra health agent's prompt.
- Cargo configuration files, `RUSTFLAGS`, and build tools other than Cargo.
  A stage that builds elsewhere with another tool breaks the rule of `AGENTS.md`
  and is not refused.
- Refusing a build by the space it would use, or moving the temporary
  directory: spec 362 admits a building stage by its volume's room, and spec 409
  section 2 left the temporary directory where it is.
- `AGENTS.md`, the stage prompts and the profiles. The refusal's own message
  says what to do.
- The outcome measures of the issue (no `disk_full` or host label in the next
  two complete weeks of `maintainer_contacts_by_week`, no question asking the
  maintainer to free space). They are read on the host after the weeks pass;
  no criterion rests on them.

## 3. Acceptance criteria

- AC-1. **The judgement.** `tools/scheduler/src/runner/cargo-guard.ts` exports
  `cargoTargetRefusal(argv: string[], env: Record<string, string | undefined>,
  cwd: string): string | null`. It returns `null` when `env.PANELATOR_WORKTREE`
  is unset or empty. Otherwise it reads these settings, each judged only when
  its value is a non-empty string:

  1. the variables `CARGO_TARGET_DIR`, `CARGO_BUILD_TARGET_DIR` and
     `CARGO_BUILD_BUILD_DIR`;
  2. in `argv`, before the first `--`: `--target-dir <path>` and
     `--target-dir=<path>`;
  3. in `argv`, before the first `--`: `--config <value>` and
     `--config=<value>` whose value is `build.target-dir=<path>` or
     `build.build-dir=<path>`, with white space around `=` allowed and one pair
     of surrounding `"` or `'` quotes on `<path>` removed.

  A path lies in the worktree when `resolve(cwd, path)` equals
  `resolve(worktree)` or starts with it followed by `/`, or when the same holds
  with real paths: the worktree's `realpath`, and for the setting the `realpath`
  of its nearest existing ancestor joined with the rest. For the first setting
  whose path does not lie in the worktree, the function returns this one-line
  message, and `null` when every setting's path lies in it:

  `panelator cargo guard: <setting> names <resolved path>, outside the worktree <worktree> (stage <PANELATOR_ACTOR>, run <PANELATOR_RUN_ID>); build output stays in the worktree (AGENTS.md, spec 511)`

  where `<setting>` is the variable's name, `--target-dir`,
  `--config build.target-dir` or `--config build.build-dir`, and an unset
  actor or run id is written `-`. It reads no file's content and writes
  nothing.

  Tests, in `tools/scheduler/test/cargo-guard.test.ts`, with a fixture worktree
  under a temporary root:
  - with no `PANELATOR_WORKTREE`, `CARGO_TARGET_DIR=/elsewhere/t` gives `null`;
  - each of the three variables set to a path outside gives a message that
    starts with `panelator cargo guard: <its name> names ` and contains the
    worktree, the actor and the run id;
  - `["build", "--target-dir", "/elsewhere/t"]`,
    `["build", "--target-dir=/elsewhere/t"]`,
    `["build", "--config", "build.target-dir=\"/elsewhere/t\""]` and
    `["build", "--config=build.build-dir = '/elsewhere/t'"]` each give a
    message naming `/elsewhere/t`;
  - `["build", "--target-dir", "../t"]` with `cwd` the worktree gives a
    message, and with `cwd` the worktree's `backend/` (`../t` is then the
    worktree's `t`) gives `null`;
  - `CARGO_TARGET_DIR` set to the worktree's `target` or to a not yet existing
    `<worktree>/a/b`, and `["build", "--target-dir", "target"]` with `cwd` the
    worktree, give `null`;
  - `["run", "--", "--target-dir", "/elsewhere/t"]` gives `null`;
  - with `PANELATOR_WORKTREE` a symbolic link to the fixture worktree and `cwd`
    the worktree's real path, `["build", "--target-dir", "target"]` gives
    `null`;
  - `CARGO_TARGET_DIR` set to the empty string gives `null`.

- AC-2. **The guard on `PATH`.** `tools/scheduler/bin/cargo` is an executable
  `sh` script. When `PANELATOR_WORKTREE` is set and not empty, it runs the
  executable `tools/scheduler/bin/cargo-guard.ts` (a `node` script that calls
  `cargoTargetRefusal` with its arguments, the environment and the working
  directory, writes a message it returns to standard error and exits 101, and
  exits 0 on `null`) with the same arguments, and exits with that status when
  it is not 0. It then drops every `PATH` entry that resolves to its own
  directory, as `tools/scheduler/bin/gh` does, and `exec`s `cargo` with the
  same arguments. 101 is the status Cargo itself exits with on an error.

  Tests, in `tools/scheduler/test/cargo-guard.test.ts`, with a fake `cargo` in
  a directory after `tools/scheduler/bin/` on `PATH` that prints its arguments:
  - without `PANELATOR_WORKTREE`, `cargo build --target-dir /elsewhere/t` runs
    the fake with those arguments and exits 0;
  - with `PANELATOR_WORKTREE` the fixture worktree and `cwd` the worktree,
    `cargo build --target-dir /elsewhere/t` exits 101, prints no line of the
    fake, and its standard error holds the message of AC-1;
  - the same with `CARGO_TARGET_DIR=/elsewhere/t` in the environment and no
    argument;
  - `cargo build --target-dir target` there runs the fake and exits with the
    fake's status (a fake that exits 3 gives 3);
  - with `PATH` holding `tools/scheduler/bin/` twice, once with a trailing
    `/`, the fake still runs (the guard does not call itself).

- AC-3. **The stage's environment names its worktree.** `runStage` in
  `tools/scheduler/src/runner/run.ts` passes the child, beside what
  `stageEnv` returns, `PANELATOR_WORKTREE` set to `req.worktree`, after
  `cmd.env` and `stageEnv`'s values so neither overrides it. `stageEnv` and
  its signature stay as they are. Test, in
  `tools/scheduler/test/cargo-guard.test.ts`: a `runStage` whose adapter's
  command is a `node` script that writes `process.env.PANELATOR_WORKTREE` to a
  file sees that file hold the request's worktree, for a stage definition of
  kind `agent` and one of kind `standing`, whatever the run's outcome.

- AC-4. **A stage's `cargo` is the guard.** Given the scheduler's `PATH` for a
  stage (`shimDir`, then `binDir`, then the scheduler's own `PATH`), a command
  named `cargo` resolves to `tools/scheduler/bin/cargo`, since `binDir` is
  that directory. Test, in `tools/scheduler/test/cargo-guard.test.ts`: with
  `PATH` taken from `stageEnv` given the real bin directory and no shim
  directory, `command -v cargo` run by `sh` prints the path of
  `tools/scheduler/bin/cargo`.

- AC-5. **Nothing else changes for a build in the worktree.** A `cargo` command
  whose settings all lie in the worktree, or that has none, runs the real
  `cargo` with its arguments, environment and working directory unchanged, and
  its exit status is the real `cargo`'s (AC-2's tests). The repository's
  `backend/build-relay-stub.sh`, which passes `--target-dir "$here/target"`
  inside the worktree, passes the guard by AC-1's rule.

- AC-6. **A finished issue's build output is released, and a held one is
  kept.** Test, in `tools/scheduler/test/sweep.test.ts`, on the existing
  fixture world: a worktree `issue-9` with no claim, no paused or blocked
  record and no active chain, whose directory is 5 minutes old and whose
  Cargo `target/` (beside a `Cargo.toml`, marked with `CACHEDIR.TAG`) was last
  written 180 minutes ago, is listed by `staleLeftovers` on the state root at
  `stale` as `build-output:issue-9/target` alone, and a `sweep_volume` at
  `stale` removes that `target/` and keeps the worktree and its other files.
  The same worktree with a claim whose `run_id` is set, or with `9` among the
  active issues, has nothing listed at either age; and with its `target/`
  written 5 minutes ago, nothing listed at `stale`. No source file changes for
  this criterion.

## 4. Interfaces and files

The implementation adds:

- `tools/scheduler/src/runner/cargo-guard.ts`: `cargoTargetRefusal` (AC-1).
- `tools/scheduler/bin/cargo`: the `sh` guard, executable (AC-2, AC-4).
- `tools/scheduler/bin/cargo-guard.ts`: the `node` entry it runs, executable
  (AC-2).
- `tools/scheduler/test/cargo-guard.test.ts`: the tests of AC-1 to AC-4.

The implementation changes:

- `tools/scheduler/src/runner/run.ts`: `PANELATOR_WORKTREE` in the child's
  environment (AC-3).
- `tools/scheduler/test/sweep.test.ts`: the test of AC-6.
- `tools/scheduler/test/`: a helper or fixture the tests above need, should the
  implementation put one in a file of its own.

Every file above lies under the scheduler's directory, a sensitive path, so the
implementation pull request gets the security review as well as the ordinary
one.

The tests that pin what changes were searched for: the tests that call
`stageEnv` or read a stage's environment (credentials.test.ts, token.test.ts,
contacts-log.test.ts, credentialed-runs.test.ts, loop-6.test.ts and run.test.ts
under tools/scheduler/test), the tests that read the scheduler's bin directory
(contacts.test.ts compares bin/gh with the copy on main, console.test.ts walks
its TypeScript files for imports from the recovery package), and every test naming
`CARGO_TARGET_DIR`, `--target-dir` or `PANELATOR_WORKTREE`. None holds an
assertion this spec makes false: `stageEnv` is unchanged, the environment dump
of contacts-log.test.ts reads only the actor and the run id, bin/gh is
unchanged, and `cargo-guard.ts` imports nothing from the recovery package.

The guard writes no file and the spec adds no persistent data store, so the
recovery catalog and register are unchanged.

Unchanged: the sweep's sources and the sweep action, `stageEnv` and
`CARGO_STAGE_ENV`, the `gh` shim, the stage prompts and profiles, and the root
instructions file.

## 5. Verification

- **Tests that `pnpm test` runs**, so CI's required `test` check carries them:
  the tests of AC-1 to AC-4 in `tools/scheduler/test/cargo-guard.test.ts`
  and of AC-6 in `tools/scheduler/test/sweep.test.ts`.
- **The review, by reading.** `cargoTargetRefusal` judges the settings AC-1
  lists and no others, reads no file's content and writes nothing;
  `tools/scheduler/bin/cargo` runs the judgement only when `PANELATOR_WORKTREE`
  is set, drops its own directory from `PATH` as `tools/scheduler/bin/gh` does
  and `exec`s `cargo`; `runStage` sets `PANELATOR_WORKTREE` after `cmd.env`
  and `stageEnv`; no source file under the sweep changes. The list of changed
  files the review is handed holds only paths that section 4 names.
- **The implement stage** runs the two test files while it works and
  `pnpm test:affected` once at the end, and reports the output in the pull
  request's description. No criterion rests on that report alone.
- Nothing is verified on the host. The guard reaches stages once the
  scheduler's own checkout carries the merge.

## 6. Open decisions

None.
