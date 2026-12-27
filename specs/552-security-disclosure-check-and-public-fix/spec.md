# 552. An independent check judges each security advisory, and one that is safe to disclose is fixed by the public chain

Status: written 2026-12-27 for issue #1682 from section 4 of the design
`docs/designs/security-fix-paths.md` (planned child
`security-disclosure-check-and-public-fix`). Specs derived from the designs
need no maintainer approval (delivery-system design section 11). Amends
[008-agent-registry](../008-agent-registry/spec.md) AC-22,
[014-filer-batch-integrity](../014-filer-batch-integrity/spec.md) AC-9 and
[019-filer-collapses-identical-records](../019-filer-collapses-identical-records/spec.md)
AC-2 through AC-6 here (no issue for a security finding now holds for every
finding not judged `safe`), and
[549-security-advisory-ledger-and-daily-notice](../549-security-advisory-ledger-and-daily-notice/spec.md)
AC-1 through AC-8 here (the rows the check writes) and AC-6 through AC-11 here
(the entries of the states it sets). All four specs are built (their building
issues are closed), so the marks are plain and this spec's build carries out
the amendments.
Class: tooling. Domain: backend.
Parent: docs/designs/security-fix-paths.md
Derives from: [security fix paths](../../docs/designs/security-fix-paths.md)
sections 2 (public and private places, no work per finding by the
maintainer) and 4 (the disclosure check and the public path);
[design tree](../../docs/design-tree.md) R8.Q5 and R8.Q6 (the `priority`
label);
[008-agent-registry](../008-agent-registry/spec.md) AC-22,
[014-filer-batch-integrity](../014-filer-batch-integrity/spec.md) AC-9 and
[019-filer-collapses-identical-records](../019-filer-collapses-identical-records/spec.md)
AC-2 (the rule that a security finding never becomes a public issue);
[549-security-advisory-ledger-and-daily-notice](../549-security-advisory-ledger-and-daily-notice/spec.md)
(the ledger and the daily notice this spec reads and extends).

## 1. Goal

After spec 549 every draft security advisory has a ledger row in state `new`,
and the daily notice lists them all as waiting on a disclosure check that does
not exist yet. The maintainer's answer to question #8005139165 asks for that
check: "An independent check judges each finding, after merging duplicates.
If nothing running today can be attacked through it, the normal public chain
fixes it. Public text describes the change, not the attack. Any doubt sends
the finding to the private path."

After this spec:

- A standing agent of its own, `disclosure-check`, read-only (Read, Glob and
  Grep, as every standing agent), never the run that reported a finding nor
  the filer run that decided it, judges the ledger's `new` advisories, at most
  10 a UTC day, most severe first, so the open backlog is judged in a few
  days. For each it returns `duplicate`, `safe` or `private`.
- `duplicate`: the newer draft is closed on GitHub and its row names the
  older. `safe`: the scheduler files an ordinary issue from the check's public
  text, with the advisory's id, the class label, `validated` and `priority`,
  and the row becomes `public`. `private`: the row becomes `waiting` with a
  severity and a proposed fix, and the daily notice lists it every day.
- Any doubt is `private`: a failed run, a result that does not validate, a
  verdict missing for an advisory, a flaw the check cannot place against the
  list of what runs today, and a `safe` or `duplicate` verdict the scheduler
  cannot use.
- A new file `agents/running-today.yaml` lists what runs today and can be
  attacked, and what is in the repository but runs nowhere; the check's input
  carries it.
- `docs/process-spec.md` section 4.2 item 4 reads as design tree R8.Q5 now
  does.

## 2. Out of scope

- The private repository, the private chain, the landing, the targets and the
  end of an advisory (design sections 5 to 8, siblings
  `specs/550-private-security-repository-lane/spec.md`, `private-fix-chain`,
  `private-fix-landing` and `security-fix-targets-and-advisory-end`). In
  particular a `public` row does not become `merged` here, and a `waiting`
  row stays `waiting`.
- Any change to the findings filer: `agents/standing/findings-filer.md` and
  its decisions are unchanged, it still creates the draft advisory for every
  security record, and it never files a public issue for one.
- Any change to what decides that a diff gets the security review, to the
  sensitive paths or to the review criteria. A public fix is reviewed as any
  issue is (AC-11).
- An advisory closed or published on GitHub outside the pipeline: it is not
  judged (AC-3), and its row keeps its state.
- Splitting the daily notice into several messages: it stays one notice
  within Telegram's bound (spec 549 AC-6), most severe first within each
  group.

## 3. Acceptance criteria

"Given" states use temporary state directories, a fixed clock, a mocked GitHub
client, a mocked notifier and the fake harness, as in
`tools/scheduler/test/filer.test.ts` and `tools/scheduler/test/standing.test.ts`.

- AC-1. **What runs today.** The file `agents/running-today.yaml` validates
  against the new schema `schemas/scheduler/running-today.json`: an object
  with two arrays, `running` and `not_running`, of entries
  `{ name, what, paths }` (`name` unique across both lists, `what` one or two
  sentences, `paths` a non-empty array of repository paths, a directory ending
  in `/`), where a `running` entry also has `reach` (how it can be reached from
  outside: a network service, a token, a trigger) and a `not_running` entry
  `why` (why nothing of it runs today). The file holds, as `main` stands when
  this spec was written:
  - `running`: `scheduler` (the scheduler service and its stage runs on the
    delivery host, paths `tools/`, `agents/` and the root files
    `package.json` and `pnpm-workspace.yaml`); `github-app` (the
    `panelator-pipeline` App, its installation token and the private key,
    paths `tools/scheduler/src/github/`); one entry `credential:<name>` for
    each credential of `agents/credentials.yaml` (today `github-app-key`,
    `telegram-bot`, `aws-sso`, `claude-login`, `console-github-oauth`), paths
    `agents/credentials.yaml` and `tools/scheduler/src/credentials/`; one entry
    `workflow:<file>` for each file of `.github/workflows/` (today `ci.yml`,
    `hil.yml`, `yanked.yml`), path `.github/workflows/<file>`; and `console`
    (the hosted console, deployed by the scheduler, spec 324, from
    `console/` with its stack `console/infra/stack.yaml`), path `console/`.
  - `not_running`: `backend` (`backend/`), `web` (`web/`), `firmware`
    (`firmware/`: no release, there is no `firmware/releases.json`), `sdk`
    (`sdk/`) and `widgets` (`widgets/`), each with the `why` that no
    deployment or release of it exists; their code runs only in CI's tests,
    which the `workflow:` entries cover.
  The file's header comment says that a spec that deploys or releases
  something new moves or adds its entry in the same pull request, and that
  until the file names a thing the check treats a flaw in it as in doubt. A
  test asserts: the file validates; every credential name of
  `agents/credentials.yaml` has its `credential:` entry and every file of
  `.github/workflows/` its `workflow:` entry; and each of the directories
  `backend/`, `console/`, `firmware/`, `sdk/`, `web/`, `widgets/`, `tools/`,
  `agents/` and `.github/` is, contains or lies under a path of an entry, and
  every such entry is in the same one of the two lists.
- AC-2. **The check is a standing agent.** `agents/standing/disclosure-check.md`
  is a standing agent: `harness: pi`, `model: openai/gpt-6.1-sol`,
  `fallback: claude-fable-5-2`, `independent: true`, `tier: strong`,
  `effort: high`, `bounds: { timeout_min: 30, max_turns: 80, max_cost_usd: 4 }`,
  `permission: no-prompt`, `worktree: fresh`, `profile: none`,
  `input: disclosure-check-input`, `output: disclosure-check-result`,
  `actions: []`, `trigger: { schedule: 6h }` *(agent's call: the question
  check's independent model and fallback, so the judgement is not the filer's
  model's; a run every six hours judges a new advisory within hours, and a run
  with nothing to judge costs nothing, AC-3)*. The pi adapter (`tools/scheduler/src/adapters/pi.ts`) today gives a run
  with no profile, whose stage is not one of its four read-only stages, no
  `--tools` flag, so pi starts with bash, edit and write. `buildCommand`
  changes so that a run with no profile whose stage name is not `implement`,
  `fix`, `spec` or `design` (so every standing agent) gets the read-only tools
  `read,grep,find`, as `plan` and `review` do; the run's result still comes
  back as it does for a standing agent today. A test in
  `tools/scheduler/test/adapters-pi.test.ts` asserts `--tools read,grep,find`
  for stage `disclosure-check` with no profile, and that `implement` with no
  profile still gets no `--tools` flag. The two schemas
  `schemas/scheduler/disclosure-check-input.json` and
  `schemas/scheduler/disclosure-check-result.json` exist, the result schema
  extending `standing-result.json`. The registry loads it with the other seven
  standing agents. Its prompt says: the input's advisories are confidential;
  judge each against `running_today` and the repository on `main`; `safe` only
  when nothing listed under `running` can be attacked through the flaw as it
  runs today, or every affected path lies under a `not_running` entry and the
  flaw is not reached through a `running` one; a flaw in something neither
  list names is `private`; the public text of a `safe` verdict describes the
  change to make (what to change and why it is better) and never the attack,
  its trigger, the data it exposes or how to reproduce it, and quotes neither
  the advisory nor the finding; name as `of` only an older open advisory that
  reports the same flaw; when in doubt, `private`; the `summary` gives counts
  only; and a finding it records is about the pipeline, never about an
  advisory's flaw.
- AC-3. **The input, and a run with nothing to judge.** Before a run, the
  scheduler reads the ledger (spec 549 AC-1). The day's *remaining* number is
  `DISCLOSURE_CHECKS_PER_DAY` (10, *(agent's call)*: the 38 open drafts are
  judged in four days and one run's input stays small) less the number of
  distinct ids with a ledger line `by: "disclosure-check"` whose `at` falls on
  the current UTC day. The *candidates* are the current rows in state `new`,
  most severe first, then oldest `created_at`, then id. Given no candidate or
  no remaining number, then no harness starts and no GitHub call is made: the
  run is recorded as `ok` with the summary `Disclosure check: nothing to
  judge.` and the agent's next run is set by its schedule. Otherwise the
  scheduler lists the drafts (`listDraftSecurityAdvisories`, spec 549 AC-4),
  drops the candidates no longer a draft, and builds the input
  `{ day_limit, judge, open, running_today }`: `judge` the first
  `remaining` candidates, each `{ id, title, severity, created_at,
  description, ref, paths, finding, filer_reason }` (the description from the
  listing, the finding and the filer's reason from the last `security` triage
  row of the ref, else the finding of the queue record, else `null`); `open`
  every current row not in state `duplicate` or `ended`, the judged ones
  included, as `{ id, title, severity, state, created_at, description }` with
  each description cut to 2000 characters; and `running_today` the parsed
  file of AC-1. Given the listing fails, then the run fails before any harness
  starts, as a standing run whose input cannot be built, and no row changes.
  Given 38 `new` rows and none judged today, then the first run's `judge` holds
  10 rows, most severe first; a second run that day holds none and starts no
  harness; the next UTC day's first run holds the next 10.
- AC-4. **The result.** The result is
  `{ summary, findings?, verdicts }`, each verdict one of
  `{ id, verdict: "duplicate", of, reason }`,
  `{ id, verdict: "safe", title, body, class, paths, reason }` and
  `{ id, verdict: "private", severity, proposed_fix, reason }`, `severity` one
  of `low`, `medium`, `high`, `critical`. A verdict whose id is not in `judge`,
  or a second verdict for an id, is ignored and logged as
  `disclosure-verdict-ignored` with the id. Each id of `judge` with no verdict
  is taken as `private` with the reason `no verdict`. The `reason` stays in
  the private ledger and the run's own files; it reaches nothing public.
- AC-5. **Duplicates first.** The duplicate verdicts are applied before the
  others, oldest judged advisory first. A `duplicate` of A naming B is usable
  when B is in `open`, is not A, and is older than A (`created_at`, then id);
  when B itself became `duplicate` earlier in the same result, the row names
  the advisory B names. For a usable verdict the scheduler closes A's draft
  through a new client method `closeDraftSecurityAdvisory(id)` (GitHub's
  `PATCH /repos/{owner}/{repo}/security-advisories/{ghsa_id}` with
  `{ state: "closed" }`), then appends A's row with state `duplicate` and
  `duplicate_of: B`. Given a verdict that is not usable, or a close that
  fails (logged as `advisory-close-failed` with the id and the status, no
  message), then A is taken as `private` with the reason saying which.
- AC-6. **A safe verdict files a public issue.** A `safe` verdict is usable
  when: `title` is 1 to 200 characters and `body` 1 to 20000 after trimming;
  `class` is one of the configured feature and debt classes; `paths` is
  non-empty and each path is, or lies under, a path of an entry of AC-1's
  file; and
  neither the title nor the body contains, ignoring case, the advisory's title
  when it has at least 20 characters, nor a line of the finding's `evidence`
  of at least 40 characters. For a usable verdict the scheduler, as the App,
  through `createIssueRecorded` as the filer files an issue:
  - title: the verdict's title with every panelator marker neutralised
    (`neutraliseMarkers`);
  - body: the verdict's body with every `Spec:` and `Track:` line removed and
    every marker neutralised, as the filer treats a filed issue (spec 014
    AC-6, spec 200), then a blank line, `Affected paths: <paths, comma
    separated>`, and `Security advisory: <id>. An independent check judged it
    safe to disclose; this issue describes the change to make.`, and last the
    marker `<!-- panelator-security-public:<id> -->`;
  - labels: the class, `validated` and the configured priority label (`priority`
    by default, design tree R8.Q6).
  Before filing, the scheduler looks for an open issue by the App whose body
  carries that marker and, when there is one, uses it and files none (an
  earlier run that filed it and failed before its row). Then it appends the
  row with state `public`, `issue: <number>` and `paths` from the verdict.
  Given a verdict that is not usable, or an issue call that fails, then the
  advisory is taken as `private` with the reason saying which. Given a `safe`
  verdict for an advisory whose text the model copied into the body, then no
  issue is created and the row is `waiting`. No other text of the advisory,
  the finding or the verdict's reason reaches the issue.
- AC-7. **A private verdict, and every doubt.** For a `private` verdict, and
  for every advisory taken as `private` (AC-4 to AC-6, AC-9), the scheduler
  appends the row with state `waiting`, `severity` the verdict's when it gave
  a valid one and else the row's, and `proposed_fix` the verdict's (cut to
  2000 characters) or else `none: the disclosure check did not judge it
  (<reason>)`. Nothing is written to GitHub for it.
- AC-8. Amended by [558-private-fix-chain](../558-private-fix-chain/spec.md) AC-2: the reader also accepts `by: "private-chain"` and `private_issue`. **The rows.** Every row this spec writes is a new ledger line
  (spec 549 AC-1) for the advisory's id, with its `ref`, `title` and
  `created_at` kept, `at` from the clock and `by: "disclosure-check"`, and
  carries `duplicate_of` (state `duplicate`), `issue` (state `public`) or
  `proposed_fix` (state `waiting`). The ledger reader accepts `by:
  "disclosure-check"` and the three optional fields (`duplicate_of` a
  non-empty string, `issue` a positive integer, `proposed_fix` a string) and
  still skips a line that has one of them with another type. Given an
  append that fails after an issue was filed, then the error is logged as
  `advisory-ledger-unwritten`, the row stays `new`, and the next run finds
  the issue by its marker (AC-6) instead of filing a second.
- AC-9. **A failed run is private.** Given a run whose harness started and
  that ends `failed` (after its repair turn and fallback, spec 025), not
  postponed and not a transient failure (spec 045), then every advisory of its
  `judge` whose row is still `new` is taken as `private` with the reason
  `the disclosure check failed: <the run's reason, cut to 200 characters>`.
  Given a postponed or transient run, then no row changes and the advisories
  are judged by a later run.
- AC-10. **Nothing of an advisory leaks through the run.** The run's
  recorded summary (the `agent.run` event, the agent's state, the run's
  `summary.json`) is set by the scheduler to `Disclosure check: <n> judged
  (<d> duplicate, <s> safe, <p> private).`, whatever the model wrote. Every
  finding the run records is queued with `security: true`, so the filer can
  only make it a draft advisory or discard it (spec 014 AC-9), and the check
  judges it in turn.
- AC-11. Amended by [555-security-fix-targets-and-advisory-end](../555-security-fix-targets-and-advisory-end/spec.md) AC-12: the next step of `waiting` gains a sentence saying that its target clock does not run until the private chain takes its first advisory, and a `public` row whose repeated return is bounded waits. Amended by [558-private-fix-chain](../558-private-fix-chain/spec.md) AC-13: the `waiting` entry's next step changes and `private` gains an entry. **The daily notice.** The state entries of spec 549 AC-6 become:
  - `new`: words `new, not yet judged`; waits; next step `The disclosure check
    judges it, at most 10 advisories a day, most severe first. Who: the
    scheduler; nothing is asked of you.`
  - `duplicate`: words `duplicate, closed in favour of an older advisory`;
    does not wait; next step `None: the older advisory named on the line
    carries the fix. Who: nobody; nothing is asked of you.`; its lines end
    `| duplicate of <id>`.
  - `public`: words `public, judged safe to disclose`; does not wait; next
    step `The ordinary chain fixes it from the public issue named on the line.
    Who: the pipeline; nothing is asked of you.`; its lines end
    `| issue #<n>`.
  - `waiting`: words `waiting, judged exploitable or in doubt`; waits; next
    step `The private fix path is not live yet (docs/designs/security-fix-paths.md
    sections 5 to 7); it is listed here every day with its severity and
    proposed fix until the private chain takes it. Who: the scheduler's
    private chain, once built; nothing is asked of you.`; its lines end
    `| fix: <proposed_fix on one line, cut to 120 characters>`.
  The suffix stands after `| paths: <paths>` and before the `(changed)` and
  `(no longer a draft on GitHub)` markers. The other states keep no entry
  (`not defined yet`, for their siblings). Given a `waiting` row, then every
  daily notice lists it with its severity and fix; given a `public` or
  `duplicate` row, then it is listed once, on the notice after its change.
- AC-12. **process-spec 4.2 item 4.** `docs/process-spec.md` section 4.2
  item 4 reads:
  "**Security findings** are classified separately. The filer never files
  one on the public tracker: it records each as a draft repository security
  advisory, reported to the maintainer in one private daily notice. An
  independent disclosure check then judges each advisory, after merging
  duplicates (design tree R8.Q5; maintainer answer, question #8005139165).
  One that nothing running today can be attacked through becomes an ordinary
  public issue whose text describes the change and not the attack; its fix
  goes through the normal chain and gets the security review only where its
  diff touches a sensitive path (section 5), as for any issue, because its
  content is public once judged safe. Every other finding stays off the public
  tracker until its fix has merged, and its fix goes through the sensitive-path
  review (section 5) whatever its diff touches. Findings from that review go to
  the fix loop (spec 006)."
  Nothing else in the file changes.
- AC-13. **No new store.** The check's rows are lines of the existing ledger
  (`advisoryLedger`, dataset `scheduler-findings`, spec 549 AC-9), of the kind
  that dataset already holds (a security finding, its severity and its
  advisory's state); its run files and agent state are those every standing
  agent has, in their existing datasets; the fresh worktree is removed after
  the run. `tools/recovery/catalog.yaml` and `tools/recovery/stores.yaml` are
  unchanged.

## 4. Interfaces and files

The paths below under agents/ and tools/scheduler/ are sensitive paths; the
security review applies.

- `agents/running-today.yaml` (new): the list of what runs today (AC-1).
- `agents/standing/disclosure-check.md` (new): the standing agent and its
  prompt (AC-2).
- `tools/scheduler/src/adapters/pi.ts`: a run with no profile and a standing
  agent's stage gets the read-only tools (AC-2).
- `tools/scheduler/test/adapters-pi.test.ts`: that command line (AC-2).
- `agents/parameters.yaml`: only if the parameter definitions need an entry
  for a new standing agent (AC-2); no other change.
- `schemas/scheduler/running-today.json` (new) (AC-1),
  `schemas/scheduler/disclosure-check-input.json` (new) (AC-3) and
  `schemas/scheduler/disclosure-check-result.json` (new) (AC-4).
- `tools/scheduler/src/filer/disclosure-check.ts` (new):
  `DISCLOSURE_CHECKS_PER_DAY`, the remaining number and the candidates, the
  input builder, the running-today reader, and the application of the result
  and of a failed run (AC-3 to AC-10).
- `tools/scheduler/src/filer/advisory-ledger.ts`: the row's `by:
  "disclosure-check"` and its three optional fields (AC-8).
- `tools/scheduler/src/filer/advisory-notice.ts`: the entries of `new`,
  `duplicate`, `public` and `waiting` and the line suffixes (AC-11).
- `tools/scheduler/src/standing/run.ts`: the input of `disclosure-check-input`,
  the run that starts no harness, the application of the result, the failed
  run, the summary and the findings marked security (AC-3, AC-9, AC-10).
- `tools/scheduler/src/github/client.ts`: `closeDraftSecurityAdvisory(id)`
  (AC-5).
- `docs/process-spec.md`: section 4.2 item 4 (AC-12).
- `tools/scheduler/test/disclosure-check.test.ts` (new): the file of AC-1 and
  its coverage, the agent's definition (AC-2), the remaining number and the
  input (AC-3), each verdict and each kind of doubt (AC-4 to AC-7), the rows
  (AC-8), a failed and a postponed run (AC-9), the summary and the findings
  (AC-10), and the absence of any issue call for a `private` or doubtful
  advisory.
- `tools/scheduler/test/advisory-ledger.test.ts`: a `disclosure-check` row
  with each optional field is read, and one with a wrong type is skipped
  (AC-8).
- `tools/scheduler/test/advisory-notice.test.ts`: its test "groups by state in
  the table order, a state with no entry is named and listed only when
  changed" uses a `duplicate` row and expects `Next step: not defined yet`,
  which AC-11 makes false; it moves to a state with no entry (`private`), and
  the file gains the four entries, the suffixes and the daily listing of
  `waiting` (AC-11).
- `tools/scheduler/test/standing.test.ts`: its two lists of the real standing
  agents ("loads every real agent and cross-checks action code" and
  "registers the six standing agents") gain `disclosure-check` (AC-2).
- `tools/scheduler/test/client.test.ts`: `closeDraftSecurityAdvisory` sends
  the PATCH (AC-5).
- `tools/scheduler/test/helpers/`: the mocked client's
  closeDraftSecurityAdvisory, where a shared helper needs it (AC-5).

The searches for tests that pin the change found these. Spec 008 AC-22's test
that no issue-creation call is made for a security record (in
tools/scheduler/test/filer.test.ts and tools/scheduler/test/e2e-8.test.ts)
stays true: the filer files no issue, and only the check's own step does. No
test names spec 014 AC-9 or spec 019 AC-2 beyond the filer's privacy of a
retried or identical record, which this spec does not change. Spec 549 AC-1's
tests read rows `by: "filer"` and `by: "backfill"`, which stay valid. The tests
that load every real standing agent and run ticks
(tools/scheduler/test/loop-6.test.ts, tools/scheduler/test/state-file-notice.test.ts)
have an empty ledger, so the new agent starts no harness and makes no GitHub
call (AC-3). No test holds the text of `docs/process-spec.md` section 4.2.

## 5. Verification

- The tests named in section 4 run in `pnpm test`, and CI's required `test`
  check carries them.
- The review checks by reading: that the diff's changed files are among those
  section 4 names; that `docs/process-spec.md` section 4.2 item 4 reads as
  AC-12 gives it and nothing else in that file changed; that the prompt of
  `agents/standing/disclosure-check.md` says what AC-2 lists; that the only new
  issue-creation call is the one of AC-6, reached only for a usable `safe`
  verdict; and that nothing in the diff writes an advisory's description,
  finding, proposed fix or reason to GitHub, the event store or a notice
  other than the daily notice of AC-11.
- The implement stage reports in the pull request's description the output of
  `pnpm test:affected`, as a claim; the tests above are the evidence.
- Live, after the deploy (not a check of this pull request): within a day the
  first 10 open drafts have rows `duplicate`, `public` or `waiting`; each
  `public` row names an issue labelled `priority` whose body names the
  advisory's id and not the attack; and the next daily notice lists every
  `waiting` advisory with its severity and proposed fix.

## 6. Open decisions

None.
