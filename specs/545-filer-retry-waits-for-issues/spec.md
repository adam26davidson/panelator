# 545. The findings filer can retry an abandoned issue once the open issues it waits for are done

Status: written 2026-12-27 from the delivery-system design for issue #1670;
specs derived from that design need no maintainer approval (design section 11).
Amends [066-filer-files-blocked-issues](../066-filer-files-blocked-issues/spec.md)
AC-1 (by AC-1), AC-2 (by AC-6) and AC-7 (by AC-4),
[031-design-files-children](../031-design-files-children/spec.md) AC-6 (by
AC-5) and
[078-children-scan-repairs-blocked-comment](../078-children-scan-repairs-blocked-comment/spec.md)
AC-1 (by AC-5), marked as AC-8 records. Specs 066, 031 and 078 are built
(issues #126, #41 and #146 closed), so the marks are plain and this spec's
build carries out the amended behaviour.
Not a correction of a landed spec (spec 200): spec 066 AC-1 asks that a block
be refused on every outcome but `file` and `rewrite`, and no landed criterion
describes a retry that waits.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (agents resolve their own blockers; "every other blocker is
resolved by agents"), section 6.1 (the findings filer decides abandoned
issues) and section 10 ("Small work skips layers": a tooling spec hangs
directly off a top design);
[066-filer-files-blocked-issues](../066-filer-files-blocked-issues/spec.md)
(the `blocked` label, its `panelator-blocked-by` marker comment and the
children scan's lift), as amended by
[218-filer-block-never-waits-on-a-closed-issue](../218-filer-block-never-waits-on-a-closed-issue/spec.md)
(which numbers a block keeps, re-pointing and dropping closed ones);
[390-chain-blocks-on-issues](../390-chain-blocks-on-issues/spec.md) (the plan
stage's wait on issues, which this spec does not use, section 2).

## 1. Goal

An abandoned issue that is still wanted, but can only succeed once other open
issues are done, has no filer outcome today that says so (issue #1670). Spec
066 AC-1 refuses `blocked_by` on every outcome but `file` and `rewrite`. A
`rewrite` files a new issue whose body loses the old `Spec:` line (spec 008
AC-18), so a spec that has landed would be written again. A `retry` starts a
chain at once, which must fail again. A `defer` does nothing, and
`buildFilerInput` offers the issue again only seven days after the row,
however soon the blocking issues close. Issue #907 (spec 375) was deferred on
2026-12-23 for #1644 and #1627 and waits for 2026-12-30.

This spec lets a `retry` carry `blocked_by`, a list of issue numbers at the
decision's top level, since a retry has no `issue` object. The filer keeps the
numbers still worth waiting for by the rules of spec 066 AC-3 as spec 218
amends them. When any number is left, the issue gets spec 066's `blocked`
label and its blocked-by marker comment, then the retry comment, and only then
loses `abandoned`. The shortlist skips a `blocked` issue (spec 066 AC-8), so
no chain starts. The children scan's pass of spec 066 AC-7 lifts the label
when every named issue is done, now also on an issue it did not author and on
a planned child, and the shortlist then starts the retried chain at the next
tick, with no further filer decision.

While such a wait holds the issue carries `blocked`, not `abandoned`. The
filer's input lists only open issues labelled `abandoned`, so the issue is not
offered, and the seven-day rule in `buildFilerInput` does not apply to it. If
the chain that starts after the lift is abandoned again, the issue is offered
under the seven-day rule counted from the retry's row, as after any retry
today.

Of the two ways the issue names, this one is chosen *(agent's call)*. The
plan stage's wait of spec 390 could be reached from a retry only by starting a
new chain at once, spending a plan run, and depending on that run choosing to
wait; and the wait then lives in the chain's state, held by a claim, where the
filer has already named the issues. The `blocked` label is the mechanism the
filer already uses for the same fact on a new issue, lifted by an existing
pass, so a retry that waits adds only the decision field, the order of four
GitHub calls and two exemptions in the scan.

## 2. Out of scope

- `defer` keeps its meaning and its seven-day rule, and still refuses a block.
  The seven-day rule in tools/scheduler/src/filer/input.ts is unchanged.
- `rewrite` still drops `Spec:` and `Track:` lines from the filed body (spec
  008 AC-18); the prompt says to prefer a waiting retry when the issue itself
  is right (AC-6).
- `blocked_until` on a retry: a condition that no issue stands for is lifted
  only by hand, which would leave an abandoned issue waiting on a person. It
  stays refused, as do `issue.blocked_by` and `issue.blocked_until` on a retry.
- The plan stage's wait (spec 390) and the chain state are unchanged.
- A cycle of waits (#907 waits on #1627 while #1627 waits on #907) is not
  detected, as it is not for a filed issue today.
- The retry limit of two is unchanged; a retry that waits counts toward it.

## 3. Acceptance criteria

**The decision**

- AC-1. **A retry may carry `blocked_by`.** Given
  `schemas/scheduler/filer-result.json`, then a decision gains an optional
  top-level property `blocked_by`, an array of integers at least 1, `minItems`
  1 and `uniqueItems` true, and an `if`/`then` that allows it only when
  `outcome` is `retry` (as the schema does for `rests_on_pr`); the decision's
  `additionalProperties` stays false, and the `issue` object's `blocked_by` and
  `blocked_until` keep their rule of spec 066 AC-1 (`file` and `rewrite`
  only). Given `{ ref: "issue:907", outcome: "retry", reason: "r", blocked_by:
  [1627, 1644] }`, then it validates; given the same with `outcome: "defer"`,
  or a `file` decision carrying a top-level `blocked_by` beside its `issue`, or
  a retry with `blocked_by: []`, `[5, 5]` or `[0]`, then it is invalid.
  `Decision` in `tools/scheduler/src/filer/apply.ts` gains `blocked_by?:
  number[]`, and `applyFilerResult`'s batch validation throws
  `a retry alone may wait for issues: <ref>` for a top-level `blocked_by` on
  any other outcome, before any effect, beside its check of spec 066 AC-1. A
  test in `tools/scheduler/test/schema.test.ts` asserts the accept and the
  five rejects; a test in `tools/scheduler/test/filer.test.ts` asserts that a
  `defer` with a top-level `blocked_by` is rejected with no GitHub call.

**Applying a retry that waits**

- AC-2. **The retry blocks the issue before it loses `abandoned`.** Given an
  abandoned record for issue 907 (labels `validated`, `class:product`,
  `abandoned`), fewer than two earlier retry rows for `issue:907`, and a retry
  decision with `blocked_by: [1644, 1627]` whose issues are both open, then
  `applyDecisions` lists all issues once per batch (the listing of spec 066
  AC-3, shared with `file` decisions) and, in this order: posts
  `blockedByComment([1627, 1644])`, `Blocked until #1627, #1644 are done.`
  ending with `<!-- panelator-blocked-by:1627,1644 -->`; adds `blocked` to 907
  (`gh.addLabels(907, ["blocked"])`); posts the retry comment of today
  (`Retry: <reason>` and the finding marker); removes `abandoned`. The marker
  comes before the label, so a crash between the calls leaves a marker with no
  label and never a label with no marker. The triage
  row has `outcome: "retry"`, `issue: 907` and `blocked_by: [1627, 1644]`. The
  numbers are kept by the same rules as for a `file` (spec 066 AC-3 as spec 218
  AC-2 amends it: a superseded number followed to its replacement, a done
  number, a number not in the listing and a number closed without being built
  dropped, each noted on the row's `reason`), sharing one helper with `file`;
  in addition the issue's own number is dropped with ` (blocked_by #907 is
  this issue)`. Given every number is dropped, then the retry is applied as
  today (comment, `abandoned` removed, no `blocked`, no marker comment), the
  row carries no `blocked_by` and its `reason` notes each drop. A
  `filer.test.ts` test asserts the order of the four calls by their recorded
  call order, the comment, the row, and the all-dropped case.
- AC-3. **A retry that waits survives a crash and counts as a retry.** Given
  the abandoned record's labels already hold `blocked` and its `comments` (the
  record's own, read by `buildFilerInput`) hold a bot comment whose latest
  blocked-by marker is live (`latestBlockedBy` is not null) with the same
  numbers the decision keeps, then `blocked` is not added and the marker
  comment is not posted again; the retry comment and the removal of
  `abandoned` follow as in AC-2. Given that live marker and a retry that keeps
  no number, then before the retry comment the filer posts
  `unblockedComment(<marker's numbers>, [], "the retry waits for nothing")`
  and removes `blocked`. Given two earlier retry rows for the ref, then the row
  becomes the `defer` of today (`retry limit of two exhausted`) and no label
  or comment is written. Given the record's comments hold a live marker
  and its labels lack `blocked` (a crash after the marker comment and before
  `addLabels`) and the retry keeps the same numbers, then `blocked` is added
  and the marker is not posted again; when the retry keeps none, then
  `unblockedComment` is posted as above and no label is written. Here a marker
  is live only when `latestBlockedBy` is not null, and a `blocked_until`
  marker never counts: the retry neither reads, posts nor lifts one. Given the
  record's labels hold `blocked` and its comments hold no live marker, then
  the record's `blocked` is hand-set (spec 066 AC-7), or stands with a
  `blocked_until` marker, and stays a block that only a person lifts: a retry,
  plain or with `blocked_by`, never removes `blocked` and never posts a
  blocked-by marker on such a record. A retry with `blocked_by` there is
  applied as a plain retry: its comment and the removal of `abandoned`, as
  today, no `blocked` added or removed and no marker comment; the row carries
  no `blocked_by` (so `retryWaits` of AC-4 does not take the issue up), and its
  `reason` notes the numbers it kept, for `[1627, 1644]` with
  ` (blocked_by #1627, #1644 not applied: blocked is held by hand)`. A plain retry there likewise changes
  nothing but its comment and the removal of `abandoned`. A `filer.test.ts`
  test asserts each of these cases, including that on a record with a
  hand-set `blocked`, both a plain retry and a retry with `blocked_by` leave
  the label on the issue, post no blocked-by marker, and write a row without
  `blocked_by`.

**Lifting the wait**

- AC-4. **The scan lifts a retry's block whatever the issue's author or
  body.** Given `tools/scheduler/src/filer/blocked.ts`, then it exports
  `retryWaits(rows)`, the set of issue numbers `n` whose latest triage row for
  ref `issue:<n>` that is not `failed` has `outcome: "retry"` and a non-empty
  `blocked_by`; and `liftFilerBlocks` takes an optional `retried?:
  ReadonlySet<number>`, absent meaning empty. An open issue in `retried` that
  carries `blocked` is judged by the pass of spec 066 AC-7, as spec 218 AC-4
  amends it, even when its author is not the bot or its body holds a
  `<!-- panelator-child:` marker; every other issue is judged as today. In
  `tools/scheduler/src/children/scan.ts` the scan passes
  `retryWaits(rows)` from the triage rows it already reads (their type gains
  `blocked_by?: number[]`). Given issue 907, authored by the bot with a child
  marker in its body, retried with a wait on 1627 and 1644, when both close
  between two scans, then the second scan removes `blocked` from 907, posts
  `Unblocked: #1627, #1644 are done.` ending with
  `<!-- panelator-unblocked-by:1627,1644 -->`, logs `filer-unblocked` and
  returns 907 in `unblocked`; the first scan changes nothing. Given the same
  issue authored by the maintainer's login with no child marker, then the same
  holds. Given an open issue with `blocked`, a child marker and a live filer
  marker, not in `retried`, then the pass leaves it alone as today. A
  `tools/scheduler/test/children.test.ts` test asserts the three cases, and a
  test asserts `retryWaits` on rows where a later `defer` or `close` row for
  the ref removes it from the set and a `failed` row does not.
- AC-5. **The planned-child pass leaves a retry's block to the filer's
  pass.** Given a planned child whose issue is open and carries `blocked`, in
  the pass that judges unblocking (spec 031 AC-6, with spec 078 AC-1's repair),
  when its bot comments hold a live filer blocked-by marker
  (`latestBlockedBy(comments, botLogin)` is not null), then that pass posts no
  blocked comment, removes no label and logs nothing for it, whatever its
  `after:` siblings' state and whoever added the label; the filer's pass of
  AC-4 judges it. A `children.test.ts` test with a planned child carrying
  `blocked` added by the bot, no child-blocked marker, every `after:` sibling
  done and a live marker naming an open issue asserts that `blocked` stays
  and no comment is posted, and that once the named issue closes, the filer's
  pass lifts it.

**The issue while it waits**

- AC-6. **The prompt offers the waiting retry.** Given
  `agents/standing/findings-filer.md`, then its examples hold a retry decision
  with a top-level `"blocked_by":[`, and the paragraph on abandoned issues
  says, in these words or words that keep them: a retry may carry blocked_by,
  at the decision's top level, when the issue is still wanted but can only
  succeed once the open issues it names are done, naming only numbers from
  `input.open_issues` or quoted in the issue or its comments, never a guess;
  the scheduler then labels it `blocked`, removes `abandoned`, and the chain
  starts once every named issue is done, with no further decision; use it
  instead of defer when what the issue waits for is named open issues, and
  instead of rewrite when the issue itself is right (a rewrite files a new
  issue without the old `Spec:` line, so a spec that has landed would be
  written again); never on defer. The test that pins the prompt
  (`tools/scheduler/test/filer-results.test.ts`, spec 025 AC-1) asserts a
  retry example whose `blocked_by` is an array, and the phrase
  `a retry may carry blocked_by`.
- AC-7. **A waiting issue is not offered to the filer.** Given a retry that
  waits was applied to issue 907, when `buildFilerInput` runs with the open
  `abandoned` listing no longer holding 907 (the label removed by AC-2), then
  `abandoned` holds no record for `issue:907`, whatever the age of its rows;
  given the chain started after the lift is abandoned again and 907 is listed
  again more than seven days after the retry row, then it is offered as today.
  tools/scheduler/src/filer/input.ts is unchanged. A `filer.test.ts` test
  asserts both.

**Marks**

- AC-8. **The earlier text is marked.** Spec 066 AC-1, AC-2 and AC-7, spec
  031 AC-6 and spec 078 AC-1 carry marks pointing at AC-1, AC-6, AC-4 and
  AC-5 of this spec, and their earlier text follows unchanged.

## 4. Interfaces and files

The implementation changes:

- `tools/scheduler/src/filer/apply.ts`: `Decision.blocked_by`, the batch check
  of AC-1, the retry of AC-2 and AC-3, one helper keeping the numbers of a
  block for `file`, `rewrite` and `retry`.
- `tools/scheduler/src/filer/blocked.ts`: `retryWaits` and the `retried`
  option of `liftFilerBlocks` (AC-4).
- `tools/scheduler/src/children/scan.ts`: passes `retryWaits(rows)` to
  `liftFilerBlocks` (AC-4), and skips a planned child with a live filer marker
  in the pass of spec 031 AC-6 (AC-5).
- `schemas/scheduler/filer-result.json`: the top-level `blocked_by` and its
  `if`/`then` (AC-1).
- `agents/standing/findings-filer.md`: the retry example and paragraph (AC-6).

Tests:

- `tools/scheduler/test/schema.test.ts`: the accept and rejects of AC-1.
- `tools/scheduler/test/filer.test.ts`: AC-1's batch rejection, AC-2, AC-3
  and AC-7.
- `tools/scheduler/test/children.test.ts`: AC-4 and AC-5.
- `tools/scheduler/test/filer-results.test.ts`: the prompt pins of AC-6.

The searches for tests that pin the amended criteria and the changed files
(`spec 066`, `spec 031`, `spec 078`, `liftFilerBlocks`, `filer-result`,
`findings-filer`, `allowed on file or rewrite`) found tests that stay true:
the rejection of a block on `merge_into` and `escalate` (spec 066 AC-1), the
prompt pins of `"blocked_by":[`, `lifted by hand` and `closed without being
built`, the lifts of spec 066 AC-7 and spec 218 AC-4, the child-marker filing
in tools/scheduler/test/markers.test.ts and the call of `liftFilerBlocks`
without `retried` in tools/scheduler/test/e2e-plan-wait.test.ts; none needs a
change. tools/scheduler/src/filer/input.ts and the triage-entry schema
(schemas/scheduler/triage-entry.json, which already allows `blocked_by` on any
row) are unchanged. The spec adds, moves and reclassifies no persistent data
store: the triage log's rows gain a field it already allows.

## 5. Verification

- `pnpm test` runs the tests of section 4; CI's required `test` check carries
  them.
- The review checks by reading that the diff's files are among those of
  section 4, that the order of the four calls in the retry of AC-2 is the order
  the code makes them, and that the marks of AC-8 are on the units named.

## 6. Open decisions

None.
