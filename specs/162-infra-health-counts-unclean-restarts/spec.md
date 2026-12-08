# 162. Infra health counts the scheduler's unclean restarts, not its own post-merge restarts

Status: written 2026-12-07 from the delivery-system design for issue #345;
specs derived from that design need no maintainer approval (design section 11).
Amends [064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-5 (the input gains the `started` lines and the `restarts` counts) and AC-6
(the restarts counted), which carry marks (section 4); spec 064 is built
(issue #124 closed), so the marks apply now.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (infra health on the roster: "alarms, plus a periodic sweep",
producing findings) and section 10 ("Small work skips layers": a bug spec
hangs directly off a top design);
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-5 (the infra health input and prompt) and AC-6 (the restart finding, taken
over from spec 030 AC-17);
[001-scheduler-core](../001-scheduler-core/spec.md) AC-17 (the scheduler
restarts itself after the current stages finish when `tools/scheduler/`
changed on `main`);
[100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-6 (the host state `host.json` and its downtime log) and
[104-pending-restart-is-downtime](../104-pending-restart-is-downtime/spec.md)
AC-1 and AC-2 (`restart_pending_since` and the `restart` downtime).

## 1. Goal

Infra health files a restart finding when the scheduler's process keeps
ending without stopping: a crash, a kill or a lost host, the crash loop the
rule of spec 064 AC-6 was meant to catch. The scheduler's own restarts after a
merge that changed `tools/scheduler/` or `agents/` are planned, are logged as
such, and are no finding however many there are.

### What is wrong today

- Spec 064 AC-6 has infra health file a finding when "the tick summaries
  show the service restarting more than three times in 24 hours". The prompt
  (`agents/standing/infra-health.md`, the `restart_service` limit) reads it as
  "the service log shows the service stopping and restarting more than three
  times in 24 hours".
- The only stop the service log records is `{kind: "stopped", reason}`,
  written by `Scheduler.run()` (`tools/scheduler/src/service/loop.ts`, the end
  of `run()`) after a clean stop. Its reasons are `restart` (the self-update
  of spec 001 AC-17, requested by `requestRestart` in
  `tools/scheduler/bin/scheduler.ts`), `SIGTERM`, `SIGINT` and `once`. A
  process that crashes, is killed or loses its host writes no `stopped` line,
  and no process writes a line when it starts. So every stop the agent can
  count is a clean one, almost all of them self-updates, and a crash is
  invisible to the rule.
- At the current share of system work most merges touch `tools/scheduler/`
  or `agents/` (`schedulerChanged` in `tools/scheduler/src/service/git.ts`).
  The live service log holds 79 `stopped` lines with reason `restart` from
  2026-11-17T15:37Z to 2026-12-07T08:37Z, about four a day, and the infra
  health sweeps of 2026-11-18 and 2026-11-19 each filed a restart finding (7,
  9, 12 and 17 restarts in 24 hours) that said the count fit the merge
  cadence. The finding carries no signal.

### The fix

1. **The process says how its predecessor ended** (AC-1, AC-2). The service
   records in `host.json` when each process started (`started_at`) and how
   the last one stopped (`last_stop: {at, reason}`, written beside the
   `stopped` line). Each new service process writes one service-log record
   `{kind: "started", previous}`: the stop reason when the previous process
   stopped after it started, `unclean` when it started and never stopped,
   `none` when no earlier start is recorded.
2. **Infra health counts the unclean ones** (AC-3, AC-4). The input carries
   the `started` lines and a count, `restarts: {unclean, self_update,
   other}`, over the last 24 hours. The prompt files the restart finding when
   `restarts.unclean` is more than three, with those `started` lines as
   evidence, and says that self-update restarts are no finding.

*(agent's call)* The classification is made by the process at start, from
two fields of the host state, rather than by the agent or the input builder
reading the log. A start's predecessor can lie outside the 24-hour window,
and the log is read from its tail (spec 103 AC-6); `host.json` is already the
record that spans processes (spec 100 AC-6, spec 104 AC-1), so the answer
costs one read and one write per start. The count is computed by the input
builder, not by the agent, so the threshold is applied to a number. The
threshold stays spec 064's "more than three in 24 hours": the issue is about
what is counted, a crash loop under the unit's `RestartSec=10` exceeds it
within a minute, and a single unclean end (a laptop losing power) is not a
condition an agent can act on. Of the issue's options, counting only
unplanned restarts is the one that sees crashes; comparing restarts with
merges that changed scheduler paths would only re-derive what the `stopped`
reason already says (a `restart` stop is by construction such a merge), and
raising the threshold would still count self-updates and still miss crashes.
Every change is cheap to reverse; no ADR (design section 3, item 2).

*(agent's call)* **The post-merge drain stays as it is.** The issue asks
whether the drain while `restartPending` is set (`loop.ts`: no claim is
resumed or started until the active chains and standing agents finish) should
be debounced or batched. It is not changed here, for three reasons.
First, the drain is spec 001 AC-17's own behaviour ("restarts itself after
the current stages finish"), and the reason for it is that the running
process must not keep launching work under code and definitions that `main`
has replaced: stage definitions are loaded at start, while other files under
`agents/` are read lazily (for example `actions.yaml` on every standing run in
`standing/run.ts`), so a deferred restart runs a mix of old code and new
files for as long as it is deferred, and a merged scheduler fix waits that
long too. Second, a debounce or batch window would cut the number of drains
only when merges cluster, and each drain would still leave finished slots
idle until the longest running stage ends; merges that land during a drain
already join it (`restartPending` is set once). Third, the measured cost is
small: from 2026-11-17 to 2026-12-07 the 44 `restart` downtime intervals of
spec 104 (pending to the next process's first tick) had a median of 5.1
minutes, a 90th percentile of 32.1 minutes and a maximum of 86.4 minutes, and
only the slots that finished during an interval were idle in it. Should the
drain become costly, the `restart` downtime records measure it, and a change
amends spec 001 AC-17 in its own spec.

## 2. Out of scope

- The self-restart itself, `schedulerChanged`, `requestRestart`, the exit
  code 75 and the unit's `Restart=on-failure`: unchanged.
- The post-merge drain (section 1, the second agent's call).
- Reporting a single unclean end, or reading the journal for the crash's
  stack: the process writes its uncaught exception to stderr as today; the
  rule's threshold is spec 064's.
- A process that dies before it writes its `started` record (a config error,
  exit 78, or a crash while loading the registry): it never started as a
  service, the next start's `previous` describes the last process that did,
  and the unit's `RestartPreventExitStatus=78` already stops a config-error
  loop. A crash loop before the first tick also launches no infra health
  run, so no prompt rule could report it.
- Command-line subcommands (`cred`, `parameter`, `board`, `--check-auth` and
  the others): they write no `started` record and no `last_stop`.
- The restart findings already filed: the findings filer and the triage of
  the open issues handle them as any other.
- Spec 030: its AC-17 is already superseded by spec 064 AC-6, which this spec
  marks.

## 3. Acceptance criteria

- AC-1. **A start says how the previous process ended.** `host.json` (spec
  100 AC-6) gains two optional fields, `started_at` (date-time) and
  `last_stop` (`{at: date-time, reason: string}`), and
  `schemas/scheduler/host.json` accepts them. A new export of
  `tools/scheduler/src/service/host.ts`, `recordStart(paths, now)`, reads the
  host state, computes `previous`, saves `started_at: now` keeping every other
  field, and returns `{previous, previous_at?}`:
  - Given a host state with no `started_at` (or no `host.json`), then
    `previous` is `none`.
  - Given `started_at` S and `last_stop` `{at: A, reason: R}` with A at or
    after S, then `previous` is R and `previous_at` is A.
  - Given `started_at` S and no `last_stop`, or a `last_stop` whose `at` is
    before S, then `previous` is `unclean` and `previous_at` is the host
    state's `last_seen_at` when it has one (the last tick of that process).
  - Given a `host.json` that cannot be read or does not validate, then
    `previous` is `unknown`, nothing is saved, and the error is returned for
    the record.
  When `bin/scheduler.ts` takes the service path (no subcommand, `--once`
  included; not `--check-auth`), then after the state-space gate (spec 114
  AC-6) and before the scheduler is built it calls `recordStart` and writes
  one service-log record `{kind: "started", previous, previous_at?,
  error?}`. A failure of `recordStart` other than an unreadable state is
  written as that record with `previous: "unknown"` and `error`, and the
  start goes on.
- AC-2. **A stop is recorded for the next start.** Given `Scheduler.run()`
  ends, when it writes the `stopped` record with its reason, then it also
  saves `last_stop: {at: now, reason}` to the host state through the host
  monitor, keeping every other field. A failure of that save is written to
  the service log as `{kind: "error", error: "host last stop: <message>"}`
  and does not prevent the `stopped` record or the exit; the next start then
  reads `unclean`, which overstates rather than hides an end. Given a
  process that exits without `run()` ending (a crash, `SIGKILL`, a space
  failure that exits 75 before the first tick, a lost host), then no
  `last_stop` is saved, and the next start's `previous` is `unclean`.
- AC-3. **The input counts the restarts.** `buildInfraHealthInput`
  (`tools/scheduler/src/standing/infra-health-input.ts`) keeps `started`
  records among the service-log kinds it passes (beside `tick`, `stopped`,
  `resumed` and the rest), and returns a new field `restarts: {unclean,
  self_update, other}`: the number of `started` records in the 24-hour window
  whose `previous` is `unclean`, is `restart`, and is anything else (`SIGTERM`,
  `SIGINT`, `once`, `none`, `unknown`). `schemas/scheduler/infra-health-input.json`
  requires the field (three non-negative integers). Given a service log of
  the last 24 hours with five `started` records with `previous: "restart"`,
  one with `SIGTERM`, two with `unclean` and one `started` with `unclean`
  older than 24 hours, then `restarts` is `{unclean: 2, self_update: 5,
  other: 1}` and `service_log` holds the eight recent `started` lines. Given
  no `started` record, then `restarts` is `{unclean: 0, self_update: 0,
  other: 0}`.
- AC-4. **The prompt files the finding on unclean restarts only.** In
  `agents/standing/infra-health.md`, the input paragraph names the `started`
  lines among the service-log lines and the `restarts` counts, and the
  restart limit reads, in substance: the scheduler restarts itself after
  merges that change `tools/scheduler/` or `agents/` (a `started` line with
  `previous` `restart`, counted in `restarts.self_update`); `restart_service`
  is not an action, and those restarts are no finding however many there
  are. When `restarts.unclean` is more than three, file one finding with
  `what` "the scheduler ended uncleanly <n> times in 24 hours",
  `noticed_how` "infra health sweep", and as `evidence` the `started` lines
  whose `previous` is `unclean` with each one's `previous_at` and the last
  `tick` line before it. Given an input with `restarts` `{unclean: 0,
  self_update: 17, other: 0}` and nothing else wrong, then the prompt's rules
  give no finding and no action and the summary may say that 17 self-update
  restarts fit the merges. Given `{unclean: 4, ...}`, then one restart
  finding is filed.
- AC-5. **The tests show it.** Tests under `tools/scheduler/test/`:
  - `host.test.ts`: `recordStart` over each case of AC-1 (no state; a
    `last_stop` at or after `started_at` with reasons `restart` and
    `SIGTERM`; a `last_stop` before `started_at`; no `last_stop`; an invalid
    `host.json`), asserting the returned `previous` and `previous_at` and the
    saved `started_at` with the other fields unchanged; and the `last_stop`
    save keeping the other fields.
  - a loop test (beside the spec 104 tests): a world whose `fastForward`
    reports a change under `tools/scheduler/`, run until `run()` ends with
    reason `restart`: `host.json` holds `last_stop.reason` `restart` and the
    service log a `stopped` line with the same reason; then `recordStart`
    for the next process returns `previous: "restart"`. A world whose
    process never reaches the end of `run()` before the next `recordStart`
    gives `unclean`.
  - `infra-health-input.test.ts`: the two cases of AC-3, and the schema
    validation of the input with `restarts`.
  - the existing spec 064, 100, 104 and infra-health input tests pass,
    updated only where they compare the whole host state or the whole input
    object to add the new fields.

## 4. Marks on spec 064

- Spec 064 AC-5 gains, after its existing marks and before its bold title,
  `Amended by [162-infra-health-counts-unclean-restarts](../162-infra-health-counts-unclean-restarts/spec.md) AC-3: the input also carries the service log's `started` lines and the `restarts` counts.`
- Spec 064 AC-6 gains, after its `AC-6.` number and before its bold title,
  `Amended by [162-infra-health-counts-unclean-restarts](../162-infra-health-counts-unclean-restarts/spec.md) AC-4: the restarts counted are the unclean ones (a start whose previous process wrote no stop), not the scheduler's self-update restarts after merges.`

Spec 064 is built, so the marks are plain and apply now; this spec's build
carries out the amended behaviour.

## 5. Interfaces and files

- `tools/scheduler/src/service/host.ts`: `HostState` gains `started_at?` and
  `last_stop?`; new `recordStart(paths, now)`; the host monitor gains a
  method saving `last_stop` (for example `recordStop(reason)`).
- `schemas/scheduler/host.json`: the two optional properties.
- `tools/scheduler/src/service/loop.ts`: the end of `run()` saves
  `last_stop` through the host monitor beside `serviceLog.stopped`.
- `tools/scheduler/bin/scheduler.ts`: the service path calls `recordStart`
  after the state-space gate and writes the `started` record.
- `tools/scheduler/src/standing/infra-health-input.ts`: `started` among the
  passed kinds; the `restarts` field.
- `schemas/scheduler/infra-health-input.json`: `restarts`, required.
- `agents/standing/infra-health.md`: the input paragraph and the restart
  limit (AC-4).
- Tests: `tools/scheduler/test/host.test.ts`,
  `tools/scheduler/test/infra-health-input.test.ts`, a loop test file.

Sensitive paths changed by the build (`agents/sensitive-paths.txt`):
`tools/scheduler/` and `agents/`. The change touches no gate, review,
sensitive-path list or enforcement of the charter.

## 6. Verification

`pnpm test` from the repository root passes with the tests of AC-5. On the
host after the build merges, the first restart after a merge writes a
`started` line with `previous: "restart"`, and the next infra health sweep's
input shows `restarts.self_update` counting those lines and files no restart
finding while `restarts.unclean` is three or fewer.

## 7. Open decisions

None.
