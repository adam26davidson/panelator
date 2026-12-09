# 197. The reflections' pending-findings count counts the unsettled queue records after the cursor, so a torn queue line no longer makes every later record pending

Status: written 2026-12-09 from the delivery-system design for issue #416;
specs derived from that design need no maintainer approval (design section
11). Amends no earlier criterion and marks no earlier spec: it gives
[028-reflection-agents](../028-reflection-agents/spec.md) AC-5's
`findings_pending` ("the count of queue records the filer has not
consumed") a computation that holds over a torn queue line, keeps the
cursor rule of [014-filer-batch-integrity](../014-filer-batch-integrity/spec.md)
AC-2 and AC-4 that
[103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
section 2 kept, and changes neither the filer's input nor its cursor.
Spec 103 AC-5's sentence "`src/reflection/input.ts` changes only by the
shared function" bounded spec 103's own build, which has merged (issue
#254 is closed); this spec's change comes after it and does not contradict it.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (the standing agents, their inputs built by the scheduler) and
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design); [028-reflection-agents](../028-reflection-agents/spec.md) AC-5
(the reflection input's `findings_pending`);
[014-filer-batch-integrity](../014-filer-batch-integrity/spec.md) AC-2 and
AC-4 (a queue record's ref is its line number; the stored cursor advances
past every consecutive settled ref and follows the triage log);
[103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
AC-1 (the positional read: a torn line is a hole at its index) and section
2 (`settledCursor` stops before a hole, for good).

## 1. Goal

Every reflection's `findings_pending.queued` is the number of findings-queue
records the filer has not yet consumed, whatever torn lines the queue
holds: a hole left by a torn line is not a record, and a record after the
hole that has a triage row is settled, not pending.

### What happens today (spec agent's reading of the issue and the code, 2026-12-09)

`buildReflectionInput` in `tools/scheduler/src/reflection/input.ts` reads
the findings queue with `readJsonLines` (not positional), takes its length,
and sets `queued` to `max(0, length - settledCursor(cursor, triage))`.
`settledCursor` (in `tools/scheduler/src/filer/input.ts`) advances the
stored cursor only while the next ref has a triage row. Since spec 103
landed, a torn queue line is a hole that is never offered and so never
gets a triage row; the cursor stops before it for good (spec 103 section 2
kept that rule). Every record after the hole then counts as pending in
every reflection, settled or not, and the number grows with the queue:
with line 2 torn in a 1,000-line queue whose other records are all
settled, the cursor stays at 1 and `queued` is 998 where it should be 0.
The non-positional read also makes the length one short per torn line.
The same subtraction overcounts without any torn line whenever a ref
after the cursor is settled while an earlier one is not (the filer's scan
offers any unsettled record after the cursor, and a batch may settle some
of them); the fix below corrects that too.

### The fix

*(agent's call)* The issue offers two options. This spec takes the first:
count, after the settled cursor, the present queue records that have no
triage row, which is exactly the test the filer's scan uses to decide
that a record is still to be offered (`last.has(ref) || !queue[i]` in
`buildFilerInput`). It is local to the count, keeps spec 014 AC-2 and
AC-4's cursor rule, which spec 103 chose to keep, and needs no change to
the cursor file, the filer's input or `applyFilerResult`. The second
option, letting the cursor pass a hole, would change spec 014's rule and
the filer's stored state to fix a number reported to the reflections; the
linear scan it would also shorten is accepted by spec 103 section 2 and is
not what the issue asks to fix.

The count lives beside `settledCursor` in `tools/scheduler/src/filer/input.ts`
as one exported function, so the filer's notion of a settled ref and the
reflections' count of unsettled records are defined in one module.

## 2. Out of scope

- The cursor rule (spec 014 AC-2, AC-4; spec 103 section 2):
  `settledCursor` and the stored `findings/cursor.json` are unchanged and
  still stop before a hole.
- The filer's input build and apply (`buildFilerInput`,
  `applyFilerResult`): unchanged, including the scan after the cursor and
  its cost, which spec 103 section 2 accepts.
- What counts as settled: a ref is settled when the triage log holds a row
  for it, as `settledCursor` and the filer's scan already say. A failed
  advisory row, a held advisory and a discard resting on a PR have rows
  and are settled, as they are for the cursor today; whether they should
  be reported to the reflections apart is not asked by the issue.
- `findings_pending.triage_by_outcome`, the rest of the reflection input,
  `schemas/scheduler/reflection-input.json` (`queued` stays an integer)
  and the reflection agents' prompts: unchanged.
- Reporting the queue's torn lines from the reflection read: the
  reflection reads the queue without a `log`, as today; the filer's read
  reports them (spec 103 AC-2, AC-5), and infra health judges them (spec
  103 AC-4).
- Repairing the queue file on disk.
- `docs/charter.md`; `docs/delivery-system-design.md` beyond its
  `## Children` section.

## 3. Acceptance criteria

"Given" states use temporary state directories written by the tests, as
`tools/scheduler/test/reflection.test.ts` and `filer.test.ts` do today. *A
NUL-only line* is a line of one or more `\u0000` bytes and nothing else (spec
103 section 3). *A settled row* for ref `n` is a triage-log row whose `ref`
is the string `n`. *The stored cursor* is `line` in `findings/cursor.json`,
0 when the file is absent.

- AC-1. **One shared count.** `tools/scheduler/src/filer/input.ts` exports
  `pendingCount(queue: readonly unknown[], cursor: number, triage:
  TriageEntry[]): number`, which returns the number of indices `i` from
  `settledCursor(cursor, triage)` to `queue.length - 1` for which
  `queue[i]` is not `undefined` and no triage row has `ref` equal to
  `String(i + 1)`. `queue` is a positional read (spec 103 AC-1), so `i + 1`
  is the record's ref. Given a queue whose entries are all present and a
  triage log settling exactly the refs `1..k`, then the result equals
  `queue.length - k` (today's number where today's number was right).
  Given `cursor` at or beyond `queue.length`, then the result is 0.
- AC-2. **The reflection input uses it.** `buildReflectionInput` in
  `tools/scheduler/src/reflection/input.ts` reads the findings queue with
  `readJsonLines(path, { positional: true })` and sets
  `findings_pending.queued` to `pendingCount(queue, storedCursor, triage)`;
  the subtraction and the `Math.max` go. The stored cursor and the triage
  log are read as today.
- AC-3. **A torn line does not make later settled records pending (the
  issue's case).** Given a findings queue of 50 lines whose line 2 is a
  NUL-only line and whose other 49 lines are valid records, a triage log
  with a settled row for every ref except 2, and a stored cursor of 1, when
  `buildReflectionInput` runs, then `findings_pending.queued` is 0. The
  same test on `main` before the change yields 48.
- AC-4. **Unsettled records after a hole are counted, the hole is not.**
  Given a findings queue of six lines whose line 2 is a NUL-only line, a
  triage log with settled rows for refs 1, 3 and 5, and no stored cursor,
  when `buildReflectionInput` runs, then `findings_pending.queued` is 2
  (refs 4 and 6).
- AC-5. **A settled ref after an unsettled one is not pending.** Given a
  findings queue of five valid records, a triage log with settled rows for
  refs 1, 2, 4 and 5, and a stored cursor of 2, when `buildReflectionInput`
  runs, then `findings_pending.queued` is 1 (ref 3); today's subtraction
  gives 3.
- AC-6. **The empty and settled cases.** Given no findings queue file, then
  `queued` is 0. Given a queue whose every record is settled and a stored
  cursor at its last line, then `queued` is 0. The built input still
  validates against `schemas/scheduler/reflection-input.json` in the
  existing reflection tests.
- AC-7. **The filer is unchanged.** The existing `filer.test.ts` cases pass
  unchanged, including spec 103 AC-5's case (queue of five lines with line
  2 NUL-only: the input's `cursor` is 1 and the offered refs are 4 and 5);
  a `filer.test.ts` case for `pendingCount` over that same queue and
  triage log returns 2 (refs 4 and 5), the refs `buildFilerInput` offers.

## 4. Interfaces and files

- `tools/scheduler/src/filer/input.ts`: the exported `pendingCount` beside
  `settledCursor` (AC-1). Nothing else in the file changes.
- `tools/scheduler/src/reflection/input.ts`: the positional queue read and
  `findings_pending.queued` from `pendingCount` (AC-2); the import of
  `pendingCount` beside `readJsonLines` and `settledCursor` (the latter
  dropped from the import if no longer used there).
- `tools/scheduler/test/reflection.test.ts`: the cases of AC-3 to AC-6.
- `tools/scheduler/test/filer.test.ts`: AC-1's unit cases and AC-7's
  `pendingCount` case.
- `docs/delivery-system-design.md`: this spec under `## Children`.

`tools/scheduler/src/filer/input.ts`,
`tools/scheduler/src/reflection/input.ts`,
`tools/scheduler/test/reflection.test.ts` and
`tools/scheduler/test/filer.test.ts` are under `tools/scheduler/`, a
sensitive path; the security review applies to the implementation PR (spec
006 AC-9). The change computes one number reported to the reflection
agents, and changes nothing in the sensitive-path list, the security
review's criteria or instructions, what routes a sensitive diff to the
security review, that both reviews must approve, or that a sensitive path
must be listed in the spec.

## 5. Verification

- `pnpm test` from the repository root passes, including the design-tree
  check for this spec's `Parent:` line and the Children entry.
- AC-1, AC-7: the `filer.test.ts` cases named.
- AC-3 to AC-6: the `reflection.test.ts` cases; AC-3's case, copied onto
  `main` before the change, fails with `queued` 48, and AC-5's with 3.
- Live, after the implementation merges: no torn queue line is known
  today, so the next reflection's `findings_pending.queued` equals the
  number of queue refs after the stored cursor without a triage row, which
  a maintainer can count from `findings/queue.jsonl`,
  `findings/triage.jsonl` and `findings/cursor.json`.

## 6. Open decisions

None.
