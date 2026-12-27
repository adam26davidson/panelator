# 395. A maintainer answer that an issue's body names, given on another issue, is verified for that issue while the maintainer's reply stands

Status: written 2026-12-23 from the delivery-system design for issue #992;
specs derived from that design need no maintainer approval (design section
11). Section 3 records the decision *(agent's call)*. It marks
[145-rewrite-keeps-answered-questions](../145-rewrite-keeps-answered-questions/spec.md)
section 3, AC-4, AC-5 and AC-6,
[254-cited-answer-shows-reply-as-it-stands](../254-cited-answer-shows-reply-as-it-stands/spec.md)
section 2, section 3, AC-2 and AC-4,
[331-question-check-inherits-rewrite-answers](../331-question-check-inherits-rewrite-answers/spec.md)
AC-2 and AC-4, and
[062-capability-answer-settles-nothing](../062-capability-answer-settles-nothing/spec.md)
AC-1. All four are built (issues #316, #504 and #740 are closed, and spec
062 already carries the plain marks of specs 121 and 331), so the marks are
plain and apply when this spec is built.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (the maintainer is asked only the three kinds of question, after an
independent check) and section 5 ("A PR may otherwise change one only by
citing a maintainer answer the scheduler can verify: an answered entry in the
questions log, referenced by its question comment id");
[006-no-human-stops](../006-no-human-stops/spec.md) AC-10 (the review input
lists each cited id as verified or not);
[145-rewrite-keeps-answered-questions](../145-rewrite-keeps-answered-questions/spec.md)
section 3 and AC-6 (the issue binding and the one verification rule);
[254-cited-answer-shows-reply-as-it-stands](../254-cited-answer-shows-reply-as-it-stands/spec.md)
AC-1 to AC-3 (how a reply comment is read and whose edits count);
[331-question-check-inherits-rewrite-answers](../331-question-check-inherits-rewrite-answers/spec.md)
AC-3 (the question check's lines);
[121-protected-statement-answer-is-recorded](../121-protected-statement-answer-is-recorded/spec.md)
AC-5 (a protected-change answer is a decision whatever its kind).

## 1. Goal

Issue #970 was filed to record a decision the maintainer had already made:
the order of milestones 4 to 8, answered on issue #447 under question
#7582302710. Its body names both the question and the issue. The scheduler
verifies a cited answer only when the questions log holds it on the chain's
own issue or on an issue the filer rewrote into it (spec 145), so for #970
the id was `NOT verified`. Adding an entry to the design tree needs a verified
answer (security criterion 7), so the spec stage asked the maintainer to
approve their own decision again, and the question check, which is shown only
the issue's own and inherited answers (spec 331), let the question through.

After this spec, an answer given on another issue counts as verified for the
chain's issue when the issue's body names the question and the issue it was
answered on, and the maintainer's reply comment still stands on that issue as
the maintainer's own. The review's cited-answers list, the ADR scope rule and
the question check all read it by that one rule, and the spec, design, plan
and implement stages are shown it before they ask. An answer that cannot be
read stays unverified, and a change that needs it is still a question.

## 2. Out of scope

- **What a verified answer authorizes.** The spec review criteria and the
  security review criteria are unchanged, criterion 7 of each included: adding,
  changing or removing a protected decision still needs a cited id that the
  cited-answers list marks verified, and the PR must carry that answer out.
- **Answers given on Telegram.** Amended by [542-telegram-answer-named-by-another-issue](../542-telegram-answer-named-by-another-issue/spec.md) section 3: a named Telegram answer is verified while the scheduler's unedited, marked comment recording it stands on its issue. Such an answer has no reply comment of the
  maintainer's on this repository (the scheduler posts it as its own comment,
  spec 254 section 2), so it is not verified by this rule (AC-2). The findings
  of this spec's run report how many answers that leaves out.
- **Other repositories.** Only the questions log of this scheduler and reply
  comments on its own repository are read.
- **The questions log, the rewrite lineage and the filer.** No entry is
  copied, re-keyed or written; `rewriteLineage` and the triage rows are
  unchanged.
- **Recording an answer** (spec 006 AC-18, `recordIds`, `carriesMarks`). An
  answer still to record is one the chain received on its own issue.
- **`earlier_answers`** (spec 284 AC-4) and `answeredForIssue`, which stay
  issue-local. The named answers reach the asking stages as their own input
  (AC-7).
- **How an answer is read.** Spec 121 AC-5 (a protected-change answer is a
  decision), spec 062 AC-1 and AC-2 (decisions apart from reported actions)
  and spec 254 AC-1 to AC-3 (the reply as it stands, and whose edits count)
  apply to a named answer as to any other.
- **Issue #970 itself**, closed by spec 243.

## 3. The decision and why the protection holds *(agent's call)*

**Naming.** An issue's body *names* an answered entry of the questions log
when it holds both of these, anywhere in its text:

- `question #<id>`, where `<id>` is the entry's `question_comment_id`, not
  followed by a digit (the form the diff's citations already take);
- `#<n>`, where `<n>` is the entry's `issue`, not followed by a digit, and
  not preceded by a letter, a digit, `_`, `/` or the word `question ` (so
  `question #447` does not name issue #447, and `owner/repo#447` and
  `abc#447` do not either).

The body is the one the scheduler read from GitHub for the stage run in hand
(the `issue.body` of the stage input, the `issueBody` of the stage's result
handling). Nothing a stage returns supplies it.

**The reply stands.** Amended by [542-telegram-answer-named-by-another-issue](../542-telegram-answer-named-by-another-issue/spec.md) section 3: a Telegram entry with a `reply_comment_id` is decided by whether the App's unedited, marked record comment stands. A named entry's reply *stands* when all of these hold:

- the entry has a `reply_comment_id` and its `channel` is not `telegram`
  (spec 254's `replyToRead` gives the comment);
- `commentAsItStands` returns the comment (not a 404, not an error);
- the comment's author is `cfg.maintainer`;
- the comment was never edited, or its edit history has at most 100 edits,
  every editor is `cfg.maintainer` (no null editor) and no edit was deleted by
  another account. This is spec 254 AC-3's test of whose text it is.

**The rule.** A cited id is verified for the chain's issue *I* when the
questions log has an `answered` entry for it and one of these holds, tried in
this order:

1. the entry's `issue` is *I* (spec 006's build);
2. the entry is inherited through *I*'s rewrite lineage (spec 145);
3. *I*'s body names the entry and the entry's reply stands (this spec).

At most ten entries are read under rule 3 for one stage input: the *named
entries* are the `answered` entries, in log order, that rules 1 and 2 do not
verify and that the body names, and only the first ten of them are read. A
later one is unverified.

**Why this does not weaken the protection** Amended by [542-telegram-answer-named-by-another-issue](../542-telegram-answer-named-by-another-issue/spec.md) section 3: for a Telegram answer what must still be on the issue is the scheduler's unedited record of it, not a comment of the maintainer's. (security criteria 5, 7 and 9):

- *The source of authority is the same, and one more is added to it.* An id
  is still verified only by an `answered` entry in the questions log, which
  only the scheduler writes and only for a reply it read as the maintainer's.
  Rule 3 further requires the maintainer's own comment to be on the issue
  now. A deleted reply, a reply another account edited, or a read that fails
  verifies nothing.
- *The body grants nothing.* Spec 145 section 3 refused a `supersedes` field
  in an issue's body as a source of lineage, because the body is text agents
  write (the filer writes it, and any stage holding the App's token could edit
  it). That stands: the body creates no lineage and no answer. Here it only
  selects, by id, which of the maintainer's standing answers the chain may
  cite. A body that names an id with no `answered` entry, or an entry on
  another issue than the one it names, selects nothing.
- *No new authority is granted.* The answer authorizes what it says and
  nothing else. Both reviews are shown the question and the answer word for
  word, with the issue it was asked on and the fact that it reached this
  issue by being named (AC-4), and security criterion 7 still requires the PR
  to carry that answer out. A body that names an unrelated answer gains a
  citation the reviews reject, as they reject an own-issue answer cited for a
  change it does not decide. Criterion 8 of the security review still lets
  only a newer verified id change marked text.
- *The unreadable case fails closed.* Every case AC-2 lists leaves the id
  `NOT verified`, and the asking stage is told so (AC-7), so the change is
  asked as a question, as today.

**Options not taken.** Amended by [542-telegram-answer-named-by-another-issue](../542-telegram-answer-named-by-another-issue/spec.md) section 3: for a Telegram answer, which has no reply of the maintainer's, the standing record is the scheduler's unedited comment, and the log alone still verifies no named answer. Dropping the issue binding (any answered id verifies
for any issue) removes a restriction spec 006's build added deliberately and
spec 145 kept. Verifying from the log alone when the body names the entry
would not meet the issue's condition that the answer be the maintainer's own
reply and still stand. Having the filer copy the answer into the questions
log under the new issue would create an entry no maintainer reply produced.
Requiring that the body named the answer when the issue was filed would need
the scheduler to keep each issue's body at filing; the reviews' reading of the
answer is the control in every case, so that record would add state without
adding a check.

**Spec 006.** AC-10 says a cited id "is verified when `questions/log.jsonl`
has an `answered` entry with that question comment id". Every id this spec
verifies has such an entry, so AC-10's text stays true and
specs/006-no-human-stops/spec.md is not marked.

## 4. Acceptance criteria

In the examples the chain's issue is #970, its body holds the text
`recorded under question #101 on issue #447`, the questions log has
`{event: "answered", issue: 447, question_comment_id: 101, reply_comment_id: 111, at: T0}`
with a technical question `Where?` and the answer `Local`, no rewrite row
names #970, and comment 111 was written by the maintainer and never edited.
`<maintainer>` is `cfg.maintainer`.

- AC-1. **A named answer whose reply stands is verified.** Given the example,
  when the scheduler decides whether id 101 is verified for #970, then it is.
  Given instead that comment 111 was edited and every edit in its history was
  made by `<maintainer>`, then it is verified as well. The entry's kind, its
  `protected_change` flag and its `at` do not change the result.

- AC-2. Amended by [542-telegram-answer-named-by-another-issue](../542-telegram-answer-named-by-another-issue/spec.md) AC-2: a Telegram entry with a `reply_comment_id` is read, and its reasons are those of that criterion. **Everything else stays unverified, and the line says why.** Given
  the example changed in one of these ways, then id 101 is not verified for
  #970, and the cited-answers line for it is
  `#101: NOT verified; treat as no citation (asked on #447 and named in this issue's body, but <reason>)`
  with the `<reason>` shown:
  - the entry's `channel` is `telegram`, or it has no `reply_comment_id`:
    `it has no reply comment of the maintainer's to read`;
  - GitHub answers 404 for comment 111: `reply #111 no longer exists`;
  - the read fails in any other way:
    `reply #111 could not be read (<first line of the error message>)`;
  - the comment's author is not `<maintainer>`, an edit was made by another
    account or by a null editor, an edit was deleted by another account, or
    the history has more than 100 edits:
    `reply #111 is not the maintainer's own, or its edit history cannot be checked`;
  - ten named entries precede it in the log: `more than ten answers are named`.

  Given the body holds `question #101` and not `#447`, or `#447` and not
  `question #101`, or `question #1012`, or `#4470`, or only `question #447`
  beside `question #101`, then the entry is not named: nothing is read from
  GitHub for it and the line is today's
  `#101: NOT verified; treat as no citation`. The same holds for an id with
  no log entry or only a `sent` entry, whatever the body says. In none of
  these cases does a stage fail, wait or retry on the read.

- AC-3. **One rule in one place, and no read where none is needed.** Given
  the review's cited-answers list, the ADR scope rule
  (`verifiedDecisionFiles`), the question check's lists (AC-5) and the asking
  stages' input (AC-7), then each decides a named answer through the same
  function, which is given the issue's body, applies section 3's rule in its
  order and writes nothing. Given an id that rule 1 or rule 2 verifies, or an
  entry the body does not name, then that function reads nothing from GitHub
  for it. Given a fix whose added ADR lines carry
  `(maintainer answer, question #101)` in the example, then the ADR stays in
  the PR's scope; with comment 111 deleted, the fix fails with
  `docs/decisions/<file>: outside plan file scope`, as today. A reply comment
  is read at most once while one stage input or one result is handled.

- AC-4. **The cited-answers list says where the answer came from.** Given a
  review of #970 whose diff cites `question #101` in the example, then the
  review input's `answered_questions` line reads
  `#101: verified (asked on #447; named in this issue's body). Question: Where?. Answer: Local`.
  Given comment 111 was edited by the maintainer and now reads `Local, on the
  host`, then that line is followed by spec 254 AC-1's text,
  ` | Reply #111 as it stands, edited by the maintainer (last edit <lastEditedAt>): Local, on the host`,
  built from the same read. Lines for an own-issue answer and for an answer
  inherited by rewrite keep their text.

- AC-5. **The question check is shown the named answers.** Given a question
  check for #970 in the example, then `answered_questions` holds, in
  questions-log order among the issue's other entries,
  `#101 (technical) (asked on #447; named in this issue's body): Question: Where? Answer: Local`.
  A named capability answer without `protected_change: true` is listed in
  `reported_actions` as
  `#102 (capability, answered <at>) (asked on #447; named in this issue's body): Question: … Answer: …`,
  and one with it is a decision, as spec 121 AC-5 and spec 062 AC-1 have it.
  A line whose reply the maintainer edited ends with spec 254 AC-1's text, as
  in AC-4. A named entry that AC-2 leaves unverified is in neither list. Own
  and inherited lines keep their text, and a missing or unreadable triage
  file changes nothing for a named answer.

- AC-6. Amended by [542-telegram-answer-named-by-another-issue](../542-telegram-answer-named-by-another-issue/spec.md) AC-4: the review prompt also says what stands for an answer given on Telegram. **The review and the question check are told what a named line is.**
  Given `agents/stages/review.md`, then under `Cited maintainer answers:` it
  says, in substance: a line marked `(asked on #<n>; named in this issue's
  body)` is an answer the maintainer gave on another issue, which the
  scheduler verified because this issue's body names it and the maintainer's
  reply still stands there; it authorizes only what that answer decides, so
  the diff must carry that answer out and nothing wider; a `NOT verified`
  line with a reason in parentheses is no citation. Given
  `agents/stages/question-check.md`, then the introductions of both lists
  say that they also hold answers given on another issue that this issue's
  body names, marked that way, and that being named carries the answer and
  no broader authority: the check judges whether it settles this question.
  Every sentence these two prompts hold today stays as it is; the new
  sentences are added beside them.

- AC-7. **The asking stages are shown the named answers before they ask.**
  Given a spec, design, plan or implement stage of #970 in the example, then
  its stage input carries `named_answers`, one line for each named entry in
  log order:
  `#101 (technical, answered T0, asked on #447): Question: Where? Answer: Local`,
  with `, protected change` after the kind where the flag is set, `unknown`
  for an entry with no logged question, the answer cut as `earlier_answers`
  cuts it (spec 284 AC-4), and spec 254 AC-1's text appended where the
  maintainer edited the reply. A named entry that AC-2 leaves unverified is
  listed as `#101 (asked on #447): NOT verified (<reason>)`, with AC-2's
  reason. With no named entry the field is absent and the prompt shows
  `(none)`. The four stage prompts each gain the line
  `Answers the maintainer gave on another issue that this issue's body names, if any: {{named_answers}}`
  after the `earlier_answers` line, and a paragraph that says, in substance:
  a line listed there without `NOT verified` is a maintainer answer the
  scheduler verifies for this issue, so work that only carries out what it
  decides (recording it where it belongs with the mark
  `(maintainer answer, question #<id>)`) cites it and asks no new question;
  a named answer that changes a statement in a top design is recorded in
  the spec and planned for the implementation PR, because the spec-scope
  gate opens the top designs only for the chain's own product answer, which
  this spec leaves unchanged;
  it authorizes nothing beyond what it says, and any further change to a
  recorded maintainer decision is still a question; a line marked
  `NOT verified` is no answer, and a change that needs it is asked as a
  question. `earlier_answers` and its paragraph are unchanged.

- AC-8. **Nothing is written, and nothing else widens.** Given any of the
  above, then no questions-log or triage entry is written, copied or
  re-keyed, the chain's answer, pending answers and recording ids are
  unchanged, and the review and stage runs proceed whatever GitHub returns
  for a reply comment.

## 5. Interfaces and files

- `tools/scheduler/src/chain/named-answers.ts` (new): pure functions for
  section 3's naming test (a body and an answered entry give true or false)
  and for the named entries of a body (the answered entries in log order,
  with the first ten marked as those to read).
- `tools/scheduler/src/chain/reply-as-it-stands.ts`: a pure function that,
  from an entry, the maintainer's login and the result of reading its reply,
  says whether the reply stands or gives AC-2's reason. The existing
  `replyToRead` and `replySuffix` keep their behaviour.
- `tools/scheduler/src/chain/driver.ts`: `citedAnswer` takes the issue's body
  and applies rule 3 after its two existing rules, returning the read with a
  named answer so the caller builds spec 254's suffix from it;
  `answeredQuestions` writes AC-2's and AC-4's lines; `verifiedDecisionFiles`
  passes the body it is handed (AC-3); `issueAnswers` adds the named entries
  (AC-5); a new function builds `named_answers` for the four asking stages
  (AC-7).
- `tools/scheduler/src/stages/prompt.ts`: the stage input's optional
  `named_answers` string and its `(none)` default.
- `tools/scheduler/src/schema/` and `schemas/scheduler/stage-input.json`: the
  stage-input schema gains the optional string `named_answers`.
- `agents/stages/review.md` and `agents/stages/question-check.md`: the
  sentences of AC-6.
- `agents/stages/spec.md`, `agents/stages/design.md`, `agents/stages/plan.md`
  and `agents/stages/implement.md`: the line and the paragraph of AC-7.
- `tools/scheduler/test/`: a new `tools/scheduler/test/named-answers.test.ts`
  (each naming case of AC-2 and the ten-entry bound);
  `tools/scheduler/test/reply-as-it-stands.test.ts` (each case of AC-1 and
  each reason of AC-2); `tools/scheduler/test/driver-1.test.ts` (the lines of
  AC-2, AC-4, AC-5 and AC-7 through the fake GitHub, that a failed read still
  runs the review, and that nothing is written, AC-8);
  `tools/scheduler/test/driver-2.test.ts` (the "Task 6 ruling" test gains the
  two ADR cases of AC-3); `tools/scheduler/test/stages.test.ts` (pins for the
  sentences of AC-6 and AC-7 and the rendered `named_answers`);
  `tools/scheduler/test/schema.test.ts` (the new field); and the fake GitHub
  helpers these tests use.

Searches for spec 145, spec 254, spec 331 and spec 062 in the test files, for
the changed source files and prompts, and for the literals
`NOT verified; treat as no citation`, `asked on #`, `answered_questions`,
`reported_actions` and `earlier_answers` found the test files above and the
recorded end-to-end chain tests. No existing assertion becomes false: the
issue bodies of the existing tests name no answered question of another
issue, so their lines, their stage inputs (which carry no `named_answers`)
and the prompts' existing sentences are unchanged; the files above gain
assertions.

Every path above under tools/scheduler/ or agents/ is sensitive, so the
implementation PR gets the security review. It judges, under criteria 5, 7
and 9, that the change is the one section 3 describes.

## 6. Verification

- Tests that `pnpm test` runs, which CI's required `test` check carries:
  the new and extended cases section 5 names, asserting the exact lines of
  AC-2, AC-4, AC-5 and AC-7 in the actual stage input and the rendered
  prompt, and every existing cited-answers, lineage, ADR-scope, question-check
  and recorded end-to-end test with its assertions unchanged.
- The implement stage reports in the pull request's description that the new
  AC-1 case of `driver-1.test.ts` fails before the change (the line reads
  `NOT verified`). The review reads that report as a claim; AC-1 rests on the
  test.
- The review stage reads the handed diff and changed-path list against
  section 5, and reads `driver.ts` against section 3: rule 3 is tried only
  after rules 1 and 2, every case of AC-2 returns unverified, the body comes
  from the scheduler's own read of the issue, nothing is written to the
  questions log or the triage file, and neither review criteria file is in
  the diff.

## 7. Open decisions

None.
