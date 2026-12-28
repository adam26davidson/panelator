# 435. The scheduler tells the maintainer of an unreadable state file whose repair is by hand

Status: written 2026-12-24 from the delivery-system design for issue #1227;
specs derived from that design need no maintainer approval (design section
11). Amends
[132-unreadable-state-file-is-named-and-reported](../132-unreadable-state-file-is-named-and-reported/spec.md)
AC-5 (each entry of `unreadable_files` is a finding with its repair),
[178-unreadable-agent-state-skips-the-agent](../178-unreadable-agent-state-skips-the-agent/spec.md)
section 1 "The fix" (its points 5 and 6), AC-6 (the prompt names the agent
file's repair) and AC-7 (only infra health's own file is a notification), and
[328-unreadable-disk-sweep-report-is-rebuilt](../328-unreadable-disk-sweep-report-is-rebuilt/spec.md)
AC-5 (the finding rule and the repairs it kept unchanged). Each carries a
mark; all three specs are built (issues #274, #719 and #720 closed), so the
marks apply now and this spec's implementation carries the amendments out.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (what agents cannot do goes to the maintainer), section 6.1 (infra
health: direct actions and findings) and section 10 ("Small work skips
layers");
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-2 (an alarm the infra agent cannot raise is a notification, `gate:
"infra"`);
[102-scheduler-alerts-reach-telegram](../102-scheduler-alerts-reach-telegram/spec.md)
AC-5 and AC-6 (a lasting gate repeats at the repeat window; `clear` re-arms an
identity);
[132-unreadable-state-file-is-named-and-reported](../132-unreadable-state-file-is-named-and-reported/spec.md)
(`readJsonFile`, `StateFileError`, the `state-file-unreadable` record,
`unreadable_files`);
[178-unreadable-agent-state-skips-the-agent](../178-unreadable-agent-state-skips-the-agent/spec.md)
(the tick's scans skip an unreadable agent state file; one record per
episode; the notification for infra health's own file);
[267-torn-line-is-no-finding](../267-torn-line-is-no-finding/spec.md) (infra
health files no finding for what no chain can build);
[328-unreadable-disk-sweep-report-is-rebuilt](../328-unreadable-disk-sweep-report-is-rebuilt/spec.md)
(the disk report needs no repair by hand).

## 1. Goal

When a JSON state file whose repair only the maintainer can make becomes
unreadable, the scheduler's tick tells the maintainer itself, once per
episode, with the file, the error, what stops until it is repaired and the
repair. Infra health stops filing a finding for such a file: it names the
file in its summary. The files are the AWS ledger (`aws/ledger.json`), the
AWS cost record (`aws/cost.json`) and every standing agent's state file
(`agents/<name>.json`).

### What is wrong today (spec agent's reading of the issue and the code, 2026-12-24)

- `agents/standing/infra-health.md` tells the agent to file one finding per
  entry of `unreadable_files`, with the repair "by hand". A finding goes to
  the findings filer, whose outcomes for a queue record are discard, file,
  merge_into, escalate and security (`agents/standing/findings-filer.md`).
  None of them tells the maintainer to act on the host. A filed finding
  becomes a GitHub issue, and no chain can build it: the state directory is
  on the host, outside every worktree, and no stage may edit it.
- The fault continues meanwhile. With `aws/ledger.json` or `aws/cost.json`
  unreadable, `awsTick` (`tools/scheduler/src/aws/cost.ts`) throws on every
  tick, which the tick records only as an `aws: <path>: <reason>` entry of
  its errors, and `reserveSpend` (`tools/scheduler/src/aws/ledger.ts`)
  throws on every reservation request, since it reads both files. With an
  agent's state file unreadable the scheduler skips that agent (spec 178).
- `#reportUnreadable` in `tools/scheduler/src/service/loop.ts` notifies the
  maintainer only when the unreadable agent state file belongs to the agent
  whose `input` is `infra-health-input` (spec 178 AC-7), with the label
  `agent-state`. The notifier's rate limiter keys on issue, gate and label
  (`identity` in `tools/scheduler/src/notify/rate-limit.ts`), so one label
  for every file would collapse a second file's notice into the first.
- Infra health runs every six hours and on `infra_alarm` and
  `ci_failure_main`; an unreadable file raises no event. So even the finding
  is filed up to six hours after the fault begins.
- The issue names a repair for `disk-sweep.json` too. Spec 328 has since
  removed it: the sweep treats an unreadable report as missing and replaces
  it. That file needs no repair by hand and is left as spec 328 has it.

### The decision

*(agent's call)* The issue asks whether the scheduler itself notifies the
maintainer through the infra gate of spec 178, or whether a standing agent
gets a way to raise a host repair. The scheduler notifies. The reasons:

1. The tick reads these files itself, so it knows within one poll interval.
   A standing agent would know at its next run, up to six hours later.
2. When the unreadable file is infra health's own state, only the scheduler
   can tell (spec 178 point 6), so the scheduler's channel has to exist in
   any case. One channel for every such file is simpler than two.
3. The repair of each file is fixed text that needs no judgement, which is
   work for code, not for a model.
4. A new action by which an agent writes to the maintainer's chat is a wider
   change (a new entry in `agents/actions.yaml` with its level and checks),
   and the fault it would report can stop the agent that would report it.

It follows spec 064 AC-2, which already sends what the infra agent cannot
raise as a notification with `gate: "infra"`. Nothing here is a product
decision or a large technical decision: no file format, writer or reader
changes, and the change is internal to the scheduler and one agent prompt.

*(agent's call)* A notification that could not be sent is tried again on
later ticks (AC-3), where spec 178 AC-7 tried once per episode. The
notification is now the only way the repair reaches the maintainer, and the
likeliest cause of a torn state file, a full state volume, also makes the
notifier's own writes fail.

## 2. Out of scope

- Repairing any file by the scheduler or by a command: the repairs stay by
  hand. Making `aws/cost.json` read as missing, as spec 328 did for the disk
  report, is a change to what the cap check reads and is not made here.
- `disk-sweep.json`: the sweep replaces it (spec 328). Its entry in
  `unreadable_files` stays a finding as spec 328 AC-5 has it.
- `aws/notices.json` and every other whole-file JSON state file that the
  infra health input does not list in `unreadable_files` (claims,
  parameters, the quota book): unchanged.
- The infra health input and its schema, `unreadable_files` included:
  unchanged. The `state-file-unreadable` records that
  `buildInfraHealthInput` and the sweep write: unchanged.
- The findings filer's prompt and outcomes, and `agents/actions.yaml`: no
  new outcome and no new action.
- How the tick's scans skip an unreadable agent state file, and the
  `state-file-unreadable` record of spec 178 AC-3: unchanged.
- `docs/charter.md`; `docs/delivery-system-design.md` beyond its
  `## Children` section.

## 3. Acceptance criteria

"Given" states use temporary state directories written by the tests, as the
tests of spec 178 do. *An unreadable file* is spec 132's: a file that exists
and that `readJsonFile` rejects with a `StateFileError`. *Unchanged* means
the file's bytes and modification time are the same after as before. *The
label of a file* is `state-file:` followed by the file's path relative to
the state root with `/` separators, for example
`state-file:agents/findings-filer.json` and `state-file:aws/ledger.json`.
*The notification of a file* is `{ issue: 0, gate: "infra", label, text }`
with that label and the text of AC-4.

- AC-1. **Every unreadable agent state file is a notification.** Given a
  scheduler whose registry holds two standing agents, neither with `input`
  `infra-health-input`, the state file of one of them 64 NUL bytes, when
  three ticks run, then the notifier received exactly one notification, the
  notification of that file. Given the same with the unreadable file that
  of the agent whose `input` is `infra-health-input`, then the same holds
  with that file's label: the label `agent-state` is no longer used. Given
  two agents' state files unreadable, when one tick runs, then the notifier
  received two notifications, one per file, with different labels. Given an
  unreadable file under `agents/` whose name no registered agent has (found
  by the prune scan, spec 178 AC-1), then it is notified in the same way,
  with the text AC-4 gives for it. The skip, the unchanged file and the one
  `state-file-unreadable` record per episode of spec 178 AC-2 and AC-3 hold
  as before.
- AC-2. **The tick reads the AWS ledger and cost record and reports them.**
  Given a scheduler with an AWS context whose `config` is set (the condition
  under which the infra health input reads the two files), when a tick
  reaches its AWS step, then before `awsTick` it reads `aws/ledger.json`
  through `readLedger` and `aws/cost.json` through `readCost`, each with its
  own catch: a `StateFileError` is reported and any other error is thrown
  into the step's existing catch. For each file found unreadable the tick
  writes one service-log record `{ kind: "state-file-unreadable", file,
  error }` (`file` the path, `error` the error's message, no `agent`) and
  sends the notification of that file, once per episode (AC-3). The file is
  unchanged. `awsTick` then runs as today (where it reads an unreadable
  file it still fails into the tick's errors with its `aws: ` entry), and
  the tick goes on. Given `aws/ledger.json` of 64 NUL
  bytes and `aws/cost.json` empty, when three ticks run, then the service
  log holds exactly two such records without an `agent` key, the ledger's
  first, and the notifier received exactly two notifications, the ledger's
  first. With no AWS context, or one without `config`, the tick reads
  neither file and reports nothing for them.
- AC-3. **One notification per episode, sent again when it failed, re-armed
  on repair.** An episode of a file begins when a tick's read of it (the
  agent scans of spec 178, the reads of AC-2) first throws a
  `StateFileError`, or throws one with another message than the one
  remembered, and ends when a tick's same read no longer throws one (the
  file reads, or is missing). The memory is in the scheduler object, as
  spec 178 AC-3 has it, so a restart begins the episode again.
  - Given a file unreadable over three ticks, then one record is written
    and `notify` is called once for it.
  - Given a notifier whose first `notify` call rejects and whose later
    calls resolve, when three ticks run, then no tick fails for it, the
    service log holds exactly one `error` record for the failure (its
    `error` begins `notify state file: `), `notify` was called exactly
    twice for the file, and the service log still holds one
    `state-file-unreadable` record for it. A notifier whose every call
    rejects is called for the file in every tick, and the `error` record
    is written for the first failure of the episode only.
  - Given a file that was unreadable and notified, when it is then
    rewritten readable (or removed) and a tick runs, then the tick calls
    `notifier.clear?.({ issue: 0, gate: "infra", label })` with the file's
    label once, so that the rate limiter sends the next episode's notice at
    once (spec 102 AC-6). A `clear` that rejects is written as an `error`
    record and fails nothing. When the file is then made unreadable again
    and a tick runs, a second record is written and `notify` is called
    again.
  - The end of one file's episode ends no other file's: after a tick in
    which an agent's file is repaired while `aws/ledger.json` stays
    unreadable, the next tick neither writes a record nor calls `notify`
    for the ledger.
- AC-4. **The text names the file, the error, what stops and the repair.**
  Every text holds the file's path and the `StateFileError`'s message, and
  then, by file:
  - a registered agent's state file: that the agent is not launched and its
    events are dropped until the file is repaired; the repair of spec 178
    AC-6 (by hand, as a valid agent state with `paused` and `paused_by` as
    the maintainer last set them, taken from the action log's last
    `pause_agent` or `resume_agent` for that agent and unpaused when there
    is none, `next_run` the time of the repair, `pending_events` empty,
    `failures` 0 and `last_run` null); and that the file is not to be
    removed, because the next tick would recreate it unpaused;
  - a file under `agents/` whose name no registered agent has: that no
    registered agent has that name, so nothing waits on it, and that the
    repair is to remove the file by hand;
  - `aws/ledger.json`: that the AWS step of every tick and every
    reservation request fail on it until it is repaired; that it is never
    to be removed, because it holds the open reservations the cap check
    counts; and that it is restored by hand from the account's resources;
  - `aws/cost.json`: that the AWS step of every tick and every reservation
    request fail on it until it is removed; and that the repair is to
    remove it by hand, after which the next cost pull writes a new one.

  A test asserts, for each of the four, the path, the message and the words
  that carry each part (for the registered agent's file at least the parts
  the test of spec 178 AC-7 asserts today, and `events`).
- AC-5. **Infra health files no finding for these files.** In
  `agents/standing/infra-health.md` the limit that begins "Each entry of
  `unreadable_files` is a finding" is replaced by the limit below (line
  breaks free; the sentence on `disk-sweep.json` is spec 328 AC-5's,
  unchanged). The paragraph above the limits that describes
  `unreadable_files`, every other limit and the front matter are unchanged,
  and the registry still loads the definition (spec 041).

  > - An entry of `unreadable_files` for `aws/cost.json`, `aws/ledger.json`
  >   or an agent's state file, `agents/<name>.json`, is no finding and
  >   asks you for no repair. Only the maintainer can repair it, on the
  >   host, and the scheduler's own tick has sent the maintainer the repair
  >   (a notification of the `infra` gate, once per episode). Name each
  >   such file and its error in the summary, with what waits on it: the
  >   scheduler's AWS step and every reservation request fail on
  >   `aws/cost.json` or `aws/ledger.json`; the agent of an agent's state
  >   file is skipped (not launched, its events dropped). Any other entry
  >   of `unreadable_files` is a finding, one per file per run, with `what`
  >   "unreadable state file <file>" (the path relative to the state root),
  >   the error as `evidence` and `noticed_how` "infra health input". The
  >   scheduler treats an unreadable `disk-sweep.json` as missing: it keeps
  >   sweeping and alarming and replaces the file on a successful write, so
  >   removing it by hand is not the normal repair for corrupt content; if
  >   the file is still unreadable in a later run, investigate a continuing
  >   read or write failure. A `state-file-unreadable` record in the
  >   service log for a file absent from this build's `unreadable_files` is
  >   a file already repaired and is no finding.

  The prompt then holds none of these: "Each entry of `unreadable_files` is
  a finding", "`aws/cost.json` is removed by hand", "`aws/ledger.json` is
  never removed", "it is restored by hand", "never removed while the agent
  is registered".
- AC-6. Amended by [573-unreadable-aws-notices-read-as-missing](../573-unreadable-aws-notices-read-as-missing/spec.md) AC-2: an unreadable `aws/notices.json` is read as missing and replaced by the next ordinary write of the notices. **Nothing else changes.** `buildInfraHealthInput` returns the same
  input for the same state as before and
  `schemas/scheduler/infra-health-input.json`,
  `agents/standing/findings-filer.md` and `agents/actions.yaml` are
  unchanged. No code writes, renames or removes a state file it found
  unreadable.

## 4. Interfaces and files

- `tools/scheduler/src/service/loop.ts`: `#reportUnreadable` notifies for
  every unreadable agent state file with the file's label (AC-1); the AWS
  step reads the AWS ledger and cost record before `awsTick` and reports
  them (AC-2); the episode memory holds, per file, the error message and
  whether its notification was sent, the end of an agent file's episode
  leaves the AWS files' episodes alone, and a repaired file's label is
  cleared (AC-3).
- `tools/scheduler/src/service/state-file-notice.ts` (new, optional): the
  label, the four texts (AC-4) and the episode memory, when the
  implementation keeps them out of the tick's file so that a test can drive
  them without a whole scheduler.
- `agents/standing/infra-health.md`: the limit of AC-5.
- Tests:
  - `tools/scheduler/test/agent-state-unreadable.test.ts`: the case of spec
    178 AC-3 asserts today that a torn file of `findings-filer` sends no
    notification, the first case of AC-7 asserts the label `agent-state`,
    and the second that a failed notification is not retried; they change
    to AC-1 and AC-3. The cases for two files, an unregistered name and the
    cleared label are added here or in the new file.
  - `tools/scheduler/test/state-file-notice.test.ts` (new): AC-2 with an AWS
    context, the cases of AC-3 that concern the AWS files, and the texts of
    AC-4.
  - `tools/scheduler/test/infra-health-input.test.ts`: the test "the
    checked-in infra health agent loads with its limits" loses the words of
    AC-5's absent list from its list of words, and the test titled for spec
    328 AC-5 keeps the disk report's sentence and the last sentence,
    drops the five sentences AC-5 removes, and asserts the new limit's
    sentences and the absent list (AC-5).
- Marks, written by this spec's PR:
  `specs/132-unreadable-state-file-is-named-and-reported/spec.md` AC-5;
  `specs/178-unreadable-agent-state-skips-the-agent/spec.md` section 1
  "The fix", AC-6 and AC-7;
  `specs/328-unreadable-disk-sweep-report-is-rebuilt/spec.md` AC-5.
- The parent design's Children section lists this spec (this spec's PR).

The searches for the tests that pin the change (the numbers of specs 132,
178 and 328 and their criteria, the label `agent-state`, the kind
`state-file-unreadable`, `unreadable_files`, the prompt's sentences, and the
names of the changed files, over the test files of the whole repository)
found the three test files above. The other hits need no change: the tests
of the infra health input and of a standing run over an unreadable file
assert the input, which is unchanged, and the sweep's and the tick's tests
of an unreadable disk report assert the sweep's own record.

The scheduler's sources and tests and the agent definitions are sensitive
paths; the security review applies to the implementation PR (spec 006 AC-9).
The change adds reads of two state files to the tick, sends notifications
through the existing notifier and gate, and removes repair rules from one
agent prompt. It changes nothing in the sensitive-path list, the security
review's criteria or instructions, what routes a sensitive diff to the
security review, that both reviews must approve, or that a sensitive path
must be listed in the spec. It writes no state file, gives no agent a new
action, and its notifications carry paths under the scheduler's state root
and error messages only, which the service log already carries.

## 5. Verification

- `pnpm test` from the repository root passes, including the design-tree
  check for this spec's `Parent:` line and its Children entry. CI's required
  `test` check carries it.
- AC-1, AC-3: tick cases in `agent-state-unreadable.test.ts`, built as that
  file's existing cases are, with a recording notifier (its `notify` and
  `clear` calls) and the service log.
- AC-2, AC-3, AC-4: the cases of `state-file-notice.test.ts`, over a
  temporary state root with the AWS files written by the test; the tick
  case uses an AWS context with a `config`, as the AWS cases of the
  existing tick tests do.
- AC-5: the two tests of `infra-health-input.test.ts` read
  `agents/standing/infra-health.md`, collapse its whitespace and assert the
  sentences present and absent; the registry test loads the definition.
- AC-6: the existing tests of the infra health input and its schema pass
  unchanged. The review checks on the list of changed files it is handed
  that the schema, the filer's prompt and `agents/actions.yaml` are not in
  it, and by reading the diff that no added code writes or removes a file
  it found unreadable.
- The review judges by reading that before this change the tick notified
  only for the agent whose `input` is `infra-health-input`, so that AC-1's
  first case could not pass on `main`; no criterion rests on a reported
  command for it.

## 6. Open decisions

None.
