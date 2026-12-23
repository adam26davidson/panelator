# 209. A child that split into a sub-design is done only when the sub-design's children are done

Status: written 2026-12-10 for issue #460 ("Possible design flaw"), settled by
the spec stage and recorded in
[ADR 0026](../../docs/decisions/0026-split-child-done-when-its-design-is-done.md).
A spec derived from its parent design needs no maintainer approval
(delivery-system design section 11). It marks four units of
[031-design-files-children](../031-design-files-children/spec.md): section 3
(the definition of *done*, by AC-1), AC-5 (by AC-2), AC-9 (by AC-4) and
AC-10 (by AC-3). Spec 031 is built (issue #41 closed), so the marks are plain
and this spec's build carries out the amended behaviour.
Not a correction of a landed spec (spec 200): spec 031 defines *done* by the
issue alone and AC-9 closes a split issue `done`, so the fix changes what
those criteria ask.
Class: tooling. Domain: automation (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 (a design lists its children; small work hangs off a top design)
and section 3 (a large decision with one clearly right answer is the agent's,
recorded as an ADR);
[ADR 0026](../../docs/decisions/0026-split-child-done-when-its-design-is-done.md)
(this decision);
[ADR 0004](../../docs/decisions/0004-split-metrics-reflection-spec.md) (the
split form: a sub-design and a `README.md` pointer);
[ADR 0016](../../docs/decisions/0016-product-breakdown-is-one-ordered-design.md)
(the flat product breakdown, which worked around this flaw);
[031-design-files-children](../031-design-files-children/spec.md) section 3
(*done*), AC-1 (the `## Children` form, a file child's `issue #<n>`), AC-5 and
AC-6 (`after:` as the `blocked` label, judged by *done*), AC-9 (a split issue
closes `done`) and AC-10 (`designTreeReport`);
[078-children-scan-repairs-blocked-comment](../078-children-scan-repairs-blocked-comment/spec.md)
AC-1 (the repaired blocked comment names the siblings not done).

## 1. Goal

Spec 031 judges a child done by its recorded issue alone. A child whose spec
stage splits the work into a sub-design has its issue closed `done` when the
sub-design merges (spec 031 AC-9), so every sibling whose `after:` names it is
unblocked on the same tick that files the sub-design's children, before any of
them is built.

After this spec, a child whose work moved into a sub-design is done only when
every child of that sub-design is done, recursively. One function judges it,
and the children scan (blocking at filing, unblocking) and the design-tree
report both use it. The spec stage's split instructions say how the split
links the sub-design to the issue and that waiting siblings stay blocked.

## 2. Out of scope

- `after:` reaching a child of another design. `after:` still names siblings
  only (spec 031 AC-1). ADR 0026 gives the reasons: order from outside reaches
  a sub-design because the sub-design is written only once its issue is
  unblocked, and order out of it is a sibling waiting on the whole sub-design,
  which AC-1 gives.
- How an `after:` line names a sibling whose planned bullet became a file
  bullet (issue #462). This spec relies on today's form, the file sibling's
  path, and judges a file sibling that is a design by AC-1 whatever form
  issue #462 settles on.
- Re-blocking an issue the scan has already unblocked. Spec 031 AC-6 leaves an
  issue with the unblocked marker alone, and so does this spec: the new
  judgement applies to filings and unblockings after it lands.
- `docs/designs/product-v0-build.md` and ADR 0016. Its flat breakdown and its
  section 4 rule stay as they are (ADR 0026, consequences).
- The filer's `blocked_by` lifting (spec 066 AC-7, `liftFilerBlocks`): it
  judges issue numbers, not design children, and keeps `isDone`.
- The chain's close of a split issue (spec 031 AC-9, spec 075): unchanged.
- A new design-tree check for a split that leaves both the planned bullet and
  the sub-design's bullet in place. AC-1 links them by the issue number when
  the sub-design's bullet carries it, and AC-4 tells the stage to replace the
  planned bullet.

## 3. Acceptance criteria

"Given" states use a fixture tree of designs and a mocked GitHub client, as
in `tools/scheduler/test/children.test.ts`. An issue is *closed-done* when it
is closed and does not carry `abandoned` (spec 031's `isDone`, unchanged).

- AC-1. **One judgement of done, through sub-designs.** A new module
  `tools/scheduler/src/children/done.ts` exports
  `childJudge(designs, issues, botLogin)`, where `designs` maps repo-relative
  paths to text (as `loadDesignTree` returns, specs included or not) and
  `issues` is the scan's one listing. It returns
  `{ designDone(path), entryDone(design, entry) }`, each giving
  `{ done: boolean; unknown: string[] }`, where `unknown` lists the spec file
  children met on the way that have no `issue #<n>` in their bullet. The rules:
  - a *design* (a path in `designs` under `docs/designs/` or a top design) is
    done when its `## Children` section lists at least one entry and every
    entry is done; a path not in `designs`, or with no entry, is not done;
  - a *file child that is a design* (`docs/designs/<slug>.md`) is done when
    that design is done; the issue its bullet records does not count (the
    work lives in the design's children, and the issue of a split is closed
    by AC-9 of spec 031 before any of it exists);
  - a *planned child* resolves its issue as spec 031 AC-4 and AC-7 do
    (`resolveChildIssue`); a *spec file child* takes the `issue #<n>` of its
    bullet. Either is done when that issue exists and is closed-done, and,
    when a design's file bullet anywhere in `designs` records the same issue
    number (the sub-design of a split), that design is done too. A planned
    child with no issue, or a dead one (spec 031 AC-7), is not done;
  - a spec file child with no `issue #<n>` is done, as spec 031 AC-5 treats
    it, and its path is added to `unknown`;
  - a design met again while judging itself (a cycle, which the design-tree
    check rules out on `main`) is not done, and the judgement ends.

  The index from issue number to design is built once per `childJudge` call,
  and each design's judgement is computed once per call. Given a design `D`
  whose file child `docs/designs/S.md` (issue #10) lists planned children `x`
  and `y`, with #10 closed-done, then `entryDone(D, S's entry)` is false while
  `x`'s issue is open, false while `y`'s issue is closed with `abandoned`, and
  true once both are closed-done. Given `D` also lists a planned child `a`
  whose marker issue is #10 (the bullet the split did not replace), then `a`
  is done exactly when `S` is. Given `S` lists `docs/designs/T.md` and `T`'s
  children are not all done, then `S` is not done. Given two designs that list
  each other, then the call returns not done and terminates.
- AC-2. **The scan judges `after:` siblings by AC-1.** `fileDesignChildren`
  builds one judge per scan over `d.designs` and its listing (an issue the
  scan files is open, so it changes no judgement) and judges every `after:` reference with
  `entryDone`: when filing (spec 031 AC-5: `blocked`, its comment naming the
  siblings not done), when repairing a missing blocked comment (spec 078
  AC-1), and when unblocking (spec 031 AC-6). A reference's label in comments
  is `#<n>` when the entry has a recorded issue, else the reference as written.
  When filing, each path in `unknown` is logged as
  `{ kind: "child-after-unknown", design, slug, ref }`, with `design` and
  `slug` those of the child being filed and `ref` the unknown path; the
  unblocking pass logs nothing for it, as today. Given the fixture of AC-1
  with a planned sibling `b` of `S` in `D` with `after: docs/designs/S.md`,
  #10 closed-done and `x` open, then `b` is filed with `blocked` and the
  comment `Blocked until #10 are done (after: docs/designs/S.md in D).`; given
  `x` and `y` then close done, then the next scan removes `blocked` and posts
  the unblocked comment once. Given `b` instead has `after: a` (the planned
  bullet of the split left in place, marker issue #10), then the same holds.
  Given no design on `main` has a design file child and no design's file
  bullet records a child's issue, then every scan does exactly what it did
  before this spec (the existing `children.test.ts` cases pass unchanged).
- AC-3. **The report uses the same judgement.** `designTreeReport`
  (`tools/scheduler/src/gates/design-tree.ts`), when the caller passes the
  issues, sets a planned child's `done` from `entryDone` over the files it
  loaded; `recordedIssue` and `dead` are unchanged. Given the fixture of AC-1
  on disk with `x` open, then the report gives the planned child `a` of `D`
  `done: false` although #10 is closed.
- AC-4. Amended by [388-split-form-follows-the-parent-design](../388-split-form-follows-the-parent-design/spec.md) AC-1: these sentences are the nested form of the split; where the parent design rules a nested sub-design out for its children the paragraph gives a flat form, with sibling planned bullets and no sub-design bullet. **The split instructions.** The paragraph "A split." of
  `agents/stages/spec.md` says, beside what it says today: the sub-design's
  file bullet `` - `docs/designs/<slug>.md` (issue #<n>) `` replaces the
  issue's planned bullet in the parent's `## Children` (when the issue came
  from one), keeping the issue number; every sibling `after:` that names the
  split child is rewritten to the sub-design's path in the same PR; and such
  siblings stay blocked until every child of the sub-design is done, because
  the scheduler judges a split child by its sub-design's children, so the
  issue number on the bullet is what links them. No other text of the stage
  prompt changes.
- AC-5. **The documentation.** The children-scan paragraph of
  `tools/README.md` says, in one sentence, that a sibling that is a design, or
  whose issue a design's bullet records, is done only when every child of
  that design is done (spec 209).

## 4. Interfaces and files

This list is the implementation's file scope. `tools/scheduler/` and
`agents/` are sensitive paths, so the security review runs on the
implementation PR.

- `tools/scheduler/src/children/done.ts` (new: `childJudge`, AC-1).
- `tools/scheduler/src/children/scan.ts` (the `sibling` helper judges by
  `entryDone`; the `child-after-unknown` log for nested paths, AC-2).
- `tools/scheduler/src/children/markers.ts` (only if a helper moves there;
  `isDone` and `resolveChildIssue` keep their behaviour).
- `tools/scheduler/src/gates/design-tree.ts` (`designTreeReport`'s `done`,
  AC-3).
- `agents/stages/spec.md` (the split paragraph, AC-4).
- `tools/README.md` (AC-5).
- Tests: `tools/scheduler/test/children-done.test.ts` (new: AC-1),
  `tools/scheduler/test/children.test.ts` (AC-2),
  `tools/scheduler/test/design-tree.test.ts` (AC-3), and fixtures under
  `tools/scheduler/test/fixtures/` (a design tree with a split sub-design and a
  nested one), with any helper under `tools/scheduler/test/helpers/`.
- `dev-logs/` as a directory for the implementation's log.

No other file is changed by the implementation.

## 5. Verification

- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean,
  including:
  - `children-done.test.ts`: every Given of AC-1 (the sub-design with one
    child open, one abandoned, both closed-done; the planned bullet left in
    place linked by #10; the nested design `T`; a spec file child with no
    issue counted done and listed in `unknown`; the cycle terminating as not
    done; a design with no entries not done);
  - `children.test.ts`: the two Givens of AC-2 (blocked at filing with the
    comment naming #10, unblocked once on the scan after `x` and `y` close,
    a further scan doing nothing), the `after: a` variant, a nested unknown
    spec child logged as `child-after-unknown` with its path, and every
    existing case unchanged;
  - `design-tree.test.ts`: AC-3's report case, and the check over the real
    repository passing.
- A reader checks that `agents/stages/spec.md`'s split paragraph carries the
  three statements of AC-4 and that `tools/README.md` carries AC-5's sentence.

## 6. Open decisions

None.
