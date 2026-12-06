# 137. Spec 067 says which attempt a second incomplete request fails, where its files are, and what verify's incomplete verdict does

Status: written 2026-12-06 from the delivery-system design for issue #288;
specs derived from that design need no maintainer approval (design section 11).
Amends [067-incomplete-request-is-sent-back-for-completion](../067-incomplete-request-is-sent-back-for-completion/spec.md)
AC-3 (what an `incomplete` verdict on verify's question does), AC-5 (the
attempt number of the third recorded case) and section 5 (where `Question`
is, and the rendering of the request for the question check), marked as
section 4 records.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 6.2 (a reviewed PR for every change to repository
content); [ADR 0009](../../docs/decisions/0009-spec-pr-marks-superseded-text.md)
and [039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
AC-5 (the spec PR marks the earlier text it amends);
[067-incomplete-request-is-sent-back-for-completion](../067-incomplete-request-is-sent-back-for-completion/spec.md)
AC-2 (the first incomplete request reruns the stage "the way `resume` runs
it after `decide_yourself`"; the second is a failed run under the stage's
own rule), AC-3, AC-5 and section 5 (the text corrected here);
[ADR 0012](../../docs/decisions/0012-incomplete-request-is-an-invalid-result.md)
(an incomplete request is an invalid result);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-14 (`decide_yourself`
for verify is a bound hit) and AC-17 (verify's capability question, made by
the scheduler).

## 1. Goal

Spec 067's text matches what was built for issue #129. An agent that reads
spec 067 to learn which history line a second incomplete request writes,
where the `request` field of a question is declared, how the question check
sees a request, or what the check's `incomplete` verdict does to verify's
question, is told what the machine and its tests do. The code and the tests
follow the plan of issue #129; the spec is the inconsistent side, so only
the spec's text changes, and one chain test pins the behaviour the
corrected text rests on.

### What is wrong today

Checked on `main` at commit 083f54f (the issue cites the same code at
fa92919, where the line numbers were lower):

1. **AC-5's third case names the wrong attempt.** Spec 067 AC-5's third
   bullet expects `implement attempt 2 failed: result: invalid: a credential
   request must give setup` for a chain whose implement run returns an
   incomplete request twice. Spec 067 AC-2 has the first incomplete request
   rerun the stage "the way `resume` runs it after `decide_yourself`".
   `incompleteRequest` in `tools/scheduler/src/chain/machine.ts` (line 440)
   calls `resume(s, asking)` with no patch (line 444); `resume` calls
   `run(s, asking, {}, patch)` (line 418), and `run` sets `attempt =
   patch.attempt ?? 1` (line 187). The rerun is attempt 1, so the second
   incomplete request fails attempt 1. `tools/scheduler/test/e2e-3.test.ts`
   ("a second incomplete request is a failed implement attempt, retried
   under spec 006's rule") asserts `implement attempt 1 failed: result:
   invalid: ...` with a comment saying why, and `chain.test.ts` asserts the
   same line. Attempt 1 is also what keeps the one retry of a failed review,
   spec, design or question-check run, which `baseTransition` grants only
   when `s.attempt === 1` (lines 1143, 1148, 1151, 1155): a second
   incomplete request on a spec or design question is retried once, as
   spec 067 AC-2's second bullet says ("spec 006: plan, implement, review,
   spec and design retry once then escalate").
2. **Section 5 puts `Question.request?` in the wrong file.** Section 5 lists
   `Question.request?` under `tools/scheduler/src/chain/types.ts`. The
   `Question` interface is in `tools/scheduler/src/types.ts` (line 73,
   `request?: Request` at line 84, with the `Request` type after it), where
   the implementation put it. `chain/types.ts` holds `ChainState`, where
   `incompleteRequests` is (line 59), as section 5 says.
3. **Section 5 leaves out the rendering of the request.** Section 5 says
   `driver.ts` changes `logQuestion` "nothing else". AC-3 needs the question
   check to see the request so that it can tell a missing one from a
   present one, and the check sees a question only as `questionBody(...)`
   (`driver.ts` line 482, `question: questionBody(question,
   deps.cfg.maintainer)`). The implementation added `requestLines` to
   `tools/scheduler/src/chain/question.ts` (line 12), which `questionBody`
   includes (line 30): a `Request (<type>):` line and one `- <field>:
   <value>` line per field, arrays joined with `; `, nothing for a question
   without a request. `question.test.ts` covers it (lines 55, 62, 107). The
   same body is the issue comment of the question (`formatQuestion`), so
   the maintainer sees the request there too. `driver.ts` itself changed as
   section 5 says.
4. **AC-3 does not say what `incomplete` does on verify's question.**
   Spec 067 section 2 says verify's capability question (spec 006 AC-17)
   "carries no request and is never incomplete": the scheduler's
   `checkRequest` never finds it incomplete. The question check, though,
   judges every capability question it is given and may return
   `incomplete` for verify's. `incompleteRequest` escalates it at once with
   `escalateAsker(..., "verify", "incomplete: <reason>", ...)` (line 442),
   the way `decideYourself` escalates `decide_yourself` for verify (line
   432): a rescue fix run whose input carries the reason and verify's
   question (line 399). No count of `incompleteRequests` is spent and verify
   is not run again. `chain.test.ts` asserts it ("the check's incomplete on
   verify's question is a fix rescue"). AC-3 says nothing of this case.

The plan, implement and review stages of issue #129 noticed these (runs
`129-plan-1-20261115T064357`, `129-implement-1-20261115T064751`,
`129-review-1-20261115T073005`, `129-review-1-20261115T081745`); several
reported item 1 independently, and the filer confirmed all four.

### The fix

Spec 067 AC-3, AC-5 and section 5 each carry an `Amended by` mark pointing
here (section 4), and this spec states the corrected text (AC-1 to AC-3).
The machine, the schemas, the prompts and the existing tests are unchanged.
The implementation PR adds one chain test (AC-4) that pins the reason
item 1 gives for attempt 1: a second incomplete request on a spec question
fails spec attempt 1 and is retried once as attempt 2.

*(agent's call)* The spec is amended to match the code, not the code to
match the spec. Writing attempt 2 would need `incompleteRequest` to pass
`{ attempt: state.attempt + 1 }` to `resume`, which would spend the one
retry of review, spec, design and question-check on the first incomplete
request and leave a second one with none, against spec 067 AC-2's own
"retry once then escalate"; and spec 067 AC-2 already describes the rerun
as a `resume`, which starts at attempt 1. Verify's case is recorded as the
code does it because it is the only reading consistent with spec 006
AC-14: verify cannot be asked again to complete a request it did not write.

## 2. Out of scope

- Every behaviour of spec 067 that these items do not name: the request
  schema (AC-1), the first incomplete request's rerun and the held work
  (AC-2), the check's prompt (AC-3), the asking stages' paragraph (AC-4, as
  amended by spec 136), the first two recorded cases of AC-5 and the ADR.
- Spec 067 section 2's bullet on verify's question: it stays true of the
  scheduler's own `checkRequest`, which never finds verify's question
  incomplete; AC-3 of this spec covers the check's verdict, and the bullet
  is not marked.
- Whether the rerun of a first incomplete request should restart the
  attempt count: decided above, unchanged.
- Any change under `tools/scheduler/src/`, `agents/`, `schemas/` or
  `.github/`, and any change to the sensitive-path list, the security
  review criteria or instructions, or what routes a sensitive diff to the
  security review.

## 3. Acceptance criteria

- AC-1. **AC-5's third case fails attempt 1.** Spec 067 AC-5's third
  bullet reads, with this correction: a chain whose implement run returns
  an incomplete request twice writes `implement attempt 1 failed: result:
  invalid: a credential request must give setup` in the history and
  continues under spec 006's rule for a failed implement attempt. The
  attempt is 1 because the first incomplete request reruns the stage
  through `resume` with no `attempt` in its patch, as for a resume after
  `decide_yourself` (spec 067 AC-2), and `run` starts a stage it is given no
  attempt for at attempt 1. Given `e2e-3.test.ts`'s case "a second
  incomplete request is a failed implement attempt, retried under spec 006's
  rule" on `main`, then it asserts this line as written and is unchanged.
- AC-2. **Section 5 names the files the implementation changed.** Spec 067
  section 5 reads, with these corrections:
  - `tools/scheduler/src/types.ts`: `Question.request?` and the `Request`
    type, in the shape of spec 067 AC-1 with every field but `type`
    optional;
  - `tools/scheduler/src/chain/types.ts`: `ChainState.incompleteRequests:
    number` and `newChain` (spec 067 AC-2), and not `Question`;
  - `tools/scheduler/src/chain/question.ts`: besides `checkRequest` and the
    field lists, `requestLines(question)`, which `questionBody` includes so
    that the question check, which sees a question only as `questionBody`,
    can find the request (spec 067 AC-3): a `Request (<type>):` line, then a
    `- <field>: <value>` line for each field present other than `type`,
    array values joined with `; `, and a blank line; nothing for a question
    without a request. The question's issue comment carries the same lines;
  - `tools/scheduler/src/chain/driver.ts`: as spec 067 section 5 says,
    `logQuestion` writing the `checked` entry for verdict `incomplete`; the
    check's input is `questionBody` as before, now with the request lines.
  The tests that cover `requestLines` are in
  `tools/scheduler/test/question.test.ts`.
- AC-3. **`incomplete` on verify's question escalates as
  `decide_yourself` does.** Spec 067 AC-3 reads, with this sentence added:
  given the check returns `incomplete` for verify's scheduler-made
  capability question (spec 006 AC-17), then the machine does not run
  verify again: it escalates the way `decide_yourself` does for verify
  (spec 006 AC-14), a rescue fix run whose reason is `incomplete:
  <reasoning>` and whose input carries verify's question, and
  `incompleteRequests` is not counted. Given `chain.test.ts`'s case "the
  check's incomplete on verify's question is a fix rescue" on `main`, then
  it asserts this and is unchanged.
- AC-4. **A second incomplete request on a spec question keeps spec's one
  retry.** Given a spec-track state at stage `spec`, `specMode` `write`,
  `attempt` 1 and `incompleteRequests` 1, when the spec stage returns
  `{ verdict: "question", question }` whose `request` is a credential
  request with `setup` empty (`specOk` in `chain.test.ts`), then the history
  gains `spec attempt 1 failed: result: invalid: a credential request must
  give setup`, `incompleteRequests` is 2, the state's stage is `spec` with
  `specMode` `write`, and the actions are `[{ type: "run_stage", stage:
  "spec", attempt: 2 }]`. The test is added to the `describe` block "an
  incomplete request is sent back for completion (spec 067)" of
  `tools/scheduler/test/chain.test.ts`; it passes on `main` without a
  change under `src/`.
- AC-5. **Spec 067 carries the marks.** Given
  `specs/067-incomplete-request-is-sent-back-for-completion/spec.md` on the
  spec PR's branch, then AC-3, AC-5 and section 5 each start with the mark
  section 4 gives, placed as spec 039 AC-5 says (after `AC-3.` and `AC-5.`
  and before their bold titles; as a block quote under the section 5
  heading), and `git diff main --
  specs/067-incomplete-request-is-sent-back-for-completion/spec.md` shows
  those three marks and nothing else. The earlier text follows each mark
  unchanged, and spec 136's mark on AC-4 is as on `main`.
- AC-6. **Nothing else changes.** Given the implementation PR's diff, then
  it touches `tools/scheduler/test/chain.test.ts` and no other file:
  nothing under `tools/scheduler/src/`, `agents/`, `schemas/`, `docs/`,
  `specs/` or `.github/`. No test is removed, skipped or loosened. When
  `pnpm test` runs from the repository root, then it passes, and `pnpm -F
  @panelator/scheduler typecheck` is clean.

## 4. Marks on spec 067

Written by this spec's own PR (AC-5). Each is prepended; the earlier text
follows it unchanged.

- Spec 067 AC-3 is marked `Amended by
  [137-spec-067-matches-its-machine](../137-spec-067-matches-its-machine/spec.md)
  AC-3: an incomplete verdict on verify's scheduler-made capability
  question escalates as decide_yourself does for verify, a rescue fix run,
  and counts no incomplete request.`
- Spec 067 AC-5 is marked `Amended by
  [137-spec-067-matches-its-machine](../137-spec-067-matches-its-machine/spec.md)
  AC-1: the third case's failed run is implement attempt 1, since the rerun
  of the first incomplete request starts the stage at attempt 1.`
- Spec 067 section 5 is marked `Amended by
  [137-spec-067-matches-its-machine](../137-spec-067-matches-its-machine/spec.md)
  AC-2: Question.request? is in tools/scheduler/src/types.ts, and
  question.ts also renders the request into questionBody (requestLines) so
  the question check can see it.`

Spec 006, spec 030 and spec 136 are not marked: nothing they say changes.

## 5. Interfaces and files

The spec PR:

- `specs/137-spec-067-matches-its-machine/spec.md` (this file).
- `specs/067-incomplete-request-is-sent-back-for-completion/spec.md`: the
  three marks of section 4.
- `docs/delivery-system-design.md`: this spec under `## Children`.

The implementation PR:

- `tools/scheduler/test/chain.test.ts`: the test of AC-4.

`docs/delivery-system-design.md`, `tools/scheduler/` and the specs it marks
are sensitive paths; the security review applies to this spec PR (for the
marks and the Children line) and to the implementation PR. Nothing here
changes the sensitive-path list, the security criteria, what routes a
sensitive diff to the security review, that both reviews must approve, that
a sensitive path must be listed in the spec, section 3 of the design, or any
text marked as a maintainer answer. No new network call, listener or shell
execution; no secret is read or written.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository root
  pass, and `pnpm -F @panelator/scheduler typecheck` is clean, with the test
  of AC-4 added.
- `git diff main --stat` on the implementation PR lists
  `tools/scheduler/test/chain.test.ts` only (AC-6).
- `grep -n "attempt 1 failed: result: invalid" tools/scheduler/test/e2e-3.test.ts`
  shows the assertion AC-1 relies on; `grep -n "requestLines"
  tools/scheduler/src/chain/question.ts` and `grep -n "request?"
  tools/scheduler/src/types.ts` show the code AC-2 names.
- `git diff main -- specs/067-incomplete-request-is-sent-back-for-completion/spec.md`
  on the spec PR shows the three marks only (AC-5).

## 7. Open decisions

None.
