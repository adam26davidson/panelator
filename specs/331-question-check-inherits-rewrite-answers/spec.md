# 331. The question check sees answers inherited through the filer's rewrites

Status: written 2026-12-19 for issue #740 from the delivery-system design;
no maintainer decision is needed. Amends built spec 062 AC-1 (which issues
supply the question check's answers) and built spec 145 section 2, the
"The question check's answered questions" paragraph (its exclusion of C8).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (the independent question check and recording answers) and section
10 (small work skips layers);
[062-capability-answer-settles-nothing](../062-capability-answer-settles-nothing/spec.md)
AC-1 and AC-2 (separate decisions from reported actions);
[121-protected-statement-answer-is-recorded](../121-protected-statement-answer-is-recorded/spec.md)
AC-5 (a protected-change answer is a decision whatever its kind);
[145-rewrite-keeps-answered-questions](../145-rewrite-keeps-answered-questions/spec.md)
AC-1, AC-2 and section 3 (scheduler-recorded rewrite lineage and its cutoff).

## 1. Goal

When the filer replaces an abandoned issue by rewriting it, the independent
question check (C8) receives the maintainer's earlier answers on the issues
that led to the replacement, not just answers on the replacement itself.
The check can apply an answer that already settles the proposed question
instead of asking the maintainer again. It sees where an inherited answer
was given and which rewrites carried it.

Today `issueAnswers` calls `answeredForIssue`, whose issue-number filter
excludes those predecessors. The review's separate cited-answers input
already uses `rewriteLineage` and the predecessor's rewrite time (spec 145).
This spec extends only C8's selection and explanatory prompt text. It is not
a correction to spec 145: that spec explicitly excluded C8, and spec 062
AC-1 explicitly excludes other issues' entries.

*(agent's call)* Use the same lineage and cutoff as citation verification:
the replacement inherits the answers its predecessor held when rewritten,
not later answers or answers from merely linked issues. Reuse the existing
pure lineage function and log reader; do not copy log entries, broaden the
issue-local reader used by other stages, or make C8 perform citation checks.
This is a small, reversible input change, not a large technical decision.

## 2. Out of scope

- Citation verification, the review's cited-answers list and live-reply
  suffixes, ADR scope, answer recording, protected-decision enforcement,
  security-review routing and the requirement for both reviews.
- Changing the filer, its rewrite rows, or the rules of `rewriteLineage`.
  Issue-body text, links and comments are not lineage sources.
- Widening `answeredForIssue`, `earlier_answers` for asking stages (spec
  284), or the current chain's answer, pending answers or recording ids.
- Changing what the question check decides, its question wording rules,
  follow-ups, bounds, requests, result schema or stage-input schema.
- Editing historical log entries, creating inherited answers in the log,
  fetching GitHub replies, or changing the console or other UI.

## 3. Acceptance criteria

- AC-1. **C8 inherits answers along genuine rewrites.** Given a question
  check for issue #300, scheduler triage rows recording #103 rewritten as
  #200 at T1 and #200 rewritten as #300 at T2, and answered log entries on
  #103, #200 and #300, when the driver builds C8's input, then it includes
  #300's own entries plus #103's entries answered at or before T1 and
  #200's entries answered at or before T2. Both the entry's answer time and
  its own predecessor's replacement time must parse to finite timestamps
  for inheritance; equality is included. Only `event: "answered"` entries
  qualify. Selection reads findings/triage.jsonl through `readJsonLines`
  and uses `rewriteLineage` unchanged. The inherited entries retain their
  original issue, question comment id, logged question and answer, kind,
  protected-change flag and answer time. It does not depend on a citation
  appearing in a diff.

- AC-2. Amended by [395-issue-body-names-a-maintainer-answer](../395-issue-body-names-a-maintainer-answer/spec.md) AC-5: an entry on another issue is included when the issue's body names it and the maintainer's reply stands. **No unestablished predecessor contributes an answer.** Given C8
  input construction, when an entry is on an unrelated issue, on a
  successor rather than a predecessor, later than its predecessor's
  rewrite, or has an unparseable inherited answer or replacement time,
  then neither answer list includes it. A relationship rejected by spec
  145 AC-2 contributes no answers: non-rewrite outcomes (including retry,
  close, escalate, file and defer), failed rows, malformed refs or issue
  numbers, self-rewrites, ambiguous successors and cycles are handled by
  the existing lineage function. A cycle yields only the current issue's
  answers. Missing triage state yields no inherited answers; a triage read
  error likewise contributes none, without discarding own-issue answers.
  Lines the tolerant triage reader skips contribute nothing. A missing
  questions log yields two empty lists; other question-log read errors
  still propagate rather than silently presenting no prior answers.

- AC-3. **Classification, order and provenance survive inheritance.** Given
  the eligible entries of AC-1 and AC-2, when C8's two strings are built,
  then entries are kept in questions-log append order (the existing
  oldest-first order), filtered into disjoint lists without grouping by
  issue or visiting an entry once per rewrite hop. Product, technical and
  unknown-kind answers belong in `answered_questions`. A capability answer
  belongs in `reported_actions` unless its question has
  `protected_change: true`, which always makes it a decision, as today.
  Each empty list is `(none)`. Own-issue line formats stay byte-for-byte as
  today, and the existing `oneLine` normalization is retained for question
  and answer text. An inherited line inserts
  ` (asked on #<source>; rewritten as #<successor>, then as #<next>)`
  between its existing kind/time parentheses and `: Question:`; the path
  ends at the current issue and has only one issue for a direct rewrite.
  For example, an inherited technical decision reads
  `#101 (technical) (asked on #103; rewritten as #200, then as #300): Question: Where? Answer: Local`.
  A direct inherited capability report reads
  `#102 (capability, answered <at>) (asked on #200; rewritten as #300): Question: Access? Answer: Done`.
  Rendered question-check prompts carry both complete strings, including
  provenance, just as their stage input does.

- AC-4. Amended by [395-issue-body-names-a-maintainer-answer](../395-issue-body-names-a-maintainer-answer/spec.md) AC-6: the introductions also describe the answers the issue's body names. **The prompt describes both sources without changing judgement.**
  Given the question-check prompt, when its two answer sections are
  rendered, then their introductions say that the lists include this
  issue and predecessors replaced by scheduler-recorded rewrites, and
  explain the source issue and rewrite path on inherited lines. They make
  clear that lineage carries the earlier answer, not broader authority:
  the check judges whether that answer actually settles this question.
  Keep the existing rule to return `decide_yourself` citing an answer that
  settles the question. Keep the capability rule that a reported action
  settles a question only if carried out, and that a still-standing
  blocker gets `send` with the existing follow-up wording. These rules
  apply equally to own-issue and inherited answers. The protected-change
  rule and every other decision rule remain unchanged.

- AC-5. **The widened view is read-only and specific to C8.** Given the
  widened C8 input, when it is constructed, then no log or triage entry is
  written, copied or re-keyed, and no inherited answer is added to the
  current chain's answer or recording state. Normal logging of a check's
  result and any newly sent question is unaffected. `answeredForIssue`
  remains issue-local for its other callers, including `earlier_answers`.
  Expose the existing read-only `answeredEntries` reader for C8 to filter
  once; preserve its parsing, missing-file and read-error behavior and the
  behavior of `answeredEntry`. Citation verification and ADR-scope behavior
  remain unchanged.

## 4. Interfaces and files

The implementation may change these paths, all sensitive under the scheduler
or agents prefixes. No broader directory is needed.

- `tools/scheduler/src/chain/driver.ts`: build `issueAnswers` from the
  exported answered-entry reader, load rewrite lineage once per input,
  filter by AC-1/AC-2, retain the existing classification and add AC-3's
  provenance. Limit the widened selection to C8 (AC-5).
- `tools/scheduler/src/state/questions.ts`: export the existing
  `answeredEntries` function without changing its semantics, or the
  issue-local semantics of `answeredForIssue` (AC-5).
- `agents/stages/question-check.md`: revise the introductions and explain
  inherited provenance and applicability as AC-4 requires. No changes to
  its front matter, result format or protected-decision rules.
- `tools/scheduler/test/driver-1.test.ts`: extend the C8/C10, spec 062 AC-1
  and spec 121 AC-5 input tests with real-driver cases for AC-1 through
  AC-5. Cover direct and transitive inheritance; mixed current and ancestor
  entries in append order; all answer kinds, missing question and inherited
  protected-change capability; equal and later cutoff times; unparseable
  times; unrelated and successor entries; sent-only entries; rejected
  lineage rows, ambiguity and cycles; missing and unreadable triage; and
  provenance in both input strings and rendered prompts. Check that the
  inherited entries are not copied into the log or recording state and
  that a predecessor's answer does not enter a plan's `earlier_answers`.
  Existing own-issue strings and citation-lineage tests stay unchanged.
- `tools/scheduler/test/paused.test.ts`: extend the questions-log tests to
  exercise the exported reader, including append order, answered-only
  filtering, torn-line skipping, missing log and other read errors, and
  assert that `answeredForIssue` still returns only the named issue (AC-5).
- `tools/scheduler/test/stages.test.ts`: extend the C8/C10 and spec 062 AC-2
  prompt pins to cover both sections' own-issue/predecessor scope,
  provenance explanation and unchanged decision/capability rules (AC-4).

Test searches for spec 062 AC-1/AC-2, spec 145, the changed source files,
the two answer fields and the prompt introductions found the tests above.
The existing lineage unit tests, schema tests, cited-answer/ADR tests and
capability end-to-end test need no changed assertions: their behavior and
formats stay true. The lineage module itself is reused without edits.

## 5. Verification

- The implement stage adds the real-driver and log-reader cases named in
  section 4. Tests assert the exact selected entries, exclusions, split,
  order and provenance in the actual stage input and rendered prompt, not
  merely a helper's result. The direct and transitive C8 cases fail against
  the old input construction because no predecessor answers appear.
- Prompt tests pin AC-4's inclusion and applicability explanations and
  retain the existing decision, capability and protected-change pins.
- CI's required `test` check runs `pnpm test`, including these tests, the
  unchanged cited-answer and ADR-scope tests, and recorded end-to-end chain
  tests. Tests provide evidence for every behavioral acceptance criterion;
  no live maintainer exchange or operational-state edits are required.
- The review stage reads the handed diff and changed-path list against
  section 4 and checks that only C8's view is widened, lineage is sourced
  from scheduler triage, the cutoff and classification match the criteria,
  and citation verification, answer recording and protected-decision rules
  are unchanged. It reads the tests and required-check conclusions rather
  than running commands.

## 6. Open decisions

None.
