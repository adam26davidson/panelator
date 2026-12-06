# 146. The asking stages' request paragraph names the `type` key and each field's shape, with an example

Status: written 2026-12-06 from the delivery-system design for issue #317;
specs derived from that design need no maintainer approval (design section 11).
Amends [067-incomplete-request-is-sent-back-for-completion](../067-incomplete-request-is-sent-back-for-completion/spec.md)
AC-4 (the paragraph each asking stage carries also names the request's
`type` key, the shape of each field and one example), marked as section 4
records; spec 067 is built (issue #129 closed).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (item 3, "What agents cannot do": credentials and access, funds,
first contact), section 8 ("Credentials", "Funds", "First contact": what a
request names) and section 10 ("Small work skips layers": a tooling spec
hangs directly off a top design);
[030-credentials-funds-first-contact](../030-credentials-funds-first-contact/spec.md)
AC-6 (the request and its fields);
[067-incomplete-request-is-sent-back-for-completion](../067-incomplete-request-is-sent-back-for-completion/spec.md)
AC-1 (the request's schema shape: `type` required, `access` and `setup`
arrays of strings, `amount_usd` a number) and AC-4 (the paragraph, amended
here); [136-design-stage-is-told-the-request-rule](../136-design-stage-is-told-the-request-rule/spec.md)
AC-1 (the design stage carries the same paragraph, word for word).

## 1. Goal

An asking stage that raises a capability question for a credential, funds or
a first contact writes a `request` object the result schema accepts on the
first try. Its prompt tells it that the object needs a `type` key and what
its values are, which fields are arrays of strings, which is a number, and
shows one complete example, so that it does not lose an attempt to an
invalid result on a shape it was never shown.

### What is wrong today

Checked on `main` at commit 35babd2:

- `schemas/scheduler/question.json` lines 67-94 (spec 067 AC-1): `request`
  has `required: ["type"]` with the enum `credential`, `funds`,
  `first_contact`, `additionalProperties: false`, `access` and `setup` of
  `type: array, items: string`, and `amount_usd` of `type: number`. Every
  stage result schema that holds a question refers to it.
- `tools/scheduler/src/chain/question.ts` `checkRequest` treats `access` or
  `setup` as empty unless it is a non-empty array of non-blank strings, and
  `amount_usd` as empty unless it is a finite number greater than zero;
  `requestMessageLines` numbers the `setup` steps itself (`1. `, `2. `, ...)
  when it lays the request out for the maintainer.
- The paragraph headed **A request for a credential, funds or a first
  contact.** is identical in `agents/stages/plan.md` (line 87),
  `implement.md` (80), `fix.md` (97), `review.md` (103), `spec.md` (220) and
  `design.md` (126). It lists each type's fields, but never says the object
  carries a `type` key or what its values are, never says `access` and
  `setup` are arrays of strings or that `amount_usd` is a number, and gives
  no example.

Issue #37's implement attempts 1 and 2 (runs
`37-implement-1-20261117T164255` and `37-implement-2-20261117T172658`) both
failed with `result: invalid`: `/escalation/request must have required
property type`, `/escalation/request/access must be array`,
`/escalation/request/setup must be array`. A schema failure is not the
incomplete-request path of spec 067 AC-2 (which reruns the stage once with
the missing fields named): the result is invalid and the attempt fails.

### The fix

The shared paragraph is rewritten, identically in all six asking-stage
prompts, to say what the schema requires: the `type` key and its three
values, the fields of each type and no other keys, `access` and `setup` as
arrays of strings (one scope or one step to each string, a step without its
own number since the scheduler numbers them), `amount_usd` as a number of US
dollars greater than zero and every other field a string, and that a
request without `type` or with a field of another shape makes the result
invalid and fails the attempt. One example credential request follows, as a
fenced JSON block. The paragraph's closing sentences (sent back once,
asking again is not asking again, a second is a failed run) are kept word
for word. A test pins the six copies to each other, and checks that the
example is valid against `question.json` and complete by `checkRequest`.

*(agent's call)* One example, of type `credential`: it is the type whose
shape failed on issue #37 and the only one with array fields, and the issue
asks for one example. `funds` and `first_contact` hold only strings and one
number, which the paragraph's words state. The example uses `example.com`
and a made-up token name so that it cannot be mistaken for a real
credential the project needs.

*(agent's call)* The paragraph stays identical across the six prompts (as
spec 136 section 1 chose) rather than naming `question` or `escalation` per
stage: it says the request sits "beside its `kind` and `question`", which is
true of both objects.

## 2. Out of scope

- The `request` schema (spec 067 AC-1), `checkRequest`, the machine's
  handling of an incomplete request (spec 067 AC-2, AC-3) and
  `requestMessageLines`: unchanged.
- `agents/stages/question-check.md`: its paragraph **Requests for a
  credential, funds or a first contact.** tells the question check how to
  judge a request it is shown, not how to write one; it already says a
  request must be "of the matching type", and the scheduler has checked the
  fields before it runs. Unchanged.
- The sentence after each prompt's result shapes that says the `question` or
  `escalation` object "may also carry `follow_up` with `reply_quote`, and
  `new_blocker`, as this prompt describes; no other fields": it does not
  name `request`. Not named by the issue; recorded as a finding of this
  spec's run.
- The decide-mode paragraphs, the result shapes and every other line of the
  six prompts: unchanged.
- Changing the sensitive-path list, the security review criteria or
  instructions, or what routes a sensitive diff to the security review.

## 3. Acceptance criteria

- AC-1. **The six prompts carry the new paragraph.** Given
  `agents/stages/plan.md`, `implement.md`, `fix.md`, `review.md`, `spec.md`
  and `design.md`, when each is read after the change, then the existing
  paragraph headed **A request for a credential, funds or a first
  contact.** (from that heading to "A second incomplete request is a failed
  run.") is replaced, in the same place, by exactly this text (the outer
  four-backtick fence is not part of it):

  ````markdown
  **A request for a credential, funds or a first contact.** A capability question for one of
  these carries a `request` object (spec 030 AC-6) beside its `kind` and `question`. The
  `request` always has a `type` key, `credential`, `funds` or `first_contact`, and beside it
  the fields of that type and no other keys: `credential` gives `name`, `provider`, `access`
  (the exact scopes) and `setup` (the steps the maintainer follows, in order); `funds` gives
  `amount_usd`, `purpose` and `charter_goal` (the clause served); `first_contact` gives `party`
  (a stable identifier), `channel`, `why` and `message` (the full text that would be sent).
  `access` and `setup` are arrays of strings, one scope or one step to each string (the
  scheduler numbers the steps, so a step carries no number of its own); `amount_usd` is a
  number of US dollars greater than zero; every other field is a string. A request without
  `type`, or with a field of another shape, does not match the result schema: the result is
  invalid and the attempt fails. A credential request, for example:

  ```json
  {
    "type": "credential",
    "name": "example-api-token",
    "provider": "example.com",
    "access": ["read:metrics"],
    "setup": [
      "Sign in at example.com and open the API token settings.",
      "Create a token with only the read:metrics scope.",
      "Add the token to the credential store under the name example-api-token."
    ]
  }
  ```

  A request with a field left out or empty, or a question
  of this kind without one, is sent back once with the missing fields named in the history;
  asking again with the request completed is not asking the question again, whatever mode you
  are in. A second incomplete request is a failed run.
  ````

  The rest of each prompt is unchanged. The phrase `request completed is
  not asking` stays on one line, so the existing spec 067 AC-4 / spec 136
  AC-1 test in `tools/scheduler/test/stages.test.ts` passes unchanged.
- AC-2. **A test pins the type, the shapes and the example.** Given
  `tools/scheduler/test/stages.test.ts`, when it runs after the change, then
  a new test, titled with spec 146 AC-2, for each of `plan`, `implement`,
  `fix`, `review`, `spec` and `design`:
  - takes the text from the line starting `**A request for a credential`
    to the first line ending `failed run.`, and asserts it equals the same
    range taken from `spec.md`;
  - asserts that range, with whitespace runs collapsed to one space,
    contains ``always has a `type` key, `credential`, `funds` or
    `first_contact` `` and ``` `access` and `setup` are arrays of strings ```
    and ``` `amount_usd` is a number ```;
  - takes the one fenced ```` ```json ```` block inside that range, parses
    it with `JSON.parse`, asserts its `type` is `credential` and its
    `access` and `setup` are arrays, and, wrapped as
    `{ kind: "capability", question: "q", options: [{ label: "a", cost: "b" }], recommendation: "r", request: <example> }`,
    asserts `validate("question", wrapped)` is `{ ok: true }` and
    `checkRequest(wrapped)` is `null`.

  The test fails on `main` before the change (no `type` sentence and no
  JSON block in the paragraph) and passes after it.
- AC-3. **The prompts still render.** Given the existing tests in
  `stages.test.ts` that render the asking-stage prompts and assert no `{{`
  is left, when they run after the change, then they pass unchanged: the
  new text adds no `{{...}}` placeholder (the example's braces are single,
  each followed by a newline or a space).
- AC-4. **The earlier text is marked.** Spec 067 AC-4 carries the mark of
  section 4, placed after `AC-4.` and before the existing spec 136 mark, and
  its earlier text follows unchanged.

## 4. Marks on earlier specs

- Spec 067 AC-4 is marked `Amended by
  [146-request-paragraph-names-type-and-shapes](../146-request-paragraph-names-type-and-shapes/spec.md)
  AC-1: the paragraph also names the request's required type key and its
  three values, gives access and setup as arrays of strings and amount_usd
  as a number, says a request of another shape fails the attempt, and shows
  one example credential request.` Spec 067 is built, so the mark is plain.
  Spec 136 AC-1 is not marked: it requires `design.md` to carry the
  paragraph exactly as `spec.md` does, which stays true when all six change
  together, and every phrase its test pins is kept.

## 5. Interfaces and files

- `agents/stages/plan.md`, `implement.md`, `fix.md`, `review.md`,
  `spec.md`, `design.md`: the paragraph of AC-1 (implementation PR).
- `tools/scheduler/test/stages.test.ts`: the test of AC-2, importing
  `validate` from `../src/schema/validate.ts` and `checkRequest` from
  `../src/chain/question.ts` (implementation PR).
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
as a maintainer answer. The example names no real credential, scope or
party. No new network call, listener or shell execution; no secret is read
or written.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass.
- The AC-2 test fails on `main` before the change and passes after it.
- For each of the six prompts, `diff <(sed -n '/^\*\*A request for a credential/,/failed run\.$/p'
  agents/stages/spec.md) <(sed -n '/^\*\*A request for a credential/,/failed run\.$/p'
  agents/stages/<name>.md)` prints nothing, and
  `grep -c "request completed is not asking" agents/stages/<name>.md`
  prints 1.
- `git diff main -- agents/stages/` shows, in each of the six files, only
  the replaced paragraph.
- Live check after deploy: the next capability question with a credential
  request that an asking stage returns is a valid result (its run's
  `result.json` passes the stage's result schema), and the run's
  `prompt.md` contains the example.

## 7. Open decisions

None.
