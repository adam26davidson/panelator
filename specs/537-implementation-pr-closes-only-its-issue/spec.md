# 537. An implementation pull request's description closes no issue but its own

Status: written 2026-12-27 for issue #1629. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks three criteria of one landed spec,
[389-fix-result-checks-pr-body](../389-fix-result-checks-pr-body/spec.md)
(built, issue #971 closed): AC-5 (the implementation track judged nothing in
the description), AC-6 (an event without `body` was the implementation
track's) and AC-7 (its test that an issue-track fix whose description is
`Fixes #3` goes on to verify). Each mark points to the criterion here that
says what applies now. Marks no other landed spec's text: spec 389 AC-1 to
AC-4 (the spec and design tracks' rules and their fix input) stay as they
are, and so does every rule of the fix prompt.
Not a correction of a landed spec (spec 200): spec 389 AC-5 asks that the
implementation track judge nothing in the description, and this spec
changes what that criterion asks.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the fix loop runs with no human stop, so nobody reads a
description before the merge) and section 10 ("Small work skips layers": a
bug spec hangs directly off a top design);
[389-fix-result-checks-pr-body](../389-fix-result-checks-pr-body/spec.md)
AC-1 to AC-5 (the body rules, the route back to the fix stage, and why the
rule of the spec and design tracks could not be applied to an implementation
description as it stood);
[341-done-chain-closes-its-issue](../341-done-chain-closes-its-issue/spec.md)
AC-2 and AC-3 (the scheduler closes its own issue at the end of a done
chain, whatever the description says).

## 1. Goal

An implementation pull request never reaches the merge with a description
that would make GitHub close an issue other than the chain's own. The
scheduler judges the description of every implement result and of every fix
result on the implementation track: a closing keyword before a reference to
the chain's own issue is allowed, and one before any other issue reference
sends the pull request to the fix stage with the match named, by the route
spec 389 gives the spec and design tracks.

### What is wrong today

- `prBodyFailures` in `tools/scheduler/src/chain/driver.ts` takes the
  tracks `spec` and `design` only. `codeEvent` returns an implement result's
  `stage_ok` before it reads the body, and applies `prBodyFailures` to a fix
  result's body only when the claim's track is `spec` or `design` (spec 389
  AC-2 and AC-5).
- A description on the implementation track is written by the implement
  run and rewritten by every fix run (spec 222). The implement prompt
  (`agents/stages/implement.md`) says only that the body starts with
  `Closes #<issue>`. The fix prompt (agents/stages/fix.md) tells a fix run
  to write no closing keyword before any other issue reference, and nothing
  checks that it did.
- A description holding, for example, `This also fixes #1580` closes #1580
  when the pull request merges. No chain built #1580's change and no stage
  judged that it is done; the scheduler records nothing about it, since it
  closes only its own issue (spec 341) and reads no other closed issue.

### The fix

`prBodyFailures` gains the track `issue` with one rule: the description
holds no match of `CLOSING_KEYWORD` whose reference names an issue other than
the chain's own. `codeEvent` applies it to the body that `prBound` already
read, for implement and fix results on the implementation track alike, and
puts the outcome on the `stage_ok` event as spec 389 does for the other two
tracks. The machine routes a failing description to the fix stage with a
fix input written for the implementation track. A failed run was rejected
for the reasons spec 389 section 1 gives; for an implement result it would
also discard a whole implementation for one sentence of its description.

## 2. Out of scope

- The first line of an implementation description. `Closes #<issue>` is
  still asked by the implement prompt and still not checked: the scheduler
  closes its own issue itself (spec 341 AC-2 and AC-3), so a missing line
  loses nothing (spec 389 AC-5's first reason, which stays).
- The spec and design tracks: their rules, reasons, sentences and fix input
  (spec 389 AC-1 to AC-4) stay word for word.
- What `CLOSING_KEYWORD` matches. The expression stays as it is; the new rule
  reads its matches.
- Commit messages and the pull request's title. The scheduler merges with
  `merge_method: "squash"` and gives GitHub no commit message, so the
  squashed message is made by the repository's setting; whether it can carry
  a branch commit's closing keyword is not judged here.
- A check at the merge, for the reasons spec 389 section 2 gives: between a
  judged result and the merge only verify and the reviews run, and neither
  edits a description.
- The fix prompt (agents/stages/fix.md), which already holds the rule
  (spec 222 AC-3).

## 3. Acceptance criteria

- AC-1. **The body rule of the implementation track.** Given
  `prBodyFailures` in `tools/scheduler/src/chain/driver.ts`, then its track
  parameter takes `spec`, `design` or `issue`, and it takes a fourth,
  optional parameter `repo`, the repository's `owner/name` (the driver
  passes `deps.cfg.repo`). On the tracks `spec` and `design` the function
  returns what it returns today, whatever `repo` is. On the track `issue`
  it returns at most one failure:
  - it reads every match of `CLOSING_KEYWORD` in the body, in order (with a
    copy of the expression carrying the `g` flag, so that the exported
    `CLOSING_KEYWORD` and its other uses are unchanged);
  - a match names the PR's own issue when its reference is `#<issue>`,
    `<repo>#<issue>`, or `https://github.com/<repo>/issues/<issue>`, the
    number compared as a number and `<repo>` compared without regard to
    case; a reference with another number, another repository, or (with
    `repo` absent) any form but `#<issue>` names another issue;
  - the first match that names another issue is a failure with the reason
    `result: implementation PR body closes another issue` and the sentence
    ``it holds a closing keyword before another issue's reference: `<match>` ``,
    `<match>` being the whole match with each run of whitespace written as
    one space;
  - a body with no match, or whose matches all name the PR's own issue,
    returns no failure.

  For issue 7 and repository `o/r`: `Closes #7`, the empty body,
  `Closes #7\n\nSee #3`, `Fixes o/r#7`, `Closes O/R#7` and
  `Resolves https://github.com/o/r/issues/7` pass;
  `Closes #7\n\nThis also fixes #3` fails with the match `fixes #3`,
  `Closes #70` with `Closes #70`, `Closes x/y#7` with `Closes x/y#7`, and
  `Closes #7\nResolves\nhttps://github.com/x/y/issues/7` with
  `Resolves https://github.com/x/y/issues/7`.

- AC-2. **The driver judges every implementation description.** Given
  `codeEvent` judging an implement result, or a fix result on a claim whose
  track is `issue` (an ordinary implementation PR or a correction PR), when
  the result does not escalate and none of the checks that fail such a
  result today has failed it (the PR binding, `board_runs`, a moved spec, a
  held ADR number, an answer not recorded), then the driver applies
  `prBodyFailures("issue", claim.issue, body, deps.cfg.repo)` to the body of
  the pull request that `prBound` returned, making no further request, and
  the `stage_ok` event carries `body`: `{ ok: true }` when the function
  returns no failure, `{ ok: false, reason }` otherwise, `reason` being the
  failure's sentence. A failing description is never a `stage_failed`. The
  rule holds for every caller of `codeEvent`: a run that just ended, a kept
  result judged after a restart, and the result the driver makes for kept
  commits when a conflict is found gone. A result that escalates carries no
  `body`, as today.

  The `stage_ok` event of the implement stage in
  `tools/scheduler/src/chain/types.ts` gains the optional field
  `body?: { ok: true } | { ok: false; reason: string }`, and the comment on
  the fix stage's `body` no longer says it is absent on the issue track.

- AC-3. **A failing description goes to the fix stage.** Given the
  `implement` and `fix` cases of `stage_ok` in
  `tools/scheduler/src/chain/machine.ts` and an event whose `body` is
  `{ ok: false, reason }`, then the route of spec 389 AC-3 applies to the
  implement event as it does to the fix event, with these differences only:
  - the history note is `<stage>: the description of PR #<n> fails its check: <reason>`,
    `<stage>` being `implement` or `fix` as the event's stage;
  - on a claim whose track is `issue`, the description text that the route
    passes as the fix input (alone, or after the scope text and a blank line)
    is the text of AC-4, not spec 389 AC-4's;
  - an implement result counts no fix, as today; the fix run that follows
    counts one, so the loop is bounded by the fix bound of today.

  On a spec or design claim the route and its text are spec 389's,
  unchanged.

- AC-4. **The fix input of the implementation track.** Given a PR number,
  the claim's issue number and the `reason` of AC-2, then one exported
  function of `tools/scheduler/src/chain/machine.ts` (called
  `issueDescriptionFixText` here) returns this text, on one line, with
  `<n>`, `<issue>` and `<reason>` filled in:

  ```
  The description of pull request #<n> fails the scheduler's check: <reason>. Edit the description to correct this, also when this run makes no commit, and change no file for this item. The description of an implementation pull request may hold a closing keyword (`close`, `fix`, `resolve` and their other forms) directly before a reference to its own issue, #<issue>, and before no other issue reference, because GitHub would close that issue when this pull request merges; reword such a sentence so that the keyword no longer stands before the reference.
  ```

  The text holds no `@` and nothing from the description but the match of
  AC-1. `descriptionFixText` (spec 389 AC-4) is unchanged.

- AC-5. **A description that passes changes nothing.** Given an implement
  result or an issue-track fix result whose PR body passes, then the event
  carries `body: { ok: true }` and the machine's transition is the one of
  today for the same event without `body`.

- AC-6. **The implement prompt.** Given `agents/stages/implement.md`, then
  the sentence ending ``whose body starts with "Closes #<issue>".`` stays word
  for word and is followed by this sentence (wrapped as the file is):
  ``Write no closing keyword (`closes`, `fixes`, `resolves` and their other forms) before any other issue reference anywhere in the description: GitHub closes that issue when the pull request merges, and the scheduler sends such a description back to the fix stage.``

- AC-7. **Tests.** Given the tests under `tools/scheduler/test/`, then
  `pnpm test` runs tests that assert each of these:
  - the function of AC-1 on the track `issue` with every body AC-1 lists,
    passing or failing with the match named there, and the reason and
    sentence of a failure word for word; and, on the track `spec`,
    `prBodyFailures("spec", 7, "Closes #7", "o/r")` still fails with
    `result: spec PR body closes an issue`;
  - through the driver, an implement run on an issue-track claim whose PR
    body is `Closes #7\n\nThis also fixes #3`: the claim is left in stage
    `fix`, not failed; its PR is the one the run returned; `fixes` is 0;
    `pendingFixInput` equals the text of AC-4 for that PR, issue 7 and the
    reason; the history holds the `implement:` note of AC-3 and no line
    containing `failed:`;
  - through the driver, a fix run on an issue-track claim whose PR body is
    `Fixes #3`: the claim is left in stage `fix` with `fixes` one more than
    before, `pendingFixInput` equal to the text of AC-4, and the `fix:` note
    of AC-3; and one whose body is `Closes #7`: the chain goes on to verify
    and the history holds no line containing `the description of PR`;
  - in the machine, an implement `stage_ok` with `body` not ok and a failing
    scope: the fix input is the scope text, a blank line and the text of
    AC-4, and `scopeViolations` is 1;
  - in the machine, an implement `stage_ok` with `body: { ok: true }` gives
    the same state and actions as the same event without `body` (AC-5);
  - `agents/stages/implement.md`, its whitespace runs read as one space,
    holds the sentence of AC-6.

  The existing test "leaves an issue-track fix's description alone" in
  `tools/scheduler/test/driver-1.test.ts` asserts what AC-2 makes false (its
  body `Fixes #3` names another issue than 7): it is replaced by the
  `Closes #7` case above, or changed to it. The tests of spec 389 in
  `tools/scheduler/test/fix-body-389.test.ts` and the two body tests of the
  spec and design results pass with their assertions unchanged. An existing
  test whose fake implementation PR has a body closing an issue other than
  its claim's would now be sent to the fix stage; such a test gives the PR a
  body that closes its own issue, and keeps its assertions.

- AC-8. **Nothing else changes.** Given the implementation PR, then
  `pnpm test` from the repository root passes; `CLOSING_KEYWORD`, the fix
  bound, the scope gates, `descriptionFixText`, the spec and design results'
  failure reasons and the fix prompt are unchanged; and no check that fails
  a spec, design, implement or fix result today is removed or loosened.

## 4. Interfaces and files

The implementation changes or adds:

- `tools/scheduler/src/chain/driver.ts`: the track `issue` and the `repo`
  parameter of `prBodyFailures` (AC-1), and the check of AC-2 in
  `codeEvent`.
- `tools/scheduler/src/chain/types.ts`: the `body` field of the implement
  stage's `stage_ok` event and the comment on the fix stage's (AC-2).
- `tools/scheduler/src/chain/machine.ts`: the route of AC-3 for the
  implement event, the note's stage, and the function of AC-4.
- `agents/stages/implement.md`: the sentence of AC-6.
- `tools/scheduler/test/driver-1.test.ts`: the issue-track fix test that
  AC-7 names, whose body `Fixes #3` AC-2 sends back.
- `tools/scheduler/test/stages.test.ts`: the assertion on the implement
  prompt (AC-7).
- `tools/scheduler/test/`: the other tests of AC-7, in existing driver and
  machine test files or a new one, and the body of any existing fake
  implementation PR that closes another issue than its claim's (AC-7).

Tests that pin what changes: a search of the tests for `prBodyFailures`,
`descriptionFixText`, `CLOSING_KEYWORD`, `implement.md`, `Closes #<issue>`
and fake PR bodies holding a closing keyword found one assertion this change
makes false, the driver-1 test above. The spec 389 tests assert the spec and
design tracks only and stay. The test of spec 523 AC-5 in stages.test.ts
asserts the substring ending ``whose body starts with "Closes #<issue>".``,
which AC-6 keeps. The two prompt tests that read implement.md in
tools/scheduler/test/workspace-config.test.ts and
tools/test-affected/test/wiring.test.ts assert other sentences and need no
change. The end-to-end fixtures found (e2e-stack.test.ts, e2e-firmware.test.ts
and the default `Closes #7` of the e2e routes helper) close their own
claim's issue.

No state field is added: the fix input is carried by `pendingFixInput`, as
for every fix. No new request to GitHub. No stage definition, profile,
workflow or other prompt changes.

Sensitive paths this spec touches (agents/sensitive-paths.txt): everything
under tools/scheduler/ and agents/, so the implementation PR gets the
security review. It adds a check and removes none. It does not touch
`isSensitive`, the selection of the security review, the listed-in-the-spec
rule of the scope gate, the security profile or the list of sensitive paths
(security criterion 5), and it plans no change to the charter or to a
protected maintainer decision.

The spec PR adds this file, marks spec 389 AC-5, AC-6 and AC-7, and lists
this spec under the Children heading of its parent design.

## 5. Verification

- CI's required `test` check runs `pnpm test`, which runs the tests of AC-7
  and the spec 389 tests AC-7 names (AC-1 to AC-8).
- The implement stage runs each new or changed test file once on the tree
  before its change to the sources and reports in the pull request's
  description which of the new tests fail there. The review reads that
  report as a claim; every criterion is also held by a test of AC-7 or by
  the reading checks below.
- Reading checks, made by the review on the head, the list of changed files
  and the diff it is handed:
  - the changed files are the files of section 4 and files under its test
    directory, and no other;
  - `specEvent`, `designEvent` and `codeEvent` take their body verdict from
    `prBodyFailures`, and the own-issue rule is written nowhere else in the
    driver;
  - the diff changes neither the expression `CLOSING_KEYWORD`, nor
    `descriptionFixText`, nor the failure reasons of spec 389 AC-1;
  - the diff of `agents/stages/implement.md` adds the sentence of AC-6 and
    changes no other line's words;
  - the diff of the spec 389 tests and the two body tests of the spec and
    design results, if any, changes no assertion.

## 6. Open decisions

None.
