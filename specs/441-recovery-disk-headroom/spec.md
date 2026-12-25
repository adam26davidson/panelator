# 441. A backup workspace estimate and a disk headroom check that defers and deletes nothing

Status: written 2026-12-25 from the data-protection-and-recovery design for
issue #1207 (its planned child `recovery-disk-headroom`). Marks
[431-recovery-data-inventory](../431-recovery-data-inventory/spec.md) AC-8
(built).
Class: tooling. Domain: automation.
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data protection and recovery](../../docs/designs/data-protection-and-recovery.md)
sections 2 (synthetic data only, no live state, nothing deleted) and 4 (respect
the scheduler's disk floors and alarms, measure free bytes and inodes on source
and staging volumes, estimate peak workspace, bound scratch space and
concurrency, defer safely, report the reason and the next check, no second
sweeper); [full disk postpones runs](../059-full-disk-postpones-runs/spec.md)
(the launch floors); [disk sweep and infra health](../064-disk-sweep-and-infra-health/spec.md)
(the low threshold and its alarm);
[full state volume](../114-full-state-volume-does-not-stop-scheduler/spec.md)
(the write floors);
[recovery data inventory](../431-recovery-data-inventory/spec.md) (the report
this spec reads sizes from).

## 1. Goal

A backup stages copies before it stores them, and the delivery laptop's disk is
already managed to floors: under 2 GiB free the scheduler's sweep turns urgent
and no build starts, under 512 MiB no run starts, under 64 MiB the scheduler
pauses. On 2026-12-11 the state volume lost 10 GB in three minutes (#972). A
capture that stages a few gigabytes at the wrong moment would cause the same
stop.

This spec adds a second read-only command to the recovery package. Given the
directories a capture would read from, the directory it would stage into and an
inventory report of spec 431, it says how many bytes and inodes the capture may
use at its peak, measures the free bytes and inodes of every volume involved
with the scheduler's own reading against the scheduler's own floors, and
answers `proceed` or `defer` with reason codes and the time of the next check.
It deletes, writes and creates nothing, whatever it finds.

The spec builds and tests the command with synthetic trees, injected readings
and a fake clock. It runs no check of a real volume beyond the test run's
temporary directory, and nothing calls the command.

## 2. Out of scope

- Any cleanup. The command removes no file, in the staging directory or
  anywhere, and asks no sweep to run. Reclaiming space stays with the
  scheduler's disk sweep (specs 064, 323, 409); this spec adds no sweeper.
- Any change to a floor's value, to when the scheduler's sweep, alarm, launch
  check or build admission act, or to what they report. AC-1 moves six
  constants and one function to a file of their own and changes no behaviour.
- Reading the scheduler's state: `disk-sweep.json`, `host.json`, claims, the
  event store. The command is given paths and reads their volumes itself
  (section 5).
- Creating the staging directory, staging anything, enforcing the bound during
  a capture, serializing runs, retrying (`recovery-local-engine`). That child
  calls this spec's function before and during a capture and holds its run to
  the bound it returns.
- Which datasets are captured and how often (`recovery-dataset-policy`). The
  estimate counts every dataset the inventory reports as `protect` and present.
- A health event, a notification or a console view of a deferral
  (`recovery-health-alerts`, `recovery-console`).
- A schedule, a timer, a service, a call from the scheduler, a stage or CI.

## 3. Acceptance criteria

### The shared floors

AC-1. **One definition of the floors and of the reading.** Given the constants
`MIN_FREE_BYTES`, `MIN_FREE_INODES`, `STATE_WRITE_FLOOR_BYTES` and
`STATE_WRITE_FLOOR_INODES`, the type `FreeSpace` and the function
`statfsFreeSpace` of tools/scheduler/src/runner/host-space.ts, and the
constants `SWEEP_FREE_BYTES` and `SWEEP_FREE_INODES` of
tools/scheduler/src/service/sweep.ts, when the implementation lands, then:

- `tools/scheduler/src/runner/disk-floors.ts` defines all eight, each with the
  value, the type and the body it has on `main` today, and exports nothing
  else. Its only import statement takes `statfs` from `node:fs/promises`;
- the two files they came from re-export the names they exported before and
  define none of them, so every other import in the repository resolves as it
  did. No other file under tools/scheduler/ changes, and no scheduler test
  changes;
- no comment or string in the new file holds the text `tools/recovery/src`
  (spec 431 AC-17 reads the scheduler's sources for it);
- a test under `tools/recovery/test/` imports the six constants and the
  function from the new file and from the two old ones and finds each pair
  identical (`toBe`), and reads the new file's text and finds exactly one
  `import` statement, the one above. The type is held by the type check.

*(agent's call)*: the recovery command must use the scheduler's floors, not a
copy that can drift, and host-space.ts cannot be imported for them: it imports
the chain's state machine, which a command that reads private directories
should not load. A file with no import of the scheduler's own is the smallest
change that gives one definition. The test pins no value, so a later change of
a floor needs no change here.

### The command

AC-2. **Paths are named, never found.** Given
`node tools/recovery/src/headroom.ts --source <path> [--source …] --staging
<path> --inventory <file> [--previous-inventory <file>] [--previous <file>]
[--window-s <n>] [--max-scratch-bytes <n>] [--max-scratch-inodes <n>]
[--host-label <label>]`, when it starts, then it examines only the paths its
arguments name. It has no default path, reads no configuration file or
environment variable to find one, and expands no `~`. Before any reading it
refuses, with exit status 2, an empty standard output and the one line
`headroom: <code>` on standard error:

- `usage`: no `--source` or more than 64, not exactly one `--staging`, no
  `--inventory`, an unknown flag, a flag other than `--source` given twice, a
  flag without a value, `--window-s` outside 60–86400 (default 900), a
  `--max-scratch-bytes` or `--max-scratch-inodes` that is not an integer from
  1 to 9007199254740991 (default: none), a `--host-label` not matching
  `^[a-z0-9-]{1,32}$` (default `unlabelled`);
- `path-refused`: a source or staging path that is not absolute, that holds a
  `.` or `..` segment or a doubled or trailing `/`, that is `/`, that is the
  home directory or an ancestor of it (home is `os.homedir()` and, when set,
  `$HOME`), or that equals or lies inside another named source or staging path
  (so the staging directory is never inside a source, nor a source inside it);
- `path-refused` also, when the process runs under vitest (`VITEST` is set),
  for a source, a staging path or one of the three input files that does not
  lie under the operating system's temporary directory;
- `inventory-invalid`: the `--inventory` file cannot be read or is not an
  inventory report as AC-6 reads it.

No line it writes in any case echoes an argument's value or the text of an
error, and an unexpected failure prints `headroom: internal` and exits 2.

AC-3. Amended by [442-recovery-dataset-policy](../442-recovery-dataset-policy/spec.md) AC-5, applying once 442 is built: the plan command's file also imports `readFileSync`, so the headroom command is not the only file beside the catalog's that reads a file. **What it touches.** Given a run of the command, then the only
file-system calls it makes are: one `lstat` on each named source and staging
path; one `statfsFreeSpace` (AC-1) for each volume (AC-4); and one read of each
input file named by `--inventory`, `--previous-inventory` and `--previous`. It
never opens a directory, follows a link, reads a link's target, calls `stat`,
`realpath` or `access`, creates a directory, writes, renames, removes, spawns a
process or opens a socket. The command takes its three file-system functions
(`lstat`, `freeSpace`, `readFile`) as a parameter, and:

- a test runs it with a recording triple and finds exactly those calls, on
  those paths, for a run that proceeds and for a run that defers;
- a test reads the sources and finds that `tools/recovery/src/headroom.ts`
  imports nothing from `node:fs` but `readFileSync`, that
  `tools/recovery/src/headroom-assess.ts` imports nothing from `node:fs` and
  nothing outside the package except the floors file, and that the only import of the two files from
  outside the package, Node's own modules aside, is
  `../../scheduler/src/runner/disk-floors.ts`;
- the import reading of spec 431 AC-8 in `tools/recovery/test/scan.test.ts`
  expects `["readFileSync"]` for `headroom.ts` and still expects no `node:fs`
  import of every other file it did not name before, and its list of modules
  no source file may import is unchanged.

This amends spec 431 AC-8, which let `readFileSync` into `catalog.ts` alone and
no call but `lstat` and `opendir` into the package: the package now also reads
a volume's free space and three report files, in the headroom command only. The
inventory command's own calls are as AC-8 says.

### Paths, volumes and readings

AC-4. **Paths and volumes.** Given the named paths, sources in the order given
and the staging path last, when the command examines them, then each gets a
`status` from its `lstat`, which follows no link: `ok` (a directory),
`missing` (`ENOENT`), `denied` (`EACCES` or `EPERM`), `not-a-directory`, `link`
(a symbolic link, whatever it points to) or `unreadable` (any other failure).
The `ok` paths are grouped into **volumes** by the device number `lstat`
reports: paths with one device number are one volume, the volumes are numbered
from 0 in the order of their first path, and a volume's `roles` are the sorted
distinct roles (`source`, `staging`) of its paths. A path that is not `ok`
belongs to no volume. Tests give device numbers through the injected `lstat`
and cover: two sources on one volume (one volume, one reading); the staging
path on a source's volume (one volume with both roles); the staging path on a
volume of its own; and three paths on three volumes.

AC-5. **Readings.** Given a volume, when the command reads it, then it calls
the injected `freeSpace` once, on the volume's first path, and takes
`free_bytes`, `free_inodes` and `used_bytes` from the result as
`statfsFreeSpace` gives them (`inodes: null` for a volume that reports none,
`used_bytes: null` when `used` is absent). The reading is **missing** when the
call throws, or when `bytes` is not a finite number of at least 0, or when
`inodes` is neither `null` nor such a number: the three values are then `null`.
A volume whose reading has `inodes: null` is not judged on inodes, as in the
scheduler (spec 059), and gets the gap `inodes-not-reported`. A missing reading
is never passed as healthy (AC-9). Tests cover a throw whose message carries a
canary string, `NaN`, a negative number, and `inodes: null`.

### The estimate

AC-6. **Source size from the inventory.** Given the `--inventory` file, when
the command reads it, then it is a JSON object with `format`
`panelator-recovery-inventory`, `version` 1, an `observed_at` that parses as a
time, a string `host_label`, an integer `catalog_version` and an array `roots`
whose elements each have an integer `index`, a string `kind` and an array
`datasets` of objects with a string `id`, `state` and `treatment`, a boolean
`complete`, and `files`, `directories`, `links`, `other`, `bytes` and
`allocated_bytes` each `null` or an integer of at least 0; anything else is
`inventory-invalid` (AC-2). The command reads no other key. A dataset is
**counted** when its `treatment` is `protect` and its `state` is
`local-copy-only`; a counted dataset with a `null` among the six numbers is
`inventory-invalid`. Then:

- `source_bytes` is the sum, over the counted datasets, of the larger of
  `bytes` and `allocated_bytes` (a staged copy of a sparse file can take the
  first, of a small file the second);
- `source_inodes` is the sum of their `files`, `directories`, `links` and
  `other`;
- `datasets` is how many were counted, and `incomplete` is how many datasets
  with `treatment: protect` either are counted with `complete: false` or have
  the `state` `denied` or `unknown`. When `incomplete` is above 0 the two sums
  are lower bounds and the run defers with `estimate-incomplete` (AC-9).

A `protect` dataset in the state `not-present` adds nothing and is no reason.
Excluded datasets and unclassified entries are not counted: nothing stages
them.

AC-7. **Growth.** Given `--previous-inventory`, when its file reads as AC-6
asks, its `observed_at` is at least 60 seconds before the `--inventory`
report's, and its `host_label` and `catalog_version` equal that report's, then
`growth` is `{ over_s, bytes_per_hour, inodes_per_hour }`: `over_s` the whole
seconds between the two, and each rate the change of the AC-6 sum, taken over
the datasets counted and `complete` in both reports (matched by root `index`,
root `kind` and `id`), times 3600 over `over_s`, rounded up to an integer; a
shrinking source gives a negative rate. In every other case (no flag, an
unreadable or invalid file, a later or too-close time, another label or catalog
version, no dataset in both) `growth` is `null` and the report has the gap
`growth-unmeasured`; the command does not refuse and does not defer for it.

AC-8. **The bounded peak.** Given the sums and the growth, then
`allowance_bytes` is `bytes_per_hour × window_s / 3600` rounded up, or 0 when
the rate is negative or `growth` is `null`; `allowance_inodes` likewise;
`peak_bytes` is `source_bytes + allowance_bytes` and `peak_inodes` is
`source_inodes + allowance_inodes`. The peak is the workspace of one capture
run that stages every counted dataset once and holds it for at most `window_s`
seconds; the report states `concurrent_runs: 1`, and the peak is a bound, not a
forecast: a consumer holds its run to it and stops staging at it (section 2).
When `--max-scratch-bytes` is below `peak_bytes`, or `--max-scratch-inodes`
below `peak_inodes`, the run defers with `scratch-bound-exceeded`; the peak is
never lowered to fit.

### The judgement

AC-9. **Floors, levels and reasons.** Given the three pairs of AC-1, called
`write` (`STATE_WRITE_FLOOR_*`), `launch` (`MIN_FREE_*`) and `low`
(`SWEEP_FREE_*`), and "under a pair" meaning `free_bytes` below its bytes or a
non-null `free_inodes` below its inodes (strictly, as the scheduler compares),
then each volume has:

- `level`: `unknown` for a missing reading, else `write-floor`, `launch-floor`
  or `low` for the first of the three pairs, in that order, it is under, else
  `ok`;
- `demand_bytes` and `demand_inodes`: the peak of AC-8 for the volume with the
  role `staging`, 0 for every other;
- `after_bytes` and `after_inodes`: free less demand (`null` where free is
  `null`), which may be negative;
- at most one reason, the first that applies: `reading-missing`; `volume-low`
  (its `level` is not `ok`, with or without demand: a source volume under
  pressure defers the capture too); `peak-exceeds-headroom` (`after_bytes`
  below the `low` bytes, or a non-null `after_inodes` below the `low` inodes);
  `pressure` (AC-10).

Beside the volumes' reasons the run has one reason for each path that is not
`ok` (`path-missing`, `path-denied`, `path-not-a-directory`, `path-link`,
`path-unreadable`), `estimate-incomplete` (AC-6) and `scratch-bound-exceeded`
(AC-8). The same floors hold on every volume, the scheduler's or not. Tests
cover each boundary one below and at the value for bytes and for inodes, a
volume shared by a source and the staging path that defers with
`peak-exceeds-headroom` where the same sizes with the staging path on a roomy
volume of its own proceed, and a peak that fits by bytes and not by inodes.

AC-10. **Sudden pressure.** Given `--previous`, an earlier report of this
command, when its file parses as JSON with the `format` and `version` of AC-12,
an `observed_at` between 1 and 86400 seconds before the run's clock, the same
`host_label`, and a `paths` array of the same length with the same `role` and
`volume` at every index, then each volume with a non-null `free_bytes` in both
reports has `trend`: `{ over_s, fall_bytes, fall_inodes, projected_fall_bytes,
projected_fall_inodes }`, where a fall is the earlier free value less the
present one (negative when space was freed; `fall_inodes` and its projection
`null` when either reading has none), and a projection is `fall × window_s /
over_s` rounded up, or 0 for a fall of 0 or less. The volume's reason is
`pressure` when no earlier reason of AC-9 applies and `after_bytes` less
`projected_fall_bytes` is below the `low` bytes, or a non-null `after_inodes`
less a non-null `projected_fall_inodes` is below the `low` inodes. In every
other case (no flag, a file that cannot be read, is empty, is NUL-filled or is
not such a report, a time outside the range, another label or layout) every
`trend` is `null` and the report has the gap `trend-unmeasured`: an unreadable
earlier report is treated as absent and never stops the check (the failure of
#720, which spec 328 repaired for the sweep's own report). Each run judges the
present reading afresh: a volume that proceeded a minute ago and is now under
the `low` pair defers with `volume-low`, whatever the earlier report said.
Tests use the fake clock and cover a fall at the rate of #972 (10 GB in 180
seconds on a volume with 11 GB free and no demand: `pressure`), the same
volume steady or rising (no reason), a fall whose projection ends one byte
above and one byte below the floor, the drop under the floor between two runs,
and each unusable earlier report.

AC-11. **Decision, next check and exit status.** Given the reasons, then
`decision` is `defer` when there is at least one and `proceed` otherwise.
`reasons` lists each as `{ code, path, volume }` (`path` an index of AC-4 or
`null`, `volume` an index or `null`), sorted by code, then path, then volume,
with these codes and no other: `path-missing`, `path-denied`,
`path-not-a-directory`, `path-link`, `path-unreadable`, `reading-missing`,
`volume-low`, `peak-exceeds-headroom`, `pressure`, `estimate-incomplete`,
`scratch-bound-exceeded`. `gaps` lists what the run could not measure and did
not defer for, as `{ code, volume }` sorted the same way, with the codes
`growth-unmeasured`, `trend-unmeasured` and `inodes-not-reported` and no other.
`next_check_at` is the run's clock plus `window_s` seconds when the decision is
`defer`, and `null` when it is `proceed`. The command exits 0 when it wrote a
report with `proceed`, 1 when it wrote one with `defer`, and 2 when it wrote
none (AC-2). Gaps alone do not change the exit status. A test reaches every
reason code and every gap code, and the three exit statuses.

AC-12. **The report.** Given a run that passed AC-2, when it ends, then the
command writes one JSON document and a newline to standard output, with these
keys in this order and nothing else: `format` (`panelator-recovery-headroom`),
`version` (1), `observed_at` (the injected clock's time, ISO 8601 in UTC, to
the second), `host_label`, `window_s`, `concurrent_runs` (1), `floors`
(`{ low, launch, write }`, each `{ bytes, inodes }`, the values of AC-1),
`paths` (each `{ index, role, status, volume }`), `volumes` (each `{ index,
roles, level, free_bytes, free_inodes, used_bytes, demand_bytes,
demand_inodes, after_bytes, after_inodes, trend }`), `estimate` (`{ datasets,
incomplete, source_bytes, source_inodes, growth, allowance_bytes,
allowance_inodes, peak_bytes, peak_inodes, max_scratch_bytes,
max_scratch_inodes }`, the last two `null` when not given), `decision`,
`reasons`, `gaps`, `next_check_at`. Every number in it is an integer. The
document holds no path, no file or directory name, no device number, no user or
group and no text of an error. Two runs with the same arguments, inputs,
readings and clock print the same bytes.

### Safety

AC-13. **A deferral changes nothing, and nothing private leaves.** Given a
synthetic tree in which a canary string is in every named path, in the input
files' paths, in the names and contents of files inside the source and staging
directories, and in the message of an injected `lstat` and `freeSpace` failure,
when the command runs (through its exported entry function with injected
output, and once as a child process on the test's temporary directory), then:

- neither standard output nor standard error holds the canary, for a run that
  proceeds, for a run with every reason code, and for each refusal of AC-2;
- after a run with each reason code, a listing of the test's tree (every
  entry's name, type, size and modification time) equals the listing taken
  before, and a staging path that did not exist still does not;
- the child-process run prints a document with the keys of AC-12 and exits 0
  or 1 (its decision depends on the test host's real free space and is not
  asserted).

AC-14. **The function a capture calls.** Given
`tools/recovery/src/headroom-assess.ts`, then it exports a function `assess`
that takes the path statuses and device numbers, the volumes' readings, the
parsed inventory reports, the parsed earlier report, the window, the scratch
limits, the label and the time, and returns the document of AC-12 and the
decision. It calls no file-system function, reads no clock and no environment,
and holds no state between calls, so that a capture can call it again with a
fresh reading while it runs. A test calls it twice with the same input and
finds equal results, and a test of AC-3 finds it has no import outside the
package but the floors file.

AC-15. **Nothing calls it.** Given the repository after the implementation,
then the absence test of spec 431 AC-17, unchanged, still passes: no file under
tools/scheduler/src/, tools/hil/src/, agents/ or .github/workflows/ holds the
text `tools/recovery/src`. The `recovery/` entry of `tools/README.md` keeps
every sentence it has and gains the headroom command: its command line, that it
reads each named path's volume and the report files it is given and nothing
else, that it deletes, writes and creates nothing and answers `proceed` or
`defer` with reason codes and the next check, the three exit statuses, that a
deferral for `volume-low` is explained by the scheduler's disk sweep report
(specs 064 and 323), which names what holds the bytes, and that running it on
a real path is, like the inventory, the maintainer's separately authorized act,
which no stage performs. The new sentences stand before the entry's sentence on
CI's typecheck. A test holds the command line and the phrases `deletes, writes
and creates nothing` and `which no stage performs`.

## 4. Interfaces and files

The implementation adds:

- `tools/scheduler/src/runner/disk-floors.ts`: the six floor constants,
  `FreeSpace` and `statfsFreeSpace` (AC-1);
- `tools/recovery/src/headroom-assess.ts`: `assess` and the types of its input
  and of the report (AC-4 to AC-12, AC-14);
- `tools/recovery/src/headroom.ts`: the command and its exported entry
  function `main(argv, io)`, returning a promise of the exit status, where `io`
  gives the output streams, the clock, the home directory, the environment and
  the three file-system functions (AC-2, AC-3, AC-13);
- `tools/recovery/test/`: the tests of every criterion, with their helpers.
  They build their trees under the test run's temporary directory and remove
  nothing outside it.

It changes these existing files:

- `tools/scheduler/src/runner/host-space.ts` and
  `tools/scheduler/src/service/sweep.ts`: each re-exports from the new file
  what it defined (AC-1);
- `tools/recovery/test/scan.test.ts`: the import reading of spec 431 AC-8
  expects `readFileSync` in the headroom command's file (AC-3);
- `tools/recovery/test/absence.test.ts`: the README test gains the assertions
  of AC-15;
- `tools/README.md`: the entry's new sentences (AC-15);
- `tools/recovery/package.json`: its `description` may name the headroom
  check; nothing else in it changes.

tools/scheduler/ and tools/recovery/ are sensitive paths, so the implementation
gets the security review. No scheduler test changes: the searches for tests
that read the text of the two scheduler files, or that assert where the eight
names (the six constants, the type and the function) are defined, found none, and every test that imports the names keeps its
import. The sensitive-path list, the CI workflow, the workspace-config test,
the lock file and the recovery package's type-check configuration are not
changed: the package gains no dependency and its source globs already cover the
new files.

## 5. Design notes (agent's calls)

- **The `low` pair is the line.** A capture that leaves a volume under 2 GiB
  or 100000 inodes turns the scheduler's sweep urgent, stops build admission
  (spec 362 takes the same value as its floor) and, when the sweep reclaims
  nothing, raises the `disk_full` alarm. The two lower pairs only grade how bad
  a reading already is. Using the highest existing line on every volume
  relaxes nothing and adds no threshold of this spec's own.
- **Its own reading, not the sweep's report.** `disk-sweep.json` is live
  scheduler state, which design section 2 keeps every stage away from, and it
  is up to an hour old while #972 emptied the volume in three minutes. The
  command therefore makes the reading the sweep itself makes, at the moment it
  decides. It depends on nothing #720 and #972 built: it reads none of their
  files, and what it takes from them is their lessons, in AC-10 (an unreadable
  derived report is treated as absent) and in AC-15 (the sweep's report is
  where an operator learns what holds the bytes).
- **A missing reading defers.** The scheduler passes a volume it cannot read,
  because a check that blocks every run on its own failure would stop the
  pipeline. A backup that waits one window loses nothing, and one that stages
  onto a volume it could not measure can cause the stop the floors exist to
  prevent. So the same missing reading is judged the other way here.
- **Unmeasured growth and trend are gaps, not reasons.** The first run has no
  earlier report of either kind, and the `low` pair already leaves the cushion
  the scheduler itself works with. Refusing until two reports exist would make
  the first capture impossible; reporting the gap keeps it visible.
- **The larger of size and allocated size.** Which of the two a staged copy
  takes depends on the file system and on how the copy is made, so the bound
  takes the larger for each dataset.
- **One run, every dataset.** The design serializes runs and asks related files
  at one generation, so the worst case of one run is every counted dataset
  staged at once. A consumer that stages less at a time stays within the bound;
  one that would run two captures finds `concurrent_runs: 1` and cannot read
  the bound as covering both.
- **One window for the allowance, the projection and the next check.** They
  are the same question, how long the workspace is held, and 15 minutes leaves
  a deferred hourly capture three more attempts before the next one is due.
- **No device number in the report.** Volumes are matched between two reports
  by the layout of the named paths, which the same command line reproduces; a
  changed layout loses the trend for one run and nothing else.

## 6. Verification

- Tests that `pnpm test` runs, under `tools/recovery/test/`, hold AC-1 to
  AC-15: the identity of the six constants and the function and the floors
  file's one import (AC-1); each refusal (AC-2); the recorded calls and the import reading
  (AC-3); the four volume layouts (AC-4); the missing readings (AC-5); the
  sums, the counted and incomplete datasets and an invalid inventory (AC-6);
  measured, negative and unmeasured growth (AC-7); the allowance and both
  scratch limits (AC-8); the boundaries of the three pairs and the shared
  volume (AC-9); the pressure cases and the unusable earlier reports (AC-10);
  every reason, gap and exit status (AC-11); the keys, their order and
  byte-for-byte repeatability (AC-12); the canaries and the unchanged tree
  (AC-13); the pure function (AC-14); the README assertions (AC-15). The
  absence test of spec 431 AC-17 reads four directories, none of which holds a
  test or this spec.
- The scheduler's own tests, unchanged, hold that AC-1 changes no behaviour;
  CI type-checks both packages, which holds the moved type.
- The implement stage runs the suite as AGENTS.md asks and reports its output
  in the pull request's description.
- The review reads, on the list of changed files it is handed, that the pull
  request changes nothing outside section 4's files; reads in the diff of the
  two scheduler files that each loses only the definitions AC-1 names and gains
  only their re-export, and in the new floors file that each value and the
  function's body are the removed ones; and reads the two new recovery sources
  for any call that writes, removes or creates. The security review reads the
  diff as a sensitive one.

## 7. Open decisions

None.
