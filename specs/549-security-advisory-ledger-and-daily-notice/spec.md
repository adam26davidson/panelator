# 549. Security advisories are kept in a private ledger and reported in one daily notice with a next step for each

Status: written 2026-12-27 for issue #1681 from section 3 of the design
`docs/designs/security-fix-paths.md` (planned child
`security-advisory-ledger-and-daily-notice`). Specs derived from the designs
need no maintainer approval (delivery-system design section 11). Amends
[008-agent-registry](../008-agent-registry/spec.md) AC-22 through AC-3 here
(the notification sent for each created advisory). Spec 008 is built (its
building issue is closed), so the mark is plain and this spec's build carries
out the amendment.
Class: tooling. Domain: backend.
Parent: docs/designs/security-fix-paths.md
Derives from: [security fix paths](../../docs/designs/security-fix-paths.md)
sections 1 (at most one advisory notice a day, each advisory with a next
step), 2 (public and private places) and 3 (the ledger and the daily notice);
[design tree](../../docs/design-tree.md) R8.Q5 as the maintainer's answer to
question #8005139165 changed it;
[008-agent-registry](../008-agent-registry/spec.md) AC-22 (the draft advisory
and its notice);
[014-filer-batch-integrity](../014-filer-batch-integrity/spec.md) AC-5 (the
notices of a failed or held advisory, which stay);
[102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
and [475-log-only-notices-are-not-contacts](../475-log-only-notices-are-not-contacts/spec.md)
(the notifier, its rate limiter and the `maintainer.contact` record) as
tools/scheduler/src/notify/ implements them; [448-recovery-store-governance](../448-recovery-store-governance/spec.md)
(the store register).

## 1. Goal

Today `applyFilerResult` (tools/scheduler/src/filer/apply.ts) creates a draft
repository security advisory and calls the filer's `notify` with the text
`Security advisory <id>` and the finding's ref as the key. The notice carries
only the id, and each has its own label (`findings-filer:<ref>`), so none
counts as recurring and nothing ever reads the drafts again: 38 were open
when the design was written.

After this spec:

- The scheduler keeps one private record per draft advisory, the *advisory
  ledger*, in its state directory: the advisory's id, the finding's ref, the
  title, the severity, the affected paths, the time it was created, and a
  state. The filer writes the record when it creates the advisory, and a daily
  step adds one for every draft advisory on GitHub that has none, so the
  drafts open before this spec are in the ledger after its first run.
- The per-advisory notice is no longer sent. At most once a day the scheduler
  sends one notification under one fixed label that lists every advisory whose
  state changed since the last notice and every advisory that waits on
  something, each with its id, title, severity, affected paths, state in words
  and next step with who takes it. A day with nothing to report sends nothing.
- This child sets only the state `new`. Judging an advisory, and every other
  state of the design's table, are its siblings'. Until the disclosure check
  of the design's section 4 is built, every advisory is `new`, waits on that
  check, and is listed every day with a next step saying so.

## 2. Out of scope

- Judging an advisory (duplicate, safe, private), the file of what runs
  today, the public path and every state after `new`: sibling
  `security-disclosure-check-and-public-fix` (design section 4). That sibling
  also changes the next step a `new` advisory shows once the check runs.
- The private repository, the private chain, the landing, the targets and the
  end of an advisory (design sections 5 to 8).
- The notices of a failed or held advisory (spec 014 AC-5) and the capability
  issue (spec 014 AC-6): they report that an advisory could not be created and
  stay exactly as they are.
- An advisory closed or published on GitHub outside the pipeline: its row
  keeps its state (section 8's child ends rows); the notice only says that it
  is no longer a draft (AC-6).
- Any change to the filer's prompt, its decisions, or which records become
  advisories: `agents/standing/findings-filer.md` is unchanged.
- A time zone or hour setting for the notice: the hour is a constant (AC-5).

## 3. Acceptance criteria

"Given" states use temporary state directories, a fixed clock, a mocked GitHub
client and a mocked notifier, as in `tools/scheduler/test/filer.test.ts`.

- AC-1. Amended by [552-security-disclosure-check-and-public-fix](../552-security-disclosure-check-and-public-fix/spec.md) AC-8: the disclosure check also writes rows `by: "disclosure-check"` in the states `duplicate`, `public` and `waiting`, carrying `duplicate_of`, `issue` or `proposed_fix`. Amended by [555-security-fix-targets-and-advisory-end](../555-security-fix-targets-and-advisory-end/spec.md) AC-1: the advisory follow also writes rows `by: "fix-follow"` (`public` to `merged` or `new`, `merged` to `ended`), carrying `pr`, `merged_at` or `end`, and a `merged` row of either path carries `pr` and `merged_at`. **The ledger.** The ledger is the file `findings/advisories.jsonl`
  under the state directory, the state path `advisoryLedger`. Each line is one
  JSON row `{ id, ref, title, severity, paths, created_at, state, at, by }`:
  `id` the advisory's GHSA id; `ref` the finding's queue ref, or `null` when
  no triage row or marker names one (AC-4); `title` the advisory's title;
  `severity` one of `low`, `medium`, `high`, `critical`; `paths` an array of
  strings; `created_at` and `at` ISO times; `by` `filer` or `backfill`; and
  `state` one of the eight states of the design's section 3 table (`new`,
  `duplicate`, `public`, `waiting`, `private`, `landing`, `merged`, `ended`).
  The file is only appended to. The *current row* of an id is its last line;
  a later sibling that changes a state appends a new line for the id with the
  new state and time. A reader skips a line that does not parse or does not
  have this shape, and logs `advisory-ledger-line-skipped` with the line's
  number and no content. The affected paths are taken from the finding's
  `where`: split at commas and semicolons, each part trimmed, a trailing
  `:<line>` or `:<line>-<line>` dropped, empty parts dropped and repeats
  removed, in order; with no finding they are `[]`. This child writes only
  rows with state `new`. Given a ledger with lines for ids A and B, and a
  second line for A with another state, then the current rows are A's second
  line and B's line.
- AC-2. **The filer writes the row.** Given a `security` decision (or a
  confidential record applied as `security`, spec 014 AC-9) whose advisory is
  created, or found again by its private marker, then `applyFilerResult`
  appends a row for its id with state `new`, `by: "filer"`, the decision's
  ref, the advisory title and severity it sent, the paths of the record's
  finding and `created_at` and `at` from the filer's clock, unless the ledger
  already holds a row for that id. Given the advisory call fails, then no row
  is written. Given the append fails, then the error is logged as
  `advisory-ledger-unwritten` with the id, the batch goes on, and the daily
  step adds the row (AC-4).
- AC-3. **No notice per advisory.** Given an advisory that is created or found
  again, then the filer sends no notification for it: the call
  `notify("Security advisory <id>", ref)` is gone. Given an advisory call that
  fails, or a ref that is held, then the notices of spec 014 AC-5 are sent
  exactly as before. A test asserts both: no `notify` call after a successful
  advisory, and the same failure and hold notices as on `main`.
- AC-4. **Every draft advisory has a row (the backfill).** Given the daily
  step runs (AC-5), then it first lists the repository's draft security
  advisories through a new client method `listDraftSecurityAdvisories()`
  (GitHub's `GET /repos/{owner}/{repo}/security-advisories` with
  `state: draft`, paginated), which returns each one's `ghsa_id`, `summary`,
  `severity`, `description` and `created_at`. For each draft whose id has no
  row, it appends a row with state `new` and `by: "backfill"`: the title and
  severity from the advisory (a severity GitHub does not give as one of the
  four reads `high`, as the filer's default does), `created_at` from the
  advisory, `at` from the clock, the ref from the last triage row whose
  `advisory` is that id, or else from the description's marker
  `<!-- panelator-security-finding:<ref> -->`, or else `null`, and the paths
  from that triage row's `finding`, or else from the queue record of that ref,
  or else `[]`. Given 38 draft advisories and an empty ledger, then after the
  first step the ledger holds 38 rows, one per id, and a second step adds
  none. Given the listing fails, then the step logs
  `advisory-backfill-failed` with the error's status and no message, adds no
  row, and goes on to the notice with the ledger it has.
- AC-5. **When the notice is due.** The scheduler's tick runs the advisory
  step, only when its dependency `advisoryNotice` is supplied to the loop (absent
  means no step, as for the hardware reminders; the service's entry point
  supplies it and a test that builds its own tick dependencies does not), once the clock is at or after 09:00 UTC (`ADVISORY_NOTICE_HOUR_UTC`
  = 9, *(agent's call)*: the hour the maintainer set for the hardware
  reminders) on a UTC day for which the notice state does not record the
  step as done. The notice state is the file
  `findings/advisory-notice.json`, the state path `advisoryNotice`:
  `{ day, sent_at, states }`, where `day` is the last UTC day the step was
  done, `sent_at` the time of the last notice sent (or `null`) and `states`
  the state of each listed id at that notice. The step is done for the day
  when it sent a notice, or when it found nothing to report, and only then is
  the file written; a notice is never sent twice on one UTC day. Given a step
  done at 09:05 on a day, then a tick at 15:00 that day runs no step and lists
  no advisories; a tick at 09:00 the next day runs it. Given a tick at 08:59,
  then no step runs.
- AC-6. Amended by [552-security-disclosure-check-and-public-fix](../552-security-disclosure-check-and-public-fix/spec.md) AC-11: the states `duplicate`, `public` and `waiting` gain their entries and line suffixes, a `waiting` line carries its proposed fix, and the next step of `new` names the running check. Amended by [555-security-fix-targets-and-advisory-end](../555-security-fix-targets-and-advisory-end/spec.md) AC-5: a late advisory is listed every day whatever its state, with a `(late by ...)` marker, and the states `merged` and `ended` gain their entries and suffixes (AC-12). **What the notice says.** An advisory is *listed* when its current
  row's state differs from its entry in `states` (an id absent from `states`
  has changed), or when its state waits on something. This child defines the
  entry of `new`: it waits on something; its state in words reads `new, not
  yet judged`; and its next step reads `No fix path is built yet: the
  disclosure check of docs/designs/security-fix-paths.md section 4 will judge
  it. Who: the scheduler, once that check is built; nothing is asked of you.`
  The sibling that sets another state adds that state's entry; a row in a
  state with no entry is listed with the state's name and the next step `not
  defined yet`. Given no advisory is listed, then no notification is sent and
  the step is done for the day. Given some are listed, then one notification
  is sent whose text is:
  - a first line `Security advisories: <n> listed, <c> changed since <the
    last notice's UTC day, or "the first notice">.`;
  - one group per state, in the order of the design's table, headed by the
    state in words, the number in the group and the next step, which apply to
    every advisory in the group;
  - under it one line per advisory, most severe first and then oldest
    `created_at` first: `- <id> [<severity>] <title> | paths: <paths>`, with
    the title cut to 100 characters, at most three paths followed by `+<k>
    more`, `none stated` for no paths, `(changed)` after a listed advisory
    whose state changed, and `(no longer a draft on GitHub)` after one whose
    id the day's listing (AC-4) succeeded without;
  - the whole text kept within Telegram's 4096 characters (`MESSAGE_MAX` of
    tools/scheduler/src/notify/telegram.ts) by leaving out whole advisory
    lines from the end and closing with `... and <m> more advisories; the
    full list is the ledger findings/advisories.jsonl in the scheduler's
    state directory.`
  Given 38 `new` rows and no notice before, then the notice has the first line
  `Security advisories: 38 listed, 38 changed since the first notice.`, one
  group for `new`, and a text of at most 4096 characters; given the same 38
  rows the next day, then the notice is sent again with `0 changed` and no
  `(changed)` marker. Given every row has a state whose entry does not wait
  and none changed, then nothing is sent.
- AC-7. **One recurring, private notice.** The notice is sent through the
  scheduler's notifier as `{ issue: 0, gate: "security", label:
  "security-advisories" }`, so every daily notice has the same identity and
  the maintainer-contact grouping (spec 475) counts it as one recurring
  notice. The gate `security` is not a lasting gate, so the rate limiter's
  window (`notify_rate_limit_hours`, 4 hours) never suppresses a notice of the
  next day. The notice goes only to the notifier, which carries it to the
  maintainer's private channel (Telegram, its outbox, or the service log in
  the state directory); the step writes nothing to GitHub. The `Notification`
  type gains an optional `record_text`: when set, the `maintainer.contact`
  event that `recordedNotifier` writes carries it as its `text` in place of
  the notice's text. The advisory notice sets `record_text` to `Security
  advisory notice: <n> advisories listed.`, so no advisory's id, title or
  paths reaches the event store, and so none reaches the reflection input that
  copies example texts of contacts (`groupContacts` in
  tools/scheduler/src/reflection/input.ts). Given a notice sent with
  `record_text`, then the recorded event's `text` is the `record_text`; given
  one without it, the event is as today.
- AC-8. **The step never stops the tick.** Given the notifier throws, then
  the step logs `advisory-notice-failed` with the error, writes no notice
  state, and runs again on the next tick (the rate limiter holds no identity
  that was not delivered, spec 114 AC-5). Given the ledger cannot be read,
  then the step logs `advisory-notice-failed`, sends nothing and runs again on
  the next tick. No failure of the step throws out of the tick.
- AC-9. **The two stores are classified.** The state paths `advisoryLedger`
  and `advisoryNotice` are declared in tools/scheduler/src/state/paths.ts and
  belong to the existing dataset `scheduler-findings`, whose classification is
  unchanged: privacy `internal`, treatment `protect`, snapshot `jsonl-prefix`,
  hourly, retention `modelled-default`, its validation (each file read back,
  sizes compared, every JSONL line parses) and its restore (files copied back
  while the scheduler is stopped). The ledger holds the same kind of content
  that dataset already holds (`triage.jsonl` keeps each security finding and
  its advisory id; `queue.jsonl` keeps the finding itself), and the notice
  state is a small rewritten file like `findings/cursor.json` there. The store
  register `tools/recovery/stores.yaml` gains the two lines
  `advisoryLedger: scheduler-findings` and
  `advisoryNotice: scheduler-findings` under `scheduler-state-paths`, so the
  owner declares both and neither is left to the dataset's `findings` rule;
  the governance check (spec 448) passes, and the state-paths test of the
  catalog (spec 431 AC-5) resolves both keys to `scheduler-findings`.

## 4. Interfaces and files

The paths below are under tools/scheduler/ and tools/recovery/, which are
sensitive paths; the security review applies.

- `tools/scheduler/src/filer/advisory-ledger.ts` (new): the row type and the
  eight states, `readAdvisoryLedger` (current rows, skipped lines logged),
  `appendAdvisoryRow`, the paths of a finding's `where` (AC-1), and the
  backfill from the draft listing, the triage log and the queue (AC-4).
- `tools/scheduler/src/filer/advisory-notice.ts` (new):
  `ADVISORY_NOTICE_HOUR_UTC`, the state entries (`new` only), the renderer
  and its length bound (AC-6), and the daily step `advisoryNotice(deps)` that
  backfills, renders, sends and writes the notice state (AC-5, AC-7, AC-8).
- `tools/scheduler/src/filer/apply.ts`: the row written after a created or
  found advisory, and the success notice removed (AC-2, AC-3).
- `tools/scheduler/src/github/client.ts`: `listDraftSecurityAdvisories()`
  (AC-4).
- `tools/scheduler/src/notify/types.ts`: the optional field record_text of
  the Notification type (AC-7).
- `tools/scheduler/src/notify/recorded.ts`: the recorded event's text is
  record_text when set (AC-7).
- `tools/scheduler/src/service/loop.ts`: the optional dependency
  `advisoryNotice?: { hourUtc: number }` and the step in the tick, after the
  hardware reminders, run only when that dependency is supplied and guarded
  so it never throws (AC-5, AC-8).
- `tools/scheduler/bin/scheduler.ts`: supplies `advisoryNotice` with
  `ADVISORY_NOTICE_HOUR_UTC` to the loop (AC-5).
- `tools/scheduler/src/state/paths.ts`: the state paths `advisoryLedger` and
  `advisoryNotice` (AC-1, AC-5, AC-9).
- `tools/recovery/stores.yaml`: the two register lines (AC-9).
- `tools/recovery/catalog.yaml`: the dataset scheduler-findings keeps its
  classification and its match of the state directory's findings directory; the implementation changes its
  entry only if the governance check asks for it (for example a producer
  line), never its privacy, treatment, snapshot, validation or restore
  (AC-9).
- `tools/recovery/test/catalog.test.ts`: the spec 431 AC-5 table gains
  advisoryLedger and advisoryNotice, both scheduler-findings (AC-9).
- `tools/scheduler/test/filer.test.ts`: a row written on a created advisory
  and on one found again, no second row for the same id, no row on a failed
  call, an append failure that does not stop the batch, and no `notify` call
  after a successful advisory while the failure and hold notices stay
  (AC-2, AC-3).
- `tools/scheduler/test/e2e-8.test.ts`: the AC-22 assertion on the two
  advisories of refs 4 and 5 keeps its two creation calls and
  `unmatched` empty; the two notification keys it counted are replaced by
  no notification from the filer for either advisory, and a ledger of two
  rows, one for each advisory id (AC-2, AC-3).
- `tools/scheduler/test/advisory-ledger.test.ts` (new): the current rows, a
  skipped line, the paths of `where`, and the backfill with its sources of ref
  and paths, its idempotence and a failed listing (AC-1, AC-4).
- `tools/scheduler/test/advisory-notice.test.ts` (new): when the step is due
  and done, the listed set, the text, its order and its bound, the identity,
  nothing sent on a day with nothing listed, and the failures (AC-5 to AC-8).
- `tools/scheduler/test/notify.test.ts`: record_text replaces the recorded
  event's text, and a notice without it is recorded as today (AC-7).
- `tools/scheduler/test/loop-advisory-notice.test.ts` (new): the tick runs the
  step once a UTC day after 09:00 when `advisoryNotice` is supplied and never
  when it is absent, and a throwing step does not stop the tick (AC-5, AC-8).
- `tools/scheduler/test/helpers/`: the mocked client's
  listDraftSecurityAdvisories, where a shared helper needs it (AC-4).

The searches for tests that pin the change found these. The success notice of
spec 008 AC-22 is pinned by identity, not by its text:
tools/scheduler/test/e2e-8.test.ts counts the two notification keys after two
successful advisories, so that test is listed above and changes. No test file
under tools/, agents/ or web/ holds the notice's text. Because the step runs
only when `advisoryNotice` is supplied, the tests that build their own tick
dependencies (for example tools/scheduler/test/e2e-1.test.ts) run no step and
need no route for the draft listing. The filer tests that count
`notify` calls (tools/scheduler/test/filer.test.ts, around its "advisory
failure is consumed privately" test and the held-ref tests) count only
failure and hold notices, or compare counts across a failing probe, and stay
true when a successful advisory sends nothing; the file is listed above for
the assertions it gains. No test asserts the maintainer-contact event text of a
notice that sets record_text, since none sets it today.

## 5. Verification

- The tests named in section 4 run in `pnpm test`, and CI's required `test`
  check carries them.
- The review checks by reading that the diff's changed files are among those
  section 4 names, that tools/scheduler/src/filer/apply.ts no longer calls
  `notify` with `Security advisory`, and that the notice's text reaches the
  event store only as `record_text` (AC-7).
- The implement stage reports in the pull request's description the output of
  `pnpm test:affected`, as a claim; the tests above are the evidence.
- Live, after the deploy (not a check of this pull request): on the first day
  at or after 09:00 UTC, the ledger holds one row for every open draft
  advisory and the maintainer gets one notice labelled `security-advisories`
  listing them all as `new`; no `Security advisory <id>` notice is sent for
  an advisory the filer creates afterwards.

## 6. Open decisions

None.
