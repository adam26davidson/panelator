# 208. A credential's steps are numbered once: the catalogue's steps carry no number of their own, and whoever shows them numbers them

Status: written 2026-12-10 for issue #455. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks two units:
[030-beyond-github](../030-beyond-github/spec.md) AC-2 (by AC-1) and
[069-github-app-key-check-signs-with-the-stored-key](../069-github-app-key-check-signs-with-the-stored-key/spec.md)
AC-3 (by AC-2). Both specs are built (issues #39 and #131 closed; spec
030's criteria were built by specs 069 and 099), so the marks are plain and
this spec's build carries out the amended behaviour.
Not a correction of a landed spec (spec 200): no criterion says whether a
catalogue step carries its own number, and the fix adds a load-time rule
(AC-3) that no landed criterion describes, so it needs this spec.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 7 (credentials the maintainer sets up by following a request's
steps), section 8 (Telegram carries credential requests and reminders) and
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design); [030-beyond-github](../030-beyond-github/spec.md) AC-2 (the
catalogue and its `setup` list, "in the words of a request") and AC-6 (a
credential request's `setup`, each step a string);
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-2 (`renew_steps`, and which list a `credential-expiry` warning carries);
[069-github-app-key-check-signs-with-the-stored-key](../069-github-app-key-check-signs-with-the-stored-key/spec.md)
AC-3 (a failed `cred set` or `cred check` prints the entry's `setup`
steps); [099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-4 (a request's Telegram body numbers its setup steps) and AC-12 (the
`credential-expiry` notification carries the steps);
[118-expired-harness-login-pauses-scheduler](../118-expired-harness-login-pauses-scheduler/spec.md)
AC-5 (the paused notice numbers `claude-login`'s `renew_steps`);
[spec 039](../039-spec-pr-marks-superseded-text/spec.md) (marks on a
landed spec's text).

## 1. Goal

A `credential-expiry` notification reads `1. 1. Open the App's settings on
GitHub ...`, `2. 2. Under Private keys ...`. `notifyCredential` in
`tools/scheduler/src/standing/run.ts` numbers each step it sends
(`steps.map((x,i)=>`${i+1}. ${x}`)`), and the `setup` strings of
`agents/credentials.yaml` already begin with their own number.

Every other list of steps in the scheduler is unnumbered text that its
reader numbers: the catalogue's `renew_steps` (spec 068 AC-2), a credential
request's `setup` (the stage prompt: "the scheduler numbers the steps, so a
step carries no number of its own"), which the request's Telegram body
numbers (spec 099 AC-4, `formatRequest` in
`tools/scheduler/src/chain/question.ts`), and the host's paused notice,
which numbers `claude-login`'s `renew_steps` (spec 118 AC-5,
`tools/scheduler/src/service/host.ts`). The catalogue's `setup` lists are the
only steps that carry their own numbers, and a `credential-expiry` warning
carries `setup` or `renew_steps` by the same code path (spec 068 AC-2), so
the notification cannot number one list and not the other.

*(agent's call: the catalogue drops the numbers, the readers number.)* The
issue leaves open which side drops them. The readers of a catalogue entry's
`setup` on `main` are three: `notifyCredential`, which numbers it; the
credential-check standing agent's input
(`tools/scheduler/src/standing/credential-check-input.ts`), which hands the
list to the agent, whose warning steps the scheduler replaces with the
catalogue's own (spec 068 AC-2); and the failure output of `cred set` and
`cred check` (`act` in `tools/scheduler/src/credentials/commands.ts`), which
prints the strings as they are and is the only reader relying on the numbers
in them. Dropping the numbers in the catalogue and numbering in that one
printer makes the catalogue follow the convention every other list follows,
keeps the printed `cred` output exactly as it is today, and leaves the
notification code alone. Stripping a leading number in `notifyCredential`
instead would keep two conventions for the same field and break again the
first time an entry is written either way.

## 2. Out of scope

- The wording of any step: only the leading `N. ` of each `setup` string
  goes. A step that refers to another by number (`telegram-bot`'s "right
  after step 2") stays right, because the shown list is still numbered from
  1 in the same order.
- The credential-check standing agent's prompt
  (`agents/standing/credential-check.md`) and its warning `steps`, which the
  scheduler already replaces with the catalogue's steps for every catalogue
  entry (spec 068 AC-2).
- Credential requests raised by stages and their Telegram body (spec 099
  AC-4): already unnumbered steps numbered once. Test fixtures whose request
  steps carry numbers (`setup: ["1. log in"]` and the like) test the
  request's shape, not the catalogue, and are not changed.
- The host's paused notice (spec 118 AC-5), which already numbers
  unnumbered `renew_steps`.
- `schemas/scheduler/credential-catalogue.json`: the rule of AC-3 is the
  loader's, like the loader's other rules on an entry, so the schema does
  not change.

## 3. Acceptance criteria

- AC-1. **The catalogue's steps carry no number of their own.** Given
  `agents/credentials.yaml` on this spec's build, then no string of any
  entry's `setup` or `renew_steps` begins with a number followed by a dot
  (`/^\s*\d+\.\s/`): each of the five entries' `setup` steps
  (`github-app-key`, `telegram-bot`, `aws-sso`, `claude-login`,
  `console-github-oauth`) is the string it is on `main` with its leading
  `N. ` removed, in the same order, and nothing else in the file changes.
  Every place that shows a catalogue list to the maintainer numbers it,
  from 1, one step per line, as `<n>. <step>`.
- AC-2. **The `cred` failure output numbers the steps.** Given `cred set
  <name>` or `cred check [<name>]` whose check fails, then the lines printed
  after `<name>: check failed: <reason>` are the entry's `setup` steps, each
  as `<n>. <step>` with `n` counting from 1: for `github-app-key` on this
  spec's build, the same text the command printed on `main` before it.
  The exit code and every other line are unchanged.
- AC-3. **A numbered step does not load.** Given a catalogue file in which
  a string of an entry's `setup` or `renew_steps` matches `/^\s*\d+\.\s/`,
  when `loadCatalogue` reads it, then it throws, as for its other rules, an
  error that names the file, the entry and the rule:
  `<path>: <name>: a setup or renew_steps step carries no number of its own;
  the scheduler numbers the steps`. A step that only contains a number
  elsewhere (`Run ... --region us-east-2`) loads.
- AC-4. **The issue's case.** Given the repository catalogue,
  `github-app-key` not set in the index and a credential-check result whose
  `warnings` list `github-app-key`, when the standing run applies it, then
  the `credential-expiry` notification's step lines are `1. Open the App's
  settings on GitHub (...)`, `2. Under Private keys, ...`, `3. On the laptop
  run ...` and `4. Restart the service ...`, and no line of it matches
  `/^\d+\. \d+\. /`.

## 4. Interfaces and files

- `agents/credentials.yaml`: the leading `N. ` removed from every `setup`
  string of the five entries (AC-1); the file's header comment may say that
  steps carry no number of their own.
- `tools/scheduler/src/credentials/commands.ts`: `act` prints the failed
  entry's `setup` as `${i + 1}. ${step}` (AC-2).
- `tools/scheduler/src/credentials/catalogue.ts`: `loadCatalogue` fails an
  entry with a numbered `setup` or `renew_steps` step (AC-3).
- `tools/scheduler/src/standing/run.ts`: no change expected; it is named so
  that the scope gate admits a change to it should the build need one, for
  example a comment on `notifyCredential`.
- `tools/scheduler/test/`: the tests, listed as the directory, because every
  path under `tools/scheduler/` is sensitive and the scope gate admits a
  changed sensitive file only when this section names it or a directory
  above it. The files expected to change are
  `tools/scheduler/test/credentials.test.ts` (its `cred` failure-output
  test, which compares the printed lines to the raw `setup`, and the new
  loader and catalogue tests) and
  `tools/scheduler/test/standing-heads-up.test.ts` or
  `tools/scheduler/test/e2e-aws.test.ts` (AC-4); the directory entry also
  covers `tools/scheduler/test/fixtures/` and any other test or helper under
  it that must change to keep passing.
- Marks (spec 039): spec 030 AC-2 carries an `Amended by` mark naming this
  spec's AC-1, and spec 069 AC-3 one naming AC-2.

No schema, prompt, configuration or state path changes.

## 5. Verification

`pnpm test` from the repository root passes with these tests:

- AC-1: the repository catalogue (`repoCatalogue()` in
  `tools/scheduler/test/credentials.test.ts`) loads, and no `setup` or
  `renew_steps` string of any entry matches `/^\s*\d+\.\s/`; the existing
  assertions on the entries' step text and counts pass unchanged.
- AC-2: the existing `cred` failure-output test asserts the lines after the
  first equal `setup.map((s, i) => `${i + 1}. ${s}`)`, and its first line
  begins `1. Open the App's settings on GitHub`.
- AC-3: `loadCatalogue` on a copy of the repository catalogue with
  `"1. x"` as a `setup` step of one entry throws naming that entry and the
  rule, as does `" 2. x"` in a `renew_steps`; `"Run x on port 2. Then y"`
  and `"Use region us-east-2."` load.
- AC-4: a standing credential-check run over the repository catalogue with
  a scripted warning for `github-app-key` sends one `credential-expiry`
  notification whose text contains `\n1. Open the App's settings on GitHub`
  and matches no line `/^\d+\. \d+\. /m`.
- The existing tests of `tools/scheduler/test/standing-heads-up.test.ts`,
  `tools/scheduler/test/e2e-aws.test.ts`, `tools/scheduler/test/e2e-9.test.ts`
  and `tools/scheduler/test/question.test.ts` pass unchanged.

## 6. Open decisions

None.
