# 575. A spec PR whose spec the parser refuses is sent back before it merges

Status: written 2026-12-28 for issue #1784. Amends no spec: spec 006 AC-21
and AC-22 list checks on a spec stage result and on a fix on a spec PR
without saying that no other check runs, and spec 006 AC-23 and AC-24 keep
spec-present after the merge and the design-tree check in `pnpm test`, which
this spec keeps as they are. It adds a check before the merge and a test, so
it marks none.
Class: bug. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery system design](../../docs/delivery-system-design.md)
section 4 (the chain with no human stops) and section 10 (design hierarchy:
spec-present is enforced in code);
[spec 006](../006-no-human-stops/spec.md) AC-21 and AC-22 (the checks on a
spec stage result and on a fix on a spec PR) and AC-23 (spec-present on a
merged spec).

## 1. Goal

The spec parser (`parseSpec` in tools/scheduler/src/spec/parse.ts) returns a
`missing` list, and the `spec-present` gate refuses a spec whose list is not
empty. Nothing reads that list for the spec at a spec PR's head before the PR
merges: `spec-present` runs on `main` after the merge (`specGateOnMain` in
tools/scheduler/src/chain/driver.ts), in the shortlist and in the correction
check. Spec 438 (PR #1777, commit 9f3fb8ba), a firmware spec, carried
`## 6. UI design` reading "Not applicable". The spec stage, the spec review and
the required `test` check passed it; after the merge `spec-present` failed on
`main` with "specs/438-button-wipe-stack/spec.md is missing: UI design section
present for a non-UI domain", and a second spec run and spec PR (#1778,
cbcac9fe) removed the section.

This spec moves the check before the merge in two places, each catching what
the other misses:

- the driver parses the spec at the head of a spec stage's `revised` result,
  and of a fix on a spec PR, and fails the run with the list when it is not
  empty, so the next attempt reads what to correct before any review runs;
- a test in `pnpm test:docs` parses every spec in the tree, so the required
  `test` check refuses such a spec on any pull request, including a manual
  one and a spec PR changed by a stage the driver check does not cover.

It also states the rule the parser holds in the spec stage's prompt, the spec
review's criterion 3 and `specs/README.md`: a spec whose domain is neither
`web-ui` nor `widget` has no UI design section at all.

*(agent's call)* The driver check fails the run rather than sending the list
to a fix stage. Every other check on a spec stage result in `specEvent`
(`result: pr mismatch`, the reserved number, `result: answer not marked`)
fails the run, and the next attempt reads the reason in its history; a fix
route would need a second owed-fix state beside the scope gate's
`scopeFixOwed`, and the failure is caught by the spec stage that wrote the
spec, before a review is spent on it.

## 2. Out of scope

- The parser's rules: what `parseSpec` puts in `missing` stays as it is on
  `main`, the non-UI rule of tools/scheduler/src/spec/parse.ts included.
- The `spec-present` gate and its run on `main` after a spec PR merges
  (`specGateOnMain`), its routing (spec 006 AC-19, AC-23) and its other
  callers: they stay as they are.
- The `Parent:` line and the parent's `## Children` listing at the PR's head:
  the scope gate and the design-tree check (spec 006 AC-24) already judge
  them before the merge.
- A split (a `README.md` and no `spec.md` in the spec's directory), a
  `question`, `correction`, `no_change` or `withdrawn` result: none carries a
  spec at the PR's head for this check to parse.
- Spec 104's two missing sections: it is built (issue #412 closed), and the
  repository test exempts it by name (AC-4) instead of having its text
  rewritten.
- Spec 438: PR #1778 already removed its section.

## 3. Acceptance criteria

- AC-1. **A spec stage result whose spec the parser refuses fails the run.**
  Given a spec stage result with verdict `revised` whose pull request is
  bound and whose checks that run before the scope gate today pass (the mode,
  the PR's body, the reserved or held number, the answer's marks), and the
  file at `spec_path` exists in the issue's worktree, when `specEvent` in
  `tools/scheduler/src/chain/driver.ts` judges it, then it parses that file
  with `parseSpec`, and when `missing` is not empty it returns a failed spec
  run whose reason is exactly
  `result: <spec_path> is missing: <the missing items joined by "; ">`, in the
  parser's order. This check runs after the answer-marks check and before the
  scope gate, so on that failure the issue body gains no `Spec:` line, a
  moved spec's line is not rewritten and the reserved spec number stays
  reserved. For specs/438-button-wipe-stack/spec.md as commit 9f3fb8ba has it,
  the reason reads
  `result: specs/438-button-wipe-stack/spec.md is missing: UI design section present for a non-UI domain`.
  Given `missing` is empty, or no file exists at `spec_path` in the worktree
  (a split's `README.md` beside no `spec.md`, among others), then the check
  passes and the result is judged as on `main`.
- AC-2. **A fix on a spec PR whose spec the parser refuses fails the run.**
  Given a fix stage result on the spec track with no withdrawal pending, whose
  pull request is bound and whose checks that run before the scope gate today
  pass, when the driver judges it, then it applies AC-1's check to the spec
  at the path the fix moved the spec to, or else at the issue's `Spec:` line,
  after the answer-marks check and before the scope gate, and fails the fix
  run with AC-1's reason when `missing` is not empty. A fix on the issue
  track or the design track, and a fix on a spec PR while a withdrawal is
  pending, gets no such check.
- AC-3. **The failure is an ordinary failed attempt.** Given AC-1's or
  AC-2's failure, then the chain records it as it records every failed spec
  or fix run (`spec attempt <n> failed: <reason>`,
  `fix attempt <n> failed: <reason>`), counts it under the same bounds and
  gives the reason to the next attempt's history, with no new state field
  and no new event kind.
- AC-4. **Every spec in the tree parses, in `pnpm test:docs`.** Given the
  repository's tree, when `tools/scheduler/test/spec.test.ts` runs, then a
  test titled with `(spec 575 AC-4)` parses every file `specs/<dir>/spec.md`
  under `specs/` with `parseSpec` and fails unless each `missing` list is
  empty, its failure naming each refused path with its list. One exemption
  is written in the test as a map from path to list:
  `specs/104-pending-restart-is-downtime/spec.md` with
  `["Verification section", "Open decisions section"]`, and the test asserts
  that the exempt spec's `missing` equals its listed value exactly, so the
  exemption neither grows nor outlives the text it describes. A directory
  under `specs/` with no `spec.md` (a split) is not parsed. The test reads
  only the tree, with no `git` command, so it holds the same on a spec PR's
  head in CI and on `main`. `package.json` is not changed: `test:docs`
  already runs `tools/scheduler/test/spec.test.ts`.
- AC-5. **The rule is stated where specs are written and reviewed.** Given
  the spec stage's prompt `agents/stages/spec.md`, then its paragraph
  **The spec's field set.** says that the UI design section belongs to a spec
  whose domain is `web-ui` or `widget` and in no other domain, and that a spec
  of any other domain has no UI design section, also not one that says it
  does not apply, because the spec parser refuses it. Given
  `agents/profiles/spec/review-criteria.md`, then criterion 3 reads "UI design
  where the domain is `web-ui` or `widget`, and in no other domain" in place
  of "UI design where the domain needs it", and keeps its number and the rest
  of its text. Given `specs/README.md`, then its field-set sentence says the
  same in place of "UI design where the domain needs it". A test in
  `tools/scheduler/test/stages.test.ts` titled with `(spec 575 AC-5)` asserts
  that the phrase "and in no other domain" is in the field-set paragraph of
  `agents/stages/spec.md` (between `**The spec's field set.**` and the next
  bold paragraph title), in criterion 3 of
  `agents/profiles/spec/review-criteria.md` (from the line starting `3. ` to
  the line starting `4. `) and in `specs/README.md`.
- AC-6. **The driver's checks are tested.** Given the driver tests, then
  tests in `tools/scheduler/test/driver-2.test.ts` titled with `(spec 575)`
  hold: a `revised` spec result committing a spec of domain `firmware` that
  has a `## 6. UI design` section fails with AC-1's reason, leaves the issue
  body without a `Spec:` line and keeps the reserved number; the same spec
  without that section passes to the scope gate as on `main`; a `revised`
  result whose spec directory has a `README.md` and no `spec.md` is not
  failed by this check; a fix on a spec PR whose head's spec the parser
  refuses fails with AC-1's reason; and a fix on the issue track whose
  worktree holds such a spec is not failed by it. Existing tests under
  tools/scheduler/test/ whose scripted spec or fix results on the spec track
  commit a spec the parser refuses and expect the result to pass are given a
  spec text the parser accepts, and keep asserting what they asserted.

## 4. Interfaces and files

- `tools/scheduler/src/chain/driver.ts`: a helper that reads the spec at a
  path in the claim's worktree and returns AC-1's reason or null, called in
  `specEvent` (AC-1) and in the fix stage's result checks (AC-2).
- `tools/scheduler/test/spec.test.ts`: the repository test (AC-4).
- `tools/scheduler/test/stages.test.ts`: the phrase test (AC-5).
- `tools/scheduler/test/driver-2.test.ts`: the driver tests (AC-6).
- `tools/scheduler/test/`: existing driver and end-to-end tests whose
  scripted spec-track results commit a spec the parser refuses get a spec
  text it accepts (AC-6), and fixtures or helpers those tests need; their
  file names are known only once the implementation runs them.
- `agents/stages/spec.md`: the field-set paragraph (AC-5).
- `agents/profiles/spec/review-criteria.md`: criterion 3 (AC-5).
- `specs/README.md`: the field-set sentence (AC-5).

Read and not changed: tools/scheduler/src/spec/parse.ts,
tools/scheduler/src/gates/spec-present.ts, `specGateOnMain` in the driver and
package.json. All of tools/scheduler/ and agents/ are sensitive paths, so the
implementation gets the ordinary review and the security review.

The tests that pin what changes: the search for "UI design where", "domain
needs it" and "field set" in the test files found no assertion on the text
that AC-5 replaces; `tools/scheduler/test/stages.test.ts` and
tools/recovery/test/governance.test.ts read the review criteria for other
phrases and for criteria 14 to 16, which stay. The test of the parser's
non-UI rule in `tools/scheduler/test/spec.test.ts` ("still refuses a UI
design section in a non-UI domain (AC-2)") stays as it is. The tests of
`specEvent`'s and the fix's result checks are in
`tools/scheduler/test/driver-1.test.ts` and
`tools/scheduler/test/driver-2.test.ts`, and the scripted spec results of the
end-to-end tests are in tools/scheduler/test/e2e-*.test.ts files; any of
them that now fails because its spec text is refused is changed as AC-6
says, under the directory listed above.

No persistent data store is added, moved or reclassified.

## 5. Verification

- AC-1, AC-2, AC-3 and AC-6: the tests of AC-6 in
  `tools/scheduler/test/driver-2.test.ts`, run by `pnpm test` and so by CI's
  required `test` check.
- AC-4: the repository test in `tools/scheduler/test/spec.test.ts`, run by
  `pnpm test:docs` on a documentation-only pull request and by `pnpm test`
  on every other one. On the tree at this spec's head, every
  `specs/<dir>/spec.md` but spec 104's parses with an empty `missing` list,
  this spec's own included, and spec 104's list is the exempted value.
- The implement stage, once, and reports the output in the pull request's
  description: with specs/438-button-wipe-stack/spec.md replaced in the
  worktree by its text at commit 9f3fb8ba, the AC-4 test fails and names
  that path with "UI design section present for a non-UI domain"; with the
  file restored, it passes. The review reads that report as a claim; the
  AC-4 test itself holds the rule.
- AC-5: the test in `tools/scheduler/test/stages.test.ts`; the review also
  reads the three changed texts in the diff.
- The review, by reading the list of changed files it is handed: the
  pull request changes only the paths of section 4, and does not change
  tools/scheduler/src/spec/parse.ts or package.json.

## 6. Open decisions

None.
