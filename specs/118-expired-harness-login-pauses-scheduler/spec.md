# 118. A harness login that has ended pauses the scheduler; it is no issue's failure

Status: written 2026-12-03 from the delivery-system design for issue #548;
specs derived from that design need no maintainer approval (design section 11).
Amends [100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-2, AC-4 and AC-5,
[015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md) AC-4,
[045-standing-agent-waits-out-network-outage](../045-standing-agent-waits-out-network-outage/spec.md)
AC-1,
[092-chain-stage-waits-out-network-outage](../092-chain-stage-waits-out-network-outage/spec.md)
section 2, AC-1 and AC-4,
[030-beyond-github](../030-beyond-github/spec.md) AC-1 and AC-4 and
[069-github-app-key-check-signs-with-the-stored-key](../069-github-app-key-check-signs-with-the-stored-key/spec.md)
AC-1 (marked as section 4 records).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain's bounds count failures of the work), section 6.1 (the
credential check and infra health agents) and section 10 ("Small work skips
layers": a bug spec hangs directly off a top design);
[ADR 0015](../../docs/decisions/0015-host-outage-pauses-scheduler.md) (a host
that cannot work pauses the scheduler; only an issue's own failures spend its
bounds; the decision to pause is made by a probe);
[100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
(the host monitor, its pause, re-probe, notice and downtime log, which this
spec uses); [092-chain-stage-waits-out-network-outage](../092-chain-stage-waits-out-network-outage/spec.md)
AC-1 to AC-3 (a stage run that is no result of the work rejects the step as a
transient error and keeps its work);
[045-standing-agent-waits-out-network-outage](../045-standing-agent-waits-out-network-outage/spec.md)
AC-1 (`transientRun`, the classification of a failed run);
[015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md) AC-5 to AC-8
and AC-13 (the outage path a transient failure takes while the probe passes);
[030-beyond-github](../030-beyond-github/spec.md) AC-2,
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
AC-1 and AC-2 and
[099-beyond-github-rest-on-the-credential-store](../099-beyond-github-rest-on-the-credential-store/spec.md)
AC-3, AC-12 and AC-13 (the credential catalogue, an entry whose check records
its expiry, and the one `credential-expiry` notification per credential per
day); [050-infra-alarm-kind-and-aws-cap-zero](../050-infra-alarm-kind-and-aws-cap-zero/spec.md)
AC-3 (the list of alarm kinds, which gains `harness_auth` by its own rule).

## 1. Goal

When the Claude harness's login on the laptop ends, no run of any issue or
standing agent can succeed until the maintainer signs in again, and nothing is
wrong with any issue. That is ADR 0015's first kind of failure. The scheduler
must treat it so: spend no issue's attempts, rescues or chain errors and no
standing agent's failures on it, stop claiming and launching, tell the
maintainer once what to do, and resume by itself when a run can authenticate
again. The maintainer must also be warned before the login ends.

### What happened (spec agent's reading of the code and the state directory, 2026-12-03)

- On 2026-11-26 the login reached its time limit. Every run then ended in
  about 200 ms. The stream of `runs/103-spec-1-20261126T100319` holds three
  records: `init`; an `assistant` record with model `<synthetic>`, the
  top-level fields `"error": "authentication_failed"` and
  `"is_api_error_message": true`, and the text `Failed to authenticate: this
  login reached its time limit and cannot be renewed. ...`; and a `result`
  with `is_error: true`, `subtype: "success"`, `api_error_status: null`,
  `terminal_reason: "api_error"`, `total_cost_usd: 0`.
- `judgeOutcome` in `tools/scheduler/src/adapters/claude.ts` reads `is_error`
  and returns `failed` with that text as the reason and a null status. It does
  not read the assistant record's `error`.
- `transientRun` in `tools/scheduler/src/chain/transient.ts` finds no network
  label in the reason and returns null (it would also return null for a 401),
  so the driver's `rejectTransient` lets the failure through and the chain
  spends its attempts and rescues and abandons the issue: about 128 issues in
  three hours. The standing runner counted each failure and filed `failed
  twice` on every wake for five days.
- The host probe (`tools/scheduler/src/service/host.ts`) runs only after a
  transient failure and reaches GitHub and the disk, so it never ran and would
  have passed.
- `agents/credentials.yaml` does not list the login, so nothing warned before
  it ended.
- Verified with a shell on 2026-12-03: no live ledger (`escalations/<n>.json`,
  60 files), claim or standing state in the state directory still holds a
  `Failed to authenticate` entry, so no record needs forgiving. `claude auth
  status --json` (harness 2.1.332) exits 0 and prints an object with
  `loggedIn` (boolean) and `loginExpiresAt` (an ISO time, today
  `2027-01-02T06:23:48.163Z`): the harness reports the time limit the message
  of 2026-11-26 speaks of.

### The fix

1. **The adapter says when the login failed** (AC-1). The judgement of a
   failed run carries `authFailed` when the stream shows the harness could not
   authenticate.
2. **Such a run is a transient run** with the label `HARNESS_AUTH` (AC-2), so
   it takes the path spec 092 built for a run that lost the API: the step is
   rejected, nothing is counted, the work is kept. The standing runner
   classifies it the same way.
3. **A harness probe decides the pause** (AC-3, AC-4). For that label the host
   monitor follows its host probe with one small run of the harness. When that
   run cannot authenticate either, the scheduler pauses exactly as spec 100
   says, with cause `HARNESS_AUTH`, and re-probes on the same backoff; the
   pause ends when a probe run authenticates.
4. **The maintainer is told at once** (AC-5), with the sign-in steps.
5. **The login joins the credential catalogue** as `claude-login`, with a
   check that reads `claude auth status --json`, writes the credential's index
   entry (there is no secret to `cred set`) and records the expiry (AC-6),
   so the credential check's existing warning arrives `warn_days` before the
   login ends.

*(agent's call)* The pause is spec 100's, not a new state, for the reason spec
114 gives: one `paused` record keeps the loop, the driver and the standing
runner agreeing. The pause is decided by a probe and not by the failed run
alone, as ADR 0015 requires ("made by a host probe ... not inferred from one
issue's failures"); the failed run only asks for the probe, as a transient
step does today. The probe is a run and not `claude auth status`, because the
issue asks for work to stop "until a run can authenticate again" and only a
run shows that: a status that said "logged in" while the API refused would
resume the scheduler into the same failure and send a notice per cycle. A
probe run that cannot authenticate ends in about 200 ms at no cost, and the
one that ends the pause costs a single short reply. Spec 100 section 2 left
the model provider out of the probe because spec 092 made a lost API
transient; that still holds, and the harness probe runs only for this label,
never on a healthy tick. The status command is used where it is enough: to
read the expiry ahead of time. Nothing here is costly to reverse, and ADR
0015 already holds the model; no new ADR.

## 2. Out of scope

- Moving the scheduler to a long-lived token (`claude setup-token` and
  `CLAUDE_CODE_OAUTH_TOKEN`, which the harness's message names for unattended
  jobs). That needs a credential only the maintainer can supply, and the
  issue's wants are met without it. With this spec the login's end costs a
  pause and one sign-in, announced `warn_days` ahead.
- Signing in for the maintainer, or any automatic renewal: the login is a
  browser flow.
- Authentication failures of the other harness (`pi`, ADR 0001). Its adapter
  never sets `authFailed`; its failures are judged as today.
- Shapes of an authentication failure not listed in AC-1 (none other is on
  record). Such a run stays a genuine failure until a spec adds its shape.
- The records of 2026-11-26: the issues were reopened by hand and no live
  ledger carries a failure of that day (section 1). The
  `escalations/<n>.abandoned-2026-11-26T*.json` files stay as the record.
- Pipeline-wide failures that no probe sees (ADR 0015, consequences).
- New parameters: the probe's model, prompt and timeout are module constants,
  as spec 100's are.

## 3. Acceptance criteria

"Given" states use the fake harness, the mocked GitHub API and the recorded
worlds of `tools/scheduler/test/helpers/e2e-routes.ts`, as specs 092 and 100
do. `HARNESS_AUTH` is the string `"HARNESS_AUTH"`, exported from
`tools/scheduler/src/chain/transient.ts`. The *recorded stream* is the three
records of section 1, written into the test as a fixture with the session and
message ids replaced.

- AC-1. **The adapter says when the login failed.** `Judgement` gains the
  optional `authFailed: true`. The Claude adapter's `judge` sets it when the
  outcome is `failed` and at least one of these holds: an `assistant` record
  has the top-level field `error` equal to `"authentication_failed"`; the
  judgement's `apiErrorStatus` is 401 (the result's `api_error_status`, else
  the last `api_retry` record's `error_status`, as today); the last
  `api_retry` record's `error` is `"authentication_failed"`. Otherwise the
  field is absent. The outcome, the reason and every other field are judged
  as today. The run's `outcome.json` records `authFailed` as a boolean. The
  `pi` adapter never sets it; the fake adapter can be scripted to. Tests:
  the recorded stream gives `failed`, the harness's message as the reason, a
  null status and `authFailed: true`; a stream with no result whose last
  `api_retry` has `error_status: 401, error: "authentication_failed"` gives
  `authFailed: true`; a failed run whose result has `api_error_status: 400`
  has no `authFailed`; a run that ended `ok` after a 401 `api_retry` has
  none; a `timeout` and a `bounds` outcome have none.
- AC-2. **A run whose login failed is a transient run.**
  `transientRun(judgement)` returns `HARNESS_AUTH` when the outcome is
  `failed` and `authFailed` is true, before its status rules; every other
  judgement is classified as today (another 4xx, a 429 included, is never
  transient). `transientCause` returns `HARNESS_AUTH` for an error whose
  `code` is `HARNESS_AUTH`. Tests in `transient.test.ts` cover the recorded
  stream's judgement, a 401, a 400 and a 429.
- AC-3. **Nothing is counted, and a probe decides the pause.**
  - *Chain.* Given a stage run (a rescue, a fallback or a conversation turn
    included) whose judgement is transient with `HARNESS_AUTH`, then the
    driver's `rejectTransient` does what spec 092 AC-1 to AC-3 say (the
    rebase undone, an implement run's commits held, the session restored,
    one `stage-transient` line with `cause: "HARNESS_AUTH"`) and rejects the
    step with an error whose message is `run <id> could not authenticate the
    harness: <reason>` and whose `code` is `HARNESS_AUTH`. No `stage_failed`
    event is produced, so no attempt, rescue, re-plan or spec revision is
    spent, and no second run of the step follows in that drive.
  - *Standing.* Given a standing run whose first judged run is transient
    with `HARNESS_AUTH`, then it is classified before `retryDecision` (no
    fallback run and no repair turn follows it) and takes the runner's
    transient branch as spec 045 AC-1 says.
  - *The monitor.* `HostMonitor.onTransient(cause, error)` runs the host
    probe as today. Given `cause` is `HARNESS_AUTH` and the host probe
    passes, then it runs the harness probe (AC-4), at most once per tick
    (later calls in the tick reuse the result). Given the harness probe
    returns `HARNESS_AUTH`, then the pause begins exactly as spec 100 AC-2
    records one (`paused: { since, cause: "HARNESS_AUTH", probes: 1,
    next_probe_at, notified: false }`, one `host-paused` line with the cause
    and the run's error) and `onTransient` returns true: the claim is
    written with no `outage`, `chainFailures` and the ledger are unchanged,
    and the standing agent keeps `failures`, `pending_events`, `next_run`
    and `last_run`, gets neither `outage` nor `postponed_until`, logs
    `standing-host-paused`, and files no `failed twice` finding. Given the
    host probe fails, then the pause is the host probe's, with its cause, as
    today. Given the harness probe returns anything else (it authenticated,
    or it could not tell), then `onTransient` returns false and the failure
    takes spec 015 AC-5 to AC-8 and AC-13 (the claim's outage, the backoff,
    the ceiling in running time of spec 100 AC-8) or spec 045 AC-2 to AC-6
    for a standing agent, with the cause `HARNESS_AUTH`, as any transient
    failure does while the probe passes. A call with another cause never
    runs the harness probe.
  - Every run in flight when the pause begins ends as spec 100 AC-3 says; one
    that also failed to authenticate finds the scheduler paused and counts
    nothing.
- AC-4. **The harness probe, and the resume.** `probeHarness(deps)` in
  `tools/scheduler/src/service/harness-probe.ts` starts one run of the Claude
  harness and returns `null` when the run got past authentication,
  `HARNESS_AUTH` when it did not, and another label when it could not tell.
  The command is the Claude adapter's new `probeCommand(model)`: `claude -p
  --output-format stream-json --verbose --model <model> --max-turns 1
  --permission-mode dontAsk --strict-mcp-config --setting-sources project
  --tools ""`, with the prompt `Reply with the word ok.` on stdin and the
  environment `CI=true`. It is spawned without a shell, through `deps.spawn`
  (a test seam), with the working directory a new empty directory under the
  operating system's temporary directory that is removed afterwards, and is
  killed after `HARNESS_PROBE_TIMEOUT_MS` (60 s). The model is
  `HARNESS_PROBE_MODEL` (`claude-haiku-5-5`). The stream is judged by the
  adapter's `judge`: `authFailed` gives `HARNESS_AUTH`; else a non-null
  `transientRun` gives that label; else a run that was killed at the
  timeout, could not be spawned or produced no record gives
  `harness-probe-failed`; every other judgement gives `null` (an `ok` run, a
  429, a model the provider refuses, the turn bound: each is an answer the
  provider gave to an authenticated request). The probe writes no run
  directory, no quota-book entry and no event; it logs one `{ kind:
  "harness-probe", result, ms }` line. Given a paused tick whose cause is
  `HARNESS_AUTH` and whose `next_probe_at` is reached (spec 100 AC-4), then
  `probeIfDue` runs the host probe and then the harness probe, and resumes
  only when both return `null`; any other result adds one to `probes` and
  sets `next_probe_at` by `outageBackoffS(probes)`, the recorded cause
  staying `HARNESS_AUTH`. The resume is spec 100 AC-4's: `paused` cleared, a
  `host` downtime interval from `since`, `host-resumed`, and the same tick
  goes on with its ordinary work. A pause of any other cause never runs the
  harness probe, and no tick that is not paused runs it except through AC-3.
  Tests drive `probeHarness` with a spawn that emits: the recorded stream
  (`HARNESS_AUTH`); an `ok` stream (`null`); a failed stream with
  `api_error_status: 429` (`null`); a failed stream whose reason is the
  harness's `can't reach the API server` message (that label); no output
  until the timeout (`harness-probe-failed`, the child killed); and assert
  the argv, the stdin and that the temporary directory is gone.
- AC-5. **One notice, at once, that says what to do.** Given a paused tick
  whose cause is `HARNESS_AUTH`, then the notice of spec 100 AC-5 (as spec 114
  AC-4 orders and retries its parts) is due on the first paused tick, as it
  is for `ENOSPC`. Its notification (gate `infra`, issue 0, label `host`)
  says that the scheduler is paused because the Claude harness's login on
  the laptop has ended, quotes the first line of the run's error, lists the
  numbered `renew_steps` of the catalogue entry `claude-login` (AC-6; when
  the catalogue is not loaded, the one step ``Run `claude auth login` on the
  laptop as the user the scheduler runs as``), and says that the scheduler
  resumes by itself at its next probe after the sign-in, at most 30 minutes
  later, and that nothing is counted against any issue meanwhile. The
  finding is spec 100's (`what: "host outage pauses the scheduler:
  HARNESS_AUTH"`, `stops_pipeline: true`). The `infra_alarm` has kind
  `harness_auth` (spec 050 AC-3's list gains it by its own rule), and
  `agents/standing/infra-health.md` gains one line: the alarm is the
  scheduler's own pause notice, the maintainer has the steps, take no
  action. Nothing more is sent for the same pause and nothing on resume.
- AC-6. **The login is in the credential catalogue, with its expiry.**
  `agents/credentials.yaml` gains the entry `claude-login`: `provider:
  anthropic`; a `purpose` saying it is the Claude harness's own login on the
  laptop, which every Claude stage run and standing run uses; `access` of one
  line, `the maintainer's Claude subscription, through the claude CLI's login
  on the laptop`; `used_by: [scheduler]`; `wrapper: none`; `expiry: { probe:
  "panelator-scheduler claude login-expiry" }`; `check: { builtin:
  claude-auth-status }`; `renew: manual`; `setup` and `renew_steps` both
  giving: run `claude auth login` on the laptop as the user the scheduler
  runs as and complete the sign-in in the browser; run `panelator-scheduler
  cred check claude-login`, which prints `check ok` and records the new
  expiry; a paused scheduler resumes by itself at its next probe. The
  builtin `claude-auth-status` (added to `BUILTINS` and to the catalogue
  schema's enum) runs `claude auth status --json` without a shell through a
  seam on `CheckContext`, with a 30 s timeout, and reads only `loggedIn` and
  `loginExpiresAt` from the object it prints: `failed: not logged in` when
  `loggedIn` is not `true`; `failed: login ended <ISO time>` when
  `loginExpiresAt` parses and is at or before now; `failed: auth status
  unreadable` when the command fails or prints no JSON object; else `ok`.
  No other field of the status (the account's email and organisation among
  them) is read, logged or stored.
  - **The index entry.** The store holds no secret for `claude-login`, so
    `writeSecret`, today the only writer of a new index entry, never runs for
    it. `CredentialStore` gains `recordHeld(name)`: given no entry for the
    name, it creates the store directory with mode `0700` if absent and
    writes `{ name, created_at: <now>, set_by: "maintainer", expires_at:
    null, last_checked_at: null, last_check: null }` (the maintainer made
    the login); given an entry, it changes nothing. It writes no blob. The
    builtin calls it when `loggedIn` is `true`, before it records the expiry.
  - **The expiry.** Whenever the status object was read, the builtin calls
    `store.writeExpiry("claude-login", <ISO time>, false)` when
    `loginExpiresAt` parses and `writeExpiry("claude-login", null, false)`
    when it does not. Given the status is unreadable, it calls neither
    `recordHeld` nor `writeExpiry`: an expiry already recorded stays.
  - **What follows from the entry.** `runCheck` then records
    `last_checked_at` and `last_check` through `writeCheck`, as for any
    entry. `writeExpiry` and `writeCheck` are unchanged and still leave a
    name with no entry alone, so before the first check that finds
    `loggedIn: true` the index has nothing for `claude-login`: `cred list`
    shows it `missing`, the credential check's input has `set: false`, and
    the check's result is still in that input's `checks`. From then on
    `cred list` shows it `set` with the expiry and last check, the input has
    `set: true`, `expires_at` and `days_left`, and a later logout leaves the
    entry, with `last_check` `failed: not logged in`. The index schema is
    unchanged.
  - **The commands.** `panelator-scheduler cred set claude-login` is refused
    by the `cred_set` kind's check (an entry whose builtin is
    `claude-auth-status`): nothing is stored, and the command exits non-zero
    with a line saying the login is held by the `claude` CLI and to run
    `claude auth login`. `cred remove claude-login` removes the index entry
    only and does not sign out; the next check that finds the login writes
    it again. `panelator-scheduler claude login-expiry` prints the ISO time,
    or exits 1 with the check's reason (or `login has no expiry`), and
    writes nothing.

  Given the index holds an `expires_at` for `claude-login` within
  `warn_days`, then the existing path applies unchanged: `expiryEvents` emits
  `credential_expiry` (spec 099 AC-3), the credential check lists the
  warning, and the scheduler sends one `credential-expiry` notification per
  day with the entry's `renew_steps` (spec 099 AC-12 and AC-13, spec 068
  AC-2).

  Tests use a real `CredentialStore` over a temporary directory and the
  repository catalogue's entry, and none writes the index by hand. From an
  empty index, `runCheck` over each status leaves: `loggedIn: false`, no
  entry; unreadable, no entry; `loggedIn: true` with a past time, the entry
  with that `expires_at` and `last_check: "failed: login ended <ISO time>"`;
  `ok`, exactly the entry `{ name, created_at, set_by: "maintainer",
  expires_at: <the time>, last_checked_at, last_check: "ok" }` and no
  `claude-login.cred`. After an `ok`, an unreadable status keeps
  `expires_at` and `loggedIn: false` sets it to `null`, each recording its
  `last_check`. The catalogue loads with the entry; `cred set claude-login`
  is refused and leaves the index as it was. A standing test starts from an
  empty index with a status whose time is five days out: the credential
  check's input shows `set: true` and `days_left: 5`, `expiryEvents` over the
  same store emits `claude-login`, and a run whose result lists the warning
  sends one notification of gate `credential-expiry`, label `claude-login`,
  carrying the steps.
- AC-7. **The outage of 2026-11-26, end to end.** A recorded world with two
  slots, three eligible issues and the findings filer due, in which every
  harness run returns the recorded stream and the harness probe returns
  `HARNESS_AUTH` for ten ticks spanning 30 h of fake clock (longer than
  `OUTAGE_CEILING_MS` and `liveness_hours`), then every run and the probe
  succeed. Then: on the first tick at most two stage runs start, each logs
  `stage-transient` with `cause: "HARNESS_AUTH"`, and the log has one
  `host-paused` with that cause; over the ten ticks no further stage or
  standing run starts, the third issue is not claimed, exactly one
  notification of label `host` (on the first paused tick), one finding and
  one `infra_alarm` of kind `harness_auth` are raised, and there is no
  `issue.released`, no `abandoned` label, no `spec: failed twice`, no
  `standing agent ... failed twice` finding, no `transient-outage`; each
  claim's `attempt`, ledger and `chainFailures` are as before the first run
  and the filer's `failures` is 0; on the first probe tick after recovery
  `host-resumed` is logged, the claimed issues' stages run with `attempt` 1
  and their chains go on. This test fails on `main` (the issues are
  abandoned and the filer fails twice).
- AC-8. **An issue's own failure is still counted.** Given the default test
  deps (the harness probe passing and never scripted to fail), then no
  existing test of a failed stage run or standing run changes its assertions:
  a failed run with a 400, an `exit 1`, a
  `result: invalid` or a `stage_failed` takes the escalation path as today
  and the harness probe is not called (asserted by a call count of zero in
  spec 015 AC-12's third chain). Given a chain whose stage run returns the
  recorded stream four times while the harness probe returns `null`, then
  the claim records an outage with cause `HARNESS_AUTH` and backs off as
  spec 015 AC-5 says, nothing is counted, and there is no `host-paused`.
  The catalogue's fourth entry (AC-6) does change two existing assertions in
  `tools/scheduler/test/credentials.test.ts`: the repository catalogue's key
  list gains `claude-login`, and the rows of the test "writes one row per
  credential for check, import and remove" gain one `cred_check`. A test setup
  that checks the whole repository catalogue supplies AC-6's status seam, so
  that no test runs the real `claude`.

## 4. Amendments to earlier specs

- Spec 100 AC-2 is marked `Amended by [118] AC-3`: a run whose harness login
  failed is such a transient step, and for it the host probe is followed by
  the harness probe.
- Spec 100 AC-4 is marked `Amended by [118] AC-4`: a pause of cause
  `HARNESS_AUTH` ends only when the harness probe passes too.
- Spec 100 AC-5 is marked `Amended by [118] AC-5`: a pause of cause
  `HARNESS_AUTH` is told at once, with the sign-in steps and the alarm kind
  `harness_auth`.
- Spec 015 AC-4 is marked `Amended by [118] AC-2`: the code `HARNESS_AUTH` is
  a transient cause too, so a step rejected with it is not a genuine error and
  AC-7 of spec 015 does not count it.
- Spec 045 AC-1 is marked `Amended by [118] AC-2`: a failed run whose harness
  login failed (a 401 included) is transient, with the label `HARNESS_AUTH`.
- Spec 092 AC-1 is marked `Amended by [118] AC-3`: for `HARNESS_AUTH` the
  step is rejected with `run <run_id> could not authenticate the harness:
  <reason>` and `code: "HARNESS_AUTH"`, with no `status`.
- Spec 092 section 2 and AC-4 are marked `Amended by [118] AC-2`: a 4xx, or
  any other failed run, whose harness login failed is transient and not
  `stage_failed`. Every other 4xx stays genuine, so the existing tests of
  AC-4 keep their assertions unless their fake run sets `authFailed`, which
  none does.
- Spec 030 AC-1 is marked `Amended by [118] AC-6`: a credential may have an
  index entry and no `<name>.cred` blob. Spec 030 AC-4 is marked `Amended by
  [118] AC-6`: `cred set claude-login` is refused.
- Spec 069 AC-1 is marked `Amended by [118] AC-6`: the builtin
  `claude-auth-status` joins the two it names, and it reads no stored secret.
- Spec 100 section 2 ("Probing the model provider's hosts" is out of scope)
  stands for the host probe; the harness probe is this spec's, for one cause.
  Spec 050 AC-3's list gains `harness_auth` by its own rule. The catalogue
  entry is an addition under spec 030 AC-2's rule; no criterion of spec 068
  or 099 changes.

## 5. Interfaces and files

- `tools/scheduler/src/adapters/types.ts`: `Judgement.authFailed?`;
  `Adapter.probeCommand?(model)` (AC-1, AC-4).
- `tools/scheduler/src/adapters/claude.ts`: `judge` sets `authFailed`;
  `probeCommand` (AC-1, AC-4). `tools/scheduler/src/adapters/fake.ts`: a way
  to script `authFailed` (AC-1).
- `tools/scheduler/src/chain/transient.ts`: `HARNESS_AUTH`, in
  `transientCause`'s codes and in `transientRun` (AC-2).
- `tools/scheduler/src/chain/driver.ts`: `rejectTransient`'s error for the
  label (AC-3). `tools/scheduler/src/runner/run.ts`: `authFailed` in
  `outcome.json` (AC-1), and its schema under `schemas/scheduler/` if the
  outcome has one.
- `tools/scheduler/src/standing/run.ts`: the classification before
  `retryDecision` (AC-3).
- `tools/scheduler/src/service/harness-probe.ts` (new): `probeHarness`,
  `HARNESS_PROBE_MODEL`, `HARNESS_PROBE_TIMEOUT_MS`, the prompt (AC-4).
- `tools/scheduler/src/service/host.ts`: `HostMonitorDeps.probeHarness?` and
  `renewSteps?`; `onTransient` and `probeIfDue` for the cause; the notice's
  time and text for the cause; the alarm kind (AC-3 to AC-5).
  `schemas/scheduler/host.json` is unchanged (`cause` is a string).
- `tools/scheduler/src/service/loop.ts`: `SchedulerDeps.probeHarness?` (test
  seam, default passing in the test deps). `tools/scheduler/bin/scheduler.ts`:
  builds the monitor with the real harness probe and the entry's steps; the
  `claude login-expiry` subcommand; `cred set claude-login` refused (AC-4 to
  AC-6).
- `agents/credentials.yaml`: the `claude-login` entry.
  `tools/scheduler/src/credentials/catalogue.ts` and
  `schemas/scheduler/credential-catalogue.json`: the builtin's name.
  `tools/scheduler/src/credentials/check.ts`: the builtin and its seam.
  `tools/scheduler/src/credentials/store.ts`: `recordHeld`.
  `tools/scheduler/src/actions/cred-set.ts`: the refusal. The index's type
  and `schemas/scheduler/credential-index.json` are unchanged (AC-6).
- `agents/standing/infra-health.md`: one line on `harness_auth` (AC-5).
- Tests: `tools/scheduler/test/adapters.test.ts` or the file that holds the
  Claude adapter's tests (AC-1), `transient.test.ts` (AC-2),
  `harness-probe.test.ts` (new, AC-4), `host.test.ts` (AC-3 to AC-5),
  `driver-2.test.ts` and `standing.test.ts` (AC-3, AC-6), `credentials.test.ts`
  (AC-6), `schema.test.ts` (the enum), the `loop-*.test.ts` and
  `e2e*.test.ts` files (AC-7, AC-8), and
  `tools/scheduler/test/helpers/e2e-routes.ts` and `loop-harness.ts` (a
  `harnessProbe` option on the worlds, a function of the tick, default
  `null`).
- Marks of section 4 on `specs/100-host-outage-pauses-scheduler/spec.md`,
  `specs/015-chain-keeps-its-work/spec.md`,
  `specs/045-standing-agent-waits-out-network-outage/spec.md`,
  `specs/092-chain-stage-waits-out-network-outage/spec.md`,
  `specs/030-beyond-github/spec.md` and
  `specs/069-github-app-key-check-signs-with-the-stored-key/spec.md`;
  `docs/delivery-system-design.md`: this spec under `## Children`.

`tools/scheduler/` and `agents/` are sensitive paths, so the implementation PR
gets the security review; `docs/delivery-system-design.md` is one too, and
this spec's PR changes only its `## Children` list. Nothing here changes the
sensitive-path list, the security criteria or instructions, what routes a
sensitive diff to the security review, that both reviews must approve, or
that a sensitive path must be listed in the spec. No parameter, stage prompt,
stage definition or action kind is added or changed. New process executions,
both without a shell and with fixed arguments: the harness probe (`claude -p`
with no tool, a fixed prompt, in an empty temporary directory; it reaches the
model provider the stage runs already reach, with the login they already use)
and `claude auth status --json` (a local read of which two fields are used).
No secret is read, stored or logged by either, and no new outside party is
contacted.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass, with the tests each criterion names.
- AC-7's world fails on `main` before the change and passes after it.
- A grep of `tools/scheduler/src` shows `probeHarness` called only from
  `service/host.ts` and built only in `bin/scheduler.ts` and the test deps.
- After the merge and the scheduler's self-restart: `panelator-scheduler cred
  check claude-login` prints `check ok`, and the credential index, which had
  no `claude-login` before, holds the entry with `set_by: maintainer` and the
  `expires_at` that `claude auth status --json` reports as `loginExpiresAt`.
  The next credential check run lists `claude-login` among its entries with
  `set: true` and `days_left` set.

## 7. Open decisions

None.
