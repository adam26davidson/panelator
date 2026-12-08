# 0022. An `@mention` of an outside GitHub account is first contact, ruled in the agent prompts

Status: accepted
Date: 2026-12-07
Decided by: the spec stage of issue #380 (a "Possible design flaw" settled by
the stage's own investigation, process-spec 4.2 step 3; design section 3: the
reading of an existing maintainer decision with one clearly right answer, and
an enforcement choice with one clearly right answer, recorded with their
reasoning), while writing
[spec 175](../../specs/175-mentions-are-first-contact/spec.md).

## Context

Design section 8 ("First contact") says that before an agent contacts any
outside party for the first time (a vendor, a support desk, a contributor) it
asks the maintainer on Telegram: who, why and what it would send; the locked
parameter `first_contact_needs_approval` keeps that on. Design section 2 lists
"an agent contacts a new outside party without the maintainer's approval" as
an anti-goal.

[ADR 0014](0014-github-first-contact-enforced-by-installation-scope.md)
enforces first contact on GitHub by the App installation's scope: the token
cannot write to any repository but the configured one. Its consequences note,
and spec 099 section 2 repeats, that a contact staying inside the configured
repository, such as an `@mention` of another GitHub account in a comment, was
never covered. GitHub sends a notification (by default an email) to an
account named as `@login`, or to every member of a team named as
`@org/team`, in an issue or PR title or body, a comment, a review or a review
comment, on a repository it can see; a public repository is visible to every
account. No stage or standing prompt says anything about mentions, so today a
model-written `@login` reaches whoever holds that login, unapproved.

Two questions follow: is such a mention a first contact, and where does the
rule live.

## Decision

**A mention is contact.** Writing `@login` (or `@org/team`) where GitHub
renders it as a mention sends that account a message from the project.
Section 8 names a contributor among the outside parties, and its rule is
about contacting a party, not about which repository the message is posted
in. So an `@mention` of any account other than the maintainer's and the
App's own is a first contact with that account until the maintainer approves
the party, and a later contact once approved. This is the reading of the
maintainer's recorded decision, not a new one: the other reading ("a mention
inside the configured repository is not contact") would let an agent notify
any GitHub account without approval, which is the section 2 anti-goal, and
narrowing section 8 that way is the maintainer's to decide, not an agent's.
The maintainer and the App are not outside parties; the scheduler's own
`@`-mention of the maintainer in a question comment (design section 3) stays
as it is.

**The rule lives in the agent prompts, and an approval can be acted on.**

- Every stage prompt under `agents/stages/` and every standing prompt under
  `agents/standing/` carries one `**Mentions.**` paragraph: write `@` before
  an account name only for the maintainer, the App, or (stage prompts) an
  account the maintainer has approved for mentions, which the scheduler lists
  in the prompt; any other account name, a placeholder, a role or code that
  starts with `@` goes in backticks or loses the `@`, since GitHub does not
  turn a name in a code span into a mention. A stage that needs to reach
  another account raises a capability question with a `first_contact`
  request whose `party` is `github:<login>` and whose `channel` is
  `github-mention`.
- An approved `github-mention` party can be acted on: the answer the resumed
  stage receives says it may mention the account, and later runs' stage
  prompts list it, so "once approved, later contact with that party
  proceeds" (section 8) holds without asking again.
- A test in `pnpm test` asserts that every prompt carries the paragraph, so
  the rule cannot be dropped by an edit that the review does not catch.

Options considered:

1. **Prompt rule, an actionable approval and a test that the rule is
   present** (chosen). Cheap, covers every path an agent writes through
   (`gh` from a stage, and the result fields the scheduler posts for it),
   and fits the existing request flow of spec 030 AC-6 and spec 099 AC-5.
   Its weakness is that a prompt is followed by a model, not by code.
2. **Refuse or rewrite bodies in code.** Through the `gh` shim this needs the
   argument parser ADR 0014 dropped: the body arrives as `--body`, `-b`,
   `--body-file`, `-F body=@file`, `-f`, stdin, an editor or a GraphQL
   variable, and a parser that misses a form fails open, which is the history
   of issue #39. Telling a mention from an `@` in a code span, an email
   address or a quoted log line needs a Markdown parse on top. On the
   scheduler's own writers alone (question comments, filed issues) it covers
   the minority of paths, while stages post PR bodies, reviews and comments
   themselves. The cost is high and the coverage partial or failing open.
3. **Declare mentions inside the configured repository not first contact.**
   Changes what the maintainer's section 8 promises; not an agent's call
   (design section 3), and it leaves notifications to outsiders unapproved.

## Consequences

- A stray mention is now a prompt violation that a reviewer can name: the
  review stages read the same paragraph. If one is seen on GitHub, it is a
  finding, and a code check can then be specified against the paths it came
  through; this ADR does not rule one out, it judges one not worth its cost
  while no stray mention has been seen.
- Notifications GitHub sends without a mention (to the author of an issue
  or PR, a participant or a watcher of a thread) are not covered here; no
  outside account takes part in the repository's threads today.
- `first_contact_needs_approval` off does not change the prompt rule; the
  parameter governs `checkContact`, which no mention path calls (ADR 0014).
- `contacts remove github:<login>` withdraws an approval: the next prompts no
  longer list the account.
