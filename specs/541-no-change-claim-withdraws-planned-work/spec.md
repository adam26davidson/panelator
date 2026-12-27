# 541. A no-change claim whose only gap is planned work on `main` withdraws it in a spec PR and is checked again

Status: written 2026-12-27 from the delivery-system design for issue #1642;
specs derived from that design need no maintainer approval (design section
11). The decision is
[ADR 0055](../../docs/decisions/0055-no-change-claim-withdraws-planned-work.md),
an agent's call that amends a consequence of
[ADR 0047](../../docs/decisions/0047-no-change-claim-is-checked-before-it-closes.md):
how a chain ends is a rule of agents' specs, and the design paragraph it
changes is marked *(author's call: ADR 0047, spec 393)*. Marks, all on built
specs:
[spec 393](../393-no-change-result-closes-an-overtaken-issue/spec.md)
section 2, AC-2, AC-4, AC-5 and AC-6;
[spec 006](../006-no-human-stops/spec.md) AC-21 (the spec stage's contract)
and section 4 (the chain's transitions).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [ADR 0055](../../docs/decisions/0055-no-change-claim-withdraws-planned-work.md);
[ADR 0047](../../docs/decisions/0047-no-change-claim-is-checked-before-it-closes.md);
[delivery-system design](../../docs/delivery-system-design.md) section 4
(the paragraph headed `**An issue that needs no change.**`) and section 6.3
(independent reviewers);
[spec 393](../393-no-change-result-closes-an-overtaken-issue/spec.md) AC-4
condition 4 and AC-7;
[spec 006](../006-no-human-stops/spec.md) AC-21 and AC-22.

## 1. Goal

Spec 393 lets the spec and plan stages claim that an issue needs no change,
and has the `no-change-check` stage refuse a claim while a design's
`## Children` still plans the work under the issue (its AC-4 condition 4),
because `main` would then promise work that is not to be done. Withdrawing the
bullet was left to "a spec PR", but no chain can carry one to an end:

- a spec PR that only withdraws a bullet writes neither a spec nor a split, so
  after it merges `specMerged` takes its third path (`spec-present failed
  after merge`) and the issue goes round the spec stage again as an
  escalation, and the spec-track scope gate refuses such a PR before that,
  since it needs a `Spec:` line and a spec's `Parent:`;
- a stage that claimed first is refused because of the bullet, and spec 393
  AC-6 allows one refusal per chain, so after the withdrawal that chain can
  only write a spec for unneeded work or be abandoned.

Most product issues are filed from planned bullets, so this is the common
case of an issue that events have overtaken.

This spec puts the claim first and checks it together with the withdrawal.
The check gains a third verdict, `withdraw`: everything the claim says holds,
and only a bullet on `main` still plans the work. The chain then runs the
spec stage in a new `withdraw` mode, which opens a spec PR that removes those
bullets and nothing more. That PR is reviewed, checked and merged as a spec
PR, and once it merges the check runs again on the same claim against the new
`main`. Only that check's `confirm` closes the issue (spec 393 AC-7 holds),
and `main` no longer promises the work when it does.

## 2. Out of scope

- A ground other than spec 393 AC-1's two, and any change to conditions 1, 2,
  3 and 5 of spec 393 AC-4.
- A spec PR that withdraws a bullet outside the `withdraw` mode. It still
  takes `specMerged`'s third path; the prompts tell the stage to claim
  instead (AC-8).
- Withdrawing work that the issue's claim does not cover: another issue's
  bullet, a sibling, or a spec of another issue.
- The scheduler editing a design itself. Every withdrawal is a spec PR,
  reviewed as one.
- The first claim's checks (spec 393 AC-3). They run once, on the claim; the
  check after the withdrawal adds none.
- A new event kind or metric. The merge of the withdrawal PR is recorded as
  any other spec merge (spec 253 AC-4).
- The findings filer's `close` outcome, the split's close, the abandonment
  path and every bound: unchanged (AC-7).

## 3. Acceptance criteria

- AC-1. **The check's third verdict.** Given a claim that passed spec 393
  AC-3, when the `no-change-check` stage runs on it for the first time, then
  its result is `{ "verdict": "confirm" | "refuse" | "withdraw", "reasoning":
  "...", "findings": [] }` with a non-empty `reasoning` and no other field,
  and `schemas/scheduler/no-change-check-result.json` carries the three
  verdicts. Its prompt (`agents/stages/no-change-check.md`) keeps the five
  conditions of spec 393 AC-4 and adds:

  1. return `withdraw` only when conditions 1, 2, 3 and 5 hold and condition
     4 alone fails; a doubt about any of 1, 2, 3 and 5 is still a refusal;
  2. with `withdraw`, the `reasoning` names each bullet that still plans the
     work: the design's path and, for a planned bullet, its slug, for a file
     bullet, its spec's path;
  3. on a check that follows a withdrawal (its input names the withdrawal
     pull request, AC-6), return `confirm` or `refuse` only.

  The machine handles the first check's `withdraw` by AC-2. A check run that
  fails is run once more and a second failure is a refusal, as spec 393 AC-4
  says, on the first check and on the check after a withdrawal alike.

- AC-2. **Withdraw: the spec stage runs in `withdraw` mode.** Given the first
  check returns `withdraw` on a claim made by the spec stage or by the plan
  stage, when the chain takes the result, then:

  - the issue stays open and claimed and nothing is written on it;
  - the chain keeps the claim, the stage that made it, and the check's
    reasoning, and records no refusal: spec 393 AC-3 check 1 is not armed by
    a `withdraw`;
  - the history gets `no-change check: the claim holds, but main still plans
    the work: <reasoning>`;
  - the chain runs the spec stage on the spec track in mode `withdraw`, with
    the check's reasoning as the problem and with the attempt count the claim
    kept when the spec stage made it, or, for a plan stage's claim, the spec
    stage's count as it stands; a plan stage's claim on the issue track moves
    the chain to the spec track for this run, as a review's spec change does;
  - the job log gets the record of spec 393 AC-5 with `outcome: "withdraw"`.

  A `withdraw` is not a failed run, not an escalation and not a refusal, and
  it changes no bound and resets no count.

- AC-3. **The `withdraw` mode and the `withdrawn` result.** Given the spec
  stage runs in mode `withdraw`, when it finishes, then it returns either
  `{ "verdict": "withdrawn", "pr_number": <n>, "head_sha": "<40 hex>",
  "findings": [] }` with no other field, or a question under the prompt's
  usual rules. Its prompt (`agents/stages/spec.md`) gives the mode one entry
  under **What to do in each mode.**, which says that the stage opens a pull
  request from `spec-<n>` into `main`, its body starting `Refs #<n>` with no
  closing keyword, that:

  1. removes from each design's `## Children` every bullet the check named:
     each planned bullet recording `issue: #<n>`, and, with ground
     `closing_condition`, each file bullet recording `(issue #<n>)` together
     with every file of that spec's directory;
  2. removes the withdrawn bullet's slug or spec path from every sibling
     `after:` that names it, deleting the `after:` line when it named nothing
     else;
  3. in a design under `docs/designs/`, brings text outside `## Children`
     that names the withdrawn child in line with its removal;
  4. adds no bullet, no spec, no ADR and no other file, and changes nothing
     else.

  The driver refuses, as a failed run of the spec stage counted as any:
  `withdrawn` outside mode `withdraw` (`result: withdrawn outside withdraw
  mode`); any verdict other than `withdrawn` or `question` in mode `withdraw`
  (`result: <verdict> in withdraw mode`); a pull request that is not open from
  `spec-<n>` at `head_sha` (`result: pr mismatch`, as for `revised`); and a
  pull request body that fails the spec stage's body rules. It writes no
  `Spec:` line and checks no reserved number for a `withdrawn` result.
  `schemas/scheduler/spec-result.json` carries the verdict, and the spec
  mode type gains `withdraw`.

- AC-4. **The withdrawal's scope.** Given a chain whose kept claim is waiting
  on a withdrawal pull request, when the scheduler judges that pull request's
  scope (on the `withdrawn` result, on each fix's result, at verify, and for
  an out-of-scope verdict under spec 060), then it uses the withdrawal scope
  and not the spec-track scope of spec 006 AC-22: a changed path is in scope
  only when it is

  1. a file under `docs/designs/` whose name ends `.md`;
  2. `docs/product-spec.md` or `docs/delivery-system-design.md`, changed only
     inside its `## Children` section, judged against `origin/main` as the
     spec-track scope judges a top design's `## Children`; or
  3. a file deleted from the directory of a spec whose file bullet, recording
     `(issue #<n>)`, the same diff removes from a design's `## Children`.

  Every other path is a violation, handled as a spec-track violation is
  (spec 006 AC-22: the first goes to the fix stage, a second follows the
  spec-track rule). Which bullets the diff removes is the review's to judge
  (AC-5) and the check's after the merge (AC-6); the scope judges paths.

- AC-5. **The review of a withdrawal.** Given a withdrawal pull request
  reaches the review stage, when its input is built, then the review runs
  with the spec profile as for any spec pull request, and its input names
  the pull request as a withdrawal and holds the kept claim and the first
  check's reasoning. `agents/profiles/spec/review-criteria.md` gains, after
  criterion 15, criterion 16:

  > 16. A withdrawal pull request (its review input says it is one) has no
  > spec: criteria 1 to 3, 9 to 13 and 15 do not apply to it. It removes from
  > `## Children` each bullet that the check's reasoning names and no other,
  > deletes the files of the spec of each file bullet it removes and no other
  > spec, removes each withdrawn slug or path from every sibling `after:`,
  > adds no bullet, spec or ADR, and changes outside `## Children` only text
  > of a design under `docs/designs/` that names the withdrawn child. A
  > withdrawal that does anything else, or that leaves a bullet the check
  > named, is a finding under this criterion.

  Criteria 4 to 8 and 14 apply to a withdrawal as the following clause reads
  them, and only so:

  > Read for a withdrawal, criterion 5 allows the paths of the withdrawal
  > scope (the pull request's input names them: files of `docs/designs/`, the
  > `## Children` section of `docs/product-spec.md` or
  > `docs/delivery-system-design.md`, and files deleted from the spec
  > directory of a withdrawn file bullet), and deleting a withdrawn spec's
  > files, `spec.md` included, is not an edit that needs a mark; criterion 8
  > does not count the part of a design that a withdrawn child covered as
  > uncovered, and its `after:` rule asks only that each remaining `after:`
  > be justified.

  Criterion 16 carries this clause as its last paragraph.

- AC-6. **After the withdrawal merges, the check runs again.** Given the
  withdrawal pull request merges, when the chain takes the merge, then the
  branch `spec-<n>` is deleted as after any spec merge, the merge is recorded
  as any other spec merge (spec 253 AC-4), and, in place of the spec-present
  and UI-design gates on `main`, the chain runs the `no-change-check` stage on
  the kept claim. Its input is that of spec 393 AC-4 plus the withdrawal pull
  request's number, title and changed paths and the first check's reasoning,
  and the tree it reads is `origin/main` fetched after the merge. Then:

  - **`confirm`:** the actions of spec 393 AC-5, in its order, and its
    comment with one more line after the `**Merged pull requests:**` line's
    place: `**Planned work withdrawn by:** #<k>`, `<k>` the withdrawal pull
    request. The job log record is that of spec 393 AC-5 with `outcome:
    "confirmed"`.
  - **`refuse`, or `withdraw`, or the second failed run:** the issue stays
    open and claimed and nothing is written on it; the chain drops the claim
    and records the refusal (spec 393 AC-6, so a later claim on the chain
    fails by its AC-3 check 1); the history gets `no-change check refused
    after withdrawal #<k>: <reasoning>`; the job log gets the record of spec
    393 AC-5 with `outcome: "refused"`; and the chain runs the spec stage on
    the spec track in mode `write`, whichever stage made the claim, since
    `main` no longer plans the issue's work. A `withdraw` here is read as a
    refusal with its own reasoning.

- AC-7. **No other way to the close, and no bound moved.** Given any chain,
  when it ends, then the close and comment of spec 393 AC-5 happen only after
  a `confirm`, from the first check or from the check after a withdrawal.
  The withdrawal pull request is a spec-track pull request in every other
  respect: its verify, fixes, conflicts, required checks, refusals and bounds
  are the spec track's, and a chain that exhausts them is abandoned as today,
  with the issue left open. The chain's reserved spec and ADR numbers stay
  held until the chain ends, and are released then as spec 393 AC-5 says. A
  spec pull request merged outside mode `withdraw` that holds neither a spec
  nor a split still takes `specMerged`'s third path, unchanged.

- AC-8. **The prompts and the design say so.** Given the implementation is
  done, then:

  - in `agents/stages/spec.md` and `agents/stages/plan.md`, the paragraph
    headed `**An issue that needs no change.**` adds that a bullet on `main`
    that records the issue is no reason to hold back a claim or to withdraw
    the bullet first: the stage claims, and when the check finds that only
    such a bullet is left, the chain runs the spec stage in `withdraw` mode and
    checks the claim again once that pull request merges; a spec pull request
    that only withdraws a bullet, outside that mode, is not a way to end the
    issue. The spec prompt also lists the `withdrawn` result among its result
    shapes and gives the mode's entry of AC-3;
  - in `docs/delivery-system-design.md` section 4, the paragraph headed
    `**An issue that needs no change.**` gains, before its sentence
    `Abandonment and the bounds are unchanged.`, this sentence:

    > When the reviewer finds that only a bullet on `main` still plans the
    > work, the spec stage withdraws it in a spec PR, and the reviewer checks
    > the claim again once that PR merges.

    and its closing mark becomes
    `*(author's call: ADR 0047, ADR 0055, spec 393, spec 541)*`. No other
    statement of the design changes.

## 4. Interfaces and files

Changed or added by the implementation:

- `agents/stages/no-change-check.md`: the third verdict and its rules (AC-1).
- `agents/stages/spec.md`: the `withdraw` mode, the `withdrawn` result shape
  and the paragraph's addition (AC-3, AC-8).
- `agents/stages/plan.md`: the paragraph's addition (AC-8).
- `agents/profiles/spec/review-criteria.md`: criterion 16 (AC-5).
- `tools/scheduler/src/`: the result types and their validation, in
  `tools/scheduler/src/types.ts` (the check's verdict, the spec result's
  verdict, the spec mode); the machine's rows for `withdraw`, the
  `withdrawn` result, the merge of a withdrawal and the check after it, in
  `tools/scheduler/src/chain/machine.ts` and
  `tools/scheduler/src/chain/types.ts` (the kept claim's withdrawal state and
  the job log outcome); the driver's checks on `withdrawn`, the withdrawal
  scope, the review's and the check's input, in
  `tools/scheduler/src/chain/driver.ts`; the comment's added line in
  `tools/scheduler/src/chain/no-change.ts`; and the withdrawal scope, beside
  the other scope gates under `tools/scheduler/src/gates/`.
- `tools/scheduler/test/`: new tests for AC-1 to AC-7 (the plan names the
  files, for example a new end-to-end chain file
  `tools/scheduler/test/e2e-no-change-withdrawal.test.ts`), and these
  existing tests, which the change makes false or which must gain an
  assertion:
  - `tools/scheduler/test/no-change.test.ts`: its test that the check's
    result has two verdicts (AC-1), and the comment's tests (AC-6);
  - `tools/scheduler/test/stages.test.ts`: its test that the check's prompt
    holds the result line `{ "verdict": "confirm" | "refuse", ... }` (AC-1),
    and its test of the spec and plan prompts' `no_change` paragraph, which
    gains the phrases of AC-8;
  - `tools/scheduler/test/schema.test.ts`: the regenerated schemas (AC-1,
    AC-3).
- `tools/recovery/test/governance.test.ts`: its test "the review criteria
  end with criterion 15", which asserts that no line starts `16. `; it
  becomes a test that criterion 15 keeps its phrases and criterion 16 follows
  it (AC-5).
- `schemas/scheduler/`: the regenerated spec result, no-change check result,
  stage input and claim schemas.
- `docs/delivery-system-design.md`: the sentence and the mark of AC-8.

Tests that pin what this spec amends. The search for `spec 393` in the test
files found `tools/scheduler/test/no-change.test.ts`,
tools/scheduler/test/e2e-no-change.test.ts,
`tools/scheduler/test/stages.test.ts` and the two adapter tests; of these the
first and the third are listed above, and the others need no change: the
end-to-end file's refusals stay refusals, and the adapter tests assert the
check's read-only tools, which do not change. The search for the criteria
file found the governance test listed above; the other hits read the
criteria file's citation form, which does not change.

No persistent data store is added, moved or reclassified: the kept claim's
withdrawal state is a field of the chain's state in the existing claim
record, as spec 393's claim is.

Sensitive paths (per the list of sensitive paths): everything above except
`schemas/scheduler/` is sensitive, so the implementation gets the security
review as well as the ordinary one. The change touches neither the security
review's criteria nor what decides that a sensitive diff gets that review.

## 5. Verification

- Tests that `pnpm test` runs, so CI's required `test` check carries them:
  - the check's result accepts `withdraw` and still refuses an empty
    reasoning, another verdict and another field (AC-1);
  - a first check's `withdraw` on a spec stage's claim and on a plan stage's
    claim runs the spec stage in mode `withdraw` with the history line, the
    job log record and the attempt counts of AC-2, records no refusal, and
    writes nothing on the issue;
  - the driver refuses each wrong result of AC-3 with its reason, and a
    `withdrawn` result in mode `withdraw` goes to verify with no `Spec:` line
    written;
  - the withdrawal scope admits a removed planned bullet in a design under
    `docs/designs/`, a `## Children` change in a top design and the deleted
    files of a withdrawn file bullet's spec, and refuses a change outside
    `## Children` of a top design, a new file and a deleted spec whose file
    bullet the diff keeps (AC-4);
  - the review's input of a withdrawal names it as one and holds the claim
    and the check's reasoning (AC-5);
  - after the withdrawal merges, the check runs on the kept claim with the
    input of AC-6 and no spec-present gate; its `confirm` produces spec 393
    AC-5's actions in order with the comment's added line; its `refuse`, its
    `withdraw` and its second failed run each run the spec stage in mode
    `write` with the history line, and a later claim then fails by spec 393
    AC-3 check 1 (AC-6);
  - a chain with a withdrawal that exhausts the spec track's bounds ends
    abandoned with the issue open, and a spec pull request merged outside
    mode `withdraw` with no spec and no split still escalates (AC-7);
  - one end-to-end chain file runs a spec stage's claim through `withdraw`,
    the withdrawal pull request's merge and a confirming check to a closed
    issue;
  - the stage definitions test finds the result line of AC-1 and its rules in
    the check's prompt, the `withdrawn` shape and the mode's entry in the
    spec prompt, and the phrases of AC-8 in the spec and plan prompts;
  - the governance test finds criterion 16 after criterion 15.
- The review, by reading the pull request's head and diff: criterion 16 reads
  as AC-5 gives it and criteria 1 to 15 are unchanged; the design sentence
  and mark are as AC-8 gives them and nothing else in
  `docs/delivery-system-design.md` changes.
- The implement stage runs `pnpm test:affected` and reports its output, as
  for every implementation.

## 6. Open decisions

None.
