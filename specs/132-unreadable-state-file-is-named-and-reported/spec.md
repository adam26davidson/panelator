# 132. An unreadable JSON state file is named in its error, and the infra-health input reports it and goes on

Status: written 2026-12-06 from the delivery-system design for issue #274;
specs derived from that design need no maintainer approval (design section
11). Amends no earlier criterion: the infra health input of
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-5 keeps its content and gains one field, as
[103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
AC-3 gave it `skipped_lines`.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (the standing agents, their inputs built by the scheduler; infra
health is the agent that notices the pipeline's own infrastructure failing)
and section 10 ("Small work skips layers": a bug spec hangs directly off a
top design);
[ADR 0002](../../docs/decisions/0002-event-store-jsonl-with-sqlite-query-index.md)
(the state directory is JSON and JSONL files; a crash leaves a torn write);
[103-torn-jsonl-line-is-skipped](../103-torn-jsonl-line-is-skipped/spec.md)
(the JSONL readers skip and report a torn line; this spec does the same for
the whole-file JSON reads that spec left alone);
[026-event-store](../026-event-store/spec.md) AC-3 (the events index's
skip-and-report precedent);
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-5 (the infra health input);
[068-beyond-github-aws-and-events](../068-beyond-github-aws-and-events/spec.md)
(the `aws` half of the input: `aws/cost.json` and `aws/ledger.json`);
[093-scheduler-failure-findings-name-their-cause](../093-scheduler-failure-findings-name-their-cause/spec.md)
(the `standing agent <name> failed twice` finding carries the run's error
text, which is why that text has to name the file).

## 1. Goal

When a JSON state file that the scheduler reads whole is not valid JSON (a
write lost to a host suspend or power loss leaves it empty or filled with NUL
bytes), the error says which file it is, so the failure, its notification
and its finding say what to repair. The infra health input, whose agent is
the one that should notice such a file, no longer fails on one: it leaves the
unreadable file's part of the input empty, reports the file in the input and
in the service log, and the agent files the finding.

### What happened (spec agent's reading of the issue and the code, 2026-12-06)

From 2026-11-15T00:40Z to 2026-11-17T10:22Z every infra-health run failed
before launch with `Unexpected token '\u0000', "\u0000\u0000…" is not valid
JSON`. Spec 103, written for issue #254 from the same incident, records the
file: `log/service.jsonl` line 38550, a NUL-only line left by an unclean
stop, repaired by hand on 2026-11-17, which is when the failures stopped.
Spec 103 merged on 2026-11-21 and made every JSONL reader of the infra health
input skip and report a torn line (`src/state/jsonl.ts`), so the issue's
first two readers (the service log and the action log) are fixed on `main`.

What the issue names and spec 103 left alone are the whole-file JSON reads
of the same input, each a bare `JSON.parse` whose error names no file:

- `readDiskSweep` (`src/service/sweep.ts`) for `disk-sweep.json`;
- `readCost` and `readLedger` (`readJson` in `src/aws/book.ts`) for
  `aws/cost.json` and `aws/ledger.json`, when the `aws` block is configured;
- `readAgentState` (`src/standing/state.ts`), through `listAgentStates`, for
  `agents/*.json`.

`buildInfraHealthInput` runs inside the run's try block in
`src/standing/run.ts`, so any of them throwing becomes the run's error text
verbatim, and an unreadable `disk-sweep.json` fails every infra-health run
with no end date: the sweep reads the same file first, fails on it each tick
(spec 064: a sweep failure never stops the tick), and so never rewrites it.

### The fix

> Amended by [178-unreadable-agent-state-skips-the-agent](../178-unreadable-agent-state-skips-the-agent/spec.md) section 1: an unreadable `agents/<name>.json` is also skipped by the tick, the event fan-out and the infra health input, and reported in `unreadable_files`.

*(agent's call)* Two parts.

1. **Every whole-file read names its file.** One reader,
   `readJsonFile(path)`, used by the four functions above: a missing file is
   `null` as today; anything else that does not yield a JSON object throws a
   `StateFileError` whose message starts with the path and says why (empty,
   leading NUL bytes, or the parse or read error). Every caller of those
   functions, not only infra health, then gets an error that names the file.
   No recovery is attempted: these files are written whole to a temporary
   file and renamed, so a lost write leaves them empty or all NUL, not a NUL
   prefix before a valid document (the case spec 103 recovers in an appended
   file).
2. **The infra health input reports an unreadable file and goes on.** For
   `disk-sweep.json`, `aws/cost.json` and `aws/ledger.json` it uses the empty
   value the input already allows for a missing file (`null`, `null`, no
   reservations), lists the file in a new input field `unreadable_files`, and
   writes one `state-file-unreadable` service-log record per file. The
   prompt makes each entry a finding with the file's repair. This is the
   events index's and spec 103's behaviour applied to whole files.

`agents/*.json` gets part 1 only. The tick reads every registered agent's
state (`initializeAgents` and the standing scan in `src/service/loop.ts`)
before it launches any standing agent, so an unreadable agent state file
fails the tick before infra health could be launched; a tolerant read in
the input would never be reached. With part 1 the tick's error names the
file. How the tick should behave over an unreadable agent state (it must not
rewrite it: the file holds the maintainer's `paused` flag) is a separate
defect, recorded as a finding of this spec's run.

Nothing here is a product decision or a large technical decision: the
behaviour exists in the code base for the JSONL files, the file formats are
unchanged, and the readers are internal to the scheduler.

## 2. Out of scope

> Amended by [328-unreadable-disk-sweep-report-is-rebuilt](../328-unreadable-disk-sweep-report-is-rebuilt/spec.md) AC-1 and AC-2: the sweep's own unreadable-report read now falls back to missing and its normal writer replaces the report without manual removal.

- The JSONL readers: spec 103 covers them; unchanged.
- The tick's reads of agent state (`initializeAgents`, the standing scan,
  `pruneRemovedAgents`) beyond the error naming the file: a finding.
- The sweep's own read of `disk-sweep.json` beyond the error naming the
  file: the sweep still fails on an unreadable previous report until it is
  removed by hand (a finding; the prompt's repair rule says so).
- The other whole-file JSON readers in the code base (claims, quota book,
  parameters, the AWS notices' callers other than through `readJson`):
  unchanged. `readNotices` shares `readJson` and so names its file too;
  nothing else about it changes.
- Repairing any file on disk, by the scheduler or by a command, and the
  writer side (`writeFile` then `rename`, no `fsync`).
- `docs/charter.md`; `docs/delivery-system-design.md` beyond its
  `## Children` section.

## 3. Acceptance criteria

"Given" states use temporary state directories written by the tests, as
`tools/scheduler/test/infra-health-input.test.ts` does. *An unreadable file*
is a file that exists and whose content, read as UTF-8, is not a JSON
object: an empty file, a file of NUL bytes, a truncated document, a JSON
array or number.

- AC-1. **One whole-file reader that names the file.** A new module
  `tools/scheduler/src/state/json-file.ts` exports
  `readJsonFile<T>(path: string): Promise<T | null>` and
  `class StateFileError extends Error` with a readonly `file: string`. Given
  no file at `path`, then it returns `null`. Given a file holding a JSON
  object, then it returns it, parsed. Given an unreadable file, then it
  throws a `StateFileError` with `file` equal to `path` and a message that
  starts with `path` followed by `: ` and the reason: `empty file` for a file
  of zero bytes or only whitespace; `<n> leading NUL bytes` for a file whose
  first byte is NUL (`n` the count of leading NULs); otherwise
  `not a JSON object` for valid JSON that is not an object, or the
  `JSON.parse` message. Given any read error other than `ENOENT` (for
  example `EISDIR`), then it throws a `StateFileError` whose message is the
  path, `: `, and the error's message, with the original as `cause`.
- AC-2. Amended by [573-unreadable-aws-notices-read-as-missing](../573-unreadable-aws-notices-read-as-missing/spec.md) AC-2: the callers of `readNotices` read through a tolerant reader that takes an unreadable `aws/notices.json` as missing, while `readNotices` itself stays strict. Amended by [328-unreadable-disk-sweep-report-is-rebuilt](../328-unreadable-disk-sweep-report-is-rebuilt/spec.md) AC-1: the sweep catches the strict reader's `StateFileError` locally and proceeds as for a missing report. **The readers of the infra health input name their file.**
  `readAgentState` (`src/standing/state.ts`), `readDiskSweep`
  (`src/service/sweep.ts`) and `readJson` in `src/aws/book.ts` (so
  `readCost`, `readLedger` and `readNotices`) read through `readJsonFile`.
  Given an unreadable `agents/<name>.json`, `disk-sweep.json`,
  `aws/cost.json` or `aws/ledger.json`, when the respective reader runs, then
  it rejects with a `StateFileError` naming that file's path; given a missing
  or valid file, then each returns what it returns today. Callers are
  unchanged: one that caught the error before (`console/state.ts`,
  `quota/book.ts`, the sweep's running-agent check) still does.
- AC-3. Amended by [178-unreadable-agent-state-skips-the-agent](../178-unreadable-agent-state-skips-the-agent/spec.md) AC-5: an unreadable agent state file is listed in `unreadable_files` and left out of `agents` instead of throwing. **The infra health input reports an unreadable file and goes on.**
  Given a state root whose `disk-sweep.json` is 64 NUL bytes, and an `aws`
  context with a block whose `aws/cost.json` is empty and whose
  `aws/ledger.json` is a truncated document, when
  `buildInfraHealthInput(d, events, since, now)` runs with `d.log` set, then
  it returns with `disk_sweep` `null`, `aws.cost` `null` and
  `aws.reservations` empty, the other fields as today, and a new field
  `unreadable_files`: one entry `{ file, error }` per unreadable file read
  (`file` the path, `error` the `StateFileError`'s message), in the order
  read, empty when every file was readable or missing; and `d.log` received
  one record `{ kind: "state-file-unreadable", file, error }` per entry. An
  error from these reads that is not a `StateFileError` still throws, and an
  unreadable agent state file still throws (section 1), now naming its file.
  `LOG_KINDS` gains `state-file-unreadable`, so the last day's records of
  earlier builds reach the agent in `service_log`.
  `schemas/scheduler/infra-health-input.json` lists `unreadable_files` as
  required, an array of objects with required string `file` and `error`, and
  the built input validates.
- AC-4. Amended by [178-unreadable-agent-state-skips-the-agent](../178-unreadable-agent-state-skips-the-agent/spec.md) AC-5: in the second case the run reaches the adapter with the other agent's file in `unreadable_files`. **The run reaches the model, and a failure names its file.** A
  `standing.test.ts` (or `standing-wakes.test.ts`) case runs the
  infra-health agent through `runStandingAgent` with a scripted adapter over
  a state root whose `disk-sweep.json` is NUL bytes, and asserts the adapter
  ran, the input it received has the file in `unreadable_files`, and no
  `standing-error` was logged; on `main` before the change the run fails
  with `Unexpected token '\u0000'`. A second case makes another registered
  agent's state file NUL bytes (the infra-health agent's own is valid) and
  asserts the run fails before the adapter with an error text (the run's
  recorded and logged error) that contains that file's path.
- AC-5. Amended by [435-unreadable-state-file-notifies-the-maintainer](../435-unreadable-state-file-notifies-the-maintainer/spec.md) AC-5: an entry for `aws/cost.json`, `aws/ledger.json` or an agent's state file is no finding, and its repair is in the scheduler's notification. Amended by [328-unreadable-disk-sweep-report-is-rebuilt](../328-unreadable-disk-sweep-report-is-rebuilt/spec.md) AC-5: the disk report is replaced by the sweep without manual removal and a continuing unreadable report calls for investigation of a persistent read/write failure. Amended by [178-unreadable-agent-state-skips-the-agent](../178-unreadable-agent-state-skips-the-agent/spec.md) AC-6: the repair names `agents/<name>.json` too. **Infra health knows what an unreadable file is.**
  `agents/standing/infra-health.md` describes `unreadable_files` beside
  `skipped_lines` and adds one limit: each entry of `unreadable_files` is a
  finding, one per file per run, with `what` "unreadable state file <file>"
  (the path relative to the state root), the error as `evidence`,
  `noticed_how` "infra health input", and the repair: `disk-sweep.json` and
  `aws/cost.json` are removed by hand (the next sweep and the next cost pull
  write new ones; until then the sweep or the pull fails on the file every
  tick); `aws/ledger.json` is never removed, because it holds the open
  reservations the cap check counts: it is restored by hand from the
  account's resources, and until then every reservation request fails on
  it. A `state-file-unreadable` record
  in the service log for a file absent from this build's `unreadable_files`
  is a file already repaired and is no finding. The registry still loads the
  definition (spec 041) and the prompt's other limits are unchanged.
- AC-6. **The issue's acceptance test.** One test file,
  `tools/scheduler/test/state-file-unreadable.test.ts`, writes a NUL-filled
  `disk-sweep.json`, `aws/cost.json` and `aws/ledger.json` into a temporary
  state root and shows that `buildInfraHealthInput` returns with all three
  in `unreadable_files` and three `state-file-unreadable` log records, and
  that `readAgentState` over a NUL-filled `agents/<name>.json` rejects with
  a message containing that path. Before the change, the same test fails:
  the build throws `Unexpected token '\u0000'` and no message names a file.

## 4. Interfaces and files

- `tools/scheduler/src/state/json-file.ts` (new): `readJsonFile<T>(path):
  Promise<T | null>`, `class StateFileError extends Error { readonly file:
  string }` (AC-1).
- `tools/scheduler/src/standing/state.ts`: `readAgentState` through
  `readJsonFile` (AC-2); its name check and return type unchanged.
- `tools/scheduler/src/service/sweep.ts`: `readDiskSweep` through
  `readJsonFile` (AC-2).
- `tools/scheduler/src/aws/book.ts`: the private `readJson` through
  `readJsonFile` (AC-2).
- `tools/scheduler/src/standing/infra-health-input.ts`: the tolerant reads
  of the disk sweep, the cost and the ledger, `unreadable_files` in the
  result, `LOG_KINDS` gains `state-file-unreadable` (AC-3). `awsInput`
  takes the collector; its no-block path is unchanged.
- `schemas/scheduler/infra-health-input.json`: `unreadable_files` (AC-3),
  regenerated or edited as the schema tooling does.
- `agents/standing/infra-health.md`: the input description and the new limit
  (AC-5).
- Tests: `tools/scheduler/test/json-file.test.ts` (AC-1),
  `infra-health-input.test.ts` (AC-2's readers may be covered here or in
  `sweep.test.ts` and `aws.test.ts`; AC-3), `standing.test.ts` or
  `standing-wakes.test.ts` (AC-4), `state-file-unreadable.test.ts` (AC-6).
  Existing fixtures of the infra health input gain `unreadable_files: []`
  where they build the input by hand.
- `docs/delivery-system-design.md`: this spec under `## Children`.

`tools/scheduler/` and `agents/` are sensitive paths; the
security review applies to the implementation PR (spec 006 AC-9). The change
puts file paths into error text, reads three state files more tolerantly in
one agent input, writes one new kind of service-log record, adds one field
to an agent input and one limit to an agent prompt, and changes nothing in
the sensitive-path list, the security review's criteria or instructions,
what routes a sensitive diff to the security review, that both reviews must
approve, or that a sensitive path must be listed in the spec. The error text
holds paths under the scheduler's state root only, which the service log and
findings already carry.

## 5. Verification

- `pnpm test` from the repository root passes, including the design-tree
  check for this spec's `Parent:` line and the Children entry.
- AC-1: `json-file.test.ts` covers a missing file, a valid object, an empty
  file, a whitespace-only file, a NUL-filled file (the count in the
  message), a truncated document, a JSON array, and a directory at the path.
- AC-2, AC-3: the reader cases and `infra-health-input.test.ts` build the
  input over the unreadable files and validate it against the schema.
- AC-4: the two runner cases.
- AC-5: `grep -n unreadable_files agents/standing/infra-health.md` finds the
  description and the limit; the registry test of spec 041 still loads the
  file.
- AC-6: `state-file-unreadable.test.ts` passes on the branch; with the test
  file copied onto `main` before the change, it fails as described.
- Live, after the implementation merges: the next six-hourly infra-health
  run reaches the model (an `agent.run` event with outcome `ok` for
  `infra-health`), and its input carries `unreadable_files: []`.

## 6. Open decisions

None.
