# 400. A resumed spec stage sees the scheduler's current reservations

Status: written for issue #1025 (reflection plan #1022). Amends
[251-held-reservation-is-replaced](../251-held-reservation-is-replaced/spec.md)
AC-3 by AC-1 and AC-5 by AC-3. Spec 251 is built (issue #497 closed
2026-12-13); this spec's implementation carries out these amendments.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 3 (resume the work after an answer) and 4 (only an issue's own
failures spend its bounds); [ADR 0011](../../docs/decisions/0011-scheduler-reserves-spec-and-adr-numbers.md)
(the scheduler assigns numbers); spec 251 AC-2 through AC-5 (replace a held
reservation and tell the stage which number to use).

## 1. Goal

An answered spec question resumes into one gate-accepted spec result when
nothing else is wrong, even if another holder took its earlier number while
it waited. The short continuation prompt, not just the new input file or a
fresh stage template, carries the current reservations and the instruction
to move earlier work. Keep the existing distinction between a harness run
that returned `ok` and a spec result accepted by the scheduler's gates.

### Investigation of the reported runs

The scheduler's retained records establish why the apparent successes did
not advance; these were gate rejections, not an accepted result ignored by
the state machine. Paths here are relative to the scheduler state directory,
not repository files:

- `runs/560-spec-1-20261206T103018-rescue-fallback/input.json` records in
  `history` the first rejection, `result: spec number 131 is held by
  specs/131-spec-064-matches-its-tests-and-sweep`, followed by repeated
  `result: spec number 142 is not the reserved 131`. Its `spec_number` is
  still `131`. The issue's abandonment comment repeats the mismatched-number
  reasons alongside `spec-track rescue 2/2`. The same run's `outcome.json`
  says `ok`, with no result-schema errors: success at that layer does not
  bypass the driver's number check.
- `runs/433-spec-1-20261207T215831-rescue-fallback/input.json` records
  `result: spec number 129 is held by specs/129-console-deploy` and
  `result: spec PR body closes an issue`, then repeated held-129 rejections;
  its `outcome.json` likewise says `ok`. The issue's abandonment comment
  quotes those reasons alongside `spec-track rescue 2/2`. No scope
  rejection appears in these recorded histories. The records do not
  support a claim that every successful harness run should have advanced.
- The `events.jsonl` of `560-spec-1-20261206T093040` and
  `433-spec-1-20261206T091922` each report HTTP 429, `You've hit your Fable
  limit`, resetting December 10, with zero current token usage and an empty
  `model_usage_since_last_result`. Their session totals are respectively
  $0.8798102 and $4.1992956. The same file for
  `970-spec-1-20261212T160714` reports the Fable limit resetting December 17,
  zero current tokens and an empty per-result model-usage object, but a
  $1.01819 session total attributed to earlier Opus usage. These instant
  failures were model-limit refusals, not new spec work costing those sums.

At this spec's base, the Claude adapter already accounts for this run's cost
rather than copying the earlier session's total (issue #1033). The driver
resumes on the asking session's model, and the runner's quota retry and the
state machine already avoid spending attempts or rescues on quota
postponements. Gate reasons already enter history, subsequent fresh prompts
and abandonment comments. These behaviours need preservation tests, not a
new exemption from the gates or larger bounds.

Spec 251 already makes `reserveNumbers` replace a stale reservation and
`buildInput` supply the replacement. The remaining gap is transport:
`runStage` selects `renderReplyPrompt` for an answered resumed session, and
`renderCutResumePrompt` for a quota-cut session. Neither short renderer
receives the current numbers. Updating `agents/stages/spec.md` alone cannot
update an old session's instructions. The end-to-end reservation test
currently hard-codes the replacement path and checks `input.spec_number`;
it does not establish that the resumed model was told the replacement.

This is not the correction track: the fix needs changes to
tools/scheduler/src/stages/prompt.ts and tools/scheduler/src/runner/run.ts,
which spec 251's interfaces and files section does not list. It is a small,
reversible prompt-transport repair, not a new product or architectural choice.

## 2. Out of scope

- Changing who holds a number, reservation allocation, collision checks,
  scope enforcement, closing-keyword rules, required reviews or bounds.
- Treating a rejected `ok` harness run as an accepted spec, or promising
  that any later unrelated failure cannot abandon a chain that once had an
  accepted spec result.
- Reopening the historical issues, editing scheduler state, correcting old
  cost records, changing model-limit policy or selecting new models.
- Product UI, hardware checks, new credentials and maintainer decisions.

## 3. Acceptance criteria

- AC-1. **Current reservations reach the actual spec continuation.** Given a
  spec session originally received spec number `065` and ADR number `0019`,
  and the scheduler now supplies `spec_number: "067"` and
  `adr_number: "0020"`, when `runStage` renders the non-conversation
  continuation after the maintainer's answer, then the prompt delivered to
  the adapter explicitly gives the current spec and ADR numbers and their
  destination forms, `specs/067-<slug>/spec.md` and
  `docs/decisions/0020-<slug>.md`. It says these current reservations replace
  earlier instructions: move any earlier spec directory or ADR of this
  issue under a different number with `git mv`, update every reference to
  the old path, and do not ask the maintainer to clear a held number. This
  holds whether one, both or neither number changed. An input-file field
  alone, or an instruction found only in the fresh stage template, does not
  satisfy this criterion. The short reply still includes the answer,
  moved-tree note when present, current mode and this run's new result path.
- AC-2. **All relevant short continuations, without authorising conversation
  writes.** Given a non-conversation spec continuation after a quota cut,
  when the runner uses the cut-resume renderer, then AC-1's reservation and
  move instructions are supplied there too, without adding an answer or
  calling it a conversation turn. Given a non-conversation implement or fix
  continuation with an ADR reservation, then either short renderer supplies
  its current ADR destination and the same earlier-ADR move/reference rule;
  it does not invent a spec reservation. Given a missing reservation, then
  no destination using `undefined`, `null` or `(none)` is invented and no
  move is ordered for that kind; a spec's existing `Spec:` path remains
  authoritative when no replacement spec number is supplied. Given a
  read-only conversation turn, then it retains its settled/follow-up result
  contract and new result path and gains no number-driven worktree-write
  instruction, even if its input holds numbers. Unrelated stages and
  numberless prompts retain their existing behaviour.
- AC-3. **The answered reservation case is proved through the prompt.** Given
  spec 251 AC-5's two-chain world, with A paused on `065`, B assigned `066`,
  and a maintainer PR taking `065`, when the maintainer answers A, then the
  resumed spec adapter's actual prompt contains `067` and AC-1's move rule.
  The scripted stage derives the spec destination from that prompt, not a
  hard-coded `holdIt` branch or a direct read of `input.json`; it moves
  earlier committed spec work if present, fixes its parent Children entry
  and other references, records the answer and returns a valid spec PR.
  Then A produces exactly one post-answer spec invocation, its revised
  result passes the unchanged gates and advances to verify, with no rescue
  increment, abandonment label or abandoned notification. The no-other-holder
  variant similarly resumes once on `065`, with no replacement log. Cover
  an ADR replacement in a short prompt as well. Assertions must observe the
  prompt passed into the adapter, not merely the stored stage input.
- AC-4. **Accepted results advance; rejected results keep the reason.** Given
  an answered spec run returning a valid `revised` result with successful
  PR binding, body, number, answer-recording and scope checks, when the
  driver and machine handle it, then the spec track reaches verify, also
  when the chain already used its spec rescues; success does not spend
  another rescue. Given instead an `ok` harness run whose spec result is
  rejected for a held/wrong number or a closing keyword, or whose scope
  check fails, then the existing rejection/fix path remains in force with
  its concrete reason or path violations. Tests carry a rejection through
  to the next applicable attempt's actual prompt, and through exhausted
  bounds to the abandonment comment, and assert that this full abandoned
  notice retains the reason, rather than only `spec-track rescue 2/2`.
  The existing informational notification and its bounds summary remain
  unchanged. No gate is weakened to make a harness `ok` advance. These are
  regression guarantees on the existing handling, not a new outcome schema
  or new retry budget.
- AC-5. **The instant-failure cause stays fixed for spec resumes.** Given a
  spec question asked on the available quota fallback model while the
  configured stage model is limited, when its answer resumes that session,
  then it runs on the asking session's model, not the limited stage model.
  Given instead a resumed spec invocation meets the recorded Fable-only
  429 with zero current usage, an empty per-result usage object and a
  nonzero earlier-session cost, when the existing quota path handles it,
  then this run's usage and `run.ended` cost are zero and it routes to
  `quota.model_limit_fallback_model` without spending a stage attempt or
  spec rescue. The fallback is fresh, carries the answer and current
  reservations, and one gate-accepted revised spec advances to verify. If
  that fallback is also unavailable, the existing quota wait preserves the
  asking session and counters instead of abandoning the issue. Tests use
  sanitised in-repository/in-memory records, not the host's historical runs.

## 4. Interfaces and files

Implementation may change or add:

- `tools/scheduler/src/stages/prompt.ts`: extend the short reply/cut prompt
  inputs and share a reservation paragraph for non-conversation writing
  continuations (AC-1, AC-2). Use the existing stage-input number fields;
  no new result or input schema is needed.
- `tools/scheduler/src/runner/run.ts`: pass the current stage input's
  numbers into the selected short renderer (AC-1, AC-2), keeping the
  existing fresh/resume/fallback selection and result-path ownership.
- `tools/scheduler/test/stages.test.ts`: renderer matrix for changed and
  unchanged numbers, missing kinds, spec/implement/fix, answer/cut and
  conversation exclusions (AC-1, AC-2).
- `tools/scheduler/test/run.test.ts`: capture the `StageRun.prompt` supplied
  to the adapter and the recorded prompt; prove the runner passes current
  numbers in both short-renderer paths, and not only in input.json (AC-1,
  AC-2).
- `tools/scheduler/test/reservation-replaced.test.ts`: strengthen spec 251's
  end-to-end cases to derive the resumed result from the received prompt
  and assert single-run advancement and counter preservation (AC-3).
- `tools/scheduler/test/spec-answer-resume.test.ts`: new driver/service
  regression cases for accepted and rejected post-answer results, quota
  routing, usage/event costs, waits and abandonment diagnostics (AC-4,
  AC-5). Historical refusal events can be represented as sanitised inline
  data in this file.
- `tools/scheduler/test/helpers/e2e-routes.ts` and
  `tools/scheduler/test/helpers/e2e-chain.ts`: expose the delivered prompt
  and support the regression worlds where necessary (AC-3 through AC-5).

Repository-wide test searches for prompt.ts, the two short-renderer names,
run.ts's resume path, spec 251 and its AC-3/AC-5, and the number/closing-keyword
literals identify the three existing test files listed above as needing new
assertions. They currently assert renderer structure, runner continuation
behaviour and reservation inputs; they must also assert the delivered
reservations. Existing adapter cost assertions in
tools/scheduler/test/adapters-claude.test.ts, asking-model cases in
tools/scheduler/test/driver-1.test.ts and number checks in
tools/scheduler/test/driver-2.test.ts remain valid unchanged. The new
spec-specific combined cases add the missing coverage rather than changing
those expectations. Driver and machine source, gate implementations and
agents/stages/spec.md are unchanged by this implementation.

All listed scheduler source, tests and helpers are sensitive paths. Both
ordinary and security review still apply; nothing changes how either is
selected or what either enforces.

The spec PR itself adds this spec, marks spec 251 AC-3 and AC-5, and appends
its parent Children bullet; these documentation edits are not implementation
file scope.

## 5. Verification

- Implementation adds the tests of section 4 to the scheduler's normal
  Vitest suite, run by the root test chain and CI's required `test` check.
  The renderer and runner tests test actual prompt transport; the service
  cases assert chain state, invocation count, counters, comments,
  notifications and usage/events as specified above. No live maintainer
  reply or quota exhaustion is required.
- During implementation, run the focused changed scheduler test files.
  The implement stage then runs the repository-required affected/full test
  selection and reports its output in the implementation PR description.
  Existing cost, quota, gate and end-to-end tests must continue to pass.
- Review reads the diff and tests to confirm that the replacement numbers
  reach `StageRun.prompt`, that the end-to-end stage obtains its number
  from that prompt rather than hidden input, and that no gate, model policy,
  result schema or retry bound changes. It reads the required check
  conclusions and implement-stage report; it has no command to run.

## 6. Open decisions

None.
