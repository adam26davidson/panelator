# ADR 0049: The scheduler dispatches and awaits board runs that outlast a stage

Status: accepted 2026-12-23 (agent's call: a technical decision with one
clearly right answer, delivery-system design section 3).
Issue: #1627.
Implemented by: [spec 406](../../specs/406-chain-waits-for-board-runs/spec.md).

## Question

Specs 128, 191 and 375 ask for dispatched runs of the `hil` workflow on one
commit, beside the pull request's own `hil` check. The rig is one board; a
flashing run takes 12 to 17 minutes, so the four runs of spec 375 take 50 to
70 minutes in series. A fix run has 60 minutes and must end its waits 15
minutes before its deadline. Issue #907 did not complete spec 375 AC-13 on
any head in several fix rounds. How does a chain get evidence from board runs
that outlast a stage?

## Options

1. **A longer bound for the stage.** The time on the board has no upper
   limit: other chains' `hil` runs share the one runner, and a run that does
   not report is repeated. A stage that sleeps holds a stage slot, and a
   stage stopped at its deadline loses its result. Any bound long enough for
   the usual case is still too short for a busy board.
2. **A later fix run records what an earlier run dispatched.** Nothing starts
   that later run except a review that finds the record missing, which spends
   a review and a fix round on work nobody got wrong. The scheduler rebases a
   branch before a fix run when `main` has moved, so the later run usually
   starts on another commit than the one measured.
3. **The scheduler dispatches and waits between stages.** The scheduler is
   the one part of the pipeline that lives across stages, and it already
   waits for the pull request's own checks so that no stage has to.

## Decision

Option 3. A stage names the runs it needs in its result (`board_runs`). The
scheduler waits for the head's required checks and `hil`, dispatches the runs
one at a time, waits for each with one repeat after 30 minutes, and then
starts a fix run that records the results, without rebasing first. That run
counts no fix when every run succeeded. A pull request has at most four such
waits.

Two parts of option 2 are kept because they are right in themselves. A
successful check of the same name on the same commit is used and not
dispatched again. And the runs stay the runs of record across a rebase when
no file of `firmware.paths` (the path filter of the `hil` workflow, which
lists the sources of the flashed image, the relay stub and the harness)
differs between the measured commit and the head; the scheduler makes that
comparison and hands it to the review and to later fix runs, since the review
has no shell.

## Why

- It follows the rule the prompts already state: a stage does not wait for
  checks, the scheduler does.
- The wait costs no agent time and no stage slot, and survives a restart,
  because it is in the claim.
- Dispatching after `hil` has passed on the commit spends no board time on a
  commit that fails its own check, and dispatching one run at a time gives
  each run its own 30 minutes and leaves no backlog on the runner.
- The dispatch needs the `actions: write` permission the scheduler already
  uses to re-run a workflow run, so no new credential is asked for.
- It is not costly to reverse: one optional result field, one state in the
  chain and two prompt paragraphs.
