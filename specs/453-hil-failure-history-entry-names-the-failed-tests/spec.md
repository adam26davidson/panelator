# 453. The history entry of a failed HIL check names the failed tests first

Status: written 2026-12-25 from the delivery-system design for issue #1255;
specs derived from that design need no maintainer approval (design section 11).
Marks [056-check-failure-history-keeps-the-failing-lines](../056-check-failure-history-keeps-the-failing-lines/spec.md)
AC-2 and AC-3 and [070-test-board](../070-test-board/spec.md) AC-2; both
specs are built.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the rescue runs "with the full history of attempts, results and
review findings"; an abandoned issue carries "the full record");
[056-check-failure-history-keeps-the-failing-lines](../056-check-failure-history-keeps-the-failing-lines/spec.md)
AC-2 and AC-3 (which end of a failed check's excerpt the history keeps);
[070-test-board](../070-test-board/spec.md) AC-2 (the failed-check lines of
a HIL result); [276-hil-degraded-link-is-the-rigs](../276-hil-degraded-link-is-the-rigs/spec.md)
AC-8 (the first line of a `rig` result counted as failed);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-7 (the history gains
an entry on every check failure, capped in length).

## 1. Goal

When the HIL check of a firmware PR fails, the history entry the chain
records begins with the lines that say what failed: one line for each failed
test with its message, and the result's reason when no test repeats it. The
board's console gets the room that is left in the entry. Every later reader
of the history (the plan stage of a re-plan, a fix rescue, the spec stage in
`revise` mode, the abandonment comment and the finding the filer reads) then
sees which test failed, which today none of them can.

### What is wrong today (spec agent's reading of the code, 2026-12-25)

`failureLines` (`tools/scheduler/src/firmware/hil.ts`) builds the
failed-check lines of a HIL result as spec 070 AC-2 asks: one line
`<name>: <message>` per failed test, then the last 200 lines of the result's
`log`, which is the board's console. `boardGate`
(`tools/scheduler/src/firmware/gate.ts`) returns them as the `log` of its
`failed` verdict, and `verifyEvent` (`tools/scheduler/src/chain/driver.ts`)
sends `<check name>\n<those lines>` as the `log` of the `checks` event.

`checkFailureEntry` (`tools/scheduler/src/chain/machine.ts`) then cuts that
text for the history as spec 056 asks of a CI job's log: from the first line
that matches `FAILURE_MARKER`, or, with no such line, the tail. A line
`provision-claim-push: step join: ...` matches no marker, and 200 console
lines are far more than the entry's 4000 characters. So the entry is
`A required check failed:`, the check's name, `[… <n> characters of the
excerpt omitted]` and the end of the console. The lines that name the failed
tests are the first lines of the excerpt, which is the part left out. A
console line that happens to match a marker (one that begins `Error:`, say)
makes it no better: the entry then starts at that line.

The fix stage is not affected: its input is the whole text. Every reader of
the history is. The plan stage of issue #446 was asked to plan so that the
same failure does not happen again, with three such entries, and could not
tell which test had failed; the escalation record of issue #995 holds seven
entries of this shape.

### The fix

The spec-056 rule is right for a CI job's log, where nothing but the text
says where the cause is. For a HIL result the scheduler knows which lines
are the cause, because it wrote them from the result's `tests`. So the gate
hands those lines over beside the log, as the excerpt's *lead*, and the
machine builds the entry around them: the lead first, then the omission
line, then as much of the console's end as fits.

*(agent's call: an explicit `lead` on the event, not a marker prefix such as
`FAIL` on each test line. A prefix would change the fix input's lines for
nothing, would drop the first line of a `rig` result counted as failed
(spec 276 AC-8), which precedes the test lines, and would keep the start of
the 200-line console tail where the end, with the last thing the board
printed, is the more useful part.)*

No ADR: the change is to the shape of one history entry and an optional
field of an in-memory event, reversible in one PR.

## 2. Out of scope

- The fix stage's input: still `A required check failed:\n<log>` with the
  whole log (spec 001 AC-14, spec 056 AC-4). It changes only by the reason
  line of AC-1, in the case AC-1 names.
- The history entry of any failed check that is not a counted HIL failure:
  built as spec 056 AC-2 and AC-3 have it, the marker list included.
- `HISTORY_ENTRY_MAX` (4000) and `HISTORY_MAX_ENTRIES` (20), `clip`, and the
  clip of every other history entry.
- The HIL harness under tools/hil/, the lines its CLI prints, the result's
  schema, `cutLog` and the check run's output: unchanged. The scheduler
  reads the result as it does today.
- Which HIL results count as failed, the re-runs, the comparison with
  `main` and every bound (specs 070, 276, 405, 424 and 440): unchanged. The
  event's `step`, `hilRun`, `hilTests` and `mainHil` keep their values.
- A bound on one test's message. The lead is the harness's own short texts;
  a lead longer than the entry is cut from its end (AC-3) and nothing more
  is done for it.
- Recorded ledgers, escalation records and past comments: entries already
  written are not rewritten.
- The history entry of a failed gate job (spec 244 AC-13), which loses its
  `job <name> failed` line when the job's log holds a marker: not this
  issue.
- No persistent data store is added, moved or reclassified: the entry is
  text inside records that exist.

## 3. Acceptance criteria

"The cap" is `HISTORY_ENTRY_MAX`. "The omission line" is
`[… <n> characters of the excerpt omitted]`, as in spec 056 AC-3. For a
`checks` event, "the excerpt" is its `log` after the first line (the check's
name), and "the header" is `A required check failed:\n<name>`.

- AC-1. **The lead of a HIL result.** Given a HIL check run's parsed output,
  when the scheduler builds its failed-check lines, then an exported
  function `failureCause` in `tools/scheduler/src/firmware/hil.ts` returns
  the lead, a string with no trailing newline:
  - for an output that does not validate, the single line
    `HIL result invalid: <first error>`, as spec 070 AC-2 has it;
  - otherwise one line `<name>: <message>` for each test with
    `status: fail`, in the result's order and exactly as `failureLines`
    writes them today (an absent message is the empty string), and then,
    when the result has a non-empty `reason` that is not equal to the
    `message` of any failed test, one line `reason: <reason>`;
  - the empty string for a valid result with no failed test and no such
    reason.

  `failureLines` returns the same text as today for every result without
  such a reason: the lead, then the last 200 lines of `log`, joined by a
  newline, and the log's lines alone when the lead is empty. With such a
  reason its text gains the reason line after the test lines; this amends
  spec 070 AC-2, and that line also reaches the fix input. For an invalid
  output both functions return the same single line.
- AC-2. Amended by [584-gate-job-failure-history-keeps-the-job-name](../584-gate-job-failure-history-keeps-the-job-name/spec.md) AC-1: a failed gate-job event also carries its `job <name> failed` line as `lead`. **The gate and the event carry the lead.** Given `boardGate` returns
  a `failed` verdict, then the verdict carries `lead`, a string, beside its
  `log`: the result's `failureCause`, and for a `rig` result counted as
  failed (spec 276 AC-8) that verdict's first line (`the rig's link was
  degraded in <n> runs of this head; the failures below are not known to be
  the diff's`) followed, when the `failureCause` is not empty, by a newline
  and the `failureCause`. In both cases `log` is built as today from AC-1's
  `failureLines`, and it is `lead` or begins with `lead` and a newline
  whenever `lead` is not empty. Given
  `verifyEvent` builds the `checks` event of a failed HIL check, then the
  event carries `lead` with the verdict's value when that is not empty and
  no `lead` field when it is, on every track; its `log` and every other
  field are as today. Given a `checks` event built from a failed job's log
  (`jobLogExcerpt`), then it carries no `lead`.
- AC-3. **The entry begins with the lead.** Given a `checks` event with
  `status: "failed"` whose `lead` is not empty and whose excerpt is the lead
  or begins with the lead followed by a newline, when the machine processes
  it, then the new history entry is built without any search for a failure
  marker, as follows. Call the excerpt after the lead and that newline the
  console (empty when the excerpt is the lead).
  - Given the header, a newline and the whole excerpt are at most the cap,
    then they are the entry, with no omission line.
  - Given they exceed the cap and the header, the lead and an omission line,
    each on its own lines, fit the cap, then the entry is the header, the
    lead, the omission line and then the last characters of the console, as
    many as the cap leaves room for, so that the entry ends where the
    excerpt ends. The entry is at most the cap and, when console
    characters were left out, at least the cap less 16 characters long (the
    room may be reckoned with the omission line at its longest, as
    `checkFailureEntry` reckons it today). When no room is left for the
    console, the omission line is the entry's last line.
  - Given the header, the lead and an omission line do not fit the cap, then
    the entry is the header, the first characters of the lead up to the room
    and the omission line as its last line, at most the cap, with nothing of
    the console.

  In every case `<n>` is the excerpt's length less the number of lead
  characters and of console characters the entry holds, and a console line
  that matches `FAILURE_MARKER` changes nothing: the entry still begins with
  the header and the lead's first line. This amends spec 056 AC-2 and AC-3
  for such an event.
- AC-4. **Without a lead, spec 056 holds.** Given a failed `checks` event
  with no `lead`, an empty `lead`, or a `lead` the excerpt does not begin
  with as AC-3 says, then the entry is the one spec 056 AC-2 and AC-3 give
  for its `log`, character for character as on `main`. `checkFailureEntry`
  called with the log alone returns what it returns on `main`, and the
  assertions of the group "chain: check failure history entry (spec 056)"
  in `tools/scheduler/test/chain.test.ts` stay as they are and pass.
- AC-5. **The fix input is the whole log.** Given the event of AC-3, then
  the `run_stage` action for `fix` carries `fixInput` equal to
  `A required check failed:\n<log>` with the whole `log` (followed by the
  board-request sentence of spec 406 AC-3 when that applies, as on `main`),
  and `pendingFixInput` is the same text. The lead changes the history
  entry only.
- AC-6. **Through the driver, a long console does not hide the test.** Given
  a firmware PR at verify whose latest HIL check run concluded `failure`
  with a valid result of `outcome: fail`, one failed test
  `push-screen` with the message `no frame seen`, and a `log` of more than
  the cap's characters in lines whose last is `last console line`, when the
  driver runs verify, then the chain is at `fix` and the last history entry
  begins `A required check failed:\nhil\npush-screen: no frame seen\n[… `
  (`hil` is the check's name in the world of that test file), ends with
  `last console line`, is at most the cap, and
  `pendingFixInput` holds the whole text of AC-5. Given the `rig` result
  counted as failed of spec 276 AC-8 with such a log, then the entry begins
  with the header, the line `the rig's link was degraded in 4 runs of this
  head; the failures below are not known to be the diff's` and the failed
  test's line, before the omission line.
- AC-7. **Later readers see the failed test.** Given a chain whose history
  holds the entry of AC-3, then `lastCheckFailure` reads the check's name
  from it as today (the header is unchanged), and the abandonment comment,
  the findings that quote the entry and the next stage's `history` carry
  the lead's lines, each rendering the history as on `main`.
- AC-8. **Nothing else moves.** Given the implementation PR's diff, then
  `HISTORY_ENTRY_MAX` is 4000, `HISTORY_MAX_ENTRIES` is 20 and
  `FAILURE_MARKER` is unchanged; no file under tools/hil/ or schemas/
  changes; `failedTests`, `failedTestNames`, `parseHil` and `takeResult`
  are unchanged in behaviour; no gate, bound, label rule or permission of
  specs 001 and 006 changes; and no text marked `(maintainer answer,
  question #<id>)` changes anywhere.
- AC-9. **The suite covers it.** Given the change, then the suite that
  `pnpm test` runs has tests for AC-1 (the lead of a result with two failed
  tests and a passing one; a reason equal to a test's message adds no line;
  a reason no test repeats adds `reason: <reason>` to the lead and to
  `failureLines`; an invalid output; no failed test and no reason gives the
  empty string), for AC-3 (an excerpt with a lead that fits is whole; one
  with a console longer than the cap gives lead, omission line and the
  console's end, with `<n>` as defined and the length within the two
  limits; a console line `Error: x` does not move the start; a lead longer
  than the cap is cut and ends in the omission line), for AC-4 (a `lead`
  the excerpt does not begin with gives the same entry as no `lead`), for
  AC-5 and for AC-6 (both cases, through the driver), and the scheduler
  package's typecheck is clean.

## 4. Interfaces and files

No schema, prompt or stage-input change: the `checks` event is in memory
only, and the chain state's history keeps its shape. The implementation PR edits:

- `tools/scheduler/src/firmware/hil.ts`: the exported
  `failureCause(parsed: ParsedHil): string` of AC-1, and `failureLines`
  built from it.
- `tools/scheduler/src/firmware/gate.ts`: the `failed` member of
  `HilVerdict` gains `lead: string`; both `failed` returns of `boardGate`
  set it (AC-2).
- `tools/scheduler/src/chain/types.ts`: the `checks` event gains the
  optional `lead?: string`, documented as the leading lines of the log's
  excerpt that say what failed (AC-2).
- `tools/scheduler/src/chain/driver.ts`: `verifyEvent` sets `lead` on the
  event of a failed HIL check (AC-2).
- `tools/scheduler/src/chain/machine.ts`: `checkFailureEntry(log: string,
  lead?: string): string` builds the entry of AC-3 and AC-4, and the
  `checks` transition passes the event's `lead` to it; the fix input is
  built as today (AC-5).
- `tools/scheduler/test/chain.test.ts`: the AC-3, AC-4 and AC-5 tests, in
  or beside the group "chain: check failure history entry (spec 056)",
  whose existing assertions stay.
- `tools/scheduler/test/firmware.test.ts`: the AC-1 tests, in or beside the
  group "HIL results (spec 070 AC-2, AC-9)", whose `failureLines`
  assertions stay.
- `tools/scheduler/test/firmware-driver.test.ts`: the AC-6 tests; the two
  existing assertions on `pendingFixInput` there (the failed test's line,
  and the `rig` first line) stay.
- `tools/scheduler/test/`: any other test file or helper of the scheduler
  that needs the new field to typecheck or to build its fixture.

The searches for tests that pin what changes found these three test files
and no other: no test compares a whole `failed` verdict or a whole HIL
`checks` event, and the events that the spec 424 and spec 440 tests build
carry no `lead`, so their entries are those of spec 056 (AC-4).

The spec PR itself adds this file, lists it under `## Children` in the
parent design, and writes the three marks named in the status line.

Everything under tools/scheduler/ is a sensitive path, so the security
review applies to the implementation PR. The change alters what text one
history entry holds; it touches no gate, bound, label rule, permission or
token handling, and the lead is text the fix stage already receives from the
same check run's output. This spec plans no change to the charter, to a
protected maintainer decision, to the sensitive-path list, to the security
review criteria or instructions, or to what decides that a sensitive diff
gets the security review, that both reviews must approve, or that a
sensitive path must be listed in the spec. It adds, moves and reclassifies
no persistent data store.

## 5. Verification

- Tests: the tests of AC-9 are part of the suite that `pnpm test` runs, so
  CI's required `test` check carries them, with the scheduler package's
  typecheck.
- The implement stage runs the new tests once against the machine before
  its change and reports in the pull request's description which fail
  there. Expected to fail on `main`: the AC-3 test whose console is longer
  than the cap (the entry begins with the omission line, not the lead), the
  test of a lead longer than the cap, the two AC-6 cases, and the test that a
  console line `Error: x` does not move the start (the entry on `main`
  starts at that line and drops the lead before it). Expected to pass on
  `main`: the AC-3 test of an excerpt with a lead that fits, whose entry is
  the header and the whole excerpt on `main` too. The implement stage
  reports each test's actual outcome. This is the implement stage's command
  and a claim, not evidence; no criterion rests on it.
- The review stage, by reading the head: `failureLines` is built from
  `failureCause` and its test-line format is unchanged (AC-1); both
  `failed` returns of `boardGate` set `lead` and `log` begins with it
  (AC-2); `checkFailureEntry` searches for a marker only on the path
  without a usable lead (AC-3, AC-4); the fix input is built from the
  event's `log` alone (AC-5).
- The review stage, on the list of changed files it is handed: every
  changed path is one section 4 names or lies under the scheduler's test
  directory, and none is under tools/hil/ or schemas/ (AC-8).
- After the merge, with no step for any stage: the next chain whose HIL
  check fails writes a history entry whose third line names a failed test.

## 6. Open decisions

None.
