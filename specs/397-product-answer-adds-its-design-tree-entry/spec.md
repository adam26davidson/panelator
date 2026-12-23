# 397. A recorded product answer gets its design-tree entry in the same spec PR

Status: written 2026-12-23 from the delivery-system design for issue #1009;
specs derived from that design need no maintainer approval (design section 11).
It marks [006-no-human-stops](../006-no-human-stops/spec.md) AC-18 and the
**Scope.** paragraph of AC-21, and
[121-protected-statement-answer-is-recorded](../121-protected-statement-answer-is-recorded/spec.md)
section 2, AC-4 and AC-6, as section 4 records. Both specs are built.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 ("Recording": the decision is written where it belongs), section 5
("A PR may otherwise change one only by citing a maintainer answer the
scheduler can verify") and section 10 ("Decisions sit where they belong";
"Small work skips layers");
[product spec](../../docs/product-spec.md) lines 3 to 5 (the status line:
"Every decision below has its question, alternatives and rationale recorded
in design-tree.md. Change a decision there first, then here.");
[design-tree](../../docs/design-tree.md), the section "Later decisions" and
its entry L1 (the form an entry takes);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-10 (the protected
statements and the verified citation, unchanged), AC-18 (where an answer is
recorded), AC-21 (the spec PR's scope and its review) and AC-22 (the scope
gate);
[121-protected-statement-answer-is-recorded](../121-protected-statement-answer-is-recorded/spec.md)
AC-3 (a protected-change answer is recorded as a product answer is), AC-4
and AC-6;
[145-rewrite-keeps-answered-questions](../145-rewrite-keeps-answered-questions/spec.md)
AC-3 and AC-4 (a cited answer is verified for the issue it was answered on);
[243-design-tree-records-milestones-4-to-8](../243-design-tree-records-milestones-4-to-8/spec.md)
(the first lost entry, and the section and form it gave the design tree).

## 1. Goal

When the maintainer answers a product question, the spec stage writes the
decision into `docs/product-spec.md` or the top design it belongs to. The
product spec's status line says every decision there has its question,
alternatives and rationale in `docs/design-tree.md`. Nothing has the spec
stage write that entry, so the design tree falls behind with every answer.

The entry cannot be added later either. A decision entry in the design tree
is a protected statement: a PR adds or changes one only by citing a
maintainer answer the scheduler verifies (design section 5, security
criterion 7), and a citation is verified in the chain of the issue the answer
was given on (spec 145). Once that chain has ended, adding the entry means
asking the maintainer again, which is what issue #970 had to do for the
answer to question #7582302710 (spec 243).

Today the spec stage's prompt covers the design tree only for an answer that
changes an existing entry, and sends that change to the implementation PR,
because a spec PR may not edit `docs/design-tree.md` (spec 006 AC-21, spec
121 section 2). A split or a design-only spec has no implementation PR, so
that route loses the entry too.

This spec has the PR that records the answer also write its entry:

1. The spec stage, when it records an answer as a product answer, adds the
   answer's entry to the design tree's "Later decisions" section in the same
   spec PR (AC-1, AC-3).
2. The spec PR's scope gate admits `docs/design-tree.md` while the chain
   records such an answer, exactly as it admits the top designs (AC-2).
3. A fix that records such an answer on a spec PR is told the same (AC-4).
4. The spec review checks that the entry is there (AC-5).

*(agent's call: the spec PR carries the entry.)* It is the one PR every
answering chain has, split and design-only chains included; it already
records the answer in the top design and cites it; and
`docs/design-tree.md` is a sensitive path, so the spec PR that touches it
gets the security review, which checks the citation against the verified
answers (spec 006 AC-21 "Review", security criterion 7). The route through
the implementation PR is dropped rather than kept beside the new one: two
routes for one file would leave the split case open for a changed entry.

*(agent's call: which answers get an entry.)* Every answer the chain records
as a product answer: the answer to a `product` question, and the answer to a
question the check marked as a protected change, which spec 121 AC-3 records
as a product answer whatever its kind. Both are decisions of the maintainer
written into a top design, and "Later decisions" is the design tree's
section for "decisions the maintainer made after the session, each in answer
to a question the pipeline asked". A technical answer that is not a
protected change stays in the spec or an ADR and gets no entry, and a
capability answer is not a decision.

*(agent's call: no new check in the scheduler.)* The scheduler does not fail
a spec PR that lacks the entry. The spec review reads the diff and reports a
missing entry (AC-5), and the security review judges the entry's citation;
a third, mechanical check would have to tell an entry from any other added
line and would change many recorded chain tests for little gain. If entries
are still missed, a check can be added by its own issue.

This changes no protected statement. Design section 3 still holds: the
product answer is written into `docs/product-spec.md` or the relevant top
design. Section 5 still holds: the entry cites a verified answer. The spec
PR's scope is spec 006's rule, not the design's. What enforces the protected
decisions is unchanged too: the sensitive paths, the security criteria and
instructions, the selection of the security review and the two-review rule.
The scope gate's rule for the design tree is not one of them. As spec 121
section 2 says of the top-design rule, it decides which PR may carry the
edit, and the security review decides whether the edit is allowed.

## 2. Out of scope

- Entries for answers already recorded without one. Issues #970 and #992
  cover the existing case; this spec covers answers recorded after it is
  built.
- `docs/design-tree.md` itself. The implementation PR does not edit it; it is
  edited by later spec PRs that record an answer.
- `docs/product-spec.md`, `docs/delivery-system-design.md` outside its
  `## Children` section, and `docs/charter.md`.
- How a citation is verified (spec 006 AC-10, specs 145 and 395), the
  review's cited-answers list, and the mark check `result: answer not
  marked` (spec 006 AC-18).
- The security review: `agents/sensitive-paths.txt`, the security profile's
  criteria and instructions, the selection of the security review and the
  two-review rule. Security criterion 7 already lets a PR add or change an
  entry that cites a verified answer and carries it out.
- The issue PR's scope gate. An implementation PR may still change the
  design tree when its spec lists it, as spec 347 did; this spec only stops
  the spec stage from planning an answer's entry that way.
- A scheduler check that fails a spec PR without the entry (section 1).
- The design stage's prompt. A design PR records no answer (spec 121 AC-3:
  the spec stage records first).
- Entries for technical answers that are not protected changes, and for
  capability answers.

## 3. Acceptance criteria

"An answer recorded as a product answer" means, throughout: the answer to a
`product` question, or the answer to a question the question check marked as
asking to change a recorded maintainer decision (spec 121 AC-3). The
scheduler holds both as record kind `product`, and the chain's strongest
answer kind is then `product`.

- AC-1. **The entry.** Given a spec PR records an answer as a product answer
  (the spec stage in any mode, or a fix on a spec PR), then the same PR adds
  one entry for it to `docs/design-tree.md`, at the end of the section
  `## Later decisions`, in the form of the entries there:
  - a bold id, the next free `L<n>` in the file on the PR's branch, a short
    title, and the date of the answer;
  - what was asked, and what led to the question;
  - the options the question offered, in the question's words;
  - `**Decision:**` followed by the choice and the mark
    `(maintainer answer, question #<id>)` of the answer;
  - why: the maintainer's reasons in the maintainer's words, or, when the
    answer gave none, a sentence saying so and the costs the question set
    beside the options.

  The entry invents no option and no reason. Given a follow-up was answered
  on the same question (spec 006 AC-15), then one entry carries the marks of
  both answers. Given the answer changes what an existing entry of the
  design tree decides, then the PR also changes that entry's decision in
  place, with the mark, so that no entry still states the earlier decision
  as current; this replaces planning the change for the implementation PR.
  The PR changes nothing else in `docs/design-tree.md`. Given a technical
  answer that is not a protected change, or a capability answer, then no
  entry is written.

  This criterion is what AC-3 has the prompt say; it is checked on each later
  spec PR by the spec review (AC-5) and, for the citation, by the security
  review.
- AC-2. **The spec PR's scope admits the design tree while an answer is
  recorded.** Given `specScopeGate` is called with `recordsProductAnswer`
  true and a diff that holds `docs/design-tree.md`, then that path is no
  violation. Given the same diff with `recordsProductAnswer` false, then the
  result holds the violation `docs/design-tree.md: outside spec PR scope`,
  as on `main` today. Given `docs/charter.md` in either case, then it is the
  violation it is today. The driver already passes the flag as "the chain's
  answer kind is `product`" (spec 121 AC-4) and does not change. A unit test
  in `tools/scheduler/test/gates.test.ts` asserts the three results; the
  first fails on `main` before the change, where the path falls to
  `outside spec PR scope` whatever the flag.
- AC-3. **The spec stage's prompt says it.** In `agents/stages/spec.md`:
  - "Recording a maintainer answer" keeps its sentences up to "whatever the
    question's kind:" and then says that the answer is written into that
    document in this spec PR, whether the document is a top design or
    `docs/design-tree.md`. The clause that the spec "plans the entry's change
    for the implementation PR, which cites the answer" is removed.
  - After it, a paragraph titled "**The design-tree entry of a recorded
    answer.**" states AC-1: which answers get an entry, that the entry is
    written in the same spec PR and why (the product spec's status line, and
    that the answer is verified only in this issue's chain), the section, the
    parts of the entry, that no option or reason is invented, the in-place
    change of an existing entry, and that nothing else in the file changes.
  - "Files you may change" keeps its bullets as they are and gains one after
    the last: `docs/design-tree.md`, only while recording a maintainer's
    product answer or a maintainer's answer that changes a protected
    statement, and only for that answer's entry.

  `tools/scheduler/test/stages.test.ts` pins, on the prompt's text with
  whitespace runs collapsed, that it contains `The design-tree entry of a
  recorded answer.`, the heading text `## Later decisions`, the phrase `in
  the same spec PR` and the phrase `only for that answer's entry`, and that
  it does not contain `plans the entry's change for the implementation PR`.
  The first four fail on `main` before the change and the last holds only
  after it. The existing pins on this paragraph and on the last-but-one
  "Files you may change" bullet (spec 006 AC-18, spec 121 AC-6) keep passing
  unchanged, since their sentences stay.
- AC-4. **A fix that records the answer on a spec PR is told the same.**
  Given an answer arrives to a question asked by review or fix on a spec PR
  and its record kind is `product`, then the fix input the machine builds
  reads `Record the maintainer's decision in this spec PR, marked <marks>,
  and add its entry under "## Later decisions" in docs/design-tree.md (the
  question, the options offered, the decision with the same mark, and why),
  then apply it:` followed by the decision as today. Given the record kind
  is `technical`, then the input is the sentence it is today. A test in
  `tools/scheduler/test/chain.test.ts` asserts both inputs; the first fails
  on `main` before the change.
- AC-5. **The spec review checks the entry.** In
  `agents/profiles/spec/review-criteria.md`:
  - criterion 5 keeps its text and gains, after "a maintainer's answer that
    changes a protected statement there", the clause that
    `docs/design-tree.md` is allowed too while the PR records such an
    answer, for that answer's entry only;
  - a new criterion 14: a PR whose diff adds to `docs/product-spec.md` or
    `docs/delivery-system-design.md`, outside `## Children`, a mark
    `(maintainer answer, question #<id>)` whose id no removed line of that
    file carries, also adds under `## Later decisions` in
    `docs/design-tree.md` an entry that carries the same mark and gives the
    question, the options, the decision and why; a missing entry is a
    finding, and so is a change to `docs/design-tree.md` that is not the
    entry of an answer the PR records (a new entry, or the in-place change
    of the entry the answer changes).

  Criteria 6 and 7 are unchanged: the citation must still be verified.
  `tools/scheduler/test/stages.test.ts` pins that the file has a line
  starting `14. `, that the text of criterion 14, whitespace collapsed,
  contains `## Later decisions` and `a missing entry is a finding`, and that
  criterion 5 contains `docs/design-tree.md`. Each fails on `main` before
  the change.
- AC-6. **The earlier rules are marked.** Spec 006 AC-18 and the **Scope.**
  paragraph of AC-21, and spec 121 section 2, AC-4 and AC-6, carry the marks
  of section 4, written by this spec's PR. Both specs are built, so the
  marks are plain.

## 4. Amendments to earlier specs

| Marked unit | What applies now |
| --- | --- |
| Spec 006 AC-18 | An answer recorded as a product answer also gets its design-tree entry, in the same spec PR (AC-1). |
| Spec 006 AC-21, **Scope.** | The list also allows `docs/design-tree.md` while the chain records such an answer (AC-2). |
| Spec 121 section 2 | Its bullet that no spec PR may edit `docs/design-tree.md`, and that the implementation PR changes the entry, no longer holds (AC-2, AC-1). |
| Spec 121 AC-4 | `docs/design-tree.md` is no longer a violation while the chain records such an answer (AC-2). |
| Spec 121 AC-6 | The spec prompt's sentence on `docs/design-tree.md` is replaced (AC-3). The other prompt texts of that criterion stay. |

## 5. Interfaces and files

The implementation changes these files, all under sensitive paths, and no
others:

- `agents/stages/spec.md`: the paragraph "Recording a maintainer answer",
  the new paragraph after it, and the new last bullet of "Files you may
  change" (AC-3).
- `agents/profiles/spec/review-criteria.md`: criterion 5's clause and the
  new criterion 14 (AC-5).
- `tools/scheduler/src/gates/spec-scope.ts`: the design tree is in scope
  when the gate is told the chain records a product answer; the function's
  signature does not change, and its comment names this spec (AC-2).
- `tools/scheduler/src/chain/machine.ts`: the fix input on the spec track
  when the record kind is product (AC-4).
- `tools/scheduler/test/gates.test.ts`: gains the assertions of AC-2. Its
  existing assertions stay true: none passes the design tree to the gate.
- `tools/scheduler/test/stages.test.ts`: gains the pins of AC-3 and AC-5.
  Its existing pins on the spec prompt and the spec review criteria stay
  true, since the pinned sentences are kept.
- `tools/scheduler/test/chain.test.ts`: gains the assertions of AC-4. No
  test on `main` asserts the spec-track fix input's sentence.
- `tools/scheduler/test/`: any other test file there that reads the whole
  spec prompt or the criteria file and that the new text makes false (a
  recorded full input, a size bound); the searches for this spec found none
  by name, so the directory is listed for the plan to use only if one fails.

Named here as unchanged, and so written without backticks: the driver
(tools/scheduler/src/chain/driver.ts), which already passes the flag; the
sensitive-path list; the security profile; the fix and design prompts; and
docs/design-tree.md, docs/product-spec.md and docs/delivery-system-design.md.

The implementation adds no network listener, outbound call or shell
execution.

## 6. Verification

- Tests that `pnpm test` runs, so CI's required `test` check carries them:
  the gate assertions of AC-2, the prompt and criteria pins of AC-3 and
  AC-5, and the fix-input assertions of AC-4.
- The implement stage runs `pnpm test:affected` once the work is done and
  reports its output in the pull request's description. It may also run the
  new tests against `main` before the change and report that they fail
  there; no criterion rests on that report, since each "fails on `main`"
  statement above follows from reading `main`: the gate has no branch for
  the design tree, the prompt and the criteria file lack the pinned
  phrases, and the machine builds one sentence whatever the record kind.
- The review checks by reading, on the list of changed files and the diff
  it is handed: the implementation PR changes only files section 5 names;
  the spec prompt's paragraph states every part of AC-1; "Files you may
  change" and criterion 5 still hold their earlier sentences; criteria 6 and
  7 of the spec review and every file of the security profile are
  unchanged; and `docs/design-tree.md` is not in the diff.
- The spec review of this spec's own PR checks AC-6 by reading the marks on
  specs 006 and 121.

## 7. Open decisions

None.
