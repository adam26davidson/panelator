# 245. A timed-out stage run records what it was doing and an estimated cost; a stage knows its deadline and neither idles on a background task nor waits for its PR's checks

Status: written 2026-12-13 from the delivery-system design for issue #859
(an item of plan #858). Specs derived from that design need no maintainer
approval (design section 11). Amends
[001-scheduler-core](../001-scheduler-core/spec.md) AC-24 and section 13, and
[028-reflection-agents](../028-reflection-agents/spec.md) AC-5, each marked in
this spec's PR as section 4 records (spec 039). Specs 001 and 028 are built;
the marks are plain, and this spec's build carries them out.
Class: tooling. Domain: backend *(agent's call, as in specs 229 and 239: the
work is in the scheduler's runner, its Claude adapter, its usage record and
reflection input, and two stage prompts)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 7 (measurement: every run's cost and outcome are recorded so the
reflections can find the bottleneck) and section 10 ("Small work skips
layers": a tooling spec hangs directly off a top design);
[001-scheduler-core](../001-scheduler-core/spec.md) AC-23 (a timed-out run is
killed), AC-24 (the usage record) and section 13 (the Claude adapter, its cost
and its background-wait ceiling);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-5 (the issue
timelines of the reflection input);
[ADR 0010](../../docs/decisions/0010-incomplete-implement-run-keeps-its-work.md)
(an implement run that stops before it finishes keeps its committed work).

## 1. Goal

On #436, six runs ended in `timeout`: `436-fix-1-20261209T145908`,
`436-fix-1-20261209T192854-rescue-fallback`,
`436-fix-1-20261209T220426-rescue-fallback`,
`436-implement-1-20261210T004715`, `436-implement-1-20261210T021803` and
`436-fix-1-20261210T044205`. They took 420 of the claim's 1086 minutes, and the
`run.ended` events give neither what they were doing nor what they cost: five
have `cost_usd` null, which the reflection input records as 0
(`reflection/input.ts`, `timeline`), and the first has the $0.28 of a result
event written in its first minute, though it ran 59 minutes more, 37 of them
working.

The issue supposed that a finished run was held to the timeout by a
background task, because the Claude adapter sets
`CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` to the whole stage timeout
(`adapters/claude.ts`, `buildCommand`). The stored streams of the six runs
(`events.jsonl` in each run's directory) show that this happened once, and
that it was not the main cause:

- In `436-fix-1-20261209T145908` the model ended its turn 48 seconds in with
  "a background watcher will wake me" (a result event, $0.28). The process
  then sat idle for 22 minutes on that background task, was woken when it
  ended, and worked on until the kill. That is the ceiling at work: with a
  short one the run would have ended within minutes with its cost recorded.
- In five runs, that one included, the kill came while a foreground `Bash`
  command was running (a poll of workflow runs or checks, a firmware build, a
  wait for `pnpm test`); in the sixth a command had returned one second
  before. Only the first had given a final answer, and it had been woken and
  gone on working, so no run reached its timeout idle behind an answer. Timed from each tool call to its result, the six runs spent about
  173 of the 420 minutes in commands that poll GitHub Actions (the `hil`
  workflow runs the stage dispatched with `gh workflow run hil.yml`, and the
  pull request's own `test` and `hil` checks: 50 of the last run's 60
  minutes), about 77 minutes in firmware builds, about 36 in `pnpm test` and
  about 52 in other `sleep` and `until` loops. Three runs also had a
  background `pnpm test` or poll running at the kill.

So the cause the streams name is this: an implement or fix run does not know
when it will be killed, and starts waits it cannot finish, chiefly for its
pull request's checks, which the scheduler's verify waits for after the run
anyway (spec 001 AC-14), and for workflow runs and builds that end after the
timeout. A run that is killed loses its result, and its work is carried only as
committed work (ADR 0010).

This spec does four things:

1. A timed-out run's `run.ended` event records what the run was doing when it
   was killed: the last event's time and the minutes from it to the kill, the
   last tool call and whether its result came, whether a background task was
   still running, and whether the model had already given a final answer
   (AC-1 to AC-3).
2. A Claude run without a result event, or with assistant messages after its
   last one, records a cost estimated from its assistant messages' token usage
   at the model's prices, marked as an estimate, so that
   `cost_per_merged_issue_usd` and the issue timelines count it (AC-4, AC-5,
   AC-9).
3. The background-wait ceiling becomes five minutes, so a run that has ended
   its turn is not held for the rest of its timeout (AC-6).
4. Every run is told its deadline, and the implement and fix prompts tell the
   stage to fit its waits inside it, not to wait for its pull request's
   checks, and to stop its background processes before it returns (AC-7,
   AC-8).

## 2. Out of scope

- `timeout_min`, `max_turns` and `max_cost_usd` of any stage, the review
  criteria and the existing tests' intent. The one existing assertion that
  pins the old ceiling (`tools/scheduler/test/adapters-claude.test.ts`,
  `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` equal to the 40-minute timeout) is
  changed to AC-6's value, as the issue's own success test asks.
- The pi adapter's cost, which it already sums from its own stream (spec 001
  section 13), and the `fake` adapter. Both get the runner's part of the
  timeout record (AC-2) and nothing else.
- The chain's handling of a timeout (retry, rescue, bounds; spec 001 and
  spec 006): unchanged. This spec changes what a timeout records and how
  often a run reaches one, not what the chain does after it.
- Re-recording the cost of runs that ended before this spec is built.
  `events/backfill.ts` and the stored usage records are left as they are.
- The firmware profile (`agents/profiles/firmware/instructions.md`) and the
  `hil` workflow. The profile's "read the `hil` check on the PR's head" is
  read under AC-8's rule (read it if it has reported, never wait for it).
- Plan, review, the question check, spec, design and standing agents'
  prompts: their runs have no shell (plan, review, question check) or did not
  time out on #436. They get the deadline variable (AC-7), not the prompt
  paragraph.

## 3. Acceptance criteria

- AC-1. **The runner notes the kill.** Given a stage run, when
  `spawnBounded` (`runner/process.ts`) sends the first signal of a kill (for
  the timeout or for `killOnEvent`), then it first calls the new optional
  callback `onKill(why: "timeout" | "event")`. `runStage` passes one that
  records the time of the kill (`ctx.now()`) and the number of events parsed
  so far. `runStage` also records, for each parsed event, the time it was
  received (`ctx.now()` when `onStdoutChunk` yields it), keeping only the
  latest. The events received before the kill are the stream's first that
  many events; what the harness writes while it is being killed (on #436
  each run's last event was a tool result `Exit code 137`, and task
  notifications with status `stopped`) comes after them and is not read by
  AC-2 or AC-3.

- AC-2. **A timed-out run records what it was doing.** Given a run whose
  outcome is `timeout`, when its usage record is written (and with it the
  `run.ended` event, spec 001 AC-24), then the record carries `timeout`, an
  object with exactly these keys:
  - `killed_at`: the time of the kill (AC-1), ISO 8601 UTC;
  - `last_event_at`: the time the last event before the kill was received,
    or null when none was;
  - `minutes_from_last_event`: the minutes from `last_event_at` to
    `killed_at`, rounded to one decimal, or null;
  - `last_tool`, `last_tool_at`, `last_tool_answered`, `background_running`
    and `final_answer_at`: from the adapter's `timeoutDiagnosis` over the
    events received before the kill (AC-3), or null each when the adapter
    has none.

  A run with any other outcome has no `timeout` key. The record is written
  even when the diagnosis cannot be computed (a stream that did not parse
  gives null fields), as the usage record is today.

- AC-3. **What the Claude adapter reads from the stream.** Given the Claude
  stream's events received before the kill, `claudeAdapter.timeoutDiagnosis`
  returns:
  - `last_tool`: the `name` of the last `tool_use` block of an `assistant`
    event, or null when there is none;
  - `last_tool_at`: the `timestamp` of the `assistant` event that carried it,
    or null when that event has none;
  - `last_tool_answered`: true when a `user` event before the kill carries a
    `tool_result` whose `tool_use_id` is that block's `id`, else false (and
    false when `last_tool` is null);
  - `background_running`: true when some background task has started and not
    ended before the kill. A task is background when its `system` event of
    subtype `task_started` has `is_backgrounded: true`, or its `tool_use_id`
    names a `Bash` `tool_use` whose input has `run_in_background: true`. It
    has ended when a `system` event of subtype `task_notification` for its
    `task_id` came before the kill, whatever its `status`;
  - `final_answer_at`: the `timestamp` of the last assistant message, taken
    as every `assistant` event that shares a `message.id`, that has a `text`
    block and no `tool_use` block; null when there is none.

  Example, built from `436-fix-1-20261209T145908`: a stream whose assistant
  message `m1` has only a text block (timestamp `14:59:56`), whose later
  message `m2` calls `Bash` (timestamp `15:55:03`) with no result before the
  kill at `15:59:08`, and whose `Bash` call with `run_in_background: true`
  started a task that got a `completed` notification before `m2`, gives
  `last_tool` `Bash`, `last_tool_at` `15:55:03`, `last_tool_answered` false,
  `background_running` false and `final_answer_at` `14:59:56`. The same
  stream with the background task's only notification after the kill gives
  `background_running` true.

- AC-4. **A Claude run's cost when the stream has no complete result.** Given
  a Claude run's events, when `usage` (`adapters/claude.ts`) computes the
  record's cost and tokens, then:
  - assistant usage is counted once per message: the `usage` of the last
    `assistant` event with each `message.id` (Claude Code repeats a message's
    usage on every content block's event; on #436 a per-event sum doubled the
    tokens), at that message's own `message.model`;
  - with no `result` event, the four token counts are those per-message sums,
    `turns` is the number of distinct message ids, and `cost_usd` is the
    estimate: for each message, its input, output, cache-read and cache-write
    tokens times the model's prices (AC-5), summed; the record then carries
    `cost_estimated: true`;
  - with result events, the cost and tokens are taken as now (issue #1033),
    and when assistant messages follow the last result event, their estimate
    is added to `cost_usd` and their tokens to the counts, and the record
    carries `cost_estimated: true`;
  - a message whose model has no price adds its tokens but no cost. When no
    message has a price and there is no result event, `cost_usd` stays null
    and the record has no `cost_estimated`.

  The estimate is a lower bound: a streamed message's `output_tokens` can be
  the count when the message began. Example: two messages of
  `claude-sonnet-5-5`, each seen on two events with usage `{input_tokens: 2,
  output_tokens: 10, cache_read_input_tokens: 100000,
  cache_creation_input_tokens: 5000}`, and no result event, give
  `input_tokens` 4, `output_tokens` 20, `cache_read_tokens` 200000,
  `cache_write_tokens` 10000, `turns` 2 and `cost_usd`
  `(4×2 + 20×10 + 200000×0.1 + 10000×4) / 1e6` = 0.060208, with
  `cost_estimated: true`.

- AC-5. **The prices.** Given `tools/scheduler/src/adapters/prices.ts`, then
  it exports `CLAUDE_PRICES`, a map from model id to US dollars per million
  tokens for `input`, `output`, `cache_read` and `cache_write`:

  | Model | input | output | cache_read | cache_write |
  |---|---|---|---|---|
  | `claude-fable-5-2` | 8 | 40 | 0.2 | 16 |
  | `claude-opus-5-5` | 4 | 20 | 0.2 | 8 |
  | `claude-sonnet-5-5` | 2 | 10 | 0.1 | 4 |

  These reproduce, to within 0.3% in total, the `costUSD` Claude Code wrote in
  the `model_usage_since_last_result` or `modelUsage` of every result event
  stored under the state directory's `runs/` on 2026-12-13 (1024 Sonnet, 1122
  Opus and 427 Fable entries). And given the repository's definitions, then
  every Claude model a stage run can use has a price: each `model:` and
  `fallback:` beginning `claude-` in `agents/stages/*.md` and
  `agents/standing/*.md`, `rescue_model` in `agents/scheduler.yaml`, and the
  default of `quota.model_limit_fallback_model` in `agents/parameters.yaml`.

- AC-6. **The background-wait ceiling is short.** Given any Claude stage run,
  when `buildCommand` builds its command, then
  `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` is `min(5 × 60000, timeout_min ×
  60000)`, exported as `BG_WAIT_CEILING_MS` (300000) from
  `adapters/claude.ts`. After its last turn, `claude -p` waits at most five
  minutes for a background task before it exits, so a run that has answered
  ends with its result and cost instead of reaching its timeout.

- AC-7. **Every run knows its deadline.** Given any stage or standing run,
  when `runStage` spawns its process, then the environment has
  `PANELATOR_STAGE_DEADLINE`, the time at which the runner's timeout fires:
  `ctx.now()` just before the spawn plus `timeout_min` minutes, as ISO 8601
  UTC to the second (for example `2026-12-10T05:42:05Z`). It is set for every
  harness and stage, and `command.txt` lists it among the environment's keys
  as it lists the others.

- AC-8. **The implement and fix prompts fit their waits to the deadline.**
  Given `agents/stages/implement.md` and `agents/stages/fix.md`, then each has
  this paragraph, after the paragraph that asks for `pnpm test`:

  > **Time and waiting.** This run is stopped at the time in the environment
  > variable `PANELATOR_STAGE_DEADLINE` (UTC), and a stopped run's result is
  > lost: read it, and the time now with `date -u`, when you start. Before a
  > command that waits (a build, a test run, a loop that polls a workflow run
  > or a check), put a `timeout` on it that ends it at least 15 minutes before
  > the deadline. When what remains cannot fit, commit and push what you
  > have, write your result, and name in it what is left. Do not wait for the
  > pull request's own checks (`test`, `hil` or any other): after your run the
  > scheduler waits for them and starts a fix when one fails. Where the spec
  > or your profile asks for a check's result, read it if it has reported, and
  > otherwise say in your result that it had not. Stop every background
  > process you started (`run_in_background`, `&`, `nohup`) before you write
  > your result, and never end your turn to wait for one: the run ends five
  > minutes after your last turn, whatever is still running.

- AC-9. **The reflection input shows it.** Given an issue timeline in the
  reflection input (`reflection/input.ts`, `timeline`), then each entry of
  `runs` also carries `cost_estimated: true` when its `run.ended` payload has
  it, and `timeout` (AC-2's object) when its payload has one; other entries
  are unchanged. `cost_usd` and `total_cost_usd` take the estimated cost as
  they take any other, and `cost_per_merged_issue_usd`, which sums
  `run.ended` payloads' `cost_usd`, counts it with no change to its query.

- AC-10. **The usage record's schema.** Given
  `schemas/scheduler/usage-record.json`, then it allows, beside its present
  keys, an optional `cost_estimated` (the constant `true`) and an optional
  `timeout`, an object with exactly AC-2's eight keys, all required:
  `killed_at` (string), `last_event_at`, `last_tool`, `last_tool_at` and
  `final_answer_at` (string or null), `minutes_from_last_event` (number or
  null), `last_tool_answered` and `background_running` (boolean or null).
  `UsageRecord` (`state/runs.ts`) and `Usage` (`adapters/types.ts`, for
  `cost_estimated`) gain the same fields, and `Adapter` gains the optional
  `timeoutDiagnosis(events: unknown[]): TimeoutDiagnosis`.

## 4. Amendments to earlier specs

Each is marked in this PR on the amended unit; this spec's build carries them out.

- [001-scheduler-core](../001-scheduler-core/spec.md) AC-24: a Claude run
  without a result event, or with assistant messages after its last one,
  records a cost estimated from its messages' token usage, with
  `cost_estimated: true` (AC-4), and a timed-out run's record carries
  `timeout` (AC-2).
- [001-scheduler-core](../001-scheduler-core/spec.md) section 13: the Claude
  adapter's `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` is five minutes, or the
  stage timeout when that is shorter (AC-6).
- [028-reflection-agents](../028-reflection-agents/spec.md) AC-5: each run in
  an issue's timeline also carries `cost_estimated` and `timeout` when its
  `run.ended` has them (AC-9).

## 5. Design notes (agent's calls)

- **Why the streams, not the ceiling alone.** The issue asked for the
  ceiling to be shortened if the streams showed a finished run held by a
  background task, and for the actual cause to be named and fixed otherwise.
  Both hold here: one run (22 idle minutes) was held as the issue supposed, so
  AC-6 shortens the ceiling and AC-8 tells the stage to stop its background
  processes; most of the 420 minutes went to foreground waits, so AC-7 and
  AC-8 give the stage its deadline and stop it waiting for checks the
  scheduler already waits for.
- **Five minutes.** Long enough for a background command the model started
  just before its final answer to end and be reported (a `git push` or a
  short build), short enough that a run that has answered loses at most five
  minutes of a slot. With the ceiling hit, `claude -p` exits and the run is
  judged by its result as any other; a run that ended its turn only to wait
  (as `436-fix-1-20261209T145908` did) then fails with `result file missing`
  after five minutes rather than holding the slot for sixty, and the chain
  retries it as it retries any failed run.
- **The deadline is an environment variable, not a prompt field.** The runner
  knows the time only when it spawns the process, after the prompt is
  rendered; an environment variable needs no change to the stage input
  schema and reaches every harness. A model reads the clock with `date -u`.
- **The kill split (AC-1).** The harness writes events while it dies: on
  #436 the killed foreground command's result `Exit code 137` and the
  `stopped` notifications of every task. Read naively, they make every
  timed-out run look as if its last tool had answered and no background task
  was running. Counting the events parsed when the kill signal is sent
  separates them without depending on the harness's shutdown order.
- **`last_event_at` is the arrival time.** Many Claude events (`tool_progress`,
  `system`) carry no `timestamp`, and the pi stream has none; the runner's
  arrival time exists for every harness. `last_tool_at` and `final_answer_at`
  use the event's own `timestamp`, which every Claude `assistant` event
  carries.
- **Prices in code.** A table in the adapter, checked by a test against the
  repository's model list (AC-5), fails `pnpm test` when a stage moves to a
  model without a price, which a setting would not. The values were fitted to
  Claude Code's own `costUSD` over the stored runs, so the estimate and the
  harness's own figure agree where both exist.

## 6. Interfaces and files

- `tools/scheduler/src/runner/process.ts`: `SpawnOptions.onKill` (AC-1).
- `tools/scheduler/src/runner/run.ts`: the kill time and count, the last
  event's arrival time, `timeout` on the usage record, and
  `PANELATOR_STAGE_DEADLINE` (AC-1, AC-2, AC-7).
- `tools/scheduler/src/adapters/claude.ts`: `timeoutDiagnosis`, the
  per-message usage and the cost estimate, and `BG_WAIT_CEILING_MS` (AC-3,
  AC-4, AC-6).
- `tools/scheduler/src/adapters/prices.ts`: new, `CLAUDE_PRICES` (AC-5).
- `tools/scheduler/src/adapters/types.ts`: `Usage.cost_estimated`,
  `TimeoutDiagnosis` and `Adapter.timeoutDiagnosis` (AC-10).
- `tools/scheduler/src/state/runs.ts`: `UsageRecord.cost_estimated` and
  `UsageRecord.timeout` (AC-10).
- `tools/scheduler/src/reflection/input.ts`: the run entries of `timeline`
  (AC-9).
- `schemas/scheduler/usage-record.json`: `cost_estimated` and `timeout`
  (AC-10).
- `agents/stages/implement.md` and `agents/stages/fix.md`: the paragraph of
  AC-8.
- `tools/scheduler/test/`: the tests of section 7, in
  `tools/scheduler/test/adapters-claude.test.ts`,
  `tools/scheduler/test/run.test.ts`,
  `tools/scheduler/test/reflection.test.ts` and the new
  `tools/scheduler/test/prices.test.ts` and
  `tools/scheduler/test/stage-prompts-time.test.ts`, with fixtures under
  `tools/scheduler/test/fixtures/`.
- `specs/001-scheduler-core/spec.md` and `specs/028-reflection-agents/spec.md`:
  the marks of section 4, written in this spec's PR.

## 7. Verification

- `tools/scheduler/test/adapters-claude.test.ts`:
  - `buildCommand` with `timeout_min` 40 sets
    `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` to `"300000"`, and with
    `timeout_min` 2 to `"120000"` (AC-6);
  - `timeoutDiagnosis` gives AC-3's example's values, and `background_running`
    true for the variant; a stream with no `tool_use` gives `last_tool` null
    and `last_tool_answered` false (AC-3);
  - `usage` on AC-4's example gives the stated tokens, turns, `cost_usd`
    0.060208 (to 1e-9) and `cost_estimated: true`; the same stream with a
    `claude-unknown-1` model gives `cost_usd` null and no `cost_estimated`; a
    stream with a result event followed by one more priced message adds that
    message's estimate to the result's cost and sets `cost_estimated`; a
    stream whose last event is its result is unchanged from today, with no
    `cost_estimated` (AC-4).
- `tools/scheduler/test/run.test.ts`, with a stage that prints a `tool_use`
  event, sleeps past a one-second timeout, and on `SIGTERM` prints a matching
  `tool_result` before it exits:
  - the usage record and the `run.ended` event carry `timeout` with
    `killed_at` set, `last_event_at` before it, `last_tool_answered` false
    (the result written on `SIGTERM` is not read) and the other keys of AC-2;
    a run that ends `ok` has no `timeout` (AC-1, AC-2);
  - the spawned process sees `PANELATOR_STAGE_DEADLINE` equal to the fake
    clock's time plus `timeout_min`, to the second (AC-7).
- `tools/scheduler/test/prices.test.ts`: `CLAUDE_PRICES` has AC-5's table, and
  every Claude model named in the files AC-5 lists has an entry (AC-5).
- `tools/scheduler/test/stage-prompts-time.test.ts`: the bodies of
  `implement.md` and `fix.md` contain AC-8's paragraph, each naming
  `PANELATOR_STAGE_DEADLINE`, "Do not wait for the pull request's own checks"
  and "Stop every background process you started" (AC-8).
- `tools/scheduler/test/reflection.test.ts`: a timeline over `run.ended`
  events, one with `cost_estimated: true`, `cost_usd` 1.5 and a `timeout`
  object, gives a run entry with both keys and a `total_cost_usd` that
  includes 1.5; an entry without them has neither key (AC-9).
- Writing a usage record with `cost_estimated` and `timeout` validates
  against `usage-record.json`, and one whose `timeout` lacks a key fails it
  (AC-10), in `tools/scheduler/test/run.test.ts`.
- `pnpm test` from the repository root passes.
- After the build, in the next delivery reflection's input, no `run.ended`
  with outcome `timeout` from a Claude run has `cost_usd` 0 or null, and each
  carries `timeout`. This is read from the input, not tested.

## 8. Open decisions

None.
