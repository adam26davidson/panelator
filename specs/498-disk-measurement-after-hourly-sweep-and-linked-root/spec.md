# 498. The disk measurement reads the volume after an hourly removal and walks a checked directory that is a symlink

Status: written 2026-12-26 from the delivery-system design for issue #1532;
specs derived from that design need no maintainer approval (design section 11).
Amends [064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-1 and
[323-disk-sweep-names-what-holds-the-bytes](../323-disk-sweep-names-what-holds-the-bytes/spec.md)
AC-1 and AC-4 (marked as section 4 records). Both specs are built, so the marks
are plain.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (infra health is woken by alarms and judges their cause) and section
10 ("Small work skips layers": a tooling spec hangs directly off a top design);
[323-disk-sweep-names-what-holds-the-bytes](../323-disk-sweep-names-what-holds-the-bytes/spec.md),
whose measurement this spec corrects in two cases and otherwise keeps; and
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-1 and AC-2, whose hourly sweep, urgent sweep, floors and alarm stay as they
are except for the one reading AC-1 here adds.

## 1. Goal

Spec 323 gave the disk sweep a measurement: one walk of a volume's checked
directory, and beside it `usage`, which sets the walk's bytes against the bytes
the volume reports in use. `usage.elsewhere_bytes` (in use, less walked) and its
`change` are what tell infra health whether a volume filled from outside the
state directory; its prompt tells it to read `usage.change` first. Two cases
make that figure too high. The review and the security review of PR #1362 found
both by reading.

**The hourly sweep.** `sweepVolumes` in `tools/scheduler/src/service/sweep.ts`
reads a volume's free space once at the start. Its urgent branch reads it again
after the `sweep_volume` action. Its hourly branch removes the stale leftovers
and does not. The measurement that follows therefore takes `used` and `bytes`
from before the removal, while its walk counts what the removal left. So
`elsewhere_bytes` is too high by what the sweep freed, and the next
measurement's `change.elsewhere_bytes` is too low by the same amount. An hourly
sweep that removes a blocked worktree's 7 GB build output hides 7 GB of growth
elsewhere in the next measurement. The volume report's own `free_bytes` is the
earlier reading too. Spec 323 AC-4 asks for "the volume's free space that the
sweep last read before the measurement", which the code does to the letter, so
this is a change to what the specs ask and not a correction.

**A checked directory that is a symlink.** `measure` takes the device of the
checked directory with `lstat`, and lists the directory with `readdir`, which
follows a link. The walk enters no directory whose device differs from that one
and marks nothing cut for it. When the state root or the temp directory is a
symlink to a directory on another file system, the device is the link's: every
subdirectory is skipped as if complete, `walked_bytes` counts the direct entries
alone and `elsewhere_bytes` takes nearly the whole volume. Whether either
directory is a link on the scheduler's host is not known, so this is latent.

The fix: the hourly sweep reads the free space again once it has asked for a
removal, and the walk takes its device from the directory the checked path
resolves to.

## 2. Out of scope

- The urgent sweep, which already reads again after its action, and the alarm's
  parts, order, retries and episode (spec 064 AC-2, spec 114 AC-4).
- When a volume is measured (spec 323 AC-5) and what a measurement holds (spec
  323 AC-1 to AC-4), beyond the two cases here.
- Resolving the checked path anywhere else: `staleLeftovers`, the `sweep_volume`
  action and the free-space reader take the path as they do today.
- `walkCount` and `allocatedBytes` in the same file. Each takes its own root
  with `lstat` on purpose: the root is an entry about to be removed, or a build
  output, and a link there is counted as a link.
- The entries under the checked directory. They stay on `lstat`: no symlink
  below the checked directory is followed (spec 323 AC-1).
- Old reports. A `usage` written before this spec keeps its numbers; the first
  `change` after an hourly removal made before the deploy can still carry that
  removal's bytes.
- `agents/standing/infra-health.md`. What the agent is told about `usage` stays
  true; the figures it reads are now right in these two cases.
- The persistent data stores. `disk-sweep.json` keeps its path, its fields and
  its classification; this spec adds, moves and reclassifies no store.

## 3. Acceptance criteria

Definitions. The *checked volumes*, the *launch floors*, the *sweep floors*, the
*hourly sweep* (the routine sweep at the stale age) and the *urgent sweep* are
spec 064's. The *checked directory*, a *measurement*, `usage` and a *low spell*
are spec 323's. For one volume on one tick, the *first reading* is the free
space `sweepVolumes` reads before it sweeps, and the *later reading* is one it
makes after a sweep's action.

- AC-1. **The hourly sweep reads the free space again after it asked for a
  removal.** Given a tick on which the hourly sweep runs for a volume (the
  volume is not swept urgently and the sweep is due) and lists at least one
  stale leftover, when its `sweep_volume { path, age: "stale" }` request has
  ended, then the sweep reads the volume's free space again with the same
  reader, before the volume's report and its measurement are made. It does so
  whatever the request's outcome (applied, refused, failed, or thrown), because
  a removal that failed part-way has still freed space. From the later reading
  come:
  - the report's `free_bytes` and `free_inodes`;
  - the free space the measurement is given, so `usage.free_bytes`,
    `usage.used_bytes`, `usage.elsewhere_bytes`, the `change` computed from
    them, and the ranking of spec 323 AC-2;
  - the free MiB and inodes of the alarm's text, finding, log line and payload,
    when the alarm is raised on that tick. With the floors judged as AC-2 says
    and the sweep floors above the launch floors, only a blocked build raises
    it on such a tick (spec 362 AC-6).

  Given an hourly sweep that lists no stale leftover, or whose listing fails,
  then no action is requested and the free space is not read again: the tick
  reads it once, as on `main`. Given the later reading fails, then it is logged
  as `{ kind: "host-space-unknown", path, error }`, as the urgent sweep's is,
  and the first reading stands for everything above.
- AC-2. **The floors are judged on the first reading, as before.** Given the
  tick of AC-1, then whether the volume is under a launch floor (the alarm of
  spec 064 AC-2; a blocked build raises it too, spec 362 AC-6) and whether it
  is under a sweep floor (the low spell of spec 323 AC-5) are judged on the
  first reading, as on `main`. The reason: spec 064 AC-2 raises the alarm for a
  volume still low after the urgent sweep, and spec 323 AC-5 starts a spell on
  the tick the volume is still low after the urgent sweep. A volume that
  another program fills while the hourly removal runs has had only the
  stale-age sweep. So on that tick it starts no spell, gets no `low_since`, and
  raises no alarm for its free space; the next tick reads it low, sweeps
  urgently and judges it after that sweep. For that one tick the report may
  hold a `free_bytes` under a sweep floor with no `low_since`. The urgent sweep
  is unchanged: it judges on its later reading, as spec 064 AC-2 says.
- AC-3. **The walk's file system is the one the checked directory resolves
  to.** Given a measurement, then the device that decides which directories the
  walk enters is that of the directory the checked path resolves to (`stat`),
  not of a symlink at that path (`lstat`). Given a checked path that is a
  symlink to a directory on another file system than the link, then the
  measurement is the one a measurement of that directory by its own path would
  give: each direct entry is a holder with everything under it counted,
  `walked_bytes` is their sum, nothing is `cut` for the link, and
  `elsewhere_bytes` is `used_bytes` less that sum. Only the checked path itself
  is resolved. Every entry under it is still read with `lstat`: no symlink
  below is followed, and no directory on another file system than the resolved
  one is entered (spec 323 AC-1, unchanged below the root). Given a checked
  path that resolves to nothing (a link whose target is gone), then the
  measurement fails as it does today for a checked path that does not exist,
  and spec 323 AC-4 keeps the previous values.

## 4. Marks on specs 064 and 323

- Spec 064 AC-1 is marked `Amended by` AC-1 here: after an hourly sweep that
  requested the action, the free space is read again and the report holds that
  reading.
- Spec 323 AC-4 is marked `Amended by` AC-1 here: the free space "last read
  before the measurement" is, after an hourly sweep that requested a removal,
  a reading made after it.
- Spec 323 AC-1 is marked `Amended by` AC-3 here: the checked directory's file
  system is that of the directory its path resolves to.

Spec 064 AC-2 and spec 323 AC-5 are not marked: AC-2 here keeps what they say.
Spec 323's verification section says the device comparison is checked by
reading because a test cannot set it up without a mount. That sentence stays as
that spec's record; section 6 here gives the test that does without a mount.

## 5. Interfaces and files

- `tools/scheduler/src/service/sweep.ts`: in `sweepVolumes`, the later reading
  of the hourly branch (AC-1) and the two floor judgements kept on the first
  reading (AC-2); in `measure`, the device of the checked directory (AC-3) and
  the function's comment, which says what is and is not followed. No exported
  name, type or signature changes.
- `tools/scheduler/test/sweep.test.ts`: new tests for AC-1 and AC-2, in the
  `sweepVolumes` world that file already has.
- `tools/scheduler/test/sweep-linked-root.test.ts`: new, the test of AC-3. It
  is a file of its own because its module mock of Node's file-system promises
  module holds for the whole file (section 6).

The searches for tests that pin the change (the tests naming spec 323 and spec
064, the importers of the sweep module, and the readers that tests give
`sweepVolumes`) found no existing assertion that the change makes false. The
test worlds answer the free-space reader by path, any number of times, and no
test counts the reads of a tick with an hourly removal.

Everything under tools/scheduler/ is on the sensitive-path list, so the
implementation PR gets the security review. The change adds no deletion, no
command, no network call, no action kind, no parameter and no persistent data
store: tools/recovery/catalog.yaml and tools/recovery/stores.yaml stay as they
are. It follows one more link than today, the checked path itself, which the
scheduler's own configuration names (the state root, and the temp directory of
its environment); the directory listing and the sweep already follow it.

## 6. Verification

- Tests that `pnpm test` runs, in `tools/scheduler/test/sweep.test.ts`:
  - AC-1, the freed bytes. The temp directory holds a `panelator-test-` root
    with a file of at least 4 MiB of random bytes, and one other entry. The
    reader gives `used` and `bytes` for the temp directory by whether that root
    still exists: with it, `used` is higher and `bytes` lower by the root's
    allocated bytes `F`. Both values of `used` are well above what the
    directory holds, so `elsewhere_bytes` is never held at 0. A first tick, on which the root is not yet stale,
    measures. The root is then aged past the stale age and the clock moved one
    hour. On the second tick the root is removed, and the temp volume's report
    has the reader's value without the root as `free_bytes`, a
    `usage.used_bytes` lower by `F`, a `usage.elsewhere_bytes` equal to the
    first tick's, and `usage.change` with `walked_bytes` of minus `F`,
    `free_bytes` of plus `F` and `elsewhere_bytes` of 0.
  - AC-1, the failed reading. A reader that throws for the temp directory once
    the root is gone: the tick logs one `host-space-unknown` line for that
    path, and the report holds the first reading's `free_bytes`.
  - AC-2. A reader that gives the temp directory ample space while the stale
    root exists and, once it is gone, free bytes under the sweep floor and
    above the launch floor. On the tick of the hourly removal the log's kinds
    are `disk-sweep` alone, the report's `free_bytes` is the low value and it
    has no `low_since`, and nothing is sent. On the next tick, one minute
    later, the log gains `disk-sweep-urgent` and then `disk-sweep-holders`, and
    the report has `low_since`.
- A test that `pnpm test` runs, in
  `tools/scheduler/test/sweep-linked-root.test.ts`, for AC-3. Two real file
  systems cannot be had in a test without a mount, so the test gives the link
  another device than its target: a module mock of `node:fs/promises` whose
  `lstat` returns, for the link's path alone, the real result with a different
  `dev`, and passes every other call and every other function through (the
  module is mocked the same way in tools/scheduler/test/filer.test.ts). A
  directory holds `a/` with files and a nested directory with files, and a
  symlink inside `a/` to a directory outside that holds a file of 1 MiB. A
  symlink to the first directory is measured as the volume, with a `used` in
  the free space given. The holder `a` has the inodes and the allocated bytes
  of everything in and under `a/`, the outside file not among them;
  `usage.walked_bytes` is that sum, `usage.cut` is absent and
  `usage.elsewhere_bytes` is `used` less the sum. A second case in that file
  measures a symlink whose target does not exist, and the measurement rejects.
- The review checks by reading that `measure` resolves the checked path alone
  and still reads every entry under it with `lstat` (AC-3), that the hourly
  branch reads again whenever it requested the action and not otherwise (AC-1),
  and that the launch-floor and sweep-floor judgements of a tick with an hourly
  sweep use the first reading (AC-2).
- For the implement stage, before its change to
  `tools/scheduler/src/service/sweep.ts`: it runs the two test files with the
  new tests in place and reports which fail. On `main`'s source every new test
  fails: the first AC-1 test on `free_bytes`, `used_bytes` and `change`; the
  failed reading case on the `host-space-unknown` line, since `main` reads
  once and so logs none; the AC-2 test on the report's `free_bytes`; and both
  cases of the AC-3 file, the first on the holder's inodes and bytes and the
  second because `lstat` of a link whose target is gone succeeds. No criterion
  rests on this report: the tests hold each one after the change.

## 7. Open decisions

None.
