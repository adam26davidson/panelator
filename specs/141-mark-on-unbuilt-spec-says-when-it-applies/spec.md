# 141. A mark on a spec not yet built says when it applies

Status: written 2026-12-06 from the delivery-system design for issue #292;
specs derived from that design need no maintainer approval (design section 11).
Marks [039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
AC-5, AC-6 and AC-9 (amended: the mark gains a third form, for a spec not
yet built whose amended text the new spec's own build carries out).
Leaves the two marks of
[022-delivery-aws-account](../022-delivery-aws-account/spec.md) AC-6 and AC-7
as they are (section 1).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design; "Decisions sit where they belong": lower designs and specs are
agent territory) and section 4 (agents resolve their own blockers);
[ADR 0009](../../docs/decisions/0009-spec-pr-marks-superseded-text.md)
(the spec PR marks the earlier text in place);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
AC-5 (the two mark forms; the mark names where the new spec "says what
applies"), AC-6 (the spec stage is told) and AC-9 (`specs/README.md` states
the convention);
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
section 1 and AC-5 and AC-6 (the case the issue found);
[130-widget-abi-declared-memory-maximum](../130-widget-abi-declared-memory-maximum/spec.md)
AC-6 (the other case: a mark on a spec not yet built that the marked spec's
own build carries out).

## 1. Goal

A plan or implement stage building a spec that carries a mark from a later
spec can tell, from the mark alone, whether the marked text is to be built as
amended now or left to the later spec's own build; so it neither reports a
spec gap nor builds part of the later spec early and out of order.

### What is wrong

Spec 039 AC-5 gives a mark two forms, and the mark says the new spec's
criterion is "what applies". That reads right when the marked spec is already
built: the amendment is a change to come, and the reader of the marked spec is
looking at what exists. It reads wrong when the marked spec is not yet built
and the amended text is something only the new spec's own build provides.
Spec 068 marked spec 022 AC-6 (a reservation's optional `scale` descriptor)
and AC-7 (the funds notification's one `maintainer.contact` event written by
the notifier's recorder from the notification's `contact` field) while issue
#37, which builds spec 022, was open; spec 068's build itself waited on #37.
A plan stage on #37 reading those marks as what applies would have had to
build part of spec 068 before spec 030's notifier and spec 068 existed, or
return a spec gap.

The opposite case is also on `main` and is right as it is: spec 130 marks
spec 128 AC-2, AC-4 and AC-14 while issue #431, which builds spec 128, is
open, and spec 130 AC-6 says that when spec 128 is not yet built its
implementation "arrives following spec 128 as marked". There the marked
spec's own build is meant to build the amended text, and the plain mark says
so. The two cases need two readings, and today the mark cannot tell them
apart.

### The fix

- A third reading of the mark, written only on a spec not yet built when the
  amended text is carried out by the new spec's own build: the link and
  `AC-k` are followed by `, applying once NNN is built` (AC-1). A plan or
  implement stage building the marked spec builds the text after such a mark
  as written and leaves the mark's clause to spec NNN (AC-1, AC-4).
- The spec review's criterion 5, the spec stage's prompt and
  `specs/README.md` carry the rule (AC-2, AC-3, AC-4); a stages test pins it
  (AC-5).
- Spec 039 AC-5, AC-6 and AC-9 are marked as amended by this spec (AC-6).

### The case the issue named, today

Since the issue was filed both specs have been built: spec 022 by PR #365
(issue #37, closed 2026-11-20) and spec 068 by PRs #468 and #491 (issue #130,
closed). The two marks on spec 022 now say what applies on `main`
(`tools/scheduler/src/aws/ledger.ts` carries the `scale` descriptor and the
notification's `contact` field), so they are correct as plain marks and this
spec leaves them unchanged *(agent's call: rewording them to the form of
AC-1 would describe a build order that has already happened, and the form
is for a spec not yet built when it is marked)*. No other mark on `main` is
of the issue's kind: the only marks on a spec whose issue is open are spec
130's on spec 128, which are the other case (read 2026-12-06 from the open
issues' `Spec:` lines at abd1557).

## 2. Out of scope

- The spec-scope gate (`tools/scheduler/src/gates/spec-scope.ts`) and the
  implement-track scope gate: unchanged. The gate checks paths, not the mark's
  words; the mark is checked by the spec review, as spec 039 AC-5 says.
- The marks already on `main`, including spec 022's two and spec 130's three
  on spec 128: unchanged (section 1).
- Removing the clause `, applying once NNN is built` after spec NNN is built:
  nobody does. The clause is then true as written, and the earlier text and
  its mark stay as the record (spec 039, ADR 0009).
- A build order between issues: a mark of AC-1 does not block, wait or label
  any issue. Spec NNN's own sections say what its build waits for, as spec
  068 section 1 did.
- Marks in documents that are not specs, and the `(maintainer answer, question
  #<id>)` mark: unchanged.
- The security review criteria and instructions, `agents/sensitive-paths.txt`,
  `isSensitive`, `pickProfile`, `securityPass` and `docs/charter.md`:
  unchanged.

## 3. Acceptance criteria

In this section the *new spec* is the spec a spec PR is for, the *marked
spec* is the earlier spec whose `spec.md` it marks, and `NNN` is the new
spec's three-digit number. The marked spec is *not yet built* when the issue
that builds it (the issue whose `Spec:` line names it, or the issue its status
line says it was written for) is open when the mark is written.

- AC-1. **The third reading.** Given a spec PR that marks a unit of a spec
  not yet built, and the amended or superseded text is to be carried out by
  the new spec's own implementation (not by the marked spec's), then the mark
  reads
  `Amended by [NNN-slug](../NNN-slug/spec.md) AC-k, applying once NNN is built: <one clause>.`
  or
  `Superseded by [NNN-slug](../NNN-slug/spec.md) AC-k, applying once NNN is built:`,
  placed and followed by the unchanged earlier text as spec 039 AC-5 says,
  and the new spec's status line says the marked spec is not yet built. Given
  the marked spec is built, or not yet built but its own build is to carry out
  the amended text (spec 130's case on spec 128), then the mark is one of spec
  039 AC-5's two forms, without the clause, and in the second case the new
  spec says in its own text that the marked spec's build carries it out, as
  spec 130 AC-6 does. A plan or implement stage building the marked spec
  builds the text after a mark that carries the clause as written, and builds
  the text after a mark without it as the mark says.
- AC-2. **The spec review checks it.** Given
  `agents/profiles/spec/review-criteria.md` criterion 5, then after the two
  forms it adds: on a spec not yet built (its building issue still open) whose
  amended text the new spec's own build carries out, the mark reads
  `..., applying once NNN is built:` after `AC-k` (AC-1's two forms written
  out); and a mark on such a spec without the clause, where the new spec's
  text shows its own build provides the amended text, is a finding under the
  criterion, as is the clause on a spec already built. Everything else in
  criterion 5 is unchanged.
- AC-3. **The spec stage is told.** Given `agents/stages/spec.md`, then its
  "Marking superseded text" paragraph gains AC-1's rule: when the marked spec
  is not yet built (its building issue is open) and the new spec's own build
  carries out the amended text, the mark carries `, applying once NNN is
  built` after `AC-k` (both forms written out), and the status line says the
  marked spec is not yet built; when the marked spec's own build is to carry
  out the amendment, the plain mark, with the new spec saying so in its text.
  The paragraph's other sentences are unchanged.
- AC-4. **`specs/README.md` states it.** Given the convention paragraph of
  `specs/README.md` (spec 039 AC-9), then one added sentence or two say that a
  mark on a spec not yet built, whose amendment the new spec's own build
  carries out, adds `, applying once NNN is built` after `AC-k`, and that the
  marked spec's build builds the text after such a mark as written, leaving
  the clause to spec NNN.
- AC-5. **A test pins it.** Given `tools/scheduler/test/stages.test.ts`, then
  one test asserts that `agents/stages/spec.md`,
  `agents/profiles/spec/review-criteria.md` and `specs/README.md` each contain
  the phrase `applying once NNN is built`; the test fails before AC-2 to AC-4
  are written and passes after.
- AC-6. **Spec 039 is marked.** Given
  `specs/039-spec-pr-marks-superseded-text/spec.md`, then AC-5, AC-6 and AC-9
  each start, after `AC-n.` and before the bold title, with
  `Amended by [141-mark-on-unbuilt-spec-says-when-it-applies](../141-mark-on-unbuilt-spec-says-when-it-applies/spec.md) AC-1: <one clause>.`
  (this spec PR writes them), and nothing else in that file changes.
- AC-7. **Nothing else changes.** Given the implementation PR's diff, then it
  touches only the files of section 4; no code under
  `tools/scheduler/src/` changes; spec 022, spec 068, spec 128 and spec 130
  are unchanged; no text marked `(maintainer answer, question #<id>)` is
  changed; and `pnpm test` from the repository root passes.

## 4. Interfaces and files

The implementation PR edits exactly these files:

- `agents/profiles/spec/review-criteria.md`: criterion 5 (AC-2).
- `agents/stages/spec.md`: the "Marking superseded text" paragraph (AC-3).
- `specs/README.md`: the convention paragraph (AC-4).
- `tools/scheduler/test/stages.test.ts`: the pin of AC-5, beside the other
  phrase pins in its `describe` block.

The spec PR itself adds this file, writes the three marks of AC-6 in
`specs/039-spec-pr-marks-superseded-text/spec.md`, and lists this spec under
`## Children` in `docs/delivery-system-design.md`.

Sensitive paths this spec lists, so the implement-track scope gate accepts the
diff and the security review runs (spec 006 AC-9): `agents/` and
`tools/scheduler/`. The change adds words to a review criterion and a stage
prompt and one test; it removes no check, does not change the sensitive-path
list, the security criteria or instructions, or what routes a sensitive diff
to the security review (AC-7).

Suggested wording for the sentence added to `specs/README.md` (the
implementer may tighten it, keeping AC-4's content):

> When the marked spec is not yet built (its issue is still open) and the
> amendment is something the new spec's own build provides, the mark adds
> `, applying once NNN is built` after `AC-k`, where `NNN` is the new spec's
> number: the marked spec's build builds the text after such a mark as
> written and leaves the mark's clause to spec NNN. A plain mark on a spec not
> yet built means its own build carries out the amendment.

## 5. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass in the worktree (AC-5, AC-7).
- The new `stages.test.ts` case fails on `main` before the change and passes
  after it (AC-5).
- `git diff main --stat` lists only the files of section 4 (AC-7).
- Reading check: `grep -c "applying once NNN is built" agents/stages/spec.md agents/profiles/spec/review-criteria.md specs/README.md`
  prints at least 1 for each file (AC-2 to AC-4).
- Reading check (spec PR): `grep -c "Amended by \[141-" specs/039-spec-pr-marks-superseded-text/spec.md`
  prints 3, and `git diff main -- specs/039-spec-pr-marks-superseded-text/spec.md`
  shows only added text after `AC-5.`, `AC-6.` and `AC-9.` (AC-6).

## 6. Open decisions

None.
