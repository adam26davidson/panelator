# 157. Specs 060, 063, 066 and 083 name only `tools/scheduler/` and `agents/` as sensitive paths

Status: written 2026-12-07 from the delivery-system design for issue #341;
specs derived from that design need no maintainer approval (design section 11).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 6.2 (a reviewed PR for every change to repository
content); `agents/sensitive-paths.txt` (the list the sentences cite);
[087-spec-041-schemas-not-a-sensitive-path](../087-spec-041-schemas-not-a-sensitive-path/spec.md)
(the same correction made to spec 041, which named specs 060, 063 and 066
as making the same claim and left them to the filer);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
section 2 (a false scope sentence is not a superseded criterion, paragraph
or section, and is not corrected by a mark);
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md),
[063-pipeline-stopping-finding-ranks-first](../063-pipeline-stopping-finding-ranks-first/spec.md),
[066-filer-files-blocked-issues](../066-filer-files-blocked-issues/spec.md) and
[083-contact-records-leave-the-action-log](../083-contact-records-leave-the-action-log/spec.md)
section 5 (the sentences being corrected).

## 1. Goal

An agent that reads section 5 of spec 060, 063, 066 or 083 to learn which
paths get the security review reads only what `agents/sensitive-paths.txt`
says.

### What is wrong today

Section 5 ("Interfaces and files") of each of the four specs has a line,
on `main`, that reads:

> `tools/scheduler/`, `agents/` and `schemas/` are sensitive paths; the

| Spec | File | Line |
| --- | --- | --- |
| 060 | `specs/060-out-of-scope-check-failure-blocks-on-main/spec.md` | 395 |
| 063 | `specs/063-pipeline-stopping-finding-ranks-first/spec.md` | 278 |
| 066 | `specs/066-filer-files-blocked-issues/spec.md` | 341 |
| 083 | `specs/083-contact-records-leave-the-action-log/spec.md` | 244 |

Each line is followed by "security review applies to the implementation
PR (spec 006 AC-9)." on the next line. `agents/sensitive-paths.txt` lists
`tools/scheduler/` and `agents/` but no glob that matches anything under
`schemas/`: its entries are four `backend/**` subtrees, two `firmware/**`
subtrees, `tools/scheduler/`, `agents/`, `.github/`, four named documents
under `docs/`, specs 001 and 006, `AGENTS.md`, `package.json`,
`pnpm-workspace.yaml` and `**/vitest.config.*`. Nothing was lost for these
four specs: each implementation touched `tools/scheduler/` and got the
security review (their building issues, #115, #123, #126 and #170, are
closed). But a landed spec is read as the record, and each sentence tells a
reader that a change under `schemas/` alone would be routed to the security
review, which it would not be.

### The fix

One text correction per spec, nothing else: on the line named above,
"`tools/scheduler/`, `agents/` and `schemas/` are sensitive paths; the"
becomes "`tools/scheduler/` and `agents/` are sensitive paths; the". The
following line and the rest of each section stay as they are. This is the
wording change spec 087 made to spec 041, with `agents/` kept because it
is on the list.

## 2. Out of scope

- Whether `schemas/` (or a part of it) should be on the sensitive-path
  list. Adding it is a change to `agents/sensitive-paths.txt`, which is how
  the security review is enforced (spec review criterion 7), and is not
  planned here, as spec 087 also left it.
- Every other line of specs 060, 063, 066 and 083: their goals, criteria,
  amendments, interfaces and verification describe work that shipped and
  are not revisited.
- The same claim in specs this issue does not name. Specs 101 (line 313),
  103 (line 312) and 132 (line 231) say "`tools/scheduler/`, `agents/` and
  `schemas/` are sensitive paths", and specs 125 (line 365) and 126
  (line 344) say "`tools/scheduler/` and `schemas/` are sensitive paths".
  The issue names four specs only, so these are recorded as a finding for
  the filer, not corrected here, as spec 087 did for the specs it did not
  name.
- The sentences in specs 098 and 109 that quote the implement prompt
  ("lockfiles and `schemas/` are the only exceptions"): they describe the
  scope gate's allowance, not the sensitive-path list, and are true.
- A mark under spec 039 (`Amended by ...`) on the four specs. A mark keeps
  the earlier text as the record and points to a new reading; here the
  earlier clause is false with nothing to preserve, spec 039 section 2 puts
  a false scope sentence outside its marks, and the convention of specs
  021, 032, 047 and 087 for a correction of this kind is a direct edit by
  the implementation PR.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

"Given" states are the files on the PR branch, read as text; "then" clauses
are checked by reading them and by `pnpm test` where it says so.

- AC-1. **Each of the four specs names only listed paths.** Given each of
  the four files in section 1's table, when an agent reads the section 5
  sentence that ends "(spec 006 AC-9).", then it reads "`tools/scheduler/`
  and `agents/` are sensitive paths; the security review applies to the
  implementation PR (spec 006 AC-9).", and no line of the file says that
  `schemas/` is a sensitive path.
- AC-2. **Nothing else in the four specs changes.** Given the
  implementation PR's diff of each of the four files, then it changes one
  line, the one named in section 1's table, and on that line only the words
  between "`tools/scheduler/`" and "are sensitive paths": every other line of
  each file is as it is on `main`, and the paragraph is not reflowed.
- AC-3. **No maintainer decision and no enforcement changes.** Given the
  implementation PR's diff, then it touches no file other than the four
  specs' `spec.md` files: nothing under `docs/`, `tools/`, `agents/`,
  `.github/` or `schemas/`, no other spec (specs 101, 103, 125, 126 and 132
  included), no text marked `(maintainer answer, question #<id>)`, and no
  gate, bound or label rule of specs 001 and 006 (security criterion 5).
- AC-4. **The test suite still passes.** Given the change, when `pnpm test`
  runs from the repository root, then it passes: the spec-present gate and
  the design-tree check still accept the four specs and this spec.

## 4. Interfaces and files

No code, schema or prompt changes. The implementation PR edits exactly four
files, one line in each (AC-1, AC-2):

- `specs/060-out-of-scope-check-failure-blocks-on-main/spec.md`, line 395;
- `specs/063-pipeline-stopping-finding-ranks-first/spec.md`, line 278;
- `specs/066-filer-files-blocked-issues/spec.md`, line 341;
- `specs/083-contact-records-leave-the-action-log/spec.md`, line 244.

On each, the line

> `tools/scheduler/`, `agents/` and `schemas/` are sensitive paths; the

becomes

> `tools/scheduler/` and `agents/` are sensitive paths; the

The next line ("security review applies to the implementation PR (spec 006
AC-9). ...") is unchanged in each file.

The spec PR itself adds
`specs/157-four-specs-schemas-not-a-sensitive-path/spec.md` and lists it
under `## Children` in `docs/delivery-system-design.md`.

None of the four files is a sensitive path (`agents/sensitive-paths.txt`
lists specs 001 and 006 only), so the ordinary review applies to the
implementation PR. This spec plans no change to the charter, to a protected
maintainer decision, to the sensitive-path list, to the security review
criteria or instructions, or to what decides that a sensitive diff gets the
security review, that both reviews must approve, or that a sensitive path
must be listed in the spec.

## 5. Verification

- `pnpm test` from the repository root passes (AC-4).
- `git diff main --stat` lists the four files of section 4 and no other
  file (AC-3), and `git diff main --numstat` shows `1	1` for each (AC-2).
- Reading check: after the change,
  `grep -n "schemas/\` are sensitive" specs/060-*/spec.md specs/063-*/spec.md specs/066-*/spec.md specs/083-*/spec.md`
  prints nothing, and
  `grep -n "^\`tools/scheduler/\` and \`agents/\` are sensitive paths; the$" specs/060-*/spec.md specs/063-*/spec.md specs/066-*/spec.md specs/083-*/spec.md`
  prints the four lines of section 4 (AC-1). `grep -c "schemas/" agents/sensitive-paths.txt`
  prints 0, confirming the list the corrected sentences cite.

## 6. Open decisions

None.
