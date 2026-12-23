# 121. The answer to a question that asks to change a protected statement is a decision, recorded where the statement is, whatever kind the question was given

Status: written 2026-12-03 from the delivery-system design for issue #264;
specs derived from that design need no maintainer approval (design section 11).
It marks [006-no-human-stops](../006-no-human-stops/spec.md) AC-12, AC-18 and
the **Scope.** paragraph of AC-21, and
[062-capability-answer-settles-nothing](../062-capability-answer-settles-nothing/spec.md)
AC-1, as section 4 records.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("A change to a protected statement is a section 3 question, always
sent to the maintainer by the question check. A PR may otherwise change one
only by citing a maintainer answer the scheduler can verify"), section 3
("Who judges": the independent check; "Recording": the decision is written
where it belongs) and section 10 ("Decisions sit where they belong": a
maintainer's answer is written into the relevant top design through a
reviewed spec PR that cites the logged answer; "Small work skips layers": a
bug spec hangs directly off a top design);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-10 (the protected
statements and the verified citation, unchanged), AC-12 (the question check;
"the asking stage's kind is kept, since it routes the answer"), AC-15
(follow-ups, unchanged), AC-18 (where each kind of answer is recorded), AC-21
(the spec PR's scope) and AC-22 (the scope gate);
[062-capability-answer-settles-nothing](../062-capability-answer-settles-nothing/spec.md)
AC-1 (the check's two lists of earlier answers);
and issue #103's spec 117, `117-design-text-records-row-e-split` (open as PR
#549 when this was written, so not linked: where the answer this bug lost is
being carried out).

## 1. Goal

When a stage asks the maintainer to change a protected statement and the
maintainer answers, the chain treats the answer as what the design says it
is: a decision, recorded in the document that holds the statement, in a spec
PR that carries its mark. That holds whichever of the three kinds the asking
stage wrote on the question. The independent question check, which already
decides that such a question is always sent, is the one that says the
question is of this sort; the scheduler routes the answer from the check's
word, not from the asking stage's kind.

### What is wrong today

Design section 5 makes a change to a protected statement a section 3
question, and section 3 has three kinds. Nothing says which kind such a
question takes, and the kind does two jobs: it tells the check which of
section 3's items the question claims, and it routes the answer (spec 006
AC-12: "the asking stage's kind is kept, since it routes the answer").

- `answered` in `tools/scheduler/src/chain/machine.ts` records only a
  `product` or `technical` answer; "a capability answer is not a decision:
  the asking stage runs again with it, and nothing is recorded".
- `specTrackScope` in `tools/scheduler/src/chain/driver.ts` passes
  `claim.state.answerKind === "product"` to `specScopeGate`, which allows a
  top design outside its `## Children` section only then
  (`tools/scheduler/src/gates/spec-scope.ts`).
- `agents/stages/spec.md` lists the three kinds and tells the stage that a
  change to a recorded maintainer decision is always a question; it does not
  say which kind. "Only the maintainer may change this" reads naturally as
  item 3, what agents cannot do.

So a stage that asks under `capability` gets an answer the chain cannot use,
and one that asks under `technical` gets an answer that is recorded but may
not be written into the top design that holds the statement. Only `product`
works, and most protected statements of the delivery design are not product
decisions (section 3, item 1).

Observed on issue #103 (`questions/log.jsonl` lines 40 to 43): the spec stage
asked on 2026-11-12, kind `capability`, to replace the unmarked section 10
sentence "E is expected to become a sub-design ...". The check sent it ("This
requests a change to a protected recorded decision, which must always be
sent"). Question #6819390363 was answered "2. Correct the sentence and
delegate its descriptive breakdown to agents". The resumed spec run made the
edit and the scope gate refused it twice, `docs/delivery-system-design.md:
changes outside its Children section`; the issue was abandoned on
2026-11-12. Every question in the log so far has kind `capability` (23
asked), so the stages' habit is plain and the next request to change a
protected statement would fail the same way.

### The fix

*(agent's call)* The issue offers two fixes: have the asking stage and the
check classify such a question as `product` or `technical` by what the
statement decides, or have the scheduler treat an answered question that the
check sent as a protected-statement change as recordable in the top design.
This spec takes the second, and adds a prompt line for the first as a
courtesy to the log, for these reasons.

- Classification alone does not fix it. A `technical` answer goes into the
  spec or an ADR (spec 006 AC-18) and does not open the top design to the
  spec PR, yet a protected statement of the delivery design is changed in the
  delivery design or nowhere. A code change to the routing is needed either
  way.
- Classification by the asking stage is what failed. The stage that picked
  `capability` on #103 had the design in front of it. The check is the
  design's judge of what a question is (section 3, "Who judges"), it is
  independent of the asking stage, and it already makes exactly this
  judgement: its prompt says a question that asks to change a recorded
  maintainer decision is always `send`, and on #103 its reasoning said so in
  its first sentence. Asking it to say so in a field is asking for nothing
  new.
- The route such an answer needs already exists. Spec 006 AC-18 writes a
  product answer "into `docs/product-spec.md`, or into the top design it
  belongs to, through a spec PR that carries the mark", and AC-21 opens the
  top designs to that spec PR. A protected statement lives in a top design
  (or in `docs/design-tree.md`, section 2), so its changed text belongs
  exactly there. The answer to a protected-change question therefore takes
  the product route, whatever its kind; no new route is built.

The changes:

1. The check's result gains `protected_change`, set when the question asks
   to change a recorded maintainer decision (AC-1).
2. The scheduler carries that on the question it pauses with, and takes it
   from the check only (AC-2).
3. An answer to such a question is a decision to record and routes as a
   product answer does (AC-3); the spec-scope gate opens the top designs to
   the spec PR that records it (AC-4).
4. The check's own list of earlier answers shows such an answer as a
   decision, not a reported action (AC-5).
5. The prompts say so (AC-6).

Nothing here widens what an agent may change without the maintainer. The top
designs open to a spec PR only after the check sent the question and the
maintainer answered it, which is what a question of kind `product` already
gets today; both top designs stay sensitive paths, so the security review
still reads the diff against the cited answer (security criteria 7 and 8).
Every change is cheap to reverse; no ADR (design section 3, item 2).

### The answer already logged for #6819390363

Issue #264 says a fix must let that answer be recorded, or issue #103 cannot
be finished. It can, and without this spec's help. A citation is verified
when `questions/log.jsonl` has an `answered` entry with the id for the issue
(spec 006 AC-10; `answeredQuestions` in `driver.ts` does not read the kind),
so `(maintainer answer, question #6819390363)` is a verified citation on any
pull request of issue #103. That issue's retried chain wrote spec 117 (PR
#549), whose implementation PR makes the section 10 edit and carries the
mark: an issue PR is held to its plan's files, not to the spec PR's scope.
This spec therefore changes no logged entry and adds no rule for entries
logged before it: the log is a record. Its one visible trace is that a later
question check on #103 lists #6819390363 under reported actions (AC-5 reads
the field the old entry does not have), where spec 062's rule for it (it
settles a later question only if carried out) does no harm.

## 2. Out of scope

> Amended by [397-product-answer-adds-its-design-tree-entry](../397-product-answer-adds-its-design-tree-entry/spec.md) AC-2: a spec PR may edit docs/design-tree.md while it records a product answer or a protected-change answer, and it writes the entry itself.

- Design section 3, section 5 and every other protected statement: unchanged.
  This spec changes how an answer is routed, not who decides what.
- The enforcement of the charter rule and of the protected decisions
  (security criterion 5's list): `agents/sensitive-paths.txt`, the security
  review criteria and instructions, `isSensitive`, `pickProfile`, the
  two-review rule, the issue-PR scope gate's listed-in-the-spec rule,
  `CHARTER_REVERT_LINE` and the charter rule of the spec-scope gate. None is
  touched. The spec-scope gate's top-design rule, which this spec extends
  (AC-4), is not on that list: it decides which PR may carry a top-design
  edit, and the security review decides whether the edit is allowed.
- How a citation is verified (`answeredQuestions`, spec 006 AC-10) and the
  review's cited-answers list.
- A new question kind, and any change to what `product`, `technical` and
  `capability` mean for a question that is not a protected change.
- `docs/design-tree.md`. Its decision entries are protected, and no spec PR
  may edit that file (spec 006 AC-21), with or without this spec. The answer
  to a question that asks to change an entry is recorded, with its mark, in
  the top design or the spec the spec stage judges it belongs to, and the
  entry itself is changed by the implementation PR, which cites the answer.
- Rewriting `questions/log.jsonl`, issue #103's ledger, or spec 117.
- The `decide_yourself` bound, follow-ups and the joined replies (spec 006
  AC-14, AC-15), the reported-actions rule for capability answers that are
  not protected changes (spec 062), requests (spec 030, 067), the question
  comment's format, the Telegram buttons and the console's Questions screen.
- The asking prompts of plan, implement, fix and review. The check's field is
  what routes the answer; those prompts gain nothing they need.

## 3. Acceptance criteria

"Given" states use the machine tests' helpers (`tools/scheduler/test/chain.test.ts`,
`at` and `transition`), the driver tests' fakes (`setup`, scripted stage
results, `appendQuestionLog`) and the recorded worlds of
`tools/scheduler/test/helpers/e2e-routes.ts`. A *protected-change question*
is a question whose `protected_change` is `true`; a *protected-change answer*
is the maintainer's answer to one.

- AC-1. **The check says when a question asks to change a recorded
  maintainer decision.** `schemas/scheduler/question-check-result.json` gains
  an optional boolean property `protected_change`, and the check result's
  TypeScript type gains the same optional field. Given a check result with
  `verdict: "send"` and `protected_change: true`, then it validates. Given a
  result with `protected_change: true` and any other verdict, then it
  validates and the field is ignored: the verdict is handled as today. A
  schema test asserts both and that a non-boolean value is rejected.
- AC-2. Amended by [303-protected-change-answer-on-capability-issue-and-verify](../303-protected-change-answer-on-capability-issue-and-verify/spec.md) AC-2: the scheduler's own question, asked from verify when a required check never reported, pauses without protected_change whatever the check returns. **The question that pauses carries the check's word, and only the
  check's.** `schemas/scheduler/question.json` gains an optional boolean
  property `protected_change`, and `Question` in
  `tools/scheduler/src/types.ts` the same optional field.
  - Given the question check returns `send` with `protected_change: true`,
    with or without a worded `question`, then the question in the chain
    state, in the `pause` action and so in `paused/<issue>.json`, and in the
    `answered` entry later written to `questions/log.jsonl`, has
    `protected_change: true`. Its `kind` is the asking stage's, as spec 006
    AC-12 says, and its wording is the check's when the check gave one.
  - Given the check returns `send` without `protected_change`, or with
    `false`, then the paused question has no `protected_change`.
  - Given a stage result whose question carries `protected_change` (a spec
    or design `question`, an escalation of plan, implement or fix, a review
    escalation), then the scheduler drops the property when it takes the
    question, before the question check runs and before a follow-up pauses
    (spec 006 AC-15): a follow-up skips the check, so it never carries the
    field. The stage's result is not failed for carrying it.

  Machine tests assert the three cases; the test "on send, the check's
  question, options and recommendation are what pauses; the asking stage's
  kind stays" keeps passing unchanged.
- AC-3. Amended by [303-protected-change-answer-on-capability-issue-and-verify](../303-protected-change-answer-on-capability-issue-and-verify/spec.md) AC-3: an answer to a question asked from verify is never a protected-change answer; verify starts its window again and nothing is recorded. **A protected-change answer is a decision, and it is recorded as a
  product answer is.** Given a paused protected-change question of kind
  `capability`, `technical` or `product`, when the maintainer answers, then
  the chain treats the answer in every respect as spec 006 AC-18 treats the
  answer to a `product` question:
  - it is an answer still to record: its id joins the ids to record, the kind
    that routes and is recorded is `product` (in the chain state's record
    kind, its answer kind and the ledger's pending answer), and the run that
    records it must add `(maintainer answer, question #<id>)` in its own
    commits or it is a failed run (`result: answer not marked`);
  - asked by the spec stage: the spec stage resumes in its mode and records
    it in its own spec PR;
  - asked by plan or implement: the spec stage runs in `record` mode, and
    plan runs after that spec PR merges;
  - asked by review or fix on an issue PR: the PR is parked, the spec stage
    runs in `record` mode, and the parked PR is restored for a fix after the
    merge; asked by review or fix on a spec PR: a fix records it in that PR;
    asked by the design stage or on a design PR: the design PR is closed and
    the spec stage records first, as today for a product answer;
  - an unrecorded protected-change answer survives a release or an
    abandonment in the ledger as a product answer does (`pendingAnswer`).

  When the answer arrives the chain's history gains one entry, `question
  #<id> asked to change a protected statement: its answer is recorded in the
  document that holds the statement, and the spec PR that records it may
  edit a top design in full`, so the stage that records it, and a fix after
  it, read what the scope allows. Given a follow-up to a protected-change
  question is answered while the first answer is still to record, then both
  are recorded with the kind `product`, by the existing follow-up rule (spec
  006 AC-15). Given an answer to a `capability` question that is not a
  protected change, then nothing changes: the asking stage runs again with
  it and nothing is recorded. Given an answer to a `technical` question that
  is not a protected change, then it is recorded as a technical answer, as
  today.

  Machine tests: for each of the three kinds, a protected-change question
  asked by the spec stage and answered leaves `recordIds` holding the id and
  the record kind `product` and resumes the spec stage; one asked by
  implement with kind `capability` enters the spec stage in `record` mode;
  one asked by review on an issue PR parks the PR. Each `capability` case
  fails on `main` before the change (the asking stage is resumed with
  nothing to record). The existing test "on a spec PR that recorded a
  product answer, a later capability answer is not a decision to record"
  keeps passing unchanged.
- AC-4. Amended by [397-product-answer-adds-its-design-tree-entry](../397-product-answer-adds-its-design-tree-entry/spec.md) AC-2: docs/design-tree.md is in scope too while the chain records a product answer or a protected-change answer. **The spec PR that records a protected-change answer may edit the
  top designs.** Given a spec-track chain that holds a protected-change
  answer (still to record, or recorded earlier on this spec PR), when the
  scheduler gates the spec PR's diff (spec 006 AC-22), then a change to
  `docs/product-spec.md` or `docs/delivery-system-design.md` outside its
  `## Children` section is in scope, exactly as while the chain records a
  product answer. `docs/charter.md` is a violation as before, and so is every
  path outside spec 006 AC-21's list, `docs/design-tree.md` included. Given
  a spec-track chain whose only answer is to a `capability` question that is
  not a protected change, then a top-design change outside `## Children` is
  the violation it is today. `specScopeGate`'s own rule and signature need
  not change: what changes is when the driver tells it that the chain
  records an answer that opens the top designs. A driver test with a
  `capability` protected-change answer on the claim and a diff that edits
  `docs/delivery-system-design.md` outside `## Children` asserts no scope
  violation, and the same diff without `protected_change` asserts
  `docs/delivery-system-design.md: changes outside its Children section`;
  the first fails on `main` before the change.
- AC-5. **The check reads an earlier protected-change answer as a decision.**
  Given a question check run for an issue, when the driver builds
  `answered_questions` and `reported_actions` (spec 062 AC-1), then an
  `answered` entry whose logged question has `protected_change: true` is a
  decision whatever its kind: it is listed under `answered_questions` as
  `#<id> (<kind>, protected change): Question: <oneLine question> Answer:
  <oneLine answer>`, where `<kind>` is the logged kind, and never under
  `reported_actions`. Every other entry is listed as spec 062 AC-1 says. A
  driver test with one answered `capability` protected-change question, one
  answered `capability` question without the field and one answered
  `product` question on the issue asserts both strings; it fails on `main`
  before the change.
- AC-6. Amended by [397-product-answer-adds-its-design-tree-entry](../397-product-answer-adds-its-design-tree-entry/spec.md) AC-3: when the document that holds the statement is docs/design-tree.md, the spec PR itself changes the entry, and nothing is planned for the implementation PR. **The prompts say it.**
  - `agents/stages/question-check.md`: after the sentence that a question
    asking to change a recorded maintainer decision is always `send`, the
    prompt says, in these words or words that keep them: when you return
    `send` for a question that asks to change a recorded maintainer
    decision, on that ground or any other, also set `"protected_change":
    true`, whatever kind the question carries; the scheduler then treats the
    maintainer's answer as a decision and lets it be written into the
    document that holds the statement. Leave it out in every other case: a
    question that only mentions a protected statement, or asks how to read
    one, is not a request to change it. The result shape the prompt shows
    gains `"protected_change": true` as an optional field of a `send`.
  - `agents/stages/spec.md` and `agents/stages/design.md`: after the
    sentence "A change to a recorded maintainer decision ... is always a
    question for the maintainer, never yours to make", one sentence: such a
    question is `product` when the statement is a product decision and
    `technical` otherwise, never `capability`: what you ask for is a
    decision, not an action.
  - `agents/stages/spec.md`, "Recording a maintainer answer": the answer to
    a question that asked to change a recorded maintainer decision is
    written, with its mark, into the document that holds the statement,
    whatever the question's kind: in this spec PR when that document is a
    top design; when it is `docs/design-tree.md`, the answer is recorded in
    the spec with its mark and the spec plans the entry's change for the
    implementation PR, which cites the answer. "Files you may change": the
    last bullet reads "the top designs in full, only while recording a
    maintainer's product answer or a maintainer's answer that changes a
    protected statement there."
  - `agents/profiles/spec/review-criteria.md` criterion 5: "the top designs
    only while recording a maintainer's product answer" becomes "the top
    designs only while recording a maintainer's product answer or a
    maintainer's answer that changes a protected statement there". Nothing
    else in that file changes; criteria 6 and 7 still ask for the verified
    citation.

  `tools/scheduler/test/stages.test.ts` pins `question-check.md` to contain
  `"protected_change": true` and the phrase `whatever kind the question
  carries`; `spec.md` and `design.md` to contain `never \`capability\``;
  `spec.md` to contain `a maintainer's answer that changes a protected
  statement there` and `the document that holds the statement`; and the
  spec review criteria to contain `a maintainer's answer that changes a
  protected statement there`. The existing pin on the last "Files you may
  change" bullet of `spec.md` is updated to the new sentence. The full-input
  renders of the committed prompts still succeed with no unknown
  placeholder.
- AC-7. **The chain that failed on #103 now merges.** A recorded end-to-end
  test beside "question paused, answered, recorded, merged (spec 006
  AC-28)": given an issue whose chain starts at the spec stage, the spec run
  returns a `question` of kind `capability` asking to replace a protected
  sentence of `docs/delivery-system-design.md`, and the check (scripted)
  returns `send` with `protected_change: true`; when the maintainer answers
  and the resumed spec run returns `revised` with a PR whose diff changes
  `docs/delivery-system-design.md` outside `## Children` and adds the mark
  `(maintainer answer, question #<id>)`, then: the scope gate reports no
  violation; the diff is sensitive, so the spec review and the security
  review both run, and the security review's input lists the id as
  verified; the spec PR merges and the chain goes on to plan. The questions
  log for the issue reads `asked, checked, sent, answered`, and its
  `answered` entry's question has kind `capability` and `protected_change:
  true`. The same chain with the check's result lacking `protected_change`
  ends in the scope violation `docs/delivery-system-design.md: changes
  outside its Children section`, which is `main`'s behaviour today and
  stays the behaviour for a capability answer that is not a protected
  change.
- AC-8. **The earlier rules are marked.** Spec 006 AC-12, AC-18 and the
  **Scope.** paragraph of AC-21, and spec 062 AC-1, carry the marks of
  section 4, and their earlier text follows unchanged.

## 4. Amendments to earlier specs

- Spec 006 AC-12 is marked `Amended by
  [121-protected-statement-answer-is-recorded](../121-protected-statement-answer-is-recorded/spec.md)
  AC-1: on send the check also says whether the question asks to change a
  recorded maintainer decision (protected_change); the kind is still the
  asking stage's, and that field, not the kind, routes the answer to such a
  question (AC-3).`
- Spec 006 AC-18 is marked `Amended by
  [121-protected-statement-answer-is-recorded](../121-protected-statement-answer-is-recorded/spec.md)
  AC-3: the answer to a question the check marked as asking to change a
  recorded maintainer decision is a decision whatever the question's kind,
  capability included, and is recorded as a product answer is.`
- Spec 006 AC-21, the **Scope.** paragraph, is marked `Amended by
  [121-protected-statement-answer-is-recorded](../121-protected-statement-answer-is-recorded/spec.md)
  AC-4: the top designs are also allowed in full while the chain records a
  maintainer's answer that changes a protected statement.`
- Spec 062 AC-1 is marked `Amended by
  [121-protected-statement-answer-is-recorded](../121-protected-statement-answer-is-recorded/spec.md)
  AC-5: an answered question the check marked as a protected change is a
  decision whatever its kind, listed under answered_questions.`

Spec 006 AC-10, AC-14, AC-15 and AC-22 are not amended: what is protected,
how a citation is verified, the `decide_yourself` bound, follow-ups and the
gate's handling of a violation apply as written. Spec 006 is a sensitive
path; the marks weaken nothing that enforces the charter rule or the
protected decisions (section 2).

## 5. Interfaces and files

- `schemas/scheduler/question-check-result.json`: optional boolean
  `protected_change` (AC-1).
- `schemas/scheduler/question.json`: optional boolean `protected_change`
  (AC-2). `paused.json`, `claim.json`, `question-log-entry.json` and the
  stage result schemas refer to it and need no change of their own.
- `tools/scheduler/src/types.ts`: `Question.protected_change?: boolean`; the
  question check result's type gains the field (AC-1, AC-2).
- `tools/scheduler/src/chain/machine.ts`: the `send` branch of the question
  check sets or clears the field on the paused question; `ask` (and any
  other place a stage's question enters the chain) drops a stage's own
  value; `answered` treats a protected-change answer as a `product` answer
  to record and writes the history entry (AC-2, AC-3). `securityPass` and
  the two-review rule are not touched.
- `tools/scheduler/src/chain/driver.ts`: `specTrackScope` tells the gate
  that the top designs are open when the chain's answer kind is `product`,
  which now includes a protected-change answer (AC-4); `issueAnswers` lists
  a protected-change answer as a decision (AC-5). `pickProfile`,
  `answeredQuestions` and the sensitive-diff check are not touched.
- `tools/scheduler/src/gates/spec-scope.ts`: no change of behaviour; its
  doc comment may name the second case. The charter rule is not touched.
- `agents/stages/question-check.md`, `agents/stages/spec.md`,
  `agents/stages/design.md`, `agents/profiles/spec/review-criteria.md`: the
  text of AC-6.
- `specs/006-no-human-stops/spec.md` AC-12, AC-18, AC-21 and
  `specs/062-capability-answer-settles-nothing/spec.md` AC-1: the marks of
  section 4, written in this spec's PR (AC-8).
- Tests: `tools/scheduler/test/schema.test.ts` (AC-1),
  `tools/scheduler/test/chain.test.ts` (AC-2, AC-3),
  `tools/scheduler/test/driver-1.test.ts` or its sibling (AC-4, AC-5),
  `tools/scheduler/test/stages.test.ts` (AC-6), and an end-to-end test in
  `tools/scheduler/test/e2e-2.test.ts` or its sibling with the scripted
  results it needs in `tools/scheduler/test/helpers/e2e-routes.ts` (AC-7).
- `docs/delivery-system-design.md`: this spec under `## Children`.

`tools/scheduler/`, `agents/`, `docs/delivery-system-design.md` and
`specs/006-no-human-stops/spec.md` are sensitive paths; the security review
applies to this spec's PR (the marks and the `## Children` entry) and to the
implementation PR (spec 006 AC-9). The implementation changes one gate's
input: the spec-scope gate opens the top designs for one more kind of
maintainer answer, as this merged spec states (security criterion 5). It
changes nothing on criterion 5's list of what enforces criteria 6 to 9, no
sensitive path, no security criterion or instruction, no statement of the
design, and no text marked as a maintainer answer. No new network listener,
outbound call or shell execution.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass, and `pnpm -F @panelator/scheduler typecheck` is clean, with the
  tests of section 5 added.
- Before the change, on `main`: the AC-3 machine tests for a `capability`
  protected-change answer fail (nothing is recorded), the AC-4 driver test
  fails with `changes outside its Children section`, the AC-5 driver test
  fails (the entry is listed under reported actions), and the AC-6 prompt
  pins fail. After it, all pass.
- `git diff main -- agents/sensitive-paths.txt agents/profiles/security/
  tools/scheduler/src/gates/sensitive.ts tools/scheduler/src/gates/scope.ts`
  is empty on the implementation branch, and its diff of
  `tools/scheduler/src/gates/spec-scope.ts` touches no line of the charter
  rule.
- Live check after deploy: the next question the check sends because it asks
  to change a protected statement has `"protected_change": true` in its
  `result.json` under `runs/`, in `paused/<issue>.json` and in the
  `answered` entry of `questions/log.jsonl`; the spec PR that records its
  answer passes the scope gate with its top-design edit and is reviewed by
  the security review, whose `prompt.md` lists the id as verified.

## 7. Open decisions

None.
