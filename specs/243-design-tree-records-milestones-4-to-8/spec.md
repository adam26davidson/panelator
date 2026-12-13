# 243. The design tree records the maintainer's milestones 4 to 8

Status: written 2026-12-11 and completed 2026-12-13 for issue #970; a spec
derived from its parent design needs no maintainer approval (delivery-system
design section 11). The maintainer approved the entry of section 4, in a new
last section of the design tree, with "Option A" (maintainer answer, question
#7635194379).
The spec takes number 243 because the maintainer cleared the issue's stale
reservation of 226, a number that `specs/226-board-time/` took meanwhile
(maintainer answer, question #7659975238).
It marks no text. Its implementation PR adds one section with one entry
at the end of `docs/design-tree.md` (section 4 gives the text). The entry
records a decision the maintainer has already made. It adds no decision
and changes none.
Class: bug. Domain: backend *(agent's call, as in specs 157, 174, 188 and
189: the work is text in one document; it changes no code, test, schema
or prompt)*.
Parent: docs/product-spec.md
Derives from: [product spec](../../docs/product-spec.md) lines 3 to 5 (the
status line: "Every decision below has its question, alternatives and
rationale recorded in design-tree.md. Change a decision there first, then
here.") and section 12 (milestones 4 to 8 and the paragraph after them,
maintainer answer, question #7582302710);
[design-tree](../../docs/design-tree.md) R2.Q8 (the first milestone and the
order after it, the last milestone entry today);
[docs/designs/product-v0-build.md](../../docs/designs/product-v0-build.md)
section 2 (what the maintainer decided);
[211-rest-of-v0](../211-rest-of-v0/README.md) (issue #447, the split that
took the answer and had no implementation PR to carry a design-tree entry);
[ADR 0019](../../docs/decisions/0019-wasm-execution-mode.md) (the spike's
result, after which the question was asked);
[delivery-system design](../../docs/delivery-system-design.md) section 5 (a
PR changes a protected statement only by citing a maintainer answer the
scheduler can verify) and section 10 ("Small work skips layers");
[spec 145](../145-rewrite-keeps-answered-questions/spec.md) AC-3 and AC-4 (a
cited answer is verified only for the issue it was answered on, or one
that replaced that issue by rewrite);
`agents/profiles/security/review-criteria.md` criterion 7 (adding a
decision entry to `docs/design-tree.md` needs a verified answer).

## 1. Goal

An agent that follows the product spec's status line to the design tree
should find milestones 4 to 8 there: the question the maintainer was
asked, the three orders offered, the order chosen and why the others
lost. On `main` at 85aa8c6d, `grep -n 7582302710 docs/design-tree.md` finds nothing, and
R2.Q8 is the last entry about milestones. The product spec's status line
says every decision below it has such an entry, so for section 12's last
paragraph that line is untrue.

### Why the implementation PR carries it, and why it cites a second answer

The answer was taken by issue #447, which was a split: its PR wrote the
answer into `docs/product-spec.md` section 12 and
`docs/designs/product-v0-build.md`, and had no implementation PR. The
spec stage's route for a design-tree entry is a spec that plans it and an
implementation PR that writes it, because a spec PR may not edit
`docs/design-tree.md` (spec-scope gate). So the entry was never written.
This spec plans it, and the implementation PR for issue #970 writes it.

Adding a decision entry to `docs/design-tree.md` is a finding under
security criterion 7 unless the PR cites a maintainer answer that the
review input marks verified. The scheduler verifies a cited id only for
the issue it was answered on, or for an issue that replaced that issue by
rewrite (spec 145 AC-3 and AC-4). Question #7582302710 was answered on issue #447,
and issue #970 is a filed finding, not a rewrite of #447, so in #970's
chain that id reads "NOT verified". The entry therefore also cites the
answer to the question this spec asked on issue #970, which is verified
there: the maintainer chose "Option A" (maintainer answer, question
#7635194379), the option that adds the entry as section 4 words it, in a new
"Later decisions" section at the end of the design tree. *(agent's call: no wording of the entry can avoid the
need, since the entry is a decision entry whichever way it is written)*

### Where the entry goes

The design tree is the record of the requirements session of 2026-09-30 to
2026-10-02, in rounds. The milestone answer came on 2026-12-10, from a
question the pipeline asked. Putting it inside Round 2 beside R2.Q8 would
date it wrongly, so it goes in a new last section, "Later decisions",
under its own id `L1` (maintainer answer, question #7635194379). Later answers that need an entry can follow it as
`L2`, `L3` and so on. R2.Q8 stays as it is: the new entry names it, and it
names nothing new.

## 2. Out of scope

- Any existing entry of `docs/design-tree.md`, its header and every round.
  The PR adds lines only.
- `docs/product-spec.md`. Its status line and section 12 stay as they
  are; the entry makes the status line true again. The spec PR touches
  the product spec's `## Children` section only, to list this spec.
- `docs/designs/product-v0-build.md` and spec 211's `README.md`.
- How an answer taken by a split, or any product answer recorded in a top
  design, reaches the design tree in future. That is a change to the spec
  stage's prompt (`agents/stages/spec.md`) and perhaps to the scheduler's
  verification of cited answers, beyond what this issue needs; it is left
  to its own issue (this run's finding).
- `docs/charter.md`, `docs/delivery-system-design.md`, any code, test,
  schema, workflow or prompt.

## 3. Acceptance criteria

The "Given" states are the files on the implementation PR's branch, read
as text. The "then" clauses are checked by reading them, and by
`pnpm test:docs` where the criterion says so.

- AC-1. **The design tree has the entry.** Given `docs/design-tree.md`,
  when an agent reads it, then after the R9.Q4 entry, as its last lines, it
  has the section `## Later decisions` with its introduction and the entry
  `L1` exactly as section 4 gives them. The entry names the question, the
  three options A, B and C with their milestone orders, the decision A,
  the cost the question gave for each option, and why the marketplace
  follows the hosted launch.
- AC-2. **The entry cites both answers.** Given the `L1` entry, then its
  decision carries `(maintainer answer, question #7582302710)`, and its
  last sentence carries `(maintainer answer, question #7635194379)`, the
  answer to this spec's question on issue #970.
- AC-3. **Nothing else changes.** Given the implementation PR's diff, then
  it touches only `docs/design-tree.md`, it adds lines only, with no line
  removed or changed, and every added line comes after the line
  `**Decision:** nothing more for v0.` (line 373 of `main` at 85aa8c6d).
- AC-4. **The links resolve and the checks pass.** Given the entry, then
  its link `decisions/0019-wasm-execution-mode.md` resolves from `docs/`,
  and `pnpm test:docs` passes from the repository root.

## 4. Interfaces and files

No code, test, schema, workflow or prompt changes. The implementation PR
edits exactly one file, `docs/design-tree.md`, a sensitive path
(`agents/sensitive-paths.txt`) listed here as `gates/scope.ts` requires, so
it gets the security review as well as the ordinary review (spec 006
AC-9). After the last line of `main` at 85aa8c6d (`**Decision:** nothing
more for v0.`, line 373) it appends one blank line and the text below:

```
## Later decisions

Decisions the maintainer made after the session, each in answer to a
question the pipeline asked, in the order they were made.

**L1 Milestones after provisioning (2026-12-10).** Asked once the runtime
spike had passed with the interpreter
([ADR 0019](decisions/0019-wasm-execution-mode.md)): which milestones
follow provisioning, the last milestone R2.Q8 orders, and in what order.
Options: "A. Launch in the middle: 4 text/images → 5 hosted launch → 6
feeds → 7 screens/control → 8 marketplace"; "B. Complete dashboard first:
4 text/images → 5 feeds → 6 screens/control → 7 hosted launch → 8
marketplace"; "C. Hosted launch first: 4 hosted launch → 5 text/images →
6 feeds → 7 screens/control → 8 marketplace". **Decision:** A (maintainer
answer, question #7582302710). The answer gave no reasons beyond the
choice; the costs the question set beside the options were these. A: the
hosted service first offers clock, text and images on one screen, needs
hosting spend and signing by milestone 5, and delivers the later
milestones over OTA. B: defers hosting spend, but the hosted launch and
OTA wait until milestone 7, so earlier boards are flashed over USB and
hosted feedback comes late. C: needs hosting spend and signing first, and
the first hosted product has only a clock on one screen. In every order
the marketplace follows the hosted launch, because publishing exists only
on the hosted instance (product spec 9.3). Recorded here for issue #970
(maintainer answer, question #7635194379).
```

The link is relative to `docs/`, where the design tree lives, so it
resolves to `docs/decisions/0019-wasm-execution-mode.md`. The option labels
are quoted as the question offered them; the costs are the question's,
shortened.

This spec plans no change to:

- the charter;
- a protected maintainer decision without a verified answer: the new
  entry cites the answer to this spec's question on issue #970
  (maintainer answer, question #7635194379), verified in #970's chain, and every existing entry is unchanged (AC-3);
- the sensitive-path list;
- the security review criteria or instructions;
- what decides that a sensitive diff gets the security review, that both
  reviews must approve, or that a sensitive path must be listed in the
  spec.

## 5. Verification

- The diff is documentation only (`docs/design-tree.md`), so the
  implementation PR runs `pnpm test:docs` as `AGENTS.md` says, and CI's
  required `test` check runs the whole suite (AC-4).
- `git diff origin/main --stat` lists only `docs/design-tree.md`, and
  `git diff origin/main --numstat` shows 0 deleted lines (AC-3).
- Reading checks, where `T` stands for `docs/design-tree.md`:
  - AC-1: `grep -n "^## Later decisions$" T` prints one line, after the
    line `grep -n "nothing more for v0" T` prints; `grep -c "^\*\*L1 " T`
    prints 1.
  - AC-2: `grep -c "question #7582302710" T` prints 1, and
    `grep -c "question #7635194379)" T` prints 1.
  - AC-4: `test -f docs/decisions/0019-wasm-execution-mode.md` succeeds.

## 6. Open decisions

None.
