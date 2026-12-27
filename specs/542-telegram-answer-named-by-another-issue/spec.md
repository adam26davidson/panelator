# 542. A Telegram answer that another issue's body names is verified while the scheduler's unedited record of it stands on its issue

Status: written 2026-12-27 from the delivery-system design for issue #1643;
specs derived from that design need no maintainer approval (design section
11). Section 3 records the decision *(agent's call)*. It marks
[395-issue-body-names-a-maintainer-answer](../395-issue-body-names-a-maintainer-answer/spec.md)
section 2 (the bullet "Answers given on Telegram"), section 3 (the
paragraphs "The reply stands", "Why this does not weaken the protection" and
"Options not taken"), AC-2 and AC-6. Spec 395 is built (issue #992 is
closed), so the marks are plain and apply when this spec is built.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("A PR may otherwise change one only by citing a maintainer answer
the scheduler can verify: an answered entry in the questions log, referenced
by its question comment id");
[395-issue-body-names-a-maintainer-answer](../395-issue-body-names-a-maintainer-answer/spec.md)
section 3 (the naming test and rule 3);
[254-cited-answer-shows-reply-as-it-stands](../254-cited-answer-shows-reply-as-it-stands/spec.md)
section 2 (a Telegram answer is posted to its issue as the scheduler's own
comment);
[007-telegram-channel](../007-telegram-channel/spec.md) (the Telegram answer
path).

## 1. Goal

Spec 395 lets an issue whose body names a maintainer answer given on another
issue cite that answer as verified, when the maintainer's own reply comment
still stands there. An answer given on Telegram has no such comment: the
scheduler takes the reply from the maintainer's configured chat only, posts it
to the question's issue as its own comment (`Answer from the maintainer
(Telegram)`, the text quoted whole, and the marker
`<!-- panelator-telegram-answer:<update_id> -->`), and logs the `answered`
entry with that comment's id as `reply_comment_id` and `channel: "telegram"`
(`tools/scheduler/src/telegram/answers.ts`). Spec 395 therefore leaves every
such answer `NOT verified` for another issue (its AC-2, reason `it has no reply
comment of the maintainer's to read`), and an issue filed to record a decision
the maintainer made on Telegram makes its spec stage ask the same thing again,
the failure of #970 that #992 was filed to remove. By the count in #1643, 10 of
31 answered entries were given on Telegram.

After this spec, a named Telegram answer is verified for the chain's issue
when the scheduler's comment that records it still stands on the issue it was
answered on, as the scheduler wrote it: it exists, the App wrote it, nobody
edited it and it carries the Telegram-answer marker. Every other case stays
unverified with a reason, and an answer given in a reply comment is decided as
spec 395 decides it.

## 2. Out of scope

- **Rules 1 and 2 of spec 395 section 3.** An answer on the chain's own issue,
  or inherited through its rewrite lineage, is verified from the log as today,
  whatever its channel.
- **What a verified answer authorizes.** The spec review criteria and the
  security review criteria are unchanged, criterion 7 of each included; a
  named Telegram answer authorizes only what it says, as any named answer
  does.
- **Spec 254's suffix.** `replyToRead` still returns null for a Telegram
  entry, so no own-issue or inherited Telegram line is read or gains a suffix.
  A named Telegram answer is verified only unedited, so its line gains none
  either.
- **The naming test, the ten-entry bound, the lines' provenance text**
  (`(asked on #<n>; named in this issue's body)`), `named_answers`, the four
  asking prompts and `agents/stages/question-check.md`: unchanged.
- **The Telegram answer path** (`tools/scheduler/src/telegram/answers.ts`), the
  questions log and the triage file: nothing is written, and the comment the
  scheduler posts keeps its form.
- **An answer edited on Telegram.** The scheduler does not follow edits of a
  Telegram message; the logged text is the answer, as it is under rule 1.

## 3. The decision and why the protection holds *(agent's call)*

**The record stands.** A named entry whose `channel` is `telegram` and that has
a `reply_comment_id` is decided by reading that comment through
`commentAsItStands` (spec 395's cache, at most once per stage input or result).
Its record *stands* when all of these hold:

- the read returns the comment (not a 404, not an error);
- the comment's author is the App, `cfg.app.bot_login`, compared with a
  trailing `[bot]` removed from both logins (GitHub's GraphQL gives a bot's
  login without the suffix that its REST API carries);
- the comment was never edited (`lastEditedAt` is null);
- its body holds the marker `<!-- panelator-telegram-answer:<digits> -->`.

A named entry of any other channel keeps spec 395's test of the maintainer's
own reply. An entry with no `reply_comment_id` stands for neither.

**Why this does not weaken the protection** (security criteria 5, 7 and 9):

- *The source of authority is the same.* An id is verified only by an
  `answered` entry in the questions log, which only the scheduler writes. For a
  Telegram entry it writes it only for a message from the configured chat
  (`tools/scheduler/src/telegram/poller.ts` drops every other chat), which is
  the evidence rule 1 already accepts for a Telegram answer on the chain's own
  issue. The comment is not a source: a comment the App posts elsewhere, or a
  second copy, is not the logged `reply_comment_id` and verifies nothing.
- *The standing record is the issue's own.* The condition #992 set, that the
  answer still stand on the issue it was given on, is met by the one record of
  a Telegram answer that the issue holds. Deleting that comment withdraws the
  answer from every issue that names it, as deleting a reply comment does
  under spec 395.
- *An edit fails closed.* The App's token, which stages hold, can edit the
  App's comments, so an edited record, by anyone, verifies nothing. The
  maintainer withdraws or changes a Telegram answer by deleting the record or
  by answering again; neither is weaker than today.
- *The body still grants nothing.* Spec 395 section 3's naming test is
  unchanged: the body selects, by id and issue, which logged answers may be
  read, and both reviews read the question and the answer word for word with
  the issue it was asked on (spec 395 AC-4 and AC-5), so the review judges
  whether the answer decides what the diff does.

**Options not taken.** Leaving the rule as it is keeps a third of the
maintainer's answers out of spec 395's reach, so an issue filed to record one
asks the maintainer again to approve a decision already made, the cost #992
was filed to remove. Verifying a named Telegram answer from the log
alone would verify an answer whose only record on its issue is gone or
altered, which rule 3 refuses for a reply comment. Accepting a record the
maintainer edited would need spec 254's suffix for Telegram lines and a test
of whose edit it was, for a case that has not occurred; it stays unverified,
and the maintainer can answer again. Comparing the record's quoted text with
the logged answer adds nothing once the comment is unedited and the App's.

## 4. Acceptance criteria

In the examples the chain's issue is #970, its body holds the text
`recorded under question #101 on issue #447`, the questions log has
`{event: "answered", issue: 447, question_comment_id: 101, reply_comment_id: 111, channel: "telegram", at: T0}`
with a technical question `Where?` and the answer `Local`, no rewrite row
names #970, and comment 111 was written by `cfg.app.bot_login`, was never
edited and holds `<!-- panelator-telegram-answer:5 -->`.

- AC-1. **A named Telegram answer whose record stands is verified.** Given the
  example, when the scheduler decides whether id 101 is verified for #970, then
  it is, and the review input's `answered_questions` line reads
  `#101: verified (asked on #447; named in this issue's body). Question: Where?. Answer: Local`,
  with no suffix. Given instead that GitHub gives the comment's author as
  `cfg.app.bot_login` without its `[bot]` suffix, or with it, then the result is
  the same. The question check's line (spec 395 AC-5), the asking stages'
  `named_answers` line (spec 395 AC-7) and the ADR scope rule (spec 395 AC-3)
  take the same result through the same function, and comment 111 is read once.

- AC-2. **Every other Telegram case stays unverified, and the line says why.**
  Given the example changed in one of these ways, then id 101 is not verified
  for #970 and its line is
  `#101: NOT verified; treat as no citation (asked on #447 and named in this issue's body, but <reason>)`
  with the `<reason>` shown:
  - the entry has no `reply_comment_id`:
    `it has no reply comment of the maintainer's to read` (nothing is read);
  - GitHub answers 404 for comment 111: `reply #111 no longer exists`;
  - the read fails in any other way:
    `reply #111 could not be read (<first line of the error message>)`;
  - the comment's author is another account (the maintainer included), it was
    edited (by anyone), or its body lacks the marker:
    `reply #111 is not the scheduler's unedited record of the maintainer's Telegram answer`;
  - ten named entries precede it in the log: `more than ten answers are named`.

  In none of these cases does a stage fail, wait or retry on the read.

- AC-3. **A reply comment is decided as before.** Given the example with the
  entry's `channel` `issue` (or absent), then spec 395 AC-1 and AC-2 decide it
  unchanged: comment 111 written by `cfg.app.bot_login` is
  `reply #111 is not the maintainer's own, or its edit history cannot be checked`.
  Given an own-issue or inherited Telegram entry, then nothing is read for it
  and its line is today's.

- AC-4. **The review is told what stands for a Telegram answer.** Given
  `agents/stages/review.md`, then after the sentence on lines marked
  `(asked on #<n>; named in this issue's body)` it adds, in substance: for an
  answer the maintainer gave on Telegram, what still stands is the
  scheduler's unedited comment recording it on that issue, and the line's
  answer is the logged Telegram text. Every sentence the prompt holds today
  stays as it is.

- AC-5. **Nothing is written.** Given any of the above, then no questions-log
  or triage entry is written, copied or re-keyed, and the Telegram answer path
  is unchanged.

## 5. Interfaces and files

- `tools/scheduler/src/chain/reply-as-it-stands.ts`: `replyStands` takes the
  App's login beside the maintainer's and applies section 3's test of the
  record to a Telegram entry, with AC-2's reasons; its other cases keep their
  results. `replyToRead` and `replySuffix` keep their behaviour.
- `tools/scheduler/src/chain/driver.ts`: `namedOutcomes` reads a named entry's
  `reply_comment_id` whatever its channel (only an entry without one reads
  nothing) and passes `cfg.app.bot_login` to `replyStands`. `citedAnswer`,
  `answeredQuestions`, `issueAnswers`, `verifiedDecisionFiles` and the builder
  of `named_answers` are otherwise unchanged.
- `agents/stages/review.md`: the sentence of AC-4.
- Tests:
  - `tools/scheduler/test/reply-as-it-stands.test.ts`: its `replyStands` cases
    call the new signature; the assertion that
    `replyStands(entry({ channel: "telegram" }), M, null)` gives
    `it has no reply comment of the maintainer's to read` changes to an entry
    without `reply_comment_id`, and the file gains each case of AC-1 and AC-2's
    Telegram reasons and AC-3's App-authored reply comment.
  - `tools/scheduler/test/driver-1.test.ts`: in the describe "a maintainer
    answer the issue's body names (spec 395 AC-1, AC-2, AC-4, AC-8)", the
    assertion that `{ channel: "telegram" }` gives `it has no reply comment of
    the maintainer's to read` no longer holds (comment 111 is now read, and the
    fake's default author is the maintainer); it becomes AC-2's Telegram cases,
    with AC-1's verified line, the read of `/repos/o/r/issues/comments/111` and
    AC-5's unchanged log. The describe "named answers reach the question check
    and the asking stages (spec 395 AC-5, AC-7)" gains a Telegram entry whose
    record stands.
  - `tools/scheduler/test/stages.test.ts`: a pin for AC-4's sentence beside the
    spec 395 AC-6 pins, which stay.
  - `tools/scheduler/test/helpers/driver-harness.ts`, only if the fake's reply
    comments need a field for these cases (its `replyComments` already take an
    `author`, `body` and `lastEditedAt`).

Searches for spec 395 in the test files, for its AC-2 reason literal
`it has no reply comment of the maintainer's to read`, for `replyStands`,
`replyToRead` and `namedOutcomes`, and for the review prompt's sentence found
the files above; `tools/scheduler/test/named-answers.test.ts`,
`tools/scheduler/test/driver-2.test.ts` and `tools/scheduler/test/schema.test.ts`
hold no assertion this spec makes false, and no new store is added.

Every path above is under tools/scheduler/ or agents/, both sensitive, so the
implementation PR gets the security review, which judges under criteria 5, 7
and 9 that the change is the one section 3 describes.

## 6. Verification

- Tests that `pnpm test` runs, which CI's required `test` check carries: the
  cases section 5 names, asserting AC-1's and AC-2's exact lines in the actual
  review input, AC-1's line in the question check's and the asking stages'
  input, AC-3's unchanged results, AC-4's sentence, and AC-5's unchanged log
  and triage file; every other spec 395 and spec 254 test with its assertions
  unchanged.
- The implement stage reports in the pull request's description that AC-1's
  new case of `driver-1.test.ts` fails before the change (the line reads
  `NOT verified ... it has no reply comment of the maintainer's to read`). The
  review reads that report as a claim; AC-1 rests on the test.
- The review stage reads the handed diff and changed-path list against
  section 5, and reads `replyStands` and `namedOutcomes` against section 3: a
  Telegram entry stands only for an unedited, marked comment by the App, rules
  1 and 2 are untouched, nothing is written, and neither review criteria file
  is in the diff.

## 7. Open decisions

None.
