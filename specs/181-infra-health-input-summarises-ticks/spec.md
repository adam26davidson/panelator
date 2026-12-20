# 181. Infra health's input summarises the service log's ticks, a prompt that is too long is not retried, and failed runs are counted

Status: written 2026-12-08 from the delivery-system design for issue #747;
specs derived from that design need no maintainer approval (design section
11). Amends [064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-5 (the service-log part of the input and the pause limit) and
[008-agent-registry](../008-agent-registry/spec.md) AC-3 (the retry after a
failed attempt, and the failure count), each of which carries a mark
(section 4). Both are built (spec 064's issue #124 is closed, and spec 008's
registry runs every standing agent), so the marks are plain and apply now;
this spec's build carries out the amended behaviour.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (infra health on the roster: "alarms, plus a periodic sweep",
producing "direct actions, findings") and section 10 ("Small work skips
layers": a bug spec hangs directly off a top design);
[charter](../../docs/charter.md) clause 12 (problems are detected and
reported);
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-5 (the infra health input and its limits);
[008-agent-registry](../008-agent-registry/spec.md) AC-3 (a due agent runs,
is retried once, and a second failure is reported);
[162-infra-health-counts-unclean-restarts](../162-infra-health-counts-unclean-restarts/spec.md)
AC-3 and AC-4 (the `started` lines, the `restarts` counts and the restart
evidence);
[164-wake-detection-covers-the-tick](../164-wake-detection-covers-the-tick/spec.md)
AC-6 (the `resumed` and `tick-overran` lines and how a silence reads);
[132-unreadable-state-file-is-named-and-reported](../132-unreadable-state-file-is-named-and-reported/spec.md)
AC-3 to AC-5 (`unreadable_files` and the repair rules);
[103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
AC-6 (the service log is read from its tail);
[045-standing-agent-waits-out-network-outage](../045-standing-agent-waits-out-network-outage/spec.md)
AC-2 (a transient failure counts toward no failure).

## 1. Goal

The infra health agent runs again, whatever the tick rate: its input carries
every service-log line that says something happened and a fixed-size summary
of the ordinary ticks, so the rendered prompt has a bound that does not grow
with the number of ticks. A standing run that fails because its prompt is too
long is reported at once rather than retried with the same input, and the
standing agents' state counts failed runs, so the pause limit of the infra
health prompt can fire.

### What is wrong today

- `buildInfraHealthInput` (`tools/scheduler/src/standing/infra-health-input.ts`)
  passes every service-log line of the last 24 hours whose kind is in
  `LOG_KINDS`, `tick` included. Each `tick` line carries the tick's `quota`,
  `aws`, `firmware`, `board` and `active` objects (about 610 bytes). The input
  of run `standing-infra-health-2-1796675567302` (2026-12-07T20:32Z) held
  6,084 `tick` lines, 14 `stopped` and 8 `disk-sweep` from
  2026-12-06T20:32:47Z, a `service_log` of 3,722,450 bytes out of a
  3.7 MB prompt; no tick carried an error. A woken loop ticks well under the
  45-second poll interval (an average of 14 seconds that day; #685 saw
  2.5-second ticks).
- `agent.run` failed with "Prompt is too long" on both attempts at
  2026-12-07T02:18Z, 08:18Z, 14:20Z and 20:31Z and again at 2026-12-08T02:35Z
  ("the request is ~1182119 tokens (limit 1000000)"). The last `ok` run was
  2026-12-06T20:15Z. For more than a day the agent that watches disk,
  restarts and torn files has not run.
- The retry of spec 008 AC-3 runs at the next tick with an input built the
  same way from the same window, so it fails the same way and costs a second
  launch; the report waits for it.
- The agent state's `failures` is the retry counter, not a run count:
  `runStandingAgent` (`tools/scheduler/src/standing/run.ts`) sets it to 1 after
  a first failed attempt and back to 0 when the second failure writes
  `last_run`. After eight failed attempts `agents/infra-health.json` reads
  `failures: 0`. The infra health prompt pauses "a standing agent with three
  consecutive failures", which this field can never show, so that limit has
  never fired for any agent.

### The fix

1. **Ticks are summarised** (AC-1 to AC-4). Every line of the other kinds is
   kept in full, as are the ticks that say something: a tick with errors, a
   tick after a silence, the tick before each `started` line, and the first
   and last tick. Each kind keeps a bounded number of lines and each kept
   line a bounded size; the rest is counted. A new field,
   `service_log_summary`, holds tick counts per hour, the distinct tick
   errors, and the count left out per group.
2. **A prompt that is too long is not retried** (AC-6). The attempt is
   handled as the retry's failure would be: `last_run` failed, the next run
   on schedule, one finding naming the input's size, one notification.
3. **Failed runs are counted** (AC-7, AC-5). The agent state gains
   `failed_runs`, the number of runs in a row that ended failed; the infra
   health prompt's pause limit reads it.

*(agent's call)* Which ticks stay. The issue's example is kept: stops,
resumes, disk-sweep, torn-line and unreadable-file lines in full, ticks with
errors and ticks after a silence in full, the rest counted per hour with the
first and last tick. Three choices are added. A silence is a tick more than
twice the poll interval after the previous tick, not more than once: a tick
line is written when the tick ends, so two ordinary ticks are the poll
interval plus a tick's run apart, and at the usual rate "longer than the
poll interval" keeps nearly every tick (1,920 a day at 45 seconds). The tick
before each `started` line stays because spec 162 AC-4 asks for it as the
restart evidence. And every group has a cap, because the lines kept in full
can also come once per tick (`disk-sweep-urgent` on every tick under a sweep
floor, `state-file-unreadable` on every read of a torn file, an error that
repeats each tick); without caps the input would again grow with the tick
rate. A capped group keeps its first 5 and last 15 lines, except the
silences, which keep the 20 longest: on 2026-12-07 there were 284 gaps over
90 seconds, most of them 100 to 115 seconds after a long tick, and an
18-minute silence among them is the one a reader needs. The cap of 20 and
the line size of 2 KiB keep the service log under about 0.6 MB in the worst
case (AC-4), a sixth of what failed, and about 30 KB on the day of the
failure. Every number is a module constant, cheap to change by a reviewed
PR; no ADR (design section 3, item 2).

*(agent's call)* Why not retry. "Prompt is too long" is the harness refusing
the request before any turn: the retry builds the same input from the same
24-hour window, and the input of every standing agent is a function of state
that does not shrink between two ticks. Retrying spends a launch and delays
the report by a tick. The check is on the harness's own text, the same way
`transientRun` and the auth check classify a judgement; other failures keep
spec 008's retry.

*(agent's call)* `failed_runs` beside `failures`, not a new meaning for
`failures`. `failures` decides the attempt number, whether the retry is owed
(`isDue`) and the run id, and spec 045 reads it; changing its meaning would
move those. A run is an attempt with its retry (or without one, AC-6), and
three failed runs in a row are what the limit's "three consecutive failures"
counts: about 18 hours for a six-hourly agent, after three
retry-exhausted findings, which is late enough not to pause an agent for one
bad day of the harness and early enough to stop a definition that cannot
work. A transient failure counts as spec 045 says: not at all until its
outage passes the ceiling.

## 2. Out of scope

- The other parts of the input: `actions` (7 days), `events`, `agents`,
  `aws`, `disk_sweep`, `skipped_lines`, `unreadable_files`. None grows with
  the tick rate; `unreadable_files` and the repair rules of spec 132 are
  unchanged.
- The service log itself, the `tick` line's fields and how often the loop
  ticks or wakes (#685's high tick rate is its own issue). The log file and
  its retention are unchanged.
- A cap on the whole rendered prompt of every standing agent, or summarising
  the inputs of the other standing agents. AC-6 reports any agent whose
  prompt is too long, which is the signal such work would start from.
- The chain stages' retry and fallback rules (spec 001 AC-25, spec 006
  AC-26): AC-6 is the standing runner only.
- A watchdog on infra health from outside it. The retry-exhausted finding
  and notification of spec 008 AC-3 already report each failed run to the
  maintainer; AC-6 makes that report come one tick sooner.
- Spec 178 (issue #719, not yet built) changes how
  `buildInfraHealthInput` lists `agents`; this spec changes the service-log
  part of the same function. The two do not overlap, and whichever lands
  second keeps the other's change.

## 3. Acceptance criteria

Definitions. The *window* is the service log's lines with `at` in the last
24 hours, of the kinds `buildInfraHealthInput` passes today (`LOG_KINDS`:
`tick`, `started`, `stopped`, `resumed`, `tick-overran`, `disk-sweep*`,
`jsonl-skipped-lines`, `state-file-unreadable`). The *poll interval* is the
scheduler config's `poll_interval_s`, passed to the builder from
`standing/run.ts` (`d.cfg.poll_interval_s`). A tick's *gap* is the time from
the previous `tick` line in the window to it; the first tick in the window
has none. New module constants of `infra-health-input.ts`: `GROUP_MAX` (20),
`GROUP_HEAD` (5), `LINE_MAX_BYTES` (2,048), `GAP_FACTOR` (2),
`ERRORS_MAX` (20), `ERROR_TEXT_MAX` (300).

- AC-1. **The lines that stay.** `service_log` holds, in time order, a copy
  of each line of the window that is not a `tick`, and of each `tick` that
  meets one of these, with `kept` (an array of the reasons it meets, in this
  order) added to the copy:
  - `first` and `last`: the first and the last tick of the window;
  - `before-start`: the last tick before a `started` line of the window;
  - `gap`: a tick whose gap is more than `GAP_FACTOR` times the poll
    interval; its copy also carries `gap_ms`;
  - `errors`: a tick whose `errors` array is not empty.
  Every other tick is left out and counted (AC-3). Given a window of 1,000
  ticks 45 seconds apart with no errors, one tick 20 minutes after its
  predecessor, one tick with `errors: ["board: timeout"]`, a `started` line
  after the 500th tick and two `stopped` lines, then `service_log` holds the
  two `stopped` lines, the `started` line, and five ticks: the first
  (`kept: ["first"]`), the last (`["last"]`), the 500th (`["before-start"]`),
  the late one (`["gap"]`, `gap_ms` 1,200,000) and the errored one
  (`["errors"]`).
- AC-2. Amended by [323-disk-sweep-names-what-holds-the-bytes](../323-disk-sweep-names-what-holds-the-bytes/spec.md) AC-7: a `disk-sweep-holders` or `disk-sweep-alarm` line has a size limit of 8,192 bytes. **Every group has a cap, and every line a size.** A line's *group*
  is its `kind`, except a tick's, which is `tick:` followed by the first of
  its reasons among `before-start`, `gap` and `errors`; the first and last
  ticks are in no group and always stay. Given a group with more than
  `GROUP_MAX` lines, then it keeps `GROUP_MAX` of them: for `tick:gap`, the
  ones with the largest `gap_ms`; for every other group, its first
  `GROUP_HEAD` and its last `GROUP_MAX - GROUP_HEAD`. The lines left out are
  counted in `service_log_summary.omitted` under the group's name (a group
  with none left out is absent). Given a kept line whose compact JSON is
  longer than `LINE_MAX_BYTES` bytes, then its copy is
  `{at, kind, kept?, gap_ms?, cut: {bytes, head}}`, where `bytes` is the full
  line's length and `head` the first `LINE_MAX_BYTES` characters of its JSON.
  Given 3,000 `disk-sweep-urgent` lines in the window, then `service_log`
  holds the first 5 and the last 15 of them and `omitted` is
  `{"disk-sweep-urgent": 2980}`. Given 284 ticks with a gap, among them one
  of 1,109,826 ms, then the 20 longest stay and that one is among them.
- AC-3. **The ticks are summarised.** The input gains a required field
  `service_log_summary`: `{ticks: {count, with_errors, first_at, last_at,
  gap_threshold_ms, hours, errors, errors_other}, omitted}`. `count` and
  `with_errors` are over every tick of the window; `first_at` and `last_at`
  are the first and last tick's `at` (null with no tick); `gap_threshold_ms`
  is `GAP_FACTOR` times the poll interval in milliseconds. `hours` has one
  entry per UTC hour of the window holding a tick, oldest first: `{hour:
  "YYYY-MM-DDTHH", ticks, with_errors, max_gap_ms}`. `errors` has one entry
  per distinct error text across the ticks' `errors` arrays, `{error, ticks,
  first_at, last_at}`, the text cut to `ERROR_TEXT_MAX` characters before
  texts are compared, at most `ERRORS_MAX` entries, the most ticks first;
  `errors_other` is the number of distinct texts left out.
  `schemas/scheduler/infra-health-input.json` requires the field and
  describes it (non-negative integers, the `hour` pattern, `first_at` and
  `last_at` date-time or null). Given the window of AC-1, then `count` is
  1,000, `with_errors` 1, `hours` sums to 1,000 ticks, and `errors` is one
  entry `{error: "board: timeout", ticks: 1, ...}`.
- AC-4. Amended by [323-disk-sweep-names-what-holds-the-bytes](../323-disk-sweep-names-what-holds-the-bytes/spec.md) AC-7: the per-line bound of a `disk-sweep-holders` or `disk-sweep-alarm` line is 8,192 bytes. **The input is bounded whatever the tick rate.** `restarts` (spec
  162 AC-3) is counted over every `started` line of the window before any
  cap. Given a 24-hour window of 80,000 ticks, each about 600 bytes, one
  second apart except 50 that come 2 minutes after the tick before and
  follow a `resumed` line, one in ten with an error whose text names the
  tick's time, 30 `started` lines of which 10 `unclean`, and 3,000
  `disk-sweep-urgent` lines, then `restarts.unclean` is 10,
  `service_log_summary.ticks.count` is 80,000, `errors` has 20 entries and
  `errors_other` 7,980, the
  compact JSON of `service_log` and `service_log_summary` together is under
  256 KiB, and the input validates against its schema. Whatever the window,
  `service_log` holds at most `GROUP_MAX` lines per group plus two, each at
  most `LINE_MAX_BYTES` bytes plus its envelope, and `hours` at most 25
  entries.
- AC-5. **The prompt reads the summary.** In
  `agents/standing/infra-health.md`, in substance:
  - the input paragraph says that `service_log` holds every line of the
    other kinds and only the ticks that say something, each with `kept`
    (`first`, `last`, `before-start`, `gap` with `gap_ms`, `errors`); that a
    group of more than 20 lines keeps its first 5 and last 15 (the 20
    longest gaps for `gap` ticks), the rest counted in
    `service_log_summary.omitted`; that a line too long to keep carries
    `cut`; and that `service_log_summary.ticks` gives the tick counts per
    hour, the longest gap per hour and the distinct tick errors;
  - the silence paragraph reads a silence from a `gap` tick (its `gap_ms`)
    or an hour's `max_gap_ms`, paired with a `resumed` or `tick-overran`
    line as today;
  - the restart limit's evidence is the `before-start` tick before each
    unclean `started` line (spec 162 AC-4's "last `tick` line before it");
  - the pause limit reads: a standing agent whose `failed_runs` is three or
    more (three runs in a row that each ended failed) and that the
    maintainer has not paused or resumed since: request `pause_agent` for
    it. The agent state's `failures` is named as the retry owed (0 or 1),
    not a count of runs;
  - a group named in `omitted` is no finding by itself; a tick error is
    judged from `service_log_summary.ticks.errors` with its count and span.
  Every other limit of spec 064 AC-5 and its amendments (the re-run, the
  `run_agent` and `disk_full` limits, the alarm kinds, the AWS limits, the
  torn-line rule, the `unreadable_files` findings and their repair rules) is
  unchanged.
- AC-6. Amended by [325-meta-reflection-bounded-input-and-cost-stop](../325-meta-reflection-bounded-input-and-cost-stop/spec.md) AC-4: a cost-bound judgement is another no-retry case, separate from the prompt-too-long refusal. **A prompt that is too long is not retried.** A new export,
  `promptTooLong(judgement)` (`tools/scheduler/src/runner/retry.ts`), is
  true when the judgement's outcome is `failed` and its `reason` starts with
  `Prompt is too long`. Given a standing attempt (first or retry) whose
  judgement is so, then `runStandingAgent` records the `agent.run` event as
  today (outcome `failed`, the error), logs `{kind: "standing-no-retry",
  agent, reason: "prompt too long", input_bytes}`, where `input_bytes` is
  the length of the compact JSON of the run's standing input, and handles
  the attempt as a second failure is handled today whatever `failures`
  holds: `last_run` with outcome `failed`, `next_run` on the schedule,
  `failures` 0, the received events cleared, `failed_runs` counted (AC-7),
  one finding (`what` "standing agent <name> failed without retry: prompt
  too long", `where` `agents/standing/<name>.md`, `evidence` the error and
  `input_bytes`, `noticed_how` "standing run prompt too long") and one
  notification through the filer's notifier as the retry-exhausted one. No
  repair turn (spec 025) and no fallback run follows it. Given a failed
  attempt with any other reason, then the retry of spec 008 AC-3 and its
  amendments is as today.
- AC-7. **Failed runs are counted.** `AgentState` (`standing/state.ts`) and
  `schemas/scheduler/agent-state.json` gain an optional `failed_runs`
  (non-negative integer; absent reads 0). Given `runStandingAgent` writes
  `last_run` (the retry's failure, AC-6's failure, a transient failure past
  the outage ceiling of spec 045 AC-6, or a success), then `failed_runs` is
  the previous value plus one when the outcome is `failed` and 0 when it is
  `ok`. Nothing else writes it: a first failed attempt, a quota or 429
  postponement, a transient failure before the ceiling and a host pause
  leave it as it is. Given an agent that fails on both attempts of four
  scheduled runs, then its state reads `failed_runs: 4` and `failures: 0`;
  given its next run ends `ok`, then `failed_runs` is 0. The infra health
  input's `agents` carries the field as it carries the state.
- AC-8. **The tests show it.** Under `tools/scheduler/test/`:
  - `infra-health-input.test.ts`: the cases of AC-1, AC-2 (the
    `disk-sweep-urgent` cap, the 20 longest gaps, a cut line), AC-3 and AC-4
    (the 80,000-tick window built in memory or in a fixture file, its size,
    `restarts`, the schema validation), and an empty window (no tick:
    `count` 0, `first_at` null, `hours` empty); the existing spec 064, 132,
    162 and 164 cases pass, updated only where they compare the whole input
    or the whole `service_log` to add `kept` and `service_log_summary`;
  - `standing.test.ts`: a fake-harness attempt failing with "Prompt is too
    long" on the first attempt gives one launch, one `agent.run` event, one
    `standing-no-retry` line, the finding and the notification of AC-6,
    `failures` 0 and `failed_runs` 1, and no attempt at the next tick until
    `next_run`; the same at `failures: 1` gives the same; a failure with
    another reason is retried at the next tick as today; the counts of AC-7
    over four failed runs and one `ok`; a first failed attempt and a quota
    postponement leave `failed_runs` unchanged;
  - the registry test over `agents/standing/infra-health.md` and its input
    schema passes; the spec 064 AC-7 end-to-end case that pauses an agent
    gives the paused agent's fixture state `failed_runs: 3`.

## 4. Marks

- Spec 064 AC-5 gains, after its existing marks and before its bold title,
  `Amended by [181-infra-health-input-summarises-ticks](../181-infra-health-input-summarises-ticks/spec.md) AC-1: the service log's tick summaries are summarised, the ticks that say something kept in full and each group capped, and the pause limit reads the agents' failed_runs.`
- Spec 008 AC-3 gains, after its existing mark and before its bold title,
  `Amended by [181-infra-health-input-summarises-ticks](../181-infra-health-input-summarises-ticks/spec.md) AC-6: an attempt refused because its prompt is too long is not retried but handled as the second failure, and the state also counts failed runs in failed_runs (AC-7).`

Both specs are built, so the marks are plain and this spec's build carries
out the amended behaviour. Spec 162 AC-3's case ("`service_log` holds the
eight recent `started` lines") and spec 164 AC-6 still hold under AC-2's
cap, and are not marked.

## 5. Interfaces and files

- `tools/scheduler/src/standing/infra-health-input.ts`: the constants of
  section 3; the selection, caps and cut of AC-1 and AC-2; the summary of
  AC-3; `restarts` counted before the caps; a `pollIntervalS` dependency.
- `schemas/scheduler/infra-health-input.json`: `service_log_summary`,
  required.
- `tools/scheduler/src/standing/run.ts`: the poll interval passed to the
  builder; AC-6's branch; `failed_runs` written with `last_run` (AC-7).
- `tools/scheduler/src/runner/retry.ts`: `promptTooLong`.
- `tools/scheduler/src/standing/state.ts`: `failed_runs?` on `AgentState`;
  `schemas/scheduler/agent-state.json`: the optional property.
- `agents/standing/infra-health.md`: the input paragraph, the silence
  paragraph, the restart evidence and the pause limit (AC-5).
- Tests: `tools/scheduler/test/infra-health-input.test.ts`,
  `tools/scheduler/test/standing.test.ts`, and the spec 064 end-to-end
  fixture (AC-8).
- `specs/064-disk-sweep-and-infra-health/spec.md` AC-5 and
  `specs/008-agent-registry/spec.md` AC-3: the marks of section 4.
- `docs/delivery-system-design.md`: this spec under `## Children`.

Sensitive paths changed by the build (`agents/sensitive-paths.txt`):
`tools/scheduler/` and `agents/`. The change touches no gate, review,
sensitive-path list or enforcement of the charter; the infra health agent
keeps its tools, actions and limits, and reads less.

## 6. Verification

- `pnpm test` from the repository root passes with the tests of AC-8, and
  `pnpm -F @panelator/scheduler typecheck` is clean.
- In the implementation PR: `buildInfraHealthInput` run over a copy of the
  live service log gives a `service_log` and `service_log_summary` whose
  sizes the PR quotes, against the 3,722,450 bytes of 2026-12-07.
- On the host after the build merges: the next infra health run's
  `outcome.json` is `ok`, its `input.json` is under 1 MB, and no `agent.run`
  event with "Prompt is too long" appears for any standing agent in the
  following 24 hours; `agents/infra-health.json` carries `failed_runs: 0`.

## 7. Open decisions

None.
