# 323. The disk sweep's report and alarm name what holds a volume's bytes

Status: written 2026-12-19 from the delivery-system design for issue #972;
specs derived from that design need no maintainer approval (design section 11).
Amends [064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-1, AC-2, AC-3, AC-4 and AC-5, and
[181-infra-health-input-summarises-ticks](../181-infra-health-input-summarises-ticks/spec.md)
AC-2 and AC-4 (marked as section 4 records).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (infra health is woken by alarms and judges their cause) and section
10 ("Small work skips layers": a tooling spec hangs directly off a top design);
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md),
whose sweep, floors, ages, episode and alarm this spec keeps and whose report it
extends;
[181-infra-health-input-summarises-ticks](../181-infra-health-input-summarises-ticks/spec.md)
AC-2 and AC-4, whose line size limit this spec raises for the two lines that
carry a measurement; and
[114-full-state-volume-does-not-stop-scheduler](../114-full-state-volume-does-not-stop-scheduler/spec.md)
AC-4, whose order and retry of the alarm's four parts stay as they are.

## 1. Goal

When a volume runs out of bytes, the sweep's log line, message, finding and
`infra_alarm` say where the bytes are: which worktree, build output, run
directory or file in the state directory holds the most, how much of the volume
is used outside the state directory, and which of the two grew since the last
measurement. A volume that runs low and recovers without reaching the alarm
leaves the same record.

### What happened on 2026-12-11 (settled by this spec's investigation)

The issue gives the cause as unknown. The stage runs' transcripts, the host's
journal and the service log settle most of it (times in UTC):

- **Two stage runs were building and testing.** Issue 439's implement run ran
  `backend/check.sh` from 11:35:36 to about 11:42:28, which filled its
  worktree's `backend/target`. At 11:42:31 and 11:42:32 it started
  `backend/compose-smoke.sh` and `pnpm test` together. Docker pulled the Rust
  base image at 11:42:54 and committed the build's layers until 11:43:07. Issue
  490's implement run was running `pnpm test` at the same time. The sweep read
  11.54 GB free at 11:41:55 and 1.46 GB at 11:44:43.
- **The second fall was a Docker build.** Issue 439's run started the smoke
  script again at 11:52:38. Its release build ran in a container from 11:52:43
  to 11:57:51 and its layers were committed at 11:59, when the volume reached 0.
- **The space did not come back by itself.** At 12:03:01 issue 439's run saw
  2.3 GB free, removed its own `backend/target` (which it put at about 7 GB) and
  its development Postgres container, and read 11 GB free at 12:03:04. The sweep
  logged `disk-sweep-recovered` at 12:03:14.

So the volume was held by build output in a worktree with a run in it, which the
sweep must not touch, and by Docker's images and layers, which lie outside the
state directory. It was not one large file, and issue 438 had no stage running.
How the 10 GB of the first fall divide between the two is not established,
because nothing measured bytes. That is the gap this spec closes.

It recurs. The same volume paused the scheduler or raised the alarm for space on
2026-12-15, twice on 2026-12-17 and on 2026-12-19. All three alarms listed
holders by inodes only, with 6.1 million inodes free.

### What `main` already does about it

PR #975 (merged 2026-12-11, after the event) made each stage's Cargo build about
half as large and let the sweep remove the Cargo build output of a worktree that
is kept but has no run in it. That answers the issue's second proposal. It
changed no spec, so AC-8 records the rule.

### The fix

The walk that counts inodes also adds up bytes (AC-1), the ranking follows the
resource that is short (AC-2), the state directory is broken down further
(AC-3), the rest of the volume is reported as one number with its change (AC-4),
the measurement is taken when the volume first runs low (AC-5), and the alarm
and the infra health agent use it (AC-6, AC-7).

*(agent's call)* What lies outside the state directory is one number, not a
list. The scheduler cannot read Docker's data directory, and a walk of the home
directory would take longer than the events it reports on. The number, with its
change since the last measurement, says whether to look in the state directory
or elsewhere. Every change is cheap to reverse; no ADR (design section 3, item 2).

## 2. Out of scope

- What the sweep removes, its floors, its ages and its interval. A worktree with
  a run in it is never touched, also when its build output is what fills the
  volume: the run is reading and writing it.
- Removing Docker images, layers or volumes, or asking Docker for their sizes.
- A byte limit on a run's output under `runs/` (the issue's third proposal). On
  2026-12-19 the largest file among 5,832 run directories was 37 MB and all of
  them held 2.7 GB, so a limit would not have changed this event. AC-3 names a
  run directory or log that does grow.
- A retention policy for run records (spec 064 section 2 leaves it too).
- The launch floors of spec 059, and how many stages may build at once.
- `freed_inodes` and the `disk-sweep` log line of a removal.
- An unreadable `disk-sweep.json` (issue #720).

## 3. Acceptance criteria

Definitions. The *checked volumes*, *launch floors*, *sweep floors* and
*episode* are spec 064's. The *checked directory* of a volume is the temp
directory or the state root. A *measurement* is one walk of a volume's checked
directory, giving `holders`, `largest`, `files` and `usage` (AC-1 to AC-4). The
*bytes* of an entry are the space allocated to it and to everything under it
(`lstat`'s `blocks` times 512), so a sparse file counts what it occupies. A file
with several hard links counts once in a measurement, where the walk meets it
first.

- AC-1. Amended by [498-disk-measurement-after-hourly-sweep-and-linked-root](../498-disk-measurement-after-hourly-sweep-and-linked-root/spec.md) AC-3: the checked directory's file system is that of the directory its path resolves to, also when the path is a symlink. **Holders carry bytes.** Given a measurement, then each holder is
  `{ name, inodes, bytes, cut?, mtime }`, with `inodes` counted as today. The
  walk follows no symlink and does not enter a directory on another file system
  than the checked directory (Docker mounts some under `/tmp`). The holders of
  the state root are its direct entries, as the temp directory's already are, so
  a file that grows under `log/` is seen; `worktrees` and `runs` are walked
  first. The walk stops at `HOLDER_WALK_MAX` entries as today, and also
  `HOLDER_WALK_MS` (45 seconds) after it began, so that an alarm is not held up
  by a slow disk. An entry cut short, or not reached, by either bound has
  `cut: true`, and its numbers are lower bounds. Given an entry that disappears
  during the walk, then it counts nothing and the walk goes on.
- AC-2. **The ranking follows what is short.** Given a measurement, then the
  holders are ranked by `inodes` when the volume reports inodes and has fewer
  than `SWEEP_FREE_INODES` free, and by `bytes` otherwise, and at most five are
  kept. Test: with two entries, one with many empty files and one with a single
  large file, the first leads at 500 free inodes and the second leads at
  1,000,000 free inodes, and also when the volume reports no inodes.
- AC-3. **The state directory is broken down.** Given a measurement of the state
  root, then it also gives:
  - `largest`: the five entries with the most bytes among the direct entries of
    `worktrees/`, the direct entries of `runs/` and the Cargo build output of
    each worktree (what `cargoTargets` finds), each `{ name, bytes, cut?, mtime,
    held? }` with `name` relative to the state root, such as
    `worktrees/issue-439/backend/target`. The bytes of a build output are
    counted in its worktree's entry too.
  - `held`, on a worktree and on its build output: `running` (an active chain in
    this process, a claim with a run in it, or a standing agent that is
    running), else `claim`, `paused` or `blocked` by the record the issue has,
    in that order, else `none`. It is judged from the same records as
    `staleLeftovers`, so a record that cannot be parsed still counts as one. An
    entry under `runs/` has no `held`.
  - `files`: the five single files with the most bytes anywhere under the state
    root, each `{ name, bytes, mtime }`.

  A measurement of the temp directory gives neither: its direct entries are the
  holders, and the names of other programs' files deeper in it do not belong in
  a finding, which becomes a public issue. No file's contents are read.
- AC-4. Amended by [519-disk-alarm-names-use-outside-state-dir](../519-disk-alarm-names-use-outside-state-dir/spec.md) AC-4: a measurement of the state root also gives `usage.outside`, `usage.unattributed_bytes` and their change. Amended by [498-disk-measurement-after-hourly-sweep-and-linked-root](../498-disk-measurement-after-hourly-sweep-and-linked-root/spec.md) AC-1: after an hourly sweep that requested a removal, the free space is read again before the measurement, and that reading is the one `usage` takes. **The rest of the volume, and what changed.** `FreeSpace` gains an
  optional `used` (bytes), which `statfsFreeSpace` fills with the volume's
  blocks less its free blocks, times the block size. Given a measurement, then
  `usage` is `{ at, free_bytes, walked_bytes, used_bytes?, elsewhere_bytes?,
  cut?, change? }`:
  - `at` is the sweep's time and `free_bytes` the volume's free space that the
    sweep last read before the measurement;
  - `walked_bytes` is the sum over all direct entries, not only the five kept;
  - `used_bytes` and `elsewhere_bytes` (`used_bytes` less `walked_bytes`, at
    least 0) are present when the reader gives `used`. `elsewhere_bytes` covers
    files outside the checked directory and deleted files that a process still
    holds open;
  - `cut: true` when the walk was cut short, which makes `walked_bytes` a lower
    bound and `elsewhere_bytes` an upper bound;
  - `change` is `{ since, free_bytes, walked_bytes, elsewhere_bytes? }`: the
    signed differences from the `usage` in the volume's previous report, with
    `since` its `at`. It is absent when that report has no `usage` (one written
    before this spec included) or when either measurement was cut.

  `disk-sweep.json` holds `largest`, `files` and `usage` beside `holders` for
  each volume and keeps them between measurements as it keeps `holders`. Given a
  measurement that fails, then the previous values are kept, as `holders` are
  today.
- AC-5. **A low spell is measured when it starts.** A volume's *low spell*
  starts on the tick on which it is still under a sweep floor after the urgent
  sweep and no spell is recorded for it, and ends on the first tick that reads
  it at or above both sweep floors. The report records it as `low_since`, and
  the process's sweep memory holds it too, as spec 114 AC-4 has it hold the
  episode, so a `disk-sweep.json` that cannot be written does not start the
  spell again. Given the tick a spell starts, when it raises no alarm, then one
  measurement is taken and logged as `{ kind: "disk-sweep-holders", path,
  free_bytes, free_inodes, usage, holders, largest, files }` (`largest` and
  `files` only for the state root). Given the alarm is raised on that tick, then
  the alarm's line carries the measurement and no `disk-sweep-holders` line is
  written. Later ticks of the spell take no measurement, except the one that
  raises the alarm and those on which the hourly sweep is due, which refresh the
  report. No tick measures a volume twice. Given an urgent sweep that lifts the
  volume to or above the sweep floors, then no spell starts. A spell sends
  nothing: only the alarm does.
- AC-6. Amended by [519-disk-alarm-names-use-outside-state-dir](../519-disk-alarm-names-use-outside-state-dir/spec.md) AC-5: the text also names the consumers outside the state directory and what none of them accounts for. **The alarm says where the bytes are.** Given the alarm of spec 064
  AC-2, then its `disk-sweep-alarm` line and its `infra_alarm` payload carry
  `usage`, and for the state root `largest` and `files`, beside `holders`. The
  line's fields are `{ kind: "disk-sweep-alarm", path, free_bytes,
  free_inodes, removed, usage, holders, largest, files }`: in this line and in
  `disk-sweep-holders`, `usage` comes before the lists, so a line that is cut
  (AC-7) still has it. The
  notification's text and the finding's `evidence` give, after what the sweep
  removed, the holders, each with its size in MiB, its inodes and its `mtime`
  (`>=` before the numbers of one cut short); then, for the state root, the
  largest parts with their sizes and `held`, and the largest files with their
  sizes; then the MiB used elsewhere on the volume (`at most` when the walk was
  cut); and, given a `change`, how much the free space, the checked directory
  and the rest of the volume changed since when. A value the measurement does
  not have is left out of the text. The alarm's parts, their order, their
  retries and its one sending per episode stay as spec 064 AC-2 and spec 114
  AC-4 say.

  Test: in a world whose state root has a claimed worktree with a run in it and
  a Cargo build output of at least 8 MiB, a run directory with a 4 MiB file, and
  a reader that reports 100 MiB free and a `used` of 1 GiB more than at the
  previous measurement, the alarm's line, event, message and finding each name
  `worktrees/issue-<n>/backend/target` with `held: running`, the run's file, and
  a rise elsewhere of 1 GiB less what the state root grew by; nothing is removed.
- AC-7. Amended by [519-disk-alarm-names-use-outside-state-dir](../519-disk-alarm-names-use-outside-state-dir/spec.md) AC-6: the limit also tells the agent to read `usage.outside` and its change. **Infra health judges by bytes and by `held`.** The `disk_full` limit in
  `agents/standing/infra-health.md` tells the agent, in substance:
  - to judge bytes when `free_bytes` is what is short and inodes when
    `free_inodes` is;
  - to read `usage.change` first: growth elsewhere on the volume points outside
    the state directory (Docker's images and layers, another program, a deleted
    file still held open) and growth in the state directory points at `largest`
    and `files`;
  - that only a worktree whose `held` is `none` is a chain that did not clean
    up. One that is `claim`, `paused` or `blocked` is kept on purpose and one
    that is `running` is in use, and the agent never calls these leftovers or
    proposes removing them by hand;
  - to use the `disk-sweep-holders` and `disk-sweep-alarm` lines of
    `service_log` as the timeline of a spell that is over.

  The rest of the limit stays, the one finding and the one `sweep_volume` it
  allows included.

  Those two lines are longer than the 2,048 bytes of spec 181 AC-2 when their
  lists are full, so they would reach the agent cut. Given a kept line of kind
  `disk-sweep-holders` or `disk-sweep-alarm`, then its size limit is
  `SWEEP_LINE_MAX_BYTES` (8,192) in place of `LINE_MAX_BYTES`, for keeping it
  whole and for the length of `cut.head`. Every other kind keeps
  `LINE_MAX_BYTES`, and the group caps apply to these two as to any other.
  Test: a `disk-sweep-holders` line and a `disk-sweep-alarm` line, each with
  `usage` and its `change`, five `holders`, five `largest` and five `files`
  whose names are 200 bytes long, reach `service_log` whole, with no `cut`; one
  of more than 8,192 bytes is cut, and its `head` holds all of `usage`.

  The input schema is unchanged: `disk_sweep` is an object
  without a fixed shape, and `free_space` keeps its fields.
- AC-8. **What the sweep may reclaim, recorded.** The stale leftovers of spec
  064 include one more entry, as `main` has it since PR #975: for a worktree
  kept for its claim, paused record or blocked record, or one not yet past the
  age, with no run in it, the Cargo build output that `cargoTargets` finds
  (a `target` directory that Cargo marked with `CACHEDIR.TAG`, beside a
  `Cargo.toml` at the worktree's root or one level down), once its last write is
  older than the age, 2 hours on the hourly sweep and 15 minutes on the urgent
  one. Only that directory goes. The worktree, its files, its commits and its
  registration stay, and no patch is written, since build output holds no work.
  A blocked chain's worktree is kept because its chain resumes in it. Nothing of
  a worktree with a run in it is listed at any age. This criterion changes no
  code, and the tests of PR #975 in `tools/scheduler/test/sweep.test.ts` that
  hold it stay as they are.

## 4. Marks on spec 064

- AC-1 is marked `Amended by` AC-4 and AC-5 here: the report of each volume
  has more fields.
- AC-2 is marked `Amended by` AC-1, AC-2, AC-5 and AC-6 here: the holders carry
  bytes and are ranked by what is short, a low spell is measured when it starts,
  and the alarm carries the breakdown.
- AC-3 and AC-4 are marked `Amended by` AC-8 here: the closed list has the Cargo
  build output of a kept worktree.
- AC-5 is marked `Amended by` AC-7 here: how the agent judges a `disk_full`
  alarm.

On spec 181, AC-2 and AC-4 are marked `Amended by` AC-7 here: the two lines
that carry a measurement have a larger size limit. Spec 181 is built, so the
marks are plain.

Spec 114 AC-4 is not marked: the alarm's order, retries and episode are as it
says.

## 5. Interfaces and files

- `tools/scheduler/src/service/sweep.ts`: `HOLDER_WALK_MS`; `Holder.bytes`; the
  types of `largest`, `files` and `usage`; `VolumeReport` with them and
  `low_since`, all optional so that a report written before this spec still
  reads; the measurement, which takes the place of `holders(volume, deps)`; the
  spell in `sweepVolumes` and in `SweepMemory`; the alarm's text and payloads.
  `SweepDeps` gains an optional monotonic clock in milliseconds, the test seam
  of the walk's time bound. `staleLeftovers` may share the code that decides
  `held`, and lists what it lists today. `walkCount` stays as the count of what
  a removal frees.
- `tools/scheduler/src/runner/host-space.ts`: `FreeSpace.used`, optional, so no
  other reader or test world changes; `statfsFreeSpace` fills it (AC-4).
- `tools/scheduler/src/standing/infra-health-input.ts`:
  `SWEEP_LINE_MAX_BYTES` and the limit `bounded` uses for the two lines
  (AC-7).
- `agents/standing/infra-health.md`: the `disk_full` limit (AC-7).
- `tools/scheduler/test/sweep.test.ts`: the `holders` test follows the
  measurement's interface (AC-1, AC-2); the test of a volume between the sweep
  floors and the launch floors, which lists the log's kinds, gains the
  `disk-sweep-holders` line (AC-5); new tests for AC-1 to AC-6.
- `tools/scheduler/test/infra-health-input.test.ts`: assertions on the prompt's
  `disk_full` limit (AC-7), on a report with the new fields reaching the
  agent's input and passing its schema, and the full-size and over-size lines
  of AC-7.

The tests of spec 064's alarm in tools/scheduler/test/e2e-sweep.test.ts match
parts of the text and of the payload that stay, so they need no change.

Everything under tools/scheduler/ and agents/ is on the sensitive-path list, so
the implementation PR gets the security review. The change adds no deletion, no
command, no network call, no action kind and no parameter. It sends names and
sizes of entries in the state directory, and no contents, through the channels
that already carry the holders. Nothing here changes the sensitive-path list,
the security criteria or what routes a sensitive diff to the security review.

## 6. Verification

- Tests that `pnpm test` runs, in `tools/scheduler/test/sweep.test.ts`:
  - AC-1: bytes of a directory of known files; a sparse file counted by its
    blocks; a file with two hard links counted once; a symlink not followed; a
    walk stopped by the entry bound and one stopped by the time bound, through
    the clock seam, each reporting `cut`;
  - AC-2: the ranking in the three cases the criterion gives;
  - AC-3: `held` for a worktree that is running, claimed, paused, blocked, has
    an unparsable record, or has none; a build output listed beside its
    worktree; the largest files; neither list for the temp directory;
  - AC-4: `usage` with and without `used`, its `change` against a previous
    report, and no `change` after a cut walk or a report without `usage`; and
    `statfsFreeSpace` giving a `used` above 0 for a real directory;
  - AC-5: one `disk-sweep-holders` line over three low ticks, also when
    `disk-sweep.json` cannot be written; none when the alarm is raised on the
    same tick; a new one after the volume recovered and ran low again;
  - AC-6: the world the criterion describes.
- AC-7 is held by the assertions in
  `tools/scheduler/test/infra-health-input.test.ts`, the two size cases
  included.
- The review checks by reading that the walk compares each directory's device
  with the checked directory's (AC-1), which a test cannot set up without a
  mount, and that `staleLeftovers` lists what it listed before (AC-8).
- After the deploy, the next `disk-sweep.json` that infra health reads has
  `usage` and `largest` for the state root. This is an observation for that
  agent, and no criterion rests on it.

## 7. Open decisions

None.
