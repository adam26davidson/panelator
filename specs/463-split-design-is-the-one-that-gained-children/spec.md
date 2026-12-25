# 463. A split's design is the design whose `## Children` gained the children

Status: written 2026-12-25 for issue #1306; no maintainer decision is recorded
or changed. Amends [spec 031](../031-design-files-children/spec.md) AC-9
(which design a split is read from), the preamble of
[spec 052](../052-spec-pr-lists-its-new-sub-design/spec.md) section 3 (the
parent of a split) and section 1 of
[spec 388](../388-split-form-follows-the-parent-design/spec.md) (what the
scheduler accepts). All three are built (issues #41, #102 and #967 are
closed), so the marks are plain.
Class: bug. Domain: automation (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 11 (designs split into sub-designs or specs);
[spec 031](../031-design-files-children/spec.md) AC-9 (the split and its
gate); [spec 052](../052-spec-pr-lists-its-new-sub-design/spec.md) (the
scope of a spec PR whose parent is a sub-design);
[spec 388](../388-split-form-follows-the-parent-design/spec.md) (the two
forms of a split);
[ADR 0016](../../docs/decisions/0016-product-breakdown-is-one-ordered-design.md)
(the flat form).

## 1. Goal

A spec PR is a split when the spec's directory holds a `README.md` and no
`spec.md`. The scheduler reads the split's design in two places in
`tools/scheduler/src/chain/driver.ts`:

- `splitParent`, before the merge, gives the spec-scope gate the `Parent:`
  line of that design as the split's parent;
- `specGateOnMain`, after the merge, reports that design, and `specMerged` in
  `tools/scheduler/src/chain/machine.ts` names it in the comment that closes
  the issue.

Both take the first file of the diff under `docs/designs/` whose
`## Children` lists at least two entries. Any design the PR touches
qualifies, whatever the PR did to it. The split PR of issue #446 changed one
link in `docs/designs/hardware-lifecycle.md` and replaced a bullet with three
in `docs/designs/product-v0-build.md`. The diff lists the first file first,
so the closing comment would name it, and the scope gate judged the PR with
`docs/delivery-system-design.md` as the split's parent where
`docs/product-spec.md` was the true one.

After this spec both places use one rule, **the split's design is the design
whose `## Children` gained at least two entries in the PR**, and they cannot
disagree.

**Why this rule** *(agent's call)*. Both forms of a split write new children:
the nested form adds a sub-design with at least two planned children, and the
flat form adds at least two planned bullets to the parent design (spec 388
AC-2 and AC-3). So the design that gained them is the split's design in both
forms, and a design the PR only touched is not. The two candidates the issue
names were weighed:

- "the design that held the issue's bullet on `main`" fails for the nested
  form, where the split's design is new, and for a flat split of an issue
  that came from no bullet;
- "the design whose `## Children` section the diff changed" still admits a
  design in which the PR only rewrote an `after:` line.

An entry is new by its slug or its path. A flat split that kept the replaced
bullet's slug for one of its new bullets would therefore count one entry
fewer. That is correct: the scheduler resolves a planned bullet's issue by
the marker of its design and slug (`childMarker`, as
`tools/scheduler/src/children/scan.ts` uses it), so such a bullet, where the
split issue was filed from the replaced bullet, resolves to the split issue,
which the split closes, and is never filed.

**What gets stricter.** A PR with the `README.md` and a design that lists two
children but gained fewer than two is no longer a split. Before the merge the
scope gate refuses it with a line that says why (AC-3). Such a PR would file
fewer than two children, which neither form allows.

**The parent stays the `Parent:` of the split's design**, for both forms, as
spec 388 section 1 found. For the flat form the gate could be given the
design itself as the parent. The result is the same: a design under
`docs/designs/` is allowed in full either way, and the top design whose
`## Children` section opens is the one the design descends from either way.

## 2. Out of scope

- The wording of the closing comment and of the comment that closes a parked
  pull request, and everything else in tools/scheduler/src/chain/machine.ts.
- What the scope gate allows for a given parent
  (tools/scheduler/src/gates/spec-scope.ts): only the parent it is given
  changes.
- The spec stage's split instructions, review criterion 8 and
  `specs/README.md` (spec 388): unchanged.
- `split_into` on the merge record (spec 454 AC-5), the children scan and the
  design-tree check.
- Refusing a split whose diff has several designs that gained children. AC-1
  chooses one; the spec review judges the form (criterion 8).
- The comments already posted on closed issues.

## 3. Acceptance criteria

- AC-1. **The rule.** Given a function `splitDesign` that receives the list
  of a PR's changed files, each file's text on the PR's head and on its base
  (no text when the file is absent there), and the text of the `README.md` in
  the spec's directory, then:
  1. An *entry* is a bullet that `parseChildEntries` returns for a text; a
     text that is absent or has no `## Children` heading has none. An entry
     of the head text is *new* when it is a planned entry whose slug is the
     slug of no planned entry of the base text, or a file entry whose path is
     the path of no file entry of the base text. Every entry of a file the PR
     adds is new.
  2. A *candidate* is a path in the list that starts with `docs/designs/`,
     ends in `.md` and has at least two new entries.
  3. With no candidate the result is null. With one, it is that path.
  4. With several, the *named* candidates are those whose path occurs in the
     `README.md` text (a relative link such as
     `../../docs/designs/x.md` holds the path). With exactly one named, it is
     the result. Otherwise the result is the first, in ascending order of the
     path strings, of the named candidates, or of all candidates when none is
     named.
  5. The result does not depend on the order of the list.
  The function is pure: it reads no file and runs no command itself.
- AC-2. Amended by [473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) AC-12: for a stacked head the changed files are those of its own patch and the base text is the file at the head it was stacked on. **The scope gate before the merge.** Given a spec-track PR whose
  spec path has no `spec.md` in the worktree and whose directory holds a
  `README.md` there, when the driver judges the PR's scope (`specTrackScope`),
  then the parent it gives the spec-scope gate is the `Parent:` line of the
  design AC-1 returns, where the list is the diff the driver already takes
  (`diffFilesAgainstBase`), the head text is the file in the worktree, the
  base text is the file at the merge base of `origin/main` and `HEAD` in the
  worktree (the commit that list is taken against), and the `README.md` text
  is the worktree's. The gate's other inputs (the parent's text before and
  after, the top design the parent descends from) follow from that parent as
  they do today. A PR whose spec path has a `spec.md` is judged as today.
- AC-3. **A split without its design says so.** Given the PR of AC-2 and
  AC-1 returns null, then the scope result is not ok, and in place of the
  gate's line `<spec path>: no Parent line` its violations hold the line
  `<spec directory>/README.md: a split whose diff has no design under docs/designs/ that gains two children`,
  where `<spec directory>` is the spec path without `/spec.md`. The gate's
  other violations stay. Given the directory holds no `README.md`, then the
  violations are today's, with `<spec path>: no Parent line`.
- AC-4. **The gate after the merge and the closing comment.** Given a
  spec-track PR merges, when the driver takes the PR's diff from the worktree
  that still holds the spec branch, then it takes AC-1's result at the same
  point, with the inputs of AC-2, and `specGateOnMain`, when spec-present
  fails on `main`, reports `designTouched: true` and `design: <that path>`
  when the result is a path, and `designTouched: false` with no `design`
  when it is null or the diff could not be read. `specDirReadme` is read from
  `main` as today. So the comment that closes the issue, and the one that
  closes a parked pull request, name the design AC-1 returns; with
  `designTouched: false` the chain takes spec 006's row (the spec stage runs
  again in `write` mode) and appends no line to `merges.jsonl`, as today for
  a diff that touched no design.
- AC-5. **Tests of the rule.** Given a new test file
  `tools/scheduler/test/split-design.test.ts`, when `pnpm test` runs, then
  it asserts on `splitDesign`, with the texts given in the test:
  1. a diff with no file under `docs/designs/` gives null;
  2. a design the PR adds with two planned entries is the result;
  3. a design on the base with three entries, of which the head changes only
     an `after:` line, gives null;
  4. a design whose head replaces one planned entry by two with new slugs is
     the result, also when the list holds, before it, another design with
     five unchanged entries (the shape of issue #446);
  5. a design whose head replaces one planned entry by two, one of them
     keeping the replaced slug, gives null;
  6. a file entry counts as new by its path: a head that adds two file
     entries to a design is the result;
  7. with two candidates and a `README.md` text that holds the path of the
     second in path order, as a relative link, the result is the second;
  8. with two candidates and a `README.md` text that holds neither path, or
     both, the result is the first in path order;
  9. each of 4, 7 and 8 gives the same result with the list reversed.
- AC-6. **Tests of the two places.** Given the tests of the split in
  `tools/scheduler/test/driver-1.test.ts` (the block "a split spec merged
  (spec 031 AC-9)"), when `pnpm test` runs, then tests there named for spec
  463 cover:
  1. *The shape of issue #446.* `main` holds two designs under
     `docs/designs/`: one whose path sorts first, with at least two children
     and `Parent: docs/product-spec.md`, and the flat split's parent design,
     with planned children, one of them the issue's, and
     `Parent: docs/delivery-system-design.md`. The spec PR changes one line
     of the first design that is no new entry, replaces the issue's bullet in
     the second with two planned bullets, adds the `README.md` naming the
     second design, and changes a line inside the `## Children` section of
     `docs/delivery-system-design.md`. The test asserts that the PR passes
     the spec-track scope (no scope violation and no fix stage, as the spec
     388 test asserts), that the merge closes the issue and ends `done`, and
     that the closing comment contains the second design's path and does not
     contain the first's.
  2. *The wrong top design is refused.* The same PR, changing a line inside
     the `## Children` section of `docs/product-spec.md` instead, is refused
     by the scope with the violation
     `docs/product-spec.md: outside spec PR scope`.
  3. *No design gained children.* A PR that adds the `README.md` and changes
     one `after:` line of a design on `main` with at least two children: the
     scope is refused with AC-3's line and without a line that ends in
     `no Parent line`; and, when such a PR is merged, the spec stage runs
     again in `write` mode and no `merges.jsonl` exists, as the existing test
     "still reruns the spec stage" asserts for its two cases.
- AC-7. **Nothing else changes.** Given the implementation PR, then its diff
  holds only the four files of section 4; `specMerged` and the spec-scope
  gate are as on `main`; and every test on `main` passes unchanged, among
  them the nested and flat split tests of
  tools/scheduler/test/driver-1.test.ts (spec 031 AC-9, spec 454 AC-5, spec
  388 AC-7), the split test of tools/scheduler/test/e2e-3.test.ts and the
  split tests of tools/scheduler/test/chain.test.ts and
  tools/scheduler/test/spec-change.test.ts.

## 4. Interfaces and files

This list is the implementation's file scope. The scheduler's directory is a
sensitive path, so the security review runs on the implementation PR.

- `tools/scheduler/src/gates/split-design.ts` (new): the function of AC-1,
  `splitDesign`. It takes the list of changed files, a reader of a file's
  head text, a reader of its base text (each returning null for an absent
  file) and the text of the README.md in the spec's directory, and returns
  a path or null.
- `tools/scheduler/src/chain/driver.ts`: `splitParent` and `specTrackScope`
  (AC-2, AC-3); the spec-track branch of the merge step and `specGateOnMain`
  (AC-4).
- `tools/scheduler/test/split-design.test.ts` (new): the tests of AC-5.
- `tools/scheduler/test/driver-1.test.ts`: the tests of AC-6.

No existing test changes. The searches made for this spec (the tests that
name spec 031 AC-9, the gate result's two split fields, the scope gate's
"no Parent line" violation and a pointer file in a spec directory) found
these, and each holds as it is:

- the nested split tests of driver-1.test.ts and e2e-3.test.ts add a design
  with two planned children, which is the one candidate;
- the spec 454 test adds beside it a design with one entry, no candidate;
- the spec 388 test replaces one planned bullet by two with new slugs;
- the tests of chain.test.ts and spec-change.test.ts give the machine a gate
  result directly, and the machine does not change;
- the two tests that assert a "no Parent line" violation (driver-2.test.ts
  and e2e-6.test.ts) have no pointer file in that spec directory, so AC-3
  leaves their line.

## 5. Verification

- `pnpm test`, carried by CI's required `test` check on the implementation
  PR: the tests of AC-5 and AC-6 pass with the rest of the suite, unchanged
  tests included (AC-7).
- The implement stage runs the three tests of AC-6 before its source change
  and reports that each fails there. On `main` both places take the design
  that sorts first, so test 1's scope refuses
  `docs/delivery-system-design.md` as outside the scope, test 2's scope
  admits the change to `docs/product-spec.md`, and test 3's PR passes the
  scope and, merged, closes the issue. That report is a claim; the
  assertions of AC-5 and AC-6 are what hold the criteria.
- The review, by reading the pull request's head and the diff it is handed:
  the list of changed files is the four files of section 4 (AC-7); both
  places in the driver call `splitDesign` with the inputs of AC-2 and no
  code path still takes the first design with two entries; `splitDesign`
  reads no file and runs no command (AC-1).
- This spec PR, by its own review: `pnpm test:docs` passes with the marks on
  specs 031, 052 and 388 and the bullet in the parent's `## Children`.

## 6. Open decisions

None.
