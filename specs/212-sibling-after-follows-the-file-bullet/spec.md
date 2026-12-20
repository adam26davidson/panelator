# 212. A sibling's `after:` follows a child to its file bullet, and the bullet keeps its issue

Status: written 2026-12-10 for issue #462. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks three units of
[031-design-files-children](../031-design-files-children/spec.md): AC-1 (by
AC-3), AC-2 (by AC-1 and AC-2) and AC-5 (by AC-2). Spec 031 is built (issue
#41 closed), so the marks are plain and this spec's build carries out the
amended behaviour.
Not a correction of a landed spec (spec 200): spec 031 AC-5 says the
design-tree check does not require the issue number, and no criterion asks
the stage prompt to speak of the siblings' `after:` lines, so the fix changes
what those criteria ask.
Needs nothing of spec 209 on `main` (issue #460 is open): the two specs change
different functions and different paragraphs, and either may be built first.
Class: tooling. Domain: automation (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 (a design lists its children; the rules are enforced in code) and
section 4 (the spec agent writes and completes specs);
[031-design-files-children](../031-design-files-children/spec.md) AC-1 (the
`## Children` form: `after:` names a planned sibling by slug or a file sibling
by path; a spec PR replaces its planned bullet with the file bullet), AC-2
(the design-tree check), AC-5 and AC-6 (`after:` as the `blocked` label; a
file sibling with no `issue #<n>` is treated as done) and AC-10 (what the
stage prompt says about a breakdown);
[209-split-child-done-with-its-design](../209-split-child-done-with-its-design/spec.md)
section 2 (it leaves the form of an `after:` reference to this issue) and AC-1
(a file sibling that is a design is judged by its children);
[ADR 0016](../../docs/decisions/0016-product-breakdown-is-one-ordered-design.md)
(the product breakdown, whose order is its `after:` lines).

## 1. Goal

A planned child's spec PR replaces the child's planned bullet with the file
bullet (spec 031 AC-1). Two things go wrong at that edit, and nothing tells
the spec stage about either.

- Every sibling whose `after:` names the child by slug now names no sibling,
  and the design-tree check fails with `after: <slug> names no sibling`. The
  message does not say that the slug became a path. The spec PRs of
  `docs/designs/product-v0-build.md` each found the rewrite by reading the
  failure.
- If the file bullet is written without `(issue #<n>)`, nothing fails. The
  children scan cannot judge the sibling, logs `child-after-unknown` and
  treats it as done (spec 031 AC-5), so every child waiting on it is unblocked
  when the spec merges, before the implementation exists.

After this spec:

- the spec stage's instructions say that the same PR rewrites each sibling's
  `after: <slug>` to the spec's path, and that the issue number on the file
  bullet is what keeps the waiting siblings blocked;
- the design-tree check names the path to write when an `after:` slug is the
  slug of a file sibling;
- the design-tree check refuses an `after:` reference to a spec file sibling
  whose bullet records no issue, so the second failure is a failed check on
  the spec PR and no longer a silent early unblock.

The form of `after:` does not change: a planned sibling by slug, a file
sibling by path (section 4 gives the reasons).

## 2. Out of scope

> Amended by [359-waited-on-design-specs-record-their-issues](../359-waited-on-design-specs-record-their-issues/spec.md) AC-1: the nested numberless-spec case is now checked recursively; the scan fallback stays unchanged.

- Accepting a slug in `after:` for a file sibling, in the check, the scan or
  the report. Section 4 says why the path stays the one form.
- The children scan (`tools/scheduler/src/children/scan.ts`). Its handling of
  a file sibling with no issue (log `child-after-unknown`, treat as done)
  stays for a tree that reached `main` without the check, and the body of the
  issue it files for a planned child stays as it is.
- A file sibling that is a design (`docs/designs/<slug>.md`). Spec 209 judges
  it by its children and its split instructions say what its bullet carries;
  AC-2 does not require a number on it.
- A spec file bullet with no issue inside a sub-design that a sibling waits on
  from the design above. Spec 209 AC-1 counts such a bullet as done and lists
  it as `unknown`. AC-2 covers a bullet that an `after:` names directly; the
  nested case is recorded as a finding of this spec's run.
- The spec review criteria (`agents/profiles/spec/review-criteria.md`). The
  check fails on the spec PR before the review reads it.
- Any design's `## Children` section other than listing this spec. Every
  `after:` reference on `main` today already names its file sibling by path
  and every such bullet carries its issue.

## 3. Acceptance criteria

"Given" states are `## Children` sections passed to `checkDesignTree`, as in
`tools/scheduler/test/design-tree.test.ts`. `D` is the design's path. A
*spec file sibling* is a file child whose path has the form
`specs/NNN-<slug>/spec.md`; its *slug* is `<slug>` (`childSlugOfPath`) and its
*recorded issue* is the `issue #<n>` of its bullet (spec 031 AC-1, the
`issue` of its `ChildEntry`).

- AC-1. **The check names the path when the slug became a file bullet.**
  Given `D` lists `` - `specs/106-a/spec.md` (issue #5) `` and a planned child
  `b` with `after: a`, then the check returns, for that reference, the one
  error
  ``D: planned child b: after: a names the planned bullet that `specs/106-a/spec.md` replaced; write that path``
  and no `names no sibling` error. Given two spec file siblings share the slug
  `a`, then the message names both paths in bullet order, joined by ` or `.
  Given `after: ghost`, where `ghost` is neither a planned sibling's slug nor
  a spec file sibling's slug, then the error is `after: ghost names no
  sibling` as today. Given `a` is both a planned sibling's slug and a spec
  file sibling's slug, then the reference names the planned sibling and this
  criterion adds no error (spec 031 AC-2 already reports the planned bullet
  that was not replaced).
- AC-2. Amended by [359-waited-on-design-specs-record-their-issues](../359-waited-on-design-specs-record-their-issues/spec.md) AC-1: spec bullets recursively beneath a waited-on design also require their recorded issues, while design bullets themselves still need no number. **A spec bullet that a sibling waits on records its issue.** Given
  `D` lists `` - `specs/106-a/spec.md` `` with no `issue #<n>` in its text and
  a planned child `b` with `after: specs/106-a/spec.md`, then the check
  returns the error
  ``D: planned child b: after: specs/106-a/spec.md names a spec whose bullet records no issue, so the scheduler cannot tell when it is done; add `(issue #<n>)` to that bullet``.
  Given the bullet reads `(issue #5)` or `(row E, issue #38)`, then no error.
  Given no planned child's `after:` names the bullet, then no error, with or
  without a number. Given `after: docs/designs/s.md` and that bullet has no
  number, then no error. Given two planned children name the same bullet,
  then one error for each. Given the real repository, then the check passes.
- AC-3. **The stage instructions.** The last sentence of the paragraph "A
  design's breakdown." of `agents/stages/spec.md` ("When a child's spec is
  written, its spec PR replaces the planned bullet with the file bullet,
  keeping `(issue #<n>)`.") is followed by text that says:
  - the same PR rewrites every sibling `after:` that names the child's slug to
    the spec's path, because `after:` names a planned sibling by slug and a
    file sibling by path, and the design-tree check (`pnpm test:docs`) fails
    while a sibling still names the slug;
  - `(issue #<n>)` on the file bullet is the child's issue, and it is how the
    scheduler judges the child done: siblings that wait on the child stay
    blocked until that issue closes, and without the number they would be
    released when the spec merges, before the implementation exists, so the
    check refuses a waited-on spec bullet that lacks it.

  No other text of the stage prompt changes. Given the built prompt, a reader
  finds both statements in that paragraph.
- AC-4. **The profile and the README.** In
  `agents/profiles/spec/instructions.md` the clause "a spec's PR replaces its
  planned bullet with the file bullet" gains "keeping `(issue #<n>)`, and
  rewrites each sibling's `after: <slug>` to the spec's path". The
  design-hierarchy paragraph of `specs/README.md` says, after its sentence on
  the spec PR replacing the planned bullet, that the same PR rewrites the
  siblings' `after:` references from the slug to the spec's path and that the
  design-tree check requires `issue #<n>` on a spec bullet named by an
  `after:`.
- AC-5. Amended by [359-waited-on-design-specs-record-their-issues](../359-waited-on-design-specs-record-their-issues/spec.md) AC-3: the formerly accepted nested numberless-spec fixture now expects recursive diagnostics. **Everything else is unchanged.** The other errors of
  `checkDesignTree`, and `designTreeReport`, the parser and the children
  scan, are as before: given the existing cases of `design-tree.test.ts`,
  `spec.test.ts` and `children.test.ts`, they pass unchanged, except a case
  whose fixture has an `after:` naming a spec bullet with no issue and runs
  the check, which gains the number or expects AC-2's error.

## 4. Design notes (agent's calls)

- **The path stays the one form for a file sibling.** The issue offers a
  second direction: accept in `after:` a slug that matches a file sibling's
  slug. It is not taken, for these reasons.
  - It would not remove the rewrite everywhere. A child that splits is
    replaced by `docs/designs/<slug>.md`, whose name the stage chooses, and
    spec 209 AC-4 already has that PR rewrite the siblings' `after:` to the
    path. Nothing requires a spec's directory slug to equal the planned slug
    either, so the slug form would hold for some replacements and fail for
    others.
  - `after:` is read by the check, by the scan when it files and when it
    unblocks, and by the judgement spec 209 adds. One form per kind of sibling
    keeps each of them a lookup by slug among planned entries or by path among
    file entries. A slug that may be either is a new rule in each.
  - The failure this direction would remove is already loud: the check fails
    on the spec PR, and AC-1 makes its message name the fix. The failure that
    is silent is the missing issue number, and AC-2 closes it whatever form
    the reference has.
  - The path form is what `main` holds. Ten planned bullets of
    `docs/designs/product-v0-build.md` have been replaced by their specs
    (issues #428 to #437), each with its siblings' references rewritten to the
    path and its issue number kept.

  The cost is that two sibling spec PRs may each rewrite the same `after:`
  line and conflict at rebase. Spec 201 resolves only added bullets, so that
  conflict goes to the fix stage, which keeps both rewrites.
- **The check may require the number now.** Spec 031 AC-5 left the number
  optional "so a design can be written before the number is known". A spec
  file sibling exists on `main`, so its spec was written for an issue, and the
  number is known when the bullet is written. A spec built by hand with no
  issue cannot be judged done by the scan at all; an `after:` on it either
  names work that is finished, and is dropped, or needs an issue, which is
  then recorded. The requirement is limited to bullets an `after:` names, so
  the many file bullets of the top designs that record no issue are not
  touched.
- **The scan keeps its fallback.** With AC-2 the case of spec 031 AC-5 (an
  `after:` to a file sibling with no issue) cannot pass the check, but a merge
  made by hand past a failing check can still put it on `main`. The scan then
  logs `child-after-unknown` and files the child unblocked, as spec 031 AC-5
  chose.

## 5. Interfaces and files

This list is the implementation's file scope. `tools/scheduler/` and
`agents/` are sensitive paths, so the security review runs on the
implementation PR.

- `tools/scheduler/src/gates/design-tree.ts` (`checkPlanned`: AC-1's message
  and AC-2's error).
- `agents/stages/spec.md` (the paragraph "A design's breakdown.", AC-3).
- `agents/profiles/spec/instructions.md` (AC-4).
- `specs/README.md` (AC-4).
- Tests: `tools/scheduler/test/design-tree.test.ts` (AC-1, AC-2, the real
  repository), and under `tools/scheduler/test/` any other test, fixture
  (`tools/scheduler/test/fixtures/`) or helper
  (`tools/scheduler/test/helpers/`) that asserts the changed text of the two
  prompt files or passes a tree with a numberless waited-on spec bullet
  through the check (AC-5).
- `dev-logs/` as a directory for the implementation's log.

No other file is changed by the implementation.

## 6. Verification

> Amended by [359-waited-on-design-specs-record-their-issues](../359-waited-on-design-specs-record-their-issues/spec.md) AC-3: a numberless design bullet is accepted only when its waited-on subtree satisfies the recursive spec-bullet check.

- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean,
  including in `design-tree.test.ts`:
  - AC-1: the slug of a spec file sibling gives the message with the path and
    no `names no sibling`; two file siblings with one slug give both paths;
    `after: ghost` gives `names no sibling`; a slug that is both planned and a
    file sibling's adds no error of AC-1;
  - AC-2: a waited-on spec bullet with no issue gives the error; with
    `(issue #5)` and with `(row E, issue #38)` none; a bullet nobody waits on
    none; a design file sibling with no number none; two waiting children two
    errors;
  - the check over the real repository passes.
- A reader checks that `agents/stages/spec.md` carries the two statements of
  AC-3 in the paragraph "A design's breakdown." and nothing else of it
  changed, and that `agents/profiles/spec/instructions.md` and
  `specs/README.md` carry AC-4's text.

## 7. Open decisions

None.
