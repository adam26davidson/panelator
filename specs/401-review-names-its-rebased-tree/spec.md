# 401. Review names the PR head and the worktree it actually reads

Status: written for issue #1026 from the delivery-system design. Amends
[228-re-review-reuses-first-review-record](../228-re-review-reuses-first-review-record/spec.md)
AC-1 via this spec's AC-3, and
[300-read-only-stages-have-no-shell](../300-read-only-stages-have-no-shell/spec.md)
AC-6 and AC-7 via this spec's AC-2 and AC-4. Both specs are built (issues #520
and #637 are closed); this spec's build carries out the amendments.
Class: bug. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 4 (autonomous recovery), 6.3 (independent read-only review), and 10
(small bugs can hang directly from a top design);
[015-chain-keeps-its-work](../015-chain-keeps-its-work/spec.md) AC-1 and AC-12
(the review's deliberately unpushed rebase and its rollback);
[300-read-only-stages-have-no-shell](../300-read-only-stages-have-no-shell/spec.md)
AC-4 (the diff already uses the worktree after preparation, not the pushed head).

## 1. Goal

Tell a reviewer which tree it is reading, without making it reconcile a
worktree SHA with a different PR SHA or report that deliberate difference as
a defect. The PR identity, CI conclusions, readable source and diff must have
unambiguous referents.

The driver currently binds review to the PR head, then may rebase that head
onto origin/main without pushing. The input names only the PR head, while
the worktree and supplied whole diff use the rebased head. The evidence rule
still asks for lines at the PR head. The issue reports two reviews stopping
on exactly this mismatch.

*(agent's call)* Keep the existing rebase. Review already reads the proposed
changes integrated with main, and spec 300 AC-4 deliberately supplies that
tree's diff. Naming that tree fixes the missing context without changing
rebase, push, verification or approval policy. This is a local input/prompt
bug, not a large technical decision or a correction-track change: no landed
criterion requires the input to name both heads and the comparison main.

## 2. Out of scope

- Which stages rebase, rebase conflict handling, pushing a review rebase,
  undoing a failed run's rebase, or syncing the next stage.
- CI execution, the head CI checks, PR binding, completed approval caching,
  merge gates, and review-result, claim or event schemas.
- Re-review record selection, evidence remapping, carry rules, or the diff
  since an earlier review. This change explains their PR-head identity; it
  does not redesign the record or treat the whole diff as the diff since.
- Review criteria, security review criteria or instructions, sensitivity
  selection, reviewer independence, scope enforcement, or the requirement
  that both reviews approve a sensitive diff. The shared stage prompt only
  clarifies the source tree and evidence locations.
- New reviewer tools, shell access, UI, or historical run backfill.

## 3. Acceptance criteria

AC-1. Amended by [473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) AC-9: for a stacked head the comparison line names the head it was stacked on. **The input identifies the review tree.** Given a non-conversation
review run with a bound PR, when preparation is complete and the driver
builds its input, then the optional stage-input string `review_tree` is set
to a readable context block naming all three full 40-character commit IDs,
with distinct labels: the bound PR head (`pr.head_sha`), the actual worktree
HEAD the reviewer will read, and origin/main used as the comparison reference
for this run's whole diff and file list. The worktree ID and main ID describe
the same snapshot as those artifacts; neither is guessed from the PR head.
The existing `pr` value and CI summary continue to identify the bound PR head,
not the local rebase. Failure to obtain this context postpones review before
any harness starts, through the existing `pr diff: <error>` preparation-failure
path, rather than starting with missing or invented context. Other stages and
conversation turns receive no `review_tree` field.

AC-2. Amended by [473-stacked-head-own-patch](../473-stacked-head-own-patch/spec.md) AC-9: for a stacked head preparation makes no rebase and no merge. **A fresh review explains why the heads can differ.** Given the
stage prompt, when rendered for AC-1's run, then a `{{review_tree}}` block
appears before the `Pull request:` line, leaving the description immediately
after that line. It states whether this preparation made an unpushed rebase,
left the head unchanged, or preserved an already prepared tree for a resumed
session. For a fresh review whose preparation rebased the head, it explicitly
says the worktree is the PR head rebased onto the named origin/main and that
this rebase was not pushed. For an unchanged preparation it does not invent a
second head or claim a rebase moved HEAD. A preserved resumed tree is described
as preserved, not as rebased onto a main that may have moved while it waited;
its named origin/main is the current comparison reference, not a claim about
the base of the earlier rebase.

The prompt explains that the worktree and the whole supplied diff/file list
are the review source, while the PR head is the remote PR/CI identity. It
explicitly says a difference explained by this preparation is expected, not
itself a PR defect, and does not ask the reviewer to fetch, check out, push,
rebase or reconcile commits. This does not suppress genuine inconsistencies
between the declared context and supplied artifacts. The diff instructions
continue to explain removed/context lines and unchanged files relative to the
supplied diff's merge base, explicitly referring to the review worktree rather
than implying the remote PR head. The no-shell and untrusted-data rules stay.
This amends spec 300 AC-6's quoted paragraph only for that clarification.

AC-3. **New evidence uses the readable worktree.** Given a review finding or
a newly judged per-criterion entry, when the reviewer cites a repository path
and line or range, then the shared prompt directs it to use the declared
review worktree's lines, including when that head differs from the PR head.
The result format remains repo-relative path and line/range, with no new SHA
or provenance property. Description and CI judgements retain `pr-description`
and `ci`. References to judging the current head in re-review instructions
mean the current readable review worktree for newly judged evidence; record
heads and the diff since remain PR-head comparisons, and existing carried
entries remain governed by their existing carry/remapping rules. This amends
spec 228 AC-1's evidence-location wording, not its record contents or coverage.
The prompt contains no unqualified rule requiring newly read source evidence
to be at the remote PR head instead.

AC-4. **The context reaches every review prompt form.** Given a normal
review, security pass or re-review, on either harness, when its prompt is
fresh (including a fresh fallback), then AC-1 to AC-3 apply. Given a review
resumes after a maintainer answer or a usage-limit cut, when the runner builds
the short reply/cut-resume prompt, then it includes this run's `review_tree`
context and the worktree-evidence rule before the existing line naming this
run's diff file. That line's “current head” refers explicitly to the declared
worktree head, not the remote PR head. A resumed run reports the actually
preserved worktree, even if origin/main moved; it performs no new rebase just
to make the explanation true. A conversation turn carries neither the new
context nor the diff-file note, and its read-only behaviour is unchanged.
Other stages' short prompts gain no review context. This amends spec 300
AC-7 by adding the context alongside its existing diff-file line.

AC-5. **Compatibility and regressions are tested.** Given stage-input
validation and rendering, when `review_tree` is absent, then validation stays
compatible and the placeholder renders `(none)`; a present string is accepted
and a non-string rejected. Rendering is single-pass: placeholder-looking text
inside the context stays literal. Automated tests cover:

- A PR behind main: PR head and worktree head differ, all declared IDs match
  the bound PR/worktree/comparison main, the prompt explains the unpushed
  rebase, the diff matches the declared worktree, and the remote PR head is
  unchanged. Include main changing a file outside the PR diff, so the
  worktree source of unchanged files is unambiguous.
- An unmoved head, the security pass, a re-review, and absence of the field
  on a plan run and a conversation turn.
- Fresh, resumed, cut-resumed and fresh-fallback prompt paths; a resumed tree
  preserved while main moves; the correct evidence-source rule in each
  review prompt, and no new context in another stage's short prompt.
- Context-read failure postponing without a harness launch; existing
  diff-read failure behaviour; no unresolved new placeholder.

Existing tests pinning the review's rebase, rollback after postponement, and
lack of a pushed rebase must continue to pass. No test is changed to require
review to read the remote PR head instead.

## 4. Interfaces and files

Implementation may change or add the following files. Scheduler and agent
files here are sensitive; listing them authorizes only the input/prompt and
test changes above, not any enforcement or approval-policy change.

- `tools/scheduler/src/chain/driver.ts`: build review-tree context beside the
  whole-diff preparation; preserve PR/CI identity and postpone context-read
  failures (AC-1, AC-2, AC-4).
- `tools/scheduler/src/stages/prompt.ts`: optional string input field,
  single-pass placeholder rendering and shared context in fresh/reply/cut
  prompts (AC-2 to AC-5).
- `tools/scheduler/src/runner/run.ts`: pass the current review context into
  reply/cut-resume renderers, including fallback paths (AC-4).
- `schemas/scheduler/stage-input.json`: admit the optional string (AC-5).
- `agents/stages/review.md`: review-tree block, diff/source explanation and
  evidence-location wording (AC-2, AC-3).
- `tools/scheduler/test/driver-pr-diff.test.ts`: extend the existing rebased,
  unmoved, security, re-review, other-stage and conversation fixtures, plus
  context-read failure coverage (AC-1, AC-4, AC-5).
- `tools/scheduler/test/stages.test.ts`: context rendering and review prompt
  assertions, short-prompt additions and compatibility (AC-2 to AC-5).
- `tools/scheduler/test/schema.test.ts`: optional string validation (AC-5).
- `tools/scheduler/test/run.test.ts`: runner propagation to fresh, resumed,
  cut-resumed and fallback prompts, and no context for other stages or a
  conversation turn (AC-4, AC-5).
- `tools/scheduler/test/driver-resume-tree.test.ts`: update its exact
  short-prompt ordering assertion for the added context, and assert a review
  preserved across moved main names the actual tree (AC-4, AC-5).
- `tools/scheduler/test/review-record-schema.test.ts`: pin the clarified
  source-evidence rule without changing record/result validation or carry
  semantics (AC-3).

Searches for review.md, its evidence-location and diff-note literals, the
changed source files and spec 228/300 references found the tests above.
The spec 015 driver and recorded-chain tests, review-findings-234 prompt
assertions and driver-review-record tests need no changed assertion: this
spec preserves their rebase, one-pass findings and record contracts.

## 5. Verification

- CI's required test check runs the scheduler schema, prompt, runner and
  driver tests of AC-5 as part of the repository suite. Tests, not an author's
  command report, establish the SHA/artifact agreement, resumed propagation,
  postponed failure and unchanged remote head.
- The implement stage runs the affected test files during development and
  the repository-required final test command, reporting observed output in
  the PR description. Existing spec 015 rebase/rollback regressions remain
  in the suite; the implementation does not rewrite their expected behaviour.
- Review reads the supplied changed-file list and diff, the context block,
  renderer/runner/driver wiring, schema and assertions. It checks all three
  commit identities are sourced correctly, all prompt forms explain the
  worktree, evidence instructions agree, and no rebase/push/approval or
  security-enforcement policy changed. Review reads required check conclusions
  and runs no commands.

## 6. Open decisions

None.
