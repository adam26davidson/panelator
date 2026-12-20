# 359. Spec bullets beneath a waited-on sub-design record their issues

Status: written 2026-12-20 for issue #879. Amends
[212-sibling-after-follows-the-file-bullet](../212-sibling-after-follows-the-file-bullet/spec.md)
section 2 and AC-2 (by AC-1 here), AC-5 and section 6 (by AC-3 here).
Spec 212 is built (issue #462 closed); the marks are plain and this spec's
build carries out the amendment. This is not a correction: spec 212 AC-2
explicitly accepts a waited-on design containing numberless spec bullets,
and the new check changes what that criterion asks.
Class: tooling.
Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 (nested designs and rules enforced in code);
[ADR 0038](../../docs/decisions/0038-waited-on-design-specs-record-their-issues.md)
(the agent's choice of recursive validation);
[209-split-child-done-with-its-design](../209-split-child-done-with-its-design/spec.md)
AC-1 and AC-2 (recursive completion and the unknown-spec fallback);
[212-sibling-after-follows-the-file-bullet](../212-sibling-after-follows-the-file-bullet/spec.md)
AC-2 (directly waited-on spec bullets record their issue).

## 1. Goal

Prevent a sibling waiting on a whole sub-design from being released merely
because a descendant spec merged without its building issue on the file
bullet. Extend the existing design-tree check to require the issue on every
spec file bullet beneath a design file sibling named by an `after:`.

The investigation confirmed the reported behavior in code, not just in the
older specs: `childJudge` in tools/scheduler/src/children/done.ts returns
`{ done: true, unknown: [path] }` for a numberless spec child, including
through nested designs. The spec 212 AC-2 test in
tools/scheduler/test/design-tree.test.ts explicitly expects a waited-on
design containing two such spec bullets to pass. That expectation changes;
the completion judge and scan do not.

## 2. Out of scope

- Changing spec 209's definition of done, `unknown`, the scan's filing,
  unblocking or logging, or `designTreeReport`.
- Re-blocking issues already released, repairing trees merged by hand past a
  failing check, or adding GitHub lookups to the check.
- Requiring numbers on every spec in the repository. Numberless spec bullets
  outside a waited-on subtree remain permitted unless directly named by a
  sibling's `after:` under spec 212 AC-2.
- Requiring an issue on design file bullets or on planned bullets. Planned
  children can still be written before their issues are filed.
- Changing the sibling-only reference form, resolving `after:` slugs
  differently, or adding issue-based cross-design lookup to the validator.
- Stage prompts, profiles, the parser, existing real design breakdowns and
  the flat product breakdown.

## 3. Acceptance criteria

The Givens are in-memory file maps passed to `checkDesignTree`. Except for
AC-2's deliberately invalid inputs, each fixture includes existing child
files, matching `Parent:` lines and at least two children per sub-design so
that unrelated structural errors do not hide the result. A spec file bullet
is one recognized by `childSlugOfPath`; a sub-design file bullet names
`docs/designs/<slug>.md`. A recorded issue is the parsed `ChildEntry.issue`,
not an issue number found in the spec's body.

- AC-1. **Validate the whole waited-on subtree.** Given a design `D` lists
  `docs/designs/s.md` and a planned sibling `b` with
  `after: docs/designs/s.md`, and `s` contains a spec file bullet without
  `issue #<n>`, when `checkDesignTree` runs, then it returns an error for that
  bullet. It recursively follows every sub-design file child of `s`, so the
  same requirement holds at every depth, whether or not a descendant has a
  local `after:` naming it. An issue on `s`'s or a nested design's own file
  bullet does not satisfy the requirement for its spec children.

  For each offending spec bullet the diagnostic is exactly:

  ```text
  D: planned child b: after: docs/designs/s.md reaches SPEC in OWNER whose bullet records no issue, so the scheduler cannot tell when it is done; add `(issue #<n>)` to that bullet
  ```

  `D`, `SPEC` and `OWNER` are replaced by the repo-relative paths of the
  waiting child's design, the offending spec, and the design whose Children
  section holds that spec bullet. The sibling slug and `after:` path use the
  actual reference, not the example's `b` and `docs/designs/s.md`.

  Given multiple missing numbers, then the check reports all of them in
  depth-first Children bullet order for that reference. Given two planned
  siblings waiting on the same design, then each gets its own diagnostics.
  Given a spec bullet gains `(issue #5)` or `(row E, issue #38)`, then its
  diagnostic disappears. No GitHub query or issue-state check is required.

  Given all descendant spec bullets have numbers, then this rule adds no
  errors, even when the design file bullets have no issue. Given the subtree
  contains planned children with no recorded issue, then this rule adds no
  error for those children. Given the ancestor `after:` is removed and no
  other `after:` directly or transitively waits on the numberless spec, then
  its diagnostic disappears. Existing direct-spec diagnostics of spec 212
  AC-2 stay byte-for-byte unchanged.

- AC-2. **Bounded traversal preserves structural errors.** Given a waited-on
  subtree contains a missing design file or a cycle of design file links,
  when the check runs, then the traversal terminates and the existing
  missing-child, Parent-link and cycle checks still report their errors.
  The traversal does not invent an issue-number error for a missing design
  file, nor suppress errors for numberless spec bullets in the available
  designs. Within one waiting reference it visits each design at most once
  and reports a given owning-design/spec-path pair at most once; distinct
  waiting references are checked independently. The public signature and
  return type of `checkDesignTree` are unchanged.

- AC-3. **Regression coverage and unchanged runtime behavior.** Given the
  completed implementation, when the tests run, then
  tools/scheduler/test/design-tree.test.ts covers:
  - the former spec 212 AC-2 fixture (a waited-on `s` with two numberless spec
    bullets) now yielding the two exact AC-1 diagnostics, and yielding none
    once both spec bullets carry numbers, while `s`'s own bullet still has
    no number;
  - at least two sub-design levels below the waited-on sibling, including a
    numberless spec at the deepest level, with no descendant-local `after:`;
  - issue numbers on design bullets not excusing missing numbers on spec
    bullets, both accepted issue annotation forms, planned children with no
    issue accepted, removal of the ancestor wait restoring acceptance, and
    two waiting siblings each receiving diagnostics;
  - deterministic ordering, cycle termination without duplicate diagnostics,
    and missing-design traversal preserving the structural error;
  - the unchanged direct-spec cases of spec 212 AC-2, its slug-replacement
    diagnostics, and the repository's own tree remaining valid.

  Given the tests and sources after this change, then the existing
  children-done and children-scan tests that pass an invalid unchecked tree
  with a numberless nested spec still assert done/unknown and the filing
  log exactly as before. They remain unchanged: the runtime fallback is not
  being amended. The existing split fixture's planned children are still
  accepted without requiring file-bullet issue annotations.

## 4. Interfaces and files

The implementation changes only:

- `tools/scheduler/src/gates/design-tree.ts`: recursive validation using the
  loaded file map and parsed Children entries (AC-1 and AC-2); keep the
  helper in this file and do not change the report or file loader behavior.
- `tools/scheduler/test/design-tree.test.ts`: update the existing spec 212
  AC-2 nested fixture and add the in-memory regression cases (AC-1–AC-3).
  Keep new fixtures and helpers inline in this test file.

Both paths are sensitive under tools/scheduler/, so the implementation gets
normal and security review. No sensitive-path classification or review
requirement is changed.

Test searches for spec 212, its criterion numbers, the source filename,
`checkDesignTree` imports and the missing-issue diagnostic identify the
existing acceptance assertion in the listed test file. The imports in
tools/scheduler/test/gates.test.ts and
tools/scheduler/test/children-done.test.ts exercise trees with no offending
waited-on spec bullets, so their assertions need no change.
The unknown-path assertions in tools/scheduler/test/children-done.test.ts
and tools/scheduler/test/children.test.ts intentionally exercise the runtime
fallback without invoking the check on that invalid tree; they also need no
change. Prompt assertions in tools/scheduler/test/stages.test.ts stay valid
because this implementation changes no prompt text.

## 5. Verification

- CI's required `test` check runs the tests under `pnpm test`. The updated
  design-tree tests hold every behavior in AC-1 and AC-2 and the regression
  matrix in AC-3. Existing completion, children-scan, gate and stage tests
  hold the unchanged behavior described above.
- The implement stage runs the focused design-tree test while developing,
  then the repository-prescribed affected/full test command and scheduler
  typecheck, reporting their output in the implementation PR description.
  No acceptance criterion relies solely on that report.
- The review stage reads the implementation diff and tests to check that
  traversal uses only the supplied file map, is bounded per reference,
  retains the direct-spec error text, and does not change runtime done or
  unknown semantics. It checks the changed-path list against section 4 and
  reads the required checks' conclusions; it runs no commands.

## 6. Open decisions

None.
