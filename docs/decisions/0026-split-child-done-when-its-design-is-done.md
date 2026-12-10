# 0026. A child that split into a sub-design is done when the sub-design's children are done

Status: accepted
Date: 2026-12-10
Relates to: [ADR 0004](0004-split-metrics-reflection-spec.md) (a split
design's issue keeps a `README.md` pointer);
[ADR 0016](0016-product-breakdown-is-one-ordered-design.md) (the product
breakdown kept flat because of the flaw this ADR removes);
[specs/031-design-files-children](../../specs/031-design-files-children/spec.md)
(planned children, `after:`, the split closing its issue, AC-5, AC-6, AC-9);
[specs/209-split-child-done-with-its-design](../../specs/209-split-child-done-with-its-design/spec.md)
(the spec that carries this decision)
Decided by: the spec stage of issue #460 (an agent's call: the issue is
headed "Possible design flaw" and the investigation settles it with one
clearly right answer, delivery-system design section 3; recorded under
process-spec 4.2 step 3)

## Context

Spec 031 judges a child *done* by its recorded issue alone: closed and not
`abandoned`. When a child's spec stage finds the work too large for one spec,
it splits it: it writes a sub-design with planned children and a `README.md`
pointer, and spec 031 AC-9 closes the issue `done` when that PR merges. Every
sibling whose `after:` names the split child is then unblocked by the children
scan (AC-6) on the same tick that files the sub-design's children, before any
of them is built. The stage prompt's split paragraph (`agents/stages/spec.md`,
"A split") prescribes exactly this nested form for every split and says
nothing about waiting siblings. ADR 0016 avoided the flaw for the product
breakdown by keeping it one flat list, a workaround written into one design's
section 4 only.

The issue offers two directions:

1. **A split child is done when its sub-design's work is done** (chosen),
   with `after:` possibly reaching across designs.
2. **The split rule tells a child with waiting siblings not to nest**: replace
   its own planned bullet with sibling bullets in the parent design, as
   `docs/designs/product-v0-build.md` section 4 does.

## Decision

- A design is *done* when every entry of its `## Children` section is done.
  A file child that is a design (`docs/designs/<slug>.md`) is done when that
  design is done. A planned child, or a spec file child, whose recorded issue
  is also the issue recorded on a design's file bullet (`(issue #<n>)`, the
  bullet a split leaves) is done when its issue is done *and* that design is
  done. The children scan's blocking and unblocking and the design-tree
  report's `done` use this one judgement. Spec 209 carries it.
- The split instructions in `agents/stages/spec.md` say that the sub-design's
  file bullet replaces the issue's planned bullet and keeps `(issue #<n>)`,
  that siblings' `after:` lines naming the split child name the sub-design's
  path, and that those siblings stay blocked until every child of the
  sub-design is done.
- `after:` still names siblings only. Reaching a single child of another
  design is not added.

## Reasons

- Option 1 fixes the flaw where it lives, in the one definition of *done*,
  for every design and every split, including a split nested inside a split.
  Option 2 fixes it only for a spec stage that follows the instruction, and
  not at all for a child whose parent is a top design: replacing a top
  design's bullet with several planned bullets leaves no file under
  `docs/designs/` in the diff, so AC-9 would not close the issue and spec
  006's escalation row would apply. It also turns every large child's split
  into an edit of every waiting sibling's `after:` to name new bullets, a
  judgement the splitting stage would have to make about work it has not
  specified yet.
- The data is already there. The split's sub-design is on `main` with its
  `## Children`, and its bullet in the parent records the issue number; the
  scan already holds every design and every issue in one listing (spec 031
  AC-3), so the recursive judgement costs no GitHub call.
- Cross-design `after:` is not needed to close the flaw. A sub-design is
  written only by its issue's spec stage, which runs only once that issue is
  unblocked, so the sub-design's children are filed after the split child's
  own `after:` siblings are done: order from outside reaches into a
  sub-design by itself. Order out of a sub-design is a sibling waiting on the
  whole sub-design, which the new judgement gives. A child waiting on one
  child of another design is a breakdown no design on `main` asks for, and it
  would cost a new reference form, a new check and a new failure mode in the
  scan.
- It is easy to reverse: one judging function and a paragraph of the stage
  prompt.

## Consequences

- A sibling waiting on a split child now waits for the whole sub-design,
  which may be later than the sibling strictly needs. That is the safe side:
  a sibling that could start earlier can be given a narrower `after:` by a
  reviewed PR.
- ADR 0016's flat product breakdown stays as it is: its order lives in one
  list, which remains a reason of its own. The flaw it cites no longer holds,
  so a later breakdown may nest a sub-design under a child that has waiting
  siblings.
- A split whose planned bullet stays in the parent and whose sub-design
  bullet drops `(issue #<n>)` is not linked, and its waiting siblings are
  released as before. The stage instructions name the number as what keeps
  them blocked; the spec review reads the diff.
