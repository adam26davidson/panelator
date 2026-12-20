# 343. A tick's cost does not grow with the open issues, and a slow tick names its slow steps

Status: written 2026-12-20 from the delivery-system design for issue #898;
specs derived from that design need no maintainer approval (design section 11).
Supersedes
[082-filer-listings-skip-label-events](../082-filer-listings-skip-label-events/spec.md)
AC-2 (the shortlist's listing reads every issue's timeline). Amends
[319-december-5-fast-tick-investigation](../319-december-5-fast-tick-investigation/spec.md)
AC-3 (the timeline read in the measured listing),
[026-event-store](../026-event-store/spec.md) AC-3 (the index file's indexes)
and
[164-wake-detection-covers-the-tick](../164-wake-detection-covers-the-tick/spec.md)
AC-4 (the fields of `tick-overran`). Each carries a mark (section 4). All four
are built, so the marks are plain and this spec's build carries out the change.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 (a bug spec may hang directly off a top design), section 4 (the
authority gate is intake defence and stays as it is) and section 7 (metrics are
queries over the raw events);
[ADR 0002](../../docs/decisions/0002-event-store-jsonl-with-sqlite-query-index.md)
(the SQLite index is derived, so an index on it changes no data).

## 1. Goal

A scheduler tick sleeps 45 s after its work. Since 2026-12-10 the work itself
often takes 70 to 250 s, so everything a tick does waits minutes between looks.
The spec stage read the service log, the event store and the running process on
2026-12-20 and found two causes.

**The open-issue listing reads one timeline per open issue, in turn.**
`GitHubClient.listOpenIssues()` fills `labelEvents` with a paginated request for
each issue. `tick()` calls it whenever a question is paused, an issue is blocked
or a running slot is free. Measured: 204 open issues, 435 ms a timeline (a
sample of 41), so about 89 s; the listing without them took 3 s. Every tick from
2026-12-09 18:00Z to 2026-12-20 05:34Z, sorted by whether it made the listing:

| Ticks | Count | Overran 45 s | Median of those |
| --- | --- | --- | --- |
| A question paused or an issue blocked, no slot free for new work | 2522 | all | 113 s |
| The shortlist read for a free slot | 153 | all | 137 to 149 s |
| Neither | 3775 | 58 (2%) | 85 s |
| Returned before the listing (restart pending, host paused) | 2646 | 85 (3%) | 66 to 81 s |

The slowdown began at 10:02Z on 2026-12-10, when a question on #447 paused. The
restarts of 10:06Z and 11:57Z that the issue suspects are a coincidence. It has
been there since 2026-12-17 20:41Z because a question on #605 is waiting.

Almost none of those timelines is used. Two readers need label events: the
authority gate, for an issue the App did not file, and `issue.eligible`'s
`validated_at`, for an issue that has just become eligible. On 2026-12-20, 13 of
the 204 open issues were not filed by the App, and none of the 13 carried
`validated`.

**Building the console's snapshot holds the process for about 19 s.** The build
runs every metric query synchronously in the scheduler's process, at the end of
each tick and after state changes. On a copy of the event index the 23 queries
took 19.7 s, of which eight (`stage_minutes_*`, `postponed_hours`,
`quota_hours`) took about 2 s each: they look up an issue's events of one kind,
and the index file has no index for that. With one on `(kind, issue, at)` all 23
took 2.1 s and returned the same values; creating it took 0.35 s. This cost
grows with the store, which fits the rise of an ordinary tick's work from a
median of about 3 s on 2026-12-10 to about 15 s on 2026-12-20.

Neither cause could be read from the log, because `tick-overran` carries only
the total.

After this spec, a tick's listing costs the issue pages and the GraphQL total
and reads a timeline only for an issue whose label events decide something; the
metric queries find an issue's events through an index; and a `tick-overran`
line names the steps that took the time.

## 2. Out of scope

- The poll interval, the slots, and which steps a tick runs and in what order.
- The authority and validated gates (tools/scheduler/src/gates/), the labels
  they read and who may set them. The same issues pass and fail as today.
- Moving the snapshot build to another process, building it less often, or
  changing a metric's query or meaning. With the index it takes about 2 s.
- Showing tick gaps in the reflection input (issue #805, spec 342). It reads
  `ms` and `started_at` of `tick-overran`, which keep their meaning.
- A cap or alarm on tick duration: `tick-overran` and infra health's sweep are
  the detection, and they found this fault.

## 3. Acceptance criteria

- AC-1. **The listing reads no timeline.** Given open issues, when
  `listOpenIssues()` is called, then it makes the same issue-page and GraphQL
  requests as before, with the same pagination, settle delays (spec 014 AC-7)
  and "issue list incomplete" error, makes no request to
  `/repos/{owner}/{repo}/issues/{n}/timeline`, and returns the same issues, each
  with `labelEvents: []`. `listIssues` without `labelEvents: false` still
  attaches the events.
- AC-2. **A waiting question or block costs no timelines.** Given a paused
  question that stays unanswered, or a blocked record whose condition does not
  hold, and every slot held, when a tick runs, then it makes no timeline
  request, however many issues are open, and handles the paused and blocked
  records as today.
- AC-3. **The shortlist reads a timeline only where it decides something.**
  Given a tick that computes the shortlist, then, before the gates run, the
  label events (`labelEvents(n)`) are read for each listed issue that
  - was not filed by the App (`botLogin`),
  - carries the `validated` label, and
  - is not dropped by `selectEligible` before its authority gate (claimed, in
    progress, blocked, abandoned, a `needs-` label, assigned, or held for the
    board);

  and, before `issue.eligible` is recorded, for each issue that event will be
  recorded for and whose events were not read above. No other timeline is read,
  and none twice in a tick. So:
  - an issue by another author is eligible only when the maintainer was the last
    to add `validated`, as today, and one without the label is refused without a
    read (the validated gate would refuse it anyway);
  - `validated_at` is the time of the issue's first `validated` labelling, as
    today, for issues of both kinds;
  - a later tick that finds the same issue still eligible and already marked in
    `shortlist/eligible.json` reads no timeline for it, unless another author
    filed it.
- AC-4. **A failed read stops the shortlist, not the tick.** Given one of AC-3's
  reads fails, then the tick's `errors` gain `label events <n>: <message>`, the
  tick makes no new claim from the shortlist, records no `issue.eligible` event
  and leaves `shortlist/eligible.json` as it was, and the rest of the tick goes
  on. The next tick tries again. *(agent's call: a failed timeline fails the
  whole listing today, so this keeps the effect on new claims; guessing that an
  unread issue is ineligible would end its eligibility period and record a
  second one.)*
- AC-5. **The event index finds an issue's events of one kind.** Given
  `openIndex`, when it returns, then `events/index.sqlite` has an index
  `events_kind_issue_at` on `events(kind, issue, at)` beside the two it has now.
  Given an index file written before this spec, then the index is added to it on
  the next open, inside the transaction that checks the schema version, and no
  event is reloaded: the rows and the stored offsets stay as they were.
  `INDEX_SCHEMA_VERSION` stays `"1"`. *(agent's call: an index changes no data,
  and a new version would make an old process and a new one, which share the file
  until the service restarts, drop and reload each other's tables.)*
- AC-6. **The metric queries use it.** Given the definitions in agents/metrics/
  on `main`, then the query plan of each of `stage_minutes_plan`,
  `stage_minutes_implement`, `stage_minutes_verify`, `stage_minutes_review`,
  `stage_minutes_fix`, `stage_minutes_spec`, `postponed_hours` and `quota_hours`
  searches `events_kind_issue_at` by `kind` and `issue`. The values every metric
  gives are unchanged.
- AC-7. **A slow tick names its slow steps.** Given a tick that writes
  `tick-overran` (spec 164 AC-4), then the line also carries `steps`: up to five
  `{ step, ms }` entries, those with the most time, longest first (the step
  entered first leads on equal times), each of at least 1 000 ms. With no such
  step the field is left out. `ms` is measured on the monotonic clock, so a host
  suspend is not counted. Every moment of `tick()` belongs to exactly one step,
  so the times of all steps add up to the tick's. A step entered more than once
  has one entry with the sum. A tick that rejects still reports its steps, and a
  call refused because a tick is in progress changes nothing. The steps are:

  | `step` | What it covers |
  | --- | --- |
  | `start` | from the tick's start to the token refresh: host state, free space, backfills, `slots.sample`, agent states, held notices |
  | `host-paused` | what a paused tick does (spec 100 AC-3) |
  | `fetch` | `fetchOrigin` and `fastForward` |
  | `children` | the children scan |
  | `merges` | the merge watch and the checks of `main` |
  | `sweep` | the usage prune and the volume sweep |
  | `credentials` | the plain-file check and the expiry events |
  | `claims` | the Telegram audit, the claims on disk and the liveness checks |
  | `listing` | the open-issue listing, whichever step asked for it |
  | `paused` | the paused issues |
  | `blocked` | the blocked issues |
  | `aws` | the AWS step |
  | `firmware` | the firmware releases |
  | `standing` | the standing agents that are due, and launching them |
  | `shortlist` | the shortlist without the listing, AC-3's reads included |
  | `claim` | starting held claims and taking new ones |
  | `end` | the quota summary, the host's last-seen time, the board and the tick line |

  *(agent's call: the names, the five and the 1 000 ms.)* A step's time is wall
  time, so work that holds the process meanwhile, such as a snapshot build, is
  counted in the step it delays.
- AC-8. **Infra health reads the steps.** Given a `tick-overran` line with
  `steps` in the last 24 hours, when `buildInfraHealthInput` builds the input,
  then the line in `service_log` carries them, and
  `agents/standing/infra-health.md` says that `steps` names the tick's slowest
  steps and that a finding about slow ticks quotes them.

## 4. Interfaces and files

- `tools/scheduler/src/github/client.ts`: `listOpenIssues()` passes
  `labelEvents: false` (AC-1); its comment says who reads label events.
- `tools/scheduler/src/service/loop.ts`: the reads before the gates and before
  `issue.eligible` (AC-3, AC-4), the step marks in `tick()` and the field on the
  `tick-overran` line in `run()` (AC-7).
- `tools/scheduler/src/shortlist/select.ts`: the checks `selectEligible` makes
  before the authority gate become one exported function, which the loop uses to
  choose the issues to read (AC-3). What is selected does not change.
- `tools/scheduler/src/service/tick-steps.ts` (new): the step timer, given the
  monotonic clock: enter a step (returning the one left, so the listing can
  return to its caller's step), end, and the slowest steps (AC-7).
- `tools/scheduler/src/events/index.ts`: the indexes are created, if absent, on
  every open (AC-5).
- `agents/standing/infra-health.md`: `steps` in the description of
  `tick-overran` and in how a silence reads (AC-8).
- `specs/319-december-5-fast-tick-investigation/investigation.md`: the table's
  two rows for the fixture with a spare slot show 0 timeline requests and a
  total of 5, and the text on the listing's cost says, dated, that since this
  spec it reads no timeline per issue (AC-1). The December 5 evidence stays.

Tests:

- `tools/scheduler/test/client.test.ts`: the `listOpenIssues` test that expects
  attached label events expects none and no timeline request, and a `listIssues`
  test holds the assertion that events are attached (AC-1).
- `tools/scheduler/test/loop-20261205-incident.test.ts`: the third scenario's
  counts lose their timeline request, at start-up and in each steady tick
  (AC-1).
- `tools/scheduler/test/loop-tick-cost.test.ts` (new): AC-2, AC-3 and AC-4 over
  the real client and the recording mock fetch.
- `tools/scheduler/test/shortlist.test.ts`: the exported function agrees with
  what `selectEligible` drops before its gates (AC-3).
- `tools/scheduler/test/events.test.ts`: the index on a new file, and added to
  an older one without a reload (AC-5).
- `tools/scheduler/test/metrics.test.ts`: the query plans (AC-6).
- `tools/scheduler/test/tick-steps.test.ts` (new): order, ties, the limit of
  five, the 1 000 ms floor and a step entered twice (AC-7).
- `tools/scheduler/test/loop-8.test.ts`: the overrun of a real tick whose fetch
  takes two minutes carries `steps: [{ step: "fetch", ms: 120000 }]`; the lines
  of its stubbed ticks stay without the field (AC-7).
- `tools/scheduler/test/infra-health-input.test.ts`: the kept line carries
  `steps`, and the prompt's words for `tick-overran` include it (AC-8).

tools/scheduler/ and agents/ are sensitive paths, so the implementation PR gets
the security review. What it should look at is AC-3: the authority gate and its
inputs are the same, and an issue whose events were not read has none, which the
gate refuses unless the App filed it.

The spec PR adds this file, lists it under `## Children` in the parent design,
and writes four marks: on spec 082 AC-2 (superseded by AC-1 and AC-3), spec 319
AC-3 (amended by AC-1), spec 026 AC-3 (amended by AC-5) and spec 164 AC-4
(amended by AC-7).

## 5. Verification

- CI's required `test` check runs all the tests below.
- AC-1: the client tests above.
- AC-2: 30 open issues and a paused, unanswered question, with every slot held;
  two ticks make no timeline request. The same with a blocked record whose
  condition does not hold.
- AC-3: a tick with a free slot over a mix of issues: filed by the App and newly
  eligible; filed by the App and already marked; by another author with
  `validated` last added by the maintainer, and last added by someone else; by
  another author without the label; and by another author with `validated` and
  `needs-decision`. The test asserts exactly which timelines were requested,
  each once, which issues are eligible, and each recorded `validated_at`.
- AC-4: the same with one timeline answering 500; no claim, no event, the marks
  file unchanged, the error in the tick's `errors`; the next tick, with the
  route repaired, claims.
- AC-5: an index file whose `events_kind_issue_at` was dropped is opened again;
  the index is back, and the rows and offsets are equal to those before.
- AC-6: `EXPLAIN QUERY PLAN` of the eight queries on an empty store names the
  index with `kind=? AND issue=?`. The existing metric tests, unchanged, hold
  the values. No test asserts a duration.
- AC-7, AC-8: the step timer's tests, `loop-8` and the infra health tests above.
- The implement stage runs the new tests of AC-2 and AC-6 against `main` once,
  to show that they fail there, and reports the output in the pull request.
- The review reads that every step of AC-7's table is entered where the table
  says, and that tools/scheduler/src/gates/ and agents/metrics/ are not in the
  list of changed files.

## 6. Open decisions

None.
