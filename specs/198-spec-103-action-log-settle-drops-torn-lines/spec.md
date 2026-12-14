# 198. Spec 103 says the action log's settle drops the lines its read skipped, and no longer counts the backfill among strict readers

Status: written 2026-12-09 for issue #417; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks four units of
[103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md):
section 1's subsection "The fix" (AC-1), section 2 (AC-2 and AC-4), AC-2
(AC-3) and AC-4 (AC-3). Spec 103 is built (issue #254 closed), so the marks
are plain: the behaviour they describe is what spec 103's build already does,
and this spec's build adds a test that pins it (AC-1) and changes no
production code.
Class: bug. Domain: backend *(agent's call: the build is one test in
`tools/scheduler/test/actions.test.ts`; it changes no code, schema or
prompt)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design);
[103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
section 1 ("Nothing is written back"), section 2 (the out-of-scope readers
and "Repairing any file on disk"), AC-2 (the report's offsets and lines),
AC-4 (the recurrence rule) and AC-5 (`ActionLog.list()` through the tolerant
reader);
[ADR 0002](../../docs/decisions/0002-event-store-jsonl-with-sqlite-query-index.md)
(the events files are indexed by byte offset; the action log is not);
[spec 039](../039-spec-pr-marks-superseded-text/spec.md) (marks on a landed
spec's text).

## 1. Goal

Spec 103's text matches what its build does in two places where it does not
today.

1. **The action log is written back.** Spec 103 section 1 says of the
   tolerant read "Nothing is written back: the files stay as the crash left
   them, the repair is in the reading", and section 2 puts "Repairing any
   file on disk" out of scope. `ActionLog.settle()`
   (`tools/scheduler/src/actions/log.ts`) has always rewritten the whole
   action log from `list()`: under the state lock it writes every row it
   read to `log.jsonl.tmp` and renames that over the log. Since spec 103
   AC-5, `list()` reads through `readJsonLines`, so the first settle after a
   torn line (`markStalePending` at service start settles every pending row,
   and every applied, refused, failed or undone action settles one) writes
   back the rows that parsed, a recovered NUL-prefixed row without its NULs,
   and leaves out every skipped line and every empty line. The action log is
   the one file a tolerant read repairs on disk.
2. **The backfill is not a strict reader.** Spec 103 section 2 lists "the
   one-time backfill (`src/events/backfill.ts`)" among readers that "have
   the same weakness". It does not: its JSONL loop runs `JSON.parse` in a
   `try` and counts a line it cannot parse in `counts.skipped` before going
   on. It does not recover a NUL-prefixed record (that line fails to parse
   and is skipped) and writes no `jsonl-skipped-lines` record, but a torn
   line does not stop it. The three strict readers section 2 meant are
   `monthEvents` in `src/aws/cost.ts`, `readContactLog` in
   `src/contacts/log.ts` and `recentMerges` in `src/state/merges.ts`, which
   [spec 195](../195-remaining-jsonl-readers-skip-torn-lines/spec.md)
   (issue #414) moves to the tolerant reader.

### The decision on point 1

> Amended by [204-action-log-torn-finding-needs-current-read](../204-action-log-torn-finding-needs-current-read/spec.md) AC-1: the rule no longer fires for lines the settle has removed, because the action log's reports count only while this build still reports them.

*(agent's call)* The text follows the code; `settle` keeps rewriting the log
from the rows it read and drops the lines that did not parse. The issue
offered a second option, having `settle` copy every unparseable line back
byte for byte so that section 1's sentence holds. It is not taken, for these
reasons:

- Nothing indexes the action log by line or byte offset. Its rows are
  addressed by `id` (`settle`, `markUndone`, the undo command), and the
  `action` events in `events/*.jsonl` carry their own copies. Dropping a
  line therefore shifts nothing anyone stored, which is the reason section 1
  gave for writing nothing back (the findings queue's refs are line numbers,
  the events index stores byte offsets) and the reason spec 103 AC-4's
  repair rule allows a NUL-only line to be removed from "a file that no
  stored offset indexes".
- Kept torn lines would be reported again by every `list()`: every settle,
  undo, `rerun_workflow` check, action audit and infra-health build, for as
  long as the line stayed, so the recurrence rule would fire again and
  again. With the rewrite it fires once (the startup read and the settle's
  own read), and the finding it files names a line the next rewrite has
  already dropped safely.
- The trace of a truncated row is not lost with it. `ActionLog.writePending`
  and `settle` each record an `action` event holding the whole row after
  the log write (`ActionLog.event`), so a row whose log line the crash tore
  is usually whole in that month's events file, and the
  `jsonl-skipped-lines` report written by the settle's own read (AC-1 below)
  names the line's offset and number as they were before the rewrite. A row
  whose action was applied with no readable log row cannot be settled or
  undone either way: keeping its broken bytes in the log would not change
  that.

The consequences the issue lists follow and are stated, not changed: the
offsets in a report on the action log point at the torn line only until the
next settle (AC-3), and spec 103 AC-4's rule (the same offsets in two or more
reports) normally fires once after a torn line in the action log, not
never: `markStalePending` at service start reads the log (one report), and
the settle it then makes reads the log again under the lock before
rewriting it (a second report with the same offsets, since nothing changed
the file in between). The reports stop after that rewrite. Infra health
then files a "torn line(s) in actions/log.jsonl" finding that names lines
the settle has already removed, so the repair it asks for is already done;
the maintainer who follows its offsets finds the line gone, and the trace
is in the report and in the `action` events (the third reason above).
`agents/standing/infra-health.md` is unchanged: its rule remains right for
every file, and the finding for the action log is stated here as one that
needs no hand repair. A change to make the settle's read write no report of
its own is not decided here (section 2).

## 2. Out of scope

- Any change to `ActionLog` or to `src/state/jsonl.ts`: `settle`, `list`,
  `markStalePending` and the reader behave as spec 103's build left them.
- Any change to `src/events/backfill.ts` (point 2 is a correction of spec
  103's wording) and to the three strict readers, which are spec 195's.
- Making the settle's own read write no `jsonl-skipped-lines` report, which
  would stop the recurrence rule firing for the action log at all.
- The infra-health prompt (`agents/standing/infra-health.md`) and its torn
  line limit, and any finding for a truncated action-log row beyond spec 103
  AC-4's rule.
- Rewriting spec 103's text in place: the earlier text stays, under the
  marks of section 4.
- Spec 195's own statement that its readers write nothing back: it is true
  of the merges file, the events files and the contacts log, none of which
  is rewritten from a tolerant read.
- `docs/charter.md`; `docs/delivery-system-design.md` beyond its
  `## Children` section.

## 3. Acceptance criteria

*A NUL-only line*, *a NUL-prefixed record*, *a torn line*, *skipped*,
*recovered* and *the report* have spec 103 section 3's meanings.

- AC-1. **The action log's settle writes back what its read returned.**
  Given an action log holding, in order, a valid applied row A, a NUL-only
  line, a NUL-prefixed pending row B, a truncated row (`{"id":"x","at":"2026-11-13T2`),
  an empty line and a valid pending row C, when `markStalePending()` runs on
  an `ActionLog` over it, then the file afterwards holds exactly three lines,
  A, B and C in that order, each `JSON.stringify` of its row followed by a
  newline: A unchanged, B and C with `status` `failed` and `reason`
  `interrupted before settlement`, and no `\u0000` byte anywhere in the
  file. The service log holds at least one `jsonl-skipped-lines` record for
  the action log, and the first of them has `skipped` 2, `recovered` 1 and
  `lines` naming lines 2, 3 and 4 (the NUL-only line, B and the truncated
  row). A `list()` after the settle writes no further `jsonl-skipped-lines`
  record. This is the behaviour of spec 103's build, which this criterion
  states and pins (marks spec 103 section 1, "The fix").
- AC-2. **Section 2 names the one file that is repaired.** Spec 103
  section 2's "Repairing any file on disk" reads with one exception: the
  action log, which `ActionLog.settle` rewrites from its tolerant read
  (AC-1). The scheduler repairs no other JSONL file, and no command repairs
  any (marks spec 103 section 2).
- AC-3. Amended by [267-torn-line-is-no-finding](../267-torn-line-is-no-finding/spec.md) AC-1: infra health files no torn-line finding at all, so no finding names lines the settle has removed. Amended by [204-action-log-torn-finding-needs-current-read](../204-action-log-torn-finding-needs-current-read/spec.md) AC-1: the rule no longer fires for lines the settle has removed, because the action log's reports count only while this build still reports them. **The action log's reports point at a line only until the next
  settle.** Spec 103 AC-2's offsets and lines locate a skipped or recovered
  line in the action log only until the next settle rewrites the file; and
  spec 103 AC-4's rule (the same offsets in two or more reports) normally
  holds once for the action log after a torn line: the startup read and the
  settle's own read, before the rewrite, report the same offsets, and the
  reports then stop. The finding infra health files then names lines the
  settle has already removed, and needs no hand repair. A single report is
  still not a finding, as spec 103 AC-4 says (marks spec 103 AC-2 and
  AC-4).
- AC-4. **The backfill is not a strict reader.** Spec 103 section 2's list
  of readers with "the same weakness" is the monthly events file read by
  `src/aws/cost.ts` (`monthEvents`), the contacts log (`src/contacts/log.ts`)
  and the merges file (`src/state/merges.ts`). The one-time backfill
  (`src/events/backfill.ts`) already skips and counts a line it cannot
  parse, as section 1 point 2 describes (marks spec 103 section 2).

## 4. Interfaces and files

- `specs/103-torn-jsonl-line-is-skipped/spec.md`: four marks, written in
  this spec's PR, each a block quote under a heading or text after a
  criterion's number, with the earlier text unchanged after it
  (`[198-...](...)` below stands for the full link written in the first):
  - under `### The fix` in section 1:
    `> Amended by [198-spec-103-action-log-settle-drops-torn-lines](../198-spec-103-action-log-settle-drops-torn-lines/spec.md) AC-1: the action log is written back, because its next settle rewrites it from the rows its tolerant read returned.`
  - under `## 2. Out of scope`, two block quotes:
    `> Amended by [198-...](...) AC-2: the action log is the one file repaired on disk, by its next settle.` and
    `> Amended by [198-...](...) AC-4: the one-time backfill is not a strict reader, because it already skips and counts a line it cannot parse.`
  - after `AC-2.` and before its bold title:
    `Amended by [198-...](...) AC-3: in the action log the offsets and lines point at a line only until its next settle.`
  - after `AC-4.` and before its bold title:
    `Amended by [198-...](...) AC-3: the action log's reports normally recur once before its settle drops the lines they name, so the rule fires once, on lines already removed.`
- `tools/scheduler/test/actions.test.ts`: one new case for AC-1, beside the
  existing `settles a pending row that follows a torn line` case of spec 103
  AC-5. It writes the action log's lines directly (rows B and C as valid
  `LogEntry` objects with `undo: null`, B prefixed by NUL bytes), runs
  `markStalePending`, and reads the file and the service log back as AC-1
  says. `tools/scheduler/` is a sensitive path; the change adds a test only
  and changes nothing in the sensitive-path list, the security review's
  criteria or instructions, what routes a sensitive diff to the security
  review, that both reviews must approve, or that a sensitive path must be
  listed in the spec.
- `docs/delivery-system-design.md`: this spec under `## Children`.

No production code, schema or prompt changes.

## 5. Verification

- `pnpm test` from the repository root passes on the implementation PR,
  including the new `actions.test.ts` case and the design-tree check for
  this spec's `Parent:` line and its Children entry. The spec PR itself is
  documentation only (`specs/` and `docs/delivery-system-design.md`) and
  runs `pnpm test:docs`.
- AC-1: the new case passes on `main` as it stands (it pins landed
  behaviour); it fails if `settle` is changed to copy unparseable lines
  back or to drop the recovered row.
- AC-2 to AC-4: the marks are present in
  `specs/103-torn-jsonl-line-is-skipped/spec.md` with the earlier text
  unchanged after them (`git diff` on that file shows only added lines).

## 6. Open decisions

None.
