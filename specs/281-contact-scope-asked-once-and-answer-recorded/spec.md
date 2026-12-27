# 281. A wider installation scope is asked about once, the maintainer's answer is recorded, and the question stays silent while the answer holds

Status: written 2026-12-17 from the delivery-system design for issue #574;
specs derived from that design need no maintainer approval (design section
11). Amends [099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-11 (how often a failed scope check reaches the maintainer, and what it
sends) and AC-12 (what the credential check's input says about the scope),
each marked in this spec's PR (spec 039). Spec 099 is built (issue #257 is
closed), so the marks are plain and this spec's build carries out the
amendments. Not a correction of a landed spec (spec 200): spec 099 AC-11
asks for one notification per day while the failure lasts, so the fix
changes what a criterion asks and adds behaviour. The decision is recorded
in [ADR 0030](../../docs/decisions/0030-wider-installation-scope-is-asked-once-and-the-answer-recorded.md),
which amends ADR 0014. *(agent's call)*
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (item 3: credentials and access are what agents cannot do; "What a
question looks like": simple choices carry Telegram reply buttons, free text
always works), section 6.1 (the credential check; the charter reflection's
review of every maintainer contact, "filing an issue to automate each
recurring kind") and section 8 ("Telegram carries questions, credential and
fund requests, first-contact requests, alerts and reminders"; "First
contact"); [ADR 0014](../../docs/decisions/0014-github-first-contact-enforced-by-installation-scope.md)
(first contact on GitHub is enforced by the installation's scope, which the
scheduler verifies) and [ADR 0030](../../docs/decisions/0030-wider-installation-scope-is-asked-once-and-the-answer-recorded.md);
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-6 and AC-7 (the notifier, and "alerts take no reply"), AC-9 (the
`contacts` commands), AC-11 and AC-12.

## 1. Goal

`checkInstallationScope` (spec 099 AC-11) fails when the App's installation
reaches anything but `adam26davidson/panelator`. The credential check's
pre-run then sends an `infra` notification labelled `contact-scope`
(`tools/scheduler/src/standing/run.ts`, the line after the input is built),
and so does every start of the scheduler. The credential check runs daily, so
the notice repeats daily for as long as the scope stays wider. It is an alert:
a reply to it is answered "Alerts take no reply" (spec 099 AC-7), and nothing
records what the maintainer decided.

That is what happened from 2026-11-26. The installation reaches
`adam26davidson/char-matrix-dashboard` as well as `adam26davidson/panelator`
(`GET /installation/repositories` on 2026-12-17 still lists both), which only
the maintainer can have chosen, and the maintainer was told seven times
between 2026-11-26 and 2026-12-05 to narrow it. The charter reflection's
`maintainer_contacts` shows the group as recurring with identical text
(issue #573, charter clause on automating every activity but product
direction).

After this spec:

- **The check is unchanged in what it decides.** A scope that is not exactly
  the configured repository fails, whatever is on record. The check also says
  what it found, so two failures can be told apart.
- **A wider scope is asked about once.** The first time a distinct scope is
  found, the maintainer gets one question with two answers: narrow it, or
  keep this scope until a date or until an issue closes.
- **The answer is recorded** in the scheduler's state, where the credential
  check's input, `--check-auth` and a command show it. Only the maintainer
  can write it: from the Telegram chat, or with a command on the host.
- **The question is sent again only when** the scope changes or the recorded
  term ends. An unanswered question is not repeated either: the scope stays
  `failed` in the credential check's input and in `--check-auth` until it is
  narrowed.

A recorded answer changes how often the maintainer is asked, and nothing
else. It grants no agent anything: the stage prompts still say the token
reaches `adam26davidson/panelator` only, `first_contact_needs_approval` stays
locked and on, and `checkContact` is untouched.

**Why the answer needs a term.** *(agent's call)* A scope kept without an end
would turn a temporary widening into a silent permanent one, which is the
case ADR 0014's check exists to keep visible. A date or an issue gives the
question one natural moment to come back.

**Why the check's verdict does not change.** *(agent's call)* The issue asks
that the scope check not be weakened. The strictest reading is taken: the
record is never an input of `checkInstallationScope`, and no code turns a
`failed` into an `ok`. What the record changes is one decision after the
check: whether to ask.

## 2. Out of scope

- The installation itself. Narrowing it is the maintainer's action in the
  App's settings; no agent changes it and no credential is requested for it.
- `first_contact_needs_approval`, `checkContact`, `contacts/parties.json`,
  the `contacts list`, `contacts remove` and `contacts log` commands, and the
  `gh` shim: unchanged.
- The stage prompts' paragraph **Reach of the App's token.** (spec 261 AC-1),
  which says the scope check "reports any wider scope to the maintainer every
  day". The check still runs every day and a wider scope still reaches the
  maintainer within a day of appearing; the instruction the sentence supports
  (offer no grant of the App's access) is unchanged. The five prompts and
  spec 261 are not edited here.
- Telling any stage that the token reaches a kept repository, or using that
  reach. A kept scope is on record as kept; it is not an approval to read or
  write there.
- A reminder for an unanswered scope question, and a console screen for it.
- The rate limiting, the outbox and the texts of every other notification.
- The `contacts/log.jsonl` log and its schema (spec 083): the scope record's
  changes are written to the service log.

## 3. Acceptance criteria

Paths in this section without a directory are under `tools/scheduler/`.
"The configured repository" is `repo` in `agents/scheduler.yaml`.

- AC-1. **The check says what it found, and decides as before.** Given
  `checkInstallationScope(ctx)` in `src/contacts/scope.ts`, when it runs,
  then it returns `ok` exactly when spec 099 AC-11 says so, and otherwise
  `failed` with a `reason` and a field `found`:
  `{ installations, repository_selection, repositories }`. `installations` is
  the ids of the App's installations in ascending order.
  `repository_selection` is the configured installation's value, or `null`
  when that installation is not among them. `repositories` is the sorted
  list `installationRepositories()` returns, read whenever the configured
  installation is among the App's installations, whatever its selection (so
  a selection of `all` lists its repositories too), or `null` when it is not. The `reason` is as today except that it names
  every extra repository, and for `repository_selection: all` it is today's
  `repository_selection is all (all repositories)` followed by the extra
  repositories' names. Two scopes are the same scope
  when their `found` values are equal. A check that throws is, as today, a
  result `failed` with the reason `scope check failed: <message>` and no
  `found`: this spec calls it *unchecked*. The function reads no state file:
  given the same answers from GitHub it returns the same result whatever is
  on record.
- AC-2. **The record.** Given the scheduler's state directory, when a scope
  question is asked or answered, then the file `contacts/scope.json` there
  (`contactsScope` in `src/state/paths.ts`) holds
  `{ "asked": <asked or null>, "decision": <decision or null> }`, validated
  by a new schema `contact-scope`:
  - `asked`: `{ found, at, message_id }`, the scope the latest question was
    about, the time it was sent and the Telegram message id, or `null` for
    the id when the question did not go to the chat.
  - `decision`: `{ found, until, until_issue, recorded_at, by }`, where
    exactly one of `until` (a date `YYYY-MM-DD`) and `until_issue` (a
    positive integer) is not `null`, and `by` is `telegram` or `command`.

  A missing file reads as both `null`. A file that cannot be parsed or does
  not match the schema also reads as both `null`, with a service-log line
  `contact-scope-record-unreadable`: an unreadable record leads to a
  question, never to silence. The file is written atomically and only by the
  judgement (AC-3), the maintainer's Telegram answer (AC-5) and the commands
  (AC-6). No action kind writes it: a test greps `src/actions/` for
  `contactsScope` and `scope.json` and finds neither.
- AC-3. **One judgement decides whether to ask.** Given one function
  (`judgeScope` in a new `src/contacts/scope-decision.ts`), called with the
  check's result at the two places that send the notice today (the
  credential check's pre-run in `src/standing/run.ts`, and start-up in
  `bin/scheduler.ts`), when it runs, then:
  - **`ok`.** When the record holds an `asked` or a `decision`, both become
    `null` and the service log gets `contact-scope-ended` with reason
    `narrowed`. Nothing is sent.
  - **Unchecked.** The record is untouched. One notification goes through
    the notifier (gate `infra`, label `contact-scope-unchecked`, text
    `<reason>; the installation's scope was not verified on this run`),
    rate limited as every `infra` notice is.
  - **`failed` with `found` F.** When the record's `decision` is for F and
    its term holds, nothing is sent. Otherwise, when there is no `decision`
    and `asked` is for F, nothing is sent. Otherwise the question of AC-4 is
    sent, and when the send succeeds the record becomes
    `{ asked: { found: F, at, message_id }, decision: null }` in one write,
    with a service-log line `contact-scope-asked` whose `why` is `new` (the
    record held neither), `changed` (it held an `asked` or a `decision` for
    another scope) or `term-ended`. When the send fails the record is left
    as it was, the failure is logged, and the next judgement decides again.

  A term holds as follows. `until` D holds while the current UTC date is D
  or earlier. `until_issue` N holds while issue N of the configured
  repository is open; it has ended when the issue is closed, is missing
  or is a pull request (`GithubClient.issue` returns `null`, which it does
  for a `404`), or GitHub answers `410` (a deleted issue; the call site
  catches a thrown error whose `status` is `410` and treats it as ended,
  since `GithubClient.issue` rethrows it). When the lookup fails any other way the term holds for this
  judgement and the service log gets `contact-scope-term-unchecked`.

  At start-up the check runs where it runs today and its `contact-scope`
  service-log line is written as today. The judgement of that result runs
  once the Telegram channel is attached (the poller's attach callback in
  `bin/scheduler.ts`), or directly after the check when no Telegram is
  configured, and never under `--check-auth`.
- AC-4. **The question.** Amended by [550-private-security-repository-lane](../550-private-security-repository-lane/spec.md) AC-5: with `private_lane` set, the first line names the configured repository and the private one, and the fix is `SCOPE_FIX` of both. Given a judgement that sends (AC-3), when Telegram
  is configured and attached, then one message is sent through the Telegram
  channel with two buttons, `I narrowed it` (callback data
  `scope:narrowed:<k>`) and `Keep it for 30 days` (`scope:keep30:<k>`),
  where `<k>` is the first 8 hex digits of the SHA-256 of the canonical JSON
  of F. Its text holds, in this order:
  - the line `contact-scope: the App installation reaches more than <the configured repository>`;
  - when `why` is `term-ended`, the ended term: the date the decision was
    recorded and `until <D>` or `issue #<N> closed`;
  - the check's `reason`;
  - the fix, `SCOPE_FIX` as it is today;
  - the ways to keep the scope: the button, a reply to the message reading
    `keep until YYYY-MM-DD` or `keep until #<issue>`, and the command
    `panelator-scheduler contacts scope keep`;
  - a sentence saying the question is not sent again while the scope stays
    as it is and a recorded term holds, and that the scope check reports the
    scope as failed until it is narrowed.

  The text is cut to Telegram's 4096-character limit as the notifier's
  `fitMessage` cuts an alert, applied to the text before the send, and the
  buttons are kept; `found` and the record are never cut. A scope whose
  repository list passes the limit (for example `all` over some 130
  repositories) is therefore asked, not failed on, and a test shows it: the
  text sent is at most 4096 characters, ends with the cut marker
  `fitMessage` writes, still holds the first line and the buttons, and the
  record holds the whole `found`.

  The message's id is stored in `asked.message_id` and is not added to the
  alert ids of spec 099 AC-7, so a reply to it is not answered "Alerts take
  no reply". One `maintainer.contact` event is recorded with
  `{ channel: "telegram", kind: "notification", label: "contact-scope", text }`.
  When Telegram is configured but not attached, or the send throws, nothing
  is recorded and the send has failed (AC-3). When no Telegram is configured
  the same text goes through the notifier (gate `infra`, label
  `contact-scope`), which records the contact; `asked.message_id` is `null`,
  and a result whose channel is `suppressed` is a send that failed. The 30
  days of the button are the agent's call: one press answers the common
  case, and any other term is one reply or one command.
- AC-5. **The maintainer answers in the chat.** Given `TelegramAnswers.handle`
  in `src/telegram/answers.ts`, when an update that is not already handled
  carries callback data starting `scope:`, or is a message replying to the
  record's `asked.message_id`, then it is a scope answer: it is handled
  before any paused record is read or matched (so it is neither deferred by
  a pausing question nor matched to one), the update is marked handled in
  the journal as any other, and the outcome is one of:
  - **Stale.** There is no `asked`, or the callback's `<k>` is not that of
    `asked.found`: the reply is `That question is about an earlier scope; nothing was recorded.`
    and the record is unchanged.
  - **Narrowed** Amended by [550-private-security-repository-lane](../550-private-security-repository-lane/spec.md) AC-5: with `private_lane` set, the reply on `ok` names the configured repository and the private one as the only repositories reached. (the first button, or a text whose first word is `narrowed`
    or `done`, in any case): the scope check runs now and its result is
    judged by AC-3. On `ok` the reply is
    `The installation reaches <the configured repository> only.` On the same
    scope the reply is `Not narrowed yet: <reason>`, the record is unchanged
    and no contact is recorded. On another scope AC-3 asks about that scope
    and the reply is `The scope changed; see the new question.` Unchecked,
    the reply is `Could not check: <reason>`.
  - **Keep** (the second button, or a text `keep until YYYY-MM-DD` with a
    valid date that is the current UTC date or later, or `keep until #<n>`
    with a positive integer): `decision` becomes
    `{ found: asked.found, until, until_issue, recorded_at, by: "telegram" }`,
    replacing an earlier one; the button's `until` is the current UTC date
    plus 30 days. The service log gets `contact-scope-decision` with the
    term, and the reply is `Recorded: this scope is kept until <D>.` or
    `Recorded: this scope is kept until issue #<n> closes.`, followed by
    `It is asked about again when the scope changes or the term ends.`
  - **Anything else** (a past or invalid date included): the reply names the
    three forms `narrowed`, `keep until YYYY-MM-DD` and `keep until #<issue>`,
    and the record is unchanged.

  A button press is answered (`answerCallback`), and after a recorded keep
  or a narrowed `ok` the message's keyboard is replaced by one button
  `Chosen: <the button's label>`. These replies are not maintainer contacts:
  no `maintainer.contact` event is recorded for them. The poller already
  drops every update from a chat other than the configured one, which is
  what makes the answer the maintainer's; that is unchanged. An issue number
  is not looked up when it is recorded: AC-3's term rule ends a term whose
  issue is closed or missing at the next judgement, which asks again.
- AC-6. **The maintainer answers on the host.** Given the `contacts` command
  of `bin/scheduler.ts` and `src/contacts/commands.ts`, when it is run, then:
  - `panelator-scheduler contacts scope` prints the record as JSON
    (`{"asked":null,"decision":null}` when there is none) and exits 0.
  - `contacts scope keep --until <YYYY-MM-DD>` and
    `contacts scope keep --until-issue <n>` record the decision of AC-5 for
    `asked.found` with `by: "command"`, write the `contact-scope-decision`
    log line, print the decision and exit 0. Both flags, neither, a past or
    invalid date, or a number that is not a positive integer print the usage
    and exit 1 with the record unchanged. With no `asked` on record the
    command prints `no wider scope is on record; nothing to keep` and exits 1.
  - `contacts scope clear` sets `asked` and `decision` to `null`, writes
    `contact-scope-ended` with reason `cleared`, and exits 0, so the next
    judgement of a wider scope asks again. It is how the maintainer takes a
    decision back.

  The commands call GitHub for nothing. The usage text of `bin/scheduler.ts`
  and `tools/README.md` name them.
- AC-7. **The decision is visible wherever the scope is.** Given a
  credential-check run, when its input is built, then the judgement of AC-3
  has already run on this run's check result and the input's `scope` is
  `{ status, reason, found, asked_at, decision }`: `status` and `reason` as
  the check returned them, `found` when the check gave one, `asked_at` the
  record's `asked.at` when `asked` is for this scope and otherwise `null`,
  and `decision` the record's `{ until, until_issue, recorded_at, by }` when
  it is for this scope and otherwise `null`. A scope that failed has `status`
  `failed` with or without a decision. `schemas/scheduler/credential-check-input.json`
  describes these fields. The agent's prompt
  (`agents/standing/credential-check.md`) replaces "a `scope` that failed is
  already notified, do not file it again" with text saying that a failed
  `scope` is the scheduler's to raise, that it asks the maintainer once per
  distinct scope and `scope.decision` holds the recorded answer, and that
  the agent files no finding and no warning for it, with or without a
  decision. Given `panelator-scheduler --check-auth` and a failed scope
  whose `found` equals the record's `decision.found`, then the line reads
  `installation scope FAILED: <reason>; kept by the maintainer's decision of <recorded_at> until <D>`
  (or `until issue #<n> closes`) in place of the fix; `--check-auth` sends
  no notification and does not write the scope record (`contacts/scope.json`),
  because the judgement of AC-3 never runs under it. A failed scope's
  `contact-scope` service-log line is written as AC-3 says, and the token
  file is refreshed as on every start.
- AC-8. **Nothing about first contact is weakened.** Given the
  implementation PR, when it is read, then `agents/parameters.yaml` and
  `src/contacts/gate.ts` do not differ from `main`; and a test shows that
  with a `decision` on record whose term holds, for exactly the scope the
  mocked GitHub reports, `checkInstallationScope` still returns `failed`
  with that scope, and the credential-check input's `scope.status` is
  `failed`.
- AC-9. **The whole course, recorded.** Given a test world with a credential
  check whose scope check returns a wider scope F, when the agent runs on
  three successive days, then exactly one `maintainer.contact` event has the
  label `contact-scope`. When a keep until a date is then recorded and the
  agent runs on two more days before that date, then there is still one, and
  each run's input carries the decision. When the date has passed, the next
  run sends a second question whose text names the ended term, and the run
  after it sends nothing. When the check then returns another scope F2, the
  next run sends a third. When the check returns `ok`, the record is cleared
  and nothing is sent; when it returns F again, a fourth is sent. A check
  that throws on a run sends a `contact-scope-unchecked` notification and
  leaves the record as it was.

## 4. Interfaces and files

The implementation changes or adds these, and nothing else that is a
sensitive path:

- `tools/scheduler/src/contacts/scope.ts`: `found` on a failed result, and
  the repository list read whatever the selection (AC-1).
- `tools/scheduler/src/contacts/scope-decision.ts` (new): the record's read
  and write, the comparison of two scopes, the term rule, `judgeScope`, the
  question's text and buttons, and the parsing of an answer (AC-2 to AC-5).
  Other new files the implementation needs for these go under
  `tools/scheduler/src/contacts/`.
- `tools/scheduler/src/contacts/commands.ts`: `contacts scope`,
  `contacts scope keep` and `contacts scope clear` (AC-6).
- `tools/scheduler/src/state/paths.ts`: `contactsScope` (AC-2).
- `tools/scheduler/src/standing/run.ts` and
  `tools/scheduler/src/standing/credential-check-input.ts`: the pre-run
  calls the judgement in place of the notification, and the input's `scope`
  carries the fields of AC-7.
- `tools/scheduler/bin/scheduler.ts`: the start-up judgement, the
  `--check-auth` line and the usage text (AC-3, AC-6, AC-7).
- `tools/scheduler/src/telegram/answers.ts`, and other files under
  `tools/scheduler/src/telegram/` as the scope answer needs them (AC-5).
- `tools/scheduler/src/service/loop.ts`, where the wiring of the Telegram
  answers needs the scope check and the notifier (AC-5).
- `schemas/scheduler/contact-scope.json` (new, AC-2) and
  `schemas/scheduler/credential-check-input.json` (AC-7).
- `agents/standing/credential-check.md` (AC-7).
- `tools/README.md`: the three commands and the once-per-scope question
  (AC-6).

Outbound calls. The implementation adds these call sites, each using a client
and credential the scheduler already holds, and no other:

- The issue read of AC-3: `GithubClient.issue(N)` in `judgeScope`, that is
  `GET /repos/{owner}/{repo}/issues/{issue_number}` (and the timeline read
  that method makes for an open issue) on the configured repository, with
  the installation token the scheduler's GitHub client already uses. It runs
  at a judgement of a failed scope whose decision names an issue. The
  answers that end the term are an issue that is closed, `null` (missing, `404`,
  or a pull request) and a thrown `410`; any other error keeps the term for
  that judgement and logs `contact-scope-term-unchecked`.
- The question's send of AC-4: `sendMessage` with an inline keyboard to the
  configured chat through the Telegram channel, with the bot token already
  held, asked for by AC-4 and the issue. No other chat is addressed.
- The answers of AC-5: `answerCallbackQuery`, `editMessageReplyMarkup` and
  reply `sendMessage` calls to the same chat, with the same bot token, made
  when an update of the existing poller carries a scope answer.
- The scope check run by AC-5 on a `narrowed` answer: the existing
  `checkInstallationScope`, that is `GET /app/installations` with the App
  JWT and `GET /installation/repositories` with the installation token. It
  is now also called when a Telegram update arrives, as well as at start-up
  and in the credential check's pre-run.

No network listener and no shell execution is added; the commands of AC-6
read and write the record file only.

Tests. The searches for the tests that pin what this spec changes (the
number of spec 099 and its AC-11 and AC-12, the names of the files above,
and the literals `contact-scope`, `SCOPE_FIX`, `Alerts take no reply` and
`already notified`) found these, which change:

- `tools/scheduler/test/contacts.test.ts`: the block
  `installation scope (spec 099 AC-11)` gains `found` for a second
  repository, for `all` and for a second installation (AC-1); new tests for
  the record, the judgement, the term rule, the cut of an over-long question (AC-4), the commands and the grep of
  AC-2 (AC-2, AC-3, AC-6, AC-8).
- `tools/scheduler/test/e2e-9.test.ts`: the test
  `the credential check woken for an entry near expiry sends one credential-expiry notification and nothing twice that day; a scope failure sends one contact-scope notification`
  stubs a failed scope without `found`, which is now unchecked; its stub
  gains `found` and it asserts one `contact-scope` contact (AC-3, AC-4). The
  course of AC-9 is a new test here or in a new file beside it.
- `tools/scheduler/test/credentials.test.ts`: the test
  `runs runCheck per entry and the scope check once, validates, and holds no secret`
  asserts the input's `scope` with `toEqual`, which the fields of AC-7
  change; the test of the agent's definition gains the prompt's
  naming of the scope's decision field (AC-7).
- `tools/scheduler/test/telegram.test.ts`: new tests for a scope answer by
  button and by reply, the stale answer, and a reply to an alert still
  answered "Alerts take no reply" (AC-5).

Other test files, fixtures and helpers the implementation adds or changes
for these criteria go under `tools/scheduler/test/`.

Everything under tools/scheduler/, agents/ and schemas/scheduler/ that this
section does not name is unchanged, among them the parameters file, the
contact gate, the five stage prompts, the sensitive-path list and the
security review's criteria and instructions. The security review runs on
the implementation PR, since tools/scheduler/ and agents/ are sensitive
paths. Nothing here changes design section 3, a locked parameter, the
`maintainer` actor set or any text marked as a maintainer answer.

## 5. Verification

- `pnpm test:affected` from the repository root passes on the
  implementation PR, with the tests of section 4, and
  `pnpm -F @panelator/scheduler typecheck` is clean.
- `git diff origin/main -- agents/parameters.yaml tools/scheduler/src/contacts/gate.ts agents/stages/`
  of the implementation PR is empty (AC-8, section 2).
- On the laptop after deploy, with the installation as it is on 2026-12-17
  (it reaches `adam26davidson/char-matrix-dashboard` too): the first
  judgement sends one question with the two buttons; `panelator-scheduler
  contacts scope` shows `asked` for that scope; the next day's credential
  check sends no `contact-scope` notice; after the maintainer answers,
  `contacts scope` and the next credential-check input show the decision, or
  the record is cleared when the installation was narrowed, and
  `--check-auth` prints the line of AC-7 or `installation scope ok`.
- The next charter reflection's `maintainer_contacts` holds at most one
  `contact-scope` contact for each change of the scope or end of a term in
  its period.

## 6. Open decisions

None.
