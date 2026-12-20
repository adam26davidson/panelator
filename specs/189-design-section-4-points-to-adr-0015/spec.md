# 189. Design section 4 points to ADR 0015, the maintainer's two kinds of failure

Status: written 2026-12-09 for issue #395; a spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks no text. Its implementation PR adds one paragraph of one sentence
to `docs/delivery-system-design.md` section 4, after the "Bounds still
apply" paragraph (section 4 gives the text). This is the pointer that
[ADR 0015](../../docs/decisions/0015-host-outage-pauses-scheduler.md)'s
header and
[spec 100](../100-host-outage-pauses-scheduler/spec.md) section 5 ask for.
Spec 100's own PR could not add it. Spec 100 is built (issue #251 closed).
Class: tooling. Domain: backend *(agent's call, as in specs 157, 174 and
188: the work is text in one document; it changes no code, test, schema
or prompt)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the "Bounds still apply" paragraph, the text the pointer
follows) and section 10 ("Small work skips layers": a tooling spec hangs
directly off a top design);
[ADR 0015](../../docs/decisions/0015-host-outage-pauses-scheduler.md)
(the maintainer's direction of 2026-11-17, recorded in issue #251, and
its header: "design section 4 should gain a one-sentence pointer to this
ADR in a reviewed PR");
[spec 100](../100-host-outage-pauses-scheduler/spec.md) section 5 ("a
finding asks for the one-sentence pointer in section 4");
`agents/profiles/security/review-criteria.md` criterion 7 (an unmarked
statement in the delivery design is the maintainer's, and adding one
needs a verified answer; a statement marked *(author's call)* is not
protected).

## 1. Goal

An agent reading design section 4 should learn that the bounds count only
an issue's own failures, and where that rule is recorded. Today the
section reads as if every failure spends the bounds. ADR 0015 records the
maintainer's direction: a host that cannot work pauses the scheduler, and
only an issue's own failures spend its bounds. Spec 100 built that
direction. But `grep -n 0015 docs/delivery-system-design.md` finds only
spec 100's entry under `## Children` (line 580), and nothing in section 4.

### Why the implementation PR carries it

The spec PR cannot carry the sentence. The spec-scope gate
(`tools/scheduler/src/gates/spec-scope.ts:40-45`) allows a top design in
full only when the spec records a maintainer's product answer. Design
section 10 has a product answer reach a top design through a reviewed
spec PR that cites the logged answer, and the direction of issue #251 is
not in the question log. The implementation PR can carry it.
`gates/scope.ts` allows any file the plan lists. It also requires a
sensitive path to be listed in this spec, and section 4 lists
`docs/delivery-system-design.md`. The file is sensitive, so the PR gets
the security review as well as the ordinary review (spec 006 AC-9).

### Why the sentence is marked *(author's call)* *(agent's call)*

Security criterion 7 protects every statement of the delivery design that
is not marked *(author's call)*. Changing, removing or adding one is a
finding unless the PR cites a verified maintainer answer. No question id
exists for the direction of 2026-11-17, so an unmarked sentence would be a
new protected statement that no PR can cite an answer for. The pointer
also decides nothing. The decision it points to is already on `main`: ADR
0015 is accepted, names the maintainer as the one who decided, and spec
100 built it. What this spec adds is the pointer: where it sits and how it
words the ADR. That is the agent's call, and the mark says so. The mark's
own words keep the decision with the maintainer: "this pointer; the
direction it points to is the maintainer's, recorded in ADR 0015". So the
mark does not relabel the maintainer's direction as the author's. The
sentence repeats the ADR's title, so it cannot drift from what the ADR
says.

The pointer is a paragraph of its own, after "Bounds still apply". That
paragraph is unmarked and protected, and it stays byte for byte as on
`main`. The pointer narrows nothing in it: the bounds still apply, are
still counted per issue, and are still chain configuration. ADR 0015
already says which failures count. Its "Amends:" line names the reading
of section 4 that it makes the maintainer's.

## 2. Out of scope

- A new case in the spec-scope gate for a maintainer direction recorded in
  an ADR. The issue leaves this to the spec stage's judgement, and the
  answer is no. Review criterion 7 and security criteria 5 and 9 count
  that gate's top-design rule as part of how the protected decisions are
  enforced. Letting a spec PR edit a top design on the strength of an ADR,
  with no verified answer, would weaken that enforcement. Only a verified
  maintainer answer can ask for that. This spec shows that the
  implementation-PR route already delivers such a pointer, with the
  security review. No file under `tools/`, `agents/`, `schemas/` or
  `.github/` is touched.
- Any other text of the delivery design. That includes the "Bounds still
  apply" paragraph, the section 4 table and the rest of section 4. The
  `## Children` section is touched only by this spec PR, which lists this
  spec there.
- ADR 0015 and spec 100. ADR 0015's header asks for the pointer in the
  future tense, and spec 100 section 5 records what its own PR did. Both
  stay as records of when they were written, and neither gets a mark. This
  spec amends no criterion of either.
- `docs/charter.md`, `docs/product-spec.md` and `docs/design-tree.md` are
  not touched.

## 3. Acceptance criteria

The "Given" states are the files on the implementation PR's branch, read
as text. The "then" clauses are checked by reading them, and by
`pnpm test` where the criterion says so.

- AC-1. **Section 4 points to ADR 0015.** Given
  `docs/delivery-system-design.md`, when an agent reads section 4 ("The
  chain with no human stops"), then a paragraph comes right after the
  "Bounds still apply" paragraph and before `## 5.`. It is the one sentence
  of section 4 below, with its *(author's call)* mark. It links to
  `decisions/0015-host-outage-pauses-scheduler.md` and names the
  maintainer's direction of 2026-11-17. It says that a host that cannot
  work pauses the scheduler and that only an issue's own failures spend
  its bounds.
- AC-2. **The mark keeps the decision with the maintainer.** Given the
  same paragraph, when an agent reads its mark, then the mark claims only
  the pointer as the author's call, and it says that the direction is the
  maintainer's and recorded in ADR 0015.
- AC-3. **Nothing else in the design changes.** Given the implementation
  PR's diff, then it touches only `docs/delivery-system-design.md`. The
  diff adds lines only, with no line removed or changed. All of the added
  lines are between the "Bounds still apply" paragraph (lines 130 to 132
  of `main` at 8521a0d) and the `## 5. The charter and self-modification`
  heading. The "Bounds still apply" paragraph reads as on `main`.
- AC-4. **The test suite still passes.** Given the change, when
  `pnpm test` runs from the repository root, then it passes. The
  design-tree check and the spec-present gate still accept the delivery
  design and spec 189.

## 4. Interfaces and files

No code, test, schema, workflow or prompt changes. The implementation PR
edits exactly one file, `docs/delivery-system-design.md`. After line 132
of `main` at 8521a0d ("not something a prompt can change."), it inserts
one blank line and the paragraph below, so a blank line still separates
the new paragraph from `## 5. The charter and self-modification`:

```
Which failures spend these bounds is the maintainer's direction of
2026-11-17, recorded in
[ADR 0015](decisions/0015-host-outage-pauses-scheduler.md): a host that
cannot work pauses the scheduler; only an issue's own failures spend its
bounds. *(author's call: this pointer; the direction it points to is the
maintainer's, recorded in ADR 0015)*
```

The link is relative to `docs/`, where the design lives, so it resolves to
`docs/decisions/0015-host-outage-pauses-scheduler.md`.

`docs/delivery-system-design.md` is a sensitive path
(`agents/sensitive-paths.txt`), listed here as `gates/scope.ts` requires.
So the implementation PR gets the security review as well as the ordinary
review (spec 006 AC-9). The spec PR itself adds this file and lists it
under `## Children` in the same design, so the spec PR gets the security
review too.

This spec plans no change to:

- the charter;
- a protected maintainer decision: the new sentence is marked
  *(author's call)* and the protected paragraph before it is unchanged
  (section 1);
- the sensitive-path list;
- the security review criteria or instructions;
- what decides that a sensitive diff gets the security review, that both
  reviews must approve, or that a sensitive path must be listed in the
  spec. The spec-scope gate is left as it is (section 2).

## 5. Verification

> Amended by [354-verification-results-match-the-completed-tree](../354-verification-results-match-the-completed-tree/spec.md) AC-4: the AC-1 reading checks are section-local and wrapping-independent, and the filename search does not match spec 100's Children bullet.

- `pnpm test` from the repository root passes (AC-4). This is a
  documentation-only diff, so the implementation PR runs `pnpm test:docs`
  as `AGENTS.md` says, and CI's required `test` check runs the whole suite.
- `git diff origin/main --stat` lists only `docs/delivery-system-design.md`.
  `git diff origin/main --numstat` shows 0 deleted lines (AC-3).
- Reading checks, where `D` stands for `docs/delivery-system-design.md`:
  - AC-1: by reading, the review finds the link to
    `decisions/0015-host-outage-pauses-scheduler.md` in `D` after the
    "Bounds still apply" paragraph and before the `## 5.` heading. No filename
    search is expected to find spec 100's entry: spec 100's `## Children`
    bullet mentions ADR 0015 but does not contain
    `0015-host-outage-pauses-scheduler`.
  - AC-1: by reading, the review finds the sentence's "only an issue's own
    failures spend its bounds" once within section 4, treating whitespace and
    line wrapping as immaterial. The count is not taken over the whole of `D`,
    because this spec's own `## Children` bullet repeats the phrase outside
    section 4.
  - AC-2: `grep -c "author's call: this pointer; the direction it points to" D`
    prints 1.
  - AC-3: `grep -c "not something a prompt can change.$" D` prints 1, and
    the three lines of the "Bounds still apply" paragraph are unchanged in
    the diff.
- The link resolves: `test -f docs/decisions/0015-host-outage-pauses-scheduler.md`
  succeeds.

## 6. Open decisions

None.
