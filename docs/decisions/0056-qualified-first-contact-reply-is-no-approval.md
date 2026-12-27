# ADR 0056: A first-contact reply with words after its approving word records no approval

Status: accepted 2026-12-27 (agent's call).
Issue: #1728.
Decided by: the spec stage of issue #1728 (a "Possible design flaw" settled by
the stage's own investigation, process-spec 4.2 step 3; design section 3: a
decision with one clearly right answer, recorded with its reasoning).
Amends: [spec 099](../../specs/099-beyond-github-rest-on-the-credential-store/spec.md)
AC-5 (which replies to a `first_contact` request approve) and
[spec 419](../../specs/419-first-contact-approval-keeps-the-reply/spec.md)
AC-1 and AC-3.
Implemented by: [spec 559](../../specs/559-qualified-first-contact-reply-is-no-approval/spec.md).

## Context

Design section 8 ("First contact") says that before an agent contacts an
outside party for the first time it asks the maintainer who, why and what it
would send, and that "once approved, later contact with that party proceeds".
Design section 2 lists "an agent contacts a new outside party without the
maintainer's approval" as an anti-goal. The parameter
`first_contact_needs_approval` is locked on.

Spec 099 AC-5 reads a reply to a `first_contact` request as an approval when
its first word is `approve`, `approved`, `yes` or `ok`, so that the
`Approve` button and a typed reply act alike. `actOnAnswer`
(`tools/scheduler/src/chain/question.ts`) reads only that first word. The
approval appends the party to `contacts/parties.json`, whose entry has no
field for a condition, and for a `github-mention` party every later stage
run of every issue is then told it may mention the account (spec 175 AC-3
and AC-5). Spec 419 made the rest of the reply reach the resumed stage and
the questions log, and left what an approval records unchanged.

So `approve, but only on issue #7` is stored as an unconditional, permanent
approval for every issue, and `ok, but what would the message say?`, which
is a question, is stored as an approval too. A limit the maintainer wrote is
not kept for any stage but the one that asked, and contact proceeds where the
maintainer did not approve it: the anti-goal of section 2.

## Decision

Only an unqualified reply approves: the `Approve` button, or a reply that is
one approving word (`approve`, `approved`, `yes` or `ok`, case-insensitive,
trailing punctuation ignored). A reply that starts with an approving word and
has any further word records nothing in `contacts/parties.json`, and its
outcome is `text`. The resumed stage receives a fixed answer saying that
nothing was recorded for the party and why (an approval holds for every later
run of every issue and carries no condition), followed by the maintainer's
whole reply in spec 419's form, so the stage can answer a question the reply
asks, or ask again with the request if it still needs the contact. Denials
and every other answer are as before.

Options considered:

1. **A reply with further words records no approval** (chosen). Fails
   closed: a reply the scheduler cannot read as a plain yes contacts nobody.
   It keeps section 8's meaning of an approval (per party, and later contact
   proceeds) and needs no change to `contacts/parties.json` or the mention
   list. It costs a second answer when the maintainer meant a plain approval
   and added a word, which the fixed answer and the resumed stage's next
   question make visible.
2. **Record the approval with its limit.** `contacts/parties.json` gains a
   scope, and the mention list and the contact checks honour it. A condition
   is free text: reading a limit out of it reliably is not possible, and a
   second button would change the request flow of spec 030 AC-6 and spec 099
   AC-4. It also narrows section 8's "once approved, later contact with that
   party proceeds" into approvals of a part of the work, which is a change to
   what first-contact approval means and is the maintainer's to decide, not
   an agent's.
3. **Keep the present behaviour.** A limit the maintainer writes is not
   enforced for other issues, and a question is recorded as an approval. That
   is contact the maintainer did not approve, the anti-goal of section 2.

Option 1 is the only one that keeps both section 8's recorded meaning of an
approval and its purpose; option 2 is a change to that meaning and option 3
breaks its purpose. So this is a decision with one clearly right answer.

## Consequences

- `actOnAnswer` approves a `first_contact` request only on a reply of one
  word; `applyRequestAnswer` (`tools/scheduler/src/chain/driver.ts`) answers
  a qualified reply with the fixed text and the maintainer's reply, and
  writes nothing.
- A maintainer who wants a limited contact cannot record one: an approval
  stays per party, as section 8 has it. Approving with the button and telling
  the stage the limit in a later answer still reaches only the asking stage,
  as spec 419 says.
- Parties approved before this change by a qualified reply stay in
  `contacts/parties.json`; `contacts remove` (spec 099 AC-9) withdraws one.
