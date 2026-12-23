# 407. A review result missing `carried` is completed where nothing was carried, and an invalid review result is corrected in its own session

Status: written 2026-12-23 for issue #1658 (plan #1657). A spec derived from its
parent design needs no maintainer approval (delivery-system design section 11).
Marks [001-scheduler-core](../001-scheduler-core/spec.md) AC-22,
[006-no-human-stops](../006-no-human-stops/spec.md) AC-1 and
[228-re-review-reuses-first-review-record](../228-re-review-reuses-first-review-record/spec.md)
AC-2; all three specs are built.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain with no human stops: "Bounds still apply"), section 10
("Small work skips layers") and section 13 (the precise rescue bounds are left
to the builder); [001-scheduler-core](../001-scheduler-core/spec.md) AC-22 (an
invalid result is a failed run); [006-no-human-stops](../006-no-human-stops/spec.md)
AC-1 (review failing twice is a bound, and a bound starts a rescue);
[228-re-review-reuses-first-review-record](../228-re-review-reuses-first-review-record/spec.md)
AC-1, AC-2 and AC-6 (the `criteria` record and its `carried` field);
[025-filer-results-and-wakes](../025-filer-results-and-wakes/spec.md) AC-2 to
AC-6 (a recorded shape is put right before validation, and an invalid result
gets one repair turn in its session), which this spec applies to the review
stage.

## 1. Goal

A review that judged a pull request correctly is thrown away when its result
file has the wrong shape, and the whole review runs again. From 2026-12-22 to
2026-12-23 this happened ten times for one reason and cost about $22.7 with
two rescues. This spec removes that reason and makes any shape refusal of a
review cheap: the session that did the work is asked for a corrected result.

### What the run records show

The spec stage read `outcome.json`, `input.json`, `result.json` and `prompt.md`
of the ten failed runs the issue lists, and tabulated every review run with an
outcome dated 2026-12-19 to 2026-12-23 in the scheduler's run directory.

- All ten runs ended `result: invalid`. In each, every entry of `criteria`
  has `criterion`, `judged` and `evidence` and lacks `carried`. The only other
  errors are the root-level ones the schema's `oneOf` adds when its review
  branch fails (the conversation shape's `conversation` and `decision`, and the
  review fields named as additional properties). Nothing else was wrong with
  any of the ten results.
- All ten ran on `claude-opus-5-5`, and none had `re_review` in its input: each
  was a review that was handed no earlier record.
- The prompt and the schema agree. Every rendered prompt holds the result
  example with `"carried": false` and the sentence that each entry has
  `carried` (`false`, except as the re-review paragraph allows). So the cause
  is not a prompt that leaves the field out.
- Over the five days, Opus reviews without a record: 292 valid, 10 refused
  for `carried` alone, 4 failed otherwise. Opus reviews with a record: 93
  valid, none refused for `carried`. GPT reviews: none refused for `carried`.

So the cause is that the model sometimes drops a field that has nothing to say
on its run: `carried` records whether an entry was copied from an earlier
record, and these runs had no record. The prompt already asks for the field,
so asking again would not remove the cause. On such a run the value is
determined: nothing can have been carried, so `carried` is `false`. The
scheduler fills it in (AC-1). Any other shape refusal of a review is sent back
to the session that wrote it (AC-2 to AC-6).

### Decisions

- **Fill in the scheduler, not ask again in the prompt.** *(agent's call)* The
  issue offers both. The prompt already states the field for every kind of
  review, in the example and in the sentence under it, and Opus still left it
  out of 10 of 306 reviews without a record. A value that is determined
  needs no model to supply it.
- **`re_review` is the test.** *(agent's call)* A record reaches a review
  only through `re_review` in its input (spec 228 AC-4), and the security pass
  never receives one. Without it no entry can be a copy of an earlier one, so
  `false` is the only true value. With it, a missing `carried` could mean
  either, and the scheduler does not guess: `carried: false` would record
  copied evidence as freshly judged.
- **Every `result: invalid` gets the repair turn, not only schema errors.**
  *(agent's call)* A missing result file and a file that is not JSON are the
  same class under spec 001 AC-22, the driver sees one reason for all three,
  and the session that did the work can write the file in each case.
- **What "not counted toward the rescue" means.** *(agent's call)* The issue
  asks that a shape refusal not count toward the rescue. A refusal the session
  corrects counts nothing (AC-4). A refusal that survives a repair turn naming
  its errors is counted as a failed attempt (AC-5), because every loop of the
  chain is bounded (design section 4) and an uncounted rerun would have no
  end. After this spec a rescue for shape needs four invalid results in a row
  from two sessions, each told its errors; the ten runs of the issue need
  none, and neither of its two rescues would have run.
- **No fresh run for a lost repair session.** *(agent's call)* Spec 025 AC-6
  lets a standing agent's lost repair fall back to a fresh run under the turn
  cap. A standing agent's input fits in a few turns. A review does not, so the
  fresh run would only spend money before failing.

## 2. Out of scope

- The review prompt (agents/stages/review.md), the review profiles and their
  criteria, and `schemas/scheduler/review-result.json`: none changes. No review
  criterion changes, and every result the chain acts on has passed the
  unchanged schema.
- Filling any other field, or filling `carried` on a review that was handed a
  record. There the value is not determined (the reviewer may have meant
  either), so the session is asked (AC-2).
- A repair turn for stages other than review, and for a conversation turn.
- A refusal the driver makes after validation (a re-review that narrows the
  judgement, spec 228 AC-7; a result whose pull request does not match). These
  are not shape refusals and are handled as today.
- The state machine's failure rules, the rescue, its model and its bounds.
  What decides that a sensitive diff gets the security review and that both
  reviews must approve is not touched.
- Reflection's metrics and the event store's schema.

## 3. Acceptance criteria

### The field whose value is determined

- AC-1. **A review handed no record carries nothing.** Given a review run
  whose stage input has no `re_review` (a first review of a pull request, a
  review the scheduler handed no record for any reason, a security pass), and a
  result file that parses as a JSON object whose `criteria` is an array, when
  the runner reads the result, then before validation every element of
  `criteria` that is an object (not an array, not null) without an own
  `carried` property gets `carried: false`, and nothing else of the result
  changes. The filled result is what is validated against
  `schemas/scheduler/review-result.json` and what the driver receives.
  `result.json` keeps what the model wrote. When at least one entry was
  filled, `outcome.json` records it in `normalised` (the field spec 025 AC-2
  added for the filer) as one note,
  `criteria: carried set to false on <n> entries (no record was handed)`, and
  the scheduler's log gets one line `{ kind: "review-carried-filled", issue,
  run_id, entries }`. Given an entry whose `carried` is present with any
  value, a boolean or not, then it is left as written and the schema judges it.
  Given a review run whose input has `re_review`, then nothing is filled and a
  missing `carried` fails validation as today.

### The repair turn

- AC-2. **An invalid review result gets one repair turn in its session.**
  Given a review run of either pass (any attempt; a rescue run and a fallback
  run included) that is not a conversation turn and not itself a repair turn,
  and whose outcome is failed with the reason exactly `result: invalid` (spec
  001 AC-22: the process ended normally and the result file was missing, was
  not JSON, or failed the schema after AC-1), when the driver receives that
  outcome, then before it gives the state machine any event it resumes the
  run's session once: on the same harness and model, in the working directory
  of the refused run and before any tree that run read is removed or changed,
  with the refused run's stage input except for `result_path`, under the run id
  `<refused run id>-repair`, with at most 5 turns (the stage definition's
  `max_turns` when that is lower) and the definition's other bounds, and with
  the prompt of AC-3. The claim's `run_id` names the repair run before it
  starts, as for every run. The log gets `{ kind: "review-repair", issue,
  run_id, errors }`, where `run_id` is the refused run's and `errors` the
  number of validation errors. The repair turn is requested as an in-run
  continuation of a run that has started (the request's `priorityExempt`, spec
  370 AC-3), so the priority admission does not hold it.
- AC-3. **The repair prompt.** The prompt is built in the scheduler's code,
  from the same text for the review stage and for the standing agents' repair
  turn of spec 025 AC-3 where they agree. For the review it:
  - lists the validation errors, at most 40, followed by `and <n> more` when
    there are more;
  - says the result is the review result object the stage prompt describes,
    and that an error naming `conversation` or `decision`, or calling one of
    that object's own fields an additional property, comes from another shape
    the schema allows and is to be ignored;
  - names the repair run's result path and asks for the complete corrected
    result written there, or, where the harness gives no tool that can write
    it, as the final message with the JSON object alone;
  - says to read nothing again and investigate nothing further, to keep the
    verdict, every finding and every judgement as they are, and to change only
    what the errors name.
- AC-4. **A repaired result is the attempt's result.** Given the repair turn
  ends with a result that validates (after AC-1, which applies to the repair
  turn as to any review run with that input), then the driver handles it as it
  handles a valid review result today: the re-review checks of spec 228 AC-7
  and spec 234 AC-4 against the record and decisions the refused run was
  given, the record kept under the repair run's id, the review event, and the
  verdict's transition. No `stage_failed` event is raised, `attempt` does not
  change, the history gets no `review attempt <n> failed` line for the refused
  run, and no rescue, re-plan or other count is touched.
- AC-5. **A repair that returns no valid result is the attempt's failure.**
  Given the repair turn ends in any other way, then its outcome is handled by
  the rules that handle a review run ending that way on `main` today (a limit
  postpones, a timeout or a bound is judged as one), with these three
  particulars:
  - a repair turn gets no repair turn. One that ends `result: invalid` raises
    `stage_failed` with that reason, and the chain goes on as spec 006 AC-1
    has it: after attempt 1 a fresh attempt 2, whose run may get its own repair
    turn; after attempt 2 the bound; on a rescue run the escalation at once;
  - a repair turn whose session cannot be resumed is not replaced by a fresh
    run (the runner's fall back to a fresh run after a lost session is not
    taken for it, since a fresh session cannot review a pull request in 5
    turns). The log gets `{ kind: "review-repair-lost", issue, run_id }` and
    the attempt fails with `result: invalid`;
  - the errors the history and the next attempt's input carry are those of
    the last invalid result.
- AC-6. **A repair turn is an ordinary run in the records.** It has its own
  run directory with `command.txt`, `prompt.md`, `outcome.json` and
  `usage.json`, and its usage record names stage `review` and the refused run's
  attempt. The refused run's directory stays as that run left it: its outcome
  is failed with `result: invalid` and its errors (spec 001 AC-22). The
  side-channel `findings` of a result are queued once: given the refused run's
  result file parsed, so that its findings were queued then (spec 001 AC-28),
  then the repair turn's `findings` are not queued again; given it was missing
  or not JSON, then the repair turn's are queued.

### What stays

- AC-7. **Nothing else about a review changes.** The pull request that builds
  this spec changes no file under agents/, not
  `schemas/scheduler/review-result.json`, and neither
  tools/scheduler/src/chain/machine.ts nor a file under
  tools/scheduler/src/gates/. In tools/scheduler/src/chain/driver.ts the
  profile selection (`pickProfile`) and the sensitive-diff check keep their
  text. A review result the chain acts on has always passed the schema.

## 4. Interfaces and files

tools/scheduler/ is a sensitive path, so the files below are named in full.

- `tools/scheduler/src/chain/review-record.ts`: the pure function that fills
  `carried` (AC-1).
- `tools/scheduler/src/runner/run.ts`: calls it before validation for a
  `review-result` whose input has no `re_review`, records the note and the log
  line (AC-1); a request option that turns off the fresh run after a lost
  session and one that turns off queuing `findings` (AC-5, AC-6).
- `tools/scheduler/src/chain/driver.ts`: the repair turn (AC-2, AC-4 to AC-6).
- `tools/scheduler/src/standing/run.ts` and a new module under
  `tools/scheduler/src/runner/`: the repair prompt's shared text and its
  constants, when they move out of the standing agents' file (AC-3). The
  standing agents' repair turn behaves as before.
- `tools/scheduler/src/adapters/fake.ts`: only if the tests need the fake
  adapter to record a resumed invocation.
- `tools/scheduler/src/`: any other source file the change turns out to
  need, within AC-7.
- `tools/scheduler/test/run.test.ts`: the runner tests of AC-1.
- `tools/scheduler/test/review-repair.test.ts` (new): the driver tests of
  AC-2 to AC-6 and the prompt test of AC-3.
- `tools/scheduler/test/`: helpers these tests need, and any test the
  searches below missed.
- `tools/README.md`: the scheduler's description, where it says what follows
  an invalid result.
- `schemas/scheduler/`: a generated schema other than the review result's,
  only if a type it is generated from changes.

Tests that pin what this spec changes. The spec stage searched the scheduler's
tests for spec 228 AC-2, for `result: invalid`, for spec 006 AC-1 and for a
`criteria` entry written without `carried`.
tools/scheduler/test/review-record-schema.test.ts asserts that the schema
refuses an entry without `carried`; the schema does not change, so the test
holds and needs no change. No test gives the review stage a plain invalid
result and asserts a second review run, and no test passes the runner a review
result whose entries lack `carried`. So no existing assertion becomes false;
the tests above are additions.

## 5. Verification

Tests that `pnpm test` runs, so CI's required `test` check carries them:

1. Runner (AC-1), in `tools/scheduler/test/run.test.ts`. A review run with no
   `re_review` in its input whose result has two `criteria` entries without
   `carried`: the outcome is ok, the returned result has `carried: false` on
   both, the `result.json` on disk is byte for byte what the fake harness
   wrote, and `outcome.json` has the `normalised` note with the count 2. The
   same result with `re_review` in the input: the outcome is failed with
   `result: invalid` and an error naming `carried`. An entry with
   `carried: "no"` and no `re_review`: failed, the entry not rewritten. A
   result without `criteria`: ok, with no `normalised` field.
2. The issue's case (AC-1), in `tools/scheduler/test/review-repair.test.ts`. A
   chain at its first review whose review result lacks `carried` on every
   entry: the adapter ran the review once, there is no run directory ending
   `-repair`, the claim's `attempt` is 1, and the chain moved on the verdict.
3. Repair (AC-2, AC-4, AC-6). A review whose first result is invalid for
   another reason (a `judged` of `partly`) and whose resumed session returns a
   valid one: the adapter ran two review invocations, the second a resume of
   the first's session id under `<run id>-repair` with a turn bound of 5 and
   the same model; the history has no `review attempt 1 failed`; `attempt` is
   1; `rescues` is 0; the chain moved on the verdict; both run directories
   have a usage record; a `findings` entry present in both results is in the
   findings queue once. A second case with a re-review whose entries lack
   `carried`: nothing is filled, the repair turn runs, and a repaired result
   that carries a criterion the record's decisions forbid is refused as spec
   228 AC-7 refuses it.
4. A failed repair (AC-5). Both results invalid: the history has
   `review attempt 1 failed: result: invalid`, the next review invocation is a
   fresh session at attempt 2, and that run gets a repair turn of its own.
   Four invalid results in a row: the chain reaches the rescue as it does
   today after two failures. A repair turn whose session is lost: no run
   directory ending `-repair-fresh` exists, the log has `review-repair-lost`,
   and attempt 2 follows. A repair turn that ends rate limited: the chain is
   postponed and no failure is counted.
5. The prompt (AC-3): the review's repair prompt holds the listed errors, the
   `and <n> more` line past 40, the result path, and each of the four
   statements of AC-3; the standing agents' repair prompt reads as before.

Checks the review makes by reading:

6. AC-7, on the list of changed files it is handed: no path under agents/, no
   `schemas/scheduler/review-result.json`, not
   tools/scheduler/src/chain/machine.ts, nothing under
   tools/scheduler/src/gates/; and in the diff of
   tools/scheduler/src/chain/driver.ts, no changed line inside `pickProfile`
   or the sensitive-diff check.
7. AC-2 and AC-5, in the diff: the repair turn is reached only from a review
   run's `result: invalid`, never from a repair turn's own outcome.

After the merge, and not a criterion: in the event store, review runs with
outcome failed that are followed by a `review-2` run on the same head should
fall to near zero, and no review rescue should follow shape refusals. The
delivery reflection that filed the issue reads this in its next reports.

## 6. Open decisions

None.
