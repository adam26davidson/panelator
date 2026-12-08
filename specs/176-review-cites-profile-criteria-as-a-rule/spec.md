# 176. A review cites a profile's numbered review criterion as `rule:<criteria file> criterion N`, and its prompt says so

Status: written 2026-12-07 from the delivery-system design for issue #381;
specs derived from that design need no maintainer approval (design section 11).
Amends no earlier spec's text: the rule of spec 001 section 6 (a review finding
cites an acceptance criterion number or a repo rule) and the result schema stay
as they are, and this spec says how a profile's numbered criterion is cited
under that rule.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain with no human stops: attempts are bounded per issue, so
an attempt lost to an invalid result spends one of them) and section 10
("Small work skips layers": a bug spec hangs directly off a top design);
[001-scheduler-core](../001-scheduler-core/spec.md) section 6 (the review
result `{criterion, file, line, scenario}` and the rule that a finding cites an
acceptance criterion number or a repo rule, free-text findings failing
validation);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-21 (the spec profile's
`review-criteria.md`, criteria 1 to 8);
[029-design-stage](../029-design-stage/spec.md) AC-3,
[098-web-ui-profile](../098-web-ui-profile/spec.md) AC-3 and
[109-firmware-and-widget-profiles](../109-firmware-and-widget-profiles/spec.md)
AC-3 (the other profiles' numbered criteria files, which each say a finding
"cites the criterion" without saying how).

## 1. Goal

A reviewer that cites one of its profile's numbered review criteria writes a
`criterion` the result schema accepts, because the prompt it is given states
the exact form, with the criteria file's path filled in. No review attempt is
lost to a citation format no prompt stated.

### What is wrong today

`schemas/scheduler/review-result.json` accepts a finding's `criterion` only when
it matches `^(AC-[0-9]+|rule:.+)$`, and `agents/stages/review.md` says "Every
finding must cite an acceptance criterion (AC-n) or a repository rule
(rule:<where>)". The review prompt's profile section is the profile's
`instructions.md` followed by its review criteria file
(`tools/scheduler/src/runner/run.ts` joins `profile.instructions` and
`profile.reviewCriteria`). Six profiles have a criteria file (design, firmware,
security, spec, web-ui, widget), each a numbered list; the spec profile says
"judge only against the criteria file provided", and the web-ui, firmware and
widget files say "Every finding cites the criterion". None says how to write
that citation, and the criteria text the reviewer reads does not name its own
path. A reviewer that writes `"criterion": "criterion 2"` produces an invalid
result: review attempt 1 of #257's spec PR (run
`257-review-1-20261120T184745`) failed with `result: invalid` on exactly that
pattern, its findings unread. Reviews that validated used
`rule:agents/profiles/spec/review-criteria.md criterion 7 (...)`, a form no
prompt states.

### The fix

*(agent's call)* Keep the schema and state the form. When `resolveProfile`
reads a profile's criteria file, it puts one paragraph before the file's text
naming the file's repository path and the citation form for its criteria,
`rule:agents/profiles/<profile>/<file> criterion N`; the review prompt's rule
names that form too. Reasons:

- The form is already valid under the schema and is what the reviews that
  validated wrote, so no result reader (the fix stage's "Review requested
  changes" text in `chain/machine.ts`, `criteria_failed` in the
  `review.result` event of spec 026) changes.
- A bare `criterion N` does not say which file it means. A spec PR that touches
  a sensitive path gets two reviews, the spec review and the security review,
  each with its own numbered list, and the fix stage that reads both reviews'
  findings sees only its own profile's criteria. Accepting `criterion N` in the
  schema would make those findings ambiguous; naming the file keeps them
  readable by whoever acts on them.
- The scheduler, not each criteria file, writes the path, so it cannot drift
  from the file's real location and no criteria file changes, including the
  security profile's, whose criteria and instructions stay untouched (spec 006
  review criterion 7).

A one-paragraph prompt addition and a string prefix, cheap to reverse; no ADR
(design section 3, item 2).

## 2. Out of scope

- The result schema `schemas/scheduler/review-result.json`: its `criterion`
  pattern stays `^(AC-[0-9]+|rule:.+)$`, and a bare `criterion N` stays
  invalid.
- The text of every `agents/profiles/*/review-criteria.md` and
  `agents/profiles/*/instructions.md`: unchanged. In particular the security
  profile's criteria and instructions, and everything security criterion 5
  names, are not touched.
- What a review judges, the verdicts, and how an invalid result is retried
  (spec 001): unchanged.
- The other stages that receive the criteria as part of their profile section
  (spec, design, plan, implement, fix): they read the same added paragraph;
  nothing else in their prompts changes.
- Profiles whose `review_criteria` is `null` (backend, today): unchanged;
  their `reviewCriteria` stays undefined.

## 3. Acceptance criteria

- AC-1. **The criteria text names its path and the citation form.** Given any
  profile under `agents/profiles/` whose `profile.yaml` has `review_criteria:
  <file>`, when `resolveProfile(agentsDir, <name>)` runs, then `reviewCriteria`
  is exactly this paragraph, a blank line, and the file's text unchanged:

  > Review criteria: `agents/profiles/<name>/<file>`. A finding that rests on
  > one of the numbered criteria below cites it as
  > `rule:agents/profiles/<name>/<file> criterion N`, with N its number (for
  > example `rule:agents/profiles/<name>/<file> criterion 2`); a bare
  > `criterion N` does not validate.

  with `<name>` and `<file>` filled in and the paragraph on one line. For the
  spec profile the form is `rule:agents/profiles/spec/review-criteria.md
  criterion N`. A profile whose `review_criteria` is `null` or absent has
  `reviewCriteria` undefined, as today.
- AC-2. **The review prompt states the form.** Given `agents/stages/review.md`,
  then the sentence that says every finding must cite an acceptance criterion
  (AC-n) or a repository rule (rule:<where>) is followed by one that says a
  numbered criterion of the review criteria in the profile section is a
  repository rule, cited as `rule:<the criteria file's path> criterion N` in
  the form that section gives, and that a bare `criterion N` fails validation.
- AC-3. **A review run receives it.** Given the chain driver runs a review of a
  spec PR (the spec profile), then the run's `input.json` `profile_instructions`
  starts with the spec profile's instructions (`Spec profile.`, as today) and
  contains `rule:agents/profiles/spec/review-criteria.md criterion N`; given a
  sensitive diff that also gets the security review, that review's
  `profile_instructions` contains `rule:agents/profiles/security/review-criteria.md
  criterion N`.
- AC-4. **The form validates and the bare form still does not.** Given a review
  result whose one finding has `criterion`
  `rule:agents/profiles/spec/review-criteria.md criterion 2`, then
  `validate("review-result", ...)` accepts it; with `criterion` `criterion 2`
  it is refused on the `criterion` pattern, as today.

## 4. Interfaces and files

- `tools/scheduler/src/profiles/resolve.ts`, `resolveProfile`: when
  `criteriaFile` is set, `reviewCriteria` is the AC-1 paragraph built from
  `name` and `criteriaFile` (the repository path is always
  `agents/profiles/<name>/<criteriaFile>`, whatever `agentsDir` is), then
  `"\n\n"`, then the file's text. A small exported helper
  `criteriaCitation(name, file)` returning the paragraph is allowed so tests
  can compare against it. `Profile`'s type is unchanged.
- `tools/scheduler/src/runner/run.ts`: unchanged; it keeps joining
  `instructions` and `reviewCriteria`.
- `agents/stages/review.md`: the AC-2 sentence after the existing "Every finding
  must cite ..." sentence. The JSON example's `"criterion": "AC-3"` stays.
- Tests:
  - `tools/scheduler/test/profiles.test.ts`: AC-1, for every profile from
    `listProfiles(agentsDir)` with a criteria file, that `reviewCriteria` equals
    the paragraph, `"\n\n"` and the file's text read directly; and that
    `backend` has none. The existing assertions on `reviewCriteria` (they use
    `toContain`/`toMatch`) keep passing.
  - `tools/scheduler/test/stages.test.ts`: AC-2, on `read("review")` with
    whitespace collapsed.
  - `tools/scheduler/test/driver-1.test.ts`: AC-3, beside the existing
    assertions on the review's `profile_instructions` (the `/^Spec profile\./`
    checks and the sensitive case that runs both reviews).
  - `tools/scheduler/test/schema.test.ts`: AC-4, beside the existing
    `review-result` criterion cases.

No schema, config key, profile file, criteria file, event shape or state file
changes. `tools/scheduler/` and `agents/` are sensitive paths, so the security
review runs on the implementation PR as spec 006 AC-9 says; the change adds
text to a prompt and weakens no gate, bound or label rule, and changes nothing
security criterion 5 names.

## 5. Verification

- `pnpm test` passes and `pnpm -F @panelator/scheduler typecheck` is clean,
  with the tests of section 4 added and the existing profile, stage, driver
  and schema tests passing unchanged.
- `git diff --stat main` on the implementation PR shows no change under
  `schemas/` or to any `agents/profiles/*/review-criteria.md` or
  `agents/profiles/*/instructions.md`.

## 6. Open decisions

None.
