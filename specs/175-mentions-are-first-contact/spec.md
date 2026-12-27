# 175. An `@mention` of an outside GitHub account is first contact

Status: written 2026-12-07 from the delivery-system design for issue #380;
specs derived from that design need no maintainer approval (design section
11). Settles the issue's "Possible design flaw" by the reading recorded in
[ADR 0022](../../docs/decisions/0022-github-mention-is-first-contact.md).
Amends [099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-5 (the answer a `first_contact` approval gives the resumed stage), which
carries a mark (section 4); spec 099 is built (issue #257 closed), so the
mark applies now and this spec's build carries out the amended text.
*(agent's call)*
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("First contact": approval before first contact with any outside
party, a contributor among them; once approved, later contact proceeds),
section 2 (anti-goal: an agent contacts a new outside party without the
maintainer's approval) and section 3 item 3; [ADR 0022](../../docs/decisions/0022-github-mention-is-first-contact.md)
(a mention is contact; the rule lives in the prompts);
[ADR 0014](../../docs/decisions/0014-github-first-contact-enforced-by-installation-scope.md)
(the installation's scope enforces writes to other repositories; no `gh`
argument parsing);
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-5 (the scheduler's side of a `first_contact` answer) and section 2 (which
left the mention case out);
[030-beyond-github](../030-beyond-github/spec.md) AC-6 (the `first_contact`
request's fields).

## 1. Goal

A model-written `@login` on the configured repository notifies that GitHub
account, and nothing today stops an agent from writing one. ADR 0022 reads
design section 8 as covering it: an `@mention` of an account other than the
maintainer's and the App's is contact with an outside party, so its first
occurrence needs the maintainer's approval.

After this spec:

- every stage and standing prompt tells the agent which accounts it may
  mention and how to write any other `@` name so that GitHub does not turn it
  into a mention;
- a stage that needs to reach another account asks with a `first_contact`
  request on the `github-mention` channel, and an approval is something it
  can act on: the resumed stage is told it may mention the account, and later
  stage runs see the account in their prompt;
- `pnpm test` fails when a prompt loses the rule.

## 2. Out of scope

- Any code that scans, refuses or rewrites a body before it is posted, in
  the `gh` shim or in the scheduler's own writers (ADR 0022 option 2; the
  shim stays as ADR 0014 leaves it).
- Notifications GitHub sends without a mention: to the author of an issue or
  PR, a participant, a reviewer requested by GitHub's own rules, or a watcher
  of a thread (ADR 0022 consequences).
- The scheduler's own `@`-mention of the maintainer in a question comment
  (design section 3, `questionBody`): unchanged.
- Contact with an outside party in another repository or outside GitHub:
  ADR 0014 and spec 099, unchanged. The `github` channel's approval answer
  ("no channel can reach") is unchanged.
- Placeholders in standing prompts: the standing prompts carry a fixed
  paragraph that lists no approved accounts (AC-2); a standing agent that
  needs to reach another account says so in its output instead.
- `checkContact` and `first_contact_needs_approval`: no mention path calls
  the gate (ADR 0022 consequences).

## 3. Acceptance criteria

- AC-1. **Every stage prompt carries the mention rule.** Given each of the
  seven files under `agents/stages/` (`design.md`, `fix.md`, `implement.md`,
  `plan.md`, `question-check.md`, `review.md`, `spec.md`), when it is read,
  then it holds one paragraph opening `**Mentions.**`, placed directly after
  the `**Reach of the App's token.**` paragraph where the file has one and
  before the result instructions otherwise, that says, in substance:
  - writing `@` before a GitHub account or team name, anywhere the run writes
    text that may reach GitHub (an issue or PR title or body, a comment, a
    review or review comment, a commit message, and every field of its result
    that the scheduler posts, such as a question or a finding), sends that
    account a notification, and contacting an account other than those listed
    is a first contact the maintainer approves first (design section 8,
    ADR 0022);
  - the accounts it may mention are `{{mention_accounts}}`;
  - any other account or team name, a placeholder, a role, a package scope or
    code that starts with `@` is written in backticks or without the `@`,
    since GitHub does not make a mention inside a code span or code block;
  - when the work needs to reach another account, the stage raises a
    capability question with a `first_contact` request whose `party` is
    `github:<login>` (or `github:<org>/<team>`) and whose `channel` is
    `github-mention`, with `why` and the full `message` it would post.
  The question-check stage's paragraph carries the first three points only
  (it raises no question of its own) and adds that a question it lets through
  is posted as written, so a mention in it outside the list is a reason to
  send it back.
- AC-2. **Every standing prompt carries the mention rule.** Given each `.md`
  file under `agents/standing/`, when it is read, then it holds one paragraph
  opening `**Mentions.**`, placed before its output instructions, saying the
  first and third points of AC-1, with the accounts it may mention named as
  the maintainer (`adam26davidson`) and the App
  (`panelator-pipeline[bot]`), and that when its work needs to reach any
  other account it says so in its output (a finding, or its report to the
  maintainer) instead of mentioning it.
- AC-3. **The scheduler fills the accounts a stage may mention.** Given a
  stage run, when the scheduler renders its prompt, then
  `{{mention_accounts}}` becomes a comma-separated list of the maintainer
  (`@<cfg.maintainer>`, "the maintainer"), the App (`@<cfg.app.bot_login>`,
  "the App") and every entry of `contacts/parties.json` whose `channel` is
  `github-mention` and whose `party` is `github:<name>`, as `@<name>`, in
  file order, each in backticks; an entry whose name is not a GitHub login or
  `<org>/<team>` (letters, digits and single hyphens, at most 39 characters,
  with one optional `/` and a team slug) is left out. An unreadable or absent
  `contacts/parties.json` gives the maintainer and the App only and does not
  fail the run. `renderPrompt` refuses a template without the value as it
  refuses any unknown placeholder today, so a stage input always carries it.
- AC-4. Amended by [559-qualified-first-contact-reply-is-no-approval](../559-qualified-first-contact-reply-is-no-approval/spec.md) AC-1: a reply with words after its approving word is no approval and records no party. Amended by [419-first-contact-approval-keeps-the-reply](../419-first-contact-approval-keeps-the-reply/spec.md) AC-1: an approval with words after its first word keeps the whole reply after this answer. Amended by [350-approval-answer-mentions-nobody](../350-approval-answer-mentions-nobody/spec.md) AC-1: the answer reads "you may mention", with no at-sign before the verb. **An approved mention can be acted on.** Amends spec 099 AC-5. Given
  an approval (button or text, as spec 099 AC-5 reads it) of a
  `first_contact` request whose `channel` is `github-mention` and whose
  `party` is `github:<name>`, when the scheduler acts on it, then the party is
  appended to `contacts/parties.json` exactly as spec 099 AC-5 says, and the
  answer the resumed stage receives is `approved (recorded; you may @mention
  <name> on <cfg.repo>)`. Any other channel, or a `github-mention` party not
  of the form `github:<name>`, gets spec 099 AC-5's answer unchanged. The
  outcome recorded is `approved` in every case.
- AC-5. **A later run sees the approval; a removal withdraws it.** Given a
  party approved by AC-4, when a later stage run of any issue renders its
  prompt, then the list of AC-3 names it; given `contacts remove
  github:<name>` (spec 099 AC-9), when the next stage run renders its
  prompt, then the list no longer names it.
- AC-6. **The rule cannot be dropped silently.** Given `pnpm test`, when it
  runs, then a test reads every `.md` under `agents/stages/` and
  `agents/standing/` and fails naming each file that lacks a paragraph opening
  `**Mentions.**`, each stage prompt (other than `question-check.md`) whose
  paragraph lacks `{{mention_accounts}}` or `github-mention`, and each
  standing prompt whose paragraph lacks `adam26davidson` or
  `panelator-pipeline[bot]`; adding a new prompt file without the paragraph
  fails it too.

## 4. Amendments to earlier specs

- [099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
  AC-5 (the criterion; its `first_contact` bullet is the text amended):
  marked `Amended by
  [175-mentions-are-first-contact](../175-mentions-are-first-contact/spec.md)
  AC-4: an approved `first_contact` request on the `github-mention` channel
  tells the resumed stage it may mention the account.` Spec 099 is built;
  this spec's build changes `approvedAnswer` and its caller (section 5).

## 5. Interfaces and files

- `agents/stages/design.md`, `fix.md`, `implement.md`, `plan.md`,
  `question-check.md`, `review.md`, `spec.md`: the `**Mentions.**`
  paragraph (AC-1). Sensitive path (`agents/`).
- `agents/standing/action-audit.md`, `charter-reflection.md`,
  `credential-check.md`, `delivery-reflection.md`, `findings-filer.md`,
  `infra-health.md`, `meta-reflection.md`: the paragraph (AC-2). Sensitive
  path (`agents/`).
- `tools/scheduler/src/stages/prompt.ts`: `StageInput.mention_accounts:
  string` (required) and the `mention_accounts` value in `renderPrompt`
  (AC-3). Sensitive path (`tools/scheduler/`).
- `tools/scheduler/src/contacts/mentions.ts` (new):
  `mentionAccounts(paths, cfg): Promise<string>` reads
  `contacts/parties.json` through `readParties` (`contacts/gate.ts`) and
  builds the list of AC-3; `mentionName(party): string | null` returns the
  name of a `github:<name>` party that passes AC-3's pattern, else `null`.
- `tools/scheduler/src/chain/driver.ts`: the stage input builder sets
  `mention_accounts` from `mentionAccounts`; `applyRequestAnswer` passes the
  request's `channel` and `cfg.repo` to `approvedAnswer` (AC-4). Every other
  caller of `renderPrompt` (tests included) passes a value.
- `tools/scheduler/src/chain/question.ts`: `approvedAnswer(party, channel,
  repo)` returns AC-4's text for a `github-mention` channel with a name
  `mentionName` accepts, and the existing text otherwise.
- Tests: `tools/scheduler/test/mentions.test.ts` (new: AC-3's list from a
  parties file with a `github-mention` entry, a `github` entry, an email
  party and a malformed name; absent and unreadable files; AC-6's check over
  the real `agents/stages/` and `agents/standing/`);
  `tools/scheduler/test/question.test.ts` (AC-4's answer, and the unchanged
  answer for `github` and for a malformed `github-mention` party);
  `tools/scheduler/test/e2e-9.test.ts` or a sibling (AC-4 and AC-5 through
  the driver: a `github-mention` request approved by button, the resumed
  stage's answer, the next stage prompt naming the account, and after
  `contacts remove` not naming it).

## 6. Verification

- `pnpm test` from the repository root passes, with the tests of section 5.
- AC-1 and AC-2 are checked by AC-6's test and by the review reading the
  paragraphs; AC-3 to AC-5 by the unit and driver tests of section 5.

## 7. Open decisions

None.
