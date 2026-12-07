# 154. The plan result's domain enum refuses a stage profile, and a test says so instead of the unreachable `profile not available: spec`

Status: written 2026-12-07 from the delivery-system design for issue #338;
specs derived from that design need no maintainer approval (design section 11).
Marks AC-4 of
[077-plan-names-its-implementation-profiles](../077-plan-names-its-implementation-profiles/spec.md)
as amended (its last bullet, the driver test that expects
`profile not available: spec`), as section 4 records. Spec 077 is built
(issue #145 is closed), so the mark is the plain one. Changes two tests only;
no behaviour, schema or prompt changes.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain has no human stops: a gate the chain relies on must be
tested as it is reached) and section 10 ("Small work skips layers": a bug spec
hangs directly off a top design);
[077-plan-names-its-implementation-profiles](../077-plan-names-its-implementation-profiles/spec.md)
AC-2 (a plan cannot name a stage profile as its domain) and AC-4 (the tests
that hold it);
[001-scheduler-core](../001-scheduler-core/spec.md) section 9 (the v0 profile
names, `infra` among them, each filled by its own spec);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
AC-5 and [ADR 0009](../../docs/decisions/0009-spec-pr-marks-superseded-text.md)
(the spec PR marks the earlier text in place).

## 1. Goal

Spec 077 AC-2 promises that a plan cannot name `spec`, `design` or `security`
as its domain and so run implement under a stage's profile. Two layers keep
that promise: the plan result schema `schemas/scheduler/plan-result.json`,
whose `domain` enum names only `backend`, `web-ui`, `widget`, `firmware` and
`infra`, and the driver's I4 check, which accepts only
`implementationProfiles(agentsDir)`. The schema is checked first, so a plan
naming a stage profile always fails as `result: invalid` and never reaches
I4. Spec 077 AC-4's last bullet asks for a driver test that reaches
`profile not available: spec`, which cannot happen; the test as built accepts
either reason, so it pins neither, and no test says that the schema is the
layer that refuses a stage profile.

After this spec the tests say what happens: the driver test expects
`result: invalid` for a `spec` domain, and a schema test holds the enum and
the profile directory in step, so the schema refuses every stage profile name
and accepts every implementation profile name. Spec 077 AC-4 is marked to
point here.

### What is wrong today

Read on `main` at 06c389f:

- `tools/scheduler/test/driver-2.test.ts` (the tests of the old
  `driver.test.ts` named by spec 077 section 4 now live here), test "fails a
  plan whose domain names a stage profile (spec 077 AC-2)", asserts
  `toMatch(/profile not available: spec|result: invalid/)` with the comment
  that the enum refuses `spec` before the I4 check runs. The implement run for
  issue #145 recorded `plan: failed twice: result: invalid`.
- Nothing asserts that the `domain` enum holds no stage profile name. A later
  change adding, say, `design` to the enum would leave I4 as the only layer,
  and still no test would reach it with a stage profile.

### Decisions taken here

- *(agent's call)* **Amend the test, not the schema.** The schema refusing a
  stage profile is the stronger layer (the result is invalid; no profile is
  resolved at all), and spec 077 AC-2's promise holds through it. Widening the
  enum so I4 could be reached would weaken a layer to test a weaker one.
  Calling the I4 check directly would mean exporting a piece of `stageEvent`
  only for a test, and the case it would cover is one the schema already
  makes impossible; I4's refusal of stage profiles stays covered by
  `implementationProfiles` (its profiles test expects the list without
  `design`, `security` and `spec`) and by the driver's existing I4 test.
- *(agent's call)* **`infra` stays in the enum.** Spec 001 section 9 names
  `infra` among the v0 profiles, filled by its own spec (the infrastructure
  `apply` work of its section 2), so it is a reserved domain, not a stale one.
  It is also the one enum value without a profile directory, which is what
  lets the driver test "fails a plan whose domain names a profile that does
  not exist" reach I4 with a real plan result
  (`profile not available: infra (implementation profiles: backend, firmware, web-ui, widget)`).
  `agents/stages/plan.md` no longer offers it (spec 077 AC-1), so a plan picks
  it only against the prompt, and I4 then fails the plan with a reason naming
  the profiles that exist. Removing it would leave I4 unreachable by any plan
  result the schema accepts, and the `infra` profile's spec would have to put
  it back.

## 2. Out of scope

- `schemas/scheduler/plan-result.json`: unchanged, `infra` included.
- The I4 check in `tools/scheduler/src/chain/driver.ts`,
  `implementationProfiles` and `STAGE_PROFILES` in
  `tools/scheduler/src/profiles/resolve.ts`, and `agents/stages/plan.md`:
  unchanged.
- The driver test "fails a plan whose domain names a profile that does not
  exist": unchanged.
- Adding an `infra` profile: its own spec's work (spec 001 section 9).

## 3. Acceptance criteria

- AC-1. **The driver test of a stage-profile domain expects the schema's
  refusal.** Given `tools/scheduler/test/driver-2.test.ts`'s test of a plan
  whose domain is `spec`, after this change, then its title is
  `refuses a plan whose domain names a stage profile at the result schema (spec 077 AC-2; spec 154 AC-1)`,
  it expects the history's last entry to contain `result: invalid` and not to
  contain `profile not available`, and the comment explains that
  `plan-result.json`'s `domain` enum refuses a stage profile before the I4
  check runs. The pattern `/profile not available: spec|result: invalid/` is
  gone. Its other assertions (two plan runs on `claude-fable-5-2`, `stage:
  "plan"`, `rescues: 1`, `rescueRun: true`) stay as they are.

- AC-2. **A schema test holds the domain enum and the profile directory in
  step.** Given `pnpm test`, then a test in
  `tools/scheduler/test/schema.test.ts`, inside the "result schemas" describe
  block, reads `schemas/scheduler/plan-result.json` (path from `repoRoot`),
  takes the `domain` enum of the branch whose `verdict` enum holds `ready`,
  and expects:
  - every name in `STAGE_PROFILES` to be absent from the enum, and
    `validate("plan-result", …)` of a ready plan (the "accepts a ready plan
    result" fixture) with that name as its `domain` to be not ok;
  - every name in `implementationProfiles(agentsDir)` to be in the enum.

  So a change that puts a stage profile name in the enum, or adds an
  implementation profile the plan cannot name, fails `pnpm test`.

- AC-3. **Nothing else changes.** Given the implementation PR, then
  `git diff main --stat` lists only `tools/scheduler/test/driver-2.test.ts`
  and `tools/scheduler/test/schema.test.ts`; no source file, schema, stage
  prompt or profile directory changes, and no existing assertion is dropped
  or narrowed apart from AC-1's replaced pattern, which it makes stricter.

## 4. Interfaces and files

- `tools/scheduler/test/driver-2.test.ts`: the test of AC-1, renamed, its
  comment and history assertion replaced.
- `tools/scheduler/test/schema.test.ts`: the test of AC-2. Imports
  `STAGE_PROFILES` and `implementationProfiles` from
  `../src/profiles/resolve.ts` and `agentsDir`, `repoRoot` from
  `../src/config.ts`.

The spec PR itself adds this file, marks spec 077 AC-4 with
`Amended by [154-plan-domain-schema-refuses-stage-profiles](../154-plan-domain-schema-refuses-stage-profiles/spec.md) AC-1: its last bullet's driver test expects `result: invalid`, because the plan result schema refuses a stage profile before the I4 check, and AC-2 tests that refusal against the schema.`,
and lists this spec under `## Children` in `docs/delivery-system-design.md`.

`tools/scheduler/` is a sensitive path (`agents/sensitive-paths.txt`), so the
security review applies to the implementation PR (spec 006 AC-9). The paths
the implementation touches under it are
`tools/scheduler/test/driver-2.test.ts` and
`tools/scheduler/test/schema.test.ts`, listed here so the scope gate accepts
the diff. The change makes one assertion stricter and adds one test; it drops,
skips or narrows nothing `pnpm test` runs, and touches no gate, bound, label
rule, profile selection, tool allowlist, permission or token handling
(security criteria 5 and 10). This spec plans no change to the charter, to a
protected maintainer decision, to the security review criteria or
instructions, or to what decides that a sensitive diff gets the security
review, that both reviews must approve, or that a sensitive path must be
listed in the spec.

## 5. Verification

- AC-1: `grep -c 'profile not available: spec|result: invalid' tools/scheduler/test/driver-2.test.ts`
  prints `0`; the renamed test passes in `pnpm test`.
- AC-2: the new schema test passes in `pnpm test`. As a negative check during
  implementation, adding `"spec"` to the enum in a scratch copy makes it fail,
  and so does removing `"firmware"`.
- AC-3: `git diff main --stat` lists the two files of section 4 and no other;
  `pnpm -F @panelator/scheduler typecheck` is clean; the design-tree check in
  `pnpm test` accepts this spec's `Parent:` line and its entry under the
  parent's `## Children`.

## 6. Open decisions

None.
