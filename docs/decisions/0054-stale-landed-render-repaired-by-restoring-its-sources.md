# 0054. When a landed design's sources and renders disagree, the sources go back to what the renders show

Status: accepted
Date: 2026-12-27
Decided by: the spec stage of issue #1593 (agent's call)
Relates to: [ADR 0037](0037-landed-design-changes-through-a-new-spec.md),
[spec 524](../../specs/524-boards-empty-story-restored-to-its-renders/spec.md),
[spec 360](../../specs/360-landed-design-changes-through-a-new-spec/spec.md)
AC-1 (web-ui review criterion 8) and section 2,
[spec 230](../../specs/230-layout-editor/spec.md) section 7,
[spec 241](../../specs/241-web-login-and-boards/spec.md) section 7.

## Context

The correction for issue #1060 (PR #1074, commit 358af051) changed the copy
of the `empty` state in spec 230's `design/boards.stories.tsx` and
`design/flow.md` and did not render again. All three renders of that state
(`boards--empty.png`, `.tablet.png`, `.mobile.png`) still show the copy of
the design PR (#1004): "A board appears here once it connects to this
backend. Point the board at this backend's relay address and switch it on;
this list checks again every 15 seconds." No later commit touched either
file.

Web-ui review criterion 8 (spec 360 AC-1) lets a PR change a file under
another spec's `design/` only when no PNG there changes and "every render
there still shows what its story draws". For spec 230's design the second
half is already false, so a later PR that has to touch those sources (a
type-only fix under spec 298, for example) could be refused for a mismatch
it did not cause. Issue #1593 asks which way a repair goes, since ADR 0037
forbids a changed PNG in a landed design.

What the copy was meant to record is drawn elsewhere already. Spec 232 AC-9
amended spec 230 AC-5 (the list holds only claimed boards), and spec 241
redrew the whole `boards` screen, its `empty` state included, in its own
design; the web app follows spec 241's copy
(`web/src/pages/boards/ui/BoardsView.tsx`). Under ADR 0037 decision 2 the
later design governs what it draws.

## Decision

1. **The renders are the record.** When a landed design's sources draw
   something its renders do not show, the renders are what the design review
   approved and what the spec's implementation was reviewed against. The
   repair edits the sources back to what the renders show. It is an
   instance of ADR 0037 decision 3: a spec names each file, says why every
   render there stays true, and its implementation changes no PNG. A render
   in a landed design is never made again to match edited sources.
2. **What the edit was meant to record goes to a design that governs it.**
   When the edited sources tried to record a later requirement, that
   requirement is drawn by a later design (ADR 0037 decision 2) or, when none
   draws it, by a new spec with its own `design/` made by the design stage.
   For spec 230's `boards` `empty` state that design is spec 241's.
3. **No rule changes.** Criterion 8 keeps its text; its clause on renders is
   what found this, and it holds again once the sources are restored. The
   cause is closed already: ADR 0037 decision 1 keeps a PR from editing a
   landed design to change what it draws, and spec 360 section 2 keeps a
   correction PR out of the corrected spec's own `design/`.

Spec 524 carries out point 1 for spec 230's two files.

## Reasons and alternatives

- **Render the three PNGs again** was rejected. It needs an exception to
  ADR 0037 and criterion 8, it replaces renders that a review approved with
  ones no review saw, and the new renders would show copy that neither the
  reviewed design nor the web app has.
- **Leave both as they are** was rejected: criterion 8 stays false for spec
  230's design and a later PR that touches its sources may be refused.
- **Relax criterion 8 to mismatches the PR itself causes** was rejected. It
  weakens a check to excuse a record that stays wrong, and it changes a
  profile under the agents directory for one known case.
- **Restoring the sources** costs two source files and no PNG, needs no new
  rule, and loses nothing: the claimed-board copy lives in spec 241's design
  and in the web app.

The decision is cheap to reverse: it is the text of two design sources and
this record.
