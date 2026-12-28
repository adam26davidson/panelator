# 581. Pi standing-run tool selection has registry-wide regression coverage

Status: written 2026-12-28 for issue #2216. Test-only coverage of existing
behavior; no earlier acceptance criterion is amended or superseded.
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 5 (reviewed scheduler changes) and 6.1 (registered standing agents);
[552-security-disclosure-check-and-public-fix](../552-security-disclosure-check-and-public-fix/spec.md)
AC-2 (profile-less standing runs on pi receive explicit read-only tools);
[008-agent-registry](../008-agent-registry/spec.md) AC-1, AC-3 and AC-5
(standing definitions, launches and scheduler-applied results).

## 1. Goal

Pin the existing pi tool-selection contract across the registered standing
agent names and the standing runner's profile and launch branches. Today
adapters-pi.test.ts checks the profile-less rule for disclosure-check, and
meta-reflection-input.test.ts checks a profile-less meta run's command. Those
checks do not cover the registry-wide matrix or a quota-selected change of
harness with a profile narrowed by the standing runner.

The new coverage uses the real pi command builder and standing runner, fake
adapters for execution, and controlled launch decisions. It tests the tools
actually selected at the adapter boundary, not just prompt instructions or a
hand-constructed safe profile. Spec, design, implement and fix retain their
profile-less default-tool behavior. This is additional regression coverage,
not a runtime change or a change to the advisory/disclosure workflow.

## 2. Out of scope

- Changes to production adapters, the standing runner, quota routing or
  retry policy, stage definitions, profiles, schemas or agent prompts.
- Running pi or Claude against a live model, reading subscription usage,
  accessing host credentials, contacting GitHub, or using the real scheduler
  service or its persistent state.
- Each standing agent's business-specific input construction and result
  application; the existing tests for these remain unchanged.
- New tool permissions, changes to result extraction, or changes to the
  independent-review and sensitive-path rules.
- New persistent data stores. All test state is disposable fixture state.

## 3. Acceptance criteria

- AC-1. **Every registered standing name at the pi boundary.** Given the
  standing registry loaded from the repository's standing definitions and a
  normal, non-conversation StageRun with no profile for each registered name,
  when the real piAdapter.buildCommand builds its command, then the adapter
  tests assert exactly one `--tools` argument whose value is
  `read,grep,find`, and no bash, edit or write tool. The case set comes from
  the loaded registry rather than a second manually maintained name list,
  and is asserted non-empty. Testing a registered name on pi does not depend
  on its currently configured primary harness being pi.
- AC-2. **Profile-less work stages keep their defaults.** Given each of
  spec, design, implement and fix as a normal, non-conversation run with no
  profile, when the pi command is built, then the tests assert that it has
  no `--tools` argument. These four explicit counterexamples remain beside
  the standing-name cases, so a change that restricts every profile-less run
  to read-only tools is detected. Existing profile mapping, read-only chain
  stage and conversation assertions are retained.
- AC-3. **Standing launches preserve the tool contract through routing.**
  Given each registered standing name and each of the two profile cases in
  AC-4, when runStandingAgent launches it under each of the following
  controlled decisions, then the tests observe a real runStage invocation
  reaching the selected fake adapter, assert the expected stage and model,
  and inspect the real pi command built from that invocation's StageRun:
  - Direct launch: the fixture definition's primary harness/model is pi
    with an OpenAI fixture model, and the launch decision returns that same
    harness/model.
  - Harness change: the fixture definition's primary harness/model is
    Claude with a Claude fixture model, while the launch decision returns
    pi with the OpenAI fixture model. The adapter that executes the run is
    the one selected for pi, not the original Claude adapter, and its
    command names the selected model.
  In every combination exactly one harness execution is observed, its
  command has exactly one explicit `--tools` selection, and the resulting
  standing run completes successfully with the scripted valid result. A
  skipped launch or an early error cannot satisfy the tool assertions. The
  assertions examine the command's selected tool tokens, not incidental
  tool-name substrings elsewhere in the arguments or prompt.
- AC-4. **Both absent and runner-narrowed profiles.** Given the matrix of
  AC-3, when the definition has `profile: none`, then the captured StageRun
  has a null profile and the pi command selects `read,grep,find`. Given
  instead a named backend profile whose original tools include Read, Edit,
  Write, Bash, Glob and Grep, when the standing runner resolves it, then the
  captured profile's tools are exactly Read, Glob and Grep and the pi
  command selects exactly `read,find,grep` in that mapped order. Neither
  branch supplies bash, edit or write. The named-profile fixture is not
  pre-narrowed by the test: the real standing runner performs the narrowing,
  and the source profile remains unchanged. Both profile cases exercise
  both launch decisions; the profile-bearing case is not only a direct
  adapter unit test.
- AC-5. **Deterministic, isolated regression fixtures.** Given these tests
  run alone or with the rest of the suite, when they construct the matrix,
  then they keep each loaded definition's registered name and standing
  kind, but may replace its prompt, input/output schemas, actions and
  worktree mode in a test-local copy with a common audit-input,
  standing-result, no-action, worktree-none fixture. This avoids reflection,
  credential and disclosure business logic without dropping any registered
  name, including disclosure-check. Profile and primary harness/model are
  set as AC-3 and AC-4 describe. The test-local launch stub returns explicit
  run decisions and its calls are checked against the requested standing
  name and primary harness/model. All other quota exports remain real
  unless needed to prevent external reads; no routing eligibility is
  inferred from these stubbed decisions. Fake adapters capture StageRun,
  call the real pi command builder for inspection, and execute only an
  existing local scripted fixture command. They do not spawn the inspected
  pi command or bypass the real standing runner or runStage. State paths,
  time and results are fixture-owned; mocks are reset between cases and
  restored after the tests, and fixture resources are cleaned up through
  the suite's existing cleanup or an explicit finally/teardown.

## 4. Interfaces and files

Only the following sensitive test paths may change in the implementation:

- `tools/scheduler/test/adapters-pi.test.ts`: replace or extend the
  disclosure-check-only profile-less assertion with registry-driven cases
  (AC-1), retain the four work-stage default counterexamples (AC-2), and
  retain the other adapter assertions.
- `tools/scheduler/test/standing-tools.test.ts` (new): the complete
  registered-name by profile by launch-decision matrix, with test-local
  capture adapters, launch stubs and fixture construction (AC-3 to AC-5).
  Keep mocks local to this file so existing standing tests do not acquire a
  stubbed quota policy.

Reuse tools/scheduler/test/helpers/e2e-routes.ts and its standingWorld and
scripted adapter, or their existing fixture primitives, without changing
that shared helper. The production files tools/scheduler/src/adapters/pi.ts,
tools/scheduler/src/standing/run.ts and tools/scheduler/src/runner/run.ts
are unchanged; their current behavior is the subject of these tests.

Searches for the existing test filenames and tool-selection literals found
no other assertion made false by this extension. The existing standing
registry, quota and retry cases in tools/scheduler/test/standing.test.ts and
tools/scheduler/test/standing-wakes.test.ts, the profile-less meta command
case in tools/scheduler/test/meta-reflection-input.test.ts, the standing
credential cases in tools/scheduler/test/credentialed-runs.test.ts and the
business-specific cases in tools/scheduler/test/disclosure-check.test.ts
need no edits. There are no earlier-criterion marks or production changes
requiring further test updates.

## 5. Verification

- The adapter and standing-tool tests above are vitest tests included in
  `pnpm test`. CI's required `test` check carries this coverage; there is no
  live-harness or post-deployment verification requirement.
- The implement stage runs the two named test files while working, and
  reports its final `pnpm test:affected` output and selected mode in the
  implementation pull request's description. The additions pin behavior
  already present on main; no pre-change failure is claimed or required.
- Review reads the test cases and diff to verify that the roster comes
  from the real registry, all four work-stage counterexamples are present,
  and every registered-name/profile/launch combination reaches command
  capture with the expected model and exact tool list. Review checks that
  the named profile starts with write-capable tools, that the real runner
  narrows it, and that inspecting pi's command does not execute pi.
- Review reads the changed-file list to confirm that implementation changes
  only the two test files in section 4, leaves production behavior and
  existing assertions intact, and keeps fake decisions isolated from the
  existing quota tests. Required-check conclusions and the tests themselves
  are the verification; the implement stage's command report is a claim,
  not independent evidence.

## 6. Open decisions

None.
