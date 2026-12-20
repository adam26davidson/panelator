# 354. Verification results account for the completed implementation tree

Status: written 2026-12-20 for issue #861. Amends only the verification
sections of [spec 187](../187-one-schema-registry-from-the-directory/spec.md)
section 6 (AC-3 here), [spec 189](../189-design-section-4-points-to-adr-0015/spec.md)
section 5 (AC-4 here), and
[spec 201](../201-children-appends-merge-during-rebase/spec.md) section 5
(AC-5 here). All three are built (issues #393, #395 and #421 are closed).
Their acceptance criteria are unchanged. This spec's implementation carries
out the text corrections; the spec PR adds amendment marks and leaves the
marked original text intact.
Class: tooling.
Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 4 (the spec agent corrects specs), 5 (changes to the system go
through independent review), and 10–11 (small tooling work may hang directly
off this design and needs no separate maintainer approval).

## 1. Goal

A spec's verification section must not promise a result that a correct
implementation cannot produce. The spec stage and the independent spec
review must account for the tree that will actually be verified, including
additions made by the spec PR and those the implementation is required to
make. The check is not just against the tree before the spec was written.

Three built specs show the same failure mode:

- Spec 187's whole-package absence grep also searches the absence test's
  own regular expression, which necessarily names the forbidden identifiers.
- Spec 189's global phrase count includes its own Children bullet and varies
  with line wrapping. Its filename search cannot match spec 100's Children
  bullet, which mentions ADR 0015 but not the filename.
- Spec 201's claimed pre-change passing set includes test (i), although its
  assertion about the later conflict's path needs AC-2's accumulation of
  git output across stops.

This is not the correction track: the fix also adds authoring guidance and
an independent review obligation, not just corrections to landed text.
No product or large technical decision is needed. *(agent's call)*

## 2. Out of scope

- Changing any acceptance criterion of specs 187, 189 or 201, or changing the
  schema registry, ADR 0015's failure accounting, or Children-conflict handling.
- A generic command executor, static analyser of arbitrary shell commands,
  or automated proof that future prose predictions are true. Content tests
  pin the instructions; the agents apply them to each spec.
- Giving plan, review or question-check a shell, or treating an implement
  stage's reported command output as independent evidence. The existing
  spec-prompt guidance on verification ownership remains in force.
- Requiring future implementation results to be runnable during spec writing,
  or requiring a whole-repository search when a source-only absence check is
  what the criterion asks for.
- Changes to the charter, recorded maintainer decisions, security review,
  sensitive-path list, scope gates, stage tools, schemas or chain mechanics.
- Revising other historical verification obligations or historical statements
  outside the three errors identified here.

## 3. Acceptance criteria

- AC-1. **The spec stage checks the result on the right tree.** Given
  `agents/stages/spec.md`, when a spec stage writes or changes a verification
  step that states a command's result, then the prompt tells it to check
  whether the result follows on the tree the implementation will leave.
  The instruction explicitly accounts for:
  - the spec PR's own additions, including its parent's `## Children` bullet;
  - tests, fixtures and helpers the spec itself requires, including literals
    and regular expressions that name identifiers being removed;
  - every acceptance criterion together, including a later criterion or
    assertion that changes which pre-change tests fail.

  For an absence grep paired with an absence test, the search is limited to
  the relevant source directories, not the tests that assert the absence.
  Counts and expected hit lists have an explicit scope; line wrapping and
  extra descriptive mentions must not silently change the promised result.
  Claimed pre-change failing/passing sets are checked against every assertion
  in the tests, not inferred just from the test names.

  The guidance distinguishes checking an already available result from
  reasoning about a not-yet-built implementation: the stage can run an
  applicable command on the available tree, but must not claim it ran on a
  future tree. Where additions are not yet present, it checks the planned
  additions and criteria by reading and reasoning, and makes the expected
  result and its scope consistent with them. It does not demand an
  implementation just to finish a spec. This guidance supplements, rather
  than replaces, the existing rules about who carries out a verification.

- AC-2. **The spec review checks the same expectation by reading.** Given
  `agents/profiles/spec/review-criteria.md`, when the spec review judges a
  verification step stating a command's result, then a new numbered
  criterion 12 requires that result to be consistent with the completed
  implementation tree described by the spec. It explicitly covers the
  spec's own Children bullet, its required tests/fixtures/helpers, all its
  acceptance criteria together, source-only absence searches, scoped
  counts/hits and the assertions behind claimed pre-change test outcomes.
  A predicted empty result that includes the absence test's own pattern,
  a count inflated by a Children entry, or a passing set contradicted by a
  required assertion is a finding under this criterion.

  The check is made by reading the head, diff and the specified additions
  and tests; it requires neither shell execution nor accepting a PR
  description's command report as proof. Existing criteria keep their
  numbers and meaning. The new criterion does not alter any security review
  or protected-decision enforcement rule.

- AC-3. **Spec 187's absence check excludes the absence test.** Given
  spec 187 section 6, when the implementation corrects its whole-package
  grep bullet, then the absence search for `validateSchema`,
  `SPEC_099_SCHEMAS` and `extraAjv` covers only `tools/scheduler/src/` and
  `tools/scheduler/bin/`, where no matches are expected. It explicitly
  excludes `tools/scheduler/test/`, explaining that the test's own regex
  names those identifiers. Express the corrected check as a review reading
  check of that source scope and the existing AC-3 test in
  `tools/scheduler/test/schema.test.ts`; the test runs through CI. Do not
  leave a whole-package empty-output promise or give the review a shell
  command to run. This corrects the verification text only; spec 187's
  acceptance criteria and registry tests do not change.

- AC-4. **Spec 189's checks concern section 4, not global text counts.**
  Given spec 189 section 5's two AC-1 reading-check bullets, when the
  implementation corrects them, then they ask the review, by reading, to
  locate the ADR 0015 filename link between the end of the Bounds paragraph
  and the section 5 heading, and to check the failures sentence once within
  section 4, treating whitespace and line wrapping as immaterial. They do
  not predict a global grep count. They explain that the spec PR's own
  Children bullet repeats the phrase outside that section, and that spec
  100's Children bullet mentions ADR 0015 but does not contain
  `0015-host-outage-pauses-scheduler`. There is no promise that a filename
  search finds that Children bullet. No design text, acceptance criterion,
  author/maintainer attribution or other verification obligation changes.

- AC-5. **Spec 201 puts test (i) in the pre-change failing set.** Given
  spec 201 section 5's one-time source-reversion experiment, when the
  implementation corrects its stated outcomes, then it says that (a), (b),
  (c), (h), (i), (j) and the driver test fail, while only (d) through (g)
  pass. It explains that (i) needs AC-2's git output from every stop: without
  the change the first stop is reported and the later conflicting path is
  missing. This is a one-time implement-stage check, not a command for the
  review. The assertions already in
  `tools/scheduler/test/worktree.test.ts`, including both paths in (i),
  remain unchanged; no acceptance criterion changes.

- AC-6. **Content tests pin the guidance and corrections.** Given
  `tools/scheduler/test/stages.test.ts`, when the implementation adds the
  regression tests and the normal test runner runs them, then they read
  the actual prompt and review criteria and assert the substantive
  obligations of AC-1 and AC-2, including the three kinds of self-interaction,
  the source-only absence scope, the pre-change assertion check, and that
  criterion 12 is present. The existing verification-ownership test remains
  passing without weakening its assertions.

  Tests also read the three corrected spec sections and pin the corrected
  source scope and exclusion/rationale (AC-3), the section-local,
  wrapping-independent check and the absence of the two false global/search
  promises (AC-4), and the corrected fail/pass partition and explanation
  for (i) (AC-5). Assertions may normalize whitespace; they must not require
  unrelated prose to remain byte-for-byte identical. The tests verify
  content, not whether an LLM will always follow it, and do not simulate
  an old implementation or change existing registry or rebase tests.

## 4. Interfaces and files

The implementation may change:

- `agents/stages/spec.md`: add the completed-tree authoring guidance (AC-1).
- `agents/profiles/spec/review-criteria.md`: append criterion 12 (AC-2).
- `tools/scheduler/test/stages.test.ts`: add content regressions for AC-1
  through AC-5 (AC-6).
- `specs/187-one-schema-registry-from-the-directory/spec.md`: correct only
  the absence-search bullet of section 6 (AC-3).
- `specs/189-design-section-4-points-to-adr-0015/spec.md`: correct only the
  two AC-1 reading-check bullets of section 5 (AC-4).
- `specs/201-children-appends-merge-during-rebase/spec.md`: correct only the
  source-reversion experiment bullet of section 5 (AC-5).

The amendment marks added by this spec PR remain as provenance. The
implementation replaces the erroneous text under those marks, not the
acceptance criteria. No public API, event, schema, stage input/output or
runtime behaviour changes.

Searches across repository test/spec files and test directories for the
changed filenames, spec numbers and verification literals found the prompt
content checks in stages.test.ts; that file gains assertions rather than
weakening existing ones. Existing schema.test.ts, worktree.test.ts,
driver-children-rebase.test.ts and e2e-7.test.ts exercise the built behaviour,
not the erroneous verification prose, and need no change. The profile and
rule-citation tests load the criteria dynamically and need no change. No
existing test assertion needs removal or relaxation for these corrections.
These unchanged test filenames are intentionally not listed as editable
paths above.

The implementation touches sensitive files under agents/ and
tools/scheduler/. They are listed individually above. This spec PR changes
only its own directory, the three linked specs' verification-section marks,
and the parent's Children list. Neither PR changes protected decisions or
how security review or sensitive-path listing is enforced.

## 5. Verification

- **CI / automated tests:** the normal repository test policy runs the
  content regressions in AC-6 with the existing stage-prompt tests. The
  implement stage runs the applicable root test command under AGENTS.md;
  CI's required `test` check carries the repeatable checks. No new workflow
  or test-runner configuration is required.
- **Spec review, by reading:** check that AC-1 and AC-2 account for the
  completed tree, not just today's source; check the three marks point to
  AC-3, AC-4 and AC-5 without modifying the older criteria. The parent's
  Children bullet for this spec is another addition to include when
  reasoning about any search over that parent.
- **Implementation review, by reading:** compare the changed-file list and
  diff with section 4; read both instruction files and the content tests;
  check each corrected historical verification step against its original
  criteria and existing tests. In particular, read the regex in spec 187's
  schema test, section 4 and the relevant Children entries of the delivery
  design, and both path assertions in spec 201 test (i). The review can
  settle those claims by reading; it runs no command and does not rely on
  an implementation report alone.
- **Implement stage, once if rechecking the historical experiment:** any
  source-reversion experiment used to confirm AC-5 is local and restored
  before committing. Its output is reported in the PR description as the
  implementer's claim, not independent review evidence. The reading checks
  and existing assertions above also support the correction; no new
  acceptance criterion depends on that report alone.

## 6. Open decisions

None.
