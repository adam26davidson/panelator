# 311. The outage alarm of runs that cannot authenticate names the login, not the network

Status: written 2026-12-19 from the delivery-system design for issue #645;
specs derived from that design need no maintainer approval (design section
11). Amends
[015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md) AC-8,
[045-standing-agent-waits-out-network-outage](../045-standing-agent-waits-out-network-outage/spec.md)
AC-5,
[050-infra-alarm-kind-and-aws-cap-zero](../050-infra-alarm-kind-and-aws-cap-zero/spec.md)
AC-1 and AC-2 and
[092-chain-stage-waits-out-network-outage](../092-chain-stage-waits-out-network-outage/spec.md)
AC-5 (marked as section 4 records; all four are built).
Not a correction of a landed spec (spec 200): those criteria ask for the
kind `network_outage` and the finding `network outage blocks ...` whatever
the cause, so the fix changes what they ask.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (a transient failure postpones the chain and counts nothing),
section 6.1 (infra health is woken by `infra_alarm`) and section 10 ("Small
work skips layers": a bug spec hangs directly off a top design);
[ADR 0015](../../docs/decisions/0015-host-outage-pauses-scheduler.md) (the
pause is decided by a probe, not by one issue's failures);
[118-expired-harness-login-pauses-scheduler](../118-expired-harness-login-pauses-scheduler/spec.md)
AC-2, AC-3 and AC-5 (the cause `HARNESS_AUTH`, the outage path it takes when
the harness probe does not confirm it, and the kind `harness_auth` of the
pause notice);
[050-infra-alarm-kind-and-aws-cap-zero](../050-infra-alarm-kind-and-aws-cap-zero/spec.md)
AC-3 (the list of alarm kinds, which a later spec extends in its own text).

## 1. Goal

A run whose harness could not authenticate is a transient failure with the
cause `HARNESS_AUTH` (spec 118 AC-2). The scheduler then asks its harness
probe. When the probe cannot authenticate either, the scheduler pauses and
its notice names the login. When the probe authenticates, or cannot tell,
the failure takes the ordinary outage path: backoff, an alarm after two
hours, a ceiling after 24 (spec 118 AC-3).

That two-hour alarm was written when every cause was the network. On `main`:

- the chain's alarm (`#countTransient` in
  `tools/scheduler/src/service/loop.ts`) files `network outage blocks the
  chain`, tells the maintainer that the scheduler "has failed on a transient
  network error", and emits `infra_alarm` with `kind: "network_outage"`, for
  every cause but a full disk;
- the standing agent's alarm (`tools/scheduler/src/standing/run.ts`) does the
  same with `network outage blocks standing agent <name>`.

So a login problem, which may need the maintainer, reaches the maintainer,
the findings queue and the subscribers of `infra_alarm` as a network outage,
which one waits out. Only the label in parentheses says otherwise.

After this spec both alarms, when the failure that raises them has the cause
`HARNESS_AUTH`, say that the harness could not authenticate and carry a kind
of their own, `harness_auth_outage`. Every other cause alarms as today.

### Decisions *(agent's call)*

- **A new kind, not `harness_auth`.** Spec 050 AC-3 has subscribers branch on
  `kind`. `harness_auth` means the scheduler has paused because the login has
  ended and the maintainer has the sign-in steps; infra health's definition
  says to take no action on it. This alarm means nearly the reverse: one
  chain or one agent is blocked, nothing is paused, and the probe did not
  find the login ended. One kind for both would give the subscriber the
  wrong instruction for one of them.
- **The cause is that of the failure that raises the alarm**, as spec 059
  AC-4 and AC-5 decide for a full disk and as the alarm's `cause` field
  already is. An outage may begin with one cause and go on with another; the
  texts therefore speak of the last run.
- **The alarm still waits two hours.** A full disk alarms at once because it
  does not clear by itself (spec 059). Here the probe has just said that the
  login may well work, and a login that has ended pauses the scheduler and is
  told at once already (spec 118 AC-5).
- **The notice points to a check, not to the sign-in steps.** The probe did
  not confirm that the login has ended, so telling the maintainer to sign in
  again could be wrong. `claude auth status` shows whether it has.
- **No `stops_pipeline`.** The finding concerns one claim or one agent while
  the probe did not confirm a failure for every run; the pause's own finding
  carries the flag when it did.

## 2. Out of scope

- **When the scheduler pauses, the harness probe and the pause's notice**
  (spec 118 AC-3 to AC-5, kind `harness_auth`): unchanged.
- **When the alarm is raised, the backoff and the ceiling**: unchanged, as is
  everything the 24-hour ceiling logs, files and counts. Its finding already
  names the cause. The notification it sends for a claim carrying work it
  must not drop does say "a network outage", but a `HARNESS_AUTH` failure
  cannot reach it: such a claim finishes its pending event or abandonment
  before any run is started, and only a run fails with that cause.
- **The standing agent's alarm for a full disk.** It stays `network_outage`,
  as spec 059 section 2 decided. Spec 059 gave the chain's alarm alone the
  kind `disk_full`.
- **The other transient causes** (`HTTP 5xx`, a closed connection, git's
  transport messages): each is a failure of the network or of a server
  reached over it, and keeps today's wording and kind.
- **Findings and events already written.** None is rewritten.

## 3. Acceptance criteria

`HARNESS_AUTH` is the cause label of spec 118 AC-2. An outage, its `since`,
`count` and `alarmed` are those of spec 015 AC-5 (a claim) and spec 045 AC-2
(a standing agent). `<last>` is the outage's last error, as today.

- AC-1. **The chain's alarm names the login.** Given a claim's outage that is
  due its one alarm (spec 015 AC-8) on a failure whose cause is
  `HARNESS_AUTH`, when the loop raises the alarm, then:
  - the finding has `what: "harness login failure blocks the chain"`; its
    `where`, `evidence` and `noticed_how` are as today and it has no
    `stops_pipeline`;
  - the notification (gate `infra`, label empty, as today) reads: ``Issue
    #<n>: the chain has been blocked for <h> h; its last run could not
    authenticate the Claude harness (HARNESS_AUTH). The scheduler's own check
    did not find that the login has ended, so it is not paused and keeps
    retrying. To check the login, run `claude auth status` on the laptop as
    the user the scheduler runs as. Last error: <last>``;
  - the one `infra_alarm` event has the payload `{ kind:
    "harness_auth_outage", issue, since, failures, cause: "HARNESS_AUTH" }`;
  - the `transient-outage-alarm` log line is as today, and later failures of
    the same outage raise nothing more.
- AC-2. **The standing agent's alarm names the login.** Given a standing
  agent's outage that is due its one alarm (spec 045 AC-5) on a failure whose
  cause is `HARNESS_AUTH`, when the runner raises the alarm, then:
  - the finding has `what: "harness login failure blocks standing agent
    <name>"`; its `where`, `evidence`, `noticed_how` and the exclusion of the
    agent itself are as today;
  - the notification (gate `infra`, label `<name>:outage`, as today) reads:
    ``Standing agent <name> has failed <count> times since <since>; its last
    run could not authenticate the Claude harness (HARNESS_AUTH). The
    scheduler's own check did not find that the login has ended, so it is not
    paused and keeps retrying. To check the login, run `claude auth status`
    on the laptop as the user the scheduler runs as. Last error: <last>``;
  - the one `infra_alarm` event has the payload `{ kind:
    "harness_auth_outage", agent, since, failures, cause: "HARNESS_AUTH" }`;
  - the `standing-outage-alarm` log line is as today, and later failures of
    the same outage raise nothing more.
- AC-3. **The failure that raises the alarm decides.** Given a claim's outage
  that began with `EAI_AGAIN` and is due its alarm on a `HARNESS_AUTH`
  failure, then AC-1 applies. Given one that began with `HARNESS_AUTH` and is
  due its alarm on an `EAI_AGAIN` failure, then the finding, the notification
  and the kind are today's (`network outage blocks the chain`,
  `network_outage`).
- AC-4. **Every other cause alarms as today.** Given the alarm raised on any
  cause but `HARNESS_AUTH`, then its finding, notification, event and log
  line are what they were, word for word: for a claim `disk_full` on
  `ENOSPC` and `network_outage` on the rest, for a standing agent
  `network_outage`. The existing tests of spec 015 AC-8, spec 045 AC-5, spec
  059 AC-4 and AC-5, spec 092 AC-5 and spec 118 pass with their assertions
  unchanged.
- AC-5. **The kind is listed, and infra health knows it.** The list of
  `infra_alarm` kinds of spec 050 AC-3 gains `harness_auth_outage`, whose
  payload names the claim's `issue` or the standing `agent`.
  `agents/standing/infra-health.md` gains one item in its limits, directly
  after the item on the kind `harness_auth`, and no other line of the file
  changes:

  ```
  - An `infra_alarm` of kind `harness_auth_outage`: the outage alarm of one chain (`issue`) or one
    standing agent (`agent`) whose runs could not authenticate the Claude harness while the scheduler's
    harness probe did not confirm that the login has ended, so nothing is paused. The maintainer has been
    told and a finding is filed. An outage that continues past that alarm is a finding, not an action.
  ```

- AC-6. **Tests hold it.** `pnpm test` from the repository root runs tests,
  each title naming spec 311 and its criterion, that assert:
  - in `tools/scheduler/test/loop-3.test.ts`, with a step that rejects with
    the code `HARNESS_AUTH` and the harness probe passing, over more than two
    hours: AC-1's one finding, one notification and one event, the
    notification containing `could not authenticate the Claude harness` and
    `claude auth status` and not containing `network`; and both cases of
    AC-3;
  - in `tools/scheduler/test/e2e-8.test.ts`, with a standing agent whose
    scripted run is `AUTH_FAILED` and whose outage is two hours old: AC-2's
    one finding, one notification (the same three assertions on its text) and
    one event, read from infra health's `pending_events`;
  - in `tools/scheduler/test/infra-health-input.test.ts`: the item of AC-5 is
    in `agents/standing/infra-health.md`, runs of whitespace read as one
    space.

## 4. Amendments to earlier specs

This spec's PR writes these marks and changes nothing else in those specs:

| Spec and unit | What changes |
|---|---|
| 015 AC-8 | on the cause `HARNESS_AUTH` the finding, the notification and the kind name the harness login (AC-1) |
| 045 AC-5 | the same for a standing agent (AC-2) |
| 050 AC-1 | the kind is `harness_auth_outage` when the cause is `HARNESS_AUTH` (AC-1) |
| 050 AC-2 | the same (AC-2) |
| 092 AC-5 | the alarm it quotes is this spec's when the cause is `HARNESS_AUTH` (AC-1) |

Not marked: spec 050 AC-3, whose list grows by its own rule (AC-5); spec 118
AC-3, which sends this outage to the criteria above and is read through their
marks; spec 064 AC-5, whose account of infra health's prompt holds for the
kinds it names.

## 5. Interfaces and files

- `tools/scheduler/src/service/loop.ts`: the alarm in `#countTransient`
  (AC-1, AC-3, AC-4).
- `tools/scheduler/src/standing/run.ts`: the alarm in the transient branch
  (AC-2, AC-4).
- `agents/standing/infra-health.md`: the one item of AC-5.
- `tools/scheduler/test/loop-3.test.ts`: the new tests of AC-1 and AC-3.
- `tools/scheduler/test/e2e-8.test.ts`: the new test of AC-2.
- `tools/scheduler/test/infra-health-input.test.ts`: the new test of AC-5.
- `dev-logs/`: the implementation's log.

`kind` is a free string in the event's payload, so no schema changes. The
claim's and the agent's state, the log kinds, the parameters and the
notification gates and labels are unchanged.

The tests that pin what this spec changes: the marked criteria are asserted in
the first two test files above and in tools/scheduler/test/e2e-7.test.ts, all
with a network cause or `ENOSPC`, so no existing assertion becomes false
(AC-4). The existing tests that take a `HARNESS_AUTH` failure down the outage
path (in tools/scheduler/test/loop-4.test.ts, tools/scheduler/test/e2e-8.test.ts
and tools/scheduler/test/e2e-11.test.ts) end before two hours, so no alarm is
raised in them. The tests that read infra health's
definition (tools/scheduler/test/infra-health-input.test.ts and
tools/scheduler/test/yanked.test.ts) assert other passages. The three files
listed above only gain tests.

Everything under tools/scheduler/ and agents/ is a sensitive path, so the
implementing PR gets the security review. The change alters the words of two
alarms and one string in two event payloads, and adds one item to a standing
agent's instructions that gives it no action. It touches no gate, bound,
permission, credential or token, and it logs no new data: the error it quotes
is quoted today. Nothing here changes the charter, a protected maintainer
decision, the sensitive-path list, the security criteria or what routes a
sensitive diff to the security review.

## 6. Verification

- AC-1, AC-2, AC-3 and AC-5, by the tests of AC-6, which CI's required `test`
  check runs.
- AC-4, by the existing tests it names, in the same check; and by the review,
  reading: the diff removes or changes no existing assertion in the three test
  files, and the texts for the other causes are unchanged in the two source
  files.
- AC-5, by the review, reading: the diff of `agents/standing/infra-health.md`
  holds only the added item.
- By the implement stage: `pnpm test:affected` from the repository root
  passes, its output reported in the pull request's description.

## 7. Open decisions

None.
