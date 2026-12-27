# 559. A first-contact reply with words after its approving word records no approval

Status: written 2026-12-27 from the delivery-system design for issue #1728;
specs derived from that design need no maintainer approval (design section
11). Settles the issue's "Possible design flaw" by the decision recorded in
[ADR 0056](../../docs/decisions/0056-qualified-first-contact-reply-is-no-approval.md).
It marks
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-5 (which replies approve),
[419-first-contact-approval-keeps-the-reply](../419-first-contact-approval-keeps-the-reply/spec.md)
AC-1 and AC-3 (an approval with more words),
[175-mentions-are-first-contact](../175-mentions-are-first-contact/spec.md)
AC-4 and
[350-approval-answer-mentions-nobody](../350-approval-answer-mentions-nobody/spec.md)
AC-1 (each carries spec 419's mark about an approval with more words). All
four specs are built (issues #257, #1135, #380 and #833 are closed), so the
marks are plain and this spec's build carries out the amended behaviour.
*(agent's call)*
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("First contact": the maintainer approves who, why and what would
be sent; once approved, later contact with that party proceeds) and section 2
(anti-goal: an agent contacts a new outside party without the maintainer's
approval); [ADR 0056](../../docs/decisions/0056-qualified-first-contact-reply-is-no-approval.md);
[ADR 0022](../../docs/decisions/0022-github-mention-is-first-contact.md)
(an approved `github-mention` party is listed to every later stage run);
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-5; [419-first-contact-approval-keeps-the-reply](../419-first-contact-approval-keeps-the-reply/spec.md)
AC-1 (the form `The maintainer's reply: `).

## 1. Goal

`actOnAnswer` (`tools/scheduler/src/chain/question.ts`) reads a reply to a
`first_contact` request as an approval when its first word is `approve`,
`approved`, `yes` or `ok`, whatever follows. `applyRequestAnswer`
(`tools/scheduler/src/chain/driver.ts`) then appends the party to
`contacts/parties.json`, whose entry has no field for a condition. A reply
such as `approve, but only on issue #7` is so recorded as a permanent
approval for every issue, and for a `github-mention` party every later stage
run of every issue is told it may mention the account (spec 175 AC-3, AC-5).
A reply such as `ok, but what would the message say?`, which is a question,
is recorded as an approval too.

After this spec, only an unqualified reply approves: the `Approve` button or
a reply that is one approving word. A reply that starts with an approving
word and has any further word records nothing; the resumed stage is told that
nothing was recorded and why, followed by the maintainer's whole reply, so it
can answer what the reply asks or ask again with the request
([ADR 0056](../../docs/decisions/0056-qualified-first-contact-reply-is-no-approval.md)).

## 2. Out of scope

- A scope or condition on an approval: `contacts/parties.json`, its schema,
  the mention list of spec 175 AC-3 and `checkContact` are unchanged. An
  approval stays per party, as design section 8 has it (ADR 0056 option 2).
- Parties already in `contacts/parties.json`, whatever reply approved them:
  they are not re-examined; `contacts remove` (spec 099 AC-9) withdraws one.
- The answers to a `first_contact` request that are not approvals today: a
  reply whose first word is `deny`, `denied` or `no` (outcome `denied`) and
  any other text (outcome `text`) are as today, with or without more words.
- `credential` and `funds` requests and questions with no request.
- The buttons (`REQUEST_BUTTONS`), the Telegram and issue-comment reply
  paths, and the text `approvedAnswer` returns.
- The stage prompts and the question check. A resumed stage receives the
  answer as it receives any maintainer answer; a stage that still needs the
  contact asks again under its prompt's existing rules (a `follow_up` when
  the reply asks something back).
- Entries already in the questions log.

## 3. Acceptance criteria

`<approving word>` below is `approve`, `approved`, `yes` or `ok`, compared
case-insensitively after trailing `.`, `,`, `!`, `;` and `:` are removed, as
`actOnAnswer` compares it today. A reply's words are the trimmed reply split
on white space, as `withReply` counts them. `<refusal>` is the text
`not approved (nothing recorded for <party>: a reply with words after its approving word is no approval, because an approval holds for every later run of every issue and carries no condition; the Approve button or a one-word approval approves; ask again with the request if the contact is still needed)`,
with `<party>` the request's `party` as written.

- AC-1. **A qualified reply records nothing.** Amends spec 099 AC-5, spec 175
  AC-4 and spec 350 AC-1, and supersedes spec 419 AC-1. Given a `first_contact` request answered with a
  reply whose first word is an `<approving word>` and which has any word
  after its first, when the scheduler acts on it, then `actOnAnswer` returns
  `{ action: "refuse_condition", outcome: "text" }`, `applyRequestAnswer`
  writes nothing to `contacts/parties.json`, and the answer it returns is
  `<refusal>`, a blank line, `The maintainer's reply: ` and the whole reply,
  trimmed and otherwise unchanged (the form of `withReply`), with outcome
  `text`. That answer is what the resumed stage receives, the `answer` of the
  `answered` entry in the questions log and the `text` of that entry's
  `maintainer.contact` event, as `applyRequestAnswer`'s answer is today. For
  example, a request with party `example.org` on channel `email` answered
  `approve, but only on issue #7` gives
  `not approved (nothing recorded for example.org: a reply with words after its approving word is no approval, because an approval holds for every later run of every issue and carries no condition; the Approve button or a one-word approval approves; ask again with the request if the contact is still needed)\n\nThe maintainer's reply: approve, but only on issue #7`.
  The same holds on the `github-mention` channel, so a party refused this way
  is not named in a later stage run's mention list.

- AC-2. **A one-word approval approves, as today.** Given a `first_contact`
  request answered with a reply of one word that is an `<approving word>`
  (the `Approve` button, `approve`, `Yes.`, ` OK! `), when the scheduler acts
  on it, then `actOnAnswer` returns `{ action: "approve_party", outcome:
  "approved" }`, the party is appended to `contacts/parties.json` with the
  fields spec 099 AC-5 gives, and the answer is `approvedAnswer`'s text
  alone (spec 419 AC-2, spec 175 AC-4, spec 350 AC-1), with outcome
  `approved`.

- AC-3. **Every other answer is unchanged.** Amends spec 419 AC-3. Given a
  `first_contact` request answered with a reply whose first word is `deny`,
  `denied` or `no`, with or without more words, or with any reply whose first
  word is not an `<approving word>`, then the answer is the reply as given,
  the outcome is `denied` or `text` as today and no party is recorded. Given
  a `credential` or `funds` request, or a question with no request, then
  `actOnAnswer` and `applyRequestAnswer` return what they return today for
  every reply.

- AC-4. **The scheduler adds no at-sign.** Given AC-1's answer, then the
  only at-signs in it are those of the request's `party` and of the
  maintainer's reply; `<refusal>` itself holds none.

## 4. Interfaces and files

The scheduler's directory is a sensitive path, so each file the
implementation may change is named here.

- `tools/scheduler/src/chain/question.ts`: `actOnAnswer`'s `action` type
  gains `"refuse_condition"`, returned for AC-1's replies; a one-word
  approval returns `approve_party` (AC-2); every other branch is unchanged
  (AC-3). A new exported pure function `refusedAnswer(party: string): string`
  returns `<refusal>`. The doc comment of `withReply` may name this spec.
  `approvedAnswer`, `REQUEST_BUTTONS` and `doneAnswer` are unchanged.
- `tools/scheduler/src/chain/driver.ts`: `applyRequestAnswer` gains a
  `refuse_condition` branch that returns `{ answer:
  withReply(refusedAnswer(party), answer), outcome: "text" }` and calls no
  writer (AC-1). The `approve_party` branch, the `run_check` branch, the
  function's signature and its two callers in the scheduler's loop are
  unchanged.
- `tools/scheduler/test/question.test.ts`:
  - in the block `actOnAnswer (spec 099 AC-5)`, the assertion that
    `Yes, go ahead` gives `approve_party` changes to `{ action:
    "refuse_condition", outcome: "text" }` (AC-1);
  - in the block `applyRequestAnswer (spec 099 AC-5)`, the test titled
    `a first_contact approval keeps the maintainer's words beside the approval (spec 419 AC-1 to AC-4)`
    is rewritten for this spec (section 6): its assertions on
    `approve, but only on issue #7`, `Yes. Mention them once, in the pull request only.`
    and `  ok, go ahead.\nKeep it short.\n` expect AC-1's answer and no
    party recorded, and its assertions on `no, not yet`, `maybe later`,
    `Yes.` and ` OK! ` stand.

The searches for tests that pin what this spec changes (the numbers of
specs 099, 175, 350 and 419 in the test files, the names `actOnAnswer`,
`applyRequestAnswer`, `approvedAnswer` and `withReply`, the literal
`approved (recorded`, and replies starting with an approving word followed
by more words) find one more file that answers a `first_contact` request,
the scheduler's end-to-end test of requests (e2e-9 in the scheduler's test
directory). Its approval cases answer with the `Approve` button, a single
word, so its assertions stand and it is not changed. Its replies `Yes, a
third screen.` answer questions with no request, which AC-3 leaves as they
are.

No schema, event kind, stage prompt, configuration or persistent store
changes: `contacts/parties.json` gains no field, and the answer stays a
string in the fields that hold it today.

## 5. Reasoning (agent's calls)

- **Refuse, do not scope.** ADR 0056 gives the options and why: a condition
  is free text the scheduler cannot read reliably, and recording a scoped
  approval would change design section 8's meaning of an approval, which is
  the maintainer's; keeping the present behaviour is contact the maintainer
  did not approve. *(agent's call)*
- **One word, counted as `withReply` counts.** The rule that decides whether
  the reply is kept (spec 419) and the rule that decides whether it approves
  are the same count of words, so a reply that would carry a note to the
  stage is never also a recorded approval. *(agent's call)*
- **A fixed answer before the reply.** A stage that received only
  `approve, but only on issue #7` with outcome `text` could read it as an
  approval and contact the party. `<refusal>` says first that nothing was
  recorded and that a one-word approval is what records one, so the stage
  and every reader of the log see the result before the free text, in the
  form spec 254 AC-6 and spec 419 AC-1 use. *(agent's call)*
- **Outcome `text`.** Nothing was approved and nothing was denied; the six
  outcomes of spec 068 AC-3 stay six. *(agent's call)*
- **A new action name.** `actOnAnswer` already returns `none` with outcome
  `text` for an unrecognised reply, which `applyRequestAnswer` passes
  through unchanged; a separate action lets the driver add `<refusal>` only
  for the replies AC-1 names. *(agent's call)*

## 6. Verification

- `pnpm test` from the repository root passes (CI's required `test` check
  carries it). In `tools/scheduler/test/question.test.ts`:
  - `actOnAnswer(fc, "Yes, go ahead")` equals `{ action: "refuse_condition",
    outcome: "text" }`, and `Approve`, `OK`, `Deny` and `maybe later` give
    what they give today (AC-1, AC-2, AC-3);
  - the rewritten test in the block `applyRequestAnswer (spec 099 AC-5)`
    asserts, comparing the whole returned object with `toEqual` and calling
    `readParties` after each reply:
    - the `email` request for `example.org` answered
      `approve, but only on issue #7` gives AC-1's example with outcome
      `text`, and `readParties` returns `[]`;
    - the `github-mention` request for `github:octo` answered
      `Yes. Mention them once, in the pull request only.` gives `<refusal>`
      for `github:octo` followed by
      `\n\nThe maintainer's reply: Yes. Mention them once, in the pull request only.`,
      outcome `text`, and `readParties` returns `[]`;
    - `  ok, but what would the message say?\n` gives `<refusal>` for
      `example.org` followed by
      `\n\nThe maintainer's reply: ok, but what would the message say?`,
      outcome `text`, and nothing recorded;
    - `no, not yet` gives `{ answer: "no, not yet", outcome: "denied" }` and
      `maybe later` gives `{ answer: "maybe later", outcome: "text" }`, with
      nothing recorded (AC-3);
    - then `Yes.` and ` OK! ` each give `approvedAnswer`'s text alone with
      outcome `approved`, and `readParties` returns the one entry for
      `example.org` with the request's party and channel, the record's
      issue and question comment id and the approval time (AC-2);
    - `refusedAnswer("example.org")` holds no `@` (AC-4).
- The other tests of `tools/scheduler/test/question.test.ts` pass with their
  assertions unchanged, the `Approve` tests of spec 099 AC-5 and spec 175
  AC-4, the spec 254 AC-6 credential test and the `withReply` test among
  them, and so does the end-to-end test of requests (AC-2, AC-3).
- The implement stage runs the rewritten test once before changing
  `actOnAnswer` and reports in the pull request's description that it fails
  there at its first assertion of a qualified reply (the tree before the
  change records the party and returns outcome `approved`). The review reads
  that report as a claim; AC-1 is held by the test itself.
- The review checks by reading, on the list of changed files and the diff it
  is handed: the pull request changes no file other than the three of
  section 4; `approvedAnswer` and the `approve_party` and `run_check`
  branches of `applyRequestAnswer` are unchanged; and the new branch calls
  neither `approveParty` nor `writeParties`.

## 7. Open decisions

None.
