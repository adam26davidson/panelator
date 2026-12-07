# 0022. An agent's `@mention` on GitHub is contact; the scheduler's writers neutralise mentions and the writing stages are told not to make them

Status: accepted
Date: 2026-12-07
Decided by: the spec stage of issue #380 (a design flaw settled by the
agent's own investigation, process-spec 4.2 step 3; design section 3: a
decision with one clearly right answer under the maintainer's recorded first
contact rule, recorded with its reasoning). Carried by
[specs/175-agents-mention-no-outside-account/spec.md](../../specs/175-agents-mention-no-outside-account/spec.md).

## Context

Design section 8 ("First contact") records the maintainer's rule: before an
agent contacts any outside party for the first time (a vendor, a support
desk, a contributor), it asks the maintainer on Telegram, who, why and what
it would send; the locked parameter `first_contact_needs_approval` is on by
default. Design section 2 lists contact with a new outside party without
approval as an anti-goal, and section 3 item 3 makes first contact one of the
things agents cannot do.

[ADR 0014](0014-github-first-contact-enforced-by-installation-scope.md)
settled how that rule is enforced on GitHub for writes to another
repository: the App's installation token reaches the configured repository
only, so GitHub itself refuses them. Its consequences name the case it does
not cover, and [spec 099](../../specs/099-beyond-github-rest-on-the-credential-store/spec.md)
section 2 leaves it out of scope: a contact that stays inside the configured
repository, an `@login` written into an issue, pull request, review or
comment. GitHub notifies the named account (by default by e-mail as well as
in its inbox) and subscribes it to the thread. Nothing told the agents not to
do it, and nothing in code stopped it.

What text reaches GitHub, and through which writer, was read on `main`:

- Every text the scheduler posts that carries model-written words already
  goes through one function, `neutraliseMarkers`
  (`tools/scheduler/src/github/markers.ts`, spec 076 AC-2 and AC-5): the
  findings filer's issues, comments and advisories (standing agents' text),
  the children scan's child issues (a design's briefs), the chain driver's
  `comment`, `close_issue` and `close_pr` texts (review and fix reasons), the
  question comment and its reminder, the reflection's plan and item issues,
  and the Telegram answer comment (the maintainer's own words). The other
  writers post fixed text the scheduler composes.
- The four stages with a shell (spec, design, implement, fix) also write to
  GitHub themselves through the `gh` shim: pull request titles and bodies,
  commit messages, and any comment they choose to post. The shim parses no
  arguments (ADR 0014).
- The only mention the design asks for is the scheduler's own `@` of the
  maintainer on a question comment (design section 3 and section 11) and its
  reminder. Both are composed in code from the configured `maintainer` login.

The issue's question offered three options: a prompt rule now with
enforcement later, enforcement in code (refusing a body that carries an
outside `@login`), or declaring mentions inside the configured repository not
first contact.

## Decision

1. **A mention is contact.** An `@login` (or `@org/team`) an agent writes on
   GitHub notifies that account; for any account other than the maintainer it
   is contact with an outside party under design section 8, and a first
   mention is first contact. This applies the maintainer's rule as written
   ("contacts any outside party", naming contributors); it changes no
   recorded decision. Declaring mentions not contact would narrow the
   maintainer's rule, which is the maintainer's to do and not an agent's, so
   that option is not taken.
2. **Agents make no live mention.** Model-written text posted on GitHub
   carries no live `@mention` of anyone, the maintainer included: the
   scheduler mentions the maintainer where the design says, from code. An
   agent whose work needs an outside account told something raises a
   capability question with a `first_contact` request (`party`
   `github:<login>`); as for every GitHub party today (ADR 0014, spec 099),
   the approval is recorded and the resumed stage is told no channel can act
   on it yet.
3. **In code, at the choke point that exists.** Every scheduler writer of
   model-written text neutralises mentions as it neutralises markers: an `@`
   that GitHub would read as a mention gets a zero-width space (U+200B)
   inserted after it, so the name still reads the same and notifies no one.
   Text inside a code span or fenced code block, where GitHub makes no
   mention, is left byte for byte, so a quoted `@types/node` is not altered.
   Model-written text is neutralised before the scheduler adds its own
   `@<maintainer>`. The Telegram answer comment is the maintainer's own
   words, not an agent's, and keeps its mentions. This covers every standing
   agent and every read-only stage, whose text reaches GitHub only through
   these writers.
4. **In the prompt, where code cannot reach.** The spec, design, implement and
   fix prompts say the rule in one paragraph: an `@` before a login or team
   is written only in backticks or not at all, and a needed contact is a
   `first_contact` request. Their own `gh` writes are not parsed: a body
   scan in the shim is the argument parser ADR 0014 rejected (bodies arrive
   by `--body`, `--body-file`, `-F`, stdin, GraphQL fields and editors, and a
   parser that misses one fails open), so the prompt is the rule there.

## Options considered

- **Prompt rule now, enforcement later** (the issue's recommendation). Leaves
  every scheduler writer, including the findings filer that copies standing
  agents' text into issue bodies, without enforcement it could have at the
  cost of one function at a call site that already exists, and "later" is no
  spec. Taken only for the shell stages' own writes.
- **Refuse a body carrying an outside `@login`.** Refusing a filer issue or a
  question comment for a stray `@` stops work for no gain over neutralising
  it, needs the collaborator list and the approved parties at every writer,
  and in the `gh` shim it is ADR 0014's parser.
- **Mentions inside the configured repository are not first contact.**
  Changes what the maintainer's rule covers; not an agent's call, and nothing
  found argues for asking the maintainer to narrow it.
- **Neutralise mentions and tell the writing stages** (chosen): the code
  enforcement fails closed (an `@` it is unsure about is neutralised; only a
  code span, a fenced block, a URL and an e-mail-style `a@b` keep their `@`),
  and the prompt covers the one path no writer sees.

## Consequences

- No standing agent and no read-only stage can notify an outside account:
  their text reaches GitHub only through a neutralising writer.
- The shell stages' pull request bodies and comments rely on the prompt rule,
  as their writes to other repositories rely on the token's scope. A slip
  there notifies one account once; the action audit and the reviewers can see
  it on the pull request.
- A text quoting an `@` outside code reads the same but, copied out of
  GitHub, carries a zero-width space after the `@`. Code spans and blocks
  carry none, so quoted commands, package names and decorators survive
  copying.
- Approving a GitHub party does not yet let an agent mention it: the
  neutraliser spares no login. The first spec that needs a mention of an
  approved party makes the writers spare the logins in
  `contacts/parties.json` and the shell-stage paragraph say so.
- Notifications GitHub sends to a thread's existing subscribers when an
  agent comments there are not mentions and are not decided here.
