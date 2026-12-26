# 493. A capability issue is not closed by an answer once a spec or design pull request of it has merged

Status: written 2026-12-26 from the delivery-system design for issue #1503;
specs derived from that design need no maintainer approval (design section
11). Amends
[303-protected-change-answer-on-capability-issue-and-verify](../303-protected-change-answer-on-capability-issue-and-verify/spec.md)
AC-1 and
[014-filer-batch-integrity](../014-filer-batch-integrity/spec.md) AC-8 (which
answers take the closing path of a capability issue), marked in this spec's
PR (spec 039). Specs 303 and 014 are built (their building issues #640, #33
and #26 are closed), so the marks are plain and this spec's build carries
them out.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 (item 3, "What agents cannot do": a capability answer reports an
action) and section 10 ("Small work skips layers": a bug spec hangs directly
off a top design);
[303-protected-change-answer-on-capability-issue-and-verify](../303-protected-change-answer-on-capability-issue-and-verify/spec.md)
AC-1 and section 1 ("The closing path is only for a chain that has produced
nothing");
[014-filer-batch-integrity](../014-filer-batch-integrity/spec.md) AC-8 (the
closing path);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-7 (the escalation
ledger), AC-15 and AC-18 (an answer resumes the chain), all unchanged.

## 1. Goal

Spec 014 AC-8 closes a capability issue when the maintainer answers its
capability question, without resuming the chain: the answer is the
maintainer's action, and the issue needs no spec or code. Spec 303 AC-1
narrowed that closing path to "the question a capability issue's first stage
asks before the chain has produced anything", and wrote the rule as four
conditions on the paused record: the question is unmarked, the asking stage
is `spec`, and the state's `pr`, `parkedPr` and `pendingAnswer` are null.

Those conditions also hold in a spec-stage run that comes after a spec pull
request of the same issue has merged. Read on `main`
(tools/scheduler/src/chain/machine.ts):

- `specMerged` clears `pendingAnswer`, and `proceedToPlan` starts the plan
  with a null `pr`. A spec gap found by the plan then runs the spec stage in
  `answer` mode (`stageOk`), with `pr`, `parkedPr` and `pendingAnswer` all
  null.
- An issue track that has spent its re-plans closes its pull request and runs
  the spec stage in `revise` mode (`escalate`), again with all three null. So
  does a design track that hands the UI design section back
  (`designToSpecRevise`).
- A merged spec that fails the spec-present gate on `main` runs the spec
  stage again in `write` mode with a null `pr` (`specMerged`), and
  `pendingAnswer` is null there unless a decision was being recorded.

An unmarked capability question asked in any of these runs meets spec 303
AC-1 as written, so the maintainer's answer closes the issue: the merged
spec is never built, and the run that asked never gets its answer. It was
found by reading, in the review of PR #1312 and the security review of PR
#1323; it has not been seen in a run.

### The decision

*(agent's call)* A small routing rule, cheap to reverse, with one clearly
better answer; no ADR (design section 3, item 2).

**The closing path also requires that nothing of the issue has merged.** The
chain "has produced nothing" only while no pull request is open (`pr`,
`parkedPr`), no decision waits to be recorded (`pendingAnswer`) and no spec or
design pull request of the issue has merged. The first two are spec 303's
conditions; this spec adds the third.

**The fact is recorded when the merge happens, not inferred from the mode.**
Issue #1503 suggests reading the state's `specMode`. It does not hold the
fact:

- the spec-present failure after a merge sets `write`, the first claim's own
  mode;
- a question the check sends back puts the run in `decide` mode whatever
  mode it was in, and an answer in `decide` mode resumes the run in `write`
  (`answered`), so after one returned question an `answer` or `revise` run
  looks like the first claim's;
- the first claim's own run can be in `decide` mode when it asks the
  question the closing path is for (the check returned its first question,
  and the capability question is its new blocker). A rule that required
  `write` would resume that chain, with nothing for it to do.

No other field of the state says that a pull request has merged: the
counters that happen to be non-zero on these routes (`specAnswers`,
`specRevisions`, `specRescues`) are also spent on routes with no merge, or
not spent on a route with one. So the chain state gains one boolean,
`prMerged`, set when a spec or design pull request of the issue merges and
never cleared. It is part of the escalation ledger, so a release and a later
claim keep it, and an abandonment carries it into the fresh ledger as it
carries an answer not yet recorded: the merged spec is still on `main` and
still unbuilt when the issue is retried. `#capabilityAnswer` reads it beside
the other conditions and does not read `specMode`.

A design merge sets it too. A design pull request merges only after the
issue's spec is on `main`, and it is itself work that closing the issue
would leave unbuilt.

The cost of resuming where the path was taken before is the one spec 303
names: the held findings are not retried at once (no `capability_answered`
event), and spec 014's daily probe retries one and releases the rest (spec
014 AC-5, AC-6).

## 2. Out of scope

- The closing path itself, where AC-2 still takes it: the `answered` log
  line, the closing comment and its marker, the events and their order
  (spec 014 AC-8, spec 153) stay as they are.
- Spec 303's other conditions (the mark, the asking stage, `pr`, `parkedPr`,
  `pendingAnswer`, `specProblem` not read) and its AC-2 and AC-3 on the
  scheduler's own verify question.
- A spec-stage run that follows the correction track with nothing merged
  (the plan stage's `spec_first`, or a spec gap of a correction plan). The
  chain has merged nothing there, so an answer that closes the issue drops no
  merged work; issue #1503 does not ask for it, and the rule stays as spec
  303 has it.
- What the resumed chain then does. The asking stage runs again with the
  answer as spec 006 AC-18 says; this spec changes no transition other than
  the flag's assignment at a merge.
- Records written before this spec is built. A claim, a paused record or a
  ledger without the field reads as `false`, so for a chain already past its
  spec merge the path is as before until its next spec or design merge. No
  record is rewritten: the fault has not been seen in a run.
- The findings filer: when it probes and when it closes a capability issue
  (spec 014 AC-5, AC-6).
- The recovery catalog. This spec adds no persistent data store, moves none
  and reclassifies none: the field is one more boolean in records that are
  already classified (the claims and paused records of
  `scheduler-work-state`, the escalation ledger of `scheduler-questions`),
  and it holds no new kind of content.

## 3. Acceptance criteria

"Given" states use the machine tests' helpers (`at`, `transition`, `pr3`,
`pr8`, `pr9` in tools/scheduler/test/chain.test.ts) and the loop tests'
helpers (`setup`, `capabilityRoutes`, `capRecord`, `capQ`, `pausedState` and
`writePaused`, as the spec 303 tests of tools/scheduler/test/loop-2.test.ts
use them). A *capability issue* is an open issue for which
`isCapabilityIssue` holds (spec 014 AC-6).

- AC-1. **The chain state records that a spec or design pull request of the
  issue has merged.** `ChainState` has a boolean `prMerged`, `false` in a new
  chain. Given a chain at the merge stage on the spec track or on the design
  track, when the `merge_result` event with status `merged` arrives, then
  the next state has `prMerged: true`, whatever the post-merge gate says:
  the gates pass and the plan runs; the spec-present gate fails and the spec
  stage runs again; the UI-design gate fails and the design stage runs; the
  merge is a split and the chain is done. Given a merge on the issue track,
  or a `merge_result` that is not `merged`, then `prMerged` is as it was. No
  transition sets it back to `false`: given a state with `prMerged: true`,
  then every later state of that chain has it, the spec-stage runs in
  `answer`, `revise`, `write` and `decide` mode included.

  Machine tests in tools/scheduler/test/chain.test.ts:
  - `at("merge", { track: "spec", pr: pr8 })` with a merged result whose
    `specGate` is `{ ok: true }` gives stage `plan` and `prMerged: true`;
    with `{ ok: false, gate: "spec-present", reason: "spec lacks a Parent: line" }`
    it gives stage `spec`, `specMode: "write"`, a null `pr`, a null
    `pendingAnswer` and `prMerged: true`; with a failing `ui-design` gate it
    gives stage `design` and `prMerged: true`.
  - `at("merge", { track: "design", pr: pr9 })` with a merged result whose
    `specGate` is `{ ok: true }` gives `prMerged: true`.
  - `at("merge", { track: "issue", pr: pr3 })` with a merged result gives
    stage `done` and `prMerged: false`.
  - From the state the first test's passing gate leaves, a plan result with
    verdict `spec_gap` gives stage `spec`, `specMode: "answer"`, a null `pr`,
    `parkedPr` and `pendingAnswer`, and `prMerged: true`.
  - `at("implement", { rescues: 1, replans: 1, implementFailures: 1, prMerged: true })`
    with a failed implement stage (the state of the existing "escalate
    revise" row) gives stage `spec`, `specMode: "revise"`, a null `pr` and
    `prMerged: true`.
- AC-2. **On a capability issue, the closing path is not taken once a spec or
  design pull request of the issue has merged.** Given a capability issue
  with a paused question of kind `capability`, the scheduler takes the
  closing path of spec 014 AC-8 only when all of these hold: the conditions
  of spec 303 AC-1 (the question has no `protected_change: true`; its asking
  stage is `spec`; the paused chain's state has a null `pr`, `parkedPr` and
  `pendingAnswer`), and the state's `prMerged` is not `true`. The state's
  `specMode` is not read, as its `specProblem` is not. When all hold, the
  path is taken exactly as today. When `prMerged` is `true`, then on the
  maintainer's answer (by issue comment or Telegram) the scheduler resumes
  the chain as spec 303 AC-1 says for any answer that does not take the
  path: the `answered` line is written to the questions log; the issue is
  claimed again, with the `answered` event as the chain's first step, and
  `needs-decision` is removed; the issue is not closed, no closing comment
  is posted, and no `capability_answered` event is emitted
  (`maintainer_reply` is). The spec stage then runs again with the answer
  (spec 006 AC-18). Like any resume it needs a free slot.

  Loop tests in tools/scheduler/test/loop-2.test.ts, beside "resumes a
  capability issue on the answer to %s (spec 303 AC-1)" and with its
  assertions (one tick claims issue 7, sends no `PATCH` that closes it, posts
  no comment carrying `<!-- panelator-capability-closed -->`, emits no
  `capability_answered` event and writes one `answered` log entry whose
  question has kind `capability`). Each pauses the unmarked `capQ` from the
  spec stage on the spec track with a null `pr`, `parkedPr` and
  `pendingAnswer` and with `prMerged: true`, and they differ in `specMode`:
  - `answer` (a spec gap after the spec PR merged);
  - `revise` (the issue track handed the spec back);
  - `write` (the merged spec failed the spec-present gate);
  - `decide` (the check sent a question of such a run back).

  All four fail on `main` before the change (the issue is closed and nothing
  is claimed).

  One more loop test pins the closing path for a first claim in `decide`
  mode: as "still closes a capability issue whose state carries the claim's
  own specProblem (spec 303 AC-1)", with `specMode: "decide"` beside the
  claim's `specProblem` and no `prMerged: true`. It asserts that the issue is
  closed with the closing comment, `capability_answered` is emitted and
  nothing is claimed. It passes on `main` before the change and after it.
  The existing tests of the closing path and of spec 303 AC-1 keep passing
  unchanged.
- AC-3. **The flag is kept wherever the chain's state is kept.** Given a
  state with `prMerged: true`, then `ledgerOf` returns `prMerged: true`, the
  ledger file written from it validates and holds the field, and a chain
  started from that ledger (`initialChainState` with it) has
  `prMerged: true`. Given a state whose `prMerged` is `false` or absent, then
  the ledger has no `prMerged` key, as for the other fields written only once
  set (`waits`, `designRevisions`). Given a claim state or a ledger read from
  disk without the field, then it reads as `false`. A claim whose state has
  `prMerged: true` validates against the claim schema, and a ledger with
  `prMerged: true` against the ledger schema; a `prMerged` that is not a
  boolean is refused by both.

  Given an issue is abandoned while its state has `prMerged: true`, when the
  driver archives the ledger, then it writes the fresh ledger that a later
  claim starts from, with fresh counts and `prMerged: true`, also when the
  state has no answer still to record and no closed or dropped work.

  Tests: in tools/scheduler/test/chain.test.ts,
  `ledgerOf(initialChainState(1))` has no `prMerged` key,
  `ledgerOf({ ...initialChainState(1), prMerged: true }).prMerged` is `true`,
  `initialChainState(1, null, ledger)` with that ledger has
  `prMerged: true`, `initialChainState(7).prMerged` is `false`, and
  `normalizeChainState` of an initial state with the key removed gives
  `false`. In tools/scheduler/test/schema.test.ts,
  `validate("escalation-ledger", { ...ledgerOf(initialChainState(7)), prMerged: true })`
  is ok and the same with `prMerged: 1` is not, and the same pair for a
  claim's state under the claim schema. In
  tools/scheduler/test/driver-1.test.ts, beside "an abandonment carries an
  unrecorded answer into the fresh ledger (Tm4)": the same claim with a null
  `pendingAnswer` and `prMerged: true` leaves an archived ledger and a fresh
  one that matches `{ rescues: 0, replans: 0, history: [], prMerged: true }`.
  The tests that assert `prMerged: true` fail on `main` before the change.
- AC-4. **The paused record needs no change.** Given a chain with
  `prMerged: true` pauses, then the paused record's `state` holds the field
  as it holds every field of the chain state, and the claim the resume
  writes holds it. The paused schema's `state` is an open object and is not
  changed.
- AC-5. **The earlier rules are marked.** This spec's PR writes, after the
  criterion's number and before the text that follows it:
  - on spec 303 AC-1: `Amended by
    [493-capability-closing-path-not-after-a-merged-spec](../493-capability-closing-path-not-after-a-merged-spec/spec.md)
    AC-2: the closing path also requires that no spec or design pull request
    of the issue has merged.`
  - on spec 014 AC-8, before the mark of spec 303 there: the same mark.

  The earlier text of both follows unchanged.

## 4. Interfaces and files

- `tools/scheduler/src/chain/types.ts`: `ChainState` gains `prMerged`, an
  optional boolean with a comment naming this spec (AC-1).
- `tools/scheduler/src/chain/machine.ts`: `initialChainState` sets
  `prMerged: false`; the `merged` branch of `merge_result` in `transition`
  sets it `true` when the track is `spec` or `design`, before `specMerged`
  and `designMerged` run, so every branch of both carries it (AC-1);
  `LedgerCounts` and `ledgerOf` carry it, written only when `true`, and
  `seedFromLedger` passes it into the new chain with the counts (AC-3). No
  other transition changes.
- `tools/scheduler/src/service/loop.ts`: `#capabilityAnswer` also requires
  that `rec.state.prMerged` is not `true`, and its comment says so; its three
  call sites in `#handlePausedLocked`, `#answerCapability` and `#resume` are
  not changed (AC-2).
- `tools/scheduler/src/chain/driver.ts`: the abandonment's fresh ledger is
  also written when the state has `prMerged: true`, and carries it (AC-3).
- `schemas/scheduler/claim.json`: the state's properties gain `prMerged`, a
  boolean, not required (AC-3).
- `schemas/scheduler/escalation-ledger.json`: the properties gain `prMerged`,
  a boolean, not required, with a description naming this spec (AC-3).
- `tools/scheduler/test/chain.test.ts`: the machine tests of AC-1 and the
  ledger tests of AC-3.
- `tools/scheduler/test/loop-2.test.ts`: the loop tests of AC-2.
- `tools/scheduler/test/schema.test.ts`: the schema tests of AC-3.
- `tools/scheduler/test/driver-1.test.ts`: the abandonment test of AC-3.
- `tools/scheduler/test/`: a sibling test file, should the implementation
  place a test of AC-1 to AC-3 outside the four files above.

This spec's own PR, not the implementation, writes the marks of AC-5 on
specs/303-protected-change-answer-on-capability-issue-and-verify/spec.md and
specs/014-filer-batch-integrity/spec.md, and lists this spec under the
Children heading of docs/delivery-system-design.md.

The tests that pin what this spec changes were searched for: the tests that
name spec 303 or spec 014 AC-8, the tests of the closing path, and the tests
that assert a whole ledger or the state after a spec or design merge. No
existing assertion becomes false. The closing-path tests of
tools/scheduler/test/loop-2.test.ts build their state from
`initialChainState(7)`, where `prMerged` is `false`. The assertions on a
state after a merge use `toMatchObject`. The whole-ledger equalities
(`ledgerOf(s)` against a literal in tools/scheduler/test/chain.test.ts,
`readLedger` in tools/scheduler/test/paused.test.ts) are of ledgers from
states with no spec or design merge, and the ledger has no `prMerged` key
then. The four test files above gain tests and lose none.

The schema of the paused record (schemas/scheduler/paused.json) is not
changed: its `state` is an open object. The gates, the prompts under
agents/, the filer and the question check are not changed.

This spec adds no persistent data store, moves none and reclassifies none
(section 2), so tools/recovery/catalog.yaml and tools/recovery/stores.yaml
are not changed.

tools/scheduler/ and docs/delivery-system-design.md are sensitive paths; the
security review applies to this spec's PR (the Children entry) and to the
implementation PR (spec 006 AC-9). The implementation changes nothing on
security criterion 5's list of what enforces the charter rule and the
protected decisions, no sensitive path list, no security criterion or
instruction, no statement of the design and no text marked as a maintainer
answer. It adds no network listener, outbound call or shell execution. Its
one effect on what the scheduler does is that an answer which closed an
issue before now resumes its chain.

## 5. Verification

- The tests of AC-1 to AC-3 are part of the suite, so CI's required `test`
  check carries them. The implement stage runs `pnpm test:affected` from the
  repository root once the work is done and reports its output and the mode
  it printed (the diff changes files under schemas/, a path outside tools/,
  agents/, web/ and the documentation set, for which AGENTS.md has it run
  the whole `pnpm test`).
- Before the change, a command of the implement stage, run once with the
  new tests in place and the sources as on `main`: the four resume tests of
  AC-2 fail (the issue is closed and nothing is claimed), and so do the
  tests of AC-1 and AC-3 that assert `prMerged: true`, except the last AC-1 row (the failed `implement` stage with `prMerged: true` given as input), which passes before and after the change because it pins that no transition clears the flag, and the abandonment
  test of AC-3 (no fresh ledger is written); the `decide` closing test of
  AC-2 passes. The review reads that report as a claim. What it claims is
  also something the review judges by reading: `#capabilityAnswer` on `main`
  has no condition on a merge, and `ledgerOf` on `main` returns no
  `prMerged`.
- The review checks by reading the head and the diff it is handed: that
  `#capabilityAnswer` reads `prMerged` and neither `specMode` nor
  `specProblem`; that `prMerged` is assigned `true` in the one place AC-1
  names and assigned `false` only in `initialChainState`; that the list of
  changed files holds no file under agents/ or tools/recovery/ and, under
  schemas/, only the two files of section 4; and that the marks of AC-5 are
  on `main` as written.
- Live check after deploy: nothing to trigger by hand. Should a capability
  issue's spec pull request ever merge, the claim and
  the ledger of that issue hold `prMerged: true` from then on, and an answer
  to a later capability question of its spec stage leaves the issue open
  with `in-progress`, with no `capability-answered` line in the service log.

## 6. Open decisions

None.
