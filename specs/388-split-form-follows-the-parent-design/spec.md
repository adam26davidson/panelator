# 388. A split takes the form its parent design gives: a sub-design, or sibling bullets

Status: written 2026-12-23 from the delivery-system design for issue #967; no
maintainer decision is recorded or changed. Amends
[spec 031](../031-design-files-children/spec.md) AC-9 and
[spec 209](../209-split-child-done-with-its-design/spec.md) AC-4 (the spec
stage's split instructions; both specs are built, issues #41 and #460 closed,
so the marks are plain). The spec PR also corrects one sentence of
`docs/designs/product-v0-build.md` section 4, as section 1 explains.
Class: tooling
Domain: backend
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 11 (designs split into sub-designs or specs);
[ADR 0016](../../docs/decisions/0016-product-breakdown-is-one-ordered-design.md)
(a child of the v0 build design is split into sibling bullets);
[docs/designs/product-v0-build.md](../../docs/designs/product-v0-build.md)
section 4; [spec 031](../031-design-files-children/spec.md) AC-9 (the split
and its gate); [spec 209](../209-split-child-done-with-its-design/spec.md)
AC-1 and AC-4 (a split child is done with its sub-design's children);
[spec 212](../212-sibling-after-follows-the-file-bullet/spec.md) (an `after:`
that names no sibling fails the design-tree check).

## 1. Goal

> Amended by [463-split-design-is-the-one-that-gained-children](../463-split-design-is-the-one-that-gained-children/spec.md) AC-1: the split gate and the scope gate read the split from the design whose `## Children` gained at least two entries, not from the first design in the diff that lists two; both forms still pass, and a split whose diff has no such design is refused.

The spec stage's prompt describes one way to split an issue that needs
several specs: write a sub-design under `docs/designs/` and list it in the
parent's `## Children`. `docs/designs/product-v0-build.md` section 4 and ADR
0016 ask for another way for that design's children: the spec PR replaces the
child's bullet with several sibling planned bullets in the same design, and
writes no sub-design. The prompt does not mention that form. Three splits
have taken it (the `README.md` files of specs 211, 226 and 246), each because
its issue or its run's own reading of the design said so. About 60 planned
children of that design are open issues, and a spec stage that splits one by
following its prompt writes the form the design rules out.

After this spec the prompt gives both forms and says how to choose: **the
parent design says which form its children take.** The form is nested unless
the parent is a file under `docs/designs/` whose own text rules a nested
sub-design out for its children; then it is flat. The spec review checks the
choice, and `specs/README.md` names both forms.

**What the scheduler accepts today** *(read on `main` for this spec; no
source changes)*:

- **The split gate.** After a spec PR merges, `specGateOnMain` in
  `tools/scheduler/src/chain/driver.ts` reports a split when the spec's
  directory holds a `README.md` on `main` and the merged diff holds a file
  under `docs/designs/` ending in `.md` whose `## Children` has at least two
  entries; `specMerged` in `tools/scheduler/src/chain/machine.ts` then closes
  the issue and ends the chain `done`. The flat form meets this: its diff
  changes the parent design, which lies under `docs/designs/` and holds at
  least two entries. The gate does not look for a new file, so it needs no
  change. It does not see a changed top design, which is why the flat form
  exists only for a parent under `docs/designs/` (AC-1).
- **The scope gate.** Before the merge, `splitParent` in the same file takes
  the `Parent:` of the first such design in the diff as the split's parent.
  In the flat form that is the parent design's own parent, which is a design,
  so the gate's parent check passes; `docs/designs/` and the spec's directory
  are allowed in full. No change.
- **The design-tree check.** `checkDesignTree` reads designs and `spec.md`
  files only, so a spec directory with a `README.md` and no `spec.md` is
  invisible to it, and the planned bullets a flat split leaves are ordinary
  planned bullets. A sibling `after:` that still names the replaced bullet
  (by slug or by spec path) fails with "names no sibling" (spec 212). No
  change.
- **Done.** A planned bullet that records an issue is judged by that issue
  (`childJudge` in `tools/scheduler/src/children/done.ts`). A new bullet that
  recorded the split issue's number would be judged done when the split
  closes that issue, and would never be filed. So the flat form's bullets
  must not record it (AC-2).

**Why the choice is the design's text, and not a field the check reads**
*(agent's call)*. The rule belongs to the design that orders its children,
and the spec stage reads its parent design before it writes anything. The
spec review judges a spec PR against its parent under criterion 1 ("nothing
the parent rules out"), and AC-4 makes the split's form explicit in criterion
8. A machine-read declaration would add syntax to every design and code to
the check for one design's rule. What a wrong choice costs is also smaller
than ADR 0016 feared: since spec 209 a sibling that waits on a nested
sub-design stays blocked until every child of the sub-design is done. What a
nested split under the v0 build design still loses is order: `after:` names
siblings only, so a child of the nested design cannot wait on a child of the
v0 build design, and a child of the v0 build design can wait only on the
whole nested design.

**The sentence corrected in the v0 build design.** Section 4 of
`docs/designs/product-v0-build.md` gave as the reason for its rule that a
nested design's issue closes when the design merges and releases every
waiting sibling. Spec 209 ended that on 2026-12-10. The prompt's nested form
says, correctly, that such siblings stay blocked, so a spec stage reading
both would find them in conflict. The spec PR rewrites that reason to the one
that still holds (the `after:` reach, ADR 0016's first fact) and leaves the
rule, an agent's call recorded by ADR 0016, as it is.

## 2. Out of scope

- Any change under tools/scheduler/src/: the split gate, the scope gate, the
  design-tree check and the children scan stay as they are.
- Whether the v0 build design should keep its flat rule now that spec 209
  keeps waiting siblings blocked. ADR 0016 stands.
- A flat split for a child of a top design. The split gate does not see a
  changed top design; such a child splits nested, as today.
- What the spec review makes of a split's missing `spec.md` under criterion
  3, and the form of the `README.md` pointer beyond what AC-2 asks.
- The existing splits (specs 012, 105, 211, 213, 226, 246, 277, 377): none is
  rewritten.

## 3. Acceptance criteria

- AC-1. **The prompt gives two forms and says who chooses.** Given the
  paragraph "A split." of `agents/stages/spec.md`, when the implementation
  merges, then it says, before either form: a split takes one of two forms;
  the parent design (the design the spec would name on its `Parent:` line)
  says which; the run reads what the parent says about a child that is
  larger than one chain before it writes either; the form is nested unless
  the parent is a file under `docs/designs/` whose own text rules a nested
  sub-design out for its children, as section 4 of
  `docs/designs/product-v0-build.md` does, and then it is flat; a child of a
  top design always splits nested. It says what both forms share: all in the
  one spec PR; a `README.md` and no `spec.md` in the spec's directory (the
  path of the issue's `Spec:` line); an ADR under `docs/decisions/` when the
  split is itself a decision, with the existing clause on the reserved ADR
  number and its `{{adr_number}}` placeholder unchanged; and, as today's last
  sentence, that when the PR merges the scheduler files the children and
  closes this issue, and the work continues in the children's issues. The
  heading `**A split.**` stays, once.
- AC-2. **The flat form.** Given the same paragraph, then under the flat form
  it says, each as an instruction:
  1. write no sub-design;
  2. in the parent design's `## Children`, replace this issue's bullet (a
     planned bullet, or the file bullet of a spec the split withdraws, whose
     `spec.md` the PR deletes) with at least two planned bullets, its
     siblings; when the issue came from no bullet of that design, add them;
  3. each new bullet has its `title:` and `brief:` and its own `after:`; a
     new bullet that needs what the replaced bullet waited on repeats that
     `after:`, and a bullet without one is filed unblocked;
  4. no new bullet records this issue's number, because this issue closes
     when the PR merges and a bullet that records a closed issue is judged
     done and is not filed;
  5. in the same PR, every sibling `after:` that names the split child, by
     its slug or by its spec's path, is rewritten to the slugs of the new
     bullets that sibling waits on, all of them when it waited on the whole;
     the design-tree check fails while one still names the replaced bullet;
  6. the rest of the parent design is brought in line where it names the
     child (a table of the breakdown, a section of rules);
  7. the `README.md` names the parent design and the new bullets' slugs;
  8. siblings then wait on the new children's own issues.
- AC-3. **The nested form keeps what it says.** Given the same paragraph,
  then under the nested form it still says everything spec 031 AC-9 and spec
  209 AC-4 ask: the sub-design under `docs/designs/` with at least two
  planned children; the `README.md` pointing to it; the file bullet
  `` - `docs/designs/<slug>.md` (issue #<n>) `` in the parent's `## Children`,
  keeping this issue's number and replacing the planned bullet when the issue
  came from one; every sibling `after:` that names the split child rewritten
  to the sub-design's path in the same PR; and that such siblings stay
  blocked until every child of the sub-design is done, because the scheduler
  judges a split child by its sub-design's children and the issue number on
  the bullet links them. These sentences keep their present wording, moved
  under the nested form where needed. No other paragraph of the prompt
  changes.
- AC-4. **The review checks the form.** Given
  `agents/profiles/spec/review-criteria.md`, when the implementation merges,
  then criterion 8 ends with this addition and is otherwise unchanged, and no
  other criterion changes or is renumbered: a split (a `README.md` and no
  `spec.md` in the spec's directory) takes the form its parent design gives.
  Where the parent is a file under `docs/designs/` whose text rules a nested
  sub-design out for its children, the PR writes sibling planned bullets in
  that parent and no sub-design, none of them recording the split issue's
  number, and each sibling `after:` that named the split child names the new
  bullets it waits on. Otherwise the PR lists a sub-design in the parent with
  `(issue #<n>)`. The other form is a finding under this criterion.
- AC-5. **`specs/README.md` names both forms.** Given the sentence of
  `specs/README.md` that begins "A spec split into a sub-design", when the
  implementation merges, then it says that a spec split into several keeps
  its directory with a `README.md` pointer and no `spec.md`, so its number is
  not reused, and that the split is a sub-design or, where the parent design
  rules a nested sub-design out for its children, sibling planned bullets in
  that parent (spec 388). Nothing else in that file changes.
- AC-6. **A test pins the three texts.** Given
  `tools/scheduler/test/stages.test.ts`, when `pnpm test` runs, then one test
  named for spec 388 asserts, on the texts with runs of whitespace collapsed
  to one space:
  - the split paragraph of the spec prompt (from `**A split.**` to the next
    bold paragraph heading) contains each of: `A split takes one of two
    forms`; `rules a nested sub-design out for its children`;
    `` `docs/designs/product-v0-build.md` ``; `Write no sub-design`;
    `No new bullet records this issue's number`; `to the slugs of the new
    bullets`; `keeping this issue's number`; ``rewrite every sibling `after:`
    that names the split child to the sub-design's path``; `stay blocked
    until every child of the sub-design is done`;
  - the prompt holds `**A split.**` exactly once;
  - the review criteria contain `takes the form its parent design gives` and
    `The other form is a finding under this criterion`;
  - `specs/README.md` contains `sibling planned bullets in that parent`.
  The implementation writes the three texts so that they hold these phrases
  word for word.
- AC-7. **A test pins that the chain accepts a flat split.** Given the tests
  of the split in `tools/scheduler/test/driver-1.test.ts` (those that merge a
  spec PR holding `specs/011-split/README.md` and an added design), when
  `pnpm test` runs, then one more test there, named for spec 388, covers the
  flat form: `main` holds a design under `docs/designs/` with planned
  children, one of them the issue's; the spec PR changes that design,
  replacing the issue's bullet with two planned bullets, adds the `README.md`
  in the spec's directory, and adds no design and no `spec.md`. The test
  asserts what the existing split test asserts for the nested form: the spec
  PR passes the spec-track scope, merges, and the chain closes the issue and
  ends `done`, with the close comment naming the changed design. The test
  passes without any change under tools/scheduler/src/; if it does not, the
  implementation stops and reports it, since this spec plans no source
  change.
- AC-8. **Nothing else changes.** Given the implementation PR, then its diff
  holds only the five files of section 4.

## 4. Interfaces and files

This list is the implementation's file scope. The agents directory and the
scheduler's directory are sensitive paths, so the security review runs on the
implementation PR.

- `agents/stages/spec.md`: the paragraph "A split." (AC-1 to AC-3).
- `agents/profiles/spec/review-criteria.md`: criterion 8 (AC-4).
- `specs/README.md`: the sentence on a split spec's directory (AC-5).
- `tools/scheduler/test/stages.test.ts`: the new test of AC-6. The existing
  test for spec 212 there cuts the breakdown paragraph at the heading of the
  split paragraph, which AC-1 keeps, and needs no change.
- `tools/scheduler/test/driver-1.test.ts`: the new test of AC-7.

The scheduler's sources are read for this spec and not changed. No other
test asserts the wording of the split paragraph, of criterion 8 or of the
README sentence: the searches for the paragraph's phrases, for spec 031 AC-9
and for spec 209 AC-4 in the test files found only the tests of the chain's
behaviour, which stays.

## 5. Verification

- `pnpm test`, carried by CI's required `test` check on the implementation
  PR: the tests of AC-6 and AC-7 pass with the rest of the suite.
- The implement stage runs the AC-6 test on `main`'s texts before its change
  and reports that it fails there (the prompt lacks the flat form). That
  report is a claim; AC-6's assertions are what hold the criterion.
- The review, by reading the pull request's head and the diff it is handed:
  the split paragraph says each numbered instruction of AC-2 and keeps the
  nested sentences of AC-3; criterion 8's earlier text and every other
  criterion are unchanged (AC-4); the list of changed files is the five files
  of section 4 (AC-8).
- This spec PR, by its own review: `pnpm test:docs` passes with the marks on
  specs 031 and 209, the bullet in the parent's `## Children` and the
  corrected sentence of the v0 build design.

## 6. Open decisions

None.
