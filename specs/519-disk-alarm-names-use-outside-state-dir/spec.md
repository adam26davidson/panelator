# 519. The disk alarm names what uses the volume outside the state directory

Status: written 2026-12-26 from the delivery-system design for issue #1588;
specs derived from that design need no maintainer approval (design section 11).
Amends [323-disk-sweep-names-what-holds-the-bytes](../323-disk-sweep-names-what-holds-the-bytes/spec.md)
AC-4, AC-6 and AC-7 (marked; spec 323 is built).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (infra health is woken by alarms and judges their cause) and section
10 ("Small work skips layers": a tooling spec hangs directly off a top design);
[323-disk-sweep-names-what-holds-the-bytes](../323-disk-sweep-names-what-holds-the-bytes/spec.md)
AC-4, AC-6 and AC-7, whose `usage`, alarm text and infra health limit this spec
extends; and
[362-build-space-admission](../362-build-space-admission/spec.md) section 2,
which left the use outside the state directory, Docker's included, uncounted.

## 1. Goal

On 2026-12-20 at about 15:37Z the volume that holds the scheduler's state
directory reached 0 bytes free. The state directory held 5.88 GB at 15:37:35Z
and at 15:41:11Z alike, while the bytes used elsewhere on the volume were
108.09 GB at 14:50:05Z, 113.33 GB at 15:37:35Z and 108.09 GB again at
15:41:11Z: about 5 GB appeared and went outside the state directory. The alarm
of spec 323 says only `Used elsewhere on the volume`, so neither the alarm nor
infra health could name the source, and three stage runs lost their test runs
to `ENOSPC` (issue #1588).

### What lies outside the state directory on the host

Read on the host on 2026-12-26 for this spec (not a promise about any later
date):

- The temporary directory `/tmp` is a `tmpfs`, another file system than the
  root volume. Its use cannot be the 5 GB of the issue, although the issue
  suspected it; it is already the other checked volume of spec 064.
- Docker's data root is `/var/lib/docker` on the root volume, readable only by
  root, so no walk can size it; `docker system df` answers in under two seconds
  as the scheduler's user, who is in the `docker` group (spec 106), and reported
  22.3 GB of images.
- The user's cache directory held 5.8 GiB, the HIL runner's work directory
  (`~/actions-runner-panelator/_work`, spec 106) 1.1 GiB, and the projects
  directory that holds the scheduler's checkout 4.8 GiB. The checkout's `.git`
  holds the objects of every issue worktree.
- A deleted file that a process still holds open uses the volume and has no
  name to walk; `/proc/<pid>/fd` shows it for the processes of the scheduler's
  user.

### The fix

Every measurement of the state root's volume also sizes a short, fixed list of
consumers outside the state directory, within a time bound of its own, and
reports what of the use elsewhere none of them accounts for. A reading taken
only when the volume is low would have nothing to compare with, and a
short-lived spell is named by what grew since the last measurement, so the list
is read on the hourly measurement too, which gives the baseline *(agent's
call)*. The alarm's text, its log line, its event and the report carry the
readings and their change, and infra health is told to read them.

## 2. Out of scope

- Removing anything outside the state directory, or asking Docker to prune.
  The sweep's closed list of spec 064 and spec 323 AC-8 is unchanged.
- Any consumer not in AC-1's list, a configurable list, and a walk of the home
  directory as a whole. Their use stays in the `not attributed` figure.
- The temporary directory's own volume, its measurement and its alarm.
- The `/tmp` action row left `pending` (issue #1555), and the other defects of
  the measurement (#1557, #1532).
- The floors, the sweep's ages, the build admission of spec 362, the episode
  and the alarm's parts, order and retries.
- Inodes outside the state directory: the readings are bytes.

## 3. Acceptance criteria

The names below are exports of `tools/scheduler/src/service/outside.ts`
(new).

| Constant | Value | Why |
| --- | --- | --- |
| `OUTSIDE_MS` | 20,000 | The whole reading of the list stops this long after it began, so a measurement takes at most `HOLDER_WALK_MS` (45 s) and this. |
| `DOCKER_MS` | 10,000 | Each `docker` command is ended after this long, or sooner when `OUTSIDE_MS` would pass; `docker system df` took 1.9 s on the host. |
| `OUTSIDE_WALK_MAX` | 200,000 | The entries the walks of the list count together, fewer than the state walk's `HOLDER_WALK_MAX`. |

They are constants, as the bounds of spec 323 are *(agent's call)*.

- AC-1. **The fixed list.** The *consumers* are, in this order:
  1. `deleted-open`: deleted files that processes of the scheduler's user still
     hold open;
  2. `docker`: Docker's data, at the root directory Docker reports;
  3. `temp`: the temporary directory of spec 059 (`tempDir(paths)`);
  4. `hil-runner`: the HIL runner's work directory,
     `<home>/actions-runner-panelator/_work`;
  5. `cache`: `$XDG_CACHE_HOME` when it is set to an absolute path, else
     `<home>/.cache`;
  6. `repository`: the scheduler's checkout (`repoDir`).

  `<home>` is the scheduler's user's home directory (`os.homedir()`). Each
  reading is `{ name, path?, bytes?, cut?, skipped?, error? }` with `path`
  the resolved directory where one applies; `deleted-open` adds `files` and
  `processes`, and `docker` adds `parts`. Given a consumer whose resolved path
  does not exist, then it is `skipped: "missing"`; one whose path lies on
  another file system than the state root (another `dev`), `skipped:
  "other-volume"`; one whose path is, lies under or holds the state root or the
  path of an earlier consumer in the list that is not skipped, `skipped:
  "overlap"`. The rules apply in that order. A skipped
  consumer has no `bytes`.

- AC-2. **How each consumer is read.**
  - A directory consumer (`temp`, `hil-runner`, `cache`, `repository`) is
    walked as spec 323 AC-1 walks a holder: allocated bytes (`blocks` times
    512), no symbolic link followed, no other file system entered, no file's
    contents read. A hard-linked file counts once across the state root's walk
    and the walks of the list together, so a file of the pnpm store linked
    into a worktree counts in the state directory alone.
  - `docker`: `docker info --format '{{.DockerRootDir}}'` gives the root
    directory, which AC-1's `other-volume` and `overlap` rules judge; then
    `docker system df --format '{{json .}}'` gives one JSON object per line,
    and `bytes` is the sum of their `Size` fields, read as Docker writes them
    (a decimal number followed by `B`, `kB`, `MB`, `GB`, `TB` or `PB`, powers
    of 1,000), with `parts` the `{ type, bytes }` of each line in Docker's
    order. These are Docker's own figures, not allocated bytes. The commands
    run through `execFile` with a time limit, and a test replaces the runner.
    Given a command that fails, times out or prints a line or a size that does
    not parse, then `docker` has `error`.
  - `deleted-open`: on Linux, for each process directory under `/proc` that
    the scheduler's user can read, each entry of its `fd/` whose link reads as
    a path ending in ` (deleted)` is `stat`ed through the link; a file on the
    state root's file system counts once by device and inode. `bytes` is their
    allocated bytes, `files` their number, and `processes` the at most three
    processes holding the most of those bytes, each `{ pid, command, bytes }`
    with `command` the process's `/proc/<pid>/comm`. No file name is kept.
    Given no `/proc/self/fd`, then it is `skipped: "unavailable"`. The process
    list and the proc root are dependencies a test replaces.

  Given an error reading a consumer, then that consumer has `error` (the first
  line of the message, at most 200 characters) and the others are still read.

- AC-3. **Bounded in time.** The list is read once per measurement, after the
  state root's walk, and stops `OUTSIDE_MS` after it began or when the walks
  have counted `OUTSIDE_WALK_MAX` entries, whichever is first. A consumer cut
  short, or not reached, by either bound has `cut: true`, and its `bytes` (0
  when not reached) is a lower bound. A `docker` command still running when
  its limit passes is ended through its own child process. Test: with a clock
  that passes `OUTSIDE_MS` while `temp` is walked, `temp` is `cut`, `hil-runner`,
  `cache` and `repository` are `{ cut: true, bytes: 0 }` with their `path`, and
  the call returns; with an entry bound of a few entries, the same holds.

- AC-4. **The reading in `usage`.** Given a measurement of the state root
  whose dependencies carry the reader of the list (`outside`), then `usage`
  also has:
  - `outside`: the six readings of AC-1 in their order;
  - `unattributed_bytes`, when `elsewhere_bytes` is present: `elsewhere_bytes`
    less the `bytes` of every consumer that has them, at least 0. It holds
    what no consumer accounts for: the system's own files, the file system's
    overhead, and any other program;
  - in `change`, when spec 323 AC-4 gives one: `outside`, an object from each
    consumer's name to the signed difference of its `bytes`, for every
    consumer that has `bytes` and is not `cut` in both measurements, and
    `unattributed_bytes`, the signed difference, when both measurements have
    it and neither has a consumer that is `cut`.

  Given a reader that throws, then the measurement has no `outside` and is
  otherwise as spec 323 has it. Given a measurement of the temporary
  directory, or dependencies without `outside`, then `usage` is as spec 323
  has it. `disk-sweep.json` keeps the new fields between measurements as it
  keeps `usage`, and the `disk-sweep-holders` and `disk-sweep-alarm` lines and
  the `infra_alarm` payload carry them inside `usage`, which stays their first
  list field. Test: in a world whose fake home has a `cache` directory with a
  4 MiB file and no `hil-runner`, a `repository` directory, a hard-linked file
  inside both the state root and `repository`, a `docker` runner that reports a
  root directory on the volume and two lines of `2.5GB` and `135.2kB`, and a
  reader that reports a `used` of 10 GiB: `cache` has at least 4 MiB,
  `hil-runner` is `skipped: "missing"`, `docker` has 2,500,135,200 bytes and
  two `parts`, the linked file counts in the state root alone, and
  `unattributed_bytes` is `elsewhere_bytes` less the consumers' bytes. A
  second measurement after 8 MiB more in `cache` has `change.outside.cache` of
  8 MiB; one whose `docker` runner fails has `docker.error` and no
  `change.outside.docker`. A Linux test that holds open a deleted file of
  1 MiB on the state root's file system, with the process list limited to its
  own pid, finds it in `deleted-open`: at least 1 MiB, `files` 1, and its own
  pid as the one entry of `processes`.

- AC-5. **The alarm names them.** Given the alarm of spec 064 AC-2 on the
  state root's volume with a measurement that has `outside`, then the
  notification's text and the finding's `evidence` add, after `Used elsewhere
  on the volume`, the sentence
  `Outside the state directory: <reading>; <reading>. Not attributed: <n> MiB.`
  with a reading for each consumer in AC-1's order: its name in a code span,
  then `(<n> MiB)`, with `>=` before the number when it is `cut` and `, <files>
  files` after it for `deleted-open`; or `(another file system)`, `(overlaps
  another entry)`, `(absent)`, `(not available)` or `(unreadable)` for
  `other-volume`, `overlap`, `missing`, `unavailable` and `error`. `Not
  attributed` reads `at most <n> MiB` when the state root's walk or any
  consumer was cut, and the clause is left out without `unattributed_bytes`.
  Given a `change` with `outside`, then the text adds
  `Change outside the state directory since <since>: <name> <n> MiB; ...; not attributed <n> MiB.`
  with each name in a code span, each number signed as spec 323's change
  sentence writes it (`+5000 MiB`, `-12 MiB`), the consumers in AC-1's order,
  and the last clause only when the change has `unattributed_bytes`. Neither sentence names a path, a file or a
  process: those stay in the structured fields. Test: in the world of spec 323
  AC-6's test, with a replaced reader of the list whose `cache` and `docker`
  readings have bytes and the rest are skipped, the alarm's message and finding
  hold the first sentence with `cache` and `docker` and their sizes; with a
  previous report whose `usage` has `outside` too, they also hold the second
  sentence with the differences, and neither sentence holds a path.

- AC-6. **Infra health reads them.** The `disk_full` limit in
  `agents/standing/infra-health.md` keeps its present sentences and adds after
  the one on `usage.change` the sentence: "Then read `usage.outside` and
  `usage.change.outside`: a consumer that grew names the source outside the
  state directory (for `deleted-open`, its `processes` name the programs that
  hold the files), and growth in `usage.change.unattributed_bytes` lies outside
  that list; report such growth as not attributed rather than guess its
  source." Test: the text holds the sentence. The size limit of spec 323 AC-7
  still keeps whole a `disk-sweep-alarm` line whose lists are full as that
  test builds them and whose `usage` also has six readings with 100-byte
  paths, three `processes`, four `parts` and a `change.outside` for each
  consumer.

- AC-7. **The service uses it, and nothing else changes.** The scheduler's
  entry point creates one reader of the list with the real home directory,
  `repoDir`, `docker` runner and `/proc`, and gives it to the `Scheduler`,
  which passes it to `sweepVolumes`. Given dependencies without one, as in
  every test that exists today, then the measurement, the report, the alarm
  and the lines are as they are on `main`, and no existing assertion changes.

## 4. Interfaces and files

- `tools/scheduler/src/service/outside.ts` (new): the constants above, the
  consumer reading type, the Docker size parser and the reader of AC-1 to
  AC-3, with its dependencies (home, `repoDir`, temp directory, environment,
  `docker` runner, proc root and process list, `stat`, clock and bounds) for
  tests to replace.
- `tools/scheduler/src/service/sweep.ts`: `MeasureDeps` gains the optional
  `outside`; `measure` calls it for the state root and fills `usage` (AC-4),
  sharing its hard-link set; `breakdownText` gains AC-5's sentences.
- `tools/scheduler/src/service/loop.ts`: `SchedulerDeps` carries `outside` to
  `sweepVolumes` (AC-7).
- `tools/scheduler/bin/scheduler.ts`: creates the reader and passes it (AC-7).
- `agents/standing/infra-health.md`: AC-6's sentence.
- `tools/scheduler/test/sweep-outside.test.ts` (new): AC-1 to AC-4.
- `tools/scheduler/test/sweep.test.ts`: gains AC-5's alarm test beside spec
  323 AC-6's.
- `tools/scheduler/test/infra-health-input.test.ts`: gains AC-6's sentence
  check and the line of AC-6 in the size test of spec 323 AC-7.
- `tools/scheduler/test/`: a helper or fixture these tests need.

All of these lie under the sensitive paths tools/scheduler/ and agents/.

The tests that name spec 323 were read: tools/scheduler/test/sweep.test.ts and
tools/scheduler/test/infra-health-input.test.ts, and the measurement tests of
tools/scheduler/test/sweep-linked-root.test.ts. None passes an `outside`, so by
AC-7 none holds an assertion this spec makes false, and the sentence of spec 323
AC-7 that infra-health-input.test.ts checks stays in the prompt. The two files
named above gain assertions; no other existing test changes.

No persistent data store is added, moved or reclassified: the sweep report
disk-sweep.json (key `diskSweep`, dataset scheduler-work-state, privacy `internal`) holds more
fields of the same report, home-directory paths and process command names
among them, which `internal` covers. Neither tools/recovery/catalog.yaml nor
tools/recovery/stores.yaml changes.

Marks written by this spec's pull request: on spec 323 AC-4 (amended by AC-4),
AC-6 (amended by AC-5) and AC-7 (amended by AC-6).

## 5. Verification

Every check below is a test that `pnpm test` runs, so CI's required `test`
check carries it, except the last two, which the review does by reading.

1. `tools/scheduler/test/sweep-outside.test.ts`, with the home, the `docker`
   runner, the process list, `stat` and the clock replaced:
   - the six readings in AC-1's order; `missing`, `other-volume` (a `stat`
     that reports another `dev`) and `overlap` (a `cache` under
     `repository`, and a `repository` that holds the state root) (AC-1);
   - `parseDockerSize` on `0B`, `135.2kB`, `2.5GB` and `1TB`, and `null` on a
     size it does not know; a failing, a timed-out and an unparsable `docker`
     each give `error`, and the others are still read (AC-2);
   - AC-3's two bound tests;
   - AC-4's world, its second measurement and its failing `docker`; a
     measurement of the temp directory and one without `outside` have no new
     field; a reader that throws leaves `outside` out;
   - on Linux, AC-4's deleted-file test.
2. `tools/scheduler/test/sweep.test.ts`: AC-5's alarm test.
3. `tools/scheduler/test/infra-health-input.test.ts`: AC-6's sentence and the
   size test with the larger `usage`.
4. The tests that exist on `main` pass unchanged (AC-7).
5. The review reads in the diff that `tools/scheduler/bin/scheduler.ts` creates
   one reader with the real home directory, `repoDir`, `docker` runner and
   `/proc`, and that the `Scheduler` passes it to `sweepVolumes` (AC-7).
6. The review reads the list of changed files it is handed: every path is one
   that section 4 names or lies under tools/scheduler/test/, and none lies
   under tools/recovery/.

## 6. Open decisions

None.
