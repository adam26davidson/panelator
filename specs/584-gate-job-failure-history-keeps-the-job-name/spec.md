# 584. The history entry of a failed gate job keeps the job's name

Status: written 2026-12-28 from the delivery-system design for issue #1837;
specs derived from that design need no maintainer approval (design section 11).
Amends [244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md)
AC-13 and [453-hil-failure-history-entry-names-the-failed-tests](../453-hil-failure-history-entry-names-the-failed-tests/spec.md)
AC-2 through AC-1 below, and
[056-check-failure-history-keeps-the-failing-lines](../056-check-failure-history-keeps-the-failing-lines/spec.md)
AC-2 through AC-2 below; all three specs are built.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (rescue runs with the full history of attempts, results and review
findings; abandonment carries the full record);
[244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md)
AC-13 (the gate-job failure log names the culprit job);
[453-hil-failure-history-entry-names-the-failed-tests](../453-hil-failure-history-entry-names-the-failed-tests/spec.md)
AC-3 to AC-5 (preserving an explicit lead in history without changing the fix input).

## 1. Goal

When verify reads the failed job behind the required `test` gate, later
readers of the chain's history can tell which job supplied the failure log.
The entry keeps `job <name> failed` directly after the required check's name,
even when the job's excerpt contains a failure marker or exceeds the history
entry's cap.

### Evidence and approach

`verifyEvent` in `tools/scheduler/src/chain/driver.ts` already builds
`test\njob <name> failed\n<excerpt>` when it finds the culprit by spec 244
AC-13, but sets no `lead`. `checkFailureEntry` in
`tools/scheduler/src/chain/machine.ts` consequently starts at the first
`FAILURE_MARKER`, dropping the job line, or keeps the tail when a markerless
excerpt exceeds the cap. The fix input retains the whole log.

*(agent's call)* Set the existing event's `lead` to the job line and reuse
spec 453 AC-3's history rule. The scheduler wrote that line and knows it is
the attribution to preserve; changing the marker list or prefixing the log
with a synthetic `FAIL` would change unrelated failures or the fix input.
No machine algorithm change is needed. This is a local, reversible bug fix,
not a large technical decision, so it needs no ADR. It is not a correction
of spec 453: that spec's AC-2 explicitly requires no lead for a job-log event
and its out-of-scope section explicitly leaves this case for another issue.

## 2. Out of scope

- Selecting a different culprit job, including more than the first culprit,
  or changing the required check's identity, failed step, workflow re-runs,
  main comparisons, blocks, bounds or routing.
- Changing the job-log fetch, cleaning, 200-line excerpt or error fallback;
  changing the HIL gate or any HIL lead.
- Changing `FAILURE_MARKER`, `HISTORY_ENTRY_MAX` (4000),
  `HISTORY_MAX_ENTRIES` (20), or how an entry with no valid lead is built.
- Changing the fix input, stage-input format or history renderers; rewriting
  already recorded history.
- Adding, moving or reclassifying a persistent data store. History remains
  text in existing records, with no shape change.

## 3. Acceptance criteria

The excerpt is the event's `log` after its first line (the required check's
name); the header is `A required check failed:\n<required check name>`.
The cap is `HISTORY_ENTRY_MAX`.

- AC-1. **The gate-job event carries its attribution.** Given verify selects
  a culprit job under spec 244 AC-13, when it builds the failed `checks`
  event, then `lead` is exactly `job <culprit.name> failed`, without a
  trailing newline. The event's `log` stays exactly
  `<required check name>\njob <culprit.name> failed\n<excerpt>` as before,
  including when reading the log fails and the excerpt is the existing
  `(no log for <culprit.name>)` fallback. This holds on the issue, spec and
  design tracks and whether or not comparison with main is available.
  The existing optional `lead?: string` field remains optional; its comment
  describes HIL leads and these job-attribution leads, not HIL only. This
  amends spec 244 AC-13 by adding the lead alongside its unchanged log, and
  spec 453 AC-2's last sentence by allowing this job-log event to carry it.

- AC-2. **History keeps the job line before the failure text.** Given the
  event of AC-1, when the machine records the check failure, then it applies
  spec 453 AC-3 unchanged, with the job line as the lead and the job-log
  excerpt as the remaining text. If header, newline and excerpt fit the cap,
  the entry is that whole text, even when a later line matches
  `FAILURE_MARKER`. If they exceed the cap, the entry keeps the header and
  lead, then the existing omission line, then as much of the excerpt's end
  as that rule allows. The omission count and length limits are those of
  spec 453 AC-3. If an unusually long job name makes the lead itself too
  long, the same rule keeps the lead's first characters and ends with the
  omission line. No marker search precedes or replaces the valid-lead rule.
  This extends spec 056 AC-2's lead exception from counted HIL failures to
  these gate-job failures; it does not change spec 453 AC-3's algorithm.

- AC-3. **Without a culprit, behaviour is unchanged.** Given verify finds no
  culprit under spec 244 AC-13, when it builds the failed event from the
  required check's own job log, then it sets no `lead` and keeps the existing
  log and fields. History follows spec 453 AC-4 and spec 056 AC-2 and AC-3
  character for character: a marker still starts the retained body, and an
  overlong markerless excerpt still keeps its tail. A nonmatching workflow
  run or a successful job does not supply a lead. HIL events keep their
  existing leads and history behaviour.

- AC-4. **Only history attribution changes.** Given an AC-1 failure reaches
  fix after the existing re-run and main-comparison rules, when the machine
  starts fix, then its `run_stage` action's `fixInput` and the state's
  `pendingFixInput` remain `A required check failed:\n<whole event log>`
  (with the existing board-request suffix when applicable). Neither the lead
  nor the omission line is added separately to that input. The event's
  `failed`, `failedId`, `step`, `passed`, sensitivity and main-comparison
  fields retain their existing meanings and values. The header and required
  check name remain unchanged, so readers such as `lastCheckFailure` and
  existing history renderers need no change to carry the job line.

- AC-5. **Driver and machine regressions cover the loss.** Given the
  implementation, when CI's required `test` check runs the tests in
  `pnpm test`, then they cover:
  - Through the real driver and machine, a required `test` failure with
    culprit `node-rest` and a short excerpt containing `FAIL example.test.ts`:
    the event has `lead: "job node-rest failed"`, retains its original full
    `log`, and the recorded failure entry is exactly the header, job line
    and whole short excerpt. Assert the event lead on all three tracks.
  - Through the driver and machine, an over-cap culprit excerpt containing
    a marker, and an over-cap markerless excerpt: both failure entries keep
    the job line before the omission line, keep the excerpt's end, and fit
    the cap. Build fixtures so the cleaned last 200 lines themselves exceed
    the cap; the test must not rely on lines the log reader discards.
  - A culprit whose log read rejects: the event still has the job lead and
    the existing no-log fallback. A no-culprit case (including failed jobs
    from another workflow and successful jobs in this workflow) has no lead
    and keeps the existing log, step and required-check identity assertions.
  - A machine transition with the job lead checks the omission count against
    the excerpt characters actually retained, and checks both the fix action
    and `pendingFixInput` against the whole log, with any prerequisite re-run
    already satisfied so this transition really starts fix.
  Existing spec 056 marker/no-marker and spec 453 lead/HIL assertions remain
  intact, and the scheduler's typecheck and lint pass.

## 4. Interfaces and files

The implementation may change these files, all under the sensitive
scheduler path:

- `tools/scheduler/src/chain/driver.ts`: set the lead beside the existing
  gate-job log in `verifyEvent` (AC-1); do not change culprit selection.
- `tools/scheduler/src/chain/types.ts`: update the comment on the existing
  optional event lead to describe both sources (AC-1); no new event field.
- `tools/scheduler/test/verify-gate-job-log.test.ts`: extend its local
  fixtures/helper and event assertions for AC-1, AC-3 and AC-4, and add the
  driver-to-history regressions of AC-5. Shared test helpers need no change.
- `tools/scheduler/test/chain.test.ts`: add job-lead cases for AC-2 and
  AC-4's unchanged fix input and AC-5's omission accounting, preserving the
  existing spec 056 and spec 453 groups' assertions.

Searches across repository test files and test directories for specs 244,
453 and 056, imports of the changed source files, `jobLogExcerpt`,
`checkFailureEntry` and `job node-rest failed` locate the gate-event tests
and the generic lead tests above. No existing assertion needs to be removed
or reversed: the gate-event file must gain a lead assertion and history
coverage, and the chain file must gain a job-lead case. The HIL result,
firmware-driver, job-log client, script-failure and CI-workflow assertions
exercise unchanged behaviour and need no edits.

The machine source tools/scheduler/src/chain/machine.ts needs no algorithm
change. There is no schema, prompt, stage-input or recovery-catalog change.
The earlier-spec marks and parent's Children bullet are written in this
spec PR, not the implementation PR.

## 5. Verification

- CI's required `test` check runs the AC-5 regressions through `pnpm test`,
  along with the existing spec 056 and 453 tests, scheduler typecheck and
  lint. All must pass in the completed implementation tree.
- The implement stage runs the focused gate-event and chain test files while
  implementing, and the repository-prescribed affected/full test command
  when done, reporting the selected mode and output in its PR description.
- Review reads the new assertions and fixture construction to confirm that
  marker-bearing short logs expose the original loss, long fixtures survive
  the 200-line log cut, and assertions inspect the required-check failure
  entry rather than a later re-run note. It reads the transition setup to
  confirm AC-4's assertions actually observe a fix action.
- Review reads the diff to confirm the implementation changes only the
  listed files, adds the lead only on the existing culprit path, leaves the
  log and other fields unchanged, and preserves the existing generic history
  and HIL rules. No review step requires running a command or a board check.

## 6. Open decisions

None.
