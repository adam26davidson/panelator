# 193. Spec 101 AC-5's chain test reads the abandonment comment's `Bounds hit:` line

Status: written 2026-12-09 from the delivery-system design for issue #405;
specs derived from that design need no maintainer approval (design section 11).
It marks no text: spec 101 AC-5 and section 6 say what the test must assert,
and this spec only makes the test assert it. Spec 101 is built (its
implementation is on `main`); nothing it promises changes.
Class: debt. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the bounds count the failures of the work, and the abandonment
comment reports them) and section 10 ("Small work skips layers": a debt spec
hangs directly off a top design);
[101-out-of-scope-check-failure-costs-nothing](../101-out-of-scope-check-failure-costs-nothing/spec.md)
AC-5 ("the abandonment comment's bounds line, should the issue end later,
reads them", meaning the counts the block returned) and section 6 ("`chain.test.ts`
... asserts ... the bounds line of `boundsText`");
[006-no-human-stops](../006-no-human-stops/spec.md) AC-5 (the spec-track
rescue, which the test spends to reach abandonment);
[120-loop-tests-wait-on-scheduler-state](../120-loop-tests-wait-on-scheduler-state/spec.md)
(the form of a test-only debt spec).

## 1. Goal

Spec 101 AC-5 says that after an out-of-scope block, the abandonment comment's
bounds line reads the counts the block returned. Spec 101 section 6 says
`chain.test.ts` asserts that line. The case titled "AC-5: the abandonment
comment's bounds line reads the returned counts"
(`tools/scheduler/test/chain.test.ts`, in the `describe` block "spec 101: an
out-of-scope failure costs the issue nothing") never reaches abandonment. It
checks the state after the resume and `ledgerOf(blocked)`, so a change to
what `boundsText` (`tools/scheduler/src/chain/machine.ts`) prints on the
`Bounds hit:` line would still pass it.

After this change, the case drives the chain from the block to abandonment
and reads the comment's `Bounds hit:` line. The behaviour is already right:
the line reads the same state fields the case checks. Only the assertion is
missing.

## 2. Out of scope

- Any change to `machine.ts`, `boundsText`, `abandonmentComment`, `abandon` or
  any other source file. The behaviour holds; this is a test-only change.
- Any change to spec 101's text. Its AC-5 and section 6 already say what the
  test must assert.
- The other cases of the spec 101 and spec 060 `describe` blocks, and the
  existing abandonment tests elsewhere in `chain.test.ts`.
- Exporting `boundsText`. The case reads the text the abandonment step
  produces, not the function.

## 3. Acceptance criteria

- AC-1. **The case reaches abandonment from the block.** Given the case's
  existing blocked state (a spec-track rescue run, `specRescues` 1, `fixes`
  1, whose fix returns a valid out-of-scope verdict, so the block returns
  the rescue and the fixes: `specRescues` 0, `fixes` 0, `blocked.blocks` 1),
  when the case sends `unblocked` (the resume of spec 060 AC-8), then a
  failed required check that is not red on main (`checks` with `status:
  "failed"`, no `main`), then three `stage_failed` events for the `fix`
  stage, then the first two failures each start a spec-track rescue
  (`specRescues` 1, then 2, stage still `fix`) and only the third ends the
  chain (`stage: "abandoned"`). Because the block returned the rescue, the
  chain has two rescues left after the resume instead of one, so the second
  failure does not abandon.
- AC-2. **The comment's `Bounds hit:` line is asserted.** Given the step of
  AC-1 that abandons, when the case reads its `comment` action's text, then
  that text has exactly one line starting `Bounds hit: `, and that line:
  starts `Bounds hit: fix 0/`; contains
  `spec-track rescue ${MAX_SPEC_RESCUES}/${MAX_SPEC_RESCUES}` (the returned
  rescue spent again, then the bound reached); contains `, rescue 0/${MAX_RESCUES}`;
  contains `block 1/${MAX_BLOCKS}` (the one out-of-scope block); and ends
  with `.`. The constants are the ones `chain.test.ts` already imports from
  `machine.ts`, not literal numbers.
- AC-3. **The notification carries the same bounds text.** Given the same
  step, when the case reads its `notify` action (`gate: "abandoned"`), then
  its text contains, in parentheses, the text of the `Bounds hit:` line
  without the `Bounds hit: ` prefix and the final `.`. Both come from
  `boundsText`, so a change to one place shows in the other.
- AC-4. **The existing expectations stay.** Given the case today, when it is
  changed, then its two expectations stay as they are: the state after the
  resume and a `rebase_conflict` matches `{ stage: "fix", fixes: 0,
  specRescues: 0 }`, and `ledgerOf(blocked)` matches `{ specRescues: 0,
  blocks: 1 }`. The case keeps its title. AC-1 to AC-3 are added to the same
  `it` block, starting again from `blocked`.
- AC-5. **The assertion catches a regression.** Given `boundsText` changed so
  that its spec-track segment or its block segment prints a different count,
  when `chain.test.ts` runs, then the case fails.

## 4. Interfaces and files

- `tools/scheduler/test/chain.test.ts`: the one `it` block named in section 1
  gains the steps and expectations of AC-1 to AC-3. No other file changes.
  The helpers it uses (`fixing`, `verdictEvent`, `transition`, `at`, `AT`,
  `MAX_SPEC_RESCUES`, `MAX_RESCUES`, `MAX_BLOCKS`) are already in scope in
  that file.

`tools/scheduler/` is a sensitive path (`agents/sensitive-paths.txt`), so the
security review runs on the implementation PR (spec 006 AC-9). The only
sensitive path this spec's implementation touches is
`tools/scheduler/test/chain.test.ts`. Nothing here changes the charter, a
protected maintainer decision, the sensitive-path list, the security
criteria, or what decides that a sensitive diff gets the security review,
that both reviews must approve, or that a sensitive path must be listed in
the spec.

## 5. Verification

- `pnpm test` from the repository root passes, including the design-tree
  check for this spec's `Parent:` line and the Children entry.
- `git diff --stat origin/main` on the implementation branch lists only
  `tools/scheduler/test/chain.test.ts` (AC-4, section 2).
- `grep -n "Bounds hit: " tools/scheduler/test/chain.test.ts` finds the new
  assertion inside the spec 101 AC-5 case (AC-2).
- Check of AC-5, once, by the implementer, reported in the PR body: with
  `boundsText`'s `spec-track rescue ${s.specRescues}` temporarily changed to
  print `s.specRescues + 1`, the case fails, and with
  `block ${s.blocked?.blocks ?? 0}` temporarily changed to print `0`, it fails
  too. Both changes are reverted before commit.

## 6. Open decisions

None.
