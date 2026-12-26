# 303. A protected-change answer on a capability issue resumes the chain, and the scheduler's own verify question never carries the mark

Status: written 2026-12-19 from the delivery-system design for issue #640;
specs derived from that design need no maintainer approval (design section
11). Amends
[014-filer-batch-integrity](../014-filer-batch-integrity/spec.md) AC-8 (which
answers take the closing path of a capability issue) and
[121-protected-statement-answer-is-recorded](../121-protected-statement-answer-is-recorded/spec.md)
AC-2 (which paused questions carry the check's mark) and AC-3 (which answers
are protected-change answers), marked in this spec's PR (spec 039). Specs 014
and 121 are built (their building issues #33, #26 and #264 are closed), so
the marks are plain and this spec's build carries them out.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 ("Recording": a decision is written where it belongs; item 3, "What
agents cannot do", which is what the scheduler's own verify question asks
for), section 5 ("A change to a protected statement is a section 3 question,
always sent to the maintainer by the question check. A PR may otherwise
change one only by citing a maintainer answer the scheduler can verify") and
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design);
[121-protected-statement-answer-is-recorded](../121-protected-statement-answer-is-recorded/spec.md)
AC-2 and AC-3 (the mark and the route of its answer);
[014-filer-batch-integrity](../014-filer-batch-integrity/spec.md) AC-5, AC-6
and AC-8 (the capability issue, its held findings and its closing path);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-17 (the question
verify raises when a required check never reported) and AC-18 (a capability
answer starts verify's window again), both unchanged.

## 1. Goal

Spec 121 made the question check's `protected_change` mark route a
maintainer's answer: the answer to a marked question is a decision, recorded
as a product answer is, whatever kind the asking stage gave the question.
Two paths on `main` do not follow that rule, and no spec says what they
should do. This spec decides both and has the code follow.

### What is wrong today

1. **The closing path of a capability issue.** Spec 014 AC-8 closes a
   capability issue when the maintainer answers its paused question of kind
   `capability`, without resuming the chain: the answer there is the
   maintainer's action (the permission was granted), and the issue needs no
   spec or code. `#capabilityAnswer` in
   tools/scheduler/src/service/loop.ts picks that path with
   `this.#capabilityIssues.has(rec.issue) && rec.question.kind === "capability"`
   and never reads `protected_change`. So when the check marked the question
   (granting the permission would change a statement the maintainer
   recorded), the answer is written to `questions/log.jsonl` with
   `protected_change: true`, the issue is closed, and no stage ever records
   the decision. Spec 121 AC-3 says such an answer is treated "in every
   respect" as a product answer; spec 014 AC-8 says the chain is not
   resumed. Spec 121 does not amend spec 014, so the two conflict.
2. **The scheduler's own question, asked from verify.** When a required
   check never reports, the scheduler itself writes a question of kind
   `capability` (`neverReported` in tools/scheduler/src/chain/machine.ts,
   spec 006 AC-17) and sends it through the question check with `verify` as
   the asking stage. The `send` branch copies the check's `protected_change`
   onto it as onto any question. `answered` then makes the answer a product
   answer to record, and, since spec 121 AC-3 lists routes only for the
   spec, plan, implement, review, fix and design askers, a `verify` asker
   falls through to the last line, `toSpec(s, "record")`: the chain moves to
   the spec track with the issue PR still bound and not parked, and the spec
   stage is asked to record "fixed, re-check" as a decision in a top design.

Neither has been observed in the questions log. Both were found by reading,
at the plan stage of issue #264.

### The decisions

*(agent's call)* Both are small routing rules, cheap to reverse, with one
clearly better answer each; no ADR (design section 3, item 2).

**The closing path is only for a chain that has produced nothing.** The closing
path exists because a capability answer on a capability issue is an action
report with nothing to record. A question the check marked is, by spec 121,
not that: its answer is a decision that changes a statement the maintainer
recorded, and design section 3 has it written where the statement is. Only a
resumed chain can write it, through a spec PR that carries the mark. Spec
014 AC-8 already resumes the chain for "any other question paused on a
capability issue"; a protected-change question joins that group. The other
choice, keeping the closing path, leaves the decision in the log alone,
which is the loss spec 121 was written to end. The cost of resuming is
small: the held findings are not retried at once (no `capability_answered`
event), but spec 014's daily probe retries one, and its success releases the
rest and closes the issue (spec 014 AC-5, AC-6).

The mark alone does not cover the chain that the first answer resumes. Its
later questions on the same capability issue may be unmarked and of kind
`capability`: a follow-up to the maintainer's reply (which never carries the
field, spec 121 AC-2), the never-reported question of the spec PR that records
the decision (which never carries the mark, below), or a question from plan,
implement, review or fix once that spec PR has merged. Closing on any of them
would drop the decision, the pull request that applies it or the work still to
do. So the closing path is taken only for the question spec 014 AC-8 was
written for: the one a capability issue's first stage asks before the chain has
produced anything. That means the asking stage is `spec`, and the paused
chain's state holds no pull request (`pr`, `parkedPr`) and no answer not yet
merged (`pendingAnswer`: set from the answer until the pull request that
records it merges). Every other question resumes the chain, as spec 006 AC-18
says.

`specProblem` is not part of the rule. It is set at the first claim of every
issue without a `Spec:` line (`specPresentGate`, `selectEligible` and
`initialChainState` in tools/scheduler/src/), which is every capability issue
(spec 014 AC-8), and no stage clears it before a merge: it is why the chain
starts at the spec stage. A rule that read it would resume the very question
the closing path is for. A decision needs no such condition: when a merged
spec fails its gate on `main`, `specMerged` in
tools/scheduler/src/chain/machine.ts keeps `pendingAnswer`, so the spec stage's
next question there still resumes the chain.

**The scheduler's own question never carries the mark.** The mark is the
check's judgement that *a stage asked to change a recorded maintainer
decision* (spec 121 section 1). The never-reported question is not a
stage's: the scheduler writes its text, it asks for an action outside the
repository (design section 3, item 3), its one option is "fixed, re-check",
and whatever the maintainer replies, the only effect is that verify starts
its window again (spec 006 AC-18); nothing reads the reply as a decision. A
mark on it can only be the check's mistake, and following the mistake costs
a chain: the issue PR is parked or left bound on the wrong track, and a spec
run must write an action report into a top design, with the top designs
open to it in full, or fail as `answer not marked`. The other choice,
giving `verify` a route of its own in spec 121 AC-3 (park the issue PR,
record, restore), builds a route for an answer that holds no decision. So
the scheduler does not take the check's mark for this question, and does not
read the field on it when the answer arrives.

Nothing here widens what an agent may change without the maintainer. The
first rule sends one more answer through spec 121's existing route, which
the security review reads against the cited answer; the second closes a way
in which the top designs could open to a spec PR without any request to
change them.

## 2. Out of scope

- Spec 121's rule for every other question: the check's field, how a stage's
  own value is dropped, the routes of AC-3 for the spec, plan, implement,
  review, fix and design askers, the spec-scope gate (AC-4), the check's
  lists of earlier answers (AC-5) and the prompts (AC-6). No prompt changes:
  the check is not told about the scheduler's own question, since the
  scheduler ignores its mark there whatever it returns.
- The closing path itself, where AC-1 still takes it: the `answered` log
  line, the closing comment and its marker, the events and their order (spec
  014 AC-8, spec 153) stay as they are.
- What `protected_change` means, the question check's verdicts for verify's
  question (`decide_yourself` and `incomplete` are a bound hit there, spec
  006 AC-14, spec 067), the text and option of the never-reported question,
  and verify's windows (spec 006 AC-17).
- The findings filer: when it probes, when it closes a capability issue
  (spec 014 AC-5, AC-6), and what happens to a chain whose issue is closed
  under it. If the probe closes a capability issue before the spec PR that
  records a protected-change answer has merged, the answer is still an
  `answered` entry in the questions log, so its citation is verified on any
  later pull request of the issue (spec 006 AC-10), as spec 121 section 1
  notes for question #6819390363.
- Rewriting `questions/log.jsonl` or a paused record already written. An
  entry or record that carries the field for a verify question stays as it
  is; AC-3 covers how its answer is routed.
- The enforcement of the charter rule and of the protected decisions
  (security criterion 5's list): none of it is touched.

## 3. Acceptance criteria

"Given" states use the loop tests' helpers (`setup`, `routes`, `record`,
`pausedState` and `writePaused`, as tools/scheduler/test/loop-2.test.ts uses
them) and the machine tests' helpers (`at`, `transition`, `answered`, `qCapability`, `pr3`
in tools/scheduler/test/chain.test.ts). A *capability issue* is an open
issue for which `isCapabilityIssue` holds (spec 014 AC-6). A
*protected-change question* is a question whose `protected_change` is
`true`, as in spec 121.

- AC-1. Amended by [493-capability-closing-path-not-after-a-merged-spec](../493-capability-closing-path-not-after-a-merged-spec/spec.md) AC-2: the closing path also requires that no spec or design pull request of the issue has merged. **On a capability issue, the closing path never drops a decision or a
  pull request.** Given a capability issue with a paused question of kind
  `capability`, the scheduler takes the closing path of spec 014 AC-8 only
  when all of these hold: the question has no `protected_change: true`; its
  asking stage is `spec`; and the paused chain's state has a null `pr`,
  `parkedPr` and `pendingAnswer`. The state's `specProblem` is not read: it is
  set on every capability issue from its first claim. When all hold, the path
  is taken exactly as today. When any of them fails, then on the maintainer's
  answer (by issue comment or Telegram) the scheduler resumes the chain as for
  any answered question on any issue (spec 006 AC-15): the `answered` line is
  written to the questions log with the question as paused (so with
  `protected_change: true` when it was marked); the issue is claimed again,
  with the `answered` event as the chain's first step, and `needs-decision` is
  removed; the issue is not closed, no closing comment is posted, and no
  `capability_answered` event is emitted (`maintainer_reply` is, as on any
  resume). The chain then treats a marked answer as spec 121 AC-3 says (a
  decision still to record, with the record kind `product`), a verify asker's
  answer as AC-3 here says, and any other as spec 006 AC-18 and spec 121 AC-3
  already say, a follow-up's answer joining the answers still to record. Like
  any resume, and unlike the closing path, it needs a free slot: given no slot
  is free, the record stays `resuming` and the answer waits for one. Given a
  paused question of another kind on a capability issue, then the chain
  resumes, as today.

  Loop tests, beside "closes a capability-hold issue on the maintainer's
  answer instead of resuming it (spec 014 AC-8)", each with the same
  capability issue, comments and paused record except as named, and each
  asserting that one tick claims issue 7, sends no `PATCH` that closes it,
  posts no comment carrying `<!-- panelator-capability-closed -->`, emits no
  `capability_answered` event and writes one `answered` log entry whose
  question has kind `capability`:
  - a marked question (`protected_change: true`), whose log entry carries the
    field;
  - an unmarked question whose asking stage is `verify`, with a spec PR bound
    on the spec track;
  - a follow-up (`follow_up: true`) from the spec stage, with `recordIds` and
    `pendingAnswer` holding an earlier answer still to record;
  - an unmarked question from the fix stage on the spec track, with a bound
    spec PR, empty `recordIds` and a `pendingAnswer` that the PR records;
  - an unmarked question from the review stage on the issue track, with a
    bound issue PR and a null `pendingAnswer`;
  - an unmarked question from the plan stage on the issue track, with a null
    `pr` and a null `pendingAnswer` (the spec PR has merged).

  A further test with no free slot, set up as "leaves a resume the record
  holds when no slot is free, and retries it next tick" is, with the marked
  question, asserts that nothing is claimed or closed and the paused record is
  still there with phase `resuming`. All of these fail on `main` before the
  change (the issue is closed). The existing tests of the closing path keep
  passing unchanged.

  One more loop test pins the closing path for the state a capability issue
  really pauses in: as "closes a capability-hold issue on the maintainer's
  answer instead of resuming it (spec 014 AC-8)", but with the paused state's
  `specProblem` set to the claim's own reason (``issue body has no `Spec:
  specs/NNN-slug/spec.md` line``), an unmarked question from the spec stage and
  a null `pr`, `parkedPr` and `pendingAnswer`. It asserts that the issue is
  closed with the closing comment, `capability_answered` is emitted and nothing
  is claimed. It passes on `main` before the change and after it.
- AC-2. **The scheduler's own question pauses without the mark.** Given the
  question check runs for the never-reported question (asking stage
  `verify`) and returns `send` with `protected_change: true`, with or
  without a worded `question`, then the question in the chain state, in the
  `pause` action and so in `paused/<issue>.json`, and in the `answered`
  entry later written to the questions log, has no `protected_change`. Its
  kind is `capability` and its wording is the check's when the check gave
  one, as for any `send` (spec 006 AC-12, spec 138). The chain's history
  gains one entry, `the question check marked the scheduler's own question
  as a protected change; the mark is not taken, since the question asks for
  an action and its answer only starts verify's window again`, so the
  difference between the check's result and the paused question is on
  record. Given the check returns `send` for that question without the
  field, or with `false`, then it pauses as today and the history gains no
  entry. Given a question asked by any stage (spec, design, plan, implement,
  review or fix), then spec 121 AC-2 applies unchanged.

  Machine tests: from `at("question-check", { question: qCapability,
  askingStage: "verify", pr: pr3 })`, a `send` with `protected_change:
  true`, once without and once with a worded question, gives one `pause`
  action whose question has no `protected_change`, the same in the state,
  and the history entry above as the state's last; a `send` without the
  field adds no history entry. The first fails on `main` before the change.
  The spec 121 test "on send with protected_change the paused question
  carries it, with the asking stage's kind and the check's wording (AC-2)"
  keeps passing unchanged.
- AC-3. **An answer to the scheduler's own question is never a decision to
  record.** Given a paused question whose asking stage is `verify`, when
  the maintainer answers, then verify starts its window again as spec 006
  AC-18 says for a capability answer, whether or not the paused question
  carries `protected_change: true` (a record written before this spec was
  built, or by hand): the one action is `verify`; the chain keeps its track
  and its bound PR, and nothing is parked or closed; no id joins the ids to
  record, and the record kind and the ledger's pending answer stay as they
  were; and the history does not gain spec 121 AC-3's entry (`question #<id>
  asked to change a protected statement: ...`). The answer adds only the
  question's own kind, never `product`, to the strongest-kind rule for the
  answer kind. So where no earlier answer is held, the answer kind is the
  question's own and the spec-scope gate does not open the top designs for
  it; where the answer kind is already `product` (a spec PR that records a
  product or protected-change answer), it stays `product` and the scope it
  opens stays as it was (spec 121 AC-4).

  Machine test: `transition(at("paused", { question: { ...qCapability,
  protected_change: true }, askingStage: "verify", pr: pr3, pendingSince:
  AT, checksRerun: true }), answered("re-check now"))` gives the actions
  `[{ type: "verify" }]` and a state with stage `verify`, track `issue`,
  `pr` equal to `pr3`, `parkedPr` null, `recordIds` empty, `recordKind`
  null, `answerKind` `capability`, `pendingAnswer` null, and no history
  entry containing `asked to change a protected statement`. It fails on
  `main` before the change (the stage is `spec`, the track `spec` and
  `recordKind` `product`). A second machine test starts from the same state
  on track `spec` with `answerKind` `product`, the earlier answer's id in
  `answerQuestionIds` and a `pendingAnswer` of kind `product`: the actions
  are `[{ type: "verify" }]`, the track stays `spec`, `answerKind` stays
  `product`, `pendingAnswer` is unchanged and `recordIds` stays empty. The
  existing assertion for a verify asker without the field, in "answers route
  by asking stage and kind (AC-18)", keeps passing unchanged.
- AC-4. **The earlier rules are marked.** Spec 014 AC-8 and spec 121 AC-2
  and AC-3 carry the marks of section 4, and their earlier text follows
  unchanged.

## 4. Amendments to earlier specs

- Spec 014 AC-8 is marked `Amended by
  [303-protected-change-answer-on-capability-issue-and-verify](../303-protected-change-answer-on-capability-issue-and-verify/spec.md)
  AC-1: the closing path is taken only for an unmarked question the spec stage
  asks while the chain holds no pull request and no answer not yet merged; any
  other answer resumes the chain.`
- Spec 121 AC-2 is marked `Amended by
  [303-protected-change-answer-on-capability-issue-and-verify](../303-protected-change-answer-on-capability-issue-and-verify/spec.md)
  AC-2: the scheduler's own question, asked from verify when a required
  check never reported, pauses without protected_change whatever the check
  returns.`
- Spec 121 AC-3 is marked `Amended by
  [303-protected-change-answer-on-capability-issue-and-verify](../303-protected-change-answer-on-capability-issue-and-verify/spec.md)
  AC-3: an answer to a question asked from verify is never a
  protected-change answer; verify starts its window again and nothing is
  recorded.`

Spec 121 AC-3 needs no mark for the capability issue: it already says the
answer is treated in every respect as a product answer, and AC-1 here makes
spec 014's closing path give way to it and to the chain that records it. Spec 006 AC-17 and AC-18 are not
amended: the never-reported question, its route through the check and the
effect of its answer are as written there, and
specs/006-no-human-stops/spec.md is not changed.

## 5. Interfaces and files

- `tools/scheduler/src/service/loop.ts`: `#capabilityAnswer` holds only for
  a capability question on a capability issue whose `protected_change` is
  not `true`, whose `asking_stage` is `spec` and whose `state.pr`,
  `state.parkedPr` and `state.pendingAnswer` are all null (`state.specProblem`
  is not read); its three call sites in
  `#handlePausedLocked` then take the resume path otherwise, slot rule
  included (AC-1).
  `#answerCapability` and `#resume` need no change.
- `tools/scheduler/src/chain/machine.ts`: the `send` branch of the question
  check does not set `protected_change` when the asking stage is `verify`,
  and writes the history entry when the check returned it (AC-2);
  `answered` reads the field only when the asking stage is not `verify`
  (AC-3). `neverReported`, `resume`, `decideYourself` and
  `incompleteRequest` are not touched.
- `tools/scheduler/test/loop-2.test.ts`: the tests of AC-1.
- `tools/scheduler/test/chain.test.ts`: the tests of AC-2 and AC-3.
- `tools/scheduler/test/`: a sibling test file, should the implementation
  place a test of AC-1 to AC-3 outside the two files above.

This spec's own PR, not the implementation, writes the marks of section 4 on
specs/014-filer-batch-integrity/spec.md AC-8 and on
specs/121-protected-statement-answer-is-recorded/spec.md AC-2 and AC-3
(AC-4), and lists this spec under the Children heading of
docs/delivery-system-design.md.

The tests that pin what this spec changes were searched for (the tests that
name spec 014 or spec 121, and the tests of the two source files). No
existing assertion becomes false: the closing-path tests of
tools/scheduler/test/loop-2.test.ts use unmarked questions from the spec stage
with no pull request or pending answer, no test
gives a verify asker a marked question, and the recorded end-to-end test of
spec 121 AC-7 asks from the spec stage. The two test files above gain tests
and lose none. Those closing-path tests build their state from
`initialChainState(7)`, whose `specProblem` is null, which is why AC-1 adds one
with the claim's own `specProblem`.

No schema changes: schemas/scheduler/question.json already has the optional
field, and a paused question without it validates. The types in
tools/scheduler/src/types.ts, the driver, the gates, the prompts under
agents/ and the filer are not changed.

tools/scheduler/ and docs/delivery-system-design.md are sensitive paths; the
security review applies to this spec's PR (the Children entry) and to
the implementation PR (spec 006 AC-9). The implementation changes nothing on
security criterion 5's list of what enforces criteria 6 to 9, no sensitive
path list, no security criterion or instruction, no statement of the design
and no text marked as a maintainer answer. It adds no network listener,
outbound call or shell execution.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test:affected` from the
  repository root pass (the diff is under tools/scheduler/, so it runs the
  test files the changed files reach, with the scheduler's typecheck and
  lint; CI's required `test` check runs the whole suite), with the tests of
  section 5 added.
- Before the change, on `main`: the AC-1 loop tests fail (the issue is
  closed and nothing is claimed), the AC-2 machine test fails (the paused
  question carries `protected_change`), and the first AC-3 machine test fails
  (the chain enters the spec stage; the second, on the spec track, pins that
  an earlier answer's kind is kept). After it, all pass, and every existing test
  of tools/scheduler/test/loop-2.test.ts and
  tools/scheduler/test/chain.test.ts passes unchanged.
- `git diff main -- agents/ schemas/ tools/scheduler/src/gates/
  tools/scheduler/src/chain/driver.ts` is empty on the implementation
  branch.
- Live check after deploy: nothing to trigger by hand. The next
  never-reported question that pauses has no `protected_change` in
  `paused/<issue>.json`; should a capability issue's question ever be
  marked, its answer leaves the issue open with `in-progress`, and the
  service log has no `capability-answered` line for it.

## 7. Open decisions

None.
