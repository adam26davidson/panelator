# 365. Spec review explicitly allows addition-only sensitive-path coverage

Status: written 2026-12-21 for issue #883. Amends built spec
[006-no-human-stops](../006-no-human-stops/spec.md) AC-10's **What enforces
the protection is protected too.** paragraph and AC-21's **Review.**
paragraph; this spec's build carries out the amendments.
Class: tooling.
Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 3 (agents decide small technical questions), 5 (reviewed
self-modification without weakening charter or decision protection) and 10
(small tooling work hangs directly from the top design);
[ADR 0039](../../docs/decisions/0039-sensitive-path-additions.md)
(the addition-only exception and its reasons).

## 1. Goal

A spec that plans to add a glob to agents/sensitive-paths.txt while keeping
every existing line unchanged and in order gets one answer from spec review
criterion 7: an addition-only plan is allowed, subject to all the existing
scope and review requirements.

Criterion 7 currently says 'no change' to enforcement, whereas security
criteria 5 and 9 prohibit weakening. Specs
[087 section 2](../087-spec-041-schemas-not-a-sensitive-path/spec.md) and
[157 section 2](../157-four-specs-schemas-not-a-sensitive-path/spec.md)
exclude additions from their scope citing criterion 7. Spec
[214 section 1](../214-sensitive-paths-cover-firmware-networking-and-hil/spec.md)
reads it as allowing additions and its AC-1 and AC-2 require them. The issue
reports that spec 214's review approved that reading. The contradiction is
in the planning wording, not in the need to preserve current protection.

ADR 0039 decides the narrow exception as an agent's call. A spec may plan
addition-only list changes; none of criterion 7's other prohibitions is
relaxed. The spec PR marks spec 006's two corresponding paragraphs so the
older blanket language does not remain the unqualified rule. No maintainer
decision is changed.

## 2. Out of scope

- Adding schemas/ or any other path to the list, or editing the list itself.
- Revising specs 087, 157 or 214. Their text remains historical and their
  acceptance criteria remain unchanged.
- A general permission to change other enforcement means on an agent's
  assertion that the change is non-weakening. The exception is only for
  addition-only list changes.
- Changes to security criteria or instructions, the sensitive-path matcher,
  scope gates, profile selection, the two-review requirement, test wiring,
  the charter or a protected maintainer decision.
- Changing the verified-answer mechanism or allowing an agent to edit the
  charter, including with a cited answer.

## 3. Acceptance criteria

- AC-1. **Criterion 7 states the addition-only exception.** Given the spec
  profile's review criteria, when criterion 7 is read, then it retains its
  existing prohibitions and definitions and adds an explicit exception:
  a spec may plan adding globs to agents/sensitive-paths.txt provided every
  existing line, comments included, remains unchanged and in the same
  relative order. Inserting a new glob between existing lines qualifies;
  the rule does not require adding only at the end. An implementation may
  include new explanatory comments while meeting this guarantee.

- AC-2. **The exception has a closed boundary.** Given criterion 7, when a
  spec also plans removing, narrowing or reordering an existing listed
  path, then the addition-only exception does not allow it. The wording
  explicitly forbids those operations under the exception and states that
  it permits no weakening of the other enforcement means. All other
  prohibitions remain: no charter edit, no protected-decision change
  without a verified maintainer answer, and no other enforcement change
  admitted by this exception. A planned addition still must list its
  sensitive implementation files under criteria 9 and 10 and still gets
  both reviews when implemented; criterion 7 states that these requirements
  are not bypassed. All other numbered spec review criteria are unchanged.

- AC-3. **The source spec agrees without rewriting history.** Given spec
  006 AC-10's **What enforces the protection is protected too.** paragraph
  and AC-21's **Review.** paragraph, when their marks are followed, then
  the blanket spec-planning prohibition is qualified only by AC-1 and AC-2
  here. The spec PR prepends amendment marks to those titled paragraphs,
  leaving their earlier text unchanged. The plain marks apply to built
  spec 006; this spec's implementation changes the review criterion and
  its test, not spec 006's historical text. Neither specs 087, 157 and 214
  nor their acceptance criteria change.

- AC-4. **The profile regression test pins the qualification.** Given the
  existing charter-and-decisions protection tests, when the test that
  currently asserts the blanket spec-review prohibition is updated, then
  it extracts criterion 7 specifically (through the start of criterion 8),
  normalizes whitespace and asserts both the retained prohibitions and
  the addition-only exception. It checks the permission to add globs, the
  named list file, preservation of every existing line including comments
  and relative order, the removal/narrowing/reordering exclusions, no
  weakening of other enforcement, and retention of scope and both-review
  requirements. Assertions against other criteria cannot satisfy these
  checks. The rest of the protection tests remain, particularly the
  security criteria 5 and 9 assertions, the sensitive protected-file
  assertions and the test-wiring coverage assertions. The test is part of
  the existing pnpm test suite; it does not simulate an AI review or change
  runtime classification.

## 4. Interfaces and files

The implementation may change exactly these files:

- `agents/profiles/spec/review-criteria.md`: add the narrow exception and
  its limits within criterion 7 only (AC-1, AC-2). This is a sensitive path;
  the ordinary review and security review must both approve.
- `tools/scheduler/test/profiles.test.ts`: update the 'final review C1c'
  test within the charter-and-recorded-decisions protection group to pin
  the qualified criterion 7 (AC-4). This is also a sensitive path.

The existing test-file and literal searches found that profiles.test.ts
asserts the blanket sentence. The other review-criteria references in
schema.test.ts, review-record-schema.test.ts, driver-1.test.ts and
stages.test.ts assert rule identifiers, profile wiring or other numbered
criteria and require no change. Searches across repository test files for
spec 006, AC-10, AC-21, the review-criteria filename and the existing blanket
wording found no other assertion that this exception makes false.

The spec PR adds this spec and ADR 0039, lists this spec in the delivery
system design's Children section, and adds only AC-3's two marks to spec
006. Those marks are not implementation scope. agents/sensitive-paths.txt,
agents/profiles/security/ and the scheduler's runtime code are unchanged
and are not listed as implementation scope.

## 5. Verification

- **Implementation stage and CI:** run the existing profile test through
  the repository's test tooling. AC-4's assertions check criterion 7 itself
  and fail if either the addition permission or any required boundary is
  absent. The implement stage runs the repository-required affected test
  selection after its changes; CI's required test check runs the whole
  suite for this non-documentation implementation PR.
- **Spec PR checks:** the required documentation test selection checks the
  new spec, parent link and amendment marks. Both reviewers read the
  reserved ADR and the two marks against the unchanged source paragraphs;
  the marks qualify only the planning prohibition, not the protections
  preceding it.
- **Implementation review by reading:** check that the diff changes only
  section 4's two files, criterion 7 alone in the criteria file, and the
  targeted test plus any necessary local assertions in the test file.
  Read the criterion against an insertion preserving all existing lines
  (allowed), a deletion, narrowing or reordering (not allowed by the
  exception), and an addition paired with a weakened security-review gate
  (not allowed). Check that neither charter edits nor unverified
  protected-decision edits gain an exception. Compare the test's required
  assertions to AC-4 and read the required-check conclusions. No review
  command or command report substitutes for this reading.

## 6. Open decisions

None.
