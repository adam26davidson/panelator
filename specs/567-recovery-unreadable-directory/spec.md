# 567. A directory that vanishes or cannot be read mid-scan marks its dataset incomplete instead of losing the inventory

Status: written 2026-12-27 for issue #1759, from a finding of the plan and
implement stages of issue #1206. Marks spec 431 (built, issue #1206 closed):
AC-9 and AC-12.
Class: bug. Domain: automation.
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data protection and recovery](../../docs/designs/data-protection-and-recovery.md)
section 3 (explicit roots and traversal limits, the coverage states, unknown is
never healthy); [431-recovery-data-inventory](../431-recovery-data-inventory/spec.md)
AC-7, AC-9, AC-12 and AC-14.

## 1. Goal

Spec 431's scanner names an outcome for a directory beneath a root whose
`opendir` fails with `EACCES` or `EPERM` (`directory-denied`) and for an entry
whose `lstat` fails (`entry-unreadable`). Any other failure of a directory
beneath a root, such as `ENOENT` when the directory was removed between its
`lstat` and its `opendir`, `ENOTDIR` when it was replaced by a file, or a read
of its listing that fails part way, escapes the scanner, and AC-7 turns it into
`inventory: internal`, exit 2 and no report. In `tools/recovery/src/scan.ts`
this is `walk()`, and the scan test titled 'lets another opendir failure escape'
holds it.

The first real inventory is of the state directory a running scheduler writes,
and the scheduler removes run and worktree directories while it runs
(`tools/scheduler/src/service/sweep.ts`). One directory vanishing there is an
expected event. This spec makes such a directory one dataset's incompleteness:
the scan goes on, the dataset is reported incomplete with the reason
`entry-unreadable`, and the report is written with that gap and exit status 1.

It reuses the existing reason code instead of adding one. A file that vanishes
between the listing and its `lstat` is already `entry-unreadable` under spec
431 AC-9, so a directory that vanishes between its `lstat` and its `opendir` is
the same event one call later. AC-14's list of gap codes ("these codes and no
other"), the coverage states and the root statuses stay as they are, and so do
the readers that copy those closed lists: the console summary of spec 476
(`INVENTORY_GAP_CODES` in tools/recovery/src/console-summary.ts) and the policy
plan of spec 442, which reads states and `complete`.

## 2. Out of scope

- A root's own `lstat` or `opendir` failure. Spec 431 AC-9, AC-12 and AC-16
  give it the root's status (`missing`, `denied`, `not-a-directory`), and any
  other code there still escapes to `inventory: internal`: the root statuses are
  a closed list read by later children, and a root that cannot be opened at all
  has no partial result to report. A read of the root's listing that fails after
  its `opendir` succeeded is in scope (AC-2).
- A failure that carries no string `code` (a programming error, a `TypeError`).
  It still escapes, and AC-7's `inventory: internal` stays the outcome of an
  unexpected failure.
- A new reason code, gap code, coverage state or root status, and any change to
  a reader of the inventory report.
- Retrying a failed call, or telling a vanished directory from an unreadable one
  in the report: the report holds no error text (spec 431 AC-11), and both mean
  the dataset's counts are lower bounds.
- Any live scan, which stays the maintainer's separately authorized act (spec
  431 section 2).

## 3. Acceptance criteria

AC-1. **A directory beneath a root that cannot be opened.** Given a directory
beneath a named root whose `lstat` succeeded and that the scanner would enter
under spec 431 AC-9, when its `opendir` throws an error whose `code` is a string
other than `EACCES` or `EPERM` (for example `ENOENT`, `ENOTDIR`, `ELOOP`, `EIO`
or `EMFILE`), then the scanner:

- keeps the directory counted as a directory, as its `lstat` found it;
- does not enter it, and records it as unreadable: the reason
  `entry-unreadable` is recorded for the dataset the directory resolves to by
  spec 431 AC-10, or, when it resolves to none, the root gets the gap
  `entry-unreadable` with `dataset` `null`;
- adds one to the root's `unreadable_entries`;
- goes on with the directory's next sibling in byte order, so that the rest of
  the root and the other named roots are scanned as before.

An `opendir` error with no string `code` still escapes the scanner, and the
command prints `inventory: internal` and exits 2 (spec 431 AC-7).

AC-2. **A listing that fails part way.** Given a directory whose `opendir`
succeeded, beneath a root or the root's own directory, when its `readSync`
throws an error whose `code` is a string after any number of entries, or its
`closeSync` throws such an error, then the scanner closes the directory if it
has not, keeps the names read before the failure, visits them in byte order as
spec 431 AC-9 asks, and records the directory once as unreadable as AC-1 says
(the root's own directory resolving to the dataset whose rule path is `.`, or
to none). The root's status stays `scanned`, or `truncated` when the entry
limit is reached. A directory is recorded as unreadable at most once, whatever
number of its calls fail; a failure of `closeSync` after a failed read adds
nothing. An error with no string `code` still escapes, as in AC-1.

AC-3. **The datasets beneath.** Given a directory recorded as unreadable under
AC-1 or AC-2, then for each dataset with a rule, of the root's kind, whose path
lies strictly beneath that directory, or at it when the directory is the
root's own (rule path `.`): the reason `entry-unreadable` is recorded for it;
its `complete` is false; and its `state` is `unknown` when it has no entry,
taking the place of spec 431 AC-12 rule 5 (`not-present`), since what the
listing would have shown is not known. Rules 1 to 3 of spec 431 AC-12 still come
first. A dataset beneath that has an entry takes its state by rules 5 to 8 as
before, with `complete` false.

AC-4. **The report.** Given a scan in which a directory was recorded as
unreadable, when the command ends, then it writes the report of spec 431 AC-11
with exit status 1 (spec 431 AC-14): `gaps` holds `entry-unreadable` once for
each dataset whose reasons hold it, and once with `dataset` `null` when an
unreadable directory resolves to no dataset; each such dataset lists
`entry-unreadable` in its `reasons` and has `complete` false; and the gap codes,
coverage states and root statuses in the document are all from spec 431's lists.
No new code appears.

AC-5. **Nothing private leaves.** Given the failures of AC-1 and AC-2 injected
through the file-system pair with an error whose message carries a canary
string, under a directory whose name carries one, when the command runs through
its exported entry function, then neither standard output nor standard error
holds any canary (spec 431 AC-15).

AC-6. **Tests.** Given `tools/recovery/test/scan.test.ts`, then:

- the test titled 'lets another opendir failure escape' is replaced by tests
  that, with an injected `opendir` beneath the root throwing `ENOENT`, `ENOTDIR`
  and `EMFILE` in turn, find the directory counted, not entered, recorded as
  `entry-unreadable` for its dataset, `unreadableEntries` one, and the sibling
  after it in byte order scanned;
- a test with an injected `opendir` beneath the root throwing an error with no
  `code` finds that it escapes;
- a test with a real directory that the test removes between the scanner's
  `lstat` of it and its `opendir` (through a pair whose `lstat` removes it after
  reading it) finds it recorded as unreadable and the scan finished;
- a test whose injected directory handle returns two entries and then throws on
  `readSync`, beneath the root and for the root's own directory, finds both
  entries visited, the directory recorded once, the handle closed and the root
  `scanned`;
- a test of an unclassified directory that cannot be opened finds it recorded
  with no dataset;

and given `tools/recovery/test/inventory.test.ts`, then tests find the report of
AC-4 (exit 1, the gaps, `reasons`, `complete` false, a dataset beneath with no
entry `unknown`, one beneath with an entry keeping its state), the canary run of
AC-5, and that the existing test 'prints internal for an unexpected failure',
whose root `opendir` fails, still passes unchanged.

## 4. Interfaces and files

The implementation changes, in the package tools/recovery/ (a sensitive path):

- `tools/recovery/src/scan.ts`: `walk()` and the reading of the root's own
  listing record a coded `opendir`, `readSync` or `closeSync` failure as AC-1
  and AC-2 say, and a directory recorded so is kept where the report can find
  the datasets beneath it (AC-1 to AC-3); `scanRoot`'s signature and the
  file-system pair are unchanged, and the file still imports only `lstatSync`
  and `opendirSync` from `node:fs` (spec 431 AC-8);
- `tools/recovery/src/report.ts`: `datasetState` and `buildReport` apply AC-3
  and AC-4 (`GAP_CODES` and `STATES` unchanged);
- `tools/recovery/test/scan.test.ts`: the test 'lets another opendir failure
  escape' in the spec 431 AC-9 block, whose assertion that an `EMFILE` from
  `opendir` throws AC-1 makes false, is replaced, and the tests of AC-6 are
  added (AC-1 to AC-3, AC-6);
- `tools/recovery/test/inventory.test.ts`: the report and canary tests of AC-6
  are added (AC-4, AC-5); its existing tests need no change, since none injects
  a coded failure of a directory beneath a root or of a listing's read.

The searches for tests that name spec 431 found, besides these two files,
tools/recovery/test/catalog.test.ts, tools/recovery/test/absence.test.ts,
tools/recovery/test/s3-options.test.ts and tools/scheduler/test/profiles.test.ts;
none asserts the outcome of a directory failure, and none changes. The console
summary's copied gap list and its test are not changed, because the gap codes
are not. The spec adds, moves and reclassifies no persistent data store.

## 5. Verification

- Tests that `pnpm test` runs, in tools/recovery/test/scan.test.ts and
  tools/recovery/test/inventory.test.ts, hold AC-1 to AC-6 as AC-6 lists them.
  The existing spec 431 tests, the every-gap-code test of AC-14 among them, keep
  passing: no gap code is added, and the gap of a coded directory failure is
  `entry-unreadable`, which that test already produces.
- The import-reading test of spec 431 AC-8 keeps holding that
  tools/recovery/src/scan.ts imports only `lstatSync` and `opendirSync` from
  `node:fs`.
- The review reads, on the list of changed files it is handed, that the pull
  request changes only the four files of section 4, and reads in the diff of
  tools/recovery/src/report.ts that `GAP_CODES` and `STATES` are unchanged. The
  security review reads the diff as a sensitive one.
- The implement stage runs the suite as AGENTS.md asks and reports its output
  in the pull request's description.

## 6. Open decisions

None.
