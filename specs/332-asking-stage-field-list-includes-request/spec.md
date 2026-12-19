# 332. The asking-stage result field list includes `request`

Status: written 2026-12-19 from the delivery-system design for issue #741;
specs derived from that design need no maintainer approval (design section 11).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 3 (what agents cannot do), 8 (credential, funds and first-contact
requests) and 10 (small work skips layers);
[030-beyond-github](../030-beyond-github/spec.md) AC-6 (the optional request
field, required for the three request kinds);
[067-incomplete-request-is-sent-back-for-completion](../067-incomplete-request-is-sent-back-for-completion/spec.md)
AC-4 (asking stages are told the request rule);
[146-request-paragraph-names-type-and-shapes](../146-request-paragraph-names-type-and-shapes/spec.md)
section 2 (this contradictory sentence was explicitly left out of scope).

## 1. Goal

Remove the contradiction between the asking-stage result field list, which
ends with "no other fields" but omits `request`, and the next paragraph,
which requires a `request` for a credential, funds or first-contact
capability question. All six asking stages must explicitly permit that
field without relaxing the limit on other agent-written fields.

The affected objects are `escalation` in plan, implement, fix and review,
and `question` in spec and design. The existing question schema already
permits `request`; this is a prompt correction, not a schema or runtime
change.

*(agent's call)* Keep the closed field list and add `request` alongside the
existing optional fields, qualified by "as this prompt describes". This
makes the two paragraphs consistent while leaving the following paragraph
responsible for when a request is required and how it is shaped. It neither
requires a request on every question nor permits scheduler-owned fields
such as `protected_change` to be supplied by an asking stage.

This is a new spec rather than a correction to spec 146: that spec's
section 2 explicitly excluded this sentence and AC-1 required the rest of
each prompt to be unchanged by its implementation. Its request-paragraph
requirements remain unchanged; this spec covers the separate field-list
sentence that issue #741 names. No earlier request criterion is amended or
superseded.

## 2. Out of scope

- Changing the shared request paragraph, its example, the types or shapes
  of requests, or the handling of an incomplete request.
- Changing result examples, result schemas, scheduler code, question-check
  behavior, request rendering or maintainer notifications.
- Changing follow-up, reply-quote or new-blocker rules, what questions may
  reach the maintainer, or who may set `protected_change`.
- Refactoring or deduplicating stage prompts, or changing any other prompt
  text beyond line wrapping local to the sentence of AC-1.
- Changing protected maintainer decisions, the charter, sensitive-path
  coverage, security review rules or their enforcement.

## 3. Acceptance criteria

- AC-1. **Every asking-stage field list permits the request.** Given the
  result-shape explanations in the six prompts listed in section 4, when
  each is read after the change with whitespace runs collapsed to one
  space, then its existing sentence beginning "The `escalation` object may
  also carry" or "The `question` object may also carry" is replaced in the
  same place by exactly the applicable sentence below:

  ```text
  The `escalation` object may also carry `follow_up` with `reply_quote`, `new_blocker`, and `request`, as this prompt describes; no other fields.
  The `question` object may also carry `follow_up` with `reply_quote`, `new_blocker`, and `request`, as this prompt describes; no other fields.
  ```

  The first applies to plan, implement, fix and review; the second applies
  to spec and design. Each prompt has exactly one such sentence, still
  immediately before the existing paragraph headed **A request for a
  credential, funds or a first contact.** The field remains optional in
  the general list and required in the circumstances the next paragraph
  already describes.

- AC-2. **The change stays confined to that sentence.** Given the
  implementation diff, when its changed paths and prompt hunks are read,
  then each prompt changes only the sentence of AC-1 and its local line
  wrapping. In particular, the request paragraph and example, result
  shapes, follow-up and decide-mode instructions, token-reach rules and
  all other prompt text remain unchanged. The only other implementation
  change is the regression coverage of AC-3; no schema or runtime changes
  are needed.

- AC-3. **A regression test pins the closed list in all six stages.** Given
  `tools/scheduler/test/stages.test.ts`, when the suite runs after the
  change, then a parameterized test naming spec 332 AC-1 covers plan,
  implement, fix, review, spec and design. For each stage it collapses
  whitespace, extracts the sentence beginning with the applicable
  "The `escalation` object may also carry" or "The `question` object may
  also carry", asserts exactly one occurrence, and compares the entire
  sentence to the applicable literal in AC-1, including `request` and
  "no other fields". It also checks that the request-paragraph heading
  immediately follows that sentence, separated only by whitespace.
  This assertion fails on the previous sentence that omits `request`;
  finding `request` elsewhere in the prompt cannot satisfy it. Existing
  prompt-rendering tests and the spec 067 AC-4 / spec 136 AC-1 request
  rule tests and spec 146 AC-2 paragraph/example tests pass unchanged.

## 4. Interfaces and files

Implementation changes:

- `agents/stages/plan.md`: the escalation field-list sentence (AC-1, AC-2).
- `agents/stages/implement.md`: the escalation field-list sentence (AC-1, AC-2).
- `agents/stages/fix.md`: the escalation field-list sentence (AC-1, AC-2).
- `agents/stages/review.md`: the escalation field-list sentence (AC-1, AC-2).
- `agents/stages/spec.md`: the question field-list sentence (AC-1, AC-2).
- `agents/stages/design.md`: the question field-list sentence (AC-1, AC-2).
- `tools/scheduler/test/stages.test.ts`: add the six-stage field-list pin
  (AC-3), retaining existing assertions.

Searches across repository tests for the six prompt filenames and the
changed sentence found no existing assertion that becomes false; the
existing stages test file must gain the AC-3 assertions. Tests of request
completion, paragraph equality and schema-valid examples already live in
that file and need no changes to their expectations. Other prompt-content
tests cover unchanged text.

This spec PR adds this spec and its entry in the parent's Children list;
it does not edit the implementation files. The implementation paths under
agents/ and tools/scheduler/ are sensitive and remain subject to the
existing scope gate and independent security review. No sensitive-path,
security-review or protected-decision rule changes.

## 5. Verification

- CI's required `test` check runs the tests in
  `tools/scheduler/test/stages.test.ts`, including the new six-stage pin
  (AC-1, AC-3), the existing render checks and the request paragraph and
  example checks (AC-3). The implement stage runs the repository-required
  tests before reporting its work complete.
- The review stage reads the implementation's changed-file list and full
  diff supplied by the scheduler to check the exact six sentences, their
  placement, the test's isolated whole-sentence assertions and the absence
  of unrelated prompt, schema or runtime edits (AC-1 through AC-3). It
  reads the required check conclusion; it runs no commands.
- For this documentation-only spec PR, the spec stage runs
  `pnpm test:docs`; CI's required `test` check runs the same documentation
  checks. The review reads this spec's parent linkage and Children entry.

## 6. Open decisions

None.
