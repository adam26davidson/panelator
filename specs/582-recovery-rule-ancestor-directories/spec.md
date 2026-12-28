# 582. Do not count directory ancestors of explicit recovery rules as unclassified

Status: written 2026-12-28 for issue #1820. Amends [431-recovery-data-inventory](../431-recovery-data-inventory/spec.md) AC-10; spec 431 is built (issue #1206 is closed).
Class: bug.
Domain: automation.
Parent: docs/designs/data-protection-and-recovery.md
Derives from: [data protection and recovery](../../docs/designs/data-protection-and-recovery.md) sections 2–3 (synthetic-only verification, explicit discovery scope and visible unknown coverage); [431-recovery-data-inventory](../431-recovery-data-inventory/spec.md) AC-9 to AC-14 (bounded metadata traversal, matching and reporting); [448-recovery-store-governance](../448-recovery-store-governance/spec.md) AC-6 (file-level rules leave later siblings uncovered).

## 1. Goal

A directory whose path has no matching recovery rule, but is a strict ancestor
of a rule for the scanned root kind, is structural: reaching that rule requires
walking through it, not assigning it a dataset. Do not count that directory
itself as unclassified. Continue to discover and report every unmatched child.

The existing scanner counts `hardware` as an unclassified top-level entry while
classifying `hardware/reminders.json` and `hardware/console-evidence.json`.
The report then raises `unclassified-entries` and the plan records a denied
input even when every actual file is classified. Spec 431 AC-10 explicitly
requires the old count, so this is new specified behavior, not a correction of
an implementation that violated its spec. This spec's implementation carries
out the amendment; no change is needed from spec 448's completed build.

## 2. Out of scope

- No directory-wide catalog rules, changes to dataset ownership, privacy,
  capture policy, store declarations, catalog or register contents, or new,
  moved or reclassified persistent stores.
- No change to matching by `resolve` or `resolveRule`, report or plan formats,
  states, reason codes, exit-status rules, or the denial of genuinely
  unclassified entries.
- No new filesystem operations, file-content reads, link following, mount
  crossing, traversal order or limits, or weakened handling of unreadable
  entries and directories.
- No live inventory, capture, restore, scheduler integration, hardware check,
  credentials or external service operation.

## 3. Acceptance criteria

AC-1. **Structural directories are not unclassified.** Given a scan of a root
of kind `k` and an entry whose successful `lstat` says it is a directory and
not a symbolic link, when no rule matches that entry under spec 431 AC-10 but
its path segments are a strict prefix of at least one rule's path segments
for `k`, then the directory contributes nothing to `unclassified.entries`,
`unclassified.topLevel` (the report's `top_level_entries`), files or byte
counts. It belongs to no dataset and contributes no dataset directory count,
presence or timestamp. It still increments the root's total `entries` once
and is traversed under the existing rules. The exception applies at every
depth, even if the ruled path is absent, and with one or several rules or
datasets beneath the directory. Tests cover a two-segment rule, a rule at
least three segments deep, two datasets sharing ancestors, and an empty
ancestor directory with its ruled child absent. The last case leaves the
unseen dataset `not-present` under an otherwise fully scanned root.

AC-2. **The exception grants no coverage to siblings.** Given a structural
directory from AC-1, when the scanner visits its children, then each child is
resolved independently as before. An unmatched file, link, other entry or
directory that is not itself a strict ancestor of a rule remains
unclassified. A wholly unmatched subtree still counts its directories and
files. Tests cover both a stray file beside a ruled file and a stray
subdirectory with a file beneath it; they assert the exact unclassified entry,
top-level-entry, file and byte counts. With only `hardware/reminders.json`
ruled, `hardware/later.json` remains unclassified. Prefix tests use path
segments: `hardwarex` is not an ancestor of that rule. A rule for another
root kind does not exempt `hardware` in the scanned root kind.

AC-3. **Dataset matching stays one-way.** Given the catalog resolver, when
resolving a directory above a rule, then it still returns `null` unless some
other rule equals or is above the directory. The scanner applies AC-1 only
after ordinary matching returns no rule. Tests hold that equal or ancestor
rules, including `.`, retain their original dataset directory counts, that
the longest rule still wins, and that secret and top-level measurement
semantics remain unchanged. Add resolver assertions for `hardware`,
`hardware/reminders.json` and `hardware/later.json` under a fixture with only
the file rule: respectively `null`, the file's dataset and `null`. A
successfully observed regular file, symbolic link or other entry at the path
`hardware` is not a structural directory, even when a rule lies beneath that
path: it remains unclassified. Inject the other-entry metadata for that test;
links are never followed. An `lstat` failure at that path also retains the
existing unreadable and unclassified counts; a lexical prefix alone is not
evidence that an entry is a directory.

AC-4. **Traversal failures and budgets are not hidden.** Given a structural
directory, when an entry/depth limit, mount boundary, denied open or coded
open/read/close failure interrupts its traversal, then the existing limit,
root status, not-entered record, unreadable counters, gaps and descendant
dataset state/completeness rules still apply. The exception changes only the
directory's classification tally. Tests exercise the entry limit at the
ancestor itself, the depth limit there, an injected different device, denied
`opendir`, and coded `opendir`, directory-read and directory-close failures.
They hold that entry limits still count the exempt directory; no limit is
bypassed and no descendant is read across a prohibited traversal. For the
open/listing failures, apply spec 567's existing distinction between denied
and unreadable directories, including incomplete descendant datasets and
`unknown` for an unseen dataset below an unreadable directory. No test
requires privileged filesystem access.

AC-5. **The inventory reports the narrower count, not a broader promise.**
Given a synthetic root with only ruled files and their structural ancestors,
when inventory runs through its exported entry point, then the report has
zero unclassified entries and no `unclassified-entries` gap for that root,
while root entry counts and dataset file counts remain correct. With a
fixture catalog whose datasets are excluded and have no other gaps, it is
healthy and exits 0. Adding one unmatched file beneath an ancestor produces
one unclassified entry (not two), no unclassified top-level entry, the usual
gap and exit 1. Repeat the classified-only case using the repository catalog
and a synthetic scheduler-state tree containing `hardware/reminders.json`
and `hardware/console-evidence.json`: neither file nor their parent produces
an unclassified count. This does not claim that the repository catalog's
whole report is healthy; unrelated gaps and `local-copy-only` remain. Include
canaries in fixture root paths and structural directory names and hold that
neither output stream reveals them, with no report key, state or reason code
added.

AC-6. **The plan consumes the corrected inventory without a bypass.** Given
a synthetic root and a conforming fixture catalog with a protected
`hardware/reminders.json` file rule, when a real `scanRoot` result is rendered
by `buildReport`, accepted by `parseReport` and passed to `buildPlan` at the
same injected clock, then the plan has no `unclassified-entries` denied
input, is ready in this otherwise clean fixture, and names only the ruled
file as the capture source, never its parent directory. Adding
`hardware/later.json` and repeating that pipeline produces the existing
`unclassified-entries` denied input with count 1 and `ready: false`; no capture
source expands to include the new file. This is an integration test over the
actual scan, report and plan functions, not a hand-built report with a zero
count. Existing tests that deny a report's nonzero unclassified count remain
unchanged.

## 4. Interfaces and files

The implementation changes or extends these files only:

- `tools/recovery/src/scan.ts`: apply AC-1's strict-descendant-rule check only
  to a successfully observed, unmatched directory before the unclassified
  tally; retain the existing walk and matching interfaces (AC-1 to AC-4).
- `tools/recovery/test/scan.test.ts`: structural-directory, mixed-child,
  segment/root-kind, entry-kind and interrupted-traversal assertions (AC-1
  to AC-4), beside the existing spec 431 AC-9/AC-10 cases.
- `tools/recovery/test/catalog.test.ts`: explicit file-rule resolver
  assertions, preserving ordinary longest-prefix matching (AC-3).
- `tools/recovery/test/inventory.test.ts`: report, missing ruled child,
  repository-catalog synthetic regression and canary assertions (AC-1,
  AC-4 and AC-5).
- `tools/recovery/test/plan-build.test.ts`: actual scan-to-report-to-plan
  regression, with cleanup through the existing test helpers (AC-6).

All these paths are under the sensitive recovery tooling. The implementation
adds no file-system capability or catalog enrollment. The source files
tools/recovery/src/catalog.ts, tools/recovery/src/report.ts and
tools/recovery/src/plan-build.ts need no changes: their matching and downstream
count checks remain correct. Neither tools/recovery/catalog.yaml nor
tools/recovery/stores.yaml changes.

Searches across repository tests for spec 431 and AC-10, scanner imports and
its file name, and the unclassified gap found the existing matching tests in
the scanner and catalog test files and report/plan count checks. These gain
the assertions above; none requires weakening an existing assertion. The
metadata-only import assertions, headroom filesystem-pair users, source-file
lists in the recovery engine/absence tests and scheduler sensitive-path tests
remain valid without edits: there is no new source file, import or filesystem
operation. Spec 448's governance tests continue to assert file ownership and
need no changes.

## 5. Design notes (agent's calls)

- A strict ancestor is structural by its relationship to an explicit rule,
  not by asserting that all its observed children are classified. Do not
  defer the decision until the subtree has been read or ignore unknown
  siblings. This also handles empty ancestors and interrupted scans without
  an unbounded or second walk.
- Adding a directory rule would silently enroll a later sibling, contrary to
  spec 448 AC-6. Assigning the ancestor to a descendant dataset is also wrong:
  several datasets may share it. The exception leaves matching unchanged and
  affects only the inventory's unclassified tally.
- Suppressing the report's gap or the plan's denied input instead would hide
  genuine unclassified data. Keep those consumers unchanged and test the full
  chain with both a clean and a mixed tree.

## 6. Verification

- The implement stage adds the tests named in section 4 to the suite run by
  `pnpm test`. They use synthetic temporary trees and injected metadata,
  directory failures and clocks; existing helpers remove the trees after
  each test. No live scheduler state is scanned.
- CI's required `test` check carries the scanner, resolver, inventory and plan
  regressions and existing metadata-only, redaction, matching, traversal and
  denied-input tests. The implement stage runs the repository-required
  affected-test command and reports its selected mode and output.
- The review stage reads the implementation and test assertions to check
  that the exception is gated by a successful non-link directory observation,
  no ordinary matching rule, a strict segment ancestor and the scanned root
  kind; that it skips no child visit or budget/error handling; and that the
  integration test uses actual scanner output. It reads the changed-file list
  and diff to verify that catalog/store ownership, report and plan consumers,
  privacy boundaries and live-operation authorization are unchanged. No
  reviewer command or live inventory is required.

## 7. Open decisions

None.
