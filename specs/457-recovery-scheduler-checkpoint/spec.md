# 457: Scheduler checkpoints, and reconciling restored state while held

Status: ready for planning (2026-12-25). Issue #1212. Amends
[449-recovery-local-engine](../449-recovery-local-engine/spec.md) AC-3 (built;
marked there).
Class: class:tooling
Domain: tooling
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data protection and recovery](../../docs/designs/data-protection-and-recovery.md)
sections 3–5; [449-recovery-local-engine](../449-recovery-local-engine/spec.md)
(the method table, the manifest, `restoreSet`);
[442-recovery-dataset-policy](../442-recovery-dataset-policy/spec.md) AC-3 (the
`writer-checkpoint` contract); [448-recovery-store-governance](../448-recovery-store-governance/spec.md)
(a new store is classified in the same pull request);
[event store](../../docs/decisions/0002-event-store-jsonl-with-sqlite-query-index.md).

## 1. Goal

The catalog gives three scheduler datasets the snapshot method
`writer-checkpoint` (`scheduler-work-state`, `scheduler-notification-state`,
`scheduler-approvals`), and spec 449 left that method, and a generation common
to several stores of one writer, to this child. This spec adds, all of it
inactive and exercised on synthetic state only:

1. a **checkpoint export** in the scheduler's own code: the files of those
   three datasets copied at one stable generation into a directory the caller
   names, with a document that says what the generation holds and where the
   scheduler's append-only logs stood at it;
2. the **`writer-checkpoint` capture method**, which copies from such an export
   and never from the live files;
3. a **layout** that turns a restored, verified set into a scheduler state
   directory in an empty target, with a **recovery hold** written first, and a
   scheduler that does nothing while the hold is there;
4. a **reconciliation** that reads a held state directory and a document of
   current external truth supplied by its caller, and reports what matches,
   what diverges and what is unknown. It releases nothing and executes nothing.

## 2. Out of scope

- Calling the export from the scheduler's loop, a timer, a command, an action
  or a parameter, and choosing where an export is kept. Activation is a later,
  separately approved decision (design section 2; planned child
  `recovery-host-runbook`), and the change that picks a location classifies it.
- Any read of the scheduler's real state directory, by a stage or by a test.
- Fetching external truth. The reconciliation takes it as a document; no code
  of this spec calls GitHub, Telegram, AWS or any other service.
- Releasing the hold. The operator removes the hold file by hand; nothing in
  the repository removes it.
- Applying a saved patch, sending an outbox entry, resuming a claim, answering
  a question or acting on a pending action from a restored set.
- Restore drills across the engine, hardware and repository fixtures, fallback
  to an older point and recovery timing (planned child
  `recovery-restore-drills`); health events (`recovery-health-alerts`); any
  console screen (`recovery-console`).
- Any change to the policy, to the snapshot method of a catalog dataset, to
  `capture` or `restoreSet`, to the manifest's form, or to the methods of
  spec 449.
- A lock over the scheduler's writers. The export proves a generation by
  finding nothing changed under it (AC-3) and stops no writer.

## 3. Acceptance criteria

"The state root" is the directory given to `statePaths`. Every test uses a
state root that a test helper builds under the temporary directory.

### The checkpoint export (scheduler)

AC-1. **What a checkpoint holds, declared by its owner.** Given
`tools/scheduler/src/recovery/checkpoint.ts`, then it exports
`CHECKPOINT_PATHS`, a list of paths relative to the state root, and
`CHECKPOINT_POSITIONS`, the list `events`, `questions/log.jsonl`,
`actions/log.jsonl`, `parameters/history.jsonl`. A test in
`tools/recovery/test/` holds that `CHECKPOINT_PATHS`, as a set, equals the
`path` values of the `match` entries with `root: scheduler-state` of every
catalog dataset whose `snapshot` is `writer-checkpoint`, and that no element of
`CHECKPOINT_POSITIONS` lies in or under one of them. A dataset that gains or
loses the method, or a match path added to one, fails the test until the list
follows.

AC-2. **The export.** Given `exportCheckpoint(root, dest, deps)` in the same
file, where `deps` is `{ now, randomId, limits }` and `limits` is
`{ max_entries, max_depth, max_bytes, attempts }` (positive integers), then it
returns `refused` with a code, having read nothing under `root` and created
nothing, when `root` or `dest` is not absolute or has a `.` or `..` segment
(`path-invalid`), when one lies in or equals the other (`path-overlap`), when
`dest` exists and is not an empty directory or is a symbolic link
(`dest-not-empty`), or when a limit is not a positive integer
(`limits-invalid`). Otherwise it walks each element of `CHECKPOINT_PATHS` that
exists, following no symbolic link and entering no directory of another
device, and copies every regular file to `<dest>/files/<path relative to
root>`: a file named `*.jsonl` as its committed prefix (the bytes up to and
including the last newline within the size read when it was opened), any other
file whole. A file named `*.tmp` or `*.lock` is not copied and is counted as
`in_flight`; links and other entries are counted and not copied. Directories
are created with mode 0700 and files with 0600. It writes nothing under
`root`, removes nothing there and takes no lock there.

AC-3. **One generation, or none.** Given a pass of AC-2, then before the first
copy and after the last the export takes the signature of the walk: for every
entry under `CHECKPOINT_PATHS`, and for every file of `CHECKPOINT_POSITIONS`
(for `events`, each file named `YYYY-MM.jsonl` directly in it), its relative
path, kind, size, modification time and inode number. When the two signatures
are equal, the copied files are the state at one instant and the pass is the
generation. When they differ, or a file's size changed between its open and
the end of its copy, everything written under `dest` is removed and the pass
is made again, at most `limits.attempts` times in all; after that the result
is `busy` and `dest` is as it was found. `max_entries`, `max_depth` or
`max_bytes` exceeded gives `too-large`, likewise leaving nothing. Tests hold,
with a hook the test passes in `deps` that runs between the copies: a whole
file replaced by rename during the first pass and the second pass succeeding
with the new content; a line appended to a checkpoint `.jsonl` file and to an
event file during every pass giving `busy` with `dest` empty; and an append
that ends without its newline (an interrupted write) present before the pass,
giving a copy that ends at the last newline and the tail's byte count in the
document.

AC-4. **The checkpoint document.** Given a generation, then the export writes
`<dest>/checkpoint.json` last, through a temporary file in `dest` and a
rename, holding in this order and nothing else: `format`
(`panelator-scheduler-checkpoint`), `version` (1), `generation`
(`deps.randomId()`), `at` (`deps.now()` read once before the generation's
first signature, to the second in UTC, as `YYYY-MM-DDTHH:MM:SSZ`), `attempts`
(the number of passes made), `paths` (each element of `CHECKPOINT_PATHS` in
its order as `{ path, present }`), `files` (each copied file as `{ path, bytes,
sha256 }`, the path relative to the state root, in byte order), `positions`
(each position file that exists as `{ path, bytes }`, `bytes` the length of
its committed prefix at the generation, in byte order), `incomplete_tails`
(`{ path, bytes }` for each checkpoint or position `.jsonl` file whose size
exceeded its committed prefix), `skipped` (`{ links, others, in_flight }`) and
`complete` (`true`). Two exports of the same root with the same clock and id
write the same bytes. `parseCheckpoint(text)` in the same file returns the
document when it has exactly this form, every `path` is relative with no empty,
`.` or `..` segment, and every `sha256` is 64 lower-case hexadecimal digits;
otherwise `null`.

AC-5. **Nothing calls the export.** Given the repository after the
implementation, then no file under `tools/scheduler/src/` or
`tools/scheduler/bin/` other than `tools/scheduler/src/recovery/checkpoint.ts`
holds the identifier `exportCheckpoint`, and the files under
`tools/scheduler/src/recovery/` import from the scheduler's `github`,
`telegram`, `notify`, `runner` and `aws` directories types only (`import
type`), with one exception: `tools/scheduler/src/recovery/reconcile.ts` may
import the value `readOutbox` from `tools/scheduler/src/notify/telegram.ts`
and nothing else as a value; they import no `node:child_process` and no network module, and hold no
`fetch(`. A test under
`tools/scheduler/test/` holds both by reading those source directories; it
reads no test file.

### The capture method (recovery package)

AC-6. **`writer-checkpoint`.** Given `writerCheckpoint(binding)` in
`tools/recovery/src/method-writer-checkpoint.ts`, where `binding` is
`{ root, export, now, max_age_s }`, then it throws when `root` or `export` is
not absolute, has a `.` or `..` segment, or one lies in or equals the other,
or `max_age_s` is not a positive integer; otherwise it returns a `Method` of
spec 449 with `consistency: "owner-checkpoint"` and `incomplete_tail: "none"`,
so that the capture's contract check (spec 449 AC-6) passes against the policy
on `main`. Its `run` reads `<export>/checkpoint.json` through the capture's
`CaptureFs`, and fails the dataset with `snapshot-invalid`, staging nothing,
when: the document does not have the form of AC-4 (the file parses the
document itself, importing nothing from the scheduler); `at` is later than
`binding.now()` or more than `max_age_s` seconds before it; a source does not
lie under `root`, or its path relative to `root` is no element of the
document's `paths`; a file the document lists under a source is missing under
`<export>/files/`, or differs from the document in size or SHA-256 as copied;
or `<export>/files/` holds, under a source's path, a regular file the document
does not list. A source whose `paths` entry has `present: false` contributes
no file and is no failure. Each listed file under source number `i` is staged
at `data/<id>/<i>/<path>`, where `<path>` is the file's base name when the
source is the file itself and its path relative to the source otherwise (the
layout of spec 449's other methods), and the document is staged at
`data/<id>/checkpoint.json`; all are in the method's `files`, and
`incomplete_tails` is empty. The method reads nothing under any source: a test
with a recording `CaptureFs` finds every read under `export` and none under
`root`, with live files under `root` that differ from the export.

AC-7. **One generation for the set.** Given a capture of the three
`writer-checkpoint` datasets with one method instance, on the test-only
backend of spec 449 and on the pinned Restic where the suite has it, then the
set is stored, `restoreSet` returns `verified`, and the three staged documents
are byte-identical. Given an export whose document is removed, altered by one
byte, or older than `max_age_s`, then each dataset fails with
`snapshot-invalid` and, by spec 449 AC-10, the run stores nothing.

### The restored state directory, held

AC-8. **The hold is a store, classified here.** Given `statePaths`, then it
gains the key `recoveryHold`, the file `recovery-hold.json` directly under the
state root. `tools/recovery/catalog.yaml` gains the dataset
`scheduler-recovery-hold` in the form of `scheduler-events-index`: owner
`scheduler`, `source_of_truth: derived`, `privacy: internal`, no dependency,
`growth: static`, `unique_work: none`, `measure: full`, producer
`tools/scheduler/src/state/paths.ts`, match `root: scheduler-state` with
`path: recovery-hold.json`, `treatment: exclude`, `exclusion: rebuildable`,
and the reason that the layout of a restored set writes the file anew and a
captured copy would hold a live scheduler. It has no snapshot method, because
it is never captured. `tools/recovery/stores.yaml` assigns `recoveryHold` to
that dataset and repeats its classification. The checks of spec 448 pass, and
the `version` of both files is unchanged.

AC-9. **A scheduler under a hold does nothing.** Given
`tools/scheduler/src/recovery/hold.ts`, then `isHeld(paths)` is true when
`lstat` of `paths.recoveryHold` succeeds, whatever the entry is (an empty,
unreadable or malformed file and a symbolic link all hold), and throws on any
error other than the entry's absence; and `holdExit(paths)` returns `null`
without a hold and otherwise `{ code, line }`, `code` a non-zero status other
than 75 (the start gates' retry status) and `line` one line that names the
hold file and says that an operator removes it after reconciliation; and
`readHold(paths)` returns the hold file's document when it has the form of
AC-10, else `null`. Given a
state root with a hold, when `Scheduler.tick()` is called, then it returns a
`TickInfo` whose `errors` is `["recovery hold"]`, having called nothing of its
dependencies and written nothing: a test with recording dependencies finds no
call to `gh`, the fetch, the notifier, the runner, the host monitor, the
service log or the sweep, and the state root's files as they were.
`tools/scheduler/bin/scheduler.ts` calls `holdExit` before its first start
gate and before it constructs anything that reaches the network, prints the
line to standard error and exits with the code. `isHeld` throwing is treated
as a hold in both places. No file under `tools/scheduler/src/` or
`tools/scheduler/bin/` holds a call that writes, renames or removes
`paths.recoveryHold`: a test finds the identifier `recoveryHold` in
`tools/scheduler/src/state/paths.ts` and `tools/scheduler/src/recovery/hold.ts`
and in no other file under those two directories.

AC-10. **The layout.** Given `layoutSchedulerState(deps, request)` in
`tools/recovery/src/restore-layout.ts`, where `deps` is `{ fs, now }` (`fs` a
`CaptureFs`) and `request` is `{ set, catalog, target, point }` (`set` a
directory that `restoreSet` verified, `catalog` the parsed catalog), then it
returns `refused` with a code, having written nothing, when `target` exists
and is not an empty directory, is a symbolic link, or lies in, equals or holds
`set` (`target-invalid`); when the set's manifest does not parse or its
`plan.catalog_version` is not the catalog's `version` (`catalog-mismatch`);
or when the set holds a `writer-checkpoint` dataset whose staged document does
not parse, or two whose documents differ (`generation-mismatch`). Otherwise it
first writes `<target>/recovery-hold.json` (mode 0600): `{ format:
"panelator-recovery-hold", version: 1, since, point, generation,
checkpoint_at, positions }`, `since` being `deps.now()` and the last three the
document's `generation`, `at` and `positions`, or `null`, `null` and `[]`
without a `writer-checkpoint` dataset. Then, for every dataset of the manifest
that the catalog matches under `scheduler-state`, it copies each file
`data/<id>/<i>/<rest>` to the state-relative path of the dataset's `i`-th
`match` entry of that root kind, in the catalog's order (the order in which
spec 442's plan names sources): to that path itself when the match is a file,
and beneath it otherwise. It verifies each copy against the manifest's size
and SHA-256, creates directories 0700 and files 0600, skips datasets of other
root kinds and counts them, and copies `checkpoint.json` to no place in the
target. A path that would leave the target, or a copy that fails its digest,
gives `invalid` and leaves the hold in place with what was written. It
returns `{ outcome: "held", files, bytes, datasets, skipped_datasets }`, which
holds no path. Tests hold: an interruption after the hold's write (a `fs` that
throws on the next call) leaves a target that AC-9 holds; the events index,
excluded from capture, is absent from the target; saved patches and the
questions log restored byte for byte.

### Reconciliation (scheduler)

AC-11. **Only a held directory is read.** Given `reconcile(root, truth)` in
`tools/scheduler/src/recovery/reconcile.ts`, then it throws `not-held` before
any other read when `isHeld` is false for `root`, so that it cannot be run on
a state directory in service. It reads the state through `statePaths(root)`,
with the scheduler's readers where they are importable (the claim, pause and
block records, the event files, the approval records and `readHold`, and
`readOutbox` for the outbox) and with small readers of its own in `reconcile.ts`
for the restored record of sent notifications, the pending Telegram journal and
the deployment records, which the scheduler reads only inside code that AC-5
keeps out of this package; it writes nothing, and is
synchronous with respect to the outside: it takes no dependency that can reach
a network. `truth` is `{ observed_at, issues, sent, approvals, deployment }`: `issues` is
`null` or a list of `{ number, open, in_progress, needs_decision, pr }`
(`needs_decision` is whether the issue carries the `needs-decision` label) with `pr` `null` or
`{ number, head_sha, state }` (`open`, `merged` or `closed`); `sent` is `null`
or a list of notification identities known to have been delivered;
`approvals` is `null` or `{ parties }`, the parties the maintainer currently
approves; `deployment` is `null` or `{ console_tree }`, the console tree live
now. A `null` part is unknown truth (an outage), never an empty one.

AC-12. **The report.** `reconcile` returns `{ format:
"panelator-recovery-reconciliation", version: 1, checkpoint, observed_at,
items, counts, release }`. `checkpoint` is `{ generation, at }` from the hold
file's `generation` and `checkpoint_at`. `release` is always `"held"`: no input makes the function return
anything else, and the report holds no command, no action object and no text
to send. Each item is `{ kind, key, finding, held }`, `key` an issue number, a
notification identity's SHA-256, a party's SHA-256 or a state-relative path,
and `held` is `false` only where this criterion says so. `counts` gives the
number of items per finding. The findings are a closed list:

| Kind | Finding | When |
|---|---|---|
| `claim`, `blocked` | `matches` (not held) | truth has the issue open and in progress, and, where the record names a pull request, that pull request open at the recorded head |
| `paused` | `matches` (not held) | truth has the issue open, not in progress and with `needs_decision`, and, where the record names a pull request, that pull request open at the recorded head |
| `claim`, `blocked` | `divergent` | truth has the issue closed or not in progress, the pull request merged, closed or at another head, or no such pull request |
| `paused` | `divergent` | truth has the issue closed, in progress or without `needs_decision`, the pull request merged, closed or at another head, or no such pull request |
| `claim`, `paused`, `blocked` | `unknown` | `truth.issues` is `null` or lacks the issue |
| `claim` | `untracked` | truth has an issue in progress for which the state holds no claim, pause or block |
| `action` | `uncertain` | a claim holds pending actions, a pending event, a recorded stage run or a run id: the outcome of what the scheduler was doing at the checkpoint is not known. Reported per claim with the action types only |
| `log` | `ahead-of-checkpoint` | a position file is longer in the restored state than its position in the hold's generation: records exist that the checkpointed state does not reflect |
| `log` | `behind-checkpoint` | it is shorter, or absent with a position recorded |
| `log` | `at-checkpoint` (not held) | equal |
| `outbox` | `duplicate` | an outbox entry's identity occurs twice in the outbox, is in the restored record of sent notifications, or is in `truth.sent` |
| `outbox` | `unsent` | any other outbox entry, also with `truth.sent` `null` |
| `question` | `pending` | a pending Telegram question or selection |
| `approval` | `confirmed` (not held) | an approved party that `truth.approvals.parties` holds |
| `approval` | `stale` | any other approved party, every party when `truth.approvals` is `null`, a recorded scope decision, and a console change recorded without an outcome |
| `decision`, `patch` | `restored` (not held) | one item per store, `key` its path, for the questions log, the escalations, the parameter history and the saved patches, with the count of records or files |
| `deployment` | `matches` (not held) | the restored `consoleDeploy` record's `console_tree` equals `truth.deployment.console_tree` and the restored `consoleAutoDeploy` state, where it exists, does not have the outcome `running` |
| `deployment` | `divergent` | the trees differ, or the auto-deploy state has the outcome `running` (a deploy was under way at the checkpoint); one item, `key` the record's path, none when neither file exists |
| `deployment` | `unknown` | `truth.deployment` is `null` and a record exists |
| `state` | `unreadable` | a store its reader refuses; the reconciliation goes on with the others |

The log positions are the hold file's `positions`, read with `readHold`; a
hold file that `readHold` refuses gives one `state` item `unreadable` for it,
`checkpoint` `null` and no `log` item. Tests under
`tools/scheduler/test/` hold every row of the table on a held synthetic state,
and these cases by name: a claim whose pull request moved to another head
(`divergent`); a claim with pending actions and truth that matches, giving
`matches` and `uncertain` for the same issue; `truth.issues` `null` giving
`unknown` for every record and no `untracked`; a paused record whose truth is open, not in progress and with `needs_decision`
(`matches`), and the same record with truth in progress (`divergent`); a deploy
record whose tree differs from `truth.deployment` (`divergent`); an approved party absent from
truth (`stale`); the same outbox identity twice and one already sent (two
`duplicate`); and a report serialized to JSON that contains neither the text
of an outbox entry nor the name of a party.

AC-13. **The index is rebuilt from the restored events.** Given
`rebuildRestoredIndex(root)` in the same file, then it throws `not-held` as
AC-11, and otherwise builds the event index of the restored root with the
scheduler's `openIndex`, closes it, and returns `{ files, events, skipped }`.
Tests hold: after AC-10's layout the index is absent and after the rebuild its
row count equals the lines of the restored event files, with the ids of each
file in line order; an event file to which the test adds a torn last line is
loaded up to its last newline; and a second rebuild changes no count.

AC-14. **End to end, offline.** Given a synthetic state root with claims,
paused and blocked records, an outbox, approvals, events, a questions log and
saved patches, when a test in `tools/recovery/test/` runs `exportCheckpoint`,
a capture of spec 449 with the methods `file-copy`, `jsonl-prefix` and
`writerCheckpoint` on the test-only backend, `restoreSet`,
`layoutSchedulerState`, `rebuildRestoredIndex` and `reconcile`, then every
step succeeds, the restored target is held, the report's `release` is
`"held"`, and the synthetic state root's files are byte for byte as before the
export. The test and its helpers import no network module and start no
process.

AC-15. **The entry says what it is.** The `recovery/` entry of
`tools/README.md` keeps every sentence it has and gains, before its sentence
on CI's typecheck, sentences saying that the scheduler's checkpoint export
`is called by nothing`, that the `writer-checkpoint` method copies from an
export and never from the live files, that a restored state directory `is
held until an operator removes` the hold file, and that the reconciliation
`releases nothing`. A test in `tools/recovery/test/absence.test.ts` holds the
three quoted phrases and their place. The test of spec 431 AC-17 there,
unchanged, still passes: no file under `tools/scheduler/src/` names the
recovery package's source directory.

AC-16. **Amendment of spec 449 AC-3.** Spec 449 AC-3 let the capture read only
under a source of the plan, the staging or the state directory, and write only
under the last two. Once this spec is built, the `writer-checkpoint` method
reads under the export it is bound to instead of under its sources, and
`layoutSchedulerState` reads a restored set and writes under its named target.
The rest of AC-3 holds for the files this spec adds under
`tools/recovery/src/`: they import `node:fs` and the scheduler's sources not
at all, and the test of that criterion, which reads every file of the
directory, passes unchanged.

## 4. Interfaces and files

Added or changed by the implementation:

- `tools/scheduler/src/recovery/`, a new directory, with
  `tools/scheduler/src/recovery/checkpoint.ts` (AC-1 to AC-4),
  `tools/scheduler/src/recovery/hold.ts` (AC-9) and
  `tools/scheduler/src/recovery/reconcile.ts` (AC-11 to AC-13).
- `tools/scheduler/src/state/paths.ts`: the key `recoveryHold` (AC-8).
- `tools/scheduler/src/service/loop.ts`: the hold at the head of `tick()`
  (AC-9), and nothing else.
- `tools/scheduler/bin/scheduler.ts`: the call of `holdExit` (AC-9).
- `tools/scheduler/test/`: the tests of AC-2 to AC-5, AC-9 and AC-11 to AC-13,
  with their helper that builds a synthetic state root.
- `tools/recovery/src/method-writer-checkpoint.ts` (AC-6) and
  `tools/recovery/src/restore-layout.ts` (AC-10), both new. No existing source
  file of the recovery package changes.
- `tools/recovery/test/`: the tests of AC-1, AC-6, AC-7, AC-10 and AC-14;
  `tools/recovery/test/absence.test.ts` gains AC-15's test; and whatever test
  of the catalog, the store register or the inventory counts the catalog's
  datasets or the state paths follows AC-8.
- `tools/recovery/catalog.yaml` and `tools/recovery/stores.yaml`: the dataset
  `scheduler-recovery-hold` and the store `recoveryHold` (AC-8).
- `tools/README.md`: the sentences of AC-15.

Sensitive paths: everything above but tools/README.md lies under
tools/scheduler/ or tools/recovery/, both sensitive, so the implementation
gets the security review. Unchanged: the policy file, the capture, the
manifest and the methods of spec 449, the list of sensitive paths, agents/,
the workflows and the scheduler's unit files.

Tests that pin what this spec changes: the governance test of spec 448
compares the keys of `statePaths` with the store register and fails until
AC-8's register line exists; the catalog and governance tests import
`statePaths`; the tests of spec 449 AC-3 and AC-21 read every file under the
recovery package's source directory and pass unchanged with files that keep
AC-16. The spec stage found no test that asserts the head of `tick()` or the
start of the scheduler's entry script in a way AC-9 makes false; the plan
checks the scheduler's loop tests, which the directory above covers.

## 5. Design notes (agent's calls)

- **What the scheduler's checkpoint boundary is.** *(agent's call)* The
  scheduler has no global write lock: chains write claims between and during
  ticks. Its whole-file stores are written by temporary file and rename, and
  its logs by appended lines, so every file is individually committed at any
  instant, and what is missing is only agreement between files. Two equal
  signatures around a copy pass prove that agreement without stopping a
  writer (a rename changes the inode, an append the size). A lock over every
  writer would be a large change to the scheduler for an export nothing calls.
  When the export is activated, its place is between two ticks of the loop.
- **Positions instead of a second copy.** The event store, the question log,
  the action log and the parameter history keep the catalog's `jsonl-prefix`
  method. The checkpoint records where they stood, so a restore can say
  whether the logs run ahead of or behind the checkpointed state.
- **Age.** A capture's own checkpoint time (spec 449 AC-10) is the run's. The
  state's time is the export's `at`, which the hold file and the report carry;
  `max_age_s` bounds the difference.
- **Why the hold is the scheduler's.** The host monitor's pause (spec 100)
  ends by itself when a probe passes, which a recovery must not. A file the
  scheduler refuses to run beside, written before any state file and removed
  only by hand, is the explicit operator release of design section 5.
- **Why reconciliation lives in the scheduler package.** The formats of
  claims, the outbox and the approval records are the scheduler's, and the
  recovery package imports nothing from it (spec 449 AC-3). Tests of the
  recovery package may import both, as its governance tests do.

## 6. Verification

- Tests that `pnpm test` runs, so CI's required `test` check carries them:
  every test named in AC-1 to AC-15, under `tools/scheduler/test/` and
  `tools/recovery/test/`, each on state built under the temporary directory.
- The implement stage runs `pnpm test:affected` once when the work is done and
  reports its output in the pull request's description; the diff touches
  `tools/scheduler/` and `tools/recovery/`, so the tests of both packages and
  their typecheck and lint run.
- The review checks by reading: that the list of changed files holds only
  paths section 4 names; that `tools/scheduler/src/service/loop.ts` changes
  only at the head of `tick()`; that `tools/scheduler/bin/scheduler.ts` calls
  `holdExit` before its first start gate; that no changed file calls
  `exportCheckpoint`, `reconcile`, `rebuildRestoredIndex` or
  `layoutSchedulerState` outside the tests; that the catalog entry and the
  register line are as AC-8 says and no other dataset's classification
  changes; and that no test names a path outside the temporary directory.

## 7. Open decisions

None.
