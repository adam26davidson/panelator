# 351. A scheduler starting during a GitHub outage waits visibly and raises the host alarm

Status: written 2026-12-20 for issue #834. Amends
[100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-2, AC-4, AC-5 and AC-6 (host handling before the loop and attribution of
startup downtime), [104-pending-restart-is-downtime](../104-pending-restart-is-downtime/spec.md)
AC-2 (subtract measured host intervals from restart attribution), and
[114-full-state-volume-does-not-stop-scheduler](../114-full-state-volume-does-not-stop-scheduler/spec.md)
AC-7 (the confirmed startup outage waits instead of exiting). All three
specs are built (issues #251, #412 and #509 closed); the marks apply now.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 4 and 6.1; [ADR 0015](../../docs/decisions/0015-host-outage-pauses-scheduler.md)
(a host outage pauses work without spending issue bounds); spec 100's
probe, persistent pause, backoff, alarm and downtime union; spec 114's
state-space gate and resilient logging; and
[162-infra-health-counts-unclean-restarts](../162-infra-health-counts-unclean-restarts/spec.md)
AC-1 (the successful service start describes its predecessor).

## 1. Goal

A process that starts while GitHub is unreachable must not die before the
normal host monitor can observe the outage. It waits in the same process,
records why it cannot start in the service log, raises the existing host
alarm while still waiting, and starts automatically when the probe passes
and the required GitHub bootstrap operations succeed.

The reported December 8 gap is consistent with the uncaught startup calls
and systemd's restart policy, but its journal was not inspected. This spec
fixes the demonstrated startup path, not a claim that every second of that
historical gap has been diagnosed.

*(agent's call)* Extend the existing host-pause machinery into a startup
gate rather than move `started` ahead of authentication or rely on systemd
restarts plus a failed-start line. This is a local, reversible change, not
a new service architecture or product promise. Reusing the probe and notice
machinery keeps ADR 0015's distinction: a transient-looking bootstrap
failure with a passing host probe is still a failure, not grounds for an
unbounded host pause. The issue adds behavior before any tick, and changes
downtime attribution, so it is not the correction track for spec 100.

## 2. Out of scope

- Changing the systemd unit, restart policy, self-update batching, admission
  fences, drain or exit codes for failures not handled by this gate.
- Counting a waiting process as a successful `started` service, changing
  spec 162's predecessor/restart counters, or diagnosing all pre-start
  crashes. Local configuration failures retain their existing handling.
- Treating a 4xx (401, 403, 404 or 429 included) as a transient outage,
  weakening App installation-scope checks, changing credentials or tokens'
  permissions, or changing the probe's meaning of a reached HTTP response.
- Changing the state-space gate, disk floors, harness authentication rules,
  notification identities/rate limits/outbox policy, or alarm thresholds.
- Launching chains, standing agents, the sweep or the normal tick while
  bootstrap is waiting; retrospective repair of historical logs or state.
- Console or product UI changes; new operational parameters or a journal
  reader.

## 3. Acceptance criteria

- AC-1. **The service has a host-aware GitHub startup gate.** Given the
  service invocation (no subcommand, including `--once`, excluding
  `--check-auth`), when local configuration, registry, App-key, branch and
  origin checks have succeeded and the state-space gate has returned, then
  a gate in `tools/scheduler/src/service/start-gate.ts` covers both required
  GitHub bootstrap operations: `app.refreshTokenFile(paths)` followed by
  `app.botLogin()`. With no restored pause, the gate uses spec 100 AC-1's
  real `probeHost`, including its timeouts, before attempting those
  operations; a restored pause is serviced as AC-2 says. A failed preflight
  probe begins or continues the persistent host pause, before either
  operation is attempted. If an operation subsequently fails transiently,
  the gate rechecks the host: a failing probe enters the same wait; a
  passing probe leaves the operation a startup failure (AC-5). An actual
  space failure retains spec 114 AC-7's exit-75 path, not a new network
  classification. No parallel bootstrap attempt or periodic token refresh
  is started while the gate is waiting. A successful retry obtains a fresh
  token before bot lookup, rather than assuming a token obtained before a
  long wait is still current. Only after both operations succeed does the
  remaining startup, including the installation-scope check, proceed.

- AC-2. **Waiting is visible, persistent and cancellable.** Given the host
  probe fails during startup, when the gate handles that result, then the
  process stays alive without running
  a scheduler tick or changing any claim, ledger or issue failure count.
  It uses the existing `HostMonitor` pause state in `host.json`, retaining
  an existing pause's `since`, first cause, `probes`, `next_probe_at` and
  `notified`, not resetting them at process start. For a new pause it
  records the same initial state and one `host-paused` record as spec 100
  AC-2. The gate writes a service-log record
  `{kind: "start-waiting", operation, since, cause, probes, next_probe_at}`
  on entry and after each failed due probe. `operation` is `host-probe`,
  `token` or `bot-login`, identifying where startup is waiting; `cause`
  and the other pause fields describe the retained host pause. Subsequent
  probes follow `outageBackoffS`: 60 s, 120 s, doubling to a 1800 s cap,
  with no extra probes merely to write progress or check an alarm.
  `ServiceLog`'s existing stderr fallback applies if appending fails.
  Given SIGTERM or SIGINT while waiting, then the wait and any outstanding
  bootstrap/probe request are cancelled, the service exits 0 promptly
  without waiting for the backoff, and neither `started` nor a fabricated
  completed host interval is written. Saved pause state remains available
  to the next service invocation. Temporary signal handlers/timers are
  removed on success or failure so they do not conflict with the running
  service's stop handlers.

  A pause left by an earlier process is the same episode, even when it
  predates the preceding `stopped` line. The gate services that pause before
  attempting bootstrap: it uses the existing cause-specific recovery rules,
  including the harness probe for `HARNESS_AUTH`, never clearing that pause
  merely because GitHub answers. This adds no harness probe on a fresh
  startup with no such pause. Missing optional fields in older host state
  remain accepted as today; no new state schema is required.

- AC-3. **The two-hour alarm runs before `started`.** Given the gate is
  waiting on a network pause, when its retained `since` becomes
  `HOST_NOTICE_MS` (two hours wall clock) old with `notified` false, then
  the gate runs the existing host notice, without needing a scheduler tick
  or successful GitHub authentication: one notification (issue 0, gate
  `infra`, label `host`), one `host-paused-notice`, one host-outage finding
  with `stops_pipeline: true`, one persisted `infra_alarm` of kind
  `host_outage`, and the saved notification marker, with spec 114 AC-4's
  per-part ordering and retry behavior. The notice names the cause and
  retained age and says startup resumes automatically. The wait wakes for
  the notice deadline independently of a later probe deadline; an alarm
  already due at entry is attempted immediately. Cause-specific immediate
  notices for a restored disk or harness pause keep their existing rules.

  The bin makes the Telegram channel built from local credentials available
  to the same `notifierChain` during this wait, after the state-space gate
  but before GitHub bootstrap. Delivery does not wait for the Telegram
  poller's connection callback, which normally happens after bootstrap.
  No Telegram polling or incoming-action handling is needed during the
  gate. A missing channel or failed send uses the existing outbox; the gate
  calls the notifier's flush on wait wakeups so a queued notice can be sent
  while GitHub remains down. Telegram failure cannot make the process exit
  or skip the finding and alarm. An already notified persisted pause does
  not notify again on restart or handoff. Exactly-once guarantees across
  an interrupted multi-part write are not broadened beyond the existing
  host monitor and notifier guarantees.

- AC-4. **Recovery preserves the start boundary and host state.** Given a
  due probe passes, when the gate resumes then the existing monitor writes
  `host-resumed` and a `host` downtime interval covering the retained
  pause, performs the existing notice completion and clear, and bootstrap
  is attempted without an extra backoff. A further transient rejection is
  judged again by AC-1; a HEAD response alone is not successful bootstrap.
  Once both operations and the remaining startup steps succeed, exactly
  one `started` record is written at its existing successful-start boundary
  before constructing the scheduler, with spec 162's predecessor fields.
  No `started` is written for a waiting or failed bootstrap attempt.

  The gate and normal loop have one consistent host state, with no
  concurrent independent writers: the first tick retains completed host
  intervals, pending restart stamps, pause/notice state and the newly
  recorded `started_at`. A stale gate monitor must not overwrite the
  separate `recordStart` update. In-memory state retained after ENOSPC must
  not be silently lost at the handoff. Existing claims resume under their
  unchanged bounds and running-time windows; the gate never launches work
  itself.

- AC-5. **Failures not confirmed as host outages remain failures and are
  diagnosable.** Given either bootstrap operation rejects with a
  non-transient error, or with a transient error followed by a passing host
  probe, when the gate classifies that rejection, then the service writes
  `{kind: "start-failed", operation, cause}` before propagating the failure
  through its existing exit handling. `operation` is `token` or
  `bot-login`; `cause` is a short safe classification (the transient code,
  an HTTP status, or `bootstrap-error`), not a dump of an Octokit request or
  credentials. The new startup log and notice fields never contain an App
  key, JWT, installation token, Authorization header or Telegram token;
  use classifications rather than raw request/error objects. HTTP 4xx is
  never retried by this gate, even if its message names a DNS error or the
  host is also unreachable. Existing local config-error exit 78 and space
  exit 75 remain intact. Given a local CLI subcommand or `--check-auth`,
  then no startup wait, host notice, `started` or start-failure record is
  added by this service gate and the command retains its current behavior.

- AC-6. **Measured host time is not attributed to the restart.** Given the
  first tick computes a candidate `restart` interval from
  `restart_pending_since`, or a candidate `stopped` interval from the
  existing `last_seen_at` rule, when the downtime is appended and logged,
  then the union of known `host` intervals inside that candidate is
  subtracted first. An open persisted host pause also excludes its
  `[since, now]` portion. Only the remaining positive-length fragments are
  appended and logged with the candidate's reason and each fragment's own
  `from`, `to` and `ms`; the pending-restart marker is still consumed once.
  With no host overlap, the earlier spec 100/spec 104 behavior is unchanged.
  Older downtime entries are not rewritten. Reasons `sleep`, `restart`
  and `stopped` may still overlap one another under their existing rules;
  `downtimeBetween` continues counting the union once.

  Tests include a restart fence at 08:18, a last tick/stop at 08:19, a
  measured startup pause from 08:19:20 to 08:46, and a first tick at
  08:46:05. The new `host` interval is 08:19:20–08:46; `restart` and
  `stopped` candidates have no overlap with it, but their fragments plus
  the host interval cover exactly the same union as the original candidate
  gaps. Also cover multiple/overlapping/clipped host intervals, a candidate
  wholly covered by a host interval, an open pause, no prior tick or
  restart marker, and the no-outage controls. A waiting claim whose idle
  wall time exceeds its liveness window only because of this startup gap
  is resumed, not released, on the first successful tick.

## 4. Interfaces and files

Implementation may change or add only the following code and test files:

- `tools/scheduler/bin/scheduler.ts`: service-only gate wiring, local
  Telegram availability for notices, bootstrap callbacks, signal lifetime,
  successful-start boundary and state handoff (AC-1–AC-5).
- `tools/scheduler/src/service/start-gate.ts`: add an injectable GitHub
  startup gate alongside the unchanged state-space gate. Its dependencies
  expose bootstrap operations, the real host monitor/probe, notifier,
  clock, cancellable sleep and abort signal so tests need neither live
  GitHub nor wall-clock waits (AC-1–AC-5).
- `tools/scheduler/src/service/host.ts`: reuse pause/probe/notice handling
  at startup, any small handoff API needed to keep cached and persisted
  start state consistent, and subtraction of known host intervals in
  `startupGap` (AC-2–AC-4, AC-6).
- `tools/scheduler/test/start-gate.test.ts`: executable fake-clock coverage
  of preflight failures, either bootstrap failure, backoff, alarm deadlines,
  persisted pause age and notification state, Telegram send/queue/flush,
  recovery and cancellation, and genuine-error controls (AC-1–AC-5).
- `tools/scheduler/test/host.test.ts`: extend the spec 100 pause/notice and
  spec 104 startup-gap tests with host-interval attribution, restored
  pauses and state handoff that does not lose `started_at` (AC-2–AC-4,
  AC-6); retain spec 162's start-order assertion.
- `tools/scheduler/test/bin.test.ts`: startup wiring/order and process
  integration, keeping the state-space-before-write assertions and adding
  startup wait, failure, cancellation and successful-start checks
  (AC-1–AC-5). Order assertions alone do not verify the startup behavior.
- `tools/scheduler/test/loop-4.test.ts`: extend the existing spec 104 AC-2
  restart/liveness test to cover the gate's persisted host interval before
  the first tick and unchanged union accounting (AC-6).
- `tools/scheduler/test/helpers/`: test-only fake GitHub/Telegram and
  subprocess/preload fixtures needed for the above startup tests. No
  live credentials or host service control (AC-1–AC-6).

Repository-wide searches for the changed source filenames, imports,
`host-paused`, `host-resumed`, startup and restart attribution, and tests
citing specs 100, 104, 114 and 162 found the tests listed above. The existing
loop-7 state-space test, e2e-10 running-outage worlds, schema tests, auth
client tests and infra-health restart-count tests need no changed assertion:
their behavior remains required. No implementation change to the systemd
unit, host schema, shared auth client or agents definitions is planned.
All listed tools/scheduler paths are sensitive and require the normal
independent security review; no protection or review rule changes.

## 5. Verification

- Tests in section 4 run under `pnpm test`, carried by CI's required `test`
  check. Fake clocks cross two hours and repeated 1800 s capped waits;
  they assert the notice before any `started`, no duplicate alarm after a
  reconstructed gate/loop, and no early probes at a notice-only wakeup.
- Executable tests inject DNS failures at preflight, token mint and bot
  lookup, plus a timeout, a transient failure with a passing probe, 401,
  403 and 429, and ENOSPC. They verify the promised classification and
  exit/wait distinction, not just source order. The bot-lookup case waits
  long enough to require a fresh token on retry.
- A bin subprocess test uses isolated config/state and mocked external
  I/O, observes `start-waiting` while the child remains alive, then either
  restores connectivity and observes one `started`, or sends SIGTERM
  during a long wait and observes exit 0 without `started`. No live
  scheduler process or systemd unit is stopped. Fake-clock helper tests
  carry the two-hour case; no test waits two real hours.
- Alarm tests use the real notifier chain with fake Telegram and local
  event/finding files, covering successful delivery while GitHub is still
  down and a failed send queued and flushed during the same wait. Seed
  errors with sentinel secrets and assert the new startup records and
  notices contain none of them.
- Downtime tests assert both labels and exact union lengths, including the
  real first-loop liveness decision; no acceptance criterion relies solely
  on an implement-stage command report.
- Review reads the diff and tests to confirm that the state-space gate
  still precedes state writes, local config checks are not retried as
  outages, installation-scope checking is retained, no work launches in
  the gate, signal cleanup and state handoff are sound, and only the paths
  listed in section 4 changed. Review reads the required check conclusions;
  it need not run commands or inspect the host journal.

## 6. Open decisions

None.
