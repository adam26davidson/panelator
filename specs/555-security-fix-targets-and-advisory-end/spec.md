# 555. A security fix has a target time by severity, a missed target is reported, and the advisory is closed or published once its fix is merged and deployed

Status: written 2026-12-27 for issue #1686 from section 8 of the design
`docs/designs/security-fix-paths.md` (planned child
`security-fix-targets-and-advisory-end`). Specs derived from the designs need
no maintainer approval (delivery-system design section 11). Amends
[549-security-advisory-ledger-and-daily-notice](../549-security-advisory-ledger-and-daily-notice/spec.md)
AC-1 through AC-1 here (the rows this spec writes) and AC-6 through AC-5 and
AC-12 here (the late listing, and the entries of `merged` and `ended`), and
[552-security-disclosure-check-and-public-fix](../552-security-disclosure-check-and-public-fix/spec.md)
AC-11 through AC-12 here (the `waiting` entry says why its clock does not
run, and a bounded `public` row waits). Both specs are built (their building issues are closed), so the marks
are plain and this spec's build carries out the amendments.
Class: tooling. Domain: backend.
Parent: docs/designs/security-fix-paths.md
Derives from: [security fix paths](../../docs/designs/security-fix-paths.md)
sections 1 (the maintainer is told when a fix misses its target; the advisory
is closed or published once its fix is merged and deployed), 2 (public and
private places, no work per finding by the maintainer), 3 (the ledger's
states) and 8 (targets and the end of an advisory);
[design tree](../../docs/design-tree.md) R8.Q5 as the maintainer's answer to
question #8005139165 changed it ("These findings go ahead of ordinary work,
ordered by severity, with a target time to fix. The spec proposes the
targets. I am told when one is missed." and "After the fix is merged, and
deployed where that applies, the advisory is closed or published as
appropriate.");
[014-filer-batch-integrity](../014-filer-batch-integrity/spec.md) AC-5, AC-6
and AC-8 (the capability issue and its answer, which a refused publication
follows);
[549-security-advisory-ledger-and-daily-notice](../549-security-advisory-ledger-and-daily-notice/spec.md)
and
[552-security-disclosure-check-and-public-fix](../552-security-disclosure-check-and-public-fix/spec.md)
(the ledger, the daily notice and the verdicts this spec reads);
[345-batched-scheduler-self-restarts](../345-batched-scheduler-self-restarts/spec.md),
[367-console-deploys-itself-from-main](../367-console-deploys-itself-from-main/spec.md)
and [324-reflection-sees-the-deployed-console](../324-reflection-sees-the-deployed-console/spec.md)
as tools/scheduler/src/service/restart.ts,
tools/scheduler/src/console/auto-deploy.ts and
tools/scheduler/src/console/source.ts implement them (what "deployed" means
for the scheduler and the console).

## 1. Goal

After specs 549 and 552 every draft advisory has a ledger row, the disclosure
check moves it to `duplicate`, `public` (an ordinary issue names its fix) or
`waiting` (the private path), and nothing follows a row further: a `public`
row stays `public` after its issue's fix merges, no advisory is ever closed or
published, and nobody is told when a fix is slow.

After this spec:

- Every judged advisory has a target time from the disclosure check's verdict
  to its fix's merge on the public `main`: 24 hours (critical), 3 days (high),
  7 days (medium), 14 days (low), on both paths. While the private chain has
  never taken an advisory, a `waiting` row's clock does not run, and the
  daily notice says why.
- When a target passes without the merge, the maintainer gets one private
  notification at that time under the fixed label `security-target-missed`,
  and the daily notice lists the advisory as late every day until it merges.
  Each merge records an event from which a metric derives the share of
  advisories merged within target.
- A `public` row becomes `merged` when its issue is closed by a merged pull
  request, and returns to `new`, to be judged again, when the issue is closed
  without one.
- A `merged` row is ended once what the fix changed is deployed: the
  scheduler publishes the advisory when the fix went by the private path and
  the flaw was in `firmware/`, `backend/`, `web/`, `sdk/` or `widgets/`, and
  closes it otherwise. The row becomes `ended`. A publication GitHub refuses
  the App reaches the maintainer once, as a capability question, as spec 014
  AC-6 does for a refused creation.

The private path's `merged` state is set by the sibling `private-fix-landing`;
this spec defines the shape of a `merged` row (AC-1) and reads it, and needs
nothing else of that sibling.

## 2. Out of scope

- The private repository, the private chain and the landing (design sections
  5 to 7): siblings `specs/550-private-security-repository-lane/spec.md`,
  `private-fix-chain` and `private-fix-landing`. This spec writes no row in
  `private` or `landing`, and writes `merged` only for the public path.
- Any change to the disclosure check, its verdicts or its daily number: a row
  this spec returns to `new` is judged again by it as any `new` row is.
- A row in any state other than `merged` whose advisory was closed or
  published on GitHub outside the pipeline: it keeps its state, and the daily
  notice keeps saying it is no longer a draft (spec 549 AC-6).
- A deployment the delivery system does not make today. Only the scheduler's
  own restart (spec 345) and the console's auto-deploy (spec 367) are
  deployments (AC-6); `agents/running-today.yaml` names nothing else as
  deployed or released. A spec that adds a deployment adds it to AC-6's table.
- Changing the targets by a parameter: they are constants (AC-3).
- Any change to the security review, the sensitive paths or the merge
  conditions.

## 3. Acceptance criteria

"Given" states use temporary state directories, a fixed clock, a mocked GitHub
client, a mocked notifier and a mocked deployment reader, as in
`tools/scheduler/test/advisory-notice.test.ts` and
`tools/scheduler/test/disclosure-check.test.ts`.

- AC-1. **The rows this spec writes, and the shape of `merged`.** The ledger
  (spec 549 AC-1, `findings/advisories.jsonl`) accepts `by: "fix-follow"` and
  three more optional fields: `pr` (a positive integer: the merged pull
  request of the public repository that carries the fix), `merged_at` (an ISO
  time: when that pull request merged) and `end` (one of `closed`,
  `published`, `outside`). A reader still skips a line that has one of them
  with another type. Every row in state `merged` carries `pr` and
  `merged_at`, whichever writer appends it (this spec for the public path,
  `private-fix-landing` for the private path); a `merged` row without `pr` is
  not ended (AC-7) and is logged as `advisory-end-unplaced` with its id. Every
  row this spec writes is a new ledger line for the id with its `ref`,
  `title`, `severity`, `paths` and `created_at` kept, `at` from the clock and
  `by: "fix-follow"`. `appendAdvisoryTransition` (tools/scheduler/src/filer/advisory-ledger.ts)
  gains the states it may append from, `['new']` when not given, so its
  existing callers are unchanged; this spec appends `public` → `merged`,
  `public` → `new`, `public` → `ended` (AC-2 case (b) only) and `merged` →
  `ended` only while the id's current row is
  in the state it moves from.
- AC-2. **A public fix that merges.** For each current row in state `public`,
  at most once per *follow run* (AC-9), the scheduler reads the issue the row
  names (`issue(n)`, which gives its state and its merged linked pull
  requests). Given the issue is open, then nothing changes. Given it is
  closed, then the *fixing pull request* is, among its merged linked pull
  requests, the one merged into `main` whose head branch is `issue-<n>`, or
  else whose body names the issue with `Closes`, `Fixes` or `Resolves`, the
  latest by `merged_at` when several qualify; `pullRequest(n)` gains the field
  `merged_at` (GitHub's, or `null`) for this. Given a fixing pull request,
  then the row becomes `merged` with `pr` and `merged_at` from it. Given none,
  three cases apply in this order. (a) *A split.* The issue was closed after a
  merged `spec-<n>` pull request that added a design under `docs/designs/`
  (spec 031 AC-9): the fix goes on in the children filed from that design,
  that is, the issues whose body carries the marker
  `<!-- panelator-child:<that design's path>:` (spec 031). The row stays
  `public` and nothing changes while the children are not all filed (fewer
  such issues than the design's `## Children` section has `- planned:`
  bullets, or none of either, which falls to case (c)) and while any filed
  child is open; once all are filed and closed, the
  fixing pull request is the latest by `merged_at` of their fixing pull
  requests (found as above, for each child), and the row becomes `merged`
  with it, or else falls to case (c). The disclosure check files no second
  issue meanwhile, because the row is not `new`. (b) *Already fixed.* The
  issue was closed by the no-change path (spec 393: its closing comment begins
  `### Closed by the scheduler: this issue needs no change`). Given the
  comment's `**Merged pull requests:**` line names merged pull requests of
  the repository, then the latest by `merged_at` is followed as the fixing
  pull request and the row becomes `merged`; given it names none, then the
  scheduler closes the draft through `closeDraftSecurityAdvisory(id)` (spec
  552 AC-5) and the row becomes `ended` with `end` `closed` (a failed close
  leaves the row `public`, logged as `advisory-end-failed`, and is tried at
  the next follow run). Neither returns to `new`, so no
  second public issue is filed for a flaw that `main` already fixes. (c) *Any
  other* (the issue was abandoned or closed as overtaken), or the issue no
  longer exists: the row becomes `new`, without `issue`, with the reason `the
  public issue #<n> was closed without a merged fix`, and the disclosure check
  judges it again (spec 552 AC-3); but when the ledger already holds two such
  returns of the id (lines in state `new` with that reason), the row stays
  `public` with its closed issue and nothing changes, so a repeated return is
  bounded and no further public issue is filed. The advisory is not ended:
  its draft stays open, its clock runs (AC-3), it is reported late (AC-4) and
  listed on every daily notice from the one after that close, as a bounded
  row waits, with the entry text of AC-12 for a bounded row, which asks the
  maintainer to decide.
  A spec pull request (head branch `spec-<n>`) is never the fixing pull
  request. Given the read fails, then the row is left as it is and logged as
  `advisory-follow-failed` with the id and the status, no message.
- AC-3. **The targets and the clock.** `FIX_TARGET_HOURS` is
  `{ critical: 24, high: 72, medium: 168, low: 336 }` *(the design's author's
  call, which the answer asked the spec to propose; kept)*. An advisory's
  *verdict time* V is the `at` of its first ledger line in state `public`,
  `waiting`, `private` or `landing`; an advisory with none (never judged) has no clock, and nor has one
  with no `merged` line whose current row is `duplicate` or `ended`, however
  its earlier lines read, since nothing is left to merge for it (spec 552
  AC-11); an id with a `merged` line keeps its clock after it is `ended`, with
  its end E below, so that it is measured (AC-11). The *private chain's start* P is the `at`
  of the first ledger line of any id in state `private`, or none while no
  such line exists *(agent's call: the first advisory the private chain takes
  is when that chain exists in fact, so the rule needs no setting that the
  sibling must remember to change)*. The clock's *end* E is the `merged_at`
  of the id's first line in state `merged` (or that line's `at` when it has no
  `merged_at`), or the current time while it has none. The *elapsed time* is
  E − V less the time within [V, E) that the id spent in state `waiting`
  before P (all of it while P does not exist). The target is that of the
  current row's severity. The advisory is *late* while it has a clock, no
  `merged` line, and an elapsed time above its target; *late by* is the
  elapsed time less the target, written as whole hours (`<h> hours`) below 48
  hours and as whole days (`<d> days`) from then on, both rounded down. A
  return to `new` (AC-2) neither stops nor restarts the clock. Given a `high`
  `public` row judged at 2026-12-01T00:00Z and still open at
  2026-12-04T01:00Z, then it is late by 1 hours; given a `critical` row
  `waiting` since 2026-12-01 and no `private` line in the ledger, then it is
  not late on 2026-12-20; given a `private` line of another id appended at
  2026-12-20T00:00Z, then that row is late by 2 days at 2026-12-23T00:00Z.
- AC-4. **A missed target is reported once, at that time.** On every tick
  (AC-9), the scheduler finds every late advisory not yet reported. Before it
  reports a `public` one, it follows that row's issue as in AC-2 in the same
  run, whatever the follow interval, so a fix merged just before the target
  is not reported late; a failed read is logged and the report goes ahead.
  Given one or more remain, then one notification is sent for all of them
  through the scheduler's notifier as `{ issue: 0, gate: "security", label:
  "security-target-missed" }`, with `record_text` (spec 549 AC-7) `Security
  fix target missed: <n> advisories.`, so no id or title reaches the event
  store, whose text is a first line `Security fix target missed: <n>
  advisories.` and one line per advisory, most severe first and then oldest
  verdict first: `- <id> [<severity>] <title cut to 100 characters> | target
  <24 hours|3 days|7 days|14 days> from the verdict on <V's UTC day> | late
  by <late by> | waits on: <what>`, where what it waits on is, by the current
  row's state: `public` `the public fix of issue #<n>`; `waiting` `the
  private chain, which has not taken it yet`; `private` `the private fix
  chain`; `landing` `the landing of its fix on the public main`; `new` `a new
  verdict of the disclosure check`. The text is kept within Telegram's bound
  as spec 549 AC-6 keeps the daily notice. Each id sent is recorded in the
  follow state (AC-8) as reported, and is never reported again, whatever it
  does later. Given the notifier throws or answers `suppressed` (two misses
  within the rate limiter's window share the one label), then nothing is
  recorded, it is logged as `advisory-target-notice-failed`, and the same
  advisories are sent on a later tick, so a report is late by at most the
  rate limiter's window. The notice goes only to the notifier; nothing of it
  is written to GitHub.
- AC-5. **The daily notice lists a late advisory.** In the daily notice (spec
  549 AC-6), an advisory that is late (AC-3) is listed every day whatever its
  state's entry says about waiting, and its line ends ` (late by <late by>)`
  after the state's suffix and before the `(changed)` and `(no longer a draft
  on GitHub)` markers. Given a `public` row late by 2 days and unchanged since
  the last notice, then the next notice lists it with that marker; given the
  same row once `merged`, then it is no longer late, because it has
  a `merged` line, so it carries no marker: the
  first notice after it lists it as changed, and, as `merged` waits (AC-12),
  every notice after that lists it unchanged, until it is `ended`.
- AC-6. **What is deployed.** A merged fix is *deployed* when each deployment
  it reaches has taken its merge commit (`merge_commit_sha` of its fixing pull
  request, spec 486 AC-8). The deployments, in a table of
  tools/scheduler/src/filer/advisory-end.ts *(agent's call: the two that the
  delivery system makes today)*, and the paths of the pull request's changed
  files that reach them:
  - `scheduler`: a path for which `schedulerChanged` (tools/scheduler/src/service/git.ts,
    the rule that queues the scheduler's restart, spec 345) holds. It has
    taken the commit when the commit the running process started from
    (`git rev-parse HEAD` in the scheduler's checkout, read once at start by
    tools/scheduler/bin/scheduler.ts) contains it (`git merge-base
    --is-ancestor`). A start commit that could not be read takes nothing.
  - `console`: a path under `console/`. It has taken the commit when the
    console's deploy record (the state path `consoleDeploy`, spec 324, which
    the auto-deploy of spec 367 writes) names
    a commit that contains it; with no deploy record the console is not
    deployed, so nothing waits for it.
  A fix whose changed files reach neither (the five product directories, the
  workflows, documentation, the scheduler's tests) is deployed once merged.
  Given a fix that changed `tools/scheduler/src/filer/apply.ts` while the
  process started from a commit before its merge, then it is not deployed;
  after the restart onto a later commit, it is.
- AC-7. **The end of an advisory.** For each current row in state `merged`
  that carries `pr`, once per follow run: given the follow run's draft
  listing (`listDraftSecurityAdvisories`, spec 549 AC-4, made once per follow
  run that has a `merged` row) succeeded without its id,
  then the row becomes `ended` with `end: "outside"` and `pr`, and no GitHub
  call is made for it. Otherwise, once the fix is deployed (AC-6), the
  scheduler ends it:
  - it *publishes* it, through a new client method
    `publishSecurityAdvisory(id)` (GitHub's `PATCH
    /repos/{owner}/{repo}/security-advisories/{ghsa_id}` with
    `{ state: "published" }`), when the fix went by the private path, which
    is when the id's line just before its `merged` line is in state
    `landing`, and the flaw was in what a user of panelator runs: a path of
    the row's `paths`, or, when the row has none, of the fixing pull request's
    changed files, is, or lies under, `firmware/`, `backend/`, `web/`, `sdk/`
    or `widgets/`;
  - it *closes* it, through `closeDraftSecurityAdvisory(id)` (spec 552
    AC-5), in every other case: a public fix, and a private fix of the
    delivery system's own tooling.
  Then the row becomes `ended` with `end` (`published` or `closed`) and `pr`,
  so the ledger names the merged pull request. (The close of AC-2 case (b)
  whose comment names no merged pull request is the one `ended` row without
  `pr`; AC-12 gives its line.) Given the call fails with
  anything but a refused publication (AC-10), then the row stays `merged`,
  it is logged as `advisory-end-failed` with the id, the action and the
  status, no message, and the next follow run tries again. Given the draft
  listing fails, then no row is ended in that run. A row is ended only from
  `merged`, except the close of AC-2 case (b), so a row that the private path
  has not merged is never published.
- AC-8. **The follow state, a classified store.** The file
  `findings/advisory-follow.json` under the state directory, the state path
  `advisoryFollow`, holds `{ followed_at, reported, measured, publish }` and an
  optional fifth map `bounded`:
  `followed_at` the time of the last follow run's GitHub reads (or `null`);
  `reported` and `measured` maps from an advisory id to the time it was
  reported late (AC-4) or measured (AC-11); `publish` a map from an id whose
  publication was refused to `{ attempts, last_at }`; `bounded` a map from the
  id of a held row (AC-2 (c), AC-12) to the number of its closed public issue,
  which the daily notice reads to list the row. It is written whole and
  atomically after each change. A missing file is the empty state; a file
  that does not parse or does not have this shape is logged as
  `advisory-follow-state-unreadable`, and the step does nothing on that tick
  and leaves the file as it is, so no advisory is reported or measured twice.
  The state path belongs to the existing dataset `scheduler-findings`, whose
  classification is unchanged: privacy `internal`, treatment `protect`,
  snapshot `jsonl-prefix`, hourly, retention `modelled-default`, its
  validation (each file read back, sizes compared, every JSONL line parses)
  and its restore (files copied back while the scheduler is stopped). The
  file is a small rewritten file of the kind of `findings/advisory-notice.json`
  there, and holds advisory ids, issue numbers and times only. The store register
  `tools/recovery/stores.yaml` gains the line
  `advisoryFollow: scheduler-findings` under `scheduler-state-paths`, so the
  owner declares it and it is not left to the dataset's `findings` rule; the
  governance check (spec 448) passes, and the state-paths test of the catalog
  (spec 431 AC-5) resolves the key to `scheduler-findings`.
- AC-9. **When the step runs.** The scheduler's tick runs the *advisory
  follow* step after the daily advisory notice, only when its dependency
  `advisoryFollow` is supplied to the loop (absent means no step, as for
  `advisoryNotice`; the service's entry point supplies it with the start
  commit and the deployment reader, and a test that builds its own tick
  dependencies does not). Each tick it reads the ledger and the follow state
  and reports missed targets (AC-4) and measures merges (AC-11). It makes a
  *follow run* (the reads of AC-2, the draft listing and the ends of AC-7,
  the publication retries of AC-10) when `followed_at` is null or at least
  `ADVISORY_FOLLOW_INTERVAL_MIN` = 15 minutes old *(agent's call: a merge is
  seen within a quarter of an hour, and a few issue reads four times an hour
  are far below the App's rate limit)*, and only when some current row is in
  state `public` or `merged`; a follow run with no such row makes no GitHub
  call. The step never throws out of the tick: any failure is logged as
  `advisory-follow-failed` and the step runs again on the next tick.
- AC-10. **A refused publication becomes a capability question.** A failure
  of `publishSecurityAdvisory` is a *refusal* when spec 014 AC-5 would class
  it as `permission` (the filer's classification, exported from
  tools/scheduler/src/filer/apply.ts and reused unchanged). Given a refusal,
  then the row stays `merged`, the follow state's `publish` entry of the id
  records the attempt, and, when no *publication capability issue* is open
  (looked up among the App's open issues at most once per follow run), the
  scheduler files one as the App through `createIssueRecorded`: title `The
  GitHub App cannot publish security advisories`, the marker
  `<!-- panelator-capability:security-advisory-publish -->`, labels
  `class:tooling` (or the first configured class when that label is not
  configured) and `validated`, and a body of fixed phrases, as spec 014 AC-6
  writes the creation's: the missing capability (publishing repository
  security advisories, the App's "Repository security advisories: Read and
  write" permission), the HTTP status, the number of advisories whose fix is
  merged and whose publication waits, and that the spec stage returns it as a
  question of kind `capability` with granting the permission as the only
  option; it never carries GitHub's error message nor any advisory's id,
  title, description or paths. A second refusal while that issue is open
  files nothing. While it is open, one refused advisory, the one whose
  `last_at` is oldest and at least a day old, is tried once a day; once it is
  closed, every refused advisory is tried at the next follow run. A
  publication that succeeds removes the id's `publish` entry, and when no
  entry is left the scheduler closes an open publication capability issue
  with a comment carrying `<!-- panelator-capability-closed -->` (spec 014
  AC-6, spec 153 AC-1). The loop treats the publication capability issue as
  it treats the filer's capability issue (spec 014 AC-8): a capability answer
  from the maintainer closes it instead of resuming its chain, with the
  comment `Answered: the scheduler closes this capability issue and publishes
  the advisories that wait for it at its next follow run. If publishing still
  fails, a new issue is filed.` and the closed marker. The filer's own
  capability issue, its lookup and its answer are unchanged.
- AC-11. **The share merged within target.** The first time the step sees an
  id whose ledger history has a `merged` line and a clock (AC-3), it records
  one event of the new kind `advisory.merged`, with no issue, run or agent,
  and the payload `{ severity, path, target_hours, hours, within_target }`:
  `path` `private` when the line before the `merged` line is in state
  `landing`, else `public`; `hours` the elapsed time at E in hours, to one
  decimal; `within_target` whether it is at most the target. The payload
  carries no id, title, path of the repository or pull request number, so the
  event store, the reflection input and the console's metrics learn of a fix
  only its severity and timing. The id is recorded in `measured` before the
  event, so a crash between them loses one sample rather than counting one
  twice. The kind is in `EVENT_KINDS` and in the event schema's enum, and
  belongs to the existing dataset `scheduler-events`, whose classification is
  unchanged: it is one more kind of event in a store that already holds
  every kind. The metric definition
  `agents/metrics/security_fixes_within_target_share.yaml` derives from it:
  name `security_fixes_within_target_share`, goal `speed`, unit `share`,
  direction `higher`, introduced the day of the implementation pull request,
  a rationale of at least 200 characters, and the query
  `SELECT date(at, 'weekday 0', '-6 days') AS bucket, avg(CASE WHEN json_extract(payload, '$.within_target') THEN 1.0 ELSE 0.0 END) AS value, count(*) AS n FROM events WHERE kind = 'advisory.merged' AND at >= :from AND at < :to GROUP BY bucket`.
  Given two `advisory.merged` events in a week, one within target, then the
  metric's value for that week is 0.5 with `n` 2.
- AC-12. **The notice entries of `merged` and `ended`, and why a waiting clock
  does not run.** The state entries of the daily notice (spec 549 AC-6, spec
  552 AC-11) gain:
  - `merged`: words `merged, its fix is on the public main`; waits; next step
    `The scheduler closes the advisory, or publishes it when the fix went by
    the private path and the flaw is in what users run, once the fix is
    deployed where that applies. Who: the scheduler; nothing is asked of
    you.`; its lines end `| pr #<n>`.
  - `ended`: words `ended, the advisory is closed or published`; does not
    wait; next step `None: the advisory has ended. Who: nobody; nothing is
    asked of you.`; its lines end, by its `end` and `pr`: `| published after
    pr #<n>` (`published`), `| closed after pr #<n>` (`closed` with `pr`),
    `| closed, main already holds the fix` (`closed` without `pr`, the close
    of AC-2 case (b) whose comment names no merged pull request) or `| ended
    outside the pipeline` (`outside`).
  - `public` whose issue is closed with two returns already in the ledger
    (AC-2 (c), bounded): unlike any other `public` row (spec 552 AC-11), it
    waits, so every daily notice lists it from the first one after the third
    close, whether or not it is late; its next step gains, at its end, ` Its
    public issue was closed without a fix repeatedly and no new one is filed:
    please decide how this flaw is fixed. Who: you.` Given a `low` row
    bounded on day 3 of its 14-day target and unchanged since, then the
    notices of days 4 to 14 each list it, without the late marker, with that
    sentence.
  - `waiting`: its next step keeps its text and gains, at its end, ` Its
    target clock does not run until the private chain takes its first
    advisory.` while the ledger has no line in state `private` (AC-3), and
    reads as spec 552 AC-11 gives it once one exists.
  `private` and `landing` keep no entry (`not defined yet`, for their
  siblings). Given a row that became `ended`, then it is listed once, on the
  notice after its change.
- AC-13. **Nothing private reaches a public place.** The only GitHub writes of
  this spec are the publication and the close of an advisory (AC-7), and the
  publication capability issue with its closing comment (AC-10), whose text
  is fixed. A row's title, paths, proposed fix and reason, and the late
  report, reach only the ledger, the follow state and the maintainer's
  notification channel. A test asserts that a follow run over rows in every
  state makes no GitHub call other than reads, these writes and the
  capability issue, and that neither the capability issue's body nor any
  recorded event carries an advisory id or title.

## 4. Interfaces and files

The paths below under agents/, tools/scheduler/ and tools/recovery/ are
sensitive paths; the security review applies.

- `tools/scheduler/src/filer/fix-targets.ts` (new): `FIX_TARGET_HOURS`, the
  verdict time, the private chain's start, the elapsed time and lateness
  (AC-3), the missed-target report and its text (AC-4), and the measurement
  and its event (AC-11).
- `tools/scheduler/src/filer/advisory-end.ts` (new): the follow step
  `advisoryFollow(deps)` and `ADVISORY_FOLLOW_INTERVAL_MIN` (AC-9), the
  follow of a public row's issue and its fixing pull request (AC-2), the
  deployments table and the deployed check (AC-6), the end of a `merged` row
  (AC-7), the follow state's reader and writer (AC-8), and the refused
  publication with its capability issue (AC-10).
- `tools/scheduler/src/filer/advisory-ledger.ts`: `by: "fix-follow"`, the
  fields `pr`, `merged_at` and `end`, and the states `appendAdvisoryTransition`
  may append from (AC-1).
- `tools/scheduler/src/filer/advisory-notice.ts`: the late listing and its
  marker (AC-5), and the entries of `merged`, `ended` and `waiting` (AC-12).
- `tools/scheduler/src/filer/apply.ts`: the failure classification of spec
  014 AC-5 exported, unchanged (AC-10).
- `tools/scheduler/src/filer/input.ts`: the publication capability issue's
  title, marker and predicate, beside the filer's (AC-10).
- `tools/scheduler/src/github/client.ts`: `publishSecurityAdvisory(id)`
  (AC-7) and the field `merged_at` of `pullRequest` (AC-2).
- `tools/scheduler/src/github/types.ts`: `merged_at` on PullRequestInfo
  (AC-2).
- `tools/scheduler/src/events/kinds.ts`: the kind `advisory.merged` (AC-11).
- `schemas/scheduler/event.json`: the kind `advisory.merged` in the enum
  (AC-11).
- `agents/metrics/security_fixes_within_target_share.yaml` (new): the metric
  (AC-11).
- `tools/scheduler/src/service/loop.ts`: the optional dependency
  `advisoryFollow` and the step after the advisory notice, guarded so it never
  throws (AC-9); the publication capability issue among the capability issues
  whose answer closes them, with its comment (AC-10).
- `tools/scheduler/bin/scheduler.ts`: reads the start commit once and
  supplies `advisoryFollow` with it, the ancestry check and the console's
  deploy record to the loop (AC-6, AC-9).
- `tools/scheduler/src/state/paths.ts`: the state path `advisoryFollow` (AC-8).
- `tools/recovery/stores.yaml`: the register line (AC-8).
- `tools/recovery/catalog.yaml`: the dataset scheduler-findings keeps its
  classification and its match of the state directory's findings directory,
  and scheduler-events its own; the implementation changes an entry only if
  the governance check asks for it (for example a producer line), never its
  privacy, treatment, snapshot, validation or restore (AC-8, AC-11).
- `tools/recovery/test/catalog.test.ts`: the spec 431 AC-5 table gains
  advisoryFollow, scheduler-findings (AC-8).
- `tools/scheduler/test/fix-targets.test.ts` (new): the targets, the clock
  with its pause before the private chain's start, a return to `new`, late
  by in hours and days, the report once with its text and identity, the
  follow before a public row is reported, a suppressed or failed notice, and
  the measurement with its payload (AC-3, AC-4, AC-11).
- `tools/scheduler/test/advisory-end.test.ts` (new): the fixing pull request
  and its absence, a spec pull request that is not one, the deployments, the
  publish or close choice, an advisory ended outside, a failed call, the
  follow state and an unreadable one, the refused publication with its
  capability issue, probe and close, the follow interval, and the absence of
  any other GitHub write and of any advisory text in public text or events
  (AC-1, AC-2, AC-6 to AC-10, AC-13).
- `tools/scheduler/test/loop-advisory-follow.test.ts` (new): the tick runs the
  step only when `advisoryFollow` is supplied, a throwing step does not stop
  the tick, and a capability answer on the publication capability issue
  closes it with its comment (AC-9, AC-10).
- `tools/scheduler/test/advisory-ledger.test.ts`: a `fix-follow` row with
  each new field is read, a wrong type is skipped, and a transition from a
  given state (AC-1).
- `tools/scheduler/test/advisory-notice.test.ts`: the late marker and the
  listing of a late row, the `merged` and `ended` entries and suffixes (an
  `ended` row without `pr` among them), a bounded `public` row listed every
  day, and the `waiting` sentence before and after a `private` line (AC-5, AC-12).
- `tools/scheduler/test/client.test.ts`: its `pullRequest` test, which
  compares the whole result with `toEqual`, gains `merged_at`; and
  `publishSecurityAdvisory` sends the PATCH (AC-2, AC-7).
- `tools/scheduler/test/metrics.test.ts`: "loads the twenty-six definitions
  of the repository" becomes twenty-seven with the new name in its list, and
  its two `toHaveLength(26)` become 27 (AC-11).
- `tools/scheduler/test/fixtures/events/expected.json`: the new metric's
  buckets over the fixture events, which hold no `advisory.merged` event
  (AC-11).
- `tools/scheduler/test/e2e-event-kinds.test.ts`: `advisory.merged` joins its
  RESERVED list with a comment that the advisory follow tests assert it,
  since no end-to-end chain merges a security fix (AC-11).
- `tools/scheduler/test/helpers/`: the mocked client's publishSecurityAdvisory
  and the `merged_at` of its pull requests, where a shared helper needs them
  (AC-2, AC-7).

The searches for tests that pin the change found these. In
tools/scheduler/test/advisory-notice.test.ts, the test "groups by state in
the table order, a state with no entry is named and listed only when changed"
uses a `private` row and stays true, since `private` keeps no entry, and the
spec 552 AC-11 test compares the text with `STATE_ENTRIES`, so the `waiting`
sentence of AC-12 leaves it true. In tools/scheduler/test/advisory-ledger.test.ts
the transition test calls `appendAdvisoryTransition` without states and stays
true. The capability tests of tools/scheduler/test/filer.test.ts and
tools/scheduler/test/loop-2.test.ts read the filer's capability issue, whose
title, marker, lookup and comment do not change. tools/scheduler/test/events.test.ts
compares the schema's enum with `EVENT_KINDS` and stays true once both gain the
kind. No test holds the text of a metric's count outside
tools/scheduler/test/metrics.test.ts, and no test of the console or web names
the metrics.

## 5. Verification

- The tests named in section 4 run in `pnpm test`, and CI's required `test`
  check carries them.
- The review checks by reading: that the diff's changed files are among those
  section 4 names; that the only new GitHub writes are those AC-13 lists; that
  the payload of `advisory.merged` and the `record_text` of the late report
  carry no advisory id, title or path; that `publishSecurityAdvisory` is
  reached only for a row whose current state is `merged` and whose line before
  it is `landing`; and that `tools/recovery/stores.yaml` gains the one line of
  AC-8 and the classification of scheduler-findings and scheduler-events in
  `tools/recovery/catalog.yaml` is unchanged.
- The implement stage reports in the pull request's description the output of
  `pnpm test:affected`, as a claim; the tests above are the evidence.
- Live, after the deploy (not a check of this pull request): within a quarter
  of an hour of a `public` advisory's issue closing by its merged fix, its row
  is `merged`, and once the scheduler or the console has taken the fix where
  it changed them, `ended` with its advisory closed on GitHub; an advisory past
  its target reaches the maintainer once under `security-target-missed`.

## 6. Open decisions

None.
