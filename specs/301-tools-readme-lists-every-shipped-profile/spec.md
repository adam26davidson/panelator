# 301. `tools/README.md` lists every shipped profile, and a test holds the list to `agents/profiles/`

Status: written 2026-12-18 from the delivery-system design for issue #638;
specs derived from that design need no maintainer approval (design section
11). Marks no earlier spec: no landed criterion says what the README's
profile sentence holds (spec 029 section 4 only names "the sentence listing
the profiles" among the files its build changes), so nothing is amended or
superseded.
Not a correction of a landed spec (spec 200): the fix is an edit to
`tools/README.md` and a new test, and no landed acceptance criterion asks for
either.
Class: tooling. Domain: backend (the work is under `tools/`; one test file
under tools/scheduler/ is a sensitive path, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a
top design) and section 4 (the chain has no human stops, so a document a
stage reads must say what `main` does);
[001-scheduler-core](../001-scheduler-core/spec.md) section 9 (a profile is a
directory under `agents/profiles/`; the plan's domain is validated against
the implementation profiles);
[029-design-stage](../029-design-stage/spec.md) section 4 (the build that
last wrote the README's sentence listing the profiles);
[077-plan-names-its-implementation-profiles](../077-plan-names-its-implementation-profiles/spec.md)
AC-2 and AC-4 (the implementation profiles are the profile list less
`design`, `security` and `spec`; a test ties the plan prompt's sentence to
the profile directory, the pattern AC-2 here copies);
[098-web-ui-profile](../098-web-ui-profile/spec.md) and
[109-firmware-and-widget-profiles](../109-firmware-and-widget-profiles/spec.md)
(the three profiles the sentence does not name);
[154-plan-domain-schema-refuses-stage-profiles](../154-plan-domain-schema-refuses-stage-profiles/spec.md)
section 1 (the plan result's schema refuses a stage profile as a domain);
[070-test-board](../070-test-board/spec.md) section 8 (the HIL contract, which
the README's own "Firmware" section describes).

## 1. Goal

`tools/README.md` holds this paragraph, on one line (line 73 on `main` at
`1036b3c6`):

```
The shipped profiles are `backend`, `design`, `security` and `spec`. A plan whose domain names any other profile fails, and the firmware HIL check of spec section 8 has no owner until the firmware profile spec.
```

Each of its three statements is wrong on `main`:

- `agents/profiles/` holds seven directories: `backend`, `design`,
  `firmware`, `security`, `spec`, `web-ui` and `widget`. Spec 098 added
  `web-ui` and spec 109 added `firmware` and `widget`; neither build changed
  the README, and nothing failed.
- A plan whose domain is `firmware`, `web-ui` or `widget` does not fail. The
  chain driver fails a plan only when its domain is not an implementation
  profile (`implementationProfiles` in
  tools/scheduler/src/profiles/resolve.ts: the profile list less `design`,
  `security` and `spec`), with the reason `profile not available`. Of the
  domains the plan result's schema accepts, only `infra` has no profile
  today.
- The firmware profile spec (109) has landed, and the HIL check is the
  verify gate of spec 070, which the README's next section, "Firmware: the
  test board and the release channels (spec 070)", describes.

A reader, or a stage that reads the README as the plan stage for issue #265
did, is told that firmware, web-ui and widget plans fail.

After this spec the paragraph names the seven profiles, says which four are
implementation profiles and what the other three are for, and says which
plan fails. A test compares both lists with `agents/profiles/`, so the next
profile that is added without the README fails `pnpm test`.

**Why a test and not only the edit.** *(agent's call)* The sentence went
stale twice, once with each spec that added a profile, because no check
reads it. Spec 001 section 9 names an `infra` profile that is still to
come, so the same thing would happen a third time. Spec 077 AC-4 holds the
plan prompt's profile sentence to the directory with a test in the same
way. The alternative, a sentence that names no profile and points at the
directory, cannot go stale but tells the reader less than the README does
today.

## 2. Out of scope

- **The profiles themselves.** No file under agents/ changes: no profile,
  stage definition or prompt.
- **The plan prompt** (agents/stages/plan.md). Its sentence naming the
  implementation profiles is right and is held by the test of spec 077 AC-4.
- **The scheduler's source.** `listProfiles`, `implementationProfiles`,
  `STAGE_PROFILES` and the driver's domain check are read by the new test
  and keep their code.
- **The plan result's schema** and the `infra` domain. Whether `infra` gets
  a profile, or leaves the enum, belongs to its own spec.
- **The rest of `tools/README.md`.** Only the paragraph of AC-1 changes.
- **Specs that quote the old sentence or the old profile list** as their
  record. They do not change.

## 3. Acceptance criteria

- AC-1. **The README's profile paragraph says what `main` holds.** Given
  `tools/README.md` on `main`, when the implementing PR merges, then the
  paragraph quoted in section 1 is replaced by this paragraph, on one line,
  in the same place (after the paragraph that starts "Wiping the state
  directory" and before the heading "## Firmware: the test board and the
  release channels (spec 070)", with one blank line on each side):

  ```
  The shipped profiles are `backend`, `design`, `firmware`, `security`, `spec`, `web-ui` and `widget`. Each is a directory under `agents/profiles/`. The implementation profiles are `backend`, `firmware`, `web-ui` and `widget`: the plan stage names one of them as the issue's domain, and the implement, fix and review stages run under it. The other three belong to stages: `spec` to the spec stage and to the review and fix of a spec PR, `design` to the design stage and to the review and fix of a design PR, and `security` to the security review of a sensitive diff. A plan whose domain has no implementation profile fails with the reason `profile not available`; the plan result's schema already refuses a stage profile as a domain.
  ```

  The file no longer contains the words "has no owner until the firmware
  profile spec" or "A plan whose domain names any other profile fails". No
  other line of the file changes.

  If a profile directory has been added to or removed from `agents/profiles/`
  on `main` after this spec was written, the implementation writes the two
  lists as `main` then has them (the first as `listProfiles` returns it, the
  second as `implementationProfiles` returns it, each in that order, with
  "and" before the last name) and keeps the rest of the paragraph. When the
  change makes the count "three" or the sentence naming the stage profiles
  wrong, it corrects that sentence to match `STAGE_PROFILES` and says so in
  its result.
- AC-2. **A test holds both lists to the profile directory.** Given `pnpm
  test` from the repository root, then one test in the `profiles` block of
  `tools/scheduler/test/profiles.test.ts`, whose title names spec 301 AC-2,
  reads `tools/README.md` from the repository (found from the `repoRoot` or
  the `agentsDir` the file already imports), replaces each run of whitespace with one space, and asserts:
  - the sentence matched by `/The shipped profiles are[^.]*\./` exists, and
    its backticked names, in order, equal `listProfiles(agentsDir)`;
  - the sentence matched by `/The implementation profiles are[^.]*\./`
    exists, and its backticked names, in order, equal
    `implementationProfiles(agentsDir)`;
  - the text does not contain `has no owner until the firmware profile
    spec`.

  The backticked names of a sentence are read as the test of spec 077 AC-4
  in tools/scheduler/test/stages.test.ts reads them (every `` `name` `` in the
  matched sentence). The test passes on the implementing PR. It fails, with
  each change made locally and not committed, when a name is removed from
  either sentence of the README, when a name that is no profile directory is
  added to either, when the README's paragraph is restored to the text of
  section 1, and when a directory `agents/profiles/zz-probe/` is added
  without the README naming it. No existing test of the file changes.
- AC-3. **Nothing else changes.** Given the implementing PR, when its diff
  is listed with `git diff --name-only origin/main...HEAD`, then it holds
  `tools/README.md`, `tools/scheduler/test/profiles.test.ts` and the
  implementation's log under `dev-logs/`, and no other path: no file under
  agents/, tools/scheduler/src/, schemas/ or specs/, no `package.json` and
  no vitest configuration.

## 4. Interfaces and files

- `tools/README.md`: the paragraph of AC-1.
- `tools/scheduler/test/profiles.test.ts`: one new test in the block named
  "profiles" (AC-2). This file is a sensitive path (it lies under
  tools/scheduler/, which agents/sensitive-paths.txt lists), so the
  implementing PR gets the security review. The test only reads files and
  calls two exported functions; it weakens no existing assertion.
- `dev-logs/`: the implementation's log.

No other sensitive path is changed. The profile directories under
agents/profiles/ and the source file tools/scheduler/src/profiles/resolve.ts
are read by the test and are not changed.

The tests that pin what this spec changes: a search of every test file
(those named with .test. or .spec.) and of the test directories for "shipped
profiles", for "has no owner" and for "any other profile" finds nothing, so
no existing assertion becomes false. The tests that read `tools/README.md`
(tools/scheduler/test/credentials.test.ts, for the policy of spec 143 AC-3)
read other parts of the file and need no change. The one test file that
gains an assertion is the one listed above.

This spec writes no mark on another spec.

## 5. Verification

- `pnpm test:affected` from the repository root passes on the implementing
  PR. The diff changes a file under `tools/`, so it is not documentation
  only.
- `pnpm vitest run tools/scheduler/test/profiles.test.ts` passes, and the
  implement stage checks each failing variant of AC-2 locally, without
  committing it, and says in its result that each failed as expected.
- `grep -n "has no owner until" tools/README.md` prints nothing, and
  `grep -c "The shipped profiles are" tools/README.md` prints `1`.
- `git diff --name-only origin/main...HEAD` lists only the paths of AC-3.

## 6. Open decisions

None.
