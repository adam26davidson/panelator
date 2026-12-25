# 449. An inactive local backup engine: consistent captures, a repository interface validated on Restic, private manifests, modelled retention and disabled schedule examples

Status: written 2026-12-25 from the data-protection-and-recovery design for
issue #1210 (its planned child `recovery-local-engine`). Marks
[431-recovery-data-inventory](../431-recovery-data-inventory/spec.md) AC-8
(built).
Class: tooling. Domain: automation.
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data protection and recovery](../../docs/designs/data-protection-and-recovery.md)
sections 2 (synthetic data only, no live state, no service enabled, nothing
deleted, no approval inferred), 3 (the modelled recovery points, age measured
from the source checkpoint, an overdue snapshot stays overdue, the last usable
point is never expired), 4 (supported SQLite snapshots, committed JSONL
prefixes, a private manifest, a partial set does not advance last success,
copies outside their source roots, serialized runs, bounded retries,
interruption and resume; Restic evaluated against a local repository, with the
capture and repository interfaces separate) and 5 (restore into an empty
destination, validated before anything is executed);
[441-recovery-disk-headroom](../441-recovery-disk-headroom/spec.md) AC-14 (the
function a capture calls);
[442-recovery-dataset-policy](../442-recovery-dataset-policy/spec.md) AC-3 and
AC-8 (the snapshot contracts and the private plan);
[447-recovery-secret-custody](../447-recovery-secret-custody/spec.md) AC-6 and
AC-7 (the key interface and its test-only runner).

## 1. Goal

The recovery tooling can say what to protect (specs 431, 442), whether there is
room (441) and how a key is held (447). Nothing yet copies a byte. This spec
adds the engine, as a library that nothing runs:

1. a **repository interface** with an adapter for Restic at one pinned version,
   driven only through the key interface of spec 447, and validated against a
   local repository: encryption of contents, names and manifest,
   deduplication, integrity checking, portable restore and the lost key;
2. a **capture** that takes the private plan of spec 442 and an explicit list
   of allowed datasets, snapshots each dataset by its contract (`file-copy`,
   `jsonl-prefix`, `sqlite-online`) into a bounded private staging directory,
   writes a private manifest, stores the set and records the run; it defers
   under storage pressure, never overlaps another run and recovers from an
   interrupted one;
3. a **retention model** that says, dry, which recovery points the policy's
   model keeps, and a **schedule model** that says which datasets are due or
   overdue after missed runs;
4. **schedule examples** that cannot be enabled as they stand.

The engine has no command, no entry point and no live key runner. Its tests use
synthetic files, temporary directories, fake clocks and dummy keys.

## 2. Out of scope

- A command, a timer, a service, a live `KeyedRunner` or any caller of the
  engine. Activation is a later, separately approved decision (design section
  2; planned child `recovery-host-runbook`).
- Any live dataset, real root, real key or the scheduler's state directory.
- Any repository that is not a local directory, and any S3 definition or cost
  model (planned child `recovery-s3-plan`).
- Removing a recovery point or repository data. The interface has no such
  operation and the adapter never calls the tool's removal commands, not even
  dry.
- The methods `writer-checkpoint`, `git-bundle` and `export`: the capture takes
  a method table, and the planned children `recovery-scheduler-checkpoint` and
  `recovery-git-archive` add theirs. A generation common to several stores of
  one writer needs that writer's checkpoint and is theirs too.
- Restore drills, fallback to an older point, SQLite relationship checks and
  recovery timing (planned child `recovery-restore-drills`); health events and
  alerts (`recovery-health-alerts`); any console screen (`recovery-console`).
- Any change to the catalog, the policy, the custody register, the scheduler,
  the HIL harness, a workflow or the list of sensitive paths.
- Parsing the hardware register: its format belongs to the hardware lifecycle
  work. AC-11 checks digests a caller supplies.

## 3. Acceptance criteria

Paths in this section are under `tools/recovery/` unless written in full.
"The engine's files" are the source files this spec adds under
`tools/recovery/src/`.

### The tool and the repository interface

AC-1. **One pinned tool version, fetched by checksum for tests only.** Given
`tools/recovery/restic.json`, then it holds exactly `version` (`0.20.0`),
`platform` (`linux-x64`), `url`
(`https://github.com/restic/restic/releases/download/v0.20.0/restic_0.20.0_linux_amd64.bz2`),
`asset_sha256`
(`0ccd9fa7885074a24603b051e01bf9bd8b5e45d6a1791e9d9887e9e9372107f7`, the line
of the release's own `SHA256SUMS`) and `binary_sha256`
(`c109579d3a1a4d26094bef5400ac5645fceb1043414c05f51b8fb48272001c72`, the
decompressed file). A test helper, `test/restic-bin.ts`, gives the tests the
binary:

- it looks for `tools/recovery/node_modules/.cache/restic-0.20.0/restic`, a
  path inside the worktree that the repository already ignores, and accepts it
  only when its SHA-256 is `binary_sha256`;
- otherwise, on `linux` and `x64`, it downloads `url`, checks `asset_sha256`,
  decompresses with the host's `bzip2`, checks `binary_sha256`, and moves the
  file into place by a rename from a name unique to its process, so that two
  test workers cannot see a partial file; a file that fails a checksum is
  removed and never executed;
- when it cannot give the binary it gives a reason word instead
  (`platform`, `download`, `checksum`, `decompress`). Then, with the
  environment variable `GITHUB_ACTIONS` equal to `true`, every suite that
  needs the binary fails with that word; otherwise those suites are skipped
  and one test that always runs prints the word.

No source file and no workflow downloads the tool, and the fetched binary is
committed nowhere. Tests hold the five values against the constant
`RESTIC_VERSION` exported by `src/restic-repository.ts`, and the helper's
refusal of a file with a wrong checksum (with a local file, not a download).

AC-2. **The repository interface.** Given `src/repository.ts`, then it exports
the types by which a capture uses a repository, and no code that touches a
file, a process or a key:

- `Repository`: `kind` (a word, `restic` for the adapter), `location` (the
  path it was made for) and the operations `version()`, `init()`,
  `store(setDir, { run, checkpoint })`, `points()`, `verify({ readData })`,
  `restore(point, target)` and `clearStaleLocks()`;
- every operation returns an object with `outcome`, one of `ok`,
  `key-unavailable`, `wrong-key`, `no-repository`, `locked`, `failed`,
  `no-exit`, `incompatible-version`, `bad-output`, and for `ok`: `store` adds
  `point`, `bytes_processed` and `bytes_added`; `points` adds `points` (each
  `{ id, run, checkpoint }`, oldest checkpoint first) and `foreign` (the count
  of entries that carry no run and checkpoint of this engine); `version` adds
  `version`. A result holds no text of a tool's output;
- there is no operation that removes a point, removes repository data or
  changes a key;
- `checkLocation(path)` returns a problem word unless the path is absolute,
  holds no `:` and no NUL, and has no `.` or `..` segment: a repository is a
  local directory, and a location the tool could read as a remote one is
  refused.

A test holds each refusal of `checkLocation`, among them `s3:bucket/x`,
`sftp:host:/x`, `rest:https://host/`, `/a/b:c` and a relative path, and reads
the file for the absence of any import but type imports.

AC-3. Amended by [465-recovery-restore-drills](../465-recovery-restore-drills/spec.md) AC-19: a restore drill reads and writes under the work directory it is given, and its SQLite check opens a restored database read-only. Amended by [458-recovery-git-archive](../458-recovery-git-archive/spec.md) AC-21: the `export` method reads under the export directory it is bound to, the hosting export and the Git restore write under the destination and the target they are given, and git, started through a runner the package does not implement, reads a source repository and writes the bundle and the restored repository. Amended by [457-recovery-scheduler-checkpoint](../457-recovery-scheduler-checkpoint/spec.md) AC-16: the `writer-checkpoint` method reads under the checkpoint export it is bound to, never under a source, and the layout of a restored set writes under its named target. **What the engine touches.** Given the engine's files, then:

- `src/capture-fs.ts` is the only one that imports from `node:fs`. It imports
  named functions only, and none of `statSync`, `realpathSync`,
  `readlinkSync`, `symlinkSync`, `linkSync`, `copyFileSync`, `cpSync`,
  `chownSync`, `truncateSync`, `watch` or `watchFile`: a source is opened
  without following a link and read through its descriptor, never copied
  blind. It exports the file-system functions the capture is given
  (`CaptureFs`) and `processAlive(pid)`;
- only the SQLite method's file imports `node:sqlite`;
- no engine file imports `node:child_process`, `node:fs/promises` or a network
  module, holds `fetch(`, `process.argv` or `process.env`, or implements
  `KeyedRunner`; none imports from the scheduler's sources, and the only
  imports from outside the package are Node's own modules;
- the import test of spec 431 AC-8 in `test/scan.test.ts` expects, for
  `capture-fs.ts`, the exact sorted list of names the implementation imports,
  keeps its expectation for every file it named before, still expects no
  `node:fs` import of every other file, and keeps its list of modules no
  source file may import.

This amends spec 431 AC-8, which let no call into the package but the reads of
the inventory and the named report files: the package now also reads named
sources and writes under a named staging and a named state directory, in the
capture only. A test runs a capture with a recording `CaptureFs` and finds
that every path written, created, renamed or removed lies under the staging or
the state directory, and every path read lies under a source of the plan, the
staging or the state directory.

AC-4. **The Restic adapter.** Given `src/restic-repository.ts`, then
`resticRepository(runner, location)` returns a `Repository` over a
`KeyedRunner` of spec 447, and:

- it refuses a location `checkLocation` refuses, by throwing before any run;
- every run passes `--no-cache` (the keyed child has no variable that names a
  home or cache directory, and the tool refuses to start without one unless
  told so) and `--repo <location>`, so that no variable can name another
  repository; no argument holds a key;
- `version()` runs `version` and reads the number after `restic `; before its
  first other operation the adapter calls it once, and when the number is not
  `RESTIC_VERSION` that operation and every later one returns
  `incompatible-version` without running the tool again;
- `init()` runs `init`; `store` runs `backup --json --quiet --host panelator
  --tag panelator-run:<run> --tag panelator-checkpoint:<checkpoint> .` with
  the set's directory as the working directory, the checkpoint written as
  `YYYYMMDDTHHMMSSZ`, and reads the point's id and the two byte counts from
  the summary line; `points()` runs `snapshots --json` and reads the two tags;
  `verify` runs `check`, with `--read-data` when asked; `restore` runs
  `restore <point> --target <target>`; `clearStaleLocks()` runs `unlock` and
  never passes `--remove-all`;
- the checkpoint of a point is read from its tag, never from the tool's own
  snapshot time, which the tool writes in the zone of its host;
- outcomes: `keyedOutcome` of spec 447 gives `key-unavailable` and `no-exit`;
  exit status 0 is `ok`, 10 `no-repository`, 11 `locked`, 12 `wrong-key`, any
  other `failed`; an `ok` run whose output does not parse as expected is
  `bad-output`;
- no engine file holds the text `forget` or `prune` (a comment says `removal`).

A test with a recording runner holds the arguments of each operation and each
outcome; a test with a runner that reports version `0.19.9` holds the refusal.

AC-5. **Restic validated against a local repository.** Given the binary of
AC-1, a repository under the test's temporary directory, and the
`DummyRunner` of spec 447 with the binding `{ command: "restic", env:
"RESTIC_PASSWORD" }`, a dummy key and a command directory that holds only the
binary, then tests hold, through the adapter alone (the runner of
`test/dummy-keys.ts` starts a command whose name does not end `.ts` directly,
not through Node, with the same environment of one variable; nothing else of
spec 447 AC-7 changes, and its tests hold):

- **encryption of contents, names and manifest:** after a store of a set whose
  file names, file contents, dataset ids and run id each hold a marker string
  unique to the test, no file under the repository directory holds any of the
  markers or the dummy key, read as bytes;
- **deduplication:** after one store of a set holding at least 2 MiB of random
  bytes, a second store of the same files plus a second copy of the largest
  one under another name reports `bytes_added` of at most a tenth of
  `bytes_processed`;
- **integrity:** `verify({ readData: true })` is `ok` on the repository, and
  `failed` after one byte of one file under its `data` directory is changed;
- **portable restore:** the repository directory is copied to another
  directory and the first removed; an adapter made for the copy, with a fresh
  command directory and a key store given only the key, restores the point
  into an empty directory, and every file there has the bytes of the set;
- **a wrong key and a lost key:** with another dummy key, `restore` is
  `wrong-key` and its target holds nothing; with no current key in the store
  it is `key-unavailable` and the tool was not run.

### The capture

AC-6. **The request, and what authorizes a copy.** Given `capture(request,
deps)` in `src/capture.ts`, where `request` is `{ plan, allow, staging, state,
limits }` (`plan` the parsed document of spec 442 AC-8, `allow` a list of
dataset ids, `limits` as AC-12) and `deps` is `{ fs, repository, methods, now,
randomId, headroom, isAlive }`, then a plan authorizes nothing and the capture
copies only a dataset that is both an element of the plan's `captures` and
named in `allow`. It returns `refused`, with every code that holds, having
read nothing under any source and created nothing, when:

- `plan-invalid`: `format`, `version` or `authorizes` is not as spec 442 AC-8
  says, or `captures` is malformed;
- `evidence-not-fresh`: the plan's `evidence.status` is not `fresh`;
- `nothing-allowed`: `allow` is empty; `not-in-plan`: `allow` names an id that
  is no element of `captures` (the capture never does less than it was asked
  without saying so);
- `dependency-not-allowed`: an allowed capture's `depends_on` names an element
  of `captures` that is not allowed;
- `secret-dataset`: an allowed capture has `privacy: secret`;
- `method-unavailable`: an allowed capture's `snapshot` is no key of
  `methods`; `contract-mismatch`: the method's declared `consistency` or
  `incomplete_tail` is not the capture's `contract`'s;
- `path-invalid`: `staging`, `state` or a source is not absolute or has a `.`
  or `..` segment; `path-overlap`: of `staging`, `state` and the repository's
  `location`, one lies in or equals another, or lies in or equals a source or
  an exclude's parent source, or a source lies in one of them;
  `path-is-link`: `staging` or `state` is a symbolic link or not a directory;
- `limits-invalid`.

The allowed captures are taken in the plan's order. A test holds each code
alone and, for each, a recording `CaptureFs` that saw no call on a source.

AC-7. **`file-copy`.** Given a capture with `snapshot: file-copy`, when the
method runs, then for each of the capture's `sources` it walks the source
without following a link or entering a directory on another device, leaves
out every path at or beneath one of the capture's `excludes`, and copies each
regular file into the staging by reading it through one descriptor opened
without following a link, hashing the bytes as it writes them. After the last
byte it reads the descriptor's size and modification time again: when either
changed it discards the copy and tries again, at most `limits.file_attempts`
times, and then the dataset fails with `source-changed`. A link, socket, FIFO
or device is not copied and is counted as skipped. A source that is missing or
unreadable fails the dataset with `source-missing` or `source-denied`. A
dataset with more entries than `limits.max_entries` or deeper than
`limits.max_depth` fails with `entry-limit` or `depth-limit`. Tests hold each
case, a link that points outside the source (its target's bytes appear nowhere
in the staging), and a file rewritten between two attempts.

AC-8. **`jsonl-prefix`.** Given a capture with `snapshot: jsonl-prefix`, when
the method runs, then a file whose name ends `.jsonl` is captured as its
committed prefix: the method takes the file's size once, when it opens it, and
copies the bytes up to and including the last newline within that size. Bytes
after that newline and within that size are an incomplete tail: they are not
copied, and the manifest records the file with the tail's byte count. Bytes
appended after the size was taken are ignored. A file smaller at the end of
its copy than the size taken fails the dataset with `source-changed`. The
method records the count of lines, and does not parse them. Every other file
of the dataset is taken as AC-7. Tests hold: a file ending in half a line; a
file to which a test appends during the copy (through a `CaptureFs` that
appends between two reads), whose staged bytes are a prefix of the final file
ending in a newline; a file truncated during the copy; an empty file.

AC-9. **`sqlite-online`, under writes.** Given a capture with `snapshot:
sqlite-online`, when the method runs, then a regular file whose first 16 bytes
are the SQLite header is snapshotted with `VACUUM INTO` on a connection of
`node:sqlite` opened read-only, into a staging name the engine generates (no
text of a source name enters the statement); the files beside it whose names
are its name followed by `-wal`, `-shm` or `-journal` are never copied; any
other file is taken as AC-7. The method then opens the snapshot read-only,
requires `PRAGMA integrity_check` to answer `ok`, and records the
`user_version`, the SHA-256 of the schema's SQL text in name order, and the
row count of each table. A source it cannot read within its bounded attempts
fails the dataset with `source-busy`, and a failed integrity check with
`snapshot-invalid`; either leaves no snapshot file in the staging. Tests hold:

- a database in WAL mode with one committed transaction and a second left
  open on another connection: the snapshot holds the first and none of the
  second;
- a writer in another process that commits, in each transaction, two rows
  whose values sum to zero, while the test takes at least five snapshots:
  each passes the integrity check and holds an even count of rows summing to
  zero;
- a database in rollback-journal mode held by `BEGIN EXCLUSIVE` on another
  connection: `source-busy`;
- that the staged snapshot is one file, with no sidecar.

AC-10. **One checkpoint, and a set is whole or nothing.** Given a run, then
its `checkpoint` is `deps.now()` read once, after the lock is taken and before
the first source is read, to the second in UTC; it is the time from which the
age of every dataset of the set is measured, whenever the store ends. When any
allowed dataset fails, the run stores nothing: its outcome is `failed`, with
each failing dataset's code once, and the datasets that succeeded are
discarded with the staging. Tests hold a set of three datasets in which the
second fails: the repository's `points()` is as before, and AC-15's last
success is unchanged.

AC-11. **The private manifest.** Given a set whose datasets all succeeded,
then the capture writes `manifest.json` at the root of the set, beside a
`data` directory that holds each dataset's files under its id and the index of
its source, and stores the two together, so that the manifest is encrypted
with the data and exists in plain text only in the staging. It holds, in this
order and nothing else: `format` (`panelator-recovery-manifest`), `version`
(1), `run`, `checkpoint`, `plan` (`{ policy_version, catalog_version,
generated_at }`), `repository` (`{ kind, version }`), `datasets` (in the set's
order, each `{ id, snapshot, privacy, priority, counts, schema, files,
incomplete_tails, skipped }`) and `complete` (`true`). `files` holds each
staged file as `{ path, bytes, sha256 }`, the path relative to the set's root,
in byte order; `counts` holds `files` and `bytes`, and `lines` or `rows` where
the method counts them; `schema` is `null` or the values of AC-9 for each
database; `incomplete_tails` holds `{ path, bytes }`; `skipped` holds `{ links,
others }`. Two captures of the same sources with the same clock and run id
write the same bytes.

`missingReferences(manifest, expected)` in `src/manifest.ts` takes a list of
`{ sha256, bytes }` and returns those that no file of the manifest matches.
With a **hardware evidence fixture**, built by a test helper under the
temporary directory (two revision directories, each with an index file that
lists its attachments by digest and size, and the attachment files), tests
hold: after a capture every reference of both indexes is matched; with one
attachment removed before the capture, and with one changed by a byte, exactly
that reference is returned; after AC-16's restore the same holds on the
restored manifest.

AC-12. **Bounds, staging and storage pressure.** Given `limits`, exactly
`{ max_scratch_bytes, max_scratch_inodes, max_entries, max_depth,
file_attempts, store_attempts }`, each a positive integer with no default,
then:

- the run's staging is one directory `staging/<run>`, with `<run>` being
  `run-` and the 32 lowercase hexadecimal characters of `deps.randomId()`,
  created with mode 0700 and holding a marker file; every file in it has mode
  0600;
- `deps.headroom()` returns the decision, reason codes and next check of an
  assessment of spec 441 AC-14 over a fresh reading, which the caller builds.
  The capture calls it before the first dataset, before each further dataset
  and before the store. On `defer` the run ends `deferred` with those reason
  codes and that next check, and stores nothing;
- a write that would take the staged bytes above `max_scratch_bytes`, or the
  staged files and directories above `max_scratch_inodes`, is not made, and
  the run ends `failed` with `scratch-limit`; a write the file system refuses
  ends it `failed` with `staging-write-failed`;
- however a run ends, `refused` and `overlap` aside, its staging directory is
  removed before the lock is released. The capture removes nothing else: no
  source, no file of the repository, and under `staging` only a directory
  whose name has the form above and which holds the marker.

Tests hold: a headroom that answers `defer` at each of the three places; the
two limits, each reached mid-dataset; a `CaptureFs` whose write fails with
`ENOSPC`; that after each the staging directory holds no entry and the sources
are byte for byte as they were; and a directory under `staging` with another
name, or without the marker, which is left alone.

AC-13. **Runs are serialized.** Given the state directory, when a capture
starts, then it takes the lock by creating the directory `state/lock` (one
call, which fails when it exists) and writes its run id, process id and start
time there. When the lock exists and `deps.isAlive` of its recorded process is
true, the capture returns `overlap` having read no source, created no staging,
written no log line and called no repository operation. It releases the lock
as its last act. Tests hold two captures of which the second starts while the
first is inside a method (through a `CaptureFs` that calls into the test): the
second is `overlap`, the first ends `stored`, and the repository holds one
point.

AC-14. **Interruption and resume.** Given a lock whose recorded process is not
alive, when a capture starts, then it takes the lock over: it appends a log
line for the earlier run with the outcome `interrupted`, removes that run's
staging directory (as AC-12 allows), calls the repository's
`clearStaleLocks()`, and goes on as a new run with a new checkpoint. A `store`
whose outcome is `failed` or `no-exit` is tried again, at most
`limits.store_attempts` times in all, each time after `clearStaleLocks()`;
`key-unavailable`, `wrong-key`, `no-repository`, `incompatible-version` and
`bad-output` are not retried. When no attempt is `ok` the run ends
`store-failed` with the last outcome as its reason. Tests hold:

- a capture stopped by a thrown error at each of: inside a method, after the
  manifest, inside the store; the next capture logs `interrupted`, leaves no
  staging of the earlier run, and ends `stored`;
- on both backends of AC-17, a store that ends `no-exit` once and then `ok`;
- on Restic, with a command directory whose `restic` is a wrapper that starts
  the pinned binary with its own upload limit and kills it with `SIGKILL`
  before it can finish (the limit, not a sleep, is what makes the kill land
  mid-write): `store` is `no-exit`; `points()` is `ok` and holds no point of
  that run; `verify` is `locked`; after `clearStaleLocks()` with the plain
  binary `verify({ readData: true })` is `ok`, a new `store` is `ok` and its
  point restores whole.

AC-15. **The run log, and last success.** Given the state directory, when a
run ends other than `refused` or `overlap`, then the capture appends one line
to `state/runs.jsonl` (mode 0600): `{ format: "panelator-recovery-run",
version: 1, run, started_at, ended_at, checkpoint, outcome, reasons, point,
dataset_ids, files, bytes, bytes_added, next_check_at }`, with `outcome` one of
`stored`, `deferred`, `failed`, `store-failed`, `interrupted`, `point` and
`bytes_added` `null` unless `stored`, and `next_check_at` `null` unless
`deferred`. The capture returns the same object without `dataset_ids`: what it
returns holds no path, no name and no dataset id, and `reasons` holds only
codes named in this spec or reason codes of spec 441. There is no other record
of success: `lastSuccess(lines, dataset)` in `src/schedule.ts` is the
checkpoint of the newest `stored` line whose `dataset_ids` hold the dataset,
or `null`, so that a run that did not store cannot advance it. A line that
does not parse, or a last line without its newline, is skipped and counted.
Tests hold each outcome's line, the returned object, and a log with a torn
last line.

AC-16. **Restore of a set, validated before anything is used.**
`restoreSet(deps, point, target)` in `src/capture.ts` refuses a `target` that
exists and is not an empty directory, calls the repository's `restore`, and
then validates the result against its manifest without executing or opening
anything but regular files: the manifest has the form of AC-11; no `path` is
absolute or has a `.` or `..` segment (`unsafe-path`); every file of the
manifest is there with its size and SHA-256 (`missing-file`,
`digest-mismatch`); the target holds no symbolic link, socket, FIFO or device
(`unsafe-entry`) and no regular file the manifest lacks (`extra-file`). It
returns `verified`, or `invalid` with each code and its count, or the
repository's own outcome when the restore failed. Tests hold a capture of the
three methods restored and `verified` on both backends, each code with a
restored tree the test alters, and a non-empty target.

### A second backend

AC-17. **The capture does not know the tool.** Given a second `Repository`,
`test/reference-repository.ts`, written for the tests and imported by no
source file, which keeps each stored set as a directory under its location and
needs no key, then one suite, `test/repository-conformance.test.ts`, runs the
same cases against it and against the Restic adapter: `init`, `store`,
`points` in checkpoint order, `verify`, `restore` into an empty directory with
every byte equal, `no-repository` for a location never initialized, and a
store that ends `no-exit` leaving no point. The tests of AC-6 to AC-16 that
this spec does not name as Restic's run against the reference repository, so
that they run on a host without the binary; `capture.ts` imports the adapter
nowhere.

### Retention and schedule, as models

AC-18. **Retention, dry.** Given `planRetention(points, model, now)` in
`src/retention.ts`, with `points` each `{ id, checkpoint, usable }` and
`model` a `retention` object of a plan (`hourly`, `daily`, `weekly`,
`monthly`, `keep_last_usable`), then it returns `{ format:
"panelator-recovery-retention-plan", version: 1, dry_run: true, keep, expire
}` and changes nothing; no function of the package applies it. In UTC, for
each of the four periods (the hour, the day, the ISO week, the month) with its
count `n`: the usable points are grouped by period, and the newest point of
each of the `n` newest groups is kept, with the period's name as a reason; so
a period without a point uses up none of the count. The newest usable point is
always kept, with the reason `last-usable`, whatever the counts. A point whose
checkpoint is after `now` is kept, with the reason `future`. Every other
point is in `expire`, with the reason `unusable` or `outside-model`. `keep`
and `expire` are sorted by checkpoint and id, and each point is in exactly
one. Tests hold: hourly points over 800 days under the policy's
`modelled-default`, with the counts of each reason; the same with a gap of 30
days, in which the hourly keeps reach back across the gap; all points unusable
but an old one, which is kept; every count 0, where exactly the newest usable
point is kept; and that planning again over `keep` alone expires nothing.

AC-19. **Missed runs.** Given `due(captures, lines, now)` in
`src/schedule.ts`, with `captures` the elements of a plan and `lines` the run
log, then it returns for each capture `{ dataset, state, age_s, missed,
last_success }`: `age_s` is `now` minus AC-15's last success, `null` when
there is none; `state` is `on-creation` when `interval_s` is `null`, else
`never-run` with no last success, `overdue` when `age_s` is above `rpo_s`,
`due` when it is at least `interval_s`, else `current`; `missed` is the count
of whole intervals in `age_s` beyond the first, 0 when not applicable. It
reads no clock. Tests with a fake clock hold: a laptop asleep for ten
intervals, where the dataset is `overdue` with `missed` 9 and one capture, not
ten, makes it `current`; runs that end `deferred`, `failed`, `store-failed`
and `interrupted` after a success, none of which changes `age_s` or the state;
a `stored` run whose set did not hold the dataset, which does not either; a
store that ends long after its checkpoint, where the age is from the
checkpoint.

AC-20. **Schedule examples that cannot be enabled.** Given
`tools/recovery/examples/`, then it holds exactly
`panelator-recovery-capture.service.example` and
`panelator-recovery-capture.timer.example`. Each begins with a comment line
holding `EXAMPLE ONLY` and `not installed, not enabled`. Neither holds an
`[Install]` section. The service holds `Type=oneshot` (a oneshot service is
not started again while it runs) and one `ExecStart=` line, whose value is
exactly `@PANELATOR_RECOVERY_CAPTURE_COMMAND@`: not an absolute path, so a
copy loaded as it stands is refused, and the repository has no command to put
there. The timer holds `OnCalendar=hourly` and `Persistent=true` (a run missed
while the host slept is made up once). No file under `tools/scheduler/`,
`tools/hil/`, `agents/` or `.github/` holds the text
`panelator-recovery-capture`. A test holds all of this.

### Inactive

AC-21. **Nothing calls it, and the entry says what it is.** Given the
repository after the implementation, then the absence test of spec 431 AC-17,
unchanged, still passes, and no file under `tools/recovery/src/` that this
spec did not add imports an engine file. The `recovery/` entry of
`tools/README.md` keeps every sentence it has and gains, before its sentence
on CI's typecheck, sentences saying: that the engine under
`tools/recovery/src/` is a library that `has no command`; that `the only key
runner is test-only`; that it is validated against `restic 0.20.0`, fetched
by checksum for the tests alone; that a plan and an allow list together name
what a capture copies; that the engine removes no recovery point; and that
the files under `tools/recovery/examples/` are not installed. A test in
`test/absence.test.ts` holds the three quoted phrases and their place.

## 4. Interfaces and files

Everything the implementation adds or changes is under `tools/recovery/`,
a sensitive path, except `tools/README.md`.

New, under `tools/recovery/`:

- `tools/recovery/restic.json` (AC-1);
- `tools/recovery/src/repository.ts` (AC-2),
  `tools/recovery/src/restic-repository.ts` (AC-4);
- `tools/recovery/src/capture.ts` (AC-6, AC-10, AC-12 to AC-16),
  `tools/recovery/src/capture-fs.ts` (AC-3),
  `tools/recovery/src/manifest.ts` (AC-11);
- the three methods of AC-7 to AC-9, in files the implementation names under
  `tools/recovery/src/`;
- `tools/recovery/src/retention.ts` (AC-18),
  `tools/recovery/src/schedule.ts` (AC-15, AC-19);
- `tools/recovery/examples/` with the two files of AC-20;
- `tools/recovery/test/restic-bin.ts` (AC-1),
  `tools/recovery/test/reference-repository.ts` and
  `tools/recovery/test/repository-conformance.test.ts` (AC-17), and the other
  new test files, fixtures and helpers under `tools/recovery/test/`.

Changed:

- `tools/recovery/test/scan.test.ts`: the import test of spec 431 AC-8 gains
  the expectation for the capture's file-system file (AC-3);
- `tools/recovery/test/absence.test.ts`: gains the test of AC-21;
- `tools/recovery/test/dummy-keys.ts`: the runner starts a command whose name
  does not end with the TypeScript suffix directly (AC-5), and
  `tools/recovery/test/dummy-keys.test.ts` gains a case for it;
- `tools/README.md`: the entry (AC-21);
- `tools/recovery/package.json`: its description only, if the implementation
  brings it up to date; the engine needs no new dependency (`node:sqlite` and
  `node:crypto` are Node's own).

Not changed, and written here without backticks for that reason: the
scheduler's sources (among them tools/scheduler/bin/cred-exec.ts and
tools/scheduler/src/runner/disk-floors.ts), the HIL harness, agents/, every
workflow under .github/, the root package.json, the catalog, the policy and
the custody register, the key interface of spec 447, and the fixture tool of spec 447 AC-7, which this spec's tests do not use.

Tests that pin what this spec changes: the search for `spec 431` and `AC-8`
in the test files finds the import test in `tools/recovery/test/scan.test.ts`,
which must change as above. The other tests that read every source file of
the package (the dummy-key search and the test-import search of spec 447
AC-7, the absence test of spec 431 AC-17) hold for the new files without a
change. The tests of `tools/README.md` in
`tools/recovery/test/absence.test.ts` read only their own phrases and hold.

## 5. Design notes (agent's calls)

- **A library, not a command.** *(agent's call)* The issue asks for an
  inactive engine. Spec 431 AC-8 already keeps process spawning out of the
  package's sources, and spec 447 gives a key interface whose only runner is
  test-only. So the adapter can run the tool only in a test, and inactivity is
  a property of the code, not a promise. The command, its live runner and the
  approval that lets it run are one later decision (design section 2).
- **What authorizes a copy.** *(agent's call)* A plan says `authorizes:
  nothing` (spec 442). The capture therefore needs a second input, the allow
  list, and copies the intersection. The format in which a maintainer reviews
  and records that list belongs to the activation decision; here it is a
  parameter.
- **The tool is fetched in the test, not installed by a workflow.**
  *(agent's call)* A workflow step would change .github/ and the test that
  pins the job's steps, for a tool only this package's tests use, and would
  leave the implement stage unable to run those tests on the host, where the
  tool is not installed. A checksum-pinned fetch into the worktree serves
  both. On GitHub's runners a failed fetch fails the suite, so the required
  `test` check cannot pass with Restic untested; elsewhere it skips, so that
  an outage of the download does not fail every chain's suite on the host.
- **What was measured on 0.20.0 while writing this spec** (in a temporary
  directory, since removed): with an environment of the one key variable the
  tool needs `--no-cache`; a wrong key exits 12, a missing repository 10, a
  held lock 11; a second backup of 3 MB plus a full copy added under 2 kB; no
  marker of a file name or content was found in the repository; a changed
  byte fails `check --read-data`; a backup killed mid-write leaves a lock,
  with which `snapshots` and `backup` still succeed and `check` exits 11
  until `unlock`; a snapshot's own time is written in the host's zone;
  `VACUUM INTO` on a read-only connection of Node 26 leaves out an open
  transaction and passes the integrity check.
- **`VACUUM INTO`, not the paged backup.** *(agent's call)* Both are supported
  online snapshots. The paged backup starts again whenever another connection
  writes, so under steady writes its end is not bounded; `VACUUM INTO` reads
  in one transaction. The snapshot is a compacted copy, so its digest is the
  snapshot's and equality with the source is by content.
- **Retention is the engine's model, over checkpoints.** *(agent's call)* The
  design measures age from the source checkpoint and never expires the last
  usable point; the tool's own rule knows neither. A model over the manifest's
  checkpoints is the same for every backend and never reaches a removal
  command. Applying it is repository maintenance, which the S3 plan must first
  reconcile with object versions (design section 4).
- **The stale lock is evidence for the S3 plan.** AC-14 records that an
  interrupted run needs `unlock`, a delete in the repository's `locks`
  directory, before a check; the planned child `recovery-s3-plan` tests the
  permissions that takes.
- **The tool records a user name** in each snapshot, inside the encrypted
  repository; `--host` replaces the host name with a fixed word.

## 6. Verification

Tests that `pnpm test` runs, so that CI's required `test` check carries them,
all under `tools/recovery/test/`:

- AC-1: the values of the pin, the helper's checksum refusal, and the rule
  that on GitHub's runners a suite needing the binary fails when the helper
  gives a reason word;
- AC-2 to AC-4: the interface's file, the import test in `scan.test.ts`, the
  recording `CaptureFs`, the adapter's arguments and outcomes;
- AC-5, the Restic cases of AC-14 and the Restic half of AC-16 and AC-17:
  suites that need the binary;
- AC-6 to AC-16 and AC-18 to AC-20: suites on the reference repository, with
  injected clocks, ids, headroom and liveness;
- AC-21: `absence.test.ts`.

The implement stage runs the suite as `AGENTS.md` says, and says in the pull
request's description whether the suites that need the binary ran or were
skipped on the host, with the helper's reason word. That report is a claim;
the proof that they pass is CI's `test` check, where a skip is not possible
(AC-1).

The review checks by reading: that the list of changed files holds only paths
under `tools/recovery/` and `tools/README.md`, and none under `.github/`,
`tools/scheduler/`, `tools/hil/` or `agents/`; that no engine file implements
`KeyedRunner`, reads `process.argv` or `process.env`, or names a removal
command of the tool; that the interface of AC-2 has no removing operation;
that the two example files are as AC-20 says; and that the fetched binary is
in no changed file.

## 7. Open decisions

None.
