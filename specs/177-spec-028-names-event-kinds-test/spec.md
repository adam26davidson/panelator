# 177. Spec 028 section 5 names the file that holds spec 026 AC-2's not-yet-produced constant

Status: written 2026-12-07 from the delivery-system design for issue #382;
specs derived from that design need no maintainer approval (design section 11).
It marks no text: its implementation PR corrects one line of
[spec 028](../028-reflection-agents/spec.md) section 5 directly, as section 4
gives it, the convention of specs 047 and 087 for a wrong pointer with nothing
to preserve.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 6.2 (a reviewed PR for every change to repository
content); [026-event-store](../026-event-store/spec.md) AC-2 (every event kind
is recorded, the assertion whose not-yet-produced constant is meant);
[028-reflection-agents](../028-reflection-agents/spec.md) section 5 (the line
being corrected) and section 6 (the constant empty);
[047-spec-017-cites-stages-section](../047-spec-017-cites-stages-section/spec.md)
and [087-spec-041-schemas-not-a-sensitive-path](../087-spec-041-schemas-not-a-sensitive-path/spec.md)
(the convention this spec follows: a landed spec's wrong pointer is corrected
by a small tooling spec whose implementation PR edits the landed text);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
section 2 (an implementation PR may edit a spec its own spec lists).

## 1. Goal

An agent that reads spec 028 section 5 to find where spec 026 AC-2's
not-yet-produced constant lives is pointed at the file that holds it.

### What is wrong today

Spec 028 section 5, the `tools/scheduler/test/` bullet, lines 383 and 384 of
`specs/028-reflection-agents/spec.md` on `main`, reads:

> `tools/scheduler/test/e2e.test.ts`, the empty constant of spec 026 AC-2 in
> `tools/scheduler/test/events.test.ts`, the routes for issue creation, comments, closing,

`tools/scheduler/test/events.test.ts` has never held that constant. When spec
028 was written it was `NOT_YET_PRODUCED = ["metrics.snapshot",
"reflection.plan"]` in `tools/scheduler/test/e2e.test.ts`, inside the describe
block "every event kind is recorded across the recorded chains (spec 026
AC-2)". Spec 028's build (PR #379, issue #95, now closed) emptied it there.
PR #474 (issue #360) then split the slow scheduler test files: the describe
block and its constant moved to `tools/scheduler/test/e2e-event-kinds.test.ts`
(line 13, `const NOT_YET_PRODUCED: string[] = [];`), and
`tools/scheduler/test/e2e.test.ts` no longer exists. A grep for
`NOT_YET_PRODUCED` under `tools/scheduler/` finds only that file.

The scope gate was never affected, since section 5 also lists
`tools/scheduler/test/`; the line only misdirects a reader, as the #95 plan
stage found when it went looking for the constant in `events.test.ts`.

### The fix

One text correction, nothing else: on line 384 of spec 028,
`` `tools/scheduler/test/events.test.ts` `` becomes
`` `tools/scheduler/test/e2e-event-kinds.test.ts` ``, the file the constant is
in now. The rest of the line, and of the bullet, stays as it is.

## 2. Out of scope

- Any test or code change. The constant is already empty, as spec 028 section
  6 asks ("the every-kind assertion of spec 026 AC-2 with its not-yet-produced
  constant empty"); that bullet names no file and stays as it is. No file under
  `tools/`, `agents/`, `schemas/` or `.github/` is touched.
- A mark under spec 039 (`Amended by ...`) on spec 028. A mark keeps the
  earlier text as the record and points to the new reading; here the earlier
  text is a wrong file name with nothing to preserve, and the convention of
  specs 047 and 087 for a correction of this kind is a direct edit by the
  implementation PR.
- Spec 028 section 5's other mention of `tools/scheduler/test/e2e.test.ts`
  ("the recorded runs of section 6"), on line 383: it was the right file when
  spec 028 was built, and only issue #360's later split made it stale. The
  same holds for the other specs that name `tools/scheduler/test/e2e.test.ts`
  (about two dozen). Correcting the file names left behind by that split is a
  separate piece of work, recorded as a finding by this spec's stage, not
  done here.
- Every other line of spec 028, spec 026 and any other spec: unchanged.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

"Given" states are the files on the PR branch, read as text; "then" clauses
are checked by reading them and by `pnpm test` where it says so.

- AC-1. **Spec 028 names the file that holds the constant.** Given
  `specs/028-reflection-agents/spec.md`, when an agent reads the
  `tools/scheduler/test/` bullet of section 5, then the clause about the empty
  constant of spec 026 AC-2 names
  `tools/scheduler/test/e2e-event-kinds.test.ts`, and no line of the file
  contains `events.test.ts` preceded by `test/` (that is,
  `tools/scheduler/test/events.test.ts` is named nowhere in it).
- AC-2. **The named file holds the constant, empty.** Given
  `tools/scheduler/test/e2e-event-kinds.test.ts` on the PR branch, when an
  agent reads it, then it declares `NOT_YET_PRODUCED` as an empty array inside
  the describe block titled with "spec 026 AC-2", and no other file under
  `tools/scheduler/` contains `NOT_YET_PRODUCED`. This holds on `main` today;
  the implementation PR changes neither.
- AC-3. **Nothing else in spec 028 changes.** Given the implementation PR's
  diff of `specs/028-reflection-agents/spec.md`, then it changes one line, the
  one carrying `tools/scheduler/test/events.test.ts`, and on that line only
  the file name: every other line of the file is as it is on `main`, and no
  line is reflowed.
- AC-4. **No maintainer decision and no enforcement changes.** Given the
  implementation PR's diff, then it touches no file other than spec 028's
  `spec.md`: nothing under `docs/`, `tools/`, `agents/`, `.github/` or
  `schemas/`, no text marked `(maintainer answer, question #<id>)`, and no
  gate, bound or label rule of specs 001 and 006 (security criterion 5).
- AC-5. **The test suite still passes.** Given the change, when `pnpm test`
  runs from the repository root, then it passes: the spec-present gate and the
  design-tree check still accept spec 028 and this spec.

## 4. Interfaces and files

No code, schema, test or prompt changes. The implementation PR edits exactly
one file:

- `specs/028-reflection-agents/spec.md`, line 384 on `main` today (AC-1,
  AC-3). The line

  ```
    `tools/scheduler/test/events.test.ts`, the routes for issue creation, comments, closing,
  ```

  becomes

  ```
    `tools/scheduler/test/e2e-event-kinds.test.ts`, the routes for issue creation, comments, closing,
  ```

  The line before it, ending "the empty constant of spec 026 AC-2 in", is
  unchanged.

The spec PR itself adds
`specs/177-spec-028-names-event-kinds-test/spec.md` and lists it under
`## Children` in `docs/delivery-system-design.md`.

`specs/028-reflection-agents/spec.md` is not a sensitive path
(`agents/sensitive-paths.txt` lists specs 001 and 006 only), so the ordinary
review applies to the implementation PR. The spec PR edits the `## Children`
section of `docs/delivery-system-design.md`, which is a sensitive path, so the
security review runs on it as spec 006 AC-9 says. This spec plans no change
to the charter, to a protected maintainer decision, to the sensitive-path
list, to the security review criteria or instructions, or to what decides
that a sensitive diff gets the security review, that both reviews must
approve, or that a sensitive path must be listed in the spec.

## 5. Verification

- `pnpm test` from the repository root passes (AC-5).
- `git diff main --stat` lists `specs/028-reflection-agents/spec.md` and no
  other file, and `git diff main --numstat` shows `1	1` for it (AC-3, AC-4).
- Reading checks: after the change,
  `grep -c "test/events.test.ts" specs/028-reflection-agents/spec.md` prints 0
  and
  `grep -c "test/e2e-event-kinds.test.ts" specs/028-reflection-agents/spec.md`
  prints 1 (AC-1); `grep -rln NOT_YET_PRODUCED tools/scheduler` prints only
  `tools/scheduler/test/e2e-event-kinds.test.ts`, and
  `grep -n "const NOT_YET_PRODUCED" tools/scheduler/test/e2e-event-kinds.test.ts`
  prints `const NOT_YET_PRODUCED: string[] = [];` (AC-2).

## 6. Open decisions

None.
