# 389. A spec or design pull request's description is checked again after every fix run

Status: written 2026-12-23 for issue #971. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks one landed spec's text, spec 060 AC-6
([060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)),
whose verdict is not honoured when the fix's description fails its check
(AC-3). Marks no other landed spec's text:
[006-no-human-stops](../006-no-human-stops/spec.md) AC-21 and
[029-design-stage](../029-design-stage/spec.md) AC-2 give the checks on the
spec stage's and the design stage's own result, and
[222-fix-brings-pr-description-up-to-date](../222-fix-brings-pr-description-up-to-date/spec.md)
AC-3 and AC-4 give what the fix prompt says; all of these stay as they are.
This spec adds a check on another result, the fix stage's.
Not a correction of a landed spec (spec 200): no landed criterion has the
scheduler read the description after a fix run.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the fix loop runs with no human stop, so nobody reads a
description between a fix and the merge) and section 10 ("Small work skips
layers": a bug spec hangs directly off a top design);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-21 (a spec PR whose
body holds a closing keyword for any issue is a failed spec run);
[029-design-stage](../029-design-stage/spec.md) AC-2 (the design PR's body
starts with `Refs #<issue>` and closes no issue);
[222-fix-brings-pr-description-up-to-date](../222-fix-brings-pr-description-up-to-date/spec.md)
AC-1 to AC-4 (every fix run reads the description and rewrites it);
[341-done-chain-closes-its-issue](../341-done-chain-closes-its-issue/spec.md)
AC-2 and AC-3 (the scheduler closes the issue of a merged implementation PR
itself and does not rely on the description's closing keyword).

## 1. Goal

A spec or design pull request never reaches the merge with a description
that a fix run left closing an issue, or, on a design pull request, without
its `Refs #<issue>` first line. The scheduler applies to every fix result on
those two tracks the same rules it applies to the spec and design stages'
results, and a description that fails them goes back to the fix stage with
the failure named.

### What is wrong today

- The scheduler reads a pull request's body for these rules in two places
  only, both in `tools/scheduler/src/chain/driver.ts`: `specEvent` fails a
  spec result whose PR body matches `CLOSING_KEYWORD`, and `designEvent`
  fails a design result whose PR body does not start with `Refs #<issue>` or
  matches `CLOSING_KEYWORD`.
- A fix result goes through `codeEvent`, which binds the PR with `prBound`
  (and so already holds the body) and judges the head and the scope. It
  never looks at the body. The `fix` case of `stage_ok` in
  `tools/scheduler/src/chain/machine.ts` reads the result's head, its scope
  and its `out_of_scope` verdict.
- Spec 222 has every fix run rewrite the description. What keeps the rule
  after that is one sentence of the fix prompt (spec 222 AC-3). A fix run on
  a spec PR that writes a line such as `Resolves #490's review finding`
  leaves a body GitHub reads as closing #490 when the spec PR merges, before
  the implementation exists, and nothing notices.

### The fix

The body rules move into one function that the three places share. After a
fix run on the spec or design track, the driver applies it to the body it
already read and puts the outcome on the fix's `stage_ok` event. The machine
applies the result as it does today (the commits are sound) and, when the
description fails, runs the fix stage again with an input that says what is
wrong with the description. This is how a scope violation after a fix is
handled, and for the same reason: it is repairable work on the pull request.

A failed run was considered and rejected. A failed fix run goes straight to
the escalation ladder (`escalate` in the `stage_failed` rule): it spends the
branch's rescue, the rescue is given the earlier fix input and not the
reason, and a second slip on the spec track abandons the spec. That is too
much for a sentence in a description, and it does not tell the next run
what to repair.

## 2. Out of scope

- The implementation track. AC-5 says what holds there and why no check is
  added.
- A check at the merge, or anywhere else than on a fix result. Between a
  fix result and the merge only verify and the reviews run, and neither can
  edit a description (the review stages have no shell). A fix run that edits
  the description and then ends without a result (a failure, a timeout, a
  question) is followed by another fix run, whose result is checked, or by
  the end of the pull request. The one exception is a pending conflict the
  driver finds gone with no new commit, which goes to verify without a fix
  result; a run that made no commit is told not to edit the description
  (spec 222 AC-4), and that case stays as it is. A description edited by
  hand is the editor's.
- The first line of a spec pull request. `specEvent` does not check it
  today, and the fix check on the spec track is the same rule as
  `specEvent`'s, no more.
- The `Track: correction` line of a correction PR's description (spec 200
  AC-7), which the review reads.
- `agents/stages/fix.md`. The prompt already tells a fix run to keep the
  first line and to write no closing keyword; it is not changed.
- What `CLOSING_KEYWORD` matches. The expression stays as it is.
- The reasons with which a spec or a design result fails for its body. They
  stay word for word (AC-1).

## 3. Acceptance criteria

- AC-1. **One function holds the body rules.** Given
  `tools/scheduler/src/chain/driver.ts`, then one exported function (called
  `prBodyFailures` here) takes the track (`spec` or `design`), the issue
  number and a PR body, and returns the rules the body fails, in this order:
  - on the design track only, the body does not start with `Refs #<issue>`;
  - on both tracks, the body matches `CLOSING_KEYWORD`.

  `specEvent`, `designEvent` and the check of AC-2 all take their verdict
  from it, so the three cannot differ. A spec result and a design result
  fail at the same place among their checks as today, for the first rule
  the function returns, with the reasons of today word for word:
  `result: spec PR body closes an issue`,
  `result: invalid: design PR body does not start with Refs #<issue>` and
  `result: design PR body closes an issue`.

  Each failure also has a sentence for a fix input:
  - ``it does not start with `Refs #<issue>` ``, with the issue's number;
  - ``it holds a closing keyword before an issue reference: `<match>` ``,
    where `<match>` is the whole text of the first match of
    `CLOSING_KEYWORD` in the body, each run of whitespace in it written as
    one space (for the body `Refs #7\n\nResolves #490's review finding` it
    is `Resolves #490`).

- AC-2. **The driver judges the description of every fix result on the spec
  and design tracks.** Given `codeEvent` judging a fix result on a claim
  whose track is `spec` or `design`, when the result does not escalate and
  none of the checks that fail a fix result today has failed it (the PR
  binding, a moved spec, a held ADR number, an answer not recorded or not
  marked), then the driver applies the function of AC-1 to the body of the
  pull request that `prBound` returned, making no further request, and the
  `stage_ok` event it returns carries `body`:
  - `{ ok: true }` when the function returns no failure;
  - `{ ok: false, reason }` otherwise, `reason` being the fix-input
    sentences of every failure, in order, joined with `; `.

  A description that fails is never a `stage_failed` of the fix stage. The
  rule holds for every caller of `codeEvent` with a fix result: the result
  of a run that just ended, a kept result judged after a restart, and the
  result the driver makes for kept commits when a conflict is found gone
  (`checkConflictGone`). A fix result that escalates is returned before the
  PR is bound, as today, and carries no `body`; the fix run that resumes
  after the answer returns a result, and that one is judged.

  The `stage_ok` event of the fix stage in
  `tools/scheduler/src/chain/types.ts` gains the optional field
  `body?: { ok: true } | { ok: false; reason: string }`.

- AC-3. **A description that fails goes back to the fix stage.** Given the
  `fix` case of `stage_ok` in `tools/scheduler/src/chain/machine.ts` and an
  event whose `body` is `{ ok: false, reason }`, then:
  - the rule for a pending conflict left unresolved (`conflictUnresolved`)
    comes first and is unchanged;
  - an `out_of_scope` verdict on the result is not honoured: the history
    gets the note
    `out_of_scope ignored: the pull request's description fails its check`
    and the result is applied as a fix. Honouring it would block the chain
    and later verify and merge the PR with no further fix result;
  - the result is applied exactly as today: the PR's head becomes the
    returned head, the fix or the conflict round is counted, and every
    other field of the state is set as for a fix result without `body`;
  - the history gets the note
    `fix: the description of PR #<n> fails its check: <reason>`;
  - when the scope gate passes, the next step is `toFix` with the text of
    AC-4: a fix run whose input is that text, or, at the fix bound, the
    escalation of today with that text as the stuck fix's input;
  - when the scope gate fails, the scope route of today applies unchanged
    (a fix run for the violation, or the escalation on a second violation),
    and the fix input it passes is the scope text of today, a blank line,
    and the text of AC-4, so that one run repairs both.

  The fix run that repairs the description returns a result like any other,
  and that result is judged under AC-2 again. The loop is bounded by the fix
  bound of today, since every such result counts as a fix.

- AC-4. **The fix input names the failure.** Given a PR number and the
  `reason` of AC-2, then one exported function of
  `tools/scheduler/src/chain/machine.ts` (called `descriptionFixText` here)
  returns this text, on one line, with `<n>` and `<reason>` filled in:

  ```
  The description of pull request #<n> fails the scheduler's check: <reason>. Edit the description to correct this, also when this run makes no commit, and change no file for this item. The description of a spec or design pull request holds no closing keyword (`close`, `fix`, `resolve` and their other forms) directly before an issue reference, because GitHub would close that issue when this pull request merges; reword such a sentence so that the keyword no longer stands before the reference.
  ```

  The words "also when this run makes no commit" are there because the fix
  prompt tells a run not to edit the description when it made no commit and
  no statement in it is untrue (spec 222 AC-4); here the edit is the item
  the run is given. The text holds no `@` and nothing from the description
  but the match of AC-1, which can hold only a keyword and an issue
  reference.

- AC-5. Amended by [537-implementation-pr-closes-only-its-issue](../537-implementation-pr-closes-only-its-issue/spec.md) AC-2: the driver now judges an implement or issue-track fix result's description for a closing keyword before another issue's reference, and still not its first line. **The implementation track is as it was.** Given `codeEvent` judging
  an implement result, or a fix result on a claim whose track is `issue`
  (an ordinary implementation PR or a correction PR), then the event carries
  no `body`, the driver judges nothing in the description, and the
  transition is as today, whatever the description's first line is and
  whatever closing keyword it holds. The reasons:
  - the first line `Closes #<issue>` is not what closes the issue any more.
    When the chain ends done, `ensure_closed` reads the issue and closes it
    if the merge left it open (spec 341 AC-2 and AC-3), so a fix run that
    drops the line loses nothing the scheduler relies on;
  - a closing keyword for the PR's own issue is what that description is
    meant to hold, so the rule of the other two tracks cannot be applied to
    it as it stands.

- AC-6. Amended by [537-implementation-pr-closes-only-its-issue](../537-implementation-pr-closes-only-its-issue/spec.md) AC-5: an implement result and an issue-track fix result now carry `body` too, and one that passes changes nothing. **A description that passes changes nothing.** Given a fix result on
  the spec or design track whose PR body passes, then the event carries
  `body: { ok: true }` and the machine's transition is the one of today for
  the same event without `body`. An event without `body` (the
  implementation track, an escalation) is handled as today.

- AC-7. Amended by [537-implementation-pr-closes-only-its-issue](../537-implementation-pr-closes-only-its-issue/spec.md) AC-7: the issue-track fix test's body `Fixes #3` names another issue and now goes back to the fix stage, so that test closes only its claim's own issue. **Tests.** Given the tests under `tools/scheduler/test/`, then
  `pnpm test` runs tests that assert each of these:
  - the function of AC-1: for the spec track, `Refs #7` and `The spec` pass
    and `Refs #7\n\nResolves #490's review finding` fails with the match
    `Resolves #490`; for the design track, `Refs #7` passes, `The design`
    fails the first rule only, and `The design\nFixes\no/r#7` fails both,
    in order, the match written `Fixes o/r#7`;
  - through the driver, a fix run on a spec-track claim whose PR body is
    `Refs #7\n\nResolves #490's review finding`: the claim is left in stage
    `fix`, not failed; its PR's head is the head the run returned; `fixes`
    is one more than before; `pendingFixInput` equals the text of AC-4 for
    that PR and reason; and the history holds the note of AC-3 and no line
    containing `failed:`;
  - through the driver, a fix run on a design-track claim whose PR body
    does not start with `Refs #7`: the same, with the reason of the first
    rule; and one whose body is `Refs #7`: the chain goes on to verify as
    today;
  - through the driver, a fix run on an issue-track claim whose PR body is
    `Fixes #3` with no `Closes #7` line: the chain goes on to verify, and
    the state holds no description note (AC-5);
  - in the machine, a fix `stage_ok` with `body` not ok and an
    `out_of_scope` verdict that would be honoured without it: the stage is
    `fix`, not `blocked`, and the history holds the note of AC-3;
  - in the machine, the same event with a failing scope: the fix input is
    the scope text, a blank line and the text of AC-4, and
    `scopeViolations` is 1;
  - in the machine, the same event with `fixes` at the bound after it is
    counted: the step is the escalation of today (a rescue fix run while a
    rescue is left) and its fix input is the text of AC-4;
  - in the machine, a fix `stage_ok` with `body: { ok: true }` gives the
    same state and actions as the same event without `body` (AC-6).

  The two existing tests of the spec and design results' body failures
  ("fails a spec PR whose body closes an issue, by number, owner/repo#N or
  URL (AC-21, D8)" and "fails a design PR body that closes an issue or does
  not start with Refs (AC-2)") pass with their assertions unchanged. An
  existing test that runs a fix on a design-track claim whose fake PR has
  no body (the driver harness gives a PR the empty body unless a test sets
  one) would now be sent back to the fix stage: such a test gives its PR a
  body starting with `Refs #7`, in the test or in the harness's default for
  a design branch, and keeps its assertions. One such test is "runs the fix
  on the design PR under the design profile and the design stage's model
  (AC-3)".

- AC-8. **Nothing else changes.** Given the implementation PR, then
  `pnpm test` from the repository root passes; `CLOSING_KEYWORD`, the fix
  bound, the scope gates and the prompts are unchanged; and no check that
  fails a spec, design or fix result today is removed or loosened.

## 4. Interfaces and files

The implementation changes or adds:

- `tools/scheduler/src/chain/driver.ts`: the function of AC-1, its use in
  `specEvent` and `designEvent`, and the check of AC-2 in `codeEvent`.
- `tools/scheduler/src/chain/types.ts`: the `body` field of the fix stage's
  `stage_ok` event (AC-2).
- `tools/scheduler/src/chain/machine.ts`: the route of AC-3, the ignored
  `out_of_scope` verdict, and the function of AC-4.
- `tools/scheduler/test/`: the tests of AC-7, in the existing driver and
  machine test files or new ones, and the body given to the fake PR of an
  existing design-track fix test or to the driver harness's default (AC-7).

Tests that pin what changes: the two tests AC-7 names assert the spec and
design results' failure reasons, which AC-1 keeps, so they need no change;
they are in the driver tests under the directory listed above. No test
asserts that a fix result ignores the description. A search of the tests
for the reasons, for `CLOSING_KEYWORD` and for the fake PR's body found no
other assertion this change makes false, beyond the design-track fix tests
without a body that AC-7 describes.

No state field is added: the fix input is carried by `pendingFixInput`, as
for every fix. No new request to GitHub: the body is the one `prBound`
already reads. No prompt, stage definition, profile or workflow changes.

Sensitive paths this spec touches (agents/sensitive-paths.txt): everything
under tools/scheduler/, so the implementation PR gets the security review.
It adds a check and removes none. It does not touch `isSensitive`, the
selection of the security review, the listed-in-the-spec rule of the scope
gate, the security profile or the list of sensitive paths (security
criterion 5), and it plans no change to the charter or to a protected
maintainer decision.

The spec PR adds this file and lists it under the Children heading of its
parent design.

## 5. Verification

- CI's required `test` check runs `pnpm test`, which runs the tests of AC-7
  and the two existing tests AC-7 names (AC-1 to AC-8).
- The implement stage runs each new test file, or the changed ones, once on
  the tree before its change to the sources and reports in the pull
  request's description which of the new tests fail there. The review reads
  that report as a claim; every criterion is also held by a test of AC-7 or
  by the reading checks below.
- Reading checks, made by the review on the head, the list of changed files
  and the diff it is handed:
  - the changed files are the three source files of section 4 and files
    under the test directory of section 4, and no other;
  - `specEvent`, `designEvent` and the fix check in `codeEvent` all call
    the one function of AC-1, and the body's rules are written nowhere
    else in the driver;
  - the diff changes neither the expression `CLOSING_KEYWORD` nor the three
    failure reasons of AC-1;
  - in the `fix` case of `stage_ok`, a failing `body` leaves the result
    applied and counted as any fix result, and an `out_of_scope` verdict
    beside it ends in the note of AC-3 and never in a block;
  - the diff of the two existing tests AC-7 names, if any, changes no
    assertion.

## 6. Open decisions

None.
