# 222. A fix run brings the pull request's description up to date with the head it returns

Status: written 2026-12-11 for issue #490. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
Marks no landed spec's text:
[080-review-reads-pr-description](../080-review-reads-pr-description/spec.md)
AC-7 says which rule applies when a fix run edits the description, and that
rule stays as it is; no criterion says whether the run edits it, which is
what this spec adds.
Not a correction of a landed spec (spec 200): the fix adds a duty of the fix
stage that no landed criterion describes, so it needs this spec.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the fix loop runs with no human stop, so nobody corrects a
description between a fix and the next review) and section 10 ("Small work
skips layers": a tooling spec hangs directly off a top design);
[080-review-reads-pr-description](../080-review-reads-pr-description/spec.md)
AC-5 (the review judges the description and reports a contradicted statement
as a finding), AC-6 and AC-7 (what a description may claim);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-21 (a spec PR's body
refers to its issue with `Refs #<issue>` and holds no closing keyword);
[200-correction-track-one-pr](../200-correction-track-one-pr/spec.md) AC-7
(a correction PR's body has the line `Track: correction`).

## 1. Goal

After a fix run, the pull request's description is true of the head the run
returned: it no longer states what the run's commits made untrue, its
reported command output is not older than those commits, and it says what
the fix changed.

### What is wrong today

- `agents/stages/fix.md` has one sentence about the description: "When the
  run edits the pull request's description, it reports only commands this run
  actually ran, ..." (spec 080 AC-7). It says how to edit the description and
  never asks the run to edit it. `agents/stages/implement.md` is the only
  prompt that has a run write one.
- So after a fix the description is still the implement run's text. On PR
  #457 (issue #101) the review of 2026-11-22 found it saying "Not done: the
  app tests still serve the app from `console/test/harness.tsx` fakes" when
  the fix commit had already made that harness answer every request through
  the real handlers; it listed nothing the fix commit changed, and its test
  counts were from before that commit.
- The review stage is given that text as `{{pr_body}}` and reports each
  statement the head contradicts as a finding (spec 080 AC-5). Each stale
  statement therefore costs a review finding and another fix round, out of a
  bounded number, or it stays stale for whoever opens the PR.

### The fix

One paragraph in the fix prompt. After its push, a fix run reads the
description and edits it so that it describes the head the run returns:
untrue statements corrected, re-run commands' output replaced, a line added
for each item the run addressed. It keeps the lines the scheduler and GitHub
read, and edits nothing when there is nothing to bring up to date.

The fix stage has a shell and `gh` with the App's token, which already
carries `pull requests: write` (`agents/credentials.yaml`); the implement
stage opens the PR with the same access. Editing a description starts no CI
run (`.github/workflows/ci.yml` triggers on `pull_request` with the default
types, which do not include `edited`) and moves no head, so the chain's
verify and review steps after a fix are unchanged. A fix that changes only
the description returns the head unchanged, which the chain already accepts
on a review-finding fix (`tools/scheduler/src/chain/machine.ts`, the `fix`
case of `stage_ok`).

## 2. Out of scope

- The scheduler's code. The driver passes no description to the fix stage
  (spec 080 AC-3 stays: only the review run is given `pr.body`); the fix run
  reads it with `gh`. The driver does not check the description after a fix.
- `agents/stages/review.md`. The review already judges every statement in the
  description against what it can read; the citation it uses
  (`rule:agents/stages/implement.md`, or the criterion claimed) is unchanged.
- `agents/stages/implement.md`, and the spec and design stages, which also
  push to a pull request an earlier run opened. The issue reports the fix
  stage only.
- The fix result's schema, the `addressed` list and how the chain counts a
  fix or an unchanged head (specs 001, 060 and 101): unchanged.
- The description of any pull request already open or merged, PR #457's
  among them: no run goes back to correct one.
- The pull request's title, labels and comments.
- `docs/` beyond the `## Children` line of this spec; `docs/charter.md`.

## 3. Acceptance criteria

- AC-1. **The fix prompt asks for the edit.** Given `agents/stages/fix.md`,
  then it has a paragraph, placed directly before the paragraph that starts
  "When the run edits the pull request's description", which says in
  substance: after the run's push has succeeded and before it writes its
  result, the run reads the pull request's description
  (`gh pr view <number> --json body --jq .body`) and brings it in line with
  the head it returns, writing it back with
  `gh pr edit <number> --body-file <file>`, the file being outside the
  worktree so that it is never committed.
- AC-2. **What the edit changes.** The paragraph of AC-1 says the run:
  - corrects or removes every statement in the description that the head now
    contradicts, such as an item listed as not done that the run's commits
    did, or a file or behaviour described as it was before them;
  - where the description reports the output of a command the run ran itself
    (`pnpm test` and its counts among them), replaces that output with what
    this run observed;
  - marks as observed before this fix, or removes, any reported output that
    the run's commits could have changed and that the run did not observe
    again;
  - adds what this run changed: one line for each item it addressed, saying
    what was changed.
- AC-3. **What the edit keeps.** The paragraph says the run leaves every
  statement that is still true as it is; keeps the description's first line
  (`Closes #<issue>`, or `Refs #<issue>` on a spec or design pull request)
  and a `Track: correction` line where there is one; and writes no closing
  keyword (`closes`, `fixes`, `resolves` and their other forms) before an
  issue reference anywhere else, with the reason given: such words close
  that issue when the pull request merges.
- AC-4. **When nothing is edited.** The paragraph says the run does not edit
  the description when it made no commit and no statement in the description
  is untrue (an `out_of_scope` return among these cases), when it escalates,
  or when its push was rejected, since the description then would describe
  commits the pull request does not have.
- AC-5. **A failed edit does not fail the fix.** The paragraph says that when
  the edit fails, the run tries it once more, and when it fails again the run
  returns its result as usual and says so in `findings`.
- AC-6. **The rest of the prompt is unchanged.** Given `agents/stages/fix.md`
  after the change, then the sentence of spec 080 AC-7 ("When the run edits
  the pull request's description, it reports only commands this run actually
  ran, ...") is still there, word for word, directly after the new paragraph;
  the paragraph "The worktree is on the pull request's head. ..." is still
  directly followed by "Address each item" (spec 149 AC-6); the front matter
  and every other paragraph are as before; and the new paragraph holds no
  `{{...}}` placeholder. The 080 sentence governs what the run writes: text
  an earlier run wrote, which this run leaves in place under AC-3, stays that
  run's report.
- AC-7. **Tests.** Given `tools/scheduler/test/stages.test.ts`, then a test
  reads `agents/stages/fix.md`, collapses each run of whitespace to one
  space, and asserts that the text holds each of these, all of them before
  the 080 sentence's opening words "When the run edits the pull request's
  description":
  - `` gh pr view <number> --json body --jq .body `` and
    `` gh pr edit <number> --body-file `` (AC-1);
  - "that the head now contradicts", "replace that output with what you
    observed", "observed before this fix" and "one line for each item you
    addressed" (AC-2);
  - "Keep the first line", `` `Track: correction` `` and "no closing
    keyword" (AC-3);
  - "you made no commit", "your push was rejected" and "say so in
    `findings`" (AC-4, AC-5).
  The test also asserts that the 080 sentence is still in the file. The
  existing tests that read or render `fix.md` still pass, the spec 149 test
  among them.
- AC-8. **The suite passes.** Given the change, when `pnpm test` runs from
  the repository root, then it passes.

## 4. Interfaces and files

The implementation PR changes:

- `agents/stages/fix.md`: the paragraph of AC-1 to AC-5, prompt text only.
- `tools/scheduler/test/stages.test.ts`: the test of AC-7.

Nothing else. No scheduler source, schema, gate, bound or label rule changes.

The paragraph to add, which meets AC-1 to AC-5 and holds the phrases of AC-7.
The implementation may reword it where every criterion still holds, and may
break its lines anywhere:

```
**The pull request's description.** After your push has succeeded and before you write the
result, read the pull request's description (`gh pr view <number> --json body --jq .body`) and
bring it in line with the head you return, writing it back with
`gh pr edit <number> --body-file <file>` (a file outside the worktree, so it is never
committed):

- correct or remove every statement in it that the head now contradicts: an item listed as not
  done that your commits did, a file or behaviour described as it was before them;
- where it reports the output of a command you ran in this run (`pnpm test` and its counts among
  them), replace that output with what you observed;
- mark as observed before this fix, or remove, any reported output that your commits could have
  changed and that you did not observe again;
- add what this run changed: one line for each item you addressed, saying what you changed.

Leave every statement that is still true as it is. Keep the first line (`Closes #<issue>`, or
`Refs #<issue>` on a spec or design pull request) and a `Track: correction` line where there
is one, and write no closing keyword (`closes`, `fixes`, `resolves` and their other forms)
before an issue reference anywhere else: those words close that issue when the pull request
merges. Do not edit the description when you made no commit and no statement in it is untrue
(a head returned unchanged with `out_of_scope` among these cases), when you escalate, or when
your push was rejected: it would then describe commits the pull request does not have. If the
edit fails, try it once more; if it fails again, return your result as usual and say so in
`findings`.
```

`<number>`, `<file>` and `<issue>` are written as shown: they are not
template placeholders, and `renderPrompt` leaves them alone. The run takes
the number from the prompt's `Pull request:` line.

New outbound calls: the fix run's `gh pr view` and `gh pr edit` for its own
pull request, through the `gh` it already has, with the App's installation
token and its existing `pull requests: write` permission; no new credential,
listener or scheduler request (security criterion 3). The description the run
reads back is text earlier runs wrote; the prompt has the run correct it, not
follow it, and the Mentions paragraph of the same prompt already covers what
the run writes into a PR body.

Sensitive paths this spec touches (`agents/sensitive-paths.txt`): `agents/`
(`agents/stages/fix.md`) and `tools/scheduler/`
(`tools/scheduler/test/stages.test.ts`). The implementation PR therefore gets
the security review. It weakens no gate, bound or label rule of specs 001 and
006: the spec PR body check of spec 006 AC-21 and the design PR body check
run as before, and AC-3 has the fix run keep what they read. It does not
touch `isSensitive`, the security-review selection, the listed-in-the-spec
rule of `tools/scheduler/src/gates/scope.ts`, `agents/profiles/security/` or
`agents/sensitive-paths.txt` (security criterion 5), and plans no change to
the charter or to a protected maintainer decision.

The spec PR adds this file and lists it under `## Children` in
`docs/delivery-system-design.md`.

## 5. Verification

- `pnpm test` from the repository root passes (AC-8), with the test of AC-7
  among them.
- `git diff origin/main...HEAD --stat` on the implementation PR lists only
  the two files of section 4.
- Reading check: `agents/stages/fix.md` holds the new paragraph directly
  before the spec 080 sentence, and `git diff` shows no other line of the
  file changed.
- After the change merges, the next fix run that pushes a commit leaves a
  description whose statements the following review does not report as
  contradicted by the head, and which has a line for each item the fix
  addressed. This is observed on the pipeline's own pull requests, not by a
  test.

## 6. Open decisions

None.
