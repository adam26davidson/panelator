# 135. The filer's crash path posts the same filtered block as a fresh filing, and the schema test's escalate case tests the block rule

Status: written 2026-12-06 from the delivery-system design for issue #286;
specs derived from that design need no maintainer approval (design section 11).
Amends [066-filer-files-blocked-issues](../066-filer-files-blocked-issues/spec.md)
AC-5 (what the crash path posts, and what it does when no number is left),
marked as section 4 records.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (agents resolve their own blockers) and section 10 ("Small work
skips layers": a bug spec hangs directly off a top design);
[066-filer-files-blocked-issues](../066-filer-files-blocked-issues/spec.md)
AC-1 (the schema's rule: no block on `escalate` or `merge_into`), AC-3 (the
numbers still worth waiting for, the triage row's `blocked_by`, and "given
every number is dropped, then the issue is filed without `blocked` and
without a comment"), AC-4 (the triage row's `blocked_until`), AC-5 (the
crash path posts "the comment of AC-3 or AC-4") and AC-7 (the children scan
lifts only a block that has a bot blocked-by marker comment);
[037-filer-apply-lists-open-issues-once](../037-filer-apply-lists-open-issues-once/spec.md)
AC-7 (the batch's open list follows its own effects).

## 1. Goal

When a filer batch finds the issue an earlier batch created but crashed
before commenting on, the comment it posts names only the issues still worth
waiting for, the triage row records the block, and an issue left with
nothing to wait for loses `blocked` instead of keeping it for ever. The
schema test's escalate case fails because of the block rule, not because its
question is malformed.

### What is wrong today (spec agent's reading, 2026-12-06)

- `file()` in `tools/scheduler/src/filer/apply.ts` (lines 100-104) handles
  the crash between create and comment of spec 066 AC-5: when the issue
  found by its finding marker carries `blocked` and has no bot blocked-by or
  blocked-until marker comment, it posts `blockComment` with
  `dec.issue.blocked_by` mapped through the batch's supersessions and
  returns. It does not drop done or unknown numbers, does not note the drops
  on the row's `reason`, and sets neither `row.blocked_by` nor
  `row.blocked_until`. The normal path (lines 106-120) does all three.
- So the crash path's comment can name an issue that is already done, and
  the triage row of that filing carries no block. Spec 066 AC-5 asks for
  "the comment of AC-3 or AC-4", and AC-3's comment carries only the numbers
  that remained.
- The issue suggests that when every number is dropped the crash path could
  post nothing and leave the lift to the scan. It cannot: the scan's pass
  (`liftFilerBlocks` in `tools/scheduler/src/filer/blocked.ts`, spec 066
  AC-7) lifts only a block whose latest bot comment carries a blocked-by
  marker; an issue with `blocked` and no marker comment is treated as
  hand-set and never touched. Posting nothing would leave the issue blocked
  for ever.
- `tools/scheduler/test/schema.test.ts` line 40 builds the escalate case's
  question as `{ kind, text, options, recommendation }`.
  `schemas/scheduler/question.json` requires `question` and forbids other
  properties, so the decision is invalid with or without the rule of spec
  066 AC-1, and the case would still pass if the rule were deleted.

### The fix

*(agent's call)* `file()` computes the numbers worth waiting for, the
`blocked_until` text and the row's fields once, before it looks for the
existing issue, and both paths use them. When the crash path is left with no
number, it removes `blocked` from the existing issue and posts nothing. That
is what AC-3 already says for a fresh filing whose numbers are all dropped
(filed without `blocked` and without a comment), so the issue ends in the
same state whichever batch files it. The alternative, posting nothing and
keeping the label, leaves a block no code lifts (above). Cheap to reverse; no
ADR (design section 3, item 2).

## 2. Out of scope

- The normal filing path, the re-point after a `rewrite` (spec 066 AC-6), the
  marker neutraliser (spec 076) and the children scan's lift (spec 066 AC-7):
  unchanged.
- An existing issue that already has its marker comment: still nothing is
  posted and its label is not touched, even if the numbers it names have
  since become done (the scan lifts it).
- An existing issue without `blocked`: still untouched by the crash path.
- Any change to `schemas/scheduler/filer-result.json` or `question.json`.

## 3. Acceptance criteria

"Given" states use the fakes of `tools/scheduler/test/filer.test.ts` (a
temporary state directory, a mocked GitHub client) and
`tools/scheduler/test/schema.test.ts`. "The crash path" is spec 066 AC-5's
case: a `file` or `rewrite` decision whose `issue` carries `blocked_by` or
`blocked_until`, whose issue the duplicate search of spec 008 AC-18 finds by
its finding marker among the batch's open bot issues, and that issue carries
`blocked` and has no bot comment with a `panelator-blocked-by` or
`panelator-blocked-until` marker.

- AC-1. **One computation for both paths.** Given any decision `file()`
  handles, then the numbers worth waiting for (`blocked_by` mapped through
  the batch's supersessions, deduplicated, ascending, done and unknown
  numbers dropped with the row's `reason` noting each and an unknown one
  logged as `filer-blocked-by-unknown`, all as spec 066 AC-3 says), the
  stripped `blocked_until` text, and the row's `blocked_by` (set when at
  least one number remains) and `blocked_until` (set when the text is given)
  are computed once, before the duplicate search, and both the crash path
  and the normal path use them. The listing of all issues is still made at
  most once per batch and not at all when no decision carries `blocked_by`
  (spec 066 AC-3).
- AC-2. **The crash path posts the filtered comment and records the block.**
  Given the crash path with `blocked_by: [4, 5]`, issue 4 open and issue 5
  closed without `abandoned`, then exactly one comment
  `Blocked until #4 are done.` ending with `<!-- panelator-blocked-by:4 -->`
  is posted on the existing issue, no issue is created, and the triage row
  carries `blocked_by: [4]`, `issue` equal to the existing number, and a
  `reason` ending with ` (blocked_by #5 is done)`. Given a number absent
  from the listing, then it is dropped the same way with
  ` (blocked_by #<n> does not exist)` and the log record of AC-1. Given the
  crash path with `blocked_until`, then the comment of spec 066 AC-4 is
  posted as today and the triage row carries `blocked_until` with the text.
- AC-3. **A crash path with nothing left to wait for removes the label.**
  Given the crash path with `blocked_by` whose every number is dropped (done
  or unknown), then `blocked` is removed from the existing issue
  (`gh.removeLabel(<n>, "blocked")`), no comment is posted, the row carries
  no `blocked_by` and its `reason` notes each drop, and the batch's open-list
  entry for that issue no longer lists `blocked` (so a later re-point in the
  same batch, spec 066 AC-6, does not read its comments).
- AC-4. **A filed comment still stops the crash path.** Given the existing
  issue already has a bot blocked-by or blocked-until marker comment, or
  does not carry `blocked`, then nothing is posted and no label is removed,
  as today; the triage row still carries the fields of AC-1.
- AC-5. **The escalate case tests the rule.** Given
  `tools/scheduler/test/schema.test.ts`'s case "rejects both together, and a
  block on escalate or merge_into", then its question is
  `{ kind: "product", question: "q", options: [{ label: "a", cost: "b" }], recommendation: "a" }`,
  and the case also asserts that the same `escalate` decision without
  `issue.blocked_by` validates, so the reject it asserts is the block rule's.
- AC-6. **The earlier text is marked.** Spec 066 AC-5 carries the mark of
  section 4, before its existing mark, and its earlier text follows
  unchanged.

## 4. Amendments to earlier specs

- Spec 066 AC-5 is marked `Amended by [135-filer-crash-path-filters-its-block](../135-filer-crash-path-filters-its-block/spec.md) AC-2: the crash path's comment carries only the numbers still worth waiting for, the triage row records the block, and when no number is left it removes blocked instead of commenting (AC-3).`

The earlier text stays as the record. Spec 066 AC-3 is not amended: this spec
applies its filtering, as written, to the crash path.

## 5. Interfaces and files

This list is the implementation's file scope.

- `tools/scheduler/src/filer/apply.ts`: in `file()`, the computation of
  `waitsFor`, `blockedUntil` and the row's fields moves before the
  `existing` lookup; the crash path posts `blockComment(waitsFor,
  blockedUntil)` when a block remains, and removes `blocked` (and drops it
  from the open-list entry) when `blocked_by` was given and none remains
  (AC-1 to AC-4).
- `tools/scheduler/test/filer.test.ts`: the AC-2 and AC-3 cases beside the
  existing `066 AC-5` test, and the AC-4 assertion on the row (AC-1 to
  AC-4).
- `tools/scheduler/test/schema.test.ts`: the escalate case (AC-5).
- `specs/066-filer-files-blocked-issues/spec.md`: the mark of section 4
  (AC-6).
- `docs/delivery-system-design.md`: this spec under `## Children`.

`tools/scheduler/` is a sensitive path; the security review applies to the
implementation PR (spec 006 AC-9). Nothing here changes the sensitive-path
list, the security criteria, what routes a sensitive diff to the security
review, section 3 of the design, or any text marked as a maintainer answer.
Removing a label uses the issue-write permission the filer already uses to
remove `abandoned`; no new network listener, outbound call or shell
execution.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass, and `pnpm -F @panelator/scheduler typecheck` is clean.
- The AC-2 and AC-3 filer tests fail on `main` before the change (the
  comment names the done issue; the row has no `blocked_by`; no label is
  removed) and pass after it.
- With the `if`/`then` rule for `escalate` removed from
  `schemas/scheduler/filer-result.json` locally, the AC-5 case fails; with it
  restored, it passes.

## 7. Open decisions

None.
