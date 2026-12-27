# 350. The answer to an approved mention request mentions nobody

Status: written 2026-12-20 from the delivery-system design for issue #833;
specs derived from that design need no maintainer approval (design section
11). Amends [175-mentions-are-first-contact](../175-mentions-are-first-contact/spec.md)
AC-4 (the wording of the answer), which carries a mark; spec 175 is built
(issue #380 closed), so the mark applies now and this spec's build carries
out the amended text. *(agent's call)*
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("First contact");
[ADR 0022](../../docs/decisions/0022-github-mention-is-first-contact.md)
(a mention is contact; the rule lives in the prompts);
[175-mentions-are-first-contact](../175-mentions-are-first-contact/spec.md)
AC-1 (how a stage writes any name that starts with an at-sign), AC-3 (the
accounts a prompt lists) and AC-4 (the answer).

## 1. Goal

When the maintainer approves a `first_contact` request on the
`github-mention` channel, the resumed stage receives
`approved (recorded; you may @mention <name> on <cfg.repo>)`. The verb is
written as a bare mention of the GitHub account named "mention", an outside
party nobody approved. The scheduler does not post the answer itself, but it
keeps it in the questions log and hands it to the resumed stage, to the
review's cited answers and to the question check's list of answers, and a
stage may quote it in a pull request, a review or a commit message, where
GitHub would notify that account.

After this spec the answer says the same thing without an at-sign, so quoting
it notifies nobody.

## 2. Out of scope

- The other answers the scheduler gives to a request (spec 099 AC-5), the
  one for a channel that cannot reach the party among them: unchanged.
- The accounts a stage prompt lists as ones it may mention (spec 175 AC-3)
  and the `**Mentions.**` paragraphs: unchanged. The list is where the
  resumed stage finds the approved account in the form it would write, with
  its at-sign and in backticks.
- Answers already in the questions log: they are records of what a stage
  received and are not rewritten.
- Code that scans or rewrites text before it is posted (spec 175 section 2).

## 3. Acceptance criteria

- AC-1. Amended by [559-qualified-first-contact-reply-is-no-approval](../559-qualified-first-contact-reply-is-no-approval/spec.md) AC-1: a reply with words after its approving word is no approval and gets the refusal text before the maintainer's reply. Amended by [419-first-contact-approval-keeps-the-reply](../419-first-contact-approval-keeps-the-reply/spec.md) AC-1: an approval with words after its first word keeps the maintainer's whole reply after this answer, unchanged, so an at-sign the maintainer wrote stays; the scheduler's own text still holds none. **The approval answer holds no at-sign.** Amends spec 175 AC-4. Given
  an approval of a `first_contact` request whose `channel` is
  `github-mention` and whose `party` is `github:<name>` with a name spec 175
  AC-3 accepts (a login or `<org>/<team>`), when the scheduler acts on it,
  then the answer the resumed stage receives, and the questions log keeps, is
  `approved (recorded; you may mention <name> on <cfg.repo>)`, with no `@`
  anywhere in it. The name stands without an at-sign and without backticks.
  *(agent's call: dropping the at-sign is the smallest change, and it holds
  wherever the text is copied, which a code span inside the answer would not
  if the quote lost its backticks.)* Everything else spec 175 AC-4 asks (the
  party recorded, the outcome `approved`, and spec 099 AC-5's answer for any
  other channel or a malformed party) is unchanged.

## 4. Interfaces and files

The scheduler's directory is a sensitive path, so each file is named here.

- `tools/scheduler/src/chain/question.ts`: the text `approvedAnswer` returns
  for an accepted `github-mention` party (AC-1). Its signature and its other
  text are unchanged.
- `tools/scheduler/test/question.test.ts`: the two assertions of the test
  "tells the stage it may mention an approved github-mention party", for a
  login and for a team, take the new text (AC-1).
- `tools/scheduler/test/e2e-9.test.ts`: the answer asserted in the test "an
  approved github-mention party is named to later stage prompts, until
  contacts remove" takes the new text (AC-1).

No other test asserts the answer's text, and no code matches on it.

## 5. Verification

- `pnpm test` from the repository root passes. The assertions of section 4
  compare the whole answer, so an at-sign that came back would fail them: the
  unit test holds AC-1 for a login and for a team, and the driver test holds
  it for the answer kept in the questions log.
- The review checks by reading that the diff leaves the answer for other
  channels and malformed parties, and the test assertions on it, as they were.

## 6. Open decisions

None.
