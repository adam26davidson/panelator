# 138. A question the check rewords keeps the asking stage's request

Status: written 2026-12-06 from the delivery-system design for issue #289;
specs derived from that design need no maintainer approval (design section 11).
Amends [006-no-human-stops](../006-no-human-stops/spec.md) AC-12 (on `send`
with the check's wording, only the question, options and recommendation are
the check's; every other field of the asking stage's question is kept),
marked as section 4 records.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (item 3, "What agents cannot do": credentials and access, funds,
first contact; "What a question looks like": the check words the question),
section 8 ("Credentials", "Funds", "First contact": what a request names)
and section 10 ("Small work skips layers": a bug spec hangs directly off a
top design);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-8 (the question
object), AC-12 (the check's `send` and its wording, amended here), AC-13 (the
paused record and the question comment) and AC-18 (the questions log);
[030-beyond-github](../030-beyond-github/spec.md) AC-6 (the `request`
object), AC-7 (the sent request is rendered and logged) and AC-8 (the
scheduler acts on the answer by request type);
[067-incomplete-request-is-sent-back-for-completion](../067-incomplete-request-is-sent-back-for-completion/spec.md)
section 1 ("The completed request reaches the maintainer") and AC-3 (the
comment renders the request field by field);
[121-protected-statement-answer-is-recorded](../121-protected-statement-answer-is-recorded/spec.md)
AC-2 (`protected_change` is the check's own field, never the stage's or the
wording's).

## 1. Goal

A credential, funds or first-contact request that an asking stage completed
reaches the maintainer whether or not the question check rewords the
question: the paused record, the question comment and the questions log
carry the asking stage's `request` on every `send`.

### What is wrong today

Checked on `main` at commit 083f54f:

- `tools/scheduler/src/chain/machine.ts`, `stageOk` case `question-check`
  (lines 726 to 731): on `send` with a `question` in the check's result, the
  paused question is built as `{ kind: question.kind, question:
  worded.question, options: worded.options, recommendation:
  worded.recommendation }`. Every other field of the asking stage's question
  is dropped: `request`, and also `follow_up`, `reply_quote` and
  `new_blocker`. On `send` without a wording the question is
  `ownQuestion(question)`, which keeps them all.
- The check's result shape (`agents/stages/question-check.md`, the result
  line after **The question the maintainer reads.**, and
  `schemas/scheduler/question-check-result.json`) carries no `request`, so
  the check cannot put it back.
- `questionBody` in `tools/scheduler/src/chain/question.ts` renders
  `q.request` through `requestLines`; with the request gone the comment has
  no `Request (<type>):` block, and the paused record and the `sent` and
  `answered` entries of `questions/log.jsonl` have no `request`.

So whenever the check words a credential, funds or first-contact question,
which it does on most sends, the request spec 067 made the stage complete is
lost before the maintainer sees it, and spec 030 AC-7 and AC-8 (to be built
under issue #257) have nothing to render or act on. The review stage of
issue #129 noticed it (run `129-review-1-20261115T081745`); the filer
confirmed it.

### The fix

On `send` with a wording, the paused question is the asking stage's own
question (`ownQuestion(question)`, so without any `protected_change` of its
own) with `question`, `options` and `recommendation` replaced by the check's.
`protected_change` is then added from the check's own field as today
(spec 121 AC-2). Every other field of the check's wording, `kind`,
`request`, `follow_up`, `reply_quote`, `new_blocker` and `protected_change`
included, is ignored.

*(agent's call)* All the fields the check does not word are kept, not
`request` alone. The check's wording is a rewording of the text the
maintainer reads; it is not a different question, so the fields that say
what the question is (its kind, its request, whether it follows up a reply,
whether it was a new blocker in decide mode) stay the asking stage's, exactly
as on a `send` without a wording. That keeps the two `send` paths from
disagreeing: `answered` in `machine.ts` reads `question.follow_up` to decide
whether a follow-up's answer is recorded (spec 006 AC-18), and today a
follow-up that reached the check (one whose quote did not pass the follow-up
test) loses that flag only when the check rewords it. The alternative of
letting the check return a `request` was rejected: the check does not have
the asking stage's knowledge of the scopes, amount or message (the reason
spec 067 gives for not letting the check complete a request), and the
request has already been checked complete by the machine before the check
runs.

## 2. Out of scope

- The question check's prompt and result schema: unchanged. The check still
  words only the question, options and recommendation.
- Rendering a sent request with request-specific buttons, logging it as a
  contact, and acting on the answer by request type (spec 030 AC-7, AC-8,
  issue #257): this spec only makes the request reach them.
- `requestLines`, `questionBody`, `formatQuestion` and the paused-record and
  question-log schemas: unchanged; they already carry a `request` when the
  question has one.
- The `send` path without a wording, the `incomplete` and `decide_yourself`
  verdicts, and `protected_change` routing (spec 121): unchanged.
- Changing the sensitive-path list, the security review criteria or
  instructions, or what routes a sensitive diff to the security review.

## 3. Acceptance criteria

- AC-1. **A worded send keeps the request.** Given the chain is in stage
  `question-check` with `question` a capability question that carries a
  complete `credential` request (`name`, `provider`, `access`, `setup` all
  given) and `askingStage` `plan`, when the check returns `send` with a
  `question` of its own wording (a different question, options and
  recommendation, and no `request`), then the step's actions are exactly one
  `pause` whose question equals the asking stage's question with the check's
  `question`, `options` and `recommendation`, and `request` deep-equal to the
  asking stage's; `state.stage` is `paused` and `state.question` equals the
  same question. `questionBody` of that question contains the line
  `Request (credential):` and one `- <field>: <value>` line for each of the
  four fields, as for the same question sent without a wording.
- AC-2. **The other unworded fields are kept, and the wording's are not.**
  Given the same state with the asking stage's question carrying
  `follow_up: true`, `reply_quote` and `new_blocker: true` beside its
  `request`, when the check returns `send` with a wording whose own object
  carries a different `kind`, a different `request` (of another type),
  `follow_up: false` and `protected_change: true`, then the paused question
  has the asking stage's `kind`, `request`, `follow_up`, `reply_quote` and
  `new_blocker`, the check's `question`, `options` and `recommendation`, and
  no `protected_change`. Given the check's result also carries
  `protected_change: true` at its top level, then the paused question has
  `protected_change: true` and is otherwise the same (spec 121 AC-2,
  unchanged).
- AC-3. **The existing wording tests still pass.** Given the tests "on send,
  the check's question, options and recommendation are what pauses; the
  asking stage's kind stays" (final review C10) and the spec 121 AC-2 tests
  in `tools/scheduler/test/chain.test.ts`, when they run after the change,
  then they pass unchanged: their asking-stage questions carry only `kind`,
  `question`, `options` and `recommendation`, so the result is the same as
  before.
- AC-4. **The earlier text is marked.** Spec 006 AC-12 carries the mark of
  section 4, and its earlier text follows unchanged.

## 4. Marks on earlier specs

- Spec 006 AC-12 is marked `Amended by
  [138-worded-question-keeps-the-request](../138-worded-question-keeps-the-request/spec.md)
  AC-2: on send with the check's wording only the question, options and
  recommendation are the check's, and every other field of the asking
  stage's question, its request included, is kept.` The mark is placed
  after `AC-12.` and before the existing marks, as the newest.

## 5. Interfaces and files

- `tools/scheduler/src/chain/machine.ts`, `stageOk` case `question-check`:
  the worded question is `{ ...ownQuestion(question), question:
  worded.question, options: worded.options, recommendation:
  worded.recommendation }`; the comment above it says that the check words
  only those three fields and the asking stage's kind, request and other
  fields are kept (implementation PR).
- `tools/scheduler/test/chain.test.ts`: the tests of AC-1 and AC-2, in the
  `describe` of final review C10 or a new one titled for spec 138
  (implementation PR).
- `specs/006-no-human-stops/spec.md` AC-12: the mark of section 4 (this
  spec PR).
- `docs/delivery-system-design.md`: this spec under `## Children` (this
  spec PR).

`tools/scheduler/` and `docs/delivery-system-design.md` are sensitive
paths; the security review applies to this spec PR (for the mark and the
Children line) and to the implementation PR. Nothing here changes the
sensitive-path list, the security criteria, what routes a sensitive diff to
the security review, that both reviews must approve, that a sensitive path
must be listed in the spec, section 3 of the design, or any text marked as a
maintainer answer. No new network call, listener or shell execution; no
secret is read or written. The request reaching the comment is what spec 067
and spec 030 already require; it carries setup steps and scopes, never a
secret value.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass.
- The AC-1 and AC-2 tests fail on `main` before the change (the paused
  question has no `request`, `follow_up`, `reply_quote` or `new_blocker`)
  and pass after it.
- `git diff main -- tools/scheduler/src/chain/machine.ts` shows only the
  construction of the worded question and its comment.
- Live check after deploy: the next capability question with a request that
  the check rewords is posted with its `Request (<type>):` block, and its
  `sent` entry in `questions/log.jsonl` carries `question.request`.

## 7. Open decisions

None.
