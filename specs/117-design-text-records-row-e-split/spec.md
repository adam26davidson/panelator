# 117. The delivery-system design's section 10 says row E was split into specs 029 and 051, and section 11 names the order it once read from the table

Status: written 2026-12-03 from the delivery-system design for issue #103;
a spec derived from its parent design needs no maintainer approval
(delivery-system design section 11). The section 10 sentence this spec
corrects is a protected statement (security criterion 7). The maintainer
answered question #6819390363 on issue #103 with "2. Correct the sentence and
delegate its descriptive breakdown to agents"; this spec's implementation PR
carries that answer into the design (section 4). The spec was first numbered
054; that number is spec 054-ci-installs-chromium-with-its-libraries on
`main`, so it takes 117, the number the scheduler reserved (spec 071).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 (the paragraph naming this document's own children; "Small work
skips layers"), section 11 (the Order paragraph; the breakdown is the
`## Children` section) and section 6.2 (a reviewed PR for every change to
repository content);
[029-design-stage](../029-design-stage/spec.md) section 4 (row E was written
as spec 029 and a sibling console spec, both hanging from the top design);
[051-console](../051-console/spec.md) (the console, row E's second part);
[031-design-files-children](../031-design-files-children/spec.md) AC-11 (the
section 11 table became the `## Children` section; the section 10 sentence
was left to issue #103);
[052-spec-pr-lists-its-new-sub-design](../052-spec-pr-lists-its-new-sub-design/spec.md)
section 2 (row E is not restructured again);
[ADR 0004](../../docs/decisions/0004-split-metrics-reflection-spec.md) (row
D's split, the precedent for recording a split in the breakdown);
[047-spec-017-cites-stages-section](../047-spec-017-cites-stages-section/spec.md)
(the convention this spec follows: landed text outside a spec PR's scope is
corrected by a small tooling spec whose implementation PR edits the landed
text).

## 1. Goal

An agent reading the delivery-system design learns that row E was delivered
as two specs hanging directly from the top design, spec 029 (the design
stage) and spec 051 (the console), and does not expect an E sub-design that
will never be written. The same reader learns the build order of section 11
from the paragraph itself, not from a table that is no longer there. Agents
may keep the section 10 sentence in line with the `## Children` section from
now on without asking the maintainer again.

### What is wrong today

**Section 10.** Its last paragraph (lines 413 to 415 of
`docs/delivery-system-design.md` on `main` at b6abde7) reads:

> This document's own children are specs A to G below (F split into F1 and F2); E is expected to become
> a sub-design (design stage, console) when it is written. The existing specs
> 001 to 005 get `Parent: docs/delivery-system-design.md` as part of B.

Row E was written as spec 029 (PR #96) and spec 051 (PR #202), both listed in
this document's `## Children`, because a spec PR could not then introduce a
sub-design (spec 029 section 4). Spec 052 has since fixed that scope, and its
section 2 leaves row E as it is, so no E sub-design is expected.

The sentence carries no *(author's call)* mark, so security criterion 7
protects it as a maintainer decision. An earlier run of this issue asked the
maintainer before planning a change to it. The question (comment 6819390363
on issue #103) proposed the wording of AC-1 and three options; the maintainer
chose the second, in their words "2. Correct the sentence and delegate its
descriptive breakdown to agents". That option's stated effect was "The same
small reviewed change, plus narrowly scoped permission for agents to maintain
this sentence. The hierarchy rules and all other protected decisions remain
protected." The answer is logged as answered for issue #103, which is what
makes a citation of it in this issue's pull requests a verified one.

**Section 11.** Its Order paragraph (lines 431 to 432) reads "Then A, and the
rest in table order (each depends on the ones before)." The table it names
was replaced by the `## Children` section (spec 031 AC-11), which lists
children in the order their specs were written, not in the table's order, so
"table order" now points at nothing. The table's rows ran B, A, C, D, F1, E,
F2, G. The paragraph begins "Order *(author's call)*", so it is agents' to
reword (security criterion 7). The findings filer attached this to issue #103
(its comments of 2026-11-05 and 2026-11-24 there) because it is the same
document and the same kind of stale reference.

**Row E of the section 11 table.** The issue also names row E of the table.
The table is gone, and in `## Children` row E is already two entries,
`specs/029-design-stage/spec.md` (row E, issue #38) and
`specs/051-console/spec.md` (row E, the console, issue #101). The only thing
left there is that the first entry does not say which part of row E it is
(AC-4).

### Why the implementation PR makes the change

A spec PR may edit a top design only in its `## Children` section, unless the
run is recording a maintainer's product answer. The answer above is logged as
a capability answer and was given to an earlier chain of this issue, so this
spec's PR cannot carry the section 10 and section 11 edits: the spec-scope
gate rejected exactly that twice (the issue's history of 2026-11-12). The
implementation PR, whose plan names `docs/delivery-system-design.md`, makes
them, as the convention of spec 047 has a tooling spec do for landed text.
Its diff adds the citation `(maintainer answer, question #6819390363)`, which
is how the security review's cited-answers list verifies the answer (security
criterion 7).

### Where the two marks sit, and why

Security criterion 8 says text marked `(maintainer answer, question #<id>)`
changes only under a newer verified answer. If that mark sat on the breakdown
sentence itself, the delegation the maintainer granted would be undone by the
mark that records it: every later update of the sentence would need a new
answer. So the paragraph has two sentences with one mark each *(agent's
call: the form; the maintainer chose the wording of the first sentence and
the delegation)*:

- the breakdown sentence ends with an *(author's call)* mark and carries no
  maintainer-answer mark, so it is unprotected text that an ordinary reviewed
  PR may update (security criterion 7's exemption);
- a second sentence states the delegation and its limit, and ends with the
  maintainer-answer mark. That sentence is the recorded decision: it changes
  only under a newer answer (criterion 8), and it is what a later reviewer
  reads to learn that the *(author's call)* mark before it was the
  maintainer's to grant, not an agent's to add.

## 2. Out of scope

- Re-parenting spec 029 or spec 051 under a sub-design (spec 052 section 2).
- Any other statement of section 10, or of the design, that security
  criterion 7 protects. The delegation covers the one breakdown sentence and
  nothing else: the hierarchy rules above it, section 3 and every other
  unmarked statement stay protected, and this spec adds no *(author's call)*
  mark anywhere else.
- The words "specs A to G below" and "F split into F1 and F2" in the
  breakdown sentence: kept as the maintainer approved them. Recording row
  D's or row F2's later splits in that sentence is now ordinary work for
  whoever finds it worth doing; this issue names row E.
- Row F2 of the section 11 table (a filer comment on issue #103 of
  2026-11-04): the table no longer exists, and the F2 entries of
  `## Children` already name the specs that carry its parts.
- The rest of section 11's Order paragraph ("B first, because ...", "F is
  split so that ..."), the paragraphs after it, and section 12: unchanged.
- The charter, `agents/sensitive-paths.txt`, the security and spec review
  criteria and instructions, and the code that enforces them: unchanged.
- Code, schema, prompt and test changes: none. The implementation PR edits
  two paragraphs of one document.

## 3. Acceptance criteria

"Given" states are the files on the implementation PR's branch, read as text.
"Then" clauses are checked by reading them, and by `pnpm test` where a
criterion says so.

- AC-1. **Section 10 records the split.** Given
  `docs/delivery-system-design.md`, when an agent reads the last paragraph of
  section 10, then its first sentence reads, apart from where its lines
  break: "This document's own children are specs A to G below (F split into
  F1 and F2; E into spec 029, the design stage, and spec 051, the console,
  both children of this document)." This is the wording the maintainer
  approved in the answer to question #6819390363. The document nowhere says
  E is expected to become a sub-design.
- AC-2. **The breakdown sentence is agents' to keep current, and the design
  says who decided that.** Given the same paragraph, then:
  1. the sentence of AC-1 is followed directly by the mark *(author's call:
     this sentence describes the breakdown, as the `## Children` section
     does)* and carries no maintainer-answer mark;
  2. the next sentence reads, apart from where its lines break: "Agents keep
     the sentence before this one in line with the `## Children` section
     through ordinary reviewed PRs; that permission covers that sentence
     only, and every other unmarked statement of this section stays the
     maintainer's (maintainer answer, question #6819390363)."
  3. the mark `(maintainer answer, question #6819390363)` stands whole on one
     line of the file, so the scheduler's check that reads it finds it;
  4. the paragraph's last sentence, "The existing specs 001 to 005 get
     `Parent: docs/delivery-system-design.md` as part of B.", follows
     unchanged.
- AC-3. **Section 11 names the order.** Given the Order paragraph of section
  11, then the sentence that read "Then A, and the rest in table order (each
  depends on the ones before)." reads "Then A, and the rest in the order C,
  D, F1, E, F2, G (each depends on the ones before)." The paragraph's other
  sentences and its two *(author's call)* marks are unchanged, and the
  document nowhere says "table order".
- AC-4. **Children name both parts of row E.** Given the `## Children`
  section, then the entry for spec 029 reads `(row E, the design stage, issue
  #38)`, the entry for spec 051 reads `(row E, the console, issue #101)` as
  on `main`, and this spec is listed with `(issue #103)`. The spec PR makes
  this change. The implementation PR leaves `## Children` as it finds it.
- AC-5. **Nothing else changes.** Given the implementation PR's diff against
  `main`, then it touches `docs/delivery-system-design.md` only, in two
  hunks: the section 10 paragraph of AC-1 and AC-2, and the one sentence of
  AC-3. It adds no *(author's call)* mark other than the one of AC-2, and it
  changes or removes no text marked `(maintainer answer, question #<id>)`.
- AC-6. **The pull request says what it carries out.** Given the
  implementation PR's description, then it names question #6819390363, quotes
  the maintainer's answer ("2. Correct the sentence and delegate its
  descriptive breakdown to agents"), and says that the section 10 edit
  carries it out and that the section 11 edit rewords text marked
  *(author's call)*.
- AC-7. **The test suite still passes.** Given the change, when `pnpm test`
  runs from the repository root, then it passes. The implementation PR adds
  and changes no test: no test reads either paragraph, and the design-tree
  check reads only the `## Children` section, which the implementation PR
  does not touch.

## 4. Interfaces and files

No code, schema, prompt or test changes. The implementation PR edits exactly
one file, `docs/delivery-system-design.md`, in two places.

**Section 10, last paragraph (AC-1, AC-2).** The text from "This document's
own children" to "when it is written." is replaced. The paragraph becomes
(the last sentence is unchanged and shown for context; lines may be wrapped
differently so long as the maintainer-answer mark stays on one line):

> This document's own children are specs A to G below (F split into F1 and F2;
> E into spec 029, the design stage, and spec 051, the console, both children
> of this document). *(author's call: this sentence describes the breakdown,
> as the `## Children` section does)* Agents keep the sentence before this
> one in line with the `## Children` section through ordinary reviewed PRs;
> that permission covers that sentence only, and every other unmarked
> statement of this section stays the maintainer's
> (maintainer answer, question #6819390363). The existing specs
> 001 to 005 get `Parent: docs/delivery-system-design.md` as part of B.

**Section 11, Order paragraph (AC-3).** "and the rest in table order (each
depends on the ones before)" becomes "and the rest in the order C, D, F1, E,
F2, G (each depends on the ones before)". The order is the one the table's
rows had when spec 031 replaced it (B, A, C, D, F1, E, F2, G; B and A are
already named earlier in the paragraph).

**The spec PR** adds `specs/117-design-text-records-row-e-split/spec.md` and,
in the `## Children` section of `docs/delivery-system-design.md`, lists this
spec and gives the spec 029 entry the words "the design stage" (AC-4).
Nothing else.

**Security.** `docs/delivery-system-design.md` is sensitive
(`agents/sensitive-paths.txt`), so the security review runs on the
implementation PR, and the file is named in this section so the scope gate
accepts the sensitive diff. The section 10 edit changes a protected statement
and adds one (the delegation sentence); both are what the cited answer asks
for, and the diff cites it in the mark AC-2 adds (security criterion 7). The
section 11 edit is inside a paragraph marked *(author's call)*. This spec
plans no change to the charter, to any other protected decision, to the
sensitive-path list, to the security review criteria or instructions, or to
what decides that a sensitive diff gets the security review, that both
reviews must approve, or that a sensitive path must be listed in the spec.

## 5. Verification

Run on the implementation PR's branch, from the repository root:

- `pnpm test` passes (AC-7).
- `git diff origin/main --stat` lists `docs/delivery-system-design.md` and no
  other file (AC-5).
- `git diff origin/main -- docs/delivery-system-design.md` shows two hunks,
  one in section 10 and one in section 11, and no change under `## Children`
  (AC-4, AC-5).
- `grep -n "expected to become" docs/delivery-system-design.md` and
  `grep -n "table order" docs/delivery-system-design.md` each print nothing
  (AC-1, AC-3).
- `grep -c "(maintainer answer, question #6819390363)" docs/delivery-system-design.md`
  prints `1`, and `grep -c "author's call: this sentence describes the breakdown" docs/delivery-system-design.md`
  prints `1` when the implementer keeps those words on one line (AC-2).
- The Order paragraph of section 11 is read: it names the order C, D, F1, E,
  F2, G, and its other sentences match `main` (AC-3).
- `grep -n "row E" docs/delivery-system-design.md` prints the spec 029 and
  spec 051 entries of `## Children` (AC-4).
- The paragraph of section 10 is read against the block in section 4 of this
  spec, sentence by sentence (AC-1, AC-2), and the PR description against
  AC-6.

## 6. Open decisions

None.
