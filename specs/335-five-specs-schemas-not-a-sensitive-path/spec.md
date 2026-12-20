# 335. Specs 101, 103, 125, 126 and 132 name only listed paths as sensitive

Status: written 2026-12-20 from the delivery-system design for issue #754;
specs derived from that design need no maintainer approval (design section 11).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 6.2 (a reviewed PR for every change to repository
content); `agents/sensitive-paths.txt` (the list the sentences describe);
[087-spec-041-schemas-not-a-sensitive-path](../087-spec-041-schemas-not-a-sensitive-path/spec.md)
and
[157-four-specs-schemas-not-a-sensitive-path](../157-four-specs-schemas-not-a-sensitive-path/spec.md)
(the same correction made to specs 041, 060, 063, 066 and 083; spec 157
section 2 left these five specs to the filer);
[101-out-of-scope-check-failure-costs-nothing](../101-out-of-scope-check-failure-costs-nothing/spec.md)
section 5,
[103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
section 4,
[125-paths-block-ends-by-age](../125-paths-block-ends-by-age/spec.md)
section 5,
[126-main-red-block-bound-and-pending-main-read](../126-main-red-block-bound-and-pending-main-read/spec.md)
section 5 and
[132-unreadable-state-file-is-named-and-reported](../132-unreadable-state-file-is-named-and-reported/spec.md)
section 4 (the sentences being corrected).

## 1. Goal

An agent that reads the interfaces and files section of spec 101, 103, 125,
126 or 132 to learn which paths get the security review reads only what
`agents/sensitive-paths.txt` says.

### What is wrong today

The interfaces and files section of each of the five specs says that
`schemas/` is a sensitive path. `agents/sensitive-paths.txt` lists
`tools/scheduler/` and `agents/` but has no entry that matches anything under
`schemas/`. Nothing was lost for these five specs: each implementation
touched `tools/scheduler/` and so got the security review, and their building
issues (#252, #254, #270, #271 and #274) are closed. But a landed spec is
read as the record, and the sentence tells a reader that a change under
`schemas/` alone would be routed to the security review, which it would not
be.

### The fix

One line changes in each spec, and nothing else. The line numbers are those
of `main` at b8995183; some have moved since the issue was filed. The text
identifies the line if they move again: it occurs once in each file.

| Spec | Line | Text on `main` | Corrected text |
| --- | --- | --- | --- |
| 101 | 315 | "`tools/scheduler/`, `agents/` and `schemas/` are sensitive paths; the security" | "`tools/scheduler/` and `agents/` are sensitive paths; the security" |
| 103 | 318 | "`tools/scheduler/`, `agents/` and `schemas/` are sensitive paths; the" | "`tools/scheduler/` and `agents/` are sensitive paths; the" |
| 125 | 365 | "`tools/scheduler/` and `schemas/` are sensitive paths; the security review" | "`tools/scheduler/` is a sensitive path; the security review" |
| 126 | 344 | "`tools/scheduler/` and `schemas/` are sensitive paths; the security review" | "`tools/scheduler/` is a sensitive path; the security review" |
| 132 | 235 | "`tools/scheduler/`, `agents/` and `schemas/` are sensitive paths; the" | "`tools/scheduler/` and `agents/` are sensitive paths; the" |

These are the wordings spec 157 (with `agents/`) and spec 087 (without it)
used.

## 2. Out of scope

- Whether `schemas/` (or a part of it) should be on the sensitive-path list.
  That is a change to how the security review is enforced, and is not planned
  here, as specs 087 and 157 also left it.
- Every other line of the five specs: they describe work that shipped.
- Spec 099, whose line 383 makes the same claim of `schemas/scheduler/`. The
  issue does not name it, so it is recorded as a finding for the filer.
- A mark in the text of the five specs. The issue asks to "mark the
  correction" and to follow specs 087 and 157, and those two corrected the
  sentence in place with no mark: a mark under
  [039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
  keeps the earlier text as the record, and here the earlier clause is false
  with nothing to preserve. This spec, the implementation PR and the git
  history record the correction. *(agent's call)*
- The correction track of
  [200-correction-track-one-pr](../200-correction-track-one-pr/spec.md): its
  rule covers edits to the one landed spec an issue corrects, and this issue
  corrects five. *(agent's call)*

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch, read as text.

- AC-1. **Each of the five specs names only listed paths.** Given the five
  `spec.md` files of section 4, when an agent reads the line section 1's
  table names in each, then it is exactly the table's corrected text, and no
  line of the file says that `schemas/` or anything under it is a sensitive
  path.
- AC-2. **Nothing else in the five specs changes.** Given the implementation
  PR's diff, when the review reads each of the five files in it, then one
  line is removed and one added, the pair section 1's table gives: the
  lines after it are as on `main`, and the paragraph is not reflowed.
- AC-3. **No other file changes.** Given the list of files the
  implementation PR changes, when the review reads it, then it holds the five
  files of section 4 and no other.
- AC-4. **The spec checks still pass.** Given the change, when CI's required
  `test` check runs on the implementation PR, then it passes: the design-tree
  and spec checks still accept the five specs.

## 4. Interfaces and files

No code, schema or prompt changes. The implementation PR edits one line in
each of these files, as section 1's table gives it (AC-1, AC-2):

- `specs/101-out-of-scope-check-failure-costs-nothing/spec.md`
- `specs/103-torn-jsonl-line-is-skipped/spec.md`
- `specs/125-paths-block-ends-by-age/spec.md`
- `specs/126-main-red-block-bound-and-pending-main-read/spec.md`
- `specs/132-unreadable-state-file-is-named-and-reported/spec.md`

None of the five is a sensitive path. No test changes: the tests that name
these specs assert their criteria, which stay as they are, and none asserts
the corrected sentence. The spec PR itself lists this spec under the parent
design's Children section.

This spec plans no change to the charter, to a protected maintainer decision,
to the sensitive-path list, to the security review's criteria or
instructions, or to what decides that a sensitive diff gets the security
review, that both reviews must approve, or that a sensitive path must be
listed in the spec.

## 5. Verification

- The implement stage runs `pnpm test:docs` from the repository root, since
  the diff is documentation only, and includes its output. CI's required
  `test` check runs the same (AC-4).
- The review reads the changed line in each of the five files against section
  1's table, and searches each file for `schemas/` to see that no line calls
  it sensitive (AC-1).
- The review reads the PR's diff and its list of changed files for AC-2 and
  AC-3.

## 6. Open decisions

None.
