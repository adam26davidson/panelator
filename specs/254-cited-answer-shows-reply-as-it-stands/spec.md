# 254. The cited-answers list shows the maintainer's reply as it stands, and a credential "done" keeps the maintainer's words

Status: written 2026-12-13 from the delivery-system design for issue #504;
specs derived from that design need no maintainer approval (design section
11). It marks [006-no-human-stops](../006-no-human-stops/spec.md) AC-10 (the
paragraph "A citation counts only if the scheduler verifies it"),
[145-rewrite-keeps-answered-questions](../145-rewrite-keeps-answered-questions/spec.md)
AC-3 and
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-5. All three are built (spec 006 by hand, as its status line says; issues
#316 and #257 are closed), so the marks are plain and apply when this spec is
built.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("A PR may otherwise change one only by citing a maintainer answer
the scheduler can verify: an answered entry in the questions log, referenced
by its question comment id"); [006-no-human-stops](../006-no-human-stops/spec.md)
AC-10 (the review input lists each cited id with the question and the
answer); [145-rewrite-keeps-answered-questions](../145-rewrite-keeps-answered-questions/spec.md)
AC-3 (the line's form) and AC-6 (one verification rule);
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-5 (the scheduler acts on a request's answer before the stage resumes).

## 1. Goal

The review stage judges a quoted maintainer answer against the review input's
"Cited maintainer answers" list (`answered_questions`, built by
`answeredQuestions` in `tools/scheduler/src/chain/driver.ts`). The list shows
each verified id's answer as the questions log holds it. The log holds the
reply as the scheduler read it once, when it resumed the paused chain
(`pausedDecision` in `tools/scheduler/src/state/paused.ts`, then
`#resume` in `tools/scheduler/src/service/loop.ts`). Nothing reads the reply
again.

Two ways leave the list without words the maintainer wrote:

1. **An edited reply.** On issue #130 the questions log's `answered` entry for
   question #7076977958 (reply comment #7077830735) holds the answer `done`,
   logged 8 seconds after the reply comment was created. The comment on the
   issue now reads `done` followed by several sentences of instruction, which
   spec 068 quotes under that question id. The code records a reply's whole
   body (`replies[0].body`; `toComment` keeps the full body; `oneLine` only
   joins lines), so the likeliest cause is that the maintainer posted `done`
   and then edited the comment. Two reviews of PR #468 saw quoted text that
   the listed answer did not contain: a reviewer can wrongly reject a true
   quote, and cannot tell a true quote from an invented one.
2. **A credential "done".** For a `credential` request answered `done ...`,
   `applyRequestAnswer` replaces the whole reply with `doneAnswer`'s text
   (`done (verified)` and its variants). Whatever the maintainer wrote after
   `done` reaches neither the log, nor the resumed stage, nor the list.

This spec makes the list show, for a verified id, the reply comment as it
stands on the issue when the maintainer has edited it, and makes a credential
"done" keep the maintainer's words beside the scheduler's verdict. Which ids
are verified does not change: only an `answered` entry in the questions log
verifies a citation (spec 006 AC-10, spec 145 AC-6).

## 2. Out of scope

> Amended by [395-issue-body-names-a-maintainer-answer](../395-issue-body-names-a-maintainer-answer/spec.md) AC-1: for an answer given on another issue that the chain's issue body names, the reply comment read from GitHub decides whether the id is verified, and the question check's line for it may carry the reply as it stands.

- Which ids are verified. Nothing read from GitHub makes an id verified or
  unverified; the rule of spec 006 AC-10 as extended by spec 145 stands.
- Rewriting the questions log. The `answered` entry keeps the answer as the
  scheduler acted on it, as today; the reply as it stands is read at review
  time and is not logged.
- The answer a resumed stage receives for an ordinary (non-request) question.
  It stays the reply as read when the chain resumed: the stage starts at once,
  and an edit made after it starts could not reach it in any case. A later
  edit matters where a quote is judged, which is the review (AC-1).
- The question check's list of answered questions (`answeredForIssue`). It
  decides whether a new question is already settled, not whether a quote is
  true, and keeps the logged answer.
- An answer given on Telegram. The scheduler posts it to the issue as its own
  comment, quoting the Telegram text whole, and logs that text whole; the
  bot's comment is not the maintainer's, so it is not re-read (AC-2).
- A `first_contact` approval, which `applyRequestAnswer` also replaces with
  its own text (`approved (recorded; ...)`). The issue raises only the
  credential path; the approval path is left to its own issue (findings of
  this run).
- The `funds` path, which passes the answer through unchanged today.

## 3. Acceptance criteria

> Amended by [395-issue-body-names-a-maintainer-answer](../395-issue-body-names-a-maintainer-answer/spec.md) AC-4: `<how>` may also be `(asked on #<n>; named in this issue's body)`, and a named id that AC-2 of that spec leaves unverified may carry its reason.

The cited-answers line (spec 006 AC-10, spec 145 AC-3) is, for a verified id,
`#<id>: verified<how>. Question: <question>. Answer: <answer>`, where `<how>`
is empty or spec 145's `(asked on ...; rewritten as ...)`. "Today's line"
below means that line, unchanged. `<maintainer>` is `cfg.maintainer`.

- AC-1. **An edited reply is shown as it stands.** Given a review whose diff
  cites `(maintainer answer, question #101)`, the questions log's `answered`
  entry for 101 has `reply_comment_id` 111, `channel` `issue` (or no
  `channel`, as entries written before spec 007's Telegram channel have) and
  answer `done`, and comment 111 on GitHub reads now
  `done\nI renewed the login.\nRun the check first.`, was written by
  `<maintainer>`, has been edited (`lastEditedAt` 2026-11-22T10:31:00Z), and
  every edit in its edit history was made by `<maintainer>`, then the line
  for 101 is today's line followed by
  ` | Reply #111 as it stands, edited by the maintainer (last edit 2026-11-22T10:31:00Z): done I renewed the login. Run the check first.`
  The reply's text is joined to one line as the answer is (`oneLine`). The
  same holds for a line with spec 145's `<how>`. Given the joined reply equals
  the joined logged answer (the maintainer edited before the scheduler read
  it), then nothing is appended.

- AC-2. Amended by [395-issue-body-names-a-maintainer-answer](../395-issue-body-names-a-maintainer-answer/spec.md) AC-3: for an id named in the issue's body the reply is read before the id is decided, so a NOT verified line for such an id may carry a reason. **Nothing is read or appended where there is nothing to show.** Given
  a verified id whose log entry has no `reply_comment_id`, or whose `channel`
  is `telegram`, then the scheduler reads nothing from GitHub for it and the
  line is today's line. Given a verified id whose reply comment has never been
  edited (`lastEditedAt` null), then the line is today's line. Given an id
  listed `NOT verified; treat as no citation`, then nothing is read and the
  line is unchanged.

- AC-3. **Text the maintainer may not have written is not shown.** Given a
  verified id whose reply comment has been edited, then its current text is
  shown only under every condition of AC-1. Otherwise today's line is followed
  by a note and no text from the comment:
  - the comment's author is not `<maintainer>`, an edit in its history was
    made by another account or by an account GitHub no longer reports (a null
    editor), an edit was deleted from the history by another account, or the
    history has more than 100 edits:
    ` | Reply #111 was edited by someone other than the maintainer, or its edit history cannot be checked; its current text is not shown`;
  - the comment no longer exists (GitHub answers 404):
    ` | Reply #111 no longer exists`;
  - the read fails in any other way (a network error, a 5xx, a GraphQL
    error): ` | Reply #111 could not be read (<first line of the error message>)`.

  In none of these cases does the review fail, wait or retry: the line is
  written and the review runs.

- AC-4. Amended by [395-issue-body-names-a-maintainer-answer](../395-issue-body-names-a-maintainer-answer/spec.md) AC-3: `citedAnswer` reads the reply comment of an answer the issue's body names, and that read decides whether the id is verified. **Verification is unchanged.** Given the cases of spec 006 AC-10 and
  spec 145 AC-3 and AC-4, then each id is listed verified or not exactly as
  today, whatever GitHub returns for its reply comment. `citedAnswer` reads
  nothing from GitHub, and `verifiedDecisionFiles` is unchanged.

- AC-5. **The review is told what the appended text is.** Given the review
  prompt (`agents/stages/review.md`), then under `Cited maintainer answers:`
  it says, in substance: a verified line may end with the maintainer's reply
  comment as it stands on the issue, when the maintainer edited it after
  posting; a quote under a verified id is the maintainer's answer when it
  appears in that line's answer or in that reply; a line whose note says the
  reply's current text is not shown can be checked only against its answer.
  The existing sentence that only an id listed as verified counts as a
  citation stays as it is.

- AC-6. **A credential "done" keeps the maintainer's words.** Given a
  `credential` request answered with a text whose first word starts `done`
  (spec 099 AC-5), and the reply has any word after its first, then the
  answer the stage receives, the `answer` logged on the `answered` entry and
  the `text` of its `maintainer.contact` event are `doneAnswer`'s text, a
  blank line, `The maintainer's reply: ` and the whole reply, trimmed. For
  example, a check that passes on the reply
  `done. I renewed the login; run aws sts get-caller-identity first.` gives
  `done (verified)\n\nThe maintainer's reply: done. I renewed the login; run aws sts get-caller-identity first.`
  The same holds for `done (check failed: <reason>)`, `done (not checked: <reason>)`
  and `done (unverified: <name> is not in the catalogue)`. Given the reply is
  only its first word (the `Done` button, `done`, `Done.`), then the answer is
  `doneAnswer`'s text alone, as today. The `outcome` is unchanged in every
  case.

## 4. Interfaces and files

- `tools/scheduler/src/github/client.ts`: a new method
  `commentAsItStands(id: number): Promise<CommentAsItStands | null>`. It reads
  the comment with `GET /repos/{owner}/{repo}/issues/comments/{comment_id}`
  (for its `node_id`, author and body) and its edit history with one GraphQL
  query on that node:
  `node(id:$id){... on IssueComment{author{login} body lastEditedAt userContentEdits(first:100){totalCount nodes{editor{login} deletedBy{login}}}}}`.
  It returns `null` on a 404 from the REST call and throws on any other
  failure. These two calls are new outbound calls to GitHub, made with the
  App's installation token the client already holds, once per verified id
  that AC-2 does not exclude, per review.
- `tools/scheduler/src/github/types.ts`: `CommentAsItStands` =
  `{ id: number; author: string; body: string; lastEditedAt: string | null; editors: (string | null)[]; deletedBy: string[]; editCount: number }`,
  where `editors` holds each edit's editor login (`null` for a null editor)
  and `editCount` is `totalCount`.
- `tools/scheduler/src/chain/reply-as-it-stands.ts` (new): a pure
  `replySuffix(entry: QuestionLogEntry, maintainer: string, read: { ok: CommentAsItStands | null } | { error: string }): string`
  that returns the text AC-1 to AC-3 append (empty when nothing is appended),
  and `replyToRead(entry): number | null` that returns the comment id AC-2
  lets the scheduler read.
- `tools/scheduler/src/chain/driver.ts`: `answeredQuestions` calls
  `deps.gh.commentAsItStands` for each verified id `replyToRead` names,
  catches its error, and appends `replySuffix`'s text to the line.
  `applyRequestAnswer` applies AC-6 to the `run_check` answers.
  `citedAnswer` and `verifiedDecisionFiles` are not changed (AC-4).
- `tools/scheduler/src/chain/question.ts`: a pure
  `withReply(answer: string, reply: string): string` for AC-6 (the answer
  alone when the trimmed reply has no word after its first).
- `agents/stages/review.md`: the sentences of AC-5.
- `tools/scheduler/test/`: `client.test.ts` (the method's mapping, 404 and
  error), a new `reply-as-it-stands.test.ts` (every case of AC-1 to AC-3),
  `driver-1.test.ts` (the cited-answers lines through the fake GitHub, and
  that a failed read still writes the line and runs the review),
  `question.test.ts` (AC-6), and the fake GitHub helpers the driver tests use,
  which gain the comment and GraphQL node responses. An existing test whose
  fake GitHub has no such comment keeps its expected lines through AC-2 or a
  fake answer of an unedited comment, so the lines it asserts do not change.
- No new event kind, no schema change, no change to the questions log.

## 5. Reasoning (agent's calls)

- **Re-read at review time, not at resume.** The edit on issue #130 came after
  the scheduler had read and logged the reply. Only a later read sees it, and
  the review is where a quote is judged. Re-reading at resume would change the
  log's meaning (what the stage was given) and still miss edits made after the
  resume. *(agent's call)*
- **Only the maintainer's own edits are shown.** An account with write access
  to the repository, which includes the App whose token the agents use, can
  edit another user's issue comment. Showing a comment's current text without
  checking who edited it would let an agent put words in a verified answer
  and then quote them. The GraphQL edit history names each editor, so the
  text is shown only when every edit is the maintainer's; anything that cannot
  be checked is treated as not the maintainer's (AC-3). This keeps design
  section 5's rule that a citation is verified only from the questions log,
  and adds no way to verify one. *(agent's call)*
- **Shown beside the logged answer, not instead of it.** The logged answer is
  what the scheduler acted on and what the stage received; the reply as it
  stands is what the maintainer says now. A reviewer needs both to judge a
  quote written from either. *(agent's call)*
- **A read failure is a note, not a stop.** A review blocked on a GitHub read
  for a list it can still use would stall chains for a detail; the note tells
  the reviewer that only the logged answer can be checked. *(agent's call)*
- **A credential "done" appends the whole reply.** Keeping the reply whole
  (with its leading `done`) rather than only the words after it avoids
  guessing where the maintainer's sentence starts; the scheduler's verdict
  stays first, so a reader sees the check's result before the free text.
  *(agent's call)*

## 6. Verification

- `pnpm test` from the repo root, including:
  - `reply-as-it-stands.test.ts`: AC-1's example line, the equal-text case,
    each excluded case of AC-2, and each note of AC-3 (another editor, a null
    editor, another account's deletion, an author other than the maintainer,
    more than 100 edits, 404, a thrown error);
  - `client.test.ts`: `commentAsItStands` maps the REST and GraphQL answers,
    returns `null` on a 404 and throws on a 500;
  - `driver-1.test.ts`: the existing cited-answers tests pass with their
    lines unchanged; a new case with an edited maintainer reply gives AC-1's
    line; a case whose fake GitHub fails the read gives AC-3's note and the
    review still runs; the spec 145 lineage cases are unchanged (AC-4);
  - `question.test.ts`: `applyRequestAnswer` on `Done` gives `done (verified)`
    and on AC-6's example reply gives AC-6's answer, with `outcome` `verified`
    in both; the failed, skipped and unknown variants carry the reply the same
    way.
- After the build, on the scheduler's host: the next review whose diff cites
  question #7076977958 lists it with the reply as it stands, provided the
  maintainer's edit history on comment #7077830735 shows only the maintainer.

## 7. Open decisions

None.
