# 174. Spec 095's section 5, AC-4, AC-5 and AC-6 describe what landed

Status: written 2026-12-07 for issue #375; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks no text: its implementation PR corrects four passages of
[spec 095](../095-issue-claimed-event-drops-slot/spec.md) (the test
inventory of section 5 with the test files its section 3 preamble names,
AC-4's expected grep output, AC-5's directories and test wording, and
AC-6's mark placement) as section 4 lists, a direct correction of landed
text as [spec 157](../157-four-specs-schemas-not-a-sensitive-path/spec.md)
made to specs 060, 063, 066 and 083. Spec 095 is built (issue #199 closed,
PR #371).
Class: bug. Domain: backend *(agent's call, as in spec 157: the work is
text in one `spec.md`; it changes no code, test, schema or prompt)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design) and section 7 ("Raw events, derived metrics", the rule spec 095
applies);
[spec 095](../095-issue-claimed-event-drops-slot/spec.md) section 3
preamble, AC-4, AC-5, AC-6 and section 5 (the text being corrected);
[spec 096](../096-stale-claim-drop-records-issue-released/spec.md) AC-1
and AC-2 (the open-claim query in `events/claimed.ts`, its stale-claim
tests, and its mark on spec 026 AC-2, which landed before spec 095's);
[spec 026](../026-event-store/spec.md) AC-2 (where the two marks sit);
[spec 028](../028-reflection-agents/spec.md) (the reflection input that
now reads `issue.claimed`);
[spec 039](../039-spec-pr-marks-superseded-text/spec.md) section 2 (an
implementation PR may edit a spec its own spec lists in "Interfaces and
files"; stale text that is not an amended criterion is not a mark);
[spec 157](../157-four-specs-schemas-not-a-sensitive-path/spec.md) and
[spec 158](../158-spec-128-check-host-mark-and-fps-wording/spec.md) (the
same kind of text correction, carried by the implementation PR).

## 1. Goal

An agent that reads spec 095 to learn what its build changed, which tests
hold it and what a later reader of `issue.claimed` must keep, reads text
that matches the tree. Spec 095 was drafted before spec 096 (PR #364)
merged and before spec 028 (PR #379) and the split of the loop tests
(issue #360, PR #474) landed; its own build (PR #371) did what the text
meant, so only the text is behind.

### What is wrong today

On `main` (e562657):

**1. The test inventory (section 5, lines 136 to 144, and the section 3
preamble, lines 57 and 58).** Both name `tools/scheduler/test/loop.test.ts`,
which no longer exists: issue #360 split it into `loop-1.test.ts` to
`loop-7.test.ts`. Section 5 lists only AC-1's three new cases for that file.
It leaves out spec 096's stale-claim tests, which record `issue.claimed`
through `recordEvent`: once AC-2 made `recordEvent` throw for a payload with
`slot`, they had to record `{}`, and their expected rows carry `{}`. PR #371
made that change. On `main` the tests are "releases a stale claim whose
issue lost in-progress on GitHub" (`loop-1.test.ts:166`, `recordEvent` at
`:169`, row at `:175`) and "records nothing for a stale claim already closed
by an earlier release" (`:189`, `:191`, `:198`). AC-1's cases landed in
`loop-1.test.ts:80`, `loop-2.test.ts:84` and `loop-6.test.ts:226`, each
asserting `claimedPayloads(...)` from `test/helpers/loop-harness.ts`.
AC-2 landed in both `schema.test.ts:162` and `events.test.ts:49`.

**2. AC-4's expected grep output (lines 83 to 88).** The criterion says
`grep -rn "issue.claimed" tools/scheduler/src` "shows the kind table, the
three recording calls with `{}` and comments only". On `main` it also shows
two readers: spec 096's open-claim query at `src/events/claimed.ts:12`
(`kind IN ('issue.claimed', 'issue.released')`, then `row.kind ===
"issue.claimed"` at `:13`) and spec 028's `claimed_at:
of("issue.claimed").map((e) => e.at)` at `src/reflection/input.ts:73`. Both
select only the event's `kind` or `at`, so the intent holds: no payload key,
no computed slot. The criterion's list is incomplete.

**3. AC-5's directories and test wording (lines 89 to 95).** It names
"the metric definition files they load" without a path, and it says the test
"asserts every hit is the `slots` count or `slots.sample`". Read literally,
that fails on `agents/metrics/merged_per_week.yaml:12` ("whether the
shortlist and the slot count are keeping the pipeline busy"), which is
prose. The test PR #371 landed (`events.test.ts:70`, "no metric definition
reads a slot of issue.claimed") walks `src/metrics/`, `src/reflection/` and
`agents/metrics/`. For each line containing `slot` it checks two things: the
line has the word `slot` or `slots` not followed by `.`, or `slots.sample`;
and the line contains none of `payload.slot`, `'slot'`, `"slot"` or `.slot`.
The second check is the one that matters: no reader selects a field named
`slot`. `src/reflection/` exists now (spec 028 landed after issue #375 was
written), so that directory name was right.

**4. AC-6's placement (lines 96 to 99).** It says spec 026 AC-2 "carries
the mark of section 4 before its earlier marks". On `main`, spec 096's mark
comes first, then spec 095's, then those of specs 074, 068 and 063
(`specs/026-event-store/spec.md:77`). Spec 095 section 4 ("before the marks
of specs 074, 068 and 063") and that order are right, and follow the
convention that newer marks come first. Only AC-6's sentence is wrong.

### The fix

Text only, in the implementation PR, in
`specs/095-issue-claimed-event-drops-slot/spec.md` alone (section 4 gives
every line): the preamble and section 5 name the split loop test files and
the stale-claim tests, AC-4 lists the two readers, AC-5 names
`agents/metrics/`, says what the test asserts, and says what a later reader
keeps, and AC-6 places the mark after spec 096's. None of these is an
amendment: each says what spec 095 meant and its build did. So they are
corrections in place, not marks (spec 039 section 2), as spec 157 corrected
four landed sentences.

## 2. Out of scope

- Code, tests, schemas and the event fixture: unchanged. PR #371 built what
  the corrected text describes. No file under `tools/`, `schemas/`,
  `agents/` or `.github/` is touched.
- Spec 026: its AC-2 marks are in the right order; not touched.
- Spec 096 and spec 028: their text is not touched.
- Spec 095's goal, out of scope, AC-1 to AC-3, the "Why `{}`" paragraph,
  section 4, section 6 and its status line: unchanged. Section 6's sentences
  about tests that "fail on `main`" describe the state before PR #371, and
  stay as the record of that build.
- Writing a mark on spec 095 in this spec PR: these are corrections of what
  spec 095 itself meant, not changes a newer spec makes, so a mark naming
  spec 174 would point a reader to a spec that only repeats spec 095.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch, read as
text; "then" clauses are checked by reading them and by `pnpm test` where
it says so.

- AC-1. **The test files and inventory match the tree.** Given
  `specs/095-issue-claimed-event-drops-slot/spec.md`, when an agent reads the
  section 3 preamble and section 5's "Tests" bullet, then the file name
  `loop.test.ts` appears nowhere in the spec. The preamble names
  `tools/scheduler/test/loop-*.test.ts`. The "Tests" bullet names where
  AC-1's three cases are (`loop-1.test.ts`, `loop-2.test.ts`,
  `loop-6.test.ts`, through `claimedPayloads`). It names spec 096's two
  stale-claim tests in `loop-1.test.ts`, recording `{}` with expected rows
  carrying `{}`, and why (AC-2 makes `recordEvent` throw for `{ slot: 1 }`).
  It names AC-2 in both `schema.test.ts` and `events.test.ts`. All of this
  uses the text of section 4.
- AC-2. **AC-4 lists every hit.** Given the same file, when an agent reads
  AC-4, then its expected grep output names the kind table, the three
  recording calls with `{}`, spec 096's open-claim query in
  `events/claimed.ts`, spec 028's `claimed_at` in `reflection/input.ts`
  (both selecting only `kind` or `at`), and comments. Its first sentence and
  its typecheck sentence are as on `main`.
- AC-3. **AC-5 says what the test asserts.** Given the same file, when an
  agent reads AC-5, then it names `agents/metrics/` as the definition files'
  directory. It says the test asserts that no line containing `slot` under
  the three directories selects a field named `slot` (no `payload.slot`,
  `.slot`, `'slot'` or `"slot"`), with prose such as `merged_per_week.yaml`'s
  "slot count" allowed. It says a later reader under those directories reads
  `issue.claimed` for its `at`, not for a payload field. The sentence
  "asserts every hit is the `slots` count or `slots.sample`" is gone.
- AC-4. **AC-6 places the mark as it landed.** Given the same file, when an
  agent reads AC-6, then it says the mark sits after spec 096's mark and
  before those of specs 074, 068 and 063, and the words "before its earlier
  marks" are gone.
- AC-5. **Nothing else changes.** Given the implementation PR's diff, then
  it touches only `specs/095-issue-claimed-event-drops-slot/spec.md`, changes
  only the four line ranges section 4 names, and changes no text marked
  `(maintainer answer, question #<id>)` (spec 095 has none).
- AC-6. **The test suite still passes.** Given the change, when `pnpm test`
  runs from the repository root, then it passes: the spec-present gate and
  the design-tree check still accept specs 095 and 174.

## 4. Interfaces and files

No code, test, schema, workflow or prompt changes. The implementation PR
edits exactly one file, `specs/095-issue-claimed-event-drops-slot/spec.md`,
replacing four line ranges of `main` (e562657) with the text below. Each
replacement keeps the line's indentation and wraps near 78 columns.

**Lines 57 and 58, the section 3 preamble** (AC-1). The two lines become:

```
"Given" states use a temporary state directory and a mocked GitHub client,
as in `tools/scheduler/test/loop-*.test.ts` and `tools/scheduler/test/events.test.ts`.
```

**Lines 83 to 88, AC-4** (AC-2). The six lines become:

```
- AC-4. **Nothing in the scheduler builds a slot number for the event.**
  Given `tools/scheduler/src/`, then no `record(...)` or `recordEvent(...)`
  call for `issue.claimed` passes a payload with a key, and no source still
  computes a value named `slot` for it: `grep -rn "issue.claimed" tools/scheduler/src`
  shows the kind table, the three recording calls with `{}`, the readers
  that select only the event's `kind` or `at` (spec 096's open-claim query
  in `events/claimed.ts` and spec 028's `claimed_at` in
  `reflection/input.ts`) and comments only.
  `pnpm -F @panelator/scheduler typecheck` passes.
```

**Lines 89 to 99, AC-5 and AC-6** (AC-3 and AC-4). The eleven lines become:

```
- AC-5. **No reader depended on the field.** Given the metric definitions and
  queries of specs 027 and 028 (`tools/scheduler/src/metrics/`,
  `tools/scheduler/src/reflection/` and the metric definition files under
  `agents/metrics/` they load), then none selects `payload.slot` of an
  `issue.claimed` event, and the metrics tests pass unchanged with the
  fixture of AC-3 (whose stored `slot` values are still there and still
  unread). A test reads every file under those three directories and asserts
  that no line containing `slot` selects a field named `slot` (no
  `payload.slot`, `.slot`, `'slot'` or `"slot"`); a hit may be the `slots`
  count, `slots.sample` or prose such as the "slot count" of
  `agents/metrics/merged_per_week.yaml`. A reader added under those
  directories later keeps this true: it reads `issue.claimed` for its `at`
  (as spec 028's `claimed_at` does), not for a payload field.
- AC-6. **The landed text follows.** Given this spec's PR, then spec 026 AC-2
  carries the mark of section 4 after spec 096's mark (newer marks come
  first) and before the marks of specs 074, 068 and 063, and no other line of
  spec 026 changes; no text marked `(maintainer answer, question #<id>)`
  changes anywhere.
```

**Lines 136 to 144, section 5's "Tests" bullet** (AC-1). The nine lines
become:

```
- Tests (issue #360 split the loop tests into `loop-1.test.ts` to
  `loop-7.test.ts`; `claimedPayloads` in `test/helpers/loop-harness.ts`
  returns the `issue.claimed` payloads the event index holds for an issue):
  - AC-1's three cases, each asserting `claimedPayloads` is `[{}]`: the start
    step's claim in `loop-1.test.ts` ("writes a new claim with no slot
    field"), the paused-issue resume in `loop-2.test.ts` ("resumes a paused
    issue into a claim with no slot field") and the blocked-record reclaim in
    `loop-6.test.ts` ("a blocked issue holds no slot, ...").
  - `loop-1.test.ts`, spec 096's stale-claim tests ("releases a stale claim
    whose issue lost in-progress on GitHub" and "records nothing for a stale
    claim already closed by an earlier release"): they record `issue.claimed`
    through `recordEvent`, which AC-2 makes throw for `{ slot: 1 }`, so they
    record `{}` and their expected rows carry `{}`.
  - `tools/scheduler/test/schema.test.ts` (the `event` schema) and
    `events.test.ts` (`recordEvent` throws and writes nothing): AC-2.
  - `tools/scheduler/test/events.test.ts`: AC-3, a line with `{ "slot": 1 }`
    written directly to a monthly file, then `openIndex` and a query.
  - `tools/scheduler/test/events.test.ts` (which already loads the fixture):
    AC-5's grep assertion; the fixture itself is unchanged.
```

Spec 095 is not a sensitive path (`agents/sensitive-paths.txt` lists specs
001 and 006 only), so the ordinary review applies to the implementation
PR. The spec PR itself adds this file and lists it under `## Children` in
`docs/delivery-system-design.md`, which is a sensitive path, so the spec PR
gets the security review as spec 006 AC-9 says. This spec plans no change
to the charter, to a protected maintainer decision, to the sensitive-path
list, to the security review criteria or instructions, or to what decides
that a sensitive diff gets the security review, that both reviews must
approve, or that a sensitive path must be listed in the spec.

## 5. Verification

- `pnpm test` from the repository root passes (AC-6).
- `git diff main --stat` lists only
  `specs/095-issue-claimed-event-drops-slot/spec.md`, and the diff's hunks
  fall within lines 57 to 58, 83 to 99 and 136 to 144 of `main` (AC-5).
- Reading checks, on spec 095:
  `grep -c "loop\.test\.ts" specs/095-issue-claimed-event-drops-slot/spec.md` prints 0 (AC-1);
  `grep -c "events/claimed.ts" ...` and `grep -c "reflection/input.ts" ...`
  each print 1 or more (AC-2);
  `grep -c "agents/metrics/" ...` prints 1 or more and
  `grep -c "every hit is the" ...` prints 0 (AC-3);
  `grep -c "before its earlier" ...` prints 0 and
  `grep -c "after spec 096's mark" ...` prints 1 (AC-4).

## 6. Open decisions

None.
