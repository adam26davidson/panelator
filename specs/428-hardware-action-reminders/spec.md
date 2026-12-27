# 428. Reminders of outstanding hardware actions, sent to the maintainer alone

Status: written 2026-12-24 from the hardware-lifecycle design for issue #1198
(its planned child `hardware-action-reminders`). Amends
[spec 427](../427-hardware-order-register/spec.md) AC-8 and AC-13, which carry
its marks; spec 427 is built.
Class: tooling. Domain: automation.
Parent: docs/designs/hardware-lifecycle.md
Derives from: [hardware lifecycle](../../docs/designs/hardware-lifecycle.md)
sections 1 (who needs to act next and when; the existing scheduler and
notifications), 2 (freshness, clock skew, older observations arriving late), 3
(responsible party, next action, due date and resolution; a replacement
inherits nothing; a reminder is not permission to act), 4 (what may leave the
register; no supplier message) and 5 (retiring a manual timer);
[spec 425](../425-hardware-evidence-summary/spec.md) (the summary, its lists
and its version rule);
[spec 427](../427-hardware-order-register/spec.md) (the register, its
projection and version 2 of the summary);
[spec 102](../102-scheduler-alerts-reach-telegram/spec.md) (the notifier, its window and
`clear`).

## 1. Goal

The private register may already hold an action with an owner and a `due_on`
(spec 427), and nothing reads the day: the maintainer keeps their own timers.
This spec has the scheduler remind the maintainer, through the notifier it
already has, of the hardware actions that are due, of holds and of placement
reviews that wait, and of nothing else.

- **A due day with a rule.** A `due_on` is a calendar day. It is reached at a
  configured hour in a configured zone, and from then the action is `today`
  and later `overdue`. Only the maintainer's edit of the register resolves or
  postpones an action.
- **Version 3 of the summary.** An action gains its due state, how many days
  it is overdue, whether it names the current attempt, and whether the
  maintainer keeps their own timer for it. No date and no identifier leaves
  the register.
- **A plan made beside the summary.** A command of the hardware-check package
  reads the register, makes the summary and prints a bounded plan: which
  groups of actions are outstanding, with counts, and the full text of the
  reminder, built from fixed words.
- **The scheduler sends, and only to the maintainer.** A step of the
  scheduler's tick runs the command as a child, fences its output and hands
  the text to the existing notifier. One reminder a day while work is
  outstanding, another at once when new work appears, none after a restart or
  a retry, and a notice when the reminders start or cannot run.
- **Never more than a reminder.** Nothing here writes the register, contacts
  a manufacturer or a shipper, opens a network connection for the register,
  or records an approval. Every reminder says so.

## 2. Out of scope

- Any message to a manufacturer, a shipper or another outside party, a
  payment, an order, an approval and any change to a gate of
  hardware/status.yaml (design sections 3 and 4). The owner `manufacturer`
  names who is waited on, never an addressee.
- Writing, reformatting or migrating the register, and resolving, postponing
  or acknowledging an action from a chat reply or a button. The maintainer
  edits the file.
- The maintainer's own timers. Nothing here reads, creates or removes one;
  AC-14 gives the mark that keeps the two from alerting twice and the notice
  that says the reminders are on.
- A reminder derived from a manufacturer's state word (`review`,
  `awaiting-review`, `in-production`), from stale observations alone, from a
  gate or from a unit count. *(agent's call)* Those words say what the
  manufacturer is doing, not that the maintainer must act; a pending
  placement review is an open action of category `placement-review`, which
  the maintainer writes when the review is theirs.
- Version 1 and version 2 of the summary, `summarize`, `summarizeV2`,
  `readSummary`, `readSummaryV2`, `projectRegister`, the two commands of spec
  427 and the rig paragraph of spec 426: all stay as they are, to the byte.
- The console (`hardware-delivery-console`), which reads version 3, and
  comparing supplier exports (`hardware-supplier-reconciliation`).
- The notifier, its windows and its list of lasting gates (spec 102), the
  Telegram channel and the events it records: the step calls `notify` and
  `clear` and changes none of them.

## 3. Acceptance criteria

The names used here are those of section 4. "The rule" is a `DueRule`; "the
reminder day" is `reminderDay(now, rule)`; "the plan" is what `planReminders`
returns; "the step" is `hardwareReminders`. Every test passes its own clock,
builds its register in a temporary directory it removes, and reads neither
the system clock nor the home directory nor an environment variable.

AC-1. **The due rule and the reminder day.** A `DueRule` is `{ zone, hour }`:
`zone` an IANA time zone name that `Intl.DateTimeFormat` accepts, `hour` an
integer from 0 to 23. `reminderDay(now, rule)` reads the wall-clock date and
hour of `now` in `zone` and returns that date, as `YYYY-MM-DD`, when the hour
is `rule.hour` or later, and the date before it otherwise. So a day's
reminders begin at `hour` local time, also across a change to or from summer
time. It throws a `RangeError` for an invalid `now`, zone or hour and reads no
clock. The tests hold, for `Europe/Berlin` and hour 9: 07:59 UTC and 08:00 UTC
of a winter day give the day before and the day; the same in summer at 06:59
UTC and 07:00 UTC; the two days of a clock change each give one reminder day
and none twice; `UTC` and `Pacific/Auckland` give different days for one
instant; and the result is the same under two faked system times.

AC-2. **What is read of an action.** `projectRegisterV3(register, record,
now, rule)` returns what `projectRegister` returns for the same register,
record and `now`, except that `order.issues` gains the issues named below
and each entry of `actions` is
`{ category, owner, state, due, overdue_days, attempt, reminder }` and the
entries are ordered as below. `category`, `owner` and `state` are handed on
as before. From the same register entry it reads three more keys and no
other:
- `due_on`. For an action whose `state` is not the word `resolved`: absent or
  `null` gives `due` `none`; a string of the form `YYYY-MM-DD` naming a real
  date gives `scheduled` when it is after the reminder day, `today` when it
  is the reminder day and `overdue` when it is before it; anything else (an
  instant, a number, free text, an impossible date) gives `unreadable`, with
  a `time-malformed` issue. `overdue_days` is the number of calendar days
  from the due day to the reminder day, 99 for more, when `due` is `overdue`,
  and `null` otherwise. For a resolved action `due` is `none` and
  `overdue_days` is `null`, whatever its `due_on`.
- `attempt`. Absent gives `none`; the `id` of the current attempt (spec 427
  AC-3) gives `current`; the `id` of another kept attempt gives `earlier`;
  anything else gives `unknown`, with `unrecognized-value`.
- `reminder`. Absent or the word `automatic` gives `automatic`; the word
  `manual` gives `manual`; anything else gives `automatic`, with
  `unrecognized-value`: an unreadable mark never silences a reminder.

The entries are listed with those not resolved first, by `due` in the order
`unreadable`, `overdue` (more days first), `today`, `none`, `scheduled`, then
the resolved ones, and in the register's order within each, so that the
summary's limit of 16 drops a resolved or a scheduled action before a due one.
`projectRegister` itself returns what it did. The register stays version 1:
the three keys were unread before, and spec 427 AC-2's rule gives a newly read
key no new version. `order.issues` is the one other difference from
`projectRegister`: it gains a `time-malformed` issue for each unreadable
`due_on` and an `unrecognized-value` issue for each replaced `attempt` or
`reminder`. A test holds that a register whose actions carry a canary
in `due_on`, `attempt` and `reminder` projects no canary.

AC-3. **Owner, due time and resolution.** These hold in the plan, the texts
and the guide, and each has a test:
- *Owner.* The owner is the party whose move the action is. Every reminder
  goes to the maintainer whoever the owner is. For `manufacturer` and
  `shipper` the due day is the day by which the maintainer wants to have
  heard, and the reminder says the checking is the maintainer's; for
  `unknown` it says the owner is not recorded.
- *Due time.* An action is due from the hour of the rule on its due day, in
  the rule's zone, and stays due on every later day until it is resolved or
  its `due_on` is changed. A later `due_on` postpones it; that is the only
  way to quiet a reminder without ending it.
- *Resolution.* An action is resolved only by the word `resolved` as its
  `state` in the register. A missing or unreadable state is open (spec 425
  AC-10). No observation, receipt, gate, replacement, reminder, reply or
  lapse of time resolves an action, and no tool of this spec writes the
  register. A resolved action is never reminded, whatever its due day; one
  set back to `open` is new work (AC-12). Removing an entry ends its
  reminder; that too is the maintainer's edit.

AC-4. **Version 3 of the summary.** `summarizeV3(input)` takes what
`summarizeV2` takes and returns a summary with the same eleven keys and
`version` `3`. For the same `now`, `record` and `host_observations`, and a
register whose `units` and `order` are those of the version 2 projection, every
key but `version`, `actions` and `issues` is deeply equal to `summarizeV2`'s.
An available `actions` section has `entries` and `truncated` as in spec 425
AC-10, each entry holding exactly the seven keys of AC-2: `due` from
`DUE_STATES`, an unlisted or absent one becoming `unreadable` (never `none`);
`overdue_days` an integer from 1 to 99 when `due` is `overdue`, anything else
there becoming `null`, and `null` for every other `due`; `attempt` from
`ACTION_ATTEMPTS`, else `unknown`; `reminder` from `REMINDER_MODES`, else
`automatic`; each replaced value counting an `unrecognized-value` issue.
`readSummaryV3` is to version 3 what `readSummaryV2` is to version 2:
`ok` only for the exact shape, `unsupported-version` for the right `schema`
with another `version` (`1` and `2` included), never throwing, stripping or
repairing. `readSummary` and `readSummaryV2` refuse version 3 as
`unsupported-version`. `readSummaryV3(summarizeV3(x))` is `ok` for every
fixture of these tests, also after a JSON round trip, and the summary of a
register of `MAX_REGISTER_BYTES` built of thousands of dated actions is at
most `MAX_SUMMARY_BYTES` bytes.

AC-5. **Replacements.** Given a register in which attempt `a` is on hold
with an open, due `placement-review` action and a resolved `hold` action that
both name it, and attempt `b` replaces `a` with no entries of its own, then:
the two actions have `attempt` `earlier`; the open one is still reminded, its
line saying it is for an earlier attempt; no line and no mark says anything
of `b` is reviewed, held or resolved; and the plan has no `unowned-hold`
mark, since `b`'s disposition is `unknown`. Given then an open action that
names `b`, it is `current` and counted under its own mark, apart from the
`earlier` one of the same category and owner. An action naming an attempt the
register does not hold is reminded as `unknown` and never dropped.

AC-6. **The plan.** `planReminders(summary, day)` takes a value
`readSummaryV3` accepts and returns a `ReminderPlan`. When the summary's
`actions` section is unavailable, `status` is `unavailable` with that
section's reason, `marks` is empty, every count is 0 and both texts are
`null`. Otherwise `status` is `ok`, `reason` is `null`, and among the entries
whose `state` is `open`:
- an entry with `reminder` `manual` is *manual*, whatever its due state;
- an automatic entry is *reminded* when its `due` is `today`, `overdue` or
  `unreadable`, or when its `due` is `none` and its category is one of
  `LASTING_CATEGORIES` (`hold`, `placement-review`): a hold or a waiting
  review with no day is outstanding every day until it gets a day or ends;
- an automatic entry with `due` `scheduled` is *scheduled*;
- every other automatic entry is *undated* and is never reminded.

`counts` holds `open`, `reminded`, `manual`, `scheduled` and `undated`.
`marks` holds, for each group of reminded entries with the same category,
owner and attempt, `{ key: "<category>/<owner>/<attempt>", count }`, and the
one mark `{ key: "unowned-hold", count: 1 }` when the `order` section is
available, its `current` is not `null`, `current.disposition` is `on-hold`,
the actions section is not truncated and no open entry has `attempt`
`current`. Marks are sorted by key. `day` is the `day` passed. The function
reads no clock, imports nothing but the summary module and never throws for
an accepted summary. A test holds each class with both sides of each rule,
the unowned hold with and without an open action of the current attempt, and
that a `scheduled` hold is not reminded.

AC-7. **The texts.** `actions_text` is `null` when `marks` is empty, and
otherwise these lines, joined by line feeds:
1. `ACTIONS_LEAD`;
2. one line per reminded entry, in the summary's order:
   `- <category>, <owner words>, <due words><attempt words>`, with the owner
   words `yours`, `waiting on the manufacturer (yours to check)`, `waiting on
   the shipper (yours to check)` and `owner not recorded`; the due words `due
   today`, `overdue by 1 day`, `overdue by <n> days`, `overdue by 99 days or
   more`, `overdue`, `due day not readable` and `no due day`; and the attempt
   words, empty for `current` and `none`, `, for an earlier attempt` and
   `, for an attempt the register does not name`;
3. `UNOWNED_HOLD_LINE`, with that mark;
4. `More actions are open than this message lists.`, when the section is
   truncated;
5. `<n> more left to your own timers (reminder: manual).`, when the manual
   count is not 0;
6. `The register's last observation of the current attempt is <n> days old.`,
   when `order.current` has `freshness` `stale`, with its `age_days`;
7. `ACTIONS_CLOSE`.

`on_text` is, for every `ok` plan, `ON_LEAD`, then `Open actions: <n>.
Reminded now: <n>. Scheduled for a later day: <n>. Left to your own timers:
<n>. Without a due day and never reminded: <n>.` from the counts, line 4
above when it applies, and `ON_CLOSE`. Each text is at most
`MAX_REMINDER_TEXT` (4096) characters and holds only the characters of
`REMINDER_TEXT_PATTERN`. No text is shortened: the bound is above the
longest text these rules make. The summary lists at most 16 entries, the
longest line 2 is 144 characters (`engineering-report-review`, the
manufacturer, 99 days or more, an attempt the register does not name), and
16 such lines with every other line of the list come to fewer than 3000
characters. The tests hold the exact text of a plan with one entry of each
owner and each due state, and of the plan of AC-5; and that the plan of a
truncated summary of 16 such longest entries with a stale order has texts
within the bound and is at most `MAX_PLAN_BYTES` bytes. The scheduler's
test holds that `acceptPlan` accepts an output whose `actions_text` is the
lead, 16 lines of 144 characters and every other line of the list, written
out in that test, which imports nothing of the hardware-check package.

AC-8. Amended by [565-reminder-projection-dates](../565-reminder-projection-dates/spec.md) AC-1: the rule against a date other than the plan's `day` holds for the plan and the command's two streams, while the summary's register sections carry no date and the version 3 projection carries none but `order.current.observed_on`. **Sensitive input.** Given the fictional registers of spec 427 AC-14,
with its canaries also as every action's `due_on`, `attempt`, `reminder`,
`next`, `resolution` and `id`, as extra keys of an action and in the
directory's name, when the version 3 projection, the summary, the plan and
the command's two streams are serialised, then none contains a canary, a
date other than the plan's `day`, or a key of the register. The same holds
for a register that is not valid YAML, of another schema or version, missing
or unreadable. The serialised plan is at most `MAX_PLAN_BYTES` (16384) bytes
for a register of `MAX_REGISTER_BYTES`.

AC-9. **The command.** `runActionReminders(argv, io)` with `--register <dir>`,
`--zone <zone>` and `--hour <hour>` loads the public record of its own
repository and the register of that directory, makes the version 3 projection
with the rule and `io.now()`, the summary and the plan for the reminder day,
writes the plan as one line of JSON and a line feed through `io.out` and
returns 0. It returns 0 also when the register is missing, unreadable or
malformed: the plan then says `unavailable` with the reason. It returns 2,
with one fixed message through `io.err`, for an unknown flag, a missing
value, a missing flag, a zone or hour AC-1 refuses and a directory inside
the command's own repository, and 1 with another fixed message for any other
failure. No message carries a path, a zone, a file name or an exception's
text. There is no default directory, zone or hour. It writes no file. The
module calls `runActionReminders` with the process's arguments and streams
only when it is the process's entry module.

AC-10. **The scheduler's reader.** Given a configured block (AC-15), when the
step runs, then it starts `node tools/hardware-check/src/action-reminders.ts`
of the scheduler's own checkout (`repoDir`), never of an issue's worktree,
with the three flags from the configuration. The child gets no environment
but `PATH` and `HOME`, at most `REMINDER_TIMEOUT_MS` (10000) to finish, and
at most `MAX_PLAN_BYTES` of its output are read. `acceptPlan(output)` returns
the plan only when the output is one line of JSON of at most `MAX_PLAN_BYTES`
bytes with exactly the keys of `ReminderPlan`, the schema and version of
section 4, a `day` naming a real date, a `status` and `reason` of the lists,
at most `MAX_MARKS` (40) marks whose keys match `MARK_PATTERN` and are
distinct and whose counts are integers from 1 to 99, five counts that are
integers from 0 to 99, and texts that are `null` or strings of at most
`MAX_REMINDER_TEXT` characters matching `REMINDER_TEXT_PATTERN`; `null`
otherwise. A child that cannot be started, exceeds the time, exits non-zero
or prints what is refused is a failed read with the reason `reader-failed`.
The step then logs `hardware-reminders-failed` with one of `spawn-failed`,
`timeout`, `exit-nonzero` and `output-refused`, and nothing the child
printed. The step runs at the first tick after a start and then at most once
every `REMINDER_INTERVAL_MS` (600000). It never throws and never rejects: a
tick, a chain and a stage are the same with it and without it.

AC-11. **One reminder a day, across restarts and retries.** The step keeps
its state in the file `hardware/reminders.json` of the state directory,
written atomically. Given an accepted `ok` plan with marks, when its `day` is
not the state's `actions_sent_day`, then the step calls `notify` once with
`{ issue: 0, gate: "hardware", label: "actions", text: actions_text }` and,
when the call resolves, whatever channel it names (`suppressed` and `queued`
included), writes `actions_sent_day` as the plan's `day`. When the call
rejects, the state keeps its earlier `actions_sent_day` and the next run
tries again. The tests, with a faked clock, a recording sink behind the real
`rateLimited` and a faked child, hold:
- two hundred runs through one reminder day send one reminder;
- a new step object over the same state directory (a restart) on the same
  day sends none;
- a run stopped between the send and the write of `actions_sent_day` (the
  state holding the marks and no sent day), with the limiter's file kept,
  sends none within the limiter's window;
- a sink that rejects once is sent to again on the next run, once;
- an unchanged plan on the next reminder day sends one reminder, and on a
  day reached while the scheduler was stopped, one and not one per missed
  day;
- a plan without marks sends nothing on any day.

AC-12. **New work re-arms.** Given an accepted `ok` plan, then *new work* is
a mark whose count is greater than the count the state holds for its key (0
for a key it does not hold). With new work the step calls
`clear({ issue: 0, gate: "hardware", label: "actions" })`, writes the plan's
marks with `actions_sent_day` `null`, and then sends as AC-11 says, so the
reminder goes out at once and the window starts again. Without new work it
writes the plan's marks and clears nothing; a plan whose marks became empty
calls `clear` once. The state's marks are the last accepted `ok` plan's,
whether or not anything was sent. The tests hold that each of these is new
work, calls `clear` and sends one more reminder on a day that already had
one: an action
reaching its due day; a second action in a group; an action set back from
`resolved` to `open`; a `reminder: manual` mark removed from a due action; a
due action that now names the replacing attempt; a hold that loses its last
open action. And that none of these is: the same plan again; a restart; the
order of the marks; a group's count falling; an action going from `today` to
`overdue`; a failed read followed by the same plan; one action resolved while
another in a different group stays. None of these calls `clear` or sends a
second reminder on its day.

AC-13. **Unavailable, stale and late.** A read *fails* when the plan is
`unavailable`, when the reader failed (AC-10), or when an accepted plan's
`day` is before the state's `day` (reason `clock`: the host's clock moved
back, or an older plan arrived late). A failed read changes neither the
state's marks nor its `actions_sent_day`, sends no reminder of actions and
clears nothing: a missing source is never read as no work. The step records
`failing_since` at the first failure of a run of failures. When reads have
failed for at least `UNAVAILABLE_AFTER_MS` (3600000) since `failing_since`,
and either no notice of this run of failures was sent or at least
`UNAVAILABLE_REPEAT_MS` (86400000) have passed since the last one, it calls `notify` with
`{ issue: 0, gate: "hardware", label: "reminders-unavailable" }` and the
text of `UNAVAILABLE_TEXTS` for the reason, records the time, and calls
`clear` for the label `reminders-on`, so that the notice of a later start
is not held back. One case is
silent: while the state has never held a successful read and the reason is
`source-missing`, the reminders have not started, nothing is sent and the
state is not written. The next successful read ends the run of failures; if
a notice of it had been sent, the step clears that label and sends the
notice of AC-14. A stale order (spec 427 AC-11) is not a failed read: the
due days are the maintainer's own and are reminded as written, with line 6
of AC-7. The tests hold: 59 minutes of failures send nothing and one more
minute sends one notice; 24 hours 59 minutes of failures send one and 25
hours send two (the first notice at one hour, the second 24 hours after
it); marks held before a failure and found again after it send no new reminder that day; a plan dated
the day before the state's sends no reminder and, after an hour, the notice
with the `clock` text; and a missing register on a host that never had one
sends nothing for a week.

AC-14. **The start, and the maintainer's own timers.** Given an accepted
`ok` plan while the state has never held a successful read, or after a
notice of AC-13 was sent, then the step calls `notify` with
`{ issue: 0, gate: "hardware", label: "reminders-on", text: on_text }` once,
before any reminder of that run, and then writes `on` to the state; it does
not clear that label itself, so a run stopped between the send and the write
sends no second notice within the limiter's window. Given an action with `reminder: manual`,
then it is never reminded and never dropped: it is counted in the notice and
on line 5 of every reminder sent. So the maintainer retires a timer in this
order, which the guide gives as numbered steps: write the action with its
`due_on` and `reminder: manual` while the timer lives; wait for the notice,
which counts it under "left to your own timers"; then remove the mark and
the timer in one sitting. Removing the mark from a due action is new work
(AC-12), so the first automatic reminder confirms the change. No path of the
step ends reminders without a message: a failing reader is AC-13, an
unreadable mark is automatic (AC-2), an unreadable day is reminded as such
(AC-6), a truncated list says so (AC-7), and removing the configuration is a
reviewed change to agents/scheduler.yaml. A test walks one action from
`manual` through the notice to its first automatic reminder and holds one
message of each kind and no second reminder that day.

AC-15. **The configuration.** `loadConfig` accepts an optional block
`hardware_reminders` with `register_dir` (a non-empty string; a leading `~/`
is the home directory, as for `state_dir`), `zone` (default `UTC`) and
`hour` (default 9). It refuses a block that is not a mapping, a key other
than the three, a missing or empty `register_dir`, a zone
`Intl.DateTimeFormat` refuses and an hour that is not an integer from 0 to
23, each with a message naming `hardware_reminders` and no value. The step is built
only when the block is present and the loop's dependencies hold a child
starter (AC-10): with either missing no child is started and no state is
written. The scheduler's own start-up (`tools/scheduler/bin/scheduler.ts`)
passes the real starter; the shared loop and end-to-end harnesses build their
configuration from the committed agents/scheduler.yaml, pass no starter and so
get no step, which keeps their notifications, state and home directory as
they were.
`agents/scheduler.yaml` gains the block with `register_dir:
~/.local/share/panelator-hardware`, the directory hardware/tracking.md
names, `zone: UTC`, `hour: 9` and a comment that says: the reminders read
`register.yaml` there and nothing else, start when that file first reads,
stay silent on a host without it, and the zone and hour are the
maintainer's to set. *(agent's call)* The block is written with the
documented directory because a host without the register is silent (AC-13),
so enabling it costs nothing where the register is not kept; `UTC` moves the
hour of a reminder and never drops one, and the maintainer's zone is not
recorded anywhere an agent may read.

AC-16. **No contact and no authority.** `tools/hardware-check/src/reminder-plan.ts`
imports nothing but the summary module;
`tools/hardware-check/src/action-reminders.ts` imports nothing but the
package's own modules, `node:path` and `node:url`. A test reads both and
holds those imports, and that neither names `process.env`, `homedir`, a
child process, a socket, `fetch`, `http` or a function that writes, renames or
removes a file. `tools/scheduler/src/hardware/reminders.ts` reaches the
outside only through the three dependencies it is handed (the function that
starts the child, the notifier, the state file's path), which a test holds
by its imports. Every `actions_text` holds `ACTIONS_LEAD`, which says the
message is a reminder only and that it approves nothing, orders nothing and
contacts no one. The step emits no event of its own and files no issue; the
notifier records its `maintainer.contact` event as for every notification.

AC-17. **The guides.** The register section of `hardware/tracking.md` gains
a part on reminders that gives: the three keys of AC-2 with a fictional
example; owner, due time and resolution as AC-3 says them; the four classes
of AC-6 and the unowned hold; that to end a reminder the maintainer resolves
the action and to postpone it writes a later `due_on`; what an action on a
replaced attempt gets (AC-5); the three messages and when each is sent; the
configuration block; the command, with the sentence that it may be run by
hand to see the plan; and the numbered steps of AC-14 for retiring a timer.
Its example comment `only category, owner and state are read` and its part
"What leaves the register" are brought in line: version 3 carries a due
state, a count of days overdue up to 99, the attempt relation and the
reminder mode, and still no date, identifier or free text. The summary
section names version 3, `summarizeV3` and `readSummaryV3`. The
`hardware-check/` entry of `tools/README.md` and the package's `description`
name the reminder plan and its command.

## 4. Interfaces and files

*(agent's call)* The division is that of spec 426: the hardware-check
package owns the summary and every word made from it, so the plan and both
texts are made there; the scheduler owns notifications and knows nothing of
the summary's fields: it starts a child, fences what the child prints by
size, shape and character set, compares counts and calls its notifier. The
child is a process and not an import for spec 426's reason: the scheduler's
checkout follows `main` while the scheduler restarts only for a change under
its own directory or agents/ (spec 345), and a reader that hangs cannot take
the tick with it. The block is `hardware_reminders` and not a key of spec
426's `hardware` block, so neither spec's build waits on the other.

Files the implementation adds or changes:

- `tools/hardware-check/src/evidence-summary.ts`: the exports below. Its
  existing exports, and what they return, do not change, and it still imports
  nothing.
- `tools/hardware-check/src/order-register.ts`: `DueRule`, `reminderDay` and
  `projectRegisterV3`. `projectRegister`, `parseRegister` and `loadRegister`
  return what they did, and the module's imports do not change.
- `tools/hardware-check/src/reminder-plan.ts` (new): `planReminders` and the
  constants of AC-6 and AC-7.
- `tools/hardware-check/src/action-reminders.ts` (new): `runActionReminders`
  (AC-9).
- `tools/hardware-check/test/evidence-summary-v3.test.ts`,
  `tools/hardware-check/test/reminder-plan.test.ts` and
  `tools/hardware-check/test/action-reminders.test.ts` (new), with builders
  of fictional registers under `tools/hardware-check/test/fixtures/`.
- `tools/hardware-check/package.json`: the description (AC-17).
- `tools/scheduler/src/hardware/reminders.ts` (new): `acceptPlan`,
  `hardwareReminders` and the constants of AC-10 to AC-14.
- `tools/scheduler/src/config.ts`: the `hardware_reminders` block (AC-15).
- `tools/scheduler/src/state/paths.ts`: the path of the step's state file
  (AC-11).
- `tools/scheduler/src/service/loop.ts`: the step's call in the tick, with
  its interval (AC-10), and the optional dependency that holds the child
  starter; an absent starter means no step, as for `aws` in that file.
- `tools/scheduler/bin/scheduler.ts`: passes the real child starter where it
  builds the loop's dependencies.
- `tools/scheduler/test/hardware-reminders.test.ts` (new): AC-10 to AC-14 and
  the scheduler's part of AC-16.
- `tools/scheduler/test/config.test.ts`: AC-15, and `tools/scheduler/test/`
  for a loop test that a fake dependency set makes the plan name.
- `agents/scheduler.yaml` (AC-15).
- `tools/README.md` and `hardware/tracking.md` (AC-17).

```ts
// tools/hardware-check/src/evidence-summary.ts, added
export const VERSION_3 = 3;
export const DUE_STATES = ["none", "scheduled", "today", "overdue", "unreadable"] as const;
export const ACTION_ATTEMPTS = ["none", "current", "earlier", "unknown"] as const;
export const REMINDER_MODES = ["automatic", "manual"] as const;
export function summarizeV3(input: SummaryInputV2): HardwareEvidenceSummaryV3;
export function readSummaryV3(value: unknown):
  | { ok: true; summary: HardwareEvidenceSummaryV3 }
  | { ok: false; reason: "not-an-object" | "unsupported-version" | "invalid" };

// tools/hardware-check/src/order-register.ts, added
export interface DueRule { zone: string; hour: number }
export function reminderDay(now: Date, rule: DueRule): string;   // YYYY-MM-DD
export function projectRegisterV3(register: RegisterInput, record: RecordInput | undefined, now: Date, rule: DueRule): RegisterInput;

// tools/hardware-check/src/reminder-plan.ts
export const PLAN_SCHEMA = "panelator-hardware-reminder-plan";
export const PLAN_VERSION = 1;
export const MAX_PLAN_BYTES = 16384;
export const MAX_REMINDER_TEXT = 4096;
export const LASTING_CATEGORIES = ["hold", "placement-review"] as const;
export const REMINDER_TEXT_PATTERN = /^[A-Za-z0-9 .,:()'_\n-]*$/;
export const ACTIONS_LEAD = "Hardware actions outstanding. This is a reminder only: it approves nothing, orders nothing and contacts no one.";
export const UNOWNED_HOLD_LINE = "- the current attempt is on hold and no open action is recorded for it";
export const ACTIONS_CLOSE = "To end a reminder, set the action's state to resolved in the private register. To postpone it, write a later due_on.";
export const ON_LEAD = "Hardware reminders are on.";
export const ON_CLOSE = "Retire a timer of your own only for an action counted here as reminded or scheduled.";
export interface ReminderPlan {
  schema: typeof PLAN_SCHEMA;
  version: 1;
  day: string;                                   // the reminder day, from the clock alone
  status: "ok" | "unavailable";
  reason: null | "no-producer" | "source-missing" | "source-unreadable" | "source-malformed";
  marks: { key: string; count: number }[];
  counts: { open: number; reminded: number; manual: number; scheduled: number; undated: number };
  actions_text: string | null;
  on_text: string | null;
}
export function planReminders(summary: HardwareEvidenceSummaryV3, day: string): ReminderPlan;

// tools/hardware-check/src/action-reminders.ts
export function runActionReminders(argv: string[], io: CommandIo): number;   // CommandIo of spec 427

// tools/scheduler/src/hardware/reminders.ts
export const MARK_PATTERN = /^[a-z][a-z-]{0,39}(\/[a-z][a-z-]{0,39}){0,2}$/;
export const UNAVAILABLE_TEXTS: Record<"no-producer" | "source-missing" | "source-unreadable" | "source-malformed" | "reader-failed" | "clock", string>;
export function acceptPlan(output: string): AcceptedPlan | null;
export function hardwareReminders(deps: HardwareRemindersDeps): Promise<void>;
```

`HardwareEvidenceSummaryV3` is exported and is version 2's type with the
action entry of AC-4. `HardwareRemindersDeps` holds the function that starts
the child, the path of `node`, `repoDir`, the block of AC-15, the state
file's path, the notifier, the clock and the log; its shape and
`AcceptedPlan`'s are the implementation's. The scheduler's module repeats
the plan's schema name, version, bounds and text pattern as its own
constants and imports nothing from the hardware-check package. Each text of
`UNAVAILABLE_TEXTS` is one sentence of the form `Hardware reminders are not
running: <what>. Nothing is reminded until this clears, so keep your own
timers. They resume by themselves and say so.`, where `<what>` is, by
reason: `the register has no reader`, `the register file is missing`, `the
register file cannot be read`, `the register file is not a valid register`,
`the reader failed` and `the host's clock moved back`.

The state file holds `{ version: 1, on, day, marks, actions_sent_day,
failing_since, failing_reason, unavailable_sent_at }`: `on` whether a read
ever succeeded, `day` the latest accepted plan's day, `marks` a mapping of
key to count. A file that is missing, unreadable or of another shape is read
as the state of a first start, with one log line.

Bounds of version 3 beyond those of version 2: `version` is 3, and an action
entry has seven keys.

Sensitive paths: the files above under tools/scheduler/ and agents/ are
sensitive and are listed above by their own path or by the scheduler's
source or test directory. The implementation changes no file under
tools/hil/ or .github/, not AGENTS.md, no top design, no vitest
configuration, not the root package.json and not
tools/scheduler/src/notify/, whose notifier, windows and gate list it uses
as they are.

Tests that pin what changes, found by searching the test files for spec 427
and its AC-8 and AC-13, for `due_on`, for the summary's and the projection's
exports, for the notifier's gate list, for the configuration and for the
guides:

- `tools/scheduler/test/config.test.ts` reads agents/scheduler.yaml and
  gains AC-15.
- tools/scheduler/test/helpers/loop-harness.ts and
  tools/scheduler/test/helpers/e2e-routes.ts load that file and pass a
  temporary `repoDir`. They pass no child starter, so they build no step and
  no test built on them changes; a loop test in hardware-reminders.test.ts
  holds that the harness's configuration with the block gets no step and no
  notification after an hour of fake time. The other tests that load
  agents/scheduler.yaml (among them bin.test.ts for the credential command,
  metrics.test.ts and credentialed-runs.test.ts) run a command that starts
  no loop, and the tests that start the loop of
  tools/scheduler/bin/scheduler.ts write a configuration of their own with
  no block; none needs a change.
- tools/hardware-check/test/order-register.test.ts and
  tools/hardware-check/test/evidence-summary-v2.test.ts pin spec 427 AC-8
  and AC-13 through `projectRegister`, `summarizeV2` and `readSummaryV2`,
  which return what they did; the first also pins the imports of
  order-register.ts, which do not change. Neither needs a change, nor do the
  two test files of spec 425, the register command's and the drill's tests,
  or the scheduler's notifier tests.
- No test asserts the text of hardware/tracking.md or tools/README.md that
  AC-17 changes.

## 5. Design notes (agent's calls)

- **Why no identity for an action.** Telling one action from another across
  runs would take an identifier or a digest of one, and design section 4 and
  spec 427 let neither leave the register. Counts per group are in the
  allowlist. The cost is one case: an action resolved and another of the
  same category, owner and attempt becoming due between two runs ten minutes
  apart is not seen as new work, and is reminded with the next day's
  reminder, whose text would have been the same.
- **Why a due state and a count of days, and what that reveals.** Design
  section 4 lists ages among what the summary may hold, and a reminder's
  purpose is to say that a day was reached. The hour a reminder is sent
  therefore shows that some action was due that day; no date is written in
  the summary, the plan, the state file, a log or a message, and the days
  stop at 99.
- **Why one message for all outstanding work.** A message per action would
  need an identity per action and would arrive as a burst. One identity
  (`0:hardware:actions`) makes the existing limiter the guard against a
  second send after a crash.
- **Why the step keeps the day it sent on, and leaves the lasting gates
  alone.** A lasting gate repeats 24 hours after its last send, which drifts
  from the hour the maintainer chose after any re-arm. The reminder day
  repeats at the rule's hour. The limiter's shorter window still covers the
  one gap, a crash between a send and the state's write.
- **Why the state is written before the send on new work.** `clear`, then
  the marks, then `notify`: a crash after `clear` repeats an idempotent
  call; a crash after the write leaves a send owed that the cleared limiter
  lets through; a crash after the send is held by the limiter. No order
  sends twice within the window or loses the reminder.
- **Why an undated hold is reminded daily.** A hold with no day is the case
  the design names: nothing moves until someone acts, and nothing dates the
  next look. Writing a `due_on` is the maintainer's way to say when to be
  asked again.
- **Why an unowned hold is the one derived reminder.** `on-hold` as the
  current attempt's disposition says nothing proceeds, and with no open
  action for that attempt the register names no next step and no owner
  (design section 1: who needs to act next and when). Any open action for
  the attempt replaces it, so it cannot nag beside a dated plan.
- **Why a first missing register is silent.** A reminder that never ran is
  not disabled by staying off, and a notice on every host without the
  private directory would be noise. Once a read has succeeded, every way of
  stopping is announced.
- **Why actions on a replaced attempt are still reminded.** Dropping them
  would resolve work by inference, which design section 3 leaves to a
  recorded human disposition. The line says which attempt it is for, and the
  maintainer resolves it or writes one for the current attempt.

## 6. Verification

- AC-1 to AC-5 and the summary's part of AC-8 are held by
  `evidence-summary-v3.test.ts`, AC-6, AC-7 and the plan's part of AC-8 by
  `reminder-plan.test.ts`, AC-9 and the hardware-check part of AC-16 by
  `action-reminders.test.ts`, all under tools/hardware-check/test/; AC-10 to
  AC-14 and the scheduler's part of AC-16 by `hardware-reminders.test.ts`
  and AC-15 by `config.test.ts`, under tools/scheduler/test/. All are run by
  `pnpm test` (CI's required `test` check). They use a faked clock, a
  recording notification sink, a faked child and fictional registers in
  temporary directories that they remove; the only real files read are
  hardware/status.yaml, through the command's test, which asserts no value
  of it, and agents/scheduler.yaml, through the configuration's test and
  through the helpers and tests that already load it (section 4). Loading
  the block turns `~/` into a path and opens nothing; no test passes the
  real child starter, so no test starts the reader on the documented
  directory.
- The test files of spec 425 and spec 427 pass unchanged; the review checks
  that the pull request's list of changed files holds none of them.
- The types are checked by `pnpm -F @panelator/hardware-check typecheck` and
  `pnpm -F @panelator/scheduler typecheck`, existing steps of CI's
  `node-e2e` job.
- The review reads `tools/scheduler/src/hardware/reminders.ts` for a
  message, event or log line that carries anything the child printed other
  than the two fenced texts, and the two new hardware-check modules for an
  environment read, a write or a network call (AC-16). It checks the list of
  changed files it is handed against the files section 4 names and against
  the directories that section says stay unchanged.
- AC-17 is checked by the review, by reading the guide, the tools README
  and the package description at the pull request's head, and by checking
  that every example in the guide is fictional.
- The implement stage runs `pnpm test:affected`, which chooses the whole
  suite for this diff (it changes a package.json and files under hardware/
  and agents/), and reports its output in the pull request's description.
  It runs the command against no directory of the maintainer's.

## 7. Open decisions

None.
