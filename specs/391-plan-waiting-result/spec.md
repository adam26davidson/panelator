# 391. The plan stage can return `waiting`, naming open issues whose work its spec needs on main first

Status: written 2026-12-23 for issue #981, the `plan-waiting-result` child
of its parent design. Amends [001-scheduler-core](../001-scheduler-core/spec.md)
section 6 by AC-1 and
[077-plan-names-its-implementation-profiles](../077-plan-names-its-implementation-profiles/spec.md)
AC-2 by AC-3. Both are built (spec 001 by hand; issue #145 closed); the
marks are plain and this spec's implementation carries out the amendments.
This adds behaviour no landed criterion describes, so is not a correction.
Class: tooling. Domain: backend.
Parent: docs/designs/plan-waits-for-predecessor-issues.md
Derives from: [the parent design](../../docs/designs/plan-waits-for-predecessor-issues.md)
sections 1–3 (the plan half of the split and the chain's block, not a label);
[delivery-system design](../../docs/delivery-system-design.md) sections 3–4
(release a waiting chain's slot; resolve non-maintainer blockers within bounds).
Depends on: [390-chain-blocks-on-issues](../390-chain-blocks-on-issues/spec.md)
(issue #980), whose `blockOnIssues` API, blocked record, loop and resume this
spec uses. That issue is closed and its implementation is on main.

## 1. Goal

A correct spec can need work that another open issue carries but main does
not yet have. Let the plan name those issues and park the chain without
spending a spec answer on an unchanged spec. Validate that at least one named
issue remains open and that none is abandoned or directly waits back on this
issue, then call spec 390's block function. After the wait ends, the existing
resume plans on main again.

This completes the second child of the parent design; the single spec at
commit `da5f828`, AC-1, AC-2 and AC-7, supplies the starting behaviour, adapted
to the block API that spec 390 has since built.

## 2. Out of scope

- Implementing or changing spec 390's block storage, wait counter and bound,
  loop condition, slot release, crash completion, or resume into plan.
- Applying the `blocked` label or filer's blocked-by markers; changing the
  children scan, `liftFilerBlocks`, or shortlist selection. In particular,
  tools/scheduler/src/children/scan.ts, tools/scheduler/src/filer/blocked.ts
  and tools/scheduler/src/shortlist/select.ts remain unchanged.
- A wait from a stage other than plan, a time ceiling, re-pointing an
  abandoned predecessor to a replacement, or detecting cycles longer than
  the direct two-issue mutual wait of AC-3.
- Changes to `spec_gap`, `spec_first`, escalation routing or their bounds,
  profile selection for executable plans, the console or any screen.

## 3. Acceptance criteria

*Done* means closed without the `abandoned` label, as in spec 390 and the
children's `isDone` rule. *Abandoned* means closed with that label; an open
issue with that label is still open for this classification.

- AC-1. **A fourth plan verdict.** Given the plan result schema, when it
  validates `{ "verdict": "waiting", "waits_for": [5], "reason": "needs the type from #5", "findings": [] }`,
  then it accepts it without `domain` or `tasks`. The waiting branch requires
  `verdict`, `waits_for` (an array with at least one integer of 1 or more), and
  `reason` (a non-empty string); `findings` retains its existing optional
  side-channel semantics. It admits no other fields, specifically no
  `domain`, `tasks`, `questions` or `escalation`. No other verdict or result
  shape admits `waits_for`. Duplicates are permitted in the result and
  normalized by AC-3. `PlanResult` represents this variant without requiring
  domain or tasks, and its consumers narrow the variant before using them.
  The existing ready, spec-gap, correction-track spec-first, escalation-only
  and settled-conversation shapes retain their validation behaviour.

- AC-2. **Only the plan receives the open-issue list and the waiting rule.**
  Given the driver prepares a plan run's input, when it builds `open_issues`,
  then it makes one `gh.listOpenIssues()` call for that input, excludes the
  planned issue, sorts by number ascending and writes one line per remaining
  issue: `#<n> <title>`, followed by ` (Spec: <path>)` when its body has a
  `Spec:` line recognized by the existing issue-body parser. With no remaining
  issue, the text is `(none)`. If the listing throws, it logs the failure,
  uses `(none)` and still runs the plan; this is not a failed plan attempt.
  The stage input schema and `StageInput` accept an optional string
  `open_issues`; rendering `{{open_issues}}` substitutes that text, or `(none)`
  if absent. No other stage's input carries this field. A fallback using the
  same built input does not list again just for that fallback.

  Given the plan prompt, when rendered, then it shows this list, gives the
  waiting result shape alongside the existing shapes, and tells the plan to
  return `waiting` when the spec is right as written but cannot be built
  until work carried by other open issues is on main (for example a file,
  type, schema, tool or implementation profile). It names those issues from
  the list and says in `reason` what each provides. This is not a spec gap;
  when no open issue carries the missing work, return `spec_gap` saying so.
  The prompt's domain-and-tasks instruction applies to ready and spec-gap
  results, not waiting; the waiting result has neither field. All other
  result and read-only instructions stay in force.

- AC-3. **The driver validates the wait against current issue states.**
  Given a schema-valid waiting plan result, when `stageEvent` handles it in
  the plan case, then it skips the I4 domain-profile check, because this
  result has no domain. It classifies every distinct number, ascending,
  using `gh.issue(n)` for the other issues rather than trusting the input
  listing, with this precedence:

  | Class | Condition |
  |---|---|
  | self | The chain's own issue number. |
  | unknown | The read returns null (including a number belonging to a PR). |
  | done | Closed without `abandoned`. |
  | abandoned | Closed with `abandoned`. |
  | mutual | Open, with a record `blocked/<n>.json` whose `issues` condition names this chain's issue. |
  | open | Any other open issue. |

  Given at least one open number and no abandoned or mutual number, then the
  driver emits `stage_ok` for plan carrying the result and
  `wait: { issues, dropped, main_sha }`. `issues` contains only the open
  numbers, ascending; `dropped` contains the remaining numbers, ascending,
  each as `{ issue: <n>, class: "self" | "unknown" | "done" }`;
  `main_sha` is the head of the fetched `origin/main` when the event is
  prepared. These checks also apply when the driver recovers a kept plan
  result: a kept waiting result must not bypass reclassification. A thrown
  issue read follows the existing driver-error path, not the null/unknown
  path. A read of the blocked records must not turn a non-absence read error
  into evidence that there is no mutual wait.

- AC-4. **An unusable wait is a failed plan attempt with useful history.**
  Given any abandoned or mutual number, or no open number, when AC-3
  classifies the request, then the driver emits `stage_failed` for plan,
  with no block. Its reason starts `waiting:`, names every distinct number
  ascending and its class in words, and ends with:
  `Plan on main as it is; wait only for an open issue that carries the missing work, and return spec_gap when none does.`
  The per-class wording is `#<n> is this issue`, `#<n> is not an issue`,
  `#<n> is already done`, `#<n> was closed as abandoned and will not be done`,
  `#<n> itself waits for this issue`, or `#<n> is open`, respectively.
  The existing failed-plan rule applies: an ordinary first failure retries
  plan at attempt 2, the reason reaches its history, and a second failure
  takes the existing plan bound path. It does not increment `waits` or
  consume a spec answer merely by rejecting the request.

- AC-5. **The machine calls the sibling block function before readyGate.**
  Given plan `stage_ok` with a waiting result and the checked `wait`, when
  the machine handles it, then it settles the plan run as usual and calls
  `blockOnIssues(settledState, "plan", { issues, main_sha, reason })` before
  `readyGate`. It does not store the waiting result as an executable plan or
  route it as a spec gap. With no dropped number, `reason` is the result's
  reason unchanged. With dropped numbers, append
  ` Not waited for: <the AC-4 descriptions, joined by "; ">.` to that reason
  *(agent's call: preserve the checked exclusions in the existing helper's
  comment and history, without changing spec 390's API or adding an action)*.
  The helper supplies the exact state and actions: below `MAX_WAITS`, stage
  blocked, one comment then one block, `waits` incremented, existing `blocks`
  kept, no notification, finding, label or marker action. At or above
  `MAX_WAITS`, it supplies the existing plan bound hit instead of a block.
  Settling first also clears the successful rescue run's transient state as
  it does for other successful plan results.

- AC-6. **Other outcomes keep their routes and checks.** Given a ready plan,
  spec gap, correction-track spec-first or escalation, when the driver and
  machine handle it after this change, then its existing checks and route
  still apply. In particular executable plans still need an implementation
  profile, a first spec gap still runs spec in answer mode, and a waiting
  result cannot reach a task or scope gate as an executable plan. Type-only
  adjustments to plan consumers must not change the file-scope or sensitive
  path gates' enforcement. The block's comment, record, release, termination
  and resume are spec 390's, not a second implementation of them here.

- AC-7. **Recorded worlds exercise the complete route.** Given recorded
  scheduler worlds using the real loop, driver and machine, a fake stage
  adapter, mocked GitHub and a real local origin, when they drive these
  cases, then they assert:
  1. An open issue's plan waits for one open predecessor: exactly one wait
     comment and a blocked record with an issues condition and no PR, no
     claim, no label change attributable to the wait, and no held slot
     (another eligible issue is claimed on the same tick or the next).
     While the predecessor stays open, another tick keeps the wait.
     After the predecessor's work lands on main and it closes as done, the
     next tick with a free slot resumes, plan reads that new main in its
     worktree, returns ready and implement follows.
  2. The same wait ends when the predecessor instead closes as abandoned:
     the end has `by: "abandoned"`, the resumed plan sees spec 390's
     abandonment history, and its spec gap runs spec in answer mode.
  3. A plan names only an already abandoned issue: there is no block, and
     the ordinary failed-plan retry runs once with AC-4's reason in history.
  4. A child-marked issue waits as in case 1. During the wait, run the
     children scan and `liftFilerBlocks`: neither posts on that issue nor
     changes its labels or the wait record, and closure as done still ends
     the wait. The design fixture lists that child as a file child, as it is
     after its spec merges, not a still-planned child whose filing block
     belongs to the scan. Normal claim/completion label changes outside the
     waiting interval are not forbidden by these assertions.

## 4. Interfaces and files

Implementation scope (tools/scheduler/ and agents/ are sensitive):

- `schemas/scheduler/plan-result.json`: waiting result branch and exclusion
  of waits_for from other shapes (AC-1).
- `schemas/scheduler/stage-input.json`: optional string open_issues (AC-2).
- `agents/stages/plan.md`: list, result shape, waiting versus spec-gap rule,
  and domain/tasks exemption (AC-2).
- `tools/scheduler/src/types.ts`: PlanResult's waiting variant and any
  runnable-plan subtype needed by its consumers (AC-1, AC-6).
- `tools/scheduler/src/stages/prompt.ts`: StageInput and placeholder (AC-2).
- `tools/scheduler/src/chain/driver.ts`: plan-only input, issue classification,
  checked event, rejection and kept-result handling (AC-2 to AC-4).
- `tools/scheduler/src/chain/types.ts`: checked wait on plan stage_ok, its
  dropped classes, and executable-plan narrowing if needed (AC-3, AC-6).
- `tools/scheduler/src/chain/machine.ts`: settle and delegate before
  readyGate; dropped diagnostics (AC-5, AC-6).
- `tools/scheduler/src/gates/ready.ts` and
  `tools/scheduler/src/gates/scope.ts`: only type/signature narrowing needed
  by the new plan variant; no change to gate decisions (AC-1, AC-6).
- `tools/scheduler/test/schema.test.ts`: valid/invalid waiting and input
  shapes; preserve the domain enum/profile check (AC-1, AC-2, AC-6).
- `tools/scheduler/test/stages.test.ts`: template text and rendering with a
  supplied list and absent-list fallback (AC-2).
- `tools/scheduler/test/driver-plan-input.test.ts`: one listing per plan
  input, format, sorting, omission from other stages, empty and failed
  listing (AC-2).
- `tools/scheduler/test/driver-wait.test.ts`: extend sibling's driver tests
  with classification, checked events, refusal and kept-result checks
  (AC-3, AC-4).
- `tools/scheduler/test/driver-2.test.ts`: retain the I4 and stage-profile
  refusal tests while adding the waiting exemption regression (AC-3, AC-6).
- `tools/scheduler/test/chain.test.ts`: waiting transition, settle, helper
  bound integration and existing result-route regressions (AC-5, AC-6).
- `tools/scheduler/test/`: new recorded-world test files and fixtures and
  extensions to shared helpers, including the recorded-world registration,
  GitHub predecessor lifecycle and changed-main setup (AC-7); type-only
  adjustments to existing plan literals if narrowing requires them.

The spec PR itself writes the marks on spec 001 section 6 and spec 077 AC-2;
implementation does not rewrite either earlier spec. Searches for those specs,
the changed file names, imports and result literals found the tests listed
above. No existing behavioural assertion needs to reverse: the I4 tests use
non-waiting results, and spec 001's parser test checks unrelated fields. The
schema and prompt/input tests gain assertions; the schema's structural enum
lookup is kept consistent if its branch structure changes. No tests outside
tools/scheduler/ were found to pin this change.

## 5. Verification

CI's required `test` check runs the repository suite (`pnpm test`) for the
implementation PR; the implement stage runs the repository-prescribed local
verification. The suite carries these checks, not commands for the shell-less
review to run:

- Schema tests accept waiting without domain/tasks, with and without
  findings, and with duplicate numbers; reject missing/empty waits_for,
  zero, negative, fractional or non-number entries, missing/empty reason,
  each forbidden field even with an empty value, and waits_for on ready,
  spec-gap, spec-first, escalation-only or settled results. Existing
  non-waiting schema cases remain valid or invalid as before. Stage input
  accepts a string open_issues, rejects a non-string and still allows its
  omission (AC-1, AC-2, AC-6).
- Driver input tests supply an unordered list containing self, an issue
  with a Spec line and one without. Assert the exact ascending text, exactly
  one listOpenIssues call for the built input, no self, `(none)` for an
  empty/self-only list, and a logged thrown listing with a plan run still
  launched. Inputs for non-plan stages omit the field. Prompt tests render
  both supplied text and absent-field fallback and assert the waiting shape,
  per-predecessor explanation and no-carrier spec-gap instruction (AC-2).
- Driver result tests cover every AC-3 class, duplicates, open plus dropped,
  only dropped, abandoned plus open, mutual plus open, open with abandoned
  label, and closed with an old reciprocal record (closed classification
  wins). Assert the event payload, sorted distinct lists and current main
  head; rejected events include every class and the recovery instruction.
  Include null for a missing issue/PR and a thrown read that follows the
  existing error path. Exercise a kept waiting result whose predecessor
  closed since the run: reclassification rejects it instead of blocking.
  The no-domain result succeeds without profile-not-available; executable
  invalid-domain results still fail (AC-3, AC-4, AC-6).
- Machine tests compare the waiting step with blockOnIssues on a settled
  plan state, including dropped diagnostics, unchanged blocks and unrelated
  counters, no readyGate/spec answer/implement route, and the MAX_WAITS
  boundary. A rescued successful wait clears rescueRun before delegating;
  the existing first failed-plan retry, second-failure bound, ready,
  spec-gap, spec-first and escalation tests retain their routes (AC-4 to
  AC-6).
- Recorded tests assert all four AC-7 worlds, save them through the existing
  recordWorlds mechanism, and assert no unexpected GitHub routes or driver
  errors. The done case verifies actual predecessor content and worktree
  head, not just the input's stated main SHA. Label assertions distinguish
  the wait interval from ordinary intake and completion.

The review checks by reading the head, handed diff and changed-path list:
the two marks match the new criteria, the parent lists this child, the
machine delegates to spec 390 rather than duplicating it, the three excluded
source files stay unchanged, the listed tests cover the cases above, and type
adaptations do not weaken either scope gate. It reads the required check
conclusions; it is not asked to run a command or accept a command report as
proof of a criterion.

## 6. Open decisions

None.
