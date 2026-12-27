# 393. A stage may claim that an issue needs no change, and an independent check closes it

Status: written 2026-12-23 from the delivery-system design for issue #987;
specs derived from that design need no maintainer approval (design section
11). The decision is
[ADR 0047](../../docs/decisions/0047-no-change-claim-is-checked-before-it-closes.md),
an agent's call: how a chain ends is a rule of agents' specs (spec 001
section 6, spec 006 section 4), and the design's rows on abandonment and on
questions stay as they are. Marks, all on built specs:
[spec 001](../001-scheduler-core/spec.md) section 6 (the plan result),
[spec 006](../006-no-human-stops/spec.md) AC-21 (the spec stage's contract)
and section 4 (the chain's transitions),
[spec 046](../046-agents-md-conditions-pnpm-test-on-a-shell/spec.md) AC-1 and
AC-3 (the sentence naming the sessions without a shell), and
[spec 300](../300-read-only-stages-have-no-shell/spec.md) AC-3 (the adapter's
read-only decision).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [ADR 0047](../../docs/decisions/0047-no-change-claim-is-checked-before-it-closes.md);
[delivery-system design](../../docs/delivery-system-design.md) section 3
("Every other blocker is resolved by agents"), section 4 (the chain with no
human stops) and section 6.3 (independent reviewers);
[spec 006](../006-no-human-stops/spec.md) AC-21 and section 4;
[spec 001](../001-scheduler-core/spec.md) section 6;
[spec 200](../200-correction-track-one-pr/spec.md) AC-3 (the model for a
result the scheduler checks before it acts on it).

## 1. Goal

A chain ends in one of three ways today: an implementation PR merges, a spec
PR merges a split, or the issue is abandoned after its escalation path. A
stage that finds the issue's work is no longer needed has no result to say so.
Issue #968 said of itself that it should be closed if spec 217's issue chose
another peer, which it did, and the spec stage could still only write a spec
for a change that could no longer have any effect.

This spec gives the spec stage and the plan stage a fourth result,
`no_change`: a claim, with evidence on `main`, that the issue needs no change.
The stage does not close anything. The scheduler checks the claim's form, an
independent read-only stage (`no-change-check`) judges it against `main`, and
only that stage's `confirm` closes the issue, with a comment that carries the
claim, the evidence and the check's reasoning. A refused claim returns the
issue to the stage that made it, which then does its ordinary work.

## 2. Out of scope

> Amended by [541-no-change-claim-withdraws-planned-work](../541-no-change-claim-withdraws-planned-work/spec.md) AC-2: a bullet on `main` that is all that is left of a claim the check would otherwise confirm is withdrawn by a spec PR within the same chain, and the check runs again once it merges.

- The design, implement, fix and review stages. They keep their results; a
  stage among them that finds the work unneeded reports it as it does today.
- A ground other than the two of AC-1. An issue the stage thinks is of low
  value, too hard, or better done differently is not an issue that needs no
  change.
- Work that is planned or in an open pull request but not on `main`. Waiting
  for another issue is the plan stage's `waiting` result (spec 391).
- Withdrawing a spec or a planned bullet that is on `main`. That is a change,
  made by a spec PR; AC-4 has the check refuse a claim that would leave one.
- What happens to an issue someone reopens after the close. It is an open
  issue like any other.
- Telling the maintainer by Telegram. The close and its comment are on the
  issue; section 3 of the design lists what reaches the maintainer.
- A new event kind in the event store, and any metric of these closes. The
  chain's transitions are recorded as for every stage (AC-5, AC-6 add a job
  log record only).
- The findings filer's `close` outcome, the abandonment path and every bound:
  unchanged (AC-7).

## 3. Acceptance criteria

- AC-1. **The claim.** Given the spec stage (in any mode) or the plan stage
  (on either track), when it finds that the issue needs no change, then it may
  return, in place of its other results:

  ```json
  { "verdict": "no_change",
    "no_change": {
      "ground": "closing_condition",
      "reason": "...",
      "issue_quote": "...",
      "evidence": [{ "path": "docs/designs/example.md", "shows": "..." }],
      "merged_prs": [978]
    },
    "findings": [] }
  ```

  The result holds `verdict`, `no_change` and `findings` and no other field
  (no `spec_path`, `pr_number`, `head_sha`, `domain`, `tasks` or `questions`).
  In `no_change`:

  - `ground` is `closing_condition` or `on_main`. `closing_condition`: the
    issue's own title or body names a condition under which the issue is to
    be closed or not done, and that condition holds on `main`. `on_main`:
    what the issue asks for already holds on `main`, because the behaviour,
    text or state it asks for is there, or because the code, text or bullet
    it asks to change is no longer there, so that its change has nothing to
    apply to.
  - `reason` is a non-empty string: why the issue needs no change, in
    sentences a reader of the issue can follow without the run's context.
  - `issue_quote` is required with `closing_condition` and absent with
    `on_main`: the issue's words that name the condition, copied exactly, at
    least 15 characters.
  - `evidence` has at least one entry. Each `path` is a repo-relative path of
    a file on `main`, and each `shows` is a non-empty string saying what that
    file shows. Together the entries show that the condition holds
    (`closing_condition`) or cover each thing the issue asks for (`on_main`).
  - `merged_prs` is optional: the numbers of the merged pull requests that
    did the work or made the condition true, positive integers, none twice.

  A result of this verdict that breaks one of these rules is an invalid
  result and a failed run, as for any stage result. The design, implement,
  fix and review results do not accept the verdict. The generated schemas
  under `schemas/scheduler/` carry the shape for the spec and plan results.

- AC-2. Amended by [541-no-change-claim-withdraws-planned-work](../541-no-change-claim-withdraws-planned-work/spec.md) AC-8: the paragraph also says that a bullet on `main` recording the issue is no reason to hold back a claim or to withdraw the bullet first. **The prompts.** Given `agents/stages/spec.md` and
  `agents/stages/plan.md`, when the implementation is done, then each lists
  the `no_change` result among its result shapes and holds one paragraph
  headed `**An issue that needs no change.**` that says:

  1. the two grounds of AC-1 and that there is no other: that the work is
     hard, that earlier attempts failed, that a bound is near, that the issue
     seems of low value, or that an open issue or an open pull request will
     do the work is not a ground;
  2. what the claim must show: the issue's own words for `closing_condition`,
     and evidence that is on `main`, named by path, for both grounds;
  3. that the stage closes nothing itself: an independent check reads `main`
     and confirms or refuses the claim, a refused claim comes back with the
     check's reasoning, and a second claim on the same chain fails the run;
  4. that a claim is not made while the chain has an open pull request or a
     maintainer's answer not yet recorded (AC-3);
  5. that abandonment is not a way to end an issue that needs no change: the
     stage does not return a result it expects to fail, or a question, in
     order to have the issue dropped.

  The spec prompt adds that the stage commits nothing and opens no pull
  request for the claim, and that work on its branch is discarded when the
  claim is confirmed. The plan prompt adds that the claim replaces the plan:
  no tasks are written.

- AC-3. **The scheduler's checks.** Given a spec or plan run that returns
  `no_change`, when the driver reads the result, then it fetches `origin` and
  makes these checks in order, and the first that fails makes the run a
  failed run with the reason given, counted as any failed run of that stage:

  1. the check has not refused a claim on this chain before (AC-6):
     `result: no_change after the check refused it`;
  2. the chain holds no pull request (its own, a parked one, or the one a
     spec change keeps open), and no pull request is open on origin from the
     branch `spec-<n>`, `design-<n>` or `issue-<n>` of this issue:
     `result: no_change with an open pull request`;
  3. the chain holds no maintainer answer that is not yet recorded on `main`:
     `result: no_change with a maintainer answer not yet recorded`;
  4. every `evidence` path is a file on `origin/main`:
     `result: no_change evidence not on main: <path>`;
  5. with `closing_condition`, `issue_quote` occurs in the issue's title or
     body, each run of whitespace on both sides read as one space:
     `result: no_change quote not in the issue`;
  6. every number in `merged_prs` is a pull request merged into `main`:
     `result: no_change names #<k>, which is not merged into main`.

  When all pass, the chain keeps the claim, the stage that made it and that
  stage's attempt count, and runs the `no-change-check` stage (AC-4). Nothing
  is written on the issue and no branch is changed by the claim alone.

- AC-4. Amended by [541-no-change-claim-withdraws-planned-work](../541-no-change-claim-withdraws-planned-work/spec.md) AC-1: the check has a third verdict, `withdraw`, for a claim of which condition 4 alone fails, and returns only `confirm` or `refuse` after a withdrawal. **The check.** Given a claim that passed AC-3, when the
  `no-change-check` stage runs, then:

  - It is an agent stage defined by `agents/stages/no-change-check.md`, an
    independent reviewer in the sense of design section 6.3: a fresh session
    with none of the claiming run's context, with the harness, model,
    fallback, tier, effort, bounds, permission and worktree settings that the
    question check's definition has on `main` when this is built, and
    `independent: true`. Both adapters give it the read-only tools (Read,
    Glob, Grep) that the plan, review and question-check stages get, and it
    writes only its result file.
  - Its input holds the issue's number, title and body; the claim; which
    stage made it; the chain's history; and, for each of `merged_prs`, the
    pull request's number, title and changed paths.
  - The tree it reads is that of `origin/main` as fetched in AC-3. A file
    that only the claiming stage's branch or uncommitted work holds is not in
    it. The claiming stage's commits and uncommitted work are kept until the
    verdict, so that a refusal (AC-6) loses none of them. How the driver
    provides that tree is the builder's.
  - Its result is `{ "verdict": "confirm" | "refuse", "reasoning": "...",
    "findings": [] }` with a non-empty `reasoning` and no other field; the
    generated schema is `schemas/scheduler/no-change-check-result.json`.
  - Its prompt has it confirm only when every one of these holds, judged by
    its own reading of `main` and not by the claim's word, and refuse
    otherwise, a doubt being a refusal:
    1. with `closing_condition`, the quoted words do name a condition for
       closing or not doing this issue, and `main` shows the condition holds;
    2. with `on_main`, it lists each thing the issue asks for, and each is on
       `main` or its target is gone from `main`;
    3. no part of what the issue asks is left: an issue with one part still
       to do is refused;
    4. `main` does not still plan the work under this issue: no planned
       bullet of a design's `## Children` records `issue: #<n>`, and, with
       `closing_condition`, no file bullet records `(issue #<n>)` either,
       since the documents on `main` would then promise work that is not to
       be done;
    5. the claim rests on none of the non-grounds of AC-2 item 1. A claim
       that follows failed attempts in the history is judged on its evidence
       like any other; the failures are no evidence for it.

    The prompt tells the check to search `main` for what the issue names, and
    not to stop at the claim's evidence paths.
  - A check run that fails (no valid result, a timeout) is run once more; a
    second failure is taken as `refuse` with the reasoning
    `the no-change check did not complete: <reason>`. A run postponed for
    quota waits as any stage's run does and is not a failure.

- AC-5. Amended by [541-no-change-claim-withdraws-planned-work](../541-no-change-claim-withdraws-planned-work/spec.md) AC-6: after a withdrawal the comment adds a line naming the withdrawal pull request. **Confirmed.** Given the check returns `confirm`, when the chain
  takes the result, then, in this order: the driver deletes on origin the
  chain's branch for this issue where one exists (`spec-<n>` for the spec
  stage's claim); posts the comment below and closes the issue; removes the
  claim label; and the chain ends `done`, with its held work dropped and its
  reserved spec and ADR numbers released as when a chain ends after a split.
  The job log gets `{ kind: "no_change", issue, by: "spec" | "plan", ground,
  outcome: "confirmed" }`. The comment is:

  ```
  ### Closed by the scheduler: this issue needs no change

  The <spec | plan> stage found that this issue needs no change, and an independent check confirmed it.

  **Ground:** <the issue names a condition for its own closing, and that condition holds on `main` | what the issue asks for already holds on `main`>

  **The issue's words:**
  > <issue_quote>

  **Reason:** <reason>

  **Evidence on `main`:**
  - `<path>`: <shows>

  **Merged pull requests:** #<a>, #<b>

  **The check (<model that ran it>):** <reasoning>

  If this is wrong, reopen the issue and say what remains to be done.
  ```

  The `**The issue's words:**` block appears only with `closing_condition`,
  and the `**Merged pull requests:**` line only when `merged_prs` has an
  entry. The stage's and the check's words are posted under the scheduler's
  rule for a stage's text on GitHub (no mention of an account outside the
  allowed list), and the comment is kept under GitHub's comment limit in the
  way the abandonment comment is.

- AC-6. Amended by [541-no-change-claim-withdraws-planned-work](../541-no-change-claim-withdraws-planned-work/spec.md) AC-6: a refusal by the check that follows a withdrawal returns the chain to the spec stage in write mode, whichever stage claimed. **Refused.** Given the check returns `refuse` (or AC-4's second
  failed run), when the chain takes the result, then the issue stays open and
  claimed, nothing is written on it, and the chain returns to the stage that
  made the claim: the spec stage runs again in the mode it claimed in, with
  the same input, and the plan stage runs again, each with the history line
  `no-change check refused: <reasoning>`. The stage's attempt count is what
  it was before the claim: a refused claim is not a failed run. The chain
  records the refusal for the rest of its life, so that a second `no_change`
  result from either stage fails by AC-3 check 1. The job log gets the record
  of AC-5 with `outcome: "refused"`.

- AC-7. **No other way to this close, and no bound moved.** Given any chain,
  when it ends, then the close and comment of AC-5 happen only after a
  `confirm` from a check run on a claim that passed AC-3. A claim, a check
  run, a confirmation and a refusal change no bound and reset no count (the
  stage attempts, the rescue, the re-plan, the spec revisions, the
  question-check returns). A chain that reaches the end of its escalation
  path after a refused claim is abandoned as today: labelled, left open, with
  the abandonment comment. The split's close (spec 031 AC-9) and the filer's
  `close` outcome are unchanged.

- AC-8. **The design and the instructions say so.** The implementation PR
  adds to `docs/delivery-system-design.md` section 4, after the paragraph
  headed `**Two tracks.**`, one paragraph headed
  `**An issue that needs no change.**` saying: the spec stage or the plan
  stage may claim that an issue needs no change, on one of two grounds (the
  issue names a condition for its own closing and that condition holds on
  `main`, or what the issue asks for already holds on `main`); an
  independent reviewer (section 6.3) reads `main` and confirms or refuses
  the claim; a confirmed claim closes the issue with a comment carrying the
  claim, its evidence and the reviewer's reasoning; a refused claim returns
  the issue to the stage, once per chain; abandonment and the bounds are
  unchanged; ending in `*(author's call: ADR 0047, spec 393)*`. No other
  statement of the design changes. In `AGENTS.md`, the sentence that lists
  the sessions without a shell names the no-change-check stage beside the
  plan, review and question-check stages; no other text of `AGENTS.md`
  changes.

## 4. Interfaces and files

Changed or added by the implementation:

- `agents/stages/spec.md` and `agents/stages/plan.md`: the result shape and
  the paragraph of AC-2.
- `agents/stages/no-change-check.md` (new): the check's definition and prompt
  (AC-4). The directory `agents/stages/` is listed for it.
- `tools/scheduler/src/`: the result types and their validation (AC-1, AC-4);
  the machine's rows for the spec and plan results, the check's result and
  the check's failed run (AC-3 to AC-7), in
  `tools/scheduler/src/chain/machine.ts` and
  `tools/scheduler/src/chain/types.ts`; the driver's checks, the check's
  input and tree, and the comment (AC-3 to AC-5), in
  `tools/scheduler/src/chain/driver.ts` or a module beside it, as the
  correction track has its own module there; and
  every list of agent stage names the new stage joins (the stage definitions,
  the stage-name types, the read-only stages of both adapters, the quota
  reservation, the restart policy, the console's state).
- `tools/scheduler/test/`: new tests for AC-1 and AC-3 to AC-7 (the plan
  names the files, for example `tools/scheduler/test/no-change.test.ts` and an
  end-to-end chain file); and the existing tests that the change makes false
  or that must gain an assertion: those that enumerate the agent stage names
  or the read-only stages, those that check the stage definitions and the
  prompts' result shapes (`tools/scheduler/test/stages.test.ts`), and those
  that check the generated schemas (`tools/scheduler/test/schema.test.ts`).
- `schemas/scheduler/`: the regenerated spec result, plan result, stage input
  and claim schemas, and the new `schemas/scheduler/no-change-check-result.json`.
- `docs/delivery-system-design.md` and `AGENTS.md`: the text of AC-8.

The spec stage's sentence on who carries out a verification ("The plan,
review and question-check stages have no shell"), which a test in
tools/scheduler/test/stages.test.ts asserts, stays as it is: the new stage
carries out no verification of a pull request.

Tests that pin what this spec amends. The searches for spec 001 section 6,
spec 006 AC-21 and section 4, the stage prompts' names and the stage name
`question-check` found the tests to change only under tools/scheduler/test/,
which the list above names as a directory. The hits outside it need no
change: the console's tests use a stage name only as fixture data, and the
affected-tests wiring test reads the implement and fix prompts.

Sensitive paths (per the list of sensitive paths): everything above except
`schemas/scheduler/` is sensitive, so the implementation gets the security
review as well as the ordinary one.

## 5. Verification

- Tests that `pnpm test` runs, so CI's required `test` check carries them:
  - the result validation accepts the shape of AC-1 for the spec and plan
    results and refuses each broken form AC-1 lists, and refuses the verdict
    in the design, implement, fix and review results;
  - each check of AC-3 fails the run with its reason, in the order given,
    and a claim that passes starts the check with nothing written on the
    issue;
  - the check's run gets the input of AC-4, read-only tools in both
    adapters, and a tree in which a file added to `main` after the chain
    began is present and a file committed only on the claiming stage's
    branch is absent, and that commit is still on the branch after a refusal;
  - `confirm` produces the actions of AC-5 in order and the comment's text
    for both grounds, with and without `merged_prs`;
  - `refuse`, and a twice-failed check, return to the claiming stage in its
    mode with the history line and the unchanged attempt count, and a second
    claim then fails (AC-6);
  - a chain with a refused claim that then exhausts its escalation path ends
    abandoned with the issue open, and no bound or count differs from the
    same chain without the claim (AC-7);
  - one end-to-end chain file runs a spec-stage claim to a closed issue and a
    plan-stage claim to a refusal followed by an ordinary plan;
  - the stage definitions test loads `agents/stages/no-change-check.md` and
    finds the result shape and the paragraph heading of AC-2 in the spec and
    plan prompts.
- The review, by reading the pull request's head and diff: the paragraph of
  AC-2 says the five things in both prompts; the check's prompt holds the
  five conditions of AC-4 and the instruction to refuse on doubt; the design
  paragraph and the `AGENTS.md` sentence are as AC-8 gives them and nothing
  else in either file changes.
- The implement stage runs `pnpm test:affected` and reports its output, as
  for every implementation.

## 6. Open decisions

None.
