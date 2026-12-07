# 175. Agents make no live `@mention` on GitHub: the scheduler's writers neutralise mentions and the writing stages are told the rule

Status: written 2026-12-07 from the delivery-system design for issue #380
(a design flaw settled by the spec stage, ADR 0022); specs derived from that
design need no maintainer approval (design section 11). Amends
[076-one-marker-neutraliser](../076-one-marker-neutraliser/spec.md) AC-2 (the
writers also neutralise mentions, all but the Telegram answer comment) and
AC-5 (the reflection does the same), each marked as section 4 records; spec
076 is built (issue #144 closed), so the marks apply now and this spec's build
carries them out. *(agent's call)*
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 8 ("First contact": before an agent contacts any outside party for
the first time, a contributor among them, it asks the maintainer), section 2
(anti-goal: contact with a new outside party without approval), section 3
item 3 (first contact is a thing agents cannot do) and section 11 (the
question comment that @-mentions the maintainer);
[ADR 0022](../../docs/decisions/0022-an-agent-mention-is-contact.md) (an
agent's mention is contact; neutralised in the scheduler's writers, stated in
the writing stages' prompts);
[ADR 0014](../../docs/decisions/0014-github-first-contact-enforced-by-installation-scope.md)
(first contact on GitHub is enforced by the installation's scope; the `gh`
shim parses nothing; mentions left uncovered);
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
section 2 (the mention case left out of scope) and AC-5 (a `first_contact`
approval for a GitHub party is recorded and the stage told no channel can
reach it yet); [076-one-marker-neutraliser](../076-one-marker-neutraliser/spec.md)
AC-2 and AC-5 (the writers of model-written text and their one neutraliser);
[030-beyond-github](../030-beyond-github/spec.md) AC-6 (the `first_contact`
request and its `party` identifier `github:<owner>`).

## 1. Goal

An `@login` written into an issue, pull request, review or comment on GitHub
notifies that account. Design section 8 makes contacting an outside party for
the first time a thing agents ask the maintainer about, and names contributors
among those parties; ADR 0014 enforced the rule for writes to other
repositories and left mentions inside the configured repository uncovered
(spec 099 section 2). ADR 0022 settles it: a mention is contact, agents make
no live mention, and the scheduler mentions the maintainer where the design
says, from code.

After this spec:

- one function, `neutraliseMentions`, turns every `@` that GitHub would read
  as a mention into one that notifies no one, leaving code spans, fenced code
  blocks, URLs and e-mail addresses as they are;
- every scheduler writer of model-written text applies it alongside
  `neutraliseMarkers` (spec 076's writers, the reflection included), except
  the Telegram answer comment, which carries the maintainer's own words; the
  question comment and its reminder add the maintainer's `@` after
  neutralising, so it stays the one live mention;
- the four stages that write to GitHub themselves (spec, design, implement,
  fix) are told the rule in their prompts, since their `gh` writes pass
  through no scheduler writer and the shim parses nothing (ADR 0014).

### What is wrong today

`neutraliseMarkers` rewrites hidden markers only. A finding whose `what`
reads "notify @someone" becomes a filed issue that notifies `someone`; a
review reason or a fix's abandonment text posted by the chain driver does the
same; a design brief copied into a child issue does the same. None of the
stage prompts says anything about mentions (the spec, implement and fix
prompts' "Reach of the App's token" paragraph covers other repositories only).

## 2. Out of scope

- Any parsing of `gh` arguments or bodies in the shim (ADR 0014). The shell
  stages' own writes are governed by the prompt paragraph of AC-4 only.
- Mentioning an approved party. A `first_contact` approval for a
  `github:<login>` party is recorded and the resumed stage told no channel can
  reach it yet, as spec 099 AC-5 already does for every GitHub party; the
  neutraliser spares no login. The first spec that needs such a mention makes
  the writers spare the logins in `contacts/parties.json` (ADR 0022).
- Notifications GitHub sends to a thread's existing subscribers (an account
  that opened, commented on or subscribed to an issue or pull request) when an
  agent comments there. Those are not mentions; this spec decides nothing
  about them, and the result of this run files a finding for the filer to
  judge.
- Telegram messages: Telegram has no GitHub mentions. Only text posted to
  GitHub is neutralised.
- Fixed text the scheduler composes from its own strings and numbers (the
  capability issue body and closing comment, `blockedByComment`,
  `unblockedComment`, the closed-attempt comment, the design-park comment),
  which carries no `@`. As in spec 076 section 2, it may pass through the
  neutraliser but need not.
- The read-only stages' prompts (plan, review, question check) and the
  standing agents' prompts. Their text reaches GitHub only through the
  scheduler's writers of AC-2, which neutralise it, so the prompts gain
  nothing. *(agent's call)*
- Spec 030 AC-11, already superseded by spec 099 for GitHub: not marked again.

## 3. Acceptance criteria

- AC-1. **One mention neutraliser.** Given any string, then
  `neutraliseMentions` in `tools/scheduler/src/github/mentions.ts` returns it
  with a zero-width space (U+200B) inserted directly after every *live `@`*
  and no other change. A live `@` is an `@` that:
  1. is at the start of the text or follows a character that is not an ASCII
     letter or digit (so `a@b`, `first.last@example.com` and
     `ci+bot@example.com` are not live), and
  2. is directly followed by an ASCII letter or digit (so `@ x`, `@@` before a
     non-alphanumeric, and an `@` already followed by U+200B are not live),
     and
  3. is outside code: not inside a fenced code block (a line indented at most
     three spaces that opens with at least three backticks or three tildes,
     through the next line indented at most three spaces that closes it with
     at least as many of the same character and nothing else but spaces, or
     to the end of the text when none does), and not inside a code span (a run
     of backticks not preceded by a backslash, through the next run of exactly
     the same length within the same paragraph; a run with no such closing run
     before a blank line or the end of the text is literal and opens nothing),
     and
  4. is not inside a URL: a run of non-whitespace characters beginning with
     `http://` or `https://`, ending before the first whitespace, `)`, `>`
     or `]` (so `https://www.npmjs.com/package/@types/node` and the target of
     `[x](https://medium.com/@someone/post)` are left as they are).

  Given `@octocat`, `cc @org/team-a`, `(@a-b)`, `**@x**`, `_@x_` or
  `@octocat's`, then each `@` is followed by U+200B in the output. Given
  `` `@types/node` ``, ```` ```\nnpm i @types/node\n``` ````,
  `~~~ts\n@Component()\n~~~`, `foo@bar.com` or `https://x.test/@y`, then the
  output equals the input. Given `` \`@x\` `` (escaped backticks) or
  `` `@x `` with no closing run, then the `@` is followed by U+200B. Given
  `` `a\n\n@x` `` (the backtick run's only closing run is past a blank line),
  then the `@` is followed by U+200B. Given text with no live `@`, then it is
  returned unchanged, and for every input `neutraliseMentions(neutraliseMentions(t))`
  equals `neutraliseMentions(t)`. An `@` in an indented (four-space) code
  block or inside HTML such as `<code>` is treated as text and neutralised:
  the function fails closed on anything it does not recognise as code or a
  URL. *(agent's call: the zero-width space after `@`, the established way to
  keep a name readable and unlinked; the four exemptions are exactly where
  GitHub makes no mention, so neutralising there would only damage quoted
  code and links.)*

- AC-2. **Every writer of model-written text neutralises mentions.**
  `tools/scheduler/src/github/mentions.ts` also exports
  `neutraliseModelText(text)`, equal to
  `neutraliseMentions(neutraliseMarkers(text))`. Given a writer below posting
  text that contains `@octocat`, `@org/team` and `@<maintainer login>`
  outside code, then what reaches GitHub (through the fake client) has no
  live `@` (AC-1's definition) in the text the writer neutralised, and the
  writer's own marker, where it has one, is still appended after it and still
  found by its lookup. The writers, each using `neutraliseModelText` wherever
  it now uses `neutraliseMarkers` on text it did not compose itself:
  1. the findings filer (`filer/apply.ts`): every text of spec 076 AC-2 item
     1 (a filed issue's title and body with the `Filer verification:` reason,
     the `merge_into`, `retry`, `rewrite` and `close` comments, the
     `blocked_until` condition, a security advisory's title and description);
  2. the children scan (`children/scan.ts`): the child issue's title and body
     and the blocked and unblocked comments' free text;
  3. the chain driver (`chain/driver.ts`): the `comment` action's text (with
     the run record list of an abandoned issue), the `close_issue` comment and
     the `close_pr` comment;
  4. the question comment (`formatQuestion` in `chain/question.ts`) and the
     reminder comment (`service/loop.ts`, "Still waiting on your answer"):
     see AC-3;
  5. the reflection (`reflection/apply.ts`): every text of spec 076 AC-5 (the
     plan issue's body other than its marker, the `existing_issue` comment,
     the closing comment, an item issue's title and body).

  The Telegram answer comment (`telegram/answers.ts`, spec 076 AC-2 item 5)
  keeps `neutraliseMarkers` only: given a maintainer's Telegram answer that
  reads `ask @octocat`, then the comment carries `@octocat` unchanged. The
  module doc comment in `github/markers.ts` is extended to state the rule for
  any future writer: model-written text goes through `neutraliseModelText`,
  the maintainer's own words through `neutraliseMarkers`.

- AC-3. **The scheduler's own mention of the maintainer stays the only live
  one.** Given a question whose `question`, request fields, option labels and
  costs and `recommendation` each carry `@octocat` and `@<maintainer>`, then
  the issue comment `formatQuestion` returns for the `issue` channel has
  exactly one live `@`: the `@<maintainer>` line the scheduler composes,
  placed where it is today (after the heading, before the question). For the
  `telegram` channel the comment has none, as today it has no maintainer
  line. Given a paused question whose text carries `@octocat`, then the
  reminder comment reads `@<maintainer> Still waiting on your answer: ` with
  the neutralised question after it, and its only live `@` is the leading
  one. The question marker is still appended last and the driver's adoption
  lookup (`c.body.includes(marker)`) still finds it.

- AC-4. **The writing stages are told the rule.** `agents/stages/spec.md`,
  `agents/stages/design.md`, `agents/stages/implement.md` and
  `agents/stages/fix.md` each carry this paragraph, verbatim (in the spec,
  implement and fix prompts directly after the "Reach of the App's token"
  paragraph; in the design prompt, which has no such paragraph, directly
  after its "**Pull request.**" paragraph):

  > **Mentions.** An `@login` or `@org/team` that you write anywhere on GitHub
  > (a pull request title or body, a commit message, a review, an issue or a
  > comment) notifies that account, and notifying anyone outside the project is
  > first contact with an outside party (design section 8, ADR 0022). Never
  > write a bare `@` before a GitHub login or team name: write the name without
  > the `@`, or put it in backticks (`` `@name` ``), and keep `@`-prefixed code
  > such as `@types/node` or a decorator in backticks or a code block. Do not
  > mention the maintainer either; the scheduler does that where the design
  > says. If your work needs an outside account to be told something, raise a
  > capability question with a `first_contact` request whose `party` is
  > `github:<login>` and whose `channel` names the issue or pull request.

  Given each of the four files, then it contains the paragraph's text exactly
  once.

- AC-5. **Nothing else changes.** Given the `gh` shim, then it still parses
  no arguments and calls no gate (ADR 0014). Given the Telegram notifier's
  messages, then they are not passed through `neutraliseMentions`. Given text
  carrying a `panelator-` marker, then every writer of AC-2 still neutralises
  it exactly as spec 076 AC-1 and AC-2 say (the writers' marker tests pass
  unchanged).

## 4. Amendments to earlier specs

This PR prepends a mark to each unit below (spec 039); the earlier text
follows unchanged. Spec 076 is built (issue #144 closed), so the marks carry
no "applying once" clause; this spec's build carries out the amended text.

- [076-one-marker-neutraliser](../076-one-marker-neutraliser/spec.md) AC-2:
  `Amended by [175-agents-mention-no-outside-account](../175-agents-mention-no-outside-account/spec.md) AC-2: writers 1 to 4 also neutralise every live @mention in the text they post (neutraliseModelText), and the Telegram answer comment keeps the maintainer's mentions.`
- [076-one-marker-neutraliser](../076-one-marker-neutraliser/spec.md) AC-5:
  `Amended by [175-agents-mention-no-outside-account](../175-agents-mention-no-outside-account/spec.md) AC-2: the reflection's model-written texts also have every live @mention neutralised (neutraliseModelText).`

## 5. Interfaces and files

- `tools/scheduler/src/github/mentions.ts` (new): `neutraliseMentions(text:
  string): string` (AC-1) and `neutraliseModelText(text: string): string`
  (AC-2). No dependency is added: the scanner is the fence, code-span and URL
  rules of AC-1, written in the module.
- `tools/scheduler/src/github/markers.ts`: the doc comment gains AC-2's rule;
  `neutraliseMarkers` is unchanged.
- `tools/scheduler/src/filer/apply.ts`: `strip` becomes
  `neutraliseModelText`. `tools/scheduler/src/children/scan.ts`,
  `tools/scheduler/src/chain/driver.ts` and
  `tools/scheduler/src/reflection/apply.ts`: each `neutraliseMarkers` call on
  model-written text becomes `neutraliseModelText`.
- `tools/scheduler/src/chain/question.ts`: `questionBody` neutralises the
  question, the request lines, each option's label and cost and the
  recommendation with `neutraliseModelText` and composes the
  `@${maintainer}` line from code around them; `formatQuestion` no longer
  needs to neutralise the whole body (it may still pass the composed body
  through `neutraliseMarkers`, which leaves it unchanged).
  `tools/scheduler/src/service/loop.ts`: the reminder is
  `` `@${maintainer} ` `` followed by
  `neutraliseModelText(\`Still waiting on your answer: ${question}\`)`.
- `tools/scheduler/src/telegram/answers.ts`: unchanged (AC-2).
- `agents/stages/spec.md`, `agents/stages/design.md`,
  `agents/stages/implement.md`, `agents/stages/fix.md`: AC-4's paragraph.
- Tests: `tools/scheduler/test/mentions.test.ts` (new) for AC-1, AC-3 and
  AC-4; `tools/scheduler/test/markers.test.ts` gains AC-2's mention rows
  beside spec 076's marker rows.
- `tools/scheduler/` and `agents/` are sensitive paths, so the security
  review runs on the implementation PR. No configuration, schema, parameter
  or state file changes.

## 6. Verification

- `tools/scheduler/test/mentions.test.ts`: AC-1 as a table of input and
  expected output covering every example AC-1 gives (each live case, each
  exempt case, the escaped and unclosed backtick runs, the code span cut by a
  blank line, the tilde fence and the unclosed fence, the indented code block
  neutralised), plus the fixed-point property over the whole table. AC-3:
  `formatQuestion` on both channels and the reminder text, asserting the
  count of live `@` with a helper that implements AC-1's definition, and that
  the question marker is last. AC-4: reads the four prompt files and asserts
  the paragraph occurs exactly once in each.
- `tools/scheduler/test/markers.test.ts`: the AC-2 table gains, per writer
  row (filer, children scan, chain driver's three comments, question comment,
  reminder, reflection), an input carrying `@octocat`, `@org/team` and
  `@<maintainer>` outside code and `` `@types/node` `` inside a code span,
  asserting no live `@` except the composed maintainer line of AC-3, the code
  span byte for byte, and the writer's own marker last. The Telegram answer
  row asserts `@octocat` survives. Spec 076's marker assertions stay as they
  are (AC-5).
- The spec-scope gate and the design-tree check pass on this PR: the marks of
  section 4, ADR 0022 and the parent's `## Children` entry.
- `pnpm test` from the repo root passes.

## 7. Open decisions

None.
