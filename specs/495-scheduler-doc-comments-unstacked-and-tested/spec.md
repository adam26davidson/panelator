# 495. No stacked doc comments in the scheduler source, held by a test

Status: written 2026-12-26 for issue #1507; no earlier spec text is amended or superseded.
Class: tooling
Domain: backend
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md) sections 4 (agents resolve ordinary maintenance work) and 10 (small tooling work may hang directly off a top design).

## 1. Goal

A doc comment (`/** ... */`) documents the declaration directly below it. When
a later change inserts a commented declaration between a comment and its own
declaration, the two comments end up stacked: an editor and generated
documentation show the upper comment on the wrong declaration, and the
declaration it was written for is left bare.

[Spec 315](../315-scheduler-doc-comments-on-their-declarations/spec.md)
repaired five such sites and left two newer ones out of scope (its section 2).
Issue #1507 reports those two: the token-refresh comment above
`blockEndsWhen` in `tools/scheduler/src/service/loop.ts`, and `ClosedWork`'s
comment above `DroppedWork` in `tools/scheduler/src/chain/types.ts`. Both are
on `main` at the spec's starting head,
`136c5702fa7cafd7994d3aed3dc92ec54b4ec464`. The line numbers the issue gives
have moved since it was filed, so this spec names each site by its text.

This spec repairs them, adds the test the issue asks to consider, and repairs
the other sites that test finds.

**The test is added, and with it every site it finds is repaired** *(agent's
call)*. The issue says "Consider a test that fails on two adjacent `/** */`
blocks in `tools/scheduler/src`". Spec 315 declined such a test because a
source-wide check needed repairs outside its issue. One week later the same
search finds six more sites beside the issue's two, so a repair without a
check does not hold: each bounded repair leaves the next issue behind. A test
over `tools/scheduler/src` passes only on a tree with no stacked pair, and a
test with a list of exceptions would encode known defects. The six further
sites are therefore part of this spec: they are what the issue's own test
needs, they are the same defect, and their repair is comment-only like the
two the issue names.

The eight sites at the starting head, each named by the comment that sits on
the wrong declaration:

| File | Stacked comment begins | Sits above | Belongs to |
| --- | --- | --- | --- |
| `tools/scheduler/src/service/loop.ts` | "I3: a token this close to expiry" | the spec 229 AC-2 comment and `blockEndsWhen` | `TOKEN_REFRESH_MARGIN_MS` |
| `tools/scheduler/src/chain/types.ts` | "Spec 113: a PR closed at abandonment" | the spec 284 comment and `DroppedWork` | `ClosedWork` |
| `tools/scheduler/src/chain/types.ts` | "`security`: this run was the security review" | the `ownSpec` comment and the review member of `ChainEvent` | that same member, as one block with the `ownSpec` comment |
| `tools/scheduler/src/chain/driver.ts` | "Spec 065 AC-2: a handled result frees its ADR number" | the spec 482 AC-6 comment and `StackBrokenInRun` | `runAgentStage` |
| `tools/scheduler/src/chain/machine.ts` | "Spec 424 AC-2, AC-3: the block of a counted HIL failure" | the spec 440 AC-3 comment and `hilUncountedFinding` | `blockOnHil` |
| `tools/scheduler/src/github/client.ts` | "Full pagination, PRs dropped" | the spec 343 AC-1 comment and `listOpenIssues` | `listOpenIssues`, as one block with the spec 343 comment |
| `tools/scheduler/src/quota/book.ts` | "Spec 370 AC-4 to AC-5: with the book, the claims" | the comment on `ordinaryRoute` | `reservationHold` |
| `tools/scheduler/src/state/claims.ts` | "Spec 370 AC-6: local timing of a scheduler-imposed priority hold" | the spec 386 AC-3 comment and `limit_wait` | `priority_hold` |

The "belongs to" column comes from the commit that first wrote each comment
(the declaration it was written above) and from what the comment says. The
book comment was stacked on `ordinaryRoute` from its first commit; it
describes the hold that `reservationHold` computes from the book and the
claims, and `reservationHold` has no comment.

**Comments move, declarations do not** *(agent's call)*, as in spec 315. No
non-comment line changes, so the absence of a runtime or type change can be
read from the diff.

**What counts as stacked** *(agent's call)*. Two doc blocks on consecutive
lines, with no empty line between them. A doc block followed by an empty line
and then another doc block is the form of a file's header comment (four
scheduler source files have one) and is not a pair. The check reads lines,
not syntax: every doc comment in the scheduler source that documents a
declaration starts its own line, and a line-based rule does not mistake a
glob such as `"backend/**/auth/**"` inside a string for a comment. AC-9 gives
the rule exactly.

This is not a correction of spec 315: its section 2 excludes these sites and
a test, and its criteria cover only its five repairs. Spec 315's AC-6
("The two newer sites ... remain unchanged. No test is added") bounds spec
315's own implementation pull request, which has merged; it promises nothing
about later work, so it needs no mark. The specs the moved comments cite keep
their meaning and need no mark either.

## 2. Out of scope

- Doc comments outside `tools/scheduler/src`: the scheduler's tests, the other
  packages under `tools/`, `web/`, `sdk/`, `backend/` and `firmware/`.
- A comment that sits on the wrong declaration without being stacked (for
  example one separated from the next doc block by an empty line), a bare
  declaration, the accuracy of any comment's wording, and `//` or `/* */`
  comments.
- Two doc blocks on one line. The rule reads lines, and no scheduler source
  line holds two.
- A lint rule, a new dependency, a change to a lint or test configuration, or
  a new source module. The check is one test file.
- Moving or changing any declaration, signature, field order, initializer,
  executable statement, persisted state, prompt or externally visible
  behaviour.
- Changing any comment's wording. A comment is moved whole, or two are joined
  into one block with the prose of each unchanged.
- Changes to any existing spec, the charter, protected decisions, security
  review rules, sensitive-path routing or enforcement.

## 3. Acceptance criteria

In AC-1 to AC-8, "directly above" means on the line or lines immediately
before the named declaration, with no empty line and no other comment
between, and at the declaration's indentation. "Unchanged" means the
comment's text between `/**` and `*/` is as it is at the starting head.

- AC-1. **The token-refresh comment documents the margin.** Given
  `tools/scheduler/src/service/loop.ts`, when the repaired source is read,
  then the comment `/** I3: a token this close to expiry is refreshed at the
  start of a tick. */` is unchanged and directly above
  `export const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;`. The spec 229 AC-2
  comment is unchanged and directly above `export function blockEndsWhen(`,
  with no other comment above it.

- AC-2. **ClosedWork and DroppedWork each have their own comment.** Given
  `tools/scheduler/src/chain/types.ts`, when the repaired source is read, then
  the comment beginning "Spec 113: a PR closed at abandonment" is unchanged
  and directly above `export type ClosedWork`, and the comment beginning
  "Spec 284: a branch the cleanup dropped" is unchanged and directly above
  `export type DroppedWork`, with no other comment above it. `DroppedWork`
  still precedes `ClosedWork`.

- AC-3. **The review event has one doc comment.** Given the `ChainEvent` type
  in `tools/scheduler/src/chain/types.ts`, when the member
  `{ type: "stage_ok"; stage: "review"; ... }` is read, then one doc block is
  directly above it, with one opening `/**` and one closing `*/`, holding in
  this order the complete unchanged prose of the comment beginning
  "`security`: this run was the security review" and of the comment beginning
  "`ownSpec` (spec 353 AC-2)". How the block's lines are laid out is the
  implementation's choice. Both comments describe fields of this one member,
  so neither moves elsewhere.

- AC-4. **The ADR-number comment documents runAgentStage.** Given
  `tools/scheduler/src/chain/driver.ts`, when the repaired source is read,
  then the comment beginning "Spec 065 AC-2: a handled result frees its ADR
  number" is unchanged and directly above `async function runAgentStage(`.
  The comment beginning "Spec 482 AC-6: a run of a stacked claim" is unchanged
  and directly above `class StackBrokenInRun`, with no other comment above it.
  The comment on `STACK_UNDONE` keeps its place.

- AC-5. **The HIL block comment documents blockOnHil.** Given
  `tools/scheduler/src/chain/machine.ts`, when the repaired source is read,
  then the comment beginning "Spec 424 AC-2, AC-3: the block of a counted HIL
  failure" is unchanged and directly above `function blockOnHil(`. The comment
  beginning "Spec 440 AC-3: the finding for a HIL failure" is unchanged and
  directly above `function hilUncountedFinding(`, with no other comment above
  it.

- AC-6. **listOpenIssues has one doc comment.** Given the client class in
  `tools/scheduler/src/github/client.ts`, when `async listOpenIssues()` is
  read, then one doc block is directly above it, with one opening `/**` and
  one closing `*/`, holding in this order the complete unchanged prose of the
  comment "Full pagination, PRs dropped, count asserted against the GraphQL
  total (process-spec 6.4)." and of the comment beginning "The open issues
  without their label events (spec 343 AC-1)". The comment on `listIssues` is
  unchanged. The first comment is joined and not moved to `listIssues`: it was
  written on `listOpenIssues`, it is still true of it, and the comment on
  `listIssues` says its issues are "listed as listOpenIssues does", which
  refers to it.

- AC-7. **The reservation comment documents reservationHold.** Given
  `tools/scheduler/src/quota/book.ts`, when the repaired source is read, then
  the doc block beginning "Spec 370 AC-4 to AC-5: with the book, the claims
  and the candidate's own in-flight write" is unchanged, both prose lines
  included, and directly above `async function reservationHold(`. The comment
  beginning "The ordinary limit route" is unchanged and directly above
  `function ordinaryRoute(`, with no other comment above it. The spec 380 AC-7
  comment stays on `utilisationHold`.

- AC-8. **The priority-hold comment documents priority_hold.** Given the claim
  type in `tools/scheduler/src/state/claims.ts`, when the repaired source is
  read, then the comment beginning "Spec 370 AC-6: local timing of a
  scheduler-imposed priority hold" is unchanged and directly above
  `priority_hold?: PriorityHold;`. The comment beginning "Spec 386 AC-3: the
  claim waits on a limit" is unchanged and directly above
  `limit_wait?: boolean;`, with no other comment above it. `limit_wait` still
  precedes `priority_hold`.

- AC-9. **A detector finds stacked pairs by line.** Given the new test file
  `tools/scheduler/test/doc-comments.test.ts`, when it is read, then it holds
  one function that takes a file's text and returns the 1-based line numbers
  of its stacked pairs, by this rule:
  1. The text is read line by line. A doc block opens on a line whose first
     characters after leading whitespace are `/**`, when no doc block is open.
  2. The block closes on the first line that holds `*/` after the opening
     `/**`; that can be the opening line.
  3. Two doc blocks are a stacked pair when the first's closing line has only
     whitespace after its `*/` and the next line opens the second. The pair's
     line number is that of the second block's opening line.

  And when the test runs, it calls the function on texts written in the test
  file and asserts each of these results:
  - two one-line doc blocks on lines 1 and 2, then a declaration: `[2]`;
  - a doc block of several lines that closes on line 4, a one-line doc block
    on line 5: `[5]`;
  - a one-line doc block on line 1, a doc block of several lines opening on
    line 2: `[2]`;
  - three one-line doc blocks on lines 1, 2 and 3: `[2, 3]`;
  - two indented one-line doc blocks on consecutive lines, as on class
    members: the second's line;
  - two doc blocks with an empty line between them: `[]`;
  - a doc block, its declaration on the next line, a second doc block on the
    line after: `[]`;
  - a line holding a doc block and then code after its `*/`, a doc block on
    the next line: `[]`;
  - a line of code holding the string `"backend/**/auth/**"`, a doc block on
    the next line: `[]`.

- AC-10. **The scheduler source has no stacked pair.** Given the same test
  file, when `pnpm test` runs it, then one test walks every file under
  `tools/scheduler/src`, at any depth, whose name ends in `.ts`, applies the
  AC-9 function to each and asserts that no file has a pair. It also asserts
  that the walked files include `tools/scheduler/src/service/loop.ts`, so that
  a walk that finds nothing cannot pass. When pairs exist, the failure output
  holds, for each pair, the file's path from the repository root with forward
  slashes, a colon and the line number, and one sentence saying that a doc
  comment documents the declaration directly below it and that the upper
  comment is to be moved to its own declaration or joined with the lower one.
  The test reads the files as text and imports no scheduler source module.

- AC-11. **A site that landed after this spec is repaired by the same rule.**
  Given the base of the implementation pull request, when the AC-10 test
  reports a pair that the table in section 1 does not hold, then the
  implementation repairs it in the same pull request, comment-only:
  - where the upper comment describes another declaration in the file, it
    moves unchanged to directly above that declaration, and when that
    declaration already has a doc comment the two are joined as below;
  - where both comments describe the declaration below them, they are joined
    into one doc block holding the complete unchanged prose of each, in their
    existing order.

  The declaration a comment describes is read from the commit that first wrote
  the comment and from the comment's text. The pull request's description
  names each such site and the declaration chosen, with the reason. No comment
  is deleted and none is reworded.

- AC-12. **The change is comment-only and bounded.** Given the implementation
  pull request's complete diff and changed-file list, when review reads them,
  then the changed files are the seven source files of section 4, the new test
  file, and, only for an AC-11 site, the further file under
  `tools/scheduler/src` that holds it. In every source file each changed line
  is a doc-comment line that AC-1 to AC-8 or AC-11 moves or joins: no
  declaration, statement or other non-comment line is added, removed or
  changed, and no comment prose changes. No existing test, fixture, helper or
  configuration file changes.

## 4. Interfaces and files

There is no interface, schema, runtime or persisted-state change, and no
persistent data store is added, moved or reclassified. The implementation's
file scope:

- `tools/scheduler/src/service/loop.ts`: move the token-refresh comment
  (AC-1).
- `tools/scheduler/src/chain/types.ts`: move the spec 113 comment (AC-2);
  join the two comments on the review event (AC-3).
- `tools/scheduler/src/chain/driver.ts`: move the spec 065 AC-2 comment
  (AC-4).
- `tools/scheduler/src/chain/machine.ts`: move the spec 424 comment (AC-5).
- `tools/scheduler/src/github/client.ts`: join the two comments on the open
  issues listing (AC-6).
- `tools/scheduler/src/quota/book.ts`: move the spec 370 AC-4 to AC-5 block
  (AC-7).
- `tools/scheduler/src/state/claims.ts`: move the spec 370 AC-6 comment
  (AC-8).
- `tools/scheduler/test/doc-comments.test.ts`: new; the detector, its cases
  and the scan of the scheduler source (AC-9, AC-10).
- `tools/scheduler/src/`: only for a site AC-11 describes, in a source file
  not named above, and only for the comment move or join AC-11 allows.

All of these are sensitive because they are under tools/scheduler/. No other
sensitive path is in scope. No permission, credential, token handling, gate,
bound or review enforcement changes: the lines that move are comments.

Searches of the repository's tests for the first words of each of the eight
stacked comments, and of the test files that import the seven source files,
found no test that asserts a comment's text or position: the phrases occur
only in the seven source files. The existing source scans in the scheduler's
events and actions tests read log writers and event callers, not comments. So
no existing test changes (AC-12), and the new test file is the only test
added.

The spec pull request adds this spec and its entry in the parent's Children
section; the implementation pull request edits neither document.

## 5. Verification

- **Test, run by `pnpm test` and so by CI's required `test` check:**
  `tools/scheduler/test/doc-comments.test.ts` holds the detector's cases
  (AC-9) and the scan (AC-10). On the completed tree the scan finds no pair:
  AC-1 to AC-8 remove the eight at the starting head and AC-11 any later one.
  The texts of the AC-9 cases, which hold stacked pairs on purpose, are in the
  test file under tools/scheduler/test/, which the scan does not read; its
  scope is the `.ts` files under `tools/scheduler/src` alone.
- **Implement stage, once, before it moves any comment:** it runs the new test
  file alone and reports in the pull request's description which cases fail
  and which sites the scan names. At the starting head
  `136c5702fa7cafd7994d3aed3dc92ec54b4ec464` the AC-9 rule finds eight pairs in
  seven files under `tools/scheduler/src`, one for each row of the table in
  section 1, and the AC-9 cases pass; on a later base the scan may name more
  (AC-11), and line numbers differ. This report is a claim, and no criterion
  rests on it: the test on the completed tree and the review's reading hold
  AC-1 to AC-12.
- **Implementation review, by reading the head:** each comment and declaration
  pair of AC-1 to AC-8, and of any AC-11 site the description names, is as its
  criterion says; the test file holds the AC-9 rule, each listed case with its
  expected result, and the AC-10 scan with its non-empty assertion and failure
  output.
- **Implementation review, by reading the handed-in changed-file list and
  complete diff:** only the files AC-12 allows change, and in the source files
  only doc-comment lines, with no prose changed and no comment deleted.
- **CI:** the required `test` check passes on the implementation pull request.
  The review reads its conclusion and runs nothing.
- **Spec PR validation:** the spec stage runs `pnpm test:docs`; the
  design-tree and spec tests check the parent link, the Children entry and the
  required sections.

One limit, stated so that nobody relies on more: the new test imports no
source module, so `pnpm test:affected` does not select it for a later diff
that changes only a scheduler source file. CI's whole-suite run on every
pull request that is not documentation only is what catches a newly stacked
pair.

## 6. Open decisions

None.
