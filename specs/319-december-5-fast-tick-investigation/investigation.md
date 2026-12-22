# Investigation: the 2026-12-05 fast scheduler ticks

Spec-stage observations, 2026-12-19, for issue #685. All times below are UTC.
The implementation adds the mock-request measurements required by spec 319
AC-3; no production change is needed to repeat spec 199's fix.

## Finding

The evidence identifies the unconditional **chain-drive completion wake** in
the deployed scheduler as the cause. The waiting claims were #271, #272 and,
after the second restart, #431. This is the same defect described in issue
#418, already fixed by [spec 199](../199-drive-end-wakes-only-for-a-waiting-answer/spec.md)
and PR #822 on **2026-12-09 at 18:49:39Z** (merge commit
`bed968ebef0e41eda3e4da97ff24437327922914`).

This conclusion comes from the source path and the correlation of ticks with
pending-check transitions, not from an explicit wake-source record: the old
service log did not record the caller of wake(). Repeated Telegram
confirmations are not needed to explain the observed behavior; the log is
not a record of every confirmation, so it cannot prove none occurred.

## Source path

At pre-incident main revision `66fc34fc02516ec20a9270b7192d6278917c855f`
(2026-12-05 12:33:52Z):

1. tools/scheduler/src/chain/machine.ts, verifyChecks, returns a wait action
   of PENDING_WAIT_S = 60 for pending checks before the pending bound.
2. tools/scheduler/src/chain/driver.ts, applyPending's wait case, sets
   postponedUntil only for an explicit until or a wait at least
   POSTPONE_WAIT_S = 1800. The short verification wait therefore leaves no
   future postponement. driveChain returns on the waiting status; it does
   not sleep for the action's seconds.
3. tools/scheduler/src/service/loop.ts, the startable-claim collection and
   grantChain, resumes those held claims on a later tick. This is not a new
   claim, so it adds nothing to the tick's claimed array. A pending drive
   does not release its claim either. An empty claimed/released pair is
   therefore compatible with repeated GitHub reads and drive completions.
4. That file's #start finally contains `if(d.telegram)this.wake();`.
   wake() sets #wakeRequested and resolves an outstanding wake sleep.
   run() consequently skips or interrupts its poll_interval_s sleep and
   starts another tick. A new tick re-drives the same pending claim,
   completing the feedback loop.

The first restart followed PR #576, merge commit
`efadd58e68ed0c023a4e070416cae310deffb643` (merged 13:34:10Z).
The second followed PR #578, merge commit
`f2239bbc` (2026-12-05 14:03:02Z). Reading loop.ts at **both** revisions
finds the same unconditional Telegram-present wake. Those changes did not
fix the feedback loop. Restarting lost the in-memory wake flag but resumed
held pending claims, whose next drive completion set it again.

Current main instead calls wake on a drive's end only with Telegram present
**and an answered question waiting for a running slot**. That is spec 199's
policy, not a new decision made by this investigation. Stop and a confirmed
Telegram answer retain their own wake paths.

## Historical log observations

Source: the runner's
`~/.local/state/panelator-scheduler/log/service.jsonl`, read on 2026-12-19.
Only timestamps, issue/stage identities and scheduling/check states are
quoted here, not credentials or conversation bodies. The live file is not a
CI or review dependency.

For reproducible counting, each row uses a half-open interval starting at
the issue's first cited second and ending one second after its last cited
second. Waiting checks count records with kind=transition, event=checks and
status=waiting; tick gaps use adjacent tick timestamps within that row.
These are log-record counts, not counts of HTTP calls.

| Interval on 2026-12-05, start inclusive / end exclusive | Ticks | Median tick gap | Waiting checks #271 | Waiting checks #272 | Waiting checks #431 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 13:13:09 / 13:29:54 | 384 | 2.568 s | 382 | 288 | 0 |
| 13:38:50 / 13:47:05 | 188 | 2.606 s | 0 | 187 | 0 |
| 13:48:08 / 14:18:06 | 560 | 2.659 s | 0 | 297 | 258 |
| Total | 1,132 | — | 382 | 772 | 258 |

There are **1,412 waiting-check transitions** in these windows. More than
one waiting chain can be driven by one tick, and a drive may log its
transition after the tick line. Therefore neither the per-issue counts nor
their total must equal the tick count.

Representative adjacent records, projected onto the fields relevant here:

```text
13:12:22.416 tick      active=[272]      claimed=[] released=[] errors=[]
13:13:09.431 tick      active=[272,271]  claimed=[] released=[] errors=[]
13:13:10.274 checks    issue=271 stage=verify status=waiting
13:13:12.141 tick      active=[272,271]  claimed=[] released=[] errors=[]
13:13:13.198 checks    issue=271 stage=verify status=waiting
13:13:15.113 tick      active=[272,271]  claimed=[] released=[] errors=[]
13:13:15.844 checks    issue=271 stage=verify status=waiting
13:13:48.486 stage_ok  issue=272 stage=verify status=continue
13:13:49.346 checks    issue=272 stage=verify status=waiting
13:38:50.630 tick      active=[431,272]  claimed=[] released=[] errors=[]
13:38:51.428 checks    issue=272 stage=verify status=waiting
13:38:53.312 tick      active=[431,272]  claimed=[] released=[] errors=[]
13:38:54.115 checks    issue=272 stage=verify status=waiting
13:48:08.800 tick      active=[431,272]  claimed=[] released=[] errors=[]
13:48:09.748 checks    issue=272 stage=verify status=waiting
14:07:01.403 checks    issue=431 stage=verify status=waiting
14:07:03.943 checks    issue=431 stage=verify status=waiting
14:17:59.971 tick      active=[433,431]  claimed=[] released=[] errors=[]
14:18:00.916 checks    issue=431 stage=verify status=waiting
14:18:02.669 tick      active=[433,431]  claimed=[] released=[] errors=[]
14:18:03.462 checks    issue=431 stage=verify status=waiting
14:18:05.399 tick      active=[433,431]  claimed=[] released=[] errors=[]
14:18:06.329 checks    issue=431 stage=review status=continue
14:18:51.430 tick      active=[433,431]  claimed=[] released=[] errors=[]
```

### Boundaries, restarts and exceptions

- #271 left verify for review at 13:29:53.998Z. The next ticks were
  13:30:40.688Z and 13:31:26.791Z: regular spacing returned while the
  remaining work ran stages rather than repeatedly returning pending.
- The first restart logged stopped at 13:37:00.296Z. Telegram reconnected
  at 13:37:16.059Z. #272 recorded another waiting check at
  13:37:32.560Z. A long first tick also claimed #431 at 13:38:49.215Z;
  the subsequent fast ticks repeatedly verified #272.
- The gap from 13:47:04.448Z to 13:48:08.800Z is real. It does not
  establish a different wake source; its exact duration is not diagnosed
  here.
- The third window is not uninterrupted fast ticking. #272 was reviewing
  by 14:02:20.408Z and ended at 14:03:06.513Z. Restart-pending ticks at
  14:03:19.567Z, 14:04:05.707Z and 14:04:52.023Z had regular spacing.
- #431 reached verify at 14:05:14.739Z and logged pending at
  14:05:15.612Z. The second restart stopped at 14:05:15.616Z;
  Telegram reconnected at 14:05:31.486Z. #431 logged pending again at
  14:05:46.545Z. The first long tick claimed #433 at 14:06:59.200Z,
  after which #431's pending drives sustained fast polling. Thus the
  third window has **one tick with a claim**, contrary to the issue's
  generalization that all those ticks claimed nothing. Its other 559 ticks
  have empty claimed/released/errors arrays; all 384 and 188 ticks in the
  first two rows also have those arrays empty.
- #431 left verify at 14:18:06.329Z. The next two ticks were
  14:18:51.430Z and 14:19:37.652Z, again matching the return to ordinary
  polling once the repeated pending drives ceased.

Telegram outage/recovery records at 13:51:26.705Z and 14:02:23.802Z do
not mean deps.telegram was detached: the old wake predicate was attachment,
not successful network delivery. An outage alone would not suppress it.

## Request-cost evidence and limits

The historical driver calls GitHubClient.checks for each verifyEvent;
GitHubClient.checks paginates the check-runs endpoint. Thus the 1,412 logged
waiting-check transitions imply **at least 1,412 check-runs HTTP requests**
in the explicitly bounded windows, before counting green transitions,
pagination, tick housekeeping, other chains or stage processes. This is a
source-derived lower bound, not a measurement of total requests or quota
used. The old service log did not contain a per-request trace or rate-limit
header series from which to recover the exact historical total.

A full shortlist read is conditional. Existing claims holding all slots
can avoid that read, although paused-question handling or other tick work
can still cause GitHub calls. Conversely, when the shortlist is read,
listOpenIssues is not one HTTP call: the client paginates issues, checks
the GraphQL total and reads label timelines. It is wrong to multiply tick
count by one request and call that the tick's complete GitHub cost.

### Current-code fixture measurements

Measured by `tools/scheduler/test/loop-20261205-incident.test.ts`, which
holds these numbers as explicit assertions: the real Scheduler.run,
driveChain and GitHubClient over a recording mock fetch, two slots,
Telegram attached with no updates, no paused records, and a required check
reported in progress. Every listing is a single page and no request is
retried. Completions before the loop's sleep and during it give the same
counts, as does a fresh Scheduler over the saved claims.

Requests per tick, by endpoint. "Start-up" is the first tick of a Scheduler's
life; "steady" is each later tick. No request was recorded before the first
tick or outside a measured tick.

| Fixture | Tick | `GET .../issues/{n}` | `GET .../commits/{sha}/check-runs` | `GET .../issues` | `POST /graphql` | `GET .../issues/{n}/timeline` | Total |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| One pending chain, one active chain | start-up | 4 | 1 | 1 | 1 | 0 | 7 |
| One pending chain, one active chain | steady | 2 | 1 | 1 | 1 | 0 | 5 |
| Two pending chains | start-up | 4 | 2 | 1 | 1 | 0 | 8 |
| Two pending chains | steady | 4 | 2 | 1 | 1 | 0 | 8 |
| One pending chain, spare slot, one ineligible listed issue | start-up | 2 | 1 | 1 | 1 | 0 | 5 |
| One pending chain, spare slot, one ineligible listed issue | steady | 2 | 1 | 1 | 1 | 0 | 5 |
| One pending chain, one companion whose drive ends each tick | every tick | 4 | 1 | 1 | 1 | 0 | 7 |

Each pending claim costs one check-runs read and two reads of its issue
(labels, then last activity) per tick. The start-up tick of the first fixture
also reads the active chain's issue twice, because that chain is not yet
running in the new process.

Since spec 343 (dated 2026-12-20) the listing reads no timeline per issue:
the shortlist reads one only for an issue whose label events decide something,
so the two spare-slot rows above show none. The December 5 evidence, from
before that change, stands as written.

Since spec 370 (a pipeline-stopping chain gets launch priority), the tick lists the open issues once, before
the liveness pass and the launch grants, on every tick that can grant a launch, including one whose running slots are
all held: the stops-pipeline labels are refreshed from that one listing (one `GET .../issues` and one `POST /graphql`
total) whether or not a shortlist is computed. A spare slot's shortlist reuses that listing, so the spare-slot row has no
second one. The label refresh does not depend on the conditional shortlist. The listing grows with the number of open
issues and pages. A tick whose companion drive ends each tick costs 4 + 1 + 1 + 1 = 7.

These are measurements of these fixtures on current code, **not**
reconstructed December 5 totals. The December 5 figure remains the
source-derived lower bound above (at least 1,412 check-runs requests in the
three windows); the exact historical total is unknown. Not counted here: git
transport (fetch and push), calls by other processes such as stage agents,
and GitHub's rate-limit point accounting.
