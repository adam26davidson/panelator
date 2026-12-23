# 145. An issue the filer rewrote keeps its predecessor's answered questions: a cited answer verifies across the scheduler's rewrite lineage

Status: written 2026-12-06 from the delivery-system design for issue #316;
specs derived from that design need no maintainer approval (design section 11).
The spec stage first asked whether the citation check may accept an answer
from another issue at all; the question check returned it as an
implementation decision for agents to make, and section 3 records that
decision *(agent's call)*. Marks no other spec: spec 006 AC-10's text stays
true as written (section 3, "Spec 006").
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("A PR may otherwise change one only by citing a maintainer answer
the scheduler can verify: an answered entry in the questions log, referenced
by its question comment id") and section 10 ("Small work skips layers");
[006-no-human-stops](../006-no-human-stops/spec.md) AC-10 ("A citation
counts only if the scheduler verifies it"; the review input lists each cited
id as verified or not, with the question and the answer);
[008-agent-registry](../008-agent-registry/spec.md) AC-20 (`rewrite`: "a new
issue is filed (as `file`) that supersedes it, and the old issue is closed
with a comment linking the new one");
[066-filer-files-blocked-issues](../066-filer-files-blocked-issues/spec.md)
AC-6 (a rewrite's replacement takes its predecessor's place for the issues
that waited on it).

## 1. Goal

The scheduler verifies a cited maintainer answer in two places in
`tools/scheduler/src/chain/driver.ts`. `answeredQuestions` builds the review
input's cited-answers list (spec 006 AC-10, security criterion 7), and
`verifiedDecisionFiles` keeps an ADR that an earlier fix edited in the PR's
scope when its added lines carry a verified mark. Both accept an answer only
when its questions-log entry's `issue` equals the chain's issue. That binding
came from spec 006's build (task 8, review round 1, commit 4214e19): an
answer the maintainer gave on one issue must not let another issue's work
pass a protected-statement review.

The filer's `rewrite` (spec 008 AC-20) replaces an abandoned issue with a
new one that carries the same work under a new number. The binding then
refuses answers the maintainer gave on the old issue. A rewrite of #103,
which holds the maintainer's answer to question 6821862895 ("Correct the
sentence and delegate its descriptive breakdown to agents"), would leave the
replacement unable to cite that answer. Its cited-answers list would say
`NOT verified; treat as no citation`, and an ADR carrying the mark would fall
outside the PR's scope. The maintainer would then be asked again for a
decision they have already made.

After this spec, an answer given on an issue that the scheduler's own rewrite
record shows was replaced, directly or through a chain of rewrites, by the
chain's issue counts as verified for the chain's issue. The review input
names the issue where the answer was given and the rewrites that carried it.
Every other answer outside the chain's issue is still refused, as it is today.

## 2. Out of scope

- **The questions log.** No entry is copied, re-keyed or written. The
  predecessor's `answered` entry stays as it was logged, with its original
  `issue` and question comment id.
- **The filer.** `tools/scheduler/src/filer/apply.ts`'s `rewrite` case and
  the triage row it writes stay as they are. The row already records the
  lineage (section 3).
- **The question check's answered questions** Amended by [331-question-check-inherits-rewrite-answers](../331-question-check-inherits-rewrite-answers/spec.md) AC-1: C8 also receives eligible answers from scheduler-recorded rewrite predecessors. (`issueAnswers`, `answeredForIssue`,
  C8). Which answers the question check is shown is a separate input with its
  own purpose, and this spec leaves it unchanged. The findings of the spec PR
  report it.
- **What a verified answer authorizes.** The security criteria, the spec
  review criteria and the stage prompts are unchanged. A verified answer still
  authorizes only what it says (security criterion 7: the PR "carries that
  answer out").
- **Recording an answer** (spec 006 AC-18, `recordIds`, `carriesMarks`). An
  answer still to record is one the chain received on its own issue. That is
  unchanged.
- **Retry, close, escalate and file.** Only a `rewrite` replaces an issue.
  A retry keeps the issue number, so its answers already verify. An `escalate`
  files a separate design-flaw issue and leaves the abandoned issue open
  (spec 008 AC-20), so it is not a replacement.

## 3. The decision and why the protection holds *(agent's call)*

> Amended by [395-issue-body-names-a-maintainer-answer](../395-issue-body-names-a-maintainer-answer/spec.md) section 3: an id answered on an issue outside the lineage is also verified when the chain's issue body names it and the maintainer's reply stands, so "only if" and "an answer from an unrelated issue is refused" below hold except for that case.

**The lineage.** The scheduler already writes the rewrite lineage. When the
filer applies a `rewrite` decision, `applyDecisions` files the new issue,
closes the old one with `Superseded by #<new>`, and only then appends its
row to `findings/triage.jsonl`. The row has `ref: "issue:<old>"`,
`outcome: "rewrite"` and `issue: <new>`. A failed step throws before the
append, so a row exists only for a rewrite that was carried out. The file is
in the scheduler's state directory, outside every worktree. No stage result,
PR diff or issue comment can add a row to it. The filer model chooses the
outcome, but only for an issue labelled `abandoned` (`apply.ts`'s outcome
check), and the scheduler, not the model, chooses the successor's number.

**The rule.** For the chain's issue *I*, the *lineage* is the set of issues
that a well-formed rewrite row replaced with *I*, plus, transitively, the
issues those were replaced from (AC-1, AC-2). A cited id is verified for *I*
only if all three of these hold:

- the questions log has an `answered` entry with that question comment id;
- the entry's `issue` is *I* or an issue in *I*'s lineage;
- for an entry on a predecessor *P*, the entry's `at` is no later than the
  `at` of the row that rewrote *P*. The replacement inherits only the answers
  *P* held when it was replaced.

**Why this does not weaken the protection** (security criteria 5, 7 and 9):

- *The source of authority is the same.* An answer is still verified only by
  an `answered` entry in the questions log, which is the source design section
  5 names. The question and answer shown to the reviewer are that entry's, word
  for word.
- *The issue binding stays, extended only to a scheduler-recorded replacement
  of the same work.* An answer from an unrelated issue is refused, as it is
  today (the negative case of `driver-1.test.ts` stays as it is). So is an
  answer from an issue whose lineage is malformed, ambiguous or circular, and
  an answer given after the predecessor was rewritten. Nothing an agent writes
  can create lineage.
- *No new authority is granted.* Before the rewrite, the predecessor's own
  chain could have cited the same answer to make the same change. After it,
  the replacement can cite it for that change and no other. Security criterion
  7 still requires the PR to carry the answer out, and the review judges this
  from the question and the answer it is shown. A rewrite does not make the
  answer apply to work it does not address, and the reviewer is told so (AC-3).
- *The reviewer sees the provenance.* An answer verified through lineage is
  listed with the issue where it was asked and the rewrites that carried it
  (AC-3). The review therefore knows the answer did not come from this issue's
  own thread.

**Options not taken.** Dropping the issue binding entirely (spec 006 AC-10's
text alone) would let any issue cite any answer. That reaches beyond this
issue and removes a restriction the build added deliberately. Copying the
predecessor's answers into the questions log under the new number would
create log entries no maintainer reply produced, and would hide where they
came from. A `supersedes` field written into the new issue's body would be
agent-influenced text on GitHub, not scheduler state.

**Spec 006.** AC-10 says a cited id "is verified when `questions/log.jsonl`
has an `answered` entry with that question comment id". Every answer this
spec verifies has such an entry, so AC-10's text stays true. This spec
narrows what the code accepts in AC-10's terms, as the existing issue binding
already does. It does not mark AC-10 or change `specs/006-no-human-stops/spec.md`.

## 4. Acceptance criteria

- AC-1. **The lineage is read from the filer's rewrite rows.** Given
  `findings/triage.jsonl` holds `{ref: "issue:103", outcome: "rewrite",
  issue: 200, at: T1}`, when the lineage of #200 is read, then it holds #103
  replaced at T1, by way of #200. Given it also holds
  `{ref: "issue:200", outcome: "rewrite", issue: 300, at: T2}`, then the
  lineage of #300 holds #200 (replaced at T2, by way of #300) and #103
  (replaced at T1, by way of #200 then #300). Given no row names #300 as its
  `issue`, or the file is missing, then #300's lineage is empty. Lines the
  tolerant reader (`readJsonLines`, spec 103) skips give nothing.
- AC-2. **A row that is not a genuine rewrite gives no lineage.** Given a row
  that names *I* as its `issue`, then it adds no predecessor when any of these
  holds:
  - its `outcome` is not `rewrite` (for example `retry`, `close`,
    `escalate`, `file` or `defer`);
  - it carries `failed: true`;
  - its `ref` does not match `issue:<n>` with *n* a positive integer;
  - its `issue` is missing or is not a positive integer;
  - its `issue` equals *n*.

  Given a predecessor whose well-formed rewrite rows name two different
  successors, then it is in neither successor's lineage. Given a walk back
  from *I* that reaches *I* again (a cycle), then *I*'s lineage is empty and
  only *I*'s own answers verify.
- AC-3. Amended by [254-cited-answer-shows-reply-as-it-stands](../254-cited-answer-shows-reply-as-it-stands/spec.md) AC-1: a verified line may end with the reply comment as it stands or a note on it. **The cited-answers list verifies an answer across the lineage and
  says how.** Given a review of the chain for issue #300 whose diff cites
  `(maintainer answer, question #101)`, and the questions log has
  `{event: "answered", issue: 103, question_comment_id: 101, at: T0}` with
  T0 no later than T1 (the lineage of AC-1), then the review input's
  `answered_questions` line for it reads
  `#101: verified (asked on #103; rewritten as #200, then as #300). Question: <question>. Answer: <answer>`.
  For a direct rewrite (#103 rewritten as #200, chain #200), the line reads
  `#101: verified (asked on #103; rewritten as #200). Question: …`. An answer
  on the chain's own issue keeps today's line,
  `#<id>: verified. Question: <question>. Answer: <answer>`, unchanged.
- AC-4. Amended by [395-issue-body-names-a-maintainer-answer](../395-issue-body-names-a-maintainer-answer/spec.md) AC-1: an id answered on an issue outside the lineage is verified when the chain's issue body names it and the maintainer's reply stands. **Everything else stays unverified.** Given the chain's issue is #7,
  then each of these cited ids is listed as
  `#<id>: NOT verified; treat as no citation`, as today:
  - an id with no log entry, or only a `sent` entry;
  - an id answered on an issue not in #7's lineage (the existing case of
    `driver-1.test.ts`, issue #8, stays as it is);
  - an id answered on a predecessor at a time later than the `at` of the row
    that rewrote that predecessor, or whose `at` does not parse;
  - an id answered on an issue that would be a predecessor only through a row
    AC-2 rejects.
- AC-5. Amended by [395-issue-body-names-a-maintainer-answer](../395-issue-body-names-a-maintainer-answer/spec.md) AC-3: the same exception applies, so an ADR whose mark cites an answer on another issue that the body names and whose reply stands stays in scope. **An edited ADR stays in scope on the same rule.** Given a fix that
  adds lines carrying `(maintainer answer, question #<id>)` to an ADR on main,
  then `verifiedDecisionFiles` keeps the ADR in scope exactly when AC-3 would
  list that id as verified for the chain's issue. Given the answer was on a
  predecessor in the chain's lineage, then the fix goes on to verify. Given
  the answer was on an unrelated issue, or only `sent`, or not logged, then
  the fix fails with `docs/decisions/<file>: outside plan file scope`, as
  today.
- AC-6. Amended by [395-issue-body-names-a-maintainer-answer](../395-issue-body-names-a-maintainer-answer/spec.md) AC-3: the one function is also given the issue's body and reads a named answer's reply comment from GitHub. **One rule in one place.** Both `answeredQuestions` and
  `verifiedDecisionFiles` decide verification through the same function, which
  reads `findings/triage.jsonl` and `questions/log.jsonl` through the
  scheduler's existing readers and writes nothing.

## 5. Interfaces and files

- `tools/scheduler/src/filer/lineage.ts` (new). It exports
  `rewriteLineage(triage: TriageEntry[], issue: number): Map<number, { replacedAt: string; via: number[] }>`,
  keyed by predecessor issue. `replacedAt` is the `at` of the row that
  rewrote that predecessor, and `via` lists the issues from its successor up
  to and including `issue` (AC-1, AC-2). It is a pure function over the rows;
  the module is next to `filer/input.ts`, whose `TriageEntry` it reads.
- `tools/scheduler/src/chain/driver.ts`. A new `citedAnswer(deps, issue, id)`
  returns `{ entry, via?: { from: number; issues: number[] } } | null`. It
  reads the triage rows with `readJsonLines(deps.paths.findingsTriage)` and the
  log entry with `answeredEntry` (AC-3, AC-4, AC-6). `answeredQuestions`
  formats AC-3's lines from it, and `verifiedDecisionFiles` replaces its
  `?.issue === issue` test with it (AC-5). The `NOT verified` line and the own
  issue `verified.` line keep their text.
- `tools/scheduler/test/lineage.test.ts` (new). It covers AC-1 and AC-2:
  direct, transitive, missing file, each malformed row of AC-2, the ambiguous
  predecessor and the cycle.
- `tools/scheduler/test/driver-1.test.ts`. The test "lists the review's cited
  answers, verified only from the questions log (AC-10, C7)" keeps its four
  lines. New cases cover a direct rewrite, a transitive rewrite, an answer
  given after the rewrite, and a predecessor reached only through a `failed`
  or `retry` row (AC-3, AC-4).
- `tools/scheduler/test/driver-2.test.ts`. The "Task 6 ruling" test's loop
  over logged issues (7, 8, none) gains a predecessor of #7 rewritten into it,
  which stays in scope (AC-5).

All five paths are under `tools/scheduler/`, a sensitive path, so the
implementation PR gets the security review. It judges, under criteria 5 and
9, that the change is the one section 3 describes.

## 6. Verification

`pnpm test` from the repo root. It runs the scheduler's vitest suite,
including `lineage.test.ts`, the cited-answers cases of `driver-1.test.ts`,
the ADR-scope case of `driver-2.test.ts`, and the recorded end-to-end chain
tests (`e2e-*.test.ts`), which must pass unchanged. The review reads section
3 against `driver.ts` and `lineage.ts`: the only lineage source is
`findings/triage.jsonl`, and nothing new is written to the questions log.

## 7. Open decisions

None.
