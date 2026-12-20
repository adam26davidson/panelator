# 357. The filer removes `Spec:` and `Track:` lines from a decision's reason as from its body

Status: written 2026-12-20 from the delivery-system design for issue #876.
Marks, on a built spec: [spec 200](../200-correction-track-one-pr/spec.md)
AC-4 (the filer's removal of track lines; its building issue #420 is closed).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [spec 200](../200-correction-track-one-pr/spec.md) AC-1 (the
track is read from any `Spec:` and `Track: correction` line of the body) and
AC-4 (the filer removes those lines and adds its own only for a checked
`corrects`); [spec 008](../008-agent-registry/spec.md) AC-18 (a filed issue
has no `Spec:` line, so its chain starts at the spec stage);
[ADR 0025](../../docs/decisions/0025-correction-track-lands-as-one-pr.md).

## 1. Goal

The only `Spec:` and `Track:` lines in an issue the findings filer creates are
the two the filer's code adds after checking `corrects` (spec 200 AC-4). No
text written by the filing agent, its reason included, can put a filed issue
on the correction track, or point a correction at another spec, past that
check.

### What happens today (spec agent's reading, 2026-12-20, on `main` at 78c38766)

`fileIssue` in `tools/scheduler/src/filer/apply.ts` (inside
`applyFilerResult`) removes every line matching `^\s*Spec:.*$` and
`^\s*Track:.*$` from `issue.body` (line 138), then builds the issue text as
`` strip(`${body}\n\nFiler verification: ${dec.reason}`) `` (line 145), where
`strip` is the marker neutraliser of spec 076 and removes no such line. A
reason with a line `Spec: specs/NNN-x/spec.md` and a line `Track: correction`
therefore reaches the created issue unchanged. `trackFromIssueBody` in
`tools/scheduler/src/spec/link.ts` accepts such lines anywhere in the body, and
`specPathFromIssueBody` takes the first `Spec:` line. So:

- with no `corrects`, the issue is on the correction track (spec 200 AC-1)
  without the check spec 200 AC-4 puts on `corrects`, against spec 008 AC-18's
  "the issue has no `Spec:` line";
- with a `corrects` that the check refuses, the issue still carries the lines,
  against spec 200 AC-4's "the issue is filed without either line";
- with a `corrects` that passes, a `Spec:` line in the reason comes before the
  filer's own and is the one `specPathFromIssueBody` reads.

The fix is a new spec rather than a correction of spec 200 (AC-2 of that spec):
the case with no `corrects` is asked by spec 008 AC-18, not by any criterion of
spec 200, and spec 200 AC-4's words name only the decision's body.

## 2. Out of scope

- Comments the filer posts (the `merge_into` comment, `Retry:`, the closing
  comment of `rewrite` and `close`) and the private triage row's `reason`: the
  track and the spec path are read from the issue body only (spec 200 AC-1,
  spec 148), so they are unchanged.
- The issue title: it is one line and is not read for a track.
- Lines the filer's code adds itself: the `Spec: <corrects>` and
  `Track: correction` lines of spec 200 AC-4, the hidden marker of spec 008
  AC-18, and the `Possible design flaw` heading and `Question for the spec
  stage:` block of an `escalate` decision.
- The reader: `trackFromIssueBody`, `specPathFromIssueBody` and the
  shortlist's gates are unchanged.
- The filer's prompt (`agents/standing/findings-filer.md`): the filing agent's
  instructions do not change; the code holds the rule whatever it writes.

## 3. Acceptance criteria

- AC-1. **The reason loses its track lines.** Given a decision that
  `applyFilerResult` files as a new issue (`file`, `escalate`, `rewrite`, or
  `merge_into` applied as `file`), when the filer builds the issue text, then
  every line of `dec.reason` matching `^\s*Spec:.*$` or `^\s*Track:.*$`
  (multiline) is removed, with the same two expressions the body's removal
  uses, before the reason is appended after `Filer verification: `; the rest
  of the reason is kept, and the marker neutralising of spec 076 is applied to
  the text as today. Given a `file` decision with no `corrects`, a body
  `"Fix it."` and a reason
  `"verified\nSpec: specs/012-x/spec.md\nTrack: correction\nchecked line 3"`,
  then the created issue's body contains `Filer verification: verified` and
  `checked line 3`, has no line matching `^\s*(Spec|Track):` (multiline),
  `specPathFromIssueBody` returns `null` for it, `trackFromIssueBody` returns
  `"spec-first"`, and no `track` service log line is written.

- AC-2. **A refused `corrects` files no line from the reason.** Given a `file`
  decision whose `corrects` names a spec missing on `main` or failing
  spec-present, and whose reason is the reason of AC-1, then the created
  issue's body has no line matching `^\s*(Spec|Track):` (multiline) and the
  triage row says `corrects ignored: <reason>` as today (spec 200 AC-4).

- AC-3. **An accepted `corrects` is the only spec the issue names.** Given a
  `file` decision whose `corrects` names a spec present on `main` that passes
  spec-present, and whose reason is the reason of AC-1, then the created
  issue's body ends with `\n\nSpec: <corrects>\nTrack: correction\n\n<marker>`
  as spec 200 AC-4 asks, has exactly one line matching `^Spec:` and exactly one
  matching `^Track:` (multiline), does not contain `specs/012-x`, and
  `specPathFromIssueBody` returns `<corrects>` for it.

- AC-4. **Tests.** `tools/scheduler/test/correction-track.test.ts`, in its
  `describe` for the filer's `corrects` field, gains the cases of AC-1, AC-2
  (both refusals the file already uses: a spec missing on `main` and one
  failing spec-present) and AC-3, each with the reason of AC-1. The existing
  cases of that `describe` keep passing unchanged.

## 4. Interfaces and files

Changed:

- `tools/scheduler/src/filer/apply.ts`: the reason's `Spec:` and `Track:` lines
  removed before the issue text is built (AC-1 to AC-3). A helper that both the
  body's and the reason's removal call is the implement stage's choice, kept in
  this file.
- `tools/scheduler/test/correction-track.test.ts`: the cases of AC-4; it is the
  test of spec 200 AC-4, which this spec amends, and the only test that needs a
  new assertion.

Both are under the sensitive path tools/scheduler/, so the implementation
changes these sensitive paths: `tools/scheduler/src/filer/apply.ts` and
`tools/scheduler/test/correction-track.test.ts`.

Searches made for tests that pin the change: "spec 200" and "AC-4" in the
scheduler's tests (hits in correction-track.test.ts and e2e-correction.test.ts
under the scheduler's test directory), the file name apply.ts and the function
applyFilerResult in the tests, and "Filer verification". The existing
assertions all stay true, so no other test file changes: the correction-track
cases and the e2e helper of e2e-correction.test.ts use the reason "verified",
and filer.test.ts, which asserts a filed body has no `Spec:` line, puts that
line in the body, which is removed as before.

Not changed: spec/link.ts and the shortlist's gates under the scheduler's
source directory, the filer's prompt under the agents directory, and the
schemas.

## 5. Verification

- `pnpm test` from the repository root passes, CI's required `test` check
  carrying it, with the AC-4 cases among the scheduler's tests.
- The implement stage runs the new AC-1, AC-2 and AC-3 cases against
  `tools/scheduler/src/filer/apply.ts` as it is on `main` before its change and
  reports in the pull request's description that they fail there; the review
  reads that as a claim, and judges by reading the diff that the reason's
  removal uses the body's two expressions (AC-1).
- The review checks, on the list of changed files it is handed, that the pull
  request changes only `tools/scheduler/src/filer/apply.ts` and
  `tools/scheduler/test/correction-track.test.ts`.

## 6. Open decisions

None.
