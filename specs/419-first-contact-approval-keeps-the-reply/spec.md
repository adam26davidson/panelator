# 419. A first-contact approval keeps the maintainer's words

Status: written 2026-12-24 from the delivery-system design for issue #1135;
specs derived from that design need no maintainer approval (design section
11). It marks
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-5,
[175-mentions-are-first-contact](../175-mentions-are-first-contact/spec.md)
AC-4 and
[350-approval-answer-mentions-nobody](../350-approval-answer-mentions-nobody/spec.md)
AC-1, the three criteria that give the text of the answer to an approved
`first_contact` request. All three specs are built (issues #257, #380 and
#833 are closed), so the marks are plain and this spec's build carries out
the amended text. *(agent's call)*
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("First contact": the agent asks who, why and what it would send,
and the maintainer approves) and section 5 (a citation is verified from an
answered entry in the questions log);
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-5 (the scheduler acts on a request's answer before the stage resumes);
[254-cited-answer-shows-reply-as-it-stands](../254-cited-answer-shows-reply-as-it-stands/spec.md)
AC-6 (a credential `done` keeps the maintainer's words) and section 2 (the
approval path "is left to its own issue").

## 1. Goal

When the maintainer answers a `first_contact` request with a reply whose
first word is `approve`, `approved`, `yes` or `ok`, `applyRequestAnswer`
(`tools/scheduler/src/chain/driver.ts`) records the party and returns
`approvedAnswer`'s fixed text (`approved (recorded; ...)`) as the answer. The
reply itself is dropped. Whatever the maintainer wrote after the first word,
such as a condition (`approve, but only on issue #7`), a limit or a note to
the stage, reaches neither the resumed stage, nor the `answered` entry of the
questions log, nor the review's cited-answers list, nor the question check's
list of earlier answers. The stage then acts on an approval it believes is
unqualified.

Spec 254 AC-6 fixed the same loss for a credential `done`: `withReply`
(`tools/scheduler/src/chain/question.ts`) appends the maintainer's whole reply
to the scheduler's verdict when the reply has any word after its first. This
spec applies the same rule to the approval path, so the maintainer's words
stand beside the scheduler's text wherever the answer goes.

## 2. Out of scope

- What an approval does. The party is recorded in `contacts/parties.json` on
  the first word alone, as spec 099 AC-5 says, and the scheduler does not
  read, interpret or enforce a condition in the rest of the reply. A stage
  run of another issue still sees an approved `github-mention` account in
  its prompt (spec 175 AC-5), whatever the reply said (findings of this run).
- Which first words count as an approval or a denial (`actOnAnswer`).
- The text `approvedAnswer` returns, in both its forms.
- The other answers to a request: a denial and any other text to a
  `first_contact` request, every answer to a `funds` request, and a
  credential `Can't do this` already pass the reply through unchanged, and a
  credential `done` is spec 254 AC-6's.
- Changing the maintainer's words. The reply is kept as written, an at-sign
  in it included (section 5).
- Entries already in the questions log: they record what a stage received
  and are not rewritten.
- The stage prompts. A resumed stage receives the answer as it receives any
  maintainer answer, and the review's rule for a quote under a verified id
  (the quote appears in the line's answer) covers the kept reply as it
  stands.

## 3. Acceptance criteria

`<approval>` below is the text `approvedAnswer` returns today for the
request's party and channel: `approved (recorded; you may mention <name> on
<cfg.repo>)` for a `github-mention` party spec 175 AC-3 accepts (spec 350
AC-1), and `approved (recorded; no channel can reach <party> yet: a
credential that can is a credential request)` otherwise (spec 099 AC-5).

- AC-1. Superseded by [559-qualified-first-contact-reply-is-no-approval](../559-qualified-first-contact-reply-is-no-approval/spec.md) AC-1: **An approval with more words keeps the whole reply.** Amends spec
  099 AC-5, spec 175 AC-4 and spec 350 AC-1. Given a `first_contact` request
  answered with a text that spec 099 AC-5 reads as an approval (its first
  word is `approve`, `approved`, `yes` or `ok`, case-insensitive, trailing
  punctuation ignored), and the trimmed reply has any word after its first,
  when the scheduler acts on it, then the answer `applyRequestAnswer`
  returns is `<approval>`, a blank line, `The maintainer's reply: ` and the
  whole reply, trimmed and otherwise unchanged. It is the answer the resumed
  stage receives, the `answer` of the `answered` entry in the questions log
  and the `text` of that entry's `maintainer.contact` event, as
  `applyRequestAnswer`'s answer is today. For example, a request with party
  `example.org` on channel `email`, answered
  `approve, but only on issue #7`, gives
  `approved (recorded; no channel can reach example.org yet: a credential that can is a credential request)\n\nThe maintainer's reply: approve, but only on issue #7`,
  and a request with party `github:octo` on channel `github-mention` in
  repository `o/r`, answered `Yes. Mention them once, in the pull request only.`,
  gives
  `approved (recorded; you may mention octo on o/r)\n\nThe maintainer's reply: Yes. Mention them once, in the pull request only.`

- AC-2. **A bare approval is as today.** Given a `first_contact` request
  answered with an approval that is only its first word (the `Approve`
  button, `approve`, `Yes.`, ` OK! `), then the answer is `<approval>`
  alone, with nothing appended.

- AC-3. Amended by [559-qualified-first-contact-reply-is-no-approval](../559-qualified-first-contact-reply-is-no-approval/spec.md) AC-3: a reply with words after its approving word records no party and its outcome is `text`. **What the approval does is unchanged.** Given the replies of AC-1
  and AC-2, then the party is appended to `contacts/parties.json` with the
  same fields as today (spec 099 AC-5) and the `outcome` is `approved`, with
  or without words after the first. The scheduler adds no at-sign of its
  own: `<approval>` is unchanged, and an at-sign appears in the answer only
  where the maintainer's reply holds one.

- AC-4. **Every other answer is unchanged.** Given a `first_contact` request
  answered with a denial (`Deny`, `no, not yet`) or with any other text,
  then the answer is the reply as given, the outcome is `denied` or `text`
  and no party is recorded, as today. Given a `credential` or `funds`
  request, or a question with no request, then `applyRequestAnswer` returns
  what it returns today for every reply.

## 4. Interfaces and files

The scheduler's directory is a sensitive path, so each file the
implementation may change is named here.

- `tools/scheduler/src/chain/driver.ts`: in `applyRequestAnswer`, the
  `approve_party` branch passes the text `approvedAnswer` returns and the
  maintainer's reply to `withReply`, and returns the result as its answer
  (AC-1, AC-2). The call to `approveParty`, the outcome and every other
  branch are unchanged (AC-3, AC-4). The function's signature is unchanged, and so are its two callers
  in the scheduler's loop (`#resume` and `#answerCapability`), which log and
  hand on whatever answer it returns.
- `tools/scheduler/src/chain/question.ts`: `withReply` is used as it is; only
  its doc comment may change, to name this spec beside spec 254 AC-6.
  `approvedAnswer` and `actOnAnswer` are unchanged.
- `tools/scheduler/test/question.test.ts`: the block
  `applyRequestAnswer (spec 099 AC-5)` gains a test for AC-1 to AC-4
  (section 6). No existing assertion in it changes: its approval tests
  answer `Approve`, a single word, so their expected answers stand (AC-2).

The searches for tests that pin what this spec changes (the numbers of
specs 099, 175, 254 and 350 in the test files, the names
`applyRequestAnswer`, `approvedAnswer` and `withReply`, and the literal
`approved (recorded`) find one more file that asserts the approval answer,
the scheduler's end-to-end test of requests (e2e-9 in the scheduler's test
directory). Its two approval cases answer with the `Approve` button, a
single word, so its assertions stand and it is not changed.

No schema, event kind, stage prompt or configuration changes. The answer
stays a string in the fields that hold it today.

## 5. Reasoning (agent's calls)

- **The same rule as the credential path.** Spec 254 AC-6 settled the form
  for a credential `done`: the scheduler's text first, then a blank line,
  `The maintainer's reply: ` and the whole reply. Using `withReply` here
  gives one form for both requests whose answer the scheduler replaces, and
  a stage, a reviewer and the question check read both the same way.
  *(agent's call)*
- **The whole reply, with its first word.** Cutting the first word would
  mean guessing where the maintainer's sentence starts (`Yes. Mention them
  once` and `ok to proceed if the vendor is in the EU` split differently).
  The scheduler's text stays first, so a reader sees what was recorded
  before the free text. *(agent's call)*
- **The reply is not rewritten, at-signs included.** Spec 350 took the
  at-sign out of the scheduler's own wording, because that wording named an
  account nobody approved. The kept reply is the maintainer's text, and the
  scheduler hands every ordinary maintainer answer to a stage unchanged,
  at-signs included; the `**Mentions.**` paragraph of every stage prompt
  already tells a stage how to write an account it may not mention when it
  quotes one. Rewriting the reply would also break the review's check of a
  quote against the logged answer. *(agent's call)*
- **The scheduler does not enforce the condition.** A condition is free
  text; the scheduler cannot read one reliably, and what an approval
  records is not what the issue raises. This spec makes the condition
  visible to the stage that acts on the approval and to every reader of the
  log, which is what was lost. *(agent's call)*

## 6. Verification

- `pnpm test` from the repository root passes (CI's required `test` check
  carries it). In `tools/scheduler/test/question.test.ts` a new test in the
  block `applyRequestAnswer (spec 099 AC-5)` asserts, comparing the whole
  returned object with `toEqual`:
  - AC-1's two examples, each with `outcome` `approved`: the `email`
    request answered `approve, but only on issue #7`, and the
    `github-mention` request for `github:octo` with `cfg.repo` `o/r`
    answered `Yes. Mention them once, in the pull request only.`;
  - a reply with surrounding white space and a line break,
    `  ok, go ahead.\nKeep it short.\n`, gives `<approval>` followed by
    `\n\nThe maintainer's reply: ok, go ahead.\nKeep it short.` (trimmed,
    the inner line break kept);
  - `Yes.` and ` OK! ` give `<approval>` alone (AC-2);
  - after the `email` approval with words, the entry `readParties` returns
    for `example.org` has the request's party and channel, the record's
    issue and question comment id, and the approval time, the fields a bare
    approval records (AC-3);
  - `no, not yet` gives `{ answer: "no, not yet", outcome: "denied" }` and
    `maybe later` gives `{ answer: "maybe later", outcome: "text" }`, with
    no party recorded by either (AC-4).
- The existing tests of `tools/scheduler/test/question.test.ts` pass with
  their assertions unchanged, the spec 254 AC-6 credential test and the
  `withReply` test among them, and so does the end-to-end test of requests
  (AC-2, AC-4).
- The implement stage runs the new test once before changing
  `applyRequestAnswer` and reports in the pull request's description that
  it fails there at its first assertion of a reply with words after the
  first (the tree before the change returns `<approval>` alone). The review
  reads that report as a claim; AC-1 is held by the test itself.
- The review checks by reading, on the list of changed files and the diff it
  is handed: the pull request changes no file other than the three of
  section 4; in `applyRequestAnswer` only the `approve_party` branch's
  returned answer differs; and `approvedAnswer` and `actOnAnswer` are
  unchanged.

## 7. Open decisions

None.
