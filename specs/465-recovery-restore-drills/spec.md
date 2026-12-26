# 465. Inactive restore drills: a sample or full restore of a recovery point into an empty directory, checked beyond its digests, with measured loss window, time, coverage and gaps

Status: written 2026-12-25 from the data-protection-and-recovery design for
issue #1214 (its planned child `recovery-restore-drills`). Marks
[449-recovery-local-engine](../449-recovery-local-engine/spec.md) AC-3
(built).
Class: tooling. Domain: automation.
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data protection and recovery](../../docs/designs/data-protection-and-recovery.md)
sections 2 (synthetic data, temporary directories and fake clocks only; no
restore over live state, nothing enabled), 3 (restore verified is its own
coverage state; unknown coverage is not healthy; loss measured from the source
checkpoint) and 5 (restore into an empty, isolated destination, validated
before anything is executed; file hashes, SQLite integrity and relationships,
event counts and order, Git connectivity and hardware attachment digests; an
older known-good fallback; a successful upload is not a restore test; measured
loss window, elapsed recovery time, coverage and unresolved gaps; weekly
sample restores and quarterly full exercises as targets; the scheduler
recovered paused; test told apart from verified);
[449-recovery-local-engine](../449-recovery-local-engine/spec.md) AC-2, AC-11
and AC-16 (the repository interface, the manifest and `restoreSet`);
[457-recovery-scheduler-checkpoint](../457-recovery-scheduler-checkpoint/spec.md)
AC-10 and AC-14 (the layout of a restored set, held);
[458-recovery-git-archive](../458-recovery-git-archive/spec.md) AC-10 and
AC-19 (`restoreGitArchive`, `readExport`);
[447-recovery-secret-custody](../447-recovery-secret-custody/spec.md) (the key
interface and the lost key);
[442-recovery-dataset-policy](../442-recovery-dataset-policy/spec.md) (the
recovery targets by priority);
[427-hardware-order-register](../427-hardware-order-register/spec.md) AC-16
(the register's own restore drill).

## 1. Goal

Specs 449, 457 and 458 can store a set, restore it and verify it against its
manifest, lay a scheduler's state out held, and restore a Git archive. Nothing
yet runs these together as a recovery would, and nothing measures what a
restore recovers. This spec adds a drill harness, as a library that nothing
runs:

1. a **drill**: given a repository, a catalog, a policy and an empty work
   directory and nothing else, it checks the repository, restores the latest
   recovery point, falls back to an older one when the latest fails, and stops
   at a missing key;
2. **checks of a restored set beyond its digests**: SQLite integrity,
   relationships and schema, committed JSONL lines and their order, the Git
   archive, the hosting export, the attachments a register refers to, and the
   scheduler's state laid out and held;
3. a **record** of what the drill measured: the loss window of each dataset
   from its source checkpoint, the elapsed time, the coverage of every
   protected dataset of the catalog, and the gaps, with a redacted summary;
4. a **readiness model** in which a record of a synthetic drill is a test and
   never a verification, and in which this package can run no other kind;
5. **fixtures** that drive all of it for the engine's three methods, a
   synthetic scheduler state, a synthetic hardware register and a temporary
   Git repository with a fake hosting export, on both backends.

A sample drill checks a seeded selection of the datasets; a full drill checks
every one.

## 2. Out of scope

- A real drill. `runDrill` refuses every request that is not marked synthetic
  (AC-1). The spec that enables a real restore is a later, separately
  authorized one (design section 2), and it changes that criterion.
- A command, a timer, a service or a schedule. The package gains no entry
  point, and `tools/recovery/examples/` keeps exactly its two files.
- A persistent data store. The harness returns its record as a value and keeps
  no file: under the work directory it writes only what it removes again
  (AC-14). The spec that first has something run a drill decides where records
  are kept and classifies that store. The catalog and the store register are
  unchanged.
- Health events, notifications and alerts on a failed or overdue drill
  (`recovery-health-alerts`), their display (`recovery-console`) and the
  operator runbook and replacement-laptop rehearsal (`recovery-host-runbook`).
  This spec gives them the record, the summary and the readiness function.
- The remote copy. A drill reads one `Repository` of spec 449; a restore
  across object versions of the S3 mirror is spec 456's.
- A partial restore. The repository interface restores a whole point and is
  unchanged (section 5).
- Release of a held scheduler, reconciliation against live external truth, and
  any read of the real state directory, register, repository or key.
- A change to the policy file, to the capture, to `restoreSet`,
  `layoutSchedulerState`, `restoreGitArchive` or `readExport`, to the
  scheduler or to `tools/hardware-check/`.

## 3. Acceptance criteria

File names without a directory are under `tools/recovery/`. "Both backends"
means the test-only reference repository and the Restic adapter with the
pinned binary and the dummy key runner; a suite that needs the binary follows
the rule of spec 449 AC-1.

### The drill

AC-1. **The request, and what is refused.** Given `runDrill(deps, request)` in
`src/drill.ts`, where `deps` is `{ fs, repository, now, checks }` (`fs` a
`CaptureFs`, `repository` a `Repository`, `now` a clock in milliseconds,
`checks` a list of AC-6) and `request` is `{ kind, evidence, catalog, policy,
work, max_fallback, sample }` (`catalog` and `policy` the parsed files, `work`
a directory path, `max_fallback` an integer from 0 to 8, `sample` `{ count,
seed }` or `null`), then it returns `{ outcome: "refused", codes }`, having
called nothing of `deps.repository` and written nothing, with every code that
applies: `evidence-not-synthetic` unless `evidence` is exactly `"synthetic"`;
`kind-invalid` unless `kind` is `"sample"` or `"full"`; `sample-invalid` when
`kind` is `"sample"` and `sample` is not a `count` of at least 1 with a
non-empty `seed`, or `kind` is `"full"` and `sample` is not `null`;
`fallback-invalid`; `work-invalid` when `work` is not absolute, has a `.` or
`..` segment, is a symbolic link, exists and is not an empty directory, or
equals, lies in or holds the repository's `location`; and `check-invalid`
when two checks have the same `name` or a name is not of AC-6's form.
Otherwise it returns a record (AC-12). A test holds each code alone and two
together.

AC-2. **A clean machine: the repository and the work directory, nothing
else.** Given a drill, then every path it reads, creates, writes, renames or
removes through `deps.fs` lies under `work`, and `runDrill` takes no state
directory, staging directory, run log, plan or source path. Each attempt
restores into `<work>/attempt-<n>`, created by the restore, and each check
gets its own empty directory `<work>/check-<n>`; `work` and every directory
the drill creates is 0700. A test with a recording `CaptureFs` holds the
paths, and a second test removes the source trees, the capture's state and
staging directories and, on Restic, the tool's cache directory, builds the
repository object anew, and still gets `verified`.

AC-3. **Integrity first.** Given a drill, then before any restore it calls
`repository.verify({ readData })`, with `readData` true for a full drill and
false for a sample. The record's `integrity` is `"ok"` or the failing outcome
word. A failed verify does not end the drill, since an older point may still
restore, but a `key-unavailable` or `wrong-key` outcome ends it as AC-5 says.

AC-4. **The latest point, then an older one.** Given the points of
`repository.points()`, then the drill tries the newest by `checkpoint` first,
through `restoreSet` of spec 449 AC-16, and, when that returns anything but
`verified`, the next older one, for at most `max_fallback` older points. Each
attempt is recorded in order as `{ rank, outcome, codes }`: `rank` 0 for the
newest, `outcome` the word `restoreSet` returned, `codes` its codes with their
counts. A point whose manifest's `plan.catalog_version` is not the catalog's
`version`, or whose `plan.policy_version` is not the policy's, counts as a
failed attempt with the code `catalog-mismatch` or `policy-mismatch`: a set
that the files at hand cannot read is not used. The first verified attempt is
the drill's set. The record's `outcome` is `verified` when that is rank 0,
`fallback` when it is an older rank, and `failed` when no attempt verified,
when the repository has no point (`no-points`) or when `points()` fails (its
outcome word). No tree of a failed attempt is read by a check. Tests on both
backends hold: three points, the newest damaged in the repository, gives
`fallback` at rank 1 with rank 0's codes kept; the two newest damaged with
`max_fallback` 1 gives `failed`; an empty repository gives `no-points`.

AC-5. **A missing key ends the drill.** Given a repository whose `verify`,
`points` or `restore` answers `key-unavailable` or `wrong-key`, then the drill
ends at once with `outcome: "failed"` and that word among its codes, tries no
older point, and leaves no file under `work`. Tests on the Restic adapter hold
a key store that was emptied and a store holding another dummy key, and find
no file of the captured content under `work`.

### Checks of a restored set

AC-6. **A check, and which datasets a drill checks.** A check is `{ name,
applies, run }`: `name` matches `^[a-z][a-z0-9-]{0,31}$`; `applies(dataset)`
takes a manifest dataset and answers whether the check is for it; and
`run(ctx)` gets `{ fs, set, dataset, manifest, scratch }` (`set` the verified
attempt's directory, `scratch` an empty directory of AC-2) and returns `{
status: "passed" | "failed", codes }`, each code matching the form of a name.
A check that throws is `failed` with the code `check-threw`, and its message
is recorded nowhere. A full drill runs, for every dataset of the set's
manifest, every check that applies. A sample drill runs them for the selected
datasets only: the manifest's dataset ids, ordered by the SHA-256 of
`<seed>\n<id>` as lower-case hexadecimal, the first `count` of them. The same
seed selects the same datasets, and a test holds a selection worked by hand.
Checks run in the order of the list, datasets in the manifest's order; no
check of this spec starts a process but git through the runner it is bound to.

AC-7. **SQLite.** Given `sqliteCheck()` in `src/drill-checks.ts`, then it
applies to a dataset whose `snapshot` is `sqlite-online`, and for each entry
of the dataset's `schema` it opens the restored file read-only through a
function that `src/method-sqlite-online.ts` exports (that file stays the only
one importing `node:sqlite`) and fails with: `sqlite-corrupt` unless `PRAGMA
integrity_check` answers the single row `ok`; `sqlite-relations` when `PRAGMA
foreign_key_check` returns a row; `schema-mismatch` when `user_version` or the
schema digest differs from the manifest's entry, computed as the capture
computes it; `count-mismatch` when a table's row count differs. The check
writes nothing: a test finds the dataset's directory entries and bytes as
they were. Tests build sets by hand whose manifest agrees with the damaged
file, because a set that fails its digests never reaches a check: an
overwritten page, a row that breaks a foreign key, a changed `user_version`,
a deleted row.

AC-8. **JSONL.** Given `jsonlCheck(order)` in the same file, `order` a map
from dataset id to a field name, then it applies to a dataset whose `snapshot`
is `jsonl-prefix` and fails with: `tail-incomplete` when a restored file is
not empty and does not end with a newline; `line-invalid` when a line is not
a JSON object; `count-mismatch` when the lines of the dataset's files differ
in number from the manifest's `counts.lines`; and, for a dataset `order`
names, `order-broken` when within a file the named field is missing, or is
less than the line's before it (numbers compared as numbers, strings by code
unit). It reads each file in bounded chunks through `ctx.fs`.

AC-9. **The Git archive and the hosting export.** Given `gitCheck({ runner,
path })`, then it applies to a dataset whose `snapshot` is `git-bundle`, runs
`restoreGitArchive` of spec 458 AC-10 from the dataset's restored directory
into its scratch directory, and passes only on `verified` with at least one
ref; otherwise it fails with the result's codes. Given `exportCheck()`, then
it applies to a dataset whose `snapshot` is `export`, runs `readExport` of
spec 458 AC-19 and passes only on `verified` with a document that is
`complete`; otherwise `export-<the failure word>` or `export-incomplete`.

AC-10. **Referenced attachments.** Given `referenceCheck({ dataset, read })`,
then it applies to the dataset of that id, calls `read(fs, dir)` with the
dataset's restored directory, which returns the list of `{ sha256 }` the
dataset's own documents refer to, or `null` when they cannot be read
(`references-unreadable`), and fails with `reference-missing` when a digest
of the list is the SHA-256 of no file of that dataset in the manifest. The
package has no reader: the fixture of AC-17 binds one for
`hardware-private-register`, and the register's format stays its owner's.

AC-11. **The scheduler's state, laid out and held.** Given
`schedulerLayoutCheck({ catalog, now, after })`, then it applies to the first
dataset of the manifest that the catalog matches under the root kind
`scheduler-state` and to no other (one layout for the set), runs
`layoutSchedulerState` of spec 457 AC-10 from the set into its scratch
directory, and fails with the result's code unless the outcome is `held`.
Then it calls `after(target)`, when given, and returns its result: the
package cannot import the scheduler, so the fixture binds there the
scheduler's own reading of the hold, its index rebuild and its
reconciliation. The check passes nothing that is not held, and nothing in
this spec removes a hold.

### The record

AC-12. **What a drill measured.** A record is `{ format:
"panelator-recovery-drill", version: 1, kind, evidence: "synthetic", at,
outcome, integrity, attempts, used_rank, checkpoint, loss, timing, datasets,
coverage, gaps, scratch }`. `at` is `deps.now()` at the start, in the
manifest's time form. `used_rank` and `checkpoint` are the verified attempt's
rank and its manifest's `checkpoint`, or `null`. `loss` holds, for each
priority of the policy that a dataset of the set has, `{ priority, window_s,
rpo_s, met }`: `window_s` is `at` less the set's checkpoint in whole seconds
(the age from the source checkpoint, not from the store), `met` is whether it
is at most the policy's `rpo_s`. `timing` is `{ verify_s, restore_s, checks_s,
total_s, rto_s, met }`, each from two readings of `deps.now()`; `restore_s`
covers every attempt, the failed ones included, `rto_s` is the smallest
non-null `rto_s` of the set's priorities or `null`, and `met` is `total_s <=
rto_s`, or `null` without a target or a verified set. A test with a clock
that advances by a fixed step holds every number, and a `fallback` drill
shows a larger `window_s` than the same drill at rank 0.

AC-13. **Coverage of every protected dataset, and the gaps.** `datasets`
holds one row for every dataset of the catalog whose `treatment` is
`protect`, in the catalog's order: `{ id, priority, state, checks }`,
`checks` being the `{ name, status, codes }` that ran for it. `state` is
exactly one of: `restore-verified` (in the verified set and every check that
applies ran and passed, at least one); `digest-verified` (in the verified
set, and no check applies or, in a sample, it was not selected); `check-failed`
(a check failed); `not-in-set` (the verified set does not hold it);
`not-restored` (no attempt verified). `coverage` counts the rows by state.
`gaps` lists, sorted, every code of a failed attempt or check with its count,
and `dataset-not-in-set`, `dataset-unchecked` and `repository-unhealthy` with
theirs. An excluded dataset has no row. A digest-verified dataset is never
reported as restore-verified: a test holds a full drill with a dataset no
check applies to, a sample that leaves one out, and a set that lacks a
protected dataset.

AC-14. **Nothing of the restore is left.** Before it returns, the drill
removes every file and directory it created under `work`, through `deps.fs`,
without following a link, and leaves `work` empty. `scratch` in the record is
`"removed"`, or `"left"` when a removal failed, with the gap `scratch-left`.
A test holds an empty `work` after a verified, a fallback and a failed drill,
and `left` with a `fs` whose removal throws.

AC-15. **The record as text, and the redacted summary.** Given
`src/drill-record.ts`, then `drillRecordText(record)` is one line of JSON with
a newline and `parseDrillLog(text)` returns `{ records, skipped }`, skipping a
line that is not a record of this format and version (an unknown `version`,
`evidence`, `outcome` or `state` skips the line, it is not guessed).
`drillSummary(record)` returns `{ format: "panelator-recovery-drill-summary",
version: 1, kind, evidence, at, outcome, integrity, fallback, loss, timing,
coverage, by_priority, gaps }`, `fallback` a boolean and `by_priority` the
coverage counts for each priority. It holds no dataset id, point id, path or
check name, and of a gap only a code the package's own vocabulary holds: the
codes of this spec and of `restoreSet`, `layoutSchedulerState`,
`restoreGitArchive` and `readExport`; any other code is counted under
`other`. A test builds a record whose ids, codes and check names hold a
marker string and finds the marker nowhere in the summary's text.

### Readiness

AC-16. **A synthetic drill is a test, never a verification.** Given
`drillReadiness(records, nowMs)` in `src/drill-readiness.ts`, then it returns
for each kind `{ kind, state, interval_s, last_at, last_real_at }`, with
`interval_s` 604800 for `sample` and 7862400 (91 days) for `full`, the
design's targets and no guarantee. `state` is: `never-run` without a record of
the kind; `test` when every record of the kind is synthetic; and otherwise,
judged on the newest record whose `evidence` is `real` alone, `unhealthy`
when its outcome is `failed`, `partial` when its outcome is `fallback`, its
`integrity` is not `ok`, its `scratch` is `left` or a row's state is not
`restore-verified`, `stale` when it is older than `interval_s`, and
`verified` else. A full record counts for `full` only. The function reads a
clock given to it and starts nothing. `parseDrillLog` accepts `evidence:
"real"`, so that a later, authorized drill needs no new format, and nothing
in this package writes it: a test finds the quoted word `real` in
`src/drill-record.ts` and `src/drill-readiness.ts` and in no other file under
`tools/recovery/src/`. Tests hold each state, with hand-built real records,
and a hundred verified synthetic records that still give `test`.

### Fixtures

AC-17. **Four families, end to end, on both backends.** Given tests under
`tools/recovery/test/`, then each of these is captured with spec 449's
`capture`, stored, and drilled with a full and a sample drill after the
removals of AC-2, with `verified` and the stated rows `restore-verified`:

- **engine**: a `file-copy`, a `jsonl-prefix` and a `sqlite-online` dataset,
  with `sqliteCheck` and `jsonlCheck`;
- **scheduler**: the synthetic state root and checkpoint export of spec 457
  AC-14, with `schedulerLayoutCheck` whose `after` binds the scheduler's
  `isHeld`, `rebuildRestoredIndex` and `reconcile`: the laid-out target is
  held, the rebuilt index counts the events the manifest counts, and the
  report's `release` is `"held"`;
- **hardware**: a synthetic register directory with `register.yaml` and
  attachment files, as the catalog's `hardware-private-register`, with
  `referenceCheck` bound to a reader over the register's own loader in
  `tools/hardware-check/`, and the register drill of spec 427 AC-16 run on
  the fixture and the restored copy, printing `result: restore matches`; a
  second fixture whose capture lacks one attachment gives
  `reference-missing`;
- **repository**: a temporary Git repository through `git-bundle` and a fake
  hosting export through `export`, with `gitCheck` and `exportCheck`; the
  restored repository has the refs of the source at their objects.

The fixtures are built under the test run's temporary directory, hold no real
state, register, key or token, and the source trees are byte for byte as
before the capture where they were not removed.

AC-18. **What goes wrong is exercised.** Tests hold, each ending in the
stated outcome and gap, with no check run on a failed tree:

| Case | How the fixture makes it | Result |
|---|---|---|
| corrupt repository data | bytes of the newest point's stored data changed | in a full drill `integrity` not `ok`; `fallback`, or `failed` at `max_fallback` 0 |
| corrupt restored file | a repository wrapper alters a file after the restore | `digest-mismatch`, then fallback |
| missing and extra file | the wrapper removes or adds a file | `missing-file`, `extra-file` |
| unsafe entry | the wrapper plants a symbolic link leaving the target | `unsafe-entry`; the link's target is unread and unchanged |
| unsafe path | a stored set whose manifest names `../x` | `unsafe-path` |
| unsafe work directory | `work` a link, non-empty, or holding the repository | refused, `work-invalid` |
| incompatible manifest | a stored set with `version` 2 | `manifest-invalid` |
| incompatible catalog or policy | a catalog or policy of another `version` | `catalog-mismatch`, `policy-mismatch` |
| incompatible SQLite schema | AC-7's changed `user_version` | `check-failed`, `schema-mismatch` |
| incompatible tool version | a repository answering `incompatible-version` | `failed` with that word |
| missing key | AC-5 | `failed`, `key-unavailable` or `wrong-key` |
| fallback | AC-4 | `fallback` at rank 1 |

### Inactive

AC-19. **Amendment of spec 449 AC-3.** Spec 449 AC-3 let the engine read and
write only under a source, the staging and the state directory, and specs 457
and 458 added their targets. Once this spec is built, a drill reads and
writes under the work directory it is given, and the SQLite check opens a
restored database read-only. The rest of AC-3 holds for the files this spec
adds under `tools/recovery/src/`: they import `node:fs`, `node:sqlite`,
`node:child_process`, a network module and the scheduler's sources not at
all, hold no `process.argv` or `process.env`, and the tests of that criterion,
which read every file of the directory, pass unchanged.

AC-20. **No external call, no live service.** Given the suites of AC-17 and
AC-18, then: the only processes started are the pinned `restic` through the
dummy key runner, on a repository path under the temporary directory, and
`git` through the recording runner of spec 458, whose record shows no command
that contacts a remote; the hosting transport is the fake; no test file of
this spec imports a network module; and after the scheduler fixture's drill
the laid-out target was held at every point at which it existed, and a
`Scheduler.tick()` on a copy of it, with recording dependencies, calls none
of them (spec 457 AC-9). The drill has no parameter that names a URL, a
service, a unit or a device.

AC-21. Amended by [476-recovery-console](../476-recovery-console/spec.md) AC-21: `console-summary.ts` may also import `drill-record.ts` only, with every other import restriction unchanged. Amended by [472-recovery-health-alerts](../472-recovery-health-alerts/spec.md) AC-17: the health model's `src/health.ts` may import `drill-record.ts` and `drill-readiness.ts`, and no other file may. **Nothing calls it, schedules stay disabled, and the entry says what
it is.** Given the repository after the implementation, then: no file under
`tools/recovery/src/` other than `drill.ts`, `drill-checks.ts`,
`drill-record.ts` and `drill-readiness.ts` imports one of those four; the
absence test of spec 431 AC-17 and the examples test of spec 449 AC-20, both
unchanged, still pass, so that the scheduler, the HIL harness, `agents/` and
the workflows name nothing of the package and the examples directory holds
its two files; and the `recovery/` entry of `tools/README.md` keeps every
sentence it has and gains, before its sentence on CI's typecheck, sentences
saying that the restore drill `is a library that nothing runs`, that it
restores into an empty work directory and removes what it restored, that `a
synthetic drill is never a verification` and a real one is refused, and that
`no drill is scheduled`. A test in `test/absence.test.ts` holds the first
criterion, the three quoted phrases and their place.

## 4. Interfaces and files

Added or changed by the implementation:

- `tools/recovery/src/drill.ts` (AC-1 to AC-6, AC-12 to AC-14),
  `tools/recovery/src/drill-checks.ts` (AC-7 to AC-11),
  `tools/recovery/src/drill-record.ts` (AC-15) and
  `tools/recovery/src/drill-readiness.ts` (AC-16), all new.
- `tools/recovery/src/method-sqlite-online.ts`: gains the exported function
  that opens a restored database read-only and answers what AC-7 compares.
  Its capture is unchanged.
- `tools/recovery/test/`: the tests of AC-1 to AC-18 and AC-20, with their
  helpers and fixtures (the repository wrapper of AC-18, the register
  fixture, the readers bound in AC-17);
  `tools/recovery/test/absence.test.ts` gains AC-21's test.
- `tools/README.md`: the sentences of AC-21.
- `tools/recovery/package.json`: its description only, if the implementation
  brings it up to date; the drill needs no new dependency.

Sensitive paths: everything above but tools/README.md lies under
tools/recovery/, a sensitive path, so the implementation gets the security
review. Read by the tests and unchanged: the scheduler's sources, the
hardware check's sources, the catalog, the store register, the policy, the
custody register, the examples directory, agents/, the workflows and the
root package.json.

Tests that pin what this spec changes. The search for `spec 449` and `AC-3`
in the test files finds two tests, in `tools/recovery/test/engine-files.test.ts`
and `tools/recovery/test/capture.test.ts`. The engine-files test reads every
file under the source directory and passes unchanged with files that keep
AC-19, and still finds the SQLite module imported by the SQLite method's file
alone; the capture test checks a capture only and passes unchanged. The scan
test's import test is spec 431 AC-8's, not found by that search, and also
reads every source file and passes unchanged. The search for the SQLite
method's file name finds its method tests, which assert its capture and hold.
The dummy-key and test-import searches of spec 447 AC-7 and the absence tests
hold for the new files without a change. No existing test asserts a sentence
of the README entry that AC-21 changes; the absence test file gains a test
and is named above.

## 5. Design notes (agent's calls)

- **A real drill is refused here** *(agent's call)*. The design lets no child
  restore real data, and a record that could be marked real by its caller
  would let a fixture pass for verification. The format already carries the
  word, so that enabling a real drill is one reviewed change to AC-1 and not
  a new format.
- **A sample restores the whole point** *(agent's call)*. The repository
  interface has no partial restore, and `restoreSet` checks every digest of a
  point in any case. What a sample saves is the full read of the repository's
  data and the checks of the datasets it leaves out, and its record says so
  by leaving those `digest-verified`.
- **Digest-verified is not restore-verified** *(agent's call)*. A file with
  the right digest can still be a database that does not open or a bundle
  that does not clone. Only a check that used the data as a recovery would
  moves a dataset to `restore-verified`, and a dataset without a check is a
  gap by name.
- **No record is kept** *(agent's call)*. A kept record would be a new
  persistent store with nothing yet running a drill to write it. Its place
  and classification belong to the spec that first runs one.
- **The cadence is two constants** *(agent's call)*. The design gives weekly
  and quarterly as targets; the policy file's form is spec 442's and is
  unchanged.
- **Checks that need another package are bound by the caller** *(agent's
  call)*, as the git runner and the key runner are: the recovery package
  imports neither the scheduler nor the hardware check.

## 6. Verification

- Tests that `pnpm test` runs, so CI's required `test` check carries them:
  every test named in AC-1 to AC-18, AC-20 and AC-21, under
  `tools/recovery/test/`, each on fixtures built under the temporary
  directory, with an injected clock. The Restic halves follow the rule of
  spec 449 AC-1: on CI a skip is not possible.
- AC-19: the existing tests of spec 449 AC-3 and spec 431 AC-8, unchanged.
- The implement stage runs `pnpm test:affected` once when the work is done
  and reports its output in the pull request's description, saying whether
  the suites that need the binary ran on the host. That report is a claim;
  CI's `test` check is the proof.
- The review checks by reading: that the list of changed files holds only
  paths section 4 names, and none under `tools/scheduler/`, `tools/hil/`,
  `tools/hardware-check/`, `agents/` or `.github/`; that
  `tools/recovery/catalog.yaml`, `tools/recovery/stores.yaml`,
  `tools/recovery/policy.yaml` and `tools/recovery/examples/` are not in the
  list; that `runDrill` refuses a request not marked synthetic before it
  calls the repository; that no changed file outside the tests calls
  `runDrill`; that `tools/recovery/src/method-sqlite-online.ts` changes only
  by the added function; and that no test names a path outside the temporary
  directory.

## 7. Open decisions

None.
