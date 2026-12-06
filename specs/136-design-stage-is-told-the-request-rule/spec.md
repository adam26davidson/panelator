# 136. The design stage is told how a credential, funds or first-contact request is completed

Status: written 2026-12-06 from the delivery-system design for issue #287;
specs derived from that design need no maintainer approval (design section 11).
Amends [067-incomplete-request-is-sent-back-for-completion](../067-incomplete-request-is-sent-back-for-completion/spec.md)
AC-4 (the design stage is one of the asking stages it tells), marked as
section 4 records.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (item 3, "What agents cannot do": credentials and access, funds,
first contact), section 4 (a failed run is retried and bounded by the
chain's own counts), section 8 ("Credentials", "Funds", "First contact": what
a request names) and section 10 ("Small work skips layers": a tooling spec
hangs directly off a top design);
[067-incomplete-request-is-sent-back-for-completion](../067-incomplete-request-is-sent-back-for-completion/spec.md)
AC-2 (an incomplete request on "a spec or design `question` verdict" runs the
asking stage again; a second is a failed run) and AC-4 (the paragraph each
asking stage carries, amended here); [ADR 0012](../../docs/decisions/0012-incomplete-request-is-an-invalid-result.md)
(an incomplete request is an invalid result);
[029-design-stage](../029-design-stage/spec.md) (the design stage and its
`question` result).

## 1. Goal

The design stage's prompt tells it the rule every other asking stage is
told: a capability question for a credential, funds or a first contact
carries a complete `request` object, an incomplete one comes back once for
completion, and a second incomplete one is a failed run. A design stage that
needs one of these asks with the request complete the first time, instead of
spending a rerun, and on a second slip failing its attempt, on a rule it was
never shown.

### What is wrong today

Checked on `main` at commit 24e40e3:

- `agents/stages/design.md` lets the design stage return a `question` of
  kind `capability` (line 63, "Only product, uncertain large technical, or
  capability questions may be returned as `question`", and the result shape
  at line 118).
- `tools/scheduler/src/chain/machine.ts` routes a design `question` verdict
  through `ask(state, "design", r.question, event.head)` (line 708), which
  applies `checkRequest` as spec 067 AC-2 says for "a spec or design
  `question` verdict": an incomplete request reruns the design stage with
  `incomplete request: <reason>` in its history, and a second fails the
  attempt with `result: invalid: <reason>`.
- The paragraph that explains this, headed **A request for a credential,
  funds or a first contact.**, is in `plan.md`, `implement.md`, `fix.md`,
  `review.md` and `spec.md`, and not in `design.md`. Spec 067 AC-4 named
  those five files only, so the implementation of issue #129 left
  `design.md` as its scope required. `stages.test.ts` pins the paragraph in
  the same five files (`it.each(["plan", "implement", "fix", "review",
  "spec"])`).

So the machine holds the design stage to a rule its prompt does not state.
The implement stage of issue #129 noticed it (run
`129-implement-1-20261115T064751`); the filer confirmed it.

### The fix

`design.md` gains the same paragraph, word for word as `spec.md` carries it,
and the AC-4 pin covers `design` beside the other five. The machine, the
schemas, the question check and the other prompts are unchanged.

*(agent's call)* The paragraph is copied word for word rather than reworded
for the design stage: the rule is the same for every asking stage, the
existing pin checks its words, and one text in six prompts is easier to keep
in step than six variants. It is placed after the result shapes, as in
`spec.md`, where the `question` object and its fields are described.

## 2. Out of scope

- The machine's handling of an incomplete request (spec 067 AC-2, AC-3),
  the `request` schema (AC-1) and the question check's prompt: unchanged.
- The other five asking-stage prompts and their decide-mode paragraphs:
  unchanged.
- Spec 099 AC-14's paragraph **Reach of the App's token.**, which the same
  five prompts carry and `design.md` does not: a separate gap, not named by
  the issue, recorded as a finding of this spec's run.
- The repeated sentence "Commit your work before you return a question"
  in `design.md` (lines 95 and 97): not named by the issue, recorded as a
  finding of this spec's run.
- Changing the sensitive-path list, the security review criteria or
  instructions, or what routes a sensitive diff to the security review.

## 3. Acceptance criteria

- AC-1. **The design stage is told the rule.** Given
  `agents/stages/design.md`, when it is read after the change, then it
  carries the paragraph of spec 067 AC-4 exactly as `agents/stages/spec.md`
  carries it (headed **A request for a credential, funds or a first
  contact.**, from "A capability question for one of these carries a
  `request` object (spec 030 AC-6)" to "A second incomplete request is a
  failed run."), placed after the paragraph that follows the two result
  shapes (the one ending "as this prompt describes; no other fields.") and
  before the `findings` paragraph. The design prompt's other text is
  unchanged. Given `tools/scheduler/test/stages.test.ts`, then the spec 067
  AC-4 test's list is `["plan", "implement", "fix", "review", "spec",
  "design"]` and its body is unchanged: the phrase `request completed is not
  asking` appears exactly once in `design.md`, each of the eleven field names
  appears in backticks, and the text contains `A second incomplete request
  is a failed run`. The test's title names spec 067 AC-4 and spec 136 AC-1.
- AC-2. **The design prompt still renders.** Given the test "renderPrompt
  fills spec_path, design_problem and viewports, and NONE when absent" in
  `stages.test.ts`, which renders `design.md` with and without its optional
  inputs and asserts no `{{` is left, when it runs after the change, then it
  passes unchanged: the new paragraph adds no `{{...}}` placeholder.
- AC-3. **The earlier text is marked.** Spec 067 AC-4 carries the mark of
  section 4, and its earlier text follows unchanged.

## 4. Marks on earlier specs

- Spec 067 AC-4 is marked `Amended by
  [136-design-stage-is-told-the-request-rule](../136-design-stage-is-told-the-request-rule/spec.md)
  AC-1: agents/stages/design.md is an asking stage too and gains the same
  paragraph, and the pin covers it with the other five.` Its section 6
  grep line, which lists the five files, is verification of that spec and
  is not marked; this spec's section 6 gives the check for `design.md`.

## 5. Interfaces and files

- `agents/stages/design.md`: the paragraph of AC-1 (implementation PR).
- `tools/scheduler/test/stages.test.ts`: `design` added to the spec 067
  AC-4 test's list, its title naming spec 136 AC-1 (implementation PR).
- `specs/067-incomplete-request-is-sent-back-for-completion/spec.md` AC-4:
  the mark of section 4 (this spec PR).
- `docs/delivery-system-design.md`: this spec under `## Children` (this
  spec PR).

`agents/`, `tools/scheduler/` and `docs/delivery-system-design.md` are
sensitive paths; the security review applies to this spec PR (for the mark
and the Children line) and to the implementation PR. Nothing here changes
the sensitive-path list, the security criteria, what routes a sensitive diff
to the security review, that both reviews must approve, that a sensitive
path must be listed in the spec, section 3 of the design, or any text marked
as a maintainer answer. No new network call, listener or shell execution;
no secret is read or written.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass.
- The AC-4 test's `design` case fails on `main` before the change (no
  `request completed is not asking` in `design.md`) and passes after it.
- `grep -c "request completed is not asking" agents/stages/design.md`
  prints 1, and `diff <(sed -n '/^\*\*A request for a credential/,/failed run\.$/p'
  agents/stages/spec.md) <(sed -n '/^\*\*A request for a credential/,/failed run\.$/p'
  agents/stages/design.md)` prints nothing.
- `git diff main -- agents/stages/design.md` shows only the added paragraph
  and the blank line that separates it.
- Live check after deploy: the next design run's `prompt.md` contains the
  paragraph.

## 7. Open decisions

None.
